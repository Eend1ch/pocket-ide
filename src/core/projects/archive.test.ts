import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MetaStore } from '../meta/store';
import { MemoryWorkspace } from '../workspace/memory';
import {
  buildAllProjectsZipBytes,
  buildProjectZipBytes,
  exportAllProjectsZip,
  exportFile,
  exportProjectZip,
  importFilesOrZip,
  importZipAsNewProject,
  sanitizeArchiveEntryPath,
  triggerDownloadOrShare,
} from './archive';
import { createProjectFromTemplate, readProjectConfig } from './manager';

describe('project archive import/export', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sanitizes archive paths and skips OS junk and traversal vectors', () => {
    expect(sanitizeArchiveEntryPath('src/main.cpp')).toBe('src/main.cpp');
    expect(sanitizeArchiveEntryPath('__MACOSX/._main.py')).toBeNull();
    expect(sanitizeArchiveEntryPath('sub/__MACOSX/file')).toBeNull();
    expect(sanitizeArchiveEntryPath('.DS_Store')).toBeNull();
    expect(sanitizeArchiveEntryPath('src/.DS_Store')).toBeNull();
    expect(sanitizeArchiveEntryPath('src/')).toBeNull();
    expect(sanitizeArchiveEntryPath('/etc/passwd')).toBeNull();
    expect(sanitizeArchiveEntryPath('../secret.txt')).toBeNull();
    expect(sanitizeArchiveEntryPath('a/../../secret.txt')).toBeNull();
    expect(sanitizeArchiveEntryPath('./main.py')).toBeNull();
    expect(sanitizeArchiveEntryPath('src\\main.cpp')).toBeNull();
    expect(sanitizeArchiveEntryPath('src/a\0b.txt')).toBeNull();
    expect(sanitizeArchiveEntryPath('src/%2e%2e/secret.txt')).toBeNull();
  });

  it('imports multiple regular files and sanitized zip entries into a project', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    const project = await createProjectFromTemplate(ws, metaStore, {
      name: 'Target',
      templateId: 'empty',
    });

    const regularFile = new File(['print("ok")\n'], 'helper.py', {
      type: 'text/plain',
    });

    const maliciousZipBytes = zipSync({
      '__MACOSX/._helper.py': strToU8('junk'),
      '.DS_Store': strToU8('junk'),
      '../../escaped.txt': strToU8('evil'),
      '/etc/passwd': strToU8('evil'),
      'src/a\\b.txt': strToU8('evil'),
      'src/%2e%2e/evil.txt': strToU8('evil'),
      'src/module.py': strToU8('VALUE = 42\n'),
      'data/items.json': strToU8('[1, 2, 3]'),
    });

    const zipFile = new File(
      [new Uint8Array(maliciousZipBytes)],
      'bundle.zip',
      { type: 'application/zip' },
    );

    const count = await importFilesOrZip(ws, project.id, [
      regularFile,
      zipFile,
    ]);

    expect(count).toBe(3);
    expect(await ws.readText(`projects/${project.id}/helper.py`)).toBe(
      'print("ok")\n',
    );
    expect(await ws.readText(`projects/${project.id}/src/module.py`)).toBe(
      'VALUE = 42\n',
    );
    expect(await ws.readText(`projects/${project.id}/data/items.json`)).toBe(
      '[1, 2, 3]',
    );

    // Ensure unsafe paths never landed anywhere in workspace.
    expect(await ws.exists('escaped.txt')).toBe(false);
    expect(await ws.exists('etc/passwd')).toBe(false);
    expect(await ws.exists(`projects/${project.id}/.DS_Store`)).toBe(false);
    expect(await ws.exists(`projects/${project.id}/__MACOSX`)).toBe(false);
  });

  it('imports a zip as a new project with or without project.json', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    // Case 1: Zip without project.json infers Python from .py files.
    const inferredZip = zipSync({
      'main.py': strToU8('print("inferred")\n'),
      'utils.py': strToU8('def x(): return 1\n'),
    });
    const pyMeta = await importZipAsNewProject(
      ws,
      metaStore,
      new File([new Uint8Array(inferredZip)], 'My Python Script.zip'),
    );
    expect(pyMeta.name).toBe('My Python Script');
    expect(pyMeta.lang).toBe('python');
    expect(pyMeta.openFile).toBe('main.py');
    expect((await readProjectConfig(ws, pyMeta.id)).entry).toBe('main.py');

    // Case 2: Zip wrapped inside a single root folder containing project.json.
    const wrappedZip = zipSync({
      'cpp-demo/project.json': strToU8(
        JSON.stringify({
          name: 'Wrapped C++',
          lang: 'cpp',
          entry: 'src/main.cpp',
          sources: ['src/**/*.cpp'],
          include: ['include'],
          flags: ['-std=c++20', '-O1'],
        }),
      ),
      'cpp-demo/include/math.hpp': strToU8('#pragma once\nint add(int a, int b);\n'),
      'cpp-demo/src/main.cpp': strToU8('#include "math.hpp"\nint main() { return 0; }\n'),
    });

    const cppMeta = await importZipAsNewProject(
      ws,
      metaStore,
      new File([new Uint8Array(wrappedZip)], 'ignored-name.zip'),
    );
    expect(cppMeta.name).toBe('Wrapped C++');
    expect(cppMeta.lang).toBe('cpp');
    expect(await ws.readText(`projects/${cppMeta.id}/include/math.hpp`)).toContain(
      'int add(int a, int b);',
    );
  });

  it('round-trips single project and all-projects zip archives cleanly', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    const p1 = await createProjectFromTemplate(ws, metaStore, {
      name: 'Web Site',
      templateId: 'web',
    });
    const p2 = await createProjectFromTemplate(ws, metaStore, {
      name: 'Multi C++',
      templateId: 'cpp-multifile',
    });

    const singleZip = await buildProjectZipBytes(ws, p2.id);
    const unzippedSingle = unzipSync(singleZip);
    expect(Object.keys(unzippedSingle).sort()).toEqual([
      'include/utils.hpp',
      'project.json',
      'src/greeter.cpp',
      'src/main.cpp',
      'src/math_utils.cpp',
    ]);
    expect(strFromU8(unzippedSingle['src/main.cpp']!)).toContain(
      'format_banner',
    );

    // Import exported zip into a brand new Workspace + MetaStore.
    const ws2 = new MemoryWorkspace();
    await ws2.init();
    const metaStore2 = new MetaStore({ forceMemory: true });
    await metaStore2.open();

    const reimported = await importZipAsNewProject(
      ws2,
      metaStore2,
      new File([new Uint8Array(singleZip)], 'export.zip'),
    );
    expect(reimported.name).toBe('Multi C++');
    expect(reimported.lang).toBe('cpp');
    expect(await ws2.readText(`projects/${reimported.id}/include/utils.hpp`)).toBe(
      await ws.readText(`projects/${p2.id}/include/utils.hpp`),
    );

    const allZip = await buildAllProjectsZipBytes(ws, metaStore);
    const unzippedAll = unzipSync(allZip);
    expect(unzippedAll[`${p1.id}/index.html`]).toBeDefined();
    expect(unzippedAll[`${p1.id}/project.json`]).toBeDefined();
    expect(unzippedAll[`${p2.id}/src/main.cpp`]).toBeDefined();
    expect(unzippedAll[`${p2.id}/include/utils.hpp`]).toBeDefined();
  });

  it('produces a recovery report zip in bestEffort mode when a file read fails', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    const p = await createProjectFromTemplate(ws, metaStore, {
      name: 'DamagedPy',
      templateId: 'python',
    });
    await ws.write(`projects/${p.id}/broken.py`, 'print("bad")');

    const origRead = ws.read.bind(ws);
    ws.read = async (path: string) => {
      if (path.endsWith('/broken.py')) {
        throw new Error('Disk read error');
      }
      return origRead(path);
    };

    const zipBytes = await buildProjectZipBytes(ws, p.id, {
      bestEffort: true,
      projectName: p.name,
    });
    const unzipped = unzipSync(zipBytes);
    expect(unzipped['main.py']).toBeDefined();
    expect(unzipped['broken.py']).toBeUndefined();
    expect(strFromU8(unzipped['recovery-report.txt']!)).toContain('broken.py: Disk read error');
  });

  it('uses navigator.share when file sharing is supported', async () => {
    const shareMock = vi.fn(
      async (_data: { files?: File[]; title?: string }) => undefined,
    );
    const canShareMock = vi.fn(() => true);

    vi.stubGlobal('navigator', {
      share: shareMock,
      canShare: canShareMock,
    });

    await triggerDownloadOrShare(
      'demo.zip',
      new Uint8Array([80, 75, 5, 6]),
      'application/zip',
    );

    expect(canShareMock).toHaveBeenCalledTimes(1);
    expect(shareMock).toHaveBeenCalledTimes(1);
    const firstArg = shareMock.mock.calls[0]?.[0];
    expect(firstArg?.files?.[0]?.name).toBe('demo.zip');
  });

  it('falls back to <a download> for exportFile, exportProjectZip, and exportAllProjectsZip', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    const project = await createProjectFromTemplate(ws, metaStore, {
      name: 'Export Demo',
      templateId: 'python',
    });

    const clicks: string[] = [];
    const fakeAnchor = {
      href: '',
      download: '',
      style: { display: '' },
      click: () => {
        clicks.push(fakeAnchor.download);
      },
      remove: () => undefined,
    };

    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', {
      createElement: () => fakeAnchor,
      body: {
        appendChild: () => undefined,
      },
    });
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();

    try {
      await exportFile(ws, project.id, 'main.py');
      await exportProjectZip(ws, project.id, project.name);
      await exportAllProjectsZip(ws, metaStore);

      expect(clicks).toEqual([
        'main.py',
        'Export Demo.zip',
        'pocket-ide-projects.zip',
      ]);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });
});
