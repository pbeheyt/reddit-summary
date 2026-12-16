import { describe, expect, it, vi } from 'vitest';
import { createAutostartStore } from '@/lib/autostart-store';
import { handleSummarizeStart } from '@/lib/background-service';
import { DEFAULT_CUSTOM_PROMPT, LLM_PROVIDER_PRESETS } from '@/lib/constants';
import { createImageCache } from '@/lib/image-cache';
import type { StorageBackend } from '@/lib/preferences';
import type {
  ExtensionSettings,
  RedditPostData,
  StreamEventMessage,
  SummarizeStartMessage,
} from '@/types/summary';

function makeSessionArea(): StorageBackend {
  const store: Record<string, unknown> = {};
  return {
    async get(keys) {
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        if (k in store) {
          out[k] = store[k];
        }
      }
      return out;
    },
    async set(items) {
      Object.assign(store, items);
    },
  };
}

const samplePost: RedditPostData = {
  id: 'bg1',
  canonicalUrl: 'https://www.reddit.com/r/tech/comments/bg1',
  subreddit: 'r/tech',
  title: 'Test Post',
  author: 'alice',
  score: 10,
  flair: null,
  selftext: 'Hello world',
  externalUrl: null,
  extractableLinks: [],
  extractableImages: ['https://i.redd.it/chart.png'],
  crosspostFrom: null,
  totalComments: 0,
  comments: [],
  extractedCommentCount: 0,
  source: 'json',
};

const sampleSettings: ExtensionSettings = {
  primary: {
    provider: 'gemini',
    baseUrl: LLM_PROVIDER_PRESETS.gemini.baseUrl,
    apiKey: 'AIza-test',
    model: 'gemini-flash-lite-latest',
  },
  fallback: {
    enabled: false,
    provider: 'custom',
    baseUrl: '',
    apiKey: '',
    model: '',
  },
  includeComments: true,
  includeLinks: true,
  includeImages: true,
  customPrompt: DEFAULT_CUSTOM_PROMPT,
  uiLanguage: 'auto',
};

describe('background-service', () => {
  it('serializes concurrent AutostartStore operations and rejects future timestamps', async () => {
    const area = makeSessionArea();
    await area.set({ zen_rs_pending_autostarts: { future: 1_700_000_060_000 } });
    const store = createAutostartStore(() => area);
    const now = 1_700_000_000_000;

    await Promise.all([store.record('p1', now), store.record('p2', now)]);

    expect(await store.consume('p1', now + 100)).toEqual({ shouldStart: true });
    expect(await store.consume('p1', now + 200)).toEqual({ shouldStart: false });
    expect(await store.consume('p2', now + 200)).toEqual({ shouldStart: true });
    expect(await store.consume('future', now + 200)).toEqual({ shouldStart: false });
  });

  it('captures unexpected errors in handleSummarizeStart and emits ERROR on port', async () => {
    const events: StreamEventMessage[] = [];
    const port = { postMessage: (msg: StreamEventMessage) => events.push(msg) };
    const req: SummarizeStartMessage = {
      type: 'START',
      post: samplePost,
      includeComments: false,
      includeLinks: false,
      includeImages: false,
      customPrompt: DEFAULT_CUSTOM_PROMPT,
    };

    await handleSummarizeStart(port, req, new AbortController().signal, {
      getSettingsImpl: async () => {
        throw new Error('storage down');
      },
    });

    expect(events).toEqual([
      {
        type: 'ERROR',
        code: 'SERVER_ERROR',
        message: 'Unexpected error while generating summary.',
      },
    ]);
  });

  it('caches images in background and emits durationMs + usage in DONE', async () => {
    const imageCache = createImageCache();
    let imageFetches = 0;

    const mockFetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes('i.redd.it')) {
        imageFetches += 1;
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"model":"gemini-flash-lite-latest","choices":[{"delta":{"content":"Summary OK"}}],"usage":{"prompt_tokens":90,"completion_tokens":20,"total_tokens":110}}\n\ndata: [DONE]\n\n'
            )
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const events1: StreamEventMessage[] = [];
    const req: SummarizeStartMessage = {
      type: 'START',
      post: samplePost,
      includeComments: false,
      includeLinks: false,
      includeImages: true,
      customPrompt: DEFAULT_CUSTOM_PROMPT,
    };

    await handleSummarizeStart(
      { postMessage: (m) => events1.push(m) },
      req,
      new AbortController().signal,
      {
        getSettingsImpl: async () => sampleSettings,
        fetchImpl: mockFetch as unknown as typeof fetch,
        imageCache,
      }
    );

    expect(imageFetches).toBe(1);
    const doneEvent = events1.find((e) => e.type === 'DONE');
    expect(doneEvent).toMatchObject({
      type: 'DONE',
      markdown: 'Summary OK',
      usage: { promptTokens: 90, completionTokens: 20, totalTokens: 110 },
    });
    expect(typeof (doneEvent as { durationMs?: number })?.durationMs).toBe('number');

    const events2: StreamEventMessage[] = [];
    await handleSummarizeStart(
      { postMessage: (m) => events2.push(m) },
      req,
      new AbortController().signal,
      {
        getSettingsImpl: async () => sampleSettings,
        fetchImpl: mockFetch as unknown as typeof fetch,
        imageCache,
      }
    );

    expect(imageFetches).toBe(1);
    expect(events2.some((e) => e.type === 'DONE')).toBe(true);
  });

  it('does not poison image cache on transient failure', async () => {
    const imageCache = createImageCache();
    let imageAttempts = 0;

    const mockFetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes('i.redd.it')) {
        imageAttempts += 1;
        if (imageAttempts === 1) {
          return new Response('Upstream error', { status: 503 });
        }
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"model":"gemini-flash-lite-latest","choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n'
            )
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const req: SummarizeStartMessage = {
      type: 'START',
      post: samplePost,
      includeComments: false,
      includeLinks: false,
      includeImages: true,
      customPrompt: DEFAULT_CUSTOM_PROMPT,
    };

    await handleSummarizeStart(
      { postMessage: () => undefined },
      req,
      new AbortController().signal,
      {
        getSettingsImpl: async () => sampleSettings,
        fetchImpl: mockFetch as unknown as typeof fetch,
        imageCache,
      }
    );
    expect(imageAttempts).toBe(1);
    expect(imageCache.get(samplePost.id)).toBeNull();

    await handleSummarizeStart(
      { postMessage: () => undefined },
      req,
      new AbortController().signal,
      {
        getSettingsImpl: async () => sampleSettings,
        fetchImpl: mockFetch as unknown as typeof fetch,
        imageCache,
      }
    );
    expect(imageAttempts).toBe(2);
    expect(imageCache.get(samplePost.id)).toHaveLength(1);
  });

  it('emits clear error step when Jina extraction fails', async () => {
    const events: StreamEventMessage[] = [];
    const mockFetch = vi.fn(async (url: unknown) => {
      if (String(url).startsWith('https://r.jina.ai/')) {
        return new Response('Rate limited', { status: 429 });
      }
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"model":"gemini-flash-lite-latest","choices":[{"delta":{"content":"OK without link"}}]}\n\ndata: [DONE]\n\n'
            )
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    await handleSummarizeStart(
      { postMessage: (m) => events.push(m) },
      {
        type: 'START',
        post: {
          ...samplePost,
          extractableLinks: ['https://www.example.com/article'],
          extractableImages: [],
        },
        includeComments: false,
        includeLinks: true,
        includeImages: false,
        customPrompt: DEFAULT_CUSTOM_PROMPT,
      },
      new AbortController().signal,
      {
        getSettingsImpl: async () => sampleSettings,
        fetchImpl: mockFetch as unknown as typeof fetch,
      }
    );

    expect(events).toContainEqual({
      type: 'STEP',
      step: {
        id: 'link-0',
        label: 'example.com · could not extract',
        state: 'error',
      },
    });
    expect(events.some((e) => e.type === 'DONE')).toBe(true);
  });

  it('uses explicit request.locale for background steps and error messages', async () => {
    const events: StreamEventMessage[] = [];
    await handleSummarizeStart(
      { postMessage: (m) => events.push(m) },
      {
        type: 'START',
        post: samplePost,
        includeComments: false,
        includeLinks: false,
        includeImages: false,
        locale: 'fr',
      },
      new AbortController().signal,
      {
        getSettingsImpl: async () => {
          throw new Error('storage down');
        },
      }
    );

    expect(events).toEqual([
      {
        type: 'ERROR',
        code: 'SERVER_ERROR',
        message: 'Erreur inattendue lors de la génération du résumé.',
      },
    ]);
  });

  it('emits LINK_UNAVAILABLE and omits Post/Link prompt section on link-only post with comments', async () => {
    const events: StreamEventMessage[] = [];
    let capturedSystemPrompt = '';

    const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url).startsWith('https://r.jina.ai/')) {
        return new Response(
          JSON.stringify({
            code: 200,
            data: {
              title: 'Just a moment...',
              content: 'Checking if the site connection is secure.',
            },
          }),
          { status: 200 }
        );
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ role: string; content: string }>;
      };
      capturedSystemPrompt =
        body.messages?.find((m) => m.role === 'system')?.content ?? '';
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"model":"gemini-flash-lite-latest","choices":[{"delta":{"content":"### Commentaires\\n- Point 1"}}]}\n\ndata: [DONE]\n\n'
            )
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    await handleSummarizeStart(
      { postMessage: (m) => events.push(m) },
      {
        type: 'START',
        post: {
          ...samplePost,
          selftext: '',
          extractableLinks: ['https://news.example.com/paywalled'],
          extractableImages: [],
          totalComments: 1,
          extractedCommentCount: 1,
          comments: [
            {
              author: 'bob',
              body: 'Interesting discussion.',
              score: 5,
              depth: 0,
              isOp: false,
              replies: [],
            },
          ],
        },
        includeComments: true,
        includeLinks: true,
        includeImages: false,
        customPrompt: 'En français naturel, clair, concis et factuel.',
        locale: 'fr',
      },
      new AbortController().signal,
      {
        getSettingsImpl: async () => sampleSettings,
        fetchImpl: mockFetch as unknown as typeof fetch,
      }
    );

    expect(events).toContainEqual({ type: 'LINK_UNAVAILABLE' });
    expect(events.some((e) => e.type === 'DONE')).toBe(true);
    expect(capturedSystemPrompt).not.toContain('### Post');
    expect(capturedSystemPrompt).not.toContain('### Lien');
    expect(capturedSystemPrompt).toContain('### Commentaires');
  });

  it('skips LLM call and finishes with LINK_UNAVAILABLE + DONE when link-only post has no comments', async () => {
    const events: StreamEventMessage[] = [];
    const mockFetch = vi.fn(async (url: unknown) => {
      if (String(url).startsWith('https://r.jina.ai/')) {
        return new Response('Forbidden', { status: 403 });
      }
      throw new Error('LLM should not be called');
    });

    await handleSummarizeStart(
      { postMessage: (m) => events.push(m) },
      {
        type: 'START',
        post: {
          ...samplePost,
          selftext: '',
          extractableLinks: ['https://news.example.com/blocked'],
          extractableImages: [],
        },
        includeComments: false,
        includeLinks: true,
        includeImages: false,
        locale: 'en',
      },
      new AbortController().signal,
      {
        getSettingsImpl: async () => sampleSettings,
        fetchImpl: mockFetch as unknown as typeof fetch,
      }
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(events).toContainEqual({ type: 'LINK_UNAVAILABLE' });
    expect(events).toContainEqual({
      type: 'DONE',
      markdown: '',
      commentCount: 0,
    });
  });
});
