import {
  acceptEngineConsentIfVisible,
  expect,
  persistentTest,
  replaceCodeEditorContent,
} from './fixtures';

persistentTest.describe('Phase 6: Python Memory Visualizer', () => {
  persistentTest(
    'visualizes recursive call stack and rewind, linked list heap objects with SVG arrows, step-limit banner, and portrait/landscape responsive layouts',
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

      // Create Python project and trace recursive factorial(4).
      await page.getByTestId('new-project-btn').click();
      await page.getByTestId('project-name-input').fill('Visualizer Demo');
      await page.getByTestId('template-python').click();
      await page.getByTestId('create-project-submit').click();

      await expect(page.getByTestId('project-workspace')).toBeVisible();
      await replaceCodeEditorContent(
        page,
        `def factorial(n):
    if n <= 1:
        return 1
    sub = factorial(n - 1)
    return n * sub

res = factorial(4)
print("fact=", res)
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      // 1. Open Memory tab and trace recursive factorial(4).
      await page.getByTestId('tab-memory').click();
      await expect(page.getByTestId('visualizer-view')).toBeVisible();
      await expect(page.getByTestId('visualizer-view')).toHaveAttribute(
        'data-layout',
        'tabbed',
      );
      await page.getByTestId('visualizer-trace-btn').click();
      await acceptEngineConsentIfVisible(page);

      await expect(page.getByTestId('timeline-controls')).toBeVisible({
        timeout: 60_000,
      });
      await expect(page.getByTestId('trace-active-line')).toBeVisible();

      // Switch to Memory pane and walk timeline to find peak recursion (>= 4 factorial frames).
      await page.getByTestId('visualizer-pane-memory').click();
      const totalSteps = Number(
        await page.getByTestId('trace-slider').getAttribute('max'),
      );
      expect(totalSteps).toBeGreaterThan(8);

      let peakStep = -1;
      let peakCount = 0;
      const factFrames = page.locator(
        '[data-testid="memory-stack-frame"][data-frame-name="factorial"]',
      );
      for (let i = 0; i <= totalSteps; i++) {
        await page.getByTestId('trace-slider').fill(String(i));
        const cnt = await factFrames.count();
        if (cnt > peakCount) {
          peakCount = cnt;
          peakStep = i;
        }
        if (cnt >= 4) {
          break;
        }
      }
      expect(peakCount).toBeGreaterThanOrEqual(4);
      expect(peakStep).toBeGreaterThan(0);

      // Peak step just pushed the deepest factorial call frame & parameter, so changed highlights appear.
      const peakChangedCount = await page
        .locator('[data-testid="memory-diagram"] [data-changed="true"]')
        .count();
      expect(peakChangedCount).toBeGreaterThan(0);

      // Rewind backward via Step Back button and slider, verifying call stack unwinds.
      await page.getByTestId('trace-step-back').click();
      await page.getByTestId('trace-slider').fill(String(Math.max(1, peakStep - 5)));
      const unwoundCount = await factFrames.count();
      expect(unwoundCount).toBeLessThan(peakCount);

      // Verify portrait toggle back to Code shows highlighted active line and zero overflow.
      await page.getByTestId('visualizer-pane-code').click();
      await expect(page.getByTestId('trace-active-line')).toBeVisible();
      const portraitOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(portraitOverflow).toBe(false);

      // 2. Linked list on classes -> verify 3 instance cards + SVG reference arrows.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        `class Node:
    def __init__(self, value, next_node=None):
        self.value = value
        self.next = next_node

n3 = Node(30)
n2 = Node(20, n3)
head = Node(10, n2)
print(head.value, head.next.value, head.next.next.value)
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('tab-memory').click();
      await page.getByTestId('visualizer-trace-btn').click();
      await expect(page.getByTestId('timeline-controls')).toBeVisible({
        timeout: 30_000,
      });

      await page.getByTestId('trace-to-end').click();
      await page.getByTestId('visualizer-pane-memory').click();

      const nodeInstances = page.locator(
        '[data-testid="memory-heap-object"][data-heap-type="instance"]',
      );
      await expect(nodeInstances).toHaveCount(3, { timeout: 10_000 });
      await expect(page.getByTestId('memory-diagram')).toContainText('Node');
      await expect(page.getByTestId('memory-diagram')).toContainText('10');
      await expect(page.getByTestId('memory-diagram')).toContainText('20');
      await expect(page.getByTestId('memory-diagram')).toContainText('30');
      await expect(page.getByTestId('trace-stdout-preview')).toContainText('10 20 30');

      const svgPaths = page.locator('[data-testid="memory-svg-arrows"] path');
      await expect
        .poll(async () => svgPaths.count(), { timeout: 5_000 })
        .toBeGreaterThanOrEqual(3);

      // 3. Verify landscape orientation shows Code and Memory side-by-side simultaneously.
      await page.setViewportSize({ width: 844, height: 390 });
      await expect(page.getByTestId('visualizer-view')).toHaveAttribute(
        'data-layout',
        'side-by-side',
      );
      await expect(page.getByTestId('visualizer-code-pane-wrap')).toBeVisible();
      await expect(page.getByTestId('visualizer-memory-pane-wrap')).toBeVisible();

      // Switch back to portrait for step-limit check.
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByTestId('visualizer-view')).toHaveAttribute(
        'data-layout',
        'tabbed',
      );

      // 4. Lower traceMaxSteps to 80 in Settings and trace a longer loop -> verify truncation banner without crash.
      await page.getByTestId('workspace-settings-btn').click();
      await page.getByTestId('settings-section-editor').click();
      const limitInput = page.getByTestId('settings-trace-max-steps');
      await limitInput.fill('80');
      await limitInput.dispatchEvent('change');
      await page.getByTestId('settings-sheet-close').click();

      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        `total = 0
for i in range(400):
    total += i
print(total)
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('tab-memory').click();
      await page.getByTestId('visualizer-trace-btn').click();
      await expect(page.getByTestId('trace-limit-banner')).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByTestId('trace-limit-banner')).toContainText('80');
      await expect(page.getByTestId('trace-step-counter')).toContainText('80');
    },
  );
});
