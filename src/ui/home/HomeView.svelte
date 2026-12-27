<script lang="ts">
  import { localeStore, t } from '../../core/i18n';
  import type { ProjectMeta } from '../../core/meta/types';
  import Button from '../common/Button.svelte';
  import ConfirmDialog from '../common/ConfirmDialog.svelte';
  import Icon from '../common/Icon.svelte';
  import PromptDialog from '../common/PromptDialog.svelte';
  import { formatRelativeTime, getLangBadgeLabel } from '../common/format';
  import { pressable } from '../common/pressable';
  import StarterCards, { type StarterTemplateId } from './StarterCards.svelte';
  import WelcomeHero from './WelcomeHero.svelte';

  interface Props {
    projects: ProjectMeta[];
    loading?: boolean;
    busy?: boolean;
    welcomeDismissed?: boolean;
    statusMessage?: string | null;
    errorMessage?: string | null;
    onOpenProject: (project: ProjectMeta) => void;
    onNewProject: () => void;
    onLaunchStarter?: (starterId: StarterTemplateId) => void | Promise<void>;
    onDismissWelcome?: () => void | Promise<void>;
    onRenameProject: (project: ProjectMeta, newName: string) => void | Promise<void>;
    onDeleteProject: (project: ProjectMeta) => void | Promise<void>;
    onExportProject: (project: ProjectMeta) => void | Promise<void>;
    onExportAll: () => void | Promise<void>;
    onImportFiles: (files: FileList) => void | Promise<void>;
    onOpenSettings: () => void;
  }

  let {
    projects,
    loading = false,
    busy = false,
    welcomeDismissed = false,
    statusMessage = null,
    errorMessage = null,
    onOpenProject,
    onNewProject,
    onLaunchStarter,
    onDismissWelcome,
    onRenameProject,
    onDeleteProject,
    onExportProject,
    onExportAll,
    onImportFiles,
    onOpenSettings,
  }: Props = $props();

  let importInput = $state<HTMLInputElement | null>(null);
  let headerMenuOpen = $state(false);
  let openMenuProjectId = $state<string | null>(null);
  let renameTarget = $state<ProjectMeta | null>(null);
  let deleteTarget = $state<ProjectMeta | null>(null);

  const featuredProject = $derived(projects[0] ?? null);
  const restProjects = $derived(projects.slice(1));

  function triggerImport(): void {
    if (busy) return;
    headerMenuOpen = false;
    importInput?.click();
  }

  async function handleExportAllClick(): Promise<void> {
    if (busy || projects.length === 0) return;
    headerMenuOpen = false;
    await onExportAll();
  }

  async function handleImportChange(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      await onImportFiles(input.files);
    }
    input.value = '';
  }

  function toggleMenu(projectId: string, event: MouseEvent): void {
    event.stopPropagation();
    headerMenuOpen = false;
    openMenuProjectId = openMenuProjectId === projectId ? null : projectId;
  }

  function closeMenus(): void {
    openMenuProjectId = null;
    headerMenuOpen = false;
  }

  function startRename(project: ProjectMeta): void {
    openMenuProjectId = null;
    renameTarget = project;
  }

  function startDelete(project: ProjectMeta): void {
    openMenuProjectId = null;
    deleteTarget = project;
  }

  async function handleExportSingle(project: ProjectMeta): Promise<void> {
    openMenuProjectId = null;
    await onExportProject(project);
  }

  function validateProjectName(value: string): string | null {
    if (value.trim().length === 0) {
      return $t('home.projectNamePlaceholder');
    }
    return null;
  }

  async function confirmRename(newName: string): Promise<void> {
    const target = renameTarget;
    if (!target) return;
    const trimmed = newName.trim();
    if (!trimmed) return;
    renameTarget = null;
    if (trimmed !== target.name) {
      await onRenameProject(target, trimmed);
    }
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget;
    if (!target) return;
    deleteTarget = null;
    await onDeleteProject(target);
  }

  function handleWindowClick(event: MouseEvent): void {
    if (!openMenuProjectId && !headerMenuOpen) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.closest('[data-project-menu-root]') || target.closest('[data-header-menu-root]'))) {
      return;
    }
    closeMenus();
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && (openMenuProjectId || headerMenuOpen)) {
      closeMenus();
    }
  }
</script>

<svelte:window onclick={handleWindowClick} onkeydown={handleWindowKeydown} />

{#snippet projectRowCard(project: ProjectMeta, featured: boolean)}
  {@const isMenuOpen = openMenuProjectId === project.id}
  <article
    class="project-card"
    class:is-featured={featured}
    data-testid={`project-card-${project.id}`}
    data-project-menu-root
  >
    <div class="project-card-row">
      <button
        type="button"
        class="project-card-main"
        disabled={busy}
        aria-busy={busy}
        use:pressable={{ mode: 'row' }}
        onclick={() => onOpenProject(project)}
      >
        <div class="card-top-line">
          <span class="project-name">{project.name}</span>
          <span class="lang-label mono">{getLangBadgeLabel(project.lang, $t)}</span>
        </div>

        <div class="card-meta">
          <span>{$t('home.filesCount', { count: project.fileCount ?? 0 })}</span>
          <span class="meta-dot" aria-hidden="true">·</span>
          <span>
            {$t('home.lastOpenedAt', {
              time: formatRelativeTime(
                project.lastOpenedAt || project.updatedAt,
                $t,
                $localeStore,
              ),
            })}
          </span>
        </div>
      </button>

      <button
        type="button"
        class="more-btn touch-target"
        aria-label={$t('home.projectActions', { name: project.name })}
        aria-haspopup="menu"
        aria-expanded={isMenuOpen}
        data-testid={`project-actions-${project.id}`}
        onclick={(e) => toggleMenu(project.id, e)}
      >
        <Icon name="more" size={18} />
      </button>
    </div>

    {#if isMenuOpen}
      <div
        class="card-menu"
        role="menu"
        aria-label={$t('home.projectActions', { name: project.name })}
      >
        <button
          type="button"
          class="card-menu-item"
          role="menuitem"
          data-testid={`rename-project-${project.id}`}
          use:pressable={{ mode: 'row' }}
          onclick={() => startRename(project)}
        >
          {$t('common.rename')}
        </button>
        <button
          type="button"
          class="card-menu-item"
          role="menuitem"
          data-testid={`export-project-${project.id}`}
          use:pressable={{ mode: 'row' }}
          onclick={() => handleExportSingle(project)}
        >
          {$t('home.exportProject')}
        </button>
        <button
          type="button"
          class="card-menu-item is-danger"
          role="menuitem"
          data-testid={`delete-project-${project.id}`}
          use:pressable={{ mode: 'row' }}
          onclick={() => startDelete(project)}
        >
          {$t('common.delete')}
        </button>
      </div>
    {/if}
  </article>
{/snippet}

<div class="home-shell">
  <header class="top-bar safe-top safe-x">
    <div class="top-bar-inner">
      <div class="brand-row">
        <span class="brand-name">{$t('app.name')}</span>

        <div class="header-right">
          <div class="header-menu-wrap" data-header-menu-root>
            <Button
              variant="quiet"
              iconOnly
              ariaLabel={$t('home.moreActions')}
              testId="home-more-btn"
              onclick={() => {
                openMenuProjectId = null;
                headerMenuOpen = !headerMenuOpen;
              }}
            >
              <Icon name="more" size={18} />
            </Button>

            {#if headerMenuOpen}
              <div class="header-popover" role="menu" aria-label={$t('home.moreActions')}>
                <button
                  type="button"
                  class="popover-item"
                  role="menuitem"
                  data-testid="import-files-btn"
                  disabled={busy}
                  use:pressable={{ mode: 'row' }}
                  onclick={triggerImport}
                >
                  <Icon name="upload" size={16} />
                  <span>{$t('home.importFiles')}</span>
                </button>
                <button
                  type="button"
                  class="popover-item"
                  role="menuitem"
                  data-testid="export-all-btn"
                  disabled={busy || projects.length === 0}
                  use:pressable={{ mode: 'row' }}
                  onclick={handleExportAllClick}
                >
                  <Icon name="download" size={16} />
                  <span>{$t('home.exportAll')}</span>
                </button>
              </div>
            {/if}
          </div>

          <Button
            variant="quiet"
            iconOnly
            ariaLabel={$t('home.settings')}
            testId="open-settings-btn"
            onclick={onOpenSettings}
          >
            <Icon name="settings" size={18} />
          </Button>
        </div>
      </div>

      <input
        bind:this={importInput}
        type="file"
        class="sr-only"
        multiple
        accept="*/*,.zip"
        onchange={handleImportChange}
        data-testid="import-files-input"
      />
    </div>
  </header>

  <main class="home-main safe-x">
    {#if errorMessage}
      <div class="banner banner-error" role="alert" data-testid="home-error-banner">
        {errorMessage}
      </div>
    {:else if statusMessage}
      <div class="banner banner-status" role="status" data-testid="home-status-banner">
        {statusMessage}
      </div>
    {/if}

    <section class="projects-section" aria-label={$t('home.projectsListLabel')}>
      {#if loading && projects.length === 0}
        <h1 class="section-title">{$t('home.title')}</h1>
        <p class="empty-desc" data-testid="home-loading-state">{$t('common.loading')}</p>
      {:else if projects.length === 0}
        <h1 class="section-title">{$t('home.title')}</h1>
        <div class="empty-shell">
          {#if !welcomeDismissed}
            <WelcomeHero onDismiss={onDismissWelcome} />
          {/if}

          <div class="empty-block" data-testid="home-empty-state">
            <p class="empty-desc">{$t('home.emptyDesc')}</p>

            {#if onLaunchStarter}
              <StarterCards
                {busy}
                onSelectStarter={(id) => onLaunchStarter(id)}
              />
            {/if}

            <div class="empty-actions">
              <Button
                variant="quiet"
                testId="empty-import-btn"
                onclick={triggerImport}
                disabled={busy}
              >
                <Icon name="upload" size={16} />
                <span>{$t('home.importExisting')}</span>
              </Button>
            </div>
          </div>
        </div>
      {:else}
        <div class="section-header">
          <div class="title-with-count">
            <h1 class="section-title">{$t('home.title')}</h1>
            <span class="project-count mono">{projects.length}</span>
          </div>
          <span class="sort-caption" data-testid="home-sort-badge">
            {$t('home.sortedByRecent')}
          </span>
        </div>

        {#if featuredProject}
          <div class="group-block">
            <h2 class="group-label">{$t('home.continue')}</h2>
            {@render projectRowCard(featuredProject, true)}
          </div>
        {/if}

        {#if restProjects.length > 0}
          <div class="group-block">
            <ul class="projects-list">
              {#each restProjects as project (project.id)}
                <li class="project-item">
                  {@render projectRowCard(project, false)}
                </li>
              {/each}
            </ul>
          </div>
        {/if}
      {/if}
    </section>
  </main>

  <footer class="home-footer safe-bottom safe-x">
    <div class="home-footer-inner">
      <Button
        variant="primary"
        fullWidth
        testId="new-project-btn"
        disabled={busy}
        onclick={onNewProject}
      >
        <Icon name="plus" size={18} />
        <span>{$t('home.newProject')}</span>
      </Button>
    </div>
  </footer>
</div>

<PromptDialog
  open={renameTarget !== null}
  title={$t('home.renameProject')}
  label={$t('home.projectName')}
  initialValue={renameTarget?.name ?? ''}
  placeholder={$t('home.projectNamePlaceholder')}
  confirmLabel={$t('common.save')}
  selectAllOnOpen={true}
  {busy}
  validate={validateProjectName}
  testId="rename-project-dialog"
  onConfirm={confirmRename}
  onClose={() => {
    renameTarget = null;
  }}
/>

<ConfirmDialog
  open={deleteTarget !== null}
  title={$t('home.deleteProject')}
  message={$t('home.deleteProjectConfirm', { name: deleteTarget?.name ?? '' })}
  confirmLabel={$t('common.delete')}
  destructive={true}
  {busy}
  testId="delete-project-dialog"
  onConfirm={confirmDelete}
  onClose={() => {
    deleteTarget = null;
  }}
/>

<style>
  .home-shell {
    flex: 1 1 auto;
    min-height: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background-color: var(--bg-primary);
  }

  .top-bar {
    flex: 0 0 auto;
    z-index: 20;
    padding-top: env(safe-area-inset-top, 0px);
    padding-left: env(safe-area-inset-left, 0px);
    padding-right: env(safe-area-inset-right, 0px);
    background-color: var(--bg-header);
    border-bottom: 1px solid var(--border-hairline);
  }

  .top-bar-inner {
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
    padding: var(--space-1) var(--space-4);
    min-width: 0;
  }

  .brand-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: 44px;
  }

  .brand-name {
    font-size: var(--text-lg);
    font-weight: var(--weight-semibold);
    letter-spacing: -0.02em;
    color: var(--text-primary);
    white-space: nowrap;
  }

  .header-right {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    flex-shrink: 0;
  }

  .header-menu-wrap {
    position: relative;
  }

  .header-popover {
    position: absolute;
    top: calc(100% + var(--space-1));
    right: 0;
    z-index: 40;
    min-width: 192px;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    box-shadow: var(--shadow-elevated);
    border: 1px solid var(--border-hairline);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }

  .popover-item {
    width: 100%;
    min-height: var(--touch-target);
    padding: 0 var(--space-4);
    border: 0;
    border-radius: 0;
    background: transparent;
    color: var(--text-primary);
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
    display: flex;
    align-items: center;
    gap: var(--space-3);
    text-align: left;
  }

  .popover-item + .popover-item {
    border-top: 1px solid var(--border-hairline);
  }

  @media (hover: hover) {
    .popover-item:hover:not(:disabled) {
      background-color: var(--bg-control);
    }
  }

  .home-main {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    max-width: 760px;
    margin: 0 auto;
    padding: var(--space-4) calc(var(--space-4) + env(safe-area-inset-right, 0px))
      var(--space-4) calc(var(--space-4) + env(safe-area-inset-left, 0px));
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .banner {
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-md);
    font-size: var(--text-sm);
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .banner-status {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
  }

  .banner-error {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .projects-section {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-width: 0;
  }

  .group-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .section-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 0 var(--space-1);
  }

  .title-with-count {
    display: inline-flex;
    align-items: baseline;
    gap: var(--space-2);
    min-width: 0;
  }

  .group-label {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .section-title {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--weight-semibold);
    letter-spacing: -0.02em;
    color: var(--text-primary);
  }

  .project-count {
    font-size: var(--text-xs);
    font-weight: var(--weight-regular);
    color: var(--text-muted);
  }

  .sort-caption {
    font-size: var(--text-xs);
    font-weight: var(--weight-regular);
    color: var(--text-muted);
    white-space: nowrap;
  }

  .empty-shell {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .empty-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .empty-desc {
    margin: 0;
    padding: 0 var(--space-1);
    font-size: var(--text-sm);
    line-height: 1.5;
    color: var(--text-muted);
  }

  .empty-actions {
    display: flex;
    justify-content: flex-start;
  }

  .projects-list {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    overflow: hidden;
    min-width: 0;
  }

  .project-item {
    min-width: 0;
  }

  .project-item + .project-item {
    border-top: 1px solid var(--border-hairline);
  }

  .project-card {
    overflow: hidden;
    min-width: 0;
  }

  .project-card.is-featured {
    background-color: var(--bg-elevated);
    border-radius: var(--radius-md);
  }

  .project-card-row {
    display: flex;
    align-items: stretch;
    min-width: 0;
  }

  .project-card-main {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 60px;
    padding: var(--space-3) var(--space-4);
    border: 0;
    border-radius: 0;
    background: transparent;
    text-align: left;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: var(--space-1);
  }

  @media (hover: hover) {
    .project-card-main:hover:not(:disabled) {
      background-color: var(--bg-control);
    }
  }

  .card-top-line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    width: 100%;
    min-width: 0;
  }

  .project-name {
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .lang-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-regular);
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .card-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .meta-dot {
    color: var(--text-muted);
  }

  .more-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  @media (hover: hover) {
    .more-btn:hover:not(:disabled) {
      background-color: var(--bg-control);
      color: var(--text-primary);
    }
  }

  .card-menu {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    border-top: 1px solid var(--border-hairline);
    background-color: var(--bg-control);
  }

  .card-menu-item {
    min-height: var(--touch-target);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: 0;
    background: transparent;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    text-align: center;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
  }

  .card-menu-item + .card-menu-item {
    border-left: 1px solid var(--border-hairline);
  }

  @media (hover: hover) {
    .card-menu-item:hover:not(:disabled) {
      background-color: var(--bg-control-hover);
    }
  }

  .card-menu-item.is-danger {
    color: var(--color-crimson);
  }

  .home-footer {
    flex: 0 0 auto;
    background-color: var(--bg-primary);
    border-top: 1px solid var(--border-hairline);
    padding-top: var(--space-3);
    padding-bottom: max(var(--space-3), env(safe-area-inset-bottom, 0px));
    padding-left: calc(var(--space-4) + env(safe-area-inset-left, 0px));
    padding-right: calc(var(--space-4) + env(safe-area-inset-right, 0px));
  }

  .home-footer-inner {
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
  }
</style>
