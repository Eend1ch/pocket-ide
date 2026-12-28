import { LANG_KEYWORDS } from './completions';
import { scanSyntaxSpans } from './lang-context';

export interface WrongLayoutSuggestion {
  from: number;
  to: number;
  original: string;
  replacement: string;
}

export interface HomoglyphIssue {
  from: number;
  to: number;
  original: string;
  fixed: string;
  charRanges: Array<{ from: number; to: number }>;
}

const CYR_TO_LAT_KEY: Record<string, string> = {
  'й': 'q', 'ц': 'w', 'у': 'e', 'к': 'r', 'е': 't', 'н': 'y', 'г': 'u', 'ш': 'i', 'щ': 'o', 'з': 'p', 'х': '[', 'ъ': ']',
  'ф': 'a', 'ы': 's', 'в': 'd', 'а': 'f', 'п': 'g', 'р': 'h', 'о': 'j', 'л': 'k', 'д': 'l', 'ж': ';', 'э': "'",
  'я': 'z', 'ч': 'x', 'с': 'c', 'м': 'v', 'и': 'b', 'т': 'n', 'ь': 'm', 'б': ',', 'ю': '.', 'ё': '`',
  'і': 's', 'ї': ']', 'є': "'", 'ґ': '\\',
};

const HOMOGLYPH_MAP: Record<string, string> = {
  'а': 'a', 'А': 'A',
  'с': 'c', 'С': 'C',
  'е': 'e', 'Е': 'E',
  'о': 'o', 'О': 'O',
  'р': 'p', 'Р': 'P',
  'х': 'x', 'Х': 'X',
  'у': 'y', 'У': 'Y',
  'к': 'k', 'К': 'K',
  'м': 'm', 'М': 'M',
  'т': 't', 'Т': 'T',
  'н': 'h', 'Н': 'H',
  'в': 'b', 'В': 'B',
  'і': 'i', 'І': 'I',
};

const CYRILLIC_WORD_RE = /[А-Яа-яЁёІіЇїЄєҐґ]+$/;
const CODE_IDENT_RE = /[A-Za-z_А-Яа-яЁёІіЇїЄєҐґ][A-Za-z0-9_А-Яа-яЁёІіЇїЄєҐґ]*/g;
const LATIN_IDENT_RE = /[A-Za-z_][A-Za-z0-9_]{1,39}/g;
const VALID_ASCII_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function mapCyrillicToQwerty(word: string): string {
  let out = '';
  for (const ch of word) {
    const lower = ch.toLowerCase();
    const mapped = CYR_TO_LAT_KEY[lower];
    if (!mapped) {
      out += ch;
    } else {
      out += ch !== lower ? mapped.toUpperCase() : mapped;
    }
  }
  return out;
}

function getKnownWordsForLang(doc: string, lang: string): Set<string> {
  const norm = lang.trim().toLowerCase();
  const base =
    LANG_KEYWORDS[norm] ??
    (norm === 'c'
      ? LANG_KEYWORDS.cpp!
      : norm === 'web'
        ? LANG_KEYWORDS.html!
        : []);
  const set = new Set<string>(base);
  const slice = doc.length > 32_768 ? doc.slice(0, 32_768) : doc;
  LATIN_IDENT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LATIN_IDENT_RE.exec(slice)) !== null) {
    set.add(m[0]);
  }
  return set;
}

export function findWrongLayoutSuggestion(
  doc: string,
  cursorPos: number,
  lang: string,
): WrongLayoutSuggestion | null {
  const safePos = Math.max(0, Math.min(cursorPos, doc.length));
  if (safePos === 0) return null;

  const spans = scanSyntaxSpans(doc, lang, safePos);
  const last = spans[spans.length - 1];
  if (!last || last.zone !== 'code' || safePos < last.from || safePos > last.to) {
    return null;
  }

  const lookbackStart = Math.max(last.from, safePos - 48);
  const before = doc.slice(lookbackStart, safePos);
  const match = before.match(CYRILLIC_WORD_RE);
  if (!match) return null;

  const original = match[0];
  if (original.length < 2) return null;

  const mapped = mapCyrillicToQwerty(original);
  if (!VALID_ASCII_IDENT_RE.test(mapped)) return null;

  const known = getKnownWordsForLang(doc, lang);
  if (known.has(mapped)) {
    return { from: safePos - original.length, to: safePos, original, replacement: mapped };
  }
  const lower = mapped.toLowerCase();
  for (const candidate of known) {
    if (candidate.toLowerCase() === lower) {
      return { from: safePos - original.length, to: safePos, original, replacement: candidate };
    }
  }
  return null;
}

export function findHomoglyphIssues(doc: string, lang: string): HomoglyphIssue[] {
  if (!doc) return [];
  const spans = scanSyntaxSpans(doc, lang, doc.length);
  const issues: HomoglyphIssue[] = [];

  for (const span of spans) {
    if (span.zone !== 'code') continue;
    const text = doc.slice(span.from, span.to);
    CODE_IDENT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = CODE_IDENT_RE.exec(text)) !== null) {
      const original = m[0];
      let hasHomoglyph = false;
      let valid = true;
      let fixed = '';
      const charRanges: Array<{ from: number; to: number }> = [];
      const baseOffset = span.from + m.index;

      for (let idx = 0; idx < original.length; idx += 1) {
        const ch = original[idx]!;
        const replacement = HOMOGLYPH_MAP[ch];
        if (replacement) {
          hasHomoglyph = true;
          fixed += replacement;
          charRanges.push({ from: baseOffset + idx, to: baseOffset + idx + 1 });
        } else if (/[A-Za-z0-9_]/.test(ch)) {
          fixed += ch;
        } else {
          valid = false;
          break;
        }
      }

      if (hasHomoglyph && valid && VALID_ASCII_IDENT_RE.test(fixed)) {
        issues.push({
          from: baseOffset,
          to: baseOffset + original.length,
          original,
          fixed,
          charRanges,
        });
      }
    }
  }

  return issues;
}
