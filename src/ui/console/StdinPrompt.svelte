<script lang="ts">
  import { t } from '../../core/i18n';
  import Button from '../common/Button.svelte';

  interface Props {
    waiting?: boolean;
    disabled?: boolean;
    onSubmitLine: (line: string) => void;
    onSendEof: () => void;
  }

  let {
    waiting = false,
    disabled = false,
    onSubmitLine,
    onSendEof,
  }: Props = $props();

  let draft = $state('');
  let inputEl = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (waiting && inputEl) {
      inputEl.focus({ preventScroll: true });
    }
  });

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    if (disabled) return;
    onSubmitLine(draft);
    draft = '';
    inputEl?.focus({ preventScroll: true });
  }
</script>

<div
  class="stdin-prompt-bar"
  class:is-waiting={waiting}
  data-testid="stdin-prompt-bar"
>
  {#if waiting}
    <div class="stdin-waiting-hint" role="status" aria-live="polite" data-testid="stdin-waiting-hint">
      <span class="waiting-dot" aria-hidden="true"></span>
      <span>{$t('console.stdinWaiting')}</span>
    </div>
  {/if}

  <form class="stdin-form" onsubmit={handleSubmit}>
    <input
      bind:this={inputEl}
      type="text"
      class="stdin-input"
      bind:value={draft}
      placeholder={$t('console.stdinPromptPlaceholder')}
      aria-label={$t('console.stdinPromptPlaceholder')}
      autocomplete="off"
      autocorrect="off"
      autocapitalize="off"
      spellcheck="false"
      {disabled}
      data-testid="stdin-input"
    />
    <Button
      type="submit"
      variant={waiting ? 'primary' : 'secondary'}
      {disabled}
      testId="stdin-send-btn"
    >
      {$t('console.stdinSend')}
    </Button>
    <Button
      variant="secondary"
      {disabled}
      ariaLabel={$t('console.stdinEofLabel')}
      onclick={onSendEof}
      testId="stdin-eof-btn"
    >
      {$t('console.stdinEof')}
    </Button>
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
    gap: var(--space-2);
  }

  .stdin-prompt-bar.is-waiting {
    background-color: var(--accent-soft);
    border-top-color: var(--accent);
  }

  .stdin-waiting-hint {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--accent);
    min-width: 0;
  }

  .waiting-dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    background-color: var(--accent);
    flex-shrink: 0;
    animation: stdin-pulse 1.3s ease-in-out infinite;
  }

  @keyframes stdin-pulse {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.45;
      transform: scale(0.85);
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
    height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-md);
    border: 1.5px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
  }

  .stdin-prompt-bar.is-waiting .stdin-input {
    border-color: var(--accent);
  }

  .stdin-input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 0;
    border-color: var(--accent);
  }
</style>
