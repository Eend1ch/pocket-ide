import { describe, expect, it } from 'vitest';
import { isActiveRunState, resolveFinishedRunState } from './run-state';

describe('run-state helpers', () => {
  it('identifies active states accurately', () => {
    expect(isActiveRunState('idle')).toBe(false);
    expect(isActiveRunState('loading')).toBe(true);
    expect(isActiveRunState('running')).toBe(true);
    expect(isActiveRunState('done')).toBe(false);
    expect(isActiveRunState('failed')).toBe(false);
  });

  it('maps execution outcome to done, failed, or idle (when stopped)', () => {
    expect(resolveFinishedRunState({ exitCode: 0, stopped: false })).toBe('done');
    expect(resolveFinishedRunState({ exitCode: 1, stopped: false })).toBe('failed');
    expect(resolveFinishedRunState({ exitCode: 0, stopped: true })).toBe('idle');
    expect(resolveFinishedRunState({ error: true })).toBe('failed');
  });
});
