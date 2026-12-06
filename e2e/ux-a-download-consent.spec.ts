import { expect, persistentTest, replaceCodeEditorContent } from './fixtures';

persistentTest.describe('UX Round 1 - Section A: Engine Download Consent', () => {
  persistentTest(
    'shows consent modal with size & cellular warning, leaves editor usable on Cancel with needs-engine state, and honors per-engine skip toggle',
    async ({ persistentPage: page }) => {
      persistentTest.setTimeout(120_000);

      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'connection', {
          configurable: true,
          get() {
            return {
              type: 'cellular',
              effectiveType: '3g',
              saveData: false,
            };
          },
        });
      });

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

      await page.getByTestId('new-project-btn').click();
      await page.getByTestId('project-name-input').fill('Consent Test Py');
      await page.getByTestId('template-python').click();
      await page.getByTestId('create-project-submit').click();
      await expect(page.getByTestId('project-workspace')).toBeVisible();

      // 1. Run triggers Download Consent modal with engine name, exact bytes, and cellular warning.
      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('engine-consent-modal')).toBeVisible();
      await expect(page.getByTestId('consent-engine-name')).toContainText('Python');
      await expect(page.getByTestId('consent-engine-size')).toContainText('12,285,657');
      await expect(page.getByTestId('consent-cellular-warning')).toBeVisible();

      // 2. Canceling shows needs-engine state and keeps editor editable/saveable.
      await page.getByTestId('consent-cancel-btn').click();
      await expect(page.getByTestId('engine-consent-modal')).toBeHidden();
      await expect(page.getByTestId('needs-engine-banner')).toBeVisible();
      await expect(page.getByTestId('needs-engine-download-btn')).toBeVisible();

      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(page, 'print("after-cancel-edit")\n');
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      // 3. Per-engine "don't ask again" in Settings -> Storage skips the consent prompt on Run.
      await page.getByTestId('workspace-settings-btn').click();
      await page.getByTestId('settings-tab-storage').click();
      await expect(page.getByTestId('engine-status-python')).toHaveText('Not installed');
      const skipToggle = page.getByTestId('engine-consent-skip-python');
      await expect(skipToggle).not.toBeChecked();
      await skipToggle.check();
      await page.getByTestId('settings-sheet-close').click();

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('engine-consent-modal')).toBeHidden();
      await expect(page.getByTestId('console-output')).toContainText(
        'after-cancel-edit',
        { timeout: 45_000 },
      );

      // 4. Re-enabling prompt & removing engine restores consent modal; modal checkbox persists skip.
      await page.getByTestId('workspace-settings-btn').click();
      await page.getByTestId('settings-tab-storage').click();
      await page.getByTestId('engine-remove-python').click();
      await expect(page.getByTestId('engine-status-python')).toHaveText(
        'Not installed',
        { timeout: 15_000 },
      );
      await page.getByTestId('engine-consent-skip-python').uncheck();
      await page.getByTestId('settings-sheet-close').click();

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('engine-consent-modal')).toBeVisible();
      await page.getByTestId('consent-dont-ask-checkbox').check();
      await page.getByTestId('consent-download-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'after-cancel-edit',
        { timeout: 45_000 },
      );

      await page.getByTestId('workspace-settings-btn').click();
      await page.getByTestId('settings-tab-storage').click();
      await expect(page.getByTestId('engine-consent-skip-python')).toBeChecked();
    },
  );
});
