import { describe, expect, it, vi } from 'vitest';
import { GEMINI_OPENAI_BASE_URL } from '@/lib/constants';
import { verifyLlmSlot } from '@/lib/endpoint-verifier';
import { getMessages } from '@/lib/i18n';
import type { LlmSlotConfig } from '@/types/summary';

const en = getMessages('en');

const geminiSlot: LlmSlotConfig = {
  provider: 'gemini',
  baseUrl: GEMINI_OPENAI_BASE_URL,
  apiKey: 'AIza-test',
  model: 'gemini-flash-lite-latest',
};

describe('verifyLlmSlot', () => {
  it('returns ok when /models lists the configured model (normalizing models/ prefix)', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ data: [{ id: 'models/gemini-flash-lite-latest' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const status = await verifyLlmSlot(
      geminiSlot,
      en,
      fetchMock as unknown as typeof fetch
    );
    expect(status).toEqual({ state: 'ok', text: en.verifyOk });
    expect(fetchMock).toHaveBeenCalledWith(
      `${GEMINI_OPENAI_BASE_URL}/models`,
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer AIza-test' },
      })
    );
  });

  it('returns warn when key is accepted but model is absent from /models', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ id: 'qwen3.8-flash' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const status = await verifyLlmSlot(
      {
        provider: 'custom',
        baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
        apiKey: 'sk-test',
        model: 'qwen3.8-flah',
      },
      en,
      fetchMock as unknown as typeof fetch
    );
    expect(status).toEqual({ state: 'warn', text: en.verifyModelNotFound });
  });

  it('returns error on 401/403, neutral on 404, and warn on network failure', async () => {
    const unauth = await verifyLlmSlot(
      geminiSlot,
      en,
      vi.fn(async () => new Response('Unauthorized', { status: 401 })) as unknown as typeof fetch
    );
    expect(unauth).toEqual({ state: 'error', text: en.verifyInvalidKey });

    const unsupported = await verifyLlmSlot(
      geminiSlot,
      en,
      vi.fn(async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch
    );
    expect(unsupported).toEqual({ state: 'neutral', text: en.verifyUnsupported });

    const unreachable = await verifyLlmSlot(
      geminiSlot,
      en,
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }) as unknown as typeof fetch
    );
    expect(unreachable).toEqual({ state: 'warn', text: en.verifyUnreachable });
  });
});
