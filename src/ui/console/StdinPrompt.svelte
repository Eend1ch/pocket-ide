<script lang="ts">
  import { tick } from 'svelte';
  import { t } from '../../core/i18n';

  interface Props {
    waitingForStdin?: boolean;
    onSubmitLine: (line: string) => void;
    onSendEof: () => void;
  }

  let {
    waitingForStdin = false,
    onSubmitLine,
    onSendEof,
  }: Props = $props();

  let lineDraft = $state('');
  let inputEl = $state<HTMLInputElement | null>(null);
  let wasWaiting = false;

  $effect(() => {
    const isWaiting = waitingForStdin;
    if (isWaiting && !wasWaiting) {
      void tick().then(() => {
        if (waitingForStdin && inputEl) {
          inputEl.focus({ preventScroll: true });
        }
      });
    }
    wasWaiting = isWaiting;
  });

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    const submitted = lineDraft;
    lineDraft = '';
    onSubmitLine(submitted);
  }
</script>

<div
  class="stdin-prompt-bar"
  class:is-waiting={waitingForStdin}
  data-testid="stdin-prompt-bar"
>
  {#if waitingForStdin}
    <div class="stdin-waiting-header">
      <div
        class="stdin-waiting-hint"
        role="status"
        aria-live="polite"
        data-testid="stdin-waiting-hint"
      >
        <span class="waiting-dot" aria-hidden="true"></span>
        <span>{$t('console.stdinWaiting')}</span>
      </div>
      <p class="stdin-active-hint" data-testid="stdin-active-hint">
        {$t('console.stdinActiveHint')}
      </p>
    </div>
  {/if}

  <form class="stdin-form" onsubmit={handleSubmit}>
    <input
      bind:this={inputEl}
      type="text"
      class="stdin-input mono"
      bind:value={lineDraft}
      placeholder={$t('console.stdinPromptPlaceholder')}
      aria-label={$t('console.stdinPromptPlaceholder')}
      enterkeyhint="send"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      data-testid="stdin-input"
    />

    <button
      type="submit"
      class="stdin-action-btn primary touch-target"
      data-testid="stdin-send-btn"
    >
      {$t('console.stdinSend')}
    </button>

    <button
      type="button"
      class="stdin-action-btn touch-target"
      data-testid="stdin-eof-btn"
      onclick={onSendEof}
    >
      {$t('console.stdinEof')}
    </button>
  </form>
</div>

<style>
  .stdin-prompt-bar {
    flex-shrink: 0;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    padding: var(--space-2) var(--space-3);
    background-color: var(--bg-elevated);
    border-top: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition:
      background-color var(--duration-fast) var(--ease-ios),
      border-color var(--duration-fast) var(--ease-ios),
      box-shadow var(--duration-fast) var(--ease-ios);
  }

  .stdin-prompt-bar.is-waiting {
    width: calc(100% - var(--space-2) * 2);
    margin: var(--space-1) var(--space-2) var(--space-2);
    border: 1.5px solid var(--accent);
    border-radius: var(--radius-md);
    background-color: var(--accent-soft);
    box-shadow:
      0 0 0 1px rgba(10, 132, 255, 0.22),
      0 4px 14px rgba(10, 132, 255, 0.14);
  }

  .stdin-waiting-header {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .stdin-waiting-hint {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 0.82rem;
    font-weight: 650;
    color: var(--accent);
    min-width: 0;
  }

  .stdin-active-hint {
    margin: 0;
    padding-left: 15px;
    font-size: 0.75rem;
    line-height: 1.35;
    color: var(--text-secondary);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .waiting-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background-color: var(--accent);
    box-shadow: 0 0 0 0 rgba(10, 132, 255, 0.55);
    flex-shrink: 0;
    animation: stdin-pulse 1.3s ease-in-out infinite;
  }

  @keyframes stdin-pulse {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
      box-shadow: 0 0 0 0 rgba(10, 132, 255, 0.5);
    }
    50% {
      opacity: 0.65;
      transform: scale(0.92);
      box-shadow: 0 0 0 5px rgba(10, 132, 255, 0);
    }
  }

  .stdin-form {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-width: 0;
  }

  .stdin-input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: 16px;
  }

  .stdin-prompt-bar.is-waiting .stdin-input {
    border-color: var(--accent);
  }

  .stdin-input:focus {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .stdin-action-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.84rem;
    font-weight: 600;
    flex-shrink: 0;
    white-space: nowrap;
  }

  .stdin-action-btn:hover {
    background-color: var(--bg-control-hover);
  }

  .stdin-action-btn.primary {
    background-color: var(--accent);
    border-color: var(--accent);
    color: #ffffff;
  }
</style>
