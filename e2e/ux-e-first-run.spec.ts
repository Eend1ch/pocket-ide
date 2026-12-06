import { acceptEngineConsentIfVisible, expect, persistentTest as test } from './fixtures';

test.describe('UX Round 1 Section E — First-run welcome, starter cards & empty states', () => {
  test('shows welcome hero and conditional iOS hint, starter cards (Visualizer auto-trace + C++ consent), empty import, and last-opened sort', async ({
    persistentPage: page,
    persistentContext,
  }) => {
    test.setTimeout(120_000);

    // 1. In standalone mode, iOS "Add to Home Screen" hint MUST be hidden
    const standalonePage = await persistentContext.newPage();
    await standalonePage.addInitScript(() => {
      try {
        Object.defineProperty(navigator, 'standalone', {
          value: true,
          configurable: true,
        });
      } catch {
        // Fallback if read-only in WebKit
      }
      const origMatchMedia = window.matchMedia.bind(window);
      window.matchMedia = (q: string) =>
        q === '(display-mode: standalone)'
          ? ({
              matches: true,
              media: q,
              onchange: null,
              addListener: () => {},
              removeListener: () => {},
              addEventListener: () => {},
              removeEventListener: () => {},
              dispatchEvent: () => false,
            } as MediaQueryList)
          : origMatchMedia(q);
    });
    await standalonePage.goto('/');
    await expect(standalonePage.getByTestId('welcome-hero')).toBeVisible();
    await expect(standalonePage.getByTestId('welcome-ios-hint')).toHaveCount(0);
    await standalonePage.close();

    // 2. Non-standalone iPhone 15 Safari shows WelcomeHero + iOS hint + StarterCards + Import
    await page.goto('/');
    await expect(page.getByTestId('welcome-hero')).toBeVisible();
    await expect(page.getByTestId('welcome-pill-local')).toBeVisible();
    await expect(page.getByTestId('welcome-pill-offline')).toBeVisible();
    await expect(page.getByTestId('welcome-pill-visualizer')).toBeVisible();
    await expect(page.getByTestId('welcome-ios-hint')).toBeVisible();

    await expect(page.getByTestId('home-empty-state')).toBeVisible();
    await expect(page.getByTestId('empty-import-btn')).toBeVisible();
    await expect(page.getByTestId('starter-card-python')).toBeVisible();
    await expect(page.getByTestId('starter-card-python-visualizer')).toBeVisible();
    await expect(page.getByTestId('starter-card-cpp-console')).toBeVisible();
    await expect(page.getByTestId('starter-card-web')).toBeVisible();

    // 3. C++ starter card creates project and immediately triggers Section A consent modal
    await page.getByTestId('starter-card-cpp-console').click();
    await expect(page.getByTestId('project-workspace')).toBeVisible();
    await expect(page.getByTestId('engine-consent-modal')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('consent-cancel-btn').click();
    await expect(page.getByTestId('engine-consent-modal')).toHaveCount(0);

    // 4. Dismiss welcome banner cleanly on return, then check empty state after deleting project
    await page.getByTestId('back-home-btn').click();
    await expect(page.getByTestId('home-sort-badge')).toBeVisible();
    const cppCard = page.locator('[data-testid^="project-card-"]').first();
    await expect(cppCard).toContainText('C++');
    await cppCard.locator('[data-testid^="project-actions-"]').click();
    await cppCard.locator('[data-testid^="delete-project-"]').click();
    await page.getByTestId('delete-project-dialog-submit').click();

    await expect(page.getByTestId('home-empty-state')).toBeVisible();
    await page.getByTestId('welcome-dismiss-btn').click();
    await expect(page.getByTestId('welcome-hero')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('welcome-hero')).toHaveCount(0);
    await expect(page.getByTestId('home-empty-state')).toBeVisible();

    // 5. Python Memory Visualizer starter launches straight into Visualizer trace view
    await page.getByTestId('starter-card-python-visualizer').click();
    await expect(page.getByTestId('project-workspace')).toBeVisible();
    await expect(page.getByTestId('visualizer-view')).toBeVisible();
    await acceptEngineConsentIfVisible(page, { timeout: 10_000 });
    await expect(page.getByTestId('timeline-controls')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('trace-to-end').click();
    await page.getByTestId('visualizer-pane-memory').click();
    await expect(page.getByTestId('memory-diagram')).toContainText('Node');

    // 6. Launch Web starter and verify last-opened sort order updates when reopening first project
    await page.getByTestId('back-home-btn').click();
    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('project-name-input').fill('SecondWebProject');
    await page.getByTestId('template-web').click();
    await page.getByTestId('create-project-submit').click();
    await expect(page.getByTestId('project-workspace')).toBeVisible();

    await page.getByTestId('back-home-btn').click();
    const cardsBefore = await page
      .locator('[data-testid^="project-card-"] .project-name')
      .allTextContents();
    expect(cardsBefore[0]).toBe('SecondWebProject');

    // Open older project and verify it moves to top on return
    await page.locator('[data-testid^="project-card-"]').nth(1).locator('.project-card-main').click();
    await expect(page.getByTestId('project-workspace')).toBeVisible();
    await page.getByTestId('back-home-btn').click();
    const cardsAfter = await page
      .locator('[data-testid^="project-card-"] .project-name')
      .allTextContents();
    expect(cardsAfter[0]).toBe('Python Memory Visualizer');
  });
});
