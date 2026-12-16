import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatSummaryMeta } from '@/entrypoints/reddit.content/summary-panel';
import { mountSummaryWidget } from '@/entrypoints/reddit.content/ui';
import { SETTINGS_STORAGE_KEY } from '@/lib/constants';
import * as redditExtractor from '@/lib/reddit-extractor';
import type { RedditPostData, StreamEventMessage } from '@/types/summary';

vi.mock('@/lib/preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/preferences')>();
  return {
    ...actual,
    getPreferences: async () => ({
      includeComments: true,
      includeLinks: true,
      includeImages: true,
      customPrompt: 'Clear, concise, factual English.',
      uiLanguage: 'auto' as const,
    }),
    savePreferences: async () => ({
      includeComments: true,
      includeLinks: true,
      includeImages: true,
      customPrompt: 'Clear, concise, factual English.',
      uiLanguage: 'auto' as const,
    }),
  };
});

const samplePostData: RedditPostData = {
  id: 'race1',
  canonicalUrl: 'https://www.reddit.com/r/tech/comments/race1',
  subreddit: 'r/tech',
  title: 'Race Test',
  author: 'alice',
  score: 12,
  flair: null,
  selftext: 'Body text',
  externalUrl: null,
  extractableLinks: [],
  extractableImages: [],
  crosspostFrom: null,
  totalComments: 0,
  comments: [],
  extractedCommentCount: 0,
  source: 'json',
};

function makePost(postId: string): HTMLElement {
  const post = document.createElement('shreddit-post');
  post.setAttribute('id', `t3_${postId}`);
  post.setAttribute('permalink', `/r/tech/comments/${postId}/title/`);
  const sr = post.attachShadow({ mode: 'open' });
  sr.innerHTML =
    '<div class="bar"><shreddit-post-share-button></shreddit-post-share-button></div>';
  return post;
}

describe('ui widget races, cache key & telemetry meta', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as { browser?: unknown }).browser;
    document.body.innerHTML = '';
  });

  it('does not open background port if cleanup happens during extractRedditPost', async () => {
    let resolveExtract!: (value: RedditPostData) => void;
    const extractSpy = vi.spyOn(redditExtractor, 'extractRedditPost').mockImplementation(
      () =>
        new Promise<RedditPostData>((resolve) => {
          resolveExtract = resolve;
        })
    );

    const connectMock = vi.fn();
    (globalThis as { browser?: unknown }).browser = {
      runtime: { connect: connectMock },
    };

    const container = document.createElement('div');
    const post = makePost('race1');
    document.body.append(post, container);

    const widget = mountSummaryWidget(
      container,
      { postId: 'race1', canonicalUrl: samplePostData.canonicalUrl },
      post
    );

    const triggerBtn = post.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-zen-reddit-summary-btn="true"]'
    );
    expect(triggerBtn).not.toBeNull();
    triggerBtn?.click();

    expect(extractSpy).toHaveBeenCalledTimes(1);
    widget.cleanup();
    resolveExtract(samplePostData);
    await Promise.resolve();
    await Promise.resolve();

    expect(connectMock).not.toHaveBeenCalled();
  });

  it('updates meta locale via storage.onChanged without a Regenerate button', async () => {
    vi.spyOn(redditExtractor, 'extractRedditPost').mockResolvedValue(samplePostData);

    const streamListeners: Array<(msg: StreamEventMessage) => void> = [];
    const storageListeners: Array<
      (changes: Record<string, { newValue?: unknown }>, areaName: string) => void
    > = [];
    const postMessage = vi.fn();
    const disconnect = vi.fn();
    (globalThis as { browser?: unknown }).browser = {
      storage: {
        onChanged: {
          addListener: (fn: (changes: Record<string, { newValue?: unknown }>, areaName: string) => void) =>
            storageListeners.push(fn),
          removeListener: vi.fn(),
        },
      },
      runtime: {
        connect: vi.fn(() => ({
          onMessage: { addListener: (fn: (msg: StreamEventMessage) => void) => streamListeners.push(fn) },
          onDisconnect: { addListener: vi.fn() },
          postMessage,
          disconnect,
        })),
      },
    };

    const container = document.createElement('div');
    const post = makePost('race1');
    document.body.append(post, container);

    const widget = mountSummaryWidget(
      container,
      { postId: 'race1', canonicalUrl: samplePostData.canonicalUrl },
      post
    );

    const triggerBtn = post.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-zen-reddit-summary-btn="true"]'
    );
    triggerBtn?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        includeComments: true,
        customPrompt: 'Clear, concise, factual English.',
        locale: 'en',
      })
    );

    streamListeners[0]?.({
      type: 'DONE',
      markdown: '### Post\nOK',
      commentCount: 0,
      model: 'google/gemini-flash-lite-latest',
      durationMs: 2400,
      usage: { promptTokens: 1120, completionTokens: 280, totalTokens: 1400 },
    });

    const reloadBtn = container.querySelector<HTMLButtonElement>('.rs-reload-btn');
    const metaTag = container.querySelector<HTMLDivElement>('.rs-meta-tag');
    const copyBtn = post.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-zen-reddit-summary-btn="true"]:nth-of-type(2)'
    );
    expect(triggerBtn?.style.minWidth).toBe('');
    expect(copyBtn?.style.minWidth).toBe('');
    expect(reloadBtn).toBeNull();
    expect(metaTag?.textContent).toBe('gemini-flash-lite · 1.4k · 2.4s');
    expect(metaTag?.title).toBe('1,120 in / 280 out tokens');

    storageListeners[0]?.(
      {
        [SETTINGS_STORAGE_KEY]: {
          newValue: {
            includeComments: true,
            includeLinks: true,
            includeImages: true,
            customPrompt: 'Summarize in French',
            uiLanguage: 'fr',
          },
        },
      },
      'local'
    );

    expect(triggerBtn?.textContent).toBe('Masquer');
    expect(metaTag?.title).toBe('1,120 entrée / 280 sortie tokens');

    widget.cleanup();
  });

  it('renders localized muted linkUnavailable section above Comments and updates on locale change', async () => {
    vi.spyOn(redditExtractor, 'extractRedditPost').mockResolvedValue(samplePostData);

    const streamListeners: Array<(msg: StreamEventMessage) => void> = [];
    const storageListeners: Array<
      (changes: Record<string, { newValue?: unknown }>, areaName: string) => void
    > = [];
    (globalThis as { browser?: unknown }).browser = {
      storage: {
        onChanged: {
          addListener: (
            fn: (changes: Record<string, { newValue?: unknown }>, areaName: string) => void
          ) => storageListeners.push(fn),
          removeListener: vi.fn(),
        },
      },
      runtime: {
        connect: vi.fn(() => ({
          onMessage: {
            addListener: (fn: (msg: StreamEventMessage) => void) =>
              streamListeners.push(fn),
          },
          onDisconnect: { addListener: vi.fn() },
          postMessage: vi.fn(),
          disconnect: vi.fn(),
        })),
      },
    };

    const container = document.createElement('div');
    const post = makePost('unavail1');
    document.body.append(post, container);

    const widget = mountSummaryWidget(
      container,
      { postId: 'unavail1', canonicalUrl: 'https://www.reddit.com/r/tech/comments/unavail1' },
      post
    );

    const triggerBtn = post.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-zen-reddit-summary-btn="true"]'
    );
    triggerBtn?.click();
    await Promise.resolve();
    await Promise.resolve();

    streamListeners[0]?.({ type: 'LINK_UNAVAILABLE' });
    streamListeners[0]?.({
      type: 'DONE',
      markdown: '### Comments\n- Key reaction',
      commentCount: 1,
    });

    const sections = container.querySelectorAll('.rs-section');
    expect(sections).toHaveLength(2);
    expect(sections[0]?.querySelector('.rs-heading')?.textContent).toBe('Link');
    expect(sections[0]?.querySelector('.rs-muted-note')?.textContent).toBe(
      'Content unavailable (paywall or blocked access).'
    );
    expect(sections[1]?.querySelector('.rs-heading')?.textContent).toBe('Comments');

    storageListeners[0]?.(
      {
        [SETTINGS_STORAGE_KEY]: {
          newValue: {
            includeComments: true,
            includeLinks: true,
            includeImages: true,
            customPrompt: 'En français naturel, clair, concis et factuel.',
            uiLanguage: 'fr',
          },
        },
      },
      'local'
    );

    const updatedSections = container.querySelectorAll('.rs-section');
    expect(updatedSections[0]?.querySelector('.rs-heading')?.textContent).toBe('Lien');
    expect(updatedSections[0]?.querySelector('.rs-muted-note')?.textContent).toBe(
      'Contenu inaccessible (paywall ou accès bloqué).'
    );

    widget.cleanup();
  });

  it('formats summary telemetry', () => {
    expect(
      formatSummaryMeta({
        model: 'qwen/qwen3.8-flash-latest',
        durationMs: 840,
        usage: { totalTokens: 450 },
      })
    ).toEqual({
      text: 'qwen3.8-flash · 0.5k · 0.8s',
      tooltip: '',
    });

    expect(
      formatSummaryMeta({
        model: 'qwen3.8-flash',
        durationMs: 2000,
        usage: { totalTokens: 2000 },
      })
    ).toEqual({
      text: 'qwen3.8-flash · 2k · 2s',
      tooltip: '',
    });

    expect(
      formatSummaryMeta({
        model: 'gemini-flash-lite',
        durationMs: 23_100,
        usage: { totalTokens: 40 },
      })
    ).toEqual({
      text: 'gemini-flash-lite · 0.1k · 23.1s',
      tooltip: '',
    });
  });

  it('retries summary when clicking Retry in the error box', async () => {
    vi.spyOn(redditExtractor, 'extractRedditPost').mockResolvedValue(samplePostData);

    const listeners: Array<(msg: StreamEventMessage) => void> = [];
    const connectMock = vi.fn(() => ({
      onMessage: { addListener: (fn: (msg: StreamEventMessage) => void) => listeners.push(fn) },
      onDisconnect: { addListener: vi.fn() },
      postMessage: vi.fn(),
      disconnect: vi.fn(),
    }));
    (globalThis as { browser?: unknown }).browser = {
      runtime: { connect: connectMock },
    };

    const container = document.createElement('div');
    const post = makePost('err1');
    document.body.append(post, container);

    const widget = mountSummaryWidget(
      container,
      { postId: 'err1', canonicalUrl: 'https://www.reddit.com/r/tech/comments/err1' },
      post
    );

    const triggerBtn = post.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-zen-reddit-summary-btn="true"]'
    );
    triggerBtn?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(connectMock).toHaveBeenCalledTimes(1);
    listeners[0]?.({ type: 'ERROR', code: 'NETWORK_ERROR', message: 'Network failed' });

    const errorBox = container.querySelector('.rs-error');
    const retryBtn = errorBox?.querySelector<HTMLButtonElement>('.rs-foot-btn');
    expect(errorBox?.textContent).toContain('Network failed');
    expect(retryBtn?.textContent).toBe('Retry');

    retryBtn?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(connectMock).toHaveBeenCalledTimes(2);
    listeners[1]?.({ type: 'DONE', markdown: 'Recovered summary', commentCount: 0 });
    expect(container.querySelector('.rs-error')).toBeNull();
    expect(container.textContent).toContain('Recovered summary');

    widget.cleanup();
  });

  it('freeze preserves rendered summary while disabling interaction and cleanup removes DOM', async () => {
    vi.spyOn(redditExtractor, 'extractRedditPost').mockResolvedValue(samplePostData);

    const listeners: Array<(msg: StreamEventMessage) => void> = [];
    const disconnect = vi.fn();
    (globalThis as { browser?: unknown }).browser = {
      runtime: {
        connect: vi.fn(() => ({
          onMessage: { addListener: (fn: (msg: StreamEventMessage) => void) => listeners.push(fn) },
          onDisconnect: { addListener: vi.fn() },
          postMessage: vi.fn(),
          disconnect,
        })),
      },
    };

    const container = document.createElement('div');
    const post = makePost('freeze1');
    document.body.append(post, container);

    const widget = mountSummaryWidget(
      container,
      { postId: 'freeze1', canonicalUrl: 'https://www.reddit.com/r/tech/comments/freeze1' },
      post
    );

    const triggerBtn = post.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-zen-reddit-summary-btn="true"]'
    );
    triggerBtn?.click();
    await Promise.resolve();
    await Promise.resolve();

    listeners[0]?.({ type: 'CHUNK', delta: 'Visible text' });
    listeners[0]?.({ type: 'DONE', markdown: 'Visible text', commentCount: 0 });
    expect(container.textContent).toContain('Visible text');

    widget.freeze();
    expect(container.textContent).toContain('Visible text');
    expect(container.querySelector<HTMLElement>('.rs-root')?.style.pointerEvents).toBe('none');
    const frozenButtons = post.shadowRoot?.querySelectorAll<HTMLButtonElement>(
      '[data-zen-reddit-summary-frozen="true"]'
    );
    expect(frozenButtons?.length).toBe(2);

    widget.cleanup();
    expect(container.querySelector('.rs-root')).toBeNull();
    expect(post.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length).toBe(
      0
    );
  });
});
