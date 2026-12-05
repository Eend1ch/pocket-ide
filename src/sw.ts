import {
  parseEngineCacheName,
  parsePreviewPath,
  shouldSkipFetch,
  withIsolationHeaders,
} from './sw.helpers';

declare const self: ServiceWorkerGlobalScope;

const SHELL_CACHE_PREFIX = 'pocket-ide-shell-';
const SHELL_CACHE = 'pocket-ide-shell-v1';

interface PrecacheManifest {
  version?: string;
  files?: unknown;
}

function normalizeScopePathname(scopeUrl: URL): string {
  return scopeUrl.pathname.endsWith('/') ? scopeUrl.pathname : `${scopeUrl.pathname}/`;
}

async function precacheShell(): Promise<void> {
  const scopeUrl = new URL(self.registration.scope);
  const scopePathname = normalizeScopePathname(scopeUrl);
  const urlsToCache = new Set<string>([
    new URL('./', scopeUrl).toString(),
    new URL('index.html', scopeUrl).toString(),
  ]);

  try {
    const manifestUrl = new URL('precache-manifest.json', scopeUrl).toString();
    const resp = await fetch(manifestUrl, { cache: 'no-cache' });
    if (resp.ok) {
      const manifest = (await resp.json()) as PrecacheManifest;
      if (Array.isArray(manifest.files)) {
        for (const entry of manifest.files) {
          if (typeof entry !== 'string' || !entry) continue;
          try {
            const resolved = new URL(entry, scopeUrl);
            if (resolved.origin !== scopeUrl.origin) continue;
            if (!resolved.pathname.startsWith(scopePathname)) continue;
            if (parseEngineCacheName(resolved.pathname, scopePathname) !== null) continue;
            if (resolved.pathname.startsWith(`${scopePathname}engines/`)) continue;
            if (resolved.pathname === `${scopePathname}sw.js`) continue;
            urlsToCache.add(resolved.toString());
          } catch {
            // Skip invalid URLs in manifest.
          }
        }
      }
    }
  } catch {
    // Gracefully handle missing or invalid precache manifest in dev mode.
  }

  const cache = await caches.open(SHELL_CACHE);
  await Promise.allSettled(
    Array.from(urlsToCache).map(async (targetUrl) => {
      try {
        const resp = await fetch(targetUrl, { cache: 'no-cache' });
        if (resp.ok) {
          await cache.put(targetUrl, resp);
        }
      } catch {
        // Ignore individual precache failures so dev mode never blocks installation.
      }
    }),
  );
}

async function handleEngineRequest(
  request: Request,
  cacheName: string,
): Promise<Response> {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) {
    return withIsolationHeaders(cached);
  }

  const resp = await fetch(request);
  return withIsolationHeaders(resp);
}

async function handleHashedAssetRequest(request: Request): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return withIsolationHeaders(cached);
  }

  const resp = await fetch(request);
  if (resp.ok && request.method === 'GET') {
    await cache.put(request, resp.clone());
  }
  return withIsolationHeaders(resp);
}

async function handleShellRequest(
  request: Request,
  scopeUrl: URL,
  relPath: string,
): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);

  try {
    // Pass URL + init rather than Request + init to avoid Safari TypeError when mode is 'navigate'.
    const resp =
      request.cache === 'only-if-cached'
        ? await fetch(request)
        : await fetch(request.url, {
            method: request.method,
            cache: 'no-cache',
          });

    if (resp.ok && request.method === 'GET' && relPath !== 'sw.js') {
      await cache.put(request, resp.clone());
    }
    return withIsolationHeaders(resp);
  } catch {
    const cached = await cache.match(request);
    if (cached) {
      return withIsolationHeaders(cached);
    }

    if (request.mode === 'navigate') {
      const indexFallback =
        (await cache.match(new URL('index.html', scopeUrl).toString())) ??
        (await cache.match(new URL('./', scopeUrl).toString()));
      if (indexFallback) {
        return withIsolationHeaders(indexFallback);
      }
    }

    return withIsolationHeaders(
      new Response('Offline', {
        status: 503,
        statusText: 'Service Unavailable',
      }),
    );
  }
}

self.addEventListener('install', (event: ExtendableEvent) => {
  event.waitUntil(
    (async () => {
      await precacheShell();
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event: ExtendableEvent) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => name.startsWith(SHELL_CACHE_PREFIX) && name !== SHELL_CACHE)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event: FetchEvent) => {
  const { request } = event;
  if (shouldSkipFetch(request)) {
    return;
  }

  const url = new URL(request.url);
  const scopeUrl = new URL(self.registration.scope);
  const scopePathname = normalizeScopePathname(scopeUrl);

  if (url.origin !== scopeUrl.origin || !url.pathname.startsWith(scopePathname)) {
    return;
  }

  if (parsePreviewPath(url.pathname, scopePathname) !== null) {
    event.respondWith(
      Promise.resolve(
        withIsolationHeaders(
          new Response('Preview handler ready in Phase 2', { status: 404 }),
        ),
      ),
    );
    return;
  }

  const engineCacheName = parseEngineCacheName(url.pathname, scopePathname);
  if (engineCacheName !== null) {
    event.respondWith(handleEngineRequest(request, engineCacheName));
    return;
  }

  const relPath = url.pathname.slice(scopePathname.length);
  if (relPath.startsWith('assets/')) {
    event.respondWith(handleHashedAssetRequest(request));
    return;
  }

  event.respondWith(handleShellRequest(request, scopeUrl, relPath));
});
