import {
  BUILT_IN_LLM_ORIGINS,
  LLM_PROVIDER_PRESETS,
} from '@/lib/constants';
import { getMessages, type UiLocale, type UiMessages } from '@/lib/i18n';
import {
  normalizeLlmBaseUrl,
  toOriginPermissionPattern,
} from '@/lib/storage';
import { parseHttpUrl } from '@/lib/url-safety';
import type {
  FallbackLlmConfig,
  LlmSettings,
  LlmSlotConfig,
} from '@/types/summary';

export interface SettingsFormInput {
  primary: LlmSlotConfig;
  fallback: FallbackLlmConfig;
}

export type SettingsValidationResult =
  | {
      ok: true;
      settings: LlmSettings;
      customOrigins: string[];
    }
  | {
      ok: false;
      error: string;
    };

function collectCustomOrigins(
  primary: LlmSlotConfig,
  fallback: FallbackLlmConfig
): string[] {
  const candidates = [primary.baseUrl];
  if (fallback.enabled) {
    candidates.push(fallback.baseUrl);
  }
  const origins = new Set<string>();
  for (const url of candidates) {
    const parsed = parseHttpUrl(url);
    if (!parsed || BUILT_IN_LLM_ORIGINS.has(parsed.origin)) {
      continue;
    }
    const pattern = toOriginPermissionPattern(url);
    if (pattern) {
      origins.add(pattern);
    }
  }
  return Array.from(origins);
}

function validateLlmSlot(
  slot: LlmSlotConfig,
  roleLabel: 'primary' | 'fallback',
  messages: UiMessages
): { ok: true; slot: LlmSlotConfig } | { ok: false; error: string } {
  const preset = LLM_PROVIDER_PRESETS[slot.provider];
  const apiKey = slot.apiKey.trim();
  const rawModel = slot.model.trim();
  const baseUrl =
    slot.provider === 'custom'
      ? normalizeLlmBaseUrl(slot.baseUrl)
      : preset.baseUrl;

  if (!baseUrl) {
    return {
      ok: false,
      error: messages.invalidBaseUrl(roleLabel),
    };
  }
  if (preset.requiresKey && !apiKey) {
    return {
      ok: false,
      error: messages.missingProviderApiKey(preset.label, roleLabel),
    };
  }
  const model = rawModel || preset.defaultModel;
  if (!model) {
    return {
      ok: false,
      error: messages.missingModelName(roleLabel),
    };
  }

  return {
    ok: true,
    slot: {
      provider: slot.provider,
      baseUrl,
      apiKey,
      model,
    },
  };
}

function sanitizeDisabledFallback(fallback: FallbackLlmConfig): FallbackLlmConfig {
  const preset = LLM_PROVIDER_PRESETS[fallback.provider];
  return {
    enabled: false,
    provider: fallback.provider,
    baseUrl:
      fallback.provider === 'custom'
        ? normalizeLlmBaseUrl(fallback.baseUrl)
        : preset.baseUrl,
    apiKey: fallback.apiKey.trim(),
    model: fallback.model.trim(),
  };
}

export function validateAndBuildLlmSettings(
  input: SettingsFormInput,
  locale: UiLocale = 'en'
): SettingsValidationResult {
  const messages = getMessages(locale);
  const primaryResult = validateLlmSlot(input.primary, 'primary', messages);
  if (!primaryResult.ok) {
    return primaryResult;
  }

  let fallback: FallbackLlmConfig;
  if (input.fallback.enabled) {
    const fallbackResult = validateLlmSlot(input.fallback, 'fallback', messages);
    if (!fallbackResult.ok) {
      return fallbackResult;
    }
    fallback = {
      enabled: true,
      ...fallbackResult.slot,
    };
  } else {
    fallback = sanitizeDisabledFallback(input.fallback);
  }

  return {
    ok: true,
    settings: {
      primary: primaryResult.slot,
      fallback,
    },
    customOrigins: collectCustomOrigins(primaryResult.slot, fallback),
  };
}
