import { describe, expect, it } from 'vitest';
import {
  computeStepDiff,
  findNextCallStep,
  findPrevCallStep,
  serializeTraceValueKey,
} from './diff';
import type { Step } from './types';

describe('trace step diffing and navigation', () => {
  it('serializes PrimitiveValue keys deterministically and handles edge values', () => {
    expect(serializeTraceValueKey({ kind: 'none', repr: 'None' })).toBe('none');
    expect(
      serializeTraceValueKey({ kind: 'bool', value: true, repr: 'True' }),
    ).not.toBe(
      serializeTraceValueKey({ kind: 'number', value: 1, repr: '1' }),
    );
    expect(
      serializeTraceValueKey({ kind: 'number', value: 0, repr: '0' }),
    ).not.toBe(
      serializeTraceValueKey({ kind: 'number', value: 0, repr: '0.0' }),
    );
    expect(
      serializeTraceValueKey({ kind: 'number', value: -0, repr: '-0.0' }),
    ).not.toBe(
      serializeTraceValueKey({ kind: 'number', value: 0, repr: '0.0' }),
    );
    expect(
      serializeTraceValueKey({ kind: 'string', value: 'a:b', repr: "'a:b'" }),
    ).not.toBe(
      serializeTraceValueKey({ kind: 'string', value: 'a', repr: "'a'" }),
    );
    expect(
      serializeTraceValueKey({ kind: 'ref', id: 'obj_1', repr: '[1]' }),
    ).toBe(
      serializeTraceValueKey({ kind: 'ref', id: 'obj_1', repr: '[1, 2]' }),
    );
    expect(
      serializeTraceValueKey({ kind: 'ref', id: 'obj_1', repr: '[1]' }),
    ).not.toBe(
      serializeTraceValueKey({ kind: 'ref', id: 'obj_2', repr: '[1]' }),
    );
  });

  it('returns empty diff when current step is null or undefined', () => {
    const diff = computeStepDiff(null, undefined);
    expect(diff.changedFrameIds.size).toBe(0);
    expect(diff.changedLocals.size).toBe(0);
    expect(diff.changedHeapIds.size).toBe(0);
    expect(diff.changedHeapFields.size).toBe(0);
    expect(diff.newStdout).toBe('');
  });

  it('marks all frames, locals, heap objects, heap fields, and full stdout on the first step', () => {
    const firstStep: Step = {
      index: 0,
      line: 4,
      file: 'main.py',
      event: 'line',
      frames: [
        {
          id: 'f1',
          name: '<module>',
          file: 'main.py',
          line: 4,
          locals: [
            { name: 'n', value: { kind: 'number', value: 3, repr: '3' } },
            {
              name: 'head',
              value: { kind: 'ref', id: 'obj_1', repr: '<Node>' },
            },
          ],
        },
      ],
      heap: {
        obj_1: {
          id: 'obj_1',
          kind: 'instance',
          className: 'Node',
          fields: [
            { name: 'val', value: { kind: 'number', value: 10, repr: '10' } },
            { name: 'next', value: { kind: 'none', repr: 'None' } },
          ],
        },
        obj_2: {
          id: 'obj_2',
          kind: 'list',
          typeName: 'list',
          items: [
            { kind: 'number', value: 1, repr: '1' },
            { kind: 'number', value: 2, repr: '2' },
          ],
        },
        obj_3: {
          id: 'obj_3',
          kind: 'dict',
          typeName: 'dict',
          entries: [
            {
              key: { kind: 'string', value: 'k', repr: "'k'" },
              value: { kind: 'bool', value: true, repr: 'True' },
            },
          ],
        },
        obj_4: {
          id: 'obj_4',
          kind: 'other',
          typeName: 'Custom',
          repr: '<Custom>',
        },
      },
      stdout: 'init\n',
    };

    const diff = computeStepDiff(null, firstStep);
    expect(diff.changedFrameIds).toEqual(new Set(['f1']));
    expect(diff.changedLocals).toEqual(new Set(['f1:n', 'f1:head']));
    expect(diff.changedHeapIds).toEqual(
      new Set(['obj_1', 'obj_2', 'obj_3', 'obj_4']),
    );
    expect(diff.changedHeapFields).toEqual(
      new Set([
        'obj_1:val',
        'obj_1:next',
        'obj_2:item:0',
        'obj_2:item:1',
        'obj_3:entry:0',
        'obj_4:repr',
      ]),
    );
    expect(diff.newStdout).toBe('init\n');
  });

  it('computes frame additions/removals, local changes, heap changes, and stdout delta while omitting unchanged items', () => {
    const prev: Step = {
      index: 1,
      line: 5,
      file: 'main.py',
      event: 'line',
      frames: [
        {
          id: 'f1',
          name: '<module>',
          file: 'main.py',
          line: 5,
          locals: [
            { name: 'stay', value: { kind: 'number', value: 1, repr: '1' } },
            { name: 'count', value: { kind: 'number', value: 1, repr: '1' } },
            { name: 'arr', value: { kind: 'ref', id: 'obj_1', repr: '[10, 20]' } },
            { name: 'temp', value: { kind: 'string', value: 'x', repr: "'x'" } },
          ],
        },
        {
          id: 'f2',
          name: 'old_helper',
          file: 'main.py',
          line: 9,
          locals: [{ name: 'a', value: { kind: 'number', value: 7, repr: '7' } }],
        },
      ],
      heap: {
        obj_1: {
          id: 'obj_1',
          kind: 'list',
          typeName: 'list',
          items: [
            { kind: 'number', value: 10, repr: '10' },
            { kind: 'number', value: 20, repr: '20' },
          ],
        },
        obj_2: {
          id: 'obj_2',
          kind: 'dict',
          typeName: 'dict',
          entries: [
            {
              key: { kind: 'string', value: 'a', repr: "'a'" },
              value: { kind: 'number', value: 1, repr: '1' },
            },
            {
              key: { kind: 'string', value: 'b', repr: "'b'" },
              value: { kind: 'number', value: 2, repr: '2' },
            },
          ],
        },
        obj_3: {
          id: 'obj_3',
          kind: 'instance',
          className: 'Node',
          fields: [
            { name: 'val', value: { kind: 'number', value: 5, repr: '5' } },
            { name: 'next', value: { kind: 'none', repr: 'None' } },
          ],
        },
        obj_gone: {
          id: 'obj_gone',
          kind: 'set',
          typeName: 'set',
          items: [{ kind: 'number', value: 9, repr: '9' }],
        },
      },
      stdout: 'step1\n',
    };

    const curr: Step = {
      index: 2,
      line: 12,
      file: 'main.py',
      event: 'call',
      frames: [
        {
          id: 'f1',
          name: '<module>',
          file: 'main.py',
          line: 6,
          locals: [
            { name: 'stay', value: { kind: 'number', value: 1, repr: '1' } },
            { name: 'count', value: { kind: 'number', value: 2, repr: '2' } },
            {
              name: 'arr',
              value: { kind: 'ref', id: 'obj_1', repr: '[10, 20, 30]' },
            },
            { name: 'ptr', value: { kind: 'ref', id: 'obj_3', repr: '<Node>' } },
          ],
        },
        {
          id: 'f3',
          name: 'new_helper',
          file: 'main.py',
          line: 12,
          locals: [
            { name: 'arg', value: { kind: 'number', value: 99, repr: '99' } },
          ],
        },
      ],
      heap: {
        obj_1: {
          id: 'obj_1',
          kind: 'list',
          typeName: 'list',
          items: [
            { kind: 'number', value: 10, repr: '10' },
            { kind: 'number', value: 20, repr: '20' },
            { kind: 'number', value: 30, repr: '30' },
          ],
        },
        obj_2: {
          id: 'obj_2',
          kind: 'dict',
          typeName: 'dict',
          entries: [
            {
              key: { kind: 'string', value: 'a', repr: "'a'" },
              value: { kind: 'number', value: 1, repr: '1' },
            },
            {
              key: { kind: 'string', value: 'b', repr: "'b'" },
              value: { kind: 'number', value: 99, repr: '99' },
            },
          ],
        },
        obj_3: {
          id: 'obj_3',
          kind: 'instance',
          className: 'Node',
          fields: [
            { name: 'val', value: { kind: 'number', value: 5, repr: '5' } },
            { name: 'next', value: { kind: 'ref', id: 'obj_1', repr: '[10, 20, 30]' } },
          ],
        },
      },
      stdout: 'step1\nstep2\n',
    };

    const diff = computeStepDiff(prev, curr);

    // f2 removed, f3 added, f1 persisted
    expect(diff.changedFrameIds).toEqual(new Set(['f2', 'f3']));
    // stay unchanged, arr kept same ref id obj_1, count changed, temp deleted, ptr added, f3:arg added
    expect(diff.changedLocals).toEqual(
      new Set(['f1:count', 'f1:temp', 'f1:ptr', 'f3:arg']),
    );
    // obj_1 item:2 added, obj_2 entry:1 changed, obj_3 next changed, obj_gone removed
    expect(diff.changedHeapIds).toEqual(
      new Set(['obj_1', 'obj_2', 'obj_3', 'obj_gone']),
    );
    expect(diff.changedHeapFields).toEqual(
      new Set(['obj_1:item:2', 'obj_2:entry:1', 'obj_3:next']),
    );
    expect(diff.changedHeapFields.has('obj_1:item:0')).toBe(false);
    expect(diff.changedHeapFields.has('obj_2:entry:0')).toBe(false);
    expect(diff.changedHeapFields.has('obj_3:val')).toBe(false);
    expect(diff.newStdout).toBe('step2\n');
  });

  it('tracks returnValue addition on a frame and handles empty stdout diff', () => {
    const prev: Step = {
      index: 0,
      line: 3,
      file: 'main.py',
      event: 'line',
      frames: [
        {
          id: 'f1',
          name: 'add',
          file: 'main.py',
          line: 3,
          locals: [{ name: 'x', value: { kind: 'number', value: 5, repr: '5' } }],
        },
      ],
      heap: {},
      stdout: 'same',
    };
    const curr: Step = {
      index: 1,
      line: 3,
      file: 'main.py',
      event: 'return',
      frames: [
        {
          id: 'f1',
          name: 'add',
          file: 'main.py',
          line: 3,
          locals: [{ name: 'x', value: { kind: 'number', value: 5, repr: '5' } }],
          returnValue: { kind: 'number', value: 5, repr: '5' },
        },
      ],
      heap: {},
      stdout: 'same',
    };

    const diff = computeStepDiff(prev, curr);
    expect(diff.changedFrameIds).toEqual(new Set(['f1']));
    expect(diff.changedLocals.size).toBe(0);
    expect(diff.changedHeapIds.size).toBe(0);
    expect(diff.changedHeapFields.size).toBe(0);
    expect(diff.newStdout).toBe('');
  });

  it('finds next and previous call steps accurately', () => {
    const makeStep = (
      index: number,
      event: Step['event'],
    ): Step => ({
      index,
      line: index + 1,
      file: 'main.py',
      event,
      frames: [],
      heap: {},
      stdout: '',
    });

    const steps: Step[] = [
      makeStep(0, 'call'),
      makeStep(1, 'line'),
      makeStep(2, 'line'),
      makeStep(3, 'call'),
      makeStep(4, 'line'),
      makeStep(5, 'return'),
      makeStep(6, 'call'),
      makeStep(7, 'return'),
    ];

    expect(findNextCallStep(steps, 0)).toBe(3);
    expect(findNextCallStep(steps, 1)).toBe(3);
    expect(findNextCallStep(steps, 3)).toBe(6);
    expect(findNextCallStep(steps, 6)).toBe(6);
    expect(findNextCallStep(steps, 7)).toBe(7);

    expect(findPrevCallStep(steps, 7)).toBe(6);
    expect(findPrevCallStep(steps, 6)).toBe(3);
    expect(findPrevCallStep(steps, 4)).toBe(3);
    expect(findPrevCallStep(steps, 3)).toBe(0);
    expect(findPrevCallStep(steps, 0)).toBe(0);

    expect(findNextCallStep([], 0)).toBe(0);
    expect(findPrevCallStep([], 2)).toBe(2);
  });
});
