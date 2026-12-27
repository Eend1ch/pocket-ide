import type { Page } from '@playwright/test';
import { expect, persistentTest } from './fixtures';

interface AuditIssue {
  screen: string;
  locale: string;
  kind: 'overflow' | 'clip' | 'tap-target' | 'search-height';
  detail: string;
}

async function waitIsolated(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('[data-coi-isolated="true"]').waitFor({ timeout: 20_000 });
  await page.getByTestId('new-project-btn').waitFor({ state: 'visible', timeout: 10_000 });
}

async function setLocaleViaSettings(page: Page, locale: 'en' | 'ru' | 'uk'): Promise<void> {
  await page.getByTestId('open-settings-btn').click();
  await page.getByTestId('settings-hub').waitFor({ state: 'visible' });
  await page.getByTestId(`settings-lang-${locale}`).click();
  await page.waitForTimeout(100);
  await page.getByTestId('settings-sheet-close').click();
  await page.getByTestId('settings-hub').waitFor({ state: 'hidden' });
}

async function auditCurrentScreen(
  page: Page,
  screen: string,
  locale: string,
): Promise<AuditIssue[]> {
  return page.evaluate(
    ({ screenName, loc }) => {
      const found: Array<{
        screen: string;
        locale: string;
        kind: 'overflow' | 'clip' | 'tap-target' | 'search-height';
        detail: string;
      }> = [];

      const vw = window.innerWidth;
      if (document.documentElement.scrollWidth > vw + 1) {
        found.push({
          screen: screenName,
          locale: loc,
          kind: 'overflow',
          detail: `document.scrollWidth=${document.documentElement.scrollWidth} > innerWidth=${vw}`,
        });
      }

      const isHidden = (el: Element): boolean => {
        const html = el as HTMLElement;
        if (html.closest('.sr-only, [aria-hidden="true"], [hidden], .is-hidden')) {
          return true;
        }
        const style = getComputedStyle(html);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          Number(style.opacity) === 0
        ) {
          return true;
        }
        const rect = html.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return true;
        // Skip elements scrolled off inside a horizontal scroll strip (accessory bar, code editor).
        if (html.closest('.accessory-scroll, .cm-scroller')) return true;
        return false;
      };

      const isVerticallyVisible = (el: Element): boolean => {
        const rect = el.getBoundingClientRect();
        return rect.bottom > 0 && rect.top < window.innerHeight;
      };

      const activeModal = document.querySelector('.modal-backdrop');
      const controls = document.querySelectorAll('button, [role="tab"], h1, h2, h3, h4');
      for (const el of controls) {
        if (isHidden(el) || !isVerticallyVisible(el)) continue;
        if (activeModal && !activeModal.contains(el)) continue;

        const rect = el.getBoundingClientRect();
        const label =
          el.getAttribute('data-testid') ||
          el.getAttribute('aria-label') ||
          el.textContent?.trim().slice(0, 32) ||
          el.tagName;

        if (rect.right > vw + 1 || rect.left < -1) {
          found.push({
            screen: screenName,
            locale: loc,
            kind: 'clip',
            detail: `${label} rect=[${Math.round(rect.left)}, ${Math.round(rect.right)}] vw=${vw}`,
          });
        }

        if (el.matches('button, [role="tab"]')) {
          const style = getComputedStyle(el);
          const skipTextOverflow =
            el.classList.contains('file-pill') ||
            el.classList.contains('project-card-main') ||
            el.classList.contains('entry-main') ||
            el.classList.contains('starter-card') ||
            el.classList.contains('hub-row') ||
            el.classList.contains('diag-item') ||
            style.textOverflow === 'ellipsis';

          if (!skipTextOverflow && el.scrollWidth > el.clientWidth + 2) {
            found.push({
              screen: screenName,
              locale: loc,
              kind: 'clip',
              detail: `${label} scrollWidth=${el.scrollWidth} > clientWidth=${el.clientWidth}`,
            });
          }

          if (
            !el.classList.contains('diag-item') &&
            (rect.width < 43.5 || rect.height < 43.5)
          ) {
            found.push({
              screen: screenName,
              locale: loc,
              kind: 'tap-target',
              detail: `${label} size=${Math.round(rect.width)}x${Math.round(rect.height)}`,
            });
          }
        }
      }

      return found;
    },
    { screenName: screen, loc: locale },
  );
}

persistentTest.describe('UX Premium Redesign Audit (375px en/ru/uk + touch response)', () => {
  persistentTest('keeps zero clipping, 1-row search <= 56px, and >= 44px tap targets at 375x667 in en, ru, and uk', async ({
    persistentPage: page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await waitIsolated(page);

    const allIssues: AuditIssue[] = [];

    // 1. Audit empty Home in all 3 locales before creating any project.
    for (const locale of ['en', 'ru', 'uk'] as const) {
      await setLocaleViaSettings(page, locale);
      await page.waitForTimeout(120);
      allIssues.push(...(await auditCurrentScreen(page, 'home-empty', locale)));
    }

    // Create a Python starter project directly into Editor (no auto download consent).
    await page.getByTestId('starter-card-python').click();
    await page.getByTestId('project-workspace').waitFor({ state: 'visible' });
    await page.getByTestId('back-home-btn').click();
    await page.getByTestId('new-project-btn').waitFor({ state: 'visible' });
    await page.waitForTimeout(150);

    // 2. Audit populated Home, New Project, Settings Hub + 5 subpages, and all Workspace tabs in en/ru/uk.
    for (const locale of ['en', 'ru', 'uk'] as const) {
      await setLocaleViaSettings(page, locale);
      await page.waitForTimeout(120);

      allIssues.push(...(await auditCurrentScreen(page, 'home-projects', locale)));

      // New Project modal
      await page.getByTestId('new-project-btn').click();
      await page.getByTestId('create-project-submit').waitFor({ state: 'visible' });
      await page.waitForTimeout(150);
      allIssues.push(...(await auditCurrentScreen(page, 'new-project', locale)));
      await page.getByTestId('create-project-cancel').click();
      await page.getByTestId('create-project-submit').waitFor({ state: 'hidden' });

      // Settings hub + all 5 subpages
      await page.getByTestId('open-settings-btn').click();
      await page.getByTestId('settings-hub').waitFor({ state: 'visible' });
      await page.waitForTimeout(150);
      allIssues.push(...(await auditCurrentScreen(page, 'settings-hub', locale)));

      for (const [testId, name, panelId] of [
        ['settings-section-editor', 'settings-editor', 'settings-panel-editor'],
        ['settings-section-appearance', 'settings-appearance', 'settings-panel-appearance'],
        ['settings-tab-ai', 'settings-ai', 'settings-panel-ai'],
        ['settings-tab-storage', 'settings-storage', 'settings-panel-storage'],
        ['settings-tab-sync', 'settings-sync', 'settings-panel-sync'],
      ] as const) {
        await page.getByTestId(testId).click();
        await page.getByTestId(panelId).waitFor({ state: 'visible' });
        await page.waitForTimeout(160);
        allIssues.push(...(await auditCurrentScreen(page, name, locale)));
        await page.getByTestId('settings-back-btn').click();
        await page.getByTestId('settings-hub').waitFor({ state: 'visible' });
      }
      await page.getByTestId('settings-sheet-close').click();
      await page.getByTestId('settings-hub').waitFor({ state: 'hidden' });

      // Open workspace
      await page.locator('button.project-card-main').first().click();
      await page.getByTestId('project-workspace').waitFor({ state: 'visible' });
      await page.waitForTimeout(180);

      // Editor
      await page.getByTestId('tab-code').click();
      await page.locator('.cm-content').waitFor({ state: 'visible' });
      await page.waitForTimeout(150);
      allIssues.push(...(await auditCurrentScreen(page, 'editor', locale)));

      // 1-row Search <= 56px
      await page.getByTestId('editor-search-btn').click();
      const searchPanel = page.getByTestId('cm-search-panel');
      await searchPanel.waitFor({ state: 'visible' });
      await page.waitForTimeout(150);
      const searchHeight = await searchPanel.evaluate((el) => el.getBoundingClientRect().height);
      if (searchHeight > 56.5) {
        allIssues.push({
          screen: 'editor-search',
          locale,
          kind: 'search-height',
          detail: `cm-search-panel height=${Math.round(searchHeight)} > 56`,
        });
      }
      allIssues.push(...(await auditCurrentScreen(page, 'editor-search', locale)));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);

      // File Drawer
      await page.getByTestId('toggle-files-btn').click();
      await page.getByTestId('new-file-btn').waitFor({ state: 'visible' });
      await page.waitForFunction(() => {
        const drawer = document.querySelector('[data-testid="file-tree-drawer"]');
        if (!drawer) return false;
        const rect = drawer.getBoundingClientRect();
        return rect.left >= -0.5;
      }, undefined, { timeout: 3000 });
      allIssues.push(...(await auditCurrentScreen(page, 'file-drawer', locale)));
      await page.getByTestId('close-drawer-btn').click();
      await page.waitForTimeout(300);

      // Output (idle)
      await page.getByTestId('tab-output').click();
      await page.getByTestId('tab-panel-output').waitFor({ state: 'visible' });
      await page.waitForTimeout(150);
      allIssues.push(...(await auditCurrentScreen(page, 'output-idle', locale)));

      // Memory Visualizer (empty state)
      await page.getByTestId('tab-memory').click();
      await page.getByTestId('tab-panel-memory').waitFor({ state: 'visible' });
      await page.waitForTimeout(150);
      allIssues.push(...(await auditCurrentScreen(page, 'memory-empty', locale)));

      // AI Panel (empty state)
      await page.getByTestId('tab-ai').click();
      await page.getByTestId('tab-panel-ai').waitFor({ state: 'visible' });
      await page.waitForTimeout(150);
      allIssues.push(...(await auditCurrentScreen(page, 'ai-empty', locale)));

      // Return home for next locale
      await page.getByTestId('back-home-btn').click();
      await page.getByTestId('new-project-btn').waitFor({ state: 'visible' });
      await page.waitForTimeout(120);
    }

    expect(allIssues, JSON.stringify(allIssues, null, 2)).toEqual([]);
  });

  persistentTest('applies instant press feedback on buttons and avoids pressed state when scrolling rows', async ({
    persistentPage: page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await waitIsolated(page);

    // 1. Button press feedback on touch pointerdown -> immediate .is-pressed, cleared on pointerup
    const btnResult = await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="new-project-btn"]') as HTMLElement | null;
      if (!btn) return { ok: false, reason: 'missing new-project-btn' };

      const rect = btn.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;

      btn.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 1,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
        }),
      );
      const pressedDuring = btn.classList.contains('is-pressed');

      btn.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 1,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
        }),
      );
      const pressedAfter = btn.classList.contains('is-pressed');

      return { ok: pressedDuring && !pressedAfter, pressedDuring, pressedAfter };
    });
    expect(btnResult.ok, JSON.stringify(btnResult)).toBe(true);

    // Create a project so a [data-press-row] exists
    await page.getByTestId('starter-card-web').click();
    await page.getByTestId('project-workspace').waitFor({ state: 'visible' });
    await page.getByTestId('back-home-btn').click();
    await page.getByTestId('new-project-btn').waitFor({ state: 'visible' });

    // 2. Row press must NOT trigger .is-pressed when pointer moves vertically (scrolling)
    const rowResult = await page.evaluate(async () => {
      const row = document.querySelector('[data-press-row]') as HTMLElement | null;
      if (!row) return { ok: false, reason: 'missing [data-press-row]' };

      const rect = row.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;

      row.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 2,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
        }),
      );
      const pressedImmediately = row.classList.contains('is-pressed');

      row.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerId: 2,
          pointerType: 'touch',
          clientX: x,
          clientY: y + 20,
        }),
      );

      await new Promise((r) => setTimeout(r, 120));
      const pressedAfterMove = row.classList.contains('is-pressed');

      row.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 2,
          pointerType: 'touch',
          clientX: x,
          clientY: y + 20,
        }),
      );

      return {
        ok: !pressedImmediately && !pressedAfterMove,
        pressedImmediately,
        pressedAfterMove,
      };
    });
    expect(rowResult.ok, JSON.stringify(rowResult)).toBe(true);
  });
});
