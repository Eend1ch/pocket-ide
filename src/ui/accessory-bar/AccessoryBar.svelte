<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { t } from '../../core/i18n';
  import Icon from '../common/Icon.svelte';
  import { createHoldRepeater, type HoldRepeater } from '../common/hold-repeat';
  import {
    SNIPPET_KINDS,
    getSnippetPreview,
    type SnippetKind,
  } from '../editor/snippets';
  import { PointerTapTracker, TrackpadDragTracker } from './gestures';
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
    overlayBottomPx?: number;
    onInsertSymbol?: (insert: string) => void;
    onBackspace?: () => void;
    onMoveCursor?: (dir: 'left' | 'right' | 'up' | 'down') => void;
    onUndo?: () => void;
    onRedo?: () => void;
    onTriggerSnippet?: (kind: SnippetKind) => void;
    onNextTabstop?: () => void;
    onDismissKeyboard?: () => void;
    onSwitchToPocketKeyboard?: () => void;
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
    overlayBottomPx = 0,
    onInsertSymbol,
    onBackspace,
    onMoveCursor,
    onUndo,
    onRedo,
    onTriggerSnippet,
    onNextTabstop,
    onDismissKeyboard,
    onSwitchToPocketKeyboard,
    onIndent,
    onOutdent,
    onToggleComment,
    onDuplicateLine,
    onMoveLineUp,
    onMoveLineDown,
  }: Props = $props();

  const LONG_PRESS_MS = 380;
  const SYNTHETIC_CLICK_GUARD_MS = 400;

  interface VariantPickerState {
    anchorCenterX: number;
    anchorTop: number;
    variants: SymbolVariant[];
  }

  let barEl: HTMLElement | null = $state(null);
  let stripEl: HTMLDivElement | null = $state(null);
  let variantPickerEl: HTMLDivElement | null = $state(null);
  let snippetMenuOpen = $state(false);
  let variantPicker = $state<VariantPickerState | null>(null);
  let variantPickerLeft = $state(8);
  let trackpadActive = $state(false);
  let forceSymbolsOverSelection = $state(false);

  const showSelectionLayer = $derived(
    selectionVisible && (!visible || !forceSymbolsOverSelection),
  );
  const barVisible = $derived(visible || selectionVisible);

  const tapTracker = new PointerTapTracker();
  const trackpad = new TrackpadDragTracker();

  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let activeLongPressPointerId: number | null = null;
  let pressedKeyEl: HTMLElement | null = null;
  let lastPointerHandledAt = 0;
  let activeRepeater: HoldRepeater | null = null;
  let activeRepeatPointerId: number | null = null;

  const symbols = $derived(getSymbolsForLang(lang));

  $effect(() => {
    if (!selectionVisible) {
      forceSymbolsOverSelection = false;
    }
  });

  function currentScrollLeft(): number {
    return stripEl?.scrollLeft ?? 0;
  }

  function setPressedKey(el: HTMLElement | null): void {
    if (pressedKeyEl && pressedKeyEl !== el) {
      pressedKeyEl.classList.remove('is-pressed');
    }
    pressedKeyEl = el;
    if (el) {
      el.classList.add('is-pressed');
    }
  }

  function clearLongPressTimer(): void {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    activeLongPressPointerId = null;
  }

  function stopRepeater(): void {
    if (activeRepeater) {
      activeRepeater.stop();
      activeRepeater = null;
    }
    activeRepeatPointerId = null;
  }

  function handleStripPointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement | null;
    const btn = target?.closest<HTMLElement>('.key-btn');
    if (btn) {
      setPressedKey(btn);
    }
  }

  function handleStripScroll(): void {
    // Only mark currently-active pointers that scrolled past their own startScrollLeft.
    // A clean tap started right after scrolling gets a fresh pointer entry and always fires.
    const movedIds = tapTracker.markScrolled(currentScrollLeft());
    if (movedIds.length > 0) {
      if (
        activeLongPressPointerId !== null &&
        movedIds.includes(activeLongPressPointerId)
      ) {
        clearLongPressTimer();
      }
      if (
        activeRepeatPointerId !== null &&
        movedIds.includes(activeRepeatPointerId)
      ) {
        stopRepeater();
      }
      setPressedKey(null);
    } else if (!trackpad.isActive()) {
      setPressedKey(null);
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

  function markPointerHandled(): void {
    lastPointerHandledAt = Date.now();
  }

  function wasJustHandledByPointer(): boolean {
    return Date.now() - lastPointerHandledAt < SYNTHETIC_CLICK_GUARD_MS;
  }

  function handleSymbolPointerDown(event: PointerEvent, btn: SymbolButton): void {
    clearLongPressTimer();
    stopRepeater();

    const pointerId = event.pointerId;
    tapTracker.begin(pointerId, event.clientX, event.clientY, currentScrollLeft());

    if (!btn.variants || btn.variants.length === 0) {
      return;
    }

    const target = event.currentTarget as HTMLElement | null;
    const variants = btn.variants;
    activeLongPressPointerId = pointerId;

    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      activeLongPressPointerId = null;
      if (!tapTracker.isActive(pointerId) || tapTracker.isMoved(pointerId) || !target) {
        return;
      }
      tapTracker.markConsumed(pointerId);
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
    const moved = tapTracker.move(
      event.pointerId,
      event.clientX,
      event.clientY,
      currentScrollLeft(),
    );
    if (moved) {
      if (activeLongPressPointerId === event.pointerId) {
        clearLongPressTimer();
      }
      if (activeRepeatPointerId === event.pointerId) {
        stopRepeater();
      }
      setPressedKey(null);
    }
  }

  function handleSymbolPointerUp(event: PointerEvent, btn: SymbolButton): void {
    if (activeLongPressPointerId === event.pointerId) {
      clearLongPressTimer();
    }
    const result = tapTracker.end(
      event.pointerId,
      event.clientX,
      event.clientY,
      currentScrollLeft(),
    );
    setPressedKey(null);
    if (result === 'tap') {
      markPointerHandled();
      variantPicker = null;
      snippetMenuOpen = false;
      onInsertSymbol?.(btn.insert);
    } else if (result === 'scroll' || result === 'consumed') {
      markPointerHandled();
    }
  }

  function handleSymbolPointerCancel(event: PointerEvent): void {
    if (activeLongPressPointerId === event.pointerId) {
      clearLongPressTimer();
    }
    tapTracker.cancel(event.pointerId);
    setPressedKey(null);
  }

  function handleSymbolClick(btn: SymbolButton): void {
    if (wasJustHandledByPointer()) return;
    variantPicker = null;
    snippetMenuOpen = false;
    onInsertSymbol?.(btn.insert);
  }

  function handleRepeatKeyPointerDown(event: PointerEvent, action: () => void): void {
    clearLongPressTimer();
    stopRepeater();

    const pointerId = event.pointerId;
    tapTracker.begin(pointerId, event.clientX, event.clientY, currentScrollLeft());
    activeRepeatPointerId = pointerId;
    activeRepeater = createHoldRepeater({
      initialDelayMs: 380,
      fireOnDown: false,
      onFire: () => {
        if (!tapTracker.isActive(pointerId) || tapTracker.isMoved(pointerId)) {
          stopRepeater();
          return;
        }
        tapTracker.markConsumed(pointerId);
        action();
      },
    });
    activeRepeater.start();
  }

  function handleRepeatKeyPointerUp(event: PointerEvent, action: () => void): void {
    if (activeRepeatPointerId === event.pointerId) {
      stopRepeater();
    }
    const result = tapTracker.end(
      event.pointerId,
      event.clientX,
      event.clientY,
      currentScrollLeft(),
    );
    setPressedKey(null);
    if (result === 'tap') {
      markPointerHandled();
      action();
    } else {
      markPointerHandled();
    }
  }

  function handleRepeatKeyPointerCancel(event: PointerEvent): void {
    if (activeRepeatPointerId === event.pointerId) {
      stopRepeater();
    }
    tapTracker.cancel(event.pointerId);
    setPressedKey(null);
  }

  function handleRepeatKeyClick(action: () => void): void {
    if (wasJustHandledByPointer()) return;
    action();
  }

  function handleTrackpadPointerDown(event: PointerEvent): void {
    event.preventDefault();
    stopRepeater();
    clearLongPressTimer();
    const target = event.currentTarget as HTMLElement | null;
    try {
      target?.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic events that lack pointer capture state.
    }
    trackpad.begin(event.pointerId, event.clientX, event.clientY);
    trackpadActive = true;
  }

  function handleTrackpadPointerMove(event: PointerEvent): void {
    if (!trackpad.isActive()) return;
    event.preventDefault();
    const { dxSteps, dySteps } = trackpad.move(
      event.pointerId,
      event.clientX,
      event.clientY,
    );
    const hCount = Math.abs(dxSteps);
    for (let i = 0; i < hCount; i += 1) {
      onMoveCursor?.(dxSteps > 0 ? 'right' : 'left');
    }
    const vCount = Math.abs(dySteps);
    for (let i = 0; i < vCount; i += 1) {
      onMoveCursor?.(dySteps > 0 ? 'down' : 'up');
    }
  }

  function handleTrackpadPointerEnd(event: PointerEvent): void {
    const target = event.currentTarget as HTMLElement | null;
    try {
      target?.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore.
    }
    trackpad.end(event.pointerId);
    trackpadActive = false;
  }

  function handleSelectVariant(variant: SymbolVariant): void {
    variantPicker = null;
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

  function handleGlobalPointerRelease(): void {
    setPressedKey(null);
  }

  function handleGlobalKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && (snippetMenuOpen || variantPicker)) {
      snippetMenuOpen = false;
      variantPicker = null;
    }
  }

  onMount(() => {
    window.addEventListener('pointerdown', handleGlobalPointerDown, { passive: true });
    window.addEventListener('pointerup', handleGlobalPointerRelease, { passive: true });
    window.addEventListener('pointercancel', handleGlobalPointerRelease, { passive: true });
    window.addEventListener('keydown', handleGlobalKeyDown);

    return () => {
      window.removeEventListener('pointerdown', handleGlobalPointerDown);
      window.removeEventListener('pointerup', handleGlobalPointerRelease);
      window.removeEventListener('pointercancel', handleGlobalPointerRelease);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  });

  onDestroy(() => {
    clearLongPressTimer();
    stopRepeater();
    tapTracker.cancel();
    setPressedKey(null);
  });

  $effect(() => {
    if (!visible) {
      clearLongPressTimer();
      stopRepeater();
      snippetMenuOpen = false;
      variantPicker = null;
    }
  });
</script>

{#if barVisible}
  {#if visible && !showSelectionLayer && variantPicker}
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
    class:is-overlay-above-bottom={!keyboardOpen && !visible && selectionVisible}
    bind:this={barEl}
    role="toolbar"
    aria-label={$t('workspace.tabs.code')}
    data-testid="accessory-bar"
    style:bottom={keyboardOpen
      ? `${keyboardInset}px`
      : !visible && selectionVisible
        ? `${overlayBottomPx}px`
        : undefined}
  >
    {#if visible && !showSelectionLayer && snippetMenuOpen}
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

    <div class="accessory-row-stack">
      <div
        class="accessory-layer selection-layer"
        class:is-layer-active={showSelectionLayer}
        aria-hidden={!showSelectionLayer}
        role="toolbar"
        data-testid="selection-strip"
      >
        {#if visible}
          <button
            type="button"
            class="sel-icon-btn"
            tabindex={showSelectionLayer ? -1 : -1}
            aria-label={$t('accessory.showSymbols')}
            title={$t('accessory.showSymbols')}
            data-testid="selection-show-symbols"
            onmousedown={preventToolbarFocusLoss}
            onclick={() => {
              forceSymbolsOverSelection = true;
            }}
          >
            <Icon name="code" size={16} />
          </button>
        {/if}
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

      {#if visible}
        <div
          class="accessory-layer accessory-main-row"
          class:is-layer-active={!showSelectionLayer}
          aria-hidden={showSelectionLayer}
        >
          <div
            bind:this={stripEl}
            class="accessory-strip"
            role="group"
            aria-label={$t('settings.accessoryMode')}
            data-testid="accessory-symbol-strip"
            onpointerdown={handleStripPointerDown}
            onscroll={handleStripScroll}
          >
            <button
              type="button"
              class="key-btn icon-btn"
              tabindex="-1"
              aria-label={$t('accessory.undo')}
              title={$t('accessory.undo')}
              data-testid="accessory-undo"
              onmousedown={preventToolbarFocusLoss}
              onpointerdown={(e) => handleRepeatKeyPointerDown(e, () => onUndo?.())}
              onpointermove={handleSymbolPointerMove}
              onpointerup={(e) => handleRepeatKeyPointerUp(e, () => onUndo?.())}
              onpointercancel={handleRepeatKeyPointerCancel}
              onclick={() => handleRepeatKeyClick(() => onUndo?.())}
            >
              <Icon name="undo" size={16} />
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
              <Icon name="redo" size={16} />
            </button>

            <button
              type="button"
              class="key-btn icon-btn"
              tabindex="-1"
              aria-label={$t('accessory.backspace')}
              title={$t('accessory.backspace')}
              data-testid="accessory-backspace"
              onmousedown={preventToolbarFocusLoss}
              onpointerdown={(e) => handleRepeatKeyPointerDown(e, () => onBackspace?.())}
              onpointermove={handleSymbolPointerMove}
              onpointerup={(e) => handleRepeatKeyPointerUp(e, () => onBackspace?.())}
              onpointercancel={handleRepeatKeyPointerCancel}
              onclick={() => handleRepeatKeyClick(() => onBackspace?.())}
            >
              <Icon name="backspace" size={16} />
            </button>

            <button
              type="button"
              class="key-btn icon-btn cursor-trackpad-btn"
              class:is-trackpad-active={trackpadActive}
              tabindex="-1"
              aria-label={$t('accessory.trackpad')}
              title={$t('accessory.trackpad')}
              data-testid="accessory-cursor-trackpad"
              onmousedown={preventToolbarFocusLoss}
              onpointerdown={handleTrackpadPointerDown}
              onpointermove={handleTrackpadPointerMove}
              onpointerup={handleTrackpadPointerEnd}
              onpointercancel={handleTrackpadPointerEnd}
            >
              <Icon name="cursor-trackpad" size={16} />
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
                onpointerup={(e) => handleSymbolPointerUp(e, btn)}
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
              onpointerdown={(e) => handleRepeatKeyPointerDown(e, () => onMoveCursor?.('left'))}
              onpointermove={handleSymbolPointerMove}
              onpointerup={(e) => handleRepeatKeyPointerUp(e, () => onMoveCursor?.('left'))}
              onpointercancel={handleRepeatKeyPointerCancel}
              onclick={() => handleRepeatKeyClick(() => onMoveCursor?.('left'))}
            >
              <Icon name="arrow-left" size={16} />
            </button>

            <button
              type="button"
              class="key-btn icon-btn"
              tabindex="-1"
              aria-label={$t('accessory.arrowUp')}
              data-testid="accessory-up"
              onmousedown={preventToolbarFocusLoss}
              onpointerdown={(e) => handleRepeatKeyPointerDown(e, () => onMoveCursor?.('up'))}
              onpointermove={handleSymbolPointerMove}
              onpointerup={(e) => handleRepeatKeyPointerUp(e, () => onMoveCursor?.('up'))}
              onpointercancel={handleRepeatKeyPointerCancel}
              onclick={() => handleRepeatKeyClick(() => onMoveCursor?.('up'))}
            >
              <Icon name="arrow-up" size={16} />
            </button>

            <button
              type="button"
              class="key-btn icon-btn"
              tabindex="-1"
              aria-label={$t('accessory.arrowDown')}
              data-testid="accessory-down"
              onmousedown={preventToolbarFocusLoss}
              onpointerdown={(e) => handleRepeatKeyPointerDown(e, () => onMoveCursor?.('down'))}
              onpointermove={handleSymbolPointerMove}
              onpointerup={(e) => handleRepeatKeyPointerUp(e, () => onMoveCursor?.('down'))}
              onpointercancel={handleRepeatKeyPointerCancel}
              onclick={() => handleRepeatKeyClick(() => onMoveCursor?.('down'))}
            >
              <Icon name="arrow-down" size={16} />
            </button>

            <button
              type="button"
              class="key-btn icon-btn"
              tabindex="-1"
              aria-label={$t('accessory.arrowRight')}
              data-testid="accessory-right"
              onmousedown={preventToolbarFocusLoss}
              onpointerdown={(e) => handleRepeatKeyPointerDown(e, () => onMoveCursor?.('right'))}
              onpointermove={handleSymbolPointerMove}
              onpointerup={(e) => handleRepeatKeyPointerUp(e, () => onMoveCursor?.('right'))}
              onpointercancel={handleRepeatKeyPointerCancel}
              onclick={() => handleRepeatKeyClick(() => onMoveCursor?.('right'))}
            >
              <Icon name="arrow-right" size={16} />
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
              <Icon name="code" size={16} />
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
                <Icon name="arrow-right" size={14} />
              </button>
            {/if}
          </div>

          {#if onSwitchToPocketKeyboard || (keyboardOpen && onDismissKeyboard)}
            <div class="accessory-dismiss-pin">
              {#if onSwitchToPocketKeyboard}
                <button
                  type="button"
                  class="key-btn icon-btn dismiss-btn"
                  tabindex="-1"
                  aria-label={$t('keyboard.switchToPocket')}
                  title={$t('keyboard.switchToPocket')}
                  data-testid="accessory-switch-keyboard"
                  onmousedown={preventToolbarFocusLoss}
                  onclick={() => onSwitchToPocketKeyboard()}
                >
                  <Icon name="keyboard" size={18} />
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
                  <Icon name="keyboard-hide" size={18} />
                </button>
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .accessory-bar {
    position: relative;
    flex: 0 0 auto;
    z-index: 25;
    width: 100%;
    max-width: 100vw;
    height: calc(var(--touch-target) + var(--space-2));
    background-color: var(--bg-elevated);
    border-top: 1px solid var(--border-hairline);
    padding: var(--space-1) calc(var(--space-1) + env(safe-area-inset-right, 0px)) var(--space-1)
      calc(var(--space-1) + env(safe-area-inset-left, 0px));
    box-sizing: border-box;
  }

  .accessory-bar.is-docked-above-keyboard,
  .accessory-bar.is-overlay-above-bottom {
    position: fixed;
    left: 0;
    right: 0;
    z-index: 60;
    padding-bottom: var(--space-1);
  }

  .accessory-row-stack {
    position: relative;
    width: 100%;
    height: var(--touch-target);
    min-width: 0;
  }

  .accessory-layer {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    width: 100%;
    min-width: 0;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .accessory-layer.is-layer-active {
    opacity: 1;
    pointer-events: auto;
  }

  .selection-layer {
    flex-wrap: nowrap;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    touch-action: pan-x;
  }

  .selection-layer::-webkit-scrollbar {
    display: none;
  }

  .sel-icon-btn {
    flex: 0 0 auto;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    height: var(--touch-target);
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .sel-btn {
    flex: 0 0 auto;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    height: var(--touch-target);
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-pill);
    background-color: var(--accent-soft);
    color: var(--accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
    touch-action: pan-x;
  }

  .sel-btn:active {
    background-color: var(--accent);
    color: var(--accent-fg);
  }

  .accessory-main-row {
    gap: var(--space-1);
  }

  .accessory-strip {
    flex: 1 1 auto;
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    height: var(--touch-target);
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    touch-action: pan-x;
  }

  .accessory-strip::-webkit-scrollbar {
    display: none;
  }

  .accessory-dismiss-pin {
    flex: 0 0 auto;
    padding-left: var(--space-1);
    border-left: 1px solid var(--border-hairline);
    display: inline-flex;
    align-items: center;
  }

  .key-btn {
    position: relative;
    flex: 0 0 auto;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    height: var(--touch-target);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    white-space: nowrap;
    touch-action: pan-x;
  }

  /* Inside the scrollable strip, rely on JS-cancelled .is-pressed so horizontal scrolling never flashes keys */
  .accessory-strip .key-btn:active:not(:disabled) {
    transform: none;
    opacity: 1;
  }

  .key-btn:global(.is-pressed):not(:disabled) {
    background-color: var(--bg-control-hover);
    transform: scale(var(--press-scale));
    opacity: 0.88;
  }

  .cursor-trackpad-btn {
    min-width: 48px;
    touch-action: none;
  }

  .cursor-trackpad-btn.is-trackpad-active {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .key-btn.is-tab {
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    padding: 0 var(--space-3);
  }

  .icon-btn {
    padding: 0;
  }

  .variant-dot {
    position: absolute;
    top: var(--space-1);
    right: var(--space-1);
    width: 4px;
    height: 4px;
    border-radius: var(--radius-pill);
    background-color: var(--text-muted);
    opacity: 0.75;
    pointer-events: none;
  }

  .snippets-btn {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    padding: 0 var(--space-3);
    color: var(--text-primary);
  }

  .snippets-btn.is-open {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .next-btn {
    background-color: var(--accent);
    color: var(--accent-fg);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    padding: 0 var(--space-3);
  }

  .next-btn:global(.is-pressed):not(:disabled) {
    opacity: 0.88;
    background-color: var(--accent);
  }

  .dismiss-btn {
    background: transparent;
    color: var(--text-secondary);
  }

  .dismiss-btn:active:not(:disabled) {
    background-color: var(--bg-control);
  }

  .variant-picker {
    position: fixed;
    z-index: 80;
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1);
    max-width: calc(100vw - var(--space-4));
    overflow-x: auto;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-elevated);
  }

  .variant-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: var(--text-base);
    font-weight: var(--weight-semibold);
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
    right: calc(var(--space-2) + env(safe-area-inset-right, 0px));
    bottom: calc(100% + var(--space-2));
    z-index: 75;
    width: min(320px, calc(100vw - var(--space-4)));
    max-height: 50vh;
    overflow-y: auto;
    padding: var(--space-1);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-elevated);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .snippet-item {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    text-align: left;
  }

  @media (hover: hover) {
    .snippet-item:hover {
      background-color: var(--bg-control-hover);
    }
  }

  .snippet-item:active {
    background-color: var(--bg-control-hover);
  }

  .snippet-name {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .snippet-preview {
    font-size: var(--text-xs);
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

  @media (prefers-reduced-motion: reduce) {
    .accessory-layer {
      transition: none;
    }
  }
</style>
