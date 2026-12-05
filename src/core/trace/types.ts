export type TraceEventKind = 'line' | 'call' | 'return' | 'exception';

export type PrimitiveValue =
  | { kind: 'none'; repr: string }
  | { kind: 'bool'; value: boolean; repr: string }
  | { kind: 'number'; value: number | string; repr: string }
  | { kind: 'string'; value: string; repr: string }
  | { kind: 'ref'; id: string; repr: string }
  | { kind: 'special'; typeName: string; repr: string };

export interface Frame {
  id: string;
  name: string;
  file: string;
  line: number;
  locals: Array<{ name: string; value: PrimitiveValue }>;
  returnValue?: PrimitiveValue;
}

export type HeapObject =
  | {
      id: string;
      kind: 'list' | 'tuple' | 'set';
      typeName: string;
      items: PrimitiveValue[];
      truncated?: boolean;
    }
  | {
      id: string;
      kind: 'dict';
      typeName: string;
      entries: Array<{ key: PrimitiveValue; value: PrimitiveValue }>;
      truncated?: boolean;
    }
  | {
      id: string;
      kind: 'instance';
      className: string;
      fields: Array<{ name: string; value: PrimitiveValue }>;
    }
  | {
      id: string;
      kind: 'function' | 'other';
      typeName: string;
      repr: string;
    };

export interface Step {
  index: number;
  line: number;
  file: string;
  event: TraceEventKind;
  frames: Frame[];
  heap: Record<string, HeapObject>;
  stdout: string;
  exception?: {
    type: string;
    message: string;
  };
}

export interface TraceLimits {
  maxSteps: number;
  maxHeapCollectionItems?: number;
}

export const DEFAULT_TRACE_LIMITS: Readonly<TraceLimits> = {
  maxSteps: 20_000,
  maxHeapCollectionItems: 50,
};

export interface Trace {
  lang: 'python' | 'cpp';
  entry: string;
  sources: Record<string, string>;
  steps: Step[];
  truncated: boolean;
  truncationReason?: 'max_steps' | 'error';
  limit: number;
  error?: string;
}
