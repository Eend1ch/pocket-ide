<script lang="ts">
  import { onMount } from 'svelte';
  import { getCoiStatus, initCoi, type CoiStatus } from './core/coi';
  import {
    LOCALE_NATIVE_NAMES,
    SUPPORTED_LOCALES,
    localeStore,
    setLocale,
    t,
    type Locale,
  } from './core/i18n';

  type ThemeMode = 'system' | 'dark' | 'light';
  type StatusTone = 'emerald' | 'amber' | 'crimson';

  const THEME_STORAGE_KEY = 'pocket-ide:theme';
  const THEME_MODES = ['system', 'dark', 'light'] as const satisfies readonly ThemeMode[];

  function loadInitialTheme(): ThemeMode {
    if (typeof localStorage === 'undefined') return 'system';
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light' || saved === 'system') {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'system';
  }

  let coiStatus = $state<CoiStatus>(getCoiStatus());
  let isOnline = $state<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  let themeMode = $state<ThemeMode>(loadInitialTheme());

  const coiTone = $derived<StatusTone>(
    coiStatus.crossOriginIsolated || coiStatus.state === 'isolated'
      ? 'emerald'
      : coiStatus.state === 'unsupported'
        ? 'crimson'
        : 'amber',
  );

  const sabTone = $derived<StatusTone>(
    coiStatus.sharedArrayBuffer
      ? 'emerald'
      : coiStatus.state === 'unsupported'
        ? 'crimson'
        : 'amber',
  );

  const swTone = $derived<StatusTone>(
    coiStatus.serviceWorkerReady ? 'emerald' : 'amber',
  );

  const networkTone = $derived<StatusTone>(isOnline ? 'emerald' : 'amber');

  const readyChecks = $derived(
    (coiStatus.crossOriginIsolated ? 1 : 0) +
      (coiStatus.sharedArrayBuffer ? 1 : 0) +
      (coiStatus.serviceWorkerReady ? 1 : 0),
  );

  const overallTone = $derived<StatusTone>(
    readyChecks === 3
      ? 'emerald'
      : coiStatus.state === 'unsupported'
        ? 'crimson'
        : 'amber',
  );

  const coiLabel = $derived(
    coiStatus.state === 'isolated'
      ? $t('coi.state.isolated')
      : coiStatus.state === 'reloading'
        ? $t('coi.state.reloading')
        : coiStatus.state === 'pending'
          ? $t('coi.state.pending')
          : $t('coi.state.unsupported'),
  );

  const coiDetail = $derived(
    coiStatus.state === 'isolated'
      ? $t('coi.detail.isolated')
      : coiStatus.state === 'reloading'
        ? $t('coi.detail.reloading')
        : coiStatus.state === 'pending'
          ? $t('coi.detail.pending')
          : $t('coi.detail.unsupported'),
  );

  const overallTitle = $derived(
    readyChecks === 3
      ? $t('phase.ready')
      : coiStatus.state === 'unsupported'
        ? $t('phase.attention')
        : $t('phase.initializing'),
  );

  const overallSummary = $derived(
    readyChecks === 3
      ? $t('phase.summaryReady')
      : coiStatus.state === 'unsupported'
        ? $t('phase.summaryUnsupported')
        : $t('phase.summaryPending'),
  );

  function selectTheme(next: ThemeMode): void {
    themeMode = next;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage write errors
      }
    }
  }

  function handleLanguageSelect(next: Locale): void {
    setLocale(next);
  }

  $effect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = $localeStore;
      if (themeMode === 'system') {
        document.documentElement.removeAttribute('data-theme');
      } else {
        document.documentElement.setAttribute('data-theme', themeMode);
      }
    }
  });

  onMount(() => {
    let active = true;

    void initCoi((updated: CoiStatus) => {
      if (active) {
        coiStatus = updated;
      }
    })
      .then((resolved: CoiStatus) => {
        if (active) {
          coiStatus = resolved;
        }
      })
      .catch((err: unknown) => {
        if (active) {
          coiStatus = {
            ...getCoiStatus(),
            error: err instanceof Error ? err.message : String(err),
          };
        }
      });

    const onOnline = () => {
      isOnline = true;
    };
    const onOffline = () => {
      isOnline = false;
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  });
</script>

<div class="app-shell">
  <header class="top-bar safe-top safe-x">
    <div class="top-bar-inner">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <polyline points="8 7 3 12 8 17" />
            <polyline points="16 7 21 12 16 17" />
            <line x1="13.5" y1="5.5" x2="10.5" y2="18.5" />
          </svg>
        </span>
        <span class="brand-name">{$t('app.name')}</span>
      </div>

      <div
        class="segmented-control"
        role="group"
        aria-label={$t('language.label')}
      >
        {#each SUPPORTED_LOCALES as loc (loc)}
          <button
            type="button"
            class="segment-btn touch-target"
            class:is-active={$localeStore === loc}
            data-testid={`lang-${loc}`}
            aria-label={LOCALE_NATIVE_NAMES[loc]}
            aria-pressed={$localeStore === loc}
            onclick={() => handleLanguageSelect(loc)}
          >
            {$t(`language.short.${loc}`)}
          </button>
        {/each}
      </div>
    </div>
  </header>

  <main class="main-content safe-x">
    <section class="surface-card hero-card" aria-labelledby="app-headline">
      <div class="hero-meta">
        <span class="phase-chip mono">{$t('phase.badge')}</span>
        {#if coiStatus.serviceWorkerReady}
          <span class="offline-ready-pill" data-testid="offline-badge">
            <span class="dot dot-emerald" aria-hidden="true"></span>
            {$t('offline.badgeReady')}
          </span>
        {/if}
      </div>

      <h1 id="app-headline" class="headline" data-testid="app-headline">
        {$t('app.headline')}
      </h1>

      <p class="description">
        {$t('app.description')}
      </p>

      <div class="readiness-banner tone-{overallTone}">
        <div class="readiness-row">
          <span class="readiness-title">
            <span class="dot dot-{overallTone}" aria-hidden="true"></span>
            {overallTitle}
          </span>
          <span class="readiness-count mono">
            {$t('phase.readinessCount', { ready: readyChecks, total: 3 })}
          </span>
        </div>
        <p class="readiness-summary">{overallSummary}</p>
        {#if coiStatus.error}
          <p class="error-note mono" role="status">
            {$t('coi.errorDetail', { message: coiStatus.error })}
          </p>
        {/if}
      </div>

      <div class="telemetry-section" aria-label={$t('phase.statusLabel')}>
        <div class="telemetry-grid">
          <article class="telemetry-tile">
            <div class="tile-header">
              <span class="tile-label">{$t('coi.label')}</span>
              <span
                class="status-pill tone-{coiTone}"
                data-testid="coi-status"
                data-state={coiStatus.state}
                data-isolated={String(coiStatus.crossOriginIsolated)}
              >
                <span class="dot dot-{coiTone}" aria-hidden="true"></span>
                {coiLabel}
              </span>
            </div>
            <p class="tile-key mono">crossOriginIsolated</p>
            <p class="tile-detail">{coiDetail}</p>
          </article>

          <article class="telemetry-tile">
            <div class="tile-header">
              <span class="tile-label">{$t('sab.label')}</span>
              <span
                class="status-pill tone-{sabTone}"
                data-testid="sab-status"
                data-available={String(coiStatus.sharedArrayBuffer)}
              >
                <span class="dot dot-{sabTone}" aria-hidden="true"></span>
                {coiStatus.sharedArrayBuffer
                  ? $t('sab.ready')
                  : $t('sab.unavailable')}
              </span>
            </div>
            <p class="tile-key mono">SharedArrayBuffer</p>
            <p class="tile-detail">
              {coiStatus.sharedArrayBuffer
                ? $t('sab.detail.ready')
                : $t('sab.detail.unavailable')}
            </p>
          </article>

          <article class="telemetry-tile">
            <div class="tile-header">
              <span class="tile-label">{$t('sw.label')}</span>
              <span
                class="status-pill tone-{swTone}"
                data-testid="sw-status"
                data-ready={String(coiStatus.serviceWorkerReady)}
              >
                <span class="dot dot-{swTone}" aria-hidden="true"></span>
                {coiStatus.serviceWorkerReady
                  ? $t('sw.active')
                  : $t('sw.registering')}
              </span>
            </div>
            <p class="tile-key mono">navigator.serviceWorker</p>
            <p class="tile-detail">
              {coiStatus.serviceWorkerReady
                ? $t('sw.detail.active')
                : $t('sw.detail.registering')}
            </p>
          </article>

          <article class="telemetry-tile">
            <div class="tile-header">
              <span class="tile-label">{$t('offline.label')}</span>
              <span
                class="status-pill tone-{networkTone}"
                data-testid="network-status"
                data-online={String(isOnline)}
              >
                <span class="dot dot-{networkTone}" aria-hidden="true"></span>
                {isOnline ? $t('offline.online') : $t('offline.offline')}
              </span>
            </div>
            <p class="tile-key mono">navigator.onLine</p>
            <p class="tile-detail">
              {isOnline
                ? $t('offline.detail.online')
                : $t('offline.detail.offline')}
            </p>
          </article>
        </div>
      </div>
    </section>

    <section class="surface-card arch-card" aria-labelledby="arch-title">
      <h2 id="arch-title" class="section-heading">
        {$t('arch.sectionTitle')}
      </h2>
      <ul class="arch-list">
        <li class="arch-item">
          <span class="arch-icon" aria-hidden="true">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path
                d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"
              />
            </svg>
          </span>
          <div class="arch-copy">
            <span class="arch-title">{$t('arch.storage.title')}</span>
            <p class="arch-desc">{$t('arch.storage.desc')}</p>
          </div>
        </li>

        <li class="arch-item">
          <span class="arch-icon" aria-hidden="true">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="4" y="4" width="16" height="16" rx="3" />
              <path d="M9 9h6v6H9z" />
              <path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3" />
            </svg>
          </span>
          <div class="arch-copy">
            <span class="arch-title">{$t('arch.engines.title')}</span>
            <p class="arch-desc">{$t('arch.engines.desc')}</p>
          </div>
        </li>

        <li class="arch-item">
          <span class="arch-icon" aria-hidden="true">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="3" y="4" width="7" height="5" rx="1.5" />
              <rect x="3" y="15" width="7" height="5" rx="1.5" />
              <rect x="14" y="9.5" width="7" height="5" rx="1.5" />
              <path d="M10 6.5h2a2 2 0 0 1 2 2v3.5M10 17.5h2a2 2 0 0 0 2-2V12" />
            </svg>
          </span>
          <div class="arch-copy">
            <span class="arch-title">{$t('arch.visualizer.title')}</span>
            <p class="arch-desc">{$t('arch.visualizer.desc')}</p>
          </div>
        </li>
      </ul>
    </section>
  </main>

  <footer class="app-footer safe-bottom safe-x">
    <div class="footer-inner">
      <span class="footer-tagline">{$t('app.tagline')}</span>
      <div
        class="segmented-control segmented-theme"
        role="group"
        aria-label={$t('theme.label')}
      >
        {#each THEME_MODES as mode (mode)}
          <button
            type="button"
            class="segment-btn touch-target"
            class:is-active={themeMode === mode}
            data-testid={`theme-${mode}`}
            aria-pressed={themeMode === mode}
            onclick={() => selectTheme(mode)}
          >
            {$t(`theme.${mode}`)}
          </button>
        {/each}
      </div>
    </div>
  </footer>
</div>

<style>
  .app-shell {
    min-height: 100%;
    display: flex;
    flex-direction: column;
    background-color: var(--bg-primary);
  }

  .top-bar {
    position: sticky;
    top: 0;
    z-index: 10;
    background-color: var(--bg-header);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    border-bottom: 1px solid var(--border-hairline);
  }

  .top-bar-inner {
    max-width: 720px;
    width: 100%;
    margin: 0 auto;
    padding: var(--space-2) var(--space-4);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    min-height: 60px;
  }

  .brand {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .brand-mark {
    width: 32px;
    height: 32px;
    border-radius: var(--radius-sm);
    background-color: var(--accent-soft);
    color: var(--accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .brand-name {
    font-size: 1.0625rem;
    font-weight: 650;
    letter-spacing: -0.02em;
    color: var(--text-primary);
    white-space: nowrap;
  }

  .segmented-control {
    display: inline-flex;
    align-items: center;
    padding: 3px;
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    gap: 2px;
    flex-shrink: 0;
  }

  .segment-btn {
    min-width: 44px;
    min-height: 44px;
    padding: 0 var(--space-3);
    border-radius: 9px;
    font-size: 0.8125rem;
    font-weight: 600;
    letter-spacing: 0.01em;
    color: var(--text-secondary);
  }

  .segment-btn:hover {
    color: var(--text-primary);
  }

  .segment-btn.is-active {
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    box-shadow: var(--shadow-segment);
  }

  .main-content {
    flex: 1 0 auto;
    width: 100%;
    max-width: 720px;
    margin: 0 auto;
    padding: var(--space-5) var(--space-4) var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .surface-card {
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-lg);
    padding: var(--space-5);
    box-shadow: var(--shadow-card);
  }

  .hero-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .hero-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .phase-chip {
    display: inline-flex;
    align-items: center;
    padding: 4px 10px;
    border-radius: var(--radius-pill);
    background-color: var(--accent-soft);
    color: var(--accent);
    font-size: 0.75rem;
    font-weight: 600;
  }

  .offline-ready-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: var(--radius-pill);
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
    font-size: 0.75rem;
    font-weight: 600;
  }

  .headline {
    font-size: clamp(1.375rem, 4.2vw, 1.75rem);
    font-weight: 700;
    letter-spacing: -0.025em;
    line-height: 1.2;
    color: var(--text-primary);
  }

  .description {
    font-size: 0.9375rem;
    line-height: 1.55;
    color: var(--text-secondary);
  }

  .readiness-banner {
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background-color: var(--bg-surface-secondary);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .readiness-banner.tone-emerald {
    border-color: color-mix(in srgb, var(--color-emerald) 28%, var(--border-hairline));
  }

  .readiness-banner.tone-amber {
    border-color: color-mix(in srgb, var(--color-amber) 28%, var(--border-hairline));
  }

  .readiness-banner.tone-crimson {
    border-color: color-mix(in srgb, var(--color-crimson) 28%, var(--border-hairline));
  }

  .readiness-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .readiness-title {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .readiness-count {
    font-size: 0.75rem;
    color: var(--text-secondary);
  }

  .readiness-summary {
    font-size: 0.8125rem;
    line-height: 1.45;
    color: var(--text-secondary);
  }

  .error-note {
    font-size: 0.75rem;
    color: var(--color-crimson);
    word-break: break-word;
  }

  .telemetry-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }

  .telemetry-tile {
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
    padding: var(--space-3) var(--space-4);
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .tile-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .tile-label {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .tile-key {
    font-size: 0.72rem;
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }

  .tile-detail {
    font-size: 0.78rem;
    line-height: 1.4;
    color: var(--text-secondary);
    margin-top: 2px;
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border-radius: var(--radius-pill);
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .status-pill.tone-emerald {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
  }

  .status-pill.tone-amber {
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .status-pill.tone-crimson {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .dot-emerald {
    background-color: var(--color-emerald-dot);
  }

  .dot-amber {
    background-color: var(--color-amber-dot);
  }

  .dot-crimson {
    background-color: var(--color-crimson-dot);
  }

  .arch-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .section-heading {
    font-size: 0.8125rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-secondary);
  }

  .arch-list {
    display: flex;
    flex-direction: column;
  }

  .arch-item {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    padding: var(--space-3) 0;
    border-top: 1px solid var(--border-hairline);
  }

  .arch-item:first-child {
    border-top: none;
    padding-top: 2px;
  }

  .arch-item:last-child {
    padding-bottom: 2px;
  }

  .arch-icon {
    width: 34px;
    height: 34px;
    border-radius: var(--radius-sm);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    color: var(--accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .arch-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .arch-title {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .arch-desc {
    font-size: 0.8125rem;
    line-height: 1.45;
    color: var(--text-secondary);
  }

  .app-footer {
    border-top: 1px solid var(--border-hairline);
  }

  .footer-inner {
    max-width: 720px;
    width: 100%;
    margin: 0 auto;
    padding: var(--space-3) var(--space-4) var(--space-4);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .footer-tagline {
    font-size: 0.8125rem;
    color: var(--text-muted);
  }

  .segmented-theme .segment-btn {
    padding: 0 10px;
    font-size: 0.78rem;
  }

  @media (max-width: 560px) {
    .telemetry-grid {
      grid-template-columns: 1fr;
    }

    .surface-card {
      padding: var(--space-4);
    }

    .top-bar-inner {
      padding: var(--space-2) var(--space-3);
    }

    .main-content {
      padding: var(--space-4) var(--space-3) var(--space-5);
    }

    .segment-btn {
      padding: 0 10px;
    }
  }
</style>
