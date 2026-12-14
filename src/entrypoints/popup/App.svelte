<script lang="ts">
import { onMount } from 'svelte';
import { MAX_CUSTOM_PROMPT_CHARS } from '@/lib/constants';
import {
  cleanModelDisplayName,
  getDefaultCustomPrompt,
  getMessages,
  isKnownDefaultPrompt,
  resolveUiLocale,
  UI_LANGUAGE_OPTIONS,
} from '@/lib/i18n';
import { getDefaultPreferences, savePreferences } from '@/lib/preferences';
import {
  DEFAULT_LLM_SETTINGS,
  getSettings,
  isFallbackActive,
  isLlmSlotConfigured,
} from '@/lib/storage';
import type {
  FallbackLlmConfig,
  LlmSlotConfig,
  UiLanguageSetting,
  UserPreferences,
} from '@/types/summary';

let loaded = $state(false);
let prefs = $state<UserPreferences>(getDefaultPreferences());
let savedPrimary = $state<LlmSlotConfig>({ ...DEFAULT_LLM_SETTINGS.primary });
let savedFallback = $state<FallbackLlmConfig>({
  ...DEFAULT_LLM_SETTINGS.fallback,
});
let prefsSavedFlag = $state(false);

let promptTimer: ReturnType<typeof setTimeout> | null = null;
let prefsFlashTimer: ReturnType<typeof setTimeout> | null = null;

const locale = $derived(resolveUiLocale(prefs.uiLanguage));
const messages = $derived(getMessages(locale));
const isPrimaryReady = $derived(isLlmSlotConfigured(savedPrimary));
const isFallbackReady = $derived(isFallbackActive(savedFallback));
const isDefaultPrompt = $derived(
  prefs.customPrompt.trim() === messages.defaultPrompt
);

const statusBannerText = $derived.by(() => {
  if (!isPrimaryReady) {
    return '';
  }
  const primaryName = cleanModelDisplayName(savedPrimary.model);
  if (!isFallbackReady) {
    return primaryName;
  }
  const fallbackName = cleanModelDisplayName(savedFallback.model);
  return fallbackName ? `${primaryName} → ${fallbackName}` : primaryName;
});

  function openModelsPage(): void {
    void browser.runtime.openOptionsPage();
    window.close();
  }

  function flashPrefsSaved(): void {
    prefsSavedFlag = true;
    if (prefsFlashTimer !== null) {
      clearTimeout(prefsFlashTimer);
    }
    prefsFlashTimer = setTimeout(() => {
      prefsSavedFlag = false;
      prefsFlashTimer = null;
    }, 1200);
  }

  function persistPreferences(partial: Partial<UserPreferences>): void {
    void savePreferences(partial)
      .then(() => {
        flashPrefsSaved();
      })
      .catch(() => {
        prefsSavedFlag = false;
      });
  }

  function toggleSource(
    key: 'includeComments' | 'includeLinks' | 'includeImages'
  ): void {
    const nextValue = !prefs[key];
    prefs[key] = nextValue;
    persistPreferences({ [key]: nextValue });
  }

  function schedulePromptSave(): void {
    if (promptTimer !== null) {
      clearTimeout(promptTimer);
    }
    promptTimer = setTimeout(() => {
      promptTimer = null;
      persistPreferences({ customPrompt: prefs.customPrompt });
    }, 350);
  }

  function flushPromptSave(): void {
    if (promptTimer !== null) {
      clearTimeout(promptTimer);
      promptTimer = null;
    }
    persistPreferences({ customPrompt: prefs.customPrompt });
  }

  function resetPrompt(): void {
    prefs.customPrompt = messages.defaultPrompt;
    flushPromptSave();
  }

  function handleLanguageChange(event: Event): void {
    const nextLang = (event.currentTarget as HTMLSelectElement)
      .value as UiLanguageSetting;
    prefs.uiLanguage = nextLang;
    if (isKnownDefaultPrompt(prefs.customPrompt)) {
      const nextDefault = getDefaultCustomPrompt(resolveUiLocale(nextLang));
      prefs.customPrompt = nextDefault;
      persistPreferences({ uiLanguage: nextLang, customPrompt: nextDefault });
      return;
    }
    persistPreferences({ uiLanguage: nextLang });
  }

  onMount(() => {
    void getSettings().then((settings) => {
      prefs = {
        includeComments: settings.includeComments,
        includeLinks: settings.includeLinks,
        includeImages: settings.includeImages,
        customPrompt: settings.customPrompt,
        uiLanguage: settings.uiLanguage,
      };
      savedPrimary = { ...settings.primary };
      savedFallback = { ...settings.fallback };
      loaded = true;
    });

    return () => {
      if (promptTimer !== null) {
        clearTimeout(promptTimer);
      }
      if (prefsFlashTimer !== null) {
        clearTimeout(prefsFlashTimer);
      }
    };
  });
</script>

<main class="popup">
  <header class="topbar">
    <div class="brand">
      <span class="rs-brand-badge" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
          <path d="M8 1.4C8.4 5.2 10.8 7.6 14.6 8C10.8 8.4 8.4 10.8 8 14.6C7.6 10.8 5.2 8.4 1.4 8C5.2 7.6 7.6 5.2 8 1.4Z" />
        </svg>
      </span>
      <h1 class="app-title">Reddit Summary</h1>
    </div>

    <button type="button" class="models-btn" onclick={openModelsPage}>
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="8" cy="8" r="2.2" />
        <path d="M8 1.8v1.4M8 12.8v1.4M3.6 3.6l1 1M11.4 11.4l1 1M1.8 8h1.4M12.8 8h1.4M3.6 12.4l1-1M11.4 4.6l1-1" />
      </svg>
      <span>{messages.modelsButton}</span>
    </button>
  </header>

  {#if loaded}
    {#if !isPrimaryReady}
      <section class="setup-card">
        <p class="setup-text">{messages.setupTitle}</p>
        <button type="button" class="setup-btn" onclick={openModelsPage}>
          {messages.setupAction}
        </button>
      </section>
    {/if}

    <section class="card">
      <div class="card-label-row">
        <span class="section-label">{messages.sources}</span>
        {#if prefsSavedFlag}
          <span class="saved-pill">{messages.saved}</span>
        {/if}
      </div>
      <div class="switch-list">
        <div class="switch-row">
          <span>{messages.comments}</span>
          <button
            type="button"
            class="rs-switch"
            role="switch"
            aria-checked={prefs.includeComments}
            aria-label={messages.comments}
            onclick={() => toggleSource('includeComments')}
          >
            <span class="rs-switch-thumb"></span>
          </button>
        </div>
        <div class="switch-row">
          <span>{messages.externalLinks}</span>
          <button
            type="button"
            class="rs-switch"
            role="switch"
            aria-checked={prefs.includeLinks}
            aria-label={messages.externalLinks}
            onclick={() => toggleSource('includeLinks')}
          >
            <span class="rs-switch-thumb"></span>
          </button>
        </div>
        <div class="switch-row">
          <span>{messages.images}</span>
          <button
            type="button"
            class="rs-switch"
            role="switch"
            aria-checked={prefs.includeImages}
            aria-label={messages.images}
            onclick={() => toggleSource('includeImages')}
          >
            <span class="rs-switch-thumb"></span>
          </button>
        </div>
        <div class="switch-row">
          <label for="ui-language">{messages.language}</label>
          <select
            id="ui-language"
            class="lang-select"
            value={prefs.uiLanguage}
            onchange={handleLanguageChange}
          >
            {#each UI_LANGUAGE_OPTIONS as opt (opt.value)}
              <option value={opt.value}>{opt.label}</option>
            {/each}
          </select>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="card-label-row">
        <label for="custom-prompt" class="section-label">{messages.instructions}</label>
        {#if !isDefaultPrompt}
          <button type="button" class="link-btn" onclick={resetPrompt}>
            {messages.reset}
          </button>
        {/if}
      </div>
      <textarea
        id="custom-prompt"
        rows="3"
        maxlength={MAX_CUSTOM_PROMPT_CHARS}
        bind:value={prefs.customPrompt}
        oninput={schedulePromptSave}
        onblur={flushPromptSave}
        placeholder={messages.defaultPrompt}
      ></textarea>
    </section>

    {#if isPrimaryReady}
      <button type="button" class="status-banner" onclick={openModelsPage}>
        <span class="banner-text">{statusBannerText}</span>
        <span class="chevron" aria-hidden="true">›</span>
      </button>
    {/if}
  {/if}
</main>

<style>
  :global(body) {
    width: 348px;
  }

  .popup {
    padding: 13px 14px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .app-title {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }

  .models-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 9px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    transition: color 0.15s ease, border-color 0.15s ease;
  }

  .models-btn:hover {
    color: var(--text);
    border-color: var(--muted);
  }

  .setup-card {
    border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border));
    border-radius: 10px;
    background: var(--accent-soft);
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .setup-text {
    margin: 0;
    font-size: 12px;
    color: var(--text);
  }

  .setup-btn {
    align-self: flex-start;
    padding: 5px 11px;
    border: none;
    border-radius: 7px;
    background: var(--accent);
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .setup-btn:hover {
    background: var(--accent-hover);
  }

  .card {
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .card-label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 16px;
  }

  .section-label {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }

  .saved-pill {
    font-size: 11px;
    font-weight: 600;
    color: var(--ok);
  }

  .link-btn {
    border: none;
    padding: 0;
    background: transparent;
    color: var(--accent);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }

  .link-btn:hover {
    text-decoration: underline;
  }

  .switch-list {
    display: flex;
    flex-direction: column;
  }

  .switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 0;
    font-size: 12.5px;
  }

  .switch-row + .switch-row {
    border-top: 1px solid var(--border);
  }

  .lang-select {
    padding: 3px 8px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--bg);
    color: var(--text);
    font-size: 12px;
    cursor: pointer;
  }

  .lang-select:focus {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }

  textarea {
    width: 100%;
    resize: vertical;
    min-height: 60px;
    padding: 7px 9px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
    line-height: 1.4;
  }

  textarea:focus {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }

  .status-banner {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 11px;
    border: 1px solid var(--border);
    border-radius: 9px;
    background: var(--surface);
    color: var(--text);
    font-size: 12px;
    cursor: pointer;
    text-align: left;
  }

  .status-banner:hover {
    border-color: var(--muted);
  }

  .banner-text {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--muted);
  }

  .chevron {
    font-size: 15px;
    line-height: 1;
    color: var(--muted);
  }
</style>
