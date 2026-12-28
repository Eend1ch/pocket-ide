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
    deleteGroupBackward,
    history,
    historyKeymap,
    indentLess,
    indentMore,
    indentWithTab,
    moveLineDown,
    moveLineUp,
    redo,
    selectAll,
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
    RangeSetBuilder,
    StateField,
    Transaction,
  } from '@codemirror/state';
  import {
    Decoration,
    type DecorationSet,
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
  import type { KeyboardMode } from '../../core/meta/types';
  import CompatSelectionOverlay from './CompatSelectionOverlay.svelte';
  import { computeCompletionChips, type CompletionChip } from './completions';
  import {
    findHomoglyphIssues,
    findWrongLayoutSuggestion,
    type HomoglyphIssue,
  } from './cyrillic-assist';
  import { detectSyntaxZone, type SyntaxZone } from './lang-context';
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

  interface CodeFixChip {
    kind: 'homoglyph' | 'layout';
    from: number;
    to: number;
    original: string;
    replacement: string;
  }

  interface Props {
    value: string;
    filePath: string;
    fontSize?: number;
    theme?: EditorThemeMode;
    readOnly?: boolean;
    isBinary?: boolean;
    keyboardMode?: KeyboardMode;
    keyboardCompatMode?: boolean;
    pocketKeyboardOpen?: boolean;
    hardwareKeyboardDetected?: boolean;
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
    onCompletionsChange?: (chips: CompletionChip[]) => void;
    onSyntaxZoneChange?: (zone: SyntaxZone) => void;
    onEditorTap?: () => void;
  }

  let {
    value,
    filePath,
    fontSize = DEFAULT_FONT_SIZE,
    theme = 'dark',
    readOnly = false,
    isBinary = false,
    keyboardMode = 'system',
    keyboardCompatMode = false,
    pocketKeyboardOpen = false,
    hardwareKeyboardDetected = false,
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
    onCompletionsChange,
    onSyntaxZoneChange,
    onEditorTap,
  }: Props = $props();

  const homoglyphMark = Decoration.mark({ class: 'cm-cyrillic-homoglyph' });
  const externalSyncAnnotation = Annotation.define<boolean>();

  let containerEl: HTMLDivElement | null = $state(null);
  let hostEl: HTMLDivElement | null = $state(null);
  let view: EditorView | null = null;
  let internalClipboard = '';
  let cachedHomoglyphs: HomoglyphIssue[] = [];
  let codeFixChip = $state<CodeFixChip | null>(null);
  let lastSyntaxZone: SyntaxZone = 'code';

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
  let lastCompletionKey = '';

  let pinchStartDistance: number | null = null;
  let pinchStartFontSize = DEFAULT_FONT_SIZE;
  let pinchMoveActive = false;

  const themeCompartment = new Compartment();
  const languageCompartment = new Compartment();
  const readOnlyCompartment = new Compartment();
  const historyCompartment = new Compartment();
  const phrasesCompartment = new Compartment();
  const selectionDecorationsCompartment = new Compartment();
  const inputAttrsCompartment = new Compartment();
  const selectionRenderCompartment = new Compartment();
  const autocompletionCompartment = new Compartment();
  const activeSelectionDecorations = [
    highlightActiveLineGutter(),
    bracketMatching(),
    highlightActiveLine(),
    highlightSelectionMatches(),
  ];

  const isBinaryContent = $derived(isBinary || value.includes('\0'));
  const compatActive = $derived(
    keyboardMode === 'pocket' &&
      keyboardCompatMode &&
      !hardwareKeyboardDetected &&
      !readOnly &&
      !isBinaryContent,
  );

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

    const buildHomoglyphDecos = (doc: string, lang: string): DecorationSet => {
      cachedHomoglyphs = findHomoglyphIssues(doc, lang);
      const builder = new RangeSetBuilder<Decoration>();
      for (const issue of cachedHomoglyphs) {
        for (const r of issue.charRanges) {
          builder.add(r.from, r.to, homoglyphMark);
        }
      }
      return builder.finish();
    };

    const homoglyphField = StateField.define<DecorationSet>({
      create(st) {
        return buildHomoglyphDecos(st.doc.toString(), detectEditorLang(lastFilePath));
      },
      update(decos, tr) {
        if (!tr.docChanged) return decos;
        return buildHomoglyphDecos(tr.state.doc.toString(), detectEditorLang(lastFilePath));
      },
      provide: (field) => EditorView.decorations.from(field),
    });

    const emitAssistForState = (st: EditorState) => {
      const docStr = st.doc.toString();
      const head = st.selection.main.head;
      const lang = detectEditorLang(lastFilePath);

      const zone = detectSyntaxZone(docStr, head, lang);
      if (zone !== lastSyntaxZone) {
        lastSyntaxZone = zone;
        onSyntaxZoneChange?.(zone);
      }

      const homo = cachedHomoglyphs.find((i) => head >= i.from && head <= i.to);
      if (homo) {
        codeFixChip = {
          kind: 'homoglyph',
          from: homo.from,
          to: homo.to,
          original: homo.original,
          replacement: homo.fixed,
        };
        return;
      }

      if (keyboardMode === 'system') {
        const wrong = findWrongLayoutSuggestion(docStr, head, lang);
        if (wrong) {
          codeFixChip = {
            kind: 'layout',
            from: wrong.from,
            to: wrong.to,
            original: wrong.original,
            replacement: wrong.replacement,
          };
          return;
        }
      }

      if (codeFixChip !== null) {
        codeFixChip = null;
      }
    };

    const emitCompletionsForState = (state: EditorState) => {
      if (!onCompletionsChange || keyboardMode !== 'pocket') {
        if (lastCompletionKey !== '') {
          lastCompletionKey = '';
          onCompletionsChange?.([]);
        }
        return;
      }
      const pos = state.selection.main.head;
      const chips = computeCompletionChips(
        state.doc.toString(),
        pos,
        detectEditorLang(lastFilePath),
      );
      const key = `${pos}:${chips.map((c) => c.label).join(',')}`;
      if (key === lastCompletionKey) return;
      lastCompletionKey = key;
      onCompletionsChange(chips);
    };

    const state = EditorState.create({
      doc: initialDoc,
      extensions: [
        EditorState.allowMultipleSelections.of(true),
        lineNumbers(),
        highlightSpecialChars(),
        historyCompartment.of([history()]),
        foldGutter(),
        homoglyphField,
        selectionRenderCompartment.of(
          !isTouchCoarsePointer() || keyboardMode === 'pocket' ? [drawSelection()] : [],
        ),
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
        autocompletionCompartment.of(keyboardMode === 'pocket' ? [] : [autocompletion()]),
        selectionDecorationsCompartment.of(activeSelectionDecorations),
        search({ top: true, createPanel: createQuietSearchPanel }),
        themeCompartment.of(createEditorTheme(theme, activeFontSize)),
        languageCompartment.of([getIndentExtensionForPath(filePath)]),
        readOnlyCompartment.of([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly && !compatActive),
        ]),
        phrasesCompartment.of(
          EditorState.phrases.of(getPhrasesObject($t('editor.findPlaceholder'))),
        ),
        inputAttrsCompartment.of(
          EditorView.contentAttributes.of({
            autocomplete: 'off',
            autocorrect: 'off',
            autocapitalize: 'off',
            spellcheck: 'false',
            'data-gramm': 'false',
            'data-smart-punctuation': 'false',
            inputmode: keyboardMode === 'pocket' ? 'none' : 'text',
            ...(compatActive ? { tabindex: '0' } : {}),
          }),
        ),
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
            emitCompletionsForState(update.state);
            emitAssistForState(update.state);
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
            if (!compatActive) {
              onEditorTap?.();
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
            const target = event.target as HTMLElement | null;
            if (
              target &&
              (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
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
            // In PocketIDE keyboard mode, CodeKeyboard never emits KeyboardEvent,
            // so any printable key inside the editor comes from a hardware keyboard.
            if (keyboardMode === 'pocket') {
              reportHardwareKeyboard(true);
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
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (!compatActive) return;
      if (
        event.isComposing ||
        event.key === 'Unidentified' ||
        event.key === 'Process'
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (event.key.length === 1 || event.metaKey || event.ctrlKey || event.altKey) {
        reportHardwareKeyboard(true);
      }
    };

    window.addEventListener('touchstart', onWindowTouchStart, { passive: true });
    window.addEventListener('touchend', onWindowTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onWindowTouchEnd, { passive: true });
    window.addEventListener('pointerup', onWindowMouseUp, { passive: true });
    window.addEventListener('pointercancel', onWindowMouseUp, { passive: true });
    window.addEventListener('keydown', onWindowKeyDown, { passive: true });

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
      window.removeEventListener('keydown', onWindowKeyDown);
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
    const isPocket = keyboardMode === 'pocket';
    const isCompat = compatActive;
    view.dispatch({
      effects: [
        readOnlyCompartment.reconfigure([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly && !isCompat),
        ]),
        inputAttrsCompartment.reconfigure(
          EditorView.contentAttributes.of({
            autocomplete: 'off',
            autocorrect: 'off',
            autocapitalize: 'off',
            spellcheck: 'false',
            'data-gramm': 'false',
            'data-smart-punctuation': 'false',
            inputmode: isPocket ? 'none' : 'text',
            ...(isCompat ? { tabindex: '0' } : {}),
          }),
        ),
        selectionRenderCompartment.reconfigure(
          !isTouchCoarsePointer() || isPocket ? [drawSelection()] : [],
        ),
        autocompletionCompartment.reconfigure(isPocket ? [] : [autocompletion()]),
      ],
    });
    if (!isPocket && lastCompletionKey !== '') {
      lastCompletionKey = '';
      onCompletionsChange?.([]);
    } else if (isPocket && onCompletionsChange) {
      const pos = view.state.selection.main.head;
      const chips = computeCompletionChips(
        view.state.doc.toString(),
        pos,
        detectEditorLang(lastFilePath),
      );
      lastCompletionKey = `${pos}:${chips.map((c) => c.label).join(',')}`;
      onCompletionsChange(chips);
    }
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

  export function backspaceWordAction(): void {
    if (!view || readOnly || isBinaryContent) return;
    deleteGroupBackward(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function replaceLastChar(text: string): void {
    if (!view || readOnly || isBinaryContent) return;
    const doc = view.state.doc.toString();
    const head = view.state.selection.main.head;
    const prev = head > 0 ? doc[head - 1] ?? '' : '';
    const next = head < doc.length ? doc[head] ?? '' : '';
    const emptyPair =
      (prev === '(' && next === ')') ||
      (prev === '[' && next === ']') ||
      (prev === '{' && next === '}') ||
      (prev === '"' && next === '"') ||
      (prev === "'" && next === "'") ||
      (prev === '`' && next === '`');
    const removeFrom = Math.max(0, head - 1);
    const removeTo = emptyPair ? head + 1 : head;
    const baseDoc = doc.slice(0, removeFrom) + doc.slice(removeTo);
    const edit = applyAccessoryInsert(baseDoc, removeFrom, removeFrom, text);
    view.dispatch({
      changes: {
        from: removeFrom,
        to: removeTo,
        insert: edit.insert,
      },
      selection: EditorSelection.cursor(edit.from + edit.cursorOffset),
      scrollIntoView: true,
      userEvent: 'input.type',
    });
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function enterAction(): void {
    if (!view || readOnly || isBinaryContent) return;
    const sel = view.state.selection;
    if (sel.ranges.length === 1 && sel.main.empty) {
      const pos = sel.main.head;
      const line = view.state.doc.lineAt(pos);
      const result = computeSmartEnterIndent(
        line.text,
        pos - line.from,
        detectEditorLang(lastFilePath),
      );
      if (result) {
        view.dispatch({
          changes: { from: pos, to: pos, insert: result.insert },
          selection: EditorSelection.cursor(pos + result.cursorOffset),
          scrollIntoView: true,
          userEvent: 'input',
        });
        if (!view.hasFocus) {
          view.focus();
        }
        return;
      }
      const leading = line.text.match(/^[ \t]*/)?.[0] ?? '';
      const insert = `\n${leading}`;
      view.dispatch({
        changes: { from: pos, to: pos, insert },
        selection: EditorSelection.cursor(pos + insert.length),
        scrollIntoView: true,
        userEvent: 'input',
      });
    } else {
      const from = sel.main.from;
      view.dispatch({
        changes: { from, to: sel.main.to, insert: '\n' },
        selection: EditorSelection.cursor(from + 1),
        scrollIntoView: true,
        userEvent: 'input',
      });
    }
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function tabAction(): void {
    if (!view || readOnly || isBinaryContent) return;
    if (hasNextSnippetField(view.state)) {
      nextSnippetField(view);
    } else {
      indentMore(view);
    }
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function applyCompletionChip(chip: CompletionChip): void {
    if (!view || readOnly || isBinaryContent) return;
    const len = view.state.doc.length;
    const from = Math.max(0, Math.min(chip.replaceFrom, len));
    const to = Math.max(from, Math.min(chip.replaceTo, len));
    view.dispatch({
      changes: { from, to, insert: chip.insert },
      selection: EditorSelection.cursor(from + chip.insert.length),
      scrollIntoView: true,
      userEvent: 'input.complete',
    });
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export function selectAllAction(): void {
    if (!view || isBinaryContent) return;
    selectAll(view);
    if (!view.hasFocus) {
      view.focus();
    }
  }

  export async function copySelectionText(): Promise<void> {
    if (!view || isBinaryContent) return;
    const sel = view.state.selection.main;
    if (sel.empty) return;
    const text = view.state.sliceDoc(sel.from, sel.to);
    internalClipboard = text;
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // Fallback kept in internalClipboard.
    }
  }

  export async function cutSelectionAction(): Promise<void> {
    if (!view || readOnly || isBinaryContent) return;
    const sel = view.state.selection.main;
    if (sel.empty) return;
    await copySelectionText();
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: '' },
      selection: EditorSelection.cursor(sel.from),
      scrollIntoView: true,
      userEvent: 'delete.cut',
    });
  }

  export async function pasteTextAction(): Promise<void> {
    if (!view || readOnly || isBinaryContent) return;
    let text = internalClipboard;
    try {
      const fromClip = await navigator.clipboard?.readText();
      if (typeof fromClip === 'string' && fromClip.length > 0) {
        text = fromClip;
      }
    } catch {
      // Use internalClipboard fallback.
    }
    if (!text) return;
    const sel = view.state.selection.main;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: text },
      selection: EditorSelection.cursor(sel.from + text.length),
      scrollIntoView: true,
      userEvent: 'input.paste',
    });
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

  function applyCodeFixChip(): void {
    if (!codeFixChip || !view || readOnly || isBinaryContent) return;
    const chip = codeFixChip;
    codeFixChip = null;
    applyUndoableEdit(chip.from, chip.to, chip.replacement);
    if (!view.hasFocus) {
      view.focus();
    }
  }
</script>

<div
  class="editor-shell"
  class:is-compat-mode={compatActive}
  class:is-compat-caret-visible={compatActive && pocketKeyboardOpen}
  bind:this={containerEl}
  data-theme-mode={theme}
  data-lang={detectEditorLang(filePath)}
  data-compat-mode={String(compatActive)}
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

  {#if codeFixChip && !isBinaryContent && !readOnly}
    <button
      type="button"
      class="code-fix-chip mono"
      data-testid="code-fix-chip"
      data-fix-kind={codeFixChip.kind}
      aria-label={codeFixChip.kind === 'homoglyph'
        ? $t('editor.fixHomoglyphAction', { word: codeFixChip.replacement })
        : $t('editor.fixLayoutAction', { word: codeFixChip.replacement })}
      onmousedown={(e) => e.preventDefault()}
      onclick={applyCodeFixChip}
    >
      <span class="fix-orig">{codeFixChip.original}</span>
      <span class="fix-arrow" aria-hidden="true">→</span>
      <span class="fix-next">{codeFixChip.replacement}</span>
    </button>
  {/if}

  <CompatSelectionOverlay
    active={compatActive}
    getView={() => view}
    {onEditorTap}
    onCopy={copySelectionText}
    onCut={cutSelectionAction}
    onPaste={pasteTextAction}
    onSelectAll={selectAllAction}
  />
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

  .editor-shell.is-compat-mode .cm-host :global(.cm-content),
  .editor-shell.is-compat-mode .cm-host :global(.cm-line) {
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
  }

  .editor-shell.is-compat-caret-visible .cm-host :global(.cm-cursorLayer) {
    animation: steps(1) cm-blink 1.2s infinite;
  }

  .editor-shell.is-compat-caret-visible .cm-host :global(.cm-cursorLayer .cm-cursor) {
    display: block;
  }

  .code-fix-chip {
    position: absolute;
    left: var(--space-3);
    bottom: var(--space-2);
    z-index: 18;
    min-height: 36px;
    padding: 0 var(--space-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-pill);
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    box-shadow: var(--shadow-elevated);
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }

  .code-fix-chip:active {
    background-color: var(--bg-control-hover);
    transform: scale(var(--press-scale));
  }

  .fix-orig {
    color: var(--color-amber);
  }

  .fix-arrow {
    color: var(--text-muted);
  }

  .fix-next {
    color: var(--text-primary);
    font-weight: var(--weight-semibold);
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
