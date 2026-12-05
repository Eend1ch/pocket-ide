import { expect, test } from '@playwright/test';

test.describe('Phase 0: PWA, COI Service Worker & 3-Language Shell', () => {
  test('enables crossOriginIsolated via SW without server headers, switches EN/RU/UK, and works offline', async ({
    page,
    context,
  }) => {
    await page.goto('/');

    const root = page.locator('.app-root');
    await expect(root).toHaveAttribute('data-coi-isolated', 'true', {
      timeout: 15_000,
    });
    await expect(root).toHaveAttribute('data-sw-ready', 'true', {
      timeout: 15_000,
    });

    const isolation = await page.evaluate(() => ({
      crossOriginIsolated: window.crossOriginIsolated,
      hasSharedArrayBuffer: typeof SharedArrayBuffer === 'function',
      hasController: Boolean(navigator.serviceWorker?.controller),
    }));

    expect(isolation.crossOriginIsolated).toBe(true);
    expect(isolation.hasSharedArrayBuffer).toBe(true);
    expect(isolation.hasController).toBe(true);

    // Verify PWA manifest and icons resolve with HTTP 200.
    const manifestRes = await page.request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifestJson = await manifestRes.json();
    expect(manifestJson.display).toBe('standalone');

    for (const iconPath of [
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/icons/apple-touch-icon.png',
    ]) {
      const iconRes = await page.request.get(iconPath);
      expect(iconRes.status()).toBe(200);
    }

    // Switch EN -> RU -> UK -> EN via SettingsSheet and assert UI updates.
    const heading = page.locator('h1.section-title');
    await expect(heading).toHaveText('Projects');

    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-lang-ru').click();
    await page.getByTestId('settings-sheet-close').click();
    await expect(heading).toHaveText('Проекты');

    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-lang-uk').click();
    await page.getByTestId('settings-sheet-close').click();
    await expect(heading).toHaveText('Проєкти');

    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-lang-en').click();
    await page.getByTestId('settings-sheet-close').click();
    await expect(heading).toHaveText('Projects');

    // Verify no horizontal page overflow on iPhone viewport.
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasOverflow).toBe(false);

    // Switch browser offline and reload to verify airplane-mode readiness + COI persistence.
    await context.setOffline(true);
    await page.reload();

    await expect(page.locator('.app-root')).toHaveAttribute('data-coi-isolated', 'true');
    await expect(page.locator('h1.section-title')).toHaveText('Projects');
    const offlineIsolation = await page.evaluate(() => ({
      crossOriginIsolated: window.crossOriginIsolated,
      hasSharedArrayBuffer: typeof SharedArrayBuffer === 'function',
    }));
    expect(offlineIsolation.crossOriginIsolated).toBe(true);
    expect(offlineIsolation.hasSharedArrayBuffer).toBe(true);
  });
});
