import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getEngineCacheSize,
  installEngineAssets,
  isEngineCached,
  listInstalledEngineCaches,
  removeEngineCache,
} from './cache';
import {
  ENGINE_MANIFEST,
  getEngineDefinition,
  getEngineUrl,
  type EngineDefinition,
} from './manifest';
import type { EngineInstallProgress } from './types';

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

function createStreamingResponse(
  chunks: Uint8Array[],
  headers: Record<string, string> = {},
): Response {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'content-length': String(total),
      ...headers,
    },
  });
}

describe('engine manifest and cache helpers', () => {
  const testDef: EngineDefinition = {
    id: 'typescript',
    version: '0.28.2',
    cacheName: 'engine-typescript-0.28.2',
    basePath: 'engines/typescript-0.28.2/',
    files: ['browser.min.js', 'esbuild.wasm'],
    estimatedBytes: 150,
    heavy: false,
  };

  beforeEach(() => {
    const { cacheStorage } = createMockCacheStorage();
    vi.stubGlobal('caches', cacheStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defines typescript engine in manifest and resolves BASE_URL paths', () => {
    const ts = getEngineDefinition('typescript');
    expect(ts).toBeDefined();
    expect(ENGINE_MANIFEST[0]?.id).toBe('typescript');
    expect(ts?.version).toBe('0.28.2');
    expect(ts?.cacheName).toBe('engine-typescript-0.28.2');
    expect(ts?.files).toEqual(['browser.min.js', 'esbuild.wasm']);
    expect(ts?.estimatedBytes).toBe(14_031_763);
    expect(ts?.heavy).toBe(false);

    expect(getEngineUrl(ts!, 'browser.min.js', '/')).toBe(
      '/engines/typescript-0.28.2/browser.min.js',
    );
    expect(getEngineUrl(ts!, 'esbuild.wasm', '/pocket-ide/')).toBe(
      '/pocket-ide/engines/typescript-0.28.2/esbuild.wasm',
    );
  });

  it('installs engine assets via streaming fetch, reports progress, and computes cache size', async () => {
    expect(await isEngineCached(testDef)).toBe(false);
    expect(await getEngineCacheSize(testDef)).toBe(0);

    const jsChunk1 = new Uint8Array(20).fill(1);
    const jsChunk2 = new Uint8Array(30).fill(2);
    const wasmChunk1 = new Uint8Array(40).fill(3);
    const wasmChunk2 = new Uint8Array(60).fill(4);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('browser.min.js')) {
        return createStreamingResponse([jsChunk1, jsChunk2]);
      }
      if (url.endsWith('esbuild.wasm')) {
        return createStreamingResponse([wasmChunk1, wasmChunk2]);
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const progressEvents: EngineInstallProgress[] = [];
    await installEngineAssets(testDef, (p) => progressEvents.push(p));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await isEngineCached(testDef)).toBe(true);
    expect(await getEngineCacheSize(testDef)).toBe(150);

    // Progress updates monotonically across chunks and finishes at 150 / 150
    expect(progressEvents.length).toBeGreaterThanOrEqual(5);
    expect(progressEvents[0]).toEqual({
      engineId: 'typescript',
      loadedBytes: 20,
      totalBytes: 150,
      currentFile: 'browser.min.js',
    });
    expect(progressEvents[progressEvents.length - 1]).toEqual({
      engineId: 'typescript',
      loadedBytes: 150,
      totalBytes: 150,
    });

    // Verify stored response bytes and inferred MIME types
    const cache = await caches.open(testDef.cacheName);
    const cachedWasm = await cache.match(getEngineUrl(testDef, 'esbuild.wasm'));
    expect(cachedWasm).toBeDefined();
    expect(cachedWasm?.headers.get('content-type')).toBe('application/wasm');
    expect((await cachedWasm?.arrayBuffer())?.byteLength).toBe(100);
  });

  it('lists only engine-* caches and cleans up on removeEngineCache', async () => {
    await caches.open('pocket-ide-shell-v1');
    await caches.open('engine-python-0.29.5');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('browser.min.js')) {
          return createStreamingResponse([new Uint8Array(10)]);
        }
        return createStreamingResponse([new Uint8Array(25)]);
      }),
    );

    await installEngineAssets(testDef);
    expect(await listInstalledEngineCaches()).toEqual([
      'engine-python-0.29.5',
      'engine-typescript-0.28.2',
    ]);

    expect(await removeEngineCache(testDef)).toBe(true);
    expect(await isEngineCached(testDef)).toBe(false);
    expect(await getEngineCacheSize(testDef)).toBe(0);
    expect(await listInstalledEngineCaches()).toEqual(['engine-python-0.29.5']);
  });

  it('rejects missing assets without marking engine as cached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('browser.min.js')) {
          return createStreamingResponse([new Uint8Array(12)]);
        }
        return new Response('Missing', { status: 404, statusText: 'Not Found' });
      }),
    );

    await expect(installEngineAssets(testDef)).rejects.toThrow(/404/);
    expect(await isEngineCached(testDef)).toBe(false);
  });
});
