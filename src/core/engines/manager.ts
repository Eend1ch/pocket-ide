import { clearAllBuildCaches } from '../../adapters/cpp/build-cache';
import type { TranslationKey } from '../i18n/types';
import type { MetaStore } from '../meta/store';
import type { EngineMetaRecord } from '../meta/types';
import type { ProjectLang } from '../projects/types';
import type { Workspace } from '../workspace/types';
import {
  clearAllEngineCaches,
  installEngineAssets,
  listEngineCachesForId,
  listInstalledEngineCaches,
  measureCacheSizeByName,
  removeEngineCachesForId,
  removeStaleEngineCaches,
} from './cache';
import { ENGINE_MANIFEST, type EngineDefinition } from './manifest';
import type { EngineInstallProgress, LanguageAdapter } from './types';

export type EngineStatus = 'installed' | 'not_installed' | 'update_available';

export interface EngineInfo {
  id: string;
  displayNameKey: TranslationKey;
  version: string;
  installedVersion: string | null;
  status: EngineStatus;
  sizeBytes: number;
  estimatedBytes: number;
  heavy: boolean;
  activeWorker: boolean;
}

export interface StorageSummary {
  usageBytes: number;
  quotaBytes: number;
  enginesBytes: number;
  buildCacheBytes: number;
  projectsBytes: number;
  persisted: boolean;
  estimateSupported: boolean;
}

export interface OfflineBundleProgress {
  completedCount: number;
  totalCount: number;
  currentEngineId: string;
  loadedBytes: number;
  totalBytes: number;
}

export interface EngineManagerDeps {
  adapters: Partial<Record<ProjectLang, LanguageAdapter>>;
  metaStore?: MetaStore;
  manifest?: readonly EngineDefinition[];
  estimateStorage?: () => Promise<{
    usage?: number;
    quota?: number;
    persisted?: boolean;
    supported?: boolean;
  }>;
}

async function sumDirectoryBytes(
  ws: Workspace,
  dirPath: string,
): Promise<number> {
  const entries = await ws.list(dirPath);
  let total = 0;
  for (const entry of entries) {
    if (entry.kind === 'file') {
      total += Math.max(0, entry.size);
    } else if (entry.kind === 'dir') {
      total += await sumDirectoryBytes(ws, entry.path);
    }
  }
  return total;
}

function sanitizeByteCount(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
}

export class EngineManager {
  private readonly adapters: Partial<Record<ProjectLang, LanguageAdapter>>;
  private readonly metaStore?: MetaStore;
  private readonly manifest: readonly EngineDefinition[];
  private readonly estimateStorageFn?: EngineManagerDeps['estimateStorage'];
  private activeHeavyEngineId: string | null = null;

  constructor(deps: EngineManagerDeps) {
    this.adapters = deps.adapters;
    this.metaStore = deps.metaStore;
    this.manifest = deps.manifest ?? ENGINE_MANIFEST;
    this.estimateStorageFn = deps.estimateStorage;
  }

  getActiveHeavyEngineId(): string | null {
    return this.activeHeavyEngineId;
  }

  private getDefinition(engineId: string): EngineDefinition | undefined {
    return this.manifest.find((entry) => entry.id === engineId);
  }

  private getAdapter(engineId: string): LanguageAdapter | undefined {
    return (this.adapters as Record<string, LanguageAdapter | undefined>)[
      engineId
    ];
  }

  private resolveDisplayNameKey(
    def: EngineDefinition,
    adapter?: LanguageAdapter,
  ): TranslationKey {
    return (
      def.displayNameKey ??
      adapter?.displayNameKey ??
      (`engine.${def.id}.name` as TranslationKey)
    );
  }

  private isHeavyEngine(
    def?: EngineDefinition,
    adapter?: LanguageAdapter,
  ): boolean {
    if (def) {
      return def.heavy;
    }
    return Boolean(adapter?.heavy);
  }

  async getEngineInfos(): Promise<EngineInfo[]> {
    const metaRecords = this.metaStore
      ? await this.metaStore.listEngineMeta()
      : [];
    const metaById = new Map<string, EngineMetaRecord>();
    for (const record of metaRecords) {
      metaById.set(record.id, record);
    }

    const infos: EngineInfo[] = [];
    for (const def of this.manifest) {
      const adapter = this.getAdapter(def.id);
      const displayNameKey = this.resolveDisplayNameKey(def, adapter);
      const cacheEntries = await listEngineCachesForId(def.id);
      const currentCacheEntry = cacheEntries.find(
        (entry) => entry.cacheName === def.cacheName,
      );
      const staleEntries = cacheEntries.filter(
        (entry) => entry.cacheName !== def.cacheName,
      );
      const metaRecord = metaById.get(def.id);

      const currentInstalled = adapter
        ? await adapter.isInstalled()
        : Boolean(currentCacheEntry);

      let status: EngineStatus;
      let installedVersion: string | null;
      let sizeBytes: number;

      if (currentInstalled) {
        status = 'installed';
        installedVersion = def.version;
        const currentCacheSize = currentCacheEntry?.sizeBytes ?? 0;
        sizeBytes =
          currentCacheSize > 0
            ? currentCacheSize
            : ((await adapter?.size()) ?? 0);
      } else {
        const metaMatchedStale =
          metaRecord && metaRecord.version !== def.version
            ? staleEntries.find((entry) => entry.version === metaRecord.version)
            : undefined;

        if (staleEntries.length > 0) {
          const chosenStale =
            metaMatchedStale ?? staleEntries[staleEntries.length - 1]!;
          status = 'update_available';
          installedVersion = chosenStale.version;
          sizeBytes = staleEntries.reduce(
            (sum, entry) => sum + entry.sizeBytes,
            0,
          );
        } else {
          status = 'not_installed';
          installedVersion = null;
          sizeBytes = 0;
        }
      }

      infos.push({
        id: def.id,
        displayNameKey,
        version: def.version,
        installedVersion,
        status,
        sizeBytes,
        estimatedBytes: def.estimatedBytes,
        heavy: def.heavy,
        activeWorker: def.heavy && this.activeHeavyEngineId === def.id,
      });
    }

    return infos;
  }

  async prepareAdapterForRun(adapterId: string): Promise<void> {
    const def = this.getDefinition(adapterId);
    const adapter = this.getAdapter(adapterId);
    if (!this.isHeavyEngine(def, adapter)) {
      return;
    }

    if (this.activeHeavyEngineId && this.activeHeavyEngineId !== adapterId) {
      const prevAdapter = this.getAdapter(this.activeHeavyEngineId);
      this.activeHeavyEngineId = null;
      await prevAdapter?.unloadWorker?.();
    }

    this.activeHeavyEngineId = adapterId;
  }

  async unloadHeavyEngine(adapterId?: string): Promise<void> {
    const targetId = adapterId ?? this.activeHeavyEngineId;
    if (!targetId) {
      return;
    }

    const def = this.getDefinition(targetId);
    const adapter = this.getAdapter(targetId);
    if (
      !this.isHeavyEngine(def, adapter) &&
      this.activeHeavyEngineId !== targetId
    ) {
      return;
    }

    if (this.activeHeavyEngineId === targetId) {
      this.activeHeavyEngineId = null;
    }
    await adapter?.unloadWorker?.();
  }

  async installEngine(
    engineId: string,
    onProgress?: (progress: EngineInstallProgress) => void,
  ): Promise<void> {
    const def = this.getDefinition(engineId);
    const adapter = this.getAdapter(engineId);

    if (!def && !adapter) {
      throw new Error(`Unknown engine: ${engineId}`);
    }

    if (adapter) {
      await adapter.install(onProgress);
    } else if (def) {
      await installEngineAssets(def, onProgress);
    }

    if (!def) {
      return;
    }

    await removeStaleEngineCaches(def);

    const cacheBytes = await measureCacheSizeByName(def.cacheName);
    const sizeBytes =
      cacheBytes > 0 ? cacheBytes : ((await adapter?.size()) ?? 0);

    if (this.metaStore) {
      await this.metaStore.putEngineMeta({
        id: def.id,
        version: def.version,
        installedAt: Date.now(),
        sizeBytes,
      });
    }
  }

  async installOfflineBundle(
    engineIds: readonly string[],
    onProgress?: (progress: OfflineBundleProgress) => void,
  ): Promise<void> {
    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const id of engineIds) {
      if (!seen.has(id)) {
        seen.add(id);
        uniqueIds.push(id);
      }
    }

    if (uniqueIds.length === 0) {
      return;
    }

    const targets = uniqueIds.map((id) => {
      const def = this.getDefinition(id);
      const adapter = this.getAdapter(id);
      if (!def && !adapter) {
        throw new Error(`Unknown engine: ${id}`);
      }
      return { id, def, adapter };
    });

    const totalCount = targets.length;
    const estimates = targets.map(({ def }) =>
      Math.max(0, def?.estimatedBytes ?? 0),
    );
    let maxLoadedSoFar = 0;
    let maxTotalSoFar = estimates.reduce((sum, val) => sum + val, 0);
    let completedCount = 0;
    let cumulativeLoaded = 0;

    onProgress?.({
      completedCount: 0,
      totalCount,
      currentEngineId: targets[0]!.id,
      loadedBytes: 0,
      totalBytes: maxTotalSoFar,
    });

    for (let i = 0; i < targets.length; i += 1) {
      const { id, def, adapter } = targets[i]!;
      const engineEstimate = estimates[i]!;
      let futureEstimate = 0;
      for (let j = i + 1; j < targets.length; j += 1) {
        futureEstimate += estimates[j]!;
      }

      if (i > 0) {
        const nextTotal = Math.max(
          maxTotalSoFar,
          maxLoadedSoFar + engineEstimate + futureEstimate,
        );
        maxTotalSoFar = nextTotal;
        onProgress?.({
          completedCount,
          totalCount,
          currentEngineId: id,
          loadedBytes: maxLoadedSoFar,
          totalBytes: nextTotal,
        });
      }

      let engineMaxLoaded = 0;
      await this.installEngine(id, (progress) => {
        engineMaxLoaded = Math.max(
          engineMaxLoaded,
          Math.max(0, progress.loadedBytes),
        );
        maxLoadedSoFar = Math.max(
          maxLoadedSoFar,
          cumulativeLoaded + engineMaxLoaded,
        );

        const engineEffectiveTotal = Math.max(
          engineEstimate,
          Math.max(0, progress.totalBytes),
          engineMaxLoaded,
        );
        maxTotalSoFar = Math.max(
          maxTotalSoFar,
          cumulativeLoaded + engineEffectiveTotal + futureEstimate,
        );

        onProgress?.({
          completedCount,
          totalCount,
          currentEngineId: id,
          loadedBytes: maxLoadedSoFar,
          totalBytes: Math.max(maxTotalSoFar, maxLoadedSoFar),
        });
      });

      const cacheBytes = def ? await measureCacheSizeByName(def.cacheName) : 0;
      const measuredSize =
        cacheBytes > 0 ? cacheBytes : ((await adapter?.size()) ?? 0);
      const engineActualBytes = Math.max(engineMaxLoaded, measuredSize);

      cumulativeLoaded += engineActualBytes;
      maxLoadedSoFar = Math.max(maxLoadedSoFar, cumulativeLoaded);
      completedCount += 1;

      const isLast = completedCount === totalCount;
      const totalBytes = isLast
        ? maxLoadedSoFar
        : Math.max(maxTotalSoFar, maxLoadedSoFar + futureEstimate);

      onProgress?.({
        completedCount,
        totalCount,
        currentEngineId: id,
        loadedBytes: maxLoadedSoFar,
        totalBytes,
      });
    }
  }

  async removeEngine(engineId: string): Promise<void> {
    const adapter = this.getAdapter(engineId);
    await adapter?.unloadWorker?.();
    if (this.activeHeavyEngineId === engineId) {
      this.activeHeavyEngineId = null;
    }

    await adapter?.remove?.();
    await removeEngineCachesForId(engineId);
    await this.metaStore?.deleteEngineMeta(engineId);
  }

  async clearBuildCache(ws: Workspace): Promise<void> {
    await clearAllBuildCaches(ws);
  }

  async removeAllEngines(): Promise<void> {
    for (const [id, adapter] of Object.entries(this.adapters)) {
      if (!adapter) continue;
      const def = this.getDefinition(id);
      if (this.isHeavyEngine(def, adapter)) {
        await adapter.unloadWorker?.();
      }
    }
    this.activeHeavyEngineId = null;

    for (const adapter of Object.values(this.adapters)) {
      await adapter?.remove?.();
    }

    await clearAllEngineCaches();

    if (this.metaStore) {
      const records = await this.metaStore.listEngineMeta();
      for (const record of records) {
        await this.metaStore.deleteEngineMeta(record.id);
      }
    }
  }

  async getStorageSummary(ws: Workspace | null): Promise<StorageSummary> {
    const cacheNames = await listInstalledEngineCaches();
    let enginesBytes = 0;
    for (const cacheName of cacheNames) {
      enginesBytes += await measureCacheSizeByName(cacheName);
    }

    let buildCacheBytes = 0;
    let projectsBytes = 0;

    if (ws) {
      try {
        const rootEntries = await ws.list('');
        for (const entry of rootEntries) {
          if (entry.path === '.cache') {
            buildCacheBytes +=
              entry.kind === 'dir'
                ? await sumDirectoryBytes(ws, entry.path)
                : Math.max(0, entry.size);
          } else {
            projectsBytes +=
              entry.kind === 'dir'
                ? await sumDirectoryBytes(ws, entry.path)
                : Math.max(0, entry.size);
          }
        }
      } catch {
        if (await ws.exists('.cache')) {
          const cacheStat = await ws.stat('.cache');
          buildCacheBytes =
            cacheStat.kind === 'dir'
              ? await sumDirectoryBytes(ws, '.cache')
              : Math.max(0, cacheStat.size);
        }
        if (await ws.exists('projects')) {
          const projectsStat = await ws.stat('projects');
          projectsBytes =
            projectsStat.kind === 'dir'
              ? await sumDirectoryBytes(ws, 'projects')
              : Math.max(0, projectsStat.size);
        }
      }
    }

    let estimateUsage: number | undefined;
    let estimateQuota: number | undefined;
    let persisted = false;
    let estimateSupported = false;

    if (this.estimateStorageFn) {
      try {
        const est = await this.estimateStorageFn();
        estimateUsage = est.usage;
        estimateQuota = est.quota;
        persisted = Boolean(est.persisted);
        estimateSupported =
          est.supported ??
          (typeof est.usage === 'number' || typeof est.quota === 'number');
      } catch {
        persisted = false;
        estimateSupported = false;
      }
    } else {
      const storageManager =
        typeof navigator !== 'undefined' ? navigator.storage : undefined;

      if (storageManager && typeof storageManager.estimate === 'function') {
        try {
          const est = await storageManager.estimate();
          estimateUsage = est.usage;
          estimateQuota = est.quota;
          estimateSupported = true;
        } catch {
          estimateSupported = false;
        }
      }

      if (storageManager && typeof storageManager.persisted === 'function') {
        try {
          persisted = Boolean(await storageManager.persisted());
        } catch {
          persisted = false;
        }
      }
    }

    const trackedBytes = enginesBytes + buildCacheBytes + projectsBytes;
    return {
      usageBytes: Math.max(sanitizeByteCount(estimateUsage), trackedBytes),
      quotaBytes: sanitizeByteCount(estimateQuota),
      enginesBytes,
      buildCacheBytes,
      projectsBytes,
      persisted,
      estimateSupported,
    };
  }

  async deleteEverything(ws: Workspace): Promise<void> {
    await this.removeAllEngines();

    const rootEntries = await ws.list('');
    for (const entry of rootEntries) {
      await ws.remove(entry.path, { recursive: entry.kind === 'dir' });
    }

    await this.metaStore?.clearAll();
  }
}
