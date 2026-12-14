import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CUSTOM_PROMPT,
  DEFAULT_GEMINI_MODEL,
  GEMINI_OPENAI_BASE_URL,
  SETTINGS_STORAGE_KEY,
} from '@/lib/constants';
import {
  getPreferences,
  savePreferences,
  type StorageBackend,
} from '@/lib/preferences';
import {
  DEFAULT_LLM_SETTINGS,
  getSettings,
  normalizeLlmBaseUrl,
  saveLlmSettings,
  toOriginPermissionPattern,
} from '@/lib/storage';

function createMemoryStorage(): StorageBackend {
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

describe('storage & preferences', () => {
  it('normalizes LLM base URLs without stripping /v1 and builds origin patterns', () => {
    expect(
      normalizeLlmBaseUrl('https://generativelanguage.googleapis.com/v1beta/openai/')
    ).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
    expect(
      normalizeLlmBaseUrl('  https://api.openai.com/v1/chat/completions/  ')
    ).toBe('https://api.openai.com/v1');
    expect(normalizeLlmBaseUrl('https://openrouter.ai/api/v1')).toBe(
      'https://openrouter.ai/api/v1'
    );
    expect(normalizeLlmBaseUrl('')).toBe('');
    expect(normalizeLlmBaseUrl('javascript:alert(1)')).toBe('');

    expect(
      toOriginPermissionPattern('https://dashscope-intl.aliyuncs.com/compatible-mode/v1')
    ).toBe('https://dashscope-intl.aliyuncs.com/*');
    expect(toOriginPermissionPattern('ftp://bad.example')).toBeNull();
  });

  it('handles corrupted storage safely and migrates v0.10.0 fallback entries', async () => {
    const backend = createMemoryStorage();
    await backend.set({
      [SETTINGS_STORAGE_KEY]: {
        primary: 42,
        fallback: { baseUrl: 'ftp://bad', model: 'qwen' },
        includeComments: 'yes',
      },
    });

    const loaded = await getSettings(backend);
    expect(loaded.primary).toEqual({
      provider: 'gemini',
      baseUrl: GEMINI_OPENAI_BASE_URL,
      apiKey: '',
      model: DEFAULT_GEMINI_MODEL,
    });
    expect(loaded.fallback).toEqual({
      enabled: false,
      provider: 'custom',
      baseUrl: '',
      apiKey: '',
      model: 'qwen',
    });
    expect(loaded.includeComments).toBe(true);
    expect(loaded.customPrompt).toBe(DEFAULT_CUSTOM_PROMPT);

    await backend.set({
      [SETTINGS_STORAGE_KEY]: {
        fallback: {
          baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
          apiKey: 'sk-legacy',
          model: 'qwen3.8-flash',
        },
      },
    });
    const migrated = await getSettings(backend);
    expect(migrated.fallback).toEqual({
      enabled: true,
      provider: 'custom',
      baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      apiKey: 'sk-legacy',
      model: 'qwen3.8-flash',
    });
  });

  it('preserves UI preferences and LLM config across concurrent writes', async () => {
    const backend = createMemoryStorage();
    await backend.set({
      [SETTINGS_STORAGE_KEY]: {
        gatewayUrl: 'http://legacy.invalid',
        websearchUrl: 'http://legacy.invalid',
      },
    });

    await Promise.all([
      saveLlmSettings(
        {
          primary: {
            provider: 'gemini',
            baseUrl: GEMINI_OPENAI_BASE_URL,
            apiKey: 'AIza-test',
            model: 'gemini-2.5-flash',
          },
          fallback: {
            enabled: true,
            provider: 'custom',
            baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
            apiKey: 'sk-qwen',
            model: 'qwen3.8-flash',
          },
        },
        backend
      ),
      savePreferences({ includeLinks: false, customPrompt: 'In French' }, backend),
      savePreferences({ includeComments: false, includeImages: false }, backend),
    ]);

    const prefs = await getPreferences(backend);
    expect(prefs).toEqual({
      includeComments: false,
      includeLinks: false,
      includeImages: false,
      customPrompt: 'In French',
      uiLanguage: 'auto',
    });

    await savePreferences({ uiLanguage: 'fr' }, backend);
    expect((await getPreferences(backend)).uiLanguage).toBe('fr');

    const settings = await getSettings(backend);
    expect(settings.primary.apiKey).toBe('AIza-test');
    expect(settings.primary.model).toBe('gemini-2.5-flash');
    expect(settings.fallback).toEqual({
      enabled: true,
      provider: 'custom',
      baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      apiKey: 'sk-qwen',
      model: 'qwen3.8-flash',
    });
    expect(settings.includeLinks).toBe(false);
    expect(settings.includeComments).toBe(false);
    expect(settings.includeImages).toBe(false);
    expect(settings.customPrompt).toBe('In French');

    expect(DEFAULT_LLM_SETTINGS.fallback.enabled).toBe(false);
  });
});
