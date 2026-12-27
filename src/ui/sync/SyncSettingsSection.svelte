<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '../../core/i18n';
  import type { MetaStore } from '../../core/meta/store';
  import type { AppSettings, SyncConfig } from '../../core/meta/types';
  import {
    getDefaultSecretVault,
    redactSecrets,
    SecretVaultError,
    type SecretStatus,
  } from '../../core/security/key-vault';
  import { GitHubSyncClient } from '../../core/sync/github-api';
  import { syncAllProjects } from '../../core/sync/sync-engine';
  import {
    SYNC_SECRET_SLOT,
    SyncError,
    type SyncConflict,
    type SyncResolution,
  } from '../../core/sync/types';
  import type { Workspace } from '../../core/workspace/types';
  import SyncConflictModal from './SyncConflictModal.svelte';

  interface Props {
    settings: AppSettings;
    workspace: Workspace | null;
    metaStore: MetaStore | null;
    onUpdateSettings: (next: AppSettings) => void | Promise<void>;
    onProjectsSynced?: () => void | Promise<void>;
  }

  let {
    settings,
    workspace,
    metaStore,
    onUpdateSettings,
    onProjectsSynced,
  }: Props = $props();

  const vault = getDefaultSecretVault();

  let tokenStatus = $state<SecretStatus>({ present: false, mode: null, unlocked: false });
  let ownerInput = $state('');
  let repoInput = $state('');
  let branchInput = $state('main');
  let tokenInput = $state('');
  let usePassphrase = $state(false);
  let passphraseInput = $state('');
  let unlockPassInput = $state('');

  let busy = $state(false);
  let syncing = $state(false);
  let notice = $state<string | null>(null);
  let publicRepoWarning = $state<string | null>(null);
  let errorText = $state<string | null>(null);
  let pendingConflicts = $state<SyncConflict[]>([]);

  async function refreshTokenStatus(): Promise<void> {
    tokenStatus = await vault.getStatus(SYNC_SECRET_SLOT);
  }

  onMount(() => {
    if (settings.syncConfig) {
      ownerInput = settings.syncConfig.owner;
      repoInput = settings.syncConfig.repo;
      branchInput = settings.syncConfig.branch || 'main';
    }
    void refreshTokenStatus();
  });

  function buildCurrentConfig(): SyncConfig | null {
    const owner = ownerInput.trim();
    const repo = repoInput.trim();
    const branch = branchInput.trim() || 'main';
    if (!owner || !repo) return null;
    return {
      owner,
      repo,
      branch,
      ...(settings.syncConfig?.lastSyncedAt
        ? { lastSyncedAt: settings.syncConfig.lastSyncedAt }
        : {}),
      ...(settings.syncConfig?.lastSyncedHashes
        ? { lastSyncedHashes: settings.syncConfig.lastSyncedHashes }
        : {}),
    };
  }

  function mapSyncErrorMessage(err: unknown, secret?: string): string {
    if (err instanceof SyncError) {
      switch (err.code) {
        case 'invalid_token':
          return $t('sync.errorInvalidToken');
        case 'forbidden_scope':
          return $t('sync.errorForbiddenScope');
        case 'repo_not_found':
          return $t('sync.errorRepoNotFound');
        case 'rate_limit':
          return $t('sync.errorRateLimit');
        case 'offline':
          return $t('sync.errorOffline');
        case 'invalid_config':
          return $t('sync.errorMissingFields');
        default:
          return $t('sync.errorGeneric', {
            message: redactSecrets(err.message, secret ? [secret] : []),
          });
      }
    }
    if (err instanceof SecretVaultError && err.code === 'locked') {
      return $t('sync.statusLocked');
    }
    return $t('sync.errorGeneric', {
      message: redactSecrets(
        err instanceof Error ? err.message : String(err),
        secret ? [secret] : [],
      ),
    });
  }

  function formatTimestamp(ms: number): string {
    try {
      return new Date(ms).toLocaleString();
    } catch {
      return String(ms);
    }
  }

  async function handleSaveConfig(): Promise<void> {
    if (busy) return;
    const owner = ownerInput.trim();
    const repo = repoInput.trim();
    const branch = branchInput.trim() || 'main';
    const rawToken = tokenInput.trim();

    if (!owner || !repo || (!rawToken && !tokenStatus.present)) {
      errorText = $t('sync.errorMissingFields');
      return;
    }

    if (rawToken && usePassphrase && !passphraseInput.trim()) {
      errorText = $t('sync.passphrasePlaceholder');
      return;
    }

    busy = true;
    notice = null;
    errorText = null;
    try {
      if (rawToken) {
        tokenStatus = await vault.setSecret(
          SYNC_SECRET_SLOT,
          rawToken,
          usePassphrase ? { passphrase: passphraseInput } : undefined,
        );
        tokenInput = '';
        passphraseInput = '';
      } else {
        await refreshTokenStatus();
      }

      await onUpdateSettings({
        ...settings,
        syncConfig: {
          owner,
          repo,
          branch,
          ...(settings.syncConfig?.lastSyncedAt
            ? { lastSyncedAt: settings.syncConfig.lastSyncedAt }
            : {}),
          ...(settings.syncConfig?.lastSyncedHashes
            ? { lastSyncedHashes: settings.syncConfig.lastSyncedHashes }
            : {}),
        },
      });
      notice = $t('sync.savedSuccess');
    } catch (err) {
      errorText = mapSyncErrorMessage(err);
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
      await vault.unlockSecret(SYNC_SECRET_SLOT, unlockPassInput);
      unlockPassInput = '';
      await refreshTokenStatus();
    } catch (err) {
      if (err instanceof SecretVaultError && err.code === 'invalid_passphrase') {
        errorText = $t('sync.wrongPassphrase');
      } else {
        errorText = mapSyncErrorMessage(err);
      }
    } finally {
      busy = false;
    }
  }

  async function handleTestConnection(): Promise<void> {
    if (busy || !tokenStatus.present || !tokenStatus.unlocked) return;
    const cfg = buildCurrentConfig();
    if (!cfg) {
      errorText = $t('sync.errorMissingFields');
      return;
    }

    busy = true;
    notice = null;
    errorText = null;
    publicRepoWarning = null;
    let token = '';
    try {
      token = await vault.getSecret(SYNC_SECRET_SLOT);
      const client = new GitHubSyncClient();
      const info = await client.verifyRepo(cfg.owner, cfg.repo, token);
      notice = $t('sync.testSuccess', { repo: info.fullName });
      if (!info.isPrivate) {
        publicRepoWarning = $t('sync.publicRepoWarning', { repo: info.fullName });
      }
    } catch (err) {
      errorText = mapSyncErrorMessage(err, token);
    } finally {
      token = '';
      busy = false;
    }
  }

  async function executeSync(resolutions?: Record<string, SyncResolution>): Promise<void> {
    if (!workspace || !metaStore || !tokenStatus.present || !tokenStatus.unlocked) return;
    const cfg = buildCurrentConfig();
    if (!cfg) {
      errorText = $t('sync.errorMissingFields');
      return;
    }

    busy = true;
    syncing = true;
    notice = null;
    errorText = null;
    let token = '';
    try {
      token = await vault.getSecret(SYNC_SECRET_SLOT);
      const result = await syncAllProjects({
        ws: workspace,
        metaStore,
        config: cfg,
        token,
        resolutions,
      });

      const nextSyncConfig: SyncConfig = {
        owner: cfg.owner,
        repo: cfg.repo,
        branch: cfg.branch,
        lastSyncedAt: result.lastSyncedAt,
        lastSyncedHashes: result.nextHashes,
      };

      await onUpdateSettings({
        ...settings,
        syncConfig: nextSyncConfig,
      });
      await onProjectsSynced?.();

      if (result.conflicts.length > 0) {
        pendingConflicts = result.conflicts;
      } else {
        pendingConflicts = [];
        notice = $t('sync.summaryResult', {
          pushed: result.pushed.length,
          pulled: result.pulled.length,
          unchanged: result.unchanged.length,
        });
      }
    } catch (err) {
      errorText = mapSyncErrorMessage(err, token);
    } finally {
      token = '';
      syncing = false;
      busy = false;
    }
  }

  async function handleDeleteToken(): Promise<void> {
    if (busy) return;
    busy = true;
    notice = null;
    publicRepoWarning = null;
    errorText = null;
    try {
      await vault.deleteSecret(SYNC_SECRET_SLOT);
      tokenStatus = await vault.getStatus(SYNC_SECRET_SLOT);
      tokenInput = '';
      passphraseInput = '';
      unlockPassInput = '';
      pendingConflicts = [];
      await onUpdateSettings({
        ...settings,
        syncConfig: undefined,
      });
      notice = $t('sync.deletedSuccess');
    } catch (err) {
      errorText = mapSyncErrorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="sync-settings" data-testid="sync-settings-section">
  <div class="info-card" data-testid="sync-optional-notice">
    <div class="info-head">
      <span class="optional-pill" data-testid="sync-optional-badge">
        {$t('sync.optionalBadge')}
      </span>
    </div>
    <p class="info-body">{$t('sync.optionalNotice')}</p>
  </div>

  <div class="guide-card" data-testid="sync-permissions-guide">
    <h3 class="guide-title">{$t('sync.permissionsTitle')}</h3>
    <p class="guide-body">{$t('sync.permissionsBody')}</p>
  </div>

  <div class="status-row" data-testid="sync-token-status">
    {#if !tokenStatus.present}
      <span class="status-pill is-muted">{$t('sync.statusMissing')}</span>
    {:else if tokenStatus.unlocked}
      <span class="status-pill is-ready">
        {$t('sync.statusReady', {
          mode: tokenStatus.mode === 'passphrase' ? 'PBKDF2' : 'Device Key',
        })}
      </span>
    {:else}
      <span class="status-pill is-warn">{$t('sync.statusLocked')}</span>
    {/if}

    {#if settings.syncConfig?.lastSyncedAt}
      <span class="last-synced-text" data-testid="sync-last-synced">
        {$t('sync.lastSyncedAt', { time: formatTimestamp(settings.syncConfig.lastSyncedAt) })}
      </span>
    {/if}
  </div>

  {#if tokenStatus.present && !tokenStatus.unlocked}
    <div class="unlock-box" data-testid="sync-unlock-box">
      <p class="unlock-prompt">{$t('sync.unlockPrompt')}</p>
      <div class="unlock-row">
        <input
          type="password"
          class="text-input"
          bind:value={unlockPassInput}
          placeholder={$t('sync.passphrasePlaceholder')}
          autocomplete="off"
          data-testid="sync-unlock-input"
        />
        <button
          type="button"
          class="primary-btn"
          disabled={busy || !unlockPassInput.trim()}
          data-testid="sync-unlock-btn"
          onclick={handleUnlock}
        >
          {$t('sync.unlockBtn')}
        </button>
      </div>
    </div>
  {/if}

  <div class="field-group">
    <label class="field-label" for="sync-owner-field">{$t('sync.ownerLabel')}</label>
    <input
      id="sync-owner-field"
      type="text"
      class="text-input mono"
      bind:value={ownerInput}
      placeholder={$t('sync.ownerPlaceholder')}
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      data-testid="sync-owner-input"
    />
  </div>

  <div class="two-col">
    <div class="field-group">
      <label class="field-label" for="sync-repo-field">{$t('sync.repoLabel')}</label>
      <input
        id="sync-repo-field"
        type="text"
        class="text-input mono"
        bind:value={repoInput}
        placeholder={$t('sync.repoPlaceholder')}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        data-testid="sync-repo-input"
      />
    </div>
    <div class="field-group">
      <label class="field-label" for="sync-branch-field">{$t('sync.branchLabel')}</label>
      <input
        id="sync-branch-field"
        type="text"
        class="text-input mono"
        bind:value={branchInput}
        placeholder="main"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        data-testid="sync-branch-input"
      />
    </div>
  </div>

  <div class="field-group">
    <label class="field-label" for="sync-pat-field">{$t('sync.tokenLabel')}</label>
    <input
      id="sync-pat-field"
      type="password"
      class="text-input mono"
      bind:value={tokenInput}
      placeholder={$t('sync.tokenPlaceholder')}
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      data-testid="sync-token-input"
    />

    <label class="check-row">
      <input
        type="checkbox"
        bind:checked={usePassphrase}
        data-testid="sync-passphrase-toggle"
      />
      <span>{$t('sync.passphraseToggle')}</span>
    </label>

    {#if usePassphrase}
      <input
        type="password"
        class="text-input"
        bind:value={passphraseInput}
        placeholder={$t('sync.passphrasePlaceholder')}
        autocomplete="off"
        data-testid="sync-passphrase-input"
      />
    {/if}
  </div>

  <div class="actions-grid">
    <button
      type="button"
      class="primary-btn"
      disabled={busy || !ownerInput.trim() || !repoInput.trim() || (!tokenInput.trim() && !tokenStatus.present)}
      aria-busy={busy}
      data-testid="sync-save-btn"
      onclick={handleSaveConfig}
    >
      {busy ? $t('common.loading') : $t('sync.saveBtn')}
    </button>

    <button
      type="button"
      class="secondary-btn"
      disabled={busy || !tokenStatus.present || !tokenStatus.unlocked || !ownerInput.trim() || !repoInput.trim()}
      aria-busy={busy}
      data-testid="sync-test-btn"
      onclick={handleTestConnection}
    >
      {$t('sync.testBtn')}
    </button>

    <button
      type="button"
      class="primary-btn"
      disabled={busy || !workspace || !metaStore || !tokenStatus.present || !tokenStatus.unlocked || !ownerInput.trim() || !repoInput.trim()}
      aria-busy={busy}
      data-testid="sync-now-btn"
      onclick={() => void executeSync()}
    >
      {syncing ? $t('sync.syncingStatus') : $t('sync.syncNowBtn')}
    </button>

    {#if tokenStatus.present || settings.syncConfig}
      <button
        type="button"
        class="danger-btn"
        disabled={busy}
        data-testid="sync-delete-token-btn"
        onclick={handleDeleteToken}
      >
        {$t('sync.deleteTokenBtn')}
      </button>
    {/if}
  </div>

  {#if publicRepoWarning}
    <div class="banner is-warn" role="alert" data-testid="sync-public-repo-warning">
      {publicRepoWarning}
    </div>
  {/if}

  {#if notice}
    <div class="banner is-ok" role="status" data-testid="sync-result-banner">{notice}</div>
  {/if}

  {#if errorText}
    <div class="banner is-err" role="alert" data-testid="sync-error-banner">{errorText}</div>
  {/if}
</div>

<SyncConflictModal
  open={pendingConflicts.length > 0}
  conflicts={pendingConflicts}
  {busy}
  onResolve={async (resolutions) => {
    await executeSync(resolutions);
  }}
  onCancel={() => {
    pendingConflicts = [];
  }}
/>

<style>
  .sync-settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .info-card,
  .guide-card {
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-strong);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .info-head {
    display: flex;
    align-items: center;
    justify-content: flex-start;
  }

  .optional-pill {
    display: inline-flex;
    align-items: center;
    padding: 3px 10px;
    border-radius: var(--radius-pill);
    background-color: var(--accent);
    color: var(--accent-fg);
    font-size: 0.75rem;
    font-weight: 700;
  }

  .info-body {
    margin: 0;
    font-size: 0.8125rem;
    line-height: 1.45;
    color: var(--text-primary);
  }

  .guide-title {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 650;
    color: var(--text-primary);
  }

  .guide-body {
    margin: 0;
    font-size: 0.8125rem;
    line-height: 1.5;
    color: var(--text-secondary);
    white-space: pre-line;
  }

  .status-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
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
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    color: var(--text-primary);
  }

  .status-pill.is-warn {
    background-color: var(--danger-subtle);
    color: var(--text-primary);
  }

  .last-synced-text {
    font-size: 0.78rem;
    color: var(--text-secondary);
  }

  .unlock-box {
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .unlock-prompt {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--text-secondary);
  }

  .unlock-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .two-col {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    gap: 8px;
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .field-label {
    font-size: 0.75rem;
    font-weight: 650;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }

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

  .check-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--touch-target);
    font-size: 0.8125rem;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .actions-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .primary-btn,
  .secondary-btn,
  .danger-btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }

  .primary-btn {
    background-color: var(--accent);
    color: var(--accent-fg);
  }

  .secondary-btn {
    border: 1px solid var(--border-strong);
    background-color: var(--bg-surface-secondary);
    color: var(--text-primary);
  }

  .danger-btn {
    border: 1px solid var(--danger);
    background-color: var(--danger-subtle);
    color: var(--danger);
  }

  .primary-btn:disabled,
  .secondary-btn:disabled,
  .danger-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .banner {
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    font-size: 0.8125rem;
    line-height: 1.4;
  }

  .banner.is-ok {
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-strong);
    color: var(--text-primary);
  }

  .banner.is-warn,
  .banner.is-err {
    background-color: var(--danger-subtle);
    border: 1px solid var(--danger);
    color: var(--text-primary);
  }
</style>
