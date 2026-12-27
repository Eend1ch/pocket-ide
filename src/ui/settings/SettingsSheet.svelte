<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { EngineManager } from '../../core/engines/manager';
  import {
    SUPPORTED_LOCALES,
    localeStore,
    setLocale,
    t,
    type Locale,
  } from '../../core/i18n';
  import type {
    AccessoryBarMode,
    AppSettings,
    ThemeMode,
  } from '../../core/meta/types';
  import { resolveThemeMode } from '../../core/themes/registry';
  import type { MetaStore } from '../../core/meta/store';
  import type { Workspace } from '../../core/workspace/types';
  import ModalDialog from '../common/ModalDialog.svelte';
  import StorageView from './StorageView.svelte';
  import ThemePicker from './ThemePicker.svelte';

  export type SettingsTab = 'general' | 'storage' | 'ai' | 'sync';

  interface Props {
    open: boolean;
    initialTab?: SettingsTab;
    settings: AppSettings;
    resolvedTheme?: 'dark' | 'light';
    onClose: () => void;
    onUpdateSettings: (next: AppSettings) => void | Promise<void>;
    storageSlot?: Snippet;
    engineManager?: EngineManager | null;
    workspace?: Workspace | null;
    metaStore?: MetaStore | null;
    onExportAll?: () => void | Promise<void>;
    onAfterDeleteAll?: () => void | Promise<void>;
    onProjectsSynced?: () => void | Promise<void>;
    onVersionTap?: () => void;
  }

  let {
    open,
    initialTab = 'general',
    settings,
    resolvedTheme,
    onClose,
    onUpdateSettings,
    storageSlot,
    engineManager = null,
    workspace = null,
    metaStore = null,
    onExportAll,
    onAfterDeleteAll,
    onProjectsSynced,
    onVersionTap,
  }: Props = $props();

  const effectiveResolvedTheme = $derived(
    resolvedTheme ?? resolveThemeMode(settings.theme),
  );

  const THEME_MODES = ['system', 'dark', 'light'] as const satisfies readonly ThemeMode[];
  const ACCESSORY_MODES = [
    'auto',
    'always',
    'never',
  ] as const satisfies readonly AccessoryBarMode[];

  const MIN_FONT_SIZE = 11;
  const MAX_FONT_SIZE = 24;
  const MIN_TRACE_STEPS = 10;
  const MAX_TRACE_STEPS = 200_000;

  let activeTab = $state<SettingsTab>('general');
  let wasOpen = $state(false);
  const fontRangeId = `settings-font-size-${Math.random().toString(36).slice(2, 9)}`;
  const traceLimitId = `settings-trace-max-steps-${Math.random().toString(36).slice(2, 9)}`;

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      activeTab = initialTab;
    } else if (!open && wasOpen) {
      wasOpen = false;
    }
  });

  function clampFontSize(size: number): number {
    return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(size)));
  }

  function clampTraceSteps(value: number): number {
    if (!Number.isFinite(value)) return 20_000;
    return Math.min(MAX_TRACE_STEPS, Math.max(MIN_TRACE_STEPS, Math.round(value)));
  }

  async function selectLocale(loc: Locale): Promise<void> {
    setLocale(loc);
    await onUpdateSettings({ ...settings, locale: loc });
  }

  async function selectTheme(mode: ThemeMode): Promise<void> {
    await onUpdateSettings({ ...settings, theme: mode });
  }

  async function selectAccessoryMode(mode: AccessoryBarMode): Promise<void> {
    await onUpdateSettings({ ...settings, accessoryBarMode: mode });
  }

  async function updateFontSize(next: number): Promise<void> {
    const clamped = clampFontSize(next);
    if (clamped === settings.fontSize) return;
    await onUpdateSettings({ ...settings, fontSize: clamped });
  }

  async function handleFontRangeInput(event: Event): Promise<void> {
    const target = event.currentTarget as HTMLInputElement;
    await updateFontSize(Number(target.value));
  }

  async function handleTraceMaxStepsChange(event: Event): Promise<void> {
    const target = event.currentTarget as HTMLInputElement;
    const parsed = Number.parseInt(target.value, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = clampTraceSteps(parsed);
    if (clamped === settings.traceMaxSteps) return;
    await onUpdateSettings({ ...settings, traceMaxSteps: clamped });
  }
</script>

<ModalDialog
  {open}
  title={$t('settings.title')}
  variant="sheet"
  maxWidth="540px"
  testId="settings-sheet"
  {onClose}
>
  <div class="settings-container">
    <div class="tabs-bar" role="tablist" aria-label={$t('settings.title')}>
      <button
        type="button"
        class="tab-btn"
        class:is-active={activeTab === 'general'}
        role="tab"
        aria-selected={activeTab === 'general'}
        data-testid="settings-tab-general"
        onclick={() => {
          activeTab = 'general';
        }}
      >
        {$t('settings.tabs.general')}
      </button>
      <button
        type="button"
        class="tab-btn"
        class:is-active={activeTab === 'storage'}
        role="tab"
        aria-selected={activeTab === 'storage'}
        data-testid="settings-tab-storage"
        onclick={() => {
          activeTab = 'storage';
        }}
      >
        {$t('settings.tabs.storage')}
      </button>
      <button
        type="button"
        class="tab-btn"
        class:is-active={activeTab === 'ai'}
        role="tab"
        aria-selected={activeTab === 'ai'}
        data-testid="settings-tab-ai"
        onclick={() => {
          activeTab = 'ai';
        }}
      >
        {$t('settings.tabs.ai')}
      </button>
      <button
        type="button"
        class="tab-btn"
        class:is-active={activeTab === 'sync'}
        role="tab"
        aria-selected={activeTab === 'sync'}
        data-testid="settings-tab-sync"
        onclick={() => {
          activeTab = 'sync';
        }}
      >
        {$t('settings.tabs.sync')}
      </button>
    </div>

    {#if activeTab === 'general'}
      <div class="tab-panel" role="tabpanel" data-testid="settings-panel-general">
        <div class="setting-group">
          <span class="setting-label">{$t('settings.language')}</span>
          <div
            class="segmented-grid"
            role="group"
            aria-label={$t('settings.language')}
          >
            {#each SUPPORTED_LOCALES as loc (loc)}
              {@const isSelected = (settings.locale ?? $localeStore) === loc}
              <button
                type="button"
                class="segment-btn"
                class:is-active={isSelected}
                aria-pressed={isSelected}
                data-testid={`settings-lang-${loc}`}
                onclick={() => selectLocale(loc)}
              >
                {$t(`language.${loc}`)}
              </button>
            {/each}
          </div>
        </div>

        <div class="setting-group">
          <span class="setting-label">{$t('settings.theme')}</span>
          <div
            class="segmented-grid"
            role="group"
            aria-label={$t('settings.theme')}
          >
            {#each THEME_MODES as mode (mode)}
              {@const isSelected = settings.theme === mode}
              <button
                type="button"
                class="segment-btn"
                class:is-active={isSelected}
                aria-pressed={isSelected}
                data-testid={`settings-theme-${mode}`}
                onclick={() => selectTheme(mode)}
              >
                {$t(`theme.${mode}`)}
              </button>
            {/each}
          </div>
        </div>

        <ThemePicker
          {settings}
          resolvedMode={effectiveResolvedTheme}
          {onUpdateSettings}
        />

        <div class="setting-group">
          <div class="label-row">
            <label for={fontRangeId} class="setting-label">
              {$t('settings.fontSize')}
            </label>
            <span class="font-size-badge mono" data-testid="settings-font-size-value">
              {$t('settings.fontSizePx', { size: settings.fontSize })}
            </span>
          </div>

          <div class="font-size-row">
            <button
              type="button"
              class="stepper-btn touch-target"
              aria-label={$t('settings.fontSizeDecrease')}
              disabled={settings.fontSize <= MIN_FONT_SIZE}
              data-testid="settings-font-size-dec"
              onclick={() => updateFontSize(settings.fontSize - 1)}
            >
              −
            </button>
            <input
              id={fontRangeId}
              type="range"
              class="range-slider"
              min={MIN_FONT_SIZE}
              max={MAX_FONT_SIZE}
              step="1"
              value={settings.fontSize}
              oninput={handleFontRangeInput}
              data-testid="settings-font-size"
            />
            <button
              type="button"
              class="stepper-btn touch-target"
              aria-label={$t('settings.fontSizeIncrease')}
              disabled={settings.fontSize >= MAX_FONT_SIZE}
              data-testid="settings-font-size-inc"
              onclick={() => updateFontSize(settings.fontSize + 1)}
            >
              +
            </button>
          </div>
        </div>

        <div class="setting-group">
          <span class="setting-label">{$t('settings.accessoryMode')}</span>
          <div
            class="segmented-grid"
            role="group"
            aria-label={$t('settings.accessoryMode')}
          >
            {#each ACCESSORY_MODES as mode (mode)}
              {@const isSelected = settings.accessoryBarMode === mode}
              <button
                type="button"
                class="segment-btn"
                class:is-active={isSelected}
                aria-pressed={isSelected}
                data-testid={`settings-accessory-${mode}`}
                onclick={() => selectAccessoryMode(mode)}
              >
                {$t(`settings.accessoryMode.${mode}`)}
              </button>
            {/each}
          </div>
        </div>

        <div class="setting-group">
          <div class="label-row">
            <label for={traceLimitId} class="setting-label">
              {$t('settings.traceMaxSteps')}
            </label>
            <input
              id={traceLimitId}
              type="number"
              class="number-input mono"
              min={MIN_TRACE_STEPS}
              max={MAX_TRACE_STEPS}
              step="100"
              value={settings.traceMaxSteps}
              oninput={handleTraceMaxStepsChange}
              onchange={handleTraceMaxStepsChange}
              data-testid="settings-trace-max-steps"
            />
          </div>
          <p class="setting-hint">{$t('settings.traceMaxStepsHint')}</p>
        </div>

        <div class="version-row">
          <button
            type="button"
            class="version-tap-btn mono"
            data-testid="settings-version-label"
            onclick={() => onVersionTap?.()}
          >
            {$t('settings.versionLabel')}
          </button>
        </div>
      </div>
    {:else if activeTab === 'ai'}
      <div class="tab-panel" role="tabpanel" data-testid="settings-panel-ai">
        {#await import('../ai/AiSettingsSection.svelte')}
          <p class="setting-hint">{$t('common.loading')}</p>
        {:then mod}
          {@const AiSettings = mod.default}
          <AiSettings {settings} {onUpdateSettings} />
        {/await}
      </div>
    {:else if activeTab === 'sync'}
      <div class="tab-panel" role="tabpanel" data-testid="settings-panel-sync">
        {#await import('../sync/SyncSettingsSection.svelte')}
          <p class="setting-hint">{$t('common.loading')}</p>
        {:then mod}
          {@const SyncSettings = mod.default}
          <SyncSettings
            {settings}
            {workspace}
            {metaStore}
            {onUpdateSettings}
            {onProjectsSynced}
          />
        {/await}
      </div>
    {:else}
      <div class="tab-panel" role="tabpanel" data-testid="settings-panel-storage">
        {#if storageSlot}
          {@render storageSlot()}
        {:else if engineManager}
          <StorageView
            {engineManager}
            {workspace}
            {settings}
            {onUpdateSettings}
            open={open && activeTab === 'storage'}
            onExportAll={onExportAll ?? (() => {})}
            {onAfterDeleteAll}
          />
        {:else}
          <div class="storage-placeholder" data-testid="settings-storage-coming-soon">
            <span class="storage-icon" aria-hidden="true">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <ellipse cx="12" cy="5" rx="9" ry="3" />
                <path d="M3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5" />
                <path d="M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3" />
              </svg>
            </span>
            <h3 class="storage-title">{$t('settings.storageTitle')}</h3>
            <p class="storage-desc">{$t('settings.storageComingSoon')}</p>
          </div>
        {/if}
      </div>
    {/if}
  </div>
</ModalDialog>

<style>
  .settings-container {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .tabs-bar {
    position: sticky;
    top: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    padding: 3px;
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    gap: 4px;
  }

  .tabs-bar::-webkit-scrollbar {
    display: none;
  }

  .tab-btn {
    flex: 1 0 auto;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: 9px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .tab-btn:hover {
    color: var(--text-primary);
  }

  .tab-btn.is-active {
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    box-shadow: var(--shadow-segment);
  }

  .tab-panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .setting-group {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .setting-label {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .font-size-badge {
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .segmented-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: 3px;
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    gap: 3px;
  }

  .segment-btn {
    min-width: 0;
    min-height: var(--touch-target);
    padding: 0 var(--space-2);
    border-radius: 9px;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .segment-btn:hover {
    color: var(--text-primary);
  }

  .segment-btn.is-active {
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    box-shadow: var(--shadow-segment);
  }

  .font-size-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .stepper-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0;
    border-radius: var(--radius-sm);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 1.125rem;
    font-weight: 600;
    flex-shrink: 0;
  }

  .stepper-btn:hover:not(:disabled) {
    background-color: var(--bg-control-hover);
  }

  .range-slider {
    flex: 1 1 auto;
    min-width: 0;
    height: var(--touch-target);
    accent-color: var(--accent);
    cursor: pointer;
  }

  .storage-placeholder {
    padding: var(--space-5) var(--space-4);
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: var(--space-2);
  }

  .storage-icon {
    width: 48px;
    height: 48px;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    color: var(--accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .storage-title {
    font-size: 0.9375rem;
    font-weight: 650;
    color: var(--text-primary);
  }

  .storage-desc {
    max-width: 340px;
    font-size: 0.84375rem;
    line-height: 1.5;
    color: var(--text-secondary);
  }

  .number-input {
    width: 120px;
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background-color: var(--bg-surface-secondary);
    color: var(--text-primary);
    font-size: 0.9375rem;
    text-align: right;
  }

  .number-input:focus {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .setting-hint {
    font-size: 0.8125rem;
    color: var(--text-muted);
    line-height: 1.4;
  }

  .version-row {
    display: flex;
    justify-content: center;
    padding-top: var(--space-2);
  }

  .version-tap-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    font-size: 0.78rem;
    color: var(--text-muted);
    background: transparent;
  }
</style>
