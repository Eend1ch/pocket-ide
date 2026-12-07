<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { t } from '../../core/i18n';
  import {
    SNIPPET_KINDS,
    getSnippetPreview,
    type SnippetKind,
  } from '../editor/snippets';
  import {
    getSymbolsForLang,
    type SymbolButton,
    type SymbolVariant,
  } from './symbols';

  interface Props {
    lang: string;
    visible: boolean;
    selectionVisible?: boolean;
    hasNextTabstop?: boolean;
    keyboardOpen?: boolean;
    keyboardInset?: number;
    onInsertSymbol?: (insert: string) => void;
    onMoveCursor?: (dir: 'left' | 'right' | 'up' | 'down') => void;
    onUndo?: () => void;
    onRedo?: () => void;
    onTriggerSnippet?: (kind: SnippetKind) => void;
    onNextTabstop?: () => void;
    onDismissKeyboard?: () => void;
    onIndent?: () => void;
    onOutdent?: () => void;
    onToggleComment?: () => void;
    onDuplicateLine?: () => void;
    onMoveLineUp?: () => void;
    onMoveLineDown?: () => void;
  }

  let {
    lang,
    visible,
    selectionVisible = false,
    hasNextTabstop = false,
    keyboardOpen = false,
    keyboardInset = 0,
    onInsertSymbol,
    onMoveCursor,
    onUndo,
    onRedo,
    onTriggerSnippet,
    onNextTabstop,
    onDismissKeyboard,
    onIndent,
    onOutdent,
    onToggleComment,
    onDuplicateLine,
    onMoveLineUp,
    onMoveLineDown,
  }: Props = $props();

  const LONG_PRESS_MS = 380;
  const DRAG_CANCEL_PX = 8;

  interface VariantPickerState {
    anchorCenterX: number;
    anchorTop: number;
    variants: SymbolVariant[];
  }

  let barEl: HTMLElement | null = $state(null);
  let variantPickerEl: HTMLDivElement | null = $state(null);
  let snippetMenuOpen = $state(false);
  let variantPicker = $state<VariantPickerState | null>(null);
  let variantPickerLeft = $state(8);

  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let longPressTriggered = false;
  let dragCancelled = false;
  let activePointerId: number | null = null;
  let pointerStartX = 0;
  let pointerStartY = 0;

  const symbols = $derived(getSymbolsForLang(lang));

  function clearLongPressTimer(): void {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  async function clampVariantPickerPosition(): Promise<void> {
    await tick();
    if (typeof window === 'undefined' || !variantPicker || !variantPickerEl) {
      return;
    }
    const width = variantPickerEl.offsetWidth || 160;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    variantPickerLeft = Math.max(
      8,
      Math.min(variantPicker.anchorCenterX - width / 2, maxLeft),
    );
  }

  function preventToolbarFocusLoss(event: MouseEvent): void {
    event.preventDefault();
  }

  function handleSymbolPointerDown(event: PointerEvent, btn: SymbolButton): void {
    clearLongPressTimer();

    longPressTriggered = false;
    dragCancelled = false;
    activePointerId = event.pointerId;
    pointerStartX = event.clientX;
    pointerStartY = event.clientY;

    if (!btn.variants || btn.variants.length === 0) {
      return;
    }

    const target = event.currentTarget as HTMLElement | null;
    const variants = btn.variants;

    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      if (dragCancelled || !target) return;

      longPressTriggered = true;
      snippetMenuOpen = false;
      const rect = target.getBoundingClientRect();
      variantPicker = {
        anchorCenterX: rect.left + rect.width / 2,
        anchorTop: rect.top,
        variants,
      };
      void clampVariantPickerPosition();
    }, LONG_PRESS_MS);
  }

  function handleSymbolPointerMove(event: PointerEvent): void {
    if (activePointerId !== event.pointerId) return;
    const dist = Math.hypot(
      event.clientX - pointerStartX,
      event.clientY - pointerStartY,
    );
    if (dist > DRAG_CANCEL_PX) {
      dragCancelled = true;
      clearLongPressTimer();
    }
  }

  function handleSymbolPointerUp(event: PointerEvent): void {
    if (activePointerId === event.pointerId) {
      activePointerId = null;
    }
    clearLongPressTimer();
  }

  function handleSymbolPointerCancel(): void {
    activePointerId = null;
    dragCancelled = true;
    clearLongPressTimer();
  }

  function handleSymbolClick(btn: SymbolButton): void {
    clearLongPressTimer();
    if (longPressTriggered || dragCancelled) {
      longPressTriggered = false;
      dragCancelled = false;
      return;
    }
    variantPicker = null;
    snippetMenuOpen = false;
    onInsertSymbol?.(btn.insert);
  }

  function handleSelectVariant(variant: SymbolVariant): void {
    variantPicker = null;
    longPressTriggered = false;
    dragCancelled = false;
    onInsertSymbol?.(variant.insert);
  }

  function toggleSnippetMenu(): void {
    variantPicker = null;
    snippetMenuOpen = !snippetMenuOpen;
  }

  function handleSelectSnippet(kind: SnippetKind): void {
    snippetMenuOpen = false;
    variantPicker = null;
    onTriggerSnippet?.(kind);
  }

  function handleGlobalPointerDown(event: PointerEvent): void {
    if (!snippetMenuOpen && !variantPicker) return;
    const target = event.target as Node | null;
    if (barEl && target && barEl.contains(target)) {
      return;
    }
    if (variantPickerEl && target && variantPickerEl.contains(target)) {
      return;
    }
    snippetMenuOpen = false;
    variantPicker = null;
  }

  function handleGlobalKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && (snippetMenuOpen || variantPicker)) {
      snippetMenuOpen = false;
      variantPicker = null;
    }
  }

  onMount(() => {
    window.addEventListener('pointerdown', handleGlobalPointerDown, { passive: true });
    window.addEventListener('keydown', handleGlobalKeyDown);

    return () => {
      window.removeEventListener('pointerdown', handleGlobalPointerDown);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  });

  onDestroy(() => {
    clearLongPressTimer();
  });

  $effect(() => {
    if (!visible) {
      clearLongPressTimer();
      snippetMenuOpen = false;
      variantPicker = null;
      longPressTriggered = false;
      dragCancelled = false;
    }
  });
</script>

{#if visible || selectionVisible}
  {#if visible && variantPicker}
    <div
      class="variant-picker"
      bind:this={variantPickerEl}
      role="menu"
      data-testid="accessory-variant-picker"
      style:left="{variantPickerLeft}px"
      style:bottom="{Math.max(8, (typeof window !== 'undefined' ? window.innerHeight : 0) - variantPicker.anchorTop + 6)}px"
    >
      {#each variantPicker.variants as variant (variant.label + variant.insert)}
        <button
          type="button"
          class="variant-btn mono"
          role="menuitem"
          tabindex="-1"
          onmousedown={preventToolbarFocusLoss}
          onclick={() => handleSelectVariant(variant)}
        >
          {variant.label}
        </button>
      {/each}
    </div>
  {/if}

  <div
    class="accessory-bar"
    class:is-docked-above-keyboard={keyboardOpen}
    bind:this={barEl}
    role="toolbar"
    aria-label={$t('workspace.tabs.code')}
    data-testid="accessory-bar"
    style:bottom={keyboardOpen ? `${keyboardInset}px` : undefined}
  >
    {#if visible && snippetMenuOpen}
      <div
        class="snippet-popover"
        role="menu"
        aria-label={$t('accessory.snippets')}
        data-testid="accessory-snippet-menu"
      >
        {#each SNIPPET_KINDS as kind (kind)}
          <button
            type="button"
            class="snippet-item"
            role="menuitem"
            tabindex="-1"
            data-testid={`snippet-${kind}`}
            onmousedown={preventToolbarFocusLoss}
            onclick={() => handleSelectSnippet(kind)}
          >
            <span class="snippet-name">{$t(`accessory.snippet.${kind}`)}</span>
            <span class="snippet-preview mono">{getSnippetPreview(lang, kind)}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if selectionVisible}
      <div class="selection-strip" role="toolbar" data-testid="selection-strip">
        <button
          type="button"
          class="sel-btn"
          tabindex="-1"
          data-testid="selection-indent"
          onmousedown={preventToolbarFocusLoss}
          onclick={() => onIndent?.()}
        >
          {$t('editor.sel.indent')}
        </button>
        <button
          type="button"
          class="sel-btn"
          tabindex="-1"
          data-testid="selection-outdent"
          onmousedown={preventToolbarFocusLoss}
          onclick={() => onOutdent?.()}
        >
          {$t('editor.sel.outdent')}
        </button>
        <button
          type="button"
          class="sel-btn"
          tabindex="-1"
          data-testid="selection-comment"
          onmousedown={preventToolbarFocusLoss}
          onclick={() => onToggleComment?.()}
        >
          {$t('editor.sel.comment')}
        </button>
        <button
          type="button"
          class="sel-btn"
          tabindex="-1"
          data-testid="selection-duplicate"
          onmousedown={preventToolbarFocusLoss}
          onclick={() => onDuplicateLine?.()}
        >
          {$t('editor.sel.duplicate')}
        </button>
        <button
          type="button"
          class="sel-btn"
          tabindex="-1"
          data-testid="selection-move-up"
          onmousedown={preventToolbarFocusLoss}
          onclick={() => onMoveLineUp?.()}
        >
          {$t('editor.sel.moveUp')}
        </button>
        <button
          type="button"
          class="sel-btn"
          tabindex="-1"
          data-testid="selection-move-down"
          onmousedown={preventToolbarFocusLoss}
          onclick={() => onMoveLineDown?.()}
        >
          {$t('editor.sel.moveDown')}
        </button>
      </div>
    {/if}

    {#if visible}
      <div class="accessory-strip" data-testid="accessory-symbol-strip">
      <button
        type="button"
        class="key-btn icon-btn"
        tabindex="-1"
        aria-label={$t('accessory.undo')}
        title={$t('accessory.undo')}
        data-testid="accessory-undo"
        onmousedown={preventToolbarFocusLoss}
        onclick={() => onUndo?.()}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
        </svg>
      </button>

      <button
        type="button"
        class="key-btn icon-btn"
        tabindex="-1"
        aria-label={$t('accessory.redo')}
        title={$t('accessory.redo')}
        data-testid="accessory-redo"
        onmousedown={preventToolbarFocusLoss}
        onclick={() => onRedo?.()}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
        </svg>
      </button>

      {#each symbols as btn (btn.label)}
        <button
          type="button"
          class="key-btn symbol-btn mono"
          class:has-variants={Boolean(btn.variants?.length)}
          class:is-tab={btn.label === 'Tab'}
          tabindex="-1"
          aria-label={btn.label === 'Tab' ? $t('accessory.tab') : btn.label}
          data-symbol={btn.label}
          onmousedown={preventToolbarFocusLoss}
          onpointerdown={(e) => handleSymbolPointerDown(e, btn)}
          onpointermove={handleSymbolPointerMove}
          onpointerup={handleSymbolPointerUp}
          onpointercancel={handleSymbolPointerCancel}
          onclick={() => handleSymbolClick(btn)}
        >
          <span>{btn.label === 'Tab' ? $t('accessory.tab') : btn.label}</span>
          {#if btn.variants?.length}
            <span class="variant-dot" aria-hidden="true"></span>
          {/if}
        </button>
      {/each}

      <button
        type="button"
        class="key-btn icon-btn"
        tabindex="-1"
        aria-label={$t('accessory.arrowLeft')}
        data-testid="accessory-left"
        onmousedown={preventToolbarFocusLoss}
        onclick={() => onMoveCursor?.('left')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>

      <button
        type="button"
        class="key-btn icon-btn"
        tabindex="-1"
        aria-label={$t('accessory.arrowUp')}
        data-testid="accessory-up"
        onmousedown={preventToolbarFocusLoss}
        onclick={() => onMoveCursor?.('up')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m18 15-6-6-6 6" />
        </svg>
      </button>

      <button
        type="button"
        class="key-btn icon-btn"
        tabindex="-1"
        aria-label={$t('accessory.arrowDown')}
        data-testid="accessory-down"
        onmousedown={preventToolbarFocusLoss}
        onclick={() => onMoveCursor?.('down')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      <button
        type="button"
        class="key-btn icon-btn"
        tabindex="-1"
        aria-label={$t('accessory.arrowRight')}
        data-testid="accessory-right"
        onmousedown={preventToolbarFocusLoss}
        onclick={() => onMoveCursor?.('right')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m9 18 6-6-6-6" />
        </svg>
      </button>

      <button
        type="button"
        class="key-btn snippets-btn"
        class:is-open={snippetMenuOpen}
        tabindex="-1"
        aria-label={$t('accessory.snippets')}
        aria-expanded={snippetMenuOpen}
        aria-haspopup="menu"
        data-testid="accessory-snippets"
        onmousedown={preventToolbarFocusLoss}
        onclick={toggleSnippetMenu}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="16 18 22 12 16 6" />
          <polyline points="8 6 2 12 8 18" />
        </svg>
        <span class="snippets-label">{$t('accessory.snippets')}</span>
      </button>

      {#if hasNextTabstop}
        <button
          type="button"
          class="key-btn next-btn"
          tabindex="-1"
          aria-label={$t('accessory.next')}
          data-testid="accessory-next"
          onmousedown={preventToolbarFocusLoss}
          onclick={() => onNextTabstop?.()}
        >
          <span>{$t('accessory.next')}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M5 12h14" />
            <path d="m13 5 7 7-7 7" />
          </svg>
        </button>
      {/if}

      {#if keyboardOpen && onDismissKeyboard}
        <button
          type="button"
          class="key-btn icon-btn dismiss-btn"
          tabindex="-1"
          aria-label={$t('accessory.dismissKeyboard')}
          title={$t('accessory.dismissKeyboard')}
          data-testid="accessory-dismiss"
          onmousedown={preventToolbarFocusLoss}
          onclick={() => onDismissKeyboard()}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="2" y="5" width="20" height="12" rx="2" />
            <path d="m9 20 3 3 3-3" />
          </svg>
        </button>
      {/if}
    </div>
    {/if}
  </div>
{/if}

<style>
  .accessory-bar {
    position: relative;
    flex: 0 0 auto;
    z-index: 25;
    width: 100%;
    max-width: 100vw;
    background-color: var(--bg-header);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border-top: 1px solid var(--border-hairline);
    padding: 4px calc(6px + env(safe-area-inset-right, 0px)) 4px
      calc(6px + env(safe-area-inset-left, 0px));
  }

  .accessory-bar.is-docked-above-keyboard {
    position: fixed;
    left: 0;
    right: 0;
    z-index: 60;
    padding-bottom: 4px;
  }

  .selection-strip {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 4px;
    min-width: 0;
    width: 100%;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    touch-action: pan-x;
    padding: 1px 2px 3px;
  }

  .selection-strip::-webkit-scrollbar {
    display: none;
  }

  .sel-btn {
    flex: 0 0 auto;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    height: var(--touch-target);
    padding: 0 11px;
    border-radius: var(--radius-pill);
    background-color: var(--accent-soft);
    border: 1px solid var(--accent);
    color: var(--accent);
    font-size: 0.78rem;
    font-weight: 650;
    white-space: nowrap;
    touch-action: pan-x;
  }

  .sel-btn:active {
    background-color: var(--accent);
    color: var(--accent-fg);
  }

  .accessory-strip {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 4px;
    min-width: 0;
    width: 100%;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    touch-action: pan-x;
    padding: 1px 2px;
  }

  .accessory-strip::-webkit-scrollbar {
    display: none;
  }

  .key-btn {
    position: relative;
    flex: 0 0 auto;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    height: var(--touch-target);
    padding: 0 10px;
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    box-shadow: 0 1px 0 var(--border-hairline);
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    font-size: 0.875rem;
    font-weight: 550;
    white-space: nowrap;
    touch-action: pan-x;
  }

  .key-btn:active {
    background-color: var(--bg-control-hover);
    transform: scale(0.96);
  }

  .key-btn.is-tab {
    font-family: var(--font-sans);
    font-size: 0.78rem;
    font-weight: 600;
    padding: 0 11px;
  }

  .icon-btn {
    padding: 0;
  }

  .variant-dot {
    position: absolute;
    top: 5px;
    right: 5px;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background-color: var(--text-muted);
    opacity: 0.75;
    pointer-events: none;
  }

  .snippets-btn {
    font-size: 0.78rem;
    font-weight: 600;
    padding: 0 10px;
    color: var(--text-primary);
  }

  .snippets-btn.is-open {
    background-color: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
  }

  .next-btn {
    background-color: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
    font-size: 0.8125rem;
    font-weight: 650;
    padding: 0 12px;
  }

  .next-btn:active {
    opacity: 0.88;
    background-color: var(--accent);
  }

  .dismiss-btn {
    color: var(--text-secondary);
  }

  .variant-picker {
    position: fixed;
    z-index: 80;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    max-width: calc(100vw - 16px);
    overflow-x: auto;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36);
  }

  .variant-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 11px;
    border-radius: var(--radius-sm);
    background-color: var(--bg-surface-secondary);
    color: var(--text-primary);
    font-size: 0.9375rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .variant-btn:active {
    background-color: var(--accent);
    color: var(--accent-fg);
  }

  .snippet-popover {
    position: absolute;
    right: calc(8px + env(safe-area-inset-right, 0px));
    bottom: calc(100% + 8px);
    z-index: 75;
    width: min(320px, calc(100vw - 16px));
    max-height: 50vh;
    overflow-y: auto;
    padding: 6px;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.38);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .snippet-item {
    width: 100%;
    min-height: var(--touch-target);
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    text-align: left;
  }

  .snippet-item:hover,
  .snippet-item:active {
    background-color: var(--bg-control-hover);
  }

  .snippet-name {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .snippet-preview {
    font-size: 0.75rem;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 640px) {
    .snippets-label {
      display: none;
    }
  }
</style>
