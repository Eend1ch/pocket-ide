import { describe, expect, it, vi } from 'vitest';
import { StdinHost } from '../../core/runner/stdin-channel';
import { MemoryWorkspace } from '../../core/workspace/memory';
import { resolveProjectPath } from '../../core/workspace/path';
import {
  TypeScriptAdapter,
  getFileExtension,
  isTypeScriptExtension,
  normalizeExtension,
  type WorkerLike,
} from './adapter';
import {
  createNormalizedFileMap,
  esbuildMessagesToDiagnostics,
  inferEsbuildLoader,
  normalizeVirtualPath,
  resolveVirtualImport,
  type TsBuildRequest,
  type TsBuildResponse,
} from './worker';
import type { TsRunExecuteRequest, TsRunWorkerMessage } from './run-worker';
import type { Diagnostic } from '../../core/engines/types';

class MockWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent | { message?: string }) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  terminated = false;
  posted: unknown[] = [];

  constructor(private readonly onPost?: (msg: unknown, worker: MockWorker) => void) {}

  postMessage(message: unknown): void {
    this.posted.push(message);
    this.onPost?.(message, this);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }
}

describe('TypeScript extension normalization and virtual FS resolution', () => {
  it('normalizes file paths and TypeScript extensions', () => {
    expect(normalizeExtension('.ts')).toBe('.ts');
    expect(normalizeExtension('TSX')).toBe('.tsx');
    expect(normalizeExtension('src/components/Button.TSX')).toBe('.tsx');
    expect(getFileExtension('README')).toBe('');
    expect(getFileExtension('src/components/Button.TSX')).toBe('.tsx');
    expect(isTypeScriptExtension('main.ts')).toBe(true);
    expect(isTypeScriptExtension('App.TSX')).toBe(true);
    expect(isTypeScriptExtension('style.css')).toBe(false);

    expect(normalizeVirtualPath('./src\\main.ts')).toBe('src/main.ts');
    expect(normalizeVirtualPath('pocket-vfs:/src/greeter.ts')).toBe('src/greeter.ts');
    expect(inferEsbuildLoader('src/App.tsx')).toBe('tsx');
    expect(inferEsbuildLoader('data/config.json')).toBe('json');
    expect(inferEsbuildLoader('lib/helper.mjs')).toBe('js');
  });

  it('resolves relative .ts/.tsx/.js/.mjs/.json and index imports in virtual FS', () => {
    const fileMap = createNormalizedFileMap({
      'src/main.ts': 'export {}',
      'src/greeter.ts': 'export const greet = () => "hi";',
      'src/ui/Button.tsx': 'export const Button = () => null;',
      'src/utils/index.ts': 'export const x = 1;',
      'src/config.json': '{"ok":true}',
      'src/legacy.mjs': 'export const legacy = true;',
    });

    expect(resolveVirtualImport(fileMap, 'src/main.ts')).toEqual({
      path: 'src/main.ts',
    });
    expect(resolveVirtualImport(fileMap, './greeter', 'src/main.ts')).toEqual({
      path: 'src/greeter.ts',
    });
    expect(resolveVirtualImport(fileMap, './greeter.js', 'src/main.ts')).toEqual({
      path: 'src/greeter.ts',
    });
    expect(resolveVirtualImport(fileMap, './ui/Button', 'src/main.ts')).toEqual({
      path: 'src/ui/Button.tsx',
    });
    expect(resolveVirtualImport(fileMap, './utils', 'src/main.ts')).toEqual({
      path: 'src/utils/index.ts',
    });
    expect(resolveVirtualImport(fileMap, '../config.json', 'src/ui/Button.tsx')).toEqual({
      path: 'src/config.json',
    });
    expect(resolveVirtualImport(fileMap, './legacy', 'src/main.ts')).toEqual({
      path: 'src/legacy.mjs',
    });

    const escapeResult = resolveVirtualImport(fileMap, '../../../secret', 'src/main.ts');
    expect('error' in escapeResult).toBe(true);

    const externalResult = resolveVirtualImport(fileMap, 'lodash', 'src/main.ts');
    expect('error' in externalResult).toBe(true);
  });

  it('converts esbuild error and warning messages to 1-based Diagnostics', () => {
    const diags = esbuildMessagesToDiagnostics(
      [
        {
          text: 'Expected ";" but found "const"',
          location: {
            file: 'pocket-vfs:/src/main.ts',
            line: 12,
            column: 4,
          },
        },
        {
          text: 'General failure without location',
          location: null,
        },
      ],
      'error',
      'src/main.ts',
    );

    expect(diags).toEqual([
      {
        file: 'src/main.ts',
        line: 12,
        column: 5,
        severity: 'error',
        message: 'Expected ";" but found "const"',
      },
      {
        file: 'src/main.ts',
        line: 1,
        severity: 'error',
        message: 'General failure without location',
      },
    ]);
  });
});

describe('TypeScriptAdapter lifecycle, diagnostics, and stop behavior', () => {
  async function setupWorkspace() {
    const ws = new MemoryWorkspace();
    await ws.init();
    await ws.mkdir(resolveProjectPath('demo'));
    await ws.write(
      resolveProjectPath('demo', 'project.json'),
      JSON.stringify({ name: 'Demo', lang: 'typescript', entry: 'src/main.ts' }),
    );
    await ws.write(
      resolveProjectPath('demo', 'src/main.ts'),
      'import { msg } from "./msg"; console.log(msg);',
    );
    await ws.write(resolveProjectPath('demo', 'src/msg.ts'), 'export const msg = "ok";');
    return ws;
  }

  it('exposes metadata, caches build worker across runs, and streams stdout', async () => {
    const ws = await setupWorkspace();
    const buildWorkers: MockWorker[] = [];
    const runWorkers: MockWorker[] = [];

    const adapter = new TypeScriptAdapter({
      isInstalled: async () => true,
      createBuildWorker: () => {
        const bw = new MockWorker((msg, worker) => {
          const req = msg as TsBuildRequest;
          queueMicrotask(() => {
            const resp: TsBuildResponse = {
              type: 'build-result',
              id: req.id,
              ok: true,
              code: 'console.log("ok");',
              warnings: [],
              logs: [],
            };
            worker.emitMessage(resp);
          });
        });
        buildWorkers.push(bw);
        return bw;
      },
      createRunWorker: () => {
        const rw = new MockWorker((msg, worker) => {
          const req = msg as TsRunExecuteRequest;
          queueMicrotask(() => {
            const out: TsRunWorkerMessage = {
              type: 'stdout',
              runId: req.runId,
              chunk: 'ok\n',
            };
            const done: TsRunWorkerMessage = {
              type: 'done',
              runId: req.runId,
              exitCode: 0,
            };
            worker.emitMessage(out);
            worker.emitMessage(done);
          });
        });
        runWorkers.push(rw);
        return rw;
      },
    });

    expect(adapter.id).toBe('typescript');
    expect(adapter.displayNameKey).toBe('engine.typescript.name');
    expect(adapter.extensions).toEqual(['.ts', '.tsx']);
    expect(adapter.heavy).toBe(false);
    expect(adapter.version()).toBe('0.28.2');

    const stdout1: string[] = [];
    const handle1 = adapter.run({ id: 'demo' }, ws, {
      onStdout: (c) => stdout1.push(c),
      onStderr: () => {},
    });
    await expect(handle1.result).resolves.toEqual({ exitCode: 0 });
    expect(stdout1.join('')).toBe('ok\n');

    const stdout2: string[] = [];
    const handle2 = adapter.run({ id: 'demo' }, ws, {
      onStdout: (c) => stdout2.push(c),
      onStderr: () => {},
    });
    await expect(handle2.result).resolves.toEqual({ exitCode: 0 });
    // Build worker is cached across runs, while each execution gets an isolated run worker
    expect(buildWorkers).toHaveLength(1);
    expect(runWorkers).toHaveLength(2);
    expect(runWorkers[0]?.terminated).toBe(true);
    expect(runWorkers[1]?.terminated).toBe(true);
  });

  it('reports compile diagnostics and non-zero exit code without spawning run worker', async () => {
    const ws = await setupWorkspace();
    let runWorkerCreated = false;

    const adapter = new TypeScriptAdapter({
      isInstalled: async () => true,
      createBuildWorker: () =>
        new MockWorker((msg, worker) => {
          const req = msg as TsBuildRequest;
          queueMicrotask(() => {
            const resp: TsBuildResponse = {
              type: 'build-result',
              id: req.id,
              ok: false,
              diagnostics: [
                {
                  file: 'src/main.ts',
                  line: 1,
                  column: 10,
                  severity: 'error',
                  message: 'Syntax error',
                },
              ],
              warnings: [],
              stderr: 'ERROR: src/main.ts:1:10: Syntax error',
            };
            worker.emitMessage(resp);
          });
        }),
      createRunWorker: () => {
        runWorkerCreated = true;
        return new MockWorker();
      },
    });

    const stderr: string[] = [];
    const diags: Diagnostic[] = [];
    const handle = adapter.run({ id: 'demo' }, ws, {
      onStdout: () => {},
      onStderr: (c) => stderr.push(c),
      onDiagnostic: (d) => diags.push(d),
    });

    await expect(handle.result).resolves.toEqual({ exitCode: 1 });
    expect(runWorkerCreated).toBe(false);
    expect(stderr.join('')).toContain('ERROR: src/main.ts:1:10: Syntax error');
    expect(diags).toEqual([
      {
        file: 'src/main.ts',
        line: 1,
        column: 10,
        severity: 'error',
        message: 'Syntax error',
      },
    ]);

    const buildRes = await adapter.build({ id: 'demo' }, ws);
    expect(buildRes.ok).toBe(false);
    expect(buildRes.diagnostics).toHaveLength(1);
  });

  it('stops active run worker immediately, aborts stdin, and recreates build worker after mid-build stop', async () => {
    const ws = await setupWorkspace();
    const buildWorkers: MockWorker[] = [];
    const runWorkers: MockWorker[] = [];
    let holdBuild = false;

    const adapter = new TypeScriptAdapter({
      isInstalled: async () => true,
      createBuildWorker: () => {
        const bw = new MockWorker((msg, worker) => {
          if (holdBuild) {
            return;
          }
          const req = msg as TsBuildRequest;
          queueMicrotask(() => {
            worker.emitMessage({
              type: 'build-result',
              id: req.id,
              ok: true,
              code: 'while (true) {}',
              warnings: [],
              logs: [],
            } satisfies TsBuildResponse);
          });
        });
        buildWorkers.push(bw);
        return bw;
      },
      createRunWorker: () => {
        // Never sends 'done' to simulate infinite loop
        const rw = new MockWorker();
        runWorkers.push(rw);
        return rw;
      },
    });

    const stdinHost = new StdinHost();
    const waitingChanges: boolean[] = [];

    // 1. Stop during active execution
    const handle1 = adapter.run({ id: 'demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
      onWaitingForStdin: (w) => waitingChanges.push(w),
      stdinChannel: stdinHost,
    });

    await vi.waitFor(() => {
      expect(runWorkers).toHaveLength(1);
      expect(runWorkers[0]?.posted).toHaveLength(1);
    });

    handle1.stop();
    await expect(handle1.result).resolves.toEqual({ exitCode: 130, stopped: true });
    expect(runWorkers[0]?.terminated).toBe(true);
    expect(stdinHost.isAborted()).toBe(true);
    expect(waitingChanges).toContain(false);

    // 2. Stop mid-build unloads build worker, then subsequent build creates a fresh one
    holdBuild = true;
    const handle2 = adapter.run({ id: 'demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
    });
    await vi.waitFor(() => {
      expect(buildWorkers[0]?.posted.length).toBeGreaterThanOrEqual(2);
    });
    handle2.stop();
    await expect(handle2.result).resolves.toEqual({ exitCode: 130, stopped: true });
    expect(buildWorkers[0]?.terminated).toBe(true);

    holdBuild = false;
    const buildRes = await adapter.build({ id: 'demo' }, ws);
    expect(buildRes.ok).toBe(true);
    expect(buildWorkers).toHaveLength(2);

    const removeCacheSpy = vi.fn(async () => true);
    const removableAdapter = new TypeScriptAdapter({
      removeCache: removeCacheSpy,
    });
    await removableAdapter.remove();
    expect(removeCacheSpy).toHaveBeenCalledOnce();
  });
});
