import { joinWorkspacePath, normalizeWorkspacePath } from './path';
import type {
  FileStat,
  RemoveOptions,
  WatchEvent,
  WatchListener,
  Workspace,
} from './types';

interface MemoryFileEntry {
  kind: 'file';
  data: Uint8Array;
  mtimeMs: number;
}

interface MemoryDirEntry {
  kind: 'dir';
  mtimeMs: number;
}

type MemoryEntry = MemoryFileEntry | MemoryDirEntry;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function getParentPath(normalizedPath: string): string {
  const idx = normalizedPath.lastIndexOf('/');
  return idx === -1 ? '' : normalizedPath.slice(0, idx);
}

function sortFileStats(entries: FileStat[]): FileStat[] {
  return entries.sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === 'dir' ? -1 : 1;
    }
    if (a.path < b.path) return -1;
    if (a.path > b.path) return 1;
    return 0;
  });
}

export class MemoryWorkspace implements Workspace {
  readonly backend = 'memory' as const;
  private readonly entries = new Map<string, MemoryEntry>();
  private readonly listeners = new Set<WatchListener>();

  constructor() {
    const now = Date.now();
    this.entries.set('', { kind: 'dir', mtimeMs: now });
    this.entries.set('projects', { kind: 'dir', mtimeMs: now });
    this.entries.set('.cache', { kind: 'dir', mtimeMs: now });
  }

  async init(): Promise<void> {
    const now = Date.now();
    if (!this.entries.has('')) {
      this.entries.set('', { kind: 'dir', mtimeMs: now });
    }
    if (!this.entries.has('projects')) {
      this.entries.set('projects', { kind: 'dir', mtimeMs: now });
    }
    if (!this.entries.has('.cache')) {
      this.entries.set('.cache', { kind: 'dir', mtimeMs: now });
    }
  }

  async read(path: string): Promise<Uint8Array> {
    const norm = normalizeWorkspacePath(path);
    const entry = this.entries.get(norm);
    if (!entry) {
      throw new Error(`File not found: ${norm}`);
    }
    if (entry.kind !== 'file') {
      throw new Error(`Cannot read directory as file: ${norm}`);
    }
    return new Uint8Array(entry.data);
  }

  async readText(path: string): Promise<string> {
    const bytes = await this.read(path);
    return decoder.decode(bytes);
  }

  async write(path: string, data: Uint8Array | string): Promise<void> {
    const norm = normalizeWorkspacePath(path);
    const existing = this.entries.get(norm);
    if (existing && existing.kind === 'dir') {
      throw new Error(`Cannot overwrite directory with file: ${norm}`);
    }

    const parent = getParentPath(norm);
    this.ensureDirHierarchy(parent);

    const bytes =
      typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data);
    this.entries.set(norm, {
      kind: 'file',
      data: bytes,
      mtimeMs: Date.now(),
    });

    this.emit({ type: 'write', path: norm });
  }

  async mkdir(path: string): Promise<void> {
    const norm = normalizeWorkspacePath(path);
    const existed = this.entries.has(norm);
    this.ensureDirHierarchy(norm);
    if (!existed) {
      this.emit({ type: 'mkdir', path: norm });
    }
  }

  async list(dirPath: string): Promise<FileStat[]> {
    const norm = normalizeWorkspacePath(dirPath, { allowRoot: true });
    const dir = this.entries.get(norm);
    if (!dir) {
      throw new Error(`Directory not found: ${norm || '/'}`);
    }
    if (dir.kind !== 'dir') {
      throw new Error(`Path is not a directory: ${norm}`);
    }

    const results: FileStat[] = [];
    for (const [entryPath, entry] of this.entries.entries()) {
      if (entryPath === '') continue;
      if (getParentPath(entryPath) === norm) {
        results.push({
          path: entryPath,
          kind: entry.kind,
          size: entry.kind === 'file' ? entry.data.byteLength : 0,
          mtimeMs: entry.mtimeMs,
        });
      }
    }

    return sortFileStats(results);
  }

  async move(fromPath: string, toPath: string): Promise<void> {
    const normFrom = normalizeWorkspacePath(fromPath);
    const normTo = normalizeWorkspacePath(toPath);

    const fromEntry = this.entries.get(normFrom);
    if (!fromEntry) {
      throw new Error(`Source path not found: ${normFrom}`);
    }

    if (normFrom === normTo) {
      return;
    }

    if (
      fromEntry.kind === 'dir' &&
      normTo.startsWith(`${normFrom}/`)
    ) {
      throw new Error(
        `Cannot move directory "${normFrom}" into its descendant "${normTo}".`,
      );
    }

    const toEntry = this.entries.get(normTo);
    if (toEntry) {
      if (fromEntry.kind === 'dir') {
        throw new Error(`Target path already exists: ${normTo}`);
      }
      if (toEntry.kind === 'dir') {
        throw new Error(`Cannot overwrite directory "${normTo}" with a file.`);
      }
    }

    const targetParent = getParentPath(normTo);
    this.ensureDirHierarchy(targetParent);

    if (fromEntry.kind === 'file') {
      this.entries.delete(normFrom);
      this.entries.set(normTo, {
        kind: 'file',
        data: new Uint8Array(fromEntry.data),
        mtimeMs: Date.now(),
      });
    } else {
      const prefix = `${normFrom}/`;
      const toMove: Array<[string, MemoryEntry]> = [];
      for (const [key, value] of this.entries.entries()) {
        if (key === normFrom || key.startsWith(prefix)) {
          toMove.push([key, value]);
        }
      }

      for (const [key] of toMove) {
        this.entries.delete(key);
      }

      const now = Date.now();
      for (const [key, value] of toMove) {
        const suffix = key.slice(normFrom.length);
        const nextPath = suffix ? joinWorkspacePath(normTo, suffix.slice(1)) : normTo;
        if (value.kind === 'file') {
          this.entries.set(nextPath, {
            kind: 'file',
            data: new Uint8Array(value.data),
            mtimeMs: value.mtimeMs,
          });
        } else {
          this.entries.set(nextPath, {
            kind: 'dir',
            mtimeMs: key === normFrom ? now : value.mtimeMs,
          });
        }
      }
    }

    this.emit({ type: 'move', path: normFrom, targetPath: normTo });
  }

  async remove(path: string, opts?: RemoveOptions): Promise<void> {
    const norm = normalizeWorkspacePath(path);
    const entry = this.entries.get(norm);
    if (!entry) {
      throw new Error(`Path not found: ${norm}`);
    }

    if (entry.kind === 'dir') {
      const prefix = `${norm}/`;
      const descendants: string[] = [];
      for (const key of this.entries.keys()) {
        if (key.startsWith(prefix)) {
          descendants.push(key);
        }
      }

      if (descendants.length > 0 && !opts?.recursive) {
        throw new Error(`Directory is not empty: ${norm}`);
      }

      for (const key of descendants) {
        this.entries.delete(key);
      }
    }

    this.entries.delete(norm);
    this.emit({ type: 'remove', path: norm });
  }

  async stat(path: string): Promise<FileStat> {
    const norm = normalizeWorkspacePath(path, { allowRoot: true });
    const entry = this.entries.get(norm);
    if (!entry) {
      throw new Error(`Path not found: ${norm || '/'}`);
    }
    return {
      path: norm,
      kind: entry.kind,
      size: entry.kind === 'file' ? entry.data.byteLength : 0,
      mtimeMs: entry.mtimeMs,
    };
  }

  async exists(path: string): Promise<boolean> {
    const norm = normalizeWorkspacePath(path, { allowRoot: true });
    return this.entries.has(norm);
  }

  watch(listener: WatchListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private ensureDirHierarchy(dirPath: string): void {
    if (dirPath === '') {
      return;
    }

    const segments = dirPath.split('/');
    let current = '';
    const now = Date.now();

    for (const seg of segments) {
      current = current ? `${current}/${seg}` : seg;
      const existing = this.entries.get(current);
      if (existing) {
        if (existing.kind !== 'dir') {
          throw new Error(`Parent path is a file, not a directory: ${current}`);
        }
      } else {
        this.entries.set(current, { kind: 'dir', mtimeMs: now });
      }
    }
  }

  private emit(event: WatchEvent): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }
}
