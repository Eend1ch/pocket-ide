import { describe, expect, it, vi } from 'vitest';
import {
  getMimeTypeForPath,
  injectPreviewConsoleBridge,
  inlinePreviewLocalAssets,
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

describe('getMimeTypeForPath', () => {
  it('maps all supported web preview extensions case-insensitively', () => {
    expect(getMimeTypeForPath('index.html')).toBe('text/html; charset=utf-8');
    expect(getMimeTypeForPath('pages/ABOUT.HTM')).toBe('text/html; charset=utf-8');
    expect(getMimeTypeForPath('styles/main.css')).toBe('text/css; charset=utf-8');
    expect(getMimeTypeForPath('app.js')).toBe('application/javascript; charset=utf-8');
    expect(getMimeTypeForPath('lib/worker.mjs')).toBe(
      'application/javascript; charset=utf-8',
    );
    expect(getMimeTypeForPath('data.json')).toBe('application/json; charset=utf-8');
    expect(getMimeTypeForPath('logo.svg')).toBe('image/svg+xml');
    expect(getMimeTypeForPath('img/icon.png')).toBe('image/png');
    expect(getMimeTypeForPath('img/photo.jpg')).toBe('image/jpeg');
    expect(getMimeTypeForPath('img/photo.JPEG')).toBe('image/jpeg');
    expect(getMimeTypeForPath('img/anim.gif')).toBe('image/gif');
    expect(getMimeTypeForPath('img/hero.webp')).toBe('image/webp');
    expect(getMimeTypeForPath('favicon.ico')).toBe('image/x-icon');
    expect(getMimeTypeForPath('module.wasm')).toBe('application/wasm');
    expect(getMimeTypeForPath('notes.txt')).toBe('text/plain; charset=utf-8');
    expect(getMimeTypeForPath('README.md')).toBe('text/markdown; charset=utf-8');
    expect(getMimeTypeForPath('fonts/inter.woff2')).toBe('font/woff2');
    expect(getMimeTypeForPath('fonts/inter.woff')).toBe('font/woff');
    expect(getMimeTypeForPath('fonts/mono.ttf')).toBe('font/ttf');
  });

  it('ignores query/hash suffixes and directory dots and defaults unknown files to application/octet-stream', () => {
    expect(getMimeTypeForPath('app.js?t=123#main')).toBe(
      'application/javascript; charset=utf-8',
    );
    expect(getMimeTypeForPath('v1.0/readme')).toBe('application/octet-stream');
    expect(getMimeTypeForPath('archive.bin')).toBe('application/octet-stream');
    expect(getMimeTypeForPath('Makefile')).toBe('application/octet-stream');
  });
});

describe('injectPreviewConsoleBridge', () => {
  it('places the inline bridge right after <head> when present', () => {
    const html =
      '<!doctype html>\n<html lang="en">\n  <head data-test="1">\n    <title>Demo</title>\n  </head>\n  <body></body>\n</html>';
    const injected = injectPreviewConsoleBridge(html);
    const headEnd = injected.indexOf('<head data-test="1">') + '<head data-test="1">'.length;
    expect(injected.slice(headEnd).startsWith('<script>')).toBe(true);
    expect(injected).toContain('<title>Demo</title>');
    expect(injected).toContain('pocket-ide:preview-console');
  });

  it('places the inline bridge after <!doctype ...> when <head> is absent and ignores <header>', () => {
    const html = '<!DOCTYPE html>\n<header>Banner</header><main>Hi</main>';
    const injected = injectPreviewConsoleBridge(html);
    const doctypeEnd = '<!DOCTYPE html>'.length;
    expect(injected.slice(doctypeEnd).startsWith('<script>')).toBe(true);
    expect(injected).toContain('<header>Banner</header>');
  });

  it('prepends at the start of HTML when neither <head> nor <!doctype> exists', () => {
    const html = '<div>Fragment</div>';
    const injected = injectPreviewConsoleBridge(html);
    expect(injected.startsWith('<script>')).toBe(true);
    expect(injected.endsWith('<div>Fragment</div>')).toBe(true);
  });

  it('executes in DOM and forwards console levels, primitives, Errors, circular objects, window.onerror, and unhandledrejection', async () => {
    interface JsdomWindowLike {
      console: Console;
      onerror: ((...args: unknown[]) => unknown) | null;
      Event: typeof Event;
      ErrorEvent: typeof ErrorEvent;
      dispatchEvent: (ev: Event) => boolean;
      close: () => void;
    }
    interface JsdomModule {
      VirtualConsole: new () => unknown;
      JSDOM: new (
        html: string,
        opts: {
          url: string;
          runScripts: 'dangerously';
          virtualConsole: unknown;
          beforeParse: (win: JsdomWindowLike) => void;
        },
      ) => { window: JsdomWindowLike };
    }

    const jsdomSpec = 'jsdom';
    const { JSDOM, VirtualConsole } = (await import(
      /* @vite-ignore */ jsdomSpec
    )) as JsdomModule;

    const html = injectPreviewConsoleBridge(
      '<!doctype html><html><head></head><body></body></html>',
    );
    const scriptStart = html.indexOf('<script>') + '<script>'.length;
    const scriptEnd = html.indexOf('</script>');
    expect(scriptStart).toBeGreaterThan('<script>'.length);
    expect(scriptEnd).toBeGreaterThan(scriptStart);
    expect(html.slice(scriptStart, scriptEnd).toLowerCase()).not.toContain('</script');

    const posted: Array<{ payload: Record<string, unknown>; targetOrigin: string }> = [];
    const virtualConsole = new VirtualConsole();

    const dom = new JSDOM(html, {
      url: 'https://pocket.example/preview/demo/index.html',
      runScripts: 'dangerously',
      virtualConsole,
      beforeParse(win: JsdomWindowLike) {
        const fakeParent = {
          postMessage(payload: Record<string, unknown>, targetOrigin: string) {
            posted.push({ payload, targetOrigin });
          },
        };
        Object.defineProperty(win, 'parent', {
          value: fakeParent,
          configurable: true,
        });
      },
    });

    const win = dom.window;

    win.console.log('hello', 42, true, null, undefined, 9n, Symbol('sym'));
    win.console.info('info msg');
    win.console.warn('warn msg');

    const shared = { ok: true };
    const circular: Record<string, unknown> = { name: 'node', sharedA: shared, sharedB: shared };
    circular.self = circular;
    const circArr: unknown[] = [1];
    circArr.push(circArr);
    const nullProto = Object.create(null) as Record<string, unknown>;
    nullProto.k = 'v';
    const err = new TypeError('bad value');
    const webkitErr = new RangeError('out of bounds');
    webkitErr.stack = 'global code@https://pocket.example/preview/demo/app.js:4:1';
    win.console.error(err, circular, circArr, nullProto, webkitErr);

    expect(posted.length).toBe(4);
    expect(posted[0]).toEqual({
      targetOrigin: 'https://pocket.example',
      payload: {
        type: 'pocket-ide:preview-console',
        level: 'log',
        args: ['hello', '42', 'true', 'null', 'undefined', '9n', 'Symbol(sym)'],
        file: undefined,
        line: undefined,
      },
    });
    expect(posted[1]?.payload.level).toBe('info');
    expect(posted[1]?.payload.args).toEqual(['info msg']);
    expect(posted[2]?.payload.level).toBe('warn');
    expect(posted[2]?.payload.args).toEqual(['warn msg']);

    expect(posted[3]?.payload.level).toBe('error');
    const errorArgs = posted[3]?.payload.args as string[];
    expect(errorArgs[0]).toContain('TypeError: bad value');
    expect(errorArgs[1]).toContain('"self":"[Circular]"');
    expect(errorArgs[1]).toContain('"sharedA":{"ok":true}');
    expect(errorArgs[1]).toContain('"sharedB":{"ok":true}');
    expect(errorArgs[2]).toBe('[1,"[Circular]"]');
    expect(errorArgs[3]).toBe('{"k":"v"}');
    expect(errorArgs[4]).toContain('RangeError: out of bounds');
    expect(errorArgs[4]).toContain('global code@');

    // Trigger window.onerror directly (5-arg browser signature)
    const runtimeErr = new ReferenceError('x is not defined');
    win.onerror?.('Uncaught ReferenceError: x is not defined', 'app.js', 17, 3, runtimeErr);
    expect(posted[4]?.payload.level).toBe('error');
    expect((posted[4]?.payload.args as string[])[0]).toContain(
      'ReferenceError: x is not defined',
    );
    expect(posted[4]?.payload.file).toBe('app.js');
    expect(posted[4]?.payload.line).toBe(17);

    // Trigger unhandledrejection
    const rejectionEvent = new win.Event('unhandledrejection') as Event & {
      reason?: unknown;
    };
    Object.defineProperty(rejectionEvent, 'reason', {
      value: new Error('async failure'),
    });
    win.dispatchEvent(rejectionEvent);

    expect(posted[5]?.payload.level).toBe('error');
    expect((posted[5]?.payload.args as string[])[0]).toContain('Error: async failure');
    expect(posted[5]?.targetOrigin).toBe('https://pocket.example');

    // Also verify ErrorEvent dispatch unpacking via window.onerror
    const errEvent = new win.ErrorEvent('error', {
      message: 'Syntax boom',
      filename: 'broken.js',
      lineno: 4,
      colno: 2,
      error: new SyntaxError('Unexpected token'),
    });
    const spyOnError = vi.spyOn(win, 'onerror' as never);
    win.onerror?.(errEvent);
    expect(spyOnError).toHaveBeenCalledTimes(1);
    expect(posted[6]?.payload.level).toBe('error');
    expect((posted[6]?.payload.args as string[])[0]).toContain(
      'SyntaxError: Unexpected token',
    );
    expect(posted[6]?.payload.file).toBe('broken.js');
    expect(posted[6]?.payload.line).toBe(4);

    dom.window.close();
  });
});

describe('inlinePreviewLocalAssets', () => {
  it('inlines local stylesheets, scripts, and images while ignoring external or escaping paths', async () => {
    const enc = new TextEncoder();
    const files: Record<string, Uint8Array> = {
      'styles.css': enc.encode('.card { border-radius: 18px; }'),
      'app.js': enc.encode('console.log("ok</script>");'),
      'img/logo.svg': enc.encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    };
    const readAsset = async (relPath: string): Promise<Uint8Array | null> =>
      files[relPath] ?? null;

    const html = [
      '<!doctype html><html><head>',
      '<link rel="stylesheet" href="./styles.css?v=1" />',
      '<link rel="stylesheet" href="https://cdn.example.com/a.css" />',
      '<link rel="stylesheet" href="../outside.css" />',
      '</head><body>',
      '<img class="logo" src="img/logo.svg" alt="logo">',
      '<img src="data:image/png;base64,AA==">',
      '<img src="https://example.com/pic.png">',
      '<script type="module" src="./app.js"></script>',
      '<script src="//cdn.example.com/lib.js"></script>',
      '</body></html>',
    ].join('\n');

    const result = await inlinePreviewLocalAssets(html, 'index.html', readAsset);
    expect(result).toContain('<style>.card { border-radius: 18px; }</style>');
    expect(result).toContain('href="https://cdn.example.com/a.css"');
    expect(result).toContain('href="../outside.css"');
    expect(result).toContain('src="data:image/svg+xml;base64,');
    expect(result).toContain('src="data:image/png;base64,AA=="');
    expect(result).toContain('src="https://example.com/pic.png"');
    expect(result).toContain('<script type="module">console.log("ok<\\/script>");</script>');
    expect(result).toContain('src="//cdn.example.com/lib.js"');
  });
});

