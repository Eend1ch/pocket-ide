export interface ParsedPreviewPath {
  projectId: string;
  relPath: string;
}

const UNSAFE_SEGMENT_CHARS = /\\/;

function normalizeScopePathname(scopePathname: string): string {
  let scope = scopePathname || '/';
  if (!scope.startsWith('/')) {
    scope = `/${scope}`;
  }
  if (!scope.endsWith('/')) {
    scope = `${scope}/`;
  }
  return scope;
}

function decodeAndValidateSegment(rawSegment: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    return null;
  }

  if (
    !decoded ||
    decoded === '.' ||
    decoded === '..' ||
    UNSAFE_SEGMENT_CHARS.test(decoded) ||
    decoded.includes('/') ||
    decoded.includes('\0')
  ) {
    return null;
  }

  return decoded;
}

/**
 * Clones a Response and adds COOP/COEP/CORP isolation headers required for
 * SharedArrayBuffer support (including Safari/WebKit's require-corp policy).
 * Opaque / error responses (status 0) are returned unchanged to avoid WebKit TypeErrors.
 */
export function withIsolationHeaders(response: Response): Response {
  if (
    response.status === 0 ||
    response.type === 'opaque' ||
    response.type === 'opaqueredirect'
  ) {
    return response;
  }

  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Returns true if the Service Worker fetch handler should ignore this request.
 */
export function shouldSkipFetch(request: Request): boolean {
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') {
    return true;
  }

  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return true;
  }

  let protocol: string;
  try {
    protocol = new URL(request.url).protocol;
  } catch {
    return true;
  }

  if (protocol !== 'http:' && protocol !== 'https:') {
    return true;
  }

  return false;
}

/**
 * Extracts the Cache API name `engine-<folder>` from an engine asset pathname
 * under the Service Worker scope (e.g. `/engines/python-0.29.5/pyodide.asm.wasm`
 * -> `engine-python-0.29.5`), or returns `null` if not an engine asset path.
 */
export function parseEngineCacheName(
  pathname: string,
  scopePathname: string,
): string | null {
  const scope = normalizeScopePathname(scopePathname);
  const prefix = `${scope}engines/`;
  if (!pathname.startsWith(prefix)) {
    return null;
  }

  const rest = pathname.slice(prefix.length);
  if (!rest) {
    return null;
  }

  const rawSegments = rest.split('/');
  if (rawSegments.length < 2) {
    return null;
  }

  const decodedSegments: string[] = [];
  for (const rawSegment of rawSegments) {
    const segment = decodeAndValidateSegment(rawSegment);
    if (!segment) {
      return null;
    }
    decodedSegments.push(segment);
  }

  const folder = decodedSegments[0];
  if (!folder) {
    return null;
  }

  return `engine-${folder}`;
}

/**
 * Parses `${scopePathname}preview/<projectId>/<relPath...>` while validating that
 * neither `projectId` nor any path segment attempts traversal or uses backslashes.
 */
export function parsePreviewPath(
  pathname: string,
  scopePathname: string,
): ParsedPreviewPath | null {
  const scope = normalizeScopePathname(scopePathname);
  const prefix = `${scope}preview/`;
  if (!pathname.startsWith(prefix)) {
    return null;
  }

  const rest = pathname.slice(prefix.length);
  if (!rest) {
    return null;
  }

  const slashIdx = rest.indexOf('/');
  const rawProjectId = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const rawRelPath = slashIdx === -1 ? '' : rest.slice(slashIdx + 1);

  const projectId = decodeAndValidateSegment(rawProjectId);
  if (!projectId) {
    return null;
  }

  if (rawRelPath === '') {
    return { projectId, relPath: 'index.html' };
  }

  const rawSegments = rawRelPath.split('/');
  const decodedSegments: string[] = [];
  for (const rawSegment of rawSegments) {
    const segment = decodeAndValidateSegment(rawSegment);
    if (!segment) {
      return null;
    }
    decodedSegments.push(segment);
  }

  return {
    projectId,
    relPath: decodedSegments.join('/'),
  };
}
