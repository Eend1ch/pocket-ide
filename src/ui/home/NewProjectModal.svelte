<script lang="ts">
  import { tick } from 'svelte';
  import { isTranslationKey, t } from '../../core/i18n';
  import { PROJECT_TEMPLATES } from '../../core/projects/templates';
  import type { ProjectTemplate, TemplateId } from '../../core/projects/types';
  import Button from '../common/Button.svelte';
  import ModalDialog from '../common/ModalDialog.svelte';
  import { getLangBadgeLabel } from '../common/format';
  import { pressable } from '../common/pressable';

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
  const formId = `new-project-form-${Math.random().toString(36).slice(2, 9)}`;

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
  hasUnsavedChanges={projectName.trim().length > 0}
  {onClose}
>
  <form id={formId} class="new-project-form" onsubmit={handleSubmit}>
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
      <div class="template-list" role="radiogroup" aria-label={$t('home.chooseTemplate')}>
        {#each templates as tpl (tpl.id)}
          {@const selected = selectedTemplateId === tpl.id}
          <button
            type="button"
            class="template-row"
            class:is-selected={selected}
            role="radio"
            aria-checked={selected}
            data-testid={`template-${tpl.id}`}
            disabled={busy}
            use:pressable={{ mode: 'row' }}
            onclick={() => {
              selectedTemplateId = tpl.id;
            }}
          >
            <div class="template-head">
              <span class="template-name">{resolveKey(tpl.nameKey)}</span>
              <span class="template-lang mono">{getLangBadgeLabel(tpl.lang, $t)}</span>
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
  </form>

  {#snippet footer()}
    <div class="modal-actions">
      <Button
        variant="secondary"
        disabled={busy}
        onclick={onClose}
        testId="create-project-cancel"
      >
        {$t('common.cancel')}
      </Button>
      <Button
        variant="primary"
        type="button"
        loading={busy}
        disabled={busy}
        testId="create-project-submit"
        onclick={() => {
          const form = document.getElementById(formId) as HTMLFormElement | null;
          form?.requestSubmit();
        }}
      >
        {busy ? $t('common.loading') : $t('common.create')}
      </Button>
    </div>
  {/snippet}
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
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .text-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
    line-height: 1.4;
  }

  .text-input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 0;
    border-color: var(--accent);
  }

  .template-list {
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    overflow: hidden;
  }

  .template-row {
    width: 100%;
    min-height: 56px;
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
    min-width: 0;
  }

  .template-row + .template-row {
    border-top: 1px solid var(--border-hairline);
  }

  @media (hover: hover) {
    .template-row:hover:not(:disabled) {
      background-color: var(--bg-control);
    }
  }

  .template-row.is-selected {
    background-color: var(--accent-soft);
  }

  .template-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    width: 100%;
    min-width: 0;
  }

  .template-lang {
    font-size: var(--text-xs);
    font-weight: var(--weight-regular);
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .template-name {
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .template-desc {
    margin: 0;
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .form-error {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--color-crimson);
    line-height: 1.4;
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    width: 100%;
  }
</style>
