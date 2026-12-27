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
  import Button from '../common/Button.svelte';
  import Checkbox from '../common/Checkbox.svelte';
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
  <div class="intro-block" data-testid="sync-optional-notice">
    <span class="optional-label" data-testid="sync-optional-badge">
      {$t('sync.optionalBadge')}
    </span>
    <p class="info-body">{$t('sync.optionalNotice')}</p>
  </div>

  <div class="status-row" data-testid="sync-token-status">
    <div class="status-main">
      {#if !tokenStatus.present}
        <span class="status-dot" aria-hidden="true"></span>
        <span class="status-text">{$t('sync.statusMissing')}</span>
      {:else if tokenStatus.unlocked}
        <span class="status-dot is-ready" aria-hidden="true"></span>
        <span class="status-text">
          {$t('sync.statusReady', {
            mode: $t(tokenStatus.mode === 'passphrase' ? 'vault.modePassphrase' : 'vault.modeDevice'),
          })}
          {#if tokenStatus.mode === 'passphrase'}
            <span class="sr-only"> (PBKDF2)</span>
          {/if}
        </span>
      {:else}
        <span class="status-dot is-warn" aria-hidden="true"></span>
        <span class="status-text">{$t('sync.statusLocked')}</span>
      {/if}
    </div>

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
          aria-label={$t('sync.passphrasePlaceholder')}
          autocomplete="off"
          data-testid="sync-unlock-input"
        />
        <Button
          variant="secondary"
          disabled={busy || !unlockPassInput.trim()}
          loading={busy}
          testId="sync-unlock-btn"
          onclick={handleUnlock}
        >
          {$t('sync.unlockBtn')}
        </Button>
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

    <Checkbox
      bind:checked={usePassphrase}
      label={$t('sync.passphraseToggle')}
      testId="sync-passphrase-toggle"
    />

    {#if usePassphrase}
      <input
        type="password"
        class="text-input"
        bind:value={passphraseInput}
        placeholder={$t('sync.passphrasePlaceholder')}
        aria-label={$t('sync.passphrasePlaceholder')}
        autocomplete="off"
        data-testid="sync-passphrase-input"
      />
    {/if}
  </div>

  <div class="actions-grid">
    <Button
      variant={Boolean(workspace && metaStore && tokenStatus.present && tokenStatus.unlocked && !tokenInput.trim()) ? 'secondary' : 'primary'}
      disabled={busy || !ownerInput.trim() || !repoInput.trim() || (!tokenInput.trim() && !tokenStatus.present)}
      loading={busy && !syncing}
      testId="sync-save-btn"
      onclick={handleSaveConfig}
    >
      {busy ? $t('common.loading') : $t('sync.saveBtn')}
    </Button>

    <Button
      variant="secondary"
      disabled={busy || !tokenStatus.present || !tokenStatus.unlocked || !ownerInput.trim() || !repoInput.trim()}
      testId="sync-test-btn"
      onclick={handleTestConnection}
    >
      {$t('sync.testBtn')}
    </Button>

    <Button
      variant={Boolean(workspace && metaStore && tokenStatus.present && tokenStatus.unlocked && !tokenInput.trim()) ? 'primary' : 'secondary'}
      disabled={busy || !workspace || !metaStore || !tokenStatus.present || !tokenStatus.unlocked || !ownerInput.trim() || !repoInput.trim()}
      loading={syncing}
      testId="sync-now-btn"
      onclick={() => void executeSync()}
    >
      {syncing ? $t('sync.syncingStatus') : $t('sync.syncNowBtn')}
    </Button>

    {#if tokenStatus.present || settings.syncConfig}
      <Button
        variant="destructive"
        disabled={busy}
        testId="sync-delete-token-btn"
        onclick={handleDeleteToken}
      >
        {$t('sync.deleteTokenBtn')}
      </Button>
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

  <details class="guide-details" data-testid="sync-permissions-guide">
    <summary class="details-summary">{$t('common.details')}</summary>
    <div class="details-body">
      <h3 class="guide-title">{$t('sync.permissionsTitle')}</h3>
      <p class="guide-body">{$t('sync.permissionsBody')}</p>
    </div>
  </details>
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
    gap: var(--space-4);
    min-width: 0;
  }

  .intro-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .optional-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-muted);
  }

  .info-body {
    margin: 0;
    font-size: var(--text-sm);
    line-height: 1.45;
    color: var(--text-secondary);
  }

  .status-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .status-main {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    background-color: var(--text-muted);
    flex-shrink: 0;
  }

  .status-dot.is-ready {
    background-color: var(--color-emerald-dot);
  }

  .status-dot.is-warn {
    background-color: var(--color-amber-dot);
  }

  .status-text {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
  }

  .last-synced-text {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .unlock-box {
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .unlock-prompt {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }

  .unlock-row {
    display: flex;
    gap: var(--space-2);
    align-items: center;
  }

  .two-col {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 96px;
    gap: var(--space-2);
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

  .actions-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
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

  .banner.is-warn {
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .banner.is-err {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .guide-details {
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

  .guide-details[open] .details-summary::after {
    transform: rotate(90deg);
  }

  .details-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding-bottom: var(--space-2);
  }

  .guide-title {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .guide-body {
    margin: 0;
    font-size: var(--text-sm);
    line-height: 1.5;
    color: var(--text-secondary);
    white-space: pre-line;
  }
</style>
