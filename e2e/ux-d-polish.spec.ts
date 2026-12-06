import { expect, persistentTest as test } from './fixtures';

test.describe('UX Round 1 Section D — Mobile polish audit (iPhone 15 WebKit)', () => {
  test('hides Preview tab for non-web projects, prevents header filename collapse on long names, prevents horizontal overflow, and enforces >= 44px tap targets', async ({
    persistentPage: page,
  }) => {
    await page.goto('/');

    // 1. Check Home buttons are >= 44px
    const homeButtonViolations = await page.locator('button:visible').evaluateAll((buttons) =>
      buttons
        .map((btn) => {
          const r = btn.getBoundingClientRect();
          return {
            text: (btn.getAttribute('aria-label') || btn.textContent || '').trim(),
            w: Math.round(r.width),
            h: Math.round(r.height),
          };
        })
        .filter((b) => b.w > 0 && b.h > 0 && (b.w < 44 || b.h < 44)),
    );
    expect(homeButtonViolations).toEqual([]);

    // 2. Check Settings buttons >= 44px
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-sheet')).toBeVisible();
    const settingsViolations = await page
      .getByTestId('settings-sheet')
      .locator('button:visible')
      .evaluateAll((buttons) =>
        buttons
          .map((btn) => {
            const r = btn.getBoundingClientRect();
            return {
              text: (btn.getAttribute('aria-label') || btn.textContent || '').trim(),
              w: Math.round(r.width),
              h: Math.round(r.height),
            };
          })
          .filter((b) => b.w > 0 && b.h > 0 && (b.w < 44 || b.h < 44)),
      );
    expect(settingsViolations).toEqual([]);
    await page.getByTestId('settings-sheet-close').click();

    // 3. Create a Python project with a 44-char project name
    const longProjectName = 'VeryLongEnterpriseAnalyticsWorkspaceProjectName';
    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('project-name-input').fill(longProjectName);
    await page.getByTestId('template-python').click();
    await page.getByTestId('create-project-submit').click();

    await expect(page.getByTestId('project-workspace')).toBeVisible();

    // Preview tab MUST be hidden for Python
    await expect(page.getByTestId('tab-preview')).toHaveCount(0);
    await expect(page.getByTestId('tab-code')).toBeVisible();
    await expect(page.getByTestId('tab-output')).toBeVisible();
    await expect(page.getByTestId('tab-memory')).toBeVisible();

    // Active filename MUST NOT collapse to near-zero width when project name is long
    const headerMetrics = await page.evaluate(() => {
      const label = document.querySelector('[data-testid="active-file-label"]');
      const rect = label?.getBoundingClientRect();
      return {
        text: label?.textContent?.trim() ?? '',
        width: rect ? Math.round(rect.width) : 0,
        height: rect ? Math.round(rect.height) : 0,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(headerMetrics.text).toBe('main.py');
    expect(headerMetrics.width).toBeGreaterThanOrEqual(48);
    expect(headerMetrics.height).toBeGreaterThanOrEqual(14);
    expect(headerMetrics.overflowX).toBe(false);

    // Check Workspace visible buttons >= 44px
    const wsButtonViolations = await page.locator('button:visible').evaluateAll((buttons) =>
      buttons
        .map((btn) => {
          const r = btn.getBoundingClientRect();
          return {
            text: (btn.getAttribute('aria-label') || btn.textContent || '').trim(),
            w: Math.round(r.width),
            h: Math.round(r.height),
          };
        })
        .filter((b) => b.w > 0 && b.h > 0 && (b.w < 44 || b.h < 44)),
    );
    expect(wsButtonViolations).toEqual([]);

    // 4. Switch to Output tab and check console buttons >= 44px
    await page.getByTestId('tab-output').click();
    const outputButtonViolations = await page.locator('button:visible').evaluateAll((buttons) =>
      buttons
        .map((btn) => {
          const r = btn.getBoundingClientRect();
          return {
            text: (btn.getAttribute('aria-label') || btn.textContent || '').trim(),
            w: Math.round(r.width),
            h: Math.round(r.height),
          };
        })
        .filter((b) => b.w > 0 && b.h > 0 && (b.w < 44 || b.h < 44)),
    );
    expect(outputButtonViolations).toEqual([]);

    // 5. Go back and create a Web project -> Preview tab MUST appear
    await page.getByTestId('back-home-btn').click();
    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('project-name-input').fill('WebSiteDemo');
    await page.getByTestId('template-web').click();
    await page.getByTestId('create-project-submit').click();

    await expect(page.getByTestId('tab-preview')).toBeVisible();
  });
});
