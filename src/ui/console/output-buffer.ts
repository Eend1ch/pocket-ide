import type { Diagnostic } from '../../core/engines/types';
import { parseDiagnosticsFromText } from '../../core/runner/diagnostics';

export const MAX_CONSOLE_LINES = 2000;

export interface ConsoleBufferLine {
  id: number;
  stream: 'stdout' | 'stderr' | 'info';
  text: string;
  diagnostic?: Diagnostic;
}

export interface ConsoleSnapshot {
  lines: ConsoleBufferLine[];
  droppedCount: number;
  version: number;
}

interface PendingOp {
  kind: 'chunk' | 'line';
  stream: 'stdout' | 'stderr' | 'info';
  text: string;
  diagnostic?: Diagnostic;
}

/**
 * Buffers console stream output and applies updates in place at most once per
 * flush (animation frame), capping stored lines to keep high-volume loops smooth.
 */
export class ConsoleOutputBuffer {
  private readonly maxLines: number;
  private lines: ConsoleBufferLine[] = [];
  private droppedCount = 0;
  private nextId = 1;
  private version = 0;
  private partialIndices: { stdout: number | null; stderr: number | null } = {
    stdout: null,
    stderr: null,
  };
  private pendingOps: PendingOp[] = [];

  constructor(maxLines: number = MAX_CONSOLE_LINES) {
    this.maxLines = Math.max(10, Math.floor(maxLines));
  }

  pushChunk(stream: 'stdout' | 'stderr', rawChunk: string): void {
    if (!rawChunk) return;
    this.pendingOps.push({ kind: 'chunk', stream, text: rawChunk });
  }

  pushLine(
    stream: 'stdout' | 'stderr' | 'info',
    text: string,
    diagnostic?: Diagnostic,
  ): void {
    this.pendingOps.push({ kind: 'line', stream, text, diagnostic });
  }

  hasPending(): boolean {
    return this.pendingOps.length > 0;
  }

  private trimIfNeeded(): void {
    const excess = this.lines.length - this.maxLines;
    if (excess <= 0) return;
    this.lines.splice(0, excess);
    this.droppedCount += excess;
    this.partialIndices.stdout =
      this.partialIndices.stdout !== null
        ? this.partialIndices.stdout - excess
        : null;
    this.partialIndices.stderr =
      this.partialIndices.stderr !== null
        ? this.partialIndices.stderr - excess
        : null;
    if (this.partialIndices.stdout !== null && this.partialIndices.stdout < 0) {
      this.partialIndices.stdout = null;
    }
    if (this.partialIndices.stderr !== null && this.partialIndices.stderr < 0) {
      this.partialIndices.stderr = null;
    }
  }

  private applyChunk(stream: 'stdout' | 'stderr', rawChunk: string): void {
    const normalized = rawChunk.replace(/\r\n/g, '\n');
    const parts = normalized.split('\n');

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i] ?? '';
      const isLast = i === parts.length - 1;
      const openIdx = this.partialIndices[stream];

      if (openIdx !== null && openIdx >= 0 && openIdx < this.lines.length) {
        const prev = this.lines[openIdx]!;
        const mergedText = prev.text + part;
        const diag =
          stream === 'stderr' ? parseDiagnosticsFromText(mergedText)[0] : undefined;
        this.lines[openIdx] = {
          ...prev,
          text: mergedText,
          ...(diag ? { diagnostic: diag } : {}),
        };
        if (!isLast) {
          this.partialIndices[stream] = null;
        }
      } else {
        if (isLast && part.length === 0) {
          continue;
        }
        const diag =
          stream === 'stderr' ? parseDiagnosticsFromText(part)[0] : undefined;
        this.lines.push({
          id: this.nextId++,
          stream,
          text: part,
          ...(diag ? { diagnostic: diag } : {}),
        });
        if (isLast) {
          this.partialIndices[stream] = this.lines.length - 1;
        }
      }
    }
  }

  private applyLine(
    stream: 'stdout' | 'stderr' | 'info',
    text: string,
    diagnostic?: Diagnostic,
  ): void {
    const parsedDiag =
      diagnostic ??
      (stream === 'stderr' ? parseDiagnosticsFromText(text)[0] : undefined);
    this.lines.push({
      id: this.nextId++,
      stream,
      text,
      ...(parsedDiag ? { diagnostic: parsedDiag } : {}),
    });
  }

  flush(): ConsoleSnapshot | null {
    if (this.pendingOps.length === 0) {
      return null;
    }

    const ops = this.pendingOps;
    this.pendingOps = [];

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i]!;
      if (op.kind === 'chunk') {
        this.applyChunk(op.stream as 'stdout' | 'stderr', op.text);
      } else {
        this.applyLine(op.stream, op.text, op.diagnostic);
      }
    }

    this.trimIfNeeded();
    this.version += 1;

    return {
      lines: this.lines,
      droppedCount: this.droppedCount,
      version: this.version,
    };
  }

  clear(): ConsoleSnapshot {
    this.pendingOps = [];
    this.lines = [];
    this.droppedCount = 0;
    this.partialIndices = { stdout: null, stderr: null };
    this.version += 1;
    return {
      lines: this.lines,
      droppedCount: 0,
      version: this.version,
    };
  }
}
