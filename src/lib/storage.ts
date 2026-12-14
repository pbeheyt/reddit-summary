import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_OPENAI_BASE_URL,
  LLM_PROVIDER_PRESETS,
  SETTINGS_STORAGE_KEY,
} from '@/lib/constants';
import { asPlainRecord, readNonEmptyString } from '@/lib/guards';
import {
  DEFAULT_PREFERENCES,
  enqueueStorageWrite,
  getDefaultStorageBackend,
  normalizePreferences,
  type StorageBackend,
} from '@/lib/preferences';
import { parseHttpUrl } from '@/lib/url-safety';
import type {
  ExtensionSettings,
  FallbackLlmConfig,
  LlmProviderPreset,
  LlmSettings,
  LlmSlotConfig,
} from '@/types/summary';

export const DEFAULT_LLM_SETTINGS: LlmSettings = {
  primary: {
    provider: 'gemini',
    baseUrl: GEMINI_OPENAI_BASE_URL,
    apiKey: '',
    model: DEFAULT_GEMINI_MODEL,
  },
  fallback: {
    enabled: false,
    provider: 'custom',
    baseUrl: '',
    apiKey: '',
    model: '',
  },
};

export function normalizeLlmBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  const parsed = parseHttpUrl(trimmed);
  if (!parsed) {
    return '';
  }
  let pathname = parsed.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/chat\/completions$/i, '');
  return `${parsed.origin}${pathname}`;
}

export function toOriginPermissionPattern(baseUrl: string): string | null {
  const parsed = parseHttpUrl(baseUrl.trim());
  return parsed ? `${parsed.origin}/*` : null;
}

export function inferProviderPreset(baseUrl: string): LlmProviderPreset {
  const normalized = normalizeLlmBaseUrl(baseUrl).toLowerCase();
  if (!normalized) {
    return 'custom';
  }
  for (const preset of Object.values(LLM_PROVIDER_PRESETS)) {
    if (preset.id !== 'custom' && preset.baseUrl.toLowerCase() === normalized) {
      return preset.id;
    }
  }
  return 'custom';
}

function isKnownProviderPreset(raw: unknown): raw is LlmProviderPreset {
  return typeof raw === 'string' && Object.hasOwn(LLM_PROVIDER_PRESETS, raw);
}

function normalizeLlmSlot(
  raw: unknown,
  defaultProvider: LlmProviderPreset,
  useDefaultModelWhenEmpty: boolean
): LlmSlotConfig {
  const record = asPlainRecord(raw);
  const rawBaseUrl = normalizeLlmBaseUrl(record?.baseUrl);
  const hasExplicitBaseUrl =
    typeof record?.baseUrl === 'string' && record.baseUrl.trim().length > 0;
  const provider = isKnownProviderPreset(record?.provider)
    ? record.provider
    : rawBaseUrl
      ? inferProviderPreset(rawBaseUrl)
      : hasExplicitBaseUrl
        ? 'custom'
        : defaultProvider;
  const preset = LLM_PROVIDER_PRESETS[provider];
  const apiKey = typeof record?.apiKey === 'string' ? record.apiKey.trim() : '';
  const rawModel = typeof record?.model === 'string' ? record.model.trim() : '';
  const baseUrl = provider === 'custom' ? rawBaseUrl : preset.baseUrl;
  const model =
    useDefaultModelWhenEmpty && !rawModel && preset.defaultModel
      ? preset.defaultModel
      : rawModel;

  return {
    provider,
    baseUrl,
    apiKey,
    model,
  };
}

function normalizeFallbackLlm(raw: unknown): FallbackLlmConfig {
  const record = asPlainRecord(raw);
  if (!record) {
    return { ...DEFAULT_LLM_SETTINGS.fallback };
  }
  const slot = normalizeLlmSlot(record, 'custom', false);
  const enabled =
    typeof record.enabled === 'boolean'
      ? record.enabled
      : Boolean(slot.baseUrl && slot.model);
  return {
    enabled,
    ...slot,
  };
}

export function isLlmSlotConfigured(slot: LlmSlotConfig): boolean {
  if (!normalizeLlmBaseUrl(slot.baseUrl) || !slot.model.trim()) {
    return false;
  }
  if (LLM_PROVIDER_PRESETS[slot.provider].requiresKey && !slot.apiKey.trim()) {
    return false;
  }
  return true;
}

export function isPrimaryLlmConfigured(primary: LlmSlotConfig): boolean {
  return isLlmSlotConfigured(primary);
}

export function isFallbackActive(fallback: FallbackLlmConfig): boolean {
  return fallback.enabled && isLlmSlotConfigured(fallback);
}

export async function getSettings(
  backend: StorageBackend | null = getDefaultStorageBackend()
): Promise<ExtensionSettings> {
  if (!backend) {
    return {
      primary: { ...DEFAULT_LLM_SETTINGS.primary },
      fallback: { ...DEFAULT_LLM_SETTINGS.fallback },
      ...DEFAULT_PREFERENCES,
    };
  }
  const result = await backend.get([SETTINGS_STORAGE_KEY]);
  const stored = asPlainRecord(result[SETTINGS_STORAGE_KEY]);
  return {
    primary: normalizeLlmSlot(stored?.primary, 'gemini', true),
    fallback: normalizeFallbackLlm(stored?.fallback),
    ...normalizePreferences(stored),
  };
}

export async function saveLlmSettings(
  llm: LlmSettings,
  backend: StorageBackend | null = getDefaultStorageBackend()
): Promise<LlmSettings> {
  const normalized: LlmSettings = {
    primary: normalizeLlmSlot(llm.primary, 'gemini', false),
    fallback: normalizeFallbackLlm(llm.fallback),
  };
  if (!backend) {
    return normalized;
  }

  return enqueueStorageWrite(async () => {
    const result = await backend.get([SETTINGS_STORAGE_KEY]);
    const existing = asPlainRecord(result[SETTINGS_STORAGE_KEY]);
    const currentPrefs = normalizePreferences(existing);
    await backend.set({
      [SETTINGS_STORAGE_KEY]: {
        ...currentPrefs,
        ...normalized,
      },
    });
    return normalized;
  });
}

export function getPresetModelOrDefault(
  provider: LlmProviderPreset,
  currentModel: string
): string {
  const trimmed = currentModel.trim();
  const nextPreset = LLM_PROVIDER_PRESETS[provider];
  if (!trimmed) {
    return nextPreset.defaultModel;
  }
  const matchesOtherDefault = Object.values(LLM_PROVIDER_PRESETS).some(
    (preset) => preset.id !== provider && preset.defaultModel === trimmed
  );
  if (matchesOtherDefault) {
    return nextPreset.defaultModel;
  }
  return readNonEmptyString(trimmed, nextPreset.defaultModel);
}
