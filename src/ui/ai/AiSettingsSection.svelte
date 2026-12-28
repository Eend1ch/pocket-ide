<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t } from '../../core/i18n';
  import { createAiProvider, normalizeHttpsBaseUrl } from '../../core/ai/providers';
  import {
    AI_PROVIDER_IDS,
    AI_PROVIDER_META,
    AI_PROVIDER_MODELS,
    getDefaultAiModel,
    type AiErrorCode,
    type AiModelOption,
    type AiProviderId,
  } from '../../core/ai/types';
  import type { AppSettings } from '../../core/meta/types';
  import {
    getDefaultSecretVault,
    SecretVaultError,
    type SecretStatus,
  } from '../../core/security/key-vault';
  import Button from '../common/Button.svelte';
  import Checkbox from '../common/Checkbox.svelte';
  import Icon from '../common/Icon.svelte';
  import Select from '../common/Select.svelte';

  interface Props {
    settings: AppSettings;
    onUpdateSettings: (next: AppSettings) => void | Promise<void>;
  }

  let { settings, onUpdateSettings }: Props = $props();

  const vault = getDefaultSecretVault();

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

  let customName = $state('');
  let customUrl = $state('');
  let customModelInput = $state('');

  let loadedModels = $state<AiModelOption[] | null>(null);
  let modelsStatus = $state<string | null>(null);
  let loadingModels = $state(false);
  let lastFetchKey = '';
  let modelsAbort: AbortController | null = null;

  let testing = $state(false);
  let testResult = $state<{ ok: boolean; text: string } | null>(null);

  onDestroy(() => {
    modelsAbort?.abort();
    modelsAbort = null;
  });

  const activeProvider = $derived<AiProviderId>(settings.aiProvider ?? 'anthropic');
  const activeMeta = $derived(AI_PROVIDER_META[activeProvider]);
  const fallbackModels = $derived(AI_PROVIDER_MODELS[activeProvider]);

  $effect(() => {
    const cfg = settings.aiCustomConfig;
    if (activeProvider === 'custom') {
      customName = cfg?.name ?? '';
      customUrl = cfg?.baseUrl ?? '';
      customModelInput = cfg?.model || settings.aiModel || '';
    } else {
      customModelInput = settings.aiModel || getDefaultAiModel(activeProvider);
    }
  });

  const availableModels = $derived.by((): readonly AiModelOption[] => {
    const base = loadedModels && loadedModels.length > 0 ? loadedModels : fallbackModels;
    const currentId = (
      activeProvider === 'custom'
        ? settings.aiCustomConfig?.model || settings.aiModel
        : settings.aiModel
    )?.trim();
    if (currentId && !base.some((m) => m.id === currentId)) {
      return [{ id: currentId, label: currentId }, ...base];
    }
    return base;
  });

  const selectedModel = $derived(
    availableModels.some((m) => m.id === settings.aiModel)
      ? settings.aiModel
      : activeProvider === 'custom'
        ? settings.aiCustomConfig?.model || availableModels[0]?.id || ''
        : getDefaultAiModel(activeProvider),
  );

  async function refreshStatus(provider: AiProviderId): Promise<void> {
    status = await vault.getStatus(secretSlotFor(provider));
  }

  $effect(() => {
    void refreshStatus(activeProvider);
  });

  $effect(() => {
    const provider = activeProvider;
    const baseUrl = provider === 'custom' ? settings.aiCustomConfig?.baseUrl ?? '' : '';
    const canFetch = provider === 'openrouter' || status.unlocked;
    if (!canFetch) return;
    if (provider === 'custom' && !baseUrl.trim()) return;
    const key = `${provider}|${baseUrl}|${status.unlocked}`;
    if (key === lastFetchKey) return;
    lastFetchKey = key;
    void handleRefreshModels(true);
  });

  function mapErrorCode(code: AiErrorCode, message?: string): string {
    if (code === 'invalid_key') return $t('ai.errorInvalidKey');
    if (code === 'rate_limit') return $t('ai.errorRateLimit');
    if (code === 'quota_exceeded') return $t('ai.errorQuotaExceeded');
    if (code === 'cors_blocked') return $t('ai.errorCorsBlocked');
    if (code === 'offline') return $t('ai.errorOffline');
    return $t('ai.errorGeneric', { message: message || code });
  }

  async function handleSelectProvider(nextProvider: AiProviderId): Promise<void> {
    modelsAbort?.abort();
    modelsAbort = null;
    loadingModels = false;
    notice = null;
    errorText = null;
    testResult = null;
    modelsStatus = null;
    loadedModels = null;
    lastFetchKey = '';
    apiKeyInput = '';
    await onUpdateSettings({
      ...settings,
      aiProvider: nextProvider,
      aiModel:
        nextProvider === 'custom'
          ? settings.aiCustomConfig?.model ?? ''
          : getDefaultAiModel(nextProvider),
    });
  }

  async function handleSwitchToOpenRouter(): Promise<void> {
    modelsAbort?.abort();
    modelsAbort = null;
    loadingModels = false;
    notice = null;
    errorText = null;
    testResult = null;
    modelsStatus = null;
    loadedModels = null;
    lastFetchKey = '';
    await onUpdateSettings({
      ...settings,
      aiProvider: 'openrouter',
      aiModel: AI_PROVIDER_META.openai.openRouterSuggestedModel ?? 'openai/gpt-6.2-sol',
    });
  }

  async function saveCustomConfig(): Promise<void> {
    const cleanModel = customModelInput.trim();
    await onUpdateSettings({
      ...settings,
      aiModel: cleanModel,
      aiCustomConfig: {
        name: customName.trim(),
        baseUrl: customUrl.trim(),
        model: cleanModel,
      },
    });
  }

  async function handleSelectModel(event: Event): Promise<void> {
    const model = (event.currentTarget as HTMLSelectElement).value;
    customModelInput = model;
    if (activeProvider === 'custom') {
      await saveCustomConfig();
    } else {
      await onUpdateSettings({ ...settings, aiModel: model });
    }
  }

  async function handleManualModelCommit(): Promise<void> {
    const model = customModelInput.trim();
    if (!model && activeProvider !== 'custom') return;
    if (activeProvider === 'custom') {
      await saveCustomConfig();
    } else {
      await onUpdateSettings({ ...settings, aiModel: model });
    }
  }

  async function handleRefreshModels(silent = false): Promise<void> {
    const providerId = activeProvider;
    const provider = createAiProvider(providerId);
    if (!provider.listModels) return;

    let baseUrl: string | undefined;
    if (providerId === 'custom') {
      try {
        baseUrl = normalizeHttpsBaseUrl(customUrl);
      } catch {
        if (!silent) modelsStatus = $t('ai.customUrlInvalid');
        return;
      }
    }

    modelsAbort?.abort();
    const controller = new AbortController();
    modelsAbort = controller;
    loadingModels = true;
    if (!silent) modelsStatus = null;
    try {
      let apiKey: string | undefined;
      if (status.unlocked) {
        apiKey = await vault.getSecret(secretSlotFor(providerId));
      }
      const list = await provider.listModels({
        apiKey,
        baseUrl,
        signal: controller.signal,
      });
      if (controller.signal.aborted || providerId !== activeProvider) return;
      if (list.length > 0) {
        loadedModels = list;
        modelsStatus = $t('ai.modelsLoaded', { count: list.length });
      } else {
        modelsStatus = $t('ai.modelsFallback');
      }
    } catch {
      if (controller.signal.aborted || providerId !== activeProvider) return;
      modelsStatus = $t('ai.modelsFallback');
    } finally {
      if (modelsAbort === controller) {
        modelsAbort = null;
        loadingModels = false;
      }
    }
  }

  async function handleTestConnection(): Promise<void> {
    if (testing) return;
    testResult = null;
    errorText = null;
    let baseUrl: string | undefined;
    if (activeProvider === 'custom') {
      try {
        baseUrl = normalizeHttpsBaseUrl(customUrl);
      } catch {
        testResult = { ok: false, text: $t('ai.customUrlInvalid') };
        return;
      }
    }

    testing = true;
    let apiKey = apiKeyInput.trim();
    try {
      if (!apiKey && status.unlocked) {
        apiKey = await vault.getSecret(secretSlotFor(activeProvider));
      }
      if (!apiKey) {
        testResult = { ok: false, text: $t('ai.statusMissing') };
        return;
      }
      const provider = createAiProvider(activeProvider);
      const res = await provider.testConnection({
        apiKey,
        model: customModelInput.trim() || selectedModel || undefined,
        baseUrl,
      });
      if (res.ok) {
        testResult = {
          ok: true,
          text:
            res.modelCount !== undefined
              ? $t('ai.testOkModels', { count: res.modelCount })
              : $t('ai.testOk'),
        };
      } else {
        testResult = { ok: false, text: mapErrorCode(res.code, res.message) };
      }
    } catch (err) {
      testResult = {
        ok: false,
        text: $t('ai.errorGeneric', {
          message: err instanceof Error ? err.message : String(err),
        }),
      };
    } finally {
      apiKey = '';
      testing = false;
    }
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
      lastFetchKey = '';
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
      lastFetchKey = '';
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
    testResult = null;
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
    <div class="provider-grid" role="group" aria-label={$t('ai.providerLabel')}>
      {#each AI_PROVIDER_IDS as p (p)}
        {@const meta = AI_PROVIDER_META[p]}
        <button
          type="button"
          class="provider-btn"
          class:is-active={activeProvider === p}
          aria-pressed={activeProvider === p}
          data-testid={`ai-provider-${p}`}
          onclick={() => handleSelectProvider(p)}
        >
          {meta.label}
        </button>
      {/each}
    </div>
  </div>

  {#if activeMeta.browserCors === 'blocked'}
    <div class="cors-notice" role="note" data-testid="ai-cors-notice">
      <p class="cors-text">{$t('ai.corsBlockedWarning')}</p>
      <Button
        variant="secondary"
        testId="ai-use-openrouter-btn"
        onclick={handleSwitchToOpenRouter}
      >
        {$t('ai.useOpenRouterBtn')}
      </Button>
    </div>
  {/if}

  {#if activeProvider === 'custom'}
    <div class="field-group">
      <label class="field-label" for="ai-custom-name-input">{$t('ai.customNameLabel')}</label>
      <input
        id="ai-custom-name-input"
        type="text"
        class="text-input"
        bind:value={customName}
        placeholder={$t('ai.customNamePlaceholder')}
        onblur={saveCustomConfig}
        data-testid="ai-custom-name-input"
      />
      <label class="field-label" for="ai-custom-url-input">{$t('ai.customUrlLabel')}</label>
      <input
        id="ai-custom-url-input"
        type="url"
        class="text-input mono"
        bind:value={customUrl}
        placeholder={$t('ai.customUrlPlaceholder')}
        autocapitalize="off"
        spellcheck="false"
        onblur={saveCustomConfig}
        data-testid="ai-custom-url-input"
      />
    </div>
  {/if}

  <div class="field-group">
    <div class="label-row">
      <label
        class="field-label"
        for={availableModels.length > 0 ? 'ai-model-select' : 'ai-model-manual-input'}
      >
        {$t('ai.modelLabel')}
      </label>
      <button
        type="button"
        class="icon-link-btn"
        aria-label={$t('ai.refreshModelsBtn')}
        title={$t('ai.refreshModelsBtn')}
        disabled={loadingModels}
        data-testid="ai-refresh-models-btn"
        onclick={() => void handleRefreshModels(false)}
      >
        <Icon name="refresh" size={16} />
        <span>{$t('ai.refreshModelsBtn')}</span>
      </button>
    </div>
    {#if availableModels.length > 0}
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
    {/if}
    <label class="field-label sr-only" for="ai-model-manual-input">{$t('ai.modelManualLabel')}</label>
    <input
      id="ai-model-manual-input"
      type="text"
      class="text-input mono"
      bind:value={customModelInput}
      placeholder={$t('ai.modelManualPlaceholder')}
      autocapitalize="off"
      spellcheck="false"
      onblur={handleManualModelCommit}
      data-testid="ai-model-manual-input"
    />
    {#if modelsStatus}
      <span class="meta-hint">{modelsStatus}</span>
    {/if}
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

      <Button
        variant="secondary"
        disabled={testing || (!status.unlocked && !apiKeyInput.trim())}
        loading={testing}
        testId="ai-test-connection-btn"
        onclick={handleTestConnection}
      >
        {testing ? $t('ai.testingConnection') : $t('ai.testConnectionBtn')}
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

  {#if testResult}
    <div
      class="banner"
      class:is-ok={testResult.ok}
      class:is-err={!testResult.ok}
      role={testResult.ok ? 'status' : 'alert'}
      data-testid="ai-test-result"
    >
      {testResult.text}
    </div>
  {/if}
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

  .label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .field-label {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .icon-link-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-height: var(--touch-target);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .icon-link-btn:active {
    background-color: var(--bg-control);
    transform: scale(0.97);
  }

  .meta-hint {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .provider-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-2);
  }

  .provider-btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-2);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .provider-btn:active {
    transform: scale(0.97);
    background-color: var(--bg-control-hover);
  }

  .provider-btn.is-active {
    border-color: var(--accent);
    background-color: var(--accent-soft);
    color: var(--text-primary);
    font-weight: var(--weight-semibold);
  }

  .cors-notice {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .cors-text {
    margin: 0;
    font-size: var(--text-sm);
    line-height: 1.45;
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

  .actions-row > :global(*) {
    flex: 1 1 140px;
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
</style>
