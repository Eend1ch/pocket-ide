import {
  Directory,
  Fd,
  File,
  Inode,
  PreopenDirectory,
  WASI,
  WASIProcExit,
  wasi,
} from '@bjorn3/browser_wasi_shim';
import {
  StdinWorkerClient,
  isSharedArrayBufferAvailable,
} from '../../core/runner/stdin-channel';

export interface SyncStdinFdOptions {
  stdinClient?: StdinWorkerClient;
  initialBytes?: Uint8Array;
  onWaitingForStdin?: (waiting: boolean) => void;
}

export interface WasiFileChange {
  path: string;
  data: Uint8Array;
}

export interface WasiDirectoryDiff {
  modifiedFiles: WasiFileChange[];
  deletedFiles: string[];
}

export interface PreopenTreeResult {
  rootMap: Map<string, Inode>;
  rootDirectory: Directory;
  preopens: [PreopenDirectory, PreopenDirectory];
  snapshot: Map<string, Uint8Array>;
}

export interface RunWasiModuleOptions {
  wasmBytes: Uint8Array;
  files: Record<string, Uint8Array>;
  stdinBuffer?: SharedArrayBuffer;
  initialStdin?: string;
  onStdout: (chunk: string) => void;
  onStderr: (chunk: string) => void;
  onWaitingForStdin?: (waiting: boolean) => void;
}

export interface RunWasiModuleResult {
  exitCode: number;
  modifiedFiles: WasiFileChange[];
  deletedFiles: string[];
}

function toArrayBufferBackedBytes(data: Uint8Array): Uint8Array<ArrayBuffer> {
  if (data.buffer instanceof ArrayBuffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) {
    return data as Uint8Array<ArrayBuffer>;
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Normalizes a relative project path into clean POSIX form.
 * Returns `null` for empty paths, traversal (`..`), or null bytes.
 */
export function sanitizeWasiProjectPath(rawPath: string): string | null {
  let cleaned = rawPath.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (cleaned.startsWith('./')) {
    cleaned = cleaned.slice(2);
  }
  cleaned = cleaned.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned) {
    return null;
  }

  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) {
    return null;
  }

  for (const segment of segments) {
    if (segment === '.' || segment === '..' || segment.includes('\0')) {
      return null;
    }
  }

  return segments.join('/');
}

export function isIgnoredWasiPath(relPath: string): boolean {
  return (
    relPath === 'project.json' ||
    relPath === '.cache' ||
    relPath.startsWith('.cache/')
  );
}

/**
 * Synchronous WASI stdin file descriptor backed by optional initial bytes
 * and/or a SharedArrayBuffer `StdinWorkerClient`.
 */
export class SyncStdinFd extends Fd {
  private readonly ino = Inode.issue_ino();
  private readonly encoder = new TextEncoder();
  private readonly stdinClient?: StdinWorkerClient;
  private readonly onWaitingForStdin?: (waiting: boolean) => void;

  private initialBytes: Uint8Array | null;
  private initialOffset = 0;
  private pending: Uint8Array = new Uint8Array(0);
  private pendingOffset = 0;
  private eof = false;

  constructor(options: SyncStdinFdOptions = {}) {
    super();
    this.stdinClient = options.stdinClient;
    this.onWaitingForStdin = options.onWaitingForStdin;
    this.initialBytes =
      options.initialBytes && options.initialBytes.byteLength > 0
        ? new Uint8Array(options.initialBytes)
        : null;
  }

  override fd_filestat_get(): { ret: number; filestat: wasi.Filestat } {
    return {
      ret: wasi.ERRNO_SUCCESS,
      filestat: new wasi.Filestat(this.ino, wasi.FILETYPE_CHARACTER_DEVICE, 0n),
    };
  }

  override fd_fdstat_get(): { ret: number; fdstat: wasi.Fdstat } {
    const fdstat = new wasi.Fdstat(wasi.FILETYPE_CHARACTER_DEVICE, 0);
    fdstat.fs_rights_base = BigInt(wasi.RIGHTS_FD_READ);
    return {
      ret: wasi.ERRNO_SUCCESS,
      fdstat,
    };
  }

  override fd_seek(): { ret: number; offset: bigint } {
    return {
      ret: wasi.ERRNO_SPIPE,
      offset: 0n,
    };
  }

  override fd_read(size: number): { ret: number; data: Uint8Array } {
    if (size <= 0) {
      return {
        ret: wasi.ERRNO_SUCCESS,
        data: new Uint8Array(0),
      };
    }

    if (this.pendingOffset < this.pending.byteLength) {
      const end = Math.min(this.pending.byteLength, this.pendingOffset + size);
      const chunk = this.pending.slice(this.pendingOffset, end);
      this.pendingOffset = end;
      if (this.pendingOffset >= this.pending.byteLength) {
        this.pending = new Uint8Array(0);
        this.pendingOffset = 0;
      }
      return {
        ret: wasi.ERRNO_SUCCESS,
        data: chunk,
      };
    }

    if (this.eof) {
      return {
        ret: wasi.ERRNO_SUCCESS,
        data: new Uint8Array(0),
      };
    }

    if (this.initialBytes && this.initialOffset < this.initialBytes.byteLength) {
      const end = Math.min(this.initialBytes.byteLength, this.initialOffset + size);
      const chunk = this.initialBytes.slice(this.initialOffset, end);
      this.initialOffset = end;
      if (this.initialOffset >= this.initialBytes.byteLength) {
        this.initialBytes = null;
        this.initialOffset = 0;
      }
      return {
        ret: wasi.ERRNO_SUCCESS,
        data: chunk,
      };
    }

    if (!this.stdinClient) {
      this.eof = true;
      return {
        ret: wasi.ERRNO_SUCCESS,
        data: new Uint8Array(0),
      };
    }

    let line: string | null = null;
    this.onWaitingForStdin?.(true);
    try {
      line = this.stdinClient.readLineSync();
    } finally {
      this.onWaitingForStdin?.(false);
    }

    if (line === null) {
      this.eof = true;
      return {
        ret: wasi.ERRNO_SUCCESS,
        data: new Uint8Array(0),
      };
    }

    const encoded = this.encoder.encode(`${line}\n`);
    if (encoded.byteLength <= size) {
      return {
        ret: wasi.ERRNO_SUCCESS,
        data: encoded,
      };
    }

    this.pending = encoded;
    this.pendingOffset = size;
    return {
      ret: wasi.ERRNO_SUCCESS,
      data: encoded.slice(0, size),
    };
  }
}

/**
 * Streaming UTF-8 WASI stdout/stderr descriptor that preserves multi-byte
 * character sequences across `fd_write` chunk boundaries.
 */
export class StreamingOutputFd extends Fd {
  private readonly ino = Inode.issue_ino();
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });
  private readonly onChunk: (chunk: string) => void;

  constructor(onChunk: (chunk: string) => void) {
    super();
    this.onChunk = onChunk;
  }

  override fd_filestat_get(): { ret: number; filestat: wasi.Filestat } {
    return {
      ret: wasi.ERRNO_SUCCESS,
      filestat: new wasi.Filestat(this.ino, wasi.FILETYPE_CHARACTER_DEVICE, 0n),
    };
  }

  override fd_fdstat_get(): { ret: number; fdstat: wasi.Fdstat } {
    const fdstat = new wasi.Fdstat(wasi.FILETYPE_CHARACTER_DEVICE, 0);
    fdstat.fs_rights_base = BigInt(wasi.RIGHTS_FD_WRITE);
    return {
      ret: wasi.ERRNO_SUCCESS,
      fdstat,
    };
  }

  override fd_seek(): { ret: number; offset: bigint } {
    return {
      ret: wasi.ERRNO_SPIPE,
      offset: 0n,
    };
  }

  override fd_sync(): number {
    return wasi.ERRNO_SUCCESS;
  }

  override fd_write(data: Uint8Array): { ret: number; nwritten: number } {
    if (data.byteLength === 0) {
      return {
        ret: wasi.ERRNO_SUCCESS,
        nwritten: 0,
      };
    }
    const safeBytes = toArrayBufferBackedBytes(data);
    const decoded = this.decoder.decode(safeBytes, { stream: true });
    if (decoded.length > 0) {
      this.onChunk(decoded);
    }
    return {
      ret: wasi.ERRNO_SUCCESS,
      nwritten: data.byteLength,
    };
  }

  flush(): void {
    const trailing = this.decoder.decode(new Uint8Array(0), { stream: false });
    if (trailing.length > 0) {
      this.onChunk(trailing);
    }
  }
}

type MutableTreeNode = Map<string, MutableTreeNode | File>;

function buildDirectoryFromNode(node: MutableTreeNode): Directory {
  const contents = new Map<string, Inode>();
  for (const [name, child] of node.entries()) {
    if (child instanceof File) {
      contents.set(name, child);
    } else {
      contents.set(name, buildDirectoryFromNode(child));
    }
  }
  return new Directory(contents);
}

/**
 * Builds an in-memory WASI directory tree with both `/` and `.` preopens
 * sharing the exact same underlying `Directory` and contents `Map`, along with
 * an immutable initial byte snapshot for post-run diffing.
 */
export function buildPreopenTree(
  files: Record<string, Uint8Array>,
): PreopenTreeResult {
  const rootNode: MutableTreeNode = new Map();
  const snapshot = new Map<string, Uint8Array>();

  for (const [rawPath, rawBytes] of Object.entries(files)) {
    const relPath = sanitizeWasiProjectPath(rawPath);
    if (!relPath) {
      continue;
    }

    const segments = relPath.split('/');
    let current = rootNode;
    let conflict = false;

    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      if (!seg) {
        conflict = true;
        break;
      }
      const existing = current.get(seg);
      if (existing === undefined) {
        const nextDir: MutableTreeNode = new Map();
        current.set(seg, nextDir);
        current = nextDir;
      } else if (existing instanceof File) {
        conflict = true;
        break;
      } else {
        current = existing;
      }
    }

    if (conflict) {
      continue;
    }

    const fileName = segments[segments.length - 1];
    if (!fileName || current.get(fileName) instanceof Map) {
      continue;
    }

    const snapshotCopy = new Uint8Array(rawBytes);
    const fileCopy = new Uint8Array(rawBytes);
    current.set(fileName, new File(fileCopy));
    snapshot.set(relPath, snapshotCopy);
  }

  const constructedRoot = buildDirectoryFromNode(rootNode);
  const rootMap = constructedRoot.contents;
  const rootPreopen = new PreopenDirectory('/', rootMap);
  const dotPreopen = new PreopenDirectory('.', rootMap);
  // Share the exact same Directory instance between '/' and '.' preopens so
  // relative (`fopen("data.txt")`) and absolute (`fopen("/data.txt")`) opens
  // operate on a single unified filesystem tree.
  dotPreopen.dir = rootPreopen.dir;

  return {
    rootMap,
    rootDirectory: rootPreopen.dir,
    preopens: [rootPreopen, dotPreopen],
    snapshot,
  };
}

function walkDirectoryFiles(
  dir: Directory,
  prefix: string,
  out: Map<string, Uint8Array>,
): void {
  for (const [name, entry] of dir.contents.entries()) {
    if (!name || name === '.' || name === '..') {
      continue;
    }
    const relPath = prefix ? `${prefix}/${name}` : name;
    if (isIgnoredWasiPath(relPath)) {
      continue;
    }

    if (entry instanceof Directory) {
      walkDirectoryFiles(entry, relPath, out);
    } else if (entry instanceof File) {
      out.set(relPath, new Uint8Array(entry.data));
    }
  }
}

/**
 * Diffs a post-execution WASI `Directory` against the pre-run snapshot,
 * ignoring `.cache/` and `project.json`.
 */
export function diffDirectoryFiles(
  rootDirectory: Directory,
  initialSnapshot: ReadonlyMap<string, Uint8Array>,
): WasiDirectoryDiff {
  const currentFiles = new Map<string, Uint8Array>();
  walkDirectoryFiles(rootDirectory, '', currentFiles);

  const modifiedFiles: WasiFileChange[] = [];
  const deletedFiles: string[] = [];

  for (const [relPath, currentBytes] of currentFiles.entries()) {
    if (isIgnoredWasiPath(relPath)) {
      continue;
    }
    const initialBytes = initialSnapshot.get(relPath);
    if (!initialBytes || !bytesEqual(initialBytes, currentBytes)) {
      modifiedFiles.push({
        path: relPath,
        data: currentBytes,
      });
    }
  }

  for (const relPath of initialSnapshot.keys()) {
    if (isIgnoredWasiPath(relPath)) {
      continue;
    }
    if (!currentFiles.has(relPath)) {
      deletedFiles.push(relPath);
    }
  }

  modifiedFiles.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  deletedFiles.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return {
    modifiedFiles,
    deletedFiles,
  };
}

function isWasiProcExitLike(err: unknown): err is { code: number } {
  if (err instanceof WASIProcExit) {
    return true;
  }
  return (
    err !== null &&
    typeof err === 'object' &&
    'name' in err &&
    (err as { name?: unknown }).name === 'WASIProcExit' &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'number'
  );
}

/**
 * Compiles, instantiates, and executes a WASI Preview 1 WebAssembly module
 * using `@bjorn3/browser_wasi_shim` with streaming UTF-8 stdio, synchronous
 * SharedArrayBuffer stdin, and in-memory filesystem diff tracking.
 */
export async function runWasiModule(
  options: RunWasiModuleOptions,
): Promise<RunWasiModuleResult> {
  const {
    wasmBytes,
    files,
    stdinBuffer,
    initialStdin,
    onStdout,
    onStderr,
    onWaitingForStdin,
  } = options;

  const encoder = new TextEncoder();
  const initialBytes =
    typeof initialStdin === 'string' && initialStdin.length > 0
      ? encoder.encode(initialStdin.replace(/\r\n/g, '\n'))
      : undefined;

  const stdinClient =
    stdinBuffer && isSharedArrayBufferAvailable()
      ? new StdinWorkerClient(stdinBuffer)
      : undefined;

  const stdinFd = new SyncStdinFd({
    stdinClient,
    initialBytes,
    onWaitingForStdin,
  });
  const stdoutFd = new StreamingOutputFd(onStdout);
  const stderrFd = new StreamingOutputFd(onStderr);

  const tree = buildPreopenTree(files);
  const wasiRuntime = new WASI(
    ['program'],
    [],
    [stdinFd, stdoutFd, stderrFd, ...tree.preopens],
    { debug: false },
  );

  let exitCode = 0;

  try {
    const safeWasmBytes = toArrayBufferBackedBytes(wasmBytes);
    const compiledModule = await WebAssembly.compile(safeWasmBytes);
    const rawInstance = await WebAssembly.instantiate(compiledModule, {
      wasi_snapshot_preview1: wasiRuntime.wasiImport,
    });
    const instance = rawInstance as unknown as {
      exports: {
        memory: WebAssembly.Memory;
        _start?: () => unknown;
        _initialize?: () => unknown;
      };
    };

    if (typeof instance.exports._start === 'function') {
      const code = wasiRuntime.start(
        instance as {
          exports: { memory: WebAssembly.Memory; _start: () => unknown };
        },
      );
      exitCode = typeof code === 'number' && Number.isFinite(code) ? code : 0;
    } else if (typeof instance.exports._initialize === 'function') {
      wasiRuntime.initialize(instance);
      exitCode = 0;
    } else {
      throw new Error('WASI module does not export _start or _initialize.');
    }
  } catch (err) {
    stdoutFd.flush();
    stderrFd.flush();
    if (isWasiProcExitLike(err)) {
      exitCode = Number.isFinite(err.code) ? err.code : 0;
    } else {
      exitCode = 1;
      const message = err instanceof Error ? err.message : String(err);
      onStderr(message.endsWith('\n') ? message : `${message}\n`);
    }
  } finally {
    stdoutFd.flush();
    stderrFd.flush();
  }

  const diff = diffDirectoryFiles(tree.rootDirectory, tree.snapshot);
  return {
    exitCode,
    modifiedFiles: diff.modifiedFiles,
    deletedFiles: diff.deletedFiles,
  };
}
