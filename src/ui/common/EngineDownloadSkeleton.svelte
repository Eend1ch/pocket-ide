<script lang="ts">
  import type { EngineInstallProgress } from '../../core/engines/types';
  import { isTranslationKey, t } from '../../core/i18n';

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
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
      </div>

      <div class="skeleton-heading">
        <div class="skeleton-kicker-row">
          <span class="skeleton-kicker">{$t('engine.downloadSkeletonTitle')}</span>
          <span class="skeleton-mb mono" data-testid="engine-install-mb">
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
            <span class="skeleton-percent mono">{percent}%</span>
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
      <div class="progress-fill" style:width={`${percent}%`}></div>
    </div>

    <div class="skeleton-placeholders" aria-hidden="true">
      <div class="shimmer-bar is-wide"></div>
      <div class="shimmer-bar is-medium"></div>
    </div>

    <div class="skeleton-footer">
      <svg
        class="offline-icon"
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <polyline points="9 12 11 14 15 10" />
      </svg>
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
    padding: var(--space-2) var(--space-3);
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
    border: 1px solid var(--border-hairline);
    box-shadow: var(--shadow-card);
    display: flex;
    flex-direction: column;
    gap: 10px;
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
    border-radius: 10px;
    background-color: var(--accent-soft);
    color: var(--accent);
    border: 1px solid rgba(10, 132, 255, 0.22);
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
      rgba(255, 255, 255, 0.16) 50%,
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
    gap: 2px;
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
    font-size: 0.72rem;
    font-weight: 650;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: var(--accent);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .skeleton-mb {
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-secondary);
    flex-shrink: 0;
    white-space: nowrap;
  }

  .skeleton-engine-title {
    font-size: 0.88rem;
    font-weight: 600;
    color: var(--text-primary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .skeleton-percent {
    font-size: 0.75rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .progress-track {
    position: relative;
    width: 100%;
    height: 6px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    overflow: hidden;
  }

  .progress-track.is-indeterminate::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      90deg,
      transparent 0%,
      rgba(10, 132, 255, 0.45) 50%,
      transparent 100%
    );
    transform: translateX(-100%);
    animation: skeleton-shimmer 1.35s ease-in-out infinite;
  }

  .progress-fill {
    position: relative;
    height: 100%;
    background-color: var(--accent);
    border-radius: var(--radius-pill);
    transition: width 220ms var(--ease-ios);
    overflow: hidden;
  }

  .progress-fill::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      90deg,
      transparent 0%,
      rgba(255, 255, 255, 0.28) 50%,
      transparent 100%
    );
    transform: translateX(-100%);
    animation: skeleton-shimmer 1.5s ease-in-out infinite;
  }

  .skeleton-placeholders {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .shimmer-bar {
    position: relative;
    height: 8px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    overflow: hidden;
  }

  .shimmer-bar.is-wide {
    width: 78%;
  }

  .shimmer-bar.is-medium {
    width: 52%;
  }

  .shimmer-bar::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      90deg,
      transparent 0%,
      var(--bg-control-hover) 50%,
      transparent 100%
    );
    transform: translateX(-100%);
    animation: skeleton-shimmer 1.45s ease-in-out infinite;
  }

  .skeleton-footer {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    color: var(--text-muted);
    font-size: 0.76rem;
    line-height: 1.35;
  }

  .offline-icon {
    flex-shrink: 0;
    margin-top: 2px;
    color: var(--color-emerald);
  }

  .offline-hint {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .current-file {
    color: var(--text-secondary);
  }

  @keyframes skeleton-shimmer {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(100%);
    }
  }
</style>
