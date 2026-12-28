import { describe, expect, it } from 'vitest';
import { MetaStore } from './store';
import {
  DEFAULT_APP_SETTINGS,
  type EngineMetaRecord,
  type ProjectMeta,
} from './types';

describe('MetaStore', () => {
  it('uses in-memory fallback when indexedDB is unavailable', async () => {
    const store = new MetaStore();
    await store.open();
    expect(store.isInMemory).toBe(true);
  });

  it('performs project metadata CRUD and sorts by lastOpenedAt desc', async () => {
    const store = new MetaStore();
    await store.open();

    const p1: ProjectMeta = {
      id: 'alpha',
      name: 'Alpha',
      lang: 'python',
      createdAt: 100,
      updatedAt: 100,
      lastOpenedAt: 150,
      openFile: 'main.py',
      cursorPos: { 'main.py': 42 },
      fileCount: 2,
    };
    const p2: ProjectMeta = {
      id: 'beta',
      name: 'Beta',
      lang: 'cpp',
      createdAt: 200,
      updatedAt: 250,
      lastOpenedAt: 300,
      openFile: 'src/main.cpp',
      fileCount: 5,
    };

    await store.putProject(p1);
    await store.putProject(p2);

    // Mutating input after storing must not corrupt stored state.
    p1.name = 'Mutated';
    expect((await store.getProject('alpha'))?.name).toBe('Alpha');

    const projects = await store.listProjects();
    expect(projects.map((p) => p.id)).toEqual(['beta', 'alpha']);

    await store.deleteProject('beta');
    expect(await store.getProject('beta')).toBeUndefined();
    expect((await store.listProjects()).map((p) => p.id)).toEqual(['alpha']);
  });

  it('reads defaults and persists partial AppSettings updates', async () => {
    const store = new MetaStore();
    await store.open();

    expect(await store.getSettings()).toEqual(DEFAULT_APP_SETTINGS);

    const updated1 = await store.saveSettings({
      theme: 'dark',
      fontSize: 16,
    });
    expect(updated1).toEqual({
      ...DEFAULT_APP_SETTINGS,
      theme: 'dark',
      fontSize: 16,
    });

    const updated2 = await store.saveSettings({
      locale: 'uk',
      themeId: 'forge-umber',
      customThemes: [],
      accessoryBarMode: 'always',
      traceMaxSteps: 5000,
      engineConsentSkip: { python: true },
      welcomeDismissed: true,
      aiProvider: 'gemini',
      aiModel: 'gemini-2.5-flash',
    });
    expect(updated2).toEqual({
      theme: 'dark',
      themeId: 'forge-umber',
      customThemes: [],
      locale: 'uk',
      fontSize: 16,
      accessoryBarMode: 'always',
      keyboardMode: 'system',
      keyboardCompatMode: false,
      keyboardTextLang: 'ru',
      keyboardAutoSwitch: true,
      traceMaxSteps: 5000,
      engineConsentSkip: { python: true },
      welcomeDismissed: true,
      aiProvider: 'gemini',
      aiModel: 'gemini-2.5-flash',
    });
    expect(await store.getSettings()).toEqual(updated2);

    const updated3 = await store.saveSettings({
      keyboardMode: 'pocket',
      keyboardCompatMode: true,
      keyboardTextLang: 'uk',
      keyboardAutoSwitch: false,
    });
    expect(updated3.keyboardMode).toBe('pocket');
    expect(updated3.keyboardCompatMode).toBe(true);
    expect(updated3.keyboardTextLang).toBe('uk');
    expect(updated3.keyboardAutoSwitch).toBe(false);
  });

  it('stores, lists, deletes engine metadata and supports clearAll', async () => {
    const store = new MetaStore();
    await store.open();

    const py: EngineMetaRecord = {
      id: 'python',
      version: '0.27.0',
      installedAt: 1000,
      sizeBytes: 12_345_678,
    };
    const cpp: EngineMetaRecord = {
      id: 'cpp',
      version: '19.1.0',
      installedAt: 2000,
      sizeBytes: 34_567_890,
    };

    await store.putEngineMeta(py);
    await store.putEngineMeta(cpp);
    expect((await store.listEngineMeta()).map((e) => e.id)).toEqual([
      'cpp',
      'python',
    ]);

    await store.deleteEngineMeta('cpp');
    expect((await store.listEngineMeta()).map((e) => e.id)).toEqual(['python']);

    await store.putProject({
      id: 'demo',
      name: 'Demo',
      lang: 'web',
      createdAt: 1,
      updatedAt: 1,
      lastOpenedAt: 1,
    });
    await store.saveSettings({ theme: 'light' });

    await store.clearAll();
    expect(await store.listProjects()).toEqual([]);
    expect(await store.listEngineMeta()).toEqual([]);
    expect(await store.getSettings()).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('persists and clears non-secret syncConfig cleanly', async () => {
    const store = new MetaStore({ forceMemory: true });
    await store.open();

    const saved = await store.saveSettings({
      syncConfig: {
        owner: 'octocat',
        repo: 'pocket-ide-backup',
        branch: 'main',
        lastSyncedAt: 1700000000000,
        lastSyncedHashes: { demo: 'abc123' },
      },
    });
    expect(saved.syncConfig).toEqual({
      owner: 'octocat',
      repo: 'pocket-ide-backup',
      branch: 'main',
      lastSyncedAt: 1700000000000,
      lastSyncedHashes: { demo: 'abc123' },
    });

    const cleared = await store.saveSettings({ syncConfig: undefined });
    expect(cleared.syncConfig).toBeUndefined();

    const withCustom = await store.saveSettings({
      aiProvider: 'custom',
      aiCustomConfig: {
        name: 'Local vLLM',
        baseUrl: 'https://llm.example.org/v1',
        model: 'qwen-coder',
      },
    });
    expect(withCustom.aiCustomConfig).toEqual({
      name: 'Local vLLM',
      baseUrl: 'https://llm.example.org/v1',
      model: 'qwen-coder',
    });
    expect((await store.getSettings()).aiCustomConfig).toEqual(withCustom.aiCustomConfig);

    const clearedCustom = await store.saveSettings({ aiCustomConfig: undefined });
    expect(clearedCustom.aiCustomConfig).toBeUndefined();
  });
});
