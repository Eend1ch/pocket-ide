<script lang="ts">
  import { t } from '../../core/i18n';
  import type { AppSettings } from '../../core/meta/types';
  import { DEFAULT_THEME_ID } from '../../core/themes/builtins';
  import {
    cloneThemeForCustomization,
    exportThemeJson,
    getAllThemes,
    resolveActiveTheme,
    validateCustomThemeJson,
  } from '../../core/themes/registry';
  import type { ResolvedThemeMode, ThemeDefinition } from '../../core/themes/types';
  import CustomThemeEditor from './CustomThemeEditor.svelte';

  interface Props {
    settings: AppSettings;
    resolvedMode: ResolvedThemeMode;
    onUpdateSettings: (next: AppSettings) => void | Promise<void>;
  }

  let { settings, resolvedMode, onUpdateSettings }: Props = $props();

  let editingTheme = $state<ThemeDefinition | null>(null);
  let importOpen = $state(false);
  let importText = $state('');
  let importError = $state<string | null>(null);
  let statusNotice = $state<string | null>(null);
  let exportedJsonText = $state<string | null>(null);

  const allThemes = $derived(getAllThemes(settings.customThemes));
  const activeTheme = $derived(resolveActiveTheme(settings.themeId, settings.customThemes));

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
  <span class="setting-label">{$t('settings.themePalette')}</span>

  <div class="theme-grid">
    {#each allThemes as theme (theme.id)}
      {@const palette = theme[resolvedMode]}
      {@const isSelected = activeTheme.id === theme.id}
      <div class="theme-card-wrap" class:is-selected={isSelected}>
        <button
          type="button"
          class="theme-card"
          aria-pressed={isSelected}
          data-testid={`theme-card-${theme.id}`}
          onclick={() => selectThemePreset(theme.id)}
        >
          <div class="swatches" aria-hidden="true">
            <span class="swatch-dot" style:background-color={palette.bgPrimary}></span>
            <span class="swatch-dot" style:background-color={palette.accent}></span>
            <span class="swatch-dot" style:background-color={palette.synKeyword}></span>
            <span class="swatch-dot" style:background-color={palette.synString}></span>
            <span class="swatch-dot" style:background-color={palette.synFunction}></span>
          </div>
          <div class="theme-info">
            <div class="theme-title-row">
              <span class="theme-name">{theme.name}</span>
              {#if theme.custom}
                <span class="custom-pill">{$t('settings.themeCustomBadge')}</span>
              {/if}
            </div>
            {#if theme.descriptionKey}
              <span class="theme-desc">{$t(theme.descriptionKey)}</span>
            {/if}
          </div>
        </button>

        {#if theme.custom || isSelected}
          <div class="card-actions">
            {#if theme.custom}
              <button
                type="button"
                class="mini-action"
                data-testid={`theme-edit-${theme.id}`}
                onclick={() => editCustomTheme(theme)}
              >
                {$t('settings.themeEdit')}
              </button>
              <button
                type="button"
                class="mini-action is-danger"
                data-testid={`theme-delete-${theme.id}`}
                onclick={() => deleteCustomTheme(theme.id)}
              >
                {$t('settings.themeDelete')}
              </button>
            {/if}
            <button
              type="button"
              class="mini-action"
              data-testid={`theme-export-${theme.id}`}
              onclick={() => handleExportTheme(theme)}
            >
              {$t('settings.themeExportJson')}
            </button>
          </div>
        {/if}
      </div>
    {/each}
  </div>

  <div class="picker-footer">
    <button
      type="button"
      class="footer-btn"
      data-testid="theme-new-custom"
      onclick={startNewCustomTheme}
    >
      {$t('settings.themeNewCustom')}
    </button>
    <button
      type="button"
      class="footer-btn"
      data-testid="theme-import-btn"
      onclick={() => {
        importOpen = !importOpen;
        importError = null;
      }}
    >
      {$t('settings.themeImportJson')}
    </button>
  </div>

  {#if statusNotice}
    <div class="status-notice" data-testid="theme-status-notice">{statusNotice}</div>
  {/if}

  {#if exportedJsonText}
    <textarea
      class="json-box mono"
      readonly
      rows="4"
      value={exportedJsonText}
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
        data-testid="theme-import-textarea"
      ></textarea>
      {#if importError}
        <div class="import-error" role="alert" data-testid="theme-import-error">
          {importError}
        </div>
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
        <button
          type="button"
          class="apply-btn"
          data-testid="theme-import-submit"
          onclick={handleImportJson}
        >
          {$t('settings.themeApplyJson')}
        </button>
      </div>
    </div>
  {/if}

  {#if editingTheme}
    <CustomThemeEditor
      initialTheme={editingTheme}
      initialVariant={resolvedMode}
      onSave={handleSaveCustomTheme}
      onCancel={() => {
        editingTheme = null;
      }}
    />
  {/if}
</div>

<style>
  .theme-picker {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .setting-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-secondary);
    letter-spacing: 0.01em;
    text-transform: uppercase;
  }

  .theme-grid {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .theme-card-wrap {
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    overflow: hidden;
  }

  .theme-card-wrap.is-selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  .theme-card {
    width: 100%;
    min-height: 52px;
    padding: 10px 12px;
    border: none;
    background: transparent;
    color: var(--text-primary);
    display: flex;
    align-items: center;
    gap: 12px;
    text-align: left;
    cursor: pointer;
  }

  .swatches {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .swatch-dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 1px solid var(--border-strong);
  }

  .theme-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }

  .theme-title-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .theme-name {
    font-size: 14px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .custom-pill {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: var(--radius-pill);
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .theme-desc {
    font-size: 12px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .card-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 0 12px 10px;
  }

  .mini-action {
    min-height: 44px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .mini-action.is-danger {
    color: var(--color-crimson);
  }

  .picker-footer {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .footer-btn {
    min-height: 44px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .status-notice {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
    font-size: 13px;
  }

  .import-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
  }

  .json-box {
    width: 100%;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background-color: var(--bg-surface-secondary);
    color: var(--text-primary);
    font-size: 12px;
    resize: vertical;
  }

  .import-error {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    font-size: 12px;
  }

  .import-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }

  .file-upload-btn,
  .apply-btn {
    min-height: 44px;
    padding: 0 14px;
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .file-upload-btn {
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
  }

  .apply-btn {
    background-color: var(--accent);
    border: 1px solid transparent;
    color: var(--accent-fg);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
  }
</style>
