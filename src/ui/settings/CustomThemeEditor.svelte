<script lang="ts">
  import { untrack } from 'svelte';
  import { isTranslationKey, t, type TranslationKey } from '../../core/i18n';
  import { contrastRatio, isValidHexColor, normalizeHexColor } from '../../core/themes/contrast';
  import type {
    ResolvedThemeMode,
    ThemeDefinition,
    ThemeTokenKey,
    ThemeTokens,
  } from '../../core/themes/types';
  import Button from '../common/Button.svelte';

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

  function safeRatio(fg: string, bg: string): number {
    try {
      return Number(contrastRatio(fg, bg).toFixed(2));
    } catch {
      return 1;
    }
  }

  const contrastSummary = $derived.by(() => {
    const tokens = activeTokens;
    const checks: Array<{ ratio: number; min: number }> = [
      { ratio: safeRatio(tokens.textPrimary, tokens.bgPrimary), min: 4.5 },
      { ratio: safeRatio(tokens.textSecondary, tokens.bgPrimary), min: 4.5 },
      { ratio: safeRatio(tokens.textMuted, tokens.bgElevated), min: 4.5 },
      { ratio: safeRatio(tokens.borderStrong, tokens.bgElevated), min: 3.0 },
      { ratio: safeRatio(tokens.synKeyword, tokens.bgPrimary), min: 4.5 },
      { ratio: safeRatio(tokens.synString, tokens.bgPrimary), min: 4.5 },
      { ratio: safeRatio(tokens.synComment, tokens.bgPrimary), min: 4.5 },
    ];
    const failed = checks.filter((c) => c.ratio < c.min).length;
    return {
      textRatio: checks[0]!.ratio,
      failed,
    };
  });

  function formatTokenLabel(key: ThemeTokenKey): string {
    const translationKey = `settings.themeToken.${key}`;
    if (isTranslationKey(translationKey)) {
      return $t(translationKey as TranslationKey);
    }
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
        class:is-warn={contrastSummary.failed > 0}
        data-testid="custom-theme-contrast"
      >
        {contrastSummary.failed === 0
          ? $t('settings.themeContrastAllPass', { ratio: contrastSummary.textRatio })
          : $t('settings.themeContrastIssues', {
              count: contrastSummary.failed,
              ratio: contrastSummary.textRatio,
            })}
      </span>
    </div>
    <pre
      class="code-preview mono"
      style:background-color={activeTokens.bgPrimary}
      style:color={activeTokens.textPrimary}
      style:border-color={activeTokens.borderStrong}
    ><code><span style:color={activeTokens.synComment}>{$t('settings.themePreviewComment')}</span>
<span style:color={activeTokens.synKeyword}>def</span> <span style:color={activeTokens.synFunction}>greet</span>(name):
    count = <span style:color={activeTokens.synNumber}>3</span>
    <span style:color={activeTokens.synKeywordControl}>return</span> <span style:color={activeTokens.synString}>f"Hello, &#123;name&#125;!"</span></code></pre>
  </div>

  {#each [
    { label: $t('settings.themeGroupSurfaces'), keys: SURFACE_KEYS },
    { label: $t('settings.themeGroupText'), keys: TEXT_ACCENT_KEYS },
    { label: $t('settings.themeGroupSyntax'), keys: SYNTAX_KEYS },
  ] as group (group.label)}
    <details class="token-group" open={group.keys === SURFACE_KEYS}>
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
    <Button
      variant="secondary"
      testId="custom-theme-cancel"
      onclick={onCancel}
    >
      {$t('settings.themeCancel')}
    </Button>
    <Button
      variant="primary"
      testId="custom-theme-save"
      onclick={handleSave}
    >
      {$t('settings.themeSave')}
    </Button>
  </div>
</div>

<style>
  .custom-editor {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
  }

  .editor-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .editor-title {
    margin: 0;
    font-size: var(--text-base);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .field-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .field-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .text-input,
  .hex-input {
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
  }

  .hex-input {
    width: 112px;
  }

  .variant-tabs {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-1);
    padding: var(--space-1);
    border-radius: var(--radius-md);
    background-color: var(--bg-control);
  }

  .variant-btn {
    min-height: var(--touch-target);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .variant-btn.is-active {
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    font-weight: var(--weight-semibold);
  }

  .preview-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .preview-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .contrast-badge {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--color-emerald);
  }

  .contrast-badge.is-warn {
    color: var(--color-amber);
  }

  .code-preview {
    margin: 0;
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid;
    font-size: var(--text-sm);
    line-height: 1.5;
    white-space: pre;
    overflow-x: auto;
  }

  .token-group {
    border-top: 1px solid var(--border-hairline);
    padding-top: var(--space-2);
  }

  .group-summary {
    min-height: var(--touch-target);
    display: flex;
    align-items: center;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    cursor: pointer;
  }

  .token-grid {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-top: var(--space-2);
  }

  .token-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-width: 0;
  }

  .token-name {
    font-size: var(--text-xs);
    color: var(--text-secondary);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .token-inputs {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .color-well {
    width: var(--touch-target);
    height: var(--touch-target);
    padding: var(--space-1);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    cursor: pointer;
  }

  .editor-actions {
    position: sticky;
    bottom: calc(var(--space-4) * -1);
    z-index: 2;
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4) var(--space-4);
    margin: var(--space-2) calc(var(--space-4) * -1) calc(var(--space-4) * -1);
    background-color: var(--bg-elevated);
    border-top: 1px solid var(--border-hairline);
    border-radius: 0 0 var(--radius-md) var(--radius-md);
  }
</style>
