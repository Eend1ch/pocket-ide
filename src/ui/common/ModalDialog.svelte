<script lang="ts">
  import type { Snippet } from 'svelte';
  import { t } from '../../core/i18n';

  interface Props {
    open: boolean;
    title: string;
    variant?: 'dialog' | 'sheet';
    maxWidth?: string;
    showCloseButton?: boolean;
    testId?: string;
    onClose: () => void;
    headerExtra?: Snippet;
    children: Snippet;
  }

  let {
    open,
    title,
    variant = 'sheet',
    maxWidth = '540px',
    showCloseButton = true,
    testId,
    onClose,
    headerExtra,
    children,
  }: Props = $props();

  const titleId = `modal-title-${Math.random().toString(36).slice(2, 9)}`;

  function handleKeydown(event: KeyboardEvent): void {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }

  function handleBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="modal-backdrop variant-{variant}"
    onclick={handleBackdropClick}
    data-testid={testId ? `${testId}-backdrop` : undefined}
  >
    <div
      class="modal-panel variant-{variant}"
      style:max-width={maxWidth}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid={testId}
    >
      <header class="modal-header">
        <h2 id={titleId} class="modal-title">{title}</h2>
        <div class="modal-header-actions">
          {#if headerExtra}
            {@render headerExtra()}
          {/if}
          {#if showCloseButton}
            <button
              type="button"
              class="icon-close-btn touch-target"
              aria-label={$t('common.close')}
              onclick={onClose}
              data-testid={testId ? `${testId}-close` : undefined}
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
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          {/if}
        </div>
      </header>

      <div class="modal-body">
        {@render children()}
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background-color: rgba(0, 0, 0, 0.56);
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    display: flex;
    justify-content: center;
    padding: var(--space-4);
    padding-top: max(var(--space-4), env(safe-area-inset-top, 0px));
    padding-bottom: max(var(--space-4), env(safe-area-inset-bottom, 0px));
    padding-left: max(var(--space-3), env(safe-area-inset-left, 0px));
    padding-right: max(var(--space-3), env(safe-area-inset-right, 0px));
    overflow-y: auto;
  }

  .modal-backdrop.variant-dialog {
    align-items: center;
  }

  .modal-backdrop.variant-sheet {
    align-items: center;
  }

  .modal-panel {
    width: 100%;
    max-height: calc(100dvh - 32px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    box-shadow: 0 20px 48px rgba(0, 0, 0, 0.42);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    min-width: 0;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    border-bottom: 1px solid var(--border-hairline);
    flex-shrink: 0;
  }

  .modal-title {
    font-size: 1.0625rem;
    font-weight: 650;
    letter-spacing: -0.015em;
    color: var(--text-primary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .modal-header-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    flex-shrink: 0;
  }

  .icon-close-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    padding: 0;
  }

  .icon-close-btn:hover {
    background-color: var(--bg-control-hover);
    color: var(--text-primary);
  }

  .modal-body {
    flex: 1 1 auto;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--space-4);
    min-width: 0;
  }

  @media (max-width: 560px) {
    .modal-backdrop.variant-sheet {
      align-items: flex-end;
      padding: 0;
      padding-top: env(safe-area-inset-top, 0px);
    }

    .modal-panel.variant-sheet {
      max-width: 100% !important;
      max-height: calc(100dvh - 16px - env(safe-area-inset-top, 0px));
      border-bottom-left-radius: 0;
      border-bottom-right-radius: 0;
      border-left: none;
      border-right: none;
      border-bottom: none;
      padding-bottom: env(safe-area-inset-bottom, 0px);
    }
  }
</style>
