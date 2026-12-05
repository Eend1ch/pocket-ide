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
  BuildResult,
  Diagnostic,
  EngineInstallProgress,
  LanguageAdapter,
  RunHandle,
  RunIO,
  RunOutcome,
} from '../../core/engines/types';
import { listProjectFilesRecursive, readProjectConfig } from '../../core/projects/manager';
import { parseDiagnosticsFromText } from '../../core/runner/diagnostics';
import { resolveProjectPath } from '../../core/workspace/path';
import type { Workspace } from '../../core/workspace/types';
import type { TsRunExecuteRequest, TsRunWorkerMessage } from './run-worker';
import {
  normalizeVirtualPath,
  type TsBuildRequest,
  type TsBuildResponse,
} from './worker';

export interface WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent | { message?: string }) => void) | null;
  onmessageerror?: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface TypeScriptAdapterDeps {
  engineDef?: EngineDefinition;
  createBuildWorker?: () => WorkerLike;
  createRunWorker?: () => WorkerLike;
  isInstalled?: () => Promise<boolean>;
  install?: (onProgress?: (progress: EngineInstallProgress) => void) => Promise<void>;
  getSize?: () => Promise<number>;
  removeCache?: () => Promise<boolean>;
  getEngineBaseUrl?: () => string;
}

const TS_TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.txt',
  '.md',
]);

const TS_PRIMARY_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts']);

export function getFileExtension(filePath: string): string {
  const trimmed = filePath.trim().toLowerCase();
  if (!trimmed) return '';
  const slashIdx = trimmed.lastIndexOf('/');
  const baseName = slashIdx === -1 ? trimmed : trimmed.slice(slashIdx + 1);
  const dotIdx = baseName.lastIndexOf('.');
  if (dotIdx <= 0) {
    return '';
  }
  return baseName.slice(dotIdx);
}

export function normalizeExtension(extOrPath: string): string {
  const trimmed = extOrPath.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('/') || trimmed.includes('.')) {
    if (trimmed.startsWith('.') && !trimmed.includes('/')) {
      return trimmed;
    }
    return getFileExtension(trimmed);
  }
  return `.${trimmed}`;
}

export function isTypeScriptExtension(pathOrExt: string): boolean {
  const trimmed = pathOrExt.trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed.includes('/') || trimmed.includes('.')) {
    return TS_PRIMARY_EXTENSIONS.has(normalizeExtension(trimmed));
  }
  return TS_PRIMARY_EXTENSIONS.has(`.${trimmed}`);
}

function defaultTypeScriptEngineDef(): EngineDefinition {
  const def = getEngineDefinition('typescript');
  if (!def) {
    throw new Error('TypeScript engine definition missing from ENGINE_MANIFEST.');
  }
  return def;
}

export async function collectProjectTextFiles(
  projectId: string,
  ws: Workspace,
): Promise<Record<string, string>> {
  const entries = await listProjectFilesRecursive(ws, projectId, {
    includeConfig: false,
  });
  const files: Record<string, string> = {};

  for (const entry of entries) {
    if (entry.kind !== 'file') {
      continue;
    }
    const normPath = normalizeVirtualPath(entry.path);
    const ext = getFileExtension(normPath);
    if (ext && !TS_TEXT_EXTENSIONS.has(ext)) {
      continue;
    }
    try {
      files[normPath] = await ws.readText(resolveProjectPath(projectId, entry.path));
    } catch {
      // Skip unreadable or non-UTF8 files
    }
  }

  return files;
}

export async function resolveProjectEntry(
  project: AdapterProject,
  ws: Workspace,
  files: Record<string, string>,
): Promise<string> {
  const direct = project.entry?.trim() || project.config?.entry?.trim();
  if (direct) {
    return normalizeVirtualPath(direct);
  }

  try {
    const cfg = await readProjectConfig(ws, project.id);
    if (cfg.entry.trim()) {
      return normalizeVirtualPath(cfg.entry);
    }
  } catch {
    // Fallback when project.json is absent (e.g. minimal workspace setups)
  }

  const fallbacks = ['src/main.ts', 'main.ts', 'src/index.ts', 'index.ts'];
  for (const candidate of fallbacks) {
    if (Object.prototype.hasOwnProperty.call(files, candidate)) {
      return candidate;
    }
  }

  const firstTs = Object.keys(files).find((path) => isTypeScriptExtension(path));
  return firstTs ?? 'src/main.ts';
}

interface PendingBuild {
  resolve: (resp: TsBuildResponse) => void;
  reject: (err: Error) => void;
}

export class TypeScriptAdapter implements LanguageAdapter {
  readonly id = 'typescript';
  readonly displayNameKey = 'engine.typescript.name' as const;
  readonly extensions = ['.ts', '.tsx'] as const;
  readonly heavy = false;

  private readonly def: EngineDefinition;
  private readonly deps: TypeScriptAdapterDeps;

  private buildWorker: WorkerLike | null = null;
  private nextBuildId = 1;
  private nextRunId = 1;
  private readonly pendingBuilds = new Map<number, PendingBuild>();

  constructor(deps: TypeScriptAdapterDeps = {}) {
    this.deps = deps;
    this.def = deps.engineDef ?? defaultTypeScriptEngineDef();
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
    if (this.buildWorker) {
      try {
        this.buildWorker.terminate();
      } catch {
        // Ignore termination errors
      }
      this.buildWorker = null;
    }
    for (const [id, pending] of this.pendingBuilds.entries()) {
      this.pendingBuilds.delete(id);
      pending.reject(new Error('TypeScript compiler worker was unloaded.'));
    }
  }

  async build(
    project: AdapterProject,
    ws: Workspace,
    log?: (line: string) => void,
  ): Promise<BuildResult> {
    const startedAt = Date.now();
    if (!(await this.isInstalled())) {
      await this.install();
    }

    const files = await collectProjectTextFiles(project.id, ws);
    const entry = await resolveProjectEntry(project, ws, files);
    const resp = await this.compileWithWorker(files, entry);
    const durationMs = Math.max(0, Date.now() - startedAt);

    if (resp.ok) {
      const logs = [...resp.logs];
      for (const line of logs) {
        log?.(line);
      }
      return {
        ok: true,
        diagnostics: resp.warnings,
        logs,
        durationMs,
      };
    }

    const diagnostics = [...resp.diagnostics, ...resp.warnings];
    const logs = resp.stderr ? resp.stderr.split(/\r?\n/).filter(Boolean) : [];
    for (const line of logs) {
      log?.(line);
    }
    return {
      ok: false,
      diagnostics,
      logs,
      durationMs,
    };
  }

  run(project: AdapterProject, ws: Workspace, io: RunIO): RunHandle {
    let stopped = false;
    let settled = false;
    let building = false;
    let activeRunWorker: WorkerLike | null = null;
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
      io.stdinChannel?.abort();
      io.onWaitingForStdin?.(false);

      if (activeRunWorker) {
        try {
          activeRunWorker.terminate();
        } catch {
          // Ignore worker terminate errors
        }
        activeRunWorker = null;
      }

      if (building) {
        this.unloadWorker();
      }

      resolveHandle({ exitCode: 130, stopped: true });
    };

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

        const files = await collectProjectTextFiles(project.id, ws);
        const entry = await resolveProjectEntry(project, ws, files);
        if (stopped) {
          resolveHandle({ exitCode: 130, stopped: true });
          return;
        }

        building = true;
        const compiled = await this.compileWithWorker(files, entry).finally(() => {
          building = false;
        });
        if (stopped) {
          resolveHandle({ exitCode: 130, stopped: true });
          return;
        }

        for (const warn of compiled.warnings) {
          io.onDiagnostic?.(warn);
        }

        if (!compiled.ok) {
          if (compiled.stderr) {
            const text = compiled.stderr.endsWith('\n')
              ? compiled.stderr
              : `${compiled.stderr}\n`;
            io.onStderr(text);
          }
          for (const diag of compiled.diagnostics) {
            io.onDiagnostic?.(diag);
          }
          resolveHandle({ exitCode: 1 });
          return;
        }

        if (io.stdinChannel && io.initialStdin && io.stdinChannel.bytesPushed === 0) {
          io.stdinChannel.pushText(io.initialStdin);
        }

        const runWorker = this.createRunWorker();
        activeRunWorker = runWorker;
        const runId = this.nextRunId++;

        const runOutcome = await new Promise<RunOutcome>((resolveRun) => {
          const cleanup = () => {
            if (activeRunWorker === runWorker) {
              activeRunWorker = null;
            }
            try {
              runWorker.terminate();
            } catch {
              // Ignore terminate errors
            }
          };

          runWorker.onmessage = (event: MessageEvent<unknown>) => {
            if (stopped) {
              cleanup();
              resolveRun({ exitCode: 130, stopped: true });
              return;
            }

            const msg = event.data as TsRunWorkerMessage | undefined;
            if (!msg || msg.runId !== runId) {
              return;
            }

            if (msg.type === 'stdout') {
              io.onStdout(msg.chunk);
            } else if (msg.type === 'stderr') {
              io.onStderr(msg.chunk);
              const parsed = parseDiagnosticsFromText(msg.chunk);
              for (const diag of parsed) {
                io.onDiagnostic?.(diag);
              }
            } else if (msg.type === 'stdin-waiting') {
              io.onWaitingForStdin?.(msg.waiting);
            } else if (msg.type === 'done') {
              io.onWaitingForStdin?.(false);
              cleanup();
              resolveRun({ exitCode: msg.exitCode });
            }
          };

          runWorker.onerror = (errEvt) => {
            if (stopped) {
              cleanup();
              resolveRun({ exitCode: 130, stopped: true });
              return;
            }
            const errMsg = errEvt?.message || 'TypeScript runtime worker failed.';
            io.onStderr(`${errMsg}\n`);
            const parsed = parseDiagnosticsFromText(errMsg);
            for (const diag of parsed) {
              io.onDiagnostic?.(diag);
            }
            io.onWaitingForStdin?.(false);
            cleanup();
            resolveRun({ exitCode: 1 });
          };

          runWorker.onmessageerror = () => {
            if (stopped) {
              cleanup();
              resolveRun({ exitCode: 130, stopped: true });
              return;
            }
            io.onStderr('TypeScript runtime worker message error.\n');
            io.onWaitingForStdin?.(false);
            cleanup();
            resolveRun({ exitCode: 1 });
          };

          const execReq: TsRunExecuteRequest = {
            type: 'execute',
            runId,
            code: compiled.code,
            ...(io.stdinChannel ? { stdinBuffer: io.stdinChannel.buffer } : {}),
            ...(io.initialStdin !== undefined && !io.stdinChannel
              ? { initialStdin: io.initialStdin }
              : {}),
          };
          runWorker.postMessage(execReq);
        });

        resolveHandle(runOutcome);
      } catch (err) {
        if (stopped) {
          resolveHandle({ exitCode: 130, stopped: true });
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        io.onStderr(`${message}\n`);
        const diag: Diagnostic = {
          file: project.entry ?? '',
          line: 1,
          severity: 'error',
          message,
        };
        io.onDiagnostic?.(diag);
        resolveHandle({ exitCode: 1 });
      }
    })();

    return {
      result,
      stop,
    };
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
      for (const [id, pending] of this.pendingBuilds.entries()) {
        this.pendingBuilds.delete(id);
        pending.reject(new Error(reason));
      }
    };

    worker.onmessage = (event: MessageEvent<unknown>) => {
      const msg = event.data as TsBuildResponse | undefined;
      if (!msg || msg.type !== 'build-result') {
        return;
      }
      const pending = this.pendingBuilds.get(msg.id);
      if (!pending) {
        return;
      }
      this.pendingBuilds.delete(msg.id);
      pending.resolve(msg);
    };

    worker.onerror = (event) => {
      failAll(event?.message || 'TypeScript compiler worker failed.');
    };

    worker.onmessageerror = () => {
      failAll('TypeScript compiler worker message deserialization failed.');
    };

    this.buildWorker = worker;
    return worker;
  }

  private compileWithWorker(
    files: Record<string, string>,
    entry: string,
  ): Promise<TsBuildResponse> {
    const worker = this.getOrCreateBuildWorker();
    const id = this.nextBuildId++;
    const engineBaseUrl = this.deps.getEngineBaseUrl
      ? this.deps.getEngineBaseUrl()
      : getEngineBaseUrl(this.def);

    return new Promise<TsBuildResponse>((resolve, reject) => {
      this.pendingBuilds.set(id, { resolve, reject });
      const request: TsBuildRequest = {
        type: 'build',
        id,
        engineBaseUrl,
        files,
        entry,
      };
      worker.postMessage(request);
    });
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
