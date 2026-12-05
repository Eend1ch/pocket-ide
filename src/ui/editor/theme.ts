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

const darkHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: '#7D8696',
    fontStyle: 'italic',
  },
  {
    tag: [
      tags.name,
      tags.variableName,
      tags.local(tags.variableName),
      tags.definition(tags.variableName),
    ],
    color: '#F3F5F8',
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
    color: '#9AA3B2',
  },
  {
    tag: [
      tags.propertyName,
      tags.attributeName,
      tags.constant(tags.variableName),
      tags.special(tags.variableName),
      tags.labelName,
    ],
    color: '#64D2FF',
  },
  {
    tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.self],
    color: '#5AC8FA',
    fontWeight: '500',
  },
  {
    tag: [tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword],
    color: '#64D2FF',
    fontWeight: '500',
  },
  {
    tag: [
      tags.string,
      tags.docString,
      tags.character,
      tags.attributeValue,
      tags.special(tags.string),
    ],
    color: '#30D158',
  },
  {
    tag: [
      tags.number,
      tags.integer,
      tags.float,
      tags.bool,
      tags.null,
      tags.atom,
      tags.unit,
      tags.meta,
      tags.documentMeta,
      tags.annotation,
      tags.processingInstruction,
      tags.macroName,
    ],
    color: '#FF9F0A',
  },
  {
    tag: [tags.typeName, tags.className, tags.namespace, tags.tagName],
    color: '#FFD60A',
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.function(tags.definition(tags.variableName)),
      tags.function(tags.definition(tags.propertyName)),
    ],
    color: '#70B8FF',
  },
  {
    tag: [tags.regexp, tags.escape],
    color: '#FFD60A',
  },
  {
    tag: tags.heading,
    color: '#5AC8FA',
    fontWeight: '600',
  },
  {
    tag: tags.link,
    color: '#70B8FF',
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
    color: '#FF453A',
    textDecoration: 'underline wavy #FF453A',
  },
]);

const lightHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: '#5D6C79',
    fontStyle: 'italic',
  },
  {
    tag: [
      tags.name,
      tags.variableName,
      tags.local(tags.variableName),
      tags.definition(tags.variableName),
    ],
    color: '#111418',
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
    color: '#3B4252',
  },
  {
    tag: [
      tags.propertyName,
      tags.attributeName,
      tags.constant(tags.variableName),
      tags.special(tags.variableName),
      tags.labelName,
    ],
    color: '#326D74',
  },
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
      tags.modifier,
      tags.self,
    ],
    color: '#9B2393',
    fontWeight: '500',
  },
  {
    tag: [
      tags.string,
      tags.docString,
      tags.character,
      tags.attributeValue,
      tags.special(tags.string),
    ],
    color: '#C41A16',
  },
  {
    tag: [
      tags.number,
      tags.integer,
      tags.float,
      tags.bool,
      tags.null,
      tags.atom,
      tags.unit,
    ],
    color: '#1C00CF',
  },
  {
    tag: [
      tags.meta,
      tags.documentMeta,
      tags.annotation,
      tags.processingInstruction,
      tags.macroName,
    ],
    color: '#643820',
  },
  {
    tag: [tags.typeName, tags.className, tags.namespace, tags.tagName],
    color: '#0B4F79',
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.function(tags.definition(tags.variableName)),
      tags.function(tags.definition(tags.propertyName)),
    ],
    color: '#0F68A0',
  },
  {
    tag: [tags.regexp, tags.escape],
    color: '#B45309',
  },
  {
    tag: tags.heading,
    color: '#007AFF',
    fontWeight: '600',
  },
  {
    tag: tags.link,
    color: '#007AFF',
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
    color: '#C92A20',
    textDecoration: 'underline wavy #C92A20',
  },
]);

function createThemeExtension(mode: EditorThemeMode, fontSize: number): Extension {
  const isDark = mode === 'dark';
  const clamped = clampFontSize(fontSize);

  const bg = isDark ? '#0D0F12' : '#FFFFFF';
  const elevatedBg = isDark ? '#15181E' : '#F8F9FB';
  const secondaryBg = isDark ? '#1D222B' : '#EBEEF3';
  const fg = isDark ? '#F3F5F8' : '#111418';
  const mutedFg = isDark ? '#727C8C' : '#76808F';
  const secondaryFg = isDark ? '#9AA3B2' : '#5B6472';
  const hairline = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.10)';
  const strongBorder = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.16)';
  const accent = isDark ? '#0A84FF' : '#007AFF';
  const activeLine = isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.035)';
  const selection = isDark ? 'rgba(10, 132, 255, 0.28)' : 'rgba(0, 122, 255, 0.20)';
  const selectionMatch = isDark ? 'rgba(10, 132, 255, 0.16)' : 'rgba(0, 122, 255, 0.12)';
  const bracketBg = isDark ? 'rgba(10, 132, 255, 0.22)' : 'rgba(0, 122, 255, 0.14)';
  const bracketOutline = isDark ? 'rgba(10, 132, 255, 0.55)' : 'rgba(0, 122, 255, 0.45)';
  const snippetBg = isDark ? 'rgba(90, 200, 250, 0.14)' : 'rgba(0, 122, 255, 0.11)';

  return EditorView.theme(
    {
      '&': {
        height: '100%',
        backgroundColor: bg,
        color: fg,
        fontFamily: EDITOR_FONT_FAMILY,
        fontSize: `${clamped}px`,
      },
      '&.cm-focused': {
        outline: 'none',
      },
      '.cm-scroller': {
        overflow: 'auto',
        WebkitOverflowScrolling: 'touch',
        fontFamily: EDITOR_FONT_FAMILY,
        fontSize: `${clamped}px`,
        lineHeight: '1.55',
      },
      '.cm-content': {
        minHeight: '100%',
        padding: '10px 0 48px 0',
        caretColor: accent,
        fontFamily: EDITOR_FONT_FAMILY,
      },
      '.cm-line': {
        padding: '0 12px 0 8px',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: accent,
        borderLeftWidth: '2px',
      },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        {
          backgroundColor: selection,
        },
      '.cm-activeLine': {
        backgroundColor: activeLine,
      },
      '.cm-selectionMatch': {
        backgroundColor: selectionMatch,
        borderRadius: '2px',
      },
      '&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket': {
        backgroundColor: bracketBg,
        outline: `1px solid ${bracketOutline}`,
        borderRadius: '2px',
      },
      '.cm-gutters': {
        backgroundColor: bg,
        color: mutedFg,
        borderRight: `1px solid ${hairline}`,
        userSelect: 'none',
      },
      '.cm-activeLineGutter': {
        backgroundColor: activeLine,
        color: fg,
      },
      '.cm-lineNumbers .cm-gutterElement': {
        padding: '0 8px 0 10px',
        minWidth: '34px',
        fontVariantNumeric: 'tabular-nums',
      },
      '.cm-foldGutter .cm-gutterElement': {
        padding: '0 4px',
        minWidth: '18px',
        color: mutedFg,
      },
      '.cm-foldPlaceholder': {
        backgroundColor: secondaryBg,
        border: `1px solid ${hairline}`,
        color: secondaryFg,
        borderRadius: '4px',
        padding: '0 5px',
        margin: '0 2px',
      },
      '.cm-snippetField': {
        backgroundColor: snippetBg,
        borderBottom: `1.5px solid ${accent}`,
        borderRadius: '2px',
      },
      '.cm-snippetFieldPosition': {
        borderLeft: `2px solid ${accent}`,
        marginLeft: '-1px',
      },
      '.cm-tooltip': {
        backgroundColor: elevatedBg,
        border: `1px solid ${strongBorder}`,
        borderRadius: '10px',
        color: fg,
        boxShadow: isDark
          ? '0 8px 24px rgba(0, 0, 0, 0.45)'
          : '0 8px 24px rgba(15, 23, 42, 0.12)',
        overflow: 'hidden',
      },
      '.cm-tooltip-autocomplete > ul': {
        fontFamily: EDITOR_FONT_FAMILY,
        fontSize: '13px',
        maxHeight: '200px',
      },
      '.cm-tooltip-autocomplete > ul > li': {
        padding: '6px 10px',
        minHeight: '32px',
        display: 'flex',
        alignItems: 'center',
      },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: accent,
        color: '#FFFFFF',
      },
      '.cm-panels': {
        backgroundColor: elevatedBg,
        color: fg,
        borderColor: hairline,
      },
      '.cm-panels.cm-panels-top': {
        borderBottom: `1px solid ${hairline}`,
      },
      '.cm-panels.cm-panels-bottom': {
        borderTop: `1px solid ${hairline}`,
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
        backgroundColor: secondaryBg,
        color: fg,
        border: `1px solid ${strongBorder}`,
        borderRadius: '8px',
        padding: '6px 10px',
        minHeight: '36px',
        fontSize: '16px',
        fontFamily: EDITOR_FONT_FAMILY,
      },
      '.cm-panel.cm-search button': {
        backgroundColor: secondaryBg,
        backgroundImage: 'none',
        color: fg,
        border: `1px solid ${hairline}`,
        borderRadius: '8px',
        padding: '4px 10px',
        minHeight: '36px',
        minWidth: '36px',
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
        color: secondaryFg,
      },
    },
    { dark: isDark },
  );
}

export function createEditorTheme(mode: EditorThemeMode, fontSize: number): Extension {
  const highlight = mode === 'dark' ? darkHighlightStyle : lightHighlightStyle;
  return [createThemeExtension(mode, fontSize), syntaxHighlighting(highlight)];
}
