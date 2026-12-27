<script lang="ts">
  import { tick } from 'svelte';
  import { t } from '../../core/i18n';
  import Button from './Button.svelte';
  import ModalDialog from './ModalDialog.svelte';

  interface Props {
    open: boolean;
    title: string;
    label: string;
    initialValue?: string;
    placeholder?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    busy?: boolean;
    selectAllOnOpen?: boolean;
    validate?: (value: string) => string | null;
    testId?: string;
    onConfirm: (value: string) => void | Promise<void>;
    onClose: () => void;
  }

  let {
    open,
    title,
    label,
    initialValue = '',
    placeholder = '',
    confirmLabel,
    cancelLabel,
    busy = false,
    selectAllOnOpen = false,
    validate,
    testId = 'prompt-dialog',
    onConfirm,
    onClose,
  }: Props = $props();

  let value = $state('');
  let errorText = $state<string | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);
  let wasOpen = $state(false);
  const inputId = `prompt-input-${Math.random().toString(36).slice(2, 9)}`;

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      value = initialValue;
      errorText = null;
      void tick().then(() => {
        if (inputEl) {
          inputEl.focus();
          if (selectAllOnOpen && value.length > 0) {
            inputEl.select();
          }
        }
      });
    } else if (!open && wasOpen) {
      wasOpen = false;
    }
  });

  function handleInput(event: Event): void {
    const target = event.currentTarget as HTMLInputElement;
    value = target.value;
    if (errorText) {
      errorText = null;
    }
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    const trimmed = value.trim();
    if (validate) {
      const validationError = validate(trimmed);
      if (validationError) {
        errorText = validationError;
        return;
      }
    }
    await onConfirm(trimmed);
  }
</script>

<ModalDialog {open} {title} variant="dialog" maxWidth="420px" {testId} {onClose}>
  <form class="prompt-form" onsubmit={handleSubmit}>
    <div class="field">
      <label for={inputId} class="field-label">{label}</label>
      <input
        id={inputId}
        bind:this={inputEl}
        type="text"
        class="text-input"
        {value}
        oninput={handleInput}
        {placeholder}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        disabled={busy}
        data-testid={`${testId}-input`}
      />
      {#if errorText}
        <p class="field-error" role="alert" data-testid={`${testId}-error`}>
          {errorText}
        </p>
      {/if}
    </div>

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
        type="submit"
        variant="primary"
        loading={busy}
        testId={`${testId}-submit`}
      >
        {confirmLabel ?? $t('common.confirm')}
      </Button>
    </div>
  </form>
</ModalDialog>

<style>
  .prompt-form {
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

  .field-label {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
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

  .field-error {
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--color-crimson);
  }

  .dialog-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
