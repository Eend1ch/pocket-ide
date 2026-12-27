<script lang="ts">
  import { tick } from 'svelte';
  import { t } from '../../core/i18n';
  import Button from '../common/Button.svelte';
  import Icon from '../common/Icon.svelte';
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
  hasUnsavedChanges={step === 2 && confirmText.trim().length > 0}
  testId="danger-delete-modal"
  onClose={handleClose}
>
  <div class="danger-modal-body">
    {#if step === 1}
      <div class="danger-callout" role="note">
        <span class="danger-icon">
          <Icon name="alert" size={20} />
        </span>
        <p class="danger-desc">{$t('storage.dangerStep1Desc')}</p>
      </div>

      <Button
        variant="secondary"
        fullWidth
        disabled={isBusy}
        onclick={handleExportBackup}
        testId="danger-export-zip-btn"
      >
        <Icon name="download" size={18} />
        <span>{$t('storage.dangerExportFirstBtn')}</span>
      </Button>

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
        <Button
          variant="secondary"
          disabled={isBusy}
          onclick={handleClose}
          testId="danger-cancel-btn"
        >
          {$t('common.cancel')}
        </Button>
        <Button
          variant="destructive"
          solidDestructive
          disabled={isBusy}
          onclick={goToStep2}
          testId="danger-next-step-btn"
        >
          {$t('storage.dangerContinueBtn')}
        </Button>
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
          <Button
            variant="secondary"
            disabled={isBusy}
            onclick={goToStep1}
            testId="danger-back-btn"
          >
            {$t('common.back')}
          </Button>
          <Button
            type="submit"
            variant="destructive"
            solidDestructive
            loading={isBusy}
            disabled={!isConfirmMatch}
            testId="danger-delete-confirm-btn"
          >
            {$t('storage.dangerDeleteConfirmBtn')}
          </Button>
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
  }

  .danger-icon {
    color: var(--color-crimson);
    display: inline-flex;
    flex-shrink: 0;
    margin-top: 2px;
  }

  .danger-desc {
    font-size: var(--text-base);
    line-height: 1.5;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .danger-step2-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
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
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    border: 1.5px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
    line-height: 1.4;
  }

  .text-input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-color: var(--accent);
  }

  .exported-notice {
    font-size: var(--text-sm);
    color: var(--color-emerald);
  }

  .danger-error {
    font-size: var(--text-sm);
    color: var(--color-crimson);
  }

  .dialog-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
