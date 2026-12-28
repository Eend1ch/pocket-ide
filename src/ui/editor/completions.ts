export interface CompletionChip {
  label: string;
  insert: string;
  replaceFrom: number;
  replaceTo: number;
}

export const LANG_KEYWORDS: Record<string, readonly string[]> = {
  python: [
    'def', 'return', 'if', 'elif', 'else', 'for', 'while', 'in', 'range', 'print',
    'input', 'len', 'list', 'dict', 'set', 'tuple', 'str', 'int', 'float', 'bool',
    'True', 'False', 'None', 'import', 'from', 'as', 'class', 'self', 'try',
    'except', 'finally', 'with', 'pass', 'break', 'continue', 'and', 'or', 'not',
    'lambda', 'yield', 'append',
  ],
  cpp: [
    'int', 'double', 'float', 'char', 'bool', 'void', 'auto', 'const', 'struct',
    'class', 'public', 'private', 'return', 'if', 'else', 'for', 'while', 'switch',
    'case', 'break', 'continue', 'namespace', 'using', 'std', 'cout', 'cin', 'endl',
    'vector', 'string', 'include', 'true', 'false', 'nullptr', 'size_t',
  ],
  typescript: [
    'const', 'let', 'function', 'return', 'if', 'else', 'for', 'while', 'type',
    'interface', 'export', 'import', 'from', 'async', 'await', 'try', 'catch',
    'console', 'string', 'number', 'boolean', 'Array', 'Promise', 'true', 'false',
    'null', 'undefined', 'class', 'new',
  ],
  javascript: [
    'const', 'let', 'function', 'return', 'if', 'else', 'for', 'while', 'export',
    'import', 'from', 'async', 'await', 'try', 'catch', 'console', 'document',
    'window', 'Array', 'Object', 'Promise', 'true', 'false', 'null', 'undefined',
    'class', 'new',
  ],
  html: [
    'div', 'span', 'button', 'input', 'form', 'section', 'header', 'footer',
    'main', 'script', 'style', 'class', 'id', 'href', 'src', 'type', 'aria-label',
  ],
  css: [
    'display', 'flex', 'grid', 'color', 'background', 'padding', 'margin', 'width',
    'height', 'border', 'border-radius', 'font-size', 'font-weight', 'gap',
    'align-items', 'justify-content', 'position', 'overflow',
  ],
};

const PREFIX_RE = /[A-Za-z_][A-Za-z0-9_]*$/;
const IDENT_SCAN_RE = /[A-Za-z_][A-Za-z0-9_]{1,39}/g;

export function computeCompletionChips(
  doc: string,
  cursorPos: number,
  lang: string,
  maxItems = 6,
): CompletionChip[] {
  const safePos = Math.max(0, Math.min(cursorPos, doc.length));
  const lookbackStart = Math.max(0, safePos - 64);
  const before = doc.slice(lookbackStart, safePos);
  const match = before.match(PREFIX_RE);
  if (!match) return [];

  const prefix = match[0];
  if (prefix.length < 1) return [];
  const replaceFrom = safePos - prefix.length;
  const prefixLower = prefix.toLowerCase();

  const normalizedLang = lang.trim().toLowerCase();
  const baseWords =
    LANG_KEYWORDS[normalizedLang] ??
    (normalizedLang === 'c'
      ? LANG_KEYWORDS.cpp!
      : normalizedLang === 'web'
        ? LANG_KEYWORDS.html!
        : []);

  const candidates = new Set<string>();
  for (const word of baseWords) {
    candidates.add(word);
  }

  const scanSlice = doc.length > 32_768 ? doc.slice(0, 32_768) : doc;
  IDENT_SCAN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IDENT_SCAN_RE.exec(scanSlice)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (start <= safePos && end >= safePos) continue;
    candidates.add(m[0]);
  }

  const exactPrefix: string[] = [];
  const foldPrefix: string[] = [];

  for (const word of candidates) {
    if (word === prefix) continue;
    if (word.startsWith(prefix)) {
      exactPrefix.push(word);
    } else if (word.toLowerCase().startsWith(prefixLower)) {
      foldPrefix.push(word);
    }
  }

  exactPrefix.sort((a, b) => a.length - b.length || a.localeCompare(b));
  foldPrefix.sort((a, b) => a.length - b.length || a.localeCompare(b));

  const ranked = [...exactPrefix, ...foldPrefix].slice(0, maxItems);
  return ranked.map((label) => ({
    label,
    insert: label,
    replaceFrom,
    replaceTo: safePos,
  }));
}
