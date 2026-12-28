import type { ProjectLang } from '../../core/projects/types';

export type PreviewTokenKind =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'func';

export interface PreviewToken {
  kind: PreviewTokenKind;
  text: string;
}

const MAX_LINE_LEN = 64;

const PY_KEYWORDS = new Set([
  'def',
  'class',
  'return',
  'if',
  'elif',
  'else',
  'for',
  'while',
  'in',
  'import',
  'from',
  'as',
  'with',
  'try',
  'except',
  'finally',
  'True',
  'False',
  'None',
  'and',
  'or',
  'not',
  'pass',
  'break',
  'continue',
  'lambda',
  'yield',
  'async',
  'await',
  'print',
]);

const CPP_KEYWORDS = new Set([
  'int',
  'double',
  'float',
  'char',
  'bool',
  'void',
  'auto',
  'const',
  'constexpr',
  'struct',
  'class',
  'public',
  'private',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'include',
  'using',
  'namespace',
  'std',
  'true',
  'false',
  'nullptr',
  'template',
  'typename',
  'new',
  'delete',
]);

const JS_KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'return',
  'if',
  'else',
  'for',
  'while',
  'import',
  'export',
  'from',
  'default',
  'class',
  'extends',
  'new',
  'async',
  'await',
  'try',
  'catch',
  'true',
  'false',
  'null',
  'undefined',
  'type',
  'interface',
  'boolean',
  'string',
  'number',
]);

function getKeywords(lang: ProjectLang): Set<string> {
  if (lang === 'python') return PY_KEYWORDS;
  if (lang === 'cpp') return CPP_KEYWORDS;
  return JS_KEYWORDS;
}

/**
 * Extracts up to `maxLines` concise, non-blank code lines with common leading
 * indentation stripped so card previews look aligned and intentional.
 */
export function extractCodePreviewLines(source: string, maxLines = 3): string[] {
  if (!source || maxLines <= 0) return [];
  const rawLines = source.replace(/\r\n?/g, '\n').split('\n');
  const picked: string[] = [];

  for (const line of rawLines) {
    if (line.trim().length === 0) continue;
    picked.push(line.replace(/\t/g, '  '));
    if (picked.length >= maxLines) break;
  }

  if (picked.length === 0) return [];

  let minIndent = Infinity;
  for (const line of picked) {
    const match = line.match(/^ */);
    const indent = match ? match[0].length : 0;
    if (indent < minIndent) minIndent = indent;
  }
  const strip = Number.isFinite(minIndent) ? minIndent : 0;

  return picked.map((line) => {
    const trimmed = line.slice(strip).trimEnd();
    return trimmed.length > MAX_LINE_LEN
      ? `${trimmed.slice(0, MAX_LINE_LEN - 1)}…`
      : trimmed;
  });
}

/**
 * Lightweight single-line syntax tokenizer for Home project card previews.
 * Uses CSS theme tokens (--syn-*) without pulling CodeMirror parsers into Home.
 */
export function highlightPreviewLine(
  line: string,
  lang: ProjectLang,
): PreviewToken[] {
  if (!line) return [];
  const tokens: PreviewToken[] = [];
  const keywords = getKeywords(lang);
  let i = 0;

  const push = (kind: PreviewTokenKind, text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += text;
    } else {
      tokens.push({ kind, text });
    }
  };

  while (i < line.length) {
    const rest = line.slice(i);
    const ch = line[i]!;

    // Single-line comments
    if (lang === 'python' && ch === '#') {
      push('comment', rest);
      break;
    }
    if (
      (lang === 'cpp' || lang === 'typescript' || lang === 'web' || lang === 'empty') &&
      rest.startsWith('//')
    ) {
      push('comment', rest);
      break;
    }
    if (lang === 'web' && rest.startsWith('<!--')) {
      const endIdx = rest.indexOf('-->');
      const len = endIdx >= 0 ? endIdx + 3 : rest.length;
      push('comment', rest.slice(0, len));
      i += len;
      continue;
    }
    if (lang === 'cpp' && ch === '#' && i === line.search(/\S/)) {
      const m = rest.match(/^#[A-Za-z_]\w*/);
      if (m) {
        push('keyword', m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\' && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      push('string', line.slice(i, j));
      i = j;
      continue;
    }

    // HTML tag names
    if (lang === 'web' && ch === '<') {
      const m = rest.match(/^<\/?[A-Za-z][A-Za-z0-9-]*/);
      if (m) {
        push('plain', m[0].startsWith('</') ? '</' : '<');
        push('keyword', m[0].replace(/^<\/?/, ''));
        i += m[0].length;
        continue;
      }
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z_]/.test(line[i - 1]!))) {
      const m = rest.match(/^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)/);
      if (m) {
        push('number', m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Identifiers, keywords, and call names
    if (/[A-Za-z_]/.test(ch)) {
      const m = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
      if (m) {
        const word = m[0];
        const nextChar = line[i + word.length];
        if (keywords.has(word)) {
          push('keyword', word);
        } else if (nextChar === '(') {
          push('func', word);
        } else {
          push('plain', word);
        }
        i += word.length;
        continue;
      }
    }

    push('plain', ch);
    i += 1;
  }

  return tokens;
}
