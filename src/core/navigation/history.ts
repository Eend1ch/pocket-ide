export const LAST_PROJECT_STORAGE_KEY = 'pocket-ide:last-project-id';

export type NavModal = 'settings' | 'new-project';

export interface NavState {
  screen: 'home' | 'workspace';
  projectId?: string;
  modal?: NavModal;
}

export function encodeNavHash(state: NavState): string {
  if (state.screen === 'workspace' && state.projectId) {
    const base = `#/project/${encodeURIComponent(state.projectId)}`;
    return state.modal === 'settings' ? `${base}/settings` : base;
  }
  if (state.modal === 'settings') return '#/settings';
  if (state.modal === 'new-project') return '#/new-project';
  return '#/';
}

export function parseNavHash(rawHash: string): NavState {
  const hash = (rawHash || '').trim();
  if (!hash || hash === '#' || hash === '#/') {
    return { screen: 'home' };
  }
  const normalized = hash.startsWith('#') ? hash.slice(1) : hash;
  const parts = normalized.split('/').filter((segment) => segment.length > 0);

  if (parts.length === 1) {
    if (parts[0] === 'settings') {
      return { screen: 'home', modal: 'settings' };
    }
    if (parts[0] === 'new-project') {
      return { screen: 'home', modal: 'new-project' };
    }
  }

  if (parts[0] === 'project' && parts[1]) {
    let projectId = parts[1];
    try {
      projectId = decodeURIComponent(parts[1]);
    } catch {
      return { screen: 'home' };
    }
    if (parts[2] === 'settings') {
      return { screen: 'workspace', projectId, modal: 'settings' };
    }
    return { screen: 'workspace', projectId };
  }

  return { screen: 'home' };
}

export function getParentNavState(state: NavState): NavState | null {
  if (state.modal) {
    return state.screen === 'workspace' && state.projectId
      ? { screen: 'workspace', projectId: state.projectId }
      : { screen: 'home' };
  }
  if (state.screen === 'workspace') {
    return { screen: 'home' };
  }
  return null;
}

export function navStatesEqual(a: NavState, b: NavState): boolean {
  return (
    a.screen === b.screen &&
    (a.projectId ?? '') === (b.projectId ?? '') &&
    (a.modal ?? '') === (b.modal ?? '')
  );
}

export function hasUnrecoverableRunOutput(
  running: boolean,
  lines: ReadonlyArray<{ stream: string; text: string }>,
): boolean {
  if (!running) return false;
  return lines.some(
    (line) =>
      (line.stream === 'stdout' || line.stream === 'stderr') &&
      line.text.trim().length > 0,
  );
}
