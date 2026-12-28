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

export const RU_LETTER_ROWS: readonly (readonly KeySpec[])[] = [
  [
    { id: 'ru-й', label: 'й', secondary: '!' },
    { id: 'ru-ц', label: 'ц', secondary: '@' },
    { id: 'ru-у', label: 'у', secondary: '#' },
    { id: 'ru-к', label: 'к', secondary: '$' },
    { id: 'ru-е', label: 'е', secondary: '%', variants: ['ё', 'е'] },
    { id: 'ru-н', label: 'н', secondary: '^' },
    { id: 'ru-г', label: 'г', secondary: '&' },
    { id: 'ru-ш', label: 'ш', secondary: '*' },
    { id: 'ru-щ', label: 'щ', secondary: '(' },
    { id: 'ru-з', label: 'з', secondary: ')' },
    { id: 'ru-х', label: 'х', secondary: '[', variants: ['ъ', 'х'] },
  ],
  [
    { id: 'ru-ф', label: 'ф', secondary: '~' },
    { id: 'ru-ы', label: 'ы', secondary: '-' },
    { id: 'ru-в', label: 'в', secondary: '_' },
    { id: 'ru-а', label: 'а', secondary: '+' },
    { id: 'ru-п', label: 'п', secondary: '=' },
    { id: 'ru-р', label: 'р', secondary: ']' },
    { id: 'ru-о', label: 'о', secondary: '{' },
    { id: 'ru-л', label: 'л', secondary: '}' },
    { id: 'ru-д', label: 'д', secondary: ';' },
    { id: 'ru-ж', label: 'ж', secondary: ':' },
    { id: 'ru-э', label: 'э', secondary: "'" },
  ],
  [
    { id: 'ru-я', label: 'я', secondary: '\\' },
    { id: 'ru-ч', label: 'ч', secondary: '|' },
    { id: 'ru-с', label: 'с', secondary: '"' },
    { id: 'ru-м', label: 'м', secondary: '<' },
    { id: 'ru-и', label: 'и', secondary: '>' },
    { id: 'ru-т', label: 'т', secondary: '?' },
    { id: 'ru-ь', label: 'ь', secondary: '/', variants: ['ъ', 'ь'] },
    { id: 'ru-б', label: 'б', secondary: ',' },
    { id: 'ru-ю', label: 'ю', secondary: '.' },
  ],
];

export const UK_LETTER_ROWS: readonly (readonly KeySpec[])[] = [
  [
    { id: 'uk-й', label: 'й', secondary: '!' },
    { id: 'uk-ц', label: 'ц', secondary: '@' },
    { id: 'uk-у', label: 'у', secondary: '#' },
    { id: 'uk-к', label: 'к', secondary: '$' },
    { id: 'uk-е', label: 'е', secondary: '%' },
    { id: 'uk-н', label: 'н', secondary: '^' },
    { id: 'uk-г', label: 'г', secondary: '&', variants: ['ґ', 'г'] },
    { id: 'uk-ш', label: 'ш', secondary: '*' },
    { id: 'uk-щ', label: 'щ', secondary: '(' },
    { id: 'uk-з', label: 'з', secondary: ')' },
    { id: 'uk-х', label: 'х', secondary: '[', variants: ['ї', 'х'] },
  ],
  [
    { id: 'uk-ф', label: 'ф', secondary: '~' },
    { id: 'uk-і', label: 'і', secondary: '-', variants: ['ї', 'і'] },
    { id: 'uk-в', label: 'в', secondary: '_' },
    { id: 'uk-а', label: 'а', secondary: '+' },
    { id: 'uk-п', label: 'п', secondary: '=' },
    { id: 'uk-р', label: 'р', secondary: ']' },
    { id: 'uk-о', label: 'о', secondary: '{' },
    { id: 'uk-л', label: 'л', secondary: '}' },
    { id: 'uk-д', label: 'д', secondary: ';' },
    { id: 'uk-ж', label: 'ж', secondary: ':' },
    { id: 'uk-є', label: 'є', secondary: "'" },
  ],
  [
    { id: 'uk-я', label: 'я', secondary: '\\' },
    { id: 'uk-ч', label: 'ч', secondary: '|' },
    { id: 'uk-с', label: 'с', secondary: '"' },
    { id: 'uk-м', label: 'м', secondary: '<' },
    { id: 'uk-и', label: 'и', secondary: '>' },
    { id: 'uk-т', label: 'т', secondary: '?' },
    { id: 'uk-ь', label: 'ь', secondary: '/', variants: ["'", 'ь'] },
    { id: 'uk-б', label: 'б', secondary: ',' },
    { id: 'uk-ю', label: 'ю', secondary: '.' },
  ],
];

export function getLetterRowsForLayout(layout: KeyboardLayoutId): readonly (readonly KeySpec[])[] {
  if (layout === 'ru') return RU_LETTER_ROWS;
  if (layout === 'uk') return UK_LETTER_ROWS;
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
