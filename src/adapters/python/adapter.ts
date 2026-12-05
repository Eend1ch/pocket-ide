import {
  getEngineCacheSize,
  installEngineAssets,
  isEngineCached,
  removeEngineCache,
} from '../../core/engines/cache';
import {
  getEngineBaseUrl,
  getEngineDefinition,
  type EngineDefinition,
} from '../../core/engines/manifest';
import type {
  AdapterProject,
  Diagnostic,
  EngineInstallProgress,
  LanguageAdapter,
  RunHandle,
  RunIO,
  RunOutcome,
} from '../../core/engines/types';
import {
  listProjectFilesRecursive,
  readProjectConfig,
} from '../../core/projects/manager';
import {
  DEFAULT_TRACE_LIMITS,
  type Trace,
  type TraceLimits,
} from '../../core/trace/types';
import { resolveProjectPath } from '../../core/workspace/path';
import type { Workspace } from '../../core/workspace/types';
import { normalizePythonPath, parsePythonTraceback } from './diagnostics';
import { parsePythonTracePayload } from './tracer';
import type {
  PyRunRequest,
  PyTraceRequest,
  PyWorkerMessage,
} from './worker';

export interface WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent | { message?: string }) => void) | null;
  onmessageerror?: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface PythonAdapterDeps {
  engineDef?: EngineDefinition;
  createWorker?: () => WorkerLike;
  isInstalled?: () => Promise<boolean>;
  install?: (
    onProgress?: (progress: EngineInstallProgress) => void,
  ) => Promise<void>;
  getSize?: () => Promise<number>;
  removeCache?: () => Promise<boolean>;
  getEngineBaseUrl?: () => string;
}

const PYTHON_EXTENSIONS = new Set(['.py']);
const ENTRY_FALLBACK_CANDIDATES = [
  'main.py',
  'src/main.py',
  'app.py',
  'src/app.py',
] as const;

function defaultPythonEngineDef(): EngineDefinition {
  const def = getEngineDefinition('python');
  if (!def) {
    throw new Error('Python engine definition missing from ENGINE_MANIFEST.');
  }
  return def;
}

function isPycacheArtifact(relPath: string): boolean {
  return (
    relPath === '__pycache__' ||
    relPath.startsWith('__pycache__/') ||
    relPath.includes('/__pycache__/') ||
    relPath.endsWith('.pyc')
  );
}

function isPythonFilePath(filePath: string): boolean {
  const lower = filePath.trim().toLowerCase();
  for (const ext of PYTHON_EXTENSIONS) {
    if (lower.endsWith(ext)) {
      return true;
    }
  }
  return false;
}

export async function collectProjectBinaryFiles(
  projectId: string,
  ws: Workspace,
): Promise<Record<string, Uint8Array>> {
  const entries = await listProjectFilesRecursive(ws, projectId, {
    includeConfig: false,
  });
  const files: Record<string, Uint8Array> = {};

  for (const entry of entries) {
    if (entry.kind !== 'file') {
      continue;
    }
    const normPath = normalizePythonPath(entry.path);
    if (!normPath || normPath === 'project.json' || isPycacheArtifact(normPath)) {
      continue;
    }
    const bytes = await ws.read(resolveProjectPath(projectId, entry.path));
    files[normPath] = new Uint8Array(bytes);
  }

  return files;
}

export async function resolvePythonEntry(
  project: AdapterProject,
  ws: Workspace,
  files: Record<string, Uint8Array>,
): Promise<string> {
  const direct = project.entry?.trim() || project.config?.entry?.trim();
  if (direct) {
    return normalizePythonPath(direct);
  }

  try {
    const cfg = await readProjectConfig(ws, project.id);
    if (cfg.entry.trim()) {
      return normalizePythonPath(cfg.entry);
    }
  } catch {
    // Fallback when project.json is absent in minimal workspace setups.
  }

  for (const candidate of ENTRY_FALLBACK_CANDIDATES) {
    if (Object.prototype.hasOwnProperty.call(files, candidate)) {
      return candidate;
    }
  }

  const firstPy = Object.keys(files).find((path) => isPythonFilePath(path));
  return firstPy ?? 'main.py';
}

function hasCompleteTrailingException(stderrBuffer: string): boolean {
  if (!stderrBuffer.endsWith('\n')) {
    return false;
  }
  const lines = stderrBuffer.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i];
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^\s/.test(raw)) {
      return false;
    }
    if (
      /^Traceback\s+\(most recent call last\):$/.test(trimmed) ||
      /^File\s+["']/.test(trimmed) ||
      /^[~^]+$/.test(trimmed)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

async function persistWorkerFileChanges(
  projectId: string,
  ws: Workspace,
  modifiedFiles: readonly { path: string; data: Uint8Array }[],
  deletedFiles: readonly string[],
  isStopped: () => boolean,
): Promise<void> {
  for (const item of modifiedFiles) {
    if (isStopped()) {
      return;
    }
    const relPath = normalizePythonPath(item.path);
    if (!relPath || relPath === 'project.json' || isPycacheArtifact(relPath)) {
      continue;
    }
    let fullPath: string;
    try {
      fullPath = resolveProjectPath(projectId, relPath);
    } catch {
      continue;
    }
    await ws.write(fullPath, new Uint8Array(item.data));
  }

  for (const rawDeleted of deletedFiles) {
    if (isStopped()) {
      return;
    }
    const relPath = normalizePythonPath(rawDeleted);
    if (!relPath || relPath === 'project.json' || isPycacheArtifact(relPath)) {
      continue;
    }
    let fullPath: string;
    try {
      fullPath = resolveProjectPath(projectId, relPath);
    } catch {
      continue;
    }
    try {
      if (await ws.exists(fullPath)) {
        await ws.remove(fullPath);
      }
    } catch {
      // Ignore if already deleted externally.
    }
  }
}

function collectInputTransferBuffers(
  files: Record<string, Uint8Array>,
): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const transfers: Transferable[] = [];
  for (const bytes of Object.values(files)) {
    const buf = bytes.buffer;
    if (
      buf instanceof ArrayBuffer &&
      bytes.byteOffset === 0 &&
      bytes.byteLength === buf.byteLength &&
      !seen.has(buf)
    ) {
      seen.add(buf);
      transfers.push(buf);
    }
  }
  return transfers;
}

export class PythonAdapter implements LanguageAdapter {
  readonly id = 'python';
  readonly displayNameKey = 'engine.python.name' as const;
  readonly extensions = ['.py'] as const;
  readonly heavy = true;

  private readonly def: EngineDefinition;
  private readonly deps: PythonAdapterDeps;

  private worker: WorkerLike | null = null;
  private activeAbort: (() => void) | null = null;
  private nextRunId = 1;

  constructor(deps: PythonAdapterDeps = {}) {
    this.deps = deps;
    this.def = deps.engineDef ?? defaultPythonEngineDef();
  }

  version(): string {
    return this.def.version;
  }

  async size(): Promise<number> {
    if (this.deps.getSize) {
      return this.deps.getSize();
    }
    return getEngineCacheSize(this.def);
  }

  async isInstalled(): Promise<boolean> {
    if (this.deps.isInstalled) {
      return this.deps.isInstalled();
    }
    return isEngineCached(this.def);
  }

  async install(
    onProgress?: (progress: EngineInstallProgress) => void,
  ): Promise<void> {
    if (this.deps.install) {
      return this.deps.install(onProgress);
    }
    return installEngineAssets(this.def, onProgress);
  }

  async remove(): Promise<void> {
    this.unloadWorker();
    if (this.deps.removeCache) {
      await this.deps.removeCache();
      return;
    }
    await removeEngineCache(this.def);
  }

  unloadWorker(): void {
    if (this.activeAbort) {
      const abort = this.activeAbort;
      this.activeAbort = null;
      abort();
    }
    if (this.worker) {
      const target = this.worker;
      this.worker = null;
      target.onmessage = null;
      target.onerror = null;
      target.onmessageerror = null;
      try {
        target.terminate();
      } catch {
        // Ignore worker termination errors.
      }
    }
  }

  run(project: AdapterProject, ws: Workspace, io: RunIO): RunHandle {
    if (this.activeAbort) {
      const prevAbort = this.activeAbort;
      this.activeAbort = null;
      prevAbort();
    }

    let stopped = false;
    let settled = false;
    let activeWorker: WorkerLike | null = null;
    let resolveHandle!: (outcome: RunOutcome) => void;

    const result = new Promise<RunOutcome>((resolve) => {
      resolveHandle = (outcome) => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(outcome);
      };
    });

    const detachWorkerHandlers = (w: WorkerLike): void => {
      w.onmessage = null;
      w.onerror = null;
      w.onmessageerror = null;
    };

    const stop = (): void => {
      if (stopped || settled) {
        return;
      }
      stopped = true;
      if (this.activeAbort === stop) {
        this.activeAbort = null;
      }

      io.stdinChannel?.abort();
      io.onWaitingForStdin?.(false);

      if (activeWorker) {
        const target = activeWorker;
        activeWorker = null;
        detachWorkerHandlers(target);
        if (this.worker === target) {
          this.worker = null;
        }
        try {
          target.terminate();
        } catch {
          // Ignore termination errors.
        }
      }

      resolveHandle({ exitCode: 130, stopped: true });
    };

    this.activeAbort = stop;

    void (async () => {
      try {
        if (stopped) {
          resolveHandle({ exitCode: 130, stopped: true });
          return;
        }

        if (!(await this.isInstalled())) {
          await this.install();
        }
        if (stopped) {
          resolveHandle({ exitCode: 130, stopped: true });
          return;
        }

        const files = await collectProjectBinaryFiles(project.id, ws);
        const entry = await resolvePythonEntry(project, ws, files);
        if (stopped) {
          resolveHandle({ exitCode: 130, stopped: true });
          return;
        }

        if (io.stdinChannel && io.initialStdin && io.stdinChannel.bytesPushed === 0) {
          io.stdinChannel.pushText(io.initialStdin);
        }

        const worker = this.getOrCreateWorker();
        activeWorker = worker;
        const runId = this.nextRunId++;
        const engineBaseUrl = this.deps.getEngineBaseUrl
          ? this.deps.getEngineBaseUrl()
          : getEngineBaseUrl(this.def);

        let stderrBuffer = '';
        const emittedDiagKeys = new Set<string>();

        const emitDiagnostics = (diags: readonly Diagnostic[]): void => {
          for (const diag of diags) {
            const key = `${diag.file}\0${diag.line}\0${diag.column ?? ''}\0${diag.severity}\0${diag.message}`;
            if (!emittedDiagKeys.has(key)) {
              emittedDiagKeys.add(key);
              io.onDiagnostic?.(diag);
            }
          }
        };

        const runOutcome = await new Promise<RunOutcome>((resolveRun) => {
          const finishNormally = (outcome: RunOutcome) => {
            if (this.activeAbort === stop) {
              this.activeAbort = null;
            }
            if (activeWorker === worker) {
              activeWorker = null;
            }
            detachWorkerHandlers(worker);
            resolveRun(outcome);
          };

          const destroyFailedWorker = (outcome: RunOutcome) => {
            if (this.activeAbort === stop) {
              this.activeAbort = null;
            }
            if (activeWorker === worker) {
              activeWorker = null;
            }
            if (this.worker === worker) {
              this.worker = null;
            }
            detachWorkerHandlers(worker);
            try {
              worker.terminate();
            } catch {
              // Ignore termination errors.
            }
            resolveRun(outcome);
          };

          worker.onmessage = (event: MessageEvent<unknown>) => {
            if (stopped) {
              finishNormally({ exitCode: 130, stopped: true });
              return;
            }

            const msg = event.data as PyWorkerMessage | undefined;
            if (!msg || msg.runId !== runId) {
              return;
            }

            if (msg.type === 'stdout') {
              io.onStdout(msg.chunk);
              return;
            }

            if (msg.type === 'stderr') {
              io.onStderr(msg.chunk);
              stderrBuffer += msg.chunk;
              if (hasCompleteTrailingException(stderrBuffer)) {
                emitDiagnostics(parsePythonTraceback(stderrBuffer));
              }
              return;
            }

            if (msg.type === 'stdin-waiting') {
              io.onWaitingForStdin?.(msg.waiting);
              return;
            }

            if (msg.type === 'done') {
              io.onWaitingForStdin?.(false);
              emitDiagnostics(parsePythonTraceback(stderrBuffer));

              void persistWorkerFileChanges(
                project.id,
                ws,
                msg.modifiedFiles,
                msg.deletedFiles,
                () => stopped,
              )
                .then(() => {
                  if (stopped) {
                    finishNormally({ exitCode: 130, stopped: true });
                    return;
                  }
                  finishNormally({ exitCode: msg.exitCode });
                })
                .catch((err) => {
                  if (stopped) {
                    finishNormally({ exitCode: 130, stopped: true });
                    return;
                  }
                  const errMsg = err instanceof Error ? err.message : String(err);
                  io.onStderr(`${errMsg}\n`);
                  finishNormally({ exitCode: 1 });
                });
            }
          };

          worker.onerror = (errEvt) => {
            if (stopped) {
              destroyFailedWorker({ exitCode: 130, stopped: true });
              return;
            }
            const errMsg = errEvt?.message || 'Python runtime worker failed.';
            io.onStderr(`${errMsg}\n`);
            stderrBuffer += `${errMsg}\n`;
            emitDiagnostics(parsePythonTraceback(stderrBuffer));
            io.onWaitingForStdin?.(false);
            destroyFailedWorker({ exitCode: 1 });
          };

          worker.onmessageerror = () => {
            if (stopped) {
              destroyFailedWorker({ exitCode: 130, stopped: true });
              return;
            }
            io.onStderr('Python runtime worker message deserialization failed.\n');
            emitDiagnostics(parsePythonTraceback(stderrBuffer));
            io.onWaitingForStdin?.(false);
            destroyFailedWorker({ exitCode: 1 });
          };

          const req: PyRunRequest = {
            type: 'run',
            runId,
            engineBaseUrl,
            entry,
            files,
            ...(io.stdinChannel ? { stdinBuffer: io.stdinChannel.buffer } : {}),
            ...(io.initialStdin !== undefined && !io.stdinChannel
              ? { initialStdin: io.initialStdin }
              : {}),
          };

          const transfers = collectInputTransferBuffers(files);
          if (transfers.length > 0) {
            worker.postMessage(req, transfers);
          } else {
            worker.postMessage(req);
          }
        });

        resolveHandle(runOutcome);
      } catch (err) {
        if (this.activeAbort === stop) {
          this.activeAbort = null;
        }
        if (stopped) {
          resolveHandle({ exitCode: 130, stopped: true });
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        io.onStderr(`${message}\n`);
        io.onDiagnostic?.({
          file: normalizePythonPath(project.entry ?? '') || 'main.py',
          line: 1,
          severity: 'error',
          message,
        });
        resolveHandle({ exitCode: 1 });
      }
    })();

    return {
      result,
      stop,
    };
  }

  async trace(
    project: AdapterProject,
    ws: Workspace,
    io: RunIO,
    limits?: TraceLimits,
  ): Promise<Trace> {
    if (this.activeAbort) {
      const prevAbort = this.activeAbort;
      this.activeAbort = null;
      prevAbort();
    }

    const maxSteps =
      typeof limits?.maxSteps === 'number' &&
      Number.isFinite(limits.maxSteps) &&
      limits.maxSteps > 0
        ? Math.floor(limits.maxSteps)
        : DEFAULT_TRACE_LIMITS.maxSteps;
    const maxHeapCollectionItems =
      typeof limits?.maxHeapCollectionItems === 'number' &&
      Number.isFinite(limits.maxHeapCollectionItems) &&
      limits.maxHeapCollectionItems > 0
        ? Math.floor(limits.maxHeapCollectionItems)
        : (DEFAULT_TRACE_LIMITS.maxHeapCollectionItems ?? 50);

    let stopped = false;
    let settled = false;
    let activeWorker: WorkerLike | null = null;
    let resolvedEntry = normalizePythonPath(project.entry ?? '') || 'main.py';
    let resolvedSources: Record<string, string> = {};
    let resolveTrace!: (trace: Trace) => void;

    const resultPromise = new Promise<Trace>((resolve) => {
      resolveTrace = (trace) => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(trace);
      };
    });

    const makeErrorTrace = (error: string): Trace => ({
      lang: 'python',
      entry: resolvedEntry,
      sources: resolvedSources,
      steps: [],
      truncated: true,
      truncationReason: 'error',
      limit: maxSteps,
      error,
    });

    const detachWorkerHandlers = (w: WorkerLike): void => {
      w.onmessage = null;
      w.onerror = null;
      w.onmessageerror = null;
    };

    const abortTrace = (): void => {
      if (stopped || settled) {
        return;
      }
      stopped = true;
      if (this.activeAbort === abortTrace) {
        this.activeAbort = null;
      }

      io.stdinChannel?.abort();
      io.onWaitingForStdin?.(false);

      if (activeWorker) {
        const target = activeWorker;
        activeWorker = null;
        detachWorkerHandlers(target);
        if (this.worker === target) {
          this.worker = null;
        }
        try {
          target.terminate();
        } catch {
          // Ignore termination errors.
        }
      }

      resolveTrace(makeErrorTrace('Trace aborted.'));
    };

    this.activeAbort = abortTrace;

    void (async () => {
      try {
        if (stopped) {
          resolveTrace(makeErrorTrace('Trace aborted.'));
          return;
        }

        if (!(await this.isInstalled())) {
          await this.install();
        }
        if (stopped) {
          resolveTrace(makeErrorTrace('Trace aborted.'));
          return;
        }

        const files = await collectProjectBinaryFiles(project.id, ws);
        const entry = await resolvePythonEntry(project, ws, files);
        resolvedEntry = entry;

        const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
        const sources: Record<string, string> = {};
        for (const [relPath, bytes] of Object.entries(files)) {
          if (isPythonFilePath(relPath) || relPath === entry) {
            sources[relPath] = utf8Decoder.decode(bytes);
          }
        }
        resolvedSources = sources;

        if (stopped) {
          resolveTrace(makeErrorTrace('Trace aborted.'));
          return;
        }

        if (
          io.stdinChannel &&
          io.initialStdin &&
          io.stdinChannel.bytesPushed === 0
        ) {
          io.stdinChannel.pushText(io.initialStdin);
        }

        const worker = this.getOrCreateWorker();
        activeWorker = worker;
        const runId = this.nextRunId++;
        const engineBaseUrl = this.deps.getEngineBaseUrl
          ? this.deps.getEngineBaseUrl()
          : getEngineBaseUrl(this.def);

        let stderrBuffer = '';
        let hasStreamedStdout = false;
        const emittedDiagKeys = new Set<string>();

        const emitDiagnostics = (diags: readonly Diagnostic[]): void => {
          for (const diag of diags) {
            const key = `${diag.file}\0${diag.line}\0${diag.column ?? ''}\0${diag.severity}\0${diag.message}`;
            if (!emittedDiagKeys.has(key)) {
              emittedDiagKeys.add(key);
              io.onDiagnostic?.(diag);
            }
          }
        };

        const traceResult = await new Promise<Trace>((resolveRun) => {
          const finishNormally = (trace: Trace) => {
            if (this.activeAbort === abortTrace) {
              this.activeAbort = null;
            }
            if (activeWorker === worker) {
              activeWorker = null;
            }
            detachWorkerHandlers(worker);
            resolveRun(trace);
          };

          const destroyFailedWorker = (errorMessage: string) => {
            if (this.activeAbort === abortTrace) {
              this.activeAbort = null;
            }
            if (activeWorker === worker) {
              activeWorker = null;
            }
            if (this.worker === worker) {
              this.worker = null;
            }
            detachWorkerHandlers(worker);
            try {
              worker.terminate();
            } catch {
              // Ignore termination errors.
            }
            resolveRun(makeErrorTrace(errorMessage));
          };

          worker.onmessage = (event: MessageEvent<unknown>) => {
            if (stopped) {
              finishNormally(makeErrorTrace('Trace aborted.'));
              return;
            }

            const msg = event.data as PyWorkerMessage | undefined;
            if (!msg || msg.runId !== runId) {
              return;
            }

            if (msg.type === 'stdout') {
              hasStreamedStdout = true;
              io.onStdout(msg.chunk);
              return;
            }

            if (msg.type === 'stderr') {
              io.onStderr(msg.chunk);
              stderrBuffer += msg.chunk;
              if (hasCompleteTrailingException(stderrBuffer)) {
                emitDiagnostics(parsePythonTraceback(stderrBuffer));
              }
              return;
            }

            if (msg.type === 'stdin-waiting') {
              io.onWaitingForStdin?.(msg.waiting);
              return;
            }

            if (msg.type === 'trace-done') {
              io.onWaitingForStdin?.(false);
              emitDiagnostics(parsePythonTraceback(stderrBuffer));

              void persistWorkerFileChanges(
                project.id,
                ws,
                msg.modifiedFiles,
                msg.deletedFiles,
                () => stopped,
              )
                .then(() => {
                  if (stopped) {
                    finishNormally(makeErrorTrace('Trace aborted.'));
                    return;
                  }

                  const parsed = parsePythonTracePayload(msg.traceJson, {
                    entry,
                    sources,
                    limit: maxSteps,
                  });

                  if (msg.error && !parsed.error) {
                    parsed.error = msg.error;
                    parsed.truncated = true;
                    parsed.truncationReason = parsed.truncationReason ?? 'error';
                  }

                  if (!hasStreamedStdout) {
                    const finalStdout = parsed.steps.at(-1)?.stdout;
                    if (finalStdout) {
                      io.onStdout(finalStdout);
                    }
                  }

                  if (parsed.error) {
                    if (!stderrBuffer) {
                      io.onStderr(
                        parsed.error.endsWith('\n')
                          ? parsed.error
                          : `${parsed.error}\n`,
                      );
                    }
                    if (emittedDiagKeys.size === 0) {
                      const excStep = [...parsed.steps]
                        .reverse()
                        .find((step) => step.event === 'exception');
                      emitDiagnostics([
                        {
                          file: excStep?.file || entry,
                          line: excStep?.line || 1,
                          severity: 'error',
                          message: parsed.error,
                        },
                      ]);
                    }
                  }

                  finishNormally(parsed);
                })
                .catch((err) => {
                  if (stopped) {
                    finishNormally(makeErrorTrace('Trace aborted.'));
                    return;
                  }
                  const errMsg =
                    err instanceof Error ? err.message : String(err);
                  io.onStderr(`${errMsg}\n`);
                  finishNormally(makeErrorTrace(errMsg));
                });
            }
          };

          worker.onerror = (errEvt) => {
            if (stopped) {
              destroyFailedWorker('Trace aborted.');
              return;
            }
            const errMsg = errEvt?.message || 'Python runtime worker failed.';
            io.onStderr(`${errMsg}\n`);
            stderrBuffer += `${errMsg}\n`;
            emitDiagnostics(parsePythonTraceback(stderrBuffer));
            if (emittedDiagKeys.size === 0) {
              emitDiagnostics([
                {
                  file: entry,
                  line: 1,
                  severity: 'error',
                  message: errMsg,
                },
              ]);
            }
            io.onWaitingForStdin?.(false);
            destroyFailedWorker(errMsg);
          };

          worker.onmessageerror = () => {
            if (stopped) {
              destroyFailedWorker('Trace aborted.');
              return;
            }
            const errMsg = 'Python runtime worker message deserialization failed.';
            io.onStderr(`${errMsg}\n`);
            emitDiagnostics(parsePythonTraceback(stderrBuffer));
            if (emittedDiagKeys.size === 0) {
              emitDiagnostics([
                {
                  file: entry,
                  line: 1,
                  severity: 'error',
                  message: errMsg,
                },
              ]);
            }
            io.onWaitingForStdin?.(false);
            destroyFailedWorker(errMsg);
          };

          const req: PyTraceRequest = {
            type: 'trace',
            runId,
            engineBaseUrl,
            entry,
            files,
            maxSteps,
            maxHeapCollectionItems,
            ...(io.stdinChannel ? { stdinBuffer: io.stdinChannel.buffer } : {}),
            ...(io.initialStdin !== undefined && !io.stdinChannel
              ? { initialStdin: io.initialStdin }
              : {}),
          };

          const transfers = collectInputTransferBuffers(files);
          if (transfers.length > 0) {
            worker.postMessage(req, transfers);
          } else {
            worker.postMessage(req);
          }
        });

        resolveTrace(traceResult);
      } catch (err) {
        if (this.activeAbort === abortTrace) {
          this.activeAbort = null;
        }
        if (stopped) {
          resolveTrace(makeErrorTrace('Trace aborted.'));
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        io.onStderr(`${message}\n`);
        io.onDiagnostic?.({
          file: resolvedEntry,
          line: 1,
          severity: 'error',
          message,
        });
        resolveTrace(makeErrorTrace(message));
      }
    })();

    return resultPromise;
  }

  private getOrCreateWorker(): WorkerLike {
    if (this.worker) {
      return this.worker;
    }

    const worker = this.deps.createWorker
      ? this.deps.createWorker()
      : this.spawnDefaultWorker();

    this.worker = worker;
    return worker;
  }

  private spawnDefaultWorker(): WorkerLike {
    if (typeof Worker === 'undefined') {
      throw new Error('Web Workers are unavailable in this environment.');
    }
    return new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
    }) as unknown as WorkerLike;
  }
}
