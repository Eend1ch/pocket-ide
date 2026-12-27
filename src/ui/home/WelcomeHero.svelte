<script lang="ts">
  import { t } from '../../core/i18n';
  import { isIosNonStandalone } from '../../core/pwa/platform';
  import Button from '../common/Button.svelte';
  import Icon from '../common/Icon.svelte';

  interface Props {
    onDismiss?: () => void | Promise<void>;
  }

  let { onDismiss }: Props = $props();

  const showIosHint = $derived(isIosNonStandalone());
</script>

<section class="welcome-hero" data-testid="welcome-hero" aria-label={$t('welcome.title')}>
  <p class="welcome-sentence">
    <span data-testid="welcome-pill-local">{$t('welcome.pillLocal')}</span>,
    <span data-testid="welcome-pill-offline">{$t('welcome.pillOffline').toLowerCase()}</span>,
    <span data-testid="welcome-pill-visualizer">{$t('welcome.pillVisualizer').toLowerCase()}</span>.
  </p>

  {#if showIosHint}
    <p class="ios-install-hint" data-testid="welcome-ios-hint" role="note">
      <span class="hint-icon" aria-hidden="true">
        <Icon name="share" size={16} />
      </span>
      <span>{$t('welcome.iosHintBody')}</span>
    </p>
  {/if}

  {#if onDismiss}
    <div class="hero-footer">
      <Button
        variant="secondary"
        testId="welcome-dismiss-btn"
        onclick={() => onDismiss()}
      >
        {$t('welcome.dismiss')}
      </Button>
    </div>
  {/if}
</section>

<style>
  .welcome-hero {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: 0 var(--space-1);
  }

  .welcome-sentence {
    margin: 0;
    font-size: var(--text-base);
    line-height: 1.5;
    color: var(--text-secondary);
  }

  .ios-install-hint {
    margin: 0;
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    font-size: var(--text-xs);
    line-height: 1.45;
    color: var(--text-muted);
  }

  .hint-icon {
    flex: 0 0 auto;
    display: inline-flex;
    margin-top: 2px;
  }

  .hero-footer {
    display: flex;
    justify-content: flex-end;
    padding-top: var(--space-1);
  }
</style>
