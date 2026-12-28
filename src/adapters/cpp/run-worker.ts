import { createStreamCoalescer } from '../../core/runner/stream-coalescer';
import { runWasiModule, type WasiFileChange } from './wasi-runner';

export interface CppRunExecuteRequest {
  type: 'execute';
  runId: number;
  wasmBytes: Uint8Array;
  files: Record<string, Uint8Array>;
  stdinBuffer?: SharedArrayBuffer;
  initialStdin?: string;
}

export type CppRunWorkerMessage =
  | { type: 'stdout'; runId: number; chunk: string }
  | { type: 'stderr'; runId: number; chunk: string }
  | { type: 'stdin-waiting'; runId: number; waiting: boolean }
  | {
      type: 'done';
      runId: number;
      exitCode: number;
      modifiedFiles: WasiFileChange[];
      deletedFiles: string[];
    };

function collectTransferBuffers(
  modifiedFiles: readonly WasiFileChange[],
): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const transfers: Transferable[] = [];
  for (const file of modifiedFiles) {
    const buf = file.data.buffer;
    if (
      buf instanceof ArrayBuffer &&
      file.data.byteOffset === 0 &&
      file.data.byteLength === buf.byteLength &&
      !seen.has(buf)
    ) {
      seen.add(buf);
      transfers.push(buf);
    }
  }
  return transfers;
}

export async function executeCppRun(
  req: CppRunExecuteRequest,
  emit: (msg: CppRunWorkerMessage, transfer?: Transferable[]) => void,
): Promise<void> {
  const { runId, wasmBytes, files, stdinBuffer, initialStdin } = req;

  const stdoutCoalescer = createStreamCoalescer((chunk) => {
    emit({ type: 'stdout', runId, chunk });
  });
  const stderrCoalescer = createStreamCoalescer((chunk) => {
    emit({ type: 'stderr', runId, chunk });
  });
  const flushStreams = () => {
    stdoutCoalescer.flush();
    stderrCoalescer.flush();
  };

  try {
    const outcome = await runWasiModule({
      wasmBytes,
      files,
      stdinBuffer,
      initialStdin,
      onStdout: (chunk) => {
        stdoutCoalescer.push(chunk);
      },
      onStderr: (chunk) => {
        stderrCoalescer.push(chunk);
      },
      onWaitingForStdin: (waiting) => {
        if (waiting) {
          flushStreams();
        }
        emit({ type: 'stdin-waiting', runId, waiting });
      },
    });

    flushStreams();
    const transfers = collectTransferBuffers(outcome.modifiedFiles);
    emit(
      {
        type: 'done',
        runId,
        exitCode: outcome.exitCode,
        modifiedFiles: outcome.modifiedFiles,
        deletedFiles: outcome.deletedFiles,
      },
      transfers,
    );
  } catch (err) {
    flushStreams();
    const message = err instanceof Error ? err.message : String(err);
    emit({
      type: 'stderr',
      runId,
      chunk: message.endsWith('\n') ? message : `${message}\n`,
    });
    emit({
      type: 'done',
      runId,
      exitCode: 1,
      modifiedFiles: [],
      deletedFiles: [],
    });
  }
}

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<CppRunExecuteRequest>) => void) | null;
  postMessage(message: CppRunWorkerMessage, transfer?: Transferable[]): void;
}

const workerScope =
  typeof self !== 'undefined' &&
  typeof document === 'undefined' &&
  typeof self.postMessage === 'function'
    ? (self as unknown as WorkerScopeLike)
    : null;

if (workerScope) {
  workerScope.onmessage = async (event: MessageEvent<CppRunExecuteRequest>) => {
    const req = event.data;
    if (!req || req.type !== 'execute') {
      return;
    }

    await executeCppRun(req, (msg, transfer) => {
      if (transfer && transfer.length > 0) {
        workerScope.postMessage(msg, transfer);
      } else {
        workerScope.postMessage(msg);
      }
    });
  };
}
