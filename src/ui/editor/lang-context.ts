import type { KeyboardTextLang } from '../../core/meta/types';
import type { KeyboardLayoutId } from '../keyboard/layouts';

export type SyntaxZone = 'code' | 'comment' | 'string';

export interface CodeSpan {
  from: number;
  to: number;
  zone: SyntaxZone;
}

function normalizeLang(lang: string): 'python' | 'html' | 'css' | 'clike' {
  const k = lang.trim().toLowerCase();
  if (k === 'python' || k === 'py') return 'python';
  if (k === 'html' || k === 'htm' || k === 'web') return 'html';
  if (k === 'css') return 'css';
  return 'clike';
}

/**
 * Lightweight single-pass lexer that yields syntax spans (code, comment, string)
 * for Python, C/C++/JS/TS, HTML, and CSS without allocating per-character records.
 */
export function scanSyntaxSpans(doc: string, lang: string, stopAt = doc.length): CodeSpan[] {
  const kind = normalizeLang(lang);
  const limit = Math.min(doc.length, Math.max(0, stopAt));
  const spans: CodeSpan[] = [];
  let i = 0;
  let codeStart = 0;

  const flushCode = (end: number) => {
    if (end > codeStart) {
      spans.push({ from: codeStart, to: end, zone: 'code' });
    }
  };

  while (i < limit) {
    const ch = doc[i]!;
    const next = doc[i + 1] ?? '';

    if (kind === 'python') {
      if (ch === '#') {
        flushCode(i);
        const start = i;
        while (i < doc.length && doc[i] !== '\n') i += 1;
        spans.push({ from: start, to: i, zone: 'comment' });
        codeStart = i;
        continue;
      }
      if (ch === '"' || ch === "'") {
        flushCode(i);
        const start = i;
        const triple = doc.slice(i, i + 3) === ch.repeat(3);
        if (triple) {
          i += 3;
          const endSeq = ch.repeat(3);
          while (i < doc.length) {
            if (doc[i] === '\\') {
              i += 2;
              continue;
            }
            if (doc.slice(i, i + 3) === endSeq) {
              i += 3;
              break;
            }
            i += 1;
          }
        } else {
          i += 1;
          while (i < doc.length) {
            if (doc[i] === '\\') {
              i += 2;
              continue;
            }
            if (doc[i] === ch) {
              i += 1;
              break;
            }
            if (doc[i] === '\n') {
              break;
            }
            i += 1;
          }
        }
        spans.push({ from: start, to: i, zone: 'string' });
        codeStart = i;
        continue;
      }
    } else if (kind === 'html') {
      if (doc.slice(i, i + 4) === '<!--') {
        flushCode(i);
        const start = i;
        const closeIdx = doc.indexOf('-->', i + 4);
        i = closeIdx === -1 ? doc.length : closeIdx + 3;
        spans.push({ from: start, to: i, zone: 'comment' });
        codeStart = i;
        continue;
      }
      if (ch === '"' || ch === "'") {
        flushCode(i);
        const start = i;
        i += 1;
        while (i < doc.length) {
          if (doc[i] === '\\') {
            i += 2;
            continue;
          }
          if (doc[i] === ch) {
            i += 1;
            break;
          }
          i += 1;
        }
        spans.push({ from: start, to: i, zone: 'string' });
        codeStart = i;
        continue;
      }
    } else {
      // C/C++/JS/TS and CSS
      if (kind === 'clike' && ch === '/' && next === '/') {
        flushCode(i);
        const start = i;
        while (i < doc.length && doc[i] !== '\n') i += 1;
        spans.push({ from: start, to: i, zone: 'comment' });
        codeStart = i;
        continue;
      }
      if (ch === '/' && next === '*') {
        flushCode(i);
        const start = i;
        const closeIdx = doc.indexOf('*/', i + 2);
        i = closeIdx === -1 ? doc.length : closeIdx + 2;
        spans.push({ from: start, to: i, zone: 'comment' });
        codeStart = i;
        continue;
      }
      if (ch === '"' || ch === "'" || (kind === 'clike' && ch === '`')) {
        flushCode(i);
        const start = i;
        i += 1;
        while (i < doc.length) {
          if (doc[i] === '\\') {
            i += 2;
            continue;
          }
          if (doc[i] === ch) {
            i += 1;
            break;
          }
          if (ch !== '`' && doc[i] === '\n') {
            break;
          }
          i += 1;
        }
        spans.push({ from: start, to: i, zone: 'string' });
        codeStart = i;
        continue;
      }
    }

    i += 1;
  }

  flushCode(Math.min(doc.length, limit));
  return spans;
}

/**
 * Determines whether the caret at `pos` lies inside code, a comment, or a string literal.
 */
export function detectSyntaxZone(doc: string, pos: number, lang: string): SyntaxZone {
  const safePos = Math.max(0, Math.min(pos, doc.length));
  if (safePos === 0) return 'code';
  const spans = scanSyntaxSpans(doc, lang, safePos);
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const span = spans[i]!;
    if (safePos >= span.from && safePos <= span.to) {
      if (span.zone === 'comment') {
        // After newline, a line comment has ended.
        const chBefore = doc[safePos - 1];
        if (chBefore === '\n') return 'code';
        return 'comment';
      }
      if (span.zone === 'string') {
        const closed =
          safePos === span.to &&
          span.to - span.from >= 2 &&
          doc[span.to - 1] === doc[span.from] &&
          doc[span.to - 2] !== '\\';
        return closed ? 'code' : 'string';
      }
      return 'code';
    }
  }
  return 'code';
}

export interface LayoutAutoSwitcher {
  onZoneChange(
    zone: SyntaxZone,
    textLang: KeyboardTextLang,
    autoSwitchEnabled: boolean,
  ): KeyboardLayoutId;
  onManualToggle(textLang: KeyboardTextLang): KeyboardLayoutId;
  getLayout(): KeyboardLayoutId;
  reset(layout?: KeyboardLayoutId): void;
}

export function createLayoutAutoSwitcher(
  initialTextLang: KeyboardTextLang = 'ru',
): LayoutAutoSwitcher {
  let currentLayout: KeyboardLayoutId = 'en';
  let lastZone: SyntaxZone = 'code';
  let lastStringLayout: KeyboardLayoutId = initialTextLang;
  let manualOverrideInZone = false;

  return {
    onZoneChange(zone, textLang, autoSwitchEnabled) {
      if (!autoSwitchEnabled) {
        lastZone = zone;
        return currentLayout;
      }
      if (zone === lastZone) {
        if (manualOverrideInZone) return currentLayout;
        return currentLayout;
      }
      lastZone = zone;
      manualOverrideInZone = false;
      if (zone === 'comment') {
        currentLayout = textLang;
      } else if (zone === 'string') {
        currentLayout = lastStringLayout === 'en' ? 'en' : textLang;
      } else {
        currentLayout = 'en';
      }
      return currentLayout;
    },
    onManualToggle(textLang) {
      currentLayout = currentLayout === 'en' ? textLang : 'en';
      manualOverrideInZone = true;
      if (lastZone === 'string') {
        lastStringLayout = currentLayout;
      }
      return currentLayout;
    },
    getLayout() {
      return currentLayout;
    },
    reset(layout = 'en') {
      currentLayout = layout;
      lastZone = 'code';
      manualOverrideInZone = false;
    },
  };
}
