<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { t } from '../../core/i18n';
  import {
    startVoiceDictation,
    type VoiceDictationHandle,
  } from '../../core/voice/speech';
  import Icon from '../common/Icon.svelte';
  import { createHoldRepeater, type HoldRepeater } from '../common/hold-repeat';
  import { TrackpadDragTracker } from '../accessory-bar/gestures';
  import type { CompletionChip } from '../editor/completions';
  import {
    DIGITS_ROW,
    SYMBOLS_PAGE_ROWS,
    getKeyboardSymbolsForLang,
    getLayoutShortLabel,
    getLetterRowsForLayout,
    nextShiftState,
    resolveKeyChar,
    type KeySpec,
    type KeyboardLayoutId,
    type ShiftState,
  } from './layouts';

  interface Props {
    open: boolean;
    lang: string;
    layout?: KeyboardLayoutId;
    completions?: CompletionChip[];
    onInsertText: (text: string) => void;
    onReplaceLastChar: (text: string) => void;
    onBackspace: () => void;
    onBackspaceWord: () => void;
    onMoveCursor: (dir: 'left' | 'right' | 'up' | 'down') => void;
    onEnter: () => void;
    onTab: () => void;
    onApplyCompletion: (chip: CompletionChip) => void;
    onCycleLayout?: () => void;
    onSwitchToSystem: () => void;
    onVoiceFallbackToSystem?: () => void;
    onDismiss: () => void;
    onHeightChange?: (height: number) => void;
  }

  let {
    open,
    lang,
    layout = 'en',
    completions = [],
    onInsertText,
    onReplaceLastChar,
    onBackspace,
    onBackspaceWord,
    onMoveCursor,
    onEnter,
    onTab,
    onApplyCompletion,
    onCycleLayout,
    onSwitchToSystem,
    onVoiceFallbackToSystem,
    onDismiss,
    onHeightChange,
  }: Props = $props();

  const LONG_PRESS_MS = 400;
  const SWIPE_DOWN_MIN_DY = 22;

  interface PointerRecord {
    pointerId: number;
    key: KeySpec;
    el: HTMLElement;
    startX: number;
    startY: number;
    typeSeq: number;
    isLetter: boolean;
    swiped: boolean;
    variantsShown: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  }

  interface VariantPopupState {
    items: string[];
    x: number;
    y: number;
    replaceLast: boolean;
  }

  let kbEl: HTMLElement | null = $state(null);
  let popEl: HTMLDivElement | null = $state(null);
  let page = $state<'letters' | 'symbols'>('letters');
  let shift = $state<ShiftState>('off');
  let lastShiftTapMs = 0;
  let typeSeq = 0;
  let variantPopup = $state<VariantPopupState | null>(null);
  let spaceDragging = $state(false);
  let resizeObserver: ResizeObserver | null = null;

  const activePointers = new Map<number, PointerRecord>();
  const spaceTrackpad = new TrackpadDragTracker();

  let repeatTimer: HoldRepeater | null = null;
  let repeatPointerId: number | null = null;
  let repeatKind = $state<'backspace' | 'left' | 'right' | 'up' | 'down' | null>(null);
  let voiceListening = $state(false);
  let voiceHandle: VoiceDictationHandle | null = null;

  const langSymbols = $derived(getKeyboardSymbolsForLang(lang));
  const mainRows = $derived(
    page === 'letters' ? getLetterRowsForLayout(layout) : SYMBOLS_PAGE_ROWS,
  );
  const layoutLabel = $derived(getLayoutShortLabel(layout));

  function stopVoice(): void {
    if (voiceHandle) {
      const h = voiceHandle;
      voiceHandle = null;
      h.stop();
    }
    voiceListening = false;
  }

  function handleMicPointerDown(event: PointerEvent): void {
    event.preventDefault();
    variantPopup = null;
    if (voiceListening) {
      stopVoice();
      return;
    }
    voiceHandle = startVoiceDictation({
      lang: layout,
      silenceTimeoutMs: 3000,
      onText(text) {
        onInsertText(text);
        typeSeq += 1;
      },
      onListeningChange(listening) {
        voiceListening = listening;
        if (!listening) voiceHandle = null;
      },
      onFallback() {
        voiceHandle = null;
        voiceListening = false;
        onVoiceFallbackToSystem?.();
      },
    });
  }

  function stopRepeat(): void {
    if (repeatTimer) {
      repeatTimer.stop();
      repeatTimer = null;
    }
    repeatPointerId = null;
    repeatKind = null;
  }

  function showPop(el: HTMLElement, text: string): void {
    if (!popEl || !kbEl) return;
    const kbRect = kbEl.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const x = Math.round(rect.left - kbRect.left + rect.width / 2);
    const y = Math.round(rect.top - kbRect.top - 4);
    popEl.textContent = text;
    popEl.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%)`;
    popEl.classList.add('is-visible');
  }

  function hidePop(): void {
    if (popEl) {
      popEl.classList.remove('is-visible');
    }
  }

  function clearPointerRecord(pointerId: number): PointerRecord | undefined {
    const rec = activePointers.get(pointerId);
    if (!rec) return undefined;
    if (rec.timer !== null) {
      clearTimeout(rec.timer);
      rec.timer = null;
    }
    rec.el.classList.remove('is-kb-pressed');
    activePointers.delete(pointerId);
    if (activePointers.size === 0) {
      hidePop();
    }
    return rec;
  }

  function commitKeyDown(key: KeySpec, isLetter: boolean): { text: string; seq: number } {
    const text = isLetter ? resolveKeyChar(key.label, shift) : key.label;
    onInsertText(text);
    typeSeq += 1;
    if (isLetter && shift === 'once') {
      shift = 'off';
    }
    return { text, seq: typeSeq };
  }

  function handleKeyPointerDown(event: PointerEvent, key: KeySpec, isLetter: boolean): void {
    event.preventDefault();
    variantPopup = null;

    const hitEl = event.currentTarget as HTMLElement;
    hitEl.classList.add('is-kb-pressed');

    const { text, seq } = commitKeyDown(key, isLetter);
    showPop(hitEl, text);

    const rec: PointerRecord = {
      pointerId: event.pointerId,
      key,
      el: hitEl,
      startX: event.clientX,
      startY: event.clientY,
      typeSeq: seq,
      isLetter,
      swiped: false,
      variantsShown: false,
      timer: null,
    };

    if (key.variants && key.variants.length > 0 && kbEl) {
      rec.timer = setTimeout(() => {
        rec.timer = null;
        if (!activePointers.has(rec.pointerId) || rec.swiped || !kbEl) return;
        rec.variantsShown = true;
        const kbRect = kbEl.getBoundingClientRect();
        const rect = rec.el.getBoundingClientRect();
        const rawX = rect.left - kbRect.left + rect.width / 2;
        const clampedX = Math.max(56, Math.min(rawX, Math.max(56, kbRect.width - 56)));
        variantPopup = {
          items: key.variants!,
          x: Math.round(clampedX),
          y: Math.round(rect.top - kbRect.top - 6),
          replaceLast: rec.typeSeq === typeSeq,
        };
        hidePop();
      }, LONG_PRESS_MS);
    }

    activePointers.set(event.pointerId, rec);
  }

  function handleKeyPointerMove(event: PointerEvent): void {
    const rec = activePointers.get(event.pointerId);
    if (!rec || rec.swiped || rec.variantsShown) return;

    const dx = event.clientX - rec.startX;
    const dy = event.clientY - rec.startY;
    if (
      rec.key.secondary &&
      dy >= SWIPE_DOWN_MIN_DY &&
      dy > Math.abs(dx) * 1.15
    ) {
      rec.swiped = true;
      if (rec.timer !== null) {
        clearTimeout(rec.timer);
        rec.timer = null;
      }
      if (rec.typeSeq === typeSeq) {
        onReplaceLastChar(rec.key.secondary);
      } else {
        onInsertText(rec.key.secondary);
      }
      showPop(rec.el, rec.key.secondary);
    }
  }

  function handleKeyPointerEnd(event: PointerEvent): void {
    clearPointerRecord(event.pointerId);
  }

  function selectVariant(item: string): void {
    const shouldReplace = variantPopup?.replaceLast ?? false;
    variantPopup = null;
    if (shouldReplace) {
      onReplaceLastChar(item);
    } else {
      onInsertText(item);
    }
  }

  function handleShiftPointerDown(event: PointerEvent): void {
    event.preventDefault();
    variantPopup = null;
    const el = event.currentTarget as HTMLElement;
    el.classList.add('is-kb-pressed');
    const result = nextShiftState(shift, Date.now(), lastShiftTapMs);
    shift = result.state;
    lastShiftTapMs = result.lastTapMs;
  }

  function handleActionPointerEnd(event: PointerEvent): void {
    (event.currentTarget as HTMLElement).classList.remove('is-kb-pressed');
  }

  function handleRepeatActionDown(
    event: PointerEvent,
    kind: 'backspace' | 'left' | 'right' | 'up' | 'down',
  ): void {
    event.preventDefault();
    variantPopup = null;
    stopRepeat();
    const el = event.currentTarget as HTMLElement;
    el.classList.add('is-kb-pressed');
    repeatPointerId = event.pointerId;
    repeatKind = kind;
    try {
      el.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic events.
    }

    let firedCount = 0;
    repeatTimer = createHoldRepeater({
      initialDelayMs: kind === 'backspace' ? 360 : 320,
      fireOnDown: true,
      onFire: () => {
        if (kind === 'backspace') {
          if (firedCount >= 10) {
            onBackspaceWord();
          } else {
            onBackspace();
          }
        } else {
          onMoveCursor(kind);
        }
        firedCount += 1;
      },
    });
    repeatTimer.start();
  }

  function handleRepeatActionEnd(event: PointerEvent): void {
    const el = event.currentTarget as HTMLElement;
    el.classList.remove('is-kb-pressed');
    if (repeatPointerId === event.pointerId) {
      try {
        el.releasePointerCapture?.(event.pointerId);
      } catch {
        // Ignore.
      }
      stopRepeat();
    }
  }

  function handleSpacePointerDown(event: PointerEvent): void {
    event.preventDefault();
    variantPopup = null;
    const el = event.currentTarget as HTMLElement;
    el.classList.add('is-kb-pressed');
    try {
      el.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore.
    }
    spaceTrackpad.begin(event.pointerId, event.clientX, event.clientY);
    spaceDragging = false;
  }

  function handleSpacePointerMove(event: PointerEvent): void {
    if (!spaceTrackpad.isActive()) return;
    const { dxSteps, dySteps } = spaceTrackpad.move(
      event.pointerId,
      event.clientX,
      event.clientY,
    );
    if (dxSteps !== 0 || dySteps !== 0) {
      spaceDragging = true;
    }
    for (let i = 0; i < Math.abs(dxSteps); i += 1) {
      onMoveCursor(dxSteps > 0 ? 'right' : 'left');
    }
    for (let i = 0; i < Math.abs(dySteps); i += 1) {
      onMoveCursor(dySteps > 0 ? 'down' : 'up');
    }
  }

  function handleSpacePointerUp(event: PointerEvent): void {
    const el = event.currentTarget as HTMLElement;
    el.classList.remove('is-kb-pressed');
    try {
      el.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore.
    }
    const wasDragging = spaceDragging;
    spaceTrackpad.end(event.pointerId);
    spaceDragging = false;
    if (!wasDragging) {
      onInsertText(' ');
      typeSeq += 1;
    }
  }

  function handleSpacePointerCancel(event: PointerEvent): void {
    const el = event.currentTarget as HTMLElement;
    el.classList.remove('is-kb-pressed');
    spaceTrackpad.end(event.pointerId);
    spaceDragging = false;
  }

  function preventFocusLoss(event: MouseEvent): void {
    event.preventDefault();
  }

  function reportHeight(): void {
    if (!open || !kbEl) {
      onHeightChange?.(0);
      return;
    }
    const h = Math.round(kbEl.getBoundingClientRect().height);
    onHeightChange?.(h);
  }

  $effect(() => {
    void open;
    if (typeof window === 'undefined') return;
    if (!open) {
      variantPopup = null;
      stopRepeat();
      stopVoice();
      for (const id of [...activePointers.keys()]) {
        clearPointerRecord(id);
      }
      onHeightChange?.(0);
      return;
    }
    const raf = window.requestAnimationFrame(() => reportHeight());
    return () => window.cancelAnimationFrame(raf);
  });

  onMount(() => {
    if (typeof ResizeObserver !== 'undefined' && kbEl) {
      resizeObserver = new ResizeObserver(() => reportHeight());
      resizeObserver.observe(kbEl);
    }
    return () => {
      resizeObserver?.disconnect();
      resizeObserver = null;
    };
  });

  onDestroy(() => {
    stopRepeat();
    stopVoice();
    for (const id of [...activePointers.keys()]) {
      clearPointerRecord(id);
    }
    resizeObserver?.disconnect();
    resizeObserver = null;
    onHeightChange?.(0);
  });
</script>

<div
  bind:this={kbEl}
  class="pocket-kb"
  class:is-open={open}
  role="group"
  aria-label={$t('settings.keyboardMode.pocket')}
  aria-hidden={!open}
  data-testid="pocket-keyboard"
  data-page={page}
  data-shift={shift}
  data-repeat={repeatKind ?? ''}
>
  <div class="kb-pop mono" bind:this={popEl} aria-hidden="true"></div>

  {#if variantPopup}
    <div
      class="kb-variants"
      role="menu"
      data-testid="kb-variant-popup"
      style:transform={`translate3d(${variantPopup.x}px, ${variantPopup.y}px, 0) translate(-50%, -100%)`}
    >
      {#each variantPopup.items as item (item)}
        <button
          type="button"
          class="kb-variant-btn mono"
          role="menuitem"
          tabindex="-1"
          onmousedown={preventFocusLoss}
          onpointerdown={(e) => {
            e.preventDefault();
            selectVariant(item);
          }}
        >
          {item}
        </button>
      {/each}
    </div>
  {/if}

  <!-- Fixed 40px top row: completions + always-visible arrows + dismiss -->
  <div class="kb-top-row">
    <div class="kb-completions" data-testid="kb-completions">
      {#each completions as chip (chip.label)}
        <button
          type="button"
          class="kb-chip mono"
          tabindex="-1"
          data-testid={`kb-chip-${chip.label}`}
          onmousedown={preventFocusLoss}
          onpointerdown={(e) => {
            e.preventDefault();
            onApplyCompletion(chip);
          }}
        >
          {chip.label}
        </button>
      {/each}
    </div>

    <div class="kb-arrows">
      <button
        type="button"
        class="kb-top-btn"
        tabindex="-1"
        aria-label={$t('accessory.arrowLeft')}
        data-testid="kb-arrow-left"
        onmousedown={preventFocusLoss}
        onpointerdown={(e) => handleRepeatActionDown(e, 'left')}
        onpointerup={handleRepeatActionEnd}
        onpointercancel={handleRepeatActionEnd}
      >
        <Icon name="arrow-left" size={16} />
      </button>
      <button
        type="button"
        class="kb-top-btn"
        tabindex="-1"
        aria-label={$t('accessory.arrowUp')}
        data-testid="kb-arrow-up"
        onmousedown={preventFocusLoss}
        onpointerdown={(e) => handleRepeatActionDown(e, 'up')}
        onpointerup={handleRepeatActionEnd}
        onpointercancel={handleRepeatActionEnd}
      >
        <Icon name="arrow-up" size={16} />
      </button>
      <button
        type="button"
        class="kb-top-btn"
        tabindex="-1"
        aria-label={$t('accessory.arrowDown')}
        data-testid="kb-arrow-down"
        onmousedown={preventFocusLoss}
        onpointerdown={(e) => handleRepeatActionDown(e, 'down')}
        onpointerup={handleRepeatActionEnd}
        onpointercancel={handleRepeatActionEnd}
      >
        <Icon name="arrow-down" size={16} />
      </button>
      <button
        type="button"
        class="kb-top-btn"
        tabindex="-1"
        aria-label={$t('accessory.arrowRight')}
        data-testid="kb-arrow-right"
        onmousedown={preventFocusLoss}
        onpointerdown={(e) => handleRepeatActionDown(e, 'right')}
        onpointerup={handleRepeatActionEnd}
        onpointercancel={handleRepeatActionEnd}
      >
        <Icon name="arrow-right" size={16} />
      </button>
      <button
        type="button"
        class="kb-top-btn"
        tabindex="-1"
        aria-label={$t('accessory.dismissKeyboard')}
        data-testid="kb-dismiss"
        onmousedown={preventFocusLoss}
        onpointerdown={(e) => {
          e.preventDefault();
          onDismiss();
        }}
      >
        <Icon name="keyboard-hide" size={16} />
      </button>
    </div>
  </div>

  <!-- Language symbols row -->
  <div class="kb-row kb-row-compact" data-testid="kb-row-symbols">
    {#each langSymbols as key (key.id)}
      <button
        type="button"
        class="kb-hit"
        tabindex="-1"
        aria-label={key.label}
        data-kb-key={key.label}
        onmousedown={preventFocusLoss}
        onpointerdown={(e) => handleKeyPointerDown(e, key, false)}
        onpointermove={handleKeyPointerMove}
        onpointerup={handleKeyPointerEnd}
        onpointercancel={handleKeyPointerEnd}
      >
        <span class="kb-cap kb-cap-sym mono">{key.label}</span>
      </button>
    {/each}
  </div>

  <!-- Digits row -->
  <div class="kb-row kb-row-compact" data-testid="kb-row-digits">
    {#each DIGITS_ROW as key (key.id)}
      <button
        type="button"
        class="kb-hit"
        tabindex="-1"
        aria-label={key.label}
        data-kb-key={key.label}
        onmousedown={preventFocusLoss}
        onpointerdown={(e) => handleKeyPointerDown(e, key, false)}
        onpointermove={handleKeyPointerMove}
        onpointerup={handleKeyPointerEnd}
        onpointercancel={handleKeyPointerEnd}
      >
        <span class="kb-cap kb-cap-sym mono">{key.label}</span>
      </button>
    {/each}
  </div>

  <!-- Main QWERTY / Symbols rows -->
  {#each mainRows as row, rowIndex (rowIndex)}
    <div
      class="kb-row kb-row-main"
      class:is-row-middle={rowIndex === 1 && row.length === 9}
      class:is-dense={row.length >= 11 || (rowIndex === 2 && row.length >= 9)}
      data-testid={`kb-row-${rowIndex}`}
    >
      {#if rowIndex === 2}
        <button
          type="button"
          class="kb-hit kb-hit-mod"
          tabindex="-1"
          aria-label={$t('keyboard.shift')}
          data-testid="kb-shift"
          onmousedown={preventFocusLoss}
          onpointerdown={handleShiftPointerDown}
          onpointerup={handleActionPointerEnd}
          onpointercancel={handleActionPointerEnd}
        >
          <span class="kb-cap kb-cap-mod" class:is-active={shift !== 'off'}>
            <Icon name={shift === 'caps' ? 'shift-caps' : 'shift'} size={18} />
          </span>
        </button>
      {/if}

      {#each row as key (key.id)}
        {@const display =
          page === 'letters' ? resolveKeyChar(key.label, shift) : key.label}
        <button
          type="button"
          class="kb-hit"
          tabindex="-1"
          aria-label={display}
          data-kb-key={key.label}
          onmousedown={preventFocusLoss}
          onpointerdown={(e) =>
            handleKeyPointerDown(e, key, page === 'letters')}
          onpointermove={handleKeyPointerMove}
          onpointerup={handleKeyPointerEnd}
          onpointercancel={handleKeyPointerEnd}
        >
          <span class="kb-cap">
            {#if key.secondary}
              <span class="kb-sec mono" aria-hidden="true">{key.secondary}</span>
            {/if}
            <span class="kb-pri" class:mono={page === 'symbols'}>{display}</span>
          </span>
        </button>
      {/each}

      {#if rowIndex === 2}
        <button
          type="button"
          class="kb-hit kb-hit-mod"
          tabindex="-1"
          aria-label={$t('accessory.backspace')}
          data-testid="kb-backspace"
          onmousedown={preventFocusLoss}
          onpointerdown={(e) => handleRepeatActionDown(e, 'backspace')}
          onpointerup={handleRepeatActionEnd}
          onpointercancel={handleRepeatActionEnd}
        >
          <span class="kb-cap kb-cap-mod">
            <Icon name="backspace" size={18} />
          </span>
        </button>
      {/if}
    </div>
  {/each}

  <!-- Bottom row -->
  <div class="kb-row kb-row-bottom">
    <button
      type="button"
      class="kb-hit kb-hit-page"
      tabindex="-1"
      aria-label={page === 'letters' ? $t('keyboard.symbols') : $t('keyboard.letters')}
      data-testid="kb-page-toggle"
      onmousedown={preventFocusLoss}
      onpointerdown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).classList.add('is-kb-pressed');
        variantPopup = null;
        page = page === 'letters' ? 'symbols' : 'letters';
      }}
      onpointerup={handleActionPointerEnd}
      onpointercancel={handleActionPointerEnd}
    >
      <span class="kb-cap kb-cap-mod kb-cap-text">
        {page === 'letters' ? '#+=' : 'ABC'}
      </span>
    </button>

    <button
      type="button"
      class="kb-hit kb-hit-icon"
      tabindex="-1"
      aria-label={$t('keyboard.language')}
      data-testid="kb-lang"
      onmousedown={preventFocusLoss}
      onpointerdown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).classList.add('is-kb-pressed');
        onCycleLayout?.();
      }}
      onpointerup={handleActionPointerEnd}
      onpointercancel={handleActionPointerEnd}
    >
      <span class="kb-cap kb-cap-mod">
        <Icon name="globe" size={17} />
      </span>
    </button>

    <button
      type="button"
      class="kb-hit kb-hit-icon"
      tabindex="-1"
      aria-label={voiceListening ? $t('voice.listening') : $t('voice.micAriaLabel')}
      aria-pressed={voiceListening}
      data-testid="kb-mic"
      onmousedown={preventFocusLoss}
      onpointerdown={handleMicPointerDown}
    >
      <span class="kb-cap kb-cap-mod" class:is-active={voiceListening}>
        <Icon name="mic" size={17} />
      </span>
    </button>

    <button
      type="button"
      class="kb-hit kb-hit-space"
      tabindex="-1"
      aria-label={$t('keyboard.space')}
      data-testid="kb-space"
      onmousedown={preventFocusLoss}
      onpointerdown={handleSpacePointerDown}
      onpointermove={handleSpacePointerMove}
      onpointerup={handleSpacePointerUp}
      onpointercancel={handleSpacePointerCancel}
    >
      <span class="kb-cap kb-cap-space" class:is-active={spaceDragging}>
        {layoutLabel}
      </span>
    </button>

    <button
      type="button"
      class="kb-hit kb-hit-icon"
      tabindex="-1"
      aria-label={$t('accessory.tab')}
      data-testid="kb-tab"
      onmousedown={preventFocusLoss}
      onpointerdown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).classList.add('is-kb-pressed');
        onTab();
      }}
      onpointerup={handleActionPointerEnd}
      onpointercancel={handleActionPointerEnd}
    >
      <span class="kb-cap kb-cap-mod">
        <Icon name="tab" size={16} />
      </span>
    </button>

    <button
      type="button"
      class="kb-hit kb-hit-enter"
      tabindex="-1"
      aria-label={$t('keyboard.enter')}
      data-testid="kb-enter"
      onmousedown={preventFocusLoss}
      onpointerdown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).classList.add('is-kb-pressed');
        onEnter();
      }}
      onpointerup={handleActionPointerEnd}
      onpointercancel={handleActionPointerEnd}
    >
      <span class="kb-cap kb-cap-enter">
        <Icon name="enter" size={17} />
      </span>
    </button>

    <button
      type="button"
      class="kb-hit kb-hit-icon"
      tabindex="-1"
      aria-label={$t('keyboard.switchToSystem')}
      data-testid="kb-switch-system"
      onmousedown={preventFocusLoss}
      onpointerdown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).classList.add('is-kb-pressed');
        onSwitchToSystem();
      }}
      onpointerup={handleActionPointerEnd}
      onpointercancel={handleActionPointerEnd}
    >
      <span class="kb-cap kb-cap-mod">
        <Icon name="keyboard" size={17} />
      </span>
    </button>
  </div>
</div>

<style>
  .pocket-kb {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 65;
    display: flex;
    flex-direction: column;
    padding: 0 calc(2px + env(safe-area-inset-right, 0px))
      calc(var(--space-1) + env(safe-area-inset-bottom, 0px))
      calc(2px + env(safe-area-inset-left, 0px));
    background-color: var(--bg-elevated);
    border-top: 1px solid var(--border-hairline);
    box-shadow: var(--surface-edge), var(--shadow-card);
    box-sizing: border-box;
    transform: translate3d(0, 100%, 0);
    opacity: 0;
    pointer-events: none;
    transition:
      transform 240ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 180ms var(--ease-out);
    touch-action: manipulation;
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
  }

  .pocket-kb.is-open {
    transform: translate3d(0, 0, 0);
    opacity: 1;
    pointer-events: auto;
  }

  .kb-pop {
    position: absolute;
    left: 0;
    top: 0;
    z-index: 5;
    min-width: 44px;
    height: 46px;
    padding: 0 var(--space-2);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control-hover);
    border: 1px solid var(--border-strong);
    color: var(--text-primary);
    box-shadow: var(--shadow-elevated);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: var(--text-xl);
    font-weight: var(--weight-semibold);
    opacity: 0;
    pointer-events: none;
  }

  .kb-pop:global(.is-visible) {
    opacity: 1;
  }

  .kb-variants {
    position: absolute;
    left: 0;
    top: 0;
    z-index: 10;
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-elevated);
    max-width: calc(100vw - var(--space-4));
    overflow-x: auto;
  }

  .kb-variant-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: var(--text-base);
    font-weight: var(--weight-semibold);
  }

  .kb-top-row {
    height: 40px;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 2px;
    border-bottom: 1px solid var(--border-hairline);
    min-width: 0;
  }

  .kb-completions {
    flex: 1 1 auto;
    min-width: 0;
    height: 40px;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    overflow-x: auto;
    scrollbar-width: none;
  }

  .kb-completions::-webkit-scrollbar {
    display: none;
  }

  .kb-chip {
    flex: 0 0 auto;
    height: 30px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-xs);
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }

  .kb-arrows {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    height: 40px;
  }

  .kb-top-btn {
    width: 34px;
    height: 38px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-xs);
    background: transparent;
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
  }

  .kb-top-btn:global(.is-kb-pressed) {
    background-color: var(--bg-control);
    color: var(--text-primary);
  }

  .kb-row {
    display: flex;
    align-items: stretch;
    width: 100%;
    box-sizing: border-box;
  }

  .kb-row-compact {
    height: 34px;
  }

  .kb-row-main {
    height: 44px;
  }

  .kb-row-main.is-row-middle {
    padding: 0 5%;
  }

  .kb-row-bottom {
    height: 44px;
  }

  .kb-hit {
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    padding: 2px;
    border: 0;
    background: transparent;
    display: flex;
    align-items: stretch;
    justify-content: stretch;
    touch-action: none;
  }

  .kb-hit-mod {
    flex: 1.45 1 0;
  }

  .kb-hit-page {
    flex: 1.35 1 0;
  }

  .kb-hit-icon {
    flex: 1 1 0;
  }

  .kb-hit-space {
    flex: 2.9 1 0;
  }

  .kb-hit-enter {
    flex: 1.45 1 0;
  }

  .kb-cap {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: var(--radius-xs);
    background-color: var(--bg-control);
    color: var(--text-primary);
    box-shadow: var(--shadow-card);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    transform-origin: center bottom;
  }

  .kb-cap-sym {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .kb-cap-mod {
    background-color: var(--bg-surface-secondary);
    color: var(--text-secondary);
  }

  .kb-cap-mod.is-active {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .kb-cap-text {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
  }

  .kb-cap-space {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-muted);
    letter-spacing: 0.04em;
  }

  .kb-cap-space.is-active {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .kb-cap-enter {
    background-color: var(--primary-btn-bg);
    color: var(--primary-btn-fg);
  }

  .kb-hit:global(.is-kb-pressed) .kb-cap {
    background-color: var(--bg-control-hover);
    transform: scale(0.95);
  }

  .kb-hit:global(.is-kb-pressed) .kb-cap-enter {
    background-color: var(--primary-btn-bg);
    opacity: 0.88;
  }

  .kb-sec {
    position: absolute;
    top: 2px;
    right: 3px;
    font-size: var(--text-xs);
    line-height: 1;
    color: var(--text-muted);
    transform: scale(0.75);
    transform-origin: top right;
  }

  .kb-pri {
    font-size: var(--text-lg);
    font-weight: var(--weight-regular);
    line-height: 1;
  }

  .kb-pri.mono {
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
  }

  .kb-row-main.is-dense .kb-pri {
    font-size: var(--text-base);
  }

  .kb-row-main.is-dense .kb-hit-mod {
    flex: 1.15 1 0;
  }

  @media (prefers-reduced-motion: reduce) {
    .pocket-kb {
      transition: none;
    }
  }
</style>
