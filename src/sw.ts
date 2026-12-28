import {
  getMimeTypeForPath,
  injectPreviewConsoleBridge,
  inlinePreviewLocalAssets,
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
    return withIsolationHeaders(cached, request.url);
  }

  const resp = await fetch(request);
  if (resp.ok && request.method === 'GET') {
    await cache.put(request, resp.clone());
  }
  return withIsolationHeaders(resp, request.url);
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

const previewTextDecoder = new TextDecoder();
const PREVIEW_BRIDGE_TIMEOUT_MS = 4000;

function isErrorWithName(err: unknown, name: string): boolean {
  return (
    err !== null &&
    typeof err === 'object' &&
    'name' in err &&
    (err as { name?: unknown }).name === name
  );
}

type OpfsPreviewReadResult =
  | { kind: 'ok'; bytes: Uint8Array }
  | { kind: 'missing' }
  | { kind: 'fallback' };

async function readPreviewFromOpfs(
  projectId: string,
  relPath: string,
): Promise<OpfsPreviewReadResult> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.storage?.getDirectory !== 'function'
  ) {
    return { kind: 'fallback' };
  }

  let opfsRoot: FileSystemDirectoryHandle;
  try {
    opfsRoot = await navigator.storage.getDirectory();
  } catch {
    return { kind: 'fallback' };
  }

  let workspaceDir: FileSystemDirectoryHandle;
  try {
    workspaceDir = await opfsRoot.getDirectoryHandle('workspace', {
      create: false,
    });
  } catch (err) {
    if (isErrorWithName(err, 'TypeMismatchError')) {
      return { kind: 'missing' };
    }
    return { kind: 'fallback' };
  }

  try {
    const projectsDir = await workspaceDir.getDirectoryHandle('projects', {
      create: false,
    });
    let currentDir = await projectsDir.getDirectoryHandle(projectId, {
      create: false,
    });

    const segments = relPath.split('/');
    const fileName = segments.pop();
    if (!fileName) {
      return { kind: 'missing' };
    }

    for (const seg of segments) {
      currentDir = await currentDir.getDirectoryHandle(seg, { create: false });
    }

    const fileHandle = await currentDir.getFileHandle(fileName, {
      create: false,
    });
    const file = await fileHandle.getFile();
    return { kind: 'ok', bytes: new Uint8Array(await file.arrayBuffer()) };
  } catch (err) {
    if (
      isErrorWithName(err, 'NotFoundError') ||
      isErrorWithName(err, 'TypeMismatchError')
    ) {
      return { kind: 'missing' };
    }
    return { kind: 'fallback' };
  }
}

type ClientPreviewReadResult =
  | { status: 'ok'; data: Uint8Array }
  | { status: 'not_found' }
  | { status: 'error' };

function requestPreviewReadFromClient(
  client: Client,
  projectId: string,
  relPath: string,
): Promise<ClientPreviewReadResult> {
  return new Promise((resolve) => {
    let settled = false;
    const channel = new MessageChannel();

    const finish = (result: ClientPreviewReadResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      channel.port1.onmessage = null;
      channel.port1.onmessageerror = null;
      try {
        channel.port1.close();
      } catch {
        // Ignore port cleanup errors.
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ status: 'error' });
    }, PREVIEW_BRIDGE_TIMEOUT_MS);

    channel.port1.onmessage = (event: MessageEvent<unknown>) => {
      const msg = event.data as
        | { ok?: unknown; data?: unknown; notFound?: unknown }
        | null
        | undefined;
      if (!msg || typeof msg !== 'object') {
        finish({ status: 'error' });
        return;
      }

      if (msg.ok === true) {
        if (msg.data instanceof Uint8Array) {
          finish({ status: 'ok', data: msg.data });
          return;
        }
        if (msg.data instanceof ArrayBuffer) {
          finish({ status: 'ok', data: new Uint8Array(msg.data) });
          return;
        }
        if (ArrayBuffer.isView(msg.data)) {
          finish({
            status: 'ok',
            data: new Uint8Array(
              msg.data.buffer,
              msg.data.byteOffset,
              msg.data.byteLength,
            ),
          });
          return;
        }
        finish({ status: 'ok', data: new Uint8Array(0) });
        return;
      }

      if (msg.notFound === true) {
        finish({ status: 'not_found' });
        return;
      }

      finish({ status: 'error' });
    };

    channel.port1.onmessageerror = () => {
      finish({ status: 'error' });
    };

    try {
      client.postMessage(
        {
          type: 'pocket-ide:preview-read',
          projectId,
          relPath,
        },
        [channel.port2],
      );
    } catch {
      finish({ status: 'error' });
    }
  });
}

async function readPreviewViaClient(
  projectId: string,
  relPath: string,
  previewUrlPrefix: string,
): Promise<Uint8Array | null> {
  const windowClients = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: false,
  });

  const bridgeCandidates = windowClients
    .filter(
      (client) =>
        typeof client.url !== 'string' || !client.url.startsWith(previewUrlPrefix),
    )
    .sort((a, b) => {
      if (a.focused !== b.focused) return a.focused ? -1 : 1;
      if (a.visibilityState !== b.visibilityState) {
        return a.visibilityState === 'visible' ? -1 : 1;
      }
      return 0;
    });

  for (const client of bridgeCandidates) {
    const result = await requestPreviewReadFromClient(client, projectId, relPath);
    if (result.status === 'ok') {
      return result.data;
    }
    if (result.status === 'not_found') {
      return null;
    }
  }

  return null;
}

async function readPreviewAsset(
  projectId: string,
  relPath: string,
  previewUrlPrefix: string,
): Promise<Uint8Array | null> {
  const opfsResult = await readPreviewFromOpfs(projectId, relPath);
  if (opfsResult.kind === 'ok') {
    return opfsResult.bytes;
  }
  if (opfsResult.kind === 'fallback') {
    return readPreviewViaClient(projectId, relPath, previewUrlPrefix);
  }
  return null;
}

async function handlePreviewRequest(
  request: Request,
  pathname: string,
  scopeUrl: URL,
  scopePathname: string,
): Promise<Response> {
  const parsed = parsePreviewPath(pathname, scopePathname);
  if (parsed === null) {
    return withIsolationHeaders(
      new Response('Invalid preview path', { status: 400 }),
      undefined,
      { corp: 'cross-origin' },
    );
  }

  const previewUrlPrefix = `${scopeUrl.origin}${scopePathname}preview/`;
  const bytes = await readPreviewAsset(parsed.projectId, parsed.relPath, previewUrlPrefix);

  if (bytes === null) {
    return withIsolationHeaders(
      new Response('Not Found', { status: 404 }),
      undefined,
      { corp: 'cross-origin' },
    );
  }

  const isHead = request.method.toUpperCase() === 'HEAD';
  const lowerPath = parsed.relPath.toLowerCase();
  if (lowerPath.endsWith('.html') || lowerPath.endsWith('.htm')) {
    const rawHtml = previewTextDecoder.decode(bytes);
    const inlined = isHead
      ? rawHtml
      : await inlinePreviewLocalAssets(rawHtml, parsed.relPath, (assetPath) =>
          readPreviewAsset(parsed.projectId, assetPath, previewUrlPrefix),
        );
    const injected = injectPreviewConsoleBridge(inlined);
    return withIsolationHeaders(
      new Response(isHead ? null : injected, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': 'sandbox allow-scripts allow-forms allow-modals;',
        },
      }),
      undefined,
      { corp: 'cross-origin' },
    );
  }

  const mimeType = getMimeTypeForPath(parsed.relPath);
  return withIsolationHeaders(
    new Response(isHead ? null : new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Cache-Control': 'no-store',
        'Content-Security-Policy': 'sandbox;',
      },
    }),
    undefined,
    { corp: 'cross-origin' },
  );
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

  const previewPrefix = `${scopePathname}preview/`;
  if (
    url.pathname === `${scopePathname}preview` ||
    url.pathname.startsWith(previewPrefix)
  ) {
    event.respondWith(
      handlePreviewRequest(request, url.pathname, scopeUrl, scopePathname),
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
