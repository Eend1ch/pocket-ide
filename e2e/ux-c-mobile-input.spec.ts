import { expect, persistentTest as test, replaceCodeEditorContent } from './fixtures';

test.describe('UX Round 1 Section C — Mobile code input audit (iPhone 15 WebKit)', () => {
  test('disables smart quotes/autocorrect, normalizes smart punctuation, supports auto-indent/brackets, scrollable extra-keys bar (>= 44px), horizontal scroll, and undo', async ({
    persistentPage: page,
  }) => {
    await page.goto('/');
    await expect(page.locator('.app-root')).toHaveAttribute('data-coi-isolated', 'true', {
      timeout: 15_000,
    });
    await expect(page.locator('.app-root')).toHaveAttribute('data-ready', 'true', {
      timeout: 15_000,
    });

    // Headless WebKit does not open a virtual soft keyboard, so switch Accessory Bar to Always to inspect the compact strip
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-section-editor').click();
    await page.getByTestId('settings-accessory-always').click();
    await page.getByTestId('settings-sheet-close').click();

    // Create a Python project so accessory bar shows Python symbols and 4-space smart indent works
    await page.getByTestId('new-project-btn').click();
    await page.getByTestId('project-name-input').fill('MobileAuditPy');
    await page.getByTestId('template-python').click();
    await page.getByTestId('create-project-submit').click();
    await expect(page.getByTestId('project-workspace')).toBeVisible();

    const cmContent = page.locator('.cm-content');
    await expect(cmContent).toBeVisible();

    // 1. Verify mobile-safe input attributes and native selection mode (drawSelection omitted on touch coarse pointer)
    await expect(cmContent).toHaveAttribute('autocomplete', 'off');
    await expect(cmContent).toHaveAttribute('autocorrect', 'off');
    await expect(cmContent).toHaveAttribute('autocapitalize', 'off');
    await expect(cmContent).toHaveAttribute('spellcheck', 'false');
    await expect(cmContent).toHaveAttribute('data-smart-punctuation', 'false');
    await expect(page.locator('.cm-selectionLayer')).toHaveCount(0);

    // 2. Normalize smart quotes, dashes, and NBSP via CodeMirror inputHandler
    await replaceCodeEditorContent(page, '');
    await cmContent.click();
    await page.keyboard.insertText('msg = \u201CHello\u201D \u2014 \u2018ok\u2019\u00A0');
    await expect(cmContent).toContainText('msg = "Hello" -- \'ok\'');

    // 3. Auto-indent on Python `:` and auto-closing brackets via AccessoryBar
    await replaceCodeEditorContent(page, '');
    await cmContent.tap();
    await page.keyboard.type('def calc():');
    await page.keyboard.press('Enter');
    await page.keyboard.type('x = ');

    // Tap `{` on AccessoryBar -> auto-closes `{}` with cursor inside; type key/val
    const strip = page.getByTestId('accessory-symbol-strip');
    await expect(strip).toBeVisible();

    // Ensure every visible button in accessory bar meets >= 44px tap target height and width
    const keySizes = await page.getByTestId('accessory-bar').locator('button').evaluateAll((buttons) =>
      buttons.map((btn) => {
        const rect = btn.getBoundingClientRect();
        return {
          text: (btn.getAttribute('aria-label') || btn.textContent || '').trim(),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      }),
    );
    expect(keySizes.length).toBeGreaterThan(10);
    for (const item of keySizes) {
      expect(item.width, `accessory key "${item.text}" width >= 44`).toBeGreaterThanOrEqual(44);
      expect(item.height, `accessory key "${item.text}" height >= 44`).toBeGreaterThanOrEqual(44);
    }

    // Verify symbol strip is horizontally scrollable and scrolling moves scrollLeft
    const scrollMetrics = await strip.evaluate((el) => {
      const canScroll = el.scrollWidth > el.clientWidth;
      el.scrollLeft = 180;
      return { canScroll, afterScrollLeft: el.scrollLeft, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
    });
    expect(scrollMetrics.canScroll).toBe(true);
    expect(scrollMetrics.afterScrollLeft).toBeGreaterThan(0);

    // Scroll back and tap `{` from AccessoryBar -> auto-closes to `{}`
    await strip.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await strip.locator('button[data-symbol="{"]').click();
    await page.keyboard.type('"a": 1');

    const docAfterIndentAndClose = await cmContent.innerText();
    expect(docAfterIndentAndClose).toContain('def calc():');
    expect(docAfterIndentAndClose).toMatch(/\n\s{4}x = \{"a": 1\}/);

    // 4. Undo / Redo buttons work reliably
    await page.getByTestId('accessory-undo').click();
    await expect(cmContent).not.toContainText('"a": 1');
    await page.getByTestId('accessory-redo').click();
    await expect(cmContent).toContainText('"a": 1');

    // 5. Horizontal editor scrolling works smoothly for long lines (> 150 chars) without clipping
    const longLine = `const LONG_LINE = "${'x'.repeat(160)}";`;
    await replaceCodeEditorContent(page, longLine);
    const scrollerMetrics = await page.locator('.cm-scroller').evaluate((el) => {
      const canScrollX = el.scrollWidth > el.clientWidth;
      el.scrollLeft = 120;
      return { canScrollX, scrollLeft: el.scrollLeft };
    });
    expect(scrollerMetrics.canScrollX).toBe(true);
    expect(scrollerMetrics.scrollLeft).toBeGreaterThan(0);
  });
});
