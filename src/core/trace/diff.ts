import type { HeapObject, PrimitiveValue, Step } from './types';

export interface StepDiff {
  changedFrameIds: Set<string>;
  changedLocals: Set<string>;
  changedHeapIds: Set<string>;
  changedHeapFields: Set<string>;
  newStdout: string;
}

/**
 * Produces a deterministic comparison key for a PrimitiveValue.
 * References are keyed solely by object `id` so heap mutations do not
 * falsely mark pointer bindings as changed.
 */
export function serializeTraceValueKey(value: PrimitiveValue): string {
  switch (value.kind) {
    case 'none':
      return 'none';
    case 'bool':
      return `bool:${value.value ? '1' : '0'}`;
    case 'number': {
      const valStr =
        typeof value.value === 'number' && Object.is(value.value, -0)
          ? '-0'
          : String(value.value);
      return `number:${typeof value.value}:${valStr}:${value.repr}`;
    }
    case 'string':
      return `string:${JSON.stringify(value.value)}`;
    case 'ref':
      return `ref:${value.id}`;
    case 'special':
      return `special:${JSON.stringify([value.typeName, value.repr])}`;
  }
}

function addAllHeapFields(
  heapId: string,
  obj: HeapObject,
  out: Set<string>,
): void {
  switch (obj.kind) {
    case 'list':
    case 'tuple':
    case 'set': {
      for (let idx = 0; idx < obj.items.length; idx++) {
        out.add(`${heapId}:item:${idx}`);
      }
      break;
    }
    case 'dict': {
      for (let idx = 0; idx < obj.entries.length; idx++) {
        out.add(`${heapId}:entry:${idx}`);
      }
      break;
    }
    case 'instance': {
      for (const field of obj.fields) {
        out.add(`${heapId}:${field.name}`);
      }
      break;
    }
    case 'function':
    case 'other': {
      out.add(`${heapId}:repr`);
      break;
    }
  }
}

function diffHeapObject(
  heapId: string,
  prevObj: HeapObject,
  currObj: HeapObject,
  changedHeapFields: Set<string>,
): boolean {
  if (prevObj.kind !== currObj.kind) {
    addAllHeapFields(heapId, currObj, changedHeapFields);
    return true;
  }

  let changed = false;

  switch (currObj.kind) {
    case 'list':
    case 'tuple':
    case 'set': {
      const prevSeq = prevObj as Extract<
        HeapObject,
        { kind: 'list' | 'tuple' | 'set' }
      >;
      if (
        prevSeq.typeName !== currObj.typeName ||
        Boolean(prevSeq.truncated) !== Boolean(currObj.truncated)
      ) {
        changed = true;
      }
      const maxLen = Math.max(prevSeq.items.length, currObj.items.length);
      for (let idx = 0; idx < maxLen; idx++) {
        const prevItem = prevSeq.items[idx];
        const currItem = currObj.items[idx];
        if (
          !prevItem ||
          !currItem ||
          serializeTraceValueKey(prevItem) !== serializeTraceValueKey(currItem)
        ) {
          changedHeapFields.add(`${heapId}:item:${idx}`);
          changed = true;
        }
      }
      break;
    }
    case 'dict': {
      const prevDict = prevObj as Extract<HeapObject, { kind: 'dict' }>;
      if (
        prevDict.typeName !== currObj.typeName ||
        Boolean(prevDict.truncated) !== Boolean(currObj.truncated)
      ) {
        changed = true;
      }
      const maxLen = Math.max(prevDict.entries.length, currObj.entries.length);
      for (let idx = 0; idx < maxLen; idx++) {
        const prevEntry = prevDict.entries[idx];
        const currEntry = currObj.entries[idx];
        if (
          !prevEntry ||
          !currEntry ||
          serializeTraceValueKey(prevEntry.key) !==
            serializeTraceValueKey(currEntry.key) ||
          serializeTraceValueKey(prevEntry.value) !==
            serializeTraceValueKey(currEntry.value)
        ) {
          changedHeapFields.add(`${heapId}:entry:${idx}`);
          changed = true;
        }
      }
      break;
    }
    case 'instance': {
      const prevInst = prevObj as Extract<HeapObject, { kind: 'instance' }>;
      if (prevInst.className !== currObj.className) {
        changed = true;
      }
      const prevFields = new Map<string, PrimitiveValue>();
      for (const field of prevInst.fields) {
        prevFields.set(field.name, field.value);
      }
      const currFieldNames = new Set<string>();
      for (const field of currObj.fields) {
        currFieldNames.add(field.name);
        const prevVal = prevFields.get(field.name);
        if (
          !prevVal ||
          serializeTraceValueKey(prevVal) !==
            serializeTraceValueKey(field.value)
        ) {
          changedHeapFields.add(`${heapId}:${field.name}`);
          changed = true;
        }
      }
      for (const prevField of prevInst.fields) {
        if (!currFieldNames.has(prevField.name)) {
          changedHeapFields.add(`${heapId}:${prevField.name}`);
          changed = true;
        }
      }
      break;
    }
    case 'function':
    case 'other': {
      const prevOther = prevObj as Extract<
        HeapObject,
        { kind: 'function' | 'other' }
      >;
      if (
        prevOther.typeName !== currObj.typeName ||
        prevOther.repr !== currObj.repr
      ) {
        changedHeapFields.add(`${heapId}:repr`);
        changed = true;
      }
      break;
    }
  }

  return changed;
}

/**
 * Computes frame, local variable, heap object/field, and stdout diffs
 * between two execution trace steps.
 */
export function computeStepDiff(
  prev: Step | null | undefined,
  curr: Step | null | undefined,
): StepDiff {
  const changedFrameIds = new Set<string>();
  const changedLocals = new Set<string>();
  const changedHeapIds = new Set<string>();
  const changedHeapFields = new Set<string>();

  if (!curr) {
    return {
      changedFrameIds,
      changedLocals,
      changedHeapIds,
      changedHeapFields,
      newStdout: '',
    };
  }

  if (!prev) {
    for (const frame of curr.frames) {
      changedFrameIds.add(frame.id);
      for (const local of frame.locals) {
        changedLocals.add(`${frame.id}:${local.name}`);
      }
    }
    for (const [heapId, heapObj] of Object.entries(curr.heap)) {
      changedHeapIds.add(heapId);
      addAllHeapFields(heapId, heapObj, changedHeapFields);
    }
    return {
      changedFrameIds,
      changedLocals,
      changedHeapIds,
      changedHeapFields,
      newStdout: curr.stdout,
    };
  }

  const newStdout = curr.stdout.startsWith(prev.stdout)
    ? curr.stdout.slice(prev.stdout.length)
    : curr.stdout;

  const prevFramesById = new Map(prev.frames.map((frame) => [frame.id, frame]));
  const currFramesById = new Map(curr.frames.map((frame) => [frame.id, frame]));

  for (const currFrame of curr.frames) {
    const prevFrame = prevFramesById.get(currFrame.id);
    if (!prevFrame) {
      changedFrameIds.add(currFrame.id);
      for (const local of currFrame.locals) {
        changedLocals.add(`${currFrame.id}:${local.name}`);
      }
      continue;
    }

    const prevRet = prevFrame.returnValue
      ? serializeTraceValueKey(prevFrame.returnValue)
      : null;
    const currRet = currFrame.returnValue
      ? serializeTraceValueKey(currFrame.returnValue)
      : null;
    if (prevRet !== currRet) {
      changedFrameIds.add(currFrame.id);
    }

    const prevLocals = new Map<string, PrimitiveValue>();
    for (const local of prevFrame.locals) {
      prevLocals.set(local.name, local.value);
    }
    const currLocalNames = new Set<string>();
    for (const local of currFrame.locals) {
      currLocalNames.add(local.name);
      const prevVal = prevLocals.get(local.name);
      if (
        !prevVal ||
        serializeTraceValueKey(prevVal) !== serializeTraceValueKey(local.value)
      ) {
        changedLocals.add(`${currFrame.id}:${local.name}`);
      }
    }
    for (const prevLocal of prevFrame.locals) {
      if (!currLocalNames.has(prevLocal.name)) {
        changedLocals.add(`${currFrame.id}:${prevLocal.name}`);
      }
    }
  }

  for (const prevFrame of prev.frames) {
    if (!currFramesById.has(prevFrame.id)) {
      changedFrameIds.add(prevFrame.id);
    }
  }

  for (const [heapId, currObj] of Object.entries(curr.heap)) {
    const prevObj = prev.heap[heapId];
    if (!prevObj) {
      changedHeapIds.add(heapId);
      addAllHeapFields(heapId, currObj, changedHeapFields);
      continue;
    }
    if (diffHeapObject(heapId, prevObj, currObj, changedHeapFields)) {
      changedHeapIds.add(heapId);
    }
  }

  for (const heapId of Object.keys(prev.heap)) {
    if (!Object.prototype.hasOwnProperty.call(curr.heap, heapId)) {
      changedHeapIds.add(heapId);
    }
  }

  return {
    changedFrameIds,
    changedLocals,
    changedHeapIds,
    changedHeapFields,
    newStdout,
  };
}

/**
 * Finds the first step index strictly greater than `currentIndex` whose event
 * is `'call'`, or returns `currentIndex` if none exists.
 */
export function findNextCallStep(
  steps: readonly Step[],
  currentIndex: number,
): number {
  if (steps.length === 0) {
    return currentIndex;
  }
  const start = Math.max(0, Math.floor(currentIndex) + 1);
  for (let idx = start; idx < steps.length; idx++) {
    if (steps[idx]?.event === 'call') {
      return idx;
    }
  }
  return currentIndex;
}

/**
 * Finds the nearest step index strictly less than `currentIndex` whose event
 * is `'call'`, or returns `currentIndex` if none exists.
 */
export function findPrevCallStep(
  steps: readonly Step[],
  currentIndex: number,
): number {
  if (steps.length === 0) {
    return currentIndex;
  }
  const start = Math.min(steps.length - 1, Math.floor(currentIndex) - 1);
  for (let idx = start; idx >= 0; idx--) {
    if (steps[idx]?.event === 'call') {
      return idx;
    }
  }
  return currentIndex;
}
