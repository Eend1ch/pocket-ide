import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  setSearchQuery,
} from '@codemirror/search';
import type { EditorView, Panel, ViewUpdate } from '@codemirror/view';
import { get } from 'svelte/store';
import { localeStore, t } from '../../core/i18n';

function createIcon(pathD: string, size = 18): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pathD);
  svg.appendChild(path);
  return svg;
}

function computeMatchStats(
  view: EditorView,
  query: SearchQuery,
): { current: number; total: number; capped: boolean } {
  if (!query.valid || query.search.length === 0) {
    return { current: 0, total: 0, capped: false };
  }
  const MAX_COUNT = 999;
  const cursor = query.getCursor(view.state.doc);
  const selFrom = view.state.selection.main.from;
  const selTo = view.state.selection.main.to;
  let total = 0;
  let current = 0;
  let capped = false;
  let next = cursor.next();
  while (!next.done) {
    total += 1;
    if (next.value.from === selFrom && next.value.to === selTo) {
      current = total;
    } else if (current === 0 && next.value.from >= selFrom) {
      current = total;
    }
    if (total >= MAX_COUNT) {
      capped = true;
      break;
    }
    next = cursor.next();
  }
  if (total > 0 && current === 0) {
    current = 1;
  }
  return { current, total, capped };
}

export function createQuietSearchPanel(view: EditorView): Panel {
  const tr = () => get(t);
  let expanded = false;

  const dom = document.createElement('div');
  dom.className = 'cm-search cm-search-quiet';
  dom.setAttribute('data-testid', 'cm-search-panel');

  // Row 1: <= 56px tall
  const row1 = document.createElement('div');
  row1.className = 'cm-search-row';

  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.name = 'search';
  searchInput.className = 'cm-search-input';
  searchInput.setAttribute('main-field', 'true');
  searchInput.setAttribute('autocomplete', 'off');
  searchInput.setAttribute('autocorrect', 'off');
  searchInput.setAttribute('autocapitalize', 'off');
  searchInput.setAttribute('spellcheck', 'false');
  searchInput.setAttribute('data-testid', 'search-input');

  const counter = document.createElement('span');
  counter.className = 'cm-search-counter';
  counter.setAttribute('aria-live', 'polite');
  counter.textContent = '';
  counter.hidden = true;

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'cm-search-icon-btn';
  prevBtn.setAttribute('data-testid', 'search-prev-btn');
  prevBtn.appendChild(createIcon('M18 15l-6-6-6 6', 18));

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'cm-search-icon-btn';
  nextBtn.setAttribute('data-testid', 'search-next-btn');
  nextBtn.appendChild(createIcon('M6 9l6 6 6-6', 18));

  const expandBtn = document.createElement('button');
  expandBtn.type = 'button';
  expandBtn.className = 'cm-search-icon-btn';
  expandBtn.setAttribute('data-testid', 'search-expand-btn');
  expandBtn.setAttribute('aria-expanded', 'false');
  const expandIcon = createIcon('M4 8h8M16 8h4M14 6v4M4 16h4M12 16h8M10 14v4', 16);
  expandBtn.appendChild(expandIcon);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.name = 'close';
  closeBtn.className = 'cm-search-icon-btn';
  closeBtn.setAttribute('data-testid', 'search-close-btn');
  closeBtn.appendChild(createIcon('M18 6L6 18M6 6l12 12', 18));

  row1.append(searchInput, counter, prevBtn, nextBtn, expandBtn, closeBtn);

  // Row 2: on-demand replace + options
  const row2 = document.createElement('div');
  row2.className = 'cm-search-extra';
  row2.hidden = true;
  row2.setAttribute('data-testid', 'search-extra-panel');

  const replaceRow = document.createElement('div');
  replaceRow.className = 'cm-search-row';

  const replaceInput = document.createElement('input');
  replaceInput.type = 'text';
  replaceInput.name = 'replace';
  replaceInput.className = 'cm-search-input';
  replaceInput.setAttribute('autocomplete', 'off');
  replaceInput.setAttribute('autocorrect', 'off');
  replaceInput.setAttribute('autocapitalize', 'off');
  replaceInput.setAttribute('spellcheck', 'false');
  replaceInput.setAttribute('data-testid', 'search-replace-input');

  const replaceBtn = document.createElement('button');
  replaceBtn.type = 'button';
  replaceBtn.className = 'cm-search-action-btn';
  replaceBtn.setAttribute('data-testid', 'search-replace-btn');

  const replaceAllBtn = document.createElement('button');
  replaceAllBtn.type = 'button';
  replaceAllBtn.className = 'cm-search-action-btn';
  replaceAllBtn.setAttribute('data-testid', 'search-replace-all-btn');

  replaceRow.append(replaceInput, replaceBtn, replaceAllBtn);

  const flagsRow = document.createElement('div');
  flagsRow.className = 'cm-search-flags';

  const caseBtn = document.createElement('button');
  caseBtn.type = 'button';
  caseBtn.className = 'cm-search-chip';
  caseBtn.setAttribute('data-testid', 'search-case-btn');

  const regexpBtn = document.createElement('button');
  regexpBtn.type = 'button';
  regexpBtn.className = 'cm-search-chip';
  regexpBtn.setAttribute('data-testid', 'search-regexp-btn');

  const wordBtn = document.createElement('button');
  wordBtn.type = 'button';
  wordBtn.className = 'cm-search-chip';
  wordBtn.setAttribute('data-testid', 'search-word-btn');

  flagsRow.append(caseBtn, regexpBtn, wordBtn);
  row2.append(replaceRow, flagsRow);

  dom.append(row1, row2);

  function syncLabels(): void {
    const translate = tr();
    searchInput.placeholder = translate('search.placeholder');
    searchInput.setAttribute('aria-label', translate('search.placeholder'));
    replaceInput.placeholder = translate('search.replacePlaceholder');
    replaceInput.setAttribute('aria-label', translate('search.replacePlaceholder'));
    prevBtn.setAttribute('aria-label', translate('search.prev'));
    prevBtn.title = translate('search.prev');
    nextBtn.setAttribute('aria-label', translate('search.next'));
    nextBtn.title = translate('search.next');
    expandBtn.setAttribute('aria-label', translate('search.more'));
    expandBtn.title = translate('search.more');
    closeBtn.setAttribute('aria-label', translate('search.close'));
    closeBtn.title = translate('search.close');
    replaceBtn.textContent = translate('search.replace');
    replaceAllBtn.textContent = translate('search.replaceAll');
    caseBtn.textContent = `Aa · ${translate('search.matchCase')}`;
    caseBtn.setAttribute('aria-label', translate('search.matchCase'));
    regexpBtn.textContent = `.* · ${translate('search.regexp')}`;
    regexpBtn.setAttribute('aria-label', translate('search.regexp'));
    wordBtn.textContent = `\\b · ${translate('search.wholeWord')}`;
    wordBtn.setAttribute('aria-label', translate('search.wholeWord'));
  }

  let currentQuery = getSearchQuery(view.state);

  function syncFromState(query: SearchQuery): void {
    currentQuery = query;
    if (document.activeElement !== searchInput && searchInput.value !== query.search) {
      searchInput.value = query.search;
    }
    if (document.activeElement !== replaceInput && replaceInput.value !== query.replace) {
      replaceInput.value = query.replace;
    }
    caseBtn.setAttribute('aria-pressed', String(query.caseSensitive));
    caseBtn.classList.toggle('is-active', query.caseSensitive);
    regexpBtn.setAttribute('aria-pressed', String(query.regexp));
    regexpBtn.classList.toggle('is-active', query.regexp);
    wordBtn.setAttribute('aria-pressed', String(query.wholeWord));
    wordBtn.classList.toggle('is-active', query.wholeWord);

    const stats = computeMatchStats(view, query);
    if (!query.search) {
      counter.textContent = '';
      counter.hidden = true;
    } else {
      counter.hidden = false;
      counter.textContent =
        stats.total === 0
          ? '0/0'
          : `${stats.current}/${stats.total}${stats.capped ? '+' : ''}`;
    }
  }

  function commitQuery(partial: Partial<{
    search: string;
    replace: string;
    caseSensitive: boolean;
    regexp: boolean;
    wholeWord: boolean;
  }>): void {
    const next = new SearchQuery({
      search: partial.search ?? searchInput.value,
      replace: partial.replace ?? replaceInput.value,
      caseSensitive: partial.caseSensitive ?? currentQuery.caseSensitive,
      regexp: partial.regexp ?? currentQuery.regexp,
      wholeWord: partial.wholeWord ?? currentQuery.wholeWord,
    });
    currentQuery = next;
    view.dispatch({ effects: setSearchQuery.of(next) });
  }

  searchInput.addEventListener('input', () => {
    commitQuery({ search: searchInput.value });
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) {
        findPrevious(view);
      } else {
        findNext(view);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeSearchPanel(view);
      view.focus();
    }
  });

  replaceInput.addEventListener('input', () => {
    commitQuery({ replace: replaceInput.value });
  });
  replaceInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      replaceNext(view);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeSearchPanel(view);
      view.focus();
    }
  });

  prevBtn.addEventListener('click', () => {
    findPrevious(view);
  });
  nextBtn.addEventListener('click', () => {
    findNext(view);
  });
  expandBtn.addEventListener('click', () => {
    expanded = !expanded;
    row2.hidden = !expanded;
    expandBtn.setAttribute('aria-expanded', String(expanded));
    expandBtn.classList.toggle('is-active', expanded);
  });
  closeBtn.addEventListener('click', () => {
    closeSearchPanel(view);
    view.focus();
  });
  replaceBtn.addEventListener('click', () => {
    replaceNext(view);
  });
  replaceAllBtn.addEventListener('click', () => {
    replaceAll(view);
  });
  caseBtn.addEventListener('click', () => {
    commitQuery({ caseSensitive: !currentQuery.caseSensitive });
  });
  regexpBtn.addEventListener('click', () => {
    commitQuery({ regexp: !currentQuery.regexp });
  });
  wordBtn.addEventListener('click', () => {
    commitQuery({ wholeWord: !currentQuery.wholeWord });
  });

  syncLabels();
  searchInput.value = currentQuery.search;
  replaceInput.value = currentQuery.replace;
  syncFromState(currentQuery);

  const unsubscribeLocale = localeStore.subscribe(() => {
    syncLabels();
  });

  return {
    dom,
    top: true,
    mount() {
      searchInput.focus({ preventScroll: true });
      searchInput.select();
    },
    update(update: ViewUpdate) {
      const nextQuery = getSearchQuery(update.state);
      if (
        update.docChanged ||
        update.selectionSet ||
        !nextQuery.eq(currentQuery)
      ) {
        syncFromState(nextQuery);
      }
    },
    destroy() {
      unsubscribeLocale();
    },
  };
}
