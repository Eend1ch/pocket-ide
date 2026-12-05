<script lang="ts">
  import { tick } from 'svelte';
  import { t } from '../../core/i18n';
  import ModalDialog from '../common/ModalDialog.svelte';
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
      <svg
        class="search-icon"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="8" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
      </svg>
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
    left: 12px;
    color: var(--text-muted);
    pointer-events: none;
  }

  .search-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: 10px var(--space-3) 10px 38px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-surface-secondary);
    color: var(--text-primary);
    font-size: 1rem;
  }

  .search-input:focus {
    outline: none;
    border-color: var(--accent);
  }

  .empty-results {
    padding: var(--space-5) var(--space-3);
    text-align: center;
    font-size: 0.875rem;
    color: var(--text-secondary);
  }

  .results-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 320px;
    overflow-y: auto;
  }

  .result-item {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    text-align: left;
    min-width: 0;
  }

  .result-item:hover {
    background-color: var(--bg-control-hover);
  }

  .result-item.is-selected {
    background-color: var(--accent-soft);
    border-color: color-mix(in srgb, var(--accent) 40%, transparent);
  }

  .result-name {
    font-size: 0.9375rem;
    font-weight: 600;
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
    font-size: 0.75rem;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 55%;
    flex-shrink: 1;
  }
</style>
