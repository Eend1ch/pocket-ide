<script lang="ts">
  import { t } from '../../core/i18n';
  import Button from './Button.svelte';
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
      <Button
        variant="secondary"
        onclick={onClose}
        disabled={busy}
        testId={`${testId}-cancel`}
      >
        {cancelLabel ?? $t('common.cancel')}
      </Button>
      <Button
        variant={destructive ? 'destructive' : 'primary'}
        solidDestructive={destructive}
        loading={busy}
        onclick={handleConfirm}
        testId={`${testId}-submit`}
      >
        {confirmLabel ?? $t('common.confirm')}
      </Button>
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
    font-size: var(--text-base);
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
</style>
