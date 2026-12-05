import type { Diagnostic, DiagnosticSeverity } from '../../core/engines/types';

const CLANG_DIAG_RE =
  /^\s*(.+?):(\d+)(?::(\d+))?:\s*(fatal error|error|warning|note):\s*(.+)$/i;

const WASM_LD_DIAG_RE =
  /^\s*wasm-ld(?:\.exe)?:\s*(fatal error|error|warning):\s*(.+)$/i;

const CLANG_DRIVER_ERROR_RE =
  /^\s*clang(?:\+\+)?(?:-[0-9]+)?:\s*(fatal error|error):\s*(.+)$/i;

function isSystemHeaderPath(path: string): boolean {
  return path === '/usr' || path.startsWith('/usr/');
}

function collapseRelativeSegments(relPath: string): string {
  const parts = relPath.split('/');
  const resolved: string[] = [];

  for (const part of parts) {
    if (!part || part === '.') {
      continue;
    }
    if (part === '..') {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
        resolved.pop();
      } else {
        resolved.push('..');
      }
      continue;
    }
    resolved.push(part);
  }

  return resolved.join('/');
}

/**
 * Normalizes a file path emitted by Clang or wasm-ld into a clean
 * project-relative POSIX path, preserving `/usr/...` system header paths
 * so callers can identify and filter them separately.
 */
export function normalizeClangPath(rawPath: string): string {
  let path = rawPath
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/');

  if (!path) {
    return '';
  }

  if (isSystemHeaderPath(path)) {
    return path;
  }

  let changed = true;
  while (changed) {
    changed = false;
    if (path.startsWith('/workspace/')) {
      path = path.slice('/workspace/'.length);
      changed = true;
    } else if (path === '/workspace') {
      path = '';
      changed = true;
    } else if (path.startsWith('/project/')) {
      path = path.slice('/project/'.length);
      changed = true;
    } else if (path === '/project') {
      path = '';
      changed = true;
    } else if (path.startsWith('project/')) {
      path = path.slice('project/'.length);
      changed = true;
    } else if (path.startsWith('./')) {
      path = path.slice(2);
      changed = true;
    } else if (path.startsWith('/')) {
      path = path.slice(1);
      changed = true;
    }
  }

  if (!path) {
    return '';
  }

  return collapseRelativeSegments(path);
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function mapClangSeverity(raw: string): DiagnosticSeverity {
  const lower = raw.toLowerCase();
  if (lower === 'warning') return 'warning';
  if (lower === 'note') return 'info';
  return 'error';
}

function deduplicateDiagnostics(items: readonly Diagnostic[]): Diagnostic[] {
  const result: Diagnostic[] = [];
  const seen = new Set<string>();

  for (const diag of items) {
    const key = `${diag.file}\0${diag.line}\0${diag.column ?? ''}\0${diag.severity}\0${diag.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(diag);
    }
  }

  return result;
}

/**
 * Parses Clang compiler and wasm-ld linker output into deduplicated Diagnostics.
 * Prefers user project paths over `/usr/...` system header locations when any
 * user project diagnostics are present.
 */
export function parseClangDiagnostics(
  text: string,
  fallbackFile?: string,
): Diagnostic[] {
  if (!text) {
    return [];
  }

  const normalizedFallback = fallbackFile ? normalizeClangPath(fallbackFile) : '';
  const safeFallback =
    normalizedFallback && !isSystemHeaderPath(normalizedFallback)
      ? normalizedFallback
      : 'src/main.cpp';

  const userDiagnostics: Diagnostic[] = [];
  const systemDiagnostics: Diagnostic[] = [];
  const driverErrors: Diagnostic[] = [];

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }

    const wasmLdMatch = WASM_LD_DIAG_RE.exec(trimmed);
    if (wasmLdMatch) {
      const severity = mapClangSeverity(wasmLdMatch[1] ?? 'error');
      const message = (wasmLdMatch[2] ?? '').trim();
      if (message) {
        userDiagnostics.push({
          file: safeFallback,
          line: 1,
          severity,
          message,
        });
      }
      continue;
    }

    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
      const clangMatch = CLANG_DIAG_RE.exec(trimmed);
      if (clangMatch) {
        const rawFile = clangMatch[1] ?? '';
        const lineNum = parsePositiveInt(clangMatch[2]);
        const colNum = parsePositiveInt(clangMatch[3]);
        const severityRaw = clangMatch[4] ?? 'error';
        const message = (clangMatch[5] ?? '').trim();

        const file = normalizeClangPath(rawFile);
        if (file && lineNum !== undefined) {
          const diag: Diagnostic = {
            file,
            line: lineNum,
            ...(colNum !== undefined ? { column: colNum } : {}),
            severity: mapClangSeverity(severityRaw),
            message: message || `${file}:${lineNum}`,
          };
          if (isSystemHeaderPath(file)) {
            systemDiagnostics.push(diag);
          } else {
            userDiagnostics.push(diag);
          }
        }
        continue;
      }
    }

    const driverMatch = CLANG_DRIVER_ERROR_RE.exec(trimmed);
    if (driverMatch) {
      const message = (driverMatch[2] ?? '').trim();
      if (message) {
        driverErrors.push({
          file: safeFallback,
          line: 1,
          severity: 'error',
          message,
        });
      }
    }
  }

  if (userDiagnostics.length > 0) {
    return deduplicateDiagnostics(userDiagnostics);
  }
  if (systemDiagnostics.length > 0) {
    return deduplicateDiagnostics(systemDiagnostics);
  }
  return deduplicateDiagnostics(driverErrors);
}
