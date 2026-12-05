import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePreviewPath } from '../../sw.helpers';
import { MemoryWorkspace } from '../workspace/memory';
import { WorkspacePathError } from '../workspace/path';
import type { Workspace } from '../workspace/types';
import {
  PREVIEW_READ_MESSAGE_TYPE,
  buildPreviewUrl,
  registerPreviewBridge,
  type PreviewReadResponse,
} from './sw-bridge';

function createMockServiceWorkerContainer() {
  const listeners = new Set<(event: MessageEvent<unknown>) => void>();

  const container = {
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === 'message' && typeof listener === 'function') {
        listeners.add(listener as (event: MessageEvent<unknown>) => void);
      }
    },
    removeEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
    ) {
      if (type === 'message' && typeof listener === 'function') {
        listeners.delete(listener as (event: MessageEvent<unknown>) => void);
      }
    },
    dispatchMessage(data: unknown, ports: MessagePort[] = []) {
      const event = { data, ports } as unknown as MessageEvent<unknown>;
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };

  return container;
}

function sendViaBridge(
  container: ReturnType<typeof createMockServiceWorkerContainer>,
  payload: unknown,
): Promise<PreviewReadResponse> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (ev: MessageEvent<PreviewReadResponse>) => {
      channel.port1.close();
      resolve(ev.data);
    };
    container.dispatchMessage(payload, [channel.port2]);
  });
}

describe('buildPreviewUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds root-relative preview URLs with default and nested entry paths', () => {
    expect(buildPreviewUrl('demo')).toBe('/preview/demo/index.html');
    expect(buildPreviewUrl('demo', '')).toBe('/preview/demo/index.html');
    expect(buildPreviewUrl('demo', 'pages/about.html')).toBe(
      '/preview/demo/pages/about.html',
    );
  });

  it('encodes special characters per segment and round-trips with parsePreviewPath', () => {
    const url = buildPreviewUrl('my app', 'sub dir/hello world.html', '/');
    expect(url).toBe('/preview/my%20app/sub%20dir/hello%20world.html');
    expect(parsePreviewPath(url, '/')).toEqual({
      projectId: 'my app',
      relPath: 'sub dir/hello world.html',
    });
  });

  it('resolves against subpath BASE_URL values with or without trailing slash', () => {
    expect(buildPreviewUrl('demo', 'index.html', '/pocket-ide/')).toBe(
      '/pocket-ide/preview/demo/index.html',
    );
    expect(buildPreviewUrl('demo', 'css/app.css', '/pocket-ide')).toBe(
      '/pocket-ide/preview/demo/css/app.css',
    );
  });

  it('rejects path traversal and unsafe project IDs or entry paths', () => {
    expect(() => buildPreviewUrl('', 'index.html')).toThrow(WorkspacePathError);
    expect(() => buildPreviewUrl('bad/id', 'index.html')).toThrow(
      WorkspacePathError,
    );
    expect(() => buildPreviewUrl('..', 'index.html')).toThrow(WorkspacePathError);
    expect(() => buildPreviewUrl('demo', '../secret.txt')).toThrow(
      WorkspacePathError,
    );
    expect(() => buildPreviewUrl('demo', 'sub/../../secret.txt')).toThrow(
      WorkspacePathError,
    );
    expect(() => buildPreviewUrl('demo', '/etc/passwd')).toThrow(
      WorkspacePathError,
    );
    expect(() => buildPreviewUrl('demo', 'sub\\file.html')).toThrow(
      WorkspacePathError,
    );
    expect(() => buildPreviewUrl('demo', '%2e%2e/secret.txt')).toThrow(
      WorkspacePathError,
    );
  });
});

describe('registerPreviewBridge', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns a safe no-op cleanup when navigator.serviceWorker is unavailable', () => {
    vi.stubGlobal('navigator', {});
    const ws = new MemoryWorkspace();
    const dispose = registerPreviewBridge(ws);
    expect(() => dispose()).not.toThrow();
  });

  it('serves project file bytes over MessageChannel and detaches cleanly on dispose', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    await ws.write('projects/web-app/index.html', '<h1>Hi</h1>');
    await ws.write(
      'projects/web-app/assets/pixel.bin',
      new Uint8Array([1, 2, 3, 4]),
    );

    const swContainer = createMockServiceWorkerContainer();
    vi.stubGlobal('navigator', { serviceWorker: swContainer });

    const dispose = registerPreviewBridge(ws);
    expect(swContainer.listenerCount()).toBe(1);

    const htmlReply = await sendViaBridge(swContainer, {
      type: PREVIEW_READ_MESSAGE_TYPE,
      projectId: 'web-app',
      relPath: 'index.html',
    });
    expect(htmlReply.ok).toBe(true);
    if (htmlReply.ok) {
      expect(new TextDecoder().decode(htmlReply.data)).toBe('<h1>Hi</h1>');
    }

    const binReply = await sendViaBridge(swContainer, {
      type: PREVIEW_READ_MESSAGE_TYPE,
      projectId: 'web-app',
      relPath: 'assets/pixel.bin',
    });
    expect(binReply.ok).toBe(true);
    if (binReply.ok) {
      expect(Array.from(binReply.data)).toEqual([1, 2, 3, 4]);
    }

    dispose();
    expect(swContainer.listenerCount()).toBe(0);
  });

  it('reports notFound: true for missing files and notFound: false for I/O errors or path traversal', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    await ws.write('projects/demo/index.html', '<p>ok</p>');

    const readSpy = vi.spyOn(ws, 'read');
    const swContainer = createMockServiceWorkerContainer();
    vi.stubGlobal('navigator', { serviceWorker: swContainer });

    const dispose = registerPreviewBridge(ws);

    const missingReply = await sendViaBridge(swContainer, {
      type: PREVIEW_READ_MESSAGE_TYPE,
      projectId: 'demo',
      relPath: 'missing.css',
    });
    expect(missingReply).toEqual({ ok: false, notFound: true });

    const traversalVectors: Array<{ projectId: unknown; relPath: unknown }> = [
      { projectId: 'demo', relPath: '../other/secret.txt' },
      { projectId: 'demo', relPath: 'sub/../../secret.txt' },
      { projectId: 'demo', relPath: '%2e%2e/secret.txt' },
      { projectId: 'demo', relPath: 'sub\\file.js' },
      { projectId: 'demo', relPath: '' },
      { projectId: '../demo', relPath: 'index.html' },
      { projectId: 'a/b', relPath: 'index.html' },
      { projectId: 123, relPath: 'index.html' },
    ];

    readSpy.mockClear();
    for (const vec of traversalVectors) {
      const reply = await sendViaBridge(swContainer, {
        type: PREVIEW_READ_MESSAGE_TYPE,
        ...vec,
      });
      expect(reply).toEqual({ ok: false, notFound: false });
    }
    expect(readSpy).not.toHaveBeenCalled();

    // Verify DOM NotFoundError handling as well as unexpected I/O failure
    const customWs = {
      ...ws,
      read: vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('Missing'), { name: 'NotFoundError' }))
        .mockRejectedValueOnce(Object.assign(new Error('Disk error'), { name: 'UnknownError' })),
    } as unknown as Workspace;

    dispose();
    const disposeCustom = registerPreviewBridge(customWs);

    expect(
      await sendViaBridge(swContainer, {
        type: PREVIEW_READ_MESSAGE_TYPE,
        projectId: 'demo',
        relPath: 'gone.html',
      }),
    ).toEqual({ ok: false, notFound: true });

    expect(
      await sendViaBridge(swContainer, {
        type: PREVIEW_READ_MESSAGE_TYPE,
        projectId: 'demo',
        relPath: 'index.html',
      }),
    ).toEqual({ ok: false, notFound: false });

    // Ignores unrelated message types safely
    expect(() =>
      swContainer.dispatchMessage({ type: 'other:event' }, []),
    ).not.toThrow();

    disposeCustom();
  });
});

describe('WebAdapter', () => {
  it('exposes metadata, zero external size, and always-installed status', async () => {
    const { WebAdapter } = await import('../../adapters/web/adapter');
    const adapter = new WebAdapter();

    expect(adapter.id).toBe('web');
    expect(adapter.displayNameKey).toBe('engine.web.name');
    expect(adapter.extensions).toEqual(['.html', '.htm', '.css', '.js', '.svg']);
    expect(adapter.version()).toBe('1.0.0');
    expect(await adapter.size()).toBe(0);
    expect(await adapter.isInstalled()).toBe(true);
    await expect(adapter.install()).resolves.toBeUndefined();
    await expect(adapter.remove()).resolves.toBeUndefined();
  });

  it('validates that the project entry HTML file exists and resolves with exitCode 0 or 1', async () => {
    const { WebAdapter } = await import('../../adapters/web/adapter');
    const adapter = new WebAdapter();
    const ws = new MemoryWorkspace();
    await ws.init();
    await ws.write('projects/site/index.html', '<h1>Hello</h1>');

    const stdout: string[] = [];
    const stderr: string[] = [];
    const okHandle = adapter.run(
      { id: 'site', entry: 'index.html' },
      ws,
      {
        onStdout: (chunk) => stdout.push(chunk),
        onStderr: (chunk) => stderr.push(chunk),
      },
    );
    expect(await okHandle.result).toEqual({ exitCode: 0 });
    expect(stderr).toEqual([]);

    const missingStderr: string[] = [];
    const diagnostics: unknown[] = [];
    const missingHandle = adapter.run(
      { id: 'site', entry: 'missing.html' },
      ws,
      {
        onStdout: () => {},
        onStderr: (chunk) => missingStderr.push(chunk),
        onDiagnostic: (diag) => diagnostics.push(diag),
      },
    );
    expect(await missingHandle.result).toEqual({ exitCode: 1 });
    expect(missingStderr.join('')).toContain('missing.html');
    expect(diagnostics.length).toBe(1);

    const traversalHandle = adapter.run(
      { id: 'site', entry: '../escape.html' },
      ws,
      {
        onStdout: () => {},
        onStderr: () => {},
      },
    );
    expect(await traversalHandle.result).toEqual({ exitCode: 1 });

    await ws.write('projects/site/pages/home.html', '<h1>Nested</h1>');
    const configHandle = adapter.run(
      {
        id: 'site',
        config: { name: 'Site', lang: 'web', entry: 'pages/home.html' },
      },
      ws,
      {
        onStdout: () => {},
        onStderr: () => {},
      },
    );
    expect(await configHandle.result).toEqual({ exitCode: 0 });

    const stoppedHandle = adapter.run(
      { id: 'site', entry: 'index.html' },
      ws,
      {
        onStdout: () => {},
        onStderr: () => {},
      },
    );
    stoppedHandle.stop();
    expect(await stoppedHandle.result).toEqual({ exitCode: 130, stopped: true });
  });
});


