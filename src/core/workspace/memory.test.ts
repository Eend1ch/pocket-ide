import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryWorkspace } from './memory';
import { OpfsWorkspace, createWorkspace, supportsCreateWritable } from './opfs';
import { WorkspacePathError } from './path';
import type { WatchEvent } from './types';

describe('MemoryWorkspace', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('initializes projects and .cache directories idempotently', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    await ws.init();

    const rootEntries = await ws.list('');
    expect(rootEntries.map((e) => e.path)).toEqual(['.cache', 'projects']);
    expect(await ws.exists('')).toBe(true);
    expect(await ws.exists('projects')).toBe(true);
    expect(await ws.exists('.cache')).toBe(true);
    expect((await ws.stat('projects')).kind).toBe('dir');
  });

  it('writes, reads, stats, and lists text and binary files', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();

    await ws.write('projects/demo/src/main.py', 'print("hi")\n');
    const binary = new Uint8Array([0, 1, 2, 255]);
    await ws.write('projects/demo/assets/data.bin', binary);
    binary[0] = 99; // Mutating original array must not mutate stored file.

    expect(await ws.readText('projects/demo/src/main.py')).toBe('print("hi")\n');
    const readBack = await ws.read('projects/demo/assets/data.bin');
    expect(Array.from(readBack)).toEqual([0, 1, 2, 255]);
    readBack[1] = 88; // Mutating returned buffer must not mutate stored file.
    expect(Array.from(await ws.read('projects/demo/assets/data.bin'))).toEqual([
      0, 1, 2, 255,
    ]);

    const fileStat = await ws.stat('projects/demo/src/main.py');
    expect(fileStat.kind).toBe('file');
    expect(fileStat.size).toBe(12);
    expect(fileStat.mtimeMs).toBeGreaterThan(0);

    const dirEntries = await ws.list('projects/demo');
    expect(dirEntries.map((e) => [e.path, e.kind])).toEqual([
      ['projects/demo/assets', 'dir'],
      ['projects/demo/src', 'dir'],
    ]);
  });

  it('supports mkdir, move (files and directories), and remove', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();

    await ws.mkdir('projects/app/nested');
    await ws.write('projects/app/nested/a.ts', 'export const a = 1;');
    await ws.write('projects/app/b.ts', 'export const b = 2;');

    await ws.move('projects/app/b.ts', 'projects/app/nested/b-renamed.ts');
    expect(await ws.exists('projects/app/b.ts')).toBe(false);
    expect(await ws.readText('projects/app/nested/b-renamed.ts')).toBe(
      'export const b = 2;',
    );

    await ws.move('projects/app/nested', 'projects/app/src');
    expect(await ws.exists('projects/app/nested')).toBe(false);
    expect(await ws.readText('projects/app/src/a.ts')).toBe(
      'export const a = 1;',
    );
    expect(await ws.readText('projects/app/src/b-renamed.ts')).toBe(
      'export const b = 2;',
    );

    await expect(ws.remove('projects/app/src')).rejects.toThrow();
    await ws.remove('projects/app/src', { recursive: true });
    expect(await ws.exists('projects/app/src')).toBe(false);

    await ws.mkdir('projects/app/empty');
    await ws.remove('projects/app/empty');
    expect(await ws.exists('projects/app/empty')).toBe(false);
  });

  it('prevents invalid filesystem state transitions', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();

    await ws.write('projects/demo/file.txt', 'hello');
    await expect(ws.read('projects/demo')).rejects.toThrow();
    await expect(ws.list('projects/demo/file.txt')).rejects.toThrow();
    await expect(ws.write('projects/demo', 'x')).rejects.toThrow();
    await expect(ws.mkdir('projects/demo/file.txt')).rejects.toThrow();
    await expect(ws.write('projects/demo/file.txt/sub.txt', 'x')).rejects.toThrow();
    await expect(
      ws.move('projects/demo', 'projects/demo/sub'),
    ).rejects.toThrow();
    await expect(
      ws.move('projects/demo/file.txt', 'projects/demo'),
    ).rejects.toThrow();
  });

  it('emits WatchEvents and supports unsubscribe', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();

    const events: WatchEvent[] = [];
    const unsubscribe = ws.watch((event) => {
      events.push(event);
    });

    await ws.mkdir('projects/demo');
    await ws.write('projects/demo/main.py', 'print(1)');
    await ws.move('projects/demo/main.py', 'projects/demo/app.py');
    await ws.remove('projects/demo/app.py');

    unsubscribe();
    await ws.write('projects/demo/after.py', 'print(2)');

    expect(events).toEqual([
      { type: 'mkdir', path: 'projects/demo' },
      { type: 'write', path: 'projects/demo/main.py' },
      {
        type: 'move',
        path: 'projects/demo/main.py',
        targetPath: 'projects/demo/app.py',
      },
      { type: 'remove', path: 'projects/demo/app.py' },
    ]);
  });

  it('enforces normalizeWorkspacePath across every workspace operation', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();

    const unsafeVectors = [
      '..',
      'projects/a/../../b',
      '/etc/passwd',
      'a//b',
      './a',
      'a\\b',
      'a\0b',
      'projects/demo/',
      '%2e%2e/secret',
    ];

    for (const badPath of unsafeVectors) {
      await expect(ws.read(badPath)).rejects.toThrow(WorkspacePathError);
      await expect(ws.readText(badPath)).rejects.toThrow(WorkspacePathError);
      await expect(ws.write(badPath, 'x')).rejects.toThrow(WorkspacePathError);
      await expect(ws.mkdir(badPath)).rejects.toThrow(WorkspacePathError);
      await expect(ws.list(badPath)).rejects.toThrow(WorkspacePathError);
      await expect(ws.move(badPath, 'projects/ok')).rejects.toThrow(
        WorkspacePathError,
      );
      await expect(ws.move('projects', badPath)).rejects.toThrow(
        WorkspacePathError,
      );
      await expect(ws.remove(badPath)).rejects.toThrow(WorkspacePathError);
      await expect(ws.stat(badPath)).rejects.toThrow(WorkspacePathError);
      await expect(ws.exists(badPath)).rejects.toThrow(WorkspacePathError);
    }
  });

  it('createWorkspace falls back to MemoryWorkspace only when OPFS getDirectory is absent', async () => {
    vi.stubGlobal('navigator', {});
    const ws = await createWorkspace();
    expect(ws).toBeInstanceOf(MemoryWorkspace);
    expect(await ws.exists('projects')).toBe(true);
    expect(await ws.exists('.cache')).toBe(true);
  });

  it('OpfsWorkspace initializes workspace/projects/.cache and routes through worker when createWritable is absent', async () => {
    expect(supportsCreateWritable()).toBe(false);

    const createdDirs: string[] = [];
    const makeDirHandle = (name: string): FileSystemDirectoryHandle =>
      ({
        kind: 'directory',
        name,
        getDirectoryHandle: vi.fn(async (child: string) => {
          createdDirs.push(child);
          return makeDirHandle(child);
        }),
      }) as unknown as FileSystemDirectoryHandle;

    const persistMock = vi.fn(async () => true);
    vi.stubGlobal('navigator', {
      storage: {
        persist: persistMock,
        getDirectory: vi.fn(async () => makeDirHandle('opfs-root')),
      },
    });

    const workerStorage = new Map<string, Uint8Array>();
    class MockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      onmessageerror: ((event: MessageEvent) => void) | null = null;

      postMessage(msg: {
        id: number;
        op: 'read' | 'write';
        path: string;
        data?: Uint8Array;
      }) {
        queueMicrotask(() => {
          if (msg.op === 'write' && msg.data) {
            workerStorage.set(msg.path, new Uint8Array(msg.data));
            this.onmessage?.({
              data: { id: msg.id, ok: true },
            } as MessageEvent);
          } else if (msg.op === 'read') {
            const found = workerStorage.get(msg.path);
            if (!found) {
              this.onmessage?.({
                data: {
                  id: msg.id,
                  ok: false,
                  error: { name: 'NotFoundError', message: 'Not found' },
                },
              } as MessageEvent);
              return;
            }
            this.onmessage?.({
              data: { id: msg.id, ok: true, data: new Uint8Array(found) },
            } as MessageEvent);
          }
        });
      }

      terminate() {}
    }
    vi.stubGlobal('Worker', MockWorker);

    const ws = await createWorkspace();
    expect(ws).toBeInstanceOf(OpfsWorkspace);
    expect(persistMock).toHaveBeenCalledTimes(1);
    expect(createdDirs).toEqual(['workspace', 'projects', '.cache']);

    await ws.write('projects/demo/main.py', 'print("webkit-ok")');
    expect(await ws.readText('projects/demo/main.py')).toBe(
      'print("webkit-ok")',
    );
    (ws as OpfsWorkspace).dispose();
  });

  it('OpfsWorkspace switches to worker fallback if createWritable() throws at runtime', async () => {
    const mockProto = {
      createWritable: async () => {
        throw new Error('NotAllowedError');
      },
    };
    vi.stubGlobal('FileSystemFileHandle', { prototype: mockProto });
    expect(supportsCreateWritable()).toBe(true);

    const mockFileHandle = {
      kind: 'file',
      name: 'main.py',
      createWritable: mockProto.createWritable,
    };

    const makeDirHandle = (name: string): FileSystemDirectoryHandle =>
      ({
        kind: 'directory',
        name,
        getDirectoryHandle: vi.fn(async (child: string) => makeDirHandle(child)),
        getFileHandle: vi.fn(async () => mockFileHandle),
      }) as unknown as FileSystemDirectoryHandle;

    vi.stubGlobal('navigator', {
      storage: {
        persist: vi.fn(async () => true),
        getDirectory: vi.fn(async () => makeDirHandle('opfs-root')),
      },
    });

    const workerStorage = new Map<string, Uint8Array>();
    class MockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      onmessageerror: ((event: MessageEvent) => void) | null = null;

      postMessage(msg: {
        id: number;
        op: 'read' | 'write';
        path: string;
        data?: Uint8Array;
      }) {
        queueMicrotask(() => {
          if (msg.op === 'write' && msg.data) {
            workerStorage.set(msg.path, new Uint8Array(msg.data));
            this.onmessage?.({ data: { id: msg.id, ok: true } } as MessageEvent);
          } else if (msg.op === 'read') {
            const found = workerStorage.get(msg.path) ?? new Uint8Array(0);
            this.onmessage?.({
              data: { id: msg.id, ok: true, data: new Uint8Array(found) },
            } as MessageEvent);
          }
        });
      }

      terminate() {}
    }
    vi.stubGlobal('Worker', MockWorker);

    const ws = new OpfsWorkspace();
    await ws.init();
    await ws.write('projects/demo/main.py', 'print("fallback-ok")');
    expect(await ws.readText('projects/demo/main.py')).toBe(
      'print("fallback-ok")',
    );
    ws.dispose();
  });

  it('createWorkspace falls back gracefully when navigator.storage.getDirectory rejects', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn(async () => {
          const err = new Error('Private browsing OPFS disabled');
          err.name = 'UnknownError';
          throw err;
        }),
      },
    });
    const ws = await createWorkspace();
    expect(ws).toBeInstanceOf(MemoryWorkspace);
    expect(await ws.exists('projects')).toBe(true);
    expect(await ws.exists('.cache')).toBe(true);
  });
});
