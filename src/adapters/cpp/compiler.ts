import type {
  AdapterProject,
  BuildResult,
  Diagnostic,
} from '../../core/engines/types';
import {
  listProjectFilesRecursive,
  readProjectConfig,
} from '../../core/projects/manager';
import type { ProjectConfig } from '../../core/projects/types';
import { resolveProjectPath } from '../../core/workspace/path';
import type { Workspace } from '../../core/workspace/types';
import {
  computeObjectCacheKey,
  discoverTransitiveIncludes,
  getCompilerForFile,
  isCSourceFile,
  normalizeCompileFlags,
  readCachedObject,
  resolveCppSources,
  writeCachedObject,
} from './build-cache';
import { normalizeClangPath, parseClangDiagnostics } from './diagnostics';

export interface ClangStepResult {
  ok: boolean;
  outputBytes?: Uint8Array;
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface ClangCompileRunner {
  compileUnit(req: {
    compiler: 'clang' | 'clang++';
    args: string[];
    files: Record<string, Uint8Array>;
    outputName: string;
  }): Promise<ClangStepResult>;
  linkObjects(req: {
    compiler: 'clang' | 'clang++';
    args: string[];
    objects: Record<string, Uint8Array>;
    outputName: string;
  }): Promise<ClangStepResult>;
}

export interface CppBuildOutput extends BuildResult {
  wasmBytes?: Uint8Array;
}

const decoder = new TextDecoder();

const BINARY_SKIP_EXTENSIONS = new Set([
  '.o',
  '.obj',
  '.a',
  '.so',
  '.dylib',
  '.dll',
  '.exe',
  '.wasm',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.zip',
  '.tar',
  '.gz',
  '.pdf',
]);

function getLowerExtension(relPath: string): string {
  const slashIdx = relPath.lastIndexOf('/');
  const baseName = slashIdx === -1 ? relPath : relPath.slice(slashIdx + 1);
  const dotIdx = baseName.lastIndexOf('.');
  if (dotIdx <= 0) {
    return '';
  }
  return baseName.slice(dotIdx).toLowerCase();
}

function isCacheOrConfigArtifact(relPath: string): boolean {
  return (
    relPath === 'project.json' ||
    relPath === '.cache' ||
    relPath.startsWith('.cache/')
  );
}

function appendUniqueDiagnostics(
  target: Diagnostic[],
  seen: Set<string>,
  incoming: readonly Diagnostic[],
): void {
  for (const diag of incoming) {
    const key = `${diag.file}\0${diag.line}\0${diag.column ?? ''}\0${diag.severity}\0${diag.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      target.push(diag);
    }
  }
}

function emitOutputLines(
  text: string,
  emitLog: (line: string) => void,
): void {
  if (!text) {
    return;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (line.length > 0) {
      emitLog(line);
    }
  }
}

/**
 * Converts a flat map of POSIX relative paths (`src/main.cpp`) into a nested
 * directory object tree compatible with `@yowasp/clang`'s virtual filesystem.
 */
export function buildNestedVirtualTree(
  flatFiles: Readonly<Record<string, Uint8Array>>,
): Record<string, unknown> {
  const root: Record<string, unknown> = {};

  for (const [rawPath, bytes] of Object.entries(flatFiles)) {
    const cleaned = rawPath
      .trim()
      .replace(/\\/g, '/')
      .replace(/\/{2,}/g, '/')
      .replace(/^(?:\.\/|\/)+/, '');

    if (!cleaned) {
      continue;
    }

    const segments = cleaned.split('/').filter((seg) => seg && seg !== '.');
    if (segments.length === 0) {
      continue;
    }

    let cursor = root;
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      if (seg === '..') {
        throw new Error(`Invalid virtual path segment ".." in "${rawPath}".`);
      }

      const isLeaf = i === segments.length - 1;
      if (isLeaf) {
        const existing = cursor[seg];
        if (
          existing !== undefined &&
          !(existing instanceof Uint8Array)
        ) {
          throw new Error(
            `Virtual tree path conflict: "${cleaned}" collides with a directory.`,
          );
        }
        cursor[seg] = bytes;
      } else {
        const existing = cursor[seg];
        if (existing === undefined) {
          const nextDir: Record<string, unknown> = {};
          cursor[seg] = nextDir;
          cursor = nextDir;
        } else if (existing instanceof Uint8Array) {
          throw new Error(
            `Virtual tree path conflict: "${cleaned}" traverses through file "${seg}".`,
          );
        } else {
          cursor = existing as Record<string, unknown>;
        }
      }
    }
  }

  return root;
}

/**
 * Executes an incremental multi-TU C/C++ compilation and link pipeline using
 * per-TU SHA-256 object caching and the injected `ClangCompileRunner`.
 */
export async function executeCppBuild(options: {
  projectId: string;
  config: AdapterProject;
  engineVersion: string;
  ws: Workspace;
  runner: ClangCompileRunner;
  log?: (line: string) => void;
}): Promise<CppBuildOutput> {
  const startedAt = Date.now();
  const { projectId, config, engineVersion, ws, runner, log } = options;

  const logs: string[] = [];
  const diagnostics: Diagnostic[] = [];
  const seenDiagnostics = new Set<string>();
  let cacheHits = 0;
  let cacheMisses = 0;

  const emitLog = (line: string): void => {
    logs.push(line);
    log?.(line);
  };

  let effectiveConfig = config;
  if (
    config.sources === undefined &&
    config.config === undefined &&
    config.include === undefined &&
    config.flags === undefined &&
    config.entry === undefined
  ) {
    try {
      const diskConfig: ProjectConfig = await readProjectConfig(ws, projectId);
      effectiveConfig = { ...config, config: diskConfig };
    } catch {
      // Ignore missing or unreadable project.json
    }
  }

  const entries = await listProjectFilesRecursive(ws, projectId, {
    includeConfig: false,
  });

  const allProjectFiles: string[] = [];
  const projectBytesFiles: Record<string, Uint8Array> = {};
  const projectTextFiles: Record<string, string> = {};
  const virtualInputFiles: Record<string, Uint8Array> = {};

  for (const entry of entries) {
    if (entry.kind !== 'file' || isCacheOrConfigArtifact(entry.path)) {
      continue;
    }

    allProjectFiles.push(entry.path);
    const bytes = await ws.read(resolveProjectPath(projectId, entry.path));
    projectBytesFiles[entry.path] = bytes;

    const ext = getLowerExtension(entry.path);
    if (!BINARY_SKIP_EXTENSIONS.has(ext)) {
      virtualInputFiles[entry.path] = bytes;
      if (!bytes.includes(0)) {
        try {
          projectTextFiles[entry.path] = decoder.decode(bytes);
        } catch {
          // Skip non-UTF8 content when scanning includes
        }
      }
    }
  }

  const sourceFiles = resolveCppSources(effectiveConfig, allProjectFiles);
  if (sourceFiles.length === 0) {
    const rawFallbackEntry =
      effectiveConfig.entry?.trim() ||
      effectiveConfig.config?.entry?.trim() ||
      'src/main.cpp';
    const fallbackFile = normalizeClangPath(rawFallbackEntry) || 'src/main.cpp';
    const message = 'No C/C++ source files found to compile.';
    diagnostics.push({
      file: fallbackFile,
      line: 1,
      severity: 'error',
      message,
    });
    emitLog(`[build] ${message}`);
    return {
      ok: false,
      diagnostics,
      logs,
      durationMs: Math.max(0, Date.now() - startedAt),
      cacheHits,
      cacheMisses,
    };
  }

  const includeDirs =
    effectiveConfig.include ?? effectiveConfig.config?.include ?? [];
  const rawFlags = effectiveConfig.flags ?? effectiveConfig.config?.flags ?? [];

  const objects: Record<string, Uint8Array> = {};
  let anyCpp = false;

  for (let idx = 0; idx < sourceFiles.length; idx += 1) {
    const sourcePath = sourceFiles[idx]!;
    const isCpp = !isCSourceFile(sourcePath);
    if (isCpp) {
      anyCpp = true;
    }

    const compiler = getCompilerForFile(sourcePath);
    const flags = normalizeCompileFlags(rawFlags, isCpp, includeDirs);
    const sourceBytes =
      projectBytesFiles[sourcePath] ??
      (await ws.read(resolveProjectPath(projectId, sourcePath)));

    const transitiveHeaders = discoverTransitiveIncludes(
      sourcePath,
      projectTextFiles,
      includeDirs,
    );
    const headers = transitiveHeaders.map((headerPath) => ({
      path: headerPath,
      bytes: projectBytesFiles[headerPath] ?? new Uint8Array(0),
    }));

    const cacheKey = await computeObjectCacheKey({
      engineVersion,
      compiler,
      flags,
      sourcePath,
      sourceBytes,
      headers,
    });

    const objName = `__obj/tu_${idx}.o`;
    let cachedObj: Uint8Array | null = null;
    try {
      cachedObj = await readCachedObject(ws, projectId, cacheKey);
    } catch {
      cachedObj = null;
    }

    if (cachedObj !== null) {
      cacheHits += 1;
      emitLog(`[build] cached ${sourcePath}`);
      objects[objName] = cachedObj;
      continue;
    }

    cacheMisses += 1;
    emitLog(`[build] compiling ${sourcePath}`);

    const filesForStep: Record<string, Uint8Array> = {
      ...virtualInputFiles,
      [sourcePath]: sourceBytes,
    };

    const stepResult = await runner.compileUnit({
      compiler,
      args: [...flags, '-c', sourcePath, '-o', objName],
      files: filesForStep,
      outputName: objName,
    });

    const stepOutput = [stepResult.stderr, stepResult.stdout]
      .filter(Boolean)
      .join('\n');
    const stepDiags = parseClangDiagnostics(stepOutput, sourcePath);
    appendUniqueDiagnostics(diagnostics, seenDiagnostics, stepDiags);

    if (!stepResult.ok || !stepResult.outputBytes) {
      emitOutputLines(stepResult.stderr, emitLog);
      emitOutputLines(stepResult.stdout, emitLog);
      return {
        ok: false,
        diagnostics,
        logs,
        durationMs: Math.max(0, Date.now() - startedAt),
        cacheHits,
        cacheMisses,
      };
    }

    emitOutputLines(stepResult.stderr, emitLog);

    try {
      await writeCachedObject(ws, projectId, cacheKey, stepResult.outputBytes);
    } catch {
      // Ignore cache write failures so compilation still succeeds
    }

    objects[objName] = stepResult.outputBytes;
  }

  const objectNames = Object.keys(objects);
  emitLog(`[build] linking ${objectNames.length} object(s)...`);

  const linkCompiler: 'clang' | 'clang++' = anyCpp ? 'clang++' : 'clang';
  const linkArgs = [
    ...objectNames,
    ...(anyCpp ? ['-fno-exceptions'] : []),
    '-o',
    'program.wasm',
  ];

  const linkResult = await runner.linkObjects({
    compiler: linkCompiler,
    args: linkArgs,
    objects,
    outputName: 'program.wasm',
  });

  const linkFallbackFile =
    sourceFiles[0] ||
    normalizeClangPath(
      effectiveConfig.entry?.trim() ||
        effectiveConfig.config?.entry?.trim() ||
        'src/main.cpp',
    ) ||
    'src/main.cpp';
  const linkOutput = [linkResult.stderr, linkResult.stdout]
    .filter(Boolean)
    .join('\n');
  const linkDiags = parseClangDiagnostics(linkOutput, linkFallbackFile);
  appendUniqueDiagnostics(diagnostics, seenDiagnostics, linkDiags);

  if (!linkResult.ok || !linkResult.outputBytes) {
    emitOutputLines(linkResult.stderr, emitLog);
    emitOutputLines(linkResult.stdout, emitLog);
    return {
      ok: false,
      diagnostics,
      logs,
      durationMs: Math.max(0, Date.now() - startedAt),
      cacheHits,
      cacheMisses,
    };
  }

  emitOutputLines(linkResult.stderr, emitLog);
  const durationMs = Math.max(0, Date.now() - startedAt);
  emitLog(
    `[build] built in ${durationMs}ms (${cacheHits} cached, ${cacheMisses} compiled)`,
  );

  return {
    ok: true,
    diagnostics,
    logs,
    durationMs,
    cacheHits,
    cacheMisses,
    wasmBytes: linkResult.outputBytes,
  };
}
