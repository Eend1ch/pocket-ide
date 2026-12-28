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
    KeyboardMode,
    KeyboardTextLang,
  } from '../../core/meta/types';
  import type { MetaStore } from '../../core/meta/store';
  import { resolveActiveTheme, resolveThemeMode } from '../../core/themes/registry';
  import type { Workspace } from '../../core/workspace/types';
  import Button from '../common/Button.svelte';
  import Checkbox from '../common/Checkbox.svelte';
  import Icon, { type IconName } from '../common/Icon.svelte';
  import ModalDialog from '../common/ModalDialog.svelte';
  import { pressable } from '../common/pressable';
  import StorageView from './StorageView.svelte';
  import ThemePicker from './ThemePicker.svelte';

  export type SettingsTab = 'general' | 'editor' | 'appearance' | 'storage' | 'ai' | 'sync';
  type SettingsSection = 'hub' | 'editor' | 'appearance' | 'storage' | 'ai' | 'sync';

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
  const activeTheme = $derived(resolveActiveTheme(settings.themeId, settings.customThemes));

  const ACCESSORY_MODES = [
    'auto',
    'always',
    'never',
  ] as const satisfies readonly AccessoryBarMode[];

  const KEYBOARD_MODES = [
    'system',
    'pocket',
  ] as const satisfies readonly KeyboardMode[];

  const KEYBOARD_TEXT_LANGS = [
    'ru',
    'uk',
  ] as const satisfies readonly KeyboardTextLang[];

  const MIN_FONT_SIZE = 11;
  const MAX_FONT_SIZE = 24;
  const MIN_TRACE_STEPS = 10;
  const MAX_TRACE_STEPS = 200_000;

  let activeSection = $state<SettingsSection>('hub');
  let wasOpen = $state(false);
  const fontRangeId = `settings-font-size-${Math.random().toString(36).slice(2, 9)}`;
  const traceLimitId = `settings-trace-max-steps-${Math.random().toString(36).slice(2, 9)}`;

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      activeSection = initialTab === 'general' ? 'hub' : initialTab;
    } else if (!open && wasOpen) {
      wasOpen = false;
    }
  });

  const modalTitle = $derived.by(() => {
    switch (activeSection) {
      case 'editor':
        return $t('settings.section.editor');
      case 'appearance':
        return $t('settings.section.appearance');
      case 'ai':
        return $t('settings.section.ai');
      case 'storage':
        return $t('settings.section.storage');
      case 'sync':
        return $t('settings.section.sync');
      case 'hub':
      default:
        return $t('settings.title');
    }
  });

  const activeLocaleIndex = $derived(
    Math.max(0, SUPPORTED_LOCALES.indexOf(settings.locale ?? $localeStore)),
  );
  const activeAccessoryIndex = $derived(
    Math.max(0, ACCESSORY_MODES.indexOf(settings.accessoryBarMode)),
  );
  const activeKeyboardIndex = $derived(
    Math.max(0, KEYBOARD_MODES.indexOf(settings.keyboardMode ?? 'system')),
  );
  const activeTextLangIndex = $derived(
    Math.max(0, KEYBOARD_TEXT_LANGS.indexOf(settings.keyboardTextLang ?? 'ru')),
  );

  interface HubSectionRow {
    id: Exclude<SettingsSection, 'hub'>;
    icon: IconName;
    label: string;
    value: string;
    testId: string;
  }

  const hubRows = $derived<HubSectionRow[]>([
    {
      id: 'editor',
      icon: 'code',
      label: $t('settings.section.editor'),
      value: $t('settings.fontSizePx', { size: settings.fontSize }),
      testId: 'settings-section-editor',
    },
    {
      id: 'appearance',
      icon: 'palette',
      label: $t('settings.section.appearance'),
      value: activeTheme.name,
      testId: 'settings-section-appearance',
    },
    {
      id: 'ai',
      icon: 'sparkles',
      label: $t('settings.section.ai'),
      value: '',
      testId: 'settings-tab-ai',
    },
    {
      id: 'storage',
      icon: 'database',
      label: $t('settings.section.storage'),
      value: '',
      testId: 'settings-tab-storage',
    },
    {
      id: 'sync',
      icon: 'sync',
      label: $t('settings.section.sync'),
      value: '',
      testId: 'settings-tab-sync',
    },
  ]);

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

  async function selectAccessoryMode(mode: AccessoryBarMode): Promise<void> {
    await onUpdateSettings({ ...settings, accessoryBarMode: mode });
  }

  async function selectKeyboardMode(mode: KeyboardMode): Promise<void> {
    await onUpdateSettings({ ...settings, keyboardMode: mode });
  }

  async function toggleKeyboardCompat(checked: boolean): Promise<void> {
    await onUpdateSettings({ ...settings, keyboardCompatMode: checked });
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
  title={modalTitle}
  variant="sheet"
  maxWidth="540px"
  testId="settings-sheet"
  {onClose}
>
  {#snippet headerLeft()}
    {#if activeSection !== 'hub'}
      <Button
        variant="quiet"
        iconOnly
        ariaLabel={$t('common.back')}
        testId="settings-back-btn"
        onclick={() => {
          activeSection = 'hub';
        }}
      >
        <Icon name="back" size={18} />
      </Button>
    {/if}
  {/snippet}

  <div class="settings-container">
    {#if activeSection === 'hub'}
      <div class="setting-group" data-testid="settings-hub">
        <span class="setting-label">{$t('settings.language')}</span>
        <div
          class="segmented-track"
          role="group"
          aria-label={$t('settings.language')}
        >
          <span
            class="segmented-thumb"
            aria-hidden="true"
            style:transform={`translateX(${activeLocaleIndex * 100}%)`}
          ></span>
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

      <nav class="hub-list" aria-label={$t('settings.title')}>
        {#each hubRows as row (row.id)}
          <button
            type="button"
            class="hub-row"
            data-testid={row.testId}
            use:pressable={{ mode: 'row' }}
            onclick={() => {
              activeSection = row.id;
            }}
          >
            <span class="hub-row-icon" aria-hidden="true">
              <Icon name={row.icon} size={18} />
            </span>
            <span class="hub-row-label">{row.label}</span>
            {#if row.value}
              <span class="hub-row-value">{row.value}</span>
            {/if}
            <span class="hub-row-chevron" aria-hidden="true">
              <Icon name="chevron-right" size={16} />
            </span>
          </button>
        {/each}
      </nav>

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
    {:else if activeSection === 'editor'}
      <div class="section-panel" data-testid="settings-panel-editor">
        <div class="setting-group">
          <div class="label-row">
            <label for={fontRangeId} class="setting-label">
              {$t('settings.fontSize')}
            </label>
            <span class="value-caption mono" data-testid="settings-font-size-value">
              {$t('settings.fontSizePx', { size: settings.fontSize })}
            </span>
          </div>

          <div class="font-size-row">
            <Button
              variant="secondary"
              iconOnly
              ariaLabel={$t('settings.fontSizeDecrease')}
              disabled={settings.fontSize <= MIN_FONT_SIZE}
              testId="settings-font-size-dec"
              onclick={() => updateFontSize(settings.fontSize - 1)}
            >
              <Icon name="minus" size={18} />
            </Button>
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
            <Button
              variant="secondary"
              iconOnly
              ariaLabel={$t('settings.fontSizeIncrease')}
              disabled={settings.fontSize >= MAX_FONT_SIZE}
              testId="settings-font-size-inc"
              onclick={() => updateFontSize(settings.fontSize + 1)}
            >
              <Icon name="plus" size={18} />
            </Button>
          </div>
        </div>

        <div class="setting-group">
          <span class="setting-label">{$t('settings.keyboardMode')}</span>
          <div
            class="segmented-track cols-2"
            role="group"
            aria-label={$t('settings.keyboardMode')}
          >
            <span
              class="segmented-thumb"
              aria-hidden="true"
              style:transform={`translateX(${activeKeyboardIndex * 100}%)`}
            ></span>
            {#each KEYBOARD_MODES as mode (mode)}
              {@const isSelected = (settings.keyboardMode ?? 'system') === mode}
              <button
                type="button"
                class="segment-btn"
                class:is-active={isSelected}
                aria-pressed={isSelected}
                data-testid={`settings-keyboard-${mode}`}
                onclick={() => selectKeyboardMode(mode)}
              >
                {$t(`settings.keyboardMode.${mode}`)}
              </button>
            {/each}
          </div>
          {#if (settings.keyboardMode ?? 'system') === 'pocket'}
            <Checkbox
              checked={Boolean(settings.keyboardCompatMode)}
              label={$t('settings.keyboardCompat')}
              testId="settings-keyboard-compat"
              onchange={toggleKeyboardCompat}
            />
            <p class="setting-hint">{$t('settings.keyboardCompatHint')}</p>

            <Checkbox
              checked={settings.keyboardAutoSwitch ?? true}
              label={$t('settings.keyboardAutoSwitch')}
              testId="settings-keyboard-autoswitch"
              onchange={(checked) =>
                void onUpdateSettings({ ...settings, keyboardAutoSwitch: checked })
              }
            />

            <span class="setting-label">{$t('settings.keyboardTextLang')}</span>
            <div
              class="segmented-track cols-2"
              role="group"
              aria-label={$t('settings.keyboardTextLang')}
            >
              <span
                class="segmented-thumb"
                aria-hidden="true"
                style:transform={`translateX(${activeTextLangIndex * 100}%)`}
              ></span>
              {#each KEYBOARD_TEXT_LANGS as textLang (textLang)}
                {@const isSelected = (settings.keyboardTextLang ?? 'ru') === textLang}
                <button
                  type="button"
                  class="segment-btn"
                  class:is-active={isSelected}
                  aria-pressed={isSelected}
                  data-testid={`settings-keyboard-text-lang-${textLang}`}
                  onclick={() =>
                    void onUpdateSettings({ ...settings, keyboardTextLang: textLang })
                  }
                >
                  {$t(`language.${textLang}`)}
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="setting-group">
          <span class="setting-label">{$t('settings.accessoryMode')}</span>
          <div
            class="segmented-track"
            role="group"
            aria-label={$t('settings.accessoryMode')}
          >
            <span
              class="segmented-thumb"
              aria-hidden="true"
              style:transform={`translateX(${activeAccessoryIndex * 100}%)`}
            ></span>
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
      </div>
    {:else if activeSection === 'appearance'}
      <div class="section-panel" data-testid="settings-panel-appearance">
        <ThemePicker
          {settings}
          resolvedMode={effectiveResolvedTheme}
          {onUpdateSettings}
        />
      </div>
    {:else if activeSection === 'ai'}
      <div class="section-panel" data-testid="settings-panel-ai">
        {#await import('../ai/AiSettingsSection.svelte')}
          <p class="setting-hint">{$t('common.loading')}</p>
        {:then mod}
          {@const AiSettings = mod.default}
          <AiSettings {settings} {onUpdateSettings} />
        {/await}
      </div>
    {:else if activeSection === 'sync'}
      <div class="section-panel" data-testid="settings-panel-sync">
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
      <div class="section-panel" data-testid="settings-panel-storage">
        {#if storageSlot}
          {@render storageSlot()}
        {:else if engineManager}
          <StorageView
            {engineManager}
            {workspace}
            {settings}
            {onUpdateSettings}
            open={open && activeSection === 'storage'}
            onExportAll={onExportAll ?? (() => {})}
            {onAfterDeleteAll}
          />
        {:else}
          <div class="storage-placeholder" data-testid="settings-storage-coming-soon">
            <span class="storage-icon" aria-hidden="true">
              <Icon name="database" size={24} />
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

  .section-panel {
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
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .value-caption {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }

  .segmented-track {
    position: relative;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: var(--space-1);
    border-radius: var(--radius-md);
    background-color: var(--bg-control);
    min-width: 0;
  }

  .segmented-track.cols-2 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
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

  .segmented-track.cols-2 .segmented-thumb {
    width: calc((100% - var(--space-2)) / 2);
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

  @media (hover: hover) {
    .segment-btn:hover {
      color: var(--text-primary);
    }
  }

  .hub-list {
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    box-shadow: var(--surface-edge), var(--shadow-card);
    overflow: hidden;
  }

  .hub-row {
    width: 100%;
    min-height: 48px;
    padding: var(--space-2) var(--space-4);
    border: 0;
    border-radius: 0;
    background: transparent;
    color: var(--text-primary);
    display: flex;
    align-items: center;
    gap: var(--space-3);
    text-align: left;
  }

  .hub-row + .hub-row {
    border-top: 1px solid var(--border-hairline);
  }

  @media (hover: hover) {
    .hub-row:hover {
      background-color: var(--bg-control);
    }
  }

  .hub-row-icon {
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .hub-row-label {
    flex: 1 1 auto;
    min-width: 0;
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hub-row-value {
    font-size: var(--text-sm);
    color: var(--text-muted);
    max-width: 132px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .hub-row-chevron {
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .font-size-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .range-slider {
    flex: 1 1 auto;
    min-width: 0;
    height: var(--touch-target);
    accent-color: var(--accent);
    cursor: pointer;
  }

  .number-input {
    width: 120px;
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
    text-align: center;
    appearance: textfield;
    -moz-appearance: textfield;
  }

  .number-input::-webkit-inner-spin-button,
  .number-input::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  .number-input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 0;
    border-color: var(--accent);
  }

  .setting-hint {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
    line-height: 1.45;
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
    border: 0;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    color: var(--text-muted);
    background: transparent;
  }

  .storage-placeholder {
    padding: var(--space-5) var(--space-4);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: var(--space-2);
  }

  .storage-icon {
    color: var(--text-secondary);
    display: inline-flex;
  }

  .storage-title {
    margin: 0;
    font-size: var(--text-base);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .storage-desc {
    margin: 0;
    max-width: 340px;
    font-size: var(--text-sm);
    line-height: 1.5;
    color: var(--text-secondary);
  }

  @media (prefers-reduced-motion: reduce) {
    .segmented-thumb {
      transition: none;
    }
  }
</style>
