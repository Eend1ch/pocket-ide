<script lang="ts">
  import { onMount } from 'svelte';
  import { CppAdapter } from './adapters/cpp/adapter';
  import { PythonAdapter } from './adapters/python/adapter';
  import { TypeScriptAdapter } from './adapters/typescript/adapter';
  import { WebAdapter } from './adapters/web/adapter';
  import { getCoiStatus, initCoi, type CoiStatus } from './core/coi';
  import { EngineManager } from './core/engines/manager';
  import type { LanguageAdapter } from './core/engines/types';
  import { setLocale, t } from './core/i18n';
  import { MetaStore } from './core/meta/store';
  import { DEFAULT_APP_SETTINGS, type AppSettings, type ProjectMeta } from './core/meta/types';
  import { registerPreviewBridge } from './core/preview/sw-bridge';
  import {
    THEME_SNAPSHOT_STORAGE_KEY,
    applyThemeToDocument,
    resolveActiveTheme,
  } from './core/themes/registry';
  import {
    exportAllProjectsZip,
    exportProjectZip,
    importZipAsNewProject,
  } from './core/projects/archive';
  import {
    createProjectFromTemplate,
    deleteProject,
    listProjects,
    openProject,
    renameProject,
  } from './core/projects/manager';
  import type { ProjectLang, TemplateId } from './core/projects/types';
  import { createWorkspace } from './core/workspace/opfs';
  import {
    WorkspacePathError,
    normalizeWorkspacePath,
    resolveProjectPath,
  } from './core/workspace/path';
  import type { Workspace } from './core/workspace/types';
  import HomeView from './ui/home/HomeView.svelte';
  import NewProjectModal from './ui/home/NewProjectModal.svelte';
  import type { StarterTemplateId } from './ui/home/StarterCards.svelte';
  import ProjectWorkspace from './ui/project/ProjectWorkspace.svelte';
  import SettingsSheet from './ui/settings/SettingsSheet.svelte';

  let workspace = $state.raw<Workspace | null>(null);
  let metaStore = $state.raw<MetaStore | null>(null);
  let engineManager = $state.raw<EngineManager | null>(null);
  let projects = $state<ProjectMeta[]>([]);
  let activeProject = $state<ProjectMeta | null>(null);
  let pendingInitialAction = $state<'trace' | 'run' | null>(null);
  let settings = $state<AppSettings>({ ...DEFAULT_APP_SETTINGS });
  let coiStatus = $state<CoiStatus>(getCoiStatus());
  let systemLight = $state(false);
  let settingsLoaded = $state(false);

  let loading = $state(true);
  let busy = $state(false);
  let newProjectOpen = $state(false);
  let settingsOpen = $state(false);
  let statusMessage = $state<string | null>(null);
  let errorMessage = $state<string | null>(null);

  const adapters: Partial<Record<ProjectLang, LanguageAdapter>> = {
    web: new WebAdapter(),
    typescript: new TypeScriptAdapter(),
    python: new PythonAdapter(),
    cpp: new CppAdapter(),
  };

  const resolvedTheme = $derived<'dark' | 'light'>(
    settings.theme === 'system'
      ? systemLight
        ? 'light'
        : 'dark'
      : settings.theme,
  );

  $effect(() => {
    void systemLight;
    if (!settingsLoaded) return;
    const activeTheme = resolveActiveTheme(settings.themeId, settings.customThemes);
    applyThemeToDocument(activeTheme, settings.theme);
  });

  function exposeDebugHook(
    ws: Workspace,
    store: MetaStore,
    manager: EngineManager,
  ): void {
    if (typeof window === 'undefined') return;
    (
      window as unknown as Record<string, unknown>
    ).__pocketIde = {
      workspace: ws,
      metaStore: store,
      adapters,
      engineManager: manager,
      getActiveHeavyEngine: () => manager.getActiveHeavyEngineId(),
      normalizeWorkspacePath,
      resolveProjectPath,
      WorkspacePathError,
    };
  }

  async function reloadProjects(): Promise<void> {
    if (!metaStore) return;
    projects = await listProjects(metaStore);
  }

  async function handleOpenProject(project: ProjectMeta): Promise<void> {
    if (!metaStore) return;
    busy = true;
    errorMessage = null;
    try {
      const updated = await openProject(metaStore, project.id);
      activeProject = updated;
      await reloadProjects();
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleCreateProject(
    name: string,
    templateId: TemplateId,
  ): Promise<void> {
    if (!workspace || !metaStore) return;
    busy = true;
    errorMessage = null;
    try {
      const created = await createProjectFromTemplate(workspace, metaStore, {
        name,
        templateId,
      });
      newProjectOpen = false;
      pendingInitialAction = null;
      activeProject = created;
      await reloadProjects();
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleLaunchStarter(starterId: StarterTemplateId): Promise<void> {
    if (!workspace || !metaStore) return;
    busy = true;
    errorMessage = null;
    try {
      const nameByStarter: Record<StarterTemplateId, string> = {
        python: $t('starter.pythonHello.title'),
        'python-visualizer': $t('starter.pythonViz.title'),
        'cpp-console': $t('starter.cppHello.title'),
        web: $t('starter.webPage.title'),
      };
      const created = await createProjectFromTemplate(workspace, metaStore, {
        name: nameByStarter[starterId],
        templateId: starterId,
      });
      pendingInitialAction =
        starterId === 'python-visualizer'
          ? 'trace'
          : starterId === 'cpp-console'
            ? 'run'
            : null;
      activeProject = created;
      await reloadProjects();
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleDismissWelcome(): Promise<void> {
    await handleUpdateSettings({
      ...settings,
      welcomeDismissed: true,
    });
  }

  async function handleRenameProject(
    project: ProjectMeta,
    newName: string,
  ): Promise<void> {
    if (!workspace || !metaStore) return;
    busy = true;
    errorMessage = null;
    try {
      const updated = await renameProject(
        workspace,
        metaStore,
        project.id,
        newName,
      );
      if (activeProject?.id === project.id) {
        activeProject = updated;
      }
      await reloadProjects();
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleDeleteProject(project: ProjectMeta): Promise<void> {
    if (!workspace || !metaStore) return;
    busy = true;
    errorMessage = null;
    try {
      await deleteProject(workspace, metaStore, project.id);
      if (activeProject?.id === project.id) {
        activeProject = null;
      }
      await reloadProjects();
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleExportProject(project: ProjectMeta): Promise<void> {
    if (!workspace) return;
    busy = true;
    errorMessage = null;
    try {
      await exportProjectZip(workspace, project.id, project.name);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleExportAll(): Promise<void> {
    if (!workspace || !metaStore) return;
    busy = true;
    errorMessage = null;
    try {
      await exportAllProjectsZip(workspace, metaStore);
      statusMessage = $t('home.exportAllSuccess');
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleImportFiles(files: FileList): Promise<void> {
    if (!workspace || !metaStore) return;
    busy = true;
    errorMessage = null;
    statusMessage = null;
    try {
      const fileArray = Array.from(files);
      let importedCount = 0;

      for (const file of fileArray) {
        if (file.name.toLowerCase().endsWith('.zip')) {
          const created = await importZipAsNewProject(workspace, metaStore, file);
          importedCount += created.fileCount ?? 1;
        } else {
          const baseName = file.name.replace(/\.[^.]+$/, '') || 'Imported';
          const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
          const templateId: TemplateId =
            ext === 'py'
              ? 'python'
              : ext === 'ts' || ext === 'tsx'
                ? 'typescript'
                : ext === 'cpp' || ext === 'c' || ext === 'cc'
                  ? 'cpp-console'
                  : ext === 'html' || ext === 'htm'
                    ? 'web'
                    : 'empty';
          const created = await createProjectFromTemplate(workspace, metaStore, {
            name: baseName,
            templateId,
          });
          const bytes = new Uint8Array(await file.arrayBuffer());
          await workspace.write(resolveProjectPath(created.id, file.name), bytes);
          await metaStore.putProject({
            ...created,
            openFile: file.name,
            updatedAt: Date.now(),
          });
          importedCount += 1;
        }
      }

      await reloadProjects();
      statusMessage = $t('home.importSuccess', { count: importedCount });
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleUpdateSettings(next: AppSettings): Promise<void> {
    settings = next;
    setLocale(next.locale);
    if (metaStore) {
      await metaStore.saveSettings(next);
    }
  }

  async function handleBackHome(): Promise<void> {
    activeProject = null;
    await reloadProjects();
  }

  async function handleProjectsSynced(): Promise<void> {
    await reloadProjects();
    if (metaStore && activeProject) {
      const refreshed = await metaStore.getProject(activeProject.id);
      if (refreshed) {
        activeProject = refreshed;
      }
    }
  }

  async function handleAfterDeleteAll(): Promise<void> {
    activeProject = null;
    projects = [];
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(THEME_SNAPSHOT_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    try {
      const { clearAllSecrets } = await import('./core/security/key-vault');
      await clearAllSecrets();
    } catch {
      // Ignore vault cleanup failures
    }
    const defaults: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      customThemes: [],
      engineConsentSkip: {},
    };
    settings = defaults;
    setLocale(defaults.locale);
    statusMessage = null;
    errorMessage = null;
    settingsOpen = false;
    await reloadProjects();
  }

  onMount(() => {
    let active = true;
    let unregisterPreviewBridge: (() => void) | null = null;

    const media =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: light)')
        : null;
    if (media) {
      systemLight = media.matches;
      const onMediaChange = (e: MediaQueryListEvent) => {
        systemLight = e.matches;
      };
      media.addEventListener('change', onMediaChange);
    }

    void initCoi((updated) => {
      if (active) {
        coiStatus = updated;
      }
    }).then((resolved) => {
      if (active) {
        coiStatus = resolved;
      }
    });

    void (async () => {
      try {
        const ws = await createWorkspace();
        unregisterPreviewBridge = registerPreviewBridge(ws);
        const store = new MetaStore();
        await store.open();
        const manager = new EngineManager({
          adapters,
          metaStore: store,
        });

        const loadedSettings = await store.getSettings();
        let effectiveLocale = loadedSettings.locale;
        if (typeof localStorage !== 'undefined') {
          const savedLocal = localStorage.getItem('pocket-ide:locale');
          if (savedLocal === 'en' || savedLocal === 'ru' || savedLocal === 'uk') {
            effectiveLocale = savedLocal;
          }
        }
        const syncedSettings: AppSettings = {
          ...loadedSettings,
          locale: effectiveLocale,
        };
        setLocale(syncedSettings.locale);

        const loadedProjects = await listProjects(store);
        if (!active) {
          unregisterPreviewBridge();
          return;
        }

        workspace = ws;
        metaStore = store;
        engineManager = manager;
        settings = syncedSettings;
        projects = loadedProjects;
        exposeDebugHook(ws, store, manager);
      } catch (err) {
        if (active) {
          errorMessage = err instanceof Error ? err.message : String(err);
        }
      } finally {
        if (active) {
          settingsLoaded = true;
          loading = false;
        }
      }
    })();

    return () => {
      active = false;
      unregisterPreviewBridge?.();
    };
  });
</script>

<div
  class="app-root"
  data-ready={String(!loading && Boolean(workspace && metaStore))}
  data-coi-isolated={String(coiStatus.crossOriginIsolated)}
  data-coi-state={coiStatus.state}
  data-sw-ready={String(coiStatus.serviceWorkerReady)}
>
  {#if !coiStatus.crossOriginIsolated}
    <div
      class="coi-banner safe-x"
      class:is-error={Boolean(coiStatus.error) || coiStatus.state === 'unsupported'}
      role={coiStatus.error || coiStatus.state === 'unsupported' ? 'alert' : 'status'}
      data-testid="coi-status-banner"
    >
      <span class="coi-banner-text">
        {#if coiStatus.state === 'reloading'}
          {$t('coi.detail.reloading')}
        {:else if coiStatus.error}
          {$t('coi.errorDetail', { message: coiStatus.error })}
        {:else if coiStatus.state === 'unsupported'}
          {$t('phase.summaryUnsupported')}
        {:else}
          {$t('phase.summaryPending')}
        {/if}
      </span>
      {#if coiStatus.error}
        <button
          type="button"
          class="coi-reload-btn"
          data-testid="coi-manual-reload-btn"
          onclick={() => window.location.reload()}
        >
          {$t('preview.refresh')}
        </button>
      {/if}
    </div>
  {/if}

  {#if activeProject && workspace && metaStore}
    <ProjectWorkspace
      {workspace}
      {metaStore}
      {adapters}
      {engineManager}
      project={activeProject}
      {settings}
      {resolvedTheme}
      initialAction={pendingInitialAction}
      onInitialActionHandled={() => {
        pendingInitialAction = null;
      }}
      onBackHome={handleBackHome}
      onOpenSettings={() => {
        settingsOpen = true;
      }}
      onUpdateSettings={handleUpdateSettings}
      onProjectMetaChange={(next) => {
        activeProject = next;
      }}
    />
  {:else}
    <HomeView
      {projects}
      {loading}
      {busy}
      welcomeDismissed={settings.welcomeDismissed}
      {statusMessage}
      {errorMessage}
      onOpenProject={handleOpenProject}
      onNewProject={() => {
        errorMessage = null;
        newProjectOpen = true;
      }}
      onLaunchStarter={handleLaunchStarter}
      onDismissWelcome={handleDismissWelcome}
      onRenameProject={handleRenameProject}
      onDeleteProject={handleDeleteProject}
      onExportProject={handleExportProject}
      onExportAll={handleExportAll}
      onImportFiles={handleImportFiles}
      onOpenSettings={() => {
        settingsOpen = true;
      }}
    />
  {/if}

  <NewProjectModal
    open={newProjectOpen}
    {busy}
    {errorMessage}
    onClose={() => {
      newProjectOpen = false;
    }}
    onCreate={handleCreateProject}
  />

  <SettingsSheet
    open={settingsOpen}
    {settings}
    {resolvedTheme}
    {engineManager}
    {workspace}
    {metaStore}
    onExportAll={handleExportAll}
    onAfterDeleteAll={handleAfterDeleteAll}
    onProjectsSynced={handleProjectsSynced}
    onClose={() => {
      settingsOpen = false;
    }}
    onUpdateSettings={handleUpdateSettings}
  />
</div>

<style>
  .app-root {
    min-height: 100%;
    width: 100%;
    background-color: var(--bg-primary);
  }

  .coi-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-4);
    background-color: var(--bg-elevated);
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    font-size: 0.8125rem;
    line-height: 1.4;
  }

  .coi-banner.is-error {
    background-color: var(--danger-subtle);
    border-bottom-color: var(--danger);
    color: var(--text-primary);
  }

  .coi-banner-text {
    flex: 1 1 auto;
    min-width: 0;
  }

  .coi-reload-btn {
    flex-shrink: 0;
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background-color: var(--bg-surface-secondary);
    color: var(--text-primary);
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
  }
</style>
