import { describe, expect, it } from 'vitest';
import {
  encodeNavHash,
  getParentNavState,
  hasUnrecoverableRunOutput,
  navStatesEqual,
  parseNavHash,
} from './history';

describe('navigation history helpers', () => {
  it('encodes and parses home, modal, and workspace hashes round-trip', () => {
    expect(encodeNavHash({ screen: 'home' })).toBe('#/');
    expect(encodeNavHash({ screen: 'home', modal: 'settings' })).toBe('#/settings');
    expect(encodeNavHash({ screen: 'home', modal: 'new-project' })).toBe('#/new-project');
    expect(encodeNavHash({ screen: 'workspace', projectId: 'my demo' })).toBe(
      '#/project/my%20demo',
    );
    expect(
      encodeNavHash({ screen: 'workspace', projectId: 'proj-1', modal: 'settings' }),
    ).toBe('#/project/proj-1/settings');

    expect(parseNavHash('')).toEqual({ screen: 'home' });
    expect(parseNavHash('#/')).toEqual({ screen: 'home' });
    expect(parseNavHash('#/settings')).toEqual({ screen: 'home', modal: 'settings' });
    expect(parseNavHash('#/new-project')).toEqual({ screen: 'home', modal: 'new-project' });
    expect(parseNavHash('#/project/my%20demo')).toEqual({
      screen: 'workspace',
      projectId: 'my demo',
    });
    expect(parseNavHash('#/project/proj-1/settings')).toEqual({
      screen: 'workspace',
      projectId: 'proj-1',
      modal: 'settings',
    });
    expect(parseNavHash('#/unknown/route')).toEqual({ screen: 'home' });
  });

  it('computes one-level parent navigation state cleanly', () => {
    expect(getParentNavState({ screen: 'home' })).toBeNull();
    expect(getParentNavState({ screen: 'home', modal: 'settings' })).toEqual({
      screen: 'home',
    });
    expect(
      getParentNavState({ screen: 'workspace', projectId: 'p1', modal: 'settings' }),
    ).toEqual({ screen: 'workspace', projectId: 'p1' });
    expect(getParentNavState({ screen: 'workspace', projectId: 'p1' })).toEqual({
      screen: 'home',
    });
    expect(
      navStatesEqual(
        { screen: 'workspace', projectId: 'p1' },
        { screen: 'workspace', projectId: 'p1' },
      ),
    ).toBe(true);
  });

  it('flags unrecoverable output only while running with stdout or stderr text', () => {
    expect(hasUnrecoverableRunOutput(false, [{ stream: 'stdout', text: 'hi' }])).toBe(
      false,
    );
    expect(hasUnrecoverableRunOutput(true, [])).toBe(false);
    expect(hasUnrecoverableRunOutput(true, [{ stream: 'info', text: 'Exited (0)' }])).toBe(
      false,
    );
    expect(hasUnrecoverableRunOutput(true, [{ stream: 'stdout', text: '42\n' }])).toBe(
      true,
    );
    expect(hasUnrecoverableRunOutput(true, [{ stream: 'stderr', text: 'err' }])).toBe(
      true,
    );
  });
});
