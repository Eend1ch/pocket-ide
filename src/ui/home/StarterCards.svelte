<script lang="ts">
  import { t, type TranslationKey } from '../../core/i18n';
  import type { ProjectLang, TemplateId } from '../../core/projects/types';
  import Icon from '../common/Icon.svelte';
  import { getLangBadgeLabel } from '../common/format';
  import { pressable } from '../common/pressable';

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
    limit?: number;
    excludeLang?: ProjectLang;
    quiet?: boolean;
    onSelectStarter: (starterId: StarterTemplateId) => void | Promise<void>;
  }

  let {
    busy = false,
    limit,
    excludeLang,
    quiet = false,
    onSelectStarter,
  }: Props = $props();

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

  const visibleStarters = $derived.by(() => {
    const filtered = excludeLang
      ? STARTERS.filter((card) => card.lang !== excludeLang)
      : STARTERS;
    const pool = filtered.length > 0 ? filtered : STARTERS;
    return limit !== undefined ? pool.slice(0, limit) : pool;
  });
</script>

<div
  class="starter-list"
  class:is-quiet={quiet}
  data-testid={quiet ? 'home-quiet-starters' : 'starter-cards-grid'}
>
  {#each visibleStarters as card (card.id)}
    <button
      type="button"
      class="starter-row"
      data-testid={quiet ? `home-quiet-starter-${card.id}` : card.testId}
      disabled={busy}
      use:pressable={{ mode: 'row' }}
      onclick={() => onSelectStarter(card.id)}
    >
      <div class="starter-copy">
        <div class="starter-head">
          <span class="starter-title">{$t(card.titleKey)}</span>
          <span class="starter-lang mono">{getLangBadgeLabel(card.lang, $t)}</span>
        </div>
        <span class="starter-desc">{$t(card.descKey)}</span>
      </div>
      <span class="starter-chevron" aria-hidden="true">
        <Icon name="chevron-right" size={16} />
      </span>
    </button>
  {/each}
</div>

<style>
  .starter-list {
    display: flex;
    flex-direction: column;
    width: 100%;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    box-shadow: var(--surface-edge), var(--shadow-card);
    overflow: hidden;
  }

  .starter-list.is-quiet {
    background-color: var(--bg-elevated);
    opacity: 0.92;
  }

  .starter-row {
    width: 100%;
    min-height: 56px;
    padding: var(--space-3) var(--space-4);
    border: 0;
    border-radius: 0;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    text-align: left;
  }

  .starter-list.is-quiet .starter-row {
    min-height: 48px;
    padding: var(--space-2) var(--space-4);
  }

  .starter-row + .starter-row {
    border-top: 1px solid var(--border-hairline);
  }

  @media (hover: hover) {
    .starter-row:hover:not(:disabled) {
      background-color: var(--bg-control);
    }
  }

  .starter-copy {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .starter-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    min-width: 0;
  }

  .starter-title {
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .starter-list.is-quiet .starter-title {
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }

  .starter-lang {
    font-size: var(--text-xs);
    font-weight: var(--weight-regular);
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .starter-desc {
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--text-secondary);
    white-space: normal;
  }

  .starter-list.is-quiet .starter-desc {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .starter-chevron {
    color: var(--text-muted);
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
  }
</style>
