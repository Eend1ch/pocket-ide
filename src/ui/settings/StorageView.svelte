<script lang="ts">
  import { untrack } from 'svelte';
  import {
    getEngineConsentItem,
    shouldAskEngineConsent,
    type EngineConsentItem,
  } from '../../core/engines/consent';
  import type {
    EngineInfo,
    EngineManager,
    EngineStatus,
    OfflineBundleProgress,
    StorageSummary,
  } from '../../core/engines/manager';
  import type { EngineInstallProgress } from '../../core/engines/types';
  import { isTranslationKey, t } from '../../core/i18n';
  import type { AppSettings } from '../../core/meta/types';
  import type { Workspace } from '../../core/workspace/types';
  import ConfirmDialog from '../common/ConfirmDialog.svelte';
  import EngineConsentModal from '../common/EngineConsentModal.svelte';
  import { formatBytes } from '../common/format';
  import DangerDeleteModal from './DangerDeleteModal.svelte';

  interface Props {
    engineManager: EngineManager;
    workspace: Workspace | null;
    settings?: AppSettings;
    onUpdateSettings?: (next: AppSettings) => void | Promise<void>;
    open?: boolean;
    onExportAll: () => void | Promise<void>;
    onAfterDeleteAll?: () => void | Promise<void>;
  }

  let {
    engineManager,
    workspace,
    settings,
    onUpdateSettings,
    open = true,
    onExportAll,
    onAfterDeleteAll,
  }: Props = $props();

  let engines = $state<EngineInfo[]>([]);
  let summary = $state<StorageSummary | null>(null);
  let loading = $state(false);
  let actionBusy = $state(false);
  let activeInstallProgress = $state<EngineInstallProgress | null>(null);
  let bundleProgress = $state<OfflineBundleProgress | null>(null);
  let selectedOfflineIds = $state<string[]>([]);
  let confirmMode = $state<'build-cache' | 'remove-all-engines' | null>(null);
  let dangerModalOpen = $state(false);
  let consentOpen = $state(false);
  let consentItems = $state<EngineConsentItem[]>([]);
  let consentResolve: ((result: { approved: boolean; dontAskAgain: boolean }) => void) | null =
    null;
  let statusNotice = $state<string | null>(null);
  let errorNotice = $state<string | null>(null);

  let wasOpen = false;
  let lastWorkspace: Workspace | null | undefined = undefined;
  let lastManager: EngineManager | undefined = undefined;
  let refreshSeq = 0;

  const pendingOfflineEngines = $derived(
    engines.filter((engine) => engine.status !== 'installed'),
  );

  const selectedPendingIds = $derived(
    pendingOfflineEngines
      .filter((engine) => selectedOfflineIds.includes(engine.id))
      .map((engine) => engine.id),
  );

  const selectedEstimatedBytes = $derived(
    pendingOfflineEngines
      .filter((engine) => selectedPendingIds.includes(engine.id))
      .reduce((sum, engine) => sum + Math.max(0, engine.estimatedBytes), 0),
  );

  const barMetrics = $derived.by(() => {
    const enginesBytes = Math.max(0, summary?.enginesBytes ?? 0);
    const buildCacheBytes = Math.max(0, summary?.buildCacheBytes ?? 0);
    const projectsBytes = Math.max(0, summary?.projectsBytes ?? 0);
    const quotaBytes = Math.max(0, summary?.quotaBytes ?? 0);
    const trackedTotal = enginesBytes + buildCacheBytes + projectsBytes;

    // Use quota scale only when quota is close to tracked usage; otherwise scale
    // against tracked bytes so engine additions/removals visibly resize the bar.
    const useQuotaScale =
      quotaBytes > 0 &&
      trackedTotal > 0 &&
      quotaBytes >= trackedTotal &&
      quotaBytes <= trackedTotal * 4;

    const denominator = Math.max(useQuotaScale ? quotaBytes : trackedTotal, 1);
    const enginesPct =
      trackedTotal > 0 ? Math.min(100, (enginesBytes / denominator) * 100) : 0;
    const cachePct =
      trackedTotal > 0
        ? Math.min(100 - enginesPct, (buildCacheBytes / denominator) * 100)
        : 0;
    const projectsPct =
      trackedTotal > 0
        ? Math.min(100 - enginesPct - cachePct, (projectsBytes / denominator) * 100)
        : 0;

    return {
      enginesBytes,
      buildCacheBytes,
      projectsBytes,
      enginesPct,
      cachePct,
      projectsPct,
    };
  });

  const usageText = $derived.by(() => {
    if (!summary) return '';
    if (summary.estimateSupported && summary.quotaBytes > 0) {
      return $t('storage.usedOfQuota', {
        used: formatBytes(summary.usageBytes),
        quota: formatBytes(summary.quotaBytes),
      });
    }
    return $t('storage.usedTotal', {
      used: formatBytes(summary.usageBytes),
    });
  });

  $effect(() => {
    const isOpen = open;
    const currentWs = workspace;
    const currentManager = engineManager;

    if (!isOpen) {
      wasOpen = false;
      lastWorkspace = currentWs;
      lastManager = currentManager;
      return;
    }

    if (
      !wasOpen ||
      currentWs !== lastWorkspace ||
      currentManager !== lastManager
    ) {
      wasOpen = true;
      lastWorkspace = currentWs;
      lastManager = currentManager;
      untrack(() => {
        void refresh();
      });
    }
  });

  async function refresh(): Promise<void> {
    const seq = ++refreshSeq;
    loading = true;
    try {
      const [nextEngines, nextSummary] = await Promise.all([
        engineManager.getEngineInfos(),
        engineManager.getStorageSummary(workspace),
      ]);
      if (seq !== refreshSeq) return;
      engines = nextEngines;
      summary = nextSummary;
      const pendingIds = new Set(
        nextEngines
          .filter((engine) => engine.status !== 'installed')
          .map((engine) => engine.id),
      );
      selectedOfflineIds = selectedOfflineIds.filter((id) => pendingIds.has(id));
    } catch (err) {
      if (seq !== refreshSeq) return;
      errorNotice = err instanceof Error ? err.message : String(err);
    } finally {
      if (seq === refreshSeq) {
        loading = false;
      }
    }
  }

  function getEngineName(
    engine: Pick<EngineInfo, 'id' | 'displayNameKey'>,
  ): string {
    return isTranslationKey(engine.displayNameKey)
      ? $t(engine.displayNameKey)
      : engine.id;
  }

  function getEngineNameById(engineId: string): string {
    const match = engines.find((entry) => entry.id === engineId);
    if (match) return getEngineName(match);
    const candidate = `engine.${engineId}.name`;
    return isTranslationKey(candidate) ? $t(candidate) : engineId;
  }

  function getStatusLabel(status: EngineStatus): string {
    switch (status) {
      case 'installed':
        return $t('storage.status.installed');
      case 'update_available':
        return $t('storage.status.updateAvailable');
      case 'not_installed':
      default:
        return $t('storage.status.notInstalled');
    }
  }

  function computePercent(loaded: number, total: number): number {
    if (total <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((loaded / total) * 100)));
  }

  function toggleOfflineSelection(engineId: string): void {
    if (selectedOfflineIds.includes(engineId)) {
      selectedOfflineIds = selectedOfflineIds.filter((id) => id !== engineId);
    } else {
      selectedOfflineIds = [...selectedOfflineIds, engineId];
    }
  }

  function askConsent(items: EngineConsentItem[]): Promise<{ approved: boolean; dontAskAgain: boolean }> {
    if (items.length === 0) {
      return Promise.resolve({ approved: true, dontAskAgain: false });
    }
    consentItems = items;
    consentOpen = true;
    return new Promise((resolve) => {
      consentResolve = resolve;
    });
  }

  function finishConsent(approved: boolean, dontAskAgain: boolean): void {
    consentOpen = false;
    const resolve = consentResolve;
    consentResolve = null;
    resolve?.({ approved, dontAskAgain });
  }

  async function persistConsentSkip(engineId: string, skip: boolean): Promise<void> {
    if (!settings || !onUpdateSettings) return;
    await onUpdateSettings({
      ...settings,
      engineConsentSkip: {
        ...settings.engineConsentSkip,
        [engineId]: skip,
      },
    });
  }

  async function handleInstallEngine(engine: EngineInfo): Promise<void> {
    if (actionBusy) return;

    if (shouldAskEngineConsent(engine.id, settings)) {
      const item = getEngineConsentItem(engine.id) ?? {
        id: engine.id,
        displayNameKey: engine.displayNameKey,
        version: engine.version,
        estimatedBytes: engine.estimatedBytes,
        heavy: engine.heavy,
      };
      const decision = await askConsent([item]);
      if (!decision.approved) {
        return;
      }
      if (decision.dontAskAgain) {
        await persistConsentSkip(engine.id, true);
      }
    }

    actionBusy = true;
    statusNotice = null;
    errorNotice = null;
    activeInstallProgress = {
      engineId: engine.id,
      loadedBytes: 0,
      totalBytes: engine.estimatedBytes,
    };

    try {
      await engineManager.installEngine(engine.id, (progress) => {
        activeInstallProgress = progress;
      });
      statusNotice = $t('engine.ready', { name: getEngineName(engine) });
    } catch (err) {
      errorNotice = err instanceof Error ? err.message : String(err);
    } finally {
      activeInstallProgress = null;
      actionBusy = false;
      await refresh();
    }
  }

  async function handleRemoveEngine(engine: EngineInfo): Promise<void> {
    if (actionBusy) return;
    actionBusy = true;
    statusNotice = null;
    errorNotice = null;

    try {
      await engineManager.removeEngine(engine.id);
      statusNotice = $t('storage.doneRemoveEngine', {
        name: getEngineName(engine),
      });
    } catch (err) {
      errorNotice = err instanceof Error ? err.message : String(err);
    } finally {
      actionBusy = false;
      await refresh();
    }
  }

  async function handleInstallOfflineBundle(): Promise<void> {
    if (actionBusy || selectedPendingIds.length === 0) return;
    const ids = [...selectedPendingIds];

    const needsConsent = ids.some((id) => shouldAskEngineConsent(id, settings));
    if (needsConsent) {
      const items = ids
        .map((id) => {
          const info = engines.find((e) => e.id === id);
          return (
            getEngineConsentItem(id) ??
            (info
              ? {
                  id: info.id,
                  displayNameKey: info.displayNameKey,
                  version: info.version,
                  estimatedBytes: info.estimatedBytes,
                  heavy: info.heavy,
                }
              : null)
          );
        })
        .filter((x): x is EngineConsentItem => x !== null);
      const decision = await askConsent(items);
      if (!decision.approved) {
        return;
      }
      if (decision.dontAskAgain && ids.length === 1 && ids[0]) {
        await persistConsentSkip(ids[0], true);
      }
    }

    const totalEstimated = selectedEstimatedBytes;
    actionBusy = true;
    statusNotice = null;
    errorNotice = null;
    bundleProgress = {
      completedCount: 0,
      totalCount: ids.length,
      currentEngineId: ids[0] ?? '',
      loadedBytes: 0,
      totalBytes: totalEstimated,
    };

    try {
      await engineManager.installOfflineBundle(ids, (progress) => {
        bundleProgress = progress;
      });
      selectedOfflineIds = [];
      statusNotice = $t('storage.doneInstallBundle', { count: ids.length });
    } catch (err) {
      errorNotice = err instanceof Error ? err.message : String(err);
    } finally {
      bundleProgress = null;
      actionBusy = false;
      await refresh();
    }
  }

  async function handleConfirmClearBuildCache(): Promise<void> {
    if (actionBusy || !workspace) return;
    actionBusy = true;
    statusNotice = null;
    errorNotice = null;

    try {
      await engineManager.clearBuildCache(workspace);
      confirmMode = null;
      statusNotice = $t('storage.doneClearBuildCache');
    } catch (err) {
      errorNotice = err instanceof Error ? err.message : String(err);
      confirmMode = null;
    } finally {
      actionBusy = false;
      await refresh();
    }
  }

  async function handleConfirmRemoveAllEngines(): Promise<void> {
    if (actionBusy) return;
    actionBusy = true;
    statusNotice = null;
    errorNotice = null;

    try {
      await engineManager.removeAllEngines();
      confirmMode = null;
      statusNotice = $t('storage.doneRemoveAllEngines');
    } catch (err) {
      errorNotice = err instanceof Error ? err.message : String(err);
      confirmMode = null;
    } finally {
      actionBusy = false;
      await refresh();
    }
  }

  async function handleConfirmDeleteAll(): Promise<void> {
    if (actionBusy || !workspace) return;
    actionBusy = true;
    statusNotice = null;
    errorNotice = null;

    try {
      await engineManager.deleteEverything(workspace);
      dangerModalOpen = false;
      selectedOfflineIds = [];
      await refresh();
      await onAfterDeleteAll?.();
    } catch (err) {
      errorNotice = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      actionBusy = false;
    }
  }
</script>

<div class="storage-view" data-testid="storage-view">
  {#if errorNotice}
    <div class="notice notice-error" role="alert" data-testid="storage-error-banner">
      {errorNotice}
    </div>
  {:else if statusNotice}
    <div class="notice notice-status" role="status" data-testid="storage-status-banner">
      {statusNotice}
    </div>
  {/if}

  {#if loading && !summary && engines.length === 0}
    <div class="storage-card loading-card" data-testid="storage-loading">
      <p class="muted-text">{$t('common.loading')}</p>
    </div>
  {:else}
    {#if summary}
      <section class="storage-card" aria-label={$t('storage.summaryTitle')}>
        <div class="card-header-row">
          <h3 class="section-heading">{$t('storage.summaryTitle')}</h3>
          <span class="usage-text mono" data-testid="storage-usage-text">
            {usageText}
          </span>
        </div>

        <div
          class="usage-bar"
          role="img"
          aria-label={usageText}
          data-testid="storage-usage-bar"
          data-engines-bytes={summary.enginesBytes}
          data-usage-bytes={summary.usageBytes}
          data-quota-bytes={summary.quotaBytes}
          data-build-cache-bytes={summary.buildCacheBytes}
          data-projects-bytes={summary.projectsBytes}
        >
          <div
            class="bar-segment segment-engines"
            class:is-nonempty={barMetrics.enginesBytes > 0}
            style:width={`${barMetrics.enginesPct}%`}
            data-testid="storage-bar-engines"
          ></div>
          <div
            class="bar-segment segment-cache"
            class:is-nonempty={barMetrics.buildCacheBytes > 0}
            style:width={`${barMetrics.cachePct}%`}
            data-testid="storage-bar-build-cache"
          ></div>
          <div
            class="bar-segment segment-projects"
            class:is-nonempty={barMetrics.projectsBytes > 0}
            style:width={`${barMetrics.projectsPct}%`}
            data-testid="storage-bar-projects"
          ></div>
        </div>

        <ul class="legend-grid">
          <li class="legend-item">
            <span class="legend-label-group">
              <span class="legend-dot dot-engines" aria-hidden="true"></span>
              <span class="legend-label">{$t('storage.enginesLabel')}</span>
            </span>
            <span class="legend-size mono" data-testid="storage-engines-size">
              {formatBytes(summary.enginesBytes)}
            </span>
          </li>
          <li class="legend-item">
            <span class="legend-label-group">
              <span class="legend-dot dot-cache" aria-hidden="true"></span>
              <span class="legend-label">{$t('storage.buildCacheLabel')}</span>
            </span>
            <span class="legend-size mono" data-testid="storage-build-cache-size">
              {formatBytes(summary.buildCacheBytes)}
            </span>
          </li>
          <li class="legend-item">
            <span class="legend-label-group">
              <span class="legend-dot dot-projects" aria-hidden="true"></span>
              <span class="legend-label">{$t('storage.projectsLabel')}</span>
            </span>
            <span class="legend-size mono" data-testid="storage-projects-size">
              {formatBytes(summary.projectsBytes)}
            </span>
          </li>
        </ul>
      </section>
    {/if}

    <section class="storage-card" aria-label={$t('storage.enginesTitle')}>
      <h3 class="section-heading">{$t('storage.enginesTitle')}</h3>

      <ul class="engines-list">
        {#each engines as engine (engine.id)}
          {@const isInstallingThis = activeInstallProgress?.engineId === engine.id}
          {@const installPct = isInstallingThis && activeInstallProgress
            ? computePercent(
                activeInstallProgress.loadedBytes,
                activeInstallProgress.totalBytes,
              )
            : 0}
          <li class="engine-row" data-testid={`engine-row-${engine.id}`}>
            <div class="engine-main">
              <div class="engine-title-line">
                <span class="engine-name">{getEngineName(engine)}</span>
                <div class="engine-badges">
                  <span
                    class="status-badge"
                    class:is-installed={engine.status === 'installed'}
                    class:is-update={engine.status === 'update_available'}
                    class:is-missing={engine.status === 'not_installed'}
                    data-testid={`engine-status-${engine.id}`}
                  >
                    {getStatusLabel(engine.status)}
                  </span>
                  {#if engine.activeWorker}
                    <span
                      class="status-badge is-worker"
                      data-testid={`engine-active-worker-${engine.id}`}
                    >
                      {$t('storage.activeWorkerBadge')}
                    </span>
                  {/if}
                </div>
              </div>

              <div class="engine-meta-line">
                <span class="engine-version mono">
                  {$t('storage.versionLabel', { version: engine.version })}
                </span>
                <span class="meta-dot" aria-hidden="true">·</span>
                <span class="engine-size mono" data-testid={`engine-size-${engine.id}`}>
                  {#if engine.status === 'not_installed'}
                    {$t('storage.estimatedSize', {
                      size: formatBytes(engine.estimatedBytes),
                    })}
                  {:else}
                    {formatBytes(engine.sizeBytes)}
                  {/if}
                </span>
              </div>
            </div>

            {#if isInstallingThis && activeInstallProgress}
              <div
                class="progress-box"
                role="status"
                aria-live="polite"
                data-testid={`engine-install-progress-${engine.id}`}
              >
                <div class="progress-meta">
                  <span class="progress-label">{$t('storage.installing')}</span>
                  <span class="progress-stats mono">
                    {formatBytes(activeInstallProgress.loadedBytes)} / {formatBytes(activeInstallProgress.totalBytes)} ({installPct}%)
                  </span>
                </div>
                <div
                  class="progress-track"
                  role="progressbar"
                  aria-label={$t('storage.installing')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={installPct}
                >
                  <div class="progress-fill" style:width={`${installPct}%`}></div>
                </div>
              </div>
            {/if}

            <div class="engine-actions">
              {#if engine.status === 'not_installed' || engine.status === 'update_available'}
                <button
                  type="button"
                  class="btn btn-primary touch-target"
                  disabled={actionBusy}
                  onclick={() => handleInstallEngine(engine)}
                  data-testid={`engine-install-${engine.id}`}
                >
                  {#if isInstallingThis}
                    {$t('storage.installing')}
                  {:else if engine.status === 'update_available'}
                    {$t('storage.updateBtn')}
                  {:else}
                    {$t('storage.installBtn')}
                  {/if}
                </button>
              {/if}

              {#if engine.status === 'installed' || engine.status === 'update_available'}
                <button
                  type="button"
                  class="btn btn-secondary touch-target"
                  disabled={actionBusy}
                  onclick={() => handleRemoveEngine(engine)}
                  data-testid={`engine-remove-${engine.id}`}
                >
                  {$t('storage.removeBtn')}
                </button>
              {/if}
            </div>

            {#if settings && onUpdateSettings}
              <label class="consent-skip-toggle touch-target">
                <input
                  type="checkbox"
                  checked={settings.engineConsentSkip?.[engine.id] === true}
                  onchange={(e) =>
                    void persistConsentSkip(
                      engine.id,
                      (e.currentTarget as HTMLInputElement).checked,
                    )
                  }
                  data-testid={`engine-consent-skip-${engine.id}`}
                />
                <span>{$t('storage.consentSkipLabel')}</span>
              </label>
            {/if}
          </li>
        {/each}
      </ul>
    </section>

    <section
      class="storage-card"
      aria-label={$t('storage.offlineTitle')}
      data-testid="offline-bundle-section"
    >
      <div class="offline-header">
        <h3 class="section-heading">{$t('storage.offlineTitle')}</h3>
        <p class="muted-text">{$t('storage.offlineDesc')}</p>
      </div>

      {#if engines.length > 0 && pendingOfflineEngines.length === 0}
        <p class="offline-all-ready" data-testid="offline-all-installed">
          {$t('storage.offlineAllInstalled')}
        </p>
      {:else if pendingOfflineEngines.length > 0}
        <div class="offline-list">
          {#each pendingOfflineEngines as engine (engine.id)}
            <label class="offline-option touch-target">
              <input
                type="checkbox"
                class="offline-checkbox"
                checked={selectedOfflineIds.includes(engine.id)}
                disabled={actionBusy}
                onchange={() => toggleOfflineSelection(engine.id)}
                data-testid={`offline-select-${engine.id}`}
              />
              <span class="offline-option-name">{getEngineName(engine)}</span>
              <span class="offline-option-size mono">
                {formatBytes(engine.estimatedBytes)}
              </span>
            </label>
          {/each}
        </div>

        {#if bundleProgress}
          {@const bundlePct = computePercent(
            bundleProgress.loadedBytes,
            bundleProgress.totalBytes,
          )}
          <div
            class="progress-box"
            role="status"
            aria-live="polite"
            data-testid="offline-bundle-progress"
          >
            <div class="progress-meta">
              <span class="progress-label">
                {$t('storage.installing')} {getEngineNameById(bundleProgress.currentEngineId)}
              </span>
              <span class="progress-stats mono">
                {bundleProgress.completedCount}/{bundleProgress.totalCount} · {formatBytes(bundleProgress.loadedBytes)} / {formatBytes(bundleProgress.totalBytes)} ({bundlePct}%)
              </span>
            </div>
            <div
              class="progress-track"
              role="progressbar"
              aria-label={$t('storage.offlineTitle')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={bundlePct}
            >
              <div class="progress-fill" style:width={`${bundlePct}%`}></div>
            </div>
          </div>
        {/if}

        <button
          type="button"
          class="btn btn-primary full-width touch-target"
          disabled={actionBusy || selectedPendingIds.length === 0}
          onclick={handleInstallOfflineBundle}
          data-testid="offline-bundle-download-btn"
        >
          <span>{$t('storage.offlineDownloadBtn')}</span>
          {#if selectedEstimatedBytes > 0}
            <span class="btn-size-hint mono">
              ({formatBytes(selectedEstimatedBytes)})
            </span>
          {/if}
        </button>
      {/if}
    </section>

    <section class="storage-card" aria-label={$t('storage.cleanupTitle')}>
      <h3 class="section-heading">{$t('storage.cleanupTitle')}</h3>

      <div class="cleanup-actions">
        <button
          type="button"
          class="btn btn-secondary full-width touch-target"
          disabled={actionBusy || !workspace}
          onclick={() => {
            confirmMode = 'build-cache';
          }}
          data-testid="storage-clear-build-cache-btn"
        >
          {$t('storage.clearBuildCacheBtn')}
        </button>

        <button
          type="button"
          class="btn btn-warning full-width touch-target"
          disabled={actionBusy}
          onclick={() => {
            confirmMode = 'remove-all-engines';
          }}
          data-testid="storage-remove-all-engines-btn"
        >
          {$t('storage.removeAllEnginesBtn')}
        </button>

        <button
          type="button"
          class="btn btn-danger full-width touch-target"
          disabled={actionBusy || !workspace}
          onclick={() => {
            dangerModalOpen = true;
          }}
          data-testid="storage-delete-all-btn"
        >
          {$t('storage.deleteAllBtn')}
        </button>
      </div>
    </section>
  {/if}
</div>

<ConfirmDialog
  open={confirmMode === 'build-cache'}
  title={$t('storage.clearBuildCacheBtn')}
  message={$t('storage.clearBuildCacheConfirm')}
  confirmLabel={$t('storage.clearBuildCacheBtn')}
  destructive={false}
  busy={actionBusy}
  testId="clear-build-cache-confirm-dialog"
  onConfirm={handleConfirmClearBuildCache}
  onClose={() => {
    if (!actionBusy) confirmMode = null;
  }}
/>

<ConfirmDialog
  open={confirmMode === 'remove-all-engines'}
  title={$t('storage.removeAllEnginesBtn')}
  message={$t('storage.removeAllEnginesConfirm')}
  confirmLabel={$t('storage.removeAllEnginesBtn')}
  destructive={true}
  busy={actionBusy}
  testId="remove-all-engines-confirm-dialog"
  onConfirm={handleConfirmRemoveAllEngines}
  onClose={() => {
    if (!actionBusy) confirmMode = null;
  }}
/>

<DangerDeleteModal
  open={dangerModalOpen}
  busy={actionBusy}
  {onExportAll}
  onConfirmDeleteAll={handleConfirmDeleteAll}
  onClose={() => {
    if (!actionBusy) dangerModalOpen = false;
  }}
/>

<EngineConsentModal
  open={consentOpen}
  items={consentItems}
  onApprove={(dontAskAgain) => finishConsent(true, dontAskAgain)}
  onCancel={() => finishConsent(false, false)}
/>

<style>
  .storage-view {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
    max-width: 100%;
  }

  .notice {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    font-size: 0.84375rem;
    line-height: 1.45;
    border: 1px solid var(--border-hairline);
    overflow-wrap: anywhere;
  }

  .notice-status {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
    border-color: color-mix(in srgb, var(--color-emerald) 30%, var(--border-hairline));
  }

  .notice-error {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    border-color: color-mix(in srgb, var(--color-crimson) 30%, var(--border-hairline));
  }

  .storage-card {
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
    max-width: 100%;
  }

  .loading-card {
    align-items: center;
    padding: var(--space-5) var(--space-4);
  }

  .card-header-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    min-width: 0;
  }

  .section-heading {
    font-size: 0.875rem;
    font-weight: 650;
    color: var(--text-primary);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .usage-text {
    font-size: 0.78rem;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .muted-text {
    font-size: 0.8125rem;
    line-height: 1.45;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .usage-bar {
    display: flex;
    align-items: stretch;
    width: 100%;
    height: 10px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    overflow: hidden;
  }

  .bar-segment {
    height: 100%;
    min-width: 0;
    flex: 0 1 auto;
    transition: width 220ms var(--ease-ios);
  }

  .bar-segment.is-nonempty {
    min-width: 4px;
  }

  .segment-engines {
    background-color: var(--accent);
  }

  .segment-cache {
    background-color: var(--color-amber);
  }

  .segment-projects {
    background-color: var(--color-emerald);
  }

  .legend-grid {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .legend-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    font-size: 0.8125rem;
    min-width: 0;
  }

  .legend-label-group {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    color: var(--text-secondary);
  }

  .legend-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .legend-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .dot-engines {
    background-color: var(--accent);
  }

  .dot-cache {
    background-color: var(--color-amber);
  }

  .dot-projects {
    background-color: var(--color-emerald);
  }

  .legend-size {
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .engines-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .engine-row {
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .engine-main {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .engine-title-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-width: 0;
  }

  .engine-name {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--text-primary);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .engine-badges {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    max-width: 100%;
  }

  .status-badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    font-size: 0.72rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .status-badge.is-installed {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
  }

  .status-badge.is-update {
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .status-badge.is-missing {
    background-color: var(--bg-control);
    color: var(--text-secondary);
  }

  .status-badge.is-worker {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .engine-meta-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 0.78rem;
    color: var(--text-secondary);
    min-width: 0;
  }

  .engine-version,
  .engine-size {
    overflow-wrap: anywhere;
  }

  .meta-dot {
    color: var(--text-muted);
  }

  .engine-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    min-width: 0;
  }

  .progress-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    min-width: 0;
  }

  .progress-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    font-size: 0.76rem;
    min-width: 0;
  }

  .progress-label {
    font-weight: 600;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .progress-stats {
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .progress-track {
    width: 100%;
    height: 6px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-elevated);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    border-radius: var(--radius-pill);
    background-color: var(--accent);
    transition: width 180ms var(--ease-ios);
  }

  .offline-header {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .offline-all-ready {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
    font-size: 0.8125rem;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .offline-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .offline-option {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: var(--space-2);
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    cursor: pointer;
    min-width: 0;
  }

  .offline-option:hover {
    background-color: var(--bg-control-hover);
  }

  .offline-checkbox {
    width: 20px;
    height: 20px;
    margin: 0;
    flex-shrink: 0;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .offline-option-name {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 0.875rem;
    font-weight: 550;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .offline-option-size {
    font-size: 0.78rem;
    color: var(--text-secondary);
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }

  .cleanup-actions {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    font-size: 0.875rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    max-width: 100%;
    text-align: center;
  }

  .full-width {
    width: 100%;
  }

  .btn-size-hint {
    font-size: 0.78rem;
    opacity: 0.9;
  }

  .btn-primary {
    background-color: var(--accent);
    color: #ffffff;
  }

  .btn-primary:hover:not(:disabled) {
    opacity: 0.92;
  }

  .btn-secondary {
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
  }

  .btn-secondary:hover:not(:disabled) {
    background-color: var(--bg-control-hover);
  }

  .btn-warning {
    background-color: var(--color-amber-soft);
    border: 1px solid color-mix(in srgb, var(--color-amber) 35%, var(--border-hairline));
    color: var(--color-amber);
  }

  .btn-warning:hover:not(:disabled) {
    opacity: 0.9;
  }

  .btn-danger {
    background-color: var(--color-crimson);
    color: #ffffff;
  }

  .btn-danger:hover:not(:disabled) {
    opacity: 0.92;
  }

  .consent-skip-toggle {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--touch-target);
    font-size: 0.8125rem;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
  }

  .consent-skip-toggle input {
    width: 18px;
    height: 18px;
    accent-color: var(--accent);
    flex-shrink: 0;
  }
</style>
