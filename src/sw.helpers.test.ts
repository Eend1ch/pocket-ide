import { describe, expect, it } from 'vitest';
import {
  parseEngineCacheName,
  parsePreviewPath,
  shouldSkipFetch,
  withIsolationHeaders,
} from './sw.helpers';

describe('withIsolationHeaders', () => {
  it('adds COOP, COEP (require-corp), and CORP headers to normal responses while preserving body and metadata', async () => {
    const original = new Response('console.log("ok")', {
      status: 200,
      statusText: 'OK',
      headers: {
        'Content-Type': 'application/javascript; charset=utf-8',
        'X-Custom': 'kept',
      },
    });

    const isolated = withIsolationHeaders(original);

    expect(isolated).not.toBe(original);
    expect(isolated.status).toBe(200);
    expect(isolated.statusText).toBe('OK');
    expect(isolated.headers.get('Content-Type')).toBe(
      'application/javascript; charset=utf-8',
    );
    expect(isolated.headers.get('X-Custom')).toBe('kept');
    expect(isolated.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(isolated.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
    expect(isolated.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(await isolated.text()).toBe('console.log("ok")');
  });

  it('handles 204 and 404 responses cleanly', async () => {
    const empty204 = new Response(null, { status: 204, statusText: 'No Content' });
    const isolated204 = withIsolationHeaders(empty204);
    expect(isolated204.status).toBe(204);
    expect(isolated204.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');

    const notFound = new Response('Not found', { status: 404, statusText: 'Not Found' });
    const isolated404 = withIsolationHeaders(notFound);
    expect(isolated404.status).toBe(404);
    expect(isolated404.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(await isolated404.text()).toBe('Not found');
  });

  it('returns status 0 error responses unchanged', () => {
    const errResp = Response.error();
    expect(errResp.status).toBe(0);

    const result = withIsolationHeaders(errResp);
    expect(result).toBe(errResp);
  });

  it('returns opaque and opaqueredirect responses unchanged without throwing', () => {
    const opaqueResp = {
      status: 0,
      statusText: '',
      type: 'opaque',
      headers: new Headers(),
      body: null,
    } as unknown as Response;

    const opaqueRedirectResp = {
      status: 0,
      statusText: '',
      type: 'opaqueredirect',
      headers: new Headers(),
      body: null,
    } as unknown as Response;

    expect(withIsolationHeaders(opaqueResp)).toBe(opaqueResp);
    expect(withIsolationHeaders(opaqueRedirectResp)).toBe(opaqueRedirectResp);
  });
});

describe('shouldSkipFetch', () => {
  it('allows standard GET and HEAD http/https requests', () => {
    expect(shouldSkipFetch(new Request('https://example.com/index.html', { method: 'GET' }))).toBe(
      false,
    );
    expect(shouldSkipFetch(new Request('http://127.0.0.1:4173/sw.js', { method: 'HEAD' }))).toBe(
      false,
    );
  });

  it('allows only-if-cached when mode is same-origin', () => {
    const req = new Request('https://example.com/assets/app.js', {
      method: 'GET',
      cache: 'only-if-cached',
      mode: 'same-origin',
    });
    expect(shouldSkipFetch(req)).toBe(false);
  });

  it('skips only-if-cached when mode is not same-origin', () => {
    for (const mode of ['no-cors', 'cors', 'navigate'] as const) {
      const req = {
        url: 'https://example.com/',
        method: 'GET',
        cache: 'only-if-cached',
        mode,
      } as unknown as Request;
      expect(shouldSkipFetch(req)).toBe(true);
    }
  });

  it('skips non-GET and non-HEAD methods', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(
        shouldSkipFetch(new Request('https://example.com/api', { method })),
      ).toBe(true);
    }
  });

  it('skips non-http(s) protocols and invalid URLs', () => {
    for (const url of [
      'chrome-extension://abcdef/script.js',
      'safari-web-extension://1234/page.html',
      'data:text/plain,hello',
      'blob:https://example.com/1234-5678',
      'about:blank',
      'file:///tmp/index.html',
      'not-a-valid-url',
    ]) {
      const req = {
        url,
        method: 'GET',
        cache: 'default',
        mode: 'cors',
      } as unknown as Request;
      expect(shouldSkipFetch(req)).toBe(true);
    }
  });
});

describe('parseEngineCacheName', () => {
  it('parses engine cache names at root scope', () => {
    expect(parseEngineCacheName('/engines/python-0.29.5/pyodide.asm.wasm', '/')).toBe(
      'engine-python-0.29.5',
    );
    expect(
      parseEngineCacheName('/engines/python-0.29.5/lib/python3.12/site.py', '/'),
    ).toBe('engine-python-0.29.5');
    expect(parseEngineCacheName('/engines/clang-19.1.0/clang.wasm', '/')).toBe(
      'engine-clang-19.1.0',
    );
  });

  it('parses engine cache names under subpath scope (/pocket-ide/)', () => {
    expect(
      parseEngineCacheName(
        '/pocket-ide/engines/typescript-0.28.2/esbuild.wasm',
        '/pocket-ide/',
      ),
    ).toBe('engine-typescript-0.28.2');
    expect(
      parseEngineCacheName(
        '/pocket-ide/engines/typescript-0.28.2/esbuild.wasm',
        '/pocket-ide',
      ),
    ).toBe('engine-typescript-0.28.2');
  });

  it('returns null for non-engine paths, out-of-scope paths, or incomplete engine paths', () => {
    expect(parseEngineCacheName('/assets/index-abc.js', '/')).toBeNull();
    expect(parseEngineCacheName('/preview/demo/index.html', '/')).toBeNull();
    expect(
      parseEngineCacheName('/engines/python-0.29.5/pyodide.asm.wasm', '/pocket-ide/'),
    ).toBeNull();
    expect(parseEngineCacheName('/engines/', '/')).toBeNull();
    expect(parseEngineCacheName('/engines/python-0.29.5', '/')).toBeNull();
    expect(parseEngineCacheName('/engines/python-0.29.5/', '/')).toBeNull();
  });

  it('rejects path traversal and unsafe characters in engine paths', () => {
    expect(parseEngineCacheName('/engines/../assets/app.js', '/')).toBeNull();
    expect(parseEngineCacheName('/engines/./python-0.29.5/a.js', '/')).toBeNull();
    expect(parseEngineCacheName('/engines/python-0.29.5/../secret.js', '/')).toBeNull();
    expect(
      parseEngineCacheName('/engines/python-0.29.5/%2e%2e/secret.js', '/'),
    ).toBeNull();
    expect(parseEngineCacheName('/engines/python-0.29.5/sub\\file.wasm', '/')).toBeNull();
    expect(parseEngineCacheName('/engines/python-0.29.5//file.wasm', '/')).toBeNull();
    expect(parseEngineCacheName('/engines/python-0.29.5/%E0%A4%A/a.js', '/')).toBeNull();
  });
});

describe('parsePreviewPath', () => {
  it('parses valid preview paths at root scope', () => {
    expect(parsePreviewPath('/preview/demo/index.html', '/')).toEqual({
      projectId: 'demo',
      relPath: 'index.html',
    });
    expect(parsePreviewPath('/preview/demo/css/styles.css', '/')).toEqual({
      projectId: 'demo',
      relPath: 'css/styles.css',
    });
    expect(parsePreviewPath('/preview/demo/', '/')).toEqual({
      projectId: 'demo',
      relPath: 'index.html',
    });
    expect(parsePreviewPath('/preview/demo', '/')).toEqual({
      projectId: 'demo',
      relPath: 'index.html',
    });
  });

  it('parses valid preview paths under subpath scope (/pocket-ide/)', () => {
    expect(
      parsePreviewPath('/pocket-ide/preview/my-site/scripts/app.js', '/pocket-ide/'),
    ).toEqual({
      projectId: 'my-site',
      relPath: 'scripts/app.js',
    });
    expect(parsePreviewPath('/pocket-ide/preview/my-site/', '/pocket-ide/')).toEqual({
      projectId: 'my-site',
      relPath: 'index.html',
    });
    expect(parsePreviewPath('/pocket-ide/preview/my-site/', '/pocket-ide')).toEqual({
      projectId: 'my-site',
      relPath: 'index.html',
    });
  });

  it('decodes safe percent-encoded characters in projectId and relPath', () => {
    expect(parsePreviewPath('/preview/my%20app/sub%20dir/page.html', '/')).toEqual({
      projectId: 'my app',
      relPath: 'sub dir/page.html',
    });
  });

  it('returns null for non-preview, out-of-scope, or missing projectId paths', () => {
    expect(parsePreviewPath('/assets/main.js', '/')).toBeNull();
    expect(parsePreviewPath('/preview', '/')).toBeNull();
    expect(parsePreviewPath('/preview/', '/')).toBeNull();
    expect(parsePreviewPath('/preview//index.html', '/')).toBeNull();
    expect(parsePreviewPath('/preview/demo/index.html', '/pocket-ide/')).toBeNull();
    expect(parsePreviewPath('/other/preview/demo/index.html', '/pocket-ide/')).toBeNull();
  });

  it('rejects path traversal, dot segments, backslashes, empty segments, and malformed encoding', () => {
    const invalidPaths = [
      '/preview/../secret/index.html',
      '/preview/./demo/index.html',
      '/preview/..',
      '/preview/.',
      '/preview/demo/../other/index.html',
      '/preview/demo/./index.html',
      '/preview/demo/sub/../app.js',
      '/preview/demo/%2e%2e/secret.txt',
      '/preview/demo/%2E%2E/secret.txt',
      '/preview/demo/%2e/index.html',
      '/preview/%2e%2e/index.html',
      '/preview/de\\mo/index.html',
      '/preview/demo/sub\\file.js',
      '/preview/demo/sub%5cfile.js',
      '/preview/demo/sub%2ffile.js',
      '/preview/demo/a//b.js',
      '/preview/demo/sub/',
      '/preview/demo/file%00.html',
      '/preview/demo/%E0%A4%A',
    ];

    for (const badPath of invalidPaths) {
      expect(parsePreviewPath(badPath, '/'), badPath).toBeNull();
      expect(parsePreviewPath(`/pocket-ide${badPath}`, '/pocket-ide/'), badPath).toBeNull();
    }
  });
});
