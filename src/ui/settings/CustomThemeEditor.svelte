<script lang="ts">
  import { untrack } from 'svelte';
  import { t } from '../../core/i18n';
  import { contrastRatio, isValidHexColor, normalizeHexColor } from '../../core/themes/contrast';
  import type {
    ResolvedThemeMode,
    ThemeDefinition,
    ThemeTokenKey,
    ThemeTokens,
  } from '../../core/themes/types';

  interface Props {
    initialTheme: ThemeDefinition;
    initialVariant: ResolvedThemeMode;
    onSave: (theme: ThemeDefinition) => void | Promise<void>;
    onCancel: () => void;
  }

  let { initialTheme, initialVariant, onSave, onCancel }: Props = $props();

  let draft = $state<ThemeDefinition>(
    untrack(() => JSON.parse(JSON.stringify(initialTheme)) as ThemeDefinition),
  );
  let activeVariant = $state<ResolvedThemeMode>(untrack(() => initialVariant));
  let trackedId = untrack(() => initialTheme.id);

  $effect(() => {
    if (initialTheme.id !== trackedId) {
      trackedId = initialTheme.id;
      draft = JSON.parse(JSON.stringify(initialTheme)) as ThemeDefinition;
      activeVariant = initialVariant;
    }
  });

  const SURFACE_KEYS: readonly ThemeTokenKey[] = [
    'bgPrimary',
    'bgElevated',
    'bgSurfaceSecondary',
    'bgHeader',
    'bgControl',
    'bgControlHover',
    'borderHairline',
    'borderStrong',
  ];

  const TEXT_ACCENT_KEYS: readonly ThemeTokenKey[] = [
    'textPrimary',
    'textSecondary',
    'textMuted',
    'accent',
    'colorEmerald',
    'colorAmber',
    'colorCrimson',
    'editorSelection',
    'editorActiveLine',
    'editorSelectionMatch',
    'editorBracketBg',
    'editorBracketOutline',
    'editorSnippetBg',
  ];

  const SYNTAX_KEYS: readonly ThemeTokenKey[] = [
    'synComment',
    'synVariable',
    'synOperator',
    'synProperty',
    'synKeyword',
    'synKeywordControl',
    'synString',
    'synNumber',
    'synMeta',
    'synType',
    'synFunction',
    'synRegexp',
    'synInvalid',
  ];

  const activeTokens = $derived<ThemeTokens>(draft[activeVariant]);

  const textContrast = $derived.by(() => {
    try {
      return Number(contrastRatio(activeTokens.textPrimary, activeTokens.bgPrimary).toFixed(2));
    } catch {
      return 1;
    }
  });

  function formatTokenLabel(key: string): string {
    return key.replace(/([A-Z])/g, ' $1').replace(/^./, (ch) => ch.toUpperCase());
  }

  function updateTokenColor(key: ThemeTokenKey, raw: string): void {
    if (!isValidHexColor(raw)) return;
    const hex = normalizeHexColor(raw);
    draft = {
      ...draft,
      [activeVariant]: {
        ...draft[activeVariant],
        [key]: hex,
      },
    };
  }

  function handleHexInput(key: ThemeTokenKey, event: Event): void {
    const value = (event.currentTarget as HTMLInputElement).value.trim();
    if (isValidHexColor(value)) {
      updateTokenColor(key, value);
    }
  }

  async function handleSave(): Promise<void> {
    const cleanedName = draft.name.trim() || 'Custom Theme';
    await onSave({
      ...draft,
      name: cleanedName,
      custom: true,
    });
  }
</script>

<div class="custom-editor" data-testid="custom-theme-editor">
  <div class="editor-header">
    <h4 class="editor-title">{$t('settings.themeEditorTitle')}</h4>
  </div>

  <div class="field-block">
    <label class="field-label" for="custom-theme-name-input">{$t('settings.themeNameLabel')}</label>
    <input
      id="custom-theme-name-input"
      type="text"
      class="text-input"
      bind:value={draft.name}
      data-testid="custom-theme-name"
    />
  </div>

  <div class="variant-tabs" role="tablist">
    <button
      type="button"
      class="variant-btn"
      class:is-active={activeVariant === 'dark'}
      role="tab"
      aria-selected={activeVariant === 'dark'}
      data-testid="custom-theme-variant-dark"
      onclick={() => {
        activeVariant = 'dark';
      }}
    >
      {$t('settings.themeVariantDark')}
    </button>
    <button
      type="button"
      class="variant-btn"
      class:is-active={activeVariant === 'light'}
      role="tab"
      aria-selected={activeVariant === 'light'}
      data-testid="custom-theme-variant-light"
      onclick={() => {
        activeVariant = 'light';
      }}
    >
      {$t('settings.themeVariantLight')}
    </button>
  </div>

  <div class="preview-block">
    <div class="preview-top">
      <span class="field-label">{$t('settings.themePreviewLabel')}</span>
      <span
        class="contrast-badge"
        class:is-warn={textContrast < 4.5}
        data-testid="custom-theme-contrast"
      >
        {textContrast >= 4.5
          ? $t('settings.themeContrastPass', { ratio: textContrast })
          : $t('settings.themeContrastWarn', { ratio: textContrast })}
      </span>
    </div>
    <pre
      class="code-preview"
      style:background-color={activeTokens.bgPrimary}
      style:color={activeTokens.textPrimary}
      style:border-color={activeTokens.borderStrong}
    ><code><span style:color={activeTokens.synComment}># Preview snippet</span>
<span style:color={activeTokens.synKeyword}>def</span> <span style:color={activeTokens.synFunction}>greet</span>(name):
    count = <span style:color={activeTokens.synNumber}>3</span>
    <span style:color={activeTokens.synKeywordControl}>return</span> <span style:color={activeTokens.synString}>f"Hello, &#123;name&#125;!"</span></code></pre>
  </div>

  {#each [
    { label: $t('settings.themeGroupSurfaces'), keys: SURFACE_KEYS },
    { label: $t('settings.themeGroupText'), keys: TEXT_ACCENT_KEYS },
    { label: $t('settings.themeGroupSyntax'), keys: SYNTAX_KEYS },
  ] as group (group.label)}
    <details class="token-group" open={group.keys === SYNTAX_KEYS || group.keys === SURFACE_KEYS}>
      <summary class="group-summary">{group.label}</summary>
      <div class="token-grid">
        {#each group.keys as tokenKey (tokenKey)}
          <div class="token-row">
            <span class="token-name">{formatTokenLabel(tokenKey)}</span>
            <div class="token-inputs">
              <input
                type="color"
                class="color-well"
                value={activeTokens[tokenKey]}
                oninput={(e) => updateTokenColor(tokenKey, (e.currentTarget as HTMLInputElement).value)}
                aria-label={`${tokenKey} color`}
                data-testid={`token-picker-${tokenKey}`}
              />
              <input
                type="text"
                class="hex-input mono"
                value={activeTokens[tokenKey]}
                onchange={(e) => handleHexInput(tokenKey, e)}
                aria-label={`${tokenKey} hex`}
                data-testid={`token-hex-${tokenKey}`}
              />
            </div>
          </div>
        {/each}
      </div>
    </details>
  {/each}

  <div class="editor-actions">
    <button
      type="button"
      class="btn-secondary"
      data-testid="custom-theme-cancel"
      onclick={onCancel}
    >
      {$t('settings.themeCancel')}
    </button>
    <button
      type="button"
      class="btn-primary"
      data-testid="custom-theme-save"
      onclick={handleSave}
    >
      {$t('settings.themeSave')}
    </button>
  </div>
</div>

<style>
  .custom-editor {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
  }

  .editor-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .field-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .field-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .text-input {
    min-height: 44px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 15px;
  }

  .variant-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 4px;
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-sm);
  }

  .variant-btn {
    min-height: 44px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .variant-btn.is-active {
    background-color: var(--accent);
    color: var(--accent-fg);
  }

  .preview-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .preview-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .contrast-badge {
    font-size: 11px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
  }

  .contrast-badge.is-warn {
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .code-preview {
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.45;
    overflow-x: auto;
  }

  .token-group {
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-sm);
    padding: 6px 10px;
  }

  .group-summary {
    min-height: 44px;
    display: flex;
    align-items: center;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .token-grid {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 6px 0;
  }

  .token-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .token-name {
    font-size: 12px;
    color: var(--text-secondary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .token-inputs {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .color-well {
    width: 44px;
    height: 44px;
    padding: 2px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: transparent;
    cursor: pointer;
  }

  .hex-input {
    width: 86px;
    min-height: 44px;
    padding: 0 8px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background-color: var(--bg-surface-secondary);
    color: var(--text-primary);
    font-size: 12px;
  }

  .editor-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: 4px;
  }

  .btn-secondary,
  .btn-primary {
    min-height: 44px;
    padding: 0 16px;
    border-radius: var(--radius-sm);
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }

  .btn-secondary {
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
  }

  .btn-primary {
    background-color: var(--accent);
    border: 1px solid transparent;
    color: var(--accent-fg);
  }
</style>
