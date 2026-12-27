<script lang="ts">
  import {
    detectNetworkConnection,
    formatExactDownloadSize,
    type EngineConsentItem,
  } from '../../core/engines/consent';
  import { isTranslationKey, localeStore, t } from '../../core/i18n';
  import Button from './Button.svelte';
  import Checkbox from './Checkbox.svelte';
  import { formatBytes } from './format';
  import Icon from './Icon.svelte';
  import ModalDialog from './ModalDialog.svelte';

  interface Props {
    open: boolean;
    items: readonly EngineConsentItem[];
    onApprove: (dontAskAgain: boolean) => void | Promise<void>;
    onCancel: () => void | Promise<void>;
  }

  let { open, items, onApprove, onCancel }: Props = $props();

  let dontAskAgain = $state(false);
  let wasOpen = false;

  const network = $derived.by(() => {
    void open;
    return detectNetworkConnection();
  });

  const totalBytes = $derived(
    items.reduce((sum, item) => sum + Math.max(0, item.estimatedBytes), 0),
  );

  const primaryName = $derived.by(() => {
    const first = items[0];
    if (!first) return '';
    return isTranslationKey(first.displayNameKey)
      ? $t(first.displayNameKey)
      : first.id;
  });

  const formattedTotalSize = $derived(formatBytes(totalBytes, $localeStore));

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      dontAskAgain = false;
    } else if (!open && wasOpen) {
      wasOpen = false;
    }
  });

  function resolveName(item: EngineConsentItem): string {
    return isTranslationKey(item.displayNameKey)
      ? $t(item.displayNameKey)
      : item.id;
  }
</script>

<ModalDialog
  {open}
  title={$t('consent.title')}
  variant="dialog"
  maxWidth="440px"
  testId="engine-consent-modal"
  onClose={() => void onCancel()}
>
  <div class="consent-body">
    <p class="consent-desc">
      {#if items.length <= 1}
        {$t('consent.body', { name: primaryName })}
      {:else}
        {$t('consent.multiBody', { count: items.length })}
      {/if}
    </p>

    <ul class="consent-items">
      {#each items as item (item.id)}
        <li class="consent-item">
          <span class="consent-item-name" data-testid="consent-engine-name">
            {resolveName(item)}
          </span>
          <span class="consent-item-size" data-testid="consent-engine-size">
            <span class="size-human mono">
              {formatBytes(item.estimatedBytes, $localeStore)}
            </span>
            <details class="size-details">
              <summary class="size-summary">{$t('common.details')}</summary>
              <span class="size-exact mono">
                {formatExactDownloadSize(item.estimatedBytes, $localeStore)}
              </span>
            </details>
          </span>
        </li>
      {/each}
    </ul>

    {#if items.length > 1}
      <div class="consent-total-row">
        <span>{$t('consent.totalSizeLabel')}</span>
        <span class="mono">{formattedTotalSize}</span>
      </div>
    {/if}

    {#if network.warningKind !== 'none'}
      <div
        class="cellular-warning"
        role="alert"
        data-testid="consent-cellular-warning"
      >
        <span class="warning-icon">
          <Icon name="alert" size={18} />
        </span>
        <span>
          {network.warningKind === 'cellular'
            ? $t('consent.cellularWarning', { size: formattedTotalSize })
            : $t('consent.saveDataWarning', { size: formattedTotalSize })}
        </span>
      </div>
    {/if}

    {#if items.length === 1}
      <Checkbox
        bind:checked={dontAskAgain}
        label={$t('consent.dontAskAgain', { name: primaryName })}
        testId="consent-dont-ask-checkbox"
      />
    {/if}

    <div class="consent-actions">
      <Button
        variant="secondary"
        testId="consent-cancel-btn"
        onclick={() => void onCancel()}
      >
        {$t('consent.cancelBtn')}
      </Button>
      <Button
        variant="primary"
        testId="consent-download-btn"
        onclick={() => void onApprove(dontAskAgain)}
      >
        {$t('consent.downloadBtn')}
      </Button>
    </div>
  </div>
</ModalDialog>

<style>
  .consent-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .consent-desc {
    font-size: var(--text-base);
    line-height: 1.5;
    color: var(--text-secondary);
  }

  .consent-items {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-primary);
  }

  .consent-item {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .consent-item-name {
    font-size: var(--text-base);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .consent-item-size {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--space-1);
    max-width: 100%;
  }

  .size-human {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
  }

  .size-details {
    text-align: right;
  }

  .size-summary {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-height: var(--touch-target);
    list-style: none;
    font-size: var(--text-xs);
    color: var(--text-muted);
    cursor: pointer;
    user-select: none;
  }

  .size-summary::after {
    content: '›';
    font-size: var(--text-sm);
    line-height: 1;
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .size-details[open] .size-summary::after {
    transform: rotate(90deg);
  }

  .size-summary::-webkit-details-marker {
    display: none;
  }

  .size-exact {
    display: block;
    margin-top: var(--space-1);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .consent-total-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
    padding: 0 var(--space-1);
  }

  .cellular-warning {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--color-amber-soft);
    color: var(--text-primary);
    font-size: var(--text-sm);
    line-height: 1.45;
  }

  .warning-icon {
    flex-shrink: 0;
    color: var(--color-amber);
    display: inline-flex;
    margin-top: 2px;
  }

  .consent-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-1);
  }
</style>
