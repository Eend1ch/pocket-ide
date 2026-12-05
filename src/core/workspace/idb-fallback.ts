import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { joinWorkspacePath, normalizeWorkspacePath } from './path';
import type {
  FileStat,
  RemoveOptions,
  WatchEvent,
  WatchListener,
  Workspace,
} from './types';

const IDB_WORKSPACE_DB = 'pocket-ide-workspace-fallback';
const IDB_WORKSPACE_VERSION = 1;

interface StoredEntry {
  path: string;
  kind: 'file' | 'dir';
  data?: Uint8Array;
  mtimeMs: number;
}

interface WorkspaceFallbackDB extends DBSchema {
  entries: {
    key: string;
    value: StoredEntry;
  };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function createNotFoundError(path: string): Error {
  const err = new Error(`Workspace path not found: ${path}`);
  err.name = 'NotFoundError';
  return err;
}

function createTypeMismatchError(message: string): Error {
  const err = new Error(message);
  err.name = 'TypeMismatchError';
  return err;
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

/**
 * IndexedDB-backed Workspace fallback used when OPFS is unavailable or throws
 * (e.g., iOS Safari Private Browsing or ephemeral browser contexts).
 */
export class IdbWorkspace implements Workspace {
  readonly backend = 'idb' as const;
  private readonly dbName: string;
  private db: IDBPDatabase<WorkspaceFallbackDB> | null = null;
  private openPromise: Promise<void> | null = null;
  private readonly listeners = new Set<WatchListener>();

  constructor(dbName = IDB_WORKSPACE_DB) {
    this.dbName = dbName;
  }

  async init(): Promise<void> {
    if (this.db) return;
    if (this.openPromise) return this.openPromise;

    this.openPromise = (async () => {
      if (typeof indexedDB === 'undefined') {
        throw new Error('IndexedDB is unavailable.');
      }
      this.db = await openDB<WorkspaceFallbackDB>(
        this.dbName,
        IDB_WORKSPACE_VERSION,
        {
          upgrade(db) {
            if (!db.objectStoreNames.contains('entries')) {
              db.createObjectStore('entries', { keyPath: 'path' });
            }
          },
        },
      );
      await this.ensureDirInternal('projects');
      await this.ensureDirInternal('.cache');
    })();

    try {
      await this.openPromise;
    } catch (err) {
      this.openPromise = null;
      throw err;
    }
  }

  async read(path: string): Promise<Uint8Array> {
    const db = await this.requireDb();
    const norm = normalizeWorkspacePath(path);
    const entry = await db.get('entries', norm);
    if (!entry) {
      throw createNotFoundError(norm);
    }
    if (entry.kind !== 'file') {
      throw createTypeMismatchError(`Path is a directory, not a file: ${norm}`);
    }
    return new Uint8Array(entry.data ?? new Uint8Array(0));
  }

  async readText(path: string): Promise<string> {
    const bytes = await this.read(path);
    return decoder.decode(bytes);
  }

  async write(path: string, data: Uint8Array | string): Promise<void> {
    const db = await this.requireDb();
    const norm = normalizeWorkspacePath(path);
    const existing = await db.get('entries', norm);
    if (existing && existing.kind === 'dir') {
      throw createTypeMismatchError(`Cannot overwrite directory "${norm}" with a file.`);
    }

    await this.ensureParentDirs(norm);
    const bytes =
      typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data);
    await db.put('entries', {
      path: norm,
      kind: 'file',
      data: bytes,
      mtimeMs: Date.now(),
    });
    this.emit({ type: 'write', path: norm });
  }

  async mkdir(path: string): Promise<void> {
    await this.requireDb();
    const norm = normalizeWorkspacePath(path);
    const existed = await this.exists(norm);
    await this.ensureDirInternal(norm);
    if (!existed) {
      this.emit({ type: 'mkdir', path: norm });
    }
  }

  async list(dirPath: string): Promise<FileStat[]> {
    const db = await this.requireDb();
    const norm = normalizeWorkspacePath(dirPath, { allowRoot: true });
    if (norm !== '') {
      const target = await db.get('entries', norm);
      if (!target) {
        throw createNotFoundError(norm);
      }
      if (target.kind !== 'dir') {
        throw createTypeMismatchError(`Path is not a directory: ${norm}`);
      }
    }

    const all = await db.getAll('entries');
    const prefix = norm === '' ? '' : `${norm}/`;
    const results: FileStat[] = [];

    for (const entry of all) {
      if (entry.path === '' || !entry.path.startsWith(prefix)) continue;
      const rest = entry.path.slice(prefix.length);
      if (rest.length === 0 || rest.includes('/')) continue;
      results.push({
        path: entry.path,
        kind: entry.kind,
        size: entry.kind === 'file' ? (entry.data?.byteLength ?? 0) : 0,
        mtimeMs: entry.mtimeMs,
      });
    }

    return sortFileStats(results);
  }

  async move(fromPath: string, toPath: string): Promise<void> {
    const db = await this.requireDb();
    const normFrom = normalizeWorkspacePath(fromPath);
    const normTo = normalizeWorkspacePath(toPath);

    const fromEntry = await db.get('entries', normFrom);
    if (!fromEntry) {
      throw createNotFoundError(normFrom);
    }
    if (normFrom === normTo) return;

    if (fromEntry.kind === 'dir' && normTo.startsWith(`${normFrom}/`)) {
      throw new Error(
        `Cannot move directory "${normFrom}" into its descendant "${normTo}".`,
      );
    }

    const toExisting = await db.get('entries', normTo);
    if (toExisting) {
      if (fromEntry.kind === 'dir') {
        throw new Error(`Target path already exists: ${normTo}`);
      }
      if (toExisting.kind === 'dir') {
        throw new Error(`Cannot overwrite directory "${normTo}" with a file.`);
      }
    }

    await this.ensureParentDirs(normTo);
    if (fromEntry.kind === 'file') {
      await db.put('entries', {
        path: normTo,
        kind: 'file',
        data: new Uint8Array(fromEntry.data ?? new Uint8Array(0)),
        mtimeMs: Date.now(),
      });
      await db.delete('entries', normFrom);
      this.emit({ type: 'move', path: normFrom, targetPath: normTo });
      return;
    }

    const all = await db.getAll('entries');
    const fromPrefix = `${normFrom}/`;
    const toMove = all.filter(
      (item) => item.path === normFrom || item.path.startsWith(fromPrefix),
    );
    const now = Date.now();
    for (const item of toMove) {
      const nextPath =
        item.path === normFrom
          ? normTo
          : joinWorkspacePath(normTo, item.path.slice(fromPrefix.length));
      await db.put('entries', {
        path: nextPath,
        kind: item.kind,
        ...(item.data ? { data: new Uint8Array(item.data) } : {}),
        mtimeMs: now,
      });
      await db.delete('entries', item.path);
    }

    this.emit({ type: 'move', path: normFrom, targetPath: normTo });
  }

  async remove(path: string, opts?: RemoveOptions): Promise<void> {
    const db = await this.requireDb();
    const norm = normalizeWorkspacePath(path);
    const entry = await db.get('entries', norm);
    if (!entry) {
      throw createNotFoundError(norm);
    }

    if (entry.kind === 'file') {
      await db.delete('entries', norm);
      this.emit({ type: 'remove', path: norm });
      return;
    }

    const all = await db.getAll('entries');
    const prefix = `${norm}/`;
    const children = all.filter((item) => item.path.startsWith(prefix));
    if (children.length > 0 && !opts?.recursive) {
      throw new Error(`Directory is not empty: ${norm}`);
    }

    for (const child of children) {
      await db.delete('entries', child.path);
    }
    await db.delete('entries', norm);
    this.emit({ type: 'remove', path: norm });
  }

  async stat(path: string): Promise<FileStat> {
    const db = await this.requireDb();
    const norm = normalizeWorkspacePath(path, { allowRoot: true });
    if (norm === '') {
      return { path: '', kind: 'dir', size: 0, mtimeMs: 0 };
    }
    const entry = await db.get('entries', norm);
    if (!entry) {
      throw createNotFoundError(norm);
    }
    return {
      path: entry.path,
      kind: entry.kind,
      size: entry.kind === 'file' ? (entry.data?.byteLength ?? 0) : 0,
      mtimeMs: entry.mtimeMs,
    };
  }

  async exists(path: string): Promise<boolean> {
    const norm = normalizeWorkspacePath(path, { allowRoot: true });
    if (norm === '') return true;
    const db = await this.requireDb();
    const entry = await db.get('entries', norm);
    return Boolean(entry);
  }

  watch(listener: WatchListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async requireDb(): Promise<IDBPDatabase<WorkspaceFallbackDB>> {
    await this.init();
    if (!this.db) {
      throw new Error('IdbWorkspace failed to initialize.');
    }
    return this.db;
  }

  private async ensureParentDirs(normFilePath: string): Promise<void> {
    const segments = normFilePath.split('/');
    segments.pop();
    if (segments.length > 0) {
      await this.ensureDirInternal(segments.join('/'));
    }
  }

  private async ensureDirInternal(normDirPath: string): Promise<void> {
    if (!this.db) return;
    const segments = normDirPath.split('/');
    let current = '';
    const now = Date.now();
    for (const seg of segments) {
      current = current ? `${current}/${seg}` : seg;
      const existing = await this.db.get('entries', current);
      if (existing) {
        if (existing.kind !== 'dir') {
          throw createTypeMismatchError(`Path segment is a file: ${current}`);
        }
      } else {
        await this.db.put('entries', {
          path: current,
          kind: 'dir',
          mtimeMs: now,
        });
      }
    }
  }

  private emit(event: WatchEvent): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }
}
