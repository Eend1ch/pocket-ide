<script lang="ts">
  import type { Snippet } from 'svelte';
  import { pressable } from './pressable';

  export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'destructive';

  interface Props {
    variant?: ButtonVariant;
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    loading?: boolean;
    fullWidth?: boolean;
    solidDestructive?: boolean;
    iconOnly?: boolean;
    ariaLabel?: string;
    title?: string;
    testId?: string;
    class?: string;
    onclick?: (event: MouseEvent) => void;
    children: Snippet;
  }

  let {
    variant = 'secondary',
    type = 'button',
    disabled = false,
    loading = false,
    fullWidth = false,
    solidDestructive = false,
    iconOnly = false,
    ariaLabel,
    title,
    testId,
    class: className = '',
    onclick,
    children,
  }: Props = $props();

  const isDisabled = $derived(disabled || loading);
</script>

<button
  {type}
  class={`ui-btn variant-${variant} ${solidDestructive ? 'is-solid-destructive' : ''} ${fullWidth ? 'is-full' : ''} ${iconOnly ? 'is-icon-only' : ''} ${className}`}
  disabled={isDisabled}
  aria-busy={loading}
  aria-label={ariaLabel}
  {title}
  data-testid={testId}
  use:pressable={{ mode: 'button', disabled: isDisabled }}
  {onclick}
>
  {#if loading}
    <span class="btn-spinner" aria-hidden="true"></span>
  {/if}
  {@render children()}
</button>

<style>
  .ui-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    height: var(--touch-target);
    padding: 0 var(--space-4);
    border-radius: var(--radius-md);
    font-family: var(--font-sans);
    font-size: var(--text-base);
    font-weight: var(--weight-semibold);
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    border: none;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
    transition:
      transform var(--duration-release) var(--ease-out),
      opacity var(--duration-release) var(--ease-out);
  }

  .ui-btn.is-full {
    width: 100%;
  }

  .ui-btn.variant-primary {
    background-color: var(--primary-btn-bg);
    color: var(--primary-btn-fg);
  }

  .ui-btn.variant-secondary {
    background-color: var(--bg-control);
    color: var(--text-primary);
  }

  .ui-btn.variant-quiet {
    background-color: transparent;
    color: var(--text-secondary);
    padding: 0 var(--space-3);
  }

  .ui-btn.is-icon-only,
  .ui-btn.variant-quiet.is-icon-only {
    width: var(--touch-target);
    padding: 0;
  }

  .ui-btn.variant-destructive {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .ui-btn.variant-destructive.is-solid-destructive {
    background-color: var(--color-crimson);
    color: var(--danger-fg);
  }

  .ui-btn:active:not(:disabled),
  .ui-btn:global(.is-pressed):not(:disabled) {
    transform: scale(var(--press-scale));
    opacity: 0.88;
    transition-duration: var(--duration-press);
  }

  .ui-btn.variant-quiet:active:not(:disabled),
  .ui-btn.variant-quiet:global(.is-pressed):not(:disabled) {
    background-color: var(--bg-control);
  }

  .ui-btn.variant-secondary:active:not(:disabled),
  .ui-btn.variant-secondary:global(.is-pressed):not(:disabled) {
    background-color: var(--bg-control-hover);
  }

  .ui-btn:disabled {
    cursor: not-allowed;
    background-color: var(--bg-disabled);
    color: var(--text-disabled);
    opacity: 1;
    transform: none;
  }

  .ui-btn.variant-quiet:disabled {
    background-color: transparent;
  }

  @media (hover: hover) and (pointer: fine) {
    .ui-btn.variant-primary:hover:not(:disabled) {
      opacity: 0.92;
    }

    .ui-btn.variant-secondary:hover:not(:disabled) {
      background-color: var(--bg-control-hover);
    }

    .ui-btn.variant-quiet:hover:not(:disabled) {
      background-color: var(--bg-control);
      color: var(--text-primary);
    }

    .ui-btn.variant-destructive:hover:not(:disabled) {
      opacity: 0.9;
    }
  }

  .btn-spinner {
    width: 14px;
    height: 14px;
    border-radius: var(--radius-pill);
    border: 2px solid currentColor;
    border-right-color: transparent;
    animation: ui-btn-spin 0.7s linear infinite;
    flex-shrink: 0;
  }

  @keyframes ui-btn-spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
