import { getEngineUrl, type EngineDefinition } from './manifest';
import type { EngineInstallProgress } from './types';

export const ENGINE_CACHE_PREFIX = 'engine-';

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

export async function getEngineCacheSize(def: EngineDefinition): Promise<number> {
  if (!isCacheApiAvailable()) {
    return 0;
  }
  if (typeof caches.has === 'function' && !(await caches.has(def.cacheName))) {
    return 0;
  }

  const cache = await caches.open(def.cacheName);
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
