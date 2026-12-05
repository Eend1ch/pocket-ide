import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CPP_BUILD_CACHE_ROOT,
  writeCachedObject,
} from '../../adapters/cpp/build-cache';
import { MetaStore } from '../meta/store';
import type { ProjectLang } from '../projects/types';
import { MemoryWorkspace } from '../workspace/memory';
import {
  clearAllEngineCaches,
  listEngineCachesForId,
  listInstalledEngineCaches,
  measureCacheSizeByName,
  parseEngineCacheNameInfo,
  removeStaleEngineCaches,
} from './cache';
import {
  EngineManager,
  type OfflineBundleProgress,
} from './manager';
import { getEngineUrl, type EngineDefinition } from './manifest';
import type { EngineInstallProgress, LanguageAdapter } from './types';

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

async function seedCacheEntry(
  cacheName: string,
  url: string,
  byteLength: number,
  options?: { omitContentLength?: boolean },
): Promise<void> {
  const cache = await caches.open(cacheName);
  const bytes = new Uint8Array(byteLength).fill(7);
  if (options?.omitContentLength) {
    await cache.put(url, new Response(bytes));
    return;
  }
  await cache.put(
    url,
    new Response(bytes, {
      status: 200,
      headers: { 'content-length': String(byteLength) },
    }),
  );
}

async function seedManifestEngineCache(
  def: EngineDefinition,
  bytesPerFile: number,
): Promise<void> {
  for (const file of def.files) {
    await seedCacheEntry(def.cacheName, getEngineUrl(def, file, '/'), bytesPerFile);
  }
}

interface MockAdapterControls {
  adapter: LanguageAdapter;
  isInstalledMock: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
  sizeMock: ReturnType<typeof vi.fn<() => Promise<number>>>;
  installMock: ReturnType<
    typeof vi.fn<(onProgress?: (progress: EngineInstallProgress) => void) => Promise<void>>
  >;
  removeMock: ReturnType<typeof vi.fn<() => Promise<void>>>;
  unloadWorkerMock: ReturnType<typeof vi.fn<() => Promise<void>>>;
}

function createMockAdapter(
  def: EngineDefinition,
  options?: {
    initiallyInstalled?: boolean;
    actualBytes?: number;
    chunkSizes?: number[];
    populateCacheOnInstall?: boolean;
  },
): MockAdapterControls {
  let installed = options?.initiallyInstalled ?? false;
  const actualBytes = options?.actualBytes ?? def.estimatedBytes;

  const isInstalledMock = vi.fn(async () => installed);
  const sizeMock = vi.fn(async () => (installed ? actualBytes : 0));
  const installMock = vi.fn(
    async (onProgress?: (progress: EngineInstallProgress) => void) => {
      const chunks =
        options?.chunkSizes ??
        [Math.floor(actualBytes / 2), actualBytes - Math.floor(actualBytes / 2)];
      let loaded = 0;
      for (const chunk of chunks) {
        loaded += chunk;
        onProgress?.({
          engineId: def.id,
          loadedBytes: loaded,
          totalBytes: Math.max(def.estimatedBytes, loaded),
          currentFile: def.files[0],
        });
      }
      onProgress?.({
        engineId: def.id,
        loadedBytes: loaded,
        totalBytes: loaded,
      });

      if (options?.populateCacheOnInstall !== false && def.files.length > 0) {
        const perFile = Math.floor(actualBytes / def.files.length);
        const remainder = actualBytes - perFile * def.files.length;
        for (let i = 0; i < def.files.length; i += 1) {
          const size = perFile + (i === def.files.length - 1 ? remainder : 0);
          await seedCacheEntry(
            def.cacheName,
            getEngineUrl(def, def.files[i]!, '/'),
            size,
          );
        }
      }

      installed = true;
    },
  );
  const removeMock = vi.fn(async () => {
    installed = false;
    await caches.delete(def.cacheName);
  });
  const unloadWorkerMock = vi.fn(async () => {});

  const adapter: LanguageAdapter = {
    id: def.id,
    displayNameKey: def.displayNameKey ?? 'engine.typescript.name',
    extensions: ['.txt'],
    heavy: def.heavy,
    version: () => def.version,
    size: sizeMock,
    isInstalled: isInstalledMock,
    install: installMock,
    remove: removeMock,
    unloadWorker: unloadWorkerMock,
    run: () => ({
      result: Promise.resolve({ exitCode: 0 }),
      stop: () => {},
    }),
  };

  return {
    adapter,
    isInstalledMock,
    sizeMock,
    installMock,
    removeMock,
    unloadWorkerMock,
  };
}

const TEST_MANIFEST: readonly EngineDefinition[] = [
  {
    id: 'typescript',
    version: '0.28.2',
    cacheName: 'engine-typescript-0.28.2',
    basePath: 'engines/typescript-0.28.2/',
    files: ['browser.min.js', 'esbuild.wasm'],
    estimatedBytes: 1000,
    heavy: false,
    displayNameKey: 'engine.typescript.name',
  },
  {
    id: 'python',
    version: '0.29.5',
    cacheName: 'engine-python-0.29.5',
    basePath: 'engines/python-0.29.5/',
    files: ['pyodide.mjs', 'pyodide.asm.wasm'],
    estimatedBytes: 2000,
    heavy: true,
    displayNameKey: 'engine.python.name',
  },
  {
    id: 'cpp',
    version: '22.0.0-git20695-13',
    cacheName: 'engine-cpp-22.0.0-git20695-13',
    basePath: 'engines/cpp-22.0.0-git20695-13/',
    files: ['bundle.js', 'llvm.core.wasm'],
    estimatedBytes: 4000,
    heavy: true,
    displayNameKey: 'engine.cpp.name',
  },
];

describe('engine cache multi-version helpers', () => {
  beforeEach(() => {
    const { cacheStorage } = createMockCacheStorage();
    vi.stubGlobal('caches', cacheStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses single- and multi-segment engine cache names cleanly', () => {
    expect(parseEngineCacheNameInfo('engine-cpp-22.0.0-git20695-13')).toEqual({
      id: 'cpp',
      version: '22.0.0-git20695-13',
    });
    expect(parseEngineCacheNameInfo('engine-python-0.29.5')).toEqual({
      id: 'python',
      version: '0.29.5',
    });
    expect(parseEngineCacheNameInfo('engine-typescript-0.28.2')).toEqual({
      id: 'typescript',
      version: '0.28.2',
    });
    expect(parseEngineCacheNameInfo('engine-custom-1.2.3-rc1')).toEqual({
      id: 'custom',
      version: '1.2.3-rc1',
    });
    expect(
      parseEngineCacheNameInfo('engine-multi-part-id-2.0.0', ['multi-part-id']),
    ).toEqual({
      id: 'multi-part-id',
      version: '2.0.0',
    });

    expect(parseEngineCacheNameInfo('pocket-ide-shell-v1')).toBeNull();
    expect(parseEngineCacheNameInfo('engine-')).toBeNull();
    expect(parseEngineCacheNameInfo('engine-cpp')).toBeNull();
    expect(parseEngineCacheNameInfo('engine-cpp-')).toBeNull();
    expect(parseEngineCacheNameInfo('engine--1.0.0')).toBeNull();
  });

  it('measures cache sizes via content-length first and falls back to arrayBuffer()', async () => {
    expect(await measureCacheSizeByName('engine-missing-1.0.0')).toBe(0);

    const cacheName = 'engine-python-0.29.5';
    await seedCacheEntry(cacheName, '/engines/python-0.29.5/a.wasm', 300);
    await seedCacheEntry(cacheName, '/engines/python-0.29.5/b.zip', 120, {
      omitContentLength: true,
    });

    const arrayBufferSpy = vi.spyOn(Response.prototype, 'arrayBuffer');
    try {
      expect(await measureCacheSizeByName(cacheName)).toBe(420);
      // Only the entry missing content-length should read arrayBuffer()
      expect(arrayBufferSpy).toHaveBeenCalledTimes(1);
    } finally {
      arrayBufferSpy.mockRestore();
    }
  });

  it('lists caches per engine ID, removes stale caches, and clears all engine caches', async () => {
    await seedCacheEntry('pocket-ide-shell-v1', '/index.html', 999);
    await seedCacheEntry('engine-python-0.27.0', '/engines/python-0.27.0/a.js', 100);
    await seedCacheEntry('engine-python-0.28.0', '/engines/python-0.28.0/a.js', 150);
    await seedCacheEntry('engine-python-0.29.5', '/engines/python-0.29.5/a.js', 250);
    await seedCacheEntry(
      'engine-cpp-22.0.0-git20695-13',
      '/engines/cpp/bundle.js',
      500,
    );

    const pyEntries = await listEngineCachesForId('python');
    expect(pyEntries).toEqual([
      {
        id: 'python',
        version: '0.27.0',
        cacheName: 'engine-python-0.27.0',
        sizeBytes: 100,
      },
      {
        id: 'python',
        version: '0.28.0',
        cacheName: 'engine-python-0.28.0',
        sizeBytes: 150,
      },
      {
        id: 'python',
        version: '0.29.5',
        cacheName: 'engine-python-0.29.5',
        sizeBytes: 250,
      },
    ]);

    const removedStale = await removeStaleEngineCaches(TEST_MANIFEST[1]!);
    expect(removedStale).toBe(2);
    expect(await listInstalledEngineCaches()).toEqual([
      'engine-cpp-22.0.0-git20695-13',
      'engine-python-0.29.5',
    ]);

    const removedAll = await clearAllEngineCaches();
    expect(removedAll).toBe(2);
    expect(await listInstalledEngineCaches()).toEqual([]);
    expect(await caches.has('pocket-ide-shell-v1')).toBe(true);
  });
});

describe('EngineManager', () => {
  let metaStore: MetaStore;
  let ws: MemoryWorkspace;
  let tsCtrl: MockAdapterControls;
  let pyCtrl: MockAdapterControls;
  let cppCtrl: MockAdapterControls;
  let webAdapter: LanguageAdapter;

  beforeEach(async () => {
    const { cacheStorage } = createMockCacheStorage();
    vi.stubGlobal('caches', cacheStorage);

    metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    ws = new MemoryWorkspace();
    await ws.init();

    tsCtrl = createMockAdapter(TEST_MANIFEST[0]!);
    pyCtrl = createMockAdapter(TEST_MANIFEST[1]!);
    cppCtrl = createMockAdapter(TEST_MANIFEST[2]!);
    webAdapter = {
      id: 'web',
      displayNameKey: 'engine.web.name',
      extensions: ['.html'],
      heavy: false,
      version: () => '1.0.0',
      size: async () => 0,
      isInstalled: async () => true,
      install: async () => {},
      remove: async () => {},
      run: () => ({
        result: Promise.resolve({ exitCode: 0 }),
        stop: () => {},
      }),
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createManager(
    estimateStorage?: () => Promise<{
      usage?: number;
      quota?: number;
      persisted?: boolean;
      supported?: boolean;
    }>,
  ): EngineManager {
    const adapters: Partial<Record<ProjectLang, LanguageAdapter>> = {
      web: webAdapter,
      typescript: tsCtrl.adapter,
      python: pyCtrl.adapter,
      cpp: cppCtrl.adapter,
    };
    return new EngineManager({
      adapters,
      metaStore,
      manifest: TEST_MANIFEST,
      estimateStorage,
    });
  }

  it('detects not_installed, installed, and update_available states and cleans stale caches on update', async () => {
    const manager = createManager();

    // Initially all engines are not_installed
    let infos = await manager.getEngineInfos();
    expect(infos).toEqual([
      {
        id: 'typescript',
        displayNameKey: 'engine.typescript.name',
        version: '0.28.2',
        installedVersion: null,
        status: 'not_installed',
        sizeBytes: 0,
        estimatedBytes: 1000,
        heavy: false,
        activeWorker: false,
      },
      {
        id: 'python',
        displayNameKey: 'engine.python.name',
        version: '0.29.5',
        installedVersion: null,
        status: 'not_installed',
        sizeBytes: 0,
        estimatedBytes: 2000,
        heavy: true,
        activeWorker: false,
      },
      {
        id: 'cpp',
        displayNameKey: 'engine.cpp.name',
        version: '22.0.0-git20695-13',
        installedVersion: null,
        status: 'not_installed',
        sizeBytes: 0,
        estimatedBytes: 4000,
        heavy: true,
        activeWorker: false,
      },
    ]);

    // Seed stale caches for python and an orphaned metaStore record for cpp (not in cache)
    await seedCacheEntry(
      'engine-python-0.27.0',
      '/engines/python-0.27.0/pyodide.asm.wasm',
      650,
    );
    await seedCacheEntry(
      'engine-python-0.28.0',
      '/engines/python-0.28.0/pyodide.asm.wasm',
      350,
    );
    await metaStore.putEngineMeta({
      id: 'python',
      version: '0.27.0',
      installedAt: 1000,
      sizeBytes: 650,
    });
    await metaStore.putEngineMeta({
      id: 'cpp',
      version: '20.0.0',
      installedAt: 1000,
      sizeBytes: 999,
    });

    // Install typescript cleanly via adapter (mocked without populating cache to verify adapter.size fallback too)
    const tsNoCacheCtrl = createMockAdapter(TEST_MANIFEST[0]!, {
      initiallyInstalled: true,
      actualBytes: 900,
    });
    const managerWithTs = new EngineManager({
      adapters: {
        typescript: tsNoCacheCtrl.adapter,
        python: pyCtrl.adapter,
        cpp: cppCtrl.adapter,
      },
      metaStore,
      manifest: TEST_MANIFEST,
    });

    infos = await managerWithTs.getEngineInfos();
    const tsInfo = infos.find((e) => e.id === 'typescript');
    const pyInfo = infos.find((e) => e.id === 'python');
    const cppInfo = infos.find((e) => e.id === 'cpp');

    expect(tsInfo).toMatchObject({
      status: 'installed',
      installedVersion: '0.28.2',
      sizeBytes: 900,
    });
    expect(pyInfo).toMatchObject({
      status: 'update_available',
      installedVersion: '0.27.0',
      sizeBytes: 1000,
    });
    // cpp has a metaStore record but no cache entry -> still not_installed
    expect(cppInfo).toMatchObject({
      status: 'not_installed',
      installedVersion: null,
      sizeBytes: 0,
    });

    // Updating python installs current version, removes stale caches, and updates metaStore
    await managerWithTs.installEngine('python');
    expect(pyCtrl.installMock).toHaveBeenCalledTimes(1);
    expect(await caches.has('engine-python-0.27.0')).toBe(false);
    expect(await caches.has('engine-python-0.28.0')).toBe(false);
    expect(await caches.has('engine-python-0.29.5')).toBe(true);

    const metaAfter = await metaStore.listEngineMeta();
    expect(metaAfter.find((m) => m.id === 'python')).toMatchObject({
      id: 'python',
      version: '0.29.5',
      sizeBytes: 2000,
    });

    infos = await managerWithTs.getEngineInfos();
    expect(infos.find((e) => e.id === 'python')).toMatchObject({
      status: 'installed',
      installedVersion: '0.29.5',
      sizeBytes: 2000,
    });
  });

  it('enforces single-heavy-engine eviction between python and cpp while ignoring lightweight engines', async () => {
    const manager = createManager();

    expect(manager.getActiveHeavyEngineId()).toBeNull();

    // Activate python
    await manager.prepareAdapterForRun('python');
    expect(manager.getActiveHeavyEngineId()).toBe('python');
    expect(pyCtrl.unloadWorkerMock).not.toHaveBeenCalled();
    expect(cppCtrl.unloadWorkerMock).not.toHaveBeenCalled();

    let infos = await manager.getEngineInfos();
    expect(infos.find((e) => e.id === 'python')?.activeWorker).toBe(true);
    expect(infos.find((e) => e.id === 'cpp')?.activeWorker).toBe(false);

    // Lightweight engines (typescript, web) do NOT trigger eviction
    await manager.prepareAdapterForRun('typescript');
    await manager.prepareAdapterForRun('web');
    expect(manager.getActiveHeavyEngineId()).toBe('python');
    expect(pyCtrl.unloadWorkerMock).not.toHaveBeenCalled();
    expect(tsCtrl.unloadWorkerMock).not.toHaveBeenCalled();

    // Running python again does not unload python
    await manager.prepareAdapterForRun('python');
    expect(pyCtrl.unloadWorkerMock).not.toHaveBeenCalled();

    // Switching python -> cpp evicts python
    await manager.prepareAdapterForRun('cpp');
    expect(pyCtrl.unloadWorkerMock).toHaveBeenCalledTimes(1);
    expect(cppCtrl.unloadWorkerMock).not.toHaveBeenCalled();
    expect(manager.getActiveHeavyEngineId()).toBe('cpp');

    infos = await manager.getEngineInfos();
    expect(infos.find((e) => e.id === 'python')?.activeWorker).toBe(false);
    expect(infos.find((e) => e.id === 'cpp')?.activeWorker).toBe(true);

    // Switching cpp -> python evicts cpp
    await manager.prepareAdapterForRun('python');
    expect(cppCtrl.unloadWorkerMock).toHaveBeenCalledTimes(1);
    expect(manager.getActiveHeavyEngineId()).toBe('python');

    // Explicit unloadHeavyEngine for lightweight engine is a no-op
    await manager.unloadHeavyEngine('typescript');
    expect(tsCtrl.unloadWorkerMock).not.toHaveBeenCalled();
    expect(manager.getActiveHeavyEngineId()).toBe('python');

    // Explicit unloadHeavyEngine() clears active heavy engine
    await manager.unloadHeavyEngine();
    expect(pyCtrl.unloadWorkerMock).toHaveBeenCalledTimes(2);
    expect(manager.getActiveHeavyEngineId()).toBeNull();
  });

  it('installs offline bundles sequentially with monotonic aggregate progress', async () => {
    const installOrder: string[] = [];
    const tsBundleCtrl = createMockAdapter(TEST_MANIFEST[0]!, {
      actualBytes: 600,
      chunkSizes: [250, 350],
    });
    const pyBundleCtrl = createMockAdapter(TEST_MANIFEST[1]!, {
      actualBytes: 2500,
      chunkSizes: [1000, 1500],
    });
    const cppBundleCtrl = createMockAdapter(TEST_MANIFEST[2]!, {
      actualBytes: 3000,
      chunkSizes: [1500, 1500],
    });

    for (const ctrl of [tsBundleCtrl, pyBundleCtrl, cppBundleCtrl]) {
      const orig = ctrl.adapter.install;
      ctrl.adapter.install = async (onProgress) => {
        installOrder.push(ctrl.adapter.id);
        return orig(onProgress);
      };
    }

    const manager = new EngineManager({
      adapters: {
        typescript: tsBundleCtrl.adapter,
        python: pyBundleCtrl.adapter,
        cpp: cppBundleCtrl.adapter,
      },
      metaStore,
      manifest: TEST_MANIFEST,
    });

    const events: OfflineBundleProgress[] = [];
    await manager.installOfflineBundle(
      ['typescript', 'python', 'cpp'],
      (progress) => {
        events.push({ ...progress });
      },
    );

    expect(installOrder).toEqual(['typescript', 'python', 'cpp']);
    expect(events.length).toBeGreaterThanOrEqual(7);

    // Monotonic completedCount & loadedBytes across all progress events
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      expect(ev.totalCount).toBe(3);
      expect(ev.loadedBytes).toBeLessThanOrEqual(ev.totalBytes);
      if (i > 0) {
        const prev = events[i - 1]!;
        expect(ev.completedCount).toBeGreaterThanOrEqual(prev.completedCount);
        expect(ev.loadedBytes).toBeGreaterThanOrEqual(prev.loadedBytes);
      }
    }

    const last = events[events.length - 1]!;
    expect(last).toEqual({
      completedCount: 3,
      totalCount: 3,
      currentEngineId: 'cpp',
      loadedBytes: 6100,
      totalBytes: 6100,
    });

    const meta = await metaStore.listEngineMeta();
    expect(meta.map((m) => m.id)).toEqual(['cpp', 'python', 'typescript']);
  });

  it('computes storage summary across engines, build cache, projects, and storage estimate', async () => {
    await seedManifestEngineCache(TEST_MANIFEST[0]!, 300); // 600 bytes
    await seedManifestEngineCache(TEST_MANIFEST[1]!, 700); // 1400 bytes
    await seedCacheEntry('pocket-ide-shell-v1', '/app.js', 5000); // excluded from enginesBytes

    await writeCachedObject(ws, 'proj-a', 'hash1', new Uint8Array(450));
    await writeCachedObject(ws, 'proj-a', 'hash2', new Uint8Array(250));
    await ws.write('projects/proj-a/main.cpp', new Uint8Array(120));
    await ws.write('projects/proj-b/app.py', new Uint8Array(380));

    // Case 1: estimateUsage larger than tracked breakdown
    const manager1 = createManager(async () => ({
      usage: 5000,
      quota: 100_000,
      persisted: true,
      supported: true,
    }));

    const summary1 = await manager1.getStorageSummary(ws);
    expect(summary1).toEqual({
      usageBytes: 5000,
      quotaBytes: 100_000,
      enginesBytes: 2000,
      buildCacheBytes: 700,
      projectsBytes: 500,
      persisted: true,
      estimateSupported: true,
    });

    // Case 2: estimateUsage smaller than tracked breakdown -> clamped via Math.max
    const manager2 = createManager(async () => ({
      usage: 100,
      quota: 50_000,
      persisted: false,
      supported: true,
    }));

    const summary2 = await manager2.getStorageSummary(ws);
    expect(summary2).toEqual({
      usageBytes: 3200,
      quotaBytes: 50_000,
      enginesBytes: 2000,
      buildCacheBytes: 700,
      projectsBytes: 500,
      persisted: false,
      estimateSupported: true,
    });

    // Case 3: navigator.storage fallback with null workspace
    vi.stubGlobal('navigator', {
      storage: {
        estimate: async () => ({ usage: 2500, quota: 80_000 }),
        persisted: async () => true,
      },
    });
    const manager3 = createManager();
    const summary3 = await manager3.getStorageSummary(null);
    expect(summary3).toEqual({
      usageBytes: 2500,
      quotaBytes: 80_000,
      enginesBytes: 2000,
      buildCacheBytes: 0,
      projectsBytes: 0,
      persisted: true,
      estimateSupported: true,
    });
  });

  it('supports all 4 storage cleanup tiers cleanly', async () => {
    const manager = createManager(async () => ({
      usage: 0,
      quota: 100_000,
      persisted: false,
      supported: true,
    }));

    await manager.installEngine('typescript');
    await manager.installEngine('python');
    await manager.installEngine('cpp');
    // Also add a stale python cache to ensure removeEngine removes ALL engine-python-* caches
    await seedCacheEntry(
      'engine-python-0.27.0',
      '/engines/python-0.27.0/old.wasm',
      333,
    );
    await seedCacheEntry('pocket-ide-shell-v1', '/index.html', 999);

    await writeCachedObject(ws, 'p1', 'obj1', new Uint8Array(400));
    await ws.write('projects/p1/main.py', new Uint8Array(250));
    await metaStore.putProject({
      id: 'p1',
      name: 'P1',
      lang: 'python',
      createdAt: 1,
      updatedAt: 1,
      lastOpenedAt: 1,
    });
    await metaStore.saveSettings({ theme: 'dark' });

    await manager.prepareAdapterForRun('python');
    expect(manager.getActiveHeavyEngineId()).toBe('python');

    // Tier 1: removeEngine('python')
    await manager.removeEngine('python');
    expect(pyCtrl.unloadWorkerMock).toHaveBeenCalledTimes(1);
    expect(pyCtrl.removeMock).toHaveBeenCalledTimes(1);
    expect(manager.getActiveHeavyEngineId()).toBeNull();
    expect(await listEngineCachesForId('python')).toEqual([]);
    expect((await metaStore.listEngineMeta()).map((e) => e.id)).toEqual([
      'cpp',
      'typescript',
    ]);
    expect(await ws.exists(`${CPP_BUILD_CACHE_ROOT}/p1/obj1.o`)).toBe(true);
    expect(await ws.exists('projects/p1/main.py')).toBe(true);

    // Tier 2: clearBuildCache(ws)
    await manager.clearBuildCache(ws);
    expect(await ws.exists(CPP_BUILD_CACHE_ROOT)).toBe(false);
    expect((await manager.getStorageSummary(ws)).buildCacheBytes).toBe(0);
    expect(await ws.exists('projects/p1/main.py')).toBe(true);
    expect((await manager.getStorageSummary(ws)).enginesBytes).toBe(5000);

    // Tier 3: removeAllEngines()
    await manager.prepareAdapterForRun('cpp');
    expect(manager.getActiveHeavyEngineId()).toBe('cpp');

    await manager.removeAllEngines();
    expect(cppCtrl.unloadWorkerMock).toHaveBeenCalledTimes(1);
    expect(manager.getActiveHeavyEngineId()).toBeNull();
    expect(await listInstalledEngineCaches()).toEqual([]);
    expect(await metaStore.listEngineMeta()).toEqual([]);
    expect(await caches.has('pocket-ide-shell-v1')).toBe(true);
    expect(await ws.exists('projects/p1/main.py')).toBe(true);
    expect((await metaStore.listProjects()).length).toBe(1);
    expect((await metaStore.getSettings()).theme).toBe('dark');

    // Tier 4: deleteEverything(ws)
    await manager.installEngine('typescript');
    await writeCachedObject(ws, 'p1', 'obj2', new Uint8Array(150));
    await ws.write('extra-top-file.txt', 'hello');

    await manager.deleteEverything(ws);
    expect(await listInstalledEngineCaches()).toEqual([]);
    expect(await ws.list('')).toEqual([]);
    expect(await metaStore.listProjects()).toEqual([]);
    expect(await metaStore.listEngineMeta()).toEqual([]);
    expect((await metaStore.getSettings()).theme).toBe('system');

    const finalSummary = await manager.getStorageSummary(ws);
    expect(finalSummary.enginesBytes).toBe(0);
    expect(finalSummary.buildCacheBytes).toBe(0);
    expect(finalSummary.projectsBytes).toBe(0);
    expect(finalSummary.usageBytes).toBe(0);
  });

  it('installs via installEngineAssets when adapter is absent and handles bundle edge cases', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        const size = url.endsWith('.wasm') ? 700 : 300;
        const body = new Uint8Array(size).fill(3);
        return new Response(body, {
          status: 200,
          headers: { 'content-length': String(size) },
        });
      }),
    );

    const manager = new EngineManager({
      adapters: {},
      metaStore,
      manifest: TEST_MANIFEST,
    });

    const events: OfflineBundleProgress[] = [];
    await manager.installOfflineBundle([], (p) => events.push(p));
    expect(events).toEqual([]);

    await expect(
      manager.installOfflineBundle(['unknown-engine']),
    ).rejects.toThrow(/Unknown engine/);

    await manager.installEngine('typescript');
    const infos = await manager.getEngineInfos();
    expect(infos.find((e) => e.id === 'typescript')).toMatchObject({
      status: 'installed',
      installedVersion: '0.28.2',
      sizeBytes: 1000,
    });
    expect(await metaStore.listEngineMeta()).toEqual([
      expect.objectContaining({
        id: 'typescript',
        version: '0.28.2',
        sizeBytes: 1000,
      }),
    ]);
  });
});
