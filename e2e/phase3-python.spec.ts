import {
  acceptEngineConsentIfVisible,
  expect,
  persistentTest,
  replaceCodeEditorContent,
} from './fixtures';

persistentTest.describe('Phase 3: Python (Pyodide 0.29.5)', () => {
  persistentTest(
    'runs Python starter, interactive input() loop, local module & file I/O, diagnostic jump, and stop on infinite loop',
    async ({ persistentPage: page }) => {
      persistentTest.setTimeout(120_000);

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

      // Create Python project from starter template.
      await page.getByTestId('new-project-btn').click();
      await page.getByTestId('project-name-input').fill('Python Runner Demo');
      await page.getByTestId('template-python').click();
      await page.getByTestId('create-project-submit').click();

      await expect(page.getByTestId('project-workspace')).toBeVisible();
      await expect(page.getByTestId('active-file-label')).toHaveText('main.py');

      // 1. Starter execution (downloads & caches Pyodide 0.29.5 on first run).
      await page.getByTestId('run-btn').click();
      await acceptEngineConsentIfVisible(page);
      await expect(page.getByTestId('tab-panel-output')).toBeVisible();
      await expect(page.getByTestId('console-output')).toContainText(
        'factorial(5) = 120',
        { timeout: 45_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText(
        'squares = [1, 4, 9, 16, 25]',
      );
      await expect(page.getByTestId('console-output')).toContainText(
        'Exited with code 0',
      );

      // 2. Interactive input() inside a while loop (3 interactive prompts before quit).
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        `while True:
    word = input("Enter word: ")
    if word == "quit":
        print("bye!")
        break
    print(f"ECHO:{word.upper()}")
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      for (const [sent, expected] of [
        ['alpha', 'ECHO:ALPHA'],
        ['beta', 'ECHO:BETA'],
        ['gamma', 'ECHO:GAMMA'],
      ] as const) {
        await expect(page.getByTestId('stdin-waiting-hint')).toBeVisible({
          timeout: 15_000,
        });
        await page.getByTestId('stdin-input').fill(sent);
        await page.getByTestId('stdin-send-btn').click();
        await expect(page.getByTestId('console-output')).toContainText(
          expected,
          { timeout: 10_000 },
        );
      }

      await expect(page.getByTestId('stdin-waiting-hint')).toBeVisible({
        timeout: 10_000,
      });
      await page.getByTestId('stdin-input').fill('quit');
      await page.getByTestId('stdin-send-btn').click();
      await expect(page.getByTestId('console-output')).toContainText('bye!');
      await expect(page.getByTestId('console-output')).toContainText(
        'Exited with code 0',
      );

      // 3. Local module import (helper.py) + reading/writing a project file persisted to Workspace.
      await page.getByTestId('toggle-files-btn').click();
      await page.getByTestId('new-file-btn').click();
      await page.getByTestId('file-prompt-dialog-input').fill('helper.py');
      await page.getByTestId('file-prompt-dialog-submit').click();
      await expect(page.getByTestId('active-file-label')).toHaveText('helper.py');

      await replaceCodeEditorContent(
        page,
        `def double(x: int) -> int:
    return x * 2
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('toggle-files-btn').click();
      await page.getByTestId('file-tree-item-main.py').click();
      await expect(page.getByTestId('active-file-label')).toHaveText('main.py');

      await replaceCodeEditorContent(
        page,
        `import helper

with open("data.txt", "w", encoding="utf-8") as f:
    f.write(str(helper.double(21)))

with open("data.txt", "r", encoding="utf-8") as f:
    print("READBACK:", f.read())
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'READBACK: 42',
        { timeout: 20_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText(
        'Exited with code 0',
      );

      // Confirm data.txt was persisted into OPFS workspace and appears in FileTreeDrawer.
      const savedFileContent = await page.evaluate(async () => {
        const api = (window as unknown as Record<string, any>).__pocketIde;
        return api.workspace.readText('projects/python-runner-demo/data.txt');
      });
      expect(savedFileContent).toBe('42');

      await page.getByTestId('toggle-files-btn').click();
      await expect(page.getByTestId('file-tree-item-data.txt')).toBeVisible();
      await page.getByTestId('close-drawer-btn').click();

      // 4. Runtime error clickable diagnostic jumps to exact failing line in CodeMirror.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        `x = 10
y = 20
z = 1 / 0
print(z)
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      const diagLink = page.getByTestId('console-diag-link').first();
      await expect(diagLink).toBeVisible({ timeout: 15_000 });
      await expect(diagLink).toContainText('main.py:3');

      await diagLink.click();
      await expect(page.locator('.cm-activeLine')).toContainText('z = 1 / 0');

      // 5. Infinite loop terminates cleanly via Stop button, and subsequent run still works.
      await replaceCodeEditorContent(
        page,
        `print("py-loop-started", flush=True)
while True:
    pass
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'py-loop-started',
        { timeout: 15_000 },
      );
      await page.getByTestId('console-stop-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'Execution stopped',
      );
      await expect(page.getByTestId('run-btn')).toBeVisible();

      // Subsequent run after worker termination succeeds cleanly.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(page, `print("recovered-after-stop")\n`);
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'recovered-after-stop',
        { timeout: 30_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText(
        'Exited with code 0',
      );
    },
  );
});
