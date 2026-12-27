<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  interface Props {
    id?: string;
    value: string;
    ariaLabel?: string;
    disabled?: boolean;
    testId?: string;
    onchange?: (event: Event) => void;
    children: Snippet;
  }

  let {
    id,
    value = $bindable(),
    ariaLabel,
    disabled = false,
    testId,
    onchange,
    children,
  }: Props = $props();
</script>

<div class="ui-select-wrap" class:is-disabled={disabled}>
  <select
    {id}
    class="ui-select"
    bind:value
    aria-label={ariaLabel}
    {disabled}
    data-testid={testId}
    {onchange}
  >
    {@render children()}
  </select>
  <span class="ui-select-chevron" aria-hidden="true">
    <Icon name="chevron-down" size={16} />
  </span>
</div>

<style>
  .ui-select-wrap {
    position: relative;
    width: 100%;
    min-width: 0;
  }

  .ui-select {
    width: 100%;
    min-height: var(--touch-target);
    height: var(--touch-target);
    padding: 0 var(--space-8) 0 var(--space-3);
    border-radius: var(--radius-md);
    border: 1.5px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-family: var(--font-sans);
    font-size: var(--text-input);
    font-weight: var(--weight-regular);
    appearance: none;
    -webkit-appearance: none;
    text-overflow: ellipsis;
    cursor: pointer;
  }

  .ui-select:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-color: var(--accent);
  }

  .ui-select:disabled {
    cursor: not-allowed;
    color: var(--text-disabled);
    background-color: var(--bg-disabled);
  }

  .ui-select-chevron {
    position: absolute;
    right: var(--space-3);
    top: 50%;
    transform: translateY(-50%);
    color: var(--text-secondary);
    pointer-events: none;
    display: inline-flex;
  }
</style>
