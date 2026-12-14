import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_OPENAI_BASE_URL,
} from '@/lib/constants';
import { validateAndBuildLlmSettings } from '@/lib/settings-form';

const disabledFallback = {
  enabled: false,
  provider: 'custom' as const,
  baseUrl: '',
  apiKey: '',
  model: '',
};

describe('settings-form', () => {
  it('validates Google Gemini with default model and no custom origin', () => {
    const missingKey = validateAndBuildLlmSettings({
      primary: {
        provider: 'gemini',
        baseUrl: GEMINI_OPENAI_BASE_URL,
        apiKey: '   ',
        model: '',
      },
      fallback: disabledFallback,
    });
    expect(missingKey).toEqual({
      ok: false,
      error: 'Google Gemini API key is required for primary model.',
    });

    const valid = validateAndBuildLlmSettings({
      primary: {
        provider: 'gemini',
        baseUrl: GEMINI_OPENAI_BASE_URL,
        apiKey: '  AIza-secret  ',
        model: '',
      },
      fallback: disabledFallback,
    });
    expect(valid).toEqual({
      ok: true,
      settings: {
        primary: {
          provider: 'gemini',
          baseUrl: GEMINI_OPENAI_BASE_URL,
          apiKey: 'AIza-secret',
          model: DEFAULT_GEMINI_MODEL,
        },
        fallback: disabledFallback,
      },
      customOrigins: [],
    });
  });

  it('validates Custom (optional key) and extracts origin permission', () => {
    const valid = validateAndBuildLlmSettings({
      primary: {
        provider: 'custom',
        baseUrl: 'http://localhost:11434/v1/chat/completions',
        apiKey: '',
        model: 'llama3.2',
      },
      fallback: disabledFallback,
    });
    expect(valid).toEqual({
      ok: true,
      settings: {
        primary: {
          provider: 'custom',
          baseUrl: 'http://localhost:11434/v1',
          apiKey: '',
          model: 'llama3.2',
        },
        fallback: disabledFallback,
      },
      customOrigins: ['http://localhost:11434/*'],
    });
  });

  it('ignores incomplete fallback when disabled and validates + deduplicates when enabled', () => {
    const disabledWithPartialData = validateAndBuildLlmSettings({
      primary: {
        provider: 'gemini',
        baseUrl: GEMINI_OPENAI_BASE_URL,
        apiKey: 'AIza-secret',
        model: 'gemini-flash-lite-latest',
      },
      fallback: {
        enabled: false,
        provider: 'custom',
        baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
        apiKey: 'sk-saved-but-off',
        model: '',
      },
    });
    expect(disabledWithPartialData).toEqual({
      ok: true,
      settings: {
        primary: {
          provider: 'gemini',
          baseUrl: GEMINI_OPENAI_BASE_URL,
          apiKey: 'AIza-secret',
          model: 'gemini-flash-lite-latest',
        },
        fallback: {
          enabled: false,
          provider: 'custom',
          baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
          apiKey: 'sk-saved-but-off',
          model: '',
        },
      },
      customOrigins: [],
    });

    const enabledInvalid = validateAndBuildLlmSettings({
      primary: {
        provider: 'gemini',
        baseUrl: GEMINI_OPENAI_BASE_URL,
        apiKey: 'AIza-secret',
        model: 'gemini-flash-lite-latest',
      },
      fallback: {
        enabled: true,
        provider: 'gemini',
        baseUrl: GEMINI_OPENAI_BASE_URL,
        apiKey: '',
        model: 'gemini-2.5-flash',
      },
    });
    expect(enabledInvalid.ok).toBe(false);

    const complete = validateAndBuildLlmSettings({
      primary: {
        provider: 'custom',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-1',
        model: 'm1',
      },
      fallback: {
        enabled: true,
        provider: 'custom',
        baseUrl: 'https://api.example.com/v2/',
        apiKey: 'sk-2',
        model: 'm2',
      },
    });
    expect(complete).toEqual({
      ok: true,
      settings: {
        primary: {
          provider: 'custom',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-1',
          model: 'm1',
        },
        fallback: {
          enabled: true,
          provider: 'custom',
          baseUrl: 'https://api.example.com/v2',
          apiKey: 'sk-2',
          model: 'm2',
        },
      },
      customOrigins: ['https://api.example.com/*'],
    });
  });
});
