import { expect, persistentTest as test } from './fixtures';

test.describe('UX Round 1 Section B — Theme system', () => {
  test('switches built-in dual themes, updates editor syntax vars, applies pre-paint on reload, and validates custom themes', async ({
    persistentPage: page,
  }) => {
    await page.goto('/');
    await expect(page.locator('.app-root')).toHaveAttribute('data-coi-isolated', 'true', {
      timeout: 15_000,
    });
    await expect(page.locator('.app-root')).toHaveAttribute('data-ready', 'true', {
      timeout: 15_000,
    });
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-sheet')).toBeVisible();
    await page.getByTestId('settings-section-appearance').click();

    // All 5 built-in theme cards are rendered
    for (const id of [
      'obsidian-slate',
      'forge-umber',
      'foundry-mint',
      'nordic-fjord',
      'solar-ink',
    ]) {
      await expect(page.getByTestId(`theme-card-${id}`)).toBeVisible();
    }

    // Select Forge Umber + Light mode
    await page.getByTestId('settings-theme-light').click();
    await page.getByTestId('theme-card-forge-umber').click();

    await expect
      .poll(async () =>
        page.evaluate(() => ({
          id: document.documentElement.getAttribute('data-theme-id'),
          mode: document.documentElement.getAttribute('data-theme'),
          bg: getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim().toUpperCase(),
          synKeyword: getComputedStyle(document.documentElement).getPropertyValue('--syn-keyword').trim().toUpperCase(),
        })),
      )
      .toEqual({
        id: 'forge-umber',
        mode: 'light',
        bg: '#FBF7F1',
        synKeyword: '#9F3708',
      });

    // Verify invalid JSON import shows validation error and leaves active theme untouched
    await page.getByTestId('theme-import-btn').click();
    await page.getByTestId('theme-import-textarea').fill('{"name":"Broken","dark":{}}');
    await page.getByTestId('theme-import-submit').click();
    await expect(page.getByTestId('theme-import-error')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme-id', 'forge-umber');

    // Export current theme, mutate name/id + token, and import cleanly
    await page.getByTestId('theme-export-forge-umber').click();
    const exportedRaw = await page.getByTestId('theme-exported-json').inputValue();
    const parsed = JSON.parse(exportedRaw) as {
      id: string;
      name: string;
      dark: Record<string, string>;
      light: Record<string, string>;
    };
    parsed.id = 'e2e-imported';
    parsed.name = 'E2E Imported Slate';
    parsed.light.bgPrimary = '#F2F4F8';
    await page.getByTestId('theme-import-textarea').fill(JSON.stringify(parsed));
    await page.getByTestId('theme-import-submit').click();

    await expect(page.getByTestId('theme-card-e2e-imported')).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(() => ({
          id: document.documentElement.getAttribute('data-theme-id'),
          bg: getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim().toUpperCase(),
        })),
      )
      .toEqual({ id: 'e2e-imported', bg: '#F2F4F8' });

    // Edit via color picker UI
    await page.getByTestId('theme-edit-e2e-imported').click();
    await expect(page.getByTestId('custom-theme-editor')).toBeVisible();
    await page.getByTestId('token-hex-bgPrimary').fill('#EFF3FA');
    await page.getByTestId('token-hex-bgPrimary').dispatchEvent('change');
    await page.getByTestId('custom-theme-save').click();

    await expect
      .poll(async () =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim().toUpperCase(),
        ),
      )
      .toBe('#EFF3FA');

    await page.getByTestId('settings-sheet-close').click();

    // Pre-paint zero-flash check: capture attributes & CSS variable synchronously at DOMContentLoaded
    await page.addInitScript(() => {
      const recordBootState = () => {
        (window as unknown as Record<string, unknown>).__prePaintTheme = {
          id: document.documentElement.getAttribute('data-theme-id'),
          mode: document.documentElement.getAttribute('data-theme'),
          bgInline: document.documentElement.style.getPropertyValue('--bg-primary').trim().toUpperCase(),
        };
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', recordBootState, { once: true });
      } else {
        recordBootState();
      }
    });

    await page.reload({ waitUntil: 'load' });
    const prePaint = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__prePaintTheme,
    );
    expect(prePaint).toEqual({
      id: 'e2e-imported',
      mode: 'light',
      bgInline: '#EFF3FA',
    });

    // Open a project and confirm CodeMirror background picks up CSS variable theme
    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('project-name-input').fill('ThemeEditorDemo');
    await page.getByTestId('create-project-submit').click();
    await expect(page.locator('.cm-editor')).toBeVisible();
    const cmBg = await page.locator('.cm-editor').evaluate((el) =>
      getComputedStyle(el).backgroundColor,
    );
    // #EFF3FA == rgb(239, 243, 250)
    expect(cmBg).toBe('rgb(239, 243, 250)');
  });
});
