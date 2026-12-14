import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CUSTOM_PROMPT, LLM_PROVIDER_PRESETS } from '@/lib/constants';
import {
  buildReasoningOffParams,
  clearUnsupportedReasoningCache,
  LlmClientError,
  parseSseLines,
  streamChatCompletion,
  streamWithFallback,
} from '@/lib/llm-client';
import type { ExtensionSettings } from '@/types/summary';

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

const ROLE_CHUNK =
  'data: {"model":"gemini-flash-lite-latest","choices":[{"delta":{"role":"assistant","content":""}}]}\n\n';
const ERROR_CHUNK =
  'data: {"error":{"message":"ServiceUnavailableError","type":null,"code":"503"}}\n\n';
const OK_FALLBACK_CHUNK =
  'data: {"model":"qwen3.8-flash","choices":[{"delta":{"content":"Summary OK"},"finish_reason":"stop"}],"usage":{"prompt_tokens":120,"completion_tokens":30,"total_tokens":150}}\n\ndata: [DONE]\n\n';

const baseSettings: ExtensionSettings = {
  primary: {
    provider: 'gemini',
    baseUrl: LLM_PROVIDER_PRESETS.gemini.baseUrl,
    apiKey: 'AIza-test',
    model: 'gemini-flash-lite-latest',
  },
  fallback: {
    enabled: true,
    provider: 'custom',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    apiKey: 'sk-fallback',
    model: 'qwen3.8-flash',
  },
  includeComments: true,
  includeLinks: true,
  includeImages: true,
  customPrompt: DEFAULT_CUSTOM_PROMPT,
  uiLanguage: 'auto',
};

describe('llm-client', () => {
  beforeEach(() => {
    clearUnsupportedReasoningCache();
  });

  it('builds reasoning-off params and retries once without them on HTTP 400', async () => {
    expect(
      buildReasoningOffParams('https://dashscope-intl.aliyuncs.com/compatible-mode/v1')
    ).toEqual({ enable_thinking: false });
    expect(buildReasoningOffParams(LLM_PROVIDER_PRESETS.gemini.baseUrl)).toEqual({
      reasoning_effort: 'none',
    });

    const seenBodies: Array<Record<string, unknown>> = [];
    const mockFetch = async (_url: unknown, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body)) as Record<string, unknown>;
      seenBodies.push(parsed);
      if ('reasoning_effort' in parsed) {
        return new Response('Unsupported reasoning_effort', { status: 400 });
      }
      return sseResponse([OK_FALLBACK_CHUNK]);
    };

    const res1 = await streamChatCompletion(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'gpt-4.1-mini',
      },
      [{ role: 'user', content: 'Test' }],
      { onDelta: () => undefined },
      undefined,
      mockFetch as typeof fetch
    );
    expect(res1.content).toBe('Summary OK');
    expect(seenBodies).toHaveLength(2);
    expect(seenBodies[0]?.reasoning_effort).toBe('none');
    expect('reasoning_effort' in (seenBodies[1] ?? {})).toBe(false);

    const res2 = await streamChatCompletion(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'gpt-4.1-mini',
      },
      [{ role: 'user', content: 'Test' }],
      { onDelta: () => undefined },
      undefined,
      mockFetch as typeof fetch
    );
    expect(res2.content).toBe('Summary OK');
    expect(seenBodies).toHaveLength(3);
  });

  it('parses CRLF, heartbeats, finish_reason, array errors, usage chunks and [DONE]', () => {
    const parsed = parseSseLines(
      'data: keepalive\r\ndata: {"choices":[{"delta":{"content":"Hi"},"finish_reason":"stop"}]}\r\ndata: {"model":"m1","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}\r\ndata: [{"error":{"message":"Quota"}}]\r\ndata: [DONE]\r\npartial'
    );
    expect(parsed.events).toEqual([
      {
        type: 'delta',
        content: 'Hi',
        model: undefined,
        finishReason: 'stop',
        usage: undefined,
      },
      {
        type: 'usage',
        model: 'm1',
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      },
      { type: 'error', message: 'Quota' },
      { type: 'done' },
    ]);
    expect(parsed.remainder).toBe('partial');
  });

  it('throws typed error on HTTP 429 and classifies HTTP 400 as BAD_REQUEST without retry', async () => {
    const mock429 = async () => new Response('Too many requests', { status: 429 });
    await expect(
      streamChatCompletion(
        baseSettings.primary,
        [{ role: 'user', content: 'Test' }],
        { onDelta: () => undefined },
        undefined,
        mock429 as typeof fetch
      )
    ).rejects.toMatchObject({
      name: 'LlmClientError',
      code: 'RATE_LIMITED',
    } satisfies Partial<LlmClientError>);

    const calledModels: string[] = [];
    const mock400 = async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      calledModels.push(body.model);
      return new Response('Bad request', { status: 400 });
    };
    await expect(
      streamWithFallback(
        baseSettings,
        [{ role: 'user', content: 'Test' }],
        () => undefined,
        undefined,
        mock400 as typeof fetch
      )
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(calledModels).toEqual([
      'gemini-flash-lite-latest',
      'gemini-flash-lite-latest',
    ]);
  });

  it('switches to fallback endpoint on 503 error and returns usage telemetry', async () => {
    const calls: Array<{
      url: string;
      auth: string | null;
      model: string;
      includeUsage?: boolean;
    }> = [];
    const mockFetch = async (url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        stream_options?: { include_usage?: boolean };
      };
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(url),
        auth: headers.get('Authorization'),
        model: body.model,
        includeUsage: body.stream_options?.include_usage,
      });
      return body.model === 'gemini-flash-lite-latest'
        ? sseResponse([ROLE_CHUNK, ERROR_CHUNK])
        : sseResponse([OK_FALLBACK_CHUNK]);
    };

    const chunks: string[] = [];
    const result = await streamWithFallback(
      baseSettings,
      [{ role: 'user', content: 'Test' }],
      (c) => chunks.push(c),
      undefined,
      mockFetch as typeof fetch
    );

    expect(calls).toEqual([
      {
        url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
        auth: 'Bearer AIza-test',
        model: 'gemini-flash-lite-latest',
        includeUsage: true,
      },
      {
        url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
        auth: 'Bearer sk-fallback',
        model: 'qwen3.8-flash',
        includeUsage: true,
      },
    ]);
    expect(result.content).toBe('Summary OK');
    expect(result.model).toBe('qwen3.8-flash');
    expect(result.usage).toEqual({
      promptTokens: 120,
      completionTokens: 30,
      totalTokens: 150,
    });
    expect(chunks.join('')).toBe('Summary OK');
  });

  it('accepts stream ending with finish_reason and trailing usage chunk without [DONE]', async () => {
    const mockFetch = async () =>
      sseResponse([
        'data: {"model":"gemini-flash-lite-latest","choices":[{"delta":{"content":"Complete"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":40,"completion_tokens":12,"total_tokens":52}}\n\n',
      ]);

    const result = await streamWithFallback(
      {
        ...baseSettings,
        fallback: { ...baseSettings.fallback, enabled: false },
      },
      [{ role: 'user', content: 'Test' }],
      () => undefined,
      undefined,
      mockFetch as typeof fetch
    );

    expect(result.content).toBe('Complete');
    expect(result.usage).toEqual({
      promptTokens: 40,
      completionTokens: 12,
      totalTokens: 52,
    });
  });

  it('does not retry when fallback is disabled', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      return new Response('Rate limited', { status: 429 });
    };

    await expect(
      streamWithFallback(
        {
          ...baseSettings,
          fallback: { ...baseSettings.fallback, enabled: false },
        },
        [{ role: 'user', content: 'Test' }],
        () => undefined,
        undefined,
        mockFetch as typeof fetch
      )
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(calls).toBe(1);
  });

  it('retries on mid-stream error with onReset or truncated stream without finish_reason', async () => {
    let resetCalled = false;
    const calls: string[] = [];
    const mockMidStream = async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      calls.push(body.model);
      return body.model === 'gemini-flash-lite-latest'
        ? sseResponse([
            'data: {"choices":[{"delta":{"content":"Start"}}]}\n\n',
            ERROR_CHUNK.trimEnd(),
          ])
        : sseResponse([OK_FALLBACK_CHUNK]);
    };

    const res1 = await streamWithFallback(
      baseSettings,
      [{ role: 'user', content: 'Test' }],
      () => undefined,
      undefined,
      mockMidStream as typeof fetch,
      () => {
        resetCalled = true;
      }
    );
    expect(calls).toEqual(['gemini-flash-lite-latest', 'qwen3.8-flash']);
    expect(resetCalled).toBe(true);
    expect(res1.content).toBe('Summary OK');

    const truncatedCalls: string[] = [];
    const mockTruncated = async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      truncatedCalls.push(body.model);
      return body.model === 'gemini-flash-lite-latest'
        ? sseResponse(['data: {"choices":[{"delta":{"content":"Truncated"}}]}\n\n'])
        : sseResponse([OK_FALLBACK_CHUNK]);
    };

    const res2 = await streamWithFallback(
      baseSettings,
      [{ role: 'user', content: 'Test' }],
      () => undefined,
      undefined,
      mockTruncated as typeof fetch
    );
    expect(truncatedCalls).toEqual(['gemini-flash-lite-latest', 'qwen3.8-flash']);
    expect(res2.content).toBe('Summary OK');
  });

  it('omits Authorization header when apiKey is empty in Custom mode', async () => {
    let hasAuthHeader = true;
    const mockFetch = async (_url: unknown, init?: RequestInit) => {
      hasAuthHeader = new Headers(init?.headers).has('Authorization');
      return sseResponse([OK_FALLBACK_CHUNK]);
    };

    await streamWithFallback(
      {
        ...baseSettings,
        primary: {
          provider: 'custom',
          baseUrl: 'http://localhost:11434/v1',
          apiKey: '',
          model: 'llama3.2',
        },
        fallback: { ...baseSettings.fallback, enabled: false },
      },
      [{ role: 'user', content: 'Test' }],
      () => undefined,
      undefined,
      mockFetch as typeof fetch
    );

    expect(hasAuthHeader).toBe(false);
  });

  it('throws ABORTED when signal aborts mid-stream', async () => {
    const controller = new AbortController();
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(
          encoder.encode('data: {"choices":[{"delta":{"content":"Partial"}}]}\n\n')
        );
      },
    });
    const mockFetch = async () =>
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });

    const promise = streamChatCompletion(
      baseSettings.primary,
      [{ role: 'user', content: 'Test' }],
      {
        onDelta: () => {
          controller.abort();
        },
      },
      controller.signal,
      mockFetch as typeof fetch
    );

    await expect(promise).rejects.toMatchObject({ code: 'ABORTED' });
  });
});
