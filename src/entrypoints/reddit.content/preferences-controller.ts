import { SETTINGS_STORAGE_KEY } from '@/lib/constants';
import { asPlainRecord } from '@/lib/guards';
import {
  DEFAULT_PREFERENCES,
  getPreferences,
  normalizePreferences,
} from '@/lib/preferences';
import type { UserPreferences } from '@/types/summary';

interface PreferencesController {
  get: () => UserPreferences;
  hydrate: () => Promise<void>;
  cleanup: () => void;
}

export function createPreferencesController(
  onChange?: (prefs: UserPreferences) => void
): PreferencesController {
  let disposed = false;
  let prefs: UserPreferences = { ...DEFAULT_PREFERENCES };

  const handleStorageChange = (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string
  ): void => {
    if (disposed || areaName !== 'local') {
      return;
    }
    const entry = changes[SETTINGS_STORAGE_KEY];
    if (!entry) {
      return;
    }
    const next = normalizePreferences(asPlainRecord(entry.newValue));
    const changed =
      prefs.includeComments !== next.includeComments ||
      prefs.includeLinks !== next.includeLinks ||
      prefs.includeImages !== next.includeImages ||
      prefs.customPrompt !== next.customPrompt ||
      prefs.uiLanguage !== next.uiLanguage;
    if (changed) {
      prefs = next;
      onChange?.({ ...prefs });
    }
  };

  const hasStorageListener =
    typeof browser !== 'undefined' &&
    typeof browser.storage?.onChanged?.addListener === 'function';
  if (hasStorageListener) {
    browser.storage.onChanged.addListener(handleStorageChange);
  }

  async function hydrate(): Promise<void> {
    try {
      const loaded = await getPreferences();
      if (disposed) {
        return;
      }
      prefs = loaded;
    } catch (error) {
      console.warn('[reddit-summary] Failed to load preferences', error);
    } finally {
      if (!disposed) {
        onChange?.({ ...prefs });
      }
    }
  }

  return {
    get: () => ({ ...prefs }),
    hydrate,
    cleanup: () => {
      disposed = true;
      if (hasStorageListener) {
        browser.storage.onChanged.removeListener(handleStorageChange);
      }
    },
  };
}
