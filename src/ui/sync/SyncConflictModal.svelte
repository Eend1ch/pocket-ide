<script lang="ts">
  import { t } from '../../core/i18n';
  import type { SyncConflict, SyncResolution } from '../../core/sync/types';
  import Button from '../common/Button.svelte';
  import ModalDialog from '../common/ModalDialog.svelte';
  import { pressable } from '../common/pressable';

  interface Props {
    open: boolean;
    conflicts: SyncConflict[];
    busy?: boolean;
    onResolve: (resolutions: Record<string, SyncResolution>) => void | Promise<void>;
    onCancel: () => void;
  }

  let { open, conflicts, busy = false, onResolve, onCancel }: Props = $props();

  let choices = $state<Record<string, SyncResolution>>({});

  $effect(() => {
    const next: Record<string, SyncResolution> = {};
    for (const conflict of conflicts) {
      next[conflict.projectId] = conflict.recommended;
    }
    choices = next;
  });

  function formatTimestamp(ms: number): string {
    try {
      return new Date(ms).toLocaleString();
    } catch {
      return String(ms);
    }
  }

  function selectChoice(projectId: string, resolution: SyncResolution): void {
    choices = {
      ...choices,
      [projectId]: resolution,
    };
  }

  async function handleSubmit(): Promise<void> {
    if (busy) return;
    await onResolve({ ...choices });
  }
</script>

<ModalDialog
  {open}
  title={$t('sync.conflictTitle')}
  variant="dialog"
  maxWidth="520px"
  testId="sync-conflict-modal"
  onClose={onCancel}
>
  <div class="conflict-body">
    <p class="conflict-intro">{$t('sync.conflictIntro')}</p>

    <ul class="conflict-list">
      {#each conflicts as conflict (conflict.projectId)}
        {@const selected = choices[conflict.projectId] ?? conflict.recommended}
        <li class="conflict-card" data-testid={`sync-conflict-item-${conflict.projectId}`}>
          <div class="conflict-header">
            <strong class="conflict-name">{conflict.projectName}</strong>
            <span class="lww-badge" data-testid={`sync-conflict-lww-${conflict.projectId}`}>
              {$t('sync.conflictRecommended')}:
              {conflict.recommended === 'keep-local'
                ? $t('sync.conflictKeepMine')
                : $t('sync.conflictKeepRemote')}
            </span>
          </div>

          <div class="conflict-meta">
            <p class="meta-line">
              {$t('sync.conflictLocalLabel', {
                time: formatTimestamp(conflict.localUpdatedAt),
                count: conflict.localFileCount,
              })}
            </p>
            <p class="meta-line">
              {$t('sync.conflictRemoteLabel', {
                time: formatTimestamp(conflict.remoteUpdatedAt),
                count: conflict.remoteFileCount,
              })}
            </p>
          </div>

          <div class="choice-row">
            <button
              type="button"
              class="choice-btn"
              class:is-selected={selected === 'keep-local'}
              aria-pressed={selected === 'keep-local'}
              disabled={busy}
              use:pressable={{ mode: 'button', disabled: busy }}
              data-testid={`sync-conflict-keep-local-${conflict.projectId}`}
              onclick={() => selectChoice(conflict.projectId, 'keep-local')}
            >
              {$t('sync.conflictKeepMine')}
            </button>
            <button
              type="button"
              class="choice-btn"
              class:is-selected={selected === 'keep-remote'}
              aria-pressed={selected === 'keep-remote'}
              disabled={busy}
              use:pressable={{ mode: 'button', disabled: busy }}
              data-testid={`sync-conflict-keep-remote-${conflict.projectId}`}
              onclick={() => selectChoice(conflict.projectId, 'keep-remote')}
            >
              {$t('sync.conflictKeepRemote')}
            </button>
          </div>
        </li>
      {/each}
    </ul>

    <div class="modal-actions">
      <Button
        variant="secondary"
        disabled={busy}
        testId="sync-conflict-cancel-btn"
        onclick={onCancel}
      >
        {$t('consent.cancelBtn')}
      </Button>
      <Button
        variant="primary"
        disabled={busy}
        loading={busy}
        testId="sync-conflict-apply-btn"
        onclick={handleSubmit}
      >
        {$t('sync.conflictApplyBtn')}
      </Button>
    </div>
  </div>
</ModalDialog>

<style>
  .conflict-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .conflict-intro {
    margin: 0;
    font-size: var(--text-sm);
    line-height: 1.45;
    color: var(--text-secondary);
  }

  .conflict-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .conflict-card {
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-primary);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .conflict-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .conflict-name {
    font-size: var(--text-base);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .lww-badge {
    display: inline-flex;
    align-items: center;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-pill);
    background-color: var(--bg-control);
    color: var(--text-secondary);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
  }

  .conflict-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .meta-line {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }

  .choice-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
    margin-top: 2px;
  }

  .choice-btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }

  .choice-btn.is-selected {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .choice-btn:disabled {
    background-color: var(--bg-disabled);
    color: var(--text-disabled);
    cursor: not-allowed;
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-1);
  }
</style>
