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
    isNew: boolean;
  }

  let { step, prevStep }: Props = $props();

  let canvasEl = $state<HTMLDivElement | null>(null);
  let arrows = $state<ArrowPath[]>([]);
  let svgWidth = $state(0);
  let svgHeight = $state(0);

  let rafId: number | null = null;
  let settleTimerId: ReturnType<typeof setTimeout> | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let prevArrowSignatures = new Set<string>();
  let flipBeforeRects = new Map<string, DOMRect>();
  let lastFlipStepIndex: number | null = null;

  const diff = $derived(computeStepDiff(prevStep, step));
  const frames = $derived(step?.frames ?? []);
  const heapObjects = $derived<HeapObject[]>(
    step ? Object.values(step.heap) : [],
  );

  function prefersReducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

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

  function computeArrows(markNew = false): void {
    if (!canvasEl || !step) {
      arrows = [];
      svgWidth = 0;
      svgHeight = 0;
      prevArrowSignatures = new Set();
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
    const nextSignatures = new Set<string>();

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

      const srcTop = srcRect.top - canvasRect.top + scrollTop;
      const srcLeft = srcRect.left - canvasRect.left + scrollLeft;
      const srcRight = srcLeft + srcRect.width;
      const srcBottom = srcTop + srcRect.height;
      const srcCenterY = srcTop + srcRect.height / 2;

      const tgtLeft = targetRect.left - canvasRect.left + scrollLeft;
      const tgtRight = tgtLeft + targetRect.width;
      const tgtTop = targetRect.top - canvasRect.top + scrollTop;
      const tgtHeight = targetRect.height;
      const tgtBottom = tgtTop + tgtHeight;

      const srcHeapEl = srcEl.closest<HTMLElement>('[data-heap-id]');
      const srcHeapId = srcHeapEl?.getAttribute('data-heap-id') ?? null;

      let d: string;

      if (srcHeapId !== null && srcHeapId === targetId) {
        // Self-referencing heap object: curve neatly along right margin back into its own card
        const x1 = srcRight;
        const y1 = srcCenterY;
        const x2 = tgtRight;
        const y2 = tgtTop + Math.min(18, tgtHeight * 0.35);
        const railX = Math.min(nextWidth - 6, Math.max(x1, x2) + 18);
        d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${railX.toFixed(1)} ${y1.toFixed(1)}, ${railX.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      } else if (nextWidth < 680 && tgtTop > srcBottom - 4) {
        // Vertical stacked layout: route from ref dot out to right gutter rail, down, and into target card right edge
        const railOffset = 10 + (idx % 3) * 6;
        const railX = Math.min(nextWidth - 4, Math.max(srcRight, tgtRight) + railOffset);
        const x1 = srcRight;
        const y1 = srcCenterY;
        const x2 = tgtRight;
        const y2 = tgtTop + Math.min(20, Math.max(12, tgtHeight * 0.32));
        const r = Math.min(10, Math.abs(y2 - y1) / 2);
        d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${(railX - r).toFixed(1)} ${y1.toFixed(1)} Q ${railX.toFixed(1)} ${y1.toFixed(1)}, ${railX.toFixed(1)} ${(y1 + r).toFixed(1)} L ${railX.toFixed(1)} ${(y2 - r).toFixed(1)} Q ${railX.toFixed(1)} ${y2.toFixed(1)}, ${(railX - r).toFixed(1)} ${y2.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      } else if (srcHeapId !== null || tgtLeft <= srcRight + 8) {
        // Same-column / heap-to-heap curve staying inside right gutter rail
        const railOffset = 10 + (idx % 3) * 6;
        const railX = Math.min(nextWidth - 4, Math.max(srcRight, tgtRight) + railOffset);
        const x1 = srcRight;
        const y1 = srcCenterY;
        const x2 = tgtRight;
        const y2 = tgtTop + Math.min(20, Math.max(12, tgtHeight * 0.32));
        const goingDown = y2 >= y1;
        const r = Math.min(10, Math.abs(y2 - y1) / 2);
        if (goingDown) {
          d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${(railX - r).toFixed(1)} ${y1.toFixed(1)} Q ${railX.toFixed(1)} ${y1.toFixed(1)}, ${railX.toFixed(1)} ${(y1 + r).toFixed(1)} L ${railX.toFixed(1)} ${(y2 - r).toFixed(1)} Q ${railX.toFixed(1)} ${y2.toFixed(1)}, ${(railX - r).toFixed(1)} ${y2.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        } else {
          d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${(railX - r).toFixed(1)} ${y1.toFixed(1)} Q ${railX.toFixed(1)} ${y1.toFixed(1)}, ${railX.toFixed(1)} ${(y1 - r).toFixed(1)} L ${railX.toFixed(1)} ${(y2 + r).toFixed(1)} Q ${railX.toFixed(1)} ${y2.toFixed(1)}, ${(railX - r).toFixed(1)} ${y2.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        }
      } else {
        // Standard cross-column curve from stack/source to heap target
        const x1 = srcRight;
        const y1 = srcCenterY;
        const x2 = tgtLeft;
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

      const sig = `${sourceKey}->${targetId}`;
      nextSignatures.add(sig);
      const isNew = markNew && (!prevArrowSignatures.has(sig) || changed);

      nextArrows.push({
        id: `${sig}:${idx}`,
        d,
        changed,
        isNew,
      });
    });

    if (markNew) {
      prevArrowSignatures = nextSignatures;
    }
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
        computeArrows(false);
      });
    } else {
      computeArrows(false);
    }
  }

  $effect.pre(() => {
    const stepIndex = step?.index ?? null;
    const el = canvasEl;
    if (!el || stepIndex === lastFlipStepIndex) return;
    const nextMap = new Map<string, DOMRect>();
    el.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((node) => {
      const id = node.getAttribute('data-flip-id');
      if (id) nextMap.set(id, node.getBoundingClientRect());
    });
    flipBeforeRects = nextMap;
  });

  $effect(() => {
    const curStep = step;
    const _prev = prevStep;
    const el = canvasEl;
    if (!el) return;

    const stepIndex = curStep?.index ?? null;
    const shouldAnimateStep = stepIndex !== lastFlipStepIndex;
    lastFlipStepIndex = stepIndex;

    void tick().then(() => {
      let movedAny = false;
      if (shouldAnimateStep && flipBeforeRects.size > 0 && !prefersReducedMotion()) {
        el.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((node) => {
          const id = node.getAttribute('data-flip-id');
          if (!id || typeof node.animate !== 'function') return;
          const before = flipBeforeRects.get(id);
          if (!before) return;
          const after = node.getBoundingClientRect();
          const dx = before.left - after.left;
          const dy = before.top - after.top;
          if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
          movedAny = true;
          node.animate(
            [
              { transform: `translate3d(${dx}px, ${dy}px, 0)` },
              { transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration: 280,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            },
          );
        });
      }
      computeArrows(shouldAnimateStep);
      scheduleArrowUpdate();
      if (movedAny) {
        if (settleTimerId !== null) clearTimeout(settleTimerId);
        settleTimerId = setTimeout(() => {
          settleTimerId = null;
          computeArrows(false);
        }, 290);
      }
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
    if (settleTimerId !== null) {
      clearTimeout(settleTimerId);
      settleTimerId = null;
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
          pathLength="1"
          class="arrow-path"
          class:is-changed={arrow.changed}
          class:is-drawing={arrow.isNew}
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
                data-flip-id={`frame:${frame.id}`}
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
                        {#if localChanged}
                          {#key step?.index}
                            <span class="val-flip-wrap">
                              {@render valueBadge(
                                local.value,
                                `local:${frame.id}:${local.name}`,
                              )}
                            </span>
                          {/key}
                        {:else}
                          {@render valueBadge(
                            local.value,
                            `local:${frame.id}:${local.name}`,
                          )}
                        {/if}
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
                        {#if returnChanged}
                          {#key step?.index}
                            <span class="val-flip-wrap">
                              {@render valueBadge(
                                frame.returnValue,
                                `return:${frame.id}`,
                              )}
                            </span>
                          {/key}
                        {:else}
                          {@render valueBadge(
                            frame.returnValue,
                            `return:${frame.id}`,
                          )}
                        {/if}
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
                data-flip-id={`heap:${obj.id}`}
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
                            {#if itemChanged}
                              {#key step?.index}
                                <span class="val-flip-wrap">
                                  {@render valueBadge(
                                    item,
                                    `heap:${obj.id}:item:${idx}`,
                                  )}
                                </span>
                              {/key}
                            {:else}
                              {@render valueBadge(
                                item,
                                `heap:${obj.id}:item:${idx}`,
                              )}
                            {/if}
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
                              {#if entryChanged}
                                {#key step?.index}
                                  <span class="val-flip-wrap">
                                    {@render valueBadge(
                                      entry.value,
                                      `heap:${obj.id}:entry:${idx}:value`,
                                    )}
                                  </span>
                                {/key}
                              {:else}
                                {@render valueBadge(
                                  entry.value,
                                  `heap:${obj.id}:entry:${idx}:value`,
                                )}
                              {/if}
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
                            {#if fieldChanged}
                              {#key step?.index}
                                <span class="val-flip-wrap">
                                  {@render valueBadge(
                                    field.value,
                                    `heap:${obj.id}:field:${field.name}`,
                                  )}
                                </span>
                              {/key}
                            {:else}
                              {@render valueBadge(
                                field.value,
                                `heap:${obj.id}:field:${field.name}`,
                              )}
                            {/if}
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
    --warning-subtle: var(--color-amber-soft);
    --warning-accent: var(--color-amber-dot);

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
    overflow: hidden;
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

  .arrow-path.is-drawing {
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
    animation: mem-arrow-draw 300ms var(--ease-ios) forwards;
  }

  .val-flip-wrap {
    display: inline-flex;
    align-items: center;
    transform-origin: center center;
    animation: mem-val-flip 260ms var(--ease-ios);
  }

  @keyframes mem-arrow-draw {
    from {
      stroke-dashoffset: 1;
      opacity: 0.35;
    }
    to {
      stroke-dashoffset: 0;
      opacity: 0.95;
    }
  }

  @keyframes mem-val-flip {
    from {
      opacity: 0.35;
      transform: perspective(360px) rotateX(-68deg);
    }
    to {
      opacity: 1;
      transform: perspective(360px) rotateX(0deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .arrow-path.is-drawing,
    .val-flip-wrap {
      animation: none;
      stroke-dasharray: none;
      stroke-dashoffset: 0;
    }
  }

  .diagram-columns {
    position: relative;
    z-index: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    align-items: start;
    padding: var(--space-2) var(--space-8) var(--space-3) var(--space-3);
    width: 100%;
    max-width: 100%;
    min-width: 0;
  }

  @media (min-width: 700px) {
    .diagram-columns {
      grid-template-columns: minmax(160px, 0.9fr) minmax(200px, 1.2fr);
      gap: var(--space-8);
      padding: var(--space-4) var(--space-3);
      min-width: 100%;
      width: max-content;
      max-width: none;
    }
  }

  .diagram-col {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
    max-width: 100%;
  }

  .col-heading {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--text-secondary);
    padding: 0 var(--space-1);
  }

  .col-empty {
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    color: var(--text-muted);
    font-size: var(--text-sm);
  }

  .cards-stack {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .mem-card {
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
    box-shadow: var(--surface-edge), var(--shadow-card);
    overflow: hidden;
    min-width: 0;
    max-width: 100%;
    will-change: transform;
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
    padding: var(--space-2) var(--space-3);
    background-color: var(--bg-control);
    border-bottom: 1px solid var(--border-hairline);
  }

  .card-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .card-meta {
    font-size: var(--text-xs);
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .card-type-badge {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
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
    gap: var(--space-2);
    padding: var(--space-1) var(--space-3);
    border-top: 1px solid var(--border-hairline);
    font-size: var(--text-sm);
    min-width: 0;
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
    font-weight: var(--weight-medium);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .return-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--accent);
  }

  .local-val,
  .field-val {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    min-width: 0;
  }

  .val-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: var(--text-sm);
    line-height: 1.25;
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .val-badge.is-ref {
    width: 24px;
    height: 24px;
    border-radius: var(--radius-pill);
    background-color: var(--accent-soft);
    border: 1.5px solid var(--accent);
    color: var(--accent);
    font-weight: var(--weight-semibold);
  }

  .ref-dot {
    font-size: var(--text-base);
    line-height: 1;
  }

  .val-badge.is-none {
    color: var(--text-muted);
    font-style: italic;
  }

  .val-badge.is-bool {
    color: var(--accent);
    font-weight: var(--weight-semibold);
  }

  .val-badge.is-number {
    color: var(--color-emerald);
    font-weight: var(--weight-semibold);
  }

  .val-badge.is-string {
    color: var(--color-amber);
  }

  .val-badge.is-special {
    padding: 2px var(--space-2);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    color: var(--text-secondary);
    font-size: var(--text-xs);
  }

  .heap-empty-val {
    padding: var(--space-2) var(--space-3);
    color: var(--text-muted);
    font-size: var(--text-sm);
  }

  .seq-cells {
    display: flex;
    flex-wrap: wrap;
    padding: var(--space-2);
    gap: var(--space-2);
  }

  .seq-cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 36px;
    border-radius: var(--radius-xs);
    border: 1px solid var(--border-hairline);
    background-color: var(--bg-primary);
    overflow: hidden;
  }

  .seq-cell[data-changed='true'] {
    background-color: var(--warning-subtle);
    border-color: var(--warning-accent);
  }

  .seq-index {
    width: 100%;
    text-align: center;
    padding: 2px var(--space-1);
    font-size: var(--text-xs);
    color: var(--text-muted);
    background-color: var(--bg-control);
    border-bottom: 1px solid var(--border-hairline);
  }

  .seq-val {
    padding: var(--space-1) var(--space-2);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .dict-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--text-sm);
  }

  .dict-row {
    border-top: 1px solid var(--border-hairline);
  }

  .dict-row:first-child {
    border-top: none;
  }

  .dict-row[data-changed='true'] {
    background-color: var(--warning-subtle);
  }

  .dict-key,
  .dict-val {
    padding: var(--space-1) var(--space-2);
    vertical-align: middle;
  }

  .dict-sep {
    padding: var(--space-1) 2px;
    color: var(--text-muted);
    text-align: center;
    width: 20px;
  }

  .other-repr {
    padding: var(--space-2) var(--space-3);
    font-size: var(--text-xs);
    color: var(--text-primary);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .stdout-preview {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    background-color: var(--bg-elevated);
    border-top: 1px solid var(--border-hairline);
    max-height: 72px;
    overflow-y: auto;
  }

  @media (max-height: 700px) {
    .stdout-preview {
      flex-direction: row;
      align-items: center;
      gap: var(--space-2);
      max-height: none;
      padding: var(--space-2) var(--space-3);
      overflow: hidden;
    }

    .stdout-preview .stdout-label {
      flex-shrink: 0;
    }

    .stdout-preview .stdout-content {
      min-width: 0;
      flex: 1 1 auto;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  .stdout-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--text-secondary);
  }

  .stdout-content {
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--text-primary);
    white-space: pre-wrap;
    word-break: break-word;
    margin: 0;
  }
</style>
