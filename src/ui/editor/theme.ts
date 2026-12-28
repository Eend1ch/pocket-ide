import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

export type EditorThemeMode = 'dark' | 'light';

export const MIN_FONT_SIZE = 11;
export const MAX_FONT_SIZE = 24;
export const DEFAULT_FONT_SIZE = 14;

export const EDITOR_FONT_FAMILY = '"SF Mono", ui-monospace, "Menlo", monospace';

export function clampFontSize(size: number): number {
  if (!Number.isFinite(size)) {
    return DEFAULT_FONT_SIZE;
  }
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(size)));
}

const cssVarHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: 'var(--syn-comment)',
    fontStyle: 'italic',
  },
  {
    tag: [
      tags.name,
      tags.variableName,
      tags.local(tags.variableName),
      tags.definition(tags.variableName),
    ],
    color: 'var(--syn-variable)',
  },
  {
    tag: [
      tags.operator,
      tags.arithmeticOperator,
      tags.logicOperator,
      tags.compareOperator,
      tags.bitwiseOperator,
      tags.updateOperator,
      tags.definitionOperator,
      tags.punctuation,
      tags.separator,
      tags.bracket,
      tags.paren,
      tags.brace,
      tags.squareBracket,
      tags.angleBracket,
    ],
    color: 'var(--syn-operator)',
  },
  {
    tag: [
      tags.propertyName,
      tags.attributeName,
      tags.constant(tags.variableName),
      tags.special(tags.variableName),
      tags.labelName,
    ],
    color: 'var(--syn-property)',
  },
  {
    tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.self],
    color: 'var(--syn-keyword)',
    fontWeight: '600',
  },
  {
    tag: [tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword],
    color: 'var(--syn-keyword-control)',
    fontWeight: '600',
  },
  {
    tag: [
      tags.string,
      tags.docString,
      tags.character,
      tags.attributeValue,
      tags.special(tags.string),
    ],
    color: 'var(--syn-string)',
  },
  {
    tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom, tags.unit],
    color: 'var(--syn-number)',
  },
  {
    tag: [
      tags.meta,
      tags.documentMeta,
      tags.annotation,
      tags.processingInstruction,
      tags.macroName,
    ],
    color: 'var(--syn-meta)',
  },
  {
    tag: [tags.typeName, tags.className, tags.namespace, tags.tagName],
    color: 'var(--syn-type)',
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.function(tags.definition(tags.variableName)),
      tags.function(tags.definition(tags.propertyName)),
    ],
    color: 'var(--syn-function)',
  },
  {
    tag: [tags.regexp, tags.escape],
    color: 'var(--syn-regexp)',
  },
  {
    tag: tags.heading,
    color: 'var(--accent)',
    fontWeight: '700',
  },
  {
    tag: tags.link,
    color: 'var(--accent)',
    textDecoration: 'underline',
  },
  {
    tag: tags.emphasis,
    fontStyle: 'italic',
  },
  {
    tag: tags.strong,
    fontWeight: '700',
  },
  {
    tag: tags.invalid,
    color: 'var(--syn-invalid)',
    textDecoration: 'underline wavy var(--syn-invalid)',
  },
]);

function createThemeExtension(mode: EditorThemeMode, fontSize: number): Extension {
  const isDark = mode === 'dark';
  const clamped = clampFontSize(fontSize);

  return EditorView.theme(
    {
      '&': {
        height: '100%',
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-primary)',
        fontFamily: EDITOR_FONT_FAMILY,
        fontSize: `${clamped}px`,
      },
      '&.cm-focused': {
        outline: 'none',
      },
      '.cm-scroller': {
        overflow: 'auto',
        WebkitOverflowScrolling: 'touch',
        touchAction: 'pan-x pan-y',
        overscrollBehaviorX: 'contain',
        fontFamily: EDITOR_FONT_FAMILY,
        fontSize: `${clamped}px`,
        lineHeight: '1.55',
      },
      '.cm-content': {
        minHeight: '100%',
        padding: '10px 0 48px 0',
        caretColor: 'var(--accent)',
        fontFamily: EDITOR_FONT_FAMILY,
      },
      '.cm-line': {
        padding: '0 12px 0 8px',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--accent)',
        borderLeftWidth: '2px',
      },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        {
          backgroundColor: 'var(--editor-selection)',
        },
      '.cm-activeLine': {
        backgroundColor: 'var(--editor-active-line)',
      },
      '.cm-selectionMatch': {
        backgroundColor: 'var(--editor-selection-match)',
        borderRadius: 'var(--radius-xs)',
      },
      '&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket': {
        backgroundColor: 'var(--editor-bracket-bg)',
        outline: '1px solid var(--editor-bracket-outline)',
        borderRadius: 'var(--radius-xs)',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-muted)',
        borderRight: '1px solid var(--border-hairline)',
        userSelect: 'none',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'var(--editor-active-line)',
        color: 'var(--text-primary)',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        padding: '0 8px 0 10px',
        minWidth: '34px',
        fontVariantNumeric: 'tabular-nums',
      },
      '.cm-foldGutter .cm-gutterElement': {
        padding: '0 4px',
        minWidth: '18px',
        color: 'var(--text-muted)',
      },
      '.cm-foldPlaceholder': {
        backgroundColor: 'var(--bg-surface-secondary)',
        border: '1px solid var(--border-hairline)',
        color: 'var(--text-secondary)',
        borderRadius: 'var(--radius-xs)',
        padding: '0 5px',
        margin: '0 2px',
      },
      '.cm-snippetField': {
        backgroundColor: 'var(--editor-snippet-bg)',
        borderBottom: '1.5px solid var(--accent)',
        borderRadius: 'var(--radius-xs)',
      },
      '.cm-snippetFieldPosition': {
        borderLeft: '2px solid var(--accent)',
        marginLeft: '-1px',
      },
      '.cm-tooltip': {
        backgroundColor: 'var(--bg-elevated)',
        border: '1px solid var(--border-strong)',
        borderRadius: 'var(--radius-md)',
        color: 'var(--text-primary)',
        boxShadow: 'var(--editor-tooltip-shadow)',
        overflow: 'hidden',
      },
      '.cm-tooltip-autocomplete > ul': {
        fontFamily: EDITOR_FONT_FAMILY,
        fontSize: 'var(--text-sm)',
        maxHeight: '200px',
      },
      '.cm-tooltip-autocomplete > ul > li': {
        padding: '6px 10px',
        minHeight: '44px',
        display: 'flex',
        alignItems: 'center',
      },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: 'var(--accent)',
        color: 'var(--accent-fg)',
      },
      '.cm-panels': {
        backgroundColor: 'var(--bg-elevated)',
        color: 'var(--text-primary)',
        borderColor: 'var(--border-hairline)',
      },
      '.cm-panels.cm-panels-top': {
        borderBottom: '1px solid var(--border-hairline)',
      },
      '.cm-panels.cm-panels-bottom': {
        borderTop: '1px solid var(--border-hairline)',
      },
      '.cm-panel.cm-search': {
        padding: '4px 4px',
        margin: '0',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        boxSizing: 'border-box',
        fontFamily: 'var(--font-sans)',
      },
      '.cm-search-row': {
        display: 'flex',
        alignItems: 'center',
        gap: '0',
        minHeight: '44px',
        width: '100%',
        minWidth: '0',
      },
      '.cm-search-input': {
        flex: '1 1 auto',
        minWidth: '0',
        height: '44px',
        margin: '0',
        boxSizing: 'border-box',
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-primary)',
        border: '1px solid var(--border-strong)',
        borderRadius: 'var(--radius-sm)',
        padding: '0 8px',
        fontSize: 'var(--text-input)',
        fontFamily: 'var(--font-sans)',
      },
      '.cm-search-input:focus-visible': {
        outline: '2px solid var(--accent)',
        outlineOffset: '0',
        borderColor: 'var(--accent)',
      },
      '.cm-search-counter': {
        flex: '0 0 auto',
        padding: '0 4px 0 6px',
        fontSize: 'var(--text-xs)',
        fontWeight: 'var(--weight-regular)',
        color: 'var(--text-muted)',
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
      },
      '.cm-search-icon-btn': {
        position: 'static',
        flex: '0 0 44px',
        width: '44px',
        height: '44px',
        margin: '0',
        padding: '0',
        boxSizing: 'border-box',
        border: '0',
        borderRadius: 'var(--radius-sm)',
        backgroundColor: 'transparent',
        color: 'var(--text-primary)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
      },
      '.cm-panel.cm-search .cm-search-input, .cm-panel.cm-search .cm-search-icon-btn, .cm-panel.cm-search .cm-search-action-btn, .cm-panel.cm-search .cm-search-chip': {
        margin: '0',
      },
      '.cm-panel.cm-search [name=close]': {
        position: 'static',
        top: 'auto',
        right: 'auto',
        margin: '0',
        fontSize: 'inherit',
        color: 'var(--text-primary)',
      },
      '.cm-search-icon-btn:active': {
        backgroundColor: 'var(--bg-control)',
        transform: 'scale(var(--press-scale))',
      },
      '.cm-search-icon-btn.is-active': {
        backgroundColor: 'var(--accent-soft)',
        color: 'var(--accent)',
      },
      '.cm-search-extra': {
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        paddingTop: '4px',
        borderTop: '1px solid var(--border-hairline)',
      },
      '.cm-search-extra[hidden]': {
        display: 'none',
      },
      '.cm-search-action-btn': {
        flex: '0 0 auto',
        minHeight: '44px',
        minWidth: '44px',
        marginLeft: '4px',
        padding: '0 10px',
        border: '0',
        borderRadius: 'var(--radius-sm)',
        backgroundColor: 'var(--bg-control)',
        color: 'var(--text-primary)',
        fontSize: 'var(--text-sm)',
        fontWeight: 'var(--weight-medium)',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      '.cm-search-action-btn:active': {
        backgroundColor: 'var(--bg-control-hover)',
        transform: 'scale(var(--press-scale))',
      },
      '.cm-search-flags': {
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        flexWrap: 'wrap',
      },
      '.cm-search-chip': {
        minHeight: '44px',
        minWidth: '44px',
        padding: '0 10px',
        border: '0',
        borderRadius: 'var(--radius-sm)',
        backgroundColor: 'var(--bg-control)',
        color: 'var(--text-secondary)',
        fontSize: 'var(--text-xs)',
        fontWeight: 'var(--weight-medium)',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      '.cm-search-chip:active': {
        backgroundColor: 'var(--bg-control-hover)',
        transform: 'scale(var(--press-scale))',
      },
      '.cm-search-chip.is-active': {
        backgroundColor: 'var(--accent-soft)',
        color: 'var(--accent)',
      },
      '.cm-cyrillic-homoglyph': {
        textDecoration: 'underline dotted var(--color-amber)',
        textUnderlineOffset: '3px',
      },
    },
    { dark: isDark },
  );
}

export function createEditorTheme(mode: EditorThemeMode, fontSize: number): Extension {
  return [createThemeExtension(mode, fontSize), syntaxHighlighting(cssVarHighlightStyle)];
}
