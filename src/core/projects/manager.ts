import type { MetaStore } from '../meta/store';
import type { ProjectMeta } from '../meta/types';
import { joinWorkspacePath, resolveProjectPath } from '../workspace/path';
import type { FileStat, Workspace } from '../workspace/types';
import { getTemplateById } from './templates';
import type { ProjectConfig, ProjectLang, TemplateId } from './types';

const CYRILLIC_TRANSLIT: Readonly<Record<string, string>> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  ґ: 'g',
  д: 'd',
  е: 'e',
  ё: 'yo',
  є: 'ye',
  ж: 'zh',
  з: 'z',
  и: 'i',
  і: 'i',
  ї: 'yi',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
};

const VALID_PROJECT_LANGS: ReadonlySet<string> = new Set<ProjectLang>([
  'web',
  'typescript',
  'python',
  'cpp',
  'empty',
]);

function transliterateToAscii(input: string): string {
  const lower = input.toLowerCase();
  let out = '';
  for (const ch of lower) {
    if (Object.prototype.hasOwnProperty.call(CYRILLIC_TRANSLIT, ch)) {
      out += CYRILLIC_TRANSLIT[ch] ?? '';
    } else {
      out += ch;
    }
  }
  return out.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

export function slugifyProjectId(
  name: string,
  existingIds: Iterable<string> = [],
): string {
  const used = new Set(existingIds);
  const ascii = transliterateToAscii(name);
  let base = ascii
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');

  if (!base) {
    base = 'project';
  }

  if (!used.has(base)) {
    return base;
  }

  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export async function allocateProjectId(
  ws: Workspace,
  metaStore: MetaStore,
  name: string,
): Promise<string> {
  const existingProjects = await metaStore.listProjects();
  const usedIds = new Set(existingProjects.map((project) => project.id));

  let candidate = slugifyProjectId(name, usedIds);
  while (await ws.exists(resolveProjectPath(candidate))) {
    usedIds.add(candidate);
    candidate = slugifyProjectId(name, usedIds);
  }
  return candidate;
}

export async function listProjects(
  metaStore: MetaStore,
): Promise<ProjectMeta[]> {
  const projects = await metaStore.listProjects();
  return [...projects].sort((a, b) => {
    if (b.lastOpenedAt !== a.lastOpenedAt) {
      return b.lastOpenedAt - a.lastOpenedAt;
    }
    if (b.updatedAt !== a.updatedAt) {
      return b.updatedAt - a.updatedAt;
    }
    if (b.createdAt !== a.createdAt) {
      return b.createdAt - a.createdAt;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export async function readProjectConfig(
  ws: Workspace,
  projectId: string,
): Promise<ProjectConfig> {
  const configPath = resolveProjectPath(projectId, 'project.json');
  const raw = await ws.readText(configPath);
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid project.json in project "${projectId}".`);
  }

  const record = parsed as Record<string, unknown>;
  const name = typeof record.name === 'string' ? record.name : projectId;
  const lang =
    typeof record.lang === 'string' && VALID_PROJECT_LANGS.has(record.lang)
      ? (record.lang as ProjectLang)
      : 'empty';
  const entry = typeof record.entry === 'string' ? record.entry : '';

  const config: ProjectConfig = { name, lang, entry };
  if (Array.isArray(record.sources)) {
    config.sources = record.sources.filter(
      (item): item is string => typeof item === 'string',
    );
  }
  if (Array.isArray(record.include)) {
    config.include = record.include.filter(
      (item): item is string => typeof item === 'string',
    );
  }
  if (Array.isArray(record.flags)) {
    config.flags = record.flags.filter(
      (item): item is string => typeof item === 'string',
    );
  }
  if (Array.isArray(record.stdinPresets)) {
    config.stdinPresets = record.stdinPresets.filter(
      (item): item is string => typeof item === 'string',
    );
  }

  return config;
}

export async function writeProjectConfig(
  ws: Workspace,
  projectId: string,
  config: ProjectConfig,
): Promise<void> {
  const configPath = resolveProjectPath(projectId, 'project.json');
  await ws.write(configPath, `${JSON.stringify(config, null, 2)}\n`);
}

export async function createProjectFromTemplate(
  ws: Workspace,
  metaStore: MetaStore,
  input: { name: string; templateId: TemplateId },
): Promise<ProjectMeta> {
  const template = getTemplateById(input.templateId);
  const projectName = input.name.trim() || 'Project';
  const projectId = await allocateProjectId(ws, metaStore, projectName);

  const projectRoot = resolveProjectPath(projectId);
  await ws.mkdir(projectRoot);

  const config: ProjectConfig = {
    ...template.config,
    name: projectName,
  };
  await writeProjectConfig(ws, projectId, config);

  const fileEntries = Object.entries(template.files);
  for (const [relPath, content] of fileEntries) {
    const fullPath = resolveProjectPath(projectId, relPath);
    await ws.write(fullPath, content);
  }

  const now = Date.now();
  const filePaths = fileEntries.map(([relPath]) => relPath);
  const openFile = filePaths.includes(config.entry)
    ? config.entry
    : filePaths[0];
  const fileCount = await countProjectFiles(ws, projectId);

  const meta: ProjectMeta = {
    id: projectId,
    name: projectName,
    lang: template.lang,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    ...(openFile ? { openFile } : {}),
    fileCount,
  };

  await metaStore.putProject(meta);
  return meta;
}

export async function openProject(
  metaStore: MetaStore,
  projectId: string,
): Promise<ProjectMeta> {
  const existing = await metaStore.getProject(projectId);
  if (!existing) {
    throw new Error(`Project not found: ${projectId}`);
  }

  const updated: ProjectMeta = {
    ...existing,
    lastOpenedAt: Date.now(),
  };
  await metaStore.putProject(updated);
  return updated;
}

export async function renameProject(
  ws: Workspace,
  metaStore: MetaStore,
  projectId: string,
  newName: string,
): Promise<ProjectMeta> {
  const trimmedName = newName.trim();
  if (!trimmedName) {
    throw new Error('Project name cannot be empty.');
  }

  const existing = await metaStore.getProject(projectId);
  if (!existing) {
    throw new Error(`Project not found: ${projectId}`);
  }

  const configPath = resolveProjectPath(projectId, 'project.json');
  if (await ws.exists(configPath)) {
    const config = await readProjectConfig(ws, projectId);
    await writeProjectConfig(ws, projectId, {
      ...config,
      name: trimmedName,
    });
  }

  const updated: ProjectMeta = {
    ...existing,
    name: trimmedName,
    updatedAt: Date.now(),
  };
  await metaStore.putProject(updated);
  return updated;
}

export async function deleteProject(
  ws: Workspace,
  metaStore: MetaStore,
  projectId: string,
): Promise<void> {
  const projectRoot = resolveProjectPath(projectId);
  if (await ws.exists(projectRoot)) {
    await ws.remove(projectRoot, { recursive: true });
  }
  await metaStore.deleteProject(projectId);
}

export interface ListProjectFilesOptions {
  includeConfig?: boolean;
}

export async function listProjectFilesRecursive(
  ws: Workspace,
  projectId: string,
  options: ListProjectFilesOptions = {},
): Promise<FileStat[]> {
  const includeConfig = options.includeConfig ?? true;
  const projectRoot = resolveProjectPath(projectId);
  const rootPrefix = `${projectRoot}/`;

  const results: FileStat[] = [];

  async function walk(dirWorkspacePath: string): Promise<void> {
    const entries = await ws.list(dirWorkspacePath);
    for (const entry of entries) {
      const relPath = entry.path.startsWith(rootPrefix)
        ? entry.path.slice(rootPrefix.length)
        : joinWorkspacePath(entry.path);

      if (!includeConfig && relPath === 'project.json' && entry.kind === 'file') {
        continue;
      }

      results.push({
        path: relPath,
        kind: entry.kind,
        size: entry.size,
        mtimeMs: entry.mtimeMs,
      });

      if (entry.kind === 'dir') {
        await walk(entry.path);
      }
    }
  }

  await walk(projectRoot);
  return results;
}

export async function countProjectFiles(
  ws: Workspace,
  projectId: string,
  options: ListProjectFilesOptions = {},
): Promise<number> {
  const entries = await listProjectFilesRecursive(ws, projectId, options);
  let count = 0;
  for (const entry of entries) {
    if (entry.kind === 'file') {
      count += 1;
    }
  }
  return count;
}

export async function updateProjectFileCount(
  ws: Workspace,
  metaStore: MetaStore,
  projectId: string,
): Promise<number> {
  const count = await countProjectFiles(ws, projectId);
  const existing = await metaStore.getProject(projectId);
  if (existing) {
    await metaStore.putProject({
      ...existing,
      fileCount: count,
      updatedAt: Date.now(),
    });
  }
  return count;
}
