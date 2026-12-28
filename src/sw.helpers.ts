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

export const WORKER_CSP_POLICY =
  "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob:; connect-src 'self' data: blob:; worker-src 'self' blob:;";

export function isWorkerAssetUrl(requestUrl: string): boolean {
  try {
    const pathname = new URL(requestUrl).pathname;
    return /\/assets\/[^/]*worker[^/]*\.js$/i.test(pathname);
  } catch {
    return false;
  }
}

/**
 * Clones a Response and adds COOP/COEP/CORP isolation headers required for
 * SharedArrayBuffer support (including Safari/WebKit's require-corp policy).
 * For dedicated Vite worker scripts, also sets a worker-scoped CSP so embedded
 * sandboxed runtimes (e.g. TypeScript/Python) function without relaxing page CSP.
 */
export function withIsolationHeaders(
  response: Response,
  requestUrl?: string,
  options?: { corp?: 'same-origin' | 'cross-origin' },
): Response {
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
  headers.set('Cross-Origin-Resource-Policy', options?.corp ?? 'same-origin');
  if (requestUrl && isWorkerAssetUrl(requestUrl)) {
    headers.set('Content-Security-Policy', WORKER_CSP_POLICY);
  }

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

const PREVIEW_MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

/**
 * Resolves the Content-Type header value for a preview file path.
 */
export function getMimeTypeForPath(relPath: string): string {
  const withoutQuery = relPath.split('?')[0]?.split('#')[0] ?? relPath;
  const lastSlash = withoutQuery.lastIndexOf('/');
  const fileName =
    lastSlash === -1 ? withoutQuery : withoutQuery.slice(lastSlash + 1);
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx === -1) {
    return 'application/octet-stream';
  }
  const ext = fileName.slice(dotIdx).toLowerCase();
  return PREVIEW_MIME_TYPES[ext] ?? 'application/octet-stream';
}

const HEAD_OPEN_TAG_RE = /<head(?:\s[^>]*)?>/i;
const DOCTYPE_TAG_RE = /<!doctype\b[^>]*>/i;

const PREVIEW_CONSOLE_BRIDGE_SCRIPT =
  '<script>(function(){' +
  'if(typeof window==="undefined"||window.__pocketIdePreviewBridge)return;' +
  'window.__pocketIdePreviewBridge=true;' +
  'function isErr(v){return!!v&&typeof v==="object"&&(v instanceof Error||Object.prototype.toString.call(v)==="[object Error]");}' +
  'function fmtErr(e){try{var n=e.name?String(e.name):"Error";var m=e.message?String(e.message):"";var h=m?n+": "+m:n;var s=typeof e.stack==="string"?e.stack:"";return s?(s.indexOf(h)===0?s:h+"\\n"+s):h;}catch(_){return"Error";}}' +
  'function fmtObj(v){var st=[];try{var out=JSON.stringify(v,function(k,val){' +
  'if(typeof val==="bigint")return val.toString()+"n";' +
  'if(typeof val==="function")return"[Function"+(val.name?": "+val.name:"")+"]";' +
  'if(typeof val==="symbol")return val.toString();' +
  'if(typeof val==="undefined")return k===""?"undefined":undefined;' +
  'if(val instanceof RegExp)return val.toString();' +
  'if(isErr(val))return fmtErr(val);' +
  'if(typeof Element!=="undefined"&&val instanceof Element)return"<"+val.tagName.toLowerCase()+">";' +
  'if(val!==null&&typeof val==="object"){' +
  'var idx=st.indexOf(this);if(idx!==-1){st.length=idx+1;}else{st.push(this);}' +
  'if(st.indexOf(val)!==-1)return"[Circular]";' +
  '}' +
  'return val;' +
  '});if(out!==undefined)return out;}catch(_){}try{return String(v);}catch(_){return"[Unserializable]";}}' +
  'function fmt(v){try{' +
  'if(typeof v==="string")return v;' +
  'if(v===null)return"null";' +
  'if(v===undefined)return"undefined";' +
  'var tp=typeof v;' +
  'if(tp==="number"||tp==="boolean")return String(v);' +
  'if(tp==="bigint")return v.toString()+"n";' +
  'if(tp==="symbol")return v.toString();' +
  'if(tp==="function")return"[Function"+(v.name?": "+v.name:"")+"]";' +
  'if(isErr(v))return fmtErr(v);' +
  'if(v instanceof RegExp)return v.toString();' +
  'return fmtObj(v);' +
  '}catch(_){return"[Unserializable]";}}' +
  'function send(level,args,file,line){try{' +
  'if(!window.parent||typeof window.parent.postMessage!=="function")return;' +
  'var targetOrigin=window.location&&window.location.origin&&window.location.origin!=="null"?window.location.origin:"*";' +
  'window.parent.postMessage({type:"pocket-ide:preview-console",level:level,args:args,file:file,line:line},targetOrigin);' +
  '}catch(_){}}' +
  'var lvls=["log","info","warn","error"];' +
  'for(var i=0;i<lvls.length;i++){(function(lvl){' +
  'if(typeof console==="undefined"||!console)return;' +
  'var orig=typeof console[lvl]==="function"?console[lvl]:null;' +
  'console[lvl]=function(){' +
  'var args=[];for(var j=0;j<arguments.length;j++)args.push(fmt(arguments[j]));' +
  'send(lvl,args,undefined,undefined);' +
  'if(orig)return orig.apply(console,arguments);' +
  '};' +
  '})(lvls[i]);}' +
  'var prevErr=window.onerror;' +
  'window.onerror=function(msg,src,line,col,err){' +
  'if(msg&&typeof msg==="object"&&arguments.length===1&&("filename"in msg||"lineno"in msg||"colno"in msg)){' +
  'err=msg.error;src=msg.filename;line=msg.lineno;msg=msg.message;' +
  '}' +
  'var text=err!==undefined&&err!==null?fmt(err):fmt(msg);' +
  'var file=typeof src==="string"&&src.length>0?src:undefined;' +
  'var ln=typeof line==="number"&&line>0?line:undefined;' +
  'send("error",[text],file,ln);' +
  'if(typeof prevErr==="function")return prevErr.apply(this,arguments);' +
  'return false;' +
  '};' +
  'window.addEventListener("unhandledrejection",function(ev){' +
  'var reason=ev&&"reason"in ev?ev.reason:"Unhandled promise rejection";' +
  'send("error",[fmt(reason)],undefined,undefined);' +
  '});' +
  '})();</script>';

/**
 * Injects the PocketIDE preview console forwarding script into an HTML document
 * immediately after `<head>` (or after `<!doctype ...>`, or at the start).
 */
export function injectPreviewConsoleBridge(html: string): string {
  const headMatch = HEAD_OPEN_TAG_RE.exec(html);
  if (headMatch) {
    const insertAt = headMatch.index + headMatch[0].length;
    return `${html.slice(0, insertAt)}${PREVIEW_CONSOLE_BRIDGE_SCRIPT}${html.slice(insertAt)}`;
  }

  const doctypeMatch = DOCTYPE_TAG_RE.exec(html);
  if (doctypeMatch) {
    const insertAt = doctypeMatch.index + doctypeMatch[0].length;
    return `${html.slice(0, insertAt)}${PREVIEW_CONSOLE_BRIDGE_SCRIPT}${html.slice(insertAt)}`;
  }

  return `${PREVIEW_CONSOLE_BRIDGE_SCRIPT}${html}`;
}

const EXTERNAL_ASSET_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

function resolveRelativeAssetPath(baseRelPath: string, rawRef: string): string | null {
  const cleaned = rawRef.trim().split('#')[0]?.split('?')[0] ?? '';
  if (!cleaned || EXTERNAL_ASSET_RE.test(cleaned) || cleaned.startsWith('/')) {
    return null;
  }

  const baseDirParts = baseRelPath.split('/').slice(0, -1).filter(Boolean);
  const stack = [...baseDirParts];
  for (const part of cleaned.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    const decoded = decodeAndValidateSegment(part);
    if (!decoded) return null;
    stack.push(decoded);
  }
  return stack.length > 0 ? stack.join('/') : null;
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function getAttrValue(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`]+))', 'i');
  const m = re.exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

async function replaceAsync(
  input: string,
  regex: RegExp,
  replacer: (...args: string[]) => Promise<string>,
): Promise<string> {
  const matches: Array<{ start: number; end: number; promise: Promise<string> }> = [];
  for (const match of input.matchAll(regex)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    matches.push({ start, end, promise: replacer(...match) });
  }
  if (matches.length === 0) return input;
  const resolved = await Promise.all(matches.map((m) => m.promise));
  let out = '';
  let cursor = 0;
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i]!;
    out += input.slice(cursor, m.start) + resolved[i]!;
    cursor = m.end;
  }
  return out + input.slice(cursor);
}

/**
 * Inlines project-local stylesheets, scripts, and images into preview HTML so
 * sandboxed opaque-origin iframes (without allow-same-origin) work completely.
 */
export async function inlinePreviewLocalAssets(
  html: string,
  baseRelPath: string,
  readAsset: (relPath: string) => Promise<Uint8Array | null>,
): Promise<string> {
  const decoder = new TextDecoder();

  let out = await replaceAsync(html, /<link\b[^>]*>/gi, async (tag) => {
    const rel = getAttrValue(tag, 'rel');
    if (!rel || !rel.toLowerCase().split(/\s+/).includes('stylesheet')) return tag;
    const href = getAttrValue(tag, 'href');
    if (!href) return tag;
    const assetPath = resolveRelativeAssetPath(baseRelPath, href);
    if (!assetPath) return tag;
    const bytes = await readAsset(assetPath);
    if (!bytes) return tag;
    const css = decoder.decode(bytes).replace(/<\/style/gi, '<\\/style');
    return `<style>${css}</style>`;
  });

  out = await replaceAsync(
    out,
    /<script\b([^>]*)>\s*<\/script\s*>/gi,
    async (full, attrs = '') => {
      const src = getAttrValue(attrs, 'src');
      if (!src) return full;
      const assetPath = resolveRelativeAssetPath(baseRelPath, src);
      if (!assetPath) return full;
      const bytes = await readAsset(assetPath);
      if (!bytes) return full;
      const code = decoder.decode(bytes).replace(/<\/script/gi, '<\\/script');
      const keptAttrs = attrs
        .replace(/\s+\b(?:src|integrity)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/gi, '')
        .trim();
      return `<script${keptAttrs ? ` ${keptAttrs}` : ''}>${code}</script>`;
    },
  );

  out = await replaceAsync(out, /<img\b[^>]*>/gi, async (tag) => {
    const src = getAttrValue(tag, 'src');
    if (!src) return tag;
    const assetPath = resolveRelativeAssetPath(baseRelPath, src);
    if (!assetPath) return tag;
    const bytes = await readAsset(assetPath);
    if (!bytes) return tag;
    const mime = getMimeTypeForPath(assetPath);
    const dataUri = `data:${mime};base64,${encodeBytesToBase64(bytes)}`;
    return tag.replace(
      /\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/i,
      () => `src="${dataUri}"`,
    );
  });

  return out;
}

