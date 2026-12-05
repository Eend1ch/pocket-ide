import type { Diagnostic } from '../../core/engines/types';

const PYTHON_FRAME_DOUBLE_RE =
  /^\s*File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(.+?))?\s*$/;
const PYTHON_FRAME_SINGLE_RE =
  /^\s*File\s+'([^']+)',\s+line\s+(\d+)(?:,\s+in\s+(.+?))?\s*$/;

const PYTHON_TRACEBACK_HEADER_RE = /^Traceback\s+\(most recent call last\):\s*$/;
const PYTHON_CHAIN_SEPARATOR_RE =
  /^(?:During handling of the above exception, another exception occurred:|The above exception was the direct cause of the following exception:)\s*$/;

const PYTHON_KNOWN_EXCEPTION_RE =
  /^([A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception|Warning|Interrupt|Exit|StopIteration|StopAsyncIteration))(?::\s*(.*))?$/;
const PYTHON_GENERIC_EXCEPTION_RE = /^([A-Za-z_][A-Za-z0-9_.]*):\s+(.+)$/;

const SYNTHETIC_FRAME_RE = /^<[^>]+>$/;
const STDLIB_FRAME_RE = /^\/(?:lib|usr\/lib)\/(?:python|pyodide)/i;

/**
 * Normalizes a Python source path from Pyodide's Emscripten VFS (`/project/...`)
 * or relative `./` notation into a clean project-relative POSIX path.
 */
export function normalizePythonPath(rawPath: string): string {
  let path = rawPath
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/');

  let changed = true;
  while (changed) {
    changed = false;
    if (path.startsWith('/project/')) {
      path = path.slice('/project/'.length);
      changed = true;
    } else if (path === '/project') {
      path = '';
      changed = true;
    } else if (path.startsWith('./')) {
      path = path.slice(2);
      changed = true;
    }
  }

  return path.replace(/\/{2,}/g, '/');
}

function isInternalOrStdlibFrame(rawPath: string): boolean {
  const cleaned = rawPath.trim().replace(/\\/g, '/');
  if (!cleaned) return true;
  if (SYNTHETIC_FRAME_RE.test(cleaned)) return true;
  if (STDLIB_FRAME_RE.test(cleaned)) return true;
  return false;
}

function parseFrameLine(
  trimmedLine: string,
): { rawFile: string; line: number; scope?: string } | null {
  const match =
    PYTHON_FRAME_DOUBLE_RE.exec(trimmedLine) ??
    PYTHON_FRAME_SINGLE_RE.exec(trimmedLine);
  if (!match) {
    return null;
  }

  const rawFile = match[1]?.trim() ?? '';
  const lineNum = Number.parseInt(match[2] ?? '', 10);
  if (!rawFile || !Number.isFinite(lineNum) || lineNum <= 0) {
    return null;
  }

  const scope = match[3]?.trim();
  return {
    rawFile,
    line: lineNum,
    ...(scope ? { scope } : {}),
  };
}

function parseExceptionLine(rawLine: string, trimmedLine: string): string | null {
  if (
    PYTHON_TRACEBACK_HEADER_RE.test(trimmedLine) ||
    PYTHON_CHAIN_SEPARATOR_RE.test(trimmedLine)
  ) {
    return null;
  }

  const knownMatch = PYTHON_KNOWN_EXCEPTION_RE.exec(trimmedLine);
  if (knownMatch) {
    const errType = knownMatch[1] ?? 'Error';
    const errBody = knownMatch[2]?.trim() ?? '';
    return errBody ? `${errType}: ${errBody}` : errType;
  }

  // Only treat arbitrary `Name: message` lines as exceptions when unindented,
  // avoiding false positives on indented source code snippets inside tracebacks.
  if (!/^\s/.test(rawLine)) {
    const genericMatch = PYTHON_GENERIC_EXCEPTION_RE.exec(trimmedLine);
    if (genericMatch) {
      const errType = genericMatch[1] ?? 'Error';
      const errBody = genericMatch[2]?.trim() ?? '';
      if (errType !== 'File' && errType !== 'Traceback') {
        return errBody ? `${errType}: ${errBody}` : errType;
      }
    }
  }

  return null;
}

interface ParsedEntry {
  diagnostic: Diagnostic;
  hasException: boolean;
}

/**
 * Parses Python tracebacks and syntax errors into normalized project-relative Diagnostics.
 */
export function parsePythonTraceback(text: string): Diagnostic[] {
  if (!text) {
    return [];
  }

  const lines = text.split(/\r?\n/);
  const entries: ParsedEntry[] = [];
  let lastFrameIndex = -1;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }

    if (
      PYTHON_TRACEBACK_HEADER_RE.test(trimmed) ||
      PYTHON_CHAIN_SEPARATOR_RE.test(trimmed)
    ) {
      lastFrameIndex = -1;
      continue;
    }

    const frame = parseFrameLine(trimmed);
    if (frame) {
      if (isInternalOrStdlibFrame(frame.rawFile)) {
        continue;
      }
      const file = normalizePythonPath(frame.rawFile);
      if (!file) {
        continue;
      }
      const fallbackMessage = frame.scope
        ? `in ${frame.scope}`
        : `${file}:${frame.line}`;
      lastFrameIndex = entries.length;
      entries.push({
        diagnostic: {
          file,
          line: frame.line,
          severity: 'error',
          message: fallbackMessage,
        },
        hasException: false,
      });
      continue;
    }

    if (lastFrameIndex >= 0) {
      const exceptionMsg = parseExceptionLine(rawLine, trimmed);
      if (exceptionMsg) {
        const target = entries[lastFrameIndex];
        if (target) {
          target.diagnostic.message = exceptionMsg;
          target.hasException = true;
        }
        lastFrameIndex = -1;
      }
    }
  }

  // If the same (file, line) has both a generic scope entry and a concrete exception
  // entry (for instance in recursive tracebacks), prefer keeping the exception entry.
  const locWithException = new Set<string>();
  for (const entry of entries) {
    if (entry.hasException) {
      locWithException.add(`${entry.diagnostic.file}\0${entry.diagnostic.line}`);
    }
  }

  const result: Diagnostic[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const d = entry.diagnostic;
    const locKey = `${d.file}\0${d.line}`;
    if (!entry.hasException && locWithException.has(locKey)) {
      continue;
    }
    const dedupeKey = `${d.file}\0${d.line}\0${d.severity}\0${d.message}`;
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      result.push(d);
    }
  }

  return result;
}
