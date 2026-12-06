import { acceptEngineConsentIfVisible, expect, persistentTest } from './fixtures';

persistentTest.describe('Phase 5: Engine Manager & Storage UI', () => {
  persistentTest(
    'manages engine lifecycle, frees cache on remove and re-downloads on run, evicts heavy workers, and enforces typed DangerDelete confirmation',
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

      // 1. Create and run a Python project so Pyodide (~12 MB) is cached and active.
      await page.getByTestId('new-project-btn').click();
      await page.getByTestId('project-name-input').fill('Storage Py Demo');
      await page.getByTestId('template-python').click();
      await page.getByTestId('create-project-submit').click();

      await expect(page.getByTestId('project-workspace')).toBeVisible();
      await page.getByTestId('run-btn').click();
      await acceptEngineConsentIfVisible(page);
      await expect(page.getByTestId('console-output')).toContainText(
        'factorial(5) = 120',
        { timeout: 45_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText('Exited with code 0');

      const activeAfterPy = await page.evaluate(() => {
        const api = (window as unknown as Record<string, any>).__pocketIde;
        return api.getActiveHeavyEngine();
      });
      expect(activeAfterPy).toBe('python');

      // 2. Open Settings -> Storage tab and inspect bar + installed Python engine.
      await page.getByTestId('workspace-settings-btn').click();
      await page.getByTestId('settings-tab-storage').click();
      await expect(page.getByTestId('storage-view')).toBeVisible();

      await expect(page.getByTestId('engine-status-python')).toHaveText('Installed');
      await expect(page.getByTestId('engine-active-worker-python')).toBeVisible();

      const enginesBytesBefore = await page
        .getByTestId('storage-usage-bar')
        .getAttribute('data-engines-bytes');
      expect(Number(enginesBytesBefore)).toBeGreaterThan(1_000_000);

      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(hasOverflow).toBe(false);

      // 3. Remove Python engine and verify storage bar drops immediately.
      await page.getByTestId('engine-remove-python').click();
      await expect(page.getByTestId('engine-status-python')).toHaveText(
        'Not installed',
        { timeout: 15_000 },
      );
      await expect(page.getByTestId('engine-active-worker-python')).toBeHidden();
      await expect(page.getByTestId('storage-usage-bar')).toHaveAttribute(
        'data-engines-bytes',
        '0',
      );
      await expect(page.getByTestId('storage-engines-size')).toHaveText('0 B');

      // 4. Return and re-run Python -> engine re-downloads and executes cleanly.
      await page.getByTestId('settings-sheet-close').click();
      await page.getByTestId('run-btn').click();
      await acceptEngineConsentIfVisible(page);
      await expect(page.getByTestId('console-output')).toContainText(
        'factorial(5) = 120',
        { timeout: 45_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText('Exited with code 0');

      // 5. Verify heavy-worker eviction unloads Python when switching to C++ and back.
      const evictedOnCppSwitch = await page.evaluate(async () => {
        const api = (window as unknown as Record<string, any>).__pocketIde;
        const origUnload = api.adapters.python.unloadWorker.bind(api.adapters.python);
        let unloadCalls = 0;
        api.adapters.python.unloadWorker = async () => {
          unloadCalls += 1;
          await origUnload();
        };
        await api.engineManager.prepareAdapterForRun('cpp');
        const nextHeavy = api.getActiveHeavyEngine();
        api.adapters.python.unloadWorker = origUnload;
        return { unloadCalls, nextHeavy };
      });
      expect(evictedOnCppSwitch.unloadCalls).toBe(1);
      expect(evictedOnCppSwitch.nextHeavy).toBe('cpp');

      // Re-running Python reclaims active heavy engine back to python cleanly.
      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        'factorial(5) = 120',
        { timeout: 45_000 },
      );
      const activeAfterReRun = await page.evaluate(() => {
        const api = (window as unknown as Record<string, any>).__pocketIde;
        return api.getActiveHeavyEngine();
      });
      expect(activeAfterReRun).toBe('python');

      // 6. Test offline batch installer (TypeScript), Clear Build Cache, and DangerDeleteModal guard.
      await page.getByTestId('workspace-settings-btn').click();
      await page.getByTestId('settings-tab-storage').click();

      const cppCheckbox = page.getByTestId('offline-select-cpp');
      if (await cppCheckbox.isChecked()) {
        await cppCheckbox.uncheck();
      }
      const tsCheckbox = page.getByTestId('offline-select-typescript');
      if (!(await tsCheckbox.isChecked())) {
        await tsCheckbox.check();
      }
      await page.getByTestId('offline-bundle-download-btn').click();
      await acceptEngineConsentIfVisible(page);
      await expect(page.getByTestId('engine-status-typescript')).toHaveText('Installed', {
        timeout: 30_000,
      });

      // Clear build cache action succeeds while preserving engines and project.
      await page.getByTestId('storage-clear-build-cache-btn').click();
      await expect(page.getByTestId('clear-build-cache-confirm-dialog')).toBeVisible();
      await page.getByTestId('clear-build-cache-confirm-dialog-submit').click();
      await expect(page.getByTestId('storage-status-banner')).toBeVisible();
      await expect(page.getByTestId('engine-status-python')).toHaveText('Installed');

      // Danger Delete Everything: Step 1 backup offer -> Step 2 typed word guard ('delete').
      await page.getByTestId('storage-delete-all-btn').click();
      await expect(page.getByTestId('danger-delete-modal')).toBeVisible();
      await expect(page.getByTestId('danger-export-zip-btn')).toBeVisible();
      await page.getByTestId('danger-next-step-btn').click();

      const confirmInput = page.getByTestId('danger-confirm-input');
      const deleteConfirmBtn = page.getByTestId('danger-delete-confirm-btn');
      await expect(deleteConfirmBtn).toBeDisabled();

      await confirmInput.fill('wrong-word');
      await expect(deleteConfirmBtn).toBeDisabled();

      await confirmInput.fill('delete');
      await expect(deleteConfirmBtn).toBeEnabled();
      await deleteConfirmBtn.click();

      // App returns to empty home screen and clears engine caches.
      await expect(page.getByTestId('home-empty-state')).toBeVisible({ timeout: 15_000 });
      await page.getByTestId('open-settings-btn').click();
      await page.getByTestId('settings-tab-storage').click();
      await expect(page.getByTestId('engine-status-python')).toHaveText('Not installed');
      await expect(page.getByTestId('engine-status-typescript')).toHaveText('Not installed');
      await expect(page.getByTestId('storage-usage-bar')).toHaveAttribute(
        'data-engines-bytes',
        '0',
      );
    },
  );
});
