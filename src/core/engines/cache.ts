import {
  ENGINE_MANIFEST,
  getEngineUrl,
  type EngineDefinition,
} from './manifest';
import type { EngineInstallProgress } from './types';

export const ENGINE_CACHE_PREFIX = 'engine-';

export interface InstalledEngineCacheEntry {
  id: string;
  version: string;
  cacheName: string;
  sizeBytes: number;
}

export function parseEngineCacheNameInfo(
  cacheName: string,
  knownIds?: readonly string[],
): { id: string; version: string } | null {
  if (!cacheName.startsWith(ENGINE_CACHE_PREFIX)) {
    return null;
  }
  const rest = cacheName.slice(ENGINE_CACHE_PREFIX.length);
  if (!rest) {
    return null;
  }

  const candidateIds = knownIds ?? ENGINE_MANIFEST.map((def) => def.id);
  const sortedIds = [...new Set(candidateIds)]
    .filter((id) => id.length > 0)
    .sort((a, b) => b.length - a.length);

  for (const id of sortedIds) {
    const prefix = `${id}-`;
    if (rest.startsWith(prefix)) {
      const version = rest.slice(prefix.length);
      return version.length > 0 ? { id, version } : null;
    }
  }

  const firstDash = rest.indexOf('-');
  if (firstDash <= 0 || firstDash === rest.length - 1) {
    return null;
  }

  return {
    id: rest.slice(0, firstDash),
    version: rest.slice(firstDash + 1),
  };
}

function isCacheApiAvailable(): boolean {
  return typeof caches !== 'undefined' && typeof caches.open === 'function';
}

function inferContentType(filePath: string): string | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.wasm')) return 'application/wasm';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) {
    return 'application/javascript; charset=utf-8';
  }
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.tar')) return 'application/x-tar';
  return null;
}

async function measureResponseBytes(response: Response): Promise<number> {
  const lenHeader = response.headers?.get('content-length');
  if (lenHeader) {
    const parsed = Number.parseInt(lenHeader, 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  if (typeof response.arrayBuffer === 'function') {
    const target = typeof response.clone === 'function' ? response.clone() : response;
    const buffer = await target.arrayBuffer();
    return buffer.byteLength;
  }
  return 0;
}

function buildCachedResponseFromChunks(
  source: Response,
  chunks: Uint8Array[],
  totalBytes: number,
  relFile: string,
): Response {
  const headers = new Headers(source.headers);
  headers.set('content-length', String(totalBytes));
  if (!headers.has('content-type')) {
    const inferred = inferContentType(relFile);
    if (inferred) {
      headers.set('content-type', inferred);
    }
  }
  const contentType = headers.get('content-type') ?? '';
  const blob = new Blob(chunks as BlobPart[], { type: contentType });
  chunks.length = 0;
  return new Response(blob, {
    status: source.status || 200,
    statusText: source.statusText || 'OK',
    headers,
  });
}

export async function isEngineCached(def: EngineDefinition): Promise<boolean> {
  if (!isCacheApiAvailable()) {
    return false;
  }
  if (typeof caches.has === 'function' && !(await caches.has(def.cacheName))) {
    return false;
  }

  const cache = await caches.open(def.cacheName);
  for (const file of def.files) {
    const match = await cache.match(getEngineUrl(def, file));
    if (!match) {
      return false;
    }
  }
  return true;
}

export async function measureCacheSizeByName(
  cacheName: string,
): Promise<number> {
  if (!isCacheApiAvailable() || !cacheName) {
    return 0;
  }
  if (typeof caches.has === 'function' && !(await caches.has(cacheName))) {
    return 0;
  }

  const cache = await caches.open(cacheName);
  const requests = await cache.keys();
  let total = 0;
  for (const request of requests) {
    const response = await cache.match(request);
    if (response) {
      total += await measureResponseBytes(response);
    }
  }
  return total;
}

export async function getEngineCacheSize(def: EngineDefinition): Promise<number> {
  return measureCacheSizeByName(def.cacheName);
}

export async function installEngineAssets(
  def: EngineDefinition,
  onProgress?: (progress: EngineInstallProgress) => void,
): Promise<void> {
  if (!isCacheApiAvailable()) {
    throw new Error('Cache API is unavailable for engine installation.');
  }

  const cache = await caches.open(def.cacheName);
  const baseEstimate = Math.max(0, def.estimatedBytes);
  let completedBytes = 0;

  for (const file of def.files) {
    const url = getEngineUrl(def, file);
    const existing = await cache.match(url);
    if (existing) {
      completedBytes += await measureResponseBytes(existing);
      onProgress?.({
        engineId: def.id,
        loadedBytes: completedBytes,
        totalBytes: Math.max(baseEstimate, completedBytes),
        currentFile: file,
      });
      continue;
    }

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `Failed to fetch engine asset "${url}": ${response.status} ${response.statusText}`,
      );
    }

    const contentLenRaw = response.headers.get('content-length');
    const parsedFileTotal = contentLenRaw ? Number.parseInt(contentLenRaw, 10) : NaN;
    const knownFileTotal =
      Number.isFinite(parsedFileTotal) && parsedFileTotal > 0 ? parsedFileTotal : 0;

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let fileLoaded = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value && value.byteLength > 0) {
          chunks.push(value);
          fileLoaded += value.byteLength;
          const loadedBytes = completedBytes + fileLoaded;
          const totalBytes = Math.max(
            baseEstimate,
            loadedBytes,
            completedBytes + knownFileTotal,
          );
          onProgress?.({
            engineId: def.id,
            loadedBytes,
            totalBytes,
            currentFile: file,
          });
        }
      }

      const cachedResp = buildCachedResponseFromChunks(response, chunks, fileLoaded, file);
      await cache.put(url, cachedResp);
      completedBytes += fileLoaded;

      if (fileLoaded === 0) {
        onProgress?.({
          engineId: def.id,
          loadedBytes: completedBytes,
          totalBytes: Math.max(baseEstimate, completedBytes),
          currentFile: file,
        });
      }
    } else {
      const bytes = new Uint8Array(await response.arrayBuffer());
      const cachedResp = buildCachedResponseFromChunks(response, [bytes], bytes.byteLength, file);
      await cache.put(url, cachedResp);
      completedBytes += bytes.byteLength;
      onProgress?.({
        engineId: def.id,
        loadedBytes: completedBytes,
        totalBytes: Math.max(baseEstimate, completedBytes),
        currentFile: file,
      });
    }
  }

  onProgress?.({
    engineId: def.id,
    loadedBytes: completedBytes,
    totalBytes: completedBytes,
  });
}

export async function removeEngineCache(def: EngineDefinition): Promise<boolean> {
  if (!isCacheApiAvailable()) {
    return false;
  }
  return caches.delete(def.cacheName);
}

export async function listInstalledEngineCaches(): Promise<string[]> {
  if (!isCacheApiAvailable()) {
    return [];
  }
  const names = await caches.keys();
  return names.filter((name) => name.startsWith(ENGINE_CACHE_PREFIX)).sort();
}

export async function listEngineCachesForId(
  engineId: string,
): Promise<InstalledEngineCacheEntry[]> {
  if (!engineId || !isCacheApiAvailable()) {
    return [];
  }

  const names = await listInstalledEngineCaches();
  const knownIds = [...ENGINE_MANIFEST.map((def) => def.id), engineId];
  const entries: InstalledEngineCacheEntry[] = [];

  for (const cacheName of names) {
    const parsed = parseEngineCacheNameInfo(cacheName, knownIds);
    if (!parsed || parsed.id !== engineId) {
      continue;
    }
    const sizeBytes = await measureCacheSizeByName(cacheName);
    entries.push({
      id: parsed.id,
      version: parsed.version,
      cacheName,
      sizeBytes,
    });
  }

  return entries;
}

export async function removeStaleEngineCaches(
  def: EngineDefinition,
): Promise<number> {
  if (!isCacheApiAvailable()) {
    return 0;
  }
  const entries = await listEngineCachesForId(def.id);
  let removed = 0;
  for (const entry of entries) {
    if (entry.cacheName === def.cacheName) {
      continue;
    }
    if (await caches.delete(entry.cacheName)) {
      removed += 1;
    }
  }
  return removed;
}

export async function removeEngineCachesForId(
  engineId: string,
): Promise<number> {
  if (!engineId || !isCacheApiAvailable()) {
    return 0;
  }
  const entries = await listEngineCachesForId(engineId);
  let removed = 0;
  for (const entry of entries) {
    if (await caches.delete(entry.cacheName)) {
      removed += 1;
    }
  }
  return removed;
}

export async function clearAllEngineCaches(): Promise<number> {
  if (!isCacheApiAvailable()) {
    return 0;
  }
  const names = await listInstalledEngineCaches();
  let removed = 0;
  for (const cacheName of names) {
    if (await caches.delete(cacheName)) {
      removed += 1;
    }
  }
  return removed;
}
