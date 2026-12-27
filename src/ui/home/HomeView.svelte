<script lang="ts">
  import { localeStore, t } from '../../core/i18n';
  import type { ProjectMeta } from '../../core/meta/types';
  import ConfirmDialog from '../common/ConfirmDialog.svelte';
  import PromptDialog from '../common/PromptDialog.svelte';
  import StarterCards, { type StarterTemplateId } from './StarterCards.svelte';
  import WelcomeHero from './WelcomeHero.svelte';
  import {
    formatRelativeTime,
    getLangBadgeLabel,
    getLangTone,
  } from '../common/format';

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
  let openMenuProjectId = $state<string | null>(null);
  let renameTarget = $state<ProjectMeta | null>(null);
  let deleteTarget = $state<ProjectMeta | null>(null);

  function triggerImport(): void {
    if (busy) return;
    importInput?.click();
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
    openMenuProjectId = openMenuProjectId === projectId ? null : projectId;
  }

  function closeMenu(): void {
    openMenuProjectId = null;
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
    if (!openMenuProjectId) return;
    const target = event.target as HTMLElement | null;
    if (target && target.closest('[data-project-menu-root]')) {
      return;
    }
    closeMenu();
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && openMenuProjectId) {
      closeMenu();
    }
  }
</script>

<svelte:window onclick={handleWindowClick} onkeydown={handleWindowKeydown} />

<div class="home-shell">
  <header class="top-bar safe-top safe-x">
    <div class="top-bar-inner">
      <div class="brand-row">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <polyline points="8 7 3 12 8 17" />
              <polyline points="16 7 21 12 16 17" />
              <line x1="13.5" y1="5.5" x2="10.5" y2="18.5" />
            </svg>
          </span>
          <span class="brand-name">{$t('app.name')}</span>
        </div>

        <div class="header-right">
          <span class="locale-badge mono" aria-hidden="true">
            {$t(`language.short.${$localeStore}`)}
          </span>
          <button
            type="button"
            class="icon-btn touch-target"
            aria-label={$t('home.settings')}
            title={$t('home.settings')}
            data-testid="open-settings-btn"
            onclick={onOpenSettings}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />
              <path
                d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.78 1 1.41 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
              />
            </svg>
          </button>
        </div>
      </div>

      <div class="action-bar">
        <button
          type="button"
          class="primary-cta"
          data-testid="new-project-btn"
          disabled={busy}
          onclick={onNewProject}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span>{$t('home.newProject')}</span>
        </button>

        <div class="secondary-actions">
          <button
            type="button"
            class="secondary-btn"
            data-testid="import-files-btn"
            disabled={busy}
            onclick={triggerImport}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.9"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <span>{$t('home.importFiles')}</span>
          </button>

          <button
            type="button"
            class="secondary-btn"
            data-testid="export-all-btn"
            disabled={busy || projects.length === 0}
            onclick={() => onExportAll()}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.9"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span>{$t('home.exportAll')}</span>
          </button>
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

  <main class="home-main safe-x safe-bottom">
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
      <div class="section-header">
        <div class="section-title-group">
          <h1 class="section-title">{$t('home.title')}</h1>
          {#if projects.length > 0}
            <span class="project-count mono">{projects.length}</span>
          {/if}
        </div>
        {#if projects.length > 0}
          <span class="sort-pill" data-testid="home-sort-badge">{$t('home.sortedByRecent')}</span>
        {/if}
      </div>

      {#if loading && projects.length === 0}
        <div class="empty-card" data-testid="home-loading-state">
          <p class="empty-desc">{$t('common.loading')}</p>
        </div>
      {:else if projects.length === 0}
        <div class="empty-shell">
          {#if !welcomeDismissed}
            <WelcomeHero onDismiss={onDismissWelcome} />
          {/if}

          <div class="empty-card" data-testid="home-empty-state">
            <span class="empty-icon" aria-hidden="true">
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path
                  d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"
                />
                <line x1="12" y1="11" x2="12" y2="15" />
                <line x1="10" y1="13" x2="14" y2="13" />
              </svg>
            </span>
            <h2 class="empty-title">{$t('home.emptyTitle')}</h2>
            <p class="empty-desc">{$t('home.emptyDesc')}</p>

            {#if onLaunchStarter}
              <div class="starters-wrap">
                <h3 class="starters-heading">{$t('welcome.startersHeading')}</h3>
                <StarterCards
                  {busy}
                  onSelectStarter={(id) => onLaunchStarter(id)}
                />
              </div>
            {/if}

            <div class="empty-actions">
              <button
                type="button"
                class="primary-cta empty-cta"
                onclick={onNewProject}
                disabled={busy}
              >
                {$t('home.newProject')}
              </button>
              <button
                type="button"
                class="secondary-btn empty-cta"
                data-testid="empty-import-btn"
                onclick={triggerImport}
                disabled={busy}
              >
                {$t('home.importExisting')}
              </button>
            </div>
          </div>
        </div>
      {:else}
        <ul class="projects-list">
          {#each projects as project (project.id)}
            {@const tone = getLangTone(project.lang)}
            {@const isMenuOpen = openMenuProjectId === project.id}
            <li class="project-item">
              <article
                class="project-card"
                data-testid={`project-card-${project.id}`}
                data-project-menu-root
              >
                <div class="project-card-row">
                  <button
                    type="button"
                    class="project-card-main"
                    disabled={busy}
                    aria-busy={busy}
                    onclick={() => onOpenProject(project)}
                  >
                    <div class="card-top-line">
                      <span class="lang-badge tone-{tone} mono">
                        {getLangBadgeLabel(project.lang, $t)}
                      </span>
                      <span class="project-name">{project.name}</span>
                    </div>

                    <div class="card-meta">
                      <span>{$t('home.filesCount', { count: project.fileCount ?? 0 })}</span>
                      <span class="meta-sep" aria-hidden="true">|</span>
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
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <circle cx="5" cy="12" r="2" />
                      <circle cx="12" cy="12" r="2" />
                      <circle cx="19" cy="12" r="2" />
                    </svg>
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
                      onclick={() => startRename(project)}
                    >
                      {$t('common.rename')}
                    </button>
                    <button
                      type="button"
                      class="card-menu-item"
                      role="menuitem"
                      data-testid={`export-project-${project.id}`}
                      onclick={() => handleExportSingle(project)}
                    >
                      {$t('home.exportProject')}
                    </button>
                    <button
                      type="button"
                      class="card-menu-item is-danger"
                      role="menuitem"
                      data-testid={`delete-project-${project.id}`}
                      onclick={() => startDelete(project)}
                    >
                      {$t('common.delete')}
                    </button>
                  </div>
                {/if}
              </article>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  </main>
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

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .top-bar {
    flex: 0 0 auto;
    z-index: 20;
    padding-top: env(safe-area-inset-top, 0px);
    padding-left: env(safe-area-inset-left, 0px);
    padding-right: env(safe-area-inset-right, 0px);
    background-color: var(--bg-header);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    border-bottom: 1px solid var(--border-hairline);
  }

  .top-bar-inner {
    max-width: 760px;
    width: 100%;
    margin: 0 auto;
    padding: var(--space-2) var(--space-4) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .brand-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: 44px;
  }

  .brand {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .brand-mark {
    width: 32px;
    height: 32px;
    border-radius: var(--radius-sm);
    background-color: var(--accent-soft);
    color: var(--accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .brand-name {
    font-size: 1.0625rem;
    font-weight: 650;
    letter-spacing: -0.02em;
    color: var(--text-primary);
    white-space: nowrap;
  }

  .header-right {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .locale-badge {
    padding: 4px 8px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 600;
  }

  .icon-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    padding: 0;
  }

  .icon-btn:hover {
    background-color: var(--bg-control-hover);
  }

  .action-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .primary-cta {
    min-height: var(--touch-target);
    padding: 0 var(--space-4);
    border-radius: var(--radius-md);
    background-color: var(--accent);
    color: var(--accent-fg);
    font-size: 0.9375rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: 1 1 auto;
  }

  .primary-cta:hover {
    opacity: 0.92;
  }

  .secondary-actions {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    flex: 1 1 auto;
    justify-content: flex-end;
  }

  .secondary-btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.875rem;
    font-weight: 550;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: 1 1 auto;
  }

  .secondary-btn:hover:not(:disabled) {
    background-color: var(--bg-control-hover);
  }

  .home-main {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    max-width: 760px;
    margin: 0 auto;
    padding: var(--space-4) calc(var(--space-4) + env(safe-area-inset-right, 0px))
      calc(var(--space-6) + env(safe-area-inset-bottom, 0px))
      calc(var(--space-4) + env(safe-area-inset-left, 0px));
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
    font-size: 0.875rem;
    line-height: 1.45;
    border: 1px solid var(--border-hairline);
    overflow-wrap: anywhere;
  }

  .banner-status {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
    border-color: color-mix(in srgb, var(--color-emerald) 30%, var(--border-hairline));
  }

  .banner-error {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    border-color: color-mix(in srgb, var(--color-crimson) 30%, var(--border-hairline));
  }

  .projects-section {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .section-title {
    font-size: 1.25rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--text-primary);
  }

  .project-count {
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 600;
  }

  .empty-card {
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-lg);
    padding: var(--space-6) var(--space-4);
    box-shadow: var(--shadow-card);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: var(--space-3);
  }

  .empty-icon {
    width: 56px;
    height: 56px;
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    color: var(--accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .empty-title {
    font-size: 1.0625rem;
    font-weight: 650;
    color: var(--text-primary);
  }

  .empty-desc {
    max-width: 340px;
    font-size: 0.875rem;
    line-height: 1.5;
    color: var(--text-secondary);
  }

  .empty-cta {
    flex: 0 0 auto;
    margin-top: var(--space-1);
  }

  .projects-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .project-item {
    min-width: 0;
  }

  .project-card {
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-card);
    overflow: hidden;
    min-width: 0;
  }

  .project-card-row {
    display: flex;
    align-items: stretch;
    min-width: 0;
  }

  .project-card-main {
    flex: 1 1 auto;
    min-width: 0;
    padding: var(--space-3) var(--space-4);
    text-align: left;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }

  .project-card-main:hover {
    background-color: var(--bg-control);
  }

  .card-top-line {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-width: 0;
  }

  .lang-badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    font-size: 0.72rem;
    font-weight: 650;
    flex-shrink: 0;
  }

  .lang-badge.tone-blue {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .lang-badge.tone-emerald {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
  }

  .lang-badge.tone-amber {
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .lang-badge.tone-neutral {
    background-color: var(--bg-surface-secondary);
    color: var(--text-secondary);
  }

  .project-name {
    font-size: 1rem;
    font-weight: 650;
    color: var(--text-primary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .card-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 0.8125rem;
    color: var(--text-secondary);
  }

  .meta-sep {
    color: var(--text-muted);
  }

  .more-btn {
    min-width: 48px;
    min-height: var(--touch-target);
    padding: 0;
    border-left: 1px solid var(--border-hairline);
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .more-btn:hover {
    background-color: var(--bg-control-hover);
    color: var(--text-primary);
  }

  .card-menu {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    border-top: 1px solid var(--border-hairline);
    background-color: var(--bg-surface-secondary);
  }

  .card-menu-item {
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-2);
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--text-primary);
    border-right: 1px solid var(--border-hairline);
    text-align: center;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
  }

  .card-menu-item:last-child {
    border-right: none;
  }

  .card-menu-item:hover {
    background-color: var(--bg-control-hover);
  }

  .card-menu-item.is-danger {
    color: var(--color-crimson);
  }

  .section-title-group {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .sort-pill {
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--text-muted);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-pill);
    padding: 3px 9px;
    white-space: nowrap;
  }

  .empty-shell {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .starters-wrap {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    text-align: left;
    margin-top: var(--space-1);
  }

  .starters-heading {
    margin: 0;
    font-size: 0.8125rem;
    font-weight: 650;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }

  .empty-actions {
    width: 100%;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-2);
    margin-top: var(--space-1);
  }

  @media (min-width: 580px) {
    .primary-cta {
      flex: 0 0 auto;
    }

    .secondary-actions {
      flex: 0 0 auto;
    }

    .secondary-btn {
      flex: 0 0 auto;
    }
  }

  @media (max-width: 420px) {
    .top-bar-inner {
      padding: var(--space-2) var(--space-3) var(--space-3);
    }

    .home-main {
      padding: var(--space-3);
    }
  }
</style>
