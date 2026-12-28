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
  import {
    LAST_PROJECT_STORAGE_KEY,
    encodeNavHash,
    getParentNavState,
    parseNavHash,
    type NavState,
  } from './core/navigation/history';
  import { createTapCounter } from './core/perf/metrics';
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
  import PerfDebugOverlay from './ui/common/PerfDebugOverlay.svelte';
  import HomeView from './ui/home/HomeView.svelte';
  import NewProjectModal from './ui/home/NewProjectModal.svelte';
  import type { StarterTemplateId } from './ui/home/StarterCards.svelte';
  import ProjectWorkspace from './ui/project/ProjectWorkspace.svelte';
  import SettingsSheet, { type SettingsTab } from './ui/settings/SettingsSheet.svelte';

  let workspace = $state.raw<Workspace | null>(null);
  let metaStore = $state.raw<MetaStore | null>(null);
  let engineManager = $state.raw<EngineManager | null>(null);
  let projects = $state<ProjectMeta[]>([]);
  let activeProject = $state<ProjectMeta | null>(null);
  let workspaceRef = $state<ProjectWorkspace | null>(null);
  let wsShellEl = $state<HTMLDivElement | null>(null);
  let lastCardRect: DOMRect | null = null;
  let pendingExpandFromCard = false;
  let pendingInitialAction = $state<'trace' | 'run' | null>(null);
  let settings = $state<AppSettings>({ ...DEFAULT_APP_SETTINGS });
  let coiStatus = $state<CoiStatus>(getCoiStatus());
  let systemLight = $state(false);
  let settingsLoaded = $state(false);
  let navDepth = 0;
  let ignoringPopstate = false;

  let loading = $state(true);
  let busy = $state(false);
  let newProjectOpen = $state(false);
  let settingsOpen = $state(false);
  let settingsInitialTab = $state<SettingsTab>('general');
  let perfOverlayOpen = $state(false);
  const versionTapCounter = createTapCounter(5, 2500);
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

  function prefersReducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  $effect(() => {
    const el = wsShellEl;
    if (!el || !pendingExpandFromCard) return;
    pendingExpandFromCard = false;
    const rect = lastCardRect;
    if (!rect || prefersReducedMotion() || typeof el.animate !== 'function') return;
    const target = el.getBoundingClientRect();
    if (target.width <= 0 || target.height <= 0 || rect.width <= 0 || rect.height <= 0) return;
    const dx = rect.left - target.left;
    const dy = rect.top - target.top;
    const sx = Math.max(0.25, rect.width / target.width);
    const sy = Math.max(0.12, rect.height / target.height);
    el.animate(
      [
        {
          transformOrigin: 'top left',
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
          opacity: 0.85,
        },
        {
          transformOrigin: 'top left',
          transform: 'translate3d(0, 0, 0) scale(1, 1)',
          opacity: 1,
        },
      ],
      {
        duration: 260,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    );
  });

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

  function persistLastProjectId(projectId: string | null): void {
    if (typeof localStorage === 'undefined') return;
    try {
      if (projectId) {
        localStorage.setItem(LAST_PROJECT_STORAGE_KEY, projectId);
      } else {
        localStorage.removeItem(LAST_PROJECT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  function currentNavState(): NavState {
    if (activeProject) {
      return settingsOpen
        ? { screen: 'workspace', projectId: activeProject.id, modal: 'settings' }
        : { screen: 'workspace', projectId: activeProject.id };
    }
    if (settingsOpen) return { screen: 'home', modal: 'settings' };
    if (newProjectOpen) return { screen: 'home', modal: 'new-project' };
    return { screen: 'home' };
  }

  function pushNav(next: NavState): void {
    if (typeof window === 'undefined' || !window.history) return;
    try {
      window.history.pushState({ __pocketNav: true, ...next }, '', encodeNavHash(next));
      navDepth += 1;
    } catch {
      // Ignore History API errors
    }
  }

  function replaceNav(next: NavState): void {
    if (typeof window === 'undefined' || !window.history) return;
    try {
      window.history.replaceState({ __pocketNav: true, ...next }, '', encodeNavHash(next));
    } catch {
      // Ignore History API errors
    }
  }

  function popNavOneLevel(): void {
    if (typeof window === 'undefined' || !window.history) return;
    const parent = getParentNavState(currentNavState());
    if (navDepth > 0) {
      ignoringPopstate = true;
      navDepth = Math.max(0, navDepth - 1);
      window.history.back();
      queueMicrotask(() => {
        setTimeout(() => {
          ignoringPopstate = false;
        }, 60);
      });
    } else if (parent) {
      replaceNav(parent);
    }
  }

  function openSettingsModal(initialTab: SettingsTab = 'general'): void {
    settingsInitialTab = initialTab;
    if (settingsOpen) return;
    settingsOpen = true;
    pushNav(
      activeProject
        ? { screen: 'workspace', projectId: activeProject.id, modal: 'settings' }
        : { screen: 'home', modal: 'settings' },
    );
  }

  function closeSettingsModal(fromPopstate = false): void {
    if (!settingsOpen) return;
    settingsOpen = false;
    if (!fromPopstate) {
      popNavOneLevel();
    }
  }

  function openNewProjectModal(): void {
    if (newProjectOpen) return;
    errorMessage = null;
    newProjectOpen = true;
    pushNav({ screen: 'home', modal: 'new-project' });
  }

  function closeNewProjectModal(fromPopstate = false): void {
    if (!newProjectOpen) return;
    newProjectOpen = false;
    if (!fromPopstate) {
      popNavOneLevel();
    }
  }

  async function reloadProjects(): Promise<void> {
    if (!metaStore) return;
    projects = await listProjects(metaStore);
  }

  async function handleOpenProject(
    project: ProjectMeta,
    options?: { skipHistory?: boolean; cardRect?: DOMRect },
  ): Promise<void> {
    if (!metaStore) return;
    busy = true;
    errorMessage = null;
    try {
      const updated = await openProject(metaStore, project.id);
      if (options?.cardRect) {
        lastCardRect = options.cardRect;
        pendingExpandFromCard = true;
      } else {
        lastCardRect = null;
        pendingExpandFromCard = false;
      }
      activeProject = updated;
      persistLastProjectId(updated.id);
      if (!options?.skipHistory) {
        pushNav({ screen: 'workspace', projectId: updated.id });
      }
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
      persistLastProjectId(created.id);
      if (navDepth > 0) {
        replaceNav({ screen: 'workspace', projectId: created.id });
      } else {
        pushNav({ screen: 'workspace', projectId: created.id });
      }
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
      persistLastProjectId(created.id);
      pushNav({ screen: 'workspace', projectId: created.id });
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
      if (
        typeof localStorage !== 'undefined' &&
        localStorage.getItem(LAST_PROJECT_STORAGE_KEY) === project.id
      ) {
        persistLastProjectId(null);
      }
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

  async function handleBackHome(fromPopstate = false): Promise<void> {
    if (
      wsShellEl &&
      lastCardRect &&
      !prefersReducedMotion() &&
      typeof wsShellEl.animate === 'function' &&
      typeof document !== 'undefined'
    ) {
      const target = wsShellEl.getBoundingClientRect();
      const rect = lastCardRect;
      if (target.width > 0 && target.height > 0 && rect.width > 0 && rect.height > 0) {
        const ghost = wsShellEl.cloneNode(true) as HTMLElement;
        ghost.style.position = 'fixed';
        ghost.style.left = `${target.left}px`;
        ghost.style.top = `${target.top}px`;
        ghost.style.width = `${target.width}px`;
        ghost.style.height = `${target.height}px`;
        ghost.style.zIndex = '50';
        ghost.style.pointerEvents = 'none';
        ghost.setAttribute('aria-hidden', 'true');
        ghost.querySelectorAll('[data-testid]').forEach((n) => n.removeAttribute('data-testid'));
        document.body.appendChild(ghost);
        const dx = rect.left - target.left;
        const dy = rect.top - target.top;
        const sx = Math.max(0.25, rect.width / target.width);
        const sy = Math.max(0.12, rect.height / target.height);
        const anim = ghost.animate(
          [
            {
              transformOrigin: 'top left',
              transform: 'translate3d(0, 0, 0) scale(1, 1)',
              opacity: 1,
            },
            {
              transformOrigin: 'top left',
              transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
              opacity: 0,
            },
          ],
          {
            duration: 180,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'forwards',
          },
        );
        anim.onfinish = () => ghost.remove();
        anim.oncancel = () => ghost.remove();
      }
    }
    lastCardRect = null;
    pendingExpandFromCard = false;
    activeProject = null;
    persistLastProjectId(null);
    if (!fromPopstate) {
      popNavOneLevel();
    } else {
      replaceNav({ screen: 'home' });
    }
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
    persistLastProjectId(null);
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
    replaceNav({ screen: 'home' });
    navDepth = 0;
    await reloadProjects();
  }

  onMount(() => {
    let active = true;
    let unregisterPreviewBridge: (() => void) | null = null;

    const handlePopState = (event: PopStateEvent) => {
      if (!active) return;
      if (ignoringPopstate) {
        ignoringPopstate = false;
        return;
      }
      navDepth = Math.max(0, navDepth - 1);
      const rawState = event.state as (Partial<NavState> & { __pocketNav?: boolean }) | null;
      const target: NavState =
        rawState && rawState.__pocketNav && (rawState.screen === 'home' || rawState.screen === 'workspace')
          ? {
              screen: rawState.screen,
              ...(rawState.projectId ? { projectId: rawState.projectId } : {}),
              ...(rawState.modal ? { modal: rawState.modal } : {}),
            }
          : parseNavHash(window.location.hash);

      if (settingsOpen && target.modal !== 'settings') {
        settingsOpen = false;
        return;
      }
      if (newProjectOpen && target.modal !== 'new-project') {
        newProjectOpen = false;
        return;
      }

      if (activeProject && target.screen === 'home') {
        if (workspaceRef?.needsLeaveConfirmation()) {
          pushNav({ screen: 'workspace', projectId: activeProject.id });
          void workspaceRef.requestLeave().then((ok) => {
            if (active && ok) {
              void handleBackHome(false);
            }
          });
        } else {
          void (workspaceRef ? workspaceRef.requestLeave() : Promise.resolve(true)).then(
            (ok) => {
              if (active && ok) {
                void handleBackHome(true);
              }
            },
          );
        }
        return;
      }

      if (!activeProject && target.screen === 'workspace' && target.projectId) {
        const match = projects.find((item) => item.id === target.projectId);
        if (match) {
          void handleOpenProject(match, { skipHistory: true });
        }
      }

      settingsOpen = target.modal === 'settings';
      newProjectOpen = target.modal === 'new-project';
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('popstate', handlePopState);
    }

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

        const initialHashNav =
          typeof window !== 'undefined'
            ? parseNavHash(window.location.hash)
            : ({ screen: 'home' } as NavState);
        let restoreCandidate: ProjectMeta | null = null;
        if (initialHashNav.screen === 'workspace' && initialHashNav.projectId) {
          restoreCandidate =
            loadedProjects.find((item) => item.id === initialHashNav.projectId) ?? null;
        } else if (
          initialHashNav.screen === 'home' &&
          !initialHashNav.modal &&
          typeof localStorage !== 'undefined'
        ) {
          const savedProjectId = localStorage.getItem(LAST_PROJECT_STORAGE_KEY);
          if (savedProjectId) {
            restoreCandidate =
              loadedProjects.find((item) => item.id === savedProjectId) ?? null;
          }
        }

        let restoredProject: ProjectMeta | null = null;
        if (restoreCandidate) {
          try {
            restoredProject = await openProject(store, restoreCandidate.id);
          } catch {
            persistLastProjectId(null);
            restoredProject = null;
          }
        }

        workspace = ws;
        metaStore = store;
        engineManager = manager;
        settings = syncedSettings;
        projects = await listProjects(store);

        if (restoredProject) {
          activeProject = restoredProject;
          replaceNav({ screen: 'home' });
          pushNav({ screen: 'workspace', projectId: restoredProject.id });
          if (initialHashNav.modal === 'settings') {
            settingsOpen = true;
            pushNav({
              screen: 'workspace',
              projectId: restoredProject.id,
              modal: 'settings',
            });
          }
        } else {
          persistLastProjectId(null);
          replaceNav({ screen: 'home' });
          if (initialHashNav.modal === 'settings') {
            settingsOpen = true;
            pushNav({ screen: 'home', modal: 'settings' });
          } else if (initialHashNav.modal === 'new-project') {
            newProjectOpen = true;
            pushNav({ screen: 'home', modal: 'new-project' });
          }
        }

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
      if (typeof window !== 'undefined') {
        window.removeEventListener('popstate', handlePopState);
      }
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
    <div bind:this={wsShellEl} class="ws-stage-shell">
      <ProjectWorkspace
        bind:this={workspaceRef}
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
        onBackHome={() => handleBackHome(false)}
        onOpenSettings={openSettingsModal}
        onUpdateSettings={handleUpdateSettings}
        onProjectMetaChange={(next) => {
          activeProject = next;
        }}
      />
    </div>
  {:else}
    <HomeView
      {projects}
      {workspace}
      {loading}
      {busy}
      welcomeDismissed={settings.welcomeDismissed}
      {statusMessage}
      {errorMessage}
      onOpenProject={(project, cardRect) => void handleOpenProject(project, { cardRect })}
      onNewProject={openNewProjectModal}
      onLaunchStarter={handleLaunchStarter}
      onDismissWelcome={handleDismissWelcome}
      onRenameProject={handleRenameProject}
      onDeleteProject={handleDeleteProject}
      onExportProject={handleExportProject}
      onExportAll={handleExportAll}
      onImportFiles={handleImportFiles}
      onOpenSettings={() => openSettingsModal('general')}
    />
  {/if}

  <NewProjectModal
    open={newProjectOpen}
    {busy}
    {errorMessage}
    onClose={() => closeNewProjectModal(false)}
    onCreate={handleCreateProject}
  />

  <SettingsSheet
    open={settingsOpen}
    initialTab={settingsInitialTab}
    {settings}
    {resolvedTheme}
    {engineManager}
    {workspace}
    {metaStore}
    onExportAll={handleExportAll}
    onAfterDeleteAll={handleAfterDeleteAll}
    onProjectsSynced={handleProjectsSynced}
    onVersionTap={() => {
      if (versionTapCounter.recordTap()) {
        perfOverlayOpen = !perfOverlayOpen;
      }
    }}
    onClose={() => closeSettingsModal(false)}
    onUpdateSettings={handleUpdateSettings}
  />

  {#if perfOverlayOpen}
    <PerfDebugOverlay
      onClose={() => {
        perfOverlayOpen = false;
      }}
    />
  {/if}
</div>

<style>
  .app-root {
    position: fixed;
    inset: 0;
    height: 100dvh;
    width: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background-color: var(--bg-primary);
  }

  .ws-stage-shell {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    will-change: transform, opacity;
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
    font-size: var(--text-sm);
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
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
</style>
