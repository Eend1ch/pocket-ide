import type { MetaStore } from '../meta/store';
import type { ProjectMeta, SyncConfig } from '../meta/types';
import { sanitizeArchiveEntryPath } from '../projects/archive';
import { countProjectFiles, listProjectFilesRecursive } from '../projects/manager';
import type { ProjectLang } from '../projects/types';
import { redactSecrets } from '../security/key-vault';
import { resolveProjectPath } from '../workspace/path';
import type { Workspace } from '../workspace/types';
import { GitHubSyncClient, base64ToBytes, bytesToBase64 } from './github-api';
import {
  SYNC_BASE_PATH,
  SYNC_MANIFEST_PATH,
  SyncError,
  type SyncConflict,
  type SyncFilePayload,
  type SyncManifest,
  type SyncProjectSnapshot,
  type SyncResolution,
  type SyncResult,
} from './types';

const textEncoder = new TextEncoder();
const fatalUtf8Decoder = new TextDecoder('utf-8', { fatal: true });

const VALID_LANGS: ReadonlySet<string> = new Set<ProjectLang>([
  'web',
  'typescript',
  'python',
  'cpp',
  'empty',
]);

function normalizeLang(raw: string): ProjectLang {
  return VALID_LANGS.has(raw) ? (raw as ProjectLang) : 'empty';
}

function projectSnapshotPath(projectId: string): string {
  return `${SYNC_BASE_PATH}/projects/${projectId}.json`;
}

function isProbablyUtf8Text(bytes: Uint8Array): string | null {
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0) return null;
  }
  try {
    return fatalUtf8Decoder.decode(bytes);
  } catch {
    return null;
  }
}

export async function buildProjectSnapshot(
  ws: Workspace,
  meta: ProjectMeta,
  extraSecrets: readonly (string | null | undefined)[] = [],
): Promise<SyncProjectSnapshot> {
  const stats = await listProjectFilesRecursive(ws, meta.id, { includeConfig: true });
  const fileStats = stats
    .filter((entry) => entry.kind === 'file')
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const files: Record<string, SyncFilePayload> = {};
  for (const stat of fileStats) {
    const safePath = sanitizeArchiveEntryPath(stat.path);
    if (!safePath) continue;
    const rawBytes = await ws.read(resolveProjectPath(meta.id, safePath));
    const decoded = isProbablyUtf8Text(rawBytes);
    if (decoded !== null) {
      files[safePath] = {
        encoding: 'utf8',
        content: redactSecrets(decoded, extraSecrets),
      };
    } else {
      files[safePath] = {
        encoding: 'base64',
        content: bytesToBase64(rawBytes),
      };
    }
  }

  return {
    version: 1,
    id: meta.id,
    name: redactSecrets(meta.name, extraSecrets),
    lang: normalizeLang(meta.lang),
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    ...(meta.openFile ? { openFile: meta.openFile } : {}),
    files,
  };
}

export async function hashProjectSnapshot(snapshot: SyncProjectSnapshot): Promise<string> {
  const sortedFileEntries = Object.keys(snapshot.files)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((key) => [key, snapshot.files[key]!.encoding, snapshot.files[key]!.content] as const);

  const canonical = JSON.stringify({
    id: snapshot.id,
    name: snapshot.name,
    lang: snapshot.lang,
    openFile: snapshot.openFile ?? null,
    files: sortedFileEntries,
  });

  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const digest = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-256', textEncoder.encode(canonical)),
    );
    return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Deterministic fallback hash if subtle is missing in constrained test contexts.
  let h1 = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    h1 ^= canonical.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, '0');
}

export async function applyRemoteSnapshotToLocal(
  ws: Workspace,
  metaStore: MetaStore,
  snapshot: SyncProjectSnapshot,
): Promise<ProjectMeta> {
  const projectRoot = resolveProjectPath(snapshot.id);
  const incomingFiles = new Map<string, Uint8Array | string>();

  for (const [rawPath, payload] of Object.entries(snapshot.files ?? {})) {
    const safePath = sanitizeArchiveEntryPath(rawPath);
    if (!safePath) continue;
    incomingFiles.set(
      safePath,
      payload.encoding === 'base64' ? base64ToBytes(payload.content) : payload.content,
    );
  }

  if (await ws.exists(projectRoot)) {
    const existingEntries = await listProjectFilesRecursive(ws, snapshot.id, {
      includeConfig: true,
    });
    for (const entry of existingEntries) {
      if (entry.kind === 'file' && !incomingFiles.has(entry.path)) {
        await ws.remove(resolveProjectPath(snapshot.id, entry.path));
      }
    }
  } else {
    await ws.mkdir(projectRoot);
  }

  for (const [safePath, content] of incomingFiles.entries()) {
    await ws.write(resolveProjectPath(snapshot.id, safePath), content);
  }

  const existingMeta = await metaStore.getProject(snapshot.id);
  const fileCount = await countProjectFiles(ws, snapshot.id);
  const openFile =
    snapshot.openFile && incomingFiles.has(snapshot.openFile)
      ? snapshot.openFile
      : existingMeta?.openFile && incomingFiles.has(existingMeta.openFile)
        ? existingMeta.openFile
        : Array.from(incomingFiles.keys()).find((p) => p !== 'project.json');

  const nextMeta: ProjectMeta = {
    id: snapshot.id,
    name: snapshot.name || snapshot.id,
    lang: normalizeLang(snapshot.lang),
    createdAt: snapshot.createdAt || existingMeta?.createdAt || Date.now(),
    updatedAt: snapshot.updatedAt || Date.now(),
    lastOpenedAt: existingMeta?.lastOpenedAt ?? snapshot.updatedAt ?? Date.now(),
    ...(openFile ? { openFile } : {}),
    fileCount,
  };

  await metaStore.putProject(nextMeta);
  return nextMeta;
}

function parseManifest(raw: string): SyncManifest {
  const parsed = JSON.parse(raw) as Partial<SyncManifest>;
  return {
    version: 1,
    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
  };
}

function parseRemoteSnapshot(raw: string, fallbackId: string): SyncProjectSnapshot {
  const parsed = JSON.parse(raw) as Partial<SyncProjectSnapshot>;
  return {
    version: 1,
    id: typeof parsed.id === 'string' && parsed.id ? parsed.id : fallbackId,
    name: typeof parsed.name === 'string' && parsed.name ? parsed.name : fallbackId,
    lang: normalizeLang(typeof parsed.lang === 'string' ? parsed.lang : 'empty'),
    createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    ...(typeof parsed.openFile === 'string' ? { openFile: parsed.openFile } : {}),
    files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {},
  };
}

export interface SyncAllOptions {
  ws: Workspace;
  metaStore: MetaStore;
  config: SyncConfig;
  token: string;
  extraSecrets?: readonly (string | null | undefined)[];
  client?: GitHubSyncClient;
  resolutions?: Record<string, SyncResolution>;
}

export async function syncAllProjects(options: SyncAllOptions): Promise<SyncResult> {
  const { ws, metaStore, config, token, resolutions } = options;
  const owner = config.owner.trim();
  const repo = config.repo.trim();
  const branch = (config.branch || 'main').trim();

  if (!owner || !repo || !branch) {
    throw new SyncError('invalid_config', 'GitHub owner, repository, and branch are required.');
  }

  const client = options.client ?? new GitHubSyncClient();
  const secretsForRedaction = [token, ...(options.extraSecrets ?? [])];

  const manifestFile = await client.getFile(owner, repo, branch, SYNC_MANIFEST_PATH, token);
  const manifestSha = manifestFile?.sha;
  const remoteManifest: SyncManifest = manifestFile
    ? parseManifest(manifestFile.content)
    : { version: 1, updatedAt: 0, projects: {} };

  const localMetas = await metaStore.listProjects();
  const localById = new Map<
    string,
    { meta: ProjectMeta; snapshot: SyncProjectSnapshot; hash: string }
  >();

  for (const meta of localMetas) {
    const snapshot = await buildProjectSnapshot(ws, meta, secretsForRedaction);
    const hash = await hashProjectSnapshot(snapshot);
    localById.set(meta.id, { meta, snapshot, hash });
  }

  const allIds = Array.from(
    new Set([...localById.keys(), ...Object.keys(remoteManifest.projects)]),
  ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const nextManifestProjects: Record<string, SyncManifest['projects'][string]> = {
    ...remoteManifest.projects,
  };
  const nextHashes: Record<string, string> = {};
  const pushed: string[] = [];
  const pulled: string[] = [];
  const unchanged: string[] = [];
  const conflicts: SyncConflict[] = [];

  for (const id of allIds) {
    const local = localById.get(id);
    const remoteEntry = remoteManifest.projects[id];
    const snapshotPath = remoteEntry?.snapshotPath || projectSnapshotPath(id);
    const baseHash = config.lastSyncedHashes?.[id];

    const pushLocalSnapshot = async (existingFileSha?: string): Promise<void> => {
      if (!local) return;
      const serialized = JSON.stringify(local.snapshot, null, 2);
      await client.putFile(
        owner,
        repo,
        branch,
        snapshotPath,
        serialized,
        `sync: update ${local.meta.name} (${id})`,
        token,
        existingFileSha,
      );
      nextManifestProjects[id] = {
        id,
        name: local.snapshot.name,
        lang: local.snapshot.lang,
        updatedAt: local.snapshot.updatedAt,
        contentHash: local.hash,
        fileCount: Object.keys(local.snapshot.files).length,
        snapshotPath,
      };
      nextHashes[id] = local.hash;
      pushed.push(id);
    };

    if (local && !remoteEntry) {
      const existingRemote = await client.getFile(owner, repo, branch, snapshotPath, token);
      await pushLocalSnapshot(existingRemote?.sha);
      continue;
    }

    if (!local && remoteEntry) {
      const remoteFile = await client.getFile(owner, repo, branch, snapshotPath, token);
      if (!remoteFile) continue;
      const remoteSnapshot = parseRemoteSnapshot(remoteFile.content, id);
      const remoteHash = await hashProjectSnapshot(remoteSnapshot);
      await applyRemoteSnapshotToLocal(ws, metaStore, remoteSnapshot);
      nextHashes[id] = remoteHash;
      pulled.push(id);
      continue;
    }

    if (local && remoteEntry) {
      if (local.hash === remoteEntry.contentHash) {
        nextHashes[id] = local.hash;
        unchanged.push(id);
        continue;
      }

      if (baseHash && local.hash === baseHash) {
        const remoteFile = await client.getFile(owner, repo, branch, snapshotPath, token);
        if (!remoteFile) {
          await pushLocalSnapshot();
          continue;
        }
        const remoteSnapshot = parseRemoteSnapshot(remoteFile.content, id);
        const remoteHash = await hashProjectSnapshot(remoteSnapshot);
        await applyRemoteSnapshotToLocal(ws, metaStore, remoteSnapshot);
        nextHashes[id] = remoteHash;
        pulled.push(id);
        continue;
      }

      if (baseHash && remoteEntry.contentHash === baseHash) {
        const remoteFile = await client.getFile(owner, repo, branch, snapshotPath, token);
        await pushLocalSnapshot(remoteFile?.sha);
        continue;
      }

      const remoteFile = await client.getFile(owner, repo, branch, snapshotPath, token);
      if (!remoteFile) {
        await pushLocalSnapshot();
        continue;
      }
      const remoteSnapshot = parseRemoteSnapshot(remoteFile.content, id);
      const remoteHash = await hashProjectSnapshot(remoteSnapshot);

      if (local.hash === remoteHash) {
        nextHashes[id] = local.hash;
        unchanged.push(id);
        continue;
      }

      const choice = resolutions?.[id];
      if (choice === 'keep-local') {
        await pushLocalSnapshot(remoteFile.sha);
        continue;
      }
      if (choice === 'keep-remote') {
        await applyRemoteSnapshotToLocal(ws, metaStore, remoteSnapshot);
        nextHashes[id] = remoteHash;
        pulled.push(id);
        continue;
      }

      if (baseHash) {
        nextHashes[id] = baseHash;
      }
      conflicts.push({
        projectId: id,
        projectName: local.meta.name || remoteSnapshot.name,
        localUpdatedAt: local.meta.updatedAt,
        remoteUpdatedAt: remoteSnapshot.updatedAt,
        localFileCount: Object.keys(local.snapshot.files).length,
        remoteFileCount: Object.keys(remoteSnapshot.files).length,
        recommended:
          local.meta.updatedAt >= remoteSnapshot.updatedAt ? 'keep-local' : 'keep-remote',
        localSnapshot: local.snapshot,
        remoteSnapshot,
        localHash: local.hash,
        remoteHash,
        remoteFileSha: remoteFile.sha,
      });
    }
  }

  const now = Date.now();
  const shouldWriteManifest =
    pushed.length > 0 || (!manifestFile && Object.keys(nextManifestProjects).length > 0);

  if (shouldWriteManifest) {
    const updatedManifest: SyncManifest = {
      version: 1,
      updatedAt: now,
      projects: nextManifestProjects,
    };
    await client.putFile(
      owner,
      repo,
      branch,
      SYNC_MANIFEST_PATH,
      JSON.stringify(updatedManifest, null, 2),
      'sync: update pocket-ide manifest',
      token,
      manifestSha,
    );
  }

  return {
    pushed,
    pulled,
    unchanged,
    conflicts,
    lastSyncedAt: now,
    nextHashes,
  };
}
