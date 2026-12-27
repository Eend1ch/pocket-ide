<script lang="ts">
  import { t } from '../../core/i18n';
  import type { AppSettings, ThemeMode } from '../../core/meta/types';
  import { DEFAULT_THEME_ID } from '../../core/themes/builtins';
  import {
    cloneThemeForCustomization,
    exportThemeJson,
    getAllThemes,
    resolveActiveTheme,
    validateCustomThemeJson,
  } from '../../core/themes/registry';
  import type { ResolvedThemeMode, ThemeDefinition } from '../../core/themes/types';
  import Button from '../common/Button.svelte';
  import Icon from '../common/Icon.svelte';

  interface Props {
    settings: AppSettings;
    resolvedMode: ResolvedThemeMode;
    onUpdateSettings: (next: AppSettings) => void | Promise<void>;
  }

  let { settings, resolvedMode, onUpdateSettings }: Props = $props();

  const THEME_MODES = ['system', 'dark', 'light'] as const satisfies readonly ThemeMode[];

  let editingTheme = $state<ThemeDefinition | null>(null);
  let importOpen = $state(false);
  let importText = $state('');
  let importError = $state<string | null>(null);
  let statusNotice = $state<string | null>(null);
  let exportedJsonText = $state<string | null>(null);
  let previewModeOverride = $state<ResolvedThemeMode | null>(null);

  const allThemes = $derived(getAllThemes(settings.customThemes));
  const activeTheme = $derived(resolveActiveTheme(settings.themeId, settings.customThemes));
  const previewMode = $derived<ResolvedThemeMode>(previewModeOverride ?? resolvedMode);
  const previewPalette = $derived(activeTheme[previewMode]);
  const activeModeIndex = $derived(Math.max(0, THEME_MODES.indexOf(settings.theme)));

  async function selectThemeMode(mode: ThemeMode): Promise<void> {
    previewModeOverride = null;
    await onUpdateSettings({ ...settings, theme: mode });
  }

  async function selectThemePreset(themeId: string): Promise<void> {
    statusNotice = null;
    await onUpdateSettings({
      ...settings,
      themeId,
    });
  }

  function startNewCustomTheme(): void {
    statusNotice = null;
    importError = null;
    const suffix = (settings.customThemes?.length ?? 0) + 1;
    editingTheme = cloneThemeForCustomization(
      activeTheme,
      `custom-${activeTheme.id}-${suffix}`,
      `${activeTheme.name} ${suffix}`,
    );
  }

  function editCustomTheme(theme: ThemeDefinition): void {
    statusNotice = null;
    importError = null;
    editingTheme = theme;
  }

  async function handleSaveCustomTheme(saved: ThemeDefinition): Promise<void> {
    const existing = settings.customThemes ?? [];
    const index = existing.findIndex((item) => item.id === saved.id);
    const updatedList =
      index >= 0
        ? existing.map((item, i) => (i === index ? saved : item))
        : [...existing, saved];

    editingTheme = null;
    await onUpdateSettings({
      ...settings,
      customThemes: updatedList,
      themeId: saved.id,
    });
  }

  async function deleteCustomTheme(id: string): Promise<void> {
    const remaining = (settings.customThemes ?? []).filter((item) => item.id !== id);
    const nextThemeId = settings.themeId === id ? DEFAULT_THEME_ID : settings.themeId;
    await onUpdateSettings({
      ...settings,
      customThemes: remaining,
      themeId: nextThemeId,
    });
  }

  async function handleExportTheme(theme: ThemeDefinition): Promise<void> {
    const json = exportThemeJson(theme);
    exportedJsonText = json;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(json);
      } catch {
        // Ignore clipboard errors in headless environments
      }
    }
    statusNotice = $t('settings.themeCopiedJson');
  }

  async function handleImportJson(): Promise<void> {
    importError = null;
    statusNotice = null;
    const result = validateCustomThemeJson(importText);
    if (!result.ok) {
      importError = $t('settings.themeImportError', { detail: result.error });
      return;
    }

    const theme = result.theme;
    const existing = settings.customThemes ?? [];
    const index = existing.findIndex((item) => item.id === theme.id);
    const updatedList =
      index >= 0
        ? existing.map((item, i) => (i === index ? theme : item))
        : [...existing, theme];

    importOpen = false;
    importText = '';
    statusNotice = $t('settings.themeImportedSuccess', { name: theme.name });

    await onUpdateSettings({
      ...settings,
      customThemes: updatedList,
      themeId: theme.id,
    });
  }

  async function handleImportFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    importText = await file.text();
    input.value = '';
    await handleImportJson();
  }
</script>

<div class="theme-picker" data-testid="theme-picker">
  <div class="group">
    <span class="setting-label">{$t('settings.themeMode')}</span>
    <div
      class="segmented-track"
      role="group"
      aria-label={$t('settings.theme')}
    >
      <span
        class="segmented-thumb"
        aria-hidden="true"
        style:transform={`translateX(${activeModeIndex * 100}%)`}
      ></span>
      {#each THEME_MODES as mode (mode)}
        {@const isSelected = settings.theme === mode}
        <button
          type="button"
          class="segment-btn"
          class:is-active={isSelected}
          aria-pressed={isSelected}
          data-testid={`settings-theme-${mode}`}
          onclick={() => selectThemeMode(mode)}
        >
          {$t(`theme.${mode}`)}
        </button>
      {/each}
    </div>
  </div>

  <div class="group">
    <span class="setting-label">{$t('settings.themePalette')}</span>
    <div class="swatch-grid">
      {#each allThemes as theme (theme.id)}
        {@const palette = theme[resolvedMode]}
        {@const isSelected = activeTheme.id === theme.id}
        <button
          type="button"
          class="swatch-tile"
          class:is-selected={isSelected}
          aria-pressed={isSelected}
          data-testid={`theme-card-${theme.id}`}
          onclick={() => selectThemePreset(theme.id)}
        >
          <span
            class="swatch-circle"
            aria-hidden="true"
            style:background-color={palette.bgPrimary}
            style:border-color={palette.borderStrong}
          >
            <span class="swatch-accent" style:background-color={palette.accent}></span>
            <span class="swatch-kw" style:background-color={palette.synKeyword}></span>
          </span>
          <span class="swatch-name">{theme.name}</span>
        </button>
      {/each}
    </div>
  </div>

  <div class="group">
    <div class="preview-header">
      <span class="setting-label">{activeTheme.name}</span>
      <Button
        variant="secondary"
        testId={`theme-preview-toggle-${activeTheme.id}`}
        onclick={() => {
          previewModeOverride = previewMode === 'dark' ? 'light' : 'dark';
        }}
      >
        <span>
          {previewMode === 'dark'
            ? $t('settings.themeVariantDark')
            : $t('settings.themeVariantLight')}
        </span>
      </Button>
    </div>

    <pre
      class="shared-preview mono"
      data-testid={`theme-code-preview-${activeTheme.id}`}
      data-preview-mode={previewMode}
      style:background-color={previewPalette.bgPrimary}
      style:color={previewPalette.textPrimary}
      style:border-color={previewPalette.borderHairline}
    ><code><span style:color={previewPalette.synKeyword}>def</span> <span style:color={previewPalette.synFunction}>greet</span>(name):
    msg <span style:color={previewPalette.synOperator}>=</span> <span style:color={previewPalette.synString}>f"Hello, &#123;name&#125;"</span>
    <span style:color={previewPalette.synKeywordControl}>return</span> msg</code></pre>

    <div class="active-actions">
      <Button
        variant="secondary"
        testId={`theme-export-${activeTheme.id}`}
        onclick={() => handleExportTheme(activeTheme)}
      >
        <Icon name="upload" size={16} />
        <span>{$t('settings.themeExportJson')}</span>
      </Button>
      {#if activeTheme.custom}
        <Button
          variant="secondary"
          testId={`theme-edit-${activeTheme.id}`}
          onclick={() => editCustomTheme(activeTheme)}
        >
          {$t('settings.themeEdit')}
        </Button>
        <Button
          variant="destructive"
          testId={`theme-delete-${activeTheme.id}`}
          onclick={() => deleteCustomTheme(activeTheme.id)}
        >
          {$t('settings.themeDelete')}
        </Button>
      {/if}
    </div>
  </div>

  <div class="picker-footer">
    <Button
      variant="secondary"
      testId="theme-new-custom"
      onclick={startNewCustomTheme}
    >
      <Icon name="plus" size={16} />
      <span>{$t('settings.themeNewCustom')}</span>
    </Button>
    <Button
      variant="secondary"
      testId="theme-import-btn"
      onclick={() => {
        importOpen = !importOpen;
        importError = null;
      }}
    >
      <Icon name="download" size={16} />
      <span>{$t('settings.themeImportJson')}</span>
    </Button>
  </div>

  {#if statusNotice}
    <p class="status-notice" data-testid="theme-status-notice">{statusNotice}</p>
  {/if}

  {#if exportedJsonText}
    <textarea
      class="json-box mono"
      readonly
      rows="4"
      value={exportedJsonText}
      aria-label={$t('settings.themeExportJson')}
      data-testid="theme-exported-json"
    ></textarea>
  {/if}

  {#if importOpen}
    <div class="import-box" data-testid="theme-import-panel">
      <textarea
        class="json-box mono"
        rows="5"
        bind:value={importText}
        placeholder={$t('settings.themeImportPlaceholder')}
        aria-label={$t('settings.themeImportJson')}
        data-testid="theme-import-textarea"
      ></textarea>
      {#if importError}
        <p class="import-error" role="alert" data-testid="theme-import-error">
          {importError}
        </p>
      {/if}
      <div class="import-actions">
        <label class="file-upload-btn">
          {$t('settings.themeImportJson')} (.json)
          <input
            type="file"
            accept=".json,application/json"
            class="sr-only"
            data-testid="theme-import-file"
            onchange={handleImportFile}
          />
        </label>
        <Button
          variant="primary"
          testId="theme-import-submit"
          onclick={handleImportJson}
        >
          {$t('settings.themeApplyJson')}
        </Button>
      </div>
    </div>
  {/if}

  {#if editingTheme}
    {#await import('./CustomThemeEditor.svelte')}
      <p class="status-notice">{$t('common.loading')}</p>
    {:then mod}
      {@const CustomThemeEditor = mod.default}
      <CustomThemeEditor
        initialTheme={editingTheme}
        initialVariant={resolvedMode}
        onSave={handleSaveCustomTheme}
        onCancel={() => {
          editingTheme = null;
        }}
      />
    {/await}
  {/if}
</div>

<style>
  .theme-picker {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-width: 0;
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .setting-label {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .segmented-track {
    position: relative;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: var(--space-1);
    border-radius: var(--radius-md);
    background-color: var(--bg-control);
  }

  .segmented-thumb {
    position: absolute;
    top: var(--space-1);
    bottom: var(--space-1);
    left: var(--space-1);
    width: calc((100% - var(--space-2)) / 3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    box-shadow: var(--shadow-segment);
    transition: transform var(--duration-fast) var(--ease-out);
    pointer-events: none;
  }

  .segment-btn {
    position: relative;
    z-index: 1;
    min-width: 0;
    min-height: var(--touch-target);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .segment-btn.is-active {
    color: var(--text-primary);
    font-weight: var(--weight-semibold);
  }

  .swatch-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
  }

  .swatch-tile {
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    text-align: left;
    min-width: 0;
  }

  .swatch-tile.is-selected {
    border-color: var(--accent);
    background-color: var(--accent-soft);
  }

  .swatch-circle {
    width: 28px;
    height: 28px;
    border-radius: var(--radius-pill);
    border: 1px solid;
    position: relative;
    flex-shrink: 0;
    overflow: hidden;
  }

  .swatch-accent {
    position: absolute;
    right: 0;
    top: 0;
    bottom: 0;
    width: 50%;
  }

  .swatch-kw {
    position: absolute;
    right: 0;
    bottom: 0;
    width: 50%;
    height: 45%;
  }

  .swatch-name {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preview-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .shared-preview {
    margin: 0;
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-md);
    border: 1px solid;
    font-size: var(--text-sm);
    line-height: 1.55;
    white-space: pre;
    overflow-x: auto;
  }

  .active-actions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: var(--space-2);
  }

  .picker-footer {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
    padding-top: var(--space-3);
    border-top: 1px solid var(--border-hairline);
  }

  .status-notice {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .import-box {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
  }

  .json-box {
    width: 100%;
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
    line-height: 1.45;
    resize: vertical;
  }

  .import-error {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--color-crimson);
  }

  .import-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .file-upload-btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    display: inline-flex;
    align-items: center;
    cursor: pointer;
  }

  @media (prefers-reduced-motion: reduce) {
    .segmented-thumb {
      transition: none;
    }
  }
</style>
