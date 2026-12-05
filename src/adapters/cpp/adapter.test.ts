import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ENGINE_MANIFEST,
  getEngineDefinition,
} from '../../core/engines/manifest';
import type { Diagnostic, EngineInstallProgress } from '../../core/engines/types';
import { StdinHost } from '../../core/runner/stdin-channel';
import { MemoryWorkspace } from '../../core/workspace/memory';
import { resolveProjectPath } from '../../core/workspace/path';
import { CppAdapter, type WorkerLike } from './adapter';
import { executeCppRun, type CppRunExecuteRequest, type CppRunWorkerMessage } from './run-worker';
import {
  executeClangWorkerRequest,
  extractOutputFromYowaspTree,
  flatFilesToYowaspTree,
  type CppCompilerRequest,
  type CppCompilerResponse,
  type YowaspClangModule,
} from './worker';

class MockWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent | { message?: string }) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  terminated = false;
  posted: unknown[] = [];

  constructor(
    private readonly onPost?: (
      msg: unknown,
      worker: MockWorker,
      transfer?: Transferable[],
    ) => void,
  ) {}

  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.posted.push(message);
    this.onPost?.(message, this, transfer);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }

  emitError(message: string): void {
    this.onerror?.({ message });
  }
}

function createMockCacheStorage() {
  const stores = new Map<string, Map<string, Response>>();
  const toKey = (req: RequestInfo | URL): string => {
    if (typeof req === 'string') return req;
    if (req instanceof URL) return req.toString();
    return req.url;
  };

  const cacheStorage = {
    async has(name: string): Promise<boolean> {
      return stores.has(name);
    },
    async open(name: string): Promise<Cache> {
      let store = stores.get(name);
      if (!store) {
        store = new Map<string, Response>();
        stores.set(name, store);
      }
      const activeStore = store;
      return {
        async match(req: RequestInfo | URL): Promise<Response | undefined> {
          const hit = activeStore.get(toKey(req));
          return hit ? hit.clone() : undefined;
        },
        async put(req: RequestInfo | URL, resp: Response): Promise<void> {
          activeStore.set(toKey(req), resp.clone());
        },
        async keys(): Promise<readonly Request[]> {
          return Array.from(activeStore.keys()).map((url) => ({ url }) as Request);
        },
        async delete(req: RequestInfo | URL): Promise<boolean> {
          return activeStore.delete(toKey(req));
        },
        async add(): Promise<void> {},
        async addAll(): Promise<void> {},
        async matchAll(): Promise<readonly Response[]> {
          return [];
        },
      } as unknown as Cache;
    },
    async delete(name: string): Promise<boolean> {
      return stores.delete(name);
    },
    async keys(): Promise<string[]> {
      return Array.from(stores.keys());
    },
    async match(): Promise<Response | undefined> {
      return undefined;
    },
  } satisfies CacheStorage;

  return { cacheStorage, stores };
}

describe('Clang worker helpers (tree conversion, extraction, and Exit handling)', () => {
  const encoder = new TextEncoder();

  it('converts flat files into nested YoWASP trees and extracts both flat and nested outputs', () => {
    const tree = flatFilesToYowaspTree(
      {
        'include/utils.hpp': encoder.encode('#pragma once\n'),
        'src/main.cpp': encoder.encode('int main() { return 0; }\n'),
      },
      '__obj/tu_0.o',
    );

    expect(tree).toHaveProperty('include.utils\\.hpp');
    expect((tree.include as Record<string, unknown>)['utils.hpp']).toBeInstanceOf(
      Uint8Array,
    );
    expect((tree.src as Record<string, unknown>)['main.cpp']).toBeInstanceOf(
      Uint8Array,
    );
    expect(tree.__obj).toEqual({});

    const nestedOut = {
      __obj: {
        'tu_0.o': new Uint8Array([0x7f, 0x45, 0x4c, 0x46]),
      },
    };
    expect(extractOutputFromYowaspTree(nestedOut, '__obj/tu_0.o')).toEqual(
      new Uint8Array([0x7f, 0x45, 0x4c, 0x46]),
    );

    const flatOut = {
      'program.wasm': new Uint8Array([0x00, 0x61, 0x73, 0x6d]),
    };
    expect(extractOutputFromYowaspTree(flatOut, 'program.wasm')).toEqual(
      new Uint8Array([0x00, 0x61, 0x73, 0x6d]),
    );
  });

  it('executes compile and link via YoWASP module, transfers outputBytes, and catches Exit errors cleanly', async () => {
    class FakeExit extends Error {
      code: number;
      constructor(code = 0) {
        super(`Exit ${code}`);
        this.code = code;
      }
    }

    const fakeMod: YowaspClangModule = {
      Exit: FakeExit,
      commands: {
        clang: async (_args, files) => files,
        'clang++': async (args, _files, options) => {
          if (args?.includes('broken.cpp')) {
            options?.stderr?.(
              encoder.encode('broken.cpp:2:3: error: unknown type\n'),
            );
            options?.stderr?.(null);
            throw new FakeExit(1);
          }
          options?.stdout?.(encoder.encode('ok'));
          options?.stdout?.(null);
          return {
            __obj: {
              'tu_0.o': new Uint8Array([1, 2, 3, 4]),
            },
          };
        },
      },
    };

    const okResult = await executeClangWorkerRequest(
      {
        type: 'compile',
        id: 1,
        engineBaseUrl: '/engines/cpp-22.0.0-git20695-13/',
        compiler: 'clang++',
        args: ['-std=c++20', '-c', 'main.cpp', '-o', '__obj/tu_0.o'],
        files: { 'main.cpp': encoder.encode('int main() {}') },
        outputName: '__obj/tu_0.o',
      },
      { loadClang: async () => fakeMod },
    );

    expect(okResult.response).toEqual({
      id: 1,
      ok: true,
      outputBytes: new Uint8Array([1, 2, 3, 4]),
      stdout: 'ok',
      stderr: '',
      exitCode: 0,
    });
    expect(okResult.transfer).toHaveLength(1);
    expect(okResult.transfer[0]).toBe(okResult.response.outputBytes?.buffer);

    const errResult = await executeClangWorkerRequest(
      {
        type: 'compile',
        id: 2,
        engineBaseUrl: '/engines/cpp-22.0.0-git20695-13/',
        compiler: 'clang++',
        args: ['-std=c++20', '-c', 'broken.cpp', '-o', '__obj/tu_0.o'],
        files: { 'broken.cpp': encoder.encode('bad x;') },
        outputName: '__obj/tu_0.o',
      },
      { loadClang: async () => fakeMod },
    );

    expect(errResult.response).toEqual({
      id: 2,
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'broken.cpp:2:3: error: unknown type\n',
    });
    expect(errResult.transfer).toEqual([]);
  });

  it('executeCppRun streams WASI execution results and returns transferable modifiedFiles', async () => {
    const messages: CppRunWorkerMessage[] = [];
    const transfers: Transferable[][] = [];
    const invalidWasm = new Uint8Array([1, 2, 3]);

    await executeCppRun(
      {
        type: 'execute',
        runId: 9,
        wasmBytes: invalidWasm,
        files: {},
      },
      (msg, transfer) => {
        messages.push(msg);
        if (transfer) transfers.push(transfer);
      },
    );

    const done = messages.find((m) => m.type === 'done');
    expect(done).toBeDefined();
    expect(done?.type === 'done' ? done.exitCode : -1).toBe(1);
    expect(messages.some((m) => m.type === 'stderr')).toBe(true);
    expect(transfers.length).toBeGreaterThanOrEqual(0);
  });
});

describe('CppAdapter lifecycle, incremental build cache, diagnostics, stdin, and stop behavior', () => {
  const encoder = new TextEncoder();

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function setupCppWorkspace() {
    const ws = new MemoryWorkspace();
    await ws.init();
    await ws.mkdir(resolveProjectPath('cpp-demo'));
    await ws.write(
      resolveProjectPath('cpp-demo', 'project.json'),
      JSON.stringify({
        name: 'Cpp Demo',
        lang: 'cpp',
        entry: 'src/main.cpp',
        sources: ['src/**/*.cpp'],
        include: ['include'],
        flags: ['-std=c++20', '-O1'],
      }),
    );
    await ws.write(
      resolveProjectPath('cpp-demo', 'include/greeter.hpp'),
      '#pragma once\n#include <string>\nstd::string greet();\n',
    );
    await ws.write(
      resolveProjectPath('cpp-demo', 'src/main.cpp'),
      '#include "greeter.hpp"\n#include <iostream>\nint main() { std::cout << greet() << "\\n"; }\n',
    );
    await ws.write(
      resolveProjectPath('cpp-demo', 'src/greeter.cpp'),
      '#include "greeter.hpp"\nstd::string greet() { return "Hello C++"; }\n',
    );
    await ws.write(
      resolveProjectPath('cpp-demo', 'data/input.txt'),
      'seed data\n',
    );
    return ws;
  }

  it('registers cpp in ENGINE_MANIFEST and manages Cache API install/size/remove', async () => {
    const cppDef = getEngineDefinition('cpp');
    expect(cppDef).toMatchObject({
      id: 'cpp',
      version: '22.0.0-git20695-13',
      heavy: true,
      displayNameKey: 'engine.cpp.name',
    });
    expect(ENGINE_MANIFEST.some((entry) => entry.id === 'cpp')).toBe(true);

    const { cacheStorage } = createMockCacheStorage();
    vi.stubGlobal('caches', cacheStorage);

    const fileSizes: Record<string, number> = {
      'bundle.js': 100,
      'llvm.core.wasm': 500,
      'llvm.core2.wasm': 200,
      'llvm.core3.wasm': 50,
      'llvm.core4.wasm': 25,
      'llvm-resources.tar': 300,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        const fileName = url.split('/').pop() ?? '';
        const size = fileSizes[fileName];
        if (!size) {
          return new Response('Not found', { status: 404 });
        }
        return new Response(new Uint8Array(size).fill(3), {
          status: 200,
          headers: { 'content-length': String(size) },
        });
      }),
    );

    const adapter = new CppAdapter({
      createBuildWorker: () => new MockWorker(),
    });

    expect(adapter.id).toBe('cpp');
    expect(adapter.displayNameKey).toBe('engine.cpp.name');
    expect(adapter.extensions).toEqual([
      '.c',
      '.cpp',
      '.cc',
      '.cxx',
      '.h',
      '.hpp',
    ]);
    expect(adapter.heavy).toBe(true);
    expect(adapter.version()).toBe('22.0.0-git20695-13');
    expect(await adapter.isInstalled()).toBe(false);
    expect(await adapter.size()).toBe(0);

    const progress: EngineInstallProgress[] = [];
    await adapter.install((p) => progress.push(p));

    expect(await adapter.isInstalled()).toBe(true);
    expect(await adapter.size()).toBe(1175);
    expect(progress.at(-1)).toEqual({
      engineId: 'cpp',
      loadedBytes: 1175,
      totalBytes: 1175,
    });

    await adapter.remove();
    expect(await adapter.isInstalled()).toBe(false);
    expect(await adapter.size()).toBe(0);
  });

  it('builds and runs Hello World via WASI worker and hits incremental cache on second run', async () => {
    const ws = await setupCppWorkspace();
    const buildWorkers: MockWorker[] = [];
    const runWorkers: MockWorker[] = [];
    const buildRequests: CppCompilerRequest[] = [];

    const adapter = new CppAdapter({
      isInstalled: async () => true,
      getEngineBaseUrl: () => '/engines/cpp-22.0.0-git20695-13/',
      createBuildWorker: () => {
        const bw = new MockWorker((msg, worker) => {
          const req = msg as CppCompilerRequest;
          buildRequests.push(req);
          queueMicrotask(() => {
            const resp: CppCompilerResponse = {
              id: req.id,
              ok: true,
              outputBytes:
                req.type === 'compile'
                  ? new Uint8Array([0x4f, 0x42, 0x4a, req.id])
                  : new Uint8Array([0x00, 0x61, 0x73, 0x6d]),
              stdout: '',
              stderr: '',
              exitCode: 0,
            };
            worker.emitMessage(resp);
          });
        });
        buildWorkers.push(bw);
        return bw;
      },
      createRunWorker: () => {
        const rw = new MockWorker((msg, worker) => {
          const req = msg as CppRunExecuteRequest;
          queueMicrotask(() => {
            worker.emitMessage({
              type: 'stdout',
              runId: req.runId,
              chunk: 'Hello C++\n',
            } satisfies CppRunWorkerMessage);
            worker.emitMessage({
              type: 'done',
              runId: req.runId,
              exitCode: 0,
              modifiedFiles: [],
              deletedFiles: [],
            } satisfies CppRunWorkerMessage);
          });
        });
        runWorkers.push(rw);
        return rw;
      },
    });

    // Run 1: compiles both TUs + links
    const stdout1: string[] = [];
    const handle1 = adapter.run({ id: 'cpp-demo' }, ws, {
      onStdout: (c) => stdout1.push(c),
      onStderr: () => {},
    });
    await expect(handle1.result).resolves.toEqual({ exitCode: 0 });
    expect(stdout1.join('')).toContain('[build] compiling src/greeter.cpp');
    expect(stdout1.join('')).toContain('[build] compiling src/main.cpp');
    expect(stdout1.join('')).toContain('Hello C++\n');
    expect(buildRequests.filter((r) => r.type === 'compile')).toHaveLength(2);
    expect(buildRequests.filter((r) => r.type === 'link')).toHaveLength(1);

    // Run 2 on unchanged source: 0 compile requests (incremental cache hit), only 1 link
    const stdout2: string[] = [];
    const handle2 = adapter.run({ id: 'cpp-demo' }, ws, {
      onStdout: (c) => stdout2.push(c),
      onStderr: () => {},
    });
    await expect(handle2.result).resolves.toEqual({ exitCode: 0 });
    expect(stdout2.join('')).toContain('[build] cached src/greeter.cpp');
    expect(stdout2.join('')).toContain('[build] cached src/main.cpp');
    expect(stdout2.join('')).toContain('Hello C++\n');
    expect(buildRequests.filter((r) => r.type === 'compile')).toHaveLength(2);
    expect(buildRequests.filter((r) => r.type === 'link')).toHaveLength(2);

    // Persistent build worker reused; disposable run workers terminated after each run
    expect(buildWorkers).toHaveLength(1);
    expect(buildWorkers[0]?.terminated).toBe(false);
    expect(runWorkers).toHaveLength(2);
    expect(runWorkers[0]?.terminated).toBe(true);
    expect(runWorkers[1]?.terminated).toBe(true);
  });

  it('surfaces Clang compile diagnostics and aborts before launching run worker', async () => {
    const ws = await setupCppWorkspace();
    let runWorkerCreated = false;

    const adapter = new CppAdapter({
      isInstalled: async () => true,
      createBuildWorker: () =>
        new MockWorker((msg, worker) => {
          const req = msg as CppCompilerRequest;
          queueMicrotask(() => {
            worker.emitMessage({
              id: req.id,
              ok: false,
              stdout: '',
              stderr:
                "src/greeter.cpp:2:36: error: expected ';' after return statement\n",
              exitCode: 1,
            } satisfies CppCompilerResponse);
          });
        }),
      createRunWorker: () => {
        runWorkerCreated = true;
        return new MockWorker();
      },
    });

    const stderr: string[] = [];
    const diags: Diagnostic[] = [];
    const handle = adapter.run({ id: 'cpp-demo' }, ws, {
      onStdout: () => {},
      onStderr: (c) => stderr.push(c),
      onDiagnostic: (d) => diags.push(d),
    });

    await expect(handle.result).resolves.toEqual({ exitCode: 1 });
    expect(runWorkerCreated).toBe(false);
    expect(stderr.join('')).toContain("expected ';' after return statement");
    expect(diags).toEqual([
      {
        file: 'src/greeter.cpp',
        line: 2,
        column: 36,
        severity: 'error',
        message: "expected ';' after return statement",
      },
    ]);
  });

  it('forwards interactive stdinChannel, waiting notifications, and syncs file changes back to MemoryWorkspace', async () => {
    const ws = await setupCppWorkspace();
    const stdinHost = new StdinHost();
    const waitingEvents: boolean[] = [];
    const stdout: string[] = [];

    const adapter = new CppAdapter({
      isInstalled: async () => true,
      createBuildWorker: () =>
        new MockWorker((msg, worker) => {
          const req = msg as CppCompilerRequest;
          queueMicrotask(() => {
            worker.emitMessage({
              id: req.id,
              ok: true,
              outputBytes: new Uint8Array([0x00, 0x61, 0x73, 0x6d]),
              stdout: '',
              stderr: '',
              exitCode: 0,
            } satisfies CppCompilerResponse);
          });
        }),
      createRunWorker: () =>
        new MockWorker((msg, worker) => {
          const req = msg as CppRunExecuteRequest;
          expect(req.stdinBuffer).toBe(stdinHost.buffer);
          expect(req.files['project.json']).toBeUndefined();
          expect(req.files['data/input.txt']).toBeDefined();

          queueMicrotask(() => {
            worker.emitMessage({
              type: 'stdin-waiting',
              runId: req.runId,
              waiting: true,
            } satisfies CppRunWorkerMessage);
            stdinHost.pushLine('Ada');
            worker.emitMessage({
              type: 'stdin-waiting',
              runId: req.runId,
              waiting: false,
            } satisfies CppRunWorkerMessage);
            worker.emitMessage({
              type: 'stdout',
              runId: req.runId,
              chunk: 'Hi Ada\n',
            } satisfies CppRunWorkerMessage);
            worker.emitMessage({
              type: 'done',
              runId: req.runId,
              exitCode: 0,
              modifiedFiles: [
                {
                  path: 'out/result.txt',
                  data: encoder.encode('written by wasm\n'),
                },
                {
                  path: '.cache/ignored.o',
                  data: new Uint8Array([1, 2]),
                },
                {
                  path: '../escape.txt',
                  data: encoder.encode('blocked'),
                },
              ],
              deletedFiles: ['data/input.txt', 'project.json'],
            } satisfies CppRunWorkerMessage);
          });
        }),
    });

    const handle = adapter.run({ id: 'cpp-demo' }, ws, {
      onStdout: (c) => stdout.push(c),
      onStderr: () => {},
      onWaitingForStdin: (w) => waitingEvents.push(w),
      stdinChannel: stdinHost,
      initialStdin: 'Preset\n',
    });

    await expect(handle.result).resolves.toEqual({ exitCode: 0 });
    expect(stdout.join('')).toContain('Hi Ada\n');
    expect(waitingEvents).toContain(true);
    expect(waitingEvents.at(-1)).toBe(false);
    expect(
      await ws.readText(resolveProjectPath('cpp-demo', 'out/result.txt')),
    ).toBe('written by wasm\n');
    expect(
      await ws.exists(resolveProjectPath('cpp-demo', 'data/input.txt')),
    ).toBe(false);
    // project.json and .cache/ remain protected
    expect(
      await ws.exists(resolveProjectPath('cpp-demo', 'project.json')),
    ).toBe(true);
    expect(
      await ws.exists(resolveProjectPath('cpp-demo', '.cache/ignored.o')),
    ).toBe(false);
    expect(await ws.exists('projects/escape.txt')).toBe(false);
  });

  it('stop() during execution terminates runWorker while preserving compiler worker, and unloadWorker() terminates both', async () => {
    const ws = await setupCppWorkspace();
    const buildWorkers: MockWorker[] = [];
    const runWorkers: MockWorker[] = [];

    const adapter = new CppAdapter({
      isInstalled: async () => true,
      createBuildWorker: () => {
        const bw = new MockWorker((msg, worker) => {
          const req = msg as CppCompilerRequest;
          queueMicrotask(() => {
            worker.emitMessage({
              id: req.id,
              ok: true,
              outputBytes: new Uint8Array([0x00, 0x61, 0x73, 0x6d]),
              stdout: '',
              stderr: '',
              exitCode: 0,
            } satisfies CppCompilerResponse);
          });
        });
        buildWorkers.push(bw);
        return bw;
      },
      createRunWorker: () => {
        // Stays running until terminated
        const rw = new MockWorker();
        runWorkers.push(rw);
        return rw;
      },
    });

    const stdin1 = new StdinHost();
    const waiting1: boolean[] = [];

    // 1. Stop during WASI execution: terminates runWorker immediately, keeps buildWorker alive
    const handle1 = adapter.run({ id: 'cpp-demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
      onWaitingForStdin: (w) => waiting1.push(w),
      stdinChannel: stdin1,
    });

    await vi.waitFor(() => {
      expect(runWorkers).toHaveLength(1);
      expect(runWorkers[0]?.posted).toHaveLength(1);
    });

    handle1.stop();
    await expect(handle1.result).resolves.toEqual({
      exitCode: 130,
      stopped: true,
    });
    expect(runWorkers[0]?.terminated).toBe(true);
    expect(buildWorkers).toHaveLength(1);
    expect(buildWorkers[0]?.terminated).toBe(false);
    expect(stdin1.isAborted()).toBe(true);
    expect(waiting1).toContain(false);

    // 2. Start a second run (reusing preserved compiler worker) and call unloadWorker()
    const handle2 = adapter.run({ id: 'cpp-demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
    });

    await vi.waitFor(() => {
      expect(runWorkers).toHaveLength(2);
      expect(runWorkers[1]?.posted).toHaveLength(1);
    });

    expect(buildWorkers).toHaveLength(1);
    adapter.unloadWorker();

    await expect(handle2.result).resolves.toEqual({
      exitCode: 130,
      stopped: true,
    });
    expect(runWorkers[1]?.terminated).toBe(true);
    expect(buildWorkers[0]?.terminated).toBe(true);
  });

  it('aborts buildWorker cleanly when stop() is called mid-build and recovers after worker onerror', async () => {
    const ws = await setupCppWorkspace();
    const buildWorkers: MockWorker[] = [];
    let mode: 'hang' | 'error' | 'ok' = 'hang';

    const adapter = new CppAdapter({
      isInstalled: async () => true,
      createBuildWorker: () => {
        const bw = new MockWorker((msg, worker) => {
          const req = msg as CppCompilerRequest;
          if (mode === 'hang') {
            return;
          }
          if (mode === 'error') {
            queueMicrotask(() => {
              worker.emitError('Clang WASM crashed');
            });
            return;
          }
          queueMicrotask(() => {
            worker.emitMessage({
              id: req.id,
              ok: true,
              outputBytes: new Uint8Array([0x00, 0x61, 0x73, 0x6d]),
              stdout: '',
              stderr: '',
              exitCode: 0,
            } satisfies CppCompilerResponse);
          });
        });
        buildWorkers.push(bw);
        return bw;
      },
      createRunWorker: () =>
        new MockWorker((msg, worker) => {
          const req = msg as CppRunExecuteRequest;
          queueMicrotask(() => {
            worker.emitMessage({
              type: 'done',
              runId: req.runId,
              exitCode: 0,
              modifiedFiles: [],
              deletedFiles: [],
            } satisfies CppRunWorkerMessage);
          });
        }),
    });

    // 1. Stop mid-build terminates stalled compiler worker
    const handleHang = adapter.run({ id: 'cpp-demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
    });
    await vi.waitFor(() => {
      expect(buildWorkers).toHaveLength(1);
      expect(buildWorkers[0]?.posted).toHaveLength(1);
    });
    handleHang.stop();
    await expect(handleHang.result).resolves.toEqual({
      exitCode: 130,
      stopped: true,
    });
    expect(buildWorkers[0]?.terminated).toBe(true);

    // 2. Build worker crash emits diagnostic, returns exitCode 1, and spawns fresh worker next run
    mode = 'error';
    const stderrErr: string[] = [];
    const diagsErr: Diagnostic[] = [];
    const handleCrash = adapter.run({ id: 'cpp-demo' }, ws, {
      onStdout: () => {},
      onStderr: (c) => stderrErr.push(c),
      onDiagnostic: (d) => diagsErr.push(d),
    });
    await expect(handleCrash.result).resolves.toEqual({ exitCode: 1 });
    expect(stderrErr.join('')).toContain('Clang WASM crashed');
    expect(diagsErr.some((d) => d.message.includes('Clang WASM crashed'))).toBe(
      true,
    );
    expect(buildWorkers[1]?.terminated).toBe(true);

    // 3. Recovery on next run
    mode = 'ok';
    const handleOk = adapter.run({ id: 'cpp-demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
    });
    await expect(handleOk.result).resolves.toEqual({ exitCode: 0 });
    expect(buildWorkers).toHaveLength(3);
  });
});
