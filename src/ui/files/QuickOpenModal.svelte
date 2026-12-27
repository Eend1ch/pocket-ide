<script lang="ts">
  import { tick } from 'svelte';
  import { t } from '../../core/i18n';
  import ModalDialog from '../common/ModalDialog.svelte';
  import Icon from '../common/Icon.svelte';
  import { pressable } from '../common/pressable';
  import { filterQuickOpenFiles, getBasename, getParentDir, type FileTreeEntry } from './tree';

  interface Props {
    open: boolean;
    entries: FileTreeEntry[];
    activeFile?: string | null;
    onClose: () => void;
    onSelectFile: (path: string) => void;
  }

  let {
    open,
    entries,
    activeFile = null,
    onClose,
    onSelectFile,
  }: Props = $props();

  let query = $state('');
  let selectedIndex = $state(0);
  let searchInput = $state<HTMLInputElement | null>(null);
  let wasOpen = $state(false);

  const results = $derived(filterQuickOpenFiles(entries, query));

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      query = '';
      selectedIndex = 0;
      void tick().then(() => {
        searchInput?.focus();
      });
    } else if (!open && wasOpen) {
      wasOpen = false;
    }
  });

  $effect(() => {
    if (selectedIndex >= results.length) {
      selectedIndex = Math.max(0, results.length - 1);
    }
  });

  function selectPath(path: string): void {
    onSelectFile(path);
    onClose();
  }

  function handleInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (results.length > 0) {
        selectedIndex = (selectedIndex + 1) % results.length;
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length > 0) {
        selectedIndex = (selectedIndex - 1 + results.length) % results.length;
      }
    } else if (event.key === 'Enter') {
      const chosen = results[selectedIndex];
      if (chosen) {
        event.preventDefault();
        selectPath(chosen.path);
      }
    }
  }
</script>

<ModalDialog
  {open}
  title={$t('files.quickOpenTitle')}
  variant="sheet"
  maxWidth="520px"
  testId="quick-open-modal"
  {onClose}
>
  <div class="quick-open">
    <div class="search-wrap">
      <span class="search-icon" aria-hidden="true">
        <Icon name="search" size={16} />
      </span>
      <input
        bind:this={searchInput}
        type="search"
        class="search-input"
        bind:value={query}
        placeholder={$t('files.quickOpenPlaceholder')}
        aria-label={$t('files.quickOpenTitle')}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        onkeydown={handleInputKeydown}
        data-testid="quick-open-input"
      />
    </div>

    {#if results.length === 0}
      <p class="empty-results" data-testid="quick-open-empty">
        {$t('files.quickOpenEmpty')}
      </p>
    {:else}
      <ul class="results-list" role="listbox" aria-label={$t('files.quickOpenTitle')}>
        {#each results as entry, index (entry.path)}
          {@const dir = getParentDir(entry.path)}
          {@const name = getBasename(entry.path)}
          {@const isSelected = index === selectedIndex}
          {@const isActive = activeFile === entry.path}
          <li>
            <button
              type="button"
              class="result-item"
              class:is-selected={isSelected}
              class:is-active={isActive}
              role="option"
              aria-selected={isSelected}
              use:pressable={{ mode: 'row' }}
              data-testid={`quick-open-item-${entry.path}`}
              onclick={() => selectPath(entry.path)}
            >
              <span class="result-name">{name}</span>
              {#if dir}
                <span class="result-dir mono">{dir}</span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</ModalDialog>

<style>
  .quick-open {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-icon {
    position: absolute;
    left: var(--space-3);
    color: var(--text-muted);
    pointer-events: none;
    display: inline-flex;
  }

  .search-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3) var(--space-2) 38px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
  }

  .search-input:focus {
    outline: none;
    border-color: var(--accent);
  }

  .empty-results {
    padding: var(--space-5) var(--space-3);
    text-align: center;
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }

  .results-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    max-height: 320px;
    overflow-y: auto;
  }

  .result-item {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    text-align: left;
    min-width: 0;
  }

  @media (hover: hover) and (pointer: fine) {
    .result-item:hover {
      background-color: var(--bg-control-hover);
    }
  }

  .result-item.is-selected {
    background-color: var(--accent-soft);
  }

  .result-name {
    font-size: var(--text-base);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .result-item.is-active .result-name {
    color: var(--accent);
  }

  .result-dir {
    font-size: var(--text-xs);
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 55%;
    flex-shrink: 1;
  }
</style>
