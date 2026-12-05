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
import { resolveProjectPath } from '../../core/workspace/path';
import type { Workspace } from '../../core/workspace/types';
import {
  executeCppBuild,
  type ClangCompileRunner,
  type ClangStepResult,
  type CppBuildOutput,
} from './compiler';
import { normalizeClangPath, parseClangDiagnostics } from './diagnostics';
import type { CppRunExecuteRequest, CppRunWorkerMessage } from './run-worker';
import { sanitizeWasiProjectPath } from './wasi-runner';
import type { CppCompilerRequest, CppCompilerResponse } from './worker';

export interface WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent | { message?: string }) => void) | null;
  onmessageerror?: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface CppAdapterDeps {
  engineDef?: EngineDefinition;
  createBuildWorker?: () => WorkerLike;
  createRunWorker?: () => WorkerLike;
  isInstalled?: () => Promise<boolean>;
  install?: (
    onProgress?: (progress: EngineInstallProgress) => void,
  ) => Promise<void>;
  getSize?: () => Promise<number>;
  removeCache?: () => Promise<boolean>;
  getEngineBaseUrl?: () => string;
}

interface PendingCompilerRequest {
  resolve: (resp: CppCompilerResponse) => void;
  reject: (err: Error) => void;
}

function defaultCppEngineDef(): EngineDefinition {
  const def = getEngineDefinition('cpp');
  if (!def) {
    throw new Error('C/C++ engine definition missing from ENGINE_MANIFEST.');
  }
  return def;
}

function isCacheOrConfigPath(relPath: string): boolean {
  return (
    relPath === 'project.json' ||
    relPath === '.cache' ||
    relPath.startsWith('.cache/')
  );
}

function detachWorkerHandlers(worker: WorkerLike): void {
  worker.onmessage = null;
  worker.onerror = null;
  worker.onmessageerror = null;
}

function terminateWorkerSafely(worker: WorkerLike): void {
  detachWorkerHandlers(worker);
  try {
    worker.terminate();
  } catch {
    // Ignore worker termination errors.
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
    const normPath = sanitizeWasiProjectPath(entry.path);
    if (!normPath || isCacheOrConfigPath(normPath)) {
      continue;
    }
    const bytes = await ws.read(resolveProjectPath(projectId, entry.path));
    files[normPath] = new Uint8Array(bytes);
  }

  return files;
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
    const relPath = sanitizeWasiProjectPath(item.path);
    if (!relPath || isCacheOrConfigPath(relPath)) {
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
    const relPath = sanitizeWasiProjectPath(rawDeleted);
    if (!relPath || isCacheOrConfigPath(relPath)) {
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

function formatDiagnosticsText(diagnostics: readonly Diagnostic[]): string {
  return diagnostics
    .map((diag) => {
      const loc = diag.column
        ? `${diag.file}:${diag.line}:${diag.column}`
        : `${diag.file}:${diag.line}`;
      return `${loc}: ${diag.severity}: ${diag.message}`;
    })
    .join('\n');
}

function extractBuildFailureStderr(buildResult: CppBuildOutput): string {
  const nonBuildLogLines = buildResult.logs.filter(
    (line) => !line.startsWith('[build] '),
  );
  if (nonBuildLogLines.length > 0) {
    const joined = nonBuildLogLines.join('\n');
    return joined.endsWith('\n') ? joined : `${joined}\n`;
  }

  if (buildResult.diagnostics.length > 0) {
    const formatted = formatDiagnosticsText(buildResult.diagnostics);
    return formatted.endsWith('\n') ? formatted : `${formatted}\n`;
  }

  if (buildResult.logs.length > 0) {
    const joined = buildResult.logs.join('\n');
    return joined.endsWith('\n') ? joined : `${joined}\n`;
  }

  return 'C/C++ build failed.\n';
}

export class CppAdapter implements LanguageAdapter {
  readonly id = 'cpp';
  readonly displayNameKey = 'engine.cpp.name' as const;
  readonly extensions = ['.c', '.cpp', '.cc', '.cxx', '.h', '.hpp'] as const;
  readonly heavy = true;

  private readonly def: EngineDefinition;
  private readonly deps: CppAdapterDeps;

  private buildWorker: WorkerLike | null = null;
  private activeRunWorker: WorkerLike | null = null;
  private activeAbort: (() => void) | null = null;
  private readonly pendingCompilerRequests = new Map<
    number,
    PendingCompilerRequest
  >();
  private nextCompileId = 1;
  private nextRunId = 1;

  constructor(deps: CppAdapterDeps = {}) {
    this.deps = deps;
    this.def = deps.engineDef ?? defaultCppEngineDef();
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
    if (this.activeRunWorker) {
      const runTarget = this.activeRunWorker;
      this.activeRunWorker = null;
      terminateWorkerSafely(runTarget);
    }
    this.terminateBuildWorker('C/C++ compiler worker was unloaded.');
  }

  async build(
    project: AdapterProject,
    ws: Workspace,
    log?: (line: string) => void,
  ): Promise<CppBuildOutput> {
    if (!(await this.isInstalled())) {
      await this.install();
    }

    let effectiveProject = project;
    if (!project.config) {
      try {
        const diskConfig = await readProjectConfig(ws, project.id);
        effectiveProject = {
          ...project,
          config: diskConfig,
        };
      } catch {
        // Fallback cleanly when project.json is absent.
      }
    }

    const runner = this.createClangRunner();
    return executeCppBuild({
      projectId: project.id,
      config: effectiveProject,
      engineVersion: this.version(),
      ws,
      runner,
      log,
    });
  }

  run(project: AdapterProject, ws: Workspace, io: RunIO): RunHandle {
    if (this.activeAbort) {
      const prevAbort = this.activeAbort;
      this.activeAbort = null;
      prevAbort();
    }

    let stopped = false;
    let settled = false;
    let building = false;
    let runWorkerRef: WorkerLike | null = null;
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

      if (runWorkerRef) {
        const target = runWorkerRef;
        runWorkerRef = null;
        if (this.activeRunWorker === target) {
          this.activeRunWorker = null;
        }
        terminateWorkerSafely(target);
      }

      if (building) {
        this.terminateBuildWorker('C/C++ build aborted.');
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

        building = true;
        const buildResult = await this.build(project, ws, (line) => {
          if (!stopped) {
            io.onStdout(line.endsWith('\n') ? line : `${line}\n`);
          }
        }).finally(() => {
          building = false;
        });

        if (stopped) {
          resolveHandle({ exitCode: 130, stopped: true });
          return;
        }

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

        emitDiagnostics(buildResult.diagnostics);

        if (!buildResult.ok || !buildResult.wasmBytes) {
          if (this.activeAbort === stop) {
            this.activeAbort = null;
          }
          io.onStderr(extractBuildFailureStderr(buildResult));
          resolveHandle({ exitCode: 1 });
          return;
        }

        const projectFiles = await collectProjectBinaryFiles(project.id, ws);
        if (stopped) {
          resolveHandle({ exitCode: 130, stopped: true });
          return;
        }

        if (
          io.stdinChannel &&
          io.initialStdin &&
          io.stdinChannel.bytesPushed === 0
        ) {
          io.stdinChannel.pushText(io.initialStdin);
        }

        const runWorker = this.createRunWorker();
        runWorkerRef = runWorker;
        this.activeRunWorker = runWorker;
        const runId = this.nextRunId++;

        const runOutcome = await new Promise<RunOutcome>((resolveRun) => {
          const cleanupRunWorker = () => {
            if (this.activeAbort === stop) {
              this.activeAbort = null;
            }
            if (runWorkerRef === runWorker) {
              runWorkerRef = null;
            }
            if (this.activeRunWorker === runWorker) {
              this.activeRunWorker = null;
            }
            terminateWorkerSafely(runWorker);
          };

          let stderrBuffer = '';

          runWorker.onmessage = (event: MessageEvent<unknown>) => {
            if (stopped) {
              cleanupRunWorker();
              resolveRun({ exitCode: 130, stopped: true });
              return;
            }

            const msg = event.data as CppRunWorkerMessage | undefined;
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
              return;
            }

            if (msg.type === 'stdin-waiting') {
              io.onWaitingForStdin?.(msg.waiting);
              return;
            }

            if (msg.type === 'done') {
              io.onWaitingForStdin?.(false);
              if (stderrBuffer) {
                emitDiagnostics(
                  parseClangDiagnostics(
                    stderrBuffer,
                    project.entry ?? project.config?.entry,
                  ),
                );
              }

              void persistWorkerFileChanges(
                project.id,
                ws,
                msg.modifiedFiles,
                msg.deletedFiles,
                () => stopped,
              )
                .then(() => {
                  cleanupRunWorker();
                  if (stopped) {
                    resolveRun({ exitCode: 130, stopped: true });
                    return;
                  }
                  resolveRun({ exitCode: msg.exitCode });
                })
                .catch((err) => {
                  cleanupRunWorker();
                  if (stopped) {
                    resolveRun({ exitCode: 130, stopped: true });
                    return;
                  }
                  const errMsg = err instanceof Error ? err.message : String(err);
                  io.onStderr(`${errMsg}\n`);
                  resolveRun({ exitCode: 1 });
                });
            }
          };

          runWorker.onerror = (errEvt) => {
            if (stopped) {
              cleanupRunWorker();
              resolveRun({ exitCode: 130, stopped: true });
              return;
            }
            const errMsg = errEvt?.message || 'C/C++ runtime worker failed.';
            io.onStderr(`${errMsg}\n`);
            emitDiagnostics(
              parseClangDiagnostics(
                `${stderrBuffer}\n${errMsg}`,
                project.entry ?? project.config?.entry,
              ),
            );
            io.onWaitingForStdin?.(false);
            cleanupRunWorker();
            resolveRun({ exitCode: 1 });
          };

          runWorker.onmessageerror = () => {
            if (stopped) {
              cleanupRunWorker();
              resolveRun({ exitCode: 130, stopped: true });
              return;
            }
            io.onStderr('C/C++ runtime worker message deserialization failed.\n');
            io.onWaitingForStdin?.(false);
            cleanupRunWorker();
            resolveRun({ exitCode: 1 });
          };

          const wasmCopy = new Uint8Array(buildResult.wasmBytes!);
          const execReq: CppRunExecuteRequest = {
            type: 'execute',
            runId,
            wasmBytes: wasmCopy,
            files: projectFiles,
            ...(io.stdinChannel ? { stdinBuffer: io.stdinChannel.buffer } : {}),
            ...(io.initialStdin !== undefined && !io.stdinChannel
              ? { initialStdin: io.initialStdin }
              : {}),
          };

          const transfers = collectInputTransferBuffers(projectFiles);
          if (wasmCopy.buffer instanceof ArrayBuffer) {
            transfers.push(wasmCopy.buffer);
          }
          if (transfers.length > 0) {
            runWorker.postMessage(execReq, transfers);
          } else {
            runWorker.postMessage(execReq);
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
          file:
            normalizeClangPath(project.entry ?? project.config?.entry ?? '') ||
            'src/main.cpp',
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

  private terminateBuildWorker(reason: string): void {
    if (this.buildWorker) {
      const target = this.buildWorker;
      this.buildWorker = null;
      terminateWorkerSafely(target);
    }
    for (const [id, pending] of this.pendingCompilerRequests.entries()) {
      this.pendingCompilerRequests.delete(id);
      pending.reject(new Error(reason));
    }
  }

  private getOrCreateBuildWorker(): WorkerLike {
    if (this.buildWorker) {
      return this.buildWorker;
    }

    const worker = this.deps.createBuildWorker
      ? this.deps.createBuildWorker()
      : this.spawnDefaultBuildWorker();

    const failAll = (reason: string) => {
      if (this.buildWorker === worker) {
        this.buildWorker = null;
      }
      detachWorkerHandlers(worker);
      try {
        worker.terminate();
      } catch {
        // Ignore worker termination errors.
      }
      for (const [id, pending] of this.pendingCompilerRequests.entries()) {
        this.pendingCompilerRequests.delete(id);
        pending.reject(new Error(reason));
      }
    };

    worker.onmessage = (event: MessageEvent<unknown>) => {
      const msg = event.data as CppCompilerResponse | undefined;
      if (!msg || typeof msg.id !== 'number') {
        return;
      }
      const pending = this.pendingCompilerRequests.get(msg.id);
      if (!pending) {
        return;
      }
      this.pendingCompilerRequests.delete(msg.id);
      pending.resolve(msg);
    };

    worker.onerror = (event) => {
      failAll(event?.message || 'C/C++ compiler worker failed.');
    };

    worker.onmessageerror = () => {
      failAll('C/C++ compiler worker message deserialization failed.');
    };

    this.buildWorker = worker;
    return worker;
  }

  private createClangRunner(): ClangCompileRunner {
    const engineBaseUrl = this.deps.getEngineBaseUrl
      ? this.deps.getEngineBaseUrl()
      : getEngineBaseUrl(this.def);

    const dispatchRequest = async (
      req: CppCompilerRequest,
    ): Promise<ClangStepResult> => {
      const worker = this.getOrCreateBuildWorker();
      const resp = await new Promise<CppCompilerResponse>((resolve, reject) => {
        this.pendingCompilerRequests.set(req.id, { resolve, reject });
        try {
          worker.postMessage(req);
        } catch (err) {
          this.pendingCompilerRequests.delete(req.id);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });

      return {
        ok: resp.ok,
        ...(resp.outputBytes !== undefined
          ? { outputBytes: resp.outputBytes }
          : {}),
        stdout: resp.stdout,
        stderr: resp.stderr,
        exitCode: resp.exitCode,
      };
    };

    return {
      compileUnit: (req) =>
        dispatchRequest({
          type: 'compile',
          id: this.nextCompileId++,
          engineBaseUrl,
          compiler: req.compiler,
          args: req.args,
          files: req.files,
          outputName: req.outputName,
        }),
      linkObjects: (req) =>
        dispatchRequest({
          type: 'link',
          id: this.nextCompileId++,
          engineBaseUrl,
          compiler: req.compiler,
          args: req.args,
          objects: req.objects,
          outputName: req.outputName,
        }),
    };
  }

  private spawnDefaultBuildWorker(): WorkerLike {
    if (typeof Worker === 'undefined') {
      throw new Error('Web Workers are unavailable in this environment.');
    }
    return new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
    }) as unknown as WorkerLike;
  }

  private createRunWorker(): WorkerLike {
    if (this.deps.createRunWorker) {
      return this.deps.createRunWorker();
    }
    if (typeof Worker === 'undefined') {
      throw new Error('Web Workers are unavailable in this environment.');
    }
    return new Worker(new URL('./run-worker.ts', import.meta.url), {
      type: 'module',
    }) as unknown as WorkerLike;
  }
}
