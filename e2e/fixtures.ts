import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as base, devices, webkit, type BrowserContext, type Page } from '@playwright/test';

interface PersistentFixtures {
  persistentContext: BrowserContext;
  persistentPage: Page;
}

/**
 * Persistent WebKit iPhone 15 fixture mirroring standard iOS Safari / Add-to-Home-Screen PWA
 * where OPFS (navigator.storage.getDirectory) is enabled across reloads.
 */
export const persistentTest = base.extend<PersistentFixtures>({
  persistentContext: async ({}, use) => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-ide-wk-'));
    const iPhone15 = devices['iPhone 15'];
    const context = await webkit.launchPersistentContext(userDataDir, {
      ...iPhone15,
      baseURL: 'http://127.0.0.1:4173',
    });
    try {
      await use(context);
    } finally {
      await context.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  },
  persistentPage: async ({ persistentContext }, use) => {
    const existing = persistentContext.pages()[0];
    const page = existing ?? (await persistentContext.newPage());
    await use(page);
  },
});

export const persistentNoSwTest = base.extend<PersistentFixtures>({
  persistentContext: async ({}, use) => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-ide-wk-nosw-'));
    const iPhone15 = devices['iPhone 15'];
    const context = await webkit.launchPersistentContext(userDataDir, {
      ...iPhone15,
      baseURL: 'http://127.0.0.1:4173',
      serviceWorkers: 'block',
    });
    try {
      await use(context);
    } finally {
      await context.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  },
  persistentPage: async ({ persistentContext }, use) => {
    const existing = persistentContext.pages()[0];
    const page = existing ?? (await persistentContext.newPage());
    await use(page);
  },
});

export async function replaceCodeEditorContent(
  page: Page,
  nextText: string,
): Promise<void> {
  const cm = page.locator('.cm-content');
  await cm.click();
  await page.evaluate(() => {
    document.execCommand('selectAll');
  });
  await page.waitForTimeout(60);
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(40);
  await page.keyboard.insertText(nextText);
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Meta+s');
}

export async function acceptEngineConsentIfVisible(
  page: Page,
  options?: { dontAskAgain?: boolean; timeout?: number },
): Promise<boolean> {
  const modal = page.getByTestId('engine-consent-modal');
  try {
    await modal.waitFor({ state: 'visible', timeout: options?.timeout ?? 3000 });
  } catch {
    return false;
  }

  if (options?.dontAskAgain) {
    const checkbox = page.getByTestId('consent-dont-ask-checkbox');
    if (await checkbox.isVisible()) {
      await checkbox.check();
    }
  }
  await page.getByTestId('consent-download-btn').click();
  return true;
}

export { expect } from '@playwright/test';
