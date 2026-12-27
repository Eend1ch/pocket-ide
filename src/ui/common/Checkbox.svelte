<script lang="ts">
  import Icon from './Icon.svelte';

  interface Props {
    checked?: boolean;
    label: string;
    disabled?: boolean;
    testId?: string;
    onchange?: (checked: boolean) => void;
  }

  let {
    checked = $bindable(false),
    label,
    disabled = false,
    testId,
    onchange,
  }: Props = $props();

  function handleChange(event: Event): void {
    const next = (event.currentTarget as HTMLInputElement).checked;
    checked = next;
    onchange?.(next);
  }
</script>

<label class="ui-checkbox-label" class:is-disabled={disabled}>
  <span class="checkbox-wrap">
    <input
      type="checkbox"
      class="checkbox-native"
      bind:checked
      {disabled}
      data-testid={testId}
      onchange={handleChange}
    />
    <span class="checkbox-box" class:is-checked={checked} aria-hidden="true">
      {#if checked}
        <Icon name="check" size={14} />
      {/if}
    </span>
  </span>
  <span class="checkbox-text">{label}</span>
</label>

<style>
  .ui-checkbox-label {
    min-height: var(--touch-target);
    display: inline-flex;
    align-items: center;
    gap: var(--space-3);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    -webkit-user-select: none;
    user-select: none;
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--text-primary);
  }

  .ui-checkbox-label.is-disabled {
    cursor: not-allowed;
    color: var(--text-disabled);
  }

  .checkbox-wrap {
    position: relative;
    width: 20px;
    height: 20px;
    flex-shrink: 0;
  }

  .checkbox-native {
    position: absolute;
    inset: -12px;
    width: var(--touch-target);
    height: var(--touch-target);
    margin: 0;
    opacity: 0;
    z-index: 1;
    cursor: inherit;
  }

  .checkbox-box {
    position: absolute;
    inset: 0;
    border-radius: var(--radius-xs);
    border: 1.5px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--accent-fg);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .checkbox-box.is-checked {
    background-color: var(--accent);
    border-color: var(--accent);
  }

  .checkbox-native:focus-visible + .checkbox-box {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .checkbox-text {
    min-width: 0;
  }
</style>
