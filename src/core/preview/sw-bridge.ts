import {
  WorkspacePathError,
  normalizeWorkspacePath,
  resolveProjectPath,
} from '../workspace/path';
import type { Workspace } from '../workspace/types';

export const PREVIEW_READ_MESSAGE_TYPE = 'pocket-ide:preview-read';

export interface PreviewReadRequestMessage {
  type: typeof PREVIEW_READ_MESSAGE_TYPE;
  projectId: string;
  relPath: string;
}

export type PreviewReadResponse =
  | { ok: true; data: Uint8Array }
  | { ok: false; notFound: boolean };

function getDefaultBaseUrl(): string {
  const raw =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
    '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

function normalizeBaseUrl(baseUrl: string): string {
  const raw = baseUrl || '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  if (name === 'NotFoundError' || name === 'TypeMismatchError') {
    return true;
  }
  const message =
    'message' in err ? String((err as { message?: unknown }).message) : '';
  return /not found|cannot read directory/i.test(message);
}

/**
 * Builds the same-origin Service Worker preview URL for a project entry file,
 * resolved relative to `import.meta.env.BASE_URL` (or an explicit `baseUrl`).
 */
export function buildPreviewUrl(
  projectId: string,
  entryPath = 'index.html',
  baseUrl?: string,
): string {
  const base = normalizeBaseUrl(baseUrl ?? getDefaultBaseUrl());
  const rawEntry = entryPath.trim() === '' ? 'index.html' : entryPath;
  const cleanEntry = normalizeWorkspacePath(rawEntry);
  resolveProjectPath(projectId, cleanEntry);

  const encodedProject = encodeURIComponent(projectId);
  const encodedEntry = cleanEntry
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');

  return `${base}preview/${encodedProject}/${encodedEntry}`;
}

/**
 * Registers a `navigator.serviceWorker` message listener that serves project files
 * from `workspace` over `MessageChannel` when the Service Worker cannot read OPFS
 * directly (e.g., Private Browsing `IdbWorkspace` fallback).
 */
export function registerPreviewBridge(workspace: Workspace): () => void {
  if (
    typeof navigator === 'undefined' ||
    !navigator.serviceWorker ||
    typeof navigator.serviceWorker.addEventListener !== 'function'
  ) {
    return () => {};
  }

  const swContainer = navigator.serviceWorker;

  const handleMessage = (event: MessageEvent<unknown>): void => {
    const payload = event.data as Partial<PreviewReadRequestMessage> | null | undefined;
    if (
      !payload ||
      typeof payload !== 'object' ||
      payload.type !== PREVIEW_READ_MESSAGE_TYPE
    ) {
      return;
    }

    const replyPort = event.ports?.[0];
    if (!replyPort) {
      return;
    }

    const { projectId, relPath } = payload;
    if (typeof projectId !== 'string' || typeof relPath !== 'string') {
      replyPort.postMessage({
        ok: false,
        notFound: false,
      } satisfies PreviewReadResponse);
      return;
    }

    void (async () => {
      let fullPath: string;
      try {
        if (relPath === '') {
          throw new WorkspacePathError('Preview relative path cannot be empty.');
        }
        fullPath = resolveProjectPath(projectId, relPath);
      } catch {
        replyPort.postMessage({
          ok: false,
          notFound: false,
        } satisfies PreviewReadResponse);
        return;
      }

      try {
        const bytes = await workspace.read(fullPath);
        const copy = new Uint8Array(bytes);
        replyPort.postMessage(
          { ok: true, data: copy } satisfies PreviewReadResponse,
          [copy.buffer],
        );
      } catch (err) {
        replyPort.postMessage({
          ok: false,
          notFound: isNotFoundError(err),
        } satisfies PreviewReadResponse);
      }
    })();
  };

  swContainer.addEventListener('message', handleMessage);

  return () => {
    swContainer.removeEventListener('message', handleMessage);
  };
}
