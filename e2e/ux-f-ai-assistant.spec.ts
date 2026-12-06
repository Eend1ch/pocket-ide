import { expect, persistentNoSwTest as test } from './fixtures';

test.describe('UX Round 1 Section F — BYOK AI Assistant, Encrypted Key Vault & Strict CSP', () => {
  test('enforces strict CSP, encrypts BYOK keys in IndexedDB only, previews context before sending, streams diffs with manual approval, and wipes key cleanly', async ({
    persistentPage: page,
  }) => {
    const fakeAnthropicKey = 'sk-ant-api03-e2e-test-key-998877';

    await page.goto('/');
    await expect(page.locator('.app-root')).toHaveAttribute('data-ready', 'true', {
      timeout: 15_000,
    });

    // 1. Verify strict CSP meta policy (no third-party scripts, no unsafe-eval on main document)
    const cspMeta = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    const scriptSrc = cspMeta?.match(/script-src\s+([^;]+)/)?.[1] ?? '';
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    const inlineBlocked = await page.evaluate(() => {
      (window as unknown as Record<string, unknown>).__cspInlineExecuted = false;
      const script = document.createElement('script');
      script.textContent = 'window.__cspInlineExecuted = true;';
      document.head.appendChild(script);
      return !(window as unknown as Record<string, unknown>).__cspInlineExecuted;
    });
    expect(inlineBlocked).toBe(true);

    // 2. Configure API key with optional passphrase in Settings -> AI
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-ai').click();
    await expect(page.getByTestId('ai-privacy-notice')).toBeVisible();

    await page.getByTestId('ai-provider-anthropic').click();
    await page.getByTestId('ai-key-input').fill(fakeAnthropicKey);
    await page.getByTestId('ai-passphrase-toggle').check();
    await page.getByTestId('ai-passphrase-input').fill('vault-secret-pass');
    await page.getByTestId('ai-save-key-btn').click();

    await expect(page.getByTestId('ai-key-status')).toContainText('PBKDF2');
    await expect(page.getByTestId('ai-settings-notice')).toBeVisible();

    // Ensure key never appears anywhere in localStorage or pocket-ide-meta IDB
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
    }, fakeAnthropicKey);
    expect(leakAudit.hasInLs).toBe(false);
    expect(leakAudit.hasInMetaIdb).toBe(false);

    await page.getByTestId('settings-sheet-close').click();

    // 3. Reload page -> passphrase-protected key starts locked and prompts for unlock
    await page.reload();
    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('project-name-input').fill('AiAssistDemo');
    await page.getByTestId('template-python').click();
    await page.getByTestId('create-project-submit').click();

    await expect(page.getByTestId('project-workspace')).toBeVisible();
    await page.getByTestId('tab-ai').click();
    await expect(page.getByTestId('ai-locked-state')).toBeVisible();

    await page.getByTestId('ai-panel-unlock-input').fill('vault-secret-pass');
    await page.getByTestId('ai-panel-unlock-btn').click();

    // 4. Verify pre-send context preview shows file info & contents BEFORE sending
    await expect(page.getByTestId('ai-context-preview')).toBeVisible();
    await expect(page.getByTestId('ai-context-preview')).toContainText('main.py');
    await page.getByTestId('ai-inspect-context-btn').click();
    await expect(page.getByTestId('ai-context-content')).toContainText('def factorial');

    // 5. Mock direct Anthropic SSE endpoint -> verify error mapping (401 -> invalid key) and streaming diff
    let mode: '401' | '429' | 'success' = '401';
    const capturedHeaders: Array<Record<string, string>> = [];

    const corsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': '*',
      'cross-origin-resource-policy': 'cross-origin',
    };

    await page.route('https://api.anthropic.com/v1/messages', async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({
          status: 204,
          headers: corsHeaders,
        });
        return;
      }
      const reqHeaders = route.request().headers();
      capturedHeaders.push(reqHeaders);

      if (mode === '401') {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          headers: corsHeaders,
          body: '{"error":{"message":"bad key"}}',
        });
        return;
      }
      if (mode === '429') {
        await route.fulfill({
          status: 429,
          contentType: 'application/json',
          headers: corsHeaders,
          body: '{"error":{"message":"slow down"}}',
        });
        return;
      }

      const sseBody = [
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":42}}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Simplified main.py:\\n```proposed-edit\\ndef greet():\\n    return \\"ok\\"\\n```"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":19}}\n\n',
      ].join('');

      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        headers: corsHeaders,
        body: sseBody,
      });
    });

    await page.getByTestId('ai-action-explain').click();
    await expect(page.getByTestId('ai-error-banner')).toBeVisible();
    expect(capturedHeaders[0]?.['x-api-key']).toBe(fakeAnthropicKey);

    mode = '429';
    await page.getByTestId('ai-action-fix').click();
    await expect(page.getByTestId('ai-error-banner')).toContainText(/rate limit/i);

    // Success stream with proposed diff
    mode = 'success';
    await page.getByTestId('ai-prompt-input').fill('Simplify main.py');
    await page.getByTestId('ai-send-btn').click();

    await expect(page.getByTestId('ai-diff-preview')).toBeVisible();
    await expect(page.getByTestId('ai-usage-badge')).toContainText('42');
    await expect(page.getByTestId('ai-usage-badge')).toContainText('61');

    // Before approving diff: buffer not changed & no auto-run occurred
    await page.getByTestId('tab-code').click();
    await expect(page.locator('.cm-content')).toContainText('def factorial');
    await page.getByTestId('tab-output').click();
    await expect(page.getByTestId('console-output')).not.toContainText('ok');

    // Approve diff -> editor updates cleanly and code is NOT auto-run
    await page.getByTestId('tab-ai').click();
    await page.getByTestId('ai-apply-diff-btn').click();
    await expect(page.getByTestId('ai-applied-banner')).toBeVisible();
    await page.getByTestId('tab-code').click();
    await expect(page.locator('.cm-content')).toContainText('def greet():');
    await page.getByTestId('tab-output').click();
    await expect(page.getByTestId('console-output')).not.toContainText('ok');

    // 6. One-tap Delete Key removes key completely
    await page.getByTestId('back-home-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-ai').click();
    await page.getByTestId('ai-delete-key-btn').click();
    await expect(page.getByTestId('ai-settings-notice')).toBeVisible();
    await expect(page.getByTestId('ai-key-status')).toContainText(/no api key/i);
  });
});
