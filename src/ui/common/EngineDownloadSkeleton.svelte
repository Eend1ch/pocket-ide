<script lang="ts">
  import type { EngineInstallProgress } from '../../core/engines/types';
  import { isTranslationKey, t } from '../../core/i18n';
  import Icon from './Icon.svelte';

  interface Props {
    progress: EngineInstallProgress;
  }

  let { progress }: Props = $props();

  const engineName = $derived.by(() => {
    const candidateKey = `engine.${progress.engineId}.name`;
    return isTranslationKey(candidateKey) ? $t(candidateKey) : progress.engineId;
  });

  const hasKnownTotal = $derived(progress.totalBytes > 0);

  const percent = $derived.by(() => {
    if (progress.totalBytes <= 0) {
      return 0;
    }
    const pct = (progress.loadedBytes / progress.totalBytes) * 100;
    return Math.max(0, Math.min(100, Math.round(pct)));
  });

  const progressScale = $derived(percent / 100);

  const loadedMb = $derived(
    (Math.max(0, progress.loadedBytes) / (1024 * 1024)).toFixed(1),
  );
  const totalMb = $derived(
    (Math.max(0, progress.totalBytes) / (1024 * 1024)).toFixed(1),
  );

  const statusHeadline = $derived(
    hasKnownTotal
      ? $t('engine.downloading', { name: engineName })
      : $t('engine.installing', { name: engineName }),
  );
</script>

<div class="engine-install-slot">
  <div
    class="skeleton-card"
    role="status"
    aria-live="polite"
    data-testid="engine-install-banner"
  >
    <div class="skeleton-header">
      <div class="skeleton-icon" aria-hidden="true">
        <span class="skeleton-icon-shimmer"></span>
        <Icon name="download" size={18} />
      </div>

      <div class="skeleton-heading">
        <div class="skeleton-kicker-row">
          <span class="skeleton-kicker">{$t('engine.downloadSkeletonTitle')}</span>
          <span class="skeleton-mb" data-testid="engine-install-mb">
            {$t('engine.progressMb', {
              loaded: loadedMb,
              total: totalMb,
            })}
          </span>
        </div>

        <div class="skeleton-title-row">
          <span class="skeleton-engine-title" data-testid="engine-install-name">
            {statusHeadline}
          </span>
          {#if hasKnownTotal}
            <span class="skeleton-percent">{percent}%</span>
          {/if}
        </div>
      </div>
    </div>

    <div
      class="progress-track"
      class:is-indeterminate={!hasKnownTotal}
      role="progressbar"
      aria-label={statusHeadline}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <div
        class="progress-fill"
        style:transform={`scaleX(${progressScale})`}
      ></div>
    </div>

    <div class="skeleton-footer">
      <span class="offline-hint">
        {#if progress.currentFile}
          <span class="current-file mono">{progress.currentFile}</span>
          <span aria-hidden="true"> · </span>
        {/if}
        {$t('engine.downloadOfflineHint')}
      </span>
    </div>
  </div>
</div>

<style>
  .engine-install-slot {
    padding: var(--space-3);
    background-color: var(--bg-primary);
    border-bottom: 1px solid var(--border-hairline);
    flex-shrink: 0;
    width: 100%;
    max-width: 100%;
    min-width: 0;
  }

  .skeleton-card {
    width: 100%;
    max-width: 100%;
    min-width: 0;
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    overflow: hidden;
  }

  .skeleton-header {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-width: 0;
  }

  .skeleton-icon {
    position: relative;
    width: 36px;
    height: 36px;
    border-radius: var(--radius-sm);
    background-color: var(--accent-soft);
    color: var(--accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    overflow: hidden;
  }

  .skeleton-icon-shimmer {
    position: absolute;
    inset: 0;
    background: linear-gradient(
      110deg,
      transparent 20%,
      var(--shimmer-highlight) 50%,
      transparent 80%
    );
    transform: translateX(-100%);
    animation: skeleton-shimmer 1.6s ease-in-out infinite;
  }

  .skeleton-heading {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .skeleton-kicker-row,
  .skeleton-title-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    min-width: 0;
  }

  .skeleton-kicker {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--accent);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .skeleton-mb {
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
    color: var(--text-secondary);
    flex-shrink: 0;
    white-space: nowrap;
  }

  .skeleton-engine-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .skeleton-percent {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .progress-track {
    position: relative;
    width: 100%;
    height: 4px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-control);
    overflow: hidden;
  }

  .progress-track.is-indeterminate::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      90deg,
      transparent 0%,
      var(--accent-border) 50%,
      transparent 100%
    );
    transform: translateX(-100%);
    animation: skeleton-shimmer 1.35s ease-in-out infinite;
  }

  .progress-fill {
    width: 100%;
    height: 100%;
    background-color: var(--accent);
    border-radius: var(--radius-pill);
    transform-origin: left center;
    transition: transform var(--duration-release) var(--ease-out);
  }

  .skeleton-footer {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .offline-hint {
    font-size: var(--text-xs);
    color: var(--text-muted);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @keyframes skeleton-shimmer {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(100%);
    }
  }
</style>
