import { IdbWorkspace } from './idb-fallback';
import { MemoryWorkspace } from './memory';
import { joinWorkspacePath, normalizeWorkspacePath } from './path';
import type {
  OpfsWorkerRequest,
  OpfsWorkerResponse,
} from './opfs-worker';
import type {
  FileStat,
  RemoveOptions,
  WatchEvent,
  WatchListener,
  Workspace,
} from './types';

interface PendingWorkerRequest {
  resolve: (data: Uint8Array | undefined) => void;
  reject: (err: Error) => void;
}

interface WritableStreamLike {
  write(data: Uint8Array | string | Blob): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

type FileHandleMaybeWritable = Omit<
  FileSystemFileHandle,
  'createWritable'
> & {
  createWritable?: (
    options?: FileSystemCreateWritableOptions,
  ) => Promise<WritableStreamLike>;
};

interface IterableDirectoryHandle extends FileSystemDirectoryHandle {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function supportsCreateWritable(): boolean {
  return (
    typeof FileSystemFileHandle !== 'undefined' &&
    typeof FileSystemFileHandle.prototype === 'object' &&
    FileSystemFileHandle.prototype !== null &&
    'createWritable' in FileSystemFileHandle.prototype &&
    typeof FileSystemFileHandle.prototype.createWritable === 'function'
  );
}

function getErrorName(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = (err as { name?: unknown }).name;
    if (typeof name === 'string') return name;
  }
  return '';
}

function isDomError(err: unknown, name: string): boolean {
  return getErrorName(err) === name;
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

export class OpfsWorkspace implements Workspace {
  readonly backend = 'opfs' as const;
  private rootHandle: FileSystemDirectoryHandle | null = null;
  private initPromise: Promise<void> | null = null;
  private useWorkerFallback: boolean;
  private worker: Worker | null = null;
  private nextRequestId = 1;
  private readonly pending = new Map<number, PendingWorkerRequest>();
  private readonly listeners = new Set<WatchListener>();

  constructor() {
    this.useWorkerFallback = !supportsCreateWritable();
  }

  async init(): Promise<void> {
    if (this.rootHandle) {
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      if (
        typeof navigator === 'undefined' ||
        typeof navigator.storage?.getDirectory !== 'function'
      ) {
        throw new Error('Origin Private File System (OPFS) is not supported.');
      }

      await navigator.storage?.persist?.().catch(() => false);

      const opfsRoot = await navigator.storage.getDirectory();
      const workspaceRoot = await opfsRoot.getDirectoryHandle('workspace', {
        create: true,
      });
      await workspaceRoot.getDirectoryHandle('projects', { create: true });
      await workspaceRoot.getDirectoryHandle('.cache', { create: true });

      this.rootHandle = workspaceRoot;
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  async read(path: string): Promise<Uint8Array> {
    await this.init();
    const norm = normalizeWorkspacePath(path);
    return this.readRaw(norm);
  }

  async readText(path: string): Promise<string> {
    const bytes = await this.read(path);
    return decoder.decode(bytes);
  }

  async write(path: string, data: Uint8Array | string): Promise<void> {
    await this.init();
    const norm = normalizeWorkspacePath(path);
    const bytes =
      typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data);
    await this.writeRaw(norm, bytes);
    this.emit({ type: 'write', path: norm });
  }

  async mkdir(path: string): Promise<void> {
    await this.init();
    const norm = normalizeWorkspacePath(path);
    const existed = await this.exists(norm);
    await this.ensureDir(norm);
    if (!existed) {
      this.emit({ type: 'mkdir', path: norm });
    }
  }

  async list(dirPath: string): Promise<FileStat[]> {
    const root = await this.requireRoot();
    const norm = normalizeWorkspacePath(dirPath, { allowRoot: true });
    const dirHandle = norm === '' ? root : await this.resolveDir(norm, false);

    const results: FileStat[] = [];
    for await (const [name, handle] of (
      dirHandle as IterableDirectoryHandle
    ).entries()) {
      const entryPath = joinWorkspacePath(norm, name);
      if (handle.kind === 'file') {
        try {
          const file = await (handle as FileSystemFileHandle).getFile();
          results.push({
            path: entryPath,
            kind: 'file',
            size: file.size,
            mtimeMs: file.lastModified,
          });
        } catch {
          results.push({
            path: entryPath,
            kind: 'file',
            size: 0,
            mtimeMs: 0,
          });
        }
      } else {
        results.push({
          path: entryPath,
          kind: 'dir',
          size: 0,
          mtimeMs: 0,
        });
      }
    }

    return sortFileStats(results);
  }

  async move(fromPath: string, toPath: string): Promise<void> {
    await this.init();
    const normFrom = normalizeWorkspacePath(fromPath);
    const normTo = normalizeWorkspacePath(toPath);

    const fromStat = await this.stat(normFrom);
    if (normFrom === normTo) {
      return;
    }

    if (fromStat.kind === 'dir' && normTo.startsWith(`${normFrom}/`)) {
      throw new Error(
        `Cannot move directory "${normFrom}" into its descendant "${normTo}".`,
      );
    }

    try {
      const toStat = await this.stat(normTo);
      if (fromStat.kind === 'dir') {
        throw new Error(`Target path already exists: ${normTo}`);
      }
      if (toStat.kind === 'dir') {
        throw new Error(`Cannot overwrite directory "${normTo}" with a file.`);
      }
    } catch (err) {
      if (!isDomError(err, 'NotFoundError')) {
        throw err;
      }
    }

    await this.copyEntryRaw(normFrom, normTo, fromStat.kind);
    await this.removeRaw(normFrom, { recursive: true });
    this.emit({ type: 'move', path: normFrom, targetPath: normTo });
  }

  async remove(path: string, opts?: RemoveOptions): Promise<void> {
    await this.init();
    const norm = normalizeWorkspacePath(path);
    await this.removeRaw(norm, opts);
    this.emit({ type: 'remove', path: norm });
  }

  async stat(path: string): Promise<FileStat> {
    await this.requireRoot();
    const norm = normalizeWorkspacePath(path, { allowRoot: true });
    if (norm === '') {
      return {
        path: '',
        kind: 'dir',
        size: 0,
        mtimeMs: 0,
      };
    }

    const { parentDir, leafName } = await this.resolveParentDir(norm, false);
    try {
      const fileHandle = await parentDir.getFileHandle(leafName, {
        create: false,
      });
      const file = await fileHandle.getFile();
      return {
        path: norm,
        kind: 'file',
        size: file.size,
        mtimeMs: file.lastModified,
      };
    } catch (fileErr) {
      if (isDomError(fileErr, 'NotFoundError')) {
        throw fileErr;
      }
      try {
        await parentDir.getDirectoryHandle(leafName, { create: false });
        return {
          path: norm,
          kind: 'dir',
          size: 0,
          mtimeMs: 0,
        };
      } catch {
        throw fileErr;
      }
    }
  }

  async exists(path: string): Promise<boolean> {
    const norm = normalizeWorkspacePath(path, { allowRoot: true });
    try {
      await this.stat(norm);
      return true;
    } catch {
      return false;
    }
  }

  watch(listener: WatchListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const [, pending] of this.pending) {
      pending.reject(new Error('OPFS workspace disposed.'));
    }
    this.pending.clear();
  }

  private async requireRoot(): Promise<FileSystemDirectoryHandle> {
    await this.init();
    if (!this.rootHandle) {
      throw new Error('OPFS workspace is not initialized.');
    }
    return this.rootHandle;
  }

  private async resolveDir(
    normPath: string,
    create: boolean,
  ): Promise<FileSystemDirectoryHandle> {
    let current = await this.requireRoot();
    if (normPath === '') {
      return current;
    }
    for (const seg of normPath.split('/')) {
      current = await current.getDirectoryHandle(seg, { create });
    }
    return current;
  }

  private async ensureDir(normPath: string): Promise<FileSystemDirectoryHandle> {
    return this.resolveDir(normPath, true);
  }

  private async resolveParentDir(
    normPath: string,
    createParents: boolean,
  ): Promise<{ parentDir: FileSystemDirectoryHandle; leafName: string }> {
    const segments = normPath.split('/');
    const leafName = segments.pop();
    if (!leafName) {
      throw new Error(`Invalid workspace path: ${normPath}`);
    }
    const parentPath = segments.join('/');
    const parentDir = await this.resolveDir(parentPath, createParents);
    return { parentDir, leafName };
  }

  private async readRaw(normPath: string): Promise<Uint8Array> {
    if (this.useWorkerFallback) {
      return this.readViaWorker(normPath);
    }

    const { parentDir, leafName } = await this.resolveParentDir(normPath, false);
    try {
      const fileHandle = await parentDir.getFileHandle(leafName, {
        create: false,
      });
      const file = await fileHandle.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (err) {
      if (
        !isDomError(err, 'NotFoundError') &&
        !isDomError(err, 'TypeMismatchError') &&
        typeof Worker !== 'undefined'
      ) {
        this.useWorkerFallback = true;
        return this.readViaWorker(normPath);
      }
      throw err;
    }
  }

  private async writeRaw(normPath: string, bytes: Uint8Array): Promise<void> {
    if (this.useWorkerFallback) {
      await this.writeViaWorker(normPath, bytes);
      return;
    }

    const { parentDir, leafName } = await this.resolveParentDir(normPath, true);
    try {
      const fileHandle = (await parentDir.getFileHandle(leafName, {
        create: true,
      })) as FileHandleMaybeWritable;

      if (typeof fileHandle.createWritable !== 'function') {
        this.useWorkerFallback = true;
        await this.writeViaWorker(normPath, bytes);
        return;
      }

      const writable = await fileHandle.createWritable();
      let closed = false;
      try {
        await writable.write(new Uint8Array(bytes));
        await writable.close();
        closed = true;
      } finally {
        if (!closed) {
          await writable.abort?.().catch(() => undefined);
        }
      }
    } catch (err) {
      if (
        isDomError(err, 'TypeMismatchError') ||
        isDomError(err, 'QuotaExceededError')
      ) {
        throw err;
      }
      if (typeof Worker !== 'undefined') {
        this.useWorkerFallback = true;
        await this.writeViaWorker(normPath, bytes);
        return;
      }
      throw err;
    }
  }

  private async removeRaw(
    normPath: string,
    opts?: RemoveOptions,
  ): Promise<void> {
    const { parentDir, leafName } = await this.resolveParentDir(normPath, false);
    await parentDir.removeEntry(leafName, {
      recursive: Boolean(opts?.recursive),
    });
  }

  private async copyEntryRaw(
    fromPath: string,
    toPath: string,
    kind: 'file' | 'dir',
  ): Promise<void> {
    if (kind === 'file') {
      const data = await this.readRaw(fromPath);
      await this.writeRaw(toPath, data);
      return;
    }

    await this.ensureDir(toPath);
    const children = await this.list(fromPath);
    for (const child of children) {
      const name = child.path.slice(fromPath.length + 1);
      const nextTo = joinWorkspacePath(toPath, name);
      await this.copyEntryRaw(child.path, nextTo, child.kind);
    }
  }

  private getOrCreateWorker(): Worker {
    if (this.worker) {
      return this.worker;
    }
    if (typeof Worker === 'undefined') {
      throw new Error('Web Workers are unavailable for OPFS fallback.');
    }

    const worker = new Worker(new URL('./opfs-worker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent<OpfsWorkerResponse>) => {
      const msg = event.data;
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);

      if (msg.ok) {
        pending.resolve(msg.data);
      } else {
        const err = new Error(msg.error.message);
        err.name = msg.error.name;
        pending.reject(err);
      }
    };

    const failWorker = (reason: string) => {
      this.worker = null;
      for (const [id, pending] of this.pending.entries()) {
        this.pending.delete(id);
        pending.reject(new Error(reason));
      }
    };

    worker.onerror = (event) => {
      failWorker(event.message || 'OPFS worker encountered an error.');
    };

    worker.onmessageerror = () => {
      failWorker('OPFS worker message deserialization failed.');
    };

    this.worker = worker;
    return worker;
  }

  private postToWorker(
    request:
      | { op: 'read'; path: string }
      | { op: 'write'; path: string; data: Uint8Array },
  ): Promise<Uint8Array | undefined> {
    const worker = this.getOrCreateWorker();
    const id = this.nextRequestId++;

    return new Promise<Uint8Array | undefined>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      if (request.op === 'write') {
        const copy = new Uint8Array(request.data);
        const msg: OpfsWorkerRequest = {
          id,
          op: 'write',
          path: request.path,
          data: copy,
        };
        worker.postMessage(msg, [copy.buffer]);
      } else {
        const msg: OpfsWorkerRequest = {
          id,
          op: 'read',
          path: request.path,
        };
        worker.postMessage(msg);
      }
    });
  }

  private async readViaWorker(normPath: string): Promise<Uint8Array> {
    const data = await this.postToWorker({ op: 'read', path: normPath });
    return data ?? new Uint8Array(0);
  }

  private async writeViaWorker(
    normPath: string,
    bytes: Uint8Array,
  ): Promise<void> {
    await this.postToWorker({ op: 'write', path: normPath, data: bytes });
  }

  private emit(event: WatchEvent): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }
}

export async function createWorkspace(): Promise<Workspace> {
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function'
  ) {
    try {
      const opfs = new OpfsWorkspace();
      await opfs.init();
      return opfs;
    } catch (err) {
      console.warn(
        '[PocketIDE] OPFS unavailable in this browser context, falling back:',
        err,
      );
    }
  }

  if (typeof indexedDB !== 'undefined') {
    try {
      const idbWs = new IdbWorkspace();
      await idbWs.init();
      return idbWs;
    } catch (err) {
      console.warn(
        '[PocketIDE] IndexedDB workspace fallback failed, using in-memory workspace:',
        err,
      );
    }
  }

  const memory = new MemoryWorkspace();
  await memory.init();
  return memory;
}
