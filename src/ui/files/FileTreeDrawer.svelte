<script lang="ts">
  import { t } from '../../core/i18n';
  import type { ProjectMeta } from '../../core/meta/types';
  import Button from '../common/Button.svelte';
  import ConfirmDialog from '../common/ConfirmDialog.svelte';
  import Icon from '../common/Icon.svelte';
  import PromptDialog from '../common/PromptDialog.svelte';
  import { pressable } from '../common/pressable';
  import { formatBytes } from '../common/format';
  import {
    buildFileTree,
    getAncestorDirs,
    getParentDir,
    isValidEntryBasename,
    isValidRelativeEntryPath,
    type FileTreeEntry,
    type FileTreeNode,
  } from './tree';

  interface Props {
    open: boolean;
    project: ProjectMeta | null;
    entries: FileTreeEntry[];
    activeFile: string | null;
    busy?: boolean;
    onClose: () => void;
    onSelectFile: (path: string) => void;
    onCreateFile: (path: string) => void | Promise<void>;
    onCreateFolder: (path: string) => void | Promise<void>;
    onRenameEntry: (oldPath: string, newPath: string) => void | Promise<void>;
    onMoveEntry: (oldPath: string, newPath: string) => void | Promise<void>;
    onDeleteEntry: (path: string, kind: 'file' | 'dir') => void | Promise<void>;
    onExportFile: (path: string) => void | Promise<void>;
    onExportProject: () => void | Promise<void>;
    onImportFiles: (files: FileList) => void | Promise<void>;
    onCloseProject?: () => void | Promise<void>;
  }

  let {
    open,
    project,
    entries,
    activeFile,
    busy = false,
    onClose,
    onSelectFile,
    onCreateFile,
    onCreateFolder,
    onRenameEntry,
    onMoveEntry,
    onDeleteEntry,
    onExportFile,
    onExportProject,
    onImportFiles,
    onCloseProject,
  }: Props = $props();

  const LONG_PRESS_MS = 460;

  let expandedDirs = $state<Set<string>>(new Set());
  let seededProjectId = $state<string | null>(null);
  let importInput = $state<HTMLInputElement | null>(null);

  let contextNode = $state<FileTreeNode | null>(null);
  let promptMode = $state<'new-file' | 'new-folder' | 'rename' | 'move' | null>(null);
  let promptTarget = $state<FileTreeNode | null>(null);
  let deleteTarget = $state<FileTreeNode | null>(null);

  let pressTimer: ReturnType<typeof setTimeout> | null = null;
  let pressOrigin: { x: number; y: number } | null = null;
  let suppressNextClickPath = $state<string | null>(null);

  const treeNodes = $derived(buildFileTree(entries));

  $effect(() => {
    const projectId = project?.id ?? null;
    if (projectId !== seededProjectId && treeNodes.length > 0) {
      seededProjectId = projectId;
      const next = new Set<string>();
      for (const node of treeNodes) {
        if (node.kind === 'dir') {
          next.add(node.path);
        }
      }
      if (activeFile) {
        for (const ancestor of getAncestorDirs(activeFile)) {
          next.add(ancestor);
        }
      }
      expandedDirs = next;
    }
  });

  $effect(() => {
    if (!activeFile) return;
    const ancestors = getAncestorDirs(activeFile);
    if (ancestors.length === 0) return;
    let changed = false;
    const next = new Set(expandedDirs);
    for (const dir of ancestors) {
      if (!next.has(dir)) {
        next.add(dir);
        changed = true;
      }
    }
    if (changed) {
      expandedDirs = next;
    }
  });

  $effect(() => {
    if (!open) {
      cancelPressTimer();
      contextNode = null;
    }
  });

  function cancelPressTimer(): void {
    if (pressTimer !== null) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
    pressOrigin = null;
  }

  function startLongPress(x: number, y: number, node: FileTreeNode): void {
    cancelPressTimer();
    pressOrigin = { x, y };
    pressTimer = setTimeout(() => {
      pressTimer = null;
      pressOrigin = null;
      suppressNextClickPath = node.path;
      contextNode = node;
    }, LONG_PRESS_MS);
  }

  function handlePointerDown(event: PointerEvent, node: FileTreeNode): void {
    if (event.button === 2) return;
    startLongPress(event.clientX, event.clientY, node);
  }

  function handlePointerMove(event: PointerEvent): void {
    if (!pressOrigin) return;
    const dx = Math.abs(event.clientX - pressOrigin.x);
    const dy = Math.abs(event.clientY - pressOrigin.y);
    if (dx > 10 || dy > 10) {
      cancelPressTimer();
    }
  }

  function handleTouchStart(event: TouchEvent, node: FileTreeNode): void {
    if (pressTimer !== null) return;
    const touch = event.touches[0];
    if (!touch) return;
    startLongPress(touch.clientX, touch.clientY, node);
  }

  function handleTouchMove(event: TouchEvent): void {
    if (!pressOrigin) return;
    const touch = event.touches[0];
    if (!touch) return;
    const dx = Math.abs(touch.clientX - pressOrigin.x);
    const dy = Math.abs(touch.clientY - pressOrigin.y);
    if (dx > 10 || dy > 10) {
      cancelPressTimer();
    }
  }

  function handleContextMenu(event: MouseEvent, node: FileTreeNode): void {
    event.preventDefault();
    event.stopPropagation();
    cancelPressTimer();
    contextNode = node;
  }

  function toggleDir(dirPath: string): void {
    const next = new Set(expandedDirs);
    if (next.has(dirPath)) {
      next.delete(dirPath);
    } else {
      next.add(dirPath);
    }
    expandedDirs = next;
  }

  function handleRowClick(node: FileTreeNode): void {
    if (suppressNextClickPath === node.path) {
      suppressNextClickPath = null;
      return;
    }
    if (node.kind === 'dir') {
      toggleDir(node.path);
    } else {
      onSelectFile(node.path);
    }
  }

  function triggerImport(): void {
    if (busy) return;
    importInput?.click();
  }

  async function handleImportChange(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      await onImportFiles(input.files);
    }
    input.value = '';
  }

  function openNewFilePrompt(): void {
    contextNode = null;
    promptTarget = null;
    promptMode = 'new-file';
  }

  function openNewFolderPrompt(): void {
    contextNode = null;
    promptTarget = null;
    promptMode = 'new-folder';
  }

  function openRenamePrompt(node: FileTreeNode): void {
    contextNode = null;
    promptTarget = node;
    promptMode = 'rename';
  }

  function openMovePrompt(node: FileTreeNode): void {
    contextNode = null;
    promptTarget = node;
    promptMode = 'move';
  }

  function openDeleteConfirm(node: FileTreeNode): void {
    contextNode = null;
    deleteTarget = node;
  }

  async function handleExportSingle(node: FileTreeNode): Promise<void> {
    contextNode = null;
    if (node.kind === 'file') {
      await onExportFile(node.path);
    }
  }

  function validatePromptInput(raw: string): string | null {
    const trimmed = raw.trim();
    if (promptMode === 'rename') {
      if (!isValidEntryBasename(trimmed)) {
        return $t('files.pathInvalid');
      }
      return null;
    }
    if (!isValidRelativeEntryPath(trimmed)) {
      return $t('files.pathInvalid');
    }
    if (
      promptMode === 'move' &&
      promptTarget?.kind === 'dir' &&
      trimmed.startsWith(`${promptTarget.path}/`)
    ) {
      return $t('files.pathInvalid');
    }
    return null;
  }

  async function handlePromptConfirm(value: string): Promise<void> {
    const trimmed = value.trim();
    const mode = promptMode;
    const target = promptTarget;
    promptMode = null;
    promptTarget = null;

    if (!mode || !trimmed) return;

    if (mode === 'new-file') {
      for (const ancestor of getAncestorDirs(trimmed)) {
        expandedDirs = new Set(expandedDirs).add(ancestor);
      }
      await onCreateFile(trimmed);
      return;
    }

    if (mode === 'new-folder') {
      const next = new Set(expandedDirs);
      for (const ancestor of getAncestorDirs(trimmed)) {
        next.add(ancestor);
      }
      next.add(trimmed);
      expandedDirs = next;
      await onCreateFolder(trimmed);
      return;
    }

    if (mode === 'rename' && target) {
      const parent = getParentDir(target.path);
      const nextPath = parent ? `${parent}/${trimmed}` : trimmed;
      if (nextPath !== target.path) {
        await onRenameEntry(target.path, nextPath);
      }
      return;
    }

    if (mode === 'move' && target) {
      if (trimmed !== target.path) {
        for (const ancestor of getAncestorDirs(trimmed)) {
          expandedDirs = new Set(expandedDirs).add(ancestor);
        }
        await onMoveEntry(target.path, trimmed);
      }
    }
  }

  async function handleDeleteConfirm(): Promise<void> {
    const target = deleteTarget;
    if (!target) return;
    deleteTarget = null;
    await onDeleteEntry(target.path, target.kind);
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (!open) return;
    if (promptMode || deleteTarget) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (contextNode) {
        contextNode = null;
      } else {
        onClose();
      }
    }
  }

  function handleBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      if (contextNode) {
        contextNode = null;
      } else {
        onClose();
      }
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#snippet renderNodes(nodes: FileTreeNode[], depth: number)}
  {#each nodes as node (node.path)}
    {@const isDir = node.kind === 'dir'}
    {@const isExpanded = isDir && expandedDirs.has(node.path)}
    {@const isActive = !isDir && activeFile === node.path}
    <li class="tree-item">
      <div
        class="tree-row"
        class:is-active={isActive}
        data-testid={`file-tree-node-${node.path}`}
      >
        <button
          type="button"
          class="tree-row-main"
          style:padding-left={`${12 + depth * 16}px`}
          aria-expanded={isDir ? isExpanded : undefined}
          aria-current={isActive ? 'page' : undefined}
          data-testid={`file-tree-item-${node.path}`}
          onpointerdown={(e) => handlePointerDown(e, node)}
          onpointermove={handlePointerMove}
          onpointerup={cancelPressTimer}
          onpointercancel={cancelPressTimer}
          ontouchstart={(e) => handleTouchStart(e, node)}
          ontouchmove={handleTouchMove}
          ontouchend={cancelPressTimer}
          ontouchcancel={cancelPressTimer}
          oncontextmenu={(e) => handleContextMenu(e, node)}
          onclick={() => handleRowClick(node)}
        >
          {#if isDir}
            <span class="chevron" class:is-expanded={isExpanded} aria-hidden="true">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </span>
            <span class="entry-icon is-folder" aria-hidden="true">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path
                  d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"
                />
              </svg>
            </span>
          {:else}
            <span class="chevron-spacer" aria-hidden="true"></span>
            <span class="entry-icon" aria-hidden="true">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
            </span>
          {/if}

          <span class="entry-name">{node.name}</span>

          {#if !isDir}
            <span class="entry-size mono">{formatBytes(node.size)}</span>
          {/if}
        </button>

        <button
          type="button"
          class="row-action-btn touch-target"
          aria-label={$t('files.entryActions', { name: node.name })}
          data-testid={`file-actions-${node.path}`}
          onclick={(e) => {
            e.stopPropagation();
            contextNode = node;
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </button>
      </div>

      {#if isDir && isExpanded && node.children.length > 0}
        <ul class="tree-list" role="group">
          {@render renderNodes(node.children, depth + 1)}
        </ul>
      {/if}
    </li>
  {/each}
{/snippet}

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="drawer-backdrop"
    onclick={handleBackdropClick}
    data-testid="file-tree-backdrop"
  >
    <div
      class="drawer-panel safe-top safe-bottom"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label={$t('files.title')}
      data-testid="file-tree-drawer"
      ontouchstart={(e) => {
        const touch = e.touches[0];
        if (!touch) return;
        const el = e.currentTarget as HTMLDivElement;
        el.dataset.swipeX = String(touch.clientX);
        el.dataset.swipeY = String(touch.clientY);
      }}
      ontouchmove={(e) => {
        const el = e.currentTarget as HTMLDivElement;
        const sx = Number(el.dataset.swipeX);
        const sy = Number(el.dataset.swipeY);
        const touch = e.touches[0];
        if (!touch || !Number.isFinite(sx) || !Number.isFinite(sy)) return;
        const dx = touch.clientX - sx;
        const dy = touch.clientY - sy;
        if (dx < -8 && Math.abs(dx) > Math.abs(dy)) {
          el.style.transition = 'none';
          el.style.transform = `translateX(${dx}px)`;
          el.dataset.swiping = '1';
        }
      }}
      ontouchend={(e) => {
        const el = e.currentTarget as HTMLDivElement;
        const sx = Number(el.dataset.swipeX);
        const touch = e.changedTouches[0];
        const swiping = el.dataset.swiping === '1';
        delete el.dataset.swipeX;
        delete el.dataset.swipeY;
        delete el.dataset.swiping;
        el.style.transition = '';
        el.style.transform = '';
        if (swiping && touch && Number.isFinite(sx) && touch.clientX - sx < -72) {
          onClose();
        }
      }}
    >
      <header class="drawer-header">
        <div class="drawer-title-wrap">
          <span class="drawer-subtitle">{$t('files.title')}</span>
          <h2 class="drawer-title">{project?.name ?? $t('app.name')}</h2>
        </div>

        <button
          type="button"
          class="icon-btn touch-target"
          aria-label={$t('common.close')}
          data-testid="close-drawer-btn"
          use:pressable={{ mode: 'button' }}
          onclick={onClose}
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
      </header>

      <div class="drawer-toolbar">
        <button
          type="button"
          class="toolbar-btn"
          data-testid="new-file-btn"
          disabled={busy}
          onclick={openNewFilePrompt}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="12" y1="18" x2="12" y2="12" />
            <line x1="9" y1="15" x2="15" y2="15" />
          </svg>
          <span>{$t('files.newFile')}</span>
        </button>

        <button
          type="button"
          class="toolbar-btn"
          data-testid="new-folder-btn"
          disabled={busy}
          onclick={openNewFolderPrompt}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path
              d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"
            />
            <line x1="12" y1="11" x2="12" y2="16" />
            <line x1="9.5" y1="13.5" x2="14.5" y2="13.5" />
          </svg>
          <span>{$t('files.newFolder')}</span>
        </button>

        <button
          type="button"
          class="toolbar-btn"
          data-testid="drawer-import-btn"
          disabled={busy}
          onclick={triggerImport}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          <span>{$t('files.importIntoProject')}</span>
        </button>

        <button
          type="button"
          class="toolbar-btn"
          data-testid="drawer-export-project-btn"
          disabled={busy}
          onclick={() => onExportProject()}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          <span>{$t('files.exportProject')}</span>
        </button>
      </div>

      <input
        bind:this={importInput}
        type="file"
        class="sr-only"
        multiple
        accept="*/*,.zip"
        onchange={handleImportChange}
        data-testid="drawer-import-input"
      />

      <div class="tree-scroll" role="region" aria-label={$t('files.treeLabel')}>
        {#if treeNodes.length === 0}
          <div class="tree-empty" data-testid="file-tree-empty">
            <p>{$t('files.empty')}</p>
          </div>
        {:else}
          <ul class="tree-list" role="tree">
            {@render renderNodes(treeNodes, 0)}
          </ul>
        {/if}
      </div>

      {#if contextNode}
        <div
          class="context-sheet"
          role="menu"
          aria-label={$t('files.contextMenuLabel', { name: contextNode.name })}
          data-testid="file-context-menu"
        >
          <div class="context-header">
            <span class="context-path mono">{contextNode.path}</span>
          </div>
          <div class="context-actions">
            <button
              type="button"
              class="context-btn"
              role="menuitem"
              data-testid="context-action-rename"
              onclick={() => openRenamePrompt(contextNode!)}
            >
              {$t('files.rename')}
            </button>
            <button
              type="button"
              class="context-btn"
              role="menuitem"
              data-testid="context-action-move"
              onclick={() => openMovePrompt(contextNode!)}
            >
              {$t('files.move')}
            </button>
            {#if contextNode.kind === 'file'}
              <button
                type="button"
                class="context-btn"
                role="menuitem"
                data-testid="context-action-export"
                onclick={() => handleExportSingle(contextNode!)}
              >
                {$t('files.exportFile')}
              </button>
            {/if}
            <button
              type="button"
              class="context-btn is-danger"
              role="menuitem"
              data-testid="context-action-delete"
              onclick={() => openDeleteConfirm(contextNode!)}
            >
              {$t('files.delete')}
            </button>
            <button
              type="button"
              class="context-btn is-cancel"
              role="menuitem"
              onclick={() => {
                contextNode = null;
              }}
            >
              {$t('common.cancel')}
            </button>
          </div>
        </div>
      {/if}

      {#if onCloseProject}
        <footer class="drawer-footer">
          <Button
            variant="secondary"
            fullWidth
            testId="close-project-btn"
            disabled={busy}
            onclick={() => onCloseProject()}
          >
            <Icon name="logout" size={18} />
            <span>{$t('workspace.closeProject')}</span>
          </Button>
        </footer>
      {/if}
    </div>
  </div>
{/if}

<PromptDialog
  open={promptMode !== null}
  title={promptMode === 'new-file'
    ? $t('files.newFileTitle')
    : promptMode === 'new-folder'
      ? $t('files.newFolderTitle')
      : promptMode === 'rename'
        ? $t('files.renameTitle')
        : $t('files.moveTitle')}
  label={promptMode === 'move' ? $t('files.movePrompt') : $t('files.namePrompt')}
  initialValue={promptMode === 'rename'
    ? promptTarget?.name ?? ''
    : promptMode === 'move'
      ? promptTarget?.path ?? ''
      : ''}
  placeholder={promptMode === 'new-file'
    ? $t('files.newFilePlaceholder')
    : promptMode === 'new-folder'
      ? $t('files.newFolderPlaceholder')
      : promptMode === 'move'
        ? $t('files.movePlaceholder')
        : ''}
  confirmLabel={promptMode === 'new-file' || promptMode === 'new-folder'
    ? $t('common.create')
    : $t('common.save')}
  selectAllOnOpen={promptMode === 'rename' || promptMode === 'move'}
  {busy}
  validate={validatePromptInput}
  testId="file-prompt-dialog"
  onConfirm={handlePromptConfirm}
  onClose={() => {
    promptMode = null;
    promptTarget = null;
  }}
/>

<ConfirmDialog
  open={deleteTarget !== null}
  title={$t('files.deleteTitle')}
  message={$t('files.deleteConfirm', { path: deleteTarget?.path ?? '' })}
  confirmLabel={$t('common.delete')}
  destructive={true}
  {busy}
  testId="file-delete-dialog"
  onConfirm={handleDeleteConfirm}
  onClose={() => {
    deleteTarget = null;
  }}
/>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .drawer-backdrop {
    position: fixed;
    inset: 0;
    z-index: 45;
    background-color: var(--scrim);
    display: flex;
    justify-content: flex-start;
    animation: drawer-fade-in var(--duration-sheet) var(--ease-out);
  }

  .drawer-panel {
    width: min(88vw, 340px);
    max-width: 100vw;
    height: 100dvh;
    background-color: var(--bg-elevated);
    box-shadow: var(--shadow-elevated);
    display: flex;
    flex-direction: column;
    position: relative;
    overflow: hidden;
    padding-left: env(safe-area-inset-left, 0px);
    transition: transform var(--duration-sheet) var(--ease-out);
    animation: drawer-slide-in var(--duration-sheet) var(--ease-out);
  }

  @keyframes drawer-fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes drawer-slide-in {
    from {
      transform: translateX(-28px);
      opacity: 0.9;
    }
    to {
      transform: translateX(0);
      opacity: 1;
    }
  }

  .drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-3) var(--space-2);
    border-bottom: 1px solid var(--border-hairline);
    flex-shrink: 0;
  }

  .drawer-title-wrap {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .drawer-subtitle {
    font-size: 0.72rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .drawer-title {
    font-size: 1rem;
    font-weight: 650;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .icon-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    padding: 0;
    flex-shrink: 0;
  }

  .icon-btn:hover {
    background-color: var(--bg-control-hover);
    color: var(--text-primary);
  }

  .drawer-toolbar {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--border-hairline);
    background-color: var(--bg-surface-secondary);
    flex-shrink: 0;
  }

  .toolbar-btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-2);
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.78rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-width: 0;
  }

  .toolbar-btn span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .toolbar-btn:hover:not(:disabled) {
    background-color: var(--bg-control-hover);
  }

  .tree-scroll {
    flex: 1 1 auto;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--space-2) 0;
  }

  .tree-empty {
    padding: var(--space-5) var(--space-4);
    text-align: center;
    font-size: 0.875rem;
    color: var(--text-secondary);
  }

  .tree-list {
    display: flex;
    flex-direction: column;
  }

  .tree-item {
    min-width: 0;
  }

  .tree-row {
    display: flex;
    align-items: center;
    min-width: 0;
    border-left: 2px solid transparent;
  }

  .tree-row.is-active {
    background-color: var(--accent-soft);
    border-left-color: var(--accent);
  }

  .tree-row-main {
    flex: 1 1 auto;
    min-width: 0;
    min-height: var(--touch-target);
    padding: 6px var(--space-2);
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: left;
    color: var(--text-primary);
  }

  .tree-row:not(.is-active) .tree-row-main:hover {
    background-color: var(--bg-control);
  }

  .chevron {
    width: 14px;
    height: 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
    flex-shrink: 0;
    transition: transform var(--duration-fast) var(--ease-ios);
  }

  .chevron.is-expanded {
    transform: rotate(90deg);
  }

  .chevron-spacer {
    width: 14px;
    flex-shrink: 0;
  }

  .entry-icon {
    width: 18px;
    height: 18px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .entry-icon.is-folder {
    color: var(--accent);
  }

  .entry-name {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 0.875rem;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tree-row.is-active .entry-name {
    font-weight: 650;
    color: var(--accent);
  }

  .entry-size {
    font-size: 0.72rem;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .row-action-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .row-action-btn:hover {
    background-color: var(--bg-control-hover);
    color: var(--text-primary);
  }

  .context-sheet {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 10;
    background-color: var(--bg-surface-secondary);
    border-top: 1px solid var(--border-strong);
    box-shadow: var(--shadow-elevated);
    padding: var(--space-3);
    padding-bottom: max(var(--space-3), env(safe-area-inset-bottom, 0px));
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .context-header {
    padding: 0 var(--space-1);
  }

  .context-path {
    display: block;
    font-size: 0.78rem;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .context-actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .context-btn {
    width: 100%;
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.9375rem;
    font-weight: 600;
    text-align: left;
    display: flex;
    align-items: center;
  }

  .context-btn:hover {
    background-color: var(--bg-control-hover);
  }

  .context-btn.is-danger {
    color: var(--color-crimson);
  }

  .context-btn.is-cancel {
    background-color: transparent;
    color: var(--text-secondary);
    justify-content: center;
  }

  .drawer-footer {
    flex: 0 0 auto;
    padding: var(--space-3);
    border-top: 1px solid var(--border-hairline);
    background-color: var(--bg-elevated);
  }
</style>
