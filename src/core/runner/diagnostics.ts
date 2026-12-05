import type { Diagnostic, DiagnosticSeverity } from '../engines/types';

const PYTHON_FRAME_RE =
  /File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(.+?))?\s*$/;

const ESBUILD_PREFIXED_RE =
  /^\s*(ERROR|WARNING|INFO|NOTE):\s+([^\s:][^:]*?):(\d+)(?::(\d+))?:\s*(.+)$/i;

const CLANG_DIAG_RE =
  /^\s*([^\s:()<>][^:()<>]*?):(\d+)(?::(\d+))?:\s*(fatal error|error|warning|note|info):\s*(.+)$/i;

const ESBUILD_HEADING_RE = /^\s*(?:[✘xX]\s+\[ERROR\]|[▲!]\s+\[WARNING\])\s+(.+)$/;

const PYTHON_EXCEPTION_RE =
  /^\s*([A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception|Warning|Interrupt|Exit)):\s*(.*)$/;

const GENERIC_LOCATION_RE =
  /(?:^|[\s("'])((?:pocket-vfs:)?(?:\.?\/)?(?:[A-Za-z0-9_.@-]+\/)*[A-Za-z0-9_.@-]+\.[A-Za-z0-9]{1,12}):(\d+)(?::(\d+))?(?::\s*(.*))?/;

export function normalizeDiagnosticFilePath(rawPath: string): string {
  let path = rawPath.trim().replace(/^["']|["']$/g, '');
  if (path.startsWith('pocket-vfs:')) {
    path = path.slice('pocket-vfs:'.length);
  }
  while (path.startsWith('./')) {
    path = path.slice(2);
  }
  if (path.startsWith('/project/')) {
    path = path.slice('/project/'.length);
  }
  return path;
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function mapSeverity(raw: string): DiagnosticSeverity {
  const lower = raw.toLowerCase();
  if (lower === 'warning') return 'warning';
  if (lower === 'info' || lower === 'note') return 'info';
  return 'error';
}

function isUrlOrSchemeMatch(line: string, matchIndex: number): boolean {
  const sliceToMatch = line.slice(0, matchIndex + 12);
  if (/[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(line.slice(Math.max(0, matchIndex - 20), matchIndex + 12))) {
    return true;
  }
  return sliceToMatch.includes('://');
}

/**
 * Parses a single output line into a Diagnostic if it contains a recognized
 * esbuild, Python, Clang/GCC, or `file:line[:column]` location token.
 */
export function parseLocationToken(line: string): Diagnostic | null {
  const trimmed = line.trim();
  if (!trimmed) {
    return null;
  }

  // 1. Python traceback frame: File "/project/main.py", line 7[, in <module>]
  const pyMatch = PYTHON_FRAME_RE.exec(trimmed);
  if (pyMatch) {
    const file = normalizeDiagnosticFilePath(pyMatch[1] ?? '');
    const lineNum = parsePositiveInt(pyMatch[2]);
    if (file && lineNum !== undefined) {
      const scope = pyMatch[3]?.trim();
      return {
        file,
        line: lineNum,
        severity: 'error',
        message: scope ? `in ${scope}` : `${file}:${lineNum}`,
      };
    }
  }

  // 2. esbuild prefixed line: ERROR: path/file.ts:12:5: msg
  const esbuildMatch = ESBUILD_PREFIXED_RE.exec(trimmed);
  if (esbuildMatch && !trimmed.includes('://')) {
    const file = normalizeDiagnosticFilePath(esbuildMatch[2] ?? '');
    const lineNum = parsePositiveInt(esbuildMatch[3]);
    const colNum = parsePositiveInt(esbuildMatch[4]);
    const msg = esbuildMatch[5]?.trim() ?? '';
    if (file && lineNum !== undefined) {
      return {
        file,
        line: lineNum,
        ...(colNum !== undefined ? { column: colNum } : {}),
        severity: mapSeverity(esbuildMatch[1] ?? 'error'),
        message: msg || `${file}:${lineNum}`,
      };
    }
  }

  // 3. Clang/GCC line: src/main.cpp:14:9: error: ...
  const clangMatch = CLANG_DIAG_RE.exec(trimmed);
  if (clangMatch && !trimmed.includes('://')) {
    const file = normalizeDiagnosticFilePath(clangMatch[1] ?? '');
    const lineNum = parsePositiveInt(clangMatch[2]);
    const colNum = parsePositiveInt(clangMatch[3]);
    const severityRaw = clangMatch[4] ?? 'error';
    const msg = clangMatch[5]?.trim() ?? '';
    if (file && lineNum !== undefined) {
      return {
        file,
        line: lineNum,
        ...(colNum !== undefined ? { column: colNum } : {}),
        severity: mapSeverity(severityRaw),
        message: msg || `${file}:${lineNum}`,
      };
    }
  }

  // 4. Generic path/file.ext:line[:column][: msg]
  const genericMatch = GENERIC_LOCATION_RE.exec(trimmed);
  if (genericMatch && !isUrlOrSchemeMatch(trimmed, genericMatch.index)) {
    const rawFile = genericMatch[1] ?? '';
    const file = normalizeDiagnosticFilePath(rawFile);
    const lineNum = parsePositiveInt(genericMatch[2]);
    const colNum = parsePositiveInt(genericMatch[3]);
    const tailMsg = genericMatch[4]?.replace(/\)+$/, '').trim() ?? '';

    if (file && lineNum !== undefined) {
      const hasExplicitWarning = /\bwarning\b/i.test(tailMsg);
      const hasExplicitInfo = /\b(?:info|note)\b/i.test(tailMsg);
      const severity: DiagnosticSeverity = hasExplicitWarning
        ? 'warning'
        : hasExplicitInfo
          ? 'info'
          : 'error';
      return {
        file,
        line: lineNum,
        ...(colNum !== undefined ? { column: colNum } : {}),
        severity,
        message: tailMsg || (colNum !== undefined ? `${file}:${lineNum}:${colNum}` : `${file}:${lineNum}`),
      };
    }
  }

  return null;
}

/**
 * Parses multi-line compiler/runtime output (esbuild, Python, Clang, JS stacks)
 * into a deduplicated list of Diagnostic objects.
 */
export function parseDiagnosticsFromText(text: string): Diagnostic[] {
  if (!text) {
    return [];
  }

  const lines = text.split(/\r?\n/);
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();

  let pendingEsbuild: { severity: DiagnosticSeverity; message: string } | null = null;
  let lastPythonDiagIndex = -1;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }

    const headingMatch = ESBUILD_HEADING_RE.exec(trimmed);
    if (headingMatch) {
      const isWarn = trimmed.includes('[WARNING]');
      pendingEsbuild = {
        severity: isWarn ? 'warning' : 'error',
        message: (headingMatch[1] ?? '').trim(),
      };
      lastPythonDiagIndex = -1;
      continue;
    }

    const pyFrame = PYTHON_FRAME_RE.exec(trimmed);
    if (pyFrame) {
      const parsed = parseLocationToken(trimmed);
      if (parsed) {
        const key = `${parsed.file}:${parsed.line}:${parsed.column ?? ''}:${parsed.severity}:${parsed.message}`;
        if (!seen.has(key)) {
          seen.add(key);
          lastPythonDiagIndex = diagnostics.length;
          diagnostics.push(parsed);
        }
      }
      pendingEsbuild = null;
      continue;
    }

    if (lastPythonDiagIndex >= 0) {
      const pyErrMatch = PYTHON_EXCEPTION_RE.exec(trimmed);
      if (pyErrMatch) {
        const target = diagnostics[lastPythonDiagIndex];
        if (target) {
          const errType = pyErrMatch[1] ?? 'Error';
          const errBody = pyErrMatch[2]?.trim() ?? '';
          const fullMsg = errBody ? `${errType}: ${errBody}` : errType;
          target.message = fullMsg;
        }
        lastPythonDiagIndex = -1;
        continue;
      }
    }

    const diag = parseLocationToken(trimmed);
    if (diag) {
      if (pendingEsbuild) {
        const isGenericPlaceholder =
          diag.message === `${diag.file}:${diag.line}` ||
          diag.message === `${diag.file}:${diag.line}:${diag.column ?? ''}`;
        if (isGenericPlaceholder || diag.message.length === 0) {
          diag.message = pendingEsbuild.message;
        }
        diag.severity = pendingEsbuild.severity;
        pendingEsbuild = null;
      }

      const key = `${diag.file}:${diag.line}:${diag.column ?? ''}:${diag.severity}:${diag.message}`;
      if (!seen.has(key)) {
        seen.add(key);
        diagnostics.push(diag);
      }
      lastPythonDiagIndex = -1;
    }
  }

  return diagnostics;
}
