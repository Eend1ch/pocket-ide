export interface SmartEnterResult {
  insert: string;
  cursorOffset: number;
}

export interface AccessoryEditResult {
  from: number;
  to: number;
  insert: string;
  cursorOffset: number;
}

const OPEN_TO_CLOSE: Record<string, string> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '"': '"',
  "'": "'",
  '`': '`',
};

const CLOSE_CHARS: ReadonlySet<string> = new Set([')', ']', '}', '"', "'", '`']);

const PRE_PAIRED_TOKENS = new Set(['()', '[]', '{}', '""', "''", '``', '<>']);

/**
 * Normalizes typography substitutions injected by mobile virtual keyboards
 * (iOS Smart Punctuation quotes/dashes and non-breaking spaces) back into
 * ASCII source characters.
 */
export function normalizeSmartPunctuation(text: string): string {
  if (!text) return text;
  return text
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2014/g, '--')
    .replace(/\u2013/g, '-')
    .replace(/\u00A0/g, ' ');
}

/**
 * Computes mobile-friendly indentation on Enter inside CodeMirror, supporting
 * between-delimiter block expansion (`{|} -> {\n  |\n}`), Python `:` blocks,
 * and C-style `{`/`(`/`[` openers. Returns null to fall back to CodeMirror defaults
 * when no special rule applies on an unindented line.
 */
export function computeSmartEnterIndent(
  lineText: string,
  col: number,
  lang: string,
): SmartEnterResult | null {
  const safeCol = Math.max(0, Math.min(col, lineText.length));
  const before = lineText.slice(0, safeCol);
  const after = lineText.slice(safeCol);
  const baseIndent = before.match(/^[ \t]*/)?.[0] ?? '';
  const step = lang === 'python' ? '    ' : '  ';

  const beforeChar = before.trimEnd().slice(-1);
  const afterTrimmed = after.trimStart();
  const afterChar = afterTrimmed.slice(0, 1);

  if (
    (beforeChar === '{' && afterChar === '}') ||
    (beforeChar === '(' && afterChar === ')') ||
    (beforeChar === '[' && afterChar === ']')
  ) {
    const inner = `\n${baseIndent}${step}`;
    const tail = `\n${baseIndent}`;
    return {
      insert: inner + tail,
      cursorOffset: inner.length,
    };
  }

  const trimmedBefore = before.trimEnd();
  if (lang === 'python' && trimmedBefore.endsWith(':')) {
    const insert = `\n${baseIndent}${step}`;
    return { insert, cursorOffset: insert.length };
  }

  if (/[{\[(]$/.test(trimmedBefore)) {
    const insert = `\n${baseIndent}${step}`;
    return { insert, cursorOffset: insert.length };
  }

  if (baseIndent.length > 0) {
    const insert = `\n${baseIndent}`;
    return { insert, cursorOffset: insert.length };
  }

  return null;
}

/**
 * Computes replacement + cursor placement when inserting from the Accessory Bar:
 * - auto-closes `(`, `[`, `{`, `"`, `'` when the following character is empty or a boundary
 * - wraps an active selection with balanced delimiters
 * - skips over a matching closing bracket/quote if the cursor is already immediately before it
 * - positions the cursor inside two-character pair snippets (`{}`, `()`, `[]`, `""`)
 */
export function applyAccessoryInsert(
  doc: string,
  from: number,
  to: number,
  rawText: string,
): AccessoryEditResult {
  const text = normalizeSmartPunctuation(rawText);

  if (from === to && PRE_PAIRED_TOKENS.has(text)) {
    return {
      from,
      to,
      insert: text,
      cursorOffset: 1,
    };
  }

  if (from !== to && text.length === 1 && OPEN_TO_CLOSE[text]) {
    const closer = OPEN_TO_CLOSE[text]!;
    const selected = doc.slice(from, to);
    const wrapped = `${text}${selected}${closer}`;
    return {
      from,
      to,
      insert: wrapped,
      cursorOffset: wrapped.length,
    };
  }

  const nextChar = doc.slice(from, from + 1);
  if (from === to && CLOSE_CHARS.has(text) && nextChar === text) {
    return {
      from: from + 1,
      to: from + 1,
      insert: '',
      cursorOffset: 0,
    };
  }

  if (from === to && text.length === 1 && OPEN_TO_CLOSE[text]) {
    const closer = OPEN_TO_CLOSE[text]!;
    const canClose = !nextChar || /[\s)\]}\.,;:]/.test(nextChar);
    if (canClose) {
      return {
        from,
        to,
        insert: `${text}${closer}`,
        cursorOffset: 1,
      };
    }
  }

  return {
    from,
    to,
    insert: text,
    cursorOffset: text.length,
  };
}

/**
 * Detects coarse touch devices (iOS/iPadOS/Android) where keeping the native WebKit
 * selection overlay yields better loupe and selection-handle behavior than hiding it
 * behind CodeMirror's custom drawSelection().
 */
export function isTouchCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false;
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  ) {
    return true;
  }
  if (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) {
    return true;
  }
  return false;
}
