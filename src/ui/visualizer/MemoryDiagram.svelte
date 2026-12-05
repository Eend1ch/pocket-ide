<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { t } from '../../core/i18n';
  import { computeStepDiff } from '../../core/trace/diff';
  import type { HeapObject, PrimitiveValue, Step } from '../../core/trace/types';

  interface Props {
    step: Step | null;
    prevStep: Step | null;
  }

  interface ArrowPath {
    id: string;
    d: string;
    changed: boolean;
  }

  let { step, prevStep }: Props = $props();

  let canvasEl = $state<HTMLDivElement | null>(null);
  let arrows = $state<ArrowPath[]>([]);
  let svgWidth = $state(0);
  let svgHeight = $state(0);

  let rafId: number | null = null;
  let resizeObserver: ResizeObserver | null = null;

  const diff = $derived(computeStepDiff(prevStep, step));
  const frames = $derived(step?.frames ?? []);
  const heapObjects = $derived<HeapObject[]>(
    step ? Object.values(step.heap) : [],
  );

  function escapeAttrValue(value: string): string {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(value);
    }
    return value.replace(/["\\]/g, '\\$&');
  }

  function isFieldChanged(objId: string, fieldName: string): boolean {
    return (
      diff.changedHeapFields.has(`${objId}:${fieldName}`) ||
      diff.changedHeapFields.has(`${objId}:field:${fieldName}`)
    );
  }

  function isDictEntryChanged(objId: string, idx: number): boolean {
    return (
      diff.changedHeapFields.has(`${objId}:entry:${idx}`) ||
      diff.changedHeapFields.has(`${objId}:entry:${idx}:value`) ||
      diff.changedHeapFields.has(`${objId}:entry:${idx}:key`)
    );
  }

  function isSeqItemChanged(objId: string, idx: number): boolean {
    return diff.changedHeapFields.has(`${objId}:item:${idx}`);
  }

  function computeArrows(): void {
    if (!canvasEl || !step) {
      arrows = [];
      svgWidth = 0;
      svgHeight = 0;
      return;
    }

    const canvasRect = canvasEl.getBoundingClientRect();
    const scrollLeft = canvasEl.scrollLeft;
    const scrollTop = canvasEl.scrollTop;

    const nextWidth = Math.max(
      canvasEl.scrollWidth,
      canvasEl.clientWidth,
      Math.ceil(canvasRect.width),
    );
    const nextHeight = Math.max(
      canvasEl.scrollHeight,
      canvasEl.clientHeight,
      Math.ceil(canvasRect.height),
    );

    svgWidth = nextWidth;
    svgHeight = nextHeight;

    if (canvasRect.width === 0 && canvasRect.height === 0) {
      arrows = [];
      return;
    }

    const refSources = canvasEl.querySelectorAll<HTMLElement>(
      '[data-ref-source][data-ref-target]',
    );
    const nextArrows: ArrowPath[] = [];

    refSources.forEach((srcEl, idx) => {
      const sourceKey = srcEl.getAttribute('data-ref-source') ?? String(idx);
      const targetId = srcEl.getAttribute('data-ref-target');
      if (!targetId) return;

      const targetEl = canvasEl?.querySelector<HTMLElement>(
        `[data-heap-id="${escapeAttrValue(targetId)}"]`,
      );
      if (!targetEl) return;

      const srcRect = srcEl.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      if (
        (srcRect.width === 0 && srcRect.height === 0) ||
        (targetRect.width === 0 && targetRect.height === 0)
      ) {
        return;
      }

      const srcLeft = srcRect.left - canvasRect.left + scrollLeft;
      const srcRight = srcLeft + srcRect.width;
      const srcCenterY =
        srcRect.top - canvasRect.top + scrollTop + srcRect.height / 2;

      const tgtLeft = targetRect.left - canvasRect.left + scrollLeft;
      const tgtTop = targetRect.top - canvasRect.top + scrollTop;
      const tgtHeight = targetRect.height;
      const tgtBottom = tgtTop + tgtHeight;

      const srcHeapEl = srcEl.closest<HTMLElement>('[data-heap-id]');
      const srcHeapId = srcHeapEl?.getAttribute('data-heap-id') ?? null;

      const x1 = srcRight;
      const y1 = srcCenterY;
      const x2 = tgtLeft;

      let d: string;

      if (srcHeapId !== null && srcHeapId === targetId) {
        // Self-referencing heap object: curve smoothly upward and leftward back into its own card
        const y2 = tgtTop + Math.min(18, tgtHeight * 0.35);
        const arcTop = Math.min(y1, y2) - 34;
        const c1x = x1 + 34;
        const c2x = x2 - 36;
        d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${arcTop.toFixed(1)}, ${c2x.toFixed(1)} ${arcTop.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      } else if (srcHeapId !== null || tgtLeft <= srcRight + 8) {
        // Same-column / heap-to-heap curve
        const y2 = tgtTop + Math.min(20, tgtHeight * 0.35);
        const c1x = x1 + 28;
        const c2x = x2 - 34;
        if (y2 >= y1) {
          const c1y = y1 + 14;
          const c2y = y2 - 14;
          d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        } else {
          const c1y = y1 - 24;
          const c2y = y2 - 22;
          d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        }
      } else {
        // Standard cross-column curve from stack/source to heap target
        const pad = Math.min(16, tgtHeight / 2);
        const y2 = Math.max(tgtTop + pad, Math.min(tgtBottom - pad, y1));
        const dx = Math.max(24, (x2 - x1) * 0.52);
        const c1x = x1 + dx;
        const c2x = x2 - dx;
        d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${y1.toFixed(1)}, ${c2x.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      }

      const changed =
        srcEl.getAttribute('data-changed') === 'true' ||
        srcEl.closest('[data-changed="true"]') !== null;

      nextArrows.push({
        id: `${sourceKey}->${targetId}:${idx}`,
        d,
        changed,
      });
    });

    arrows = nextArrows;
  }

  function scheduleArrowUpdate(): void {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        computeArrows();
      });
    } else {
      computeArrows();
    }
  }

  $effect(() => {
    const _step = step;
    const _prev = prevStep;
    const _el = canvasEl;
    if (!_el) return;

    void tick().then(() => {
      computeArrows();
      scheduleArrowUpdate();
    });
  });

  onMount(() => {
    if (!canvasEl) return;

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        scheduleArrowUpdate();
      });
      resizeObserver.observe(canvasEl);
    }

    const onWindowResize = () => scheduleArrowUpdate();
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', onWindowResize);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onWindowResize);
      }
    };
  });

  onDestroy(() => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
  });
</script>

{#snippet valueBadge(val: PrimitiveValue, refSource: string)}
  {#if val.kind === 'ref'}
    <span
      class="val-badge is-ref"
      data-ref-source={refSource}
      data-ref-target={val.id}
      title={val.repr}
    >
      <span class="ref-dot" aria-hidden="true">•</span>
    </span>
  {:else if val.kind === 'none'}
    <span class="val-badge is-none mono">{val.repr}</span>
  {:else if val.kind === 'bool'}
    <span class="val-badge is-bool mono">{val.repr}</span>
  {:else if val.kind === 'number'}
    <span class="val-badge is-number mono">{val.repr}</span>
  {:else if val.kind === 'string'}
    <span class="val-badge is-string mono" title={val.repr}>{val.repr}</span>
  {:else}
    <span class="val-badge is-special mono" title={val.typeName}>
      {val.repr}
    </span>
  {/if}
{/snippet}

<section class="memory-diagram" data-testid="memory-diagram">
  <div bind:this={canvasEl} class="diagram-canvas">
    <svg
      class="arrow-overlay"
      data-testid="memory-svg-arrows"
      aria-hidden="true"
      width={svgWidth || undefined}
      height={svgHeight || undefined}
      viewBox={svgWidth > 0 && svgHeight > 0
        ? `0 0 ${svgWidth} ${svgHeight}`
        : undefined}
    >
      <defs>
        <marker
          id="mem-arrow-head"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="6.5"
          markerHeight="6.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" class="arrow-head-default" />
        </marker>
        <marker
          id="mem-arrow-head-changed"
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="6.5"
          markerHeight="6.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" class="arrow-head-changed" />
        </marker>
      </defs>

      {#each arrows as arrow (arrow.id)}
        <path
          d={arrow.d}
          class="arrow-path"
          class:is-changed={arrow.changed}
          marker-end={arrow.changed
            ? 'url(#mem-arrow-head-changed)'
            : 'url(#mem-arrow-head)'}
        />
      {/each}
    </svg>

    <div class="diagram-columns">
      <div class="diagram-col frames-col">
        <h3 class="col-heading">{$t('visualizer.stackTitle')}</h3>

        {#if frames.length === 0}
          <div class="col-empty">{$t('visualizer.emptyStack')}</div>
        {:else}
          <div class="cards-stack">
            {#each frames as frame (frame.id)}
              {@const frameChanged = diff.changedFrameIds.has(frame.id)}
              <article
                class="mem-card frame-card"
                data-testid="memory-stack-frame"
                data-frame-name={frame.name}
                data-changed={frameChanged ? 'true' : undefined}
              >
                <header class="card-header">
                  <span class="card-title mono">{frame.name}</span>
                  <span class="card-meta mono">:{frame.line}</span>
                </header>

                <div class="locals-list">
                  {#each frame.locals as local (local.name)}
                    {@const localChanged = diff.changedLocals.has(
                      `${frame.id}:${local.name}`,
                    )}
                    <div
                      class="local-row"
                      data-changed={localChanged ? 'true' : undefined}
                    >
                      <span class="local-name mono">{local.name}</span>
                      <span class="local-val">
                        {@render valueBadge(
                          local.value,
                          `local:${frame.id}:${local.name}`,
                        )}
                      </span>
                    </div>
                  {/each}

                  {#if frame.returnValue !== undefined}
                    {@const returnChanged =
                      diff.changedLocals.has(`${frame.id}:__return__`) ||
                      frameChanged}
                    <div
                      class="local-row is-return-row"
                      data-changed={returnChanged ? 'true' : undefined}
                    >
                      <span class="return-label">{$t('visualizer.returnLabel')}</span>
                      <span class="local-val">
                        {@render valueBadge(
                          frame.returnValue,
                          `return:${frame.id}`,
                        )}
                      </span>
                    </div>
                  {/if}
                </div>
              </article>
            {/each}
          </div>
        {/if}
      </div>

      <div class="diagram-col heap-col">
        <h3 class="col-heading">{$t('visualizer.heapTitle')}</h3>

        {#if heapObjects.length === 0}
          <div class="col-empty">{$t('visualizer.emptyHeap')}</div>
        {:else}
          <div class="cards-stack">
            {#each heapObjects as obj (obj.id)}
              {@const heapChanged = diff.changedHeapIds.has(obj.id)}
              <article
                class="mem-card heap-card"
                data-testid="memory-heap-object"
                data-heap-id={obj.id}
                data-heap-type={obj.kind}
                data-changed={heapChanged ? 'true' : undefined}
              >
                {#if obj.kind === 'list' || obj.kind === 'tuple' || obj.kind === 'set'}
                  <header class="card-header">
                    <span class="card-type-badge mono">{obj.typeName}</span>
                  </header>

                  {#if obj.items.length === 0}
                    <div class="heap-empty-val mono">
                      {obj.kind === 'list'
                        ? '[]'
                        : obj.kind === 'tuple'
                          ? '()'
                          : 'set()'}
                    </div>
                  {:else}
                    <div class="seq-cells">
                      {#each obj.items as item, idx (idx)}
                        {@const itemChanged = isSeqItemChanged(obj.id, idx)}
                        <div
                          class="seq-cell"
                          data-changed={itemChanged ? 'true' : undefined}
                        >
                          <span class="seq-index mono">{idx}</span>
                          <div class="seq-val">
                            {@render valueBadge(
                              item,
                              `heap:${obj.id}:item:${idx}`,
                            )}
                          </div>
                        </div>
                      {/each}
                      {#if obj.truncated}
                        <div class="seq-cell is-truncated">
                          <span class="seq-index mono">…</span>
                          <div class="seq-val mono">…</div>
                        </div>
                      {/if}
                    </div>
                  {/if}
                {:else if obj.kind === 'dict'}
                  <header class="card-header">
                    <span class="card-type-badge mono">{obj.typeName}</span>
                  </header>

                  {#if obj.entries.length === 0}
                    <div class="heap-empty-val mono">{'{}'}</div>
                  {:else}
                    <table class="dict-table">
                      <tbody>
                        {#each obj.entries as entry, idx (idx)}
                          {@const entryChanged = isDictEntryChanged(
                            obj.id,
                            idx,
                          )}
                          <tr
                            class="dict-row"
                            data-changed={entryChanged ? 'true' : undefined}
                          >
                            <td class="dict-key">
                              {@render valueBadge(
                                entry.key,
                                `heap:${obj.id}:entry:${idx}:key`,
                              )}
                            </td>
                            <td class="dict-sep" aria-hidden="true">→</td>
                            <td class="dict-val">
                              {@render valueBadge(
                                entry.value,
                                `heap:${obj.id}:entry:${idx}:value`,
                              )}
                            </td>
                          </tr>
                        {/each}
                        {#if obj.truncated}
                          <tr class="dict-row is-truncated">
                            <td class="dict-key mono">…</td>
                            <td class="dict-sep" aria-hidden="true">→</td>
                            <td class="dict-val mono">…</td>
                          </tr>
                        {/if}
                      </tbody>
                    </table>
                  {/if}
                {:else if obj.kind === 'instance'}
                  <header class="card-header">
                    <span class="card-title mono">{obj.className}</span>
                  </header>

                  {#if obj.fields.length > 0}
                    <div class="fields-list">
                      {#each obj.fields as field (field.name)}
                        {@const fieldChanged = isFieldChanged(
                          obj.id,
                          field.name,
                        )}
                        <div
                          class="field-row"
                          data-changed={fieldChanged ? 'true' : undefined}
                        >
                          <span class="field-name mono">{field.name}</span>
                          <span class="field-val">
                            {@render valueBadge(
                              field.value,
                              `heap:${obj.id}:field:${field.name}`,
                            )}
                          </span>
                        </div>
                      {/each}
                    </div>
                  {/if}
                {:else if obj.kind === 'function' || obj.kind === 'other'}
                  <header class="card-header">
                    <span class="card-type-badge mono">{obj.typeName}</span>
                  </header>
                  <div class="other-repr mono">{obj.repr}</div>
                {/if}
              </article>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>

  {#if step && step.stdout.length > 0}
    <div class="stdout-preview" data-testid="trace-stdout-preview">
      <span class="stdout-label">{$t('visualizer.stdoutLabel')}</span>
      <pre class="stdout-content mono">{step.stdout}</pre>
    </div>
  {/if}
</section>

<style>
  .memory-diagram {
    --warning-subtle: var(--color-amber-soft, rgba(245, 158, 11, 0.16));
    --warning-accent: var(--color-amber-dot, #f59e0b);

    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    height: 100%;
    min-height: 0;
    min-width: 0;
    width: 100%;
    max-width: 100%;
    background-color: var(--bg-primary);
    color: var(--text-primary);
    overflow: hidden;
  }

  .diagram-canvas {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    width: 100%;
    overflow-x: auto;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
  }

  .arrow-overlay {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    overflow: visible;
    z-index: 2;
  }

  .arrow-head-default {
    fill: var(--accent);
  }

  .arrow-head-changed {
    fill: var(--warning-accent);
  }

  .arrow-path {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.75;
    stroke-opacity: 0.85;
    stroke-linecap: round;
  }

  .arrow-path.is-changed {
    stroke: var(--warning-accent);
    stroke-width: 2;
    stroke-opacity: 0.95;
  }

  .diagram-columns {
    position: relative;
    z-index: 1;
    display: grid;
    grid-template-columns: minmax(140px, 0.9fr) minmax(170px, 1.2fr);
    gap: 32px;
    align-items: start;
    padding: 18px var(--space-3) var(--space-4);
    min-width: 100%;
    width: max-content;
  }

  .diagram-col {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .col-heading {
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-secondary);
    padding: 0 2px;
  }

  .col-empty {
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px dashed var(--border-hairline);
    color: var(--text-muted);
    font-size: 0.8rem;
  }

  .cards-stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .mem-card {
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-card);
    overflow: hidden;
    transition:
      background-color var(--duration-fast) var(--ease-ios),
      border-color var(--duration-fast) var(--ease-ios);
  }

  .mem-card[data-changed='true'] {
    background-color: var(--warning-subtle);
    border-color: var(--warning-accent);
  }

  .card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 6px 10px;
    background-color: var(--bg-surface-secondary);
    border-bottom: 1px solid var(--border-hairline);
  }

  .card-title {
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .card-meta {
    font-size: 0.74rem;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .card-type-badge {
    font-size: 0.74rem;
    font-weight: 650;
    color: var(--text-secondary);
  }

  .locals-list,
  .fields-list {
    display: flex;
    flex-direction: column;
  }

  .local-row,
  .field-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 5px 10px;
    border-top: 1px solid var(--border-hairline);
    font-size: 0.8rem;
    transition: background-color var(--duration-fast) var(--ease-ios);
  }

  .local-row:first-child,
  .field-row:first-child {
    border-top: none;
  }

  .local-row[data-changed='true'],
  .field-row[data-changed='true'] {
    background-color: var(--warning-subtle);
  }

  .local-row.is-return-row {
    background-color: var(--accent-soft);
  }

  .local-name,
  .field-name {
    color: var(--text-secondary);
    font-weight: 550;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .return-label {
    font-size: 0.74rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--accent);
  }

  .local-val,
  .field-val {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .val-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 0.8rem;
    line-height: 1.25;
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .val-badge.is-ref {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background-color: var(--accent-soft);
    border: 1.5px solid var(--accent);
    color: var(--accent);
    font-weight: 700;
  }

  .ref-dot {
    font-size: 1rem;
    line-height: 1;
  }

  .val-badge.is-none {
    color: var(--text-muted);
    font-style: italic;
  }

  .val-badge.is-bool {
    color: var(--accent);
    font-weight: 650;
  }

  .val-badge.is-number {
    color: var(--color-emerald);
    font-weight: 600;
  }

  .val-badge.is-string {
    color: var(--color-amber);
  }

  .val-badge.is-special {
    padding: 1px 6px;
    border-radius: var(--radius-sm);
    background-color: var(--bg-surface-secondary);
    color: var(--text-secondary);
    font-size: 0.74rem;
  }

  .heap-empty-val {
    padding: 8px 10px;
    color: var(--text-muted);
    font-size: 0.8rem;
  }

  .seq-cells {
    display: flex;
    flex-wrap: wrap;
    padding: 8px;
    gap: 6px;
  }

  .seq-cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 34px;
    border-radius: 6px;
    border: 1px solid var(--border-hairline);
    background-color: var(--bg-primary);
    overflow: hidden;
    transition:
      background-color var(--duration-fast) var(--ease-ios),
      border-color var(--duration-fast) var(--ease-ios);
  }

  .seq-cell[data-changed='true'] {
    background-color: var(--warning-subtle);
    border-color: var(--warning-accent);
  }

  .seq-index {
    width: 100%;
    text-align: center;
    padding: 2px 6px;
    font-size: 0.68rem;
    color: var(--text-muted);
    background-color: var(--bg-surface-secondary);
    border-bottom: 1px solid var(--border-hairline);
  }

  .seq-val {
    padding: 5px 7px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .dict-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8rem;
  }

  .dict-row {
    border-top: 1px solid var(--border-hairline);
    transition: background-color var(--duration-fast) var(--ease-ios);
  }

  .dict-row:first-child {
    border-top: none;
  }

  .dict-row[data-changed='true'] {
    background-color: var(--warning-subtle);
  }

  .dict-key,
  .dict-val {
    padding: 5px 8px;
    vertical-align: middle;
  }

  .dict-sep {
    padding: 5px 2px;
    color: var(--text-muted);
    text-align: center;
    width: 18px;
  }

  .other-repr {
    padding: 8px 10px;
    font-size: 0.78rem;
    color: var(--text-primary);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .stdout-preview {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px var(--space-3);
    background-color: var(--bg-elevated);
    border-top: 1px solid var(--border-hairline);
    max-height: 112px;
    overflow-y: auto;
  }

  .stdout-label {
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--text-secondary);
  }

  .stdout-content {
    font-size: 0.8rem;
    line-height: 1.4;
    color: var(--text-primary);
    white-space: pre-wrap;
    word-break: break-word;
    margin: 0;
  }
</style>
