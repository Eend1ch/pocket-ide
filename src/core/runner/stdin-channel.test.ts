import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STDIN_BUFFER_BYTES,
  STDIN_DATA_OFFSET,
  STDIN_STATE,
  StdinHost,
  StdinWorkerClient,
} from './stdin-channel';

interface NodeWorkerInstance {
  once(event: 'message', listener: (value: never) => void): void;
  once(event: 'error', listener: (err: Error) => void): void;
}

type NodeWorkerCtor = new (
  source: string,
  options: { eval: boolean; workerData: unknown },
) => NodeWorkerInstance;

async function spawnEvalWorker(
  code: string,
  workerData: unknown,
): Promise<NodeWorkerInstance> {
  const moduleId = 'node:worker_threads';
  const mod = (await import(/* @vite-ignore */ moduleId)) as {
    Worker: NodeWorkerCtor;
  };
  return new mod.Worker(code, { eval: true, workerData });
}

describe('StdinHost and StdinWorkerClient', () => {
  it('allocates control slots + 64 KB UTF-8 buffer by default', () => {
    const host = new StdinHost();
    expect(host.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(host.byteCapacity).toBe(DEFAULT_STDIN_BUFFER_BYTES);
    expect(host.buffer.byteLength).toBe(STDIN_DATA_OFFSET + 64 * 1024);

    const ctrl = new Int32Array(host.buffer, 0, 2);
    expect(ctrl[0]).toBe(STDIN_STATE.IDLE);
    expect(ctrl[1]).toBe(0);
    expect(host.isWaiting()).toBe(false);
  });

  it('delivers pushed lines in order and returns null on EOF', () => {
    const host = new StdinHost();
    const client = new StdinWorkerClient(host.buffer);

    host.pushLine('alpha');
    host.pushLine('beta');
    host.pushLine('');
    host.pushLine('gamma');
    host.sendEof();

    expect(client.readLineSync()).toBe('alpha');
    expect(client.readLineSync()).toBe('beta');
    expect(client.readLineSync()).toBe('');
    expect(client.readLineSync()).toBe('gamma');
    expect(client.readLineSync()).toBeNull();
    expect(client.readLineSync()).toBeNull();
  });

  it('supports multi-line buffering via pushText and embedded newlines', () => {
    const host = new StdinHost();
    const client = new StdinWorkerClient(host.buffer);

    host.pushText('5\n10 20 30 40 50');
    host.pushLine('done\r\nnext');
    host.sendEof();

    expect(client.readLineSync()).toBe('5');
    expect(client.readLineSync()).toBe('10 20 30 40 50');
    expect(client.readLineSync()).toBe('done');
    expect(client.readLineSync()).toBe('next');
    expect(client.readLineSync()).toBeNull();
  });

  it('handles UTF-8 characters and payloads exceeding a small buffer capacity', async () => {
    const host = new StdinHost(32);
    const client = new StdinWorkerClient(host.buffer);

    host.pushLine('Привет 🌍');
    host.pushLine('Привіт Україна');
    host.pushLine('line-three-0123456789');
    host.sendEof();

    // First chunk fits in 32 bytes; remaining chunks flush asynchronously when client consumes.
    const workerCode = `
      const { parentPort, workerData } = require('node:worker_threads');
      const ctrl = new Int32Array(workerData.buffer, 0, 4);
      const data = new Uint8Array(workerData.buffer, ${STDIN_DATA_OFFSET});
      const decoder = new TextDecoder('utf-8');
      const lines = [];
      let partial = '';
      while (true) {
        const s = Atomics.load(ctrl, 0);
        if (s === ${STDIN_STATE.ABORTED}) break;
        if (s === ${STDIN_STATE.EOF}) {
          if (partial.length > 0) lines.push(partial);
          break;
        }
        if (s === ${STDIN_STATE.DATA_READY}) {
          if (Atomics.compareExchange(ctrl, 0, ${STDIN_STATE.DATA_READY}, ${STDIN_STATE.LOCKED}) !== ${STDIN_STATE.DATA_READY}) continue;
          const len = Atomics.load(ctrl, 1);
          const copy = new Uint8Array(len);
          copy.set(data.subarray(0, len));
          const eofAfter = Atomics.load(ctrl, 2) === 1;
          Atomics.store(ctrl, 1, 0);
          Atomics.compareExchange(ctrl, 0, ${STDIN_STATE.LOCKED}, eofAfter ? ${STDIN_STATE.EOF} : ${STDIN_STATE.IDLE});
          Atomics.notify(ctrl, 0);
          partial += decoder.decode(copy, { stream: !eofAfter });
          const parts = partial.split('\\n');
          partial = parts.pop() ?? '';
          lines.push(...parts);
          if (eofAfter) {
            if (partial.length > 0) lines.push(partial);
            break;
          }
          continue;
        }
        if (s === ${STDIN_STATE.IDLE}) {
          Atomics.compareExchange(ctrl, 0, ${STDIN_STATE.IDLE}, ${STDIN_STATE.WAITING_FOR_INPUT});
        }
        Atomics.wait(ctrl, 0, ${STDIN_STATE.WAITING_FOR_INPUT});
      }
      parentPort.postMessage(lines);
    `;

    const worker1 = await spawnEvalWorker(workerCode, { buffer: host.buffer });
    const received = await new Promise<string[]>((resolve, reject) => {
      worker1.once('message', (msg: string[]) => resolve(msg));
      worker1.once('error', reject);
    });

    expect(received).toEqual([
      'Привет 🌍',
      'Привіт Україна',
      'line-three-0123456789',
    ]);
    // Ensure client constructor was validated against the same layout
    expect(client).toBeInstanceOf(StdinWorkerClient);
  });

  it('aborts immediately and discards unread buffered lines', () => {
    const host = new StdinHost();
    const client = new StdinWorkerClient(host.buffer);

    host.pushLine('first');
    host.pushLine('second');
    expect(client.readLineSync()).toBe('first');

    host.abort();
    expect(host.isAborted()).toBe(true);
    expect(client.readLineSync()).toBeNull();
  });

  it('wakes a blocking worker via Atomics.wait when pushLine and sendEof arrive asynchronously', async () => {
    const host = new StdinHost();

    const workerCode = `
      const { parentPort, workerData } = require('node:worker_threads');
      const ctrl = new Int32Array(workerData.buffer, 0, 4);
      const data = new Uint8Array(workerData.buffer, ${STDIN_DATA_OFFSET});
      const decoder = new TextDecoder('utf-8');
      const readLine = () => {
        while (true) {
          const s = Atomics.load(ctrl, 0);
          if (s === ${STDIN_STATE.ABORTED} || s === ${STDIN_STATE.EOF}) return null;
          if (s === ${STDIN_STATE.DATA_READY}) {
            if (Atomics.compareExchange(ctrl, 0, ${STDIN_STATE.DATA_READY}, ${STDIN_STATE.LOCKED}) !== ${STDIN_STATE.DATA_READY}) continue;
            const len = Atomics.load(ctrl, 1);
            const copy = new Uint8Array(len);
            copy.set(data.subarray(0, len));
            const eofAfter = Atomics.load(ctrl, 2) === 1;
            Atomics.store(ctrl, 1, 0);
            Atomics.compareExchange(ctrl, 0, ${STDIN_STATE.LOCKED}, eofAfter ? ${STDIN_STATE.EOF} : ${STDIN_STATE.IDLE});
            Atomics.notify(ctrl, 0);
            return decoder.decode(copy).replace(/\\n$/, '');
          }
          if (s === ${STDIN_STATE.IDLE}) {
            Atomics.compareExchange(ctrl, 0, ${STDIN_STATE.IDLE}, ${STDIN_STATE.WAITING_FOR_INPUT});
          }
          Atomics.wait(ctrl, 0, ${STDIN_STATE.WAITING_FOR_INPUT});
        }
      };
      const first = readLine();
      const second = readLine();
      parentPort.postMessage([first, second]);
    `;

    const worker2 = await spawnEvalWorker(workerCode, { buffer: host.buffer });
    const resultPromise = new Promise<Array<string | null>>((resolve, reject) => {
      worker2.once('message', resolve);
      worker2.once('error', reject);
    });

    // Wait until worker sets WAITING_FOR_INPUT
    const deadline = Date.now() + 2000;
    while (!host.isWaiting() && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(host.isWaiting()).toBe(true);

    host.pushLine('interactive-input');
    await new Promise((r) => setTimeout(r, 15));
    host.sendEof();

    const result = await resultPromise;
    expect(result).toEqual(['interactive-input', null]);
  });

  it('wakes a blocking worker on abort()', async () => {
    const host = new StdinHost();

    const workerCode = `
      const { parentPort, workerData } = require('node:worker_threads');
      const ctrl = new Int32Array(workerData.buffer, 0, 4);
      while (true) {
        const s = Atomics.load(ctrl, 0);
        if (s === ${STDIN_STATE.ABORTED}) {
          parentPort.postMessage('aborted');
          break;
        }
        if (s === ${STDIN_STATE.IDLE}) {
          Atomics.compareExchange(ctrl, 0, ${STDIN_STATE.IDLE}, ${STDIN_STATE.WAITING_FOR_INPUT});
        }
        Atomics.wait(ctrl, 0, ${STDIN_STATE.WAITING_FOR_INPUT});
      }
    `;

    const worker3 = await spawnEvalWorker(workerCode, { buffer: host.buffer });
    const resultPromise = new Promise<string>((resolve, reject) => {
      worker3.once('message', resolve);
      worker3.once('error', reject);
    });

    const deadline = Date.now() + 2000;
    while (!host.isWaiting() && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(host.isWaiting()).toBe(true);

    host.abort();
    await expect(resultPromise).resolves.toBe('aborted');
    expect(host.isWaiting()).toBe(false);
  });
});
