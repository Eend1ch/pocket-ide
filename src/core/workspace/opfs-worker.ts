import { normalizeWorkspacePath } from './path';

export type OpfsWorkerRequest =
  | { id: number; op: 'read'; path: string }
  | { id: number; op: 'write'; path: string; data: Uint8Array };

export type OpfsWorkerResponse =
  | { id: number; ok: true; data?: Uint8Array }
  | { id: number; ok: false; error: { name: string; message: string } };

interface SyncAccessHandleLike {
  getSize(): number;
  read(buffer: ArrayBufferView, options?: { at?: number }): number;
  write(buffer: ArrayBufferView, options?: { at?: number }): number;
  truncate(newSize: number): void;
  flush(): void;
  close(): void;
}

interface SyncFileHandleLike extends FileSystemFileHandle {
  createSyncAccessHandle?: () => Promise<SyncAccessHandleLike>;
}

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<OpfsWorkerRequest>) => void) | null;
  postMessage(message: OpfsWorkerResponse, transfer?: Transferable[]): void;
}

const workerSelf = globalThis as unknown as WorkerScopeLike;

let operationQueue: Promise<void> = Promise.resolve();

async function getWorkspaceRoot(): Promise<FileSystemDirectoryHandle> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.storage?.getDirectory !== 'function'
  ) {
    throw new Error('OPFS navigator.storage.getDirectory is unavailable in worker.');
  }
  const opfsRoot = await navigator.storage.getDirectory();
  return opfsRoot.getDirectoryHandle('workspace', { create: true });
}

async function resolveFileHandle(
  path: string,
  create: boolean,
): Promise<SyncFileHandleLike> {
  const norm = normalizeWorkspacePath(path);
  const segments = norm.split('/');
  const fileName = segments.pop();
  if (!fileName) {
    throw new Error(`Invalid file path: ${norm}`);
  }

  let dir = await getWorkspaceRoot();
  for (const seg of segments) {
    dir = await dir.getDirectoryHandle(seg, { create });
  }

  return (await dir.getFileHandle(fileName, { create })) as SyncFileHandleLike;
}

async function readViaSyncHandle(path: string): Promise<Uint8Array> {
  const handle = await resolveFileHandle(path, false);
  if (typeof handle.createSyncAccessHandle !== 'function') {
    const file = await handle.getFile();
    return new Uint8Array(await file.arrayBuffer());
  }

  const access = await handle.createSyncAccessHandle();
  try {
    const size = access.getSize();
    const buffer = new Uint8Array(size);
    let offset = 0;
    while (offset < size) {
      const readCount = access.read(buffer.subarray(offset), { at: offset });
      if (readCount === 0) {
        break;
      }
      offset += readCount;
    }
    return offset === size ? buffer : buffer.slice(0, offset);
  } finally {
    access.close();
  }
}

async function writeViaSyncHandle(path: string, data: Uint8Array): Promise<void> {
  const handle = await resolveFileHandle(path, true);
  if (typeof handle.createSyncAccessHandle !== 'function') {
    throw new Error(
      'FileSystemFileHandle.createSyncAccessHandle is unavailable in worker.',
    );
  }

  const bytes = new Uint8Array(data);
  const access = await handle.createSyncAccessHandle();
  try {
    access.truncate(0);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const written = access.write(bytes.subarray(offset), { at: offset });
      if (written === 0) {
        throw new Error(`Failed to write full buffer to OPFS file: ${path}`);
      }
      offset += written;
    }
    access.flush();
  } finally {
    access.close();
  }
}

function serializeError(err: unknown): { name: string; message: string } {
  if (err instanceof Error) {
    return {
      name: err.name || 'Error',
      message: err.message,
    };
  }
  return {
    name: 'Error',
    message: String(err),
  };
}

async function handleRequest(req: OpfsWorkerRequest): Promise<void> {
  try {
    if (req.op === 'read') {
      const data = await readViaSyncHandle(req.path);
      workerSelf.postMessage({ id: req.id, ok: true, data }, [data.buffer]);
      return;
    }

    await writeViaSyncHandle(req.path, req.data);
    workerSelf.postMessage({ id: req.id, ok: true });
  } catch (err) {
    workerSelf.postMessage({
      id: req.id,
      ok: false,
      error: serializeError(err),
    });
  }
}

workerSelf.onmessage = (event: MessageEvent<OpfsWorkerRequest>) => {
  const req = event.data;
  operationQueue = operationQueue.then(
    () => handleRequest(req),
    () => handleRequest(req),
  );
};
