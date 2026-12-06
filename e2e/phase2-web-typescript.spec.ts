import {
  acceptEngineConsentIfVisible,
  expect,
  persistentTest,
  replaceCodeEditorContent,
} from './fixtures';

persistentTest.describe('Phase 2: Web Live Preview & TypeScript (esbuild-wasm)', () => {
  persistentTest(
    'serves HTML/CSS/JS/image via SW preview, forwards console.log, and live-reloads on edit',
    async ({ persistentPage: page }) => {
      await page.goto('/');
      await expect(page.locator('.app-root')).toHaveAttribute(
        'data-coi-isolated',
        'true',
        { timeout: 15_000 },
      );
      await expect(page.locator('.app-root')).toHaveAttribute(
        'data-ready',
        'true',
        { timeout: 15_000 },
      );

      // Create Website starter project.
      await page.getByTestId('new-project-btn').click();
      await page.getByTestId('project-name-input').fill('My Web Site');
      await page.getByTestId('template-web').click();
      await page.getByTestId('create-project-submit').click();

      await expect(page.getByTestId('project-workspace')).toBeVisible();
      await expect(page.getByTestId('active-file-label')).toHaveText(
        'index.html',
      );

      // Run switches automatically to Preview tab and loads iframe via SW.
      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('tab-panel-preview')).toBeVisible();

      const frame = page.frameLocator('[data-testid="preview-iframe"]');
      await expect(frame.locator('h1')).toHaveText('Hello from PocketIDE', {
        timeout: 15_000,
      });

      // Verify CSS styling and logo.svg image loaded cleanly inside iframe.
      const mediaCheck = await frame.locator('img.logo').evaluate((img) => {
        const image = img as HTMLImageElement;
        const card = document.querySelector('.card');
        const cardStyle = card ? getComputedStyle(card) : null;
        return {
          complete: image.complete,
          naturalWidth: image.naturalWidth,
          borderRadius: cardStyle?.borderRadius ?? '',
        };
      });
      expect(mediaCheck.complete).toBe(true);
      expect(mediaCheck.naturalWidth).toBeGreaterThan(0);
      expect(mediaCheck.borderRadius).toBe('18px');

      // Click interactive button in iframe and check console forwarding in Output tab.
      await frame.locator('#increment-btn').click();
      await expect(frame.locator('#count')).toHaveText('1');

      await page.getByTestId('tab-output').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'Web preview initialized.',
      );
      await expect(page.getByTestId('console-output')).toContainText(
        'Counter updated: 1',
      );

      // Edit index.html in Code tab and verify debounced live reload updates iframe.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        '<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><main class="card"><h1>Live Reload Works</h1><img class="logo" src="./logo.svg" width="48" height="48" /></main><script>console.log("reloaded-ok");</script></body></html>',
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('tab-preview').click();
      await expect(frame.locator('h1')).toHaveText('Live Reload Works', {
        timeout: 15_000,
      });
      await page.getByTestId('tab-output').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'reloaded-ok',
      );
    },
  );

  persistentTest(
    'runs multi-file TypeScript with esbuild-wasm, jumps on compile error, and stops infinite loops',
    async ({ persistentPage: page }) => {
      await page.goto('/');
      await expect(page.locator('.app-root')).toHaveAttribute(
        'data-coi-isolated',
        'true',
        { timeout: 15_000 },
      );
      await expect(page.locator('.app-root')).toHaveAttribute(
        'data-ready',
        'true',
        { timeout: 15_000 },
      );

      // Create TypeScript starter project (src/main.ts + src/greeter.ts).
      await page.getByTestId('new-project-btn').click();
      await page.getByTestId('project-name-input').fill('TS Runner Demo');
      await page.getByTestId('template-typescript').click();
      await page.getByTestId('create-project-submit').click();

      await expect(page.getByTestId('active-file-label')).toHaveText(
        'src/main.ts',
      );

      // 1. Hello World + multi-file import execution.
      await page.getByTestId('run-btn').click();
      await acceptEngineConsentIfVisible(page);
      await expect(page.getByTestId('tab-panel-output')).toBeVisible();
      await expect(page.getByTestId('console-output')).toContainText(
        'Hello from TypeScript inside PocketIDE!',
        { timeout: 25_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText(
        'Sum of squares: 55',
      );
      await expect(page.getByTestId('console-output')).toContainText(
        'Exited with code 0',
      );

      // 2. Syntax error diagnostic link navigates editor cursor to error line.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        'const ok = 1;\nconst alsoOk = 2;\nconst broken: number = ;\n',
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      const diagLink = page.getByTestId('console-diag-link').first();
      await expect(diagLink).toBeVisible({ timeout: 15_000 });
      await expect(diagLink).toContainText('src/main.ts:3');

      await diagLink.click();
      await expect(page.locator('.cm-content')).toBeVisible();
      await expect(page.locator('.cm-activeLine')).toContainText(
        'const broken: number = ;',
      );

      // 3. Stdin readLine test via Console interactive input.
      await replaceCodeEditorContent(
        page,
        "declare function readLine(): string | null;\nconst name = readLine();\nconsole.log('TS-GREET:', name);\n",
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('stdin-waiting-hint')).toBeVisible({
        timeout: 15_000,
      });
      await page.getByTestId('stdin-input').fill('Ada');
      await page.getByTestId('stdin-send-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'TS-GREET: Ada',
        { timeout: 10_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText(
        'Exited with code 0',
      );

      // 4. Infinite loop terminates cleanly on Stop button.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        "console.log('ts-infinite-started');\nwhile (true) {}\n",
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'ts-infinite-started',
        { timeout: 15_000 },
      );
      await page.getByTestId('console-stop-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'Execution stopped',
      );
      await expect(page.getByTestId('run-btn')).toBeVisible();
    },
  );
});
