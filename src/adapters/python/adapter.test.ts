import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ENGINE_MANIFEST,
  getEngineDefinition,
} from '../../core/engines/manifest';
import type { Diagnostic, EngineInstallProgress } from '../../core/engines/types';
import { StdinHost, StdinWorkerClient } from '../../core/runner/stdin-channel';
import { MemoryWorkspace } from '../../core/workspace/memory';
import { resolveProjectPath } from '../../core/workspace/path';
import { PythonAdapter, type WorkerLike } from './adapter';
import { normalizePythonPath, parsePythonTraceback } from './diagnostics';
import {
  diffProjectFiles,
  executePythonRun,
  syncProjectFiles,
  type EmscriptenFsLike,
  type PyRunRequest,
  type PyWorkerMessage,
  type PyodideInstanceLike,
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

function createMemoryEmscriptenFs(): EmscriptenFsLike {
  const dirs = new Set<string>(['/']);
  const files = new Map<string, Uint8Array>();

  const normalize = (p: string): string => {
    const cleaned = p.replace(/\/{2,}/g, '/');
    return cleaned.length > 1 && cleaned.endsWith('/')
      ? cleaned.slice(0, -1)
      : cleaned;
  };

  return {
    analyzePath(rawPath: string) {
      const p = normalize(rawPath);
      return { exists: dirs.has(p) || files.has(p) };
    },
    readdir(rawDir: string) {
      const dir = normalize(rawDir);
      if (!dirs.has(dir)) {
        throw new Error(`ENOTDIR: ${dir}`);
      }
      const prefix = dir === '/' ? '/' : `${dir}/`;
      const names = new Set<string>(['.', '..']);
      for (const d of dirs) {
        if (d !== dir && d.startsWith(prefix)) {
          const rest = d.slice(prefix.length);
          if (rest && !rest.includes('/')) {
            names.add(rest);
          }
        }
      }
      for (const f of files.keys()) {
        if (f.startsWith(prefix)) {
          const rest = f.slice(prefix.length);
          if (rest && !rest.includes('/')) {
            names.add(rest);
          }
        }
      }
      return Array.from(names);
    },
    lstat(rawPath: string) {
      const p = normalize(rawPath);
      if (dirs.has(p)) return { mode: 0o040755 };
      if (files.has(p)) return { mode: 0o100644 };
      throw new Error(`ENOENT: ${p}`);
    },
    isDir(mode: number) {
      return (mode & 0o170000) === 0o040000;
    },
    isFile(mode: number) {
      return (mode & 0o170000) === 0o100000;
    },
    mkdirTree(rawPath: string) {
      const p = normalize(rawPath);
      const parts = p.split('/').filter(Boolean);
      let curr = '';
      for (const seg of parts) {
        curr += `/${seg}`;
        dirs.add(curr);
      }
    },
    writeFile(rawPath: string, data: Uint8Array | string) {
      const p = normalize(rawPath);
      const parent = p.slice(0, p.lastIndexOf('/')) || '/';
      if (!dirs.has(parent)) {
        throw new Error(`ENOENT parent: ${parent}`);
      }
      const bytes =
        typeof data === 'string'
          ? new TextEncoder().encode(data)
          : new Uint8Array(data);
      files.set(p, bytes);
    },
    readFile(rawPath: string) {
      const p = normalize(rawPath);
      const data = files.get(p);
      if (!data) {
        throw new Error(`ENOENT: ${p}`);
      }
      return new Uint8Array(data);
    },
    unlink(rawPath: string) {
      const p = normalize(rawPath);
      if (!files.delete(p)) {
        throw new Error(`ENOENT: ${p}`);
      }
    },
    rmdir(rawPath: string) {
      const p = normalize(rawPath);
      if (!dirs.delete(p)) {
        throw new Error(`ENOENT: ${p}`);
      }
    },
    chdir() {},
  };
}

describe('Python path normalization and traceback diagnostics parser', () => {
  it('normalizes /project/ and ./ prefixes cleanly', () => {
    expect(normalizePythonPath('/project/main.py')).toBe('main.py');
    expect(normalizePythonPath('/project/utils/math.py')).toBe('utils/math.py');
    expect(normalizePythonPath('./helper.py')).toBe('helper.py');
    expect(normalizePythonPath('/project/./src/app.py')).toBe('src/app.py');
    expect(normalizePythonPath('/project//nested//mod.py')).toBe('nested/mod.py');
    expect(normalizePythonPath('"/project/src\\worker.py"')).toBe('src/worker.py');
    expect(normalizePythonPath('/project')).toBe('');
    expect(normalizePythonPath('/lib/python313.zip/json/decoder.py')).toBe(
      '/lib/python313.zip/json/decoder.py',
    );
  });

  it('parses runtime tracebacks across multiple /project/ files and skips stdlib/synthetic frames', () => {
    const traceback = [
      'Traceback (most recent call last):',
      '  File "<exec>", line 12, in _run_entry',
      '  File "/project/main.py", line 12, in <module>',
      '    result = helper.divide(10, 0)',
      '             ^^^^^^^^^^^^^^^^^^^^',
      '  File "/project/utils/helper.py", line 4, in divide',
      '    return a / b',
      '           ~~^~~',
      '  File "/lib/python313.zip/json/decoder.py", line 363, in raw_decode',
      '    raise JSONDecodeError("Expecting value", s, err.value)',
      'ZeroDivisionError: division by zero',
    ].join('\n');

    expect(parsePythonTraceback(traceback)).toEqual([
      {
        file: 'main.py',
        line: 12,
        severity: 'error',
        message: 'in <module>',
      },
      {
        file: 'utils/helper.py',
        line: 4,
        severity: 'error',
        message: 'ZeroDivisionError: division by zero',
      },
    ]);
  });

  it('parses SyntaxError, IndentationError, AssertionError, and chained exceptions', () => {
    const syntaxOut = [
      '  File "/project/helper.py", line 4',
      '    if True',
      '           ^',
      "SyntaxError: expected ':'",
    ].join('\n');

    expect(parsePythonTraceback(syntaxOut)).toEqual([
      {
        file: 'helper.py',
        line: 4,
        severity: 'error',
        message: "SyntaxError: expected ':'",
      },
    ]);

    const importedSyntaxAndChain = [
      'Traceback (most recent call last):',
      '  File "/project/main.py", line 2, in <module>',
      '    assert False',
      'AssertionError',
      '',
      'During handling of the above exception, another exception occurred:',
      '',
      'Traceback (most recent call last):',
      '  File "/project/main.py", line 5, in <module>',
      '    import helper',
      '  File "./helper.py", line 4',
      '    def broken(',
      '               ^',
      "SyntaxError: '(' was never closed",
    ].join('\n');

    expect(parsePythonTraceback(importedSyntaxAndChain)).toEqual([
      {
        file: 'main.py',
        line: 2,
        severity: 'error',
        message: 'AssertionError',
      },
      {
        file: 'main.py',
        line: 5,
        severity: 'error',
        message: 'in <module>',
      },
      {
        file: 'helper.py',
        line: 4,
        severity: 'error',
        message: "SyntaxError: '(' was never closed",
      },
    ]);

    expect(parsePythonTraceback('')).toEqual([]);
    expect(parsePythonTraceback('Plain informational log line\n')).toEqual([]);
  });
});

describe('Python engine manifest, cache lifecycle, and PythonAdapter execution', () => {
  const encoder = new TextEncoder();

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function setupPythonWorkspace() {
    const ws = new MemoryWorkspace();
    await ws.init();
    await ws.mkdir(resolveProjectPath('py-demo'));
    await ws.write(
      resolveProjectPath('py-demo', 'project.json'),
      JSON.stringify({ name: 'Py Demo', lang: 'python', entry: 'main.py' }),
    );
    await ws.write(
      resolveProjectPath('py-demo', 'main.py'),
      'import helper\nprint(helper.greet("PocketIDE"))\n',
    );
    await ws.write(
      resolveProjectPath('py-demo', 'helper.py'),
      'def greet(name: str) -> str:\n    return f"Hello, {name}!"\n',
    );
    await ws.write(resolveProjectPath('py-demo', 'data/input.csv'), 'a,b\n1,2\n');
    await ws.write(resolveProjectPath('py-demo', 'notes.txt'), 'keep me');
    return ws;
  }

  it('registers python 0.29.5 in ENGINE_MANIFEST and manages Cache API install/size/remove', async () => {
    const pyDef = getEngineDefinition('python');
    expect(pyDef).toEqual({
      id: 'python',
      version: '0.29.5',
      cacheName: 'engine-python-0.29.5',
      basePath: 'engines/python-0.29.5/',
      files: [
        'pyodide.mjs',
        'pyodide.asm.js',
        'pyodide.asm.wasm',
        'python_stdlib.zip',
        'pyodide-lock.json',
      ],
      estimatedBytes: 12_285_657,
      heavy: true,
      displayNameKey: 'engine.python.name',
    });
    expect(ENGINE_MANIFEST.some((entry) => entry.id === 'typescript')).toBe(true);

    const { cacheStorage } = createMockCacheStorage();
    vi.stubGlobal('caches', cacheStorage);

    const assetBytes: Record<string, number> = {
      'pyodide.mjs': 120,
      'pyodide.asm.js': 240,
      'pyodide.asm.wasm': 500,
      'python_stdlib.zip': 300,
      'pyodide-lock.json': 80,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        const fileName = url.split('/').pop() ?? '';
        const size = assetBytes[fileName];
        if (!size) {
          return new Response('Not found', { status: 404 });
        }
        return new Response(new Uint8Array(size).fill(7), {
          status: 200,
          headers: { 'content-length': String(size) },
        });
      }),
    );

    const worker = new MockWorker();
    const adapter = new PythonAdapter({
      createWorker: () => worker,
    });

    expect(adapter.id).toBe('python');
    expect(adapter.displayNameKey).toBe('engine.python.name');
    expect(adapter.extensions).toEqual(['.py']);
    expect(adapter.heavy).toBe(true);
    expect(adapter.version()).toBe('0.29.5');
    expect(await adapter.isInstalled()).toBe(false);
    expect(await adapter.size()).toBe(0);

    const progress: EngineInstallProgress[] = [];
    await adapter.install((p) => progress.push(p));

    expect(await adapter.isInstalled()).toBe(true);
    expect(await adapter.size()).toBe(1240);
    expect(progress.at(-1)).toEqual({
      engineId: 'python',
      loadedBytes: 1240,
      totalBytes: 1240,
    });

    await adapter.remove();
    expect(await adapter.isInstalled()).toBe(false);
    expect(await adapter.size()).toBe(0);
  });

  it('collects non-config project files, caches worker across Hello World runs, and evicts on unloadWorker()', async () => {
    const ws = await setupPythonWorkspace();
    const workers: MockWorker[] = [];

    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      getEngineBaseUrl: () => '/engines/python-0.29.5/',
      createWorker: () => {
        const w = new MockWorker((msg, target) => {
          const req = msg as PyRunRequest;
          queueMicrotask(() => {
            target.emitMessage({
              type: 'stdout',
              runId: req.runId,
              chunk: 'Hello, PocketIDE!\n',
            } satisfies PyWorkerMessage);
            target.emitMessage({
              type: 'done',
              runId: req.runId,
              exitCode: 0,
              modifiedFiles: [],
              deletedFiles: [],
            } satisfies PyWorkerMessage);
          });
        });
        workers.push(w);
        return w;
      },
    });

    const out1: string[] = [];
    const handle1 = adapter.run({ id: 'py-demo' }, ws, {
      onStdout: (c) => out1.push(c),
      onStderr: () => {},
    });
    await expect(handle1.result).resolves.toEqual({ exitCode: 0 });
    expect(out1.join('')).toBe('Hello, PocketIDE!\n');

    const sentReq = workers[0]?.posted[0] as PyRunRequest;
    expect(sentReq.type).toBe('run');
    expect(sentReq.engineBaseUrl).toBe('/engines/python-0.29.5/');
    expect(sentReq.entry).toBe('main.py');
    expect(Object.keys(sentReq.files).sort()).toEqual([
      'data/input.csv',
      'helper.py',
      'main.py',
      'notes.txt',
    ]);
    expect(sentReq.files['project.json']).toBeUndefined();

    // Second run reuses the exact same cached worker
    const out2: string[] = [];
    const handle2 = adapter.run({ id: 'py-demo' }, ws, {
      onStdout: (c) => out2.push(c),
      onStderr: () => {},
    });
    await expect(handle2.result).resolves.toEqual({ exitCode: 0 });
    expect(out2.join('')).toBe('Hello, PocketIDE!\n');
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(false);

    // Phase 5 eviction terminates the cached worker; next run spawns a new one
    adapter.unloadWorker();
    expect(workers[0]?.terminated).toBe(true);

    const handle3 = adapter.run({ id: 'py-demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
    });
    await expect(handle3.result).resolves.toEqual({ exitCode: 0 });
    expect(workers).toHaveLength(2);
  });

  it('supports synchronous stdin via SharedArrayBuffer with stdin-waiting signaling', async () => {
    const ws = await setupPythonWorkspace();
    const stdinHost = new StdinHost();
    const waitingEvents: boolean[] = [];
    const stdoutChunks: string[] = [];

    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      createWorker: () =>
        new MockWorker((msg, worker) => {
          const req = msg as PyRunRequest;
          expect(req.stdinBuffer).toBe(stdinHost.buffer);

          // Simulate Pyodide flushing input() prompt before blocking on StdinWorkerClient
          worker.emitMessage({
            type: 'stdout',
            runId: req.runId,
            chunk: 'Name: ',
          } satisfies PyWorkerMessage);

          const client = new StdinWorkerClient(req.stdinBuffer!, {
            onWaitingChange: (waiting) => {
              worker.emitMessage({
                type: 'stdin-waiting',
                runId: req.runId,
                waiting,
              } satisfies PyWorkerMessage);
            },
          });

          // Simulate worker waiting state transitions and receiving pushed line
          worker.emitMessage({
            type: 'stdin-waiting',
            runId: req.runId,
            waiting: true,
          } satisfies PyWorkerMessage);
          stdinHost.pushLine('Ada');
          const line = client.readLineSync();
          worker.emitMessage({
            type: 'stdin-waiting',
            runId: req.runId,
            waiting: false,
          } satisfies PyWorkerMessage);

          worker.emitMessage({
            type: 'stdout',
            runId: req.runId,
            chunk: `Hello ${line}\n`,
          } satisfies PyWorkerMessage);
          worker.emitMessage({
            type: 'done',
            runId: req.runId,
            exitCode: 0,
            modifiedFiles: [],
            deletedFiles: [],
          } satisfies PyWorkerMessage);
        }),
    });

    const handle = adapter.run({ id: 'py-demo' }, ws, {
      onStdout: (c) => stdoutChunks.push(c),
      onStderr: () => {},
      onWaitingForStdin: (w) => waitingEvents.push(w),
      stdinChannel: stdinHost,
    });

    await expect(handle.result).resolves.toEqual({ exitCode: 0 });
    expect(stdoutChunks.join('')).toBe('Name: Hello Ada\n');
    expect(waitingEvents).toContain(true);
    expect(waitingEvents.at(-1)).toBe(false);
  });

  it('persists modifiedFiles and deletedFiles back to MemoryWorkspace before resolving', async () => {
    const ws = await setupPythonWorkspace();

    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      createWorker: () =>
        new MockWorker((msg, worker) => {
          const req = msg as PyRunRequest;
          queueMicrotask(() => {
            worker.emitMessage({
              type: 'done',
              runId: req.runId,
              exitCode: 0,
              modifiedFiles: [
                {
                  path: 'output/report.txt',
                  data: encoder.encode('generated report\n'),
                },
                {
                  path: 'data/input.csv',
                  data: encoder.encode('a,b\n10,20\n'),
                },
                {
                  path: '../escape.txt',
                  data: encoder.encode('blocked'),
                },
              ],
              deletedFiles: ['notes.txt'],
            } satisfies PyWorkerMessage);
          });
        }),
    });

    const handle = adapter.run({ id: 'py-demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
    });

    await expect(handle.result).resolves.toEqual({ exitCode: 0 });
    expect(
      await ws.readText(resolveProjectPath('py-demo', 'output/report.txt')),
    ).toBe('generated report\n');
    expect(
      await ws.readText(resolveProjectPath('py-demo', 'data/input.csv')),
    ).toBe('a,b\n10,20\n');
    expect(await ws.exists(resolveProjectPath('py-demo', 'notes.txt'))).toBe(
      false,
    );
    expect(await ws.exists('projects/escape.txt')).toBe(false);
  });

  it('emits normalized Diagnostics from streamed stderr tracebacks', async () => {
    const ws = await setupPythonWorkspace();
    const diags: Diagnostic[] = [];
    const stderrChunks: string[] = [];

    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      createWorker: () =>
        new MockWorker((msg, worker) => {
          const req = msg as PyRunRequest;
          queueMicrotask(() => {
            worker.emitMessage({
              type: 'stderr',
              runId: req.runId,
              chunk: 'Traceback (most recent call last):\n',
            } satisfies PyWorkerMessage);
            worker.emitMessage({
              type: 'stderr',
              runId: req.runId,
              chunk: '  File "/project/main.py", line 2, in <module>\n    helper.fail()\n',
            } satisfies PyWorkerMessage);
            worker.emitMessage({
              type: 'stderr',
              runId: req.runId,
              chunk: '  File "/project/helper.py", line 9, in fail\n    raise ValueError("bad input")\n',
            } satisfies PyWorkerMessage);
            worker.emitMessage({
              type: 'stderr',
              runId: req.runId,
              chunk: 'ValueError: bad input\n',
            } satisfies PyWorkerMessage);
            worker.emitMessage({
              type: 'done',
              runId: req.runId,
              exitCode: 1,
              modifiedFiles: [],
              deletedFiles: [],
            } satisfies PyWorkerMessage);
          });
        }),
    });

    const handle = adapter.run({ id: 'py-demo' }, ws, {
      onStdout: () => {},
      onStderr: (c) => stderrChunks.push(c),
      onDiagnostic: (d) => diags.push(d),
    });

    await expect(handle.result).resolves.toEqual({ exitCode: 1 });
    expect(stderrChunks.join('')).toContain('ValueError: bad input');
    expect(diags).toEqual([
      {
        file: 'main.py',
        line: 2,
        severity: 'error',
        message: 'in <module>',
      },
      {
        file: 'helper.py',
        line: 9,
        severity: 'error',
        message: 'ValueError: bad input',
      },
    ]);
  });

  it('terminates worker immediately on stop(), clears cached worker, and aborts stdin', async () => {
    const ws = await setupPythonWorkspace();
    const workers: MockWorker[] = [];
    const stdinHost = new StdinHost();
    const waitingStates: boolean[] = [];

    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      createWorker: () => {
        const w = new MockWorker();
        workers.push(w);
        return w;
      },
    });

    const handle = adapter.run({ id: 'py-demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
      onWaitingForStdin: (w) => waitingStates.push(w),
      stdinChannel: stdinHost,
    });

    await vi.waitFor(() => {
      expect(workers).toHaveLength(1);
      expect(workers[0]?.posted).toHaveLength(1);
    });

    handle.stop();
    await expect(handle.result).resolves.toEqual({
      exitCode: 130,
      stopped: true,
    });
    expect(workers[0]?.terminated).toBe(true);
    expect(stdinHost.isAborted()).toBe(true);
    expect(waitingStates).toContain(false);

    // Subsequent run must spawn a fresh worker since stop() cleared cache
    const handle2 = adapter.run({ id: 'py-demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
    });
    await vi.waitFor(() => {
      expect(workers).toHaveLength(2);
    });
    handle2.stop();
    await expect(handle2.result).resolves.toEqual({
      exitCode: 130,
      stopped: true,
    });
  });

  it('handles stop() during install() without spawning worker and handles worker onerror cleanly', async () => {
    const ws = await setupPythonWorkspace();
    let releaseInstall!: () => void;
    let workerCount = 0;

    const adapterInstalling = new PythonAdapter({
      isInstalled: async () => false,
      install: () =>
        new Promise<void>((resolve) => {
          releaseInstall = resolve;
        }),
      createWorker: () => {
        workerCount += 1;
        return new MockWorker();
      },
    });

    const handlePending = adapterInstalling.run({ id: 'py-demo' }, ws, {
      onStdout: () => {},
      onStderr: () => {},
    });

    await vi.waitFor(() => {
      expect(typeof releaseInstall).toBe('function');
    });

    handlePending.stop();
    releaseInstall();
    await expect(handlePending.result).resolves.toEqual({
      exitCode: 130,
      stopped: true,
    });
    expect(workerCount).toBe(0);

    // Worker onerror terminates broken worker and clears cache
    const created: MockWorker[] = [];
    const adapterCrash = new PythonAdapter({
      isInstalled: async () => true,
      createWorker: () => {
        const w = new MockWorker((_msg, target) => {
          queueMicrotask(() => {
            target.emitError('WASM instantiation failed');
          });
        });
        created.push(w);
        return w;
      },
    });

    const stderrOut: string[] = [];
    const crashHandle = adapterCrash.run({ id: 'py-demo' }, ws, {
      onStdout: () => {},
      onStderr: (c) => stderrOut.push(c),
    });
    await expect(crashHandle.result).resolves.toEqual({ exitCode: 1 });
    expect(stderrOut.join('')).toContain('WASM instantiation failed');
    expect(created[0]?.terminated).toBe(true);
  });
});

describe('Python worker VFS sync/diff and real Pyodide 0.29.5 execution', () => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  it('syncProjectFiles cleans old /project contents and diffProjectFiles skips __pycache__ and .pyc', () => {
    const fs = createMemoryEmscriptenFs();
    fs.mkdirTree('/project/stale_dir');
    fs.writeFile('/project/stale_dir/old.txt', 'stale');

    const snapshot = syncProjectFiles(fs, {
      'main.py': encoder.encode('print("hi")\n'),
      './utils/mod.py': encoder.encode('X = 1\n'),
      'delete_me.txt': encoder.encode('bye'),
    });

    expect(fs.analyzePath('/project/stale_dir').exists).toBe(false);
    expect(decoder.decode(fs.readFile('/project/utils/mod.py'))).toBe('X = 1\n');

    // Simulate script execution: create __pycache__, create file, modify file, remove file
    fs.mkdirTree('/project/__pycache__');
    fs.writeFile('/project/__pycache__/mod.cpython-313.pyc', new Uint8Array([1, 2]));
    fs.writeFile('/project/nested.cpython-313.pyc', new Uint8Array([3, 4]));
    fs.mkdirTree('/project/out');
    fs.writeFile('/project/out/created.txt', 'created');
    fs.writeFile('/project/utils/mod.py', 'X = 2\n');
    fs.unlink('/project/delete_me.txt');

    const diff = diffProjectFiles(fs, snapshot);
    expect(diff.deletedFiles).toEqual(['delete_me.txt']);
    expect(
      diff.modifiedFiles
        .map((f) => [f.path, decoder.decode(f.data)])
        .sort(([a], [b]) => (a! < b! ? -1 : 1)),
    ).toEqual([
      ['out/created.txt', 'created'],
      ['utils/mod.py', 'X = 2\n'],
    ]);
  });

  it(
    'executes real Pyodide 0.29.5 across cached runs with module reload, stdin prompts, file I/O, syntax errors, and sys.exit',
    async () => {
      const pyodideUrl = new URL(
        '../../../node_modules/pyodide/',
        import.meta.url,
      );
      const pyodideDir = decodeURIComponent(pyodideUrl.pathname);
      const pyodideEntryHref = new URL('pyodide.mjs', pyodideUrl).href;
      const { loadPyodide } = await import(/* @vite-ignore */ pyodideEntryHref);
      const sharedPyodide = (await loadPyodide({
        indexURL: pyodideDir,
      })) as unknown as PyodideInstanceLike;

      const loadOnce = vi.fn(async () => sharedPyodide);

      // Run 1: import helper, prompt without newline before input(), write/modify/delete files, hit EOFError
      const messages1: PyWorkerMessage[] = [];
      await executePythonRun(
        {
          type: 'run',
          runId: 1,
          engineBaseUrl: pyodideDir,
          entry: 'main.py',
          initialStdin: 'Alice\n',
          files: {
            'main.py': encoder.encode(
              [
                'import os',
                'import helper',
                'name = input("Name: ")',
                'print(helper.format_msg(name))',
                'try:',
                '    input("Again: ")',
                'except EOFError:',
                '    print("EOF_CAUGHT")',
                'with open("data/out.txt", "w", encoding="utf-8") as f:',
                '    f.write("saved:" + name)',
                'os.remove("obsolete.txt")',
              ].join('\n'),
            ),
            'helper.py': encoder.encode(
              'def format_msg(n):\n    return f"v1:{n}"\n',
            ),
            'data/keep.txt': encoder.encode('keep'),
            'obsolete.txt': encoder.encode('remove me'),
          },
        },
        (msg) => messages1.push(msg),
        { loadPyodide: loadOnce },
      );

      const stdout1 = messages1
        .filter((m): m is Extract<PyWorkerMessage, { type: 'stdout' }> => m.type === 'stdout')
        .map((m) => m.chunk);
      expect(stdout1.join('')).toBe('Name: v1:Alice\nAgain: EOF_CAUGHT\n');
      expect(stdout1[0]).toBe('Name: ');

      const done1 = messages1.find(
        (m): m is Extract<PyWorkerMessage, { type: 'done' }> => m.type === 'done',
      );
      expect(done1?.exitCode).toBe(0);
      expect(done1?.deletedFiles).toEqual(['obsolete.txt']);
      expect(
        done1?.modifiedFiles.map((f) => [f.path, decoder.decode(f.data)]),
      ).toEqual([['data/out.txt', 'saved:Alice']]);

      // Run 2: edit helper.py (same Pyodide instance) and verify sys.modules reload + traceback diagnostics
      const messages2: PyWorkerMessage[] = [];
      await executePythonRun(
        {
          type: 'run',
          runId: 2,
          engineBaseUrl: pyodideDir,
          entry: 'main.py',
          files: {
            'main.py': encoder.encode(
              [
                'import helper',
                'print(helper.format_msg("Bob"))',
                'helper.boom()',
              ].join('\n'),
            ),
            'helper.py': encoder.encode(
              [
                'def format_msg(n):',
                '    return f"v2:{n}"',
                'def boom():',
                '    return 1 / 0',
              ].join('\n'),
            ),
          },
        },
        (msg) => messages2.push(msg),
        { loadPyodide: loadOnce },
      );

      const stdout2 = messages2
        .filter((m): m is Extract<PyWorkerMessage, { type: 'stdout' }> => m.type === 'stdout')
        .map((m) => m.chunk)
        .join('');
      const stderr2 = messages2
        .filter((m): m is Extract<PyWorkerMessage, { type: 'stderr' }> => m.type === 'stderr')
        .map((m) => m.chunk)
        .join('');
      const done2 = messages2.find(
        (m): m is Extract<PyWorkerMessage, { type: 'done' }> => m.type === 'done',
      );

      expect(stdout2).toBe('v2:Bob\n');
      expect(done2?.exitCode).toBe(1);
      expect(stderr2).toContain('ZeroDivisionError: division by zero');
      expect(parsePythonTraceback(stderr2)).toEqual([
        {
          file: 'main.py',
          line: 3,
          severity: 'error',
          message: 'in <module>',
        },
        {
          file: 'helper.py',
          line: 4,
          severity: 'error',
          message: 'ZeroDivisionError: division by zero',
        },
      ]);

      // Run 3: SyntaxError in imported module + sys.exit(2) exit code handling
      const messages3: PyWorkerMessage[] = [];
      await executePythonRun(
        {
          type: 'run',
          runId: 3,
          engineBaseUrl: pyodideDir,
          entry: 'main.py',
          files: {
            'main.py': encoder.encode('import broken\n'),
            'broken.py': encoder.encode('x = 1\nif True\n    print(x)\n'),
          },
        },
        (msg) => messages3.push(msg),
        { loadPyodide: loadOnce },
      );

      const stderr3 = messages3
        .filter((m): m is Extract<PyWorkerMessage, { type: 'stderr' }> => m.type === 'stderr')
        .map((m) => m.chunk)
        .join('');
      const done3 = messages3.find(
        (m): m is Extract<PyWorkerMessage, { type: 'done' }> => m.type === 'done',
      );
      expect(done3?.exitCode).toBe(1);
      expect(stderr3).not.toContain('<exec>');
      expect(parsePythonTraceback(stderr3)).toEqual([
        {
          file: 'main.py',
          line: 1,
          severity: 'error',
          message: 'in <module>',
        },
        {
          file: 'broken.py',
          line: 2,
          severity: 'error',
          message: "SyntaxError: expected ':'",
        },
      ]);

      const messages4: PyWorkerMessage[] = [];
      await executePythonRun(
        {
          type: 'run',
          runId: 4,
          engineBaseUrl: pyodideDir,
          entry: 'main.py',
          files: {
            'main.py': encoder.encode('import sys\nsys.exit(2)\n'),
          },
        },
        (msg) => messages4.push(msg),
        { loadPyodide: loadOnce },
      );
      const stderr4 = messages4
        .filter((m): m is Extract<PyWorkerMessage, { type: 'stderr' }> => m.type === 'stderr')
        .map((m) => m.chunk)
        .join('');
      const done4 = messages4.find(
        (m): m is Extract<PyWorkerMessage, { type: 'done' }> => m.type === 'done',
      );
      expect(stderr4).toBe('');
      expect(done4?.exitCode).toBe(2);
    },
    30_000,
  );
});
