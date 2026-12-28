import { StdinWorkerClient } from '../../core/runner/stdin-channel';
import { createStreamCoalescer } from '../../core/runner/stream-coalescer';
import { normalizePythonPath } from './diagnostics';
import { buildPythonTraceRunnerScript } from './tracer';

export interface PyRunRequest {
  type: 'run';
  runId: number;
  engineBaseUrl: string;
  entry: string;
  files: Record<string, Uint8Array>;
  stdinBuffer?: SharedArrayBuffer;
  initialStdin?: string;
}

export interface PyTraceRequest {
  type: 'trace';
  runId: number;
  engineBaseUrl: string;
  entry: string;
  files: Record<string, Uint8Array>;
  maxSteps: number;
  maxHeapCollectionItems: number;
  stdinBuffer?: SharedArrayBuffer;
  initialStdin?: string;
}

export type PyWorkerRequest = PyRunRequest | PyTraceRequest;

export type PyWorkerMessage =
  | { type: 'stdout'; runId: number; chunk: string }
  | { type: 'stderr'; runId: number; chunk: string }
  | { type: 'stdin-waiting'; runId: number; waiting: boolean }
  | {
      type: 'done';
      runId: number;
      exitCode: number;
      modifiedFiles: Array<{ path: string; data: Uint8Array }>;
      deletedFiles: string[];
    }
  | {
      type: 'trace-done';
      runId: number;
      traceJson: string;
      modifiedFiles: Array<{ path: string; data: Uint8Array }>;
      deletedFiles: string[];
      error?: string;
    };

export interface EmscriptenFsLike {
  analyzePath(path: string): { exists: boolean };
  readdir(path: string): string[];
  lstat(path: string): { mode: number };
  isDir(mode: number): boolean;
  isFile(mode: number): boolean;
  mkdirTree(path: string): void;
  writeFile(path: string, data: Uint8Array | string): void;
  readFile(path: string): Uint8Array;
  unlink(path: string): void;
  rmdir(path: string): void;
  chdir?(path: string): void;
}

export interface PyCallableLike {
  (...args: unknown[]): unknown;
  destroy?(): void;
}

export interface PyodideInstanceLike {
  FS: EmscriptenFsLike;
  setStdout(options?: {
    batched?: (output: string) => void;
    raw?: (charCode: number) => void;
    write?: (buffer: Uint8Array) => number;
    isatty?: boolean;
  }): void;
  setStderr(options?: {
    batched?: (output: string) => void;
    raw?: (charCode: number) => void;
    write?: (buffer: Uint8Array) => number;
    isatty?: boolean;
  }): void;
  setStdin(options?: {
    stdin?: () => null | undefined | string | ArrayBuffer | Uint8Array | number;
    read?: (buffer: Uint8Array) => number;
    error?: boolean;
    isatty?: boolean;
    autoEOF?: boolean;
  }): void;
  runPython(code: string): unknown;
}

export interface PyWorkerDeps {
  loadPyodide?: (engineBaseUrl: string) => Promise<PyodideInstanceLike>;
}

const PROJECT_MOUNT_ROOT = '/project';

const PYTHON_RUNNER_SCRIPT = `
def __pocket_make_runner():
    import importlib
    import linecache
    import os
    import sys
    import traceback
    import types

    def _run_entry(entry_path, source_text):
        sys.stdout = sys.__stdout__
        sys.stderr = sys.__stderr__
        sys.stdin = sys.__stdin__

        # Evict any cached project modules so edits on disk reload cleanly each run.
        for mod_name, mod in list(sys.modules.items()):
            if mod_name == "__main__":
                continue
            mod_file = getattr(mod, "__file__", None)
            if isinstance(mod_file, str) and (
                mod_file == "/project" or mod_file.startswith("/project/")
            ):
                del sys.modules[mod_name]
                continue
            mod_path = getattr(mod, "__path__", None)
            if mod_path is not None:
                try:
                    if any(
                        isinstance(p, str)
                        and (p == "/project" or p.startswith("/project/"))
                        for p in mod_path
                    ):
                        del sys.modules[mod_name]
                except Exception:
                    pass

        importlib.invalidate_caches()
        linecache.clearcache()

        sys.path[:] = [p for p in sys.path if p != "/project"]
        sys.path.insert(0, "/project")
        os.chdir("/project")

        prev_argv = sys.argv
        sys.argv = [entry_path]

        saved_stdout = sys.stdout
        saved_stderr = sys.stderr
        saved_stdin = sys.stdin
        prev_main = sys.modules.get("__main__")

        main_mod = types.ModuleType("__main__")
        main_mod.__file__ = entry_path
        main_mod.__package__ = None
        main_mod.__builtins__ = __builtins__
        sys.modules["__main__"] = main_mod

        try:
            code_obj = compile(source_text, entry_path, "exec")
            exec(code_obj, main_mod.__dict__, main_mod.__dict__)
            return 0
        except SystemExit as exc:
            if exc.code is None:
                return 0
            if isinstance(exc.code, int):
                return exc.code
            saved_stderr.write(f"{exc.code}\\n")
            return 1
        except BaseException as exc:
            tb = exc.__traceback__
            if tb is not None:
                tb = tb.tb_next
            lines = traceback.format_exception(type(exc), exc, tb)
            saved_stderr.write("".join(lines))
            return 1
        finally:
            sys.argv = prev_argv
            if prev_main is not None:
                sys.modules["__main__"] = prev_main
            else:
                sys.modules.pop("__main__", None)
            for stream in (sys.stdout, sys.stderr):
                try:
                    if stream is not None and hasattr(stream, "flush"):
                        stream.flush()
                except Exception:
                    pass
            sys.stdout = saved_stdout
            sys.stderr = saved_stderr
            sys.stdin = saved_stdin
            for stream in (saved_stdout, saved_stderr):
                try:
                    if stream is not None and hasattr(stream, "flush"):
                        stream.flush()
                except Exception:
                    pass

    return _run_entry

__pocket_make_runner()
`;

let cachedPyodidePromise: Promise<PyodideInstanceLike> | null = null;
let cachedEngineBaseUrl: string | null = null;

export function resolveEngineBaseUrl(rawBaseUrl: string): string {
  const withSlash = rawBaseUrl.endsWith('/') ? rawBaseUrl : `${rawBaseUrl}/`;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//i.test(withSlash)) {
    return withSlash;
  }
  if (
    typeof self !== 'undefined' &&
    self.location?.origin &&
    self.location.origin !== 'null'
  ) {
    return new URL(withSlash, self.location.origin).toString();
  }
  return withSlash;
}

async function defaultLoadPyodide(
  engineBaseUrl: string,
): Promise<PyodideInstanceLike> {
  const resolvedBase = resolveEngineBaseUrl(engineBaseUrl);
  const moduleUrl = `${resolvedBase}pyodide.mjs`;
  const imported = (await import(/* @vite-ignore */ moduleUrl)) as {
    loadPyodide?: (options?: {
      indexURL?: string;
    }) => Promise<PyodideInstanceLike>;
    default?: {
      loadPyodide?: (options?: {
        indexURL?: string;
      }) => Promise<PyodideInstanceLike>;
    };
  };

  const loadPyodideFn = imported.loadPyodide ?? imported.default?.loadPyodide;
  if (typeof loadPyodideFn !== 'function') {
    throw new Error(`Invalid Pyodide module loaded from "${moduleUrl}".`);
  }

  return loadPyodideFn({ indexURL: resolvedBase });
}

async function ensurePyodideLoaded(
  engineBaseUrl: string,
  deps?: PyWorkerDeps,
): Promise<PyodideInstanceLike> {
  if (deps?.loadPyodide) {
    return deps.loadPyodide(engineBaseUrl);
  }

  const resolvedBase = resolveEngineBaseUrl(engineBaseUrl);
  if (cachedPyodidePromise && cachedEngineBaseUrl === resolvedBase) {
    return cachedPyodidePromise;
  }

  cachedEngineBaseUrl = resolvedBase;
  cachedPyodidePromise = defaultLoadPyodide(resolvedBase);

  try {
    return await cachedPyodidePromise;
  } catch (err) {
    cachedPyodidePromise = null;
    cachedEngineBaseUrl = null;
    throw err;
  }
}

function emptyDirectory(fs: EmscriptenFsLike, dirPath: string): void {
  const entries = fs.readdir(dirPath);
  for (const name of entries) {
    if (name === '.' || name === '..') {
      continue;
    }
    const fullPath = dirPath === '/' ? `/${name}` : `${dirPath}/${name}`;
    const st = fs.lstat(fullPath);
    if (fs.isDir(st.mode)) {
      emptyDirectory(fs, fullPath);
      fs.rmdir(fullPath);
    } else {
      fs.unlink(fullPath);
    }
  }
}

function sanitizeRelativeProjectPath(rawPath: string): string | null {
  const norm = normalizePythonPath(rawPath);
  if (!norm) {
    return null;
  }
  const segments = norm.split('/').filter(Boolean);
  if (segments.length === 0) {
    return null;
  }
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || seg.includes('\0')) {
      return null;
    }
  }
  return segments.join('/');
}

/**
 * Cleans `/project` contents (preserving the `/project` mount directory), writes
 * all project files into `/project/<relPath>`, and returns a snapshot map of the
 * initial bytes for post-run diffing.
 */
export function syncProjectFiles(
  fs: EmscriptenFsLike,
  files: Record<string, Uint8Array>,
): Map<string, Uint8Array> {
  try {
    fs.chdir?.('/');
  } catch {
    // Ignore chdir errors if '/' is unavailable.
  }

  const existing = fs.analyzePath(PROJECT_MOUNT_ROOT);
  if (existing.exists) {
    const st = fs.lstat(PROJECT_MOUNT_ROOT);
    if (fs.isDir(st.mode)) {
      emptyDirectory(fs, PROJECT_MOUNT_ROOT);
    } else {
      fs.unlink(PROJECT_MOUNT_ROOT);
      fs.mkdirTree(PROJECT_MOUNT_ROOT);
    }
  } else {
    fs.mkdirTree(PROJECT_MOUNT_ROOT);
  }

  const snapshot = new Map<string, Uint8Array>();

  for (const [rawRelPath, rawBytes] of Object.entries(files)) {
    const relPath = sanitizeRelativeProjectPath(rawRelPath);
    if (!relPath) {
      continue;
    }

    const slashIdx = relPath.lastIndexOf('/');
    if (slashIdx !== -1) {
      const parentDir = `${PROJECT_MOUNT_ROOT}/${relPath.slice(0, slashIdx)}`;
      fs.mkdirTree(parentDir);
    }

    const copy = new Uint8Array(rawBytes);
    fs.writeFile(`${PROJECT_MOUNT_ROOT}/${relPath}`, copy);
    snapshot.set(relPath, copy);
  }

  try {
    fs.chdir?.(PROJECT_MOUNT_ROOT);
  } catch {
    // Ignore chdir errors in minimal mock filesystems.
  }

  return snapshot;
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

function walkProjectFiles(
  fs: EmscriptenFsLike,
  fsDir: string,
  relPrefix: string,
  out: Map<string, Uint8Array>,
): void {
  const entries = fs.readdir(fsDir);
  for (const name of entries) {
    if (name === '.' || name === '..' || name === '__pycache__') {
      continue;
    }
    const fullPath = `${fsDir}/${name}`;
    const relPath = relPrefix ? `${relPrefix}/${name}` : name;
    const st = fs.lstat(fullPath);

    if (fs.isDir(st.mode)) {
      walkProjectFiles(fs, fullPath, relPath, out);
      continue;
    }

    if (fs.isFile(st.mode)) {
      if (name.endsWith('.pyc')) {
        continue;
      }
      out.set(relPath, new Uint8Array(fs.readFile(fullPath)));
    }
  }
}

/**
 * Diffs `/project` against the pre-run snapshot, skipping `__pycache__` and `.pyc`
 * artifacts and returning created/modified files plus deleted paths.
 */
export function diffProjectFiles(
  fs: EmscriptenFsLike,
  initialFiles: ReadonlyMap<string, Uint8Array>,
): {
  modifiedFiles: Array<{ path: string; data: Uint8Array }>;
  deletedFiles: string[];
} {
  const currentFiles = new Map<string, Uint8Array>();
  if (fs.analyzePath(PROJECT_MOUNT_ROOT).exists) {
    walkProjectFiles(fs, PROJECT_MOUNT_ROOT, '', currentFiles);
  }

  const modifiedFiles: Array<{ path: string; data: Uint8Array }> = [];
  const deletedFiles: string[] = [];

  for (const [relPath, currentBytes] of currentFiles.entries()) {
    const initialBytes = initialFiles.get(relPath);
    if (!initialBytes || !bytesEqual(initialBytes, currentBytes)) {
      modifiedFiles.push({ path: relPath, data: currentBytes });
    }
  }

  for (const relPath of initialFiles.keys()) {
    if (!currentFiles.has(relPath)) {
      deletedFiles.push(relPath);
    }
  }

  return { modifiedFiles, deletedFiles };
}

function createStdinLineReader(
  req: {
    runId: number;
    stdinBuffer?: SharedArrayBuffer;
    initialStdin?: string;
  },
  emit: (msg: PyWorkerMessage, transfer?: Transferable[]) => void,
  flushBeforeRead?: () => void,
): () => string | null {
  if (req.stdinBuffer && typeof SharedArrayBuffer !== 'undefined') {
    const stdinClient = new StdinWorkerClient(req.stdinBuffer, {
      onWaitingChange: (waiting) => {
        if (waiting) {
          flushBeforeRead?.();
        }
        emit({ type: 'stdin-waiting', runId: req.runId, waiting });
      },
    });
    return () => {
      flushBeforeRead?.();
      return stdinClient.readLineSync();
    };
  }

  if (typeof req.initialStdin === 'string' && req.initialStdin.length > 0) {
    const normalized = req.initialStdin.replace(/\r\n/g, '\n');
    const rawLines = normalized.endsWith('\n')
      ? normalized.slice(0, -1).split('\n')
      : normalized.split('\n');
    return () => {
      flushBeforeRead?.();
      return rawLines.length > 0 ? (rawLines.shift() ?? null) : null;
    };
  }

  return () => {
    flushBeforeRead?.();
    return null;
  };
}

function toDecodableUint8Array(buf: Uint8Array): Uint8Array {
  return buf.buffer instanceof ArrayBuffer ? buf : new Uint8Array(buf);
}

function collectTransferBuffers(
  modifiedFiles: readonly { path: string; data: Uint8Array }[],
): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const transfers: Transferable[] = [];
  for (const file of modifiedFiles) {
    const buf = file.data.buffer;
    if (
      buf instanceof ArrayBuffer &&
      file.data.byteOffset === 0 &&
      file.data.byteLength === buf.byteLength &&
      !seen.has(buf)
    ) {
      seen.add(buf);
      transfers.push(buf);
    }
  }
  return transfers;
}

function configurePyodideIo(
  pyodide: PyodideInstanceLike,
  req: {
    runId: number;
    stdinBuffer?: SharedArrayBuffer;
    initialStdin?: string;
  },
  emit: (msg: PyWorkerMessage, transfer?: Transferable[]) => void,
  stdoutDecoder: TextDecoder,
  stderrDecoder: TextDecoder,
): () => void {
  const { runId } = req;

  const stdoutCoalescer = createStreamCoalescer((chunk) => {
    emit({ type: 'stdout', runId, chunk });
  });
  const stderrCoalescer = createStreamCoalescer((chunk) => {
    emit({ type: 'stderr', runId, chunk });
  });
  const flushCoalesced = () => {
    stdoutCoalescer.flush();
    stderrCoalescer.flush();
  };

  pyodide.setStdout({
    write: (buf: Uint8Array): number => {
      const chunk = stdoutDecoder.decode(toDecodableUint8Array(buf), {
        stream: true,
      });
      if (chunk.length > 0) {
        stdoutCoalescer.push(chunk);
      }
      return buf.byteLength;
    },
  });

  pyodide.setStderr({
    write: (buf: Uint8Array): number => {
      const chunk = stderrDecoder.decode(toDecodableUint8Array(buf), {
        stream: true,
      });
      if (chunk.length > 0) {
        stderrCoalescer.push(chunk);
      }
      return buf.byteLength;
    },
  });

  const readLine = createStdinLineReader(req, emit, flushCoalesced);
  pyodide.setStdin({
    stdin: () => {
      const line = readLine();
      return line === null ? null : `${line}\n`;
    },
  });

  return flushCoalesced;
}

function flushTrailingStreams(
  runId: number,
  emit: (msg: PyWorkerMessage, transfer?: Transferable[]) => void,
  stdoutDecoder: TextDecoder,
  stderrDecoder: TextDecoder,
  flushCoalesced?: () => void,
): void {
  flushCoalesced?.();

  const trailingStdout = stdoutDecoder.decode(new Uint8Array(0), {
    stream: false,
  });
  if (trailingStdout.length > 0) {
    emit({ type: 'stdout', runId, chunk: trailingStdout });
  }

  const trailingStderr = stderrDecoder.decode(new Uint8Array(0), {
    stream: false,
  });
  if (trailingStderr.length > 0) {
    emit({ type: 'stderr', runId, chunk: trailingStderr });
  }
}

export async function executePythonRun(
  req: PyRunRequest,
  emit: (msg: PyWorkerMessage, transfer?: Transferable[]) => void,
  deps?: PyWorkerDeps,
): Promise<void> {
  const { runId, engineBaseUrl, entry, files } = req;

  let pyodide: PyodideInstanceLike | null = null;
  let initialFiles = new Map<string, Uint8Array>();
  let synced = false;
  let exitCode = 0;
  let modifiedFiles: Array<{ path: string; data: Uint8Array }> = [];
  let deletedFiles: string[] = [];

  const stdoutDecoder = new TextDecoder('utf-8', { fatal: false });
  const stderrDecoder = new TextDecoder('utf-8', { fatal: false });
  const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
  let flushCoalesced: (() => void) | undefined;

  try {
    pyodide = await ensurePyodideLoaded(engineBaseUrl, deps);
    initialFiles = syncProjectFiles(pyodide.FS, files);
    synced = true;

    flushCoalesced = configurePyodideIo(pyodide, req, emit, stdoutDecoder, stderrDecoder);

    const relEntry = sanitizeRelativeProjectPath(entry);
    const fullEntryPath = relEntry ? `${PROJECT_MOUNT_ROOT}/${relEntry}` : '';

    if (!relEntry || !pyodide.FS.analyzePath(fullEntryPath).exists) {
      emit({
        type: 'stderr',
        runId,
        chunk: `Python entry file not found: ${normalizePythonPath(entry) || entry}\n`,
      });
      exitCode = 1;
    } else {
      const entryBytes = pyodide.FS.readFile(fullEntryPath);
      const sourceText = utf8Decoder.decode(toDecodableUint8Array(entryBytes));

      const runner = pyodide.runPython(PYTHON_RUNNER_SCRIPT) as PyCallableLike;
      try {
        const codeResult = runner(fullEntryPath, sourceText);
        exitCode =
          typeof codeResult === 'number' && Number.isFinite(codeResult)
            ? codeResult
            : 0;
      } finally {
        runner.destroy?.();
      }
    }
  } catch (err) {
    exitCode = 1;
    const message = err instanceof Error ? err.message : String(err);
    emit({
      type: 'stderr',
      runId,
      chunk: message.endsWith('\n') ? message : `${message}\n`,
    });
  } finally {
    flushTrailingStreams(runId, emit, stdoutDecoder, stderrDecoder, flushCoalesced);

    if (pyodide && synced) {
      try {
        const diff = diffProjectFiles(pyodide.FS, initialFiles);
        modifiedFiles = diff.modifiedFiles;
        deletedFiles = diff.deletedFiles;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        emit({
          type: 'stderr',
          runId,
          chunk: `Failed to sync project files from Pyodide FS: ${message}\n`,
        });
      }
    }

    const transfer = collectTransferBuffers(modifiedFiles);
    emit(
      {
        type: 'done',
        runId,
        exitCode,
        modifiedFiles,
        deletedFiles,
      },
      transfer,
    );
  }
}

function extractTraceError(traceJson: string): string | undefined {
  if (!traceJson) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(traceJson) as { error?: unknown };
    return typeof parsed?.error === 'string' && parsed.error.length > 0
      ? parsed.error
      : undefined;
  } catch {
    return undefined;
  }
}

export async function executePythonTrace(
  req: PyTraceRequest,
  emit: (msg: PyWorkerMessage, transfer?: Transferable[]) => void,
  deps?: PyWorkerDeps,
): Promise<void> {
  const {
    runId,
    engineBaseUrl,
    entry,
    files,
    maxSteps,
    maxHeapCollectionItems,
  } = req;

  let pyodide: PyodideInstanceLike | null = null;
  let initialFiles = new Map<string, Uint8Array>();
  let synced = false;
  let traceJson = '';
  let traceError: string | undefined;
  let modifiedFiles: Array<{ path: string; data: Uint8Array }> = [];
  let deletedFiles: string[] = [];

  const stdoutDecoder = new TextDecoder('utf-8', { fatal: false });
  const stderrDecoder = new TextDecoder('utf-8', { fatal: false });
  let flushCoalesced: (() => void) | undefined;

  try {
    pyodide = await ensurePyodideLoaded(engineBaseUrl, deps);
    initialFiles = syncProjectFiles(pyodide.FS, files);
    synced = true;

    flushCoalesced = configurePyodideIo(pyodide, req, emit, stdoutDecoder, stderrDecoder);

    const relEntry = sanitizeRelativeProjectPath(entry);
    const fullEntryPath = relEntry ? `${PROJECT_MOUNT_ROOT}/${relEntry}` : '';

    if (!relEntry || !pyodide.FS.analyzePath(fullEntryPath).exists) {
      const msg = `Python entry file not found: ${normalizePythonPath(entry) || entry}`;
      emit({
        type: 'stderr',
        runId,
        chunk: `${msg}\n`,
      });
      traceError = msg;
      traceJson = JSON.stringify({
        steps: [],
        truncated: true,
        truncationReason: 'error',
        error: msg,
      });
    } else {
      const traceScript = buildPythonTraceRunnerScript({
        entryPath: fullEntryPath,
        maxSteps,
        maxHeapCollectionItems,
      });
      const result = pyodide.runPython(traceScript);
      traceJson = typeof result === 'string' ? result : String(result ?? '');
      traceError = extractTraceError(traceJson);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    traceError = message;
    emit({
      type: 'stderr',
      runId,
      chunk: message.endsWith('\n') ? message : `${message}\n`,
    });
    if (!traceJson) {
      traceJson = JSON.stringify({
        steps: [],
        truncated: true,
        truncationReason: 'error',
        error: message,
      });
    }
  } finally {
    flushTrailingStreams(runId, emit, stdoutDecoder, stderrDecoder, flushCoalesced);

    if (pyodide && synced) {
      try {
        const diff = diffProjectFiles(pyodide.FS, initialFiles);
        modifiedFiles = diff.modifiedFiles;
        deletedFiles = diff.deletedFiles;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        emit({
          type: 'stderr',
          runId,
          chunk: `Failed to sync project files from Pyodide FS: ${message}\n`,
        });
      }
    }

    const transfer = collectTransferBuffers(modifiedFiles);
    emit(
      {
        type: 'trace-done',
        runId,
        traceJson,
        modifiedFiles,
        deletedFiles,
        ...(traceError ? { error: traceError } : {}),
      },
      transfer,
    );
  }
}

export async function handleWorkerMessage(
  req: PyWorkerRequest,
  emit: (msg: PyWorkerMessage, transfer?: Transferable[]) => void,
  deps?: PyWorkerDeps,
): Promise<void> {
  if (req.type === 'run') {
    await executePythonRun(req, emit, deps);
    return;
  }
  if (req.type === 'trace') {
    await executePythonTrace(req, emit, deps);
  }
}

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<PyWorkerRequest>) => void) | null;
  postMessage(message: PyWorkerMessage, transfer?: Transferable[]): void;
}

const workerScope =
  typeof self !== 'undefined' &&
  typeof document === 'undefined' &&
  typeof self.postMessage === 'function'
    ? (self as unknown as WorkerScopeLike)
    : null;

if (workerScope) {
  workerScope.onmessage = async (event: MessageEvent<PyWorkerRequest>) => {
    const req = event.data;
    if (!req || (req.type !== 'run' && req.type !== 'trace')) {
      return;
    }

    await handleWorkerMessage(req, (msg, transfer) => {
      if (transfer && transfer.length > 0) {
        workerScope.postMessage(msg, transfer);
      } else {
        workerScope.postMessage(msg);
      }
    });
  };
}
