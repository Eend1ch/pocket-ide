import { describe, expect, it } from 'vitest';
import { MetaStore } from '../meta/store';
import type { ProjectMeta, SyncConfig } from '../meta/types';
import { MemoryWorkspace } from '../workspace/memory';
import {
  GitHubSyncClient,
  base64ToUtf8,
  utf8ToBase64,
} from './github-api';
import {
  applyRemoteSnapshotToLocal,
  buildProjectSnapshot,
  hashProjectSnapshot,
  syncAllProjects,
} from './sync-engine';
import { SyncError, type SyncManifest, type SyncProjectSnapshot } from './types';

function createMockGitHubFetch(options?: {
  owner?: string;
  repo?: string;
  branch?: string;
  expectedToken?: string;
  isPrivate?: boolean;
}) {
  const owner = options?.owner ?? 'octocat';
  const repo = options?.repo ?? 'pocket-backup';
  const branch = options?.branch ?? 'main';
  const expectedToken = options?.expectedToken ?? 'github_pat_valid_token_999';
  const isPrivate = options?.isPrivate ?? true;

  const files = new Map<string, { content: string; sha: string }>();
  let shaCounter = 1;

  const nextSha = () => `sha-${shaCounter++}`;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const auth = headers.get('Authorization');

    if (auth !== `Bearer ${expectedToken}`) {
      return new Response(JSON.stringify({ message: 'Bad credentials' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const repoPrefix = `/repos/${owner}/${repo}`;
    if (url.pathname === repoPrefix && method === 'GET') {
      return new Response(
        JSON.stringify({
          full_name: `${owner}/${repo}`,
          private: isPrivate,
          default_branch: branch,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    const contentsPrefix = `${repoPrefix}/contents/`;
    if (url.pathname.startsWith(contentsPrefix)) {
      const filePath = decodeURIComponent(url.pathname.slice(contentsPrefix.length));

      if (method === 'GET') {
        const entry = files.get(filePath);
        if (!entry) {
          return new Response(JSON.stringify({ message: 'Not Found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            sha: entry.sha,
            encoding: 'base64',
            content: `${utf8ToBase64(entry.content)}\n`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          content: string;
          sha?: string;
        };
        const existing = files.get(filePath);
        if (existing && body.sha !== existing.sha) {
          return new Response(JSON.stringify({ message: 'SHA mismatch conflict' }), {
            status: 409,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const sha = nextSha();
        files.set(filePath, {
          content: base64ToUtf8(body.content),
          sha,
        });
        return new Response(
          JSON.stringify({ content: { sha } }),
          { status: existing ? 200 : 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    return new Response(JSON.stringify({ message: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  return {
    fetchImpl,
    files,
    setRemoteFile(path: string, content: string) {
      files.set(path, { content, sha: nextSha() });
    },
  };
}

async function seedProject(
  ws: MemoryWorkspace,
  metaStore: MetaStore,
  meta: ProjectMeta,
  fileMap: Record<string, string>,
): Promise<void> {
  await ws.mkdir(`projects/${meta.id}`);
  for (const [relPath, text] of Object.entries(fileMap)) {
    await ws.write(`projects/${meta.id}/${relPath}`, text);
  }
  await metaStore.putProject(meta);
}

describe('GitHub sync engine & client', () => {
  const token = 'github_pat_valid_token_999';
  const baseConfig: SyncConfig = {
    owner: 'octocat',
    repo: 'pocket-backup',
    branch: 'main',
  };

  it('encodes/decodes UTF-8 base64 safely and hashes deterministically', async () => {
    const text = 'Привет 👋 Привіт UTF-8!';
    const b64 = utf8ToBase64(text);
    expect(base64ToUtf8(`${b64.slice(0, 8)}\n${b64.slice(8)}`)).toBe(text);

    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    const meta1: ProjectMeta = {
      id: 'proj-a',
      name: 'Demo',
      lang: 'python',
      createdAt: 100,
      updatedAt: 200,
      lastOpenedAt: 200,
      openFile: 'main.py',
    };
    await seedProject(ws, metaStore, meta1, {
      'main.py': 'print("hi")\n',
    });

    const snap1 = await buildProjectSnapshot(ws, meta1);
    const snap2 = await buildProjectSnapshot(ws, { ...meta1, updatedAt: 99999 });
    expect(await hashProjectSnapshot(snap1)).toBe(await hashProjectSnapshot(snap2));

    await ws.write('projects/proj-a/main.py', 'print("changed")\n');
    const snap3 = await buildProjectSnapshot(ws, meta1);
    expect(await hashProjectSnapshot(snap3)).not.toBe(await hashProjectSnapshot(snap1));
  });

  it('pushes local projects and pulls remote-only projects on sync', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    await seedProject(
      ws,
      metaStore,
      {
        id: 'local-1',
        name: 'LocalApp',
        lang: 'python',
        createdAt: 1000,
        updatedAt: 2000,
        lastOpenedAt: 2000,
        openFile: 'main.py',
      },
      { 'main.py': 'x = 1\n' },
    );

    const mock = createMockGitHubFetch();
    const client = new GitHubSyncClient(mock.fetchImpl);

    const first = await syncAllProjects({
      ws,
      metaStore,
      config: baseConfig,
      token,
      client,
    });
    expect(first.pushed).toEqual(['local-1']);
    expect(first.conflicts).toEqual([]);
    expect(mock.files.has('pocket-ide-sync/manifest.json')).toBe(true);
    expect(mock.files.has('pocket-ide-sync/projects/local-1.json')).toBe(true);

    // Seed remote-only project into mock repo
    const remoteSnap: SyncProjectSnapshot = {
      version: 1,
      id: 'remote-2',
      name: 'RemoteApp',
      lang: 'cpp',
      createdAt: 3000,
      updatedAt: 3500,
      openFile: 'main.cpp',
      files: {
        'main.cpp': { encoding: 'utf8', content: 'int main() { return 0; }\n' },
      },
    };
    const remoteHash = await hashProjectSnapshot(remoteSnap);
    const manifest = JSON.parse(
      mock.files.get('pocket-ide-sync/manifest.json')!.content,
    ) as SyncManifest;
    manifest.projects['remote-2'] = {
      id: 'remote-2',
      name: 'RemoteApp',
      lang: 'cpp',
      updatedAt: 3500,
      contentHash: remoteHash,
      fileCount: 1,
      snapshotPath: 'pocket-ide-sync/projects/remote-2.json',
    };
    mock.setRemoteFile('pocket-ide-sync/manifest.json', JSON.stringify(manifest));
    mock.setRemoteFile(
      'pocket-ide-sync/projects/remote-2.json',
      JSON.stringify(remoteSnap),
    );

    const second = await syncAllProjects({
      ws,
      metaStore,
      config: { ...baseConfig, lastSyncedHashes: first.nextHashes },
      token,
      client,
    });

    expect(second.pulled).toEqual(['remote-2']);
    expect(second.unchanged).toEqual(['local-1']);
    expect(await ws.readText('projects/remote-2/main.cpp')).toBe(
      'int main() { return 0; }\n',
    );
    const pulledMeta = await metaStore.getProject('remote-2');
    expect(pulledMeta?.name).toBe('RemoteApp');
  });

  it('detects conflicts with LWW recommendations and honors keep-local / keep-remote choices', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    const meta: ProjectMeta = {
      id: 'shared-1',
      name: 'SharedApp',
      lang: 'python',
      createdAt: 1000,
      updatedAt: 2000,
      lastOpenedAt: 2000,
      openFile: 'main.py',
    };
    await seedProject(ws, metaStore, meta, { 'main.py': 'print("v1")\n', 'old.py': 'pass\n' });

    const mock = createMockGitHubFetch();
    const client = new GitHubSyncClient(mock.fetchImpl);

    const initial = await syncAllProjects({
      ws,
      metaStore,
      config: baseConfig,
      token,
      client,
    });

    // Diverge locally AND remotely (with remote newer than local)
    await ws.write('projects/shared-1/main.py', 'print("local-edit")\n');
    await metaStore.putProject({ ...meta, updatedAt: 5000 });

    const remoteEdited: SyncProjectSnapshot = {
      version: 1,
      id: 'shared-1',
      name: 'SharedApp',
      lang: 'python',
      createdAt: 1000,
      updatedAt: 9000,
      openFile: 'main.py',
      files: {
        'main.py': { encoding: 'utf8', content: 'print("remote-edit")\n' },
      },
    };
    const remoteHash = await hashProjectSnapshot(remoteEdited);
    const manifest = JSON.parse(
      mock.files.get('pocket-ide-sync/manifest.json')!.content,
    ) as SyncManifest;
    manifest.projects['shared-1']!.contentHash = remoteHash;
    manifest.projects['shared-1']!.updatedAt = 9000;
    mock.setRemoteFile('pocket-ide-sync/manifest.json', JSON.stringify(manifest));
    mock.setRemoteFile(
      'pocket-ide-sync/projects/shared-1.json',
      JSON.stringify(remoteEdited),
    );

    const diverged = await syncAllProjects({
      ws,
      metaStore,
      config: { ...baseConfig, lastSyncedHashes: initial.nextHashes },
      token,
      client,
    });

    expect(diverged.conflicts).toHaveLength(1);
    expect(diverged.conflicts[0]?.recommended).toBe('keep-remote');
    // Neither side overwritten until user chooses
    expect(await ws.readText('projects/shared-1/main.py')).toBe('print("local-edit")\n');

    const resolvedRemote = await syncAllProjects({
      ws,
      metaStore,
      config: { ...baseConfig, lastSyncedHashes: diverged.nextHashes },
      token,
      client,
      resolutions: { 'shared-1': 'keep-remote' },
    });
    expect(resolvedRemote.pulled).toEqual(['shared-1']);
    expect(resolvedRemote.conflicts).toEqual([]);
    expect(await ws.readText('projects/shared-1/main.py')).toBe('print("remote-edit")\n');
    // Stale local file removed on remote overwrite
    expect(await ws.exists('projects/shared-1/old.py')).toBe(false);

    // Now test keep-local resolution when another divergence happens
    await ws.write('projects/shared-1/main.py', 'print("local-winner")\n');
    await metaStore.putProject({ ...meta, updatedAt: 12000 });
    const remoteEdited2: SyncProjectSnapshot = {
      ...remoteEdited,
      updatedAt: 11000,
      files: { 'main.py': { encoding: 'utf8', content: 'print("remote-loser")\n' } },
    };
    manifest.projects['shared-1']!.contentHash = await hashProjectSnapshot(remoteEdited2);
    mock.setRemoteFile('pocket-ide-sync/manifest.json', JSON.stringify(manifest));
    mock.setRemoteFile(
      'pocket-ide-sync/projects/shared-1.json',
      JSON.stringify(remoteEdited2),
    );

    const resolvedLocal = await syncAllProjects({
      ws,
      metaStore,
      config: { ...baseConfig, lastSyncedHashes: resolvedRemote.nextHashes },
      token,
      client,
      resolutions: { 'shared-1': 'keep-local' },
    });
    expect(resolvedLocal.pushed).toEqual(['shared-1']);
    const uploaded = JSON.parse(
      mock.files.get('pocket-ide-sync/projects/shared-1.json')!.content,
    ) as SyncProjectSnapshot;
    expect(uploaded.files['main.py']?.content).toBe('print("local-winner")\n');
  });

  it('redacts secrets from snapshots, blocks path traversal, and maps HTTP auth errors', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const metaStore = new MetaStore({ forceMemory: true });
    await metaStore.open();

    const meta: ProjectMeta = {
      id: 'sec-1',
      name: 'SecDemo',
      lang: 'python',
      createdAt: 1,
      updatedAt: 2,
      lastOpenedAt: 2,
    };
    await seedProject(ws, metaStore, meta, {
      'notes.txt': `PAT=${token} AI=sk-ant-secret1234567890\n`,
    });

    const snap = await buildProjectSnapshot(ws, meta, [token]);
    expect(snap.files['notes.txt']?.content).not.toContain(token);
    expect(snap.files['notes.txt']?.content).not.toContain('sk-ant-');
    expect(snap.files['notes.txt']?.content).toContain('[REDACTED]');

    await applyRemoteSnapshotToLocal(ws, metaStore, {
      version: 1,
      id: 'safe-1',
      name: 'Safe',
      lang: 'python',
      createdAt: 1,
      updatedAt: 2,
      files: {
        '../evil.txt': { encoding: 'utf8', content: 'bad' },
        'ok.py': { encoding: 'utf8', content: 'x = 1' },
      },
    });
    expect(await ws.exists('projects/evil.txt')).toBe(false);
    expect(await ws.exists('projects/safe-1/ok.py')).toBe(true);

    const mock = createMockGitHubFetch();
    const client = new GitHubSyncClient(mock.fetchImpl);
    await expect(
      client.verifyRepo('octocat', 'pocket-backup', 'github_pat_wrong'),
    ).rejects.toMatchObject({ name: 'SyncError', code: 'invalid_token' });
  });
});
