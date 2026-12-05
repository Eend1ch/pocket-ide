import type { AdapterProject } from '../../core/engines/types';
import { normalizeWorkspacePath } from '../../core/workspace/path';
import type { Workspace } from '../../core/workspace/types';

export const CPP_BUILD_CACHE_ROOT = '.cache/build';

const COMPILABLE_CPP_EXTENSIONS = new Set([
  '.c',
  '.cpp',
  '.cc',
  '.cxx',
  '.C',
  '.CPP',
]);

const INCLUDE_DIRECTIVE_RE = /^\s*#\s*include\s*(?:"([^"]+)"|<([^>]+)>)/gm;

const encoder = new TextEncoder();

function normalizeRelPath(rawPath: string): string {
  let path = rawPath.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (path.startsWith('./') || path.startsWith('/')) {
    path = path.startsWith('./') ? path.slice(2) : path.slice(1);
  }
  if (path.length > 1 && path.endsWith('/')) {
    path = path.slice(0, -1);
  }
  return path;
}

function normalizeIncludeDir(rawDir: string): string {
  let dir = rawDir.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (dir.startsWith('./') || dir.startsWith('/')) {
    dir = dir.startsWith('./') ? dir.slice(2) : dir.slice(1);
  }
  if (dir.length > 1 && dir.endsWith('/')) {
    dir = dir.slice(0, -1);
  }
  return dir;
}

function getExtension(relPath: string): string {
  const norm = relPath.trim();
  const slashIdx = norm.lastIndexOf('/');
  const baseName = slashIdx === -1 ? norm : norm.slice(slashIdx + 1);
  const dotIdx = baseName.lastIndexOf('.');
  if (dotIdx <= 0) {
    return '';
  }
  return baseName.slice(dotIdx);
}

function isCompilableSourceFile(relPath: string): boolean {
  const ext = getExtension(relPath);
  return COMPILABLE_CPP_EXTENSIONS.has(ext);
}

/**
 * Returns true if the file is a C source file (lowercase `.c`).
 */
export function isCSourceFile(relPath: string): boolean {
  return getExtension(relPath) === '.c';
}

/**
 * Returns `'clang'` for `.c` files and `'clang++'` for all other C++ source files.
 */
export function getCompilerForFile(relPath: string): 'clang' | 'clang++' {
  return isCSourceFile(relPath) ? 'clang' : 'clang++';
}

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

function globToRegExp(rawPattern: string): RegExp {
  const pattern = normalizeRelPath(rawPattern);
  let regexStr = '^';

  for (let i = 0; i < pattern.length; ) {
    const ch = pattern[i]!;
    if (ch === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        regexStr += '(?:.*/)?';
        i += 3;
      } else {
        regexStr += '.*';
        i += 2;
      }
    } else if (ch === '*') {
      regexStr += '[^/]*';
      i += 1;
    } else if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
    } else {
      regexStr += escapeRegexChar(ch);
      i += 1;
    }
  }

  regexStr += '$';
  return new RegExp(regexStr);
}

function sortStrings(values: Iterable<string>): string[] {
  return Array.from(values).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Resolves the sorted, deduplicated list of C/C++ translation units to compile
 * from `config.sources`, falling back to `config.entry` or all discovered C/C++
 * source files when `entry` is unset.
 */
export function resolveCppSources(
  config: AdapterProject,
  allProjectFiles: readonly string[],
): string[] {
  const normalizedCompilable: string[] = [];
  const compilableSet = new Set<string>();

  for (const file of allProjectFiles) {
    const norm = normalizeRelPath(file);
    if (!norm || !isCompilableSourceFile(norm)) {
      continue;
    }
    if (!compilableSet.has(norm)) {
      compilableSet.add(norm);
      normalizedCompilable.push(norm);
    }
  }

  const rawSources = config.sources ?? config.config?.sources;
  if (rawSources && rawSources.length > 0) {
    const matched = new Set<string>();
    for (const rawPattern of rawSources) {
      const pattern = normalizeRelPath(rawPattern);
      if (!pattern) {
        continue;
      }
      const matcher = globToRegExp(pattern);
      for (const candidate of normalizedCompilable) {
        if (matcher.test(candidate)) {
          matched.add(candidate);
        }
      }
    }
    return sortStrings(matched);
  }

  const rawEntry = (config.entry ?? config.config?.entry)?.trim();
  if (rawEntry) {
    const normEntry = normalizeRelPath(rawEntry);
    if (normEntry && compilableSet.has(normEntry)) {
      return [normEntry];
    }
    return [];
  }

  return sortStrings(compilableSet);
}

/**
 * Filters unsafe driver flags (`-c`, `-o`), merges normalized `-I<dir>` flags
 * without duplicates, and ensures `-std=c++20` and `-fno-exceptions` for C++
 * builds unless overridden by user flags.
 */
export function normalizeCompileFlags(
  rawFlags: readonly string[] | undefined,
  isCpp: boolean,
  includeDirs: readonly string[],
): string[] {
  const result: string[] = [];
  const seenIncludes = new Set<string>();
  let hasStdFlag = false;
  let hasExceptionsFlag = false;

  const pushIncludeDir = (rawDir: string): void => {
    const normDir = normalizeIncludeDir(rawDir);
    if (!normDir) {
      return;
    }
    const incFlag = `-I${normDir}`;
    if (!seenIncludes.has(incFlag)) {
      seenIncludes.add(incFlag);
      result.push(incFlag);
    }
  };

  if (rawFlags) {
    for (let i = 0; i < rawFlags.length; i += 1) {
      const flag = rawFlags[i]?.trim() ?? '';
      if (!flag) {
        continue;
      }

      if (flag === '-c') {
        continue;
      }

      if (flag === '-o') {
        const next = rawFlags[i + 1]?.trim();
        if (next && !next.startsWith('-')) {
          i += 1;
        }
        continue;
      }

      if (flag.startsWith('-o') && flag.length > 2) {
        continue;
      }

      if (flag === '-I') {
        const next = rawFlags[i + 1];
        if (next !== undefined) {
          pushIncludeDir(next);
          i += 1;
        }
        continue;
      }

      if (flag.startsWith('-I') && flag.length > 2) {
        pushIncludeDir(flag.slice(2));
        continue;
      }

      if (flag.startsWith('-std=')) {
        hasStdFlag = true;
      }
      if (flag === '-fno-exceptions' || flag === '-fexceptions') {
        hasExceptionsFlag = true;
      }

      result.push(flag);
    }
  }

  for (const dir of includeDirs) {
    pushIncludeDir(dir);
  }

  if (isCpp) {
    if (!hasStdFlag) {
      result.push('-std=c++20');
    }
    if (!hasExceptionsFlag) {
      result.push('-fno-exceptions');
    }
  }

  return result;
}

function getDirName(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx === -1 ? '' : relPath.slice(0, idx);
}

function resolvePosixRelative(baseDir: string, target: string): string | null {
  const cleanedTarget = target.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!cleanedTarget || cleanedTarget.startsWith('/')) {
    return null;
  }

  const combined =
    baseDir && baseDir !== '.'
      ? `${baseDir}/${cleanedTarget}`
      : cleanedTarget;
  const parts = combined.split('/');
  const resolved: string[] = [];

  for (const part of parts) {
    if (!part || part === '.') {
      continue;
    }
    if (part === '..') {
      if (resolved.length === 0) {
        return null;
      }
      resolved.pop();
      continue;
    }
    resolved.push(part);
  }

  return resolved.length > 0 ? resolved.join('/') : null;
}

/**
 * Recursively discovers transitive `#include "..."` dependencies (and
 * `#include <...>` when matching a file inside `includeDirs`) with cycle
 * prevention. Returns sorted unique project-relative header paths.
 */
export function discoverTransitiveIncludes(
  sourcePath: string,
  projectTextFiles: Readonly<Record<string, string>>,
  includeDirs: readonly string[],
): string[] {
  const normalizedFiles = new Map<string, string>();
  for (const [key, content] of Object.entries(projectTextFiles)) {
    const normKey = normalizeRelPath(key);
    if (normKey) {
      normalizedFiles.set(normKey, content);
    }
  }

  const normSource = normalizeRelPath(sourcePath);
  if (!normSource || !normalizedFiles.has(normSource)) {
    return [];
  }

  const normIncludeDirs: string[] = [];
  for (const rawDir of includeDirs) {
    const normDir = normalizeIncludeDir(rawDir);
    if (normDir && !normIncludeDirs.includes(normDir)) {
      normIncludeDirs.push(normDir);
    }
  }

  const resolveHeader = (
    includingFile: string,
    includeTarget: string,
    isAngleBracket: boolean,
  ): string | null => {
    if (!isAngleBracket) {
      const fromCurrentDir = resolvePosixRelative(
        getDirName(includingFile),
        includeTarget,
      );
      if (fromCurrentDir && normalizedFiles.has(fromCurrentDir)) {
        return fromCurrentDir;
      }

      for (const incDir of normIncludeDirs) {
        const fromIncDir = resolvePosixRelative(incDir, includeTarget);
        if (fromIncDir && normalizedFiles.has(fromIncDir)) {
          return fromIncDir;
        }
      }

      const fromRoot = resolvePosixRelative('', includeTarget);
      if (fromRoot && normalizedFiles.has(fromRoot)) {
        return fromRoot;
      }

      return null;
    }

    for (const incDir of normIncludeDirs) {
      const fromIncDir = resolvePosixRelative(incDir, includeTarget);
      if (fromIncDir && normalizedFiles.has(fromIncDir)) {
        return fromIncDir;
      }
    }

    return null;
  };

  const discovered = new Set<string>();
  const visited = new Set<string>([normSource]);
  const queue: string[] = [normSource];

  while (queue.length > 0) {
    const currentFile = queue.shift()!;
    const content = normalizedFiles.get(currentFile);
    if (!content) {
      continue;
    }

    INCLUDE_DIRECTIVE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = INCLUDE_DIRECTIVE_RE.exec(content)) !== null) {
      const quoted = match[1];
      const angled = match[2];
      const target = quoted ?? angled;
      if (!target) {
        continue;
      }

      const resolved = resolveHeader(currentFile, target, quoted === undefined);
      if (!resolved) {
        continue;
      }

      if (resolved !== normSource) {
        discovered.add(resolved);
      }
      if (!visited.has(resolved)) {
        visited.add(resolved);
        queue.push(resolved);
      }
    }
  }

  return sortStrings(discovered);
}

/**
 * Computes a deterministic SHA-256 object cache key over length-prefixed
 * compiler metadata, flags, source path/bytes, and sorted header path/bytes.
 */
export async function computeObjectCacheKey(input: {
  engineVersion: string;
  compiler: 'clang' | 'clang++';
  flags: readonly string[];
  sourcePath: string;
  sourceBytes: Uint8Array;
  headers: ReadonlyArray<{ path: string; bytes: Uint8Array }>;
}): Promise<string> {
  const sortedHeaders = input.headers
    .map((header) => ({
      path: normalizeRelPath(header.path),
      bytes: header.bytes,
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  const pushUint32 = (value: number): void => {
    const buf = new Uint8Array(4);
    const view = new DataView(buf.buffer);
    view.setUint32(0, value >>> 0, false);
    chunks.push(buf);
    totalBytes += 4;
  };

  const pushBytes = (bytes: Uint8Array): void => {
    pushUint32(bytes.byteLength);
    chunks.push(bytes);
    totalBytes += bytes.byteLength;
  };

  const pushString = (text: string): void => {
    pushBytes(encoder.encode(text));
  };

  pushString('pocket-ide-cpp-obj-v1');
  pushString(input.engineVersion);
  pushString(input.compiler);

  pushUint32(input.flags.length);
  for (const flag of input.flags) {
    pushString(flag);
  }

  pushString(normalizeRelPath(input.sourcePath));
  pushBytes(input.sourceBytes);

  pushUint32(sortedHeaders.length);
  for (const header of sortedHeaders) {
    pushString(normalizeRelPath(header.path));
    pushBytes(header.bytes);
  }

  const payload = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    payload.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const digestBuffer = await crypto.subtle.digest('SHA-256', payload);
  const digestBytes = new Uint8Array(digestBuffer);
  return Array.from(digestBytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function validateSingleSegment(segment: string, label: string): string {
  const safe = normalizeWorkspacePath(segment);
  if (safe.includes('/')) {
    throw new Error(`${label} must be a single path segment.`);
  }
  return safe;
}

/**
 * Returns the validated workspace path for a cached compiled object file.
 */
export function getObjectCachePath(projectId: string, hash: string): string {
  const safeProjectId = validateSingleSegment(projectId, 'Project ID');
  const safeHash = validateSingleSegment(hash, 'Cache hash');
  return normalizeWorkspacePath(
    `${CPP_BUILD_CACHE_ROOT}/${safeProjectId}/${safeHash}.o`,
  );
}

/**
 * Reads a cached `.o` binary from the workspace, returning `null` if absent.
 */
export async function readCachedObject(
  ws: Workspace,
  projectId: string,
  hash: string,
): Promise<Uint8Array | null> {
  const cachePath = getObjectCachePath(projectId, hash);
  try {
    return await ws.read(cachePath);
  } catch {
    return null;
  }
}

/**
 * Writes a compiled `.o` binary to the workspace build cache.
 */
export async function writeCachedObject(
  ws: Workspace,
  projectId: string,
  hash: string,
  objectBytes: Uint8Array,
): Promise<void> {
  const cachePath = getObjectCachePath(projectId, hash);
  await ws.write(cachePath, new Uint8Array(objectBytes));
}

/**
 * Removes all cached object files for a single project.
 */
export async function clearProjectBuildCache(
  ws: Workspace,
  projectId: string,
): Promise<void> {
  const safeProjectId = validateSingleSegment(projectId, 'Project ID');
  const projectCacheDir = normalizeWorkspacePath(
    `${CPP_BUILD_CACHE_ROOT}/${safeProjectId}`,
  );
  if (await ws.exists(projectCacheDir)) {
    await ws.remove(projectCacheDir, { recursive: true });
  }
}

/**
 * Removes the entire C/C++ object build cache across all projects.
 */
export async function clearAllBuildCaches(ws: Workspace): Promise<void> {
  const cacheRoot = normalizeWorkspacePath(CPP_BUILD_CACHE_ROOT);
  if (await ws.exists(cacheRoot)) {
    await ws.remove(cacheRoot, { recursive: true });
  }
}
