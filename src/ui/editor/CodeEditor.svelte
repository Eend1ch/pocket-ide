<script lang="ts">
  import {
    autocompletion,
    clearSnippet,
    closeBrackets,
    closeBracketsKeymap,
    deleteBracketPair,
    hasNextSnippetField,
    nextSnippetField,
    prevSnippetField,
    snippetKeymap,
  } from '@codemirror/autocomplete';
  import {
    copyLineDown,
    cursorCharLeft,
    cursorCharRight,
    cursorLineDown,
    cursorLineUp,
    defaultKeymap,
    deleteCharBackward,
    history,
    historyKeymap,
    indentLess,
    indentMore,
    indentWithTab,
    moveLineDown,
    moveLineUp,
    redo,
    toggleComment,
    undo,
  } from '@codemirror/commands';
  import {
    bracketMatching,
    foldGutter,
    foldKeymap,
    indentOnInput,
    indentUnit,
  } from '@codemirror/language';
  import {
    highlightSelectionMatches,
    openSearchPanel,
    search,
    searchKeymap,
  } from '@codemirror/search';
  import {
    Annotation,
    Compartment,
    EditorSelection,
    EditorState,
    Prec,
    Transaction,
  } from '@codemirror/state';
  import {
    EditorView,
    drawSelection,
    highlightActiveLine,
    highlightActiveLineGutter,
    highlightSpecialChars,
    keymap,
    lineNumbers,
  } from '@codemirror/view';
  import { onDestroy, onMount } from 'svelte';
  import { t } from '../../core/i18n';
  import { detectEditorLang, loadLanguageExtension } from './languages';
  import {
    applyAccessoryInsert,
    computeSmartEnterIndent,
    isTouchCoarsePointer,
    normalizeSmartPunctuation,
  } from './mobile-input';
  import { createTouchSelectionGate } from './selection-settle';
  import { applySnippet, type SnippetKind } from './snippets';
  import { createQuietSearchPanel } from './search-panel';
  import {
    DEFAULT_FONT_SIZE,
    clampFontSize,
    createEditorTheme,
    type EditorThemeMode,
  } from './theme';

  interface Props {
    value: string;
    filePath: string;
    fontSize?: number;
    theme?: EditorThemeMode;
    readOnly?: boolean;
    isBinary?: boolean;
    onChange?: (nextValue: string) => void;
    onDirty?: () => void;
    onHasSelectionChange?: (hasSelection: boolean) => void;
    onSettledHasSelectionChange?: (hasSelection: boolean) => void;
    onTouchInteractionChange?: (active: boolean) => void;
    onSave?: () => void;
    onRun?: () => void;
    onQuickOpen?: () => void;
    onFontSizeChange?: (nextSize: number) => void;
    onSnippetActiveChange?: (active: boolean) => void;
    onHardwareKeyboardDetected?: (detected: boolean) => void;
    onSelectionChange?: (selection: { from: number; to: number; text: string }) => void;
    onFocusChange?: (focused: boolean) => void;
  }

  let {
    value,
    filePath,
    fontSize = DEFAULT_FONT_SIZE,
    theme = 'dark',
    readOnly = false,
    isBinary = false,
    onChange,
    onDirty,
    onHasSelectionChange,
    onSettledHasSelectionChange,
    onTouchInteractionChange,
    onSave,
    onRun,
    onQuickOpen,
    onFontSizeChange,
    onSnippetActiveChange,
    onHardwareKeyboardDetected,
    onSelectionChange,
    onFocusChange,
  }: Props = $props();

  const externalSyncAnnotation = Annotation.define<boolean>();

  let containerEl: HTMLDivElement | null = $state(null);
  let hostEl: HTMLDivElement | null = $state(null);
  let view: EditorView | null = null;

  let pinchFontSizeOverride = $state<number | null>(null);
  const activeFontSize = $derived(
    pinchFontSizeOverride !== null ? pinchFontSizeOverride : clampFontSize(fontSize),
  );
  let showFontHud = $state(false);
  let hudTimer: ReturnType<typeof setTimeout> | null = null;

  let lastFilePath = '';
  let languageLoadToken = 0;
  let lastSnippetActive = false;
  let lastHasSelection = false;
  let lastHardwareKeyboard: boolean | null = null;

  let pinchStartDistance: number | null = null;
  let pinchStartFontSize = DEFAULT_FONT_SIZE;
  let pinchMoveActive = false;

  const themeCompartment = new Compartment();
  const languageCompartment = new Compartment();
  const readOnlyCompartment = new Compartment();
  const historyCompartment = new Compartment();
  const phrasesCompartment = new Compartment();
  const selectionDecorationsCompartment = new Compartment();
  const activeSelectionDecorations = [
    highlightActiveLineGutter(),
    bracketMatching(),
    highlightActiveLine(),
    highlightSelectionMatches(),
  ];

  const isBinaryContent = $derived(isBinary || value.includes('\0'));

  function formatByteLength(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function getTouchDistance(t0: Touch, t1: Touch): number {
    return Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
  }

  function reportHardwareKeyboard(detected: boolean): void {
    if (lastHardwareKeyboard === detected) {
      return;
    }
    lastHardwareKeyboard = detected;
    onHardwareKeyboardDetected?.(detected);
  }

  function reportSnippetActive(active: boolean): void {
    if (lastSnippetActive === active) {
      return;
    }
    lastSnippetActive = active;
    onSnippetActiveChange?.(active);
  }

  function getIndentExtensionForPath(path: string) {
    const lang = detectEditorLang(path);
    return indentUnit.of(lang === 'python' ? '    ' : '  ');
  }

  function getPhrasesObject(findPlaceholder: string | undefined): Record<string, string> {
    return findPlaceholder ? { Find: findPlaceholder } : {};
  }

  function showFontSizeIndicator(): void {
    showFontHud = true;
    if (hudTimer !== null) {
      clearTimeout(hudTimer);
    }
    hudTimer = setTimeout(() => {
      showFontHud = false;
      hudTimer = null;
    }, 1000);
  }

  function handlePinchMove(event: TouchEvent): void {
    if (pinchStartDistance === null || event.touches.length !== 2) {
      return;
    }
    const t0 = event.touches[0];
    const t1 = event.touches[1];
    if (!t0 || !t1) {
      return;
    }

    if (event.cancelable) {
      event.preventDefault();
    }

    const currentDistance = getTouchDistance(t0, t1);
    if (pinchStartDistance <= 0) {
      return;
    }

    const scale = currentDistance / pinchStartDistance;
    const nextSize = clampFontSize(pinchStartFontSize * scale);
    if (nextSize !== activeFontSize) {
      pinchFontSizeOverride = nextSize;
      onFontSizeChange?.(nextSize);
      showFontSizeIndicator();
    }
  }

  function attachPinchMove(): void {
    if (!containerEl || pinchMoveActive) {
      return;
    }
    containerEl.addEventListener('touchmove', handlePinchMove, { passive: false });
    pinchMoveActive = true;
  }

  function detachPinchMove(): void {
    if (!containerEl || !pinchMoveActive) {
      return;
    }
    containerEl.removeEventListener('touchmove', handlePinchMove);
    pinchMoveActive = false;
  }

  function handleTouchStart(event: TouchEvent): void {
    // Preserve native iOS single-finger selection, magnifying glass, and spacebar trackpad cursor.
    if (event.touches.length !== 2) {
      return;
    }
    const t0 = event.touches[0];
    const t1 = event.touches[1];
    if (!t0 || !t1) {
      return;
    }
    pinchStartDistance = getTouchDistance(t0, t1);
    pinchStartFontSize = activeFontSize;
    attachPinchMove();
  }

  function handleTouchEnd(event: TouchEvent): void {
    if (event.touches.length < 2) {
      pinchStartDistance = null;
      detachPinchMove();
    }
  }

  async function syncLanguageForPath(targetPath: string): Promise<void> {
    if (!view) return;
    const token = ++languageLoadToken;
    const indentExt = getIndentExtensionForPath(targetPath);

    view.dispatch({
      effects: languageCompartment.reconfigure([indentExt]),
    });

    const langExt = await loadLanguageExtension(targetPath);
    if (!view || token !== languageLoadToken) {
      return;
    }

    view.dispatch({
      effects: languageCompartment.reconfigure([langExt, indentExt]),
    });
  }

  function handleVisualViewportResize(): void {
    if (typeof window === 'undefined' || !window.visualViewport) {
      return;
    }
    const vv = window.visualViewport;
    if (vv.height < window.innerHeight - 80) {
      reportHardwareKeyboard(false);
    }
  }

  onMount(() => {
    if (!hostEl) return;

    lastFilePath = filePath;
    const initialDoc = isBinaryContent ? '' : value;

    const customShortcuts = Prec.high(
      keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            onSave?.();
            return true;
          },
        },
        {
          key: 'Mod-r',
          preventDefault: true,
          run: () => {
            onRun?.();
            return true;
          },
        },
        {
          key: 'Mod-/',
          run: toggleComment,
        },
        {
          key: 'Mod-p',
          preventDefault: true,
          run: () => {
            onQuickOpen?.();
            return true;
          },
        },
      ]),
    );

    const selectionGate = createTouchSelectionGate(
      {
        onPauseDecorations: () => {
          if (!view) return;
          view.dispatch({
            effects: selectionDecorationsCompartment.reconfigure([]),
          });
        },
        onResumeDecorations: () => {
          if (!view) return;
          view.dispatch({
            effects: selectionDecorationsCompartment.reconfigure(activeSelectionDecorations),
          });
        },
        onFingerDownChange: (down) => {
          onTouchInteractionChange?.(down);
        },
        onSettledSelectionChange: (hasSel) => {
          onSettledHasSelectionChange?.(hasSel);
        },
      },
      { isTouchDevice: isTouchCoarsePointer() },
    );

    const state = EditorState.create({
      doc: initialDoc,
      extensions: [
        EditorState.allowMultipleSelections.of(true),
        lineNumbers(),
        highlightSpecialChars(),
        historyCompartment.of([history()]),
        foldGutter(),
        ...(isTouchCoarsePointer() ? [] : [drawSelection()]),
        EditorView.inputHandler.of((editorView, from, to, text) => {
          const normalized = normalizeSmartPunctuation(text);
          if (normalized === text) return false;
          editorView.dispatch({
            changes: { from, to, insert: normalized },
            selection: EditorSelection.cursor(from + normalized.length),
            scrollIntoView: true,
            userEvent: 'input.type',
          });
          return true;
        }),
        indentOnInput(),
        closeBrackets(),
        autocompletion(),
        selectionDecorationsCompartment.of(activeSelectionDecorations),
        search({ top: true, createPanel: createQuietSearchPanel }),
        themeCompartment.of(createEditorTheme(theme, activeFontSize)),
        languageCompartment.of([getIndentExtensionForPath(filePath)]),
        readOnlyCompartment.of([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
        phrasesCompartment.of(
          EditorState.phrases.of(getPhrasesObject($t('editor.findPlaceholder'))),
        ),
        EditorView.contentAttributes.of({
          autocomplete: 'off',
          autocorrect: 'off',
          autocapitalize: 'off',
          spellcheck: 'false',
          'data-gramm': 'false',
          'data-smart-punctuation': 'false',
          inputmode: 'text',
        }),
        customShortcuts,
        keymap.of([
          {
            key: 'Enter',
            run: (editorView) => {
              const sel = editorView.state.selection;
              if (sel.ranges.length !== 1 || !sel.main.empty) {
                return false;
              }
              const pos = sel.main.head;
              const line = editorView.state.doc.lineAt(pos);
              const result = computeSmartEnterIndent(
                line.text,
                pos - line.from,
                detectEditorLang(lastFilePath),
              );
              if (!result) {
                return false;
              }
              editorView.dispatch({
                changes: { from: pos, to: pos, insert: result.insert },
                selection: EditorSelection.cursor(pos + result.cursorOffset),
                scrollIntoView: true,
                userEvent: 'input',
              });
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
          ...closeBracketsKeymap,
          ...foldKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        snippetKeymap.of([
          { key: 'Tab', run: nextSnippetField, shift: prevSnippetField },
          { key: 'Escape', run: clearSnippet },
        ]),
        EditorView.updateListener.of((update) => {
          const isExternal = update.transactions.some((tr) =>
            Boolean(tr.annotation(externalSyncAnnotation)),
          );
          if (update.docChanged && !isExternal) {
            onDirty?.();
            if (onChange) {
              onChange(update.state.doc.toString());
            }
          }
          if (update.selectionSet || update.docChanged) {
            const range = update.state.selection.main;
            const hasSel = !range.empty;
            if (hasSel !== lastHasSelection) {
              lastHasSelection = hasSel;
              onHasSelectionChange?.(hasSel);
            }
            if (onSelectionChange) {
              const text = range.empty
                ? ''
                : update.state.sliceDoc(range.from, range.to);
              onSelectionChange({ from: range.from, to: range.to, text });
            }
            if (update.selectionSet) {
              selectionGate.notifySelectionUpdate(hasSel);
            }
          }
          reportSnippetActive(hasNextSnippetField(update.state));
        }),
        EditorView.domEventObservers({
          focus() {
            onFocusChange?.(true);
          },
          blur() {
            onFocusChange?.(false);
          },
          touchstart() {
            reportHardwareKeyboard(false);
          },
          pointerdown(event) {
            if (event.pointerType !== 'mouse') {
              reportHardwareKeyboard(false);
            } else {
              selectionGate.notifyMouseDown(!view?.state.selection.main.empty);
            }
          },
          keydown(event) {
            if (
              event.isComposing ||
              event.key === 'Unidentified' ||
              event.key === 'Process'
            ) {
              return;
            }
            const hasModifierShortcut =
              event.metaKey || event.ctrlKey || event.altKey;
            const isPrintableOrModifier =
              event.key.length === 1 || hasModifierShortcut;
            if (!isPrintableOrModifier) {
              return;
            }
            // On touch-capable iOS devices, software/floating keyboards fire normal key events
            // with minimal visualViewport diff; only treat modifier chords as hardware keyboards.
            if (isTouchCoarsePointer() && !hasModifierShortcut) {
              return;
            }
            const vv = typeof window !== 'undefined' ? window.visualViewport : null;
            const viewportMatches = vv
              ? Math.abs(window.innerHeight - vv.height) <= 24
              : true;
            if (viewportMatches) {
              reportHardwareKeyboard(true);
            }
          },
        }),
      ],
    });

    view = new EditorView({
      state,
      parent: hostEl,
    });

    void syncLanguageForPath(filePath);

    if (containerEl) {
      containerEl.addEventListener('touchstart', handleTouchStart, { passive: true });
      containerEl.addEventListener('touchend', handleTouchEnd, { passive: true });
      containerEl.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    }

    const onWindowTouchStart = (event: TouchEvent) => {
      if (!view) return;
      const target = event.target as Node | null;
      if (target && view.dom.contains(target)) {
        selectionGate.notifyTouchStart(
          event.touches.length,
          !view.state.selection.main.empty,
        );
      }
    };
    const onWindowTouchEnd = (event: TouchEvent) => {
      selectionGate.notifyTouchEnd(event.touches.length);
    };
    const onWindowMouseUp = () => {
      selectionGate.notifyMouseUp();
    };

    window.addEventListener('touchstart', onWindowTouchStart, { passive: true });
    window.addEventListener('touchend', onWindowTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onWindowTouchEnd, { passive: true });
    window.addEventListener('pointerup', onWindowMouseUp, { passive: true });
    window.addEventListener('pointercancel', onWindowMouseUp, { passive: true });

    if (typeof window !== 'undefined' && window.visualViewport) {
      window.visualViewport.addEventListener('resize', handleVisualViewportResize, {
        passive: true,
      });
    }

    return () => {
      selectionGate.destroy();
      window.removeEventListener('touchstart', onWindowTouchStart);
      window.removeEventListener('touchend', onWindowTouchEnd);
      window.removeEventListener('touchcancel', onWindowTouchEnd);
      window.removeEventListener('pointerup', onWindowMouseUp);
      window.removeEventListener('pointercancel', onWindowMouseUp);
      detachPinchMove();
      if (containerEl) {
        containerEl.removeEventListener('touchstart', handleTouchStart);
        containerEl.removeEventListener('touchend', handleTouchEnd);
        containerEl.removeEventListener('touchcancel', handleTouchEnd);
      }
      if (typeof window !== 'undefined' && window.visualViewport) {
        window.visualViewport.removeEventListener('resize', handleVisualViewportResize);
      }
    };
  });

  onDestroy(() => {
    if (hudTimer !== null) {
      clearTimeout(hudTimer);
      hudTimer = null;
    }
    detachPinchMove();
    reportSnippetActive(false);
    view?.destroy();
    view = null;
  });

  $effect(() => {
    void fontSize;
    if (pinchStartDistance === null) {
      pinchFontSizeOverride = null;
    }
  });

  $effect(() => {
    if (!view) return;
    const ext = createEditorTheme(theme, activeFontSize);
    view.dispatch({
      effects: themeCompartment.reconfigure(ext),
    });
  });

  $effect(() => {
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  });

  $effect(() => {
    if (!view) return;
    const findPlaceholder = $t('editor.findPlaceholder');
    view.dispatch({
      effects: phrasesCompartment.reconfigure(
        EditorState.phrases.of(getPhrasesObject(findPlaceholder)),
      ),
    });
  });

  $effect(() => {
    if (!view) return;
    const targetPath = filePath;
    const targetDoc = isBinaryContent ? '' : value;
    const fileChanged = targetPath !== lastFilePath;
    lastFilePath = targetPath;

    if (fileChanged) {
      void syncLanguageForPath(targetPath);
    }

    const currentDoc = view.state.doc.toString();
    if (targetDoc !== currentDoc) {
      const effects = fileChanged ? [historyCompartment.reconfigure([history()])] : [];
      const nextAnchor = fileChanged
        ? 0
        : Math.min(view.state.selection.main.anchor, targetDoc.length);

      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: targetDoc },
        selection: { anchor: nextAnchor },
        effects,
        annotations: [
          externalSyncAnnotation.of(true),
          Transaction.addToHistory.of(false),
        ],
      });

      if (fileChanged) {
        reportSnippetActive(false);
        if (lastHasSelection) {
          lastHasSelection = false;
          onHasSelectionChange?.(false);
        }
        onSettledHasSelectionChange?.(false);
      }
    }

    if (fileChanged) {
      view.scrollDOM.scrollTop = 0;
      view.scrollDOM.scrollLeft = 0;
    }
  });

  export function getValue(): string {
    return view ? view.state.doc.toString() : value;
  }

  export function focus(): void {
    view?.focus();
  }

  export function blur(): void {
    view?.contentDOM.blur();
  }

  export function insertText(text: string): void {
    if (!view || readOnly || isBinaryContent) return;

    const fullDoc = view.state.doc.toString();
    const spec = view.state.changeByRange((range) => {
      const edit = applyAccessoryInsert(fullDoc, range.from, range.to, text);
      if (range.from !== range.to && edit.insert.length > range.to - range.from) {
        return {
          changes: { from: edit.from, to: edit.to, insert: edit.insert },
          range: EditorSelection.range(edit.from + 1, edit.from + edit.insert.length - 1),
        };
      }
      return {
        changes: { from: edit.from, to: edit.to, insert: edit.insert },
        range: EditorSelection.cursor(edit.from + edit.cursorOffset),
      };
    });

    view.dispatch({
      ...spec,
      scrollIntoView: true,
      userEvent: 'input.type',
    });
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function getSelectionInfo(): { from: number; to: number; text: string } {
    if (!view) return { from: 0, to: 0, text: '' };
    const range = view.state.selection.main;
    return {
      from: range.from,
      to: range.to,
      text: range.empty ? '' : view.state.sliceDoc(range.from, range.to),
    };
  }

  export function moveCursor(dir: 'left' | 'right' | 'up' | 'down'): void {
    if (!view || isBinaryContent) return;
    switch (dir) {
      case 'left':
        cursorCharLeft(view);
        break;
      case 'right':
        cursorCharRight(view);
        break;
      case 'up':
        cursorLineUp(view);
        break;
      case 'down':
        cursorLineDown(view);
        break;
    }
    view.dispatch({
      effects: EditorView.scrollIntoView(view.state.selection.main.head),
    });
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function backspaceAction(): void {
    if (!view || readOnly || isBinaryContent) return;
    if (!deleteBracketPair(view)) {
      deleteCharBackward(view);
    }
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function applyUndoableEdit(from: number, to: number, insert: string): boolean {
    if (!view || readOnly || isBinaryContent) return false;
    const len = view.state.doc.length;
    const safeFrom = Math.max(0, Math.min(from, len));
    const safeTo = Math.max(safeFrom, Math.min(to, len));
    view.dispatch({
      changes: { from: safeFrom, to: safeTo, insert },
      selection: EditorSelection.cursor(safeFrom + insert.length),
      scrollIntoView: true,
      userEvent: 'input.ai',
    });
    return true;
  }

  export function undoAction(): void {
    if (!view || readOnly || isBinaryContent) return;
    undo(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function redoAction(): void {
    if (!view || readOnly || isBinaryContent) return;
    redo(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function indentSelection(): void {
    if (!view || readOnly || isBinaryContent) return;
    indentMore(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function outdentSelection(): void {
    if (!view || readOnly || isBinaryContent) return;
    indentLess(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function toggleCommentSelection(): void {
    if (!view || readOnly || isBinaryContent) return;
    toggleComment(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function duplicateLineAction(): void {
    if (!view || readOnly || isBinaryContent) return;
    copyLineDown(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function moveLineUpAction(): void {
    if (!view || readOnly || isBinaryContent) return;
    moveLineUp(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function moveLineDownAction(): void {
    if (!view || readOnly || isBinaryContent) return;
    moveLineDown(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function scrollCaretIntoView(): void {
    if (!view || isBinaryContent) return;
    const head = view.state.selection.main.head;
    view.dispatch({
      effects: EditorView.scrollIntoView(head, { y: 'center' }),
    });
  }

  export function insertSnippetKind(kind: SnippetKind): void {
    if (!view || readOnly || isBinaryContent) return;
    const lang = detectEditorLang(filePath);
    applySnippet(view, lang, kind);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function nextSnippetTabstop(): void {
    if (!view || readOnly || isBinaryContent) return;
    nextSnippetField(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function jumpToLine(line: number, col?: number): void {
    if (!view || isBinaryContent) return;
    const totalLines = view.state.doc.lines;
    const targetLine = Math.max(1, Math.min(Math.floor(line), totalLines));
    const lineInfo = view.state.doc.line(targetLine);
    const colOffset =
      typeof col === 'number' && Number.isFinite(col) && col > 0
        ? Math.min(Math.floor(col) - 1, lineInfo.length)
        : 0;
    const pos = lineInfo.from + colOffset;

    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: 'center' }),
    });
    view.focus();
  }

  export function openSearch(): void {
    if (!view || isBinaryContent) return;
    openSearchPanel(view);
  }
</script>

<div
  class="editor-shell"
  bind:this={containerEl}
  data-theme-mode={theme}
  data-lang={detectEditorLang(filePath)}
  data-testid="code-editor"
>
  {#if showFontHud}
    <div class="font-size-hud mono" role="status" aria-live="polite">
      {$t('editor.fontSizeLabel', { size: activeFontSize })}
    </div>
  {/if}

  {#if isBinaryContent}
    <div class="binary-notice" role="status">
      <p>{$t('editor.binaryNotice', { size: formatByteLength(value.length) })}</p>
    </div>
  {/if}

  <div class="cm-host" bind:this={hostEl} hidden={isBinaryContent}></div>
</div>

<style>
  .editor-shell {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background-color: var(--bg-primary);
    overflow: hidden;
  }

  .cm-host {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }

  .cm-host[hidden] {
    display: none;
  }

  .cm-host :global(.cm-editor) {
    height: 100%;
    width: 100%;
  }

  .cm-host :global(.cm-content),
  .cm-host :global(.cm-line) {
    -webkit-user-select: text;
    user-select: text;
  }

  .font-size-hud {
    position: absolute;
    top: var(--space-3);
    right: var(--space-3);
    z-index: 20;
    padding: 6px 12px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    color: var(--text-primary);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    box-shadow: var(--shadow-card);
    pointer-events: none;
  }

  .binary-notice {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-6);
    text-align: center;
    color: var(--text-secondary);
    font-size: var(--text-base);
  }
</style>
