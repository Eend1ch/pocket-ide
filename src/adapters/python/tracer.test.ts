import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Diagnostic } from '../../core/engines/types';
import type { HeapObject } from '../../core/trace/types';
import { MemoryWorkspace } from '../../core/workspace/memory';
import { resolveProjectPath } from '../../core/workspace/path';
import { PythonAdapter, type WorkerLike } from './adapter';
import { parsePythonTracePayload } from './tracer';
import {
  handleWorkerMessage,
  type PyWorkerMessage,
  type PyWorkerRequest,
  type PyodideInstanceLike,
} from './worker';

let pyodideDir = '';
let sharedPyodide: PyodideInstanceLike;

beforeAll(async () => {
  const pyodideUrl = new URL('../../../node_modules/pyodide/', import.meta.url);
  pyodideDir = decodeURIComponent(pyodideUrl.pathname);
  const pyodideEntryHref = new URL('pyodide.mjs', pyodideUrl).href;
  const { loadPyodide } = await import(/* @vite-ignore */ pyodideEntryHref);
  sharedPyodide = (await loadPyodide({
    indexURL: pyodideDir,
  })) as unknown as PyodideInstanceLike;
}, 30_000);

function createRealPyodideWorker(): WorkerLike {
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message: unknown) {
      const req = message as PyWorkerRequest;
      void handleWorkerMessage(
        req,
        (msg: PyWorkerMessage) => {
          worker.onmessage?.({ data: msg } as MessageEvent<unknown>);
        },
        { loadPyodide: async () => sharedPyodide },
      ).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        worker.onerror?.({ message: msg });
      });
    },
    terminate() {},
  };
  return worker;
}

async function createPythonProject(
  projectId: string,
  files: Record<string, string>,
  entry = 'main.py',
): Promise<MemoryWorkspace> {
  const ws = new MemoryWorkspace();
  await ws.init();
  await ws.mkdir(resolveProjectPath(projectId));
  await ws.write(
    resolveProjectPath(projectId, 'project.json'),
    JSON.stringify({ name: projectId, lang: 'python', entry }),
  );
  for (const [relPath, content] of Object.entries(files)) {
    await ws.write(resolveProjectPath(projectId, relPath), content);
  }
  return ws;
}

describe('Python tracer with real Pyodide 0.29.5', () => {
  it('traces recursive factorial(4) stack depth growth and returnValue unwinding', async () => {
    const code = [
      'def factorial(n):',
      '    if n <= 1:',
      '        return 1',
      '    return n * factorial(n - 1)',
      '',
      'ans = factorial(4)',
      'print(f"ans={ans}")',
    ].join('\n');

    const ws = await createPythonProject('trace-rec', { 'main.py': code });
    const stdout: string[] = [];
    const stderr: string[] = [];

    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      getEngineBaseUrl: () => pyodideDir,
      createWorker: createRealPyodideWorker,
    });

    const trace = await adapter.trace(
      { id: 'trace-rec' },
      ws,
      {
        onStdout: (chunk) => stdout.push(chunk),
        onStderr: (chunk) => stderr.push(chunk),
      },
    );

    expect(trace.lang).toBe('python');
    expect(trace.entry).toBe('main.py');
    expect(trace.sources).toEqual({ 'main.py': code });
    expect(trace.truncated).toBe(false);
    expect(trace.error).toBeUndefined();
    expect(stderr.join('')).toBe('');
    expect(stdout.join('')).toBe('ans=24\n');

    // Verify 4 nested factorial frames at deepest recursion (n=4,3,2,1)
    const maxFactorialDepth = Math.max(
      ...trace.steps.map(
        (step) => step.frames.filter((f) => f.name === 'factorial').length,
      ),
    );
    expect(maxFactorialDepth).toBe(4);

    const deepestStep = trace.steps.find(
      (step) => step.frames.filter((f) => f.name === 'factorial').length === 4,
    );
    expect(deepestStep).toBeDefined();
    const nValues = deepestStep!.frames
      .filter((f) => f.name === 'factorial')
      .map((f) => f.locals.find((l) => l.name === 'n')?.value);
    expect(nValues).toEqual([
      { kind: 'number', value: 4, repr: '4' },
      { kind: 'number', value: 3, repr: '3' },
      { kind: 'number', value: 2, repr: '2' },
      { kind: 'number', value: 1, repr: '1' },
    ]);

    // Verify returnValue unwinding on factorial return steps: 1, 2, 6, 24
    const factorialReturnValues = trace.steps
      .filter((step) => {
        if (step.event !== 'return') return false;
        const top = step.frames.at(-1);
        return top?.name === 'factorial';
      })
      .map((step) => step.frames.at(-1)?.returnValue);
    expect(factorialReturnValues).toEqual([
      { kind: 'number', value: 1, repr: '1' },
      { kind: 'number', value: 2, repr: '2' },
      { kind: 'number', value: 6, repr: '6' },
      { kind: 'number', value: 24, repr: '24' },
    ]);

    // Final step reflects ans=24 and stdout="ans=24\n"
    const lastStep = trace.steps.at(-1)!;
    expect(lastStep.stdout).toBe('ans=24\n');
    expect(
      lastStep.frames[0]?.locals.find((l) => l.name === 'ans')?.value,
    ).toEqual({ kind: 'number', value: 24, repr: '24' });
  });

  it('traces linked list Node instances and terminates cleanly on cyclic references', async () => {
    const code = [
      'class Node:',
      '    def __init__(self, val, nxt=None):',
      '        self.val = val',
      '        self.next = nxt',
      '',
      'n3 = Node(3)',
      'n2 = Node(2, n3)',
      'head = Node(1, n2)',
      'n3.next = head',
    ].join('\n');

    const ws = await createPythonProject('trace-list', { 'main.py': code });
    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      getEngineBaseUrl: () => pyodideDir,
      createWorker: createRealPyodideWorker,
    });

    const trace = await adapter.trace(
      { id: 'trace-list' },
      ws,
      { onStdout: () => {}, onStderr: () => {} },
    );

    expect(trace.truncated).toBe(false);
    expect(trace.error).toBeUndefined();

    const finalStep = trace.steps.at(-1)!;
    const modFrame = finalStep.frames[0]!;
    const headLocal = modFrame.locals.find((l) => l.name === 'head')?.value;
    const n2Local = modFrame.locals.find((l) => l.name === 'n2')?.value;
    const n3Local = modFrame.locals.find((l) => l.name === 'n3')?.value;

    expect(headLocal?.kind).toBe('ref');
    expect(n2Local?.kind).toBe('ref');
    expect(n3Local?.kind).toBe('ref');

    if (
      headLocal?.kind !== 'ref' ||
      n2Local?.kind !== 'ref' ||
      n3Local?.kind !== 'ref'
    ) {
      throw new Error('Expected ref values for linked list nodes');
    }

    const nodeHeapObjs = Object.values(finalStep.heap).filter(
      (obj): obj is Extract<HeapObject, { kind: 'instance' }> =>
        obj.kind === 'instance' && obj.className === 'Node',
    );
    expect(nodeHeapObjs).toHaveLength(3);

    const headObj = finalStep.heap[headLocal.id];
    const n2Obj = finalStep.heap[n2Local.id];
    const n3Obj = finalStep.heap[n3Local.id];

    expect(headObj?.kind).toBe('instance');
    expect(n2Obj?.kind).toBe('instance');
    expect(n3Obj?.kind).toBe('instance');

    if (
      headObj?.kind === 'instance' &&
      n2Obj?.kind === 'instance' &&
      n3Obj?.kind === 'instance'
    ) {
      expect(headObj.fields).toEqual([
        { name: 'val', value: { kind: 'number', value: 1, repr: '1' } },
        { name: 'next', value: expect.objectContaining({ kind: 'ref', id: n2Local.id }) },
      ]);
      expect(n2Obj.fields).toEqual([
        { name: 'val', value: { kind: 'number', value: 2, repr: '2' } },
        { name: 'next', value: expect.objectContaining({ kind: 'ref', id: n3Local.id }) },
      ]);
      expect(n3Obj.fields).toEqual([
        { name: 'val', value: { kind: 'number', value: 3, repr: '3' } },
        // Cycle back to head!
        { name: 'next', value: expect.objectContaining({ kind: 'ref', id: headLocal.id }) },
      ]);
    }
  });

  it('halts infinite/long loops at maxSteps=25 with truncated=true and truncationReason=max_steps', async () => {
    const code = [
      'total = 0',
      'for i in range(1000):',
      '    total += i',
    ].join('\n');

    const ws = await createPythonProject('trace-limit', { 'main.py': code });
    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      getEngineBaseUrl: () => pyodideDir,
      createWorker: createRealPyodideWorker,
    });

    const trace = await adapter.trace(
      { id: 'trace-limit' },
      ws,
      { onStdout: () => {}, onStderr: () => {} },
      { maxSteps: 25 },
    );

    expect(trace.truncated).toBe(true);
    expect(trace.truncationReason).toBe('max_steps');
    expect(trace.limit).toBe(25);
    expect(trace.steps).toHaveLength(25);
    expect(trace.error).toBeUndefined();
  });

  it('records exception step cleanly without throwing on runtime error (1 / 0)', async () => {
    const code = [
      'def divide(a, b):',
      '    return a / b',
      '',
      'divide(1, 0)',
    ].join('\n');

    const ws = await createPythonProject('trace-exc', { 'main.py': code });
    const diags: Diagnostic[] = [];
    const stderr: string[] = [];

    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      getEngineBaseUrl: () => pyodideDir,
      createWorker: createRealPyodideWorker,
    });

    const trace = await adapter.trace(
      { id: 'trace-exc' },
      ws,
      {
        onStdout: () => {},
        onStderr: (chunk) => stderr.push(chunk),
        onDiagnostic: (d) => diags.push(d),
      },
    );

    expect(trace.error).toContain('ZeroDivisionError');
    expect(trace.truncated).toBe(true);
    expect(trace.truncationReason).toBe('error');

    const excSteps = trace.steps.filter((s) => s.event === 'exception');
    expect(excSteps.length).toBeGreaterThanOrEqual(1);
    expect(excSteps[0]?.file).toBe('main.py');
    expect(excSteps[0]?.line).toBe(2);
    expect(excSteps[0]?.exception).toEqual({
      type: 'ZeroDivisionError',
      message: 'division by zero',
    });

    expect(stderr.join('')).toContain('ZeroDivisionError: division by zero');
    expect(diags.some((d) => d.message.includes('ZeroDivisionError'))).toBe(
      true,
    );
  });

  it('handles __slots__, collection truncation, NaN/Inf/BigInt, long strings, imported modules, and stdlib filtering', async () => {
    const mainCode = [
      'import math',
      'import helper',
      'class Slotted:',
      '    __slots__ = ("x", "y")',
      '    def __init__(self, x, y):',
      '        self.x = x',
      '        self.y = y',
      's = Slotted(1, 2)',
      'nums = list(range(12))',
      'mapping = {"a": 1, "b": 2, "c": 3, "d": 4, "e": 5, "f": 6}',
      'nan_v = float("nan")',
      'inf_v = float("inf")',
      'big_v = 10 ** 30',
      'long_s = "z" * 700',
      'res = helper.inc(math.floor(3.9))',
    ].join('\n');
    const helperCode = [
      'def inc(v):',
      '    return v + 1',
    ].join('\n');

    const ws = await createPythonProject('trace-rich', {
      'main.py': mainCode,
      'helper.py': helperCode,
    });

    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      getEngineBaseUrl: () => pyodideDir,
      createWorker: createRealPyodideWorker,
    });

    const trace = await adapter.trace(
      { id: 'trace-rich' },
      ws,
      { onStdout: () => {}, onStderr: () => {} },
      { maxSteps: 500, maxHeapCollectionItems: 5 },
    );

    expect(trace.truncated).toBe(false);
    expect(trace.error).toBeUndefined();
    expect(Object.keys(trace.sources).sort()).toEqual(['helper.py', 'main.py']);

    // Imported user helper.py is traced, stdlib math is NOT traced
    expect(trace.steps.some((s) => s.file === 'helper.py')).toBe(true);
    expect(
      trace.steps.every((s) => s.file === 'main.py' || s.file === 'helper.py'),
    ).toBe(true);

    const finalLocals = trace.steps.at(-1)!.frames[0]!.locals;
    // Modules math and helper are filtered out from locals
    expect(finalLocals.some((l) => l.name === 'math')).toBe(false);
    expect(finalLocals.some((l) => l.name === 'helper')).toBe(false);

    // __slots__ class instance
    const sRef = finalLocals.find((l) => l.name === 's')?.value;
    expect(sRef?.kind).toBe('ref');
    if (sRef?.kind === 'ref') {
      const sObj = trace.steps.at(-1)!.heap[sRef.id];
      expect(sObj).toEqual({
        id: sRef.id,
        kind: 'instance',
        className: 'Slotted',
        fields: [
          { name: 'x', value: { kind: 'number', value: 1, repr: '1' } },
          { name: 'y', value: { kind: 'number', value: 2, repr: '2' } },
        ],
      });
    }

    // List and dict truncated at maxHeapCollectionItems=5
    const numsRef = finalLocals.find((l) => l.name === 'nums')?.value;
    expect(numsRef?.kind).toBe('ref');
    if (numsRef?.kind === 'ref') {
      const numsObj = trace.steps.at(-1)!.heap[numsRef.id];
      expect(numsObj?.kind).toBe('list');
      if (numsObj?.kind === 'list') {
        expect(numsObj.items).toHaveLength(5);
        expect(numsObj.truncated).toBe(true);
      }
    }

    const mapRef = finalLocals.find((l) => l.name === 'mapping')?.value;
    expect(mapRef?.kind).toBe('ref');
    if (mapRef?.kind === 'ref') {
      const mapObj = trace.steps.at(-1)!.heap[mapRef.id];
      expect(mapObj?.kind).toBe('dict');
      if (mapObj?.kind === 'dict') {
        expect(mapObj.entries).toHaveLength(5);
        expect(mapObj.truncated).toBe(true);
      }
    }

    // NaN / Inf / BigInt serialized safely as string values in number kind
    expect(finalLocals.find((l) => l.name === 'nan_v')?.value).toEqual({
      kind: 'number',
      value: 'nan',
      repr: 'nan',
    });
    expect(finalLocals.find((l) => l.name === 'inf_v')?.value).toEqual({
      kind: 'number',
      value: 'inf',
      repr: 'inf',
    });
    expect(finalLocals.find((l) => l.name === 'big_v')?.value).toEqual({
      kind: 'number',
      value: '1000000000000000000000000000000',
      repr: '1000000000000000000000000000000',
    });

    // Long string clipped to 500 chars
    const longStrVal = finalLocals.find((l) => l.name === 'long_s')?.value;
    expect(longStrVal?.kind).toBe('string');
    if (longStrVal?.kind === 'string') {
      expect(longStrVal.value.length).toBe(500);
    }

    expect(finalLocals.find((l) => l.name === 'res')?.value).toEqual({
      kind: 'number',
      value: 4,
      repr: '4',
    });
  });

  it('persists files written during trace and parses malformed JSON gracefully', async () => {
    const badTrace = parsePythonTracePayload('{invalid json', {
      entry: 'main.py',
      sources: { 'main.py': 'print(1)' },
      limit: 100,
    });
    expect(badTrace.truncated).toBe(true);
    expect(badTrace.truncationReason).toBe('error');
    expect(badTrace.error).toContain('Failed to parse Python trace JSON');

    const ws = await createPythonProject('trace-io', {
      'main.py': [
        'name = input("Who? ")',
        'with open("out.txt", "w", encoding="utf-8") as f:',
        '    f.write("hi:" + name)',
      ].join('\n'),
    });

    const stdout: string[] = [];
    const adapter = new PythonAdapter({
      isInstalled: async () => true,
      getEngineBaseUrl: () => pyodideDir,
      createWorker: createRealPyodideWorker,
    });

    const trace = await adapter.trace(
      { id: 'trace-io' },
      ws,
      {
        onStdout: (c) => stdout.push(c),
        onStderr: () => {},
        initialStdin: 'Ada\n',
      },
    );

    expect(trace.truncated).toBe(false);
    expect(stdout.join('')).toBe('Who? ');
    expect(
      await ws.readText(resolveProjectPath('trace-io', 'out.txt')),
    ).toBe('hi:Ada');
  });

  it('maintains stable heap object IDs across mutations for computeStepDiff and handles SyntaxError & abort cleanly', async () => {
    const { computeStepDiff } = await import('../../core/trace/diff');

    const mutCode = [
      'a = [1]',
      'b = a',
      'a.append(2)',
    ].join('\n');

    const wsMut = await createPythonProject('trace-mut', { 'main.py': mutCode });
    const adapterMut = new PythonAdapter({
      isInstalled: async () => true,
      getEngineBaseUrl: () => pyodideDir,
      createWorker: createRealPyodideWorker,
    });

    const mutTrace = await adapterMut.trace(
      { id: 'trace-mut' },
      wsMut,
      { onStdout: () => {}, onStderr: () => {} },
    );

    expect(mutTrace.truncated).toBe(false);
    const beforeAppendIdx = mutTrace.steps.findIndex(
      (s) => s.event === 'line' && s.line === 3,
    );
    expect(beforeAppendIdx).toBeGreaterThan(0);
    const beforeStep = mutTrace.steps[beforeAppendIdx]!;
    const afterStep = mutTrace.steps[beforeAppendIdx + 1]!;

    const aRefBefore = beforeStep.frames[0]?.locals.find((l) => l.name === 'a')?.value;
    const aRefAfter = afterStep.frames[0]?.locals.find((l) => l.name === 'a')?.value;
    expect(aRefBefore?.kind).toBe('ref');
    expect(aRefAfter?.kind).toBe('ref');
    if (aRefBefore?.kind === 'ref' && aRefAfter?.kind === 'ref') {
      expect(aRefAfter.id).toBe(aRefBefore.id);
      const stepDiff = computeStepDiff(beforeStep, afterStep);
      expect(stepDiff.changedLocals.size).toBe(0);
      expect(stepDiff.changedHeapIds).toEqual(new Set([aRefBefore.id]));
      expect(stepDiff.changedHeapFields).toEqual(
        new Set([`${aRefBefore.id}:item:1`]),
      );
    }

    // SyntaxError in entry file emits diagnostic and returns error Trace
    const wsSyn = await createPythonProject('trace-syn', {
      'main.py': 'if True\n    print(1)\n',
    });
    const synDiags: Diagnostic[] = [];
    const synTrace = await adapterMut.trace(
      { id: 'trace-syn' },
      wsSyn,
      {
        onStdout: () => {},
        onStderr: () => {},
        onDiagnostic: (d) => synDiags.push(d),
      },
    );
    expect(synTrace.truncated).toBe(true);
    expect(synTrace.truncationReason).toBe('error');
    expect(synTrace.error).toContain('SyntaxError');
    expect(synDiags.some((d) => d.file === 'main.py' && d.line === 1)).toBe(true);

    // Missing entry file
    const missingTrace = await adapterMut.trace(
      { id: 'trace-syn', entry: 'does_not_exist.py' },
      wsSyn,
      { onStdout: () => {}, onStderr: () => {} },
    );
    expect(missingTrace.truncated).toBe(true);
    expect(missingTrace.truncationReason).toBe('error');
    expect(missingTrace.error).toContain('not found');

    // Aborting mid-trace via unloadWorker resolves cleanly
    let terminated = false;
    let posted = false;
    const pendingAdapter = new PythonAdapter({
      isInstalled: async () => true,
      createWorker: () => ({
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        postMessage() {
          posted = true;
        },
        terminate() {
          terminated = true;
        },
      }),
    });
    const pendingPromise = pendingAdapter.trace(
      { id: 'trace-mut' },
      wsMut,
      { onStdout: () => {}, onStderr: () => {} },
    );
    await vi.waitFor(() => {
      expect(posted).toBe(true);
    });
    pendingAdapter.unloadWorker();
    expect(terminated).toBe(true);
    const abortedTrace = await pendingPromise;
    expect(abortedTrace.truncated).toBe(true);
    expect(abortedTrace.error).toBe('Trace aborted.');
  });
});

