import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { MetaStore } from '../meta/store';
import type { ProjectMeta } from '../meta/types';
import {
  WorkspacePathError,
  normalizeWorkspacePath,
  resolveProjectPath,
} from '../workspace/path';
import type { Workspace } from '../workspace/types';
import {
  allocateProjectId,
  countProjectFiles,
  listProjectFilesRecursive,
  writeProjectConfig,
} from './manager';
import type { ProjectConfig, ProjectLang } from './types';

const VALID_LANGS: ReadonlySet<string> = new Set<ProjectLang>([
  'web',
  'typescript',
  'python',
  'cpp',
  'empty',
]);

/**
 * Sanitizes an archive or upload relative path.
 * Returns `null` for OS metadata (`__MACOSX`, `.DS_Store`), directory entries,
 * or unsafe/traversal paths (`..`, `.`, leading `/`, `\`, `\0`, encoded traversal).
 */
export function sanitizeArchiveEntryPath(rawPath: string): string | null {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    return null;
  }

  // Skip directory entries explicitly emitted in zip central directory.
  if (rawPath.endsWith('/')) {
    return null;
  }

  if (
    rawPath.startsWith('/') ||
    rawPath.includes('\0') ||
    rawPath.includes('\\')
  ) {
    return null;
  }

  let normalized: string;
  try {
    normalized = normalizeWorkspacePath(rawPath);
  } catch (err) {
    if (err instanceof WorkspacePathError) {
      return null;
    }
    throw err;
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '__MACOSX' || seg === '.DS_Store') {
      return null;
    }
  }

  return normalized;
}

function isZipFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith('.zip') ||
    file.type === 'application/zip' ||
    file.type === 'application/x-zip-compressed'
  );
}

function unwrapSingleRootProjectDir(
  entries: Map<string, Uint8Array>,
): Map<string, Uint8Array> {
  if (entries.has('project.json') || entries.size === 0) {
    return entries;
  }

  let commonTop: string | null = null;
  for (const key of entries.keys()) {
    const slashIdx = key.indexOf('/');
    if (slashIdx <= 0) {
      return entries;
    }
    const top = key.slice(0, slashIdx);
    if (commonTop === null) {
      commonTop = top;
    } else if (commonTop !== top) {
      return entries;
    }
  }

  if (!commonTop || !entries.has(`${commonTop}/project.json`)) {
    return entries;
  }

  const prefix = `${commonTop}/`;
  const unwrapped = new Map<string, Uint8Array>();
  for (const [key, value] of entries.entries()) {
    const nextKey = key.slice(prefix.length);
    if (nextKey.length > 0) {
      unwrapped.set(nextKey, value);
    }
  }
  return unwrapped;
}

function inferProjectConfigFromFiles(
  projectName: string,
  filePaths: string[],
): ProjectConfig {
  const sorted = [...filePaths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const htmlFiles = sorted.filter((p) => /\.(html?|HTM[L]?)$/i.test(p));
  if (htmlFiles.length > 0) {
    const entry =
      htmlFiles.find((p) => p.toLowerCase() === 'index.html') ??
      htmlFiles[0] ??
      'index.html';
    return { name: projectName, lang: 'web', entry };
  }

  const cppSourceFiles = sorted.filter((p) =>
    /\.(cpp|cc|cxx|c)$/i.test(p),
  );
  if (cppSourceFiles.length > 0) {
    const entry =
      cppSourceFiles.find((p) => p === 'src/main.cpp') ??
      cppSourceFiles.find((p) => p === 'main.cpp') ??
      cppSourceFiles[0] ??
      'src/main.cpp';
    const allSrcCpp = cppSourceFiles.every(
      (p) => p.startsWith('src/') && p.endsWith('.cpp'),
    );
    const hasIncludeDir = sorted.some((p) => p.startsWith('include/'));
    return {
      name: projectName,
      lang: 'cpp',
      entry,
      sources: allSrcCpp ? ['src/**/*.cpp'] : cppSourceFiles,
      ...(hasIncludeDir ? { include: ['include'] } : {}),
      flags: ['-std=c++20', '-O1'],
    };
  }

  const pyFiles = sorted.filter((p) => /\.py$/i.test(p));
  if (pyFiles.length > 0) {
    const entry =
      pyFiles.find((p) => p === 'main.py') ?? pyFiles[0] ?? 'main.py';
    return { name: projectName, lang: 'python', entry };
  }

  const tsFiles = sorted.filter((p) => /\.(ts|tsx)$/i.test(p));
  if (tsFiles.length > 0) {
    const entry =
      tsFiles.find((p) => p === 'src/main.ts') ??
      tsFiles.find((p) => p === 'main.ts') ??
      tsFiles[0] ??
      'src/main.ts';
    return { name: projectName, lang: 'typescript', entry };
  }

  const jsFiles = sorted.filter((p) => /\.(js|mjs)$/i.test(p));
  if (jsFiles.length > 0) {
    return {
      name: projectName,
      lang: 'web',
      entry: jsFiles[0] ?? 'index.js',
    };
  }

  const readme = sorted.find((p) => p.toLowerCase() === 'readme.md');
  return {
    name: projectName,
    lang: 'empty',
    entry: readme ?? sorted[0] ?? 'README.md',
  };
}

function parseImportedConfig(
  rawBytes: Uint8Array,
  fallbackName: string,
  filePaths: string[],
): ProjectConfig {
  const inferred = inferProjectConfigFromFiles(fallbackName, filePaths);
  try {
    const parsed: unknown = JSON.parse(strFromU8(rawBytes));
    if (!parsed || typeof parsed !== 'object') {
      return inferred;
    }
    const rec = parsed as Record<string, unknown>;
    const name =
      typeof rec.name === 'string' && rec.name.trim().length > 0
        ? rec.name.trim()
        : fallbackName;
    const lang =
      typeof rec.lang === 'string' && VALID_LANGS.has(rec.lang)
        ? (rec.lang as ProjectLang)
        : inferred.lang;
    const entry =
      typeof rec.entry === 'string' && rec.entry.trim().length > 0
        ? normalizeWorkspacePath(rec.entry.trim())
        : inferred.entry;

    const config: ProjectConfig = { name, lang, entry };
    if (Array.isArray(rec.sources)) {
      config.sources = rec.sources.filter(
        (item): item is string => typeof item === 'string',
      );
    }
    if (Array.isArray(rec.include)) {
      config.include = rec.include.filter(
        (item): item is string => typeof item === 'string',
      );
    }
    if (Array.isArray(rec.flags)) {
      config.flags = rec.flags.filter(
        (item): item is string => typeof item === 'string',
      );
    }
    if (Array.isArray(rec.stdinPresets)) {
      config.stdinPresets = rec.stdinPresets.filter(
        (item): item is string => typeof item === 'string',
      );
    }
    return config;
  } catch {
    return inferred;
  }
}

export async function importFilesOrZip(
  ws: Workspace,
  projectId: string,
  files: File[],
): Promise<number> {
  // Validate target projectId upfront.
  resolveProjectPath(projectId);

  let importedCount = 0;

  for (const file of files) {
    if (isZipFile(file)) {
      const archiveBytes = new Uint8Array(await file.arrayBuffer());
      const entries = unzipSync(archiveBytes);

      for (const [rawEntryPath, entryBytes] of Object.entries(entries)) {
        const safeRel = sanitizeArchiveEntryPath(rawEntryPath);
        if (!safeRel) {
          continue;
        }
        const destPath = resolveProjectPath(projectId, safeRel);
        await ws.write(destPath, entryBytes);
        importedCount += 1;
      }
      continue;
    }

    const withRelative = file as File & { webkitRelativePath?: string };
    const candidateName =
      typeof withRelative.webkitRelativePath === 'string' &&
      withRelative.webkitRelativePath.length > 0
        ? withRelative.webkitRelativePath
        : file.name;

    const safeRel = sanitizeArchiveEntryPath(candidateName);
    if (!safeRel) {
      continue;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const destPath = resolveProjectPath(projectId, safeRel);
    await ws.write(destPath, bytes);
    importedCount += 1;
  }

  return importedCount;
}

export async function importZipAsNewProject(
  ws: Workspace,
  metaStore: MetaStore,
  file: File,
): Promise<ProjectMeta> {
  const archiveBytes = new Uint8Array(await file.arrayBuffer());
  const rawEntries = unzipSync(archiveBytes);

  const sanitizedEntries = new Map<string, Uint8Array>();
  for (const [rawPath, bytes] of Object.entries(rawEntries)) {
    const safeRel = sanitizeArchiveEntryPath(rawPath);
    if (!safeRel) {
      continue;
    }
    sanitizedEntries.set(safeRel, bytes);
  }

  const normalizedEntries = unwrapSingleRootProjectDir(sanitizedEntries);
  if (normalizedEntries.size === 0) {
    throw new Error('Zip archive contains no valid files to import.');
  }

  const fallbackName =
    file.name.replace(/\.zip$/i, '').trim() || 'Imported Project';
  const nonConfigPaths = Array.from(normalizedEntries.keys()).filter(
    (rel) => rel !== 'project.json',
  );

  const rawConfigBytes = normalizedEntries.get('project.json');
  const config = rawConfigBytes
    ? parseImportedConfig(rawConfigBytes, fallbackName, nonConfigPaths)
    : inferProjectConfigFromFiles(fallbackName, nonConfigPaths);

  const projectId = await allocateProjectId(ws, metaStore, config.name);
  await ws.mkdir(resolveProjectPath(projectId));

  for (const [relPath, data] of normalizedEntries.entries()) {
    if (relPath === 'project.json') {
      continue;
    }
    await ws.write(resolveProjectPath(projectId, relPath), data);
  }

  await writeProjectConfig(ws, projectId, config);

  const now = Date.now();
  const fileCount = await countProjectFiles(ws, projectId);
  const openFile = normalizedEntries.has(config.entry)
    ? config.entry
    : nonConfigPaths[0];

  const meta: ProjectMeta = {
    id: projectId,
    name: config.name,
    lang: config.lang,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    ...(openFile ? { openFile } : {}),
    fileCount,
  };

  await metaStore.putProject(meta);
  return meta;
}

export interface ExportZipOptions {
  bestEffort?: boolean;
  projectName?: string;
}

export async function buildProjectZipBytes(
  ws: Workspace,
  projectId: string,
  options: ExportZipOptions = {},
): Promise<Uint8Array> {
  const fileMap: Record<string, Uint8Array> = {};
  const errors: string[] = [];

  let entries: Awaited<ReturnType<typeof listProjectFilesRecursive>> = [];
  try {
    entries = await listProjectFilesRecursive(ws, projectId, {
      includeConfig: true,
    });
  } catch (err) {
    if (!options.bestEffort) {
      throw err;
    }
    errors.push(
      `[directory listing] ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  for (const entry of entries) {
    if (entry.kind !== 'file') {
      continue;
    }
    const workspacePath = resolveProjectPath(projectId, entry.path);
    try {
      fileMap[entry.path] = await ws.read(workspacePath);
    } catch (err) {
      if (!options.bestEffort) {
        throw err;
      }
      errors.push(
        `${entry.path}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (options.bestEffort && errors.length > 0) {
    const reportLines = [
      'PocketIDE Recovery Export Report',
      `Project ID: ${projectId}`,
      ...(options.projectName ? [`Project Name: ${options.projectName}`] : []),
      `Timestamp: ${new Date().toISOString()}`,
      `Recovered files: ${Object.keys(fileMap).length}`,
      `Unreadable entries: ${errors.length}`,
      '',
      'Errors:',
      ...errors.map((line) => `- ${line}`),
      '',
    ];
    fileMap['recovery-report.txt'] = strToU8(reportLines.join('\n'));
  }

  return zipSync(fileMap);
}

export async function buildAllProjectsZipBytes(
  ws: Workspace,
  metaStore: MetaStore,
): Promise<Uint8Array> {
  const projects = await metaStore.listProjects();
  const allFiles: Record<string, Uint8Array> = {};

  for (const project of projects) {
    const projectRoot = resolveProjectPath(project.id);
    if (!(await ws.exists(projectRoot))) {
      continue;
    }
    const entries = await listProjectFilesRecursive(ws, project.id, {
      includeConfig: true,
    });
    for (const entry of entries) {
      if (entry.kind !== 'file') {
        continue;
      }
      const workspacePath = resolveProjectPath(project.id, entry.path);
      allFiles[`${project.id}/${entry.path}`] = await ws.read(workspacePath);
    }
  }

  return zipSync(allFiles);
}

function inferMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return 'text/html;charset=utf-8';
  }
  if (lower.endsWith('.css')) {
    return 'text/css;charset=utf-8';
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) {
    return 'application/javascript;charset=utf-8';
  }
  if (lower.endsWith('.json')) {
    return 'application/json;charset=utf-8';
  }
  if (lower.endsWith('.svg')) {
    return 'image/svg+xml';
  }
  if (lower.endsWith('.zip')) {
    return 'application/zip';
  }
  if (
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.py') ||
    lower.endsWith('.ts') ||
    lower.endsWith('.cpp') ||
    lower.endsWith('.hpp') ||
    lower.endsWith('.h') ||
    lower.endsWith('.c')
  ) {
    return 'text/plain;charset=utf-8';
  }
  return 'application/octet-stream';
}

function sanitizeDownloadFilename(name: string, fallback: string): string {
  const cleaned = name.replace(/[/\\:\0<>|"?*]/g, '-').trim();
  return cleaned || fallback;
}

export async function triggerDownloadOrShare(
  filename: string,
  bytes: Uint8Array,
  mime: string,
): Promise<void> {
  const payload = new Uint8Array(bytes);

  if (
    typeof File !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    const file = new File([payload], filename, { type: mime });
    const canShareFiles =
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] });

    if (canShareFiles) {
      try {
        await navigator.share({ files: [file], title: filename });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        // Fall back to anchor download if share fails in restricted context.
      }
    }
  }

  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    throw new Error('File download is unavailable in this environment.');
  }

  const blob = new Blob([payload], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';

  const parent = document.body ?? document.documentElement;
  parent.appendChild(anchor);
  anchor.click();
  anchor.remove();

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export async function exportFile(
  ws: Workspace,
  projectId: string,
  relPath: string,
): Promise<void> {
  const cleanRel = normalizeWorkspacePath(relPath);
  const bytes = await ws.read(resolveProjectPath(projectId, cleanRel));
  const baseName = cleanRel.split('/').pop() || 'file';
  const mime = inferMimeType(baseName);
  await triggerDownloadOrShare(baseName, bytes, mime);
}

export async function exportProjectZip(
  ws: Workspace,
  projectId: string,
  projectName?: string,
  options?: { bestEffort?: boolean },
): Promise<void> {
  const bytes = await buildProjectZipBytes(ws, projectId, {
    bestEffort: options?.bestEffort,
    projectName,
  });
  const safeBase = sanitizeDownloadFilename(
    projectName ?? projectId,
    projectId,
  );
  const filename = safeBase.toLowerCase().endsWith('.zip')
    ? safeBase
    : `${safeBase}.zip`;
  await triggerDownloadOrShare(filename, bytes, 'application/zip');
}

export async function exportAllProjectsZip(
  ws: Workspace,
  metaStore: MetaStore,
): Promise<void> {
  const bytes = await buildAllProjectsZipBytes(ws, metaStore);
  await triggerDownloadOrShare(
    'pocket-ide-projects.zip',
    bytes,
    'application/zip',
  );
}

export { strFromU8, strToU8 };
