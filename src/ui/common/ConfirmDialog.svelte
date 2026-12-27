<script lang="ts">
  import { t } from '../../core/i18n';
  import ModalDialog from './ModalDialog.svelte';

  interface Props {
    open: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    destructive?: boolean;
    busy?: boolean;
    testId?: string;
    onConfirm: () => void | Promise<void>;
    onClose: () => void;
  }

  let {
    open,
    title,
    message,
    confirmLabel,
    cancelLabel,
    destructive = false,
    busy = false,
    testId = 'confirm-dialog',
    onConfirm,
    onClose,
  }: Props = $props();

  async function handleConfirm(): Promise<void> {
    if (busy) return;
    await onConfirm();
  }
</script>

<ModalDialog {open} {title} variant="dialog" maxWidth="400px" {testId} {onClose}>
  <div class="confirm-body">
    <p class="confirm-message" data-testid={`${testId}-message`}>{message}</p>

    <div class="dialog-actions">
      <button
        type="button"
        class="btn btn-secondary"
        onclick={onClose}
        disabled={busy}
        data-testid={`${testId}-cancel`}
      >
        {cancelLabel ?? $t('common.cancel')}
      </button>
      <button
        type="button"
        class="btn"
        class:btn-danger={destructive}
        class:btn-primary={!destructive}
        onclick={handleConfirm}
        disabled={busy}
        aria-busy={busy}
        data-testid={`${testId}-submit`}
      >
        {busy ? $t('common.loading') : (confirmLabel ?? $t('common.confirm'))}
      </button>
    </div>
  </div>
</ModalDialog>

<style>
  .confirm-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .confirm-message {
    font-size: 0.9375rem;
    line-height: 1.5;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .dialog-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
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
  }

  .btn-secondary {
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
  }

  .btn-secondary:hover {
    background-color: var(--bg-control-hover);
  }

  .btn-primary {
    background-color: var(--accent);
    color: #ffffff;
  }

  .btn-danger {
    background-color: var(--color-crimson);
    color: #ffffff;
  }

  .btn-primary:hover,
  .btn-danger:hover {
    opacity: 0.92;
  }
</style>
