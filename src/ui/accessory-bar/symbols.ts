export interface SymbolVariant {
  label: string;
  insert: string;
}

export interface SymbolButton {
  label: string;
  insert: string;
  variants?: SymbolVariant[];
}

export const BASE_SYMBOL_LABELS = [
  '{',
  '}',
  '(',
  ')',
  '[',
  ']',
  ';',
  '<',
  '>',
  '=',
  '"',
  "'",
  ':',
  'Tab',
] as const;

const SYMBOL_CATALOG: Record<string, Omit<SymbolButton, 'variants'> & { variants?: SymbolVariant[] }> = {
  '{': {
    label: '{',
    insert: '{',
    variants: [
      { label: '{}', insert: '{}' },
      { label: '{', insert: '{' },
      { label: '}', insert: '}' },
    ],
  },
  '}': {
    label: '}',
    insert: '}',
    variants: [
      { label: '}', insert: '}' },
      { label: '{}', insert: '{}' },
    ],
  },
  '(': {
    label: '(',
    insert: '(',
    variants: [
      { label: '()', insert: '()' },
      { label: '(', insert: '(' },
      { label: ')', insert: ')' },
    ],
  },
  ')': {
    label: ')',
    insert: ')',
    variants: [
      { label: ')', insert: ')' },
      { label: '()', insert: '()' },
    ],
  },
  '[': {
    label: '[',
    insert: '[',
    variants: [
      { label: '[]', insert: '[]' },
      { label: '[', insert: '[' },
      { label: ']', insert: ']' },
    ],
  },
  ']': {
    label: ']',
    insert: ']',
    variants: [
      { label: ']', insert: ']' },
      { label: '[]', insert: '[]' },
    ],
  },
  ';': {
    label: ';',
    insert: ';',
  },
  '<': {
    label: '<',
    insert: '<',
    variants: [
      { label: '<<', insert: '<<' },
      { label: '<=', insert: '<=' },
      { label: '<>', insert: '<>' },
      { label: '<', insert: '<' },
    ],
  },
  '>': {
    label: '>',
    insert: '>',
    variants: [
      { label: '>>', insert: '>>' },
      { label: '>=', insert: '>=' },
      { label: '>', insert: '>' },
    ],
  },
  '=': {
    label: '=',
    insert: '=',
    variants: [
      { label: '==', insert: '==' },
      { label: '!=', insert: '!=' },
      { label: '=>', insert: '=>' },
      { label: '<=', insert: '<=' },
      { label: '>=', insert: '>=' },
      { label: '===', insert: '===' },
    ],
  },
  '"': {
    label: '"',
    insert: '"',
    variants: [
      { label: '""', insert: '""' },
      { label: '"', insert: '"' },
      { label: "'", insert: "'" },
      { label: '`', insert: '`' },
    ],
  },
  "'": {
    label: "'",
    insert: "'",
    variants: [
      { label: "''", insert: "''" },
      { label: "'", insert: "'" },
      { label: '"', insert: '"' },
      { label: '`', insert: '`' },
    ],
  },
  ':': {
    label: ':',
    insert: ':',
    variants: [
      { label: '::', insert: '::' },
      { label: ':=', insert: ':=' },
      { label: ':', insert: ':' },
    ],
  },
  '-': {
    label: '-',
    insert: '-',
    variants: [
      { label: '->', insert: '->' },
      { label: '--', insert: '--' },
      { label: '-=', insert: '-=' },
      { label: '-', insert: '-' },
    ],
  },
  '+': {
    label: '+',
    insert: '+',
    variants: [
      { label: '++', insert: '++' },
      { label: '+=', insert: '+=' },
      { label: '+', insert: '+' },
    ],
  },
  '/': {
    label: '/',
    insert: '/',
    variants: [
      { label: '//', insert: '//' },
      { label: '/*', insert: '/**/' },
      { label: '/>', insert: '/>' },
      { label: '/', insert: '/' },
    ],
  },
  '&': {
    label: '&',
    insert: '&',
    variants: [
      { label: '&&', insert: '&&' },
      { label: '&', insert: '&' },
    ],
  },
  '|': {
    label: '|',
    insert: '|',
    variants: [
      { label: '||', insert: '||' },
      { label: '|', insert: '|' },
    ],
  },
  '->': { label: '->', insert: '->' },
  '::': { label: '::', insert: '::' },
  '<<': { label: '<<', insert: '<<' },
  '=>': { label: '=>', insert: '=>' },
  '*': { label: '*', insert: '*' },
  _: { label: '_', insert: '_' },
  '#': { label: '#', insert: '#' },
  '?': { label: '?', insert: '?' },
  '!': { label: '!', insert: '!' },
  '.': { label: '.', insert: '.' },
  ',': { label: ',', insert: ',' },
  '\\': { label: '\\', insert: '\\' },
  '`': { label: '`', insert: '`' },
  '$': { label: '$', insert: '$' },
  '%': { label: '%', insert: '%' },
  '~': { label: '~', insert: '~' },
  '^': { label: '^', insert: '^' },
  '@': { label: '@', insert: '@' },
};

export const ALL_CODE_SYMBOLS = [
  '{', '}', '(', ')', '[', ']', '<', '>', '=', '"', "'", '`', ':', ';', ',', '.',
  '-', '+', '*', '/', '%', '&', '|', '^', '~', '!', '?', '_', '#', '@', '$', '\\',
] as const;

type NormalizedLang =
  | 'cpp'
  | 'python'
  | 'typescript'
  | 'javascript'
  | 'web'
  | 'css'
  | 'text';

function normalizeSymbolLang(lang: string): NormalizedLang {
  switch (lang.trim().toLowerCase()) {
    case 'cpp':
    case 'c++':
    case 'c':
    case 'h':
    case 'hpp':
    case 'cc':
    case 'cxx':
      return 'cpp';
    case 'python':
    case 'py':
      return 'python';
    case 'typescript':
    case 'ts':
    case 'tsx':
      return 'typescript';
    case 'javascript':
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'web':
    case 'html':
    case 'htm':
      return 'web';
    case 'css':
      return 'css';
    default:
      return 'text';
  }
}

const LANG_ORDERS: Record<NormalizedLang, readonly string[]> = {
  cpp: [
    'Tab',
    '{',
    '}',
    '(',
    ')',
    ';',
    '::',
    '->',
    '<<',
    '&',
    '*',
    '[',
    ']',
    '<',
    '>',
    '=',
    '"',
    "'",
    ':',
    '#',
    '-',
    '+',
    '/',
    ',',
    '.',
    '!',
    '|',
    '\\',
  ],
  python: [
    'Tab',
    ':',
    '_',
    '#',
    '->',
    '(',
    ')',
    '[',
    ']',
    '{',
    '}',
    '=',
    '"',
    "'",
    '<',
    '>',
    ';',
    '-',
    '+',
    '*',
    '/',
    ',',
    '.',
    '!',
    '|',
    '\\',
  ],
  typescript: [
    'Tab',
    '<',
    '>',
    '/',
    '=',
    '"',
    '{',
    '}',
    '(',
    ')',
    ';',
    '=>',
    ':',
    "'",
    '[',
    ']',
    '&',
    '|',
    '?',
    '-',
    '+',
    '*',
    '`',
    '$',
    ',',
    '.',
    '!',
    '\\',
  ],
  javascript: [
    'Tab',
    '{',
    '}',
    '(',
    ')',
    ';',
    '=>',
    '=',
    '"',
    "'",
    '[',
    ']',
    '<',
    '>',
    ':',
    '/',
    '&',
    '|',
    '?',
    '-',
    '+',
    '*',
    '`',
    '$',
    ',',
    '.',
    '!',
    '\\',
  ],
  web: [
    'Tab',
    '<',
    '>',
    '/',
    '=',
    '"',
    "'",
    '{',
    '}',
    '(',
    ')',
    ';',
    '=>',
    ':',
    '[',
    ']',
    '-',
    '!',
    ',',
    '.',
    '#',
    '\\',
  ],
  css: [
    'Tab',
    '{',
    '}',
    ':',
    ';',
    '(',
    ')',
    '[',
    ']',
    '#',
    '.',
    '-',
    '"',
    "'",
    '=',
    '<',
    '>',
    '/',
    '%',
    ',',
    '!',
    '\\',
  ],
  text: [
    'Tab',
    '{',
    '}',
    '(',
    ')',
    '[',
    ']',
    ';',
    '<',
    '>',
    '=',
    '"',
    "'",
    ':',
    '-',
    '/',
    ',',
    '.',
    '!',
    '\\',
  ],
};

function cloneSymbol(entry: SymbolButton): SymbolButton {
  return entry.variants
    ? {
        label: entry.label,
        insert: entry.insert,
        variants: entry.variants.map((v) => ({ ...v })),
      }
    : { label: entry.label, insert: entry.insert };
}

export function getSymbolsForLang(lang: string): SymbolButton[] {
  const normalized = normalizeSymbolLang(lang);
  const tabInsert = normalized === 'python' ? '    ' : '  ';
  const order = LANG_ORDERS[normalized];

  const seen = new Set<string>();
  const result: SymbolButton[] = [];

  for (const label of [...order, ...ALL_CODE_SYMBOLS]) {
    if (seen.has(label)) continue;
    seen.add(label);

    if (label === 'Tab') {
      result.push({ label: 'Tab', insert: tabInsert });
      continue;
    }

    const entry = SYMBOL_CATALOG[label];
    if (entry) {
      result.push(cloneSymbol(entry));
    }
  }

  return result;
}
