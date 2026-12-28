export type KeyboardLayoutId = 'en' | 'ru' | 'uk';
export type ShiftState = 'off' | 'once' | 'caps';

export interface KeySpec {
  id: string;
  label: string;
  secondary?: string;
  variants?: string[];
}

export const DIGITS_ROW: readonly KeySpec[] = [
  '1', '2', '3', '4', '5', '6', '7', '8', '9', '0',
].map((d) => ({ id: `d-${d}`, label: d }));

const LANG_SYMBOLS: Record<string, readonly string[]> = {
  python: [':', '(', ')', '[', ']', '"', "'", '=', '_', '#'],
  cpp: ['{', '}', '(', ')', ';', ':', '*', '&', '=', '#'],
  c: ['{', '}', '(', ')', ';', ':', '*', '&', '=', '#'],
  typescript: ['{', '}', '(', ')', '[', ']', '=', ';', '"', "'"],
  javascript: ['{', '}', '(', ')', '[', ']', '=', ';', '"', "'"],
  web: ['<', '>', '/', '=', '"', "'", '{', '}', '(', ')'],
  html: ['<', '>', '/', '=', '"', "'", '{', '}', '(', ')'],
  css: ['{', '}', ':', ';', '(', ')', '#', '.', '-', '"'],
  default: ['(', ')', '{', '}', '[', ']', '"', "'", '=', ':'],
};

const SYMBOL_VARIANTS: Record<string, string[]> = {
  '(': ['()', '(', ')'],
  ')': [')', '()'],
  '[': ['[]', '[', ']'],
  ']': [']', '[]'],
  '{': ['{}', '{', '}'],
  '}': ['}', '{}'],
  '"': ['""', '"', "'", '`'],
  "'": ["''", "'", '"', '`'],
  '=': ['==', '!=', '<=', '>=', '=>'],
  ':': ['::', ':=', ':'],
  '<': ['<<', '<=', '<>'],
  '>': ['>>', '>='],
  '/': ['//', '/*', '/>'],
  '-': ['->', '--', '-='],
  '+': ['++', '+='],
  '&': ['&&', '&'],
  '|': ['||', '|'],
  '!': ['!=', '!'],
};

export function getKeyboardSymbolsForLang(lang: string): KeySpec[] {
  const key = lang.trim().toLowerCase();
  const list = LANG_SYMBOLS[key] ?? LANG_SYMBOLS.default!;
  return list.map((label, idx) => ({
    id: `sym-bar-${idx}-${label}`,
    label,
    ...(SYMBOL_VARIANTS[label] ? { variants: SYMBOL_VARIANTS[label] } : {}),
  }));
}

export const EN_LETTER_ROWS: readonly (readonly KeySpec[])[] = [
  [
    { id: 'q', label: 'q', secondary: '!' },
    { id: 'w', label: 'w', secondary: '@' },
    { id: 'e', label: 'e', secondary: '#', variants: ['é', 'è', 'ê', 'ë'] },
    { id: 'r', label: 'r', secondary: '$' },
    { id: 't', label: 't', secondary: '%' },
    { id: 'y', label: 'y', secondary: '^' },
    { id: 'u', label: 'u', secondary: '&', variants: ['ú', 'ù', 'ü'] },
    { id: 'i', label: 'i', secondary: '*' },
    { id: 'o', label: 'o', secondary: '(', variants: ['ó', 'ò', 'ö'] },
    { id: 'p', label: 'p', secondary: ')' },
  ],
  [
    { id: 'a', label: 'a', secondary: '~', variants: ['á', 'à', 'â', 'ä'] },
    { id: 's', label: 's', secondary: '-', variants: ['ß'] },
    { id: 'd', label: 'd', secondary: '_' },
    { id: 'f', label: 'f', secondary: '+' },
    { id: 'g', label: 'g', secondary: '=' },
    { id: 'h', label: 'h', secondary: '[' },
    { id: 'j', label: 'j', secondary: ']' },
    { id: 'k', label: 'k', secondary: '{' },
    { id: 'l', label: 'l', secondary: '}' },
  ],
  [
    { id: 'z', label: 'z', secondary: '\\' },
    { id: 'x', label: 'x', secondary: '|' },
    { id: 'c', label: 'c', secondary: ';', variants: ['ç'] },
    { id: 'v', label: 'v', secondary: ':' },
    { id: 'b', label: 'b', secondary: "'" },
    { id: 'n', label: 'n', secondary: '"', variants: ['ñ'] },
    { id: 'm', label: 'm', secondary: '/' },
  ],
];

export const SYMBOLS_PAGE_ROWS: readonly (readonly KeySpec[])[] = [
  [
    { id: 's-!', label: '!', secondary: '!=' },
    { id: 's-@', label: '@' },
    { id: 's-#', label: '#' },
    { id: 's-$', label: '$' },
    { id: 's-%', label: '%' },
    { id: 's-^', label: '^' },
    { id: 's-&', label: '&', secondary: '&&' },
    { id: 's-*', label: '*', secondary: '**' },
    { id: 's-(', label: '(', variants: ['()', '(', ')'] },
    { id: 's-)', label: ')', variants: [')', '()'] },
  ],
  [
    { id: 's--', label: '-', secondary: '->', variants: ['->', '--', '-='] },
    { id: 's-_', label: '_' },
    { id: 's-=', label: '=', secondary: '==', variants: ['==', '!=', '<=', '>=', '=>'] },
    { id: 's-+', label: '+', secondary: '+=', variants: ['++', '+='] },
    { id: 's-[', label: '[', variants: ['[]', '[', ']'] },
    { id: 's-]', label: ']', variants: [']', '[]'] },
    { id: 's-{', label: '{', variants: ['{}', '{', '}'] },
    { id: 's-}', label: '}', variants: ['}', '{}'] },
    { id: 's-\\', label: '\\', secondary: '/' },
  ],
  [
    { id: 's-~', label: '~', secondary: '`' },
    { id: 's-|', label: '|', secondary: '||' },
    { id: 's-;', label: ';', secondary: '::' },
    { id: 's-:', label: ':', secondary: ':=', variants: ['::', ':=', ':'] },
    { id: 's-,', label: ',', secondary: '<', variants: ['<', '<=', '<<'] },
    { id: 's-.', label: '.', secondary: '>', variants: ['>', '>=', '>>'] },
    { id: 's-?', label: '?', secondary: '//', variants: ['"', "'", '`', '//'] },
  ],
];

export function getLetterRowsForLayout(_layout: KeyboardLayoutId): readonly (readonly KeySpec[])[] {
  return EN_LETTER_ROWS;
}

export function getLayoutShortLabel(layout: KeyboardLayoutId): string {
  if (layout === 'ru') return 'RU';
  if (layout === 'uk') return 'UK';
  return 'EN';
}

export function nextShiftState(
  current: ShiftState,
  nowMs: number,
  lastTapMs: number,
  doubleTapWindowMs = 350,
): { state: ShiftState; lastTapMs: number } {
  if (current === 'caps') {
    return { state: 'off', lastTapMs: nowMs };
  }
  if (current === 'once' && nowMs - lastTapMs <= doubleTapWindowMs) {
    return { state: 'caps', lastTapMs: nowMs };
  }
  if (current === 'once') {
    return { state: 'off', lastTapMs: nowMs };
  }
  return { state: 'once', lastTapMs: nowMs };
}

export function resolveKeyChar(label: string, shift: ShiftState): string {
  if (shift === 'off') return label;
  return label.toUpperCase();
}
