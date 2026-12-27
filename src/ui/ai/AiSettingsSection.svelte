<script lang="ts">
  import { t } from '../../core/i18n';
  import { AI_PROVIDER_MODELS, getDefaultAiModel, type AiProviderId } from '../../core/ai/types';
  import type { AppSettings } from '../../core/meta/types';
  import {
    getDefaultSecretVault,
    SecretVaultError,
    type SecretStatus,
  } from '../../core/security/key-vault';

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
  <div class="privacy-card" data-testid="ai-privacy-notice">
    <h3 class="privacy-title">{$t('ai.privacyTitle')}</h3>
    <p class="privacy-body">{$t('ai.privacyBody')}</p>
  </div>

  <div class="field-group">
    <span class="field-label">{$t('ai.providerLabel')}</span>
    <div class="provider-tabs" role="group" aria-label={$t('ai.providerLabel')}>
      {#each PROVIDERS as p (p)}
        <button
          type="button"
          class="provider-btn"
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
    <select
      id="ai-model-select"
      class="select-input"
      value={selectedModel}
      onchange={handleSelectModel}
      data-testid="ai-model-select"
    >
      {#each availableModels as model (model.id)}
        <option value={model.id}>{model.label} ({model.id})</option>
      {/each}
    </select>
  </div>

  <div class="status-row" data-testid="ai-key-status">
    {#if !status.present}
      <span class="status-pill is-muted">{$t('ai.statusMissing')}</span>
    {:else if status.unlocked}
      <span class="status-pill is-ready">
        {$t('ai.statusReady', { mode: status.mode === 'passphrase' ? 'PBKDF2' : 'Device Key' })}
      </span>
    {:else}
      <span class="status-pill is-warn">{$t('ai.statusLocked')}</span>
    {/if}
  </div>

  {#if status.present && !status.unlocked}
    <div class="unlock-box" data-testid="ai-settings-unlock-box">
      <input
        type="password"
        class="text-input"
        bind:value={unlockPassInput}
        placeholder={$t('ai.passphrasePlaceholder')}
        autocomplete="off"
        data-testid="ai-settings-unlock-input"
      />
      <button
        type="button"
        class="primary-btn"
        disabled={busy || !unlockPassInput.trim()}
        data-testid="ai-settings-unlock-btn"
        onclick={handleUnlock}
      >
        {$t('ai.unlockKeyBtn')}
      </button>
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

    <label class="check-row">
      <input
        type="checkbox"
        bind:checked={usePassphrase}
        data-testid="ai-passphrase-toggle"
      />
      <span>{$t('ai.passphraseToggle')}</span>
    </label>

    {#if usePassphrase}
      <input
        type="password"
        class="text-input"
        bind:value={passphraseInput}
        placeholder={$t('ai.passphrasePlaceholder')}
        autocomplete="off"
        data-testid="ai-passphrase-input"
      />
    {/if}

    <div class="actions-row">
      <button
        type="button"
        class="primary-btn"
        disabled={busy || !apiKeyInput.trim()}
        aria-busy={busy}
        data-testid="ai-save-key-btn"
        onclick={handleSaveKey}
      >
        {busy ? $t('common.loading') : $t('ai.saveKeyBtn')}
      </button>

      {#if status.present}
        <button
          type="button"
          class="danger-btn"
          disabled={busy}
          aria-busy={busy}
          data-testid="ai-delete-key-btn"
          onclick={handleDeleteKey}
        >
          {$t('ai.deleteKeyBtn')}
        </button>
      {/if}
    </div>
  </div>

  {#if notice}
    <div class="banner is-ok" role="status" data-testid="ai-settings-notice">{notice}</div>
  {/if}
  {#if errorText}
    <div class="banner is-err" role="alert" data-testid="ai-settings-error">{errorText}</div>
  {/if}
</div>

<style>
  .ai-settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .privacy-card {
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-strong);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .privacy-title {
    margin: 0;
    font-size: 0.9375rem;
    font-weight: 650;
    color: var(--text-primary);
  }

  .privacy-body {
    margin: 0;
    font-size: 0.8125rem;
    line-height: 1.45;
    color: var(--text-secondary);
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .field-label {
    font-size: 0.78rem;
    font-weight: 650;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }

  .provider-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    padding: 4px;
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
  }

  .provider-btn {
    min-height: var(--touch-target);
    border-radius: var(--radius-sm);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .provider-btn.is-active {
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    box-shadow: var(--shadow-segment);
  }

  .select-input,
  .text-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: 0 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 0.9375rem;
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    padding: 4px 10px;
    border-radius: var(--radius-pill);
    font-size: 0.78rem;
    font-weight: 600;
  }

  .status-pill.is-muted {
    background-color: var(--bg-surface-secondary);
    color: var(--text-secondary);
  }

  .status-pill.is-ready {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
  }

  .status-pill.is-warn {
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .unlock-box {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .check-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--touch-target);
    font-size: 0.84rem;
    color: var(--text-primary);
    cursor: pointer;
  }

  .check-row input[type='checkbox'] {
    width: 20px;
    height: 20px;
    accent-color: var(--accent);
  }

  .actions-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .primary-btn,
  .danger-btn {
    min-height: var(--touch-target);
    padding: 0 16px;
    border-radius: var(--radius-sm);
    font-size: 0.875rem;
    font-weight: 650;
  }

  .primary-btn {
    background-color: var(--accent);
    color: var(--accent-fg);
  }

  .danger-btn {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    border: 1px solid var(--border-hairline);
  }

  .banner {
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    font-size: 0.84rem;
  }

  .banner.is-ok {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
  }

  .banner.is-err {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }
</style>
