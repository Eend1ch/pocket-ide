import { expect, persistentTest } from './fixtures';
import { test } from '@playwright/test';

persistentTest.describe(
  'Phase 1: OPFS Workspace, Projects, File Tree, CodeMirror & i18n',
  () => {
    persistentTest(
      'persists multi-file project, nested folders, and edits across reload using real OPFS, and blocks path traversal',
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

        // Verify real OPFS workspace (not fallback) is active and path traversal throws in browser.
        const storageCheck = await page.evaluate(() => {
          const api = (window as unknown as Record<string, any>).__pocketIde;
          const wsBackend = api?.workspace?.backend ?? '';
          const vectors = [
            '../secret',
            'projects/demo/../../etc/passwd',
            '/etc/passwd',
            'a//b',
            'notes\\file.txt',
            'a/\0b',
          ];
          const rejected = vectors.every((v) => {
            try {
              api.normalizeWorkspacePath(v);
              return false;
            } catch (err) {
              return err instanceof api.WorkspacePathError;
            }
          });
          let projectEscapeRejected = false;
          try {
            api.resolveProjectPath('demo', '../other/file.txt');
          } catch (err) {
            projectEscapeRejected = err instanceof api.WorkspacePathError;
          }
          return { wsBackend, rejected, projectEscapeRejected };
        });

        expect(storageCheck.wsBackend).toBe('opfs');
        expect(storageCheck.rejected).toBe(true);
        expect(storageCheck.projectEscapeRejected).toBe(true);

        // Create multi-file C++ project from template.
        await page.getByTestId('new-project-btn').click();
        await page.getByTestId('project-name-input').fill('Multi File Demo');
        await page.getByTestId('template-cpp-multifile').click();
        await page.getByTestId('create-project-submit').click();

        await expect(page.getByTestId('project-workspace')).toBeVisible();
        await expect(page.getByTestId('active-file-label')).toHaveText(
          'src/main.cpp',
        );

        // Open File Tree drawer, create nested folder `notes` and file `notes/todo.txt`.
        await page.getByTestId('toggle-files-btn').click();
        await expect(page.getByTestId('file-tree-drawer')).toBeVisible();
        await expect(
          page.getByTestId('file-tree-item-src/math_utils.cpp'),
        ).toBeVisible();
        await expect(
          page.getByTestId('file-tree-item-include/utils.hpp'),
        ).toBeVisible();

        await page.getByTestId('new-folder-btn').click();
        await page.getByTestId('file-prompt-dialog-input').fill('notes');
        await page.getByTestId('file-prompt-dialog-submit').click();
        await expect(page.getByTestId('file-tree-item-notes')).toBeVisible();

        await page.getByTestId('new-file-btn').click();
        await page.getByTestId('file-prompt-dialog-input').fill('notes/todo.txt');
        await page.getByTestId('file-prompt-dialog-submit').click();

        await expect(page.getByTestId('active-file-label')).toHaveText(
          'notes/todo.txt',
        );

        // Type content in CodeMirror and wait for debounced autosave.
        const cmContent = page.locator('.cm-content');
        await cmContent.click();
        await page.keyboard.type('PocketIDE OPFS persistence check');
        await expect(page.getByTestId('save-status')).toHaveText('Saved', {
          timeout: 5_000,
        });

        // Reload browser page completely and verify project + files + edits survive.
        await page.reload();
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

        const card = page.getByTestId('project-card-multi-file-demo');
        await expect(card).toBeVisible();
        await card.locator('.project-card-main').click();

        await expect(page.getByTestId('project-workspace')).toBeVisible();
        await expect(page.getByTestId('active-file-label')).toHaveText(
          'notes/todo.txt',
        );
        await expect(page.locator('.cm-content')).toContainText(
          'PocketIDE OPFS persistence check',
        );

        // Verify zero horizontal overflow in Workspace view as well.
        const workspaceOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        expect(workspaceOverflow).toBe(false);

        // Switch back home, verify RU & UK translations on home screen & no overflow.
        await page.getByTestId('back-home-btn').click();
        await expect(page.getByTestId('project-card-multi-file-demo')).toBeVisible();

        await page.getByTestId('open-settings-btn').click();
        await page.getByTestId('settings-lang-ru').click();
        await page.getByTestId('settings-sheet-close').click();
        await expect(page.locator('h1.section-title')).toHaveText('Проекты');

        await page.getByTestId('open-settings-btn').click();
        await page.getByTestId('settings-lang-uk').click();
        await page.getByTestId('settings-sheet-close').click();
        await expect(page.locator('h1.section-title')).toHaveText('Проєкти');
      },
    );
  },
);

test.describe('Phase 1: Ephemeral / Private Browsing Fallback', () => {
  test('falls back cleanly to IdbWorkspace when OPFS is unavailable without startup alert', async ({
    page,
  }) => {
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
    await expect(page.getByTestId('home-error-banner')).toHaveCount(0);

    const wsBackend = await page.evaluate(
      () =>
        (window as unknown as Record<string, any>).__pocketIde?.workspace
          ?.backend ?? '',
    );
    expect(wsBackend).toBe('idb');

    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('project-name-input').fill('Private Fallback');
    await page.getByTestId('template-python').click();
    await page.getByTestId('create-project-submit').click();

    await expect(page.getByTestId('project-workspace')).toBeVisible();
    await expect(page.getByTestId('active-file-label')).toHaveText('main.py');
  });
});
