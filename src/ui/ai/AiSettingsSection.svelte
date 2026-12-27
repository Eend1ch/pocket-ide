<script lang="ts">
  import { t } from '../../core/i18n';
  import { AI_PROVIDER_MODELS, getDefaultAiModel, type AiProviderId } from '../../core/ai/types';
  import type { AppSettings } from '../../core/meta/types';
  import {
    getDefaultSecretVault,
    SecretVaultError,
    type SecretStatus,
  } from '../../core/security/key-vault';
  import Button from '../common/Button.svelte';
  import Checkbox from '../common/Checkbox.svelte';
  import Select from '../common/Select.svelte';

  interface Props {
    settings: AppSettings;
    onUpdateSettings: (next: AppSettings) => void | Promise<void>;
  }

  let { settings, onUpdateSettings }: Props = $props();

  const vault = getDefaultSecretVault();
  const PROVIDERS: readonly AiProviderId[] = ['anthropic', 'gemini'];

  function secretSlotFor(provider: AiProviderId): string {
    return `ai-${provider}`;
  }

  let status = $state<SecretStatus>({ present: false, mode: null, unlocked: false });
  let apiKeyInput = $state('');
  let usePassphrase = $state(false);
  let passphraseInput = $state('');
  let unlockPassInput = $state('');
  let busy = $state(false);
  let notice = $state<string | null>(null);
  let errorText = $state<string | null>(null);

  const activeProvider = $derived<AiProviderId>(settings.aiProvider ?? 'anthropic');
  const availableModels = $derived(AI_PROVIDER_MODELS[activeProvider]);
  const selectedModel = $derived(
    availableModels.some((m) => m.id === settings.aiModel)
      ? settings.aiModel
      : getDefaultAiModel(activeProvider),
  );
  const activeProviderIndex = $derived(Math.max(0, PROVIDERS.indexOf(activeProvider)));

  async function refreshStatus(provider: AiProviderId): Promise<void> {
    status = await vault.getStatus(secretSlotFor(provider));
  }

  $effect(() => {
    void refreshStatus(activeProvider);
  });

  async function handleSelectProvider(nextProvider: AiProviderId): Promise<void> {
    notice = null;
    errorText = null;
    apiKeyInput = '';
    await onUpdateSettings({
      ...settings,
      aiProvider: nextProvider,
      aiModel: getDefaultAiModel(nextProvider),
    });
  }

  async function handleSelectModel(event: Event): Promise<void> {
    const model = (event.currentTarget as HTMLSelectElement).value;
    await onUpdateSettings({
      ...settings,
      aiModel: model,
    });
  }

  async function handleSaveKey(): Promise<void> {
    if (busy || !apiKeyInput.trim()) return;
    if (usePassphrase && !passphraseInput.trim()) {
      errorText = $t('ai.passphrasePlaceholder');
      return;
    }

    busy = true;
    notice = null;
    errorText = null;
    try {
      const slot = secretSlotFor(activeProvider);
      status = await vault.setSecret(
        slot,
        apiKeyInput,
        usePassphrase ? { passphrase: passphraseInput } : undefined,
      );
      apiKeyInput = '';
      passphraseInput = '';
      notice = $t('ai.savedSuccess');
    } catch (err) {
      errorText = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleUnlock(): Promise<void> {
    if (busy || !unlockPassInput.trim()) return;
    busy = true;
    notice = null;
    errorText = null;
    try {
      await vault.unlockSecret(secretSlotFor(activeProvider), unlockPassInput);
      unlockPassInput = '';
      await refreshStatus(activeProvider);
      notice = $t('ai.unlockedSuccess');
    } catch (err) {
      if (err instanceof SecretVaultError && err.code === 'invalid_passphrase') {
        errorText = $t('ai.wrongPassphrase');
      } else {
        errorText = err instanceof Error ? err.message : String(err);
      }
    } finally {
      busy = false;
    }
  }

  async function handleDeleteKey(): Promise<void> {
    if (busy) return;
    busy = true;
    notice = null;
    errorText = null;
    try {
      await vault.deleteSecret(secretSlotFor(activeProvider));
      apiKeyInput = '';
      passphraseInput = '';
      unlockPassInput = '';
      await refreshStatus(activeProvider);
      notice = $t('ai.deletedSuccess');
    } finally {
      busy = false;
    }
  }
</script>

<div class="ai-settings" data-testid="ai-settings-section">
  <div class="status-row" data-testid="ai-key-status">
    {#if !status.present}
      <span class="status-dot is-muted" aria-hidden="true"></span>
      <span class="status-text">{$t('ai.statusMissing')}</span>
    {:else if status.unlocked}
      <span class="status-dot is-ready" aria-hidden="true"></span>
      <span class="status-text">
        {$t('ai.statusReady', {
          mode: $t(status.mode === 'passphrase' ? 'vault.modePassphrase' : 'vault.modeDevice'),
        })}
        {#if status.mode === 'passphrase'}
          <span class="sr-only"> (PBKDF2)</span>
        {/if}
      </span>
    {:else}
      <span class="status-dot is-warn" aria-hidden="true"></span>
      <span class="status-text">{$t('ai.statusLocked')}</span>
    {/if}
  </div>

  <div class="field-group">
    <span class="field-label">{$t('ai.providerLabel')}</span>
    <div class="segmented-track" role="group" aria-label={$t('ai.providerLabel')}>
      <span
        class="segmented-thumb"
        aria-hidden="true"
        style:transform={`translateX(${activeProviderIndex * 100}%)`}
      ></span>
      {#each PROVIDERS as p (p)}
        <button
          type="button"
          class="segment-btn"
          class:is-active={activeProvider === p}
          aria-pressed={activeProvider === p}
          data-testid={`ai-provider-${p}`}
          onclick={() => handleSelectProvider(p)}
        >
          {p === 'anthropic' ? 'Anthropic' : 'Google Gemini'}
        </button>
      {/each}
    </div>
  </div>

  <div class="field-group">
    <label class="field-label" for="ai-model-select">{$t('ai.modelLabel')}</label>
    <Select
      id="ai-model-select"
      value={selectedModel}
      testId="ai-model-select"
      onchange={handleSelectModel}
    >
      {#each availableModels as model (model.id)}
        <option value={model.id}>{model.label}</option>
      {/each}
    </Select>
  </div>

  {#if status.present && !status.unlocked}
    <div class="unlock-box" data-testid="ai-settings-unlock-box">
      <input
        type="password"
        class="text-input"
        bind:value={unlockPassInput}
        placeholder={$t('ai.passphrasePlaceholder')}
        aria-label={$t('ai.passphraseLabel')}
        autocomplete="off"
        data-testid="ai-settings-unlock-input"
      />
      <Button
        variant="secondary"
        disabled={busy || !unlockPassInput.trim()}
        loading={busy}
        testId="ai-settings-unlock-btn"
        onclick={handleUnlock}
      >
        {$t('ai.unlockKeyBtn')}
      </Button>
    </div>
  {/if}

  <div class="field-group">
    <label class="field-label" for="ai-api-key-input">{$t('ai.keyLabel')}</label>
    <input
      id="ai-api-key-input"
      type="password"
      class="text-input mono"
      bind:value={apiKeyInput}
      placeholder={$t('ai.keyPlaceholder')}
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      data-testid="ai-key-input"
    />

    <Checkbox
      bind:checked={usePassphrase}
      label={$t('ai.passphraseToggle')}
      testId="ai-passphrase-toggle"
    />

    {#if usePassphrase}
      <input
        type="password"
        class="text-input"
        bind:value={passphraseInput}
        placeholder={$t('ai.passphrasePlaceholder')}
        aria-label={$t('ai.passphraseLabel')}
        autocomplete="off"
        data-testid="ai-passphrase-input"
      />
    {/if}

    <div class="actions-row">
      <Button
        variant="primary"
        disabled={busy || !apiKeyInput.trim()}
        loading={busy}
        testId="ai-save-key-btn"
        onclick={handleSaveKey}
      >
        {busy ? $t('common.loading') : $t('ai.saveKeyBtn')}
      </Button>

      {#if status.present}
        <Button
          variant="destructive"
          disabled={busy}
          loading={busy}
          testId="ai-delete-key-btn"
          onclick={handleDeleteKey}
        >
          {$t('ai.deleteKeyBtn')}
        </Button>
      {/if}
    </div>
  </div>

  {#if notice}
    <div class="banner is-ok" role="status" data-testid="ai-settings-notice">{notice}</div>
  {/if}
  {#if errorText}
    <div class="banner is-err" role="alert" data-testid="ai-settings-error">{errorText}</div>
  {/if}

  <details class="privacy-details" data-testid="ai-privacy-notice">
    <summary class="details-summary">{$t('common.details')}</summary>
    <div class="details-body">
      <h3 class="privacy-title">{$t('ai.privacyTitle')}</h3>
      <p class="privacy-body">{$t('ai.privacyBody')}</p>
    </div>
  </details>
</div>

<style>
  .ai-settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .status-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    flex-shrink: 0;
    background-color: var(--text-muted);
  }

  .status-dot.is-ready {
    background-color: var(--color-emerald-dot);
  }

  .status-dot.is-warn {
    background-color: var(--color-amber-dot);
  }

  .status-text {
    color: var(--text-primary);
    font-weight: var(--weight-medium);
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .field-label {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .segmented-track {
    position: relative;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: var(--space-1);
    border-radius: var(--radius-md);
    background-color: var(--bg-control);
  }

  .segmented-thumb {
    position: absolute;
    top: var(--space-1);
    bottom: var(--space-1);
    left: var(--space-1);
    width: calc((100% - var(--space-2)) / 2);
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    box-shadow: var(--shadow-segment);
    transition: transform var(--duration-fast) var(--ease-out);
    pointer-events: none;
  }

  .segment-btn {
    position: relative;
    z-index: 1;
    min-height: var(--touch-target);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .segment-btn.is-active {
    color: var(--text-primary);
    font-weight: var(--weight-semibold);
  }

  .text-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
  }

  .unlock-box {
    display: flex;
    gap: var(--space-2);
    align-items: center;
  }

  .actions-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .banner {
    padding: var(--space-3);
    border-radius: var(--radius-md);
    font-size: var(--text-sm);
    line-height: 1.45;
  }

  .banner.is-ok {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
  }

  .banner.is-err {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .privacy-details {
    border-top: 1px solid var(--border-hairline);
    padding-top: var(--space-1);
  }

  .details-summary {
    min-height: var(--touch-target);
    display: flex;
    align-items: center;
    justify-content: space-between;
    list-style: none;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
    cursor: pointer;
  }

  .details-summary::-webkit-details-marker {
    display: none;
  }

  .details-summary::after {
    content: '›';
    font-size: var(--text-lg);
    color: var(--text-muted);
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .privacy-details[open] .details-summary::after {
    transform: rotate(90deg);
  }

  .details-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding-bottom: var(--space-2);
  }

  .privacy-title {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .privacy-body {
    margin: 0;
    font-size: var(--text-sm);
    line-height: 1.5;
    color: var(--text-secondary);
  }

  @media (prefers-reduced-motion: reduce) {
    .segmented-thumb {
      transition: none;
    }
  }
</style>
