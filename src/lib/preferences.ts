import { createAsyncQueue } from '@/lib/async-queue';
import {
  DEFAULT_CUSTOM_PROMPT,
  MAX_CUSTOM_PROMPT_CHARS,
  SETTINGS_STORAGE_KEY,
} from '@/lib/constants';
import { asPlainRecord } from '@/lib/guards';
import {
  getDefaultCustomPrompt,
  resolveUiLocale,
  type UiLanguageSetting,
  type UiLocale,
} from '@/lib/i18n';
import type { UserPreferences } from '@/types/summary';

export interface StorageBackend {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  includeComments: true,
  includeLinks: true,
  includeImages: true,
  customPrompt: DEFAULT_CUSTOM_PROMPT,
  uiLanguage: 'auto',
};

export function getDefaultPreferences(
  locale?: UiLocale,
  uiLanguage: UiLanguageSetting = 'auto'
): UserPreferences {
  const resolvedLocale = locale ?? resolveUiLocale(uiLanguage);
  return {
    includeComments: true,
    includeLinks: true,
    includeImages: true,
    customPrompt: getDefaultCustomPrompt(resolvedLocale),
    uiLanguage,
  };
}

export const enqueueStorageWrite = createAsyncQueue();

function normalizeCustomPrompt(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  return raw.slice(0, MAX_CUSTOM_PROMPT_CHARS);
}

function normalizeUiLanguage(
  raw: unknown,
  fallback: UiLanguageSetting
): UiLanguageSetting {
  if (
    raw === 'auto' ||
    raw === 'en' ||
    raw === 'fr' ||
    raw === 'es' ||
    raw === 'de'
  ) {
    return raw;
  }
  return fallback;
}

export function normalizePreferences(
  source: Record<string, unknown> | null,
  base?: UserPreferences
): UserPreferences {
  const uiLanguage = normalizeUiLanguage(
    source?.uiLanguage,
    base?.uiLanguage ?? 'auto'
  );
  const resolvedBase = base ?? getDefaultPreferences(resolveUiLocale(uiLanguage), uiLanguage);
  return {
    includeComments:
      typeof source?.includeComments === 'boolean'
        ? source.includeComments
        : resolvedBase.includeComments,
    includeLinks:
      typeof source?.includeLinks === 'boolean'
        ? source.includeLinks
        : resolvedBase.includeLinks,
    includeImages:
      typeof source?.includeImages === 'boolean'
        ? source.includeImages
        : resolvedBase.includeImages,
    customPrompt: normalizeCustomPrompt(source?.customPrompt, resolvedBase.customPrompt),
    uiLanguage,
  };
}

export function getDefaultStorageBackend(): StorageBackend | null {
  if (typeof browser !== 'undefined' && browser.storage?.local) {
    return browser.storage.local;
  }
  return null;
}

export async function getPreferences(
  backend: StorageBackend | null = getDefaultStorageBackend()
): Promise<UserPreferences> {
  if (!backend) {
    return getDefaultPreferences();
  }
  const result = await backend.get([SETTINGS_STORAGE_KEY]);
  return normalizePreferences(asPlainRecord(result[SETTINGS_STORAGE_KEY]));
}

export async function savePreferences(
  partial: Partial<UserPreferences>,
  backend: StorageBackend | null = getDefaultStorageBackend()
): Promise<UserPreferences> {
  const partialRecord = asPlainRecord(partial);
  if (!backend) {
    return normalizePreferences(partialRecord);
  }

  return enqueueStorageWrite(async () => {
    const result = await backend.get([SETTINGS_STORAGE_KEY]);
    const existing = asPlainRecord(result[SETTINGS_STORAGE_KEY]);
    const current = normalizePreferences(existing);
    const nextPrefs = normalizePreferences(partialRecord, current);
    await backend.set({
      [SETTINGS_STORAGE_KEY]: {
        ...(existing ?? {}),
        ...nextPrefs,
      },
    });
    return nextPrefs;
  });
}
