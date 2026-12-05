<script lang="ts">
  import { tick } from 'svelte';
  import { t } from '../../core/i18n';
  import ModalDialog from '../common/ModalDialog.svelte';

  interface Props {
    open: boolean;
    busy?: boolean;
    onExportAll: () => void | Promise<void>;
    onConfirmDeleteAll: () => void | Promise<void>;
    onClose: () => void;
  }

  let {
    open,
    busy = false,
    onExportAll,
    onConfirmDeleteAll,
    onClose,
  }: Props = $props();

  let step = $state<1 | 2>(1);
  let confirmText = $state('');
  let exported = $state(false);
  let localBusy = $state(false);
  let errorText = $state<string | null>(null);
  let wasOpen = $state(false);
  let confirmInputEl = $state<HTMLInputElement | null>(null);
  const confirmInputId = `danger-confirm-input-${Math.random().toString(36).slice(2, 9)}`;

  const isBusy = $derived(busy || localBusy);
  const confirmWord = $derived($t('storage.dangerConfirmWord'));
  const isConfirmMatch = $derived(
    confirmText.trim().toLocaleLowerCase() ===
      confirmWord.trim().toLocaleLowerCase() &&
      confirmWord.trim().length > 0,
  );

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      step = 1;
      confirmText = '';
      exported = false;
      localBusy = false;
      errorText = null;
    } else if (!open && wasOpen) {
      wasOpen = false;
    }
  });

  function handleClose(): void {
    if (isBusy) return;
    onClose();
  }

  async function handleExportBackup(): Promise<void> {
    if (isBusy) return;
    localBusy = true;
    errorText = null;
    try {
      await onExportAll();
      exported = true;
    } catch (err) {
      errorText = err instanceof Error ? err.message : String(err);
    } finally {
      localBusy = false;
    }
  }

  async function goToStep2(): Promise<void> {
    if (isBusy) return;
    errorText = null;
    confirmText = '';
    step = 2;
    await tick();
    confirmInputEl?.focus();
  }

  function goToStep1(): void {
    if (isBusy) return;
    errorText = null;
    step = 1;
  }

  async function handleFinalDelete(): Promise<void> {
    if (isBusy || !isConfirmMatch) return;
    localBusy = true;
    errorText = null;
    try {
      await onConfirmDeleteAll();
    } catch (err) {
      errorText = err instanceof Error ? err.message : String(err);
    } finally {
      localBusy = false;
    }
  }

  function handleStep2Submit(event: SubmitEvent): void {
    event.preventDefault();
    void handleFinalDelete();
  }
</script>

<ModalDialog
  {open}
  title={$t('storage.dangerTitle')}
  variant="dialog"
  maxWidth="440px"
  testId="danger-delete-modal"
  onClose={handleClose}
>
  <div class="danger-modal-body">
    {#if step === 1}
      <div class="danger-callout" role="note">
        <span class="danger-icon" aria-hidden="true">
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
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
        </span>
        <p class="danger-desc">{$t('storage.dangerStep1Desc')}</p>
      </div>

      <button
        type="button"
        class="btn btn-export touch-target"
        disabled={isBusy}
        onclick={handleExportBackup}
        data-testid="danger-export-zip-btn"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        <span>{$t('storage.dangerExportFirstBtn')}</span>
      </button>

      {#if exported}
        <p class="exported-notice" role="status" data-testid="danger-exported-notice">
          {$t('storage.dangerExportedNotice')}
        </p>
      {/if}

      {#if errorText}
        <p class="danger-error" role="alert" data-testid="danger-modal-error">
          {errorText}
        </p>
      {/if}

      <div class="dialog-actions">
        <button
          type="button"
          class="btn btn-secondary touch-target"
          disabled={isBusy}
          onclick={handleClose}
          data-testid="danger-cancel-btn"
        >
          {$t('common.cancel')}
        </button>
        <button
          type="button"
          class="btn btn-danger touch-target"
          disabled={isBusy}
          onclick={goToStep2}
          data-testid="danger-next-step-btn"
        >
          {$t('storage.dangerContinueBtn')}
        </button>
      </div>
    {:else}
      <form class="danger-step2-form" onsubmit={handleStep2Submit}>
        <div class="field">
          <label for={confirmInputId} class="danger-desc">
            {$t('storage.dangerStep2Desc', { word: confirmWord })}
          </label>
          <input
            id={confirmInputId}
            bind:this={confirmInputEl}
            type="text"
            class="text-input"
            bind:value={confirmText}
            placeholder={$t('storage.dangerInputPlaceholder', { word: confirmWord })}
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
            disabled={isBusy}
            data-testid="danger-confirm-input"
          />
        </div>

        {#if errorText}
          <p class="danger-error" role="alert" data-testid="danger-modal-error">
            {errorText}
          </p>
        {/if}

        <div class="dialog-actions">
          <button
            type="button"
            class="btn btn-secondary touch-target"
            disabled={isBusy}
            onclick={goToStep1}
            data-testid="danger-back-btn"
          >
            {$t('common.back')}
          </button>
          <button
            type="button"
            class="btn btn-secondary touch-target"
            disabled={isBusy}
            onclick={handleClose}
            data-testid="danger-cancel-btn"
          >
            {$t('common.cancel')}
          </button>
          <button
            type="submit"
            class="btn btn-danger touch-target"
            disabled={isBusy || !isConfirmMatch}
            data-testid="danger-delete-confirm-btn"
          >
            {isBusy ? $t('common.loading') : $t('storage.dangerDeleteConfirmBtn')}
          </button>
        </div>
      </form>
    {/if}
  </div>
</ModalDialog>

<style>
  .danger-modal-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .danger-callout {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--color-crimson-soft);
    border: 1px solid color-mix(in srgb, var(--color-crimson) 30%, var(--border-hairline));
    min-width: 0;
  }

  .danger-icon {
    color: var(--color-crimson);
    flex-shrink: 0;
    margin-top: 2px;
    display: inline-flex;
  }

  .danger-desc {
    font-size: 0.9375rem;
    line-height: 1.5;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .danger-step2-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .text-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: 10px var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-surface-secondary);
    color: var(--text-primary);
    font-size: 1rem;
    line-height: 1.4;
  }

  .text-input:focus {
    outline: none;
    border-color: var(--color-crimson);
  }

  .exported-notice {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--color-emerald-soft);
    border: 1px solid color-mix(in srgb, var(--color-emerald) 30%, var(--border-hairline));
    color: var(--color-emerald);
    font-size: 0.875rem;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .danger-error {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    font-size: 0.875rem;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .dialog-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
    padding-top: var(--space-1);
  }

  .btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-4);
    border-radius: var(--radius-sm);
    font-size: 0.9375rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    max-width: 100%;
  }

  .btn-export {
    width: 100%;
    background-color: var(--bg-control);
    border: 1px solid var(--border-strong);
    color: var(--text-primary);
  }

  .btn-export:hover:not(:disabled) {
    background-color: var(--bg-control-hover);
  }

  .btn-secondary {
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
  }

  .btn-secondary:hover:not(:disabled) {
    background-color: var(--bg-control-hover);
  }

  .btn-danger {
    background-color: var(--color-crimson);
    color: #ffffff;
  }

  .btn-danger:hover:not(:disabled) {
    opacity: 0.92;
  }
</style>
