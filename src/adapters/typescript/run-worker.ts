import { StdinWorkerClient } from '../../core/runner/stdin-channel';
import { createStreamCoalescer } from '../../core/runner/stream-coalescer';

export interface TsRunExecuteRequest {
  type: 'execute';
  runId: number;
  code: string;
  stdinBuffer?: SharedArrayBuffer;
  initialStdin?: string;
}

export type TsRunWorkerMessage =
  | { type: 'stdout'; runId: number; chunk: string }
  | { type: 'stderr'; runId: number; chunk: string }
  | { type: 'stdin-waiting'; runId: number; waiting: boolean }
  | { type: 'done'; runId: number; exitCode: number };

export function formatConsoleArg(arg: unknown): string {
  if (typeof arg === 'string') {
    return arg;
  }
  if (
    typeof arg === 'number' ||
    typeof arg === 'boolean' ||
    typeof arg === 'bigint' ||
    typeof arg === 'symbol' ||
    arg === undefined ||
    arg === null
  ) {
    return String(arg);
  }
  if (arg instanceof Error) {
    return arg.stack || `${arg.name}: ${arg.message}`;
  }
  try {
    return JSON.stringify(arg, null, 2);
  } catch {
    return String(arg);
  }
}

export function formatConsoleArgs(args: readonly unknown[]): string {
  return `${args.map((arg) => formatConsoleArg(arg)).join(' ')}\n`;
}

function formatThrownError(err: unknown): string {
  if (err instanceof Error) {
    const stack = err.stack?.trim();
    if (stack) {
      return stack.endsWith('\n') ? stack : `${stack}\n`;
    }
    return `${err.name}: ${err.message}\n`;
  }
  return `Uncaught error: ${formatConsoleArg(err)}\n`;
}

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<TsRunExecuteRequest>) => void) | null;
  postMessage(message: TsRunWorkerMessage): void;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

const workerScope =
  typeof self !== 'undefined' &&
  typeof document === 'undefined' &&
  typeof self.postMessage === 'function'
    ? (self as unknown as WorkerScopeLike)
    : null;

if (workerScope) {
  workerScope.onmessage = async (event: MessageEvent<TsRunExecuteRequest>) => {
    const req = event.data;
    if (!req || req.type !== 'execute') {
      return;
    }

    const { runId, code, stdinBuffer, initialStdin } = req;

    const originalConsole = {
      log: console.log,
      info: console.info,
      debug: console.debug,
      warn: console.warn,
      error: console.error,
      assert: console.assert,
    };

    const g = globalThis as Record<string, unknown>;
    const hadPrompt = Object.prototype.hasOwnProperty.call(g, 'prompt');
    const prevPrompt = g.prompt;
    const hadReadLine = Object.prototype.hasOwnProperty.call(g, 'readLine');
    const prevReadLine = g.readLine;

    let exitCode = 0;

    const stdoutCoalescer = createStreamCoalescer((chunk) => {
      workerScope.postMessage({ type: 'stdout', runId, chunk });
    });
    const stderrCoalescer = createStreamCoalescer((chunk) => {
      workerScope.postMessage({ type: 'stderr', runId, chunk });
    });
    const flushStreams = () => {
      stdoutCoalescer.flush();
      stderrCoalescer.flush();
    };

    const emitStdout = (chunk: string) => {
      stdoutCoalescer.push(chunk);
    };
    const emitStderr = (chunk: string) => {
      stderrCoalescer.push(chunk);
    };

    console.log = (...args: unknown[]) => {
      emitStdout(formatConsoleArgs(args));
    };
    console.info = (...args: unknown[]) => {
      emitStdout(formatConsoleArgs(args));
    };
    console.debug = (...args: unknown[]) => {
      emitStdout(formatConsoleArgs(args));
    };
    console.warn = (...args: unknown[]) => {
      emitStderr(formatConsoleArgs(args));
    };
    console.error = (...args: unknown[]) => {
      emitStderr(formatConsoleArgs(args));
    };
    console.assert = (condition?: boolean, ...args: unknown[]) => {
      if (!condition) {
        const msg =
          args.length > 0
            ? `Assertion failed: ${formatConsoleArgs(args)}`
            : 'Assertion failed\n';
        emitStderr(msg);
      }
    };

    let readLineFn: () => string | null;
    if (stdinBuffer && typeof SharedArrayBuffer !== 'undefined') {
      const stdinClient = new StdinWorkerClient(stdinBuffer, {
        onWaitingChange: (waiting) => {
          if (waiting) {
            flushStreams();
          }
          workerScope.postMessage({ type: 'stdin-waiting', runId, waiting });
        },
      });
      readLineFn = () => {
        flushStreams();
        return stdinClient.readLineSync();
      };
    } else if (typeof initialStdin === 'string' && initialStdin.length > 0) {
      const normalized = initialStdin.replace(/\r\n/g, '\n');
      const rawLines = normalized.endsWith('\n')
        ? normalized.slice(0, -1).split('\n')
        : normalized.split('\n');
      readLineFn = () => {
        flushStreams();
        return rawLines.length > 0 ? (rawLines.shift() ?? null) : null;
      };
    } else {
      readLineFn = () => {
        flushStreams();
        return null;
      };
    }

    g.readLine = readLineFn;
    g.prompt = () => readLineFn();

    const onUnhandledError = (evt: Event) => {
      evt.preventDefault?.();
      exitCode = 1;
      const errEvent = evt as ErrorEvent;
      emitStderr(formatThrownError(errEvent.error ?? errEvent.message ?? 'Uncaught error'));
    };

    const onUnhandledRejection = (evt: Event) => {
      evt.preventDefault?.();
      exitCode = 1;
      const rejEvent = evt as PromiseRejectionEvent;
      emitStderr(formatThrownError(rejEvent.reason ?? 'Unhandled promise rejection'));
    };

    workerScope.addEventListener('error', onUnhandledError);
    workerScope.addEventListener('unhandledrejection', onUnhandledRejection);

    try {
      const runner = new Function(code) as () => unknown;
      const returned = runner();
      if (returned instanceof Promise) {
        await returned;
      }
      // Allow immediate microtasks / promises to flush console logs and rejections
      await Promise.resolve();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    } catch (err) {
      exitCode = 1;
      emitStderr(formatThrownError(err));
    } finally {
      flushStreams();
      workerScope.removeEventListener('error', onUnhandledError);
      workerScope.removeEventListener('unhandledrejection', onUnhandledRejection);

      console.log = originalConsole.log;
      console.info = originalConsole.info;
      console.debug = originalConsole.debug;
      console.warn = originalConsole.warn;
      console.error = originalConsole.error;
      console.assert = originalConsole.assert;

      if (hadPrompt) {
        g.prompt = prevPrompt;
      } else {
        delete g.prompt;
      }

      if (hadReadLine) {
        g.readLine = prevReadLine;
      } else {
        delete g.readLine;
      }
    }

    workerScope.postMessage({ type: 'done', runId, exitCode });
  };
}
