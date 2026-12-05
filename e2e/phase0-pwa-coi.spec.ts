import { expect, test } from '@playwright/test';

test.describe('Phase 0: PWA, COI Service Worker & 3-Language Shell', () => {
  test('enables crossOriginIsolated via SW without server headers, switches EN/RU/UK, and works offline', async ({
    page,
    context,
  }) => {
    await page.goto('/');

    // Wait for SW registration + single automatic reload to enable crossOriginIsolated.
    await expect(page.getByTestId('coi-status')).toHaveAttribute('data-isolated', 'true', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('sw-status')).toHaveAttribute('data-ready', 'true', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('sab-status')).toHaveAttribute('data-available', 'true');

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

    // Verify EN -> RU -> UK -> EN localization switching.
    const headline = page.getByTestId('app-headline');
    await page.getByTestId('lang-en').click();
    await expect(headline).toHaveText('Code & inspect memory offline on iPhone');

    await page.getByTestId('lang-ru').click();
    await expect(headline).toHaveText('Код и визуализация памяти офлайн на iPhone');

    await page.getByTestId('lang-uk').click();
    await expect(headline).toHaveText('Код і візуалізація пам’яті офлайн на iPhone');

    await page.getByTestId('lang-en').click();
    await expect(headline).toHaveText('Code & inspect memory offline on iPhone');

    // Verify no horizontal page overflow on iPhone viewport.
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasOverflow).toBe(false);

    // Switch browser offline and reload to verify airplane-mode readiness + COI persistence.
    await context.setOffline(true);
    await page.reload();

    await expect(page.getByTestId('coi-status')).toHaveAttribute('data-isolated', 'true');
    await expect(page.getByTestId('app-headline')).toHaveText(
      'Code & inspect memory offline on iPhone',
    );
    const offlineIsolation = await page.evaluate(() => ({
      crossOriginIsolated: window.crossOriginIsolated,
      hasSharedArrayBuffer: typeof SharedArrayBuffer === 'function',
    }));
    expect(offlineIsolation.crossOriginIsolated).toBe(true);
    expect(offlineIsolation.hasSharedArrayBuffer).toBe(true);
  });
});
