import { describe, expect, it, vi } from 'vitest';
import { MetaStore } from '../meta/store';
import { MemoryWorkspace } from '../workspace/memory';
import { normalizeWorkspacePath } from '../workspace/path';
import {
  countProjectFiles,
  createProjectFromTemplate,
  deleteProject,
  listProjectFilesRecursive,
  listProjects,
  openProject,
  readProjectConfig,
  renameProject,
  slugifyProjectId,
  updateProjectFileCount,
  writeProjectConfig,
} from './manager';
import { PROJECT_TEMPLATES, getTemplateById } from './templates';
import type { TemplateId } from './types';

describe('project templates & manager', () => {
  it('defines all 7 templates with valid normalized paths and i18n keys', () => {
    expect(PROJECT_TEMPLATES.map((t) => t.id)).toEqual([
      'web',
      'typescript',
      'python',
      'python-visualizer',
      'cpp-console',
      'cpp-multifile',
      'empty',
    ]);

    for (const template of PROJECT_TEMPLATES) {
      expect(template.nameKey.startsWith('templates.')).toBe(true);
      expect(template.descKey.startsWith('templates.')).toBe(true);
      expect(normalizeWorkspacePath(template.config.entry)).toBe(
        template.config.entry,
      );
      for (const filePath of Object.keys(template.files)) {
        expect(normalizeWorkspacePath(filePath)).toBe(filePath);
      }
    }

    const cppMulti = getTemplateById('cpp-multifile');
    expect(cppMulti.nameKey).toBe('templates.cppMulti.name');
    expect(cppMulti.descKey).toBe('templates.cppMulti.desc');
    expect(cppMulti.config.flags).toEqual(['-std=c++20', '-O1']);
    expect(cppMulti.config.sources).toEqual(['src/**/*.cpp']);
    expect(cppMulti.config.include).toEqual(['include']);
    expect(Object.keys(cppMulti.files).sort()).toEqual([
      'include/utils.hpp',
      'src/greeter.cpp',
      'src/main.cpp',
      'src/math_utils.cpp',
    ]);
  });

  it('slugifies project names into unique safe [a-z0-9-] IDs', () => {
    expect(slugifyProjectId('Hello World!')).toBe('hello-world');
    expect(slugifyProjectId('  My C++ App 20  ')).toBe('my-c-app-20');
    expect(slugifyProjectId('!!!')).toBe('project');
    expect(slugifyProjectId('Мой проект')).toMatch(/^[a-z0-9-]+$/);
    expect(slugifyProjectId('Demo', ['demo'])).toBe('demo-2');
    expect(slugifyProjectId('Demo', ['demo', 'demo-2'])).toBe('demo-3');
  });

  it.each<TemplateId>([
    'web',
    'typescript',
    'python',
    'python-visualizer',
    'cpp-console',
    'cpp-multifile',
    'empty',
  ])('creates a full project from template %s', async (templateId) => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    const meta = await createProjectFromTemplate(ws, metaStore, {
      name: `Test ${templateId}`,
      templateId,
    });

    const template = getTemplateById(templateId);
    const config = await readProjectConfig(ws, meta.id);

    expect(config.name).toBe(`Test ${templateId}`);
    expect(config.lang).toBe(template.lang);
    expect(config.entry).toBe(template.config.entry);
    expect(meta.lang).toBe(template.lang);
    expect(meta.openFile).toBe(template.config.entry);
    expect(meta.fileCount).toBe(Object.keys(template.files).length + 1);

    for (const [relPath, expectedContent] of Object.entries(template.files)) {
      expect(await ws.readText(`projects/${meta.id}/${relPath}`)).toBe(
        expectedContent,
      );
    }
  });

  it('lists projects sorted by lastOpenedAt desc and updates on openProject', async () => {
    vi.useFakeTimers();
    try {
      const ws = new MemoryWorkspace();
      await ws.init();
      const metaStore = new MetaStore({ forceMemory: true });
      await metaStore.open();

      vi.setSystemTime(1000);
      const first = await createProjectFromTemplate(ws, metaStore, {
        name: 'First',
        templateId: 'python',
      });

      vi.setSystemTime(2000);
      const second = await createProjectFromTemplate(ws, metaStore, {
        name: 'Second',
        templateId: 'web',
      });

      expect((await listProjects(metaStore)).map((p) => p.id)).toEqual([
        second.id,
        first.id,
      ]);

      vi.setSystemTime(3000);
      const reopened = await openProject(metaStore, first.id);
      expect(reopened.lastOpenedAt).toBe(3000);
      expect((await listProjects(metaStore)).map((p) => p.id)).toEqual([
        first.id,
        second.id,
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renames, updates config/fileCount, lists files recursively, and deletes projects', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    const meta = await createProjectFromTemplate(ws, metaStore, {
      name: 'Multi C++',
      templateId: 'cpp-multifile',
    });

    await expect(
      renameProject(ws, metaStore, meta.id, '   '),
    ).rejects.toThrow();

    const renamed = await renameProject(
      ws,
      metaStore,
      meta.id,
      'Algorithms Lab',
    );
    expect(renamed.name).toBe('Algorithms Lab');
    expect((await readProjectConfig(ws, meta.id)).name).toBe(
      'Algorithms Lab',
    );

    await writeProjectConfig(ws, meta.id, {
      ...(await readProjectConfig(ws, meta.id)),
      stdinPresets: ['3\n1 2 3'],
    });
    expect((await readProjectConfig(ws, meta.id)).stdinPresets).toEqual([
      '3\n1 2 3',
    ]);

    await ws.write(`projects/${meta.id}/src/extra.cpp`, '// extra\n');
    const updatedCount = await updateProjectFileCount(ws, metaStore, meta.id);
    expect(updatedCount).toBe(6); // 4 template files + extra.cpp + project.json
    expect((await metaStore.getProject(meta.id))?.fileCount).toBe(6);
    expect(
      await countProjectFiles(ws, meta.id, { includeConfig: false }),
    ).toBe(5);

    const allEntries = await listProjectFilesRecursive(ws, meta.id);
    expect(allEntries.some((e) => e.path === 'project.json')).toBe(true);
    expect(
      allEntries.some((e) => e.path === 'include' && e.kind === 'dir'),
    ).toBe(true);
    expect(
      allEntries.some((e) => e.path === 'include/utils.hpp' && e.kind === 'file'),
    ).toBe(true);

    const withoutConfig = await listProjectFilesRecursive(ws, meta.id, {
      includeConfig: false,
    });
    expect(withoutConfig.some((e) => e.path === 'project.json')).toBe(false);

    await deleteProject(ws, metaStore, meta.id);
    expect(await ws.exists(`projects/${meta.id}`)).toBe(false);
    expect(await metaStore.getProject(meta.id)).toBeUndefined();
  });
});
