<script lang="ts">
  import { t, type TranslationKey } from '../../core/i18n';
  import type { ProjectLang, TemplateId } from '../../core/projects/types';
  import { getLangBadgeLabel, getLangTone } from '../common/format';

  export type StarterTemplateId = 'python' | 'python-visualizer' | 'cpp-console' | 'web';

  interface StarterCardDef {
    id: StarterTemplateId;
    templateId: TemplateId;
    lang: ProjectLang;
    titleKey: TranslationKey;
    descKey: TranslationKey;
    testId: string;
  }

  interface Props {
    busy?: boolean;
    onSelectStarter: (starterId: StarterTemplateId) => void | Promise<void>;
  }

  let { busy = false, onSelectStarter }: Props = $props();

  const STARTERS: readonly StarterCardDef[] = [
    {
      id: 'python',
      templateId: 'python',
      lang: 'python',
      titleKey: 'starter.pythonHello.title',
      descKey: 'starter.pythonHello.desc',
      testId: 'starter-card-python',
    },
    {
      id: 'python-visualizer',
      templateId: 'python-visualizer',
      lang: 'python',
      titleKey: 'starter.pythonViz.title',
      descKey: 'starter.pythonViz.desc',
      testId: 'starter-card-python-visualizer',
    },
    {
      id: 'cpp-console',
      templateId: 'cpp-console',
      lang: 'cpp',
      titleKey: 'starter.cppHello.title',
      descKey: 'starter.cppHello.desc',
      testId: 'starter-card-cpp-console',
    },
    {
      id: 'web',
      templateId: 'web',
      lang: 'web',
      titleKey: 'starter.webPage.title',
      descKey: 'starter.webPage.desc',
      testId: 'starter-card-web',
    },
  ];
</script>

<div class="starter-grid" data-testid="starter-cards-grid">
  {#each STARTERS as card (card.id)}
    {@const tone = getLangTone(card.lang)}
    <button
      type="button"
      class="starter-card"
      data-testid={card.testId}
      disabled={busy}
      onclick={() => onSelectStarter(card.id)}
    >
      <div class="starter-head">
        <span class="lang-badge tone-{tone} mono">
          {getLangBadgeLabel(card.lang, $t)}
        </span>
        <span class="starter-title">{$t(card.titleKey)}</span>
      </div>
      <span class="starter-desc">{$t(card.descKey)}</span>
    </button>
  {/each}
</div>

<style>
  .starter-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: var(--space-2);
    width: 100%;
  }

  .starter-card {
    min-height: 76px;
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: flex-start;
    gap: 6px;
    text-align: left;
  }

  .starter-card:hover:not(:disabled) {
    border-color: var(--accent);
    background-color: var(--bg-control-hover);
  }

  .starter-head {
    display: flex;
    align-items: center;
    gap: 8px;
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
    background-color: var(--bg-control);
    color: var(--text-secondary);
  }

  .starter-title {
    font-size: 0.9375rem;
    font-weight: 650;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .starter-desc {
    font-size: 0.8125rem;
    line-height: 1.4;
    color: var(--text-secondary);
    white-space: normal;
  }
</style>
