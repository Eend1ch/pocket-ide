export type CppCompilerKind = 'clang' | 'clang++';

export type CppCompilerRequest =
  | {
      type: 'compile';
      id: number;
      engineBaseUrl: string;
      compiler: CppCompilerKind;
      args: string[];
      files: Record<string, Uint8Array>;
      outputName: string;
    }
  | {
      type: 'link';
      id: number;
      engineBaseUrl: string;
      compiler: CppCompilerKind;
      args: string[];
      objects: Record<string, Uint8Array>;
      outputName: string;
    };

export interface CppCompilerResponse {
  id: number;
  ok: boolean;
  outputBytes?: Uint8Array;
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface YowaspTree {
  [name: string]: YowaspTree | string | Uint8Array;
}

export interface YowaspRunOptions {
  stdin?: ((byteLength: number) => Uint8Array | null) | null;
  stdout?: ((bytes: Uint8Array | null) => void) | null;
  stderr?: ((bytes: Uint8Array | null) => void) | null;
  decodeASCII?: boolean;
  synchronously?: boolean;
  fetchProgress?: (event: {
    source: object;
    totalLength: number;
    doneLength: number;
  }) => void;
}

export type YowaspCommand = (
  args?: string[] | null,
  files?: YowaspTree,
  options?: YowaspRunOptions,
) => Promise<YowaspTree | undefined> | YowaspTree | undefined;

export interface YowaspClangModule {
  commands: {
    clang: YowaspCommand;
    'clang++': YowaspCommand;
    [key: string]: YowaspCommand;
  };
  Exit?: new (code?: number) => Error & { code: number; files?: YowaspTree };
}

export interface ClangWorkerDeps {
  loadClang?: (engineBaseUrl: string) => Promise<YowaspClangModule>;
}

const textEncoder = new TextEncoder();

function normalizeTreePath(rawPath: string): string | null {
  let cleaned = rawPath.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (cleaned.startsWith('./')) {
    cleaned = cleaned.slice(2);
  }
  cleaned = cleaned.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned) {
    return null;
  }
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) {
    return null;
  }
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || seg.includes('\0')) {
      return null;
    }
  }
  return segments.join('/');
}

function isTreeObject(value: unknown): value is YowaspTree {
  return (
    value !== null &&
    typeof value === 'object' &&
    !(value instanceof Uint8Array)
  );
}

/**
 * Converts a flat `Record<string, Uint8Array>` map into the nested directory
 * tree expected by `@yowasp/clang` and ensures parent directories exist for
 * `ensureParentForOutputPath`.
 */
export function flatFilesToYowaspTree(
  files: Record<string, Uint8Array>,
  ensureParentForOutputPath?: string,
): YowaspTree {
  const root: YowaspTree = {};

  for (const [rawPath, bytes] of Object.entries(files)) {
    const norm = normalizeTreePath(rawPath);
    if (!norm) {
      continue;
    }
    const segments = norm.split('/');
    let cursor: YowaspTree = root;
    let conflict = false;

    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      if (!seg) {
        conflict = true;
        break;
      }
      const existing = cursor[seg];
      if (existing === undefined) {
        const sub: YowaspTree = {};
        cursor[seg] = sub;
        cursor = sub;
      } else if (isTreeObject(existing)) {
        cursor = existing;
      } else {
        conflict = true;
        break;
      }
    }

    if (conflict) {
      continue;
    }

    const fileName = segments[segments.length - 1];
    if (!fileName || isTreeObject(cursor[fileName])) {
      continue;
    }
    cursor[fileName] = bytes;
  }

  if (ensureParentForOutputPath) {
    const normOut = normalizeTreePath(ensureParentForOutputPath);
    if (normOut) {
      const outSegments = normOut.split('/');
      let cursor: YowaspTree = root;
      for (let i = 0; i < outSegments.length - 1; i++) {
        const seg = outSegments[i];
        if (!seg) break;
        const existing = cursor[seg];
        if (existing === undefined) {
          const sub: YowaspTree = {};
          cursor[seg] = sub;
          cursor = sub;
        } else if (isTreeObject(existing)) {
          cursor = existing;
        } else {
          break;
        }
      }
    }
  }

  return root;
}

function toOwnedUint8Array(value: Uint8Array | string): Uint8Array {
  if (typeof value === 'string') {
    return textEncoder.encode(value);
  }
  const buf = value.buffer;
  if (
    buf instanceof ArrayBuffer &&
    value.byteOffset === 0 &&
    value.byteLength === buf.byteLength
  ) {
    return value;
  }
  return new Uint8Array(value);
}

/**
 * Extracts `outputName` from a YoWASP returned `Tree`, supporting both
 * flat slash-containing keys (`tree['dir/file.o']`) and nested directory
 * objects (`tree['dir']['file.o']`).
 */
export function extractOutputFromYowaspTree(
  tree: YowaspTree | undefined,
  outputName: string,
): Uint8Array | undefined {
  if (!tree) {
    return undefined;
  }

  if (Object.prototype.hasOwnProperty.call(tree, outputName)) {
    const direct = tree[outputName];
    if (direct instanceof Uint8Array || typeof direct === 'string') {
      return toOwnedUint8Array(direct);
    }
  }

  const norm = normalizeTreePath(outputName);
  if (!norm) {
    return undefined;
  }

  if (Object.prototype.hasOwnProperty.call(tree, norm)) {
    const directNorm = tree[norm];
    if (directNorm instanceof Uint8Array || typeof directNorm === 'string') {
      return toOwnedUint8Array(directNorm);
    }
  }

  const segments = norm.split('/');
  let cursor: YowaspTree | string | Uint8Array | undefined = tree;

  for (let i = 0; i < segments.length; i++) {
    if (!isTreeObject(cursor)) {
      return undefined;
    }
    const seg = segments[i];
    if (!seg || !Object.prototype.hasOwnProperty.call(cursor, seg)) {
      return undefined;
    }
    cursor = cursor[seg];
  }

  if (cursor instanceof Uint8Array || typeof cursor === 'string') {
    return toOwnedUint8Array(cursor);
  }
  return undefined;
}

function createStreamCollector(): {
  stream: (bytes: Uint8Array | null) => void;
  finish: () => string;
} {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let text = '';

  return {
    stream(bytes: Uint8Array | null) {
      if (bytes === null) {
        text += decoder.decode(new Uint8Array(0), { stream: false });
        return;
      }
      if (bytes.byteLength > 0) {
        const safe =
          bytes.buffer instanceof ArrayBuffer ? bytes : new Uint8Array(bytes);
        text += decoder.decode(safe, { stream: true });
      }
    },
    finish() {
      text += decoder.decode(new Uint8Array(0), { stream: false });
      return text;
    },
  };
}

let cachedClangPromise: Promise<YowaspClangModule> | null = null;
let cachedEngineBaseUrl: string | null = null;

function resolveClangBundleUrl(engineBaseUrl: string): string {
  const normalizedBase = engineBaseUrl.endsWith('/')
    ? engineBaseUrl
    : `${engineBaseUrl}/`;
  const baseHref =
    typeof self !== 'undefined' && self.location?.href
      ? self.location.href
      : 'http://localhost/';
  return new URL('bundle.js', new URL(normalizedBase, baseHref)).href;
}

async function defaultLoadClang(
  engineBaseUrl: string,
): Promise<YowaspClangModule> {
  const moduleUrl = resolveClangBundleUrl(engineBaseUrl);
  const imported = (await import(/* @vite-ignore */ moduleUrl)) as
    | YowaspClangModule
    | { default?: YowaspClangModule };

  const commands =
    (imported as YowaspClangModule).commands ??
    (imported as { default?: YowaspClangModule }).default?.commands;
  const ExitCtor =
    (imported as YowaspClangModule).Exit ??
    (imported as { default?: YowaspClangModule }).default?.Exit;

  if (!commands || typeof commands['clang++'] !== 'function') {
    throw new Error(`Invalid @yowasp/clang module loaded from "${moduleUrl}".`);
  }

  const mod: YowaspClangModule = {
    commands,
    ...(ExitCtor ? { Exit: ExitCtor } : {}),
  };

  // Warm up YoWASP resources once while suppressing noisy console download logs.
  await mod.commands['clang++'](null, {}, { fetchProgress: () => {} });
  return mod;
}

async function ensureClangLoaded(
  engineBaseUrl: string,
  deps?: ClangWorkerDeps,
): Promise<YowaspClangModule> {
  if (deps?.loadClang) {
    return deps.loadClang(engineBaseUrl);
  }

  const bundleUrl = resolveClangBundleUrl(engineBaseUrl);
  if (cachedClangPromise && cachedEngineBaseUrl === bundleUrl) {
    return cachedClangPromise;
  }

  cachedEngineBaseUrl = bundleUrl;
  cachedClangPromise = defaultLoadClang(engineBaseUrl);

  try {
    return await cachedClangPromise;
  } catch (err) {
    cachedClangPromise = null;
    cachedEngineBaseUrl = null;
    throw err;
  }
}

function isClangExitError(
  err: unknown,
  clang?: YowaspClangModule,
): err is { code: number } {
  if (clang?.Exit && err instanceof clang.Exit) {
    return true;
  }
  return (
    err !== null &&
    typeof err === 'object' &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'number'
  );
}

/**
 * Executes a single C/C++ compile or link request against `@yowasp/clang` and
 * returns the response payload alongside transferable buffers.
 */
export async function executeClangWorkerRequest(
  req: CppCompilerRequest,
  deps?: ClangWorkerDeps,
): Promise<{ response: CppCompilerResponse; transfer: Transferable[] }> {
  const stdoutCollector = createStreamCollector();
  const stderrCollector = createStreamCollector();

  let clang: YowaspClangModule | undefined;

  try {
    clang = await ensureClangLoaded(req.engineBaseUrl, deps);
    const command = clang.commands[req.compiler];
    if (typeof command !== 'function') {
      throw new Error(`Unsupported Clang command: ${req.compiler}`);
    }

    const inputMap = req.type === 'compile' ? req.files : req.objects;
    const inputTree = flatFilesToYowaspTree(inputMap, req.outputName);

    const outTree = await command(req.args, inputTree, {
      stdout: stdoutCollector.stream,
      stderr: stderrCollector.stream,
      decodeASCII: false,
      fetchProgress: () => {},
    });

    const stdout = stdoutCollector.finish();
    const stderr = stderrCollector.finish();
    const outputBytes = extractOutputFromYowaspTree(outTree, req.outputName);

    if (!outputBytes) {
      const missingMsg = `Clang finished without producing output "${req.outputName}".`;
      const fullStderr = stderr
        ? `${stderr}${stderr.endsWith('\n') ? '' : '\n'}${missingMsg}\n`
        : `${missingMsg}\n`;
      return {
        response: {
          id: req.id,
          ok: false,
          stdout,
          stderr: fullStderr,
          exitCode: 1,
        },
        transfer: [],
      };
    }

    const ownedBytes = toOwnedUint8Array(outputBytes);
    const transfer: Transferable[] =
      ownedBytes.buffer instanceof ArrayBuffer ? [ownedBytes.buffer] : [];

    return {
      response: {
        id: req.id,
        ok: true,
        outputBytes: ownedBytes,
        stdout,
        stderr,
        exitCode: 0,
      },
      transfer,
    };
  } catch (err) {
    const stdout = stdoutCollector.finish();
    const stderr = stderrCollector.finish();

    if (isClangExitError(err, clang)) {
      const rawCode = err.code;
      const exitCode =
        typeof rawCode === 'number' && Number.isFinite(rawCode) && rawCode !== 0
          ? rawCode
          : 1;
      return {
        response: {
          id: req.id,
          ok: false,
          exitCode,
          stdout,
          stderr,
        },
        transfer: [],
      };
    }

    const message = err instanceof Error ? err.message : String(err);
    const fullStderr = stderr
      ? `${stderr}${stderr.endsWith('\n') ? '' : '\n'}${message}\n`
      : `${message}\n`;

    return {
      response: {
        id: req.id,
        ok: false,
        exitCode: 1,
        stdout,
        stderr: fullStderr,
      },
      transfer: [],
    };
  }
}

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<CppCompilerRequest>) => void) | null;
  postMessage(message: CppCompilerResponse, transfer?: Transferable[]): void;
}

const workerScope =
  typeof self !== 'undefined' &&
  typeof document === 'undefined' &&
  typeof self.postMessage === 'function'
    ? (self as unknown as WorkerScopeLike)
    : null;

if (workerScope) {
  let requestQueue: Promise<void> = Promise.resolve();

  workerScope.onmessage = (event: MessageEvent<CppCompilerRequest>) => {
    const req = event.data;
    if (!req || (req.type !== 'compile' && req.type !== 'link')) {
      return;
    }

    requestQueue = requestQueue.then(async () => {
      const { response, transfer } = await executeClangWorkerRequest(req);
      if (transfer.length > 0) {
        workerScope.postMessage(response, transfer);
      } else {
        workerScope.postMessage(response);
      }
    });
  };
}
