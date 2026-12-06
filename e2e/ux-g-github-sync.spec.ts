import { createHash } from 'node:crypto';
import { expect, persistentNoSwTest as test, replaceCodeEditorContent } from './fixtures';

interface MockRemoteFile {
  content: string;
  sha: string;
}

function utf8ToB64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function b64ToUtf8(b64: string): string {
  return Buffer.from(b64.replace(/\s+/g, ''), 'base64').toString('utf8');
}

function computeSnapshotHash(snap: {
  id: string;
  name: string;
  lang: string;
  openFile?: string;
  files: Record<string, { encoding: string; content: string }>;
}): string {
  const sortedEntries = Object.keys(snap.files)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((key) => [key, snap.files[key]!.encoding, snap.files[key]!.content] as const);

  const canonical = JSON.stringify({
    id: snap.id,
    name: snap.name,
    lang: snap.lang,
    openFile: snap.openFile ?? null,
    files: sortedEntries,
  });

  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

test.describe('UX Round 1 Section G — Optional GitHub Fine-Grained PAT Sync (No Backend)', () => {
  test('remains usable without an account, encrypts PAT in IndexedDB only, pushes/pulls repos, handles conflicts with Keep Mine / Keep Remote, and deletes token cleanly', async ({
    persistentPage: page,
  }) => {
    const owner = 'octocat';
    const repo = 'pocket-ide-private';
    const branch = 'main';
    const fakePat = 'github_pat_e2e_sync_token_998877';

    const remoteFiles = new Map<string, MockRemoteFile>();
    let shaSeq = 1;
    const nextSha = () => `mock-sha-${shaSeq++}`;
    const capturedAuthHeaders: string[] = [];

    const corsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
      'access-control-allow-headers': '*',
      'cross-origin-resource-policy': 'cross-origin',
    };

    await page.route('https://api.github.com/**', async (route) => {
      const req = route.request();
      const method = req.method().toUpperCase();
      if (method === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      const headers = req.headers();
      const auth = headers['authorization'] ?? '';
      capturedAuthHeaders.push(auth);
      if (auth !== `Bearer ${fakePat}`) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({ message: 'Bad credentials' }),
        });
        return;
      }

      const url = new URL(req.url());
      const repoPath = `/repos/${owner}/${repo}`;
      if (url.pathname === repoPath && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({
            full_name: `${owner}/${repo}`,
            private: true,
            default_branch: branch,
          }),
        });
        return;
      }

      const contentsPrefix = `${repoPath}/contents/`;
      if (url.pathname.startsWith(contentsPrefix)) {
        const filePath = decodeURIComponent(url.pathname.slice(contentsPrefix.length));

        if (method === 'GET') {
          const entry = remoteFiles.get(filePath);
          if (!entry) {
            await route.fulfill({
              status: 404,
              contentType: 'application/json',
              headers: corsHeaders,
              body: JSON.stringify({ message: 'Not Found' }),
            });
            return;
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: corsHeaders,
            body: JSON.stringify({
              sha: entry.sha,
              encoding: 'base64',
              content: utf8ToB64(entry.content),
            }),
          });
          return;
        }

        if (method === 'PUT') {
          const body = JSON.parse(req.postData() ?? '{}') as {
            content: string;
            sha?: string;
          };
          const existing = remoteFiles.get(filePath);
          if (existing && body.sha !== existing.sha) {
            await route.fulfill({
              status: 409,
              contentType: 'application/json',
              headers: corsHeaders,
              body: JSON.stringify({ message: 'SHA mismatch' }),
            });
            return;
          }
          const sha = nextSha();
          remoteFiles.set(filePath, {
            content: b64ToUtf8(body.content),
            sha,
          });
          await route.fulfill({
            status: existing ? 200 : 201,
            contentType: 'application/json',
            headers: corsHeaders,
            body: JSON.stringify({ content: { sha } }),
          });
          return;
        }
      }

      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({ message: 'Not Found' }),
      });
    });

    // 1. Verify full local usability with zero account or sync configured
    await page.goto('/');
    await expect(page.locator('.app-root')).toHaveAttribute('data-ready', 'true', {
      timeout: 15_000,
    });

    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('project-name-input').fill('SyncLocalDemo');
    await page.getByTestId('template-python').click();
    await page.getByTestId('create-project-submit').click();

    await expect(page.getByTestId('project-workspace')).toBeVisible();
    await replaceCodeEditorContent(page, 'print("initial-local")\n');
    await expect(page.locator('.cm-content')).toContainText('initial-local');
    await page.waitForTimeout(250);
    await page.getByTestId('back-home-btn').click();
    await expect(page.locator('button.project-card-main', { hasText: 'SyncLocalDemo' })).toBeVisible();

    // 2. Open Settings -> Sync: confirm Optional Sync labeling and PAT permission docs
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-sync').click();

    await expect(page.getByTestId('sync-optional-badge')).toBeVisible();
    await expect(page.getByTestId('sync-optional-notice')).toBeVisible();
    await expect(page.getByTestId('sync-permissions-guide')).toContainText('Contents');
    await expect(page.getByTestId('sync-permissions-guide')).toContainText('Read and write');

    // 3. Configure repo + PAT with optional passphrase -> verify IndexedDB-only secret storage
    await page.getByTestId('sync-owner-input').fill(owner);
    await page.getByTestId('sync-repo-input').fill(repo);
    await page.getByTestId('sync-branch-input').fill(branch);
    await page.getByTestId('sync-token-input').fill(fakePat);
    await page.getByTestId('sync-passphrase-toggle').check();
    await page.getByTestId('sync-passphrase-input').fill('sync-vault-pass');
    await page.getByTestId('sync-save-btn').click();

    await expect(page.getByTestId('sync-token-status')).toContainText('PBKDF2');
    await expect(page.getByTestId('sync-result-banner')).toBeVisible();

    const leakAudit = await page.evaluate(async (secret) => {
      const lsDump = JSON.stringify(window.localStorage);
      const hasInLs = lsDump.includes(secret);

      const metaDump = await new Promise<string>((resolve) => {
        const req = indexedDB.open('pocket-ide-meta');
        req.onsuccess = () => {
          const db = req.result;
          const stores = Array.from(db.objectStoreNames);
          if (stores.length === 0) {
            resolve('');
            return;
          }
          const tx = db.transaction(stores, 'readonly');
          const chunks: unknown[] = [];
          for (const s of stores) {
            const g = tx.objectStore(s).getAll();
            g.onsuccess = () => chunks.push(g.result);
          }
          tx.oncomplete = () => resolve(JSON.stringify(chunks));
        };
        req.onerror = () => resolve('');
      });

      return { hasInLs, hasInMetaIdb: metaDump.includes(secret) };
    }, fakePat);
    expect(leakAudit.hasInLs).toBe(false);
    expect(leakAudit.hasInMetaIdb).toBe(false);

    // 4. Test connection and push local project to mocked GitHub private repo
    await page.getByTestId('sync-test-btn').click();
    await expect(page.getByTestId('sync-result-banner')).toContainText(`${owner}/${repo}`);
    expect(capturedAuthHeaders.some((h) => h === `Bearer ${fakePat}`)).toBe(true);

    await page.getByTestId('sync-now-btn').click();
    await expect(page.getByTestId('sync-result-banner')).toContainText(/1 pushed/i);
    expect(remoteFiles.has('pocket-ide-sync/manifest.json')).toBe(true);

    const manifestAfterPush = JSON.parse(
      remoteFiles.get('pocket-ide-sync/manifest.json')!.content,
    ) as {
      version: 1;
      updatedAt: number;
      projects: Record<
        string,
        {
          id: string;
          name: string;
          lang: string;
          updatedAt: number;
          contentHash: string;
          fileCount: number;
          snapshotPath: string;
        }
      >;
    };
    const localProjectId = Object.keys(manifestAfterPush.projects)[0]!;
    expect(localProjectId).toBeTruthy();

    // 5. Seed a remote-only project -> Sync Now -> verify pulled to HomeView
    const remoteStarterSnap = {
      version: 1 as const,
      id: 'remote-starter-01',
      name: 'RemoteStarter',
      lang: 'python' as const,
      createdAt: Date.now() - 2000,
      updatedAt: Date.now() - 1000,
      openFile: 'main.py',
      files: {
        'project.json': {
          encoding: 'utf8' as const,
          content: JSON.stringify({
            name: 'RemoteStarter',
            lang: 'python',
            entry: 'main.py',
          }),
        },
        'main.py': {
          encoding: 'utf8' as const,
          content: 'print("from-remote")\n',
        },
      },
    };
    manifestAfterPush.projects['remote-starter-01'] = {
      id: 'remote-starter-01',
      name: 'RemoteStarter',
      lang: 'python',
      updatedAt: remoteStarterSnap.updatedAt,
      contentHash: computeSnapshotHash(remoteStarterSnap),
      fileCount: 2,
      snapshotPath: 'pocket-ide-sync/projects/remote-starter-01.json',
    };
    remoteFiles.set('pocket-ide-sync/manifest.json', {
      content: JSON.stringify(manifestAfterPush),
      sha: nextSha(),
    });
    remoteFiles.set('pocket-ide-sync/projects/remote-starter-01.json', {
      content: JSON.stringify(remoteStarterSnap),
      sha: nextSha(),
    });

    await page.getByTestId('sync-now-btn').click();
    await expect(page.getByTestId('sync-result-banner')).toContainText(/1 pulled/i);

    await page.getByTestId('settings-sheet-close').click();
    await expect(page.locator('button.project-card-main', { hasText: 'RemoteStarter' })).toBeVisible();

    // 6. Create true conflict: edit SyncLocalDemo locally AND remotely (remote newer) -> choose Keep Remote
    await page.locator('button.project-card-main', { hasText: 'SyncLocalDemo' }).click();
    await expect(page.getByTestId('project-workspace')).toBeVisible();
    await replaceCodeEditorContent(page, 'print("local-change")\n');
    await page.waitForTimeout(250);
    await page.getByTestId('back-home-btn').click();

    const existingRemoteLocalDemo = JSON.parse(
      remoteFiles.get(`pocket-ide-sync/projects/${localProjectId}.json`)!.content,
    ) as typeof remoteStarterSnap;
    const newerTimestamp = Date.now() + 60_000;
    const conflictedRemoteSnap = {
      ...existingRemoteLocalDemo,
      updatedAt: newerTimestamp,
      files: {
        ...existingRemoteLocalDemo.files,
        'main.py': {
          encoding: 'utf8' as const,
          content: 'print("remote-winner")\n',
        },
      },
    };
    const latestManifest = JSON.parse(
      remoteFiles.get('pocket-ide-sync/manifest.json')!.content,
    ) as typeof manifestAfterPush;
    latestManifest.projects[localProjectId]!.contentHash =
      computeSnapshotHash(conflictedRemoteSnap);
    latestManifest.projects[localProjectId]!.updatedAt = newerTimestamp;

    remoteFiles.set('pocket-ide-sync/manifest.json', {
      content: JSON.stringify(latestManifest),
      sha: nextSha(),
    });
    remoteFiles.set(`pocket-ide-sync/projects/${localProjectId}.json`, {
      content: JSON.stringify(conflictedRemoteSnap),
      sha: nextSha(),
    });

    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-sync').click();
    await page.getByTestId('sync-now-btn').click();

    await expect(page.getByTestId('sync-conflict-modal')).toBeVisible();
    await expect(page.getByTestId(`sync-conflict-lww-${localProjectId}`)).toContainText(
      'Keep Remote',
    );
    await expect(
      page.getByTestId(`sync-conflict-keep-local-${localProjectId}`),
    ).toBeVisible();
    await page.getByTestId(`sync-conflict-keep-remote-${localProjectId}`).click();
    await page.getByTestId('sync-conflict-apply-btn').click();

    await expect(page.getByTestId('sync-conflict-modal')).toHaveCount(0);
    await expect(page.getByTestId('sync-result-banner')).toContainText(/1 pulled/i);

    await page.getByTestId('settings-sheet-close').click();
    await page.locator('button.project-card-main', { hasText: 'SyncLocalDemo' }).click();
    await expect(page.locator('.cm-content')).toContainText('remote-winner');
    await page.getByTestId('back-home-btn').click();

    // 7. Reload -> locked token requires passphrase -> unlock -> one-tap Delete Token keeps local projects intact
    await page.reload();
    await expect(page.locator('.app-root')).toHaveAttribute('data-ready', 'true', {
      timeout: 15_000,
    });
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-sync').click();

    await expect(page.getByTestId('sync-unlock-box')).toBeVisible();
    await page.getByTestId('sync-unlock-input').fill('sync-vault-pass');
    await page.getByTestId('sync-unlock-btn').click();
    await expect(page.getByTestId('sync-token-status')).toContainText('Ready');

    await page.getByTestId('sync-delete-token-btn').click();
    await expect(page.getByTestId('sync-token-status')).toContainText('not configured');
    await page.getByTestId('settings-sheet-close').click();
    await expect(page.locator('button.project-card-main', { hasText: 'SyncLocalDemo' })).toBeVisible();
    await expect(page.locator('button.project-card-main', { hasText: 'RemoteStarter' })).toBeVisible();
  });
});
