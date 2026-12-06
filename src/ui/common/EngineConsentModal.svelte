<script lang="ts">
  import {
    detectNetworkConnection,
    formatExactDownloadSize,
    type EngineConsentItem,
  } from '../../core/engines/consent';
  import { isTranslationKey, localeStore, t } from '../../core/i18n';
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

  const formattedTotalSize = $derived(
    formatExactDownloadSize(totalBytes, $localeStore),
  );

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

  async function handleApprove(): Promise<void> {
    await onApprove(dontAskAgain);
  }

  async function handleCancel(): Promise<void> {
    await onCancel();
  }
</script>

<ModalDialog
  {open}
  title={$t('consent.title')}
  variant="dialog"
  maxWidth="440px"
  testId="engine-consent-modal"
  onClose={() => void handleCancel()}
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
          <span class="consent-item-size mono" data-testid="consent-engine-size">
            {formatExactDownloadSize(item.estimatedBytes, $localeStore)}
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
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
        <span>
          {network.warningKind === 'cellular'
            ? $t('consent.cellularWarning', { size: formattedTotalSize })
            : $t('consent.saveDataWarning', { size: formattedTotalSize })}
        </span>
      </div>
    {/if}

    {#if items.length === 1}
      <label class="consent-checkbox-row touch-target">
        <input
          type="checkbox"
          class="consent-checkbox"
          bind:checked={dontAskAgain}
          data-testid="consent-dont-ask-checkbox"
        />
        <span>{$t('consent.dontAskAgain', { name: primaryName })}</span>
      </label>
    {/if}

    <div class="consent-actions">
      <button
        type="button"
        class="btn btn-secondary touch-target"
        data-testid="consent-cancel-btn"
        onclick={() => void handleCancel()}
      >
        {$t('consent.cancelBtn')}
      </button>
      <button
        type="button"
        class="btn btn-primary touch-target"
        data-testid="consent-download-btn"
        onclick={() => void handleApprove()}
      >
        {$t('consent.downloadBtn')}
      </button>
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
    font-size: 0.9375rem;
    line-height: 1.5;
    color: var(--text-secondary);
  }

  .consent-items {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
  }

  .consent-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .consent-item-name {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .consent-item-size {
    font-size: 0.8125rem;
    color: var(--text-secondary);
  }

  .consent-total-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.875rem;
    font-weight: 600;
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
    border: 1px solid var(--color-amber);
    color: var(--text-primary);
    font-size: 0.84375rem;
    line-height: 1.45;
  }

  .cellular-warning svg {
    flex-shrink: 0;
    color: var(--color-amber);
    margin-top: 2px;
  }

  .consent-checkbox-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--touch-target);
    padding: var(--space-1) 0;
    font-size: 0.875rem;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
  }

  .consent-checkbox {
    width: 20px;
    height: 20px;
    accent-color: var(--accent);
    flex-shrink: 0;
  }

  .consent-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-1);
  }

  .btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-4);
    border-radius: var(--radius-md);
    font-size: 0.9375rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .btn-secondary {
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
  }

  .btn-primary {
    background-color: var(--accent);
    color: #ffffff;
  }
</style>
