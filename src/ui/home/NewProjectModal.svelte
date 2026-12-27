<script lang="ts">
  import { tick } from 'svelte';
  import { isTranslationKey, t } from '../../core/i18n';
  import { PROJECT_TEMPLATES } from '../../core/projects/templates';
  import type { ProjectTemplate, TemplateId } from '../../core/projects/types';
  import ModalDialog from '../common/ModalDialog.svelte';
  import { getLangBadgeLabel, getLangTone } from '../common/format';

  interface Props {
    open: boolean;
    busy?: boolean;
    errorMessage?: string | null;
    templates?: readonly ProjectTemplate[];
    onClose: () => void;
    onCreate: (name: string, templateId: TemplateId) => void | Promise<void>;
  }

  let {
    open,
    busy = false,
    errorMessage = null,
    templates = PROJECT_TEMPLATES,
    onClose,
    onCreate,
  }: Props = $props();

  let projectName = $state('');
  let selectedTemplateId = $state<TemplateId>('web');
  let nameInput = $state<HTMLInputElement | null>(null);
  let wasOpen = $state(false);
  const nameInputId = `new-project-name-${Math.random().toString(36).slice(2, 9)}`;

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      projectName = '';
      selectedTemplateId = templates[0]?.id ?? 'web';
      void tick().then(() => {
        nameInput?.focus();
      });
    } else if (!open && wasOpen) {
      wasOpen = false;
    }
  });

  function resolveKey(key: string): string {
    return isTranslationKey(key) ? $t(key) : key;
  }

  function getSelectedTemplate(): ProjectTemplate | undefined {
    return templates.find((tpl) => tpl.id === selectedTemplateId) ?? templates[0];
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    const selected = getSelectedTemplate();
    const fallbackName = selected ? resolveKey(selected.nameKey) : $t('home.projectNamePlaceholder');
    const resolvedName = projectName.trim() || fallbackName;
    await onCreate(resolvedName, selected?.id ?? selectedTemplateId);
  }
</script>

<ModalDialog
  {open}
  title={$t('home.newProjectTitle')}
  variant="sheet"
  maxWidth="560px"
  testId="new-project-modal"
  {onClose}
>
  <form class="new-project-form" onsubmit={handleSubmit}>
    <div class="field">
      <label for={nameInputId} class="field-label">{$t('home.projectName')}</label>
      <input
        id={nameInputId}
        bind:this={nameInput}
        type="text"
        class="text-input"
        bind:value={projectName}
        placeholder={getSelectedTemplate()
          ? resolveKey(getSelectedTemplate()!.nameKey)
          : $t('home.projectNamePlaceholder')}
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
        disabled={busy}
        data-testid="project-name-input"
      />
    </div>

    <div class="field">
      <span class="field-label">{$t('home.chooseTemplate')}</span>
      <div class="template-grid" role="radiogroup" aria-label={$t('home.chooseTemplate')}>
        {#each templates as tpl (tpl.id)}
          {@const selected = selectedTemplateId === tpl.id}
          {@const tone = getLangTone(tpl.lang)}
          <button
            type="button"
            class="template-card"
            class:is-selected={selected}
            role="radio"
            aria-checked={selected}
            data-testid={`template-${tpl.id}`}
            disabled={busy}
            onclick={() => {
              selectedTemplateId = tpl.id;
            }}
          >
            <div class="template-head">
              <span class="lang-badge tone-{tone} mono">
                {getLangBadgeLabel(tpl.lang, $t)}
              </span>
              <span class="template-name">{resolveKey(tpl.nameKey)}</span>
            </div>
            <p class="template-desc">{resolveKey(tpl.descKey)}</p>
          </button>
        {/each}
      </div>
    </div>

    {#if errorMessage}
      <p class="form-error" role="alert" data-testid="new-project-error">
        {errorMessage}
      </p>
    {/if}

    <div class="modal-actions">
      <button
        type="button"
        class="btn btn-secondary"
        disabled={busy}
        onclick={onClose}
        data-testid="create-project-cancel"
      >
        {$t('common.cancel')}
      </button>
      <button
        type="submit"
        class="btn btn-primary"
        disabled={busy}
        data-testid="create-project-submit"
      >
        {busy ? $t('common.loading') : $t('common.create')}
      </button>
    </div>
  </form>
</ModalDialog>

<style>
  .new-project-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .field-label {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .text-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: 10px var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-surface-secondary);
    color: var(--text-primary);
    font-size: 1rem;
    line-height: 1.4;
  }

  .text-input:focus {
    outline: none;
    border-color: var(--accent);
  }

  .template-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
  }

  .template-card {
    min-height: 82px;
    padding: var(--space-3);
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background-color: var(--bg-surface-secondary);
    text-align: left;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: flex-start;
    gap: 6px;
    min-width: 0;
  }

  .template-card:hover {
    background-color: var(--bg-control-hover);
  }

  .template-card.is-selected {
    border-color: var(--accent);
    background-color: var(--accent-soft);
  }

  .template-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-width: 0;
  }

  .lang-badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: var(--radius-pill);
    font-size: 0.7rem;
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
    background-color: var(--bg-control);
    color: var(--text-secondary);
  }

  .template-name {
    font-size: 0.875rem;
    font-weight: 650;
    color: var(--text-primary);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .template-desc {
    font-size: 0.78rem;
    line-height: 1.4;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .form-error {
    font-size: 0.8125rem;
    color: var(--color-crimson);
    line-height: 1.4;
  }

  .modal-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
    padding-top: var(--space-1);
  }

  .btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-4);
    border-radius: var(--radius-sm);
    font-size: 0.9375rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .btn-secondary {
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
  }

  .btn-secondary:hover {
    background-color: var(--bg-control-hover);
  }

  .btn-primary {
    background-color: var(--accent);
    color: var(--accent-fg);
  }

  .btn-primary:hover {
    opacity: 0.92;
  }

  @media (max-width: 480px) {
    .template-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
