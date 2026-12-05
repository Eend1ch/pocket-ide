import { Directory, File, wasi } from '@bjorn3/browser_wasi_shim';
import { describe, expect, it, vi } from 'vitest';
import { StdinHost, StdinWorkerClient } from '../../core/runner/stdin-channel';
import {
  StreamingOutputFd,
  SyncStdinFd,
  buildPreopenTree,
  diffDirectoryFiles,
  runWasiModule,
} from './wasi-runner';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function leb128(n: number): number[] {
  const out: number[] = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    out.push(b);
  } while (v !== 0);
  return out;
}

function encodeWasmSection(id: number, payload: number[]): number[] {
  return [id, ...leb128(payload.length), ...payload];
}

/**
 * Builds a minimal valid WASI WASM module calling `proc_exit(exitCode)`.
 */
function buildProcExitWasm(exitCode: number): Uint8Array {
  const modBytes = Array.from(encoder.encode('wasi_snapshot_preview1'));
  const fnBytes = Array.from(encoder.encode('proc_exit'));
  const memName = Array.from(encoder.encode('memory'));
  const startName = Array.from(encoder.encode('_start'));

  const typeSection = encodeWasmSection(1, [
    0x02,
    0x60, 0x01, 0x7f, 0x00,
    0x60, 0x00, 0x00,
  ]);
  const importSection = encodeWasmSection(2, [
    0x01,
    ...leb128(modBytes.length), ...modBytes,
    ...leb128(fnBytes.length), ...fnBytes,
    0x00, 0x00,
  ]);
  const funcSection = encodeWasmSection(3, [0x01, 0x01]);
  const memSection = encodeWasmSection(5, [0x01, 0x00, 0x01]);
  const exportSection = encodeWasmSection(7, [
    0x02,
    ...leb128(memName.length), ...memName, 0x02, 0x00,
    ...leb128(startName.length), ...startName, 0x00, 0x01,
  ]);
  const body = [0x00, 0x41, exitCode & 0x7f, 0x10, 0x00, 0x0b];
  const codeSection = encodeWasmSection(10, [
    0x01,
    ...leb128(body.length), ...body,
  ]);

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d,
    0x01, 0x00, 0x00, 0x00,
    ...typeSection,
    ...importSection,
    ...funcSection,
    ...memSection,
    ...exportSection,
    ...codeSection,
  ]);
}

/**
 * Builds a minimal valid WASI WASM module calling `fd_write(1, iov, 1, nwritten)`
 * with UTF-8 string bytes stored at offset 16.
 */
function buildFdWriteWasm(text: string): Uint8Array {
  const payload = Array.from(encoder.encode(text));
  const len = payload.length;
  const iov = [
    16, 0, 0, 0, // iov.buf = 16
    len & 0xff, (len >> 8) & 0xff, 0, 0, // iov.buf_len = len
  ];

  const modBytes = Array.from(encoder.encode('wasi_snapshot_preview1'));
  const fnBytes = Array.from(encoder.encode('fd_write'));
  const memName = Array.from(encoder.encode('memory'));
  const startName = Array.from(encoder.encode('_start'));

  const typeSection = encodeWasmSection(1, [
    0x02,
    0x60, 0x04, 0x7f, 0x7f, 0x7f, 0x7f, 0x01, 0x7f,
    0x60, 0x00, 0x00,
  ]);
  const importSection = encodeWasmSection(2, [
    0x01,
    ...leb128(modBytes.length), ...modBytes,
    ...leb128(fnBytes.length), ...fnBytes,
    0x00, 0x00,
  ]);
  const funcSection = encodeWasmSection(3, [0x01, 0x01]);
  const memSection = encodeWasmSection(5, [0x01, 0x00, 0x01]);
  const exportSection = encodeWasmSection(7, [
    0x02,
    ...leb128(memName.length), ...memName, 0x02, 0x00,
    ...leb128(startName.length), ...startName, 0x00, 0x01,
  ]);
  const body = [
    0x00, // 0 locals
    0x41, 0x01, // fd = 1 (stdout)
    0x41, 0x00, // iovs = 0
    0x41, 0x01, // iovs_len = 1
    0x41, 0x08, // nwritten = 8
    0x10, 0x00, // call fd_write
    0x1a,       // drop
    0x0b,       // end
  ];
  const codeSection = encodeWasmSection(10, [
    0x01,
    ...leb128(body.length), ...body,
  ]);
  const dataSection = encodeWasmSection(11, [
    0x02,
    0x00, 0x41, 0x00, 0x0b, ...leb128(iov.length), ...iov,
    0x00, 0x41, 0x10, 0x0b, ...leb128(payload.length), ...payload,
  ]);

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d,
    0x01, 0x00, 0x00, 0x00,
    ...typeSection,
    ...importSection,
    ...funcSection,
    ...memSection,
    ...exportSection,
    ...codeSection,
    ...dataSection,
  ]);
}

/**
 * Builds a minimal valid WASI WASM module executing `unreachable`.
 */
function buildTrapWasm(): Uint8Array {
  const memName = Array.from(encoder.encode('memory'));
  const startName = Array.from(encoder.encode('_start'));

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d,
    0x01, 0x00, 0x00, 0x00,
    ...encodeWasmSection(1, [0x01, 0x60, 0x00, 0x00]),
    ...encodeWasmSection(3, [0x01, 0x00]),
    ...encodeWasmSection(5, [0x01, 0x00, 0x01]),
    ...encodeWasmSection(7, [
      0x02,
      ...leb128(memName.length), ...memName, 0x02, 0x00,
      ...leb128(startName.length), ...startName, 0x00, 0x00,
    ]),
    ...encodeWasmSection(10, [0x01, 0x03, 0x00, 0x00, 0x0b]),
  ]);
}

describe('SyncStdinFd', () => {
  it('serves chunked and partial reads from initialBytes followed by EOF', () => {
    const fd = new SyncStdinFd({
      initialBytes: encoder.encode('hello world\n'),
    });

    const statRes = fd.fd_fdstat_get();
    expect(statRes.ret).toBe(wasi.ERRNO_SUCCESS);
    expect(statRes.fdstat?.fs_filetype).toBe(wasi.FILETYPE_CHARACTER_DEVICE);
    expect(statRes.fdstat?.fs_rights_base).toBe(BigInt(wasi.RIGHTS_FD_READ));

    const r1 = fd.fd_read(5);
    expect(r1.ret).toBe(wasi.ERRNO_SUCCESS);
    expect(decoder.decode(r1.data)).toBe('hello');

    const r2 = fd.fd_read(3);
    expect(decoder.decode(r2.data)).toBe(' wo');

    const r3 = fd.fd_read(32);
    expect(decoder.decode(r3.data)).toBe('rld\n');

    const r4 = fd.fd_read(16);
    expect(r4.ret).toBe(wasi.ERRNO_SUCCESS);
    expect(r4.data.byteLength).toBe(0);
  });

  it('transitions from initialBytes to SharedArrayBuffer StdinWorkerClient with waiting notifications and partial slices', () => {
    const host = new StdinHost();
    host.pushLine('Привіт');
    host.pushLine('C++20');
    host.sendEof();

    const client = new StdinWorkerClient(host.buffer);
    const waitingTransitions: boolean[] = [];

    const fd = new SyncStdinFd({
      initialBytes: encoder.encode('init\n'),
      stdinClient: client,
      onWaitingForStdin: (waiting) => waitingTransitions.push(waiting),
    });

    // 1. Drain initialBytes completely without calling stdinClient
    expect(decoder.decode(fd.fd_read(2).data)).toBe('in');
    expect(decoder.decode(fd.fd_read(10).data)).toBe('it\n');
    expect(waitingTransitions).toEqual([]);

    // 2. Next read fetches first line from StdinWorkerClient and slices across multiple calls
    const p1 = fd.fd_read(4);
    const p2 = fd.fd_read(32);
    expect(decoder.decode(new Uint8Array([...p1.data, ...p2.data]))).toBe('Привіт\n');
    expect(waitingTransitions).toEqual([true, false]);

    // 3. Second line read
    expect(decoder.decode(fd.fd_read(32).data)).toBe('C++20\n');
    expect(waitingTransitions).toEqual([true, false, true, false]);

    // 4. EOF returns 0 bytes and persists
    expect(fd.fd_read(32).data.byteLength).toBe(0);
    expect(fd.fd_read(32).data.byteLength).toBe(0);
    expect(waitingTransitions).toEqual([true, false, true, false, true, false]);
  });

  it('always emits onWaitingForStdin(false) even when stdinClient throws', () => {
    const waiting: boolean[] = [];
    const badClient = {
      readLineSync: () => {
        throw new Error('SAB aborted');
      },
    } as unknown as StdinWorkerClient;

    const fd = new SyncStdinFd({
      stdinClient: badClient,
      onWaitingForStdin: (w) => waiting.push(w),
    });

    expect(() => fd.fd_read(8)).toThrow('SAB aborted');
    expect(waiting).toEqual([true, false]);
  });
});

describe('StreamingOutputFd', () => {
  it('preserves multi-byte Cyrillic UTF-8 sequences split across fd_write chunks and flushes trailing bytes', () => {
    const chunks: string[] = [];
    const fd = new StreamingOutputFd((chunk) => chunks.push(chunk));

    const statRes = fd.fd_fdstat_get();
    expect(statRes.ret).toBe(wasi.ERRNO_SUCCESS);
    expect(statRes.fdstat?.fs_filetype).toBe(wasi.FILETYPE_CHARACTER_DEVICE);
    expect(statRes.fdstat?.fs_rights_base).toBe(BigInt(wasi.RIGHTS_FD_WRITE));

    const bytes = encoder.encode('Привіт');
    // Split directly inside multi-byte Cyrillic characters (1 byte at a time)
    for (let i = 0; i < bytes.byteLength; i++) {
      const writeRes = fd.fd_write(bytes.subarray(i, i + 1));
      expect(writeRes.ret).toBe(wasi.ERRNO_SUCCESS);
      expect(writeRes.nwritten).toBe(1);
    }
    fd.flush();

    expect(chunks.join('')).toBe('Привіт');
    expect(chunks.join('')).not.toContain('\uFFFD');
  });
});

describe('buildPreopenTree and diffDirectoryFiles', () => {
  it('shares the same root Directory between / and . preopens and tracks created, modified, and deleted files while skipping .cache/ and project.json', () => {
    const tree = buildPreopenTree({
      'data/input.txt': encoder.encode('original'),
      'delete_me.txt': encoder.encode('remove'),
      'keep.txt': encoder.encode('same'),
      'project.json': encoder.encode('{"name":"demo"}'),
      '.cache/build/obj.o': new Uint8Array([1, 2, 3]),
    });

    const [rootPreopen, dotPreopen] = tree.preopens;
    expect(rootPreopen.prestat_name).toBe('/');
    expect(dotPreopen.prestat_name).toBe('.');
    expect(rootPreopen.dir).toBe(dotPreopen.dir);

    // Relative open through '.' modifies file visible through '/'
    const openData = dotPreopen.path_open(
      0,
      'data/input.txt',
      wasi.OFLAGS_TRUNC,
      BigInt(wasi.RIGHTS_FD_WRITE | wasi.RIGHTS_FD_READ),
      0n,
      0,
    );
    expect(openData.ret).toBe(wasi.ERRNO_SUCCESS);
    openData.fd_obj!.fd_write(encoder.encode('updated'));

    // Create a new file via '/'
    const createOut = rootPreopen.path_open(
      0,
      'output.txt',
      wasi.OFLAGS_CREAT,
      BigInt(wasi.RIGHTS_FD_WRITE),
      0n,
      0,
    );
    expect(createOut.ret).toBe(wasi.ERRNO_SUCCESS);
    createOut.fd_obj!.fd_write(encoder.encode('created via /'));

    // Create an ignored file under .cache/
    const cacheDir = tree.rootDirectory.contents.get('.cache') as Directory;
    const nested = new Directory(new Map([['temp.bin', new File(new Uint8Array([9]))]]));
    cacheDir.contents.set('new_dir', nested);

    // Delete files through '.'
    expect(dotPreopen.path_unlink_file('delete_me.txt')).toBe(wasi.ERRNO_SUCCESS);
    expect(dotPreopen.path_unlink_file('project.json')).toBe(wasi.ERRNO_SUCCESS);

    const diff = diffDirectoryFiles(tree.rootDirectory, tree.snapshot);
    expect(diff.deletedFiles).toEqual(['delete_me.txt']);
    expect(
      diff.modifiedFiles.map((entry) => ({
        path: entry.path,
        text: decoder.decode(entry.data),
      })),
    ).toEqual([
      { path: 'data/input.txt', text: 'updated' },
      { path: 'output.txt', text: 'created via /' },
    ]);
  });
});

describe('runWasiModule', () => {
  it('executes WASI fd_write with UTF-8 output and handles proc_exit and traps cleanly', async () => {
    const stdout1: string[] = [];
    const stderr1: string[] = [];
    const res1 = await runWasiModule({
      wasmBytes: buildFdWriteWasm('Привіт, PocketIDE!\n'),
      files: {},
      onStdout: (c) => stdout1.push(c),
      onStderr: (c) => stderr1.push(c),
    });
    expect(res1.exitCode).toBe(0);
    expect(stdout1.join('')).toBe('Привіт, PocketIDE!\n');
    expect(stderr1.join('')).toBe('');

    const res2 = await runWasiModule({
      wasmBytes: buildProcExitWasm(42),
      files: {},
      onStdout: vi.fn(),
      onStderr: vi.fn(),
    });
    expect(res2.exitCode).toBe(42);

    const stderr3: string[] = [];
    const res3 = await runWasiModule({
      wasmBytes: buildTrapWasm(),
      files: {},
      onStdout: vi.fn(),
      onStderr: (c) => stderr3.push(c),
    });
    expect(res3.exitCode).toBe(1);
    expect(stderr3.join('')).toMatch(/unreachable/i);
  });
});
