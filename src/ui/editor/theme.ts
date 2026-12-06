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
        borderRadius: '2px',
      },
      '&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket': {
        backgroundColor: 'var(--editor-bracket-bg)',
        outline: '1px solid var(--editor-bracket-outline)',
        borderRadius: '2px',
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
        borderRadius: '4px',
        padding: '0 5px',
        margin: '0 2px',
      },
      '.cm-snippetField': {
        backgroundColor: 'var(--editor-snippet-bg)',
        borderBottom: '1.5px solid var(--accent)',
        borderRadius: '2px',
      },
      '.cm-snippetFieldPosition': {
        borderLeft: '2px solid var(--accent)',
        marginLeft: '-1px',
      },
      '.cm-tooltip': {
        backgroundColor: 'var(--bg-elevated)',
        border: '1px solid var(--border-strong)',
        borderRadius: '10px',
        color: 'var(--text-primary)',
        boxShadow: 'var(--editor-tooltip-shadow)',
        overflow: 'hidden',
      },
      '.cm-tooltip-autocomplete > ul': {
        fontFamily: EDITOR_FONT_FAMILY,
        fontSize: '13px',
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
        padding: '8px 10px',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
        fontFamily: 'var(--font-sans)',
      },
      '.cm-panel.cm-search input': {
        backgroundColor: 'var(--bg-surface-secondary)',
        color: 'var(--text-primary)',
        border: '1px solid var(--border-strong)',
        borderRadius: '8px',
        padding: '6px 10px',
        minHeight: '44px',
        fontSize: '16px',
        fontFamily: EDITOR_FONT_FAMILY,
      },
      '.cm-panel.cm-search button': {
        backgroundColor: 'var(--bg-surface-secondary)',
        backgroundImage: 'none',
        color: 'var(--text-primary)',
        border: '1px solid var(--border-hairline)',
        borderRadius: '8px',
        padding: '4px 10px',
        minHeight: '44px',
        minWidth: '44px',
        fontSize: '13px',
        cursor: 'pointer',
      },
      '.cm-panel.cm-search button[name="close"]': {
        marginLeft: 'auto',
        fontSize: '16px',
      },
      '.cm-panel.cm-search label': {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        fontSize: '12px',
        color: 'var(--text-secondary)',
      },
    },
    { dark: isDark },
  );
}

export function createEditorTheme(mode: EditorThemeMode, fontSize: number): Extension {
  return [createThemeExtension(mode, fontSize), syntaxHighlighting(cssVarHighlightStyle)];
}
