<script lang="ts">
  import { onMount } from 'svelte';
  import ProviderCard from '@/components/ProviderCard.svelte';
  import { SETTINGS_STORAGE_KEY } from '@/lib/constants';
  import { type SlotVerifyStatus, verifyLlmSlot } from '@/lib/endpoint-verifier';
  import { asPlainRecord } from '@/lib/guards';
  import { getMessages, resolveUiLocale } from '@/lib/i18n';
  import { normalizePreferences } from '@/lib/preferences';
  import { validateAndBuildLlmSettings } from '@/lib/settings-form';
  import {
    DEFAULT_LLM_SETTINGS,
    getSettings,
    isLlmSlotConfigured,
    saveLlmSettings,
  } from '@/lib/storage';
  import type {
    FallbackLlmConfig,
    LlmSlotConfig,
    UiLanguageSetting,
  } from '@/types/summary';

  const IDLE_VERIFY: SlotVerifyStatus = { state: 'idle', text: '' };

  let loaded = $state(false);
  let uiLanguage = $state<UiLanguageSetting>('auto');
  let primary = $state<LlmSlotConfig>({ ...DEFAULT_LLM_SETTINGS.primary });
  let fallback = $state<FallbackLlmConfig>({ ...DEFAULT_LLM_SETTINGS.fallback });
  let status = $state<{ text: string; tone: 'neutral' | 'ok' | 'error' }>({
    text: '',
    tone: 'neutral',
  });
  let primaryVerify = $state<SlotVerifyStatus>({ ...IDLE_VERIFY });
  let fallbackVerify = $state<SlotVerifyStatus>({ ...IDLE_VERIFY });
  let verifyRunId = 0;

  const locale = $derived(resolveUiLocale(uiLanguage));
  const messages = $derived(getMessages(locale));
  const canSwap = $derived(fallback.enabled && isLlmSlotConfigured(fallback));

  function clearFeedback(): void {
    status = { text: '', tone: 'neutral' };
    primaryVerify = { ...IDLE_VERIFY };
    fallbackVerify = { ...IDLE_VERIFY };
  }

  function swapModels(): void {
    const nextPrimary: LlmSlotConfig = {
      provider: fallback.provider,
      baseUrl: fallback.baseUrl,
      apiKey: fallback.apiKey,
      model: fallback.model,
    };
    const nextFallback: FallbackLlmConfig = {
      enabled: true,
      provider: primary.provider,
      baseUrl: primary.baseUrl,
      apiKey: primary.apiKey,
      model: primary.model,
    };
    primary = nextPrimary;
    fallback = nextFallback;
    clearFeedback();
  }

  async function runVerification(
    normalizedPrimary: LlmSlotConfig,
    normalizedFallback: FallbackLlmConfig,
    granted: boolean
  ): Promise<void> {
    const currentRun = ++verifyRunId;
    const activeMessages = messages;
    const primaryBlocked =
      !granted && normalizedPrimary.provider === 'custom';
    const fallbackBlocked =
      !granted &&
      normalizedFallback.enabled &&
      normalizedFallback.provider === 'custom';

    primaryVerify = primaryBlocked
      ? { state: 'error', text: activeMessages.verifyPermissionDenied }
      : { state: 'checking', text: activeMessages.verifying };

    fallbackVerify = normalizedFallback.enabled
      ? fallbackBlocked
        ? { state: 'error', text: activeMessages.verifyPermissionDenied }
        : { state: 'checking', text: activeMessages.verifying }
      : { ...IDLE_VERIFY };

    const [primaryResult, fallbackResult] = await Promise.all([
      primaryBlocked
        ? Promise.resolve(primaryVerify)
        : verifyLlmSlot(normalizedPrimary, activeMessages),
      normalizedFallback.enabled
        ? fallbackBlocked
          ? Promise.resolve(fallbackVerify)
          : verifyLlmSlot(normalizedFallback, activeMessages)
        : Promise.resolve(IDLE_VERIFY),
    ]);

    if (currentRun !== verifyRunId) {
      return;
    }
    primaryVerify = primaryResult;
    fallbackVerify = fallbackResult;
  }

  function handleSave(event: SubmitEvent): void {
    event.preventDefault();
    const activeLocale = locale;
    const activeMessages = messages;

    const result = validateAndBuildLlmSettings(
      { primary, fallback },
      activeLocale
    );
    if (!result.ok) {
      status = { text: result.error, tone: 'error' };
      return;
    }

    const permPromise =
      result.customOrigins.length > 0 && browser.permissions?.request
        ? browser.permissions
            .request({ origins: result.customOrigins })
            .catch(() => false)
        : Promise.resolve(true);

    const savePromise = saveLlmSettings(result.settings);

    void Promise.all([permPromise, savePromise])
      .then(([granted, normalized]) => {
        primary = { ...normalized.primary };
        fallback = { ...normalized.fallback };
        status = granted
          ? { text: activeMessages.saved, tone: 'ok' }
          : { text: activeMessages.permissionDenied, tone: 'error' };
        void runVerification(normalized.primary, normalized.fallback, granted);
      })
      .catch(() => {
        status = { text: activeMessages.saveFailed, tone: 'error' };
      });
  }

  onMount(() => {
    void getSettings().then((settings) => {
      uiLanguage = settings.uiLanguage;
      primary = { ...settings.primary };
      fallback = { ...settings.fallback };
      loaded = true;
    });

    const handleStorageChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string
    ): void => {
      if (areaName !== 'local') {
        return;
      }
      const entry = changes[SETTINGS_STORAGE_KEY];
      if (!entry) {
        return;
      }
      uiLanguage = normalizePreferences(asPlainRecord(entry.newValue)).uiLanguage;
    };

    const hasStorageListener =
      typeof browser !== 'undefined' &&
      typeof browser.storage?.onChanged?.addListener === 'function';
    if (hasStorageListener) {
      browser.storage.onChanged.addListener(handleStorageChange);
    }

    return () => {
      if (hasStorageListener) {
        browser.storage.onChanged.removeListener(handleStorageChange);
      }
    };
  });
</script>

<main class="page">
  <header class="header">
    <div class="brand-row">
      <span class="rs-brand-badge" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
          <path d="M8 1.4C8.4 5.2 10.8 7.6 14.6 8C10.8 8.4 8.4 10.8 8 14.6C7.6 10.8 5.2 8.4 1.4 8C5.2 7.6 7.6 5.2 8 1.4Z" />
        </svg>
      </span>
      <div>
        <h1 class="title">Reddit Summary</h1>
        <p class="subtitle">{messages.optionsSubtitle}</p>
      </div>
    </div>
  </header>

  {#if loaded}
    <form class="stack" onsubmit={handleSave} novalidate>
      <ProviderCard
        title={messages.primaryModel}
        idPrefix="primary"
        bind:slot={primary}
        {messages}
        verifyStatus={primaryVerify}
        onClearStatus={clearFeedback}
      />

      {#if canSwap}
        <div class="swap-row">
          <button type="button" class="swap-btn" onclick={swapModels}>
            ⇅ {messages.swapModels}
          </button>
        </div>
      {/if}

      <ProviderCard
        title={messages.fallbackModel}
        idPrefix="fallback"
        optional={true}
        bind:enabled={fallback.enabled}
        bind:slot={fallback}
        {messages}
        verifyStatus={fallbackVerify}
        onClearStatus={clearFeedback}
      />

      <footer class="actions">
        <button type="submit" class="save-btn">{messages.saveModels}</button>
        <div class="status-wrap" role="status" aria-live="polite">
          {#if status.text}
            <span class="status-text" data-tone={status.tone}>{status.text}</span>
          {:else}
            <span class="hint-text">{messages.localPrivacyHint}</span>
          {/if}
        </div>
      </footer>
    </form>
  {/if}
</main>

<style>
  .page {
    max-width: 540px;
    margin: 0 auto;
    padding: 36px 20px 48px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .brand-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .title {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.015em;
  }

  .subtitle {
    margin: 2px 0 0;
    font-size: 12.5px;
    color: var(--muted);
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .swap-row {
    display: flex;
    justify-content: center;
    margin: -4px 0;
  }

  .swap-btn {
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 4px 12px;
    background: var(--bg);
    color: var(--muted);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }

  .swap-btn:hover {
    color: var(--text);
    border-color: var(--muted);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-top: 4px;
  }

  .save-btn {
    padding: 9px 18px;
    border: none;
    border-radius: 9px;
    background: var(--accent);
    color: #ffffff;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }

  .save-btn:hover {
    background: var(--accent-hover);
  }

  .status-wrap {
    font-size: 12.5px;
    min-height: 18px;
  }

  .hint-text {
    color: var(--muted);
  }

  .status-text[data-tone='ok'] {
    color: var(--ok);
    font-weight: 500;
  }

  .status-text[data-tone='error'] {
    color: var(--err);
    font-weight: 500;
  }
</style>
