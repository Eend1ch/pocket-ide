export interface FileTreeEntry {
  path: string;
  kind: 'file' | 'dir';
  size: number;
}

export interface FileTreeNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  size: number;
  children: FileTreeNode[];
}

const ENCODED_SEPARATOR_OR_NULL_RE = /%(?:2f|5c|00)/i;
const ENCODED_DOT_TRAVERSAL_RE = /%2e%2e/i;
const DOUBLE_ENCODED_TRAVERSAL_RE = /%25(?:2e|2f|5c|00)/i;

/**
 * Validates a relative file or directory path inside a project using the same
 * traversal and separator restrictions as Workspace path normalization.
 */
export function isValidRelativeEntryPath(input: string): boolean {
  const trimmed = input.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.includes('\0') || trimmed.includes('\\')) return false;
  if (trimmed.startsWith('/') || trimmed.endsWith('/')) return false;
  if (
    ENCODED_SEPARATOR_OR_NULL_RE.test(trimmed) ||
    ENCODED_DOT_TRAVERSAL_RE.test(trimmed) ||
    DOUBLE_ENCODED_TRAVERSAL_RE.test(trimmed)
  ) {
    return false;
  }

  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (segment.length === 0) return false;
    if (segment === '.' || segment === '..') return false;
    const decodedDots = segment.replace(/%2e/gi, '.');
    if (decodedDots === '.' || decodedDots === '..') return false;
  }

  return true;
}

/**
 * Validates a single file/folder basename for rename operations (no slashes).
 */
export function isValidEntryBasename(input: string): boolean {
  const trimmed = input.trim();
  if (trimmed.includes('/')) return false;
  return isValidRelativeEntryPath(trimmed);
}

export function getParentDir(entryPath: string): string {
  const idx = entryPath.lastIndexOf('/');
  return idx === -1 ? '' : entryPath.slice(0, idx);
}

export function getBasename(entryPath: string): string {
  const idx = entryPath.lastIndexOf('/');
  return idx === -1 ? entryPath : entryPath.slice(idx + 1);
}

export function getAncestorDirs(entryPath: string): string[] {
  const normalized = entryPath.replace(/^\/+|\/+$/g, '');
  if (!normalized) return [];
  const parts = normalized.split('/');
  const ancestors: string[] = [];
  for (let i = 1; i < parts.length; i += 1) {
    ancestors.push(parts.slice(0, i).join('/'));
  }
  return ancestors;
}

function compareNodes(a: FileTreeNode, b: FileTreeNode): number {
  if (a.kind !== b.kind) {
    return a.kind === 'dir' ? -1 : 1;
  }
  const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  if (cmp !== 0) return cmp;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

function sortTree(nodes: FileTreeNode[]): FileTreeNode[] {
  nodes.sort(compareNodes);
  for (const node of nodes) {
    if (node.kind === 'dir' && node.children.length > 0) {
      sortTree(node.children);
    }
  }
  return nodes;
}

/**
 * Converts a flat list of project entries into a hierarchical tree sorted
 * directories-first, alphabetically within each level.
 */
export function buildFileTree(entries: readonly FileTreeEntry[]): FileTreeNode[] {
  const roots: FileTreeNode[] = [];
  const dirMap = new Map<string, FileTreeNode>();
  const fileSet = new Set<string>();

  function ensureDir(dirPath: string): FileTreeNode {
    const existing = dirMap.get(dirPath);
    if (existing) return existing;

    const parentPath = getParentDir(dirPath);
    const node: FileTreeNode = {
      name: getBasename(dirPath),
      path: dirPath,
      kind: 'dir',
      size: 0,
      children: [],
    };
    dirMap.set(dirPath, node);

    if (parentPath) {
      const parent = ensureDir(parentPath);
      parent.children.push(node);
    } else {
      roots.push(node);
    }

    return node;
  }

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/^\/+|\/+$/g, '');
    if (!cleanPath) continue;

    if (entry.kind === 'dir') {
      ensureDir(cleanPath);
      continue;
    }

    if (fileSet.has(cleanPath)) continue;
    fileSet.add(cleanPath);

    const parentPath = getParentDir(cleanPath);
    const fileNode: FileTreeNode = {
      name: getBasename(cleanPath),
      path: cleanPath,
      kind: 'file',
      size: entry.size,
      children: [],
    };

    if (parentPath) {
      const parent = ensureDir(parentPath);
      parent.children.push(fileNode);
    } else {
      roots.push(fileNode);
    }
  }

  return sortTree(roots);
}

/**
 * Filters and ranks project files for Quick Open.
 */
export function filterQuickOpenFiles(
  entries: readonly FileTreeEntry[],
  query: string,
): FileTreeEntry[] {
  const files = entries.filter((entry) => entry.kind === 'file');
  const needle = query.trim().toLowerCase();

  if (!needle) {
    return [...files].sort((a, b) =>
      a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }),
    );
  }

  const scored: Array<{ entry: FileTreeEntry; score: number }> = [];
  for (const entry of files) {
    const pathLower = entry.path.toLowerCase();
    const baseLower = getBasename(entry.path).toLowerCase();

    if (baseLower === needle) {
      scored.push({ entry, score: 0 });
    } else if (baseLower.startsWith(needle)) {
      scored.push({ entry, score: 1 });
    } else if (baseLower.includes(needle)) {
      scored.push({ entry, score: 2 });
    } else if (pathLower.includes(needle)) {
      scored.push({ entry, score: 3 });
    }
  }

  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.entry.path.localeCompare(b.entry.path, undefined, {
      sensitivity: 'base',
    });
  });

  return scored.map((item) => item.entry);
}
