<script lang="ts">
  import { LLM_PROVIDER_PRESETS, type LlmProviderPreset } from '@/lib/constants';
  import type { SlotVerifyStatus } from '@/lib/endpoint-verifier';
  import {
    cleanModelDisplayName,
    formatSlotBadgeText,
    type UiMessages,
  } from '@/lib/i18n';
  import { getPresetModelOrDefault } from '@/lib/storage';
  import type { LlmSlotConfig } from '@/types/summary';

  interface Props {
    title: string;
    idPrefix: string;
    slot: LlmSlotConfig;
    messages: UiMessages;
    optional?: boolean;
    enabled?: boolean;
    verifyStatus?: SlotVerifyStatus;
    onClearStatus?: () => void;
  }

  let {
    title,
    idPrefix,
    slot = $bindable(),
    messages,
    optional = false,
    enabled = $bindable(true),
    verifyStatus,
    onClearStatus,
  }: Props = $props();

  let showKey = $state(false);
  const presetList = Object.values(LLM_PROVIDER_PRESETS);
  const presetMeta = $derived(LLM_PROVIDER_PRESETS[slot.provider]);
  const isCustom = $derived(slot.provider === 'custom');
  const savedHint = $derived.by(() => {
    if (!optional || enabled) {
      return '';
    }
    const model = cleanModelDisplayName(slot.model);
    if (!model) {
      return messages.off;
    }
    return formatSlotBadgeText(slot.provider, presetMeta.label, model, messages);
  });

  function handleProviderChange(event: Event): void {
    const nextProvider = (event.currentTarget as HTMLSelectElement)
      .value as LlmProviderPreset;
    const nextMeta = LLM_PROVIDER_PRESETS[nextProvider];
    slot.provider = nextProvider;
    slot.baseUrl = nextProvider === 'custom' ? slot.baseUrl : nextMeta.baseUrl;
    slot.model = getPresetModelOrDefault(nextProvider, slot.model);
    onClearStatus?.();
  }

  function handleToggleEnabled(): void {
    enabled = !enabled;
    if (enabled && !slot.model.trim() && presetMeta.defaultModel) {
      slot.model = presetMeta.defaultModel;
    }
    onClearStatus?.();
  }
</script>

<section class="card">
  <header class="card-head">
    <div class="card-title-row">
      <h2 class="card-title">{title}</h2>
      {#if optional && !enabled && savedHint}
        <span class="saved-hint">{savedHint}</span>
      {:else if (!optional || enabled) && verifyStatus && verifyStatus.state !== 'idle'}
        <span class="verify-pill" data-state={verifyStatus.state}>
          {verifyStatus.text}
        </span>
      {/if}
    </div>
    {#if optional}
      <button
        type="button"
        class="rs-switch"
        role="switch"
        aria-checked={enabled}
        aria-label={messages.enableSlot(title)}
        onclick={handleToggleEnabled}
      >
        <span class="rs-switch-thumb"></span>
      </button>
    {/if}
  </header>

  {#if !optional || enabled}
    <div class="card-body">
      <div class="field">
        <label for={`${idPrefix}-provider`}>{messages.provider}</label>
        <select
          id={`${idPrefix}-provider`}
          value={slot.provider}
          onchange={handleProviderChange}
        >
          {#each presetList as preset (preset.id)}
            <option value={preset.id}>{preset.label}</option>
          {/each}
        </select>
      </div>

      {#if isCustom}
        <div class="field">
          <label for={`${idPrefix}-base-url`}>{messages.baseUrl}</label>
          <input
            id={`${idPrefix}-base-url`}
            type="url"
            bind:value={slot.baseUrl}
            oninput={() => onClearStatus?.()}
            placeholder="https://api.openai.com/v1"
            autocomplete="off"
            spellcheck="false"
          />
        </div>
      {/if}

      <div class="field">
        <label for={`${idPrefix}-api-key`}>{messages.apiKey}</label>
        <div class="secret-row">
          <input
            id={`${idPrefix}-api-key`}
            type={showKey ? 'text' : 'password'}
            bind:value={slot.apiKey}
            oninput={() => onClearStatus?.()}
            placeholder={presetMeta.keyPlaceholder}
            autocomplete="off"
            spellcheck="false"
          />
          <button
            type="button"
            class="toggle-btn"
            onclick={() => (showKey = !showKey)}
            aria-label={showKey ? messages.hideKey : messages.showKey}
          >
            {showKey ? messages.hideKey : messages.showKey}
          </button>
        </div>
      </div>

      <div class="field">
        <label for={`${idPrefix}-model`}>{messages.model}</label>
        <input
          id={`${idPrefix}-model`}
          type="text"
          bind:value={slot.model}
          oninput={() => onClearStatus?.()}
          placeholder={presetMeta.defaultModel || 'model-name'}
          autocomplete="off"
          spellcheck="false"
        />
      </div>
    </div>
  {/if}
</section>

<style>
  .card {
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    padding: 14px 16px;
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .card-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .card-title {
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
  }

  .saved-hint {
    font-size: 11.5px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .verify-pill {
    font-size: 11.5px;
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .verify-pill[data-state='ok'] {
    color: var(--ok);
  }

  .verify-pill[data-state='warn'] {
    color: var(--warn);
  }

  .verify-pill[data-state='error'] {
    color: var(--err);
  }

  .card-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  label {
    font-size: 11.5px;
    font-weight: 500;
    color: var(--muted);
  }

  input,
  select {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    color: var(--text);
    font-size: 13px;
  }

  input:focus,
  select:focus {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }

  .secret-row {
    display: flex;
    gap: 6px;
  }

  .secret-row input {
    flex: 1;
    min-width: 0;
  }

  .toggle-btn {
    padding: 0 11px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    color: var(--muted);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    flex-shrink: 0;
  }

  .toggle-btn:hover {
    color: var(--text);
  }
</style>
