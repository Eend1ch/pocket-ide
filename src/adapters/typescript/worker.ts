import type { Diagnostic, DiagnosticSeverity } from '../../core/engines/types';

export interface TsBuildRequest {
  type: 'build';
  id: number;
  engineBaseUrl: string;
  files: Record<string, string>;
  entry: string;
}

export type TsBuildResponse =
  | {
      type: 'build-result';
      id: number;
      ok: true;
      code: string;
      warnings: Diagnostic[];
      logs: string[];
    }
  | {
      type: 'build-result';
      id: number;
      ok: false;
      diagnostics: Diagnostic[];
      warnings: Diagnostic[];
      stderr: string;
    };

export interface EsbuildLocationLike {
  file?: string;
  line?: number;
  column?: number;
}

export interface EsbuildMessageLike {
  text: string;
  location?: EsbuildLocationLike | null;
}

export interface EsbuildPluginBuildLike {
  onResolve(
    options: { filter: RegExp; namespace?: string },
    callback: (args: {
      path: string;
      importer: string;
      namespace: string;
      resolveDir: string;
      kind: string;
    }) =>
      | { path?: string; namespace?: string; errors?: Array<{ text: string }> }
      | null
      | undefined,
  ): void;
  onLoad(
    options: { filter: RegExp; namespace?: string },
    callback: (args: { path: string; namespace: string }) =>
      | {
          contents?: string;
          loader?: EsbuildLoader;
          resolveDir?: string;
          errors?: Array<{ text: string }>;
        }
      | null
      | undefined,
  ): void;
}

export interface EsbuildPluginLike {
  name: string;
  setup: (build: EsbuildPluginBuildLike) => void | Promise<void>;
}

export interface EsbuildBrowserApi {
  initialize(options: { wasmURL?: string; worker?: boolean }): Promise<void>;
  build(options: {
    entryPoints: string[];
    absWorkingDir?: string;
    bundle?: boolean;
    write?: boolean;
    format?: 'iife' | 'cjs' | 'esm';
    platform?: 'browser' | 'node' | 'neutral';
    target?: string | string[];
    logLevel?: 'silent' | 'error' | 'warning' | 'info' | 'debug' | 'verbose';
    plugins?: EsbuildPluginLike[];
  }): Promise<{
    errors: EsbuildMessageLike[];
    warnings: EsbuildMessageLike[];
    outputFiles?: Array<{ text: string }>;
  }>;
  formatMessages?(
    messages: EsbuildMessageLike[],
    options: { kind: 'error' | 'warning'; color?: boolean },
  ): Promise<string[]>;
}

export type EsbuildLoader = 'ts' | 'tsx' | 'js' | 'jsx' | 'json' | 'css' | 'text';

export const VIRTUAL_RESOLVE_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.js',
  '.mjs',
  '.jsx',
  '.json',
] as const;

const JS_TO_TS_EXTENSION_MAP: Readonly<Record<string, readonly string[]>> = {
  '.js': ['.ts', '.tsx', '.mts'],
  '.jsx': ['.tsx', '.ts'],
  '.mjs': ['.mts', '.ts'],
  '.cjs': ['.cts', '.ts'],
};

export function normalizeVirtualPath(raw: string): string {
  let path = raw.trim().replace(/\\/g, '/');
  if (path.startsWith('pocket-vfs:')) {
    path = path.slice('pocket-vfs:'.length);
  }
  while (path.startsWith('./')) {
    path = path.slice(2);
  }
  path = path.replace(/^\/+/, '').replace(/\/{2,}/g, '/');
  return path;
}

export function getPosixDirname(filePath: string): string {
  const norm = normalizeVirtualPath(filePath);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? '' : norm.slice(0, idx);
}

export function resolvePosixRelative(
  baseDir: string,
  specifier: string,
): string | null {
  const parts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const segments = specifier.replace(/\\/g, '/').split('/');

  for (const segment of segments) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (parts.length === 0) {
        return null;
      }
      parts.pop();
      continue;
    }
    parts.push(segment);
  }

  return parts.join('/');
}

export function inferEsbuildLoader(filePath: string): EsbuildLoader {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) {
    return 'ts';
  }
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return 'js';
  }
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'text';
  return 'ts';
}

function probeVirtualCandidates(
  fileMap: ReadonlyMap<string, string>,
  candidate: string,
): string | null {
  if (candidate && fileMap.has(candidate)) {
    return candidate;
  }

  for (const ext of VIRTUAL_RESOLVE_EXTENSIONS) {
    const withExt = `${candidate}${ext}`;
    if (fileMap.has(withExt)) {
      return withExt;
    }
  }

  for (const ext of VIRTUAL_RESOLVE_EXTENSIONS) {
    const indexCandidate = candidate ? `${candidate}/index${ext}` : `index${ext}`;
    if (fileMap.has(indexCandidate)) {
      return indexCandidate;
    }
  }

  // Handle TypeScript ESM imports written as `./foo.js` pointing to `foo.ts` / `foo.tsx`
  for (const [jsExt, tsExts] of Object.entries(JS_TO_TS_EXTENSION_MAP)) {
    if (candidate.endsWith(jsExt)) {
      const stem = candidate.slice(0, -jsExt.length);
      for (const tsExt of tsExts) {
        const mapped = `${stem}${tsExt}`;
        if (fileMap.has(mapped)) {
          return mapped;
        }
      }
    }
  }

  return null;
}

export function resolveVirtualImport(
  fileMap: ReadonlyMap<string, string>,
  importPath: string,
  importer?: string,
): { path: string } | { error: string } {
  const cleanSpec = importPath.trim();
  if (!cleanSpec) {
    return { error: 'Empty import path cannot be resolved.' };
  }

  const isRelative =
    cleanSpec === '.' ||
    cleanSpec === '..' ||
    cleanSpec.startsWith('./') ||
    cleanSpec.startsWith('../');

  if (isRelative) {
    const baseDir = importer ? getPosixDirname(importer) : '';
    const resolved = resolvePosixRelative(baseDir, cleanSpec);
    if (resolved === null) {
      return {
        error: `Import path "${cleanSpec}" escapes project workspace root.`,
      };
    }
    const found = probeVirtualCandidates(fileMap, resolved);
    if (found) {
      return { path: found };
    }
    return {
      error: `Cannot resolve "${cleanSpec}" from "${importer ?? '<entry>'}" (looked for "${resolved}").`,
    };
  }

  const normalized = normalizeVirtualPath(cleanSpec);
  const direct = probeVirtualCandidates(fileMap, normalized);
  if (direct) {
    return { path: direct };
  }

  if (!importer) {
    return {
      error: `Entry file "${cleanSpec}" was not found in project files.`,
    };
  }

  return {
    error: `Cannot resolve module "${cleanSpec}". External packages are unavailable in offline TypeScript builds.`,
  };
}

export function createNormalizedFileMap(
  files: Record<string, string>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const [rawPath, content] of Object.entries(files)) {
    const norm = normalizeVirtualPath(rawPath);
    if (norm) {
      map.set(norm, content);
    }
  }
  return map;
}

export function createVirtualFsPlugin(files: Record<string, string>): EsbuildPluginLike {
  const fileMap = createNormalizedFileMap(files);

  return {
    name: 'pocket-virtual-fs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        const importer = args.importer
          ? normalizeVirtualPath(args.importer)
          : undefined;
        const resolved = resolveVirtualImport(fileMap, args.path, importer);
        if ('error' in resolved) {
          return {
            errors: [{ text: resolved.error }],
          };
        }
        return {
          path: `/${resolved.path}`,
          namespace: 'file',
        };
      });

      build.onLoad({ filter: /.*/, namespace: 'file' }, (args) => {
        const key = normalizeVirtualPath(args.path);
        const contents = fileMap.get(key);
        if (contents === undefined) {
          return {
            errors: [{ text: `Virtual file not found: "${key}".` }],
          };
        }
        const dir = getPosixDirname(key);
        return {
          contents,
          loader: inferEsbuildLoader(key),
          resolveDir: dir ? `/${dir}` : '/',
        };
      });
    },
  };
}

export function esbuildMessagesToDiagnostics(
  messages: readonly EsbuildMessageLike[],
  severity: DiagnosticSeverity,
  fallbackFile = '',
): Diagnostic[] {
  return messages.map((msg) => {
    const loc = msg.location;
    if (loc) {
      const file = normalizeVirtualPath(loc.file || fallbackFile);
      const line = typeof loc.line === 'number' && loc.line > 0 ? loc.line : 1;
      const column =
        typeof loc.column === 'number' && loc.column >= 0 ? loc.column + 1 : undefined;
      return {
        file,
        line,
        ...(column !== undefined ? { column } : {}),
        severity,
        message: msg.text,
      };
    }
    return {
      file: normalizeVirtualPath(fallbackFile),
      line: 1,
      severity,
      message: msg.text,
    };
  });
}

let initializedEsbuildPromise: Promise<EsbuildBrowserApi> | null = null;
let initializedBaseUrl: string | null = null;

function resolveEngineBaseUrl(rawBaseUrl: string): string {
  const withSlash = rawBaseUrl.endsWith('/') ? rawBaseUrl : `${rawBaseUrl}/`;
  if (/^https?:\/\//i.test(withSlash)) {
    return withSlash;
  }
  if (typeof self !== 'undefined' && self.location?.origin) {
    return new URL(withSlash, self.location.origin).toString();
  }
  return withSlash;
}

async function ensureEsbuildInitialized(
  engineBaseUrl: string,
): Promise<EsbuildBrowserApi> {
  const resolvedBase = resolveEngineBaseUrl(engineBaseUrl);
  if (initializedEsbuildPromise && initializedBaseUrl === resolvedBase) {
    return initializedEsbuildPromise;
  }

  initializedBaseUrl = resolvedBase;
  initializedEsbuildPromise = (async () => {
    const entryUrl = `${resolvedBase}browser.min.js`;
    const wasmURL = `${resolvedBase}esbuild.wasm`;

    const imported = (await import(/* @vite-ignore */ entryUrl)) as
      | EsbuildBrowserApi
      | { default?: EsbuildBrowserApi };

    const api =
      typeof (imported as EsbuildBrowserApi).build === 'function'
        ? (imported as EsbuildBrowserApi)
        : (imported as { default: EsbuildBrowserApi }).default;

    if (!api || typeof api.initialize !== 'function' || typeof api.build !== 'function') {
      throw new Error(`Invalid esbuild browser module loaded from "${entryUrl}".`);
    }

    await api.initialize({ wasmURL, worker: false });
    return api;
  })();

  try {
    return await initializedEsbuildPromise;
  } catch (err) {
    initializedEsbuildPromise = null;
    initializedBaseUrl = null;
    throw err;
  }
}

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<TsBuildRequest>) => void) | null;
  postMessage(message: TsBuildResponse): void;
}

const workerScope =
  typeof self !== 'undefined' &&
  typeof document === 'undefined' &&
  typeof self.postMessage === 'function'
    ? (self as unknown as WorkerScopeLike)
    : null;

if (workerScope) {
  workerScope.onmessage = async (event: MessageEvent<TsBuildRequest>) => {
    const req = event.data;
    if (!req || req.type !== 'build') {
      return;
    }

    const fallbackFile = normalizeVirtualPath(req.entry);
    let esbuild: EsbuildBrowserApi | null = null;

    try {
      esbuild = await ensureEsbuildInitialized(req.engineBaseUrl);
      const result = await esbuild.build({
        entryPoints: [req.entry],
        absWorkingDir: '/',
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target: 'es2022',
        logLevel: 'silent',
        plugins: [createVirtualFsPlugin(req.files)],
      });

      const warnings = esbuildMessagesToDiagnostics(
        result.warnings ?? [],
        'warning',
        fallbackFile,
      );
      const code = result.outputFiles?.[0]?.text ?? '';

      workerScope.postMessage({
        type: 'build-result',
        id: req.id,
        ok: true,
        code,
        warnings,
        logs: warnings.map((w) => `${w.file}:${w.line}: warning: ${w.message}`),
      });
    } catch (err) {
      const failure = err as {
        errors?: EsbuildMessageLike[];
        warnings?: EsbuildMessageLike[];
        message?: string;
      };

      if (Array.isArray(failure?.errors) && failure.errors.length > 0) {
        const diagnostics = esbuildMessagesToDiagnostics(
          failure.errors,
          'error',
          fallbackFile,
        );
        const warnings = esbuildMessagesToDiagnostics(
          failure.warnings ?? [],
          'warning',
          fallbackFile,
        );

        let stderr = '';
        if (esbuild?.formatMessages) {
          try {
            const formatted = await esbuild.formatMessages(failure.errors, {
              kind: 'error',
              color: false,
            });
            stderr = formatted.join('\n').trim();
          } catch {
            stderr = '';
          }
        }
        if (!stderr) {
          stderr = diagnostics
            .map(
              (d) =>
                `ERROR: ${d.file || fallbackFile}:${d.line}${d.column ? `:${d.column}` : ''}: ${d.message}`,
            )
            .join('\n');
        }

        workerScope.postMessage({
          type: 'build-result',
          id: req.id,
          ok: false,
          diagnostics,
          warnings,
          stderr,
        });
        return;
      }

      const message = err instanceof Error ? err.message : String(err);
      workerScope.postMessage({
        type: 'build-result',
        id: req.id,
        ok: false,
        diagnostics: [
          {
            file: fallbackFile,
            line: 1,
            severity: 'error',
            message,
          },
        ],
        warnings: [],
        stderr: message,
      });
    }
  };
}
