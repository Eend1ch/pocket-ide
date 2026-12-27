export type RunState = 'idle' | 'loading' | 'running' | 'done' | 'failed';

export function isActiveRunState(state: RunState): boolean {
  return state === 'loading' || state === 'running';
}

export function resolveFinishedRunState(outcome: {
  exitCode?: number;
  stopped?: boolean;
  error?: boolean;
}): RunState {
  if (outcome.stopped) return 'idle';
  if (outcome.error) return 'failed';
  if (typeof outcome.exitCode === 'number' && outcome.exitCode !== 0) {
    return 'failed';
  }
  return 'done';
}
