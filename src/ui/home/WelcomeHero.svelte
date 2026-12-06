<script lang="ts">
  import { t } from '../../core/i18n';
  import { isIosNonStandalone } from '../../core/pwa/platform';

  interface Props {
    onDismiss?: () => void | Promise<void>;
  }

  let { onDismiss }: Props = $props();

  const showIosHint = $derived(isIosNonStandalone());
</script>

<section class="welcome-hero" data-testid="welcome-hero" aria-label={$t('welcome.title')}>
  <div class="hero-copy">
    <h2 class="hero-title">{$t('welcome.title')}</h2>
    <p class="hero-subtitle">{$t('welcome.subtitle')}</p>
  </div>

  <div class="pill-row">
    <span class="feature-pill" data-testid="welcome-pill-local">{$t('welcome.pillLocal')}</span>
    <span class="feature-pill" data-testid="welcome-pill-offline">{$t('welcome.pillOffline')}</span>
    <span class="feature-pill" data-testid="welcome-pill-visualizer">
      {$t('welcome.pillVisualizer')}
    </span>
  </div>

  {#if showIosHint}
    <div class="ios-install-hint" data-testid="welcome-ios-hint" role="note">
      <div class="ios-hint-icon" aria-hidden="true">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
          <polyline points="16 6 12 2 8 6" />
          <line x1="12" y1="2" x2="12" y2="15" />
        </svg>
      </div>
      <div class="ios-hint-copy">
        <strong class="ios-hint-title">{$t('welcome.iosHintTitle')}</strong>
        <span class="ios-hint-body">{$t('welcome.iosHintBody')}</span>
      </div>
    </div>
  {/if}

  {#if onDismiss}
    <div class="hero-footer">
      <button
        type="button"
        class="dismiss-btn"
        data-testid="welcome-dismiss-btn"
        onclick={() => onDismiss()}
      >
        {$t('welcome.dismiss')}
      </button>
    </div>
  {/if}
</section>

<style>
  .welcome-hero {
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    box-shadow: var(--shadow-card);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .hero-copy {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .hero-title {
    font-size: 1.125rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--text-primary);
  }

  .hero-subtitle {
    font-size: 0.875rem;
    line-height: 1.5;
    color: var(--text-secondary);
  }

  .pill-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .feature-pill {
    font-size: 0.75rem;
    font-weight: 600;
    padding: 4px 10px;
    border-radius: var(--radius-pill);
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .ios-install-hint {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
  }

  .ios-hint-icon {
    flex-shrink: 0;
    color: var(--accent);
    margin-top: 2px;
  }

  .ios-hint-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .ios-hint-title {
    font-size: 0.8125rem;
    font-weight: 650;
    color: var(--text-primary);
  }

  .ios-hint-body {
    font-size: 0.8125rem;
    line-height: 1.4;
    color: var(--text-secondary);
  }

  .hero-footer {
    display: flex;
    justify-content: flex-end;
  }

  .dismiss-btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-4);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.875rem;
    font-weight: 600;
  }

  .dismiss-btn:hover {
    background-color: var(--bg-control-hover);
  }
</style>
