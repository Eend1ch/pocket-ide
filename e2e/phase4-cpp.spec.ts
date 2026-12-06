import {
  acceptEngineConsentIfVisible,
  expect,
  persistentTest,
  replaceCodeEditorContent,
} from './fixtures';

function extractBuildMs(consoleText: string): number {
  const matches = [...consoleText.matchAll(/\[build\]\s+built in\s+(\d+)ms/g)];
  const last = matches.at(-1);
  return last ? Number.parseInt(last[1] ?? '0', 10) : -1;
}

persistentTest.describe('Phase 4: C / C++ (@yowasp/clang + browser_wasi_shim)', () => {
  persistentTest(
    'builds multi-file C++20, caches unchanged .o units on rebuild, handles interactive std::cin, jumps on compile errors, and stops infinite loops',
    async ({ persistentPage: page }) => {
      persistentTest.setTimeout(180_000);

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

      // Create C++ Multi-file project from starter template (include/utils.hpp + 3 .cpp files).
      await page.getByTestId('new-project-btn').click();
      await page.getByTestId('project-name-input').fill('Cpp Multifile Demo');
      await page.getByTestId('template-cpp-multifile').click();
      await page.getByTestId('create-project-submit').click();

      await expect(page.getByTestId('project-workspace')).toBeVisible();
      await expect(page.getByTestId('active-file-label')).toHaveText('src/main.cpp');

      // 1. Cold build + run (downloads & caches @yowasp/clang 22.0.0-git20695-13, compiles all 3 TUs).
      await page.getByTestId('run-btn').click();
      await acceptEngineConsentIfVisible(page);
      await expect(page.getByTestId('tab-panel-output')).toBeVisible();
      await expect(page.getByTestId('console-output')).toContainText(
        '[PocketIDE C++20] Multi-file Build',
        { timeout: 120_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText('Sum: 30');
      await expect(page.getByTestId('console-output')).toContainText('5! = 120');
      await expect(page.getByTestId('console-output')).toContainText('0 cached, 3 compiled');
      await expect(page.getByTestId('console-output')).toContainText('Exited with code 0');

      const firstOutputText = await page.getByTestId('console-output').innerText();
      const firstBuildMs = extractBuildMs(firstOutputText);
      expect(firstBuildMs).toBeGreaterThan(0);

      // 2. Edit only src/main.cpp -> incremental rebuild should hit 2 cached .o files and build faster.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        `#include "utils.hpp"

#include <iostream>
#include <vector>

int main() {
  const std::vector<int> numbers = {1, 2, 3, 4};
  std::cout << format_banner("Rebuilt Main") << "\\n";
  std::cout << "Sum: " << sum_values(numbers) << "\\n";
  std::cout << "6! = " << factorial(6) << "\\n";
  return 0;
}
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        '[PocketIDE C++20] Rebuilt Main',
        { timeout: 45_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText('Sum: 10');
      await expect(page.getByTestId('console-output')).toContainText('6! = 720');
      await expect(page.getByTestId('console-output')).toContainText('2 cached, 1 compiled');
      await expect(page.getByTestId('console-output')).toContainText('Exited with code 0');

      const secondOutputText = await page.getByTestId('console-output').innerText();
      const secondBuildMs = extractBuildMs(secondOutputText);
      expect(secondBuildMs).toBeGreaterThan(0);
      expect(secondBuildMs).toBeLessThan(firstBuildMs);

      // 3. Interactive std::cin via SharedArrayBuffer + Atomics.wait.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        `#include "utils.hpp"

#include <iostream>
#include <string>

int main() {
  std::string who;
  std::cout << "Who? " << std::flush;
  if (std::cin >> who) {
    std::cout << format_banner(who) << "\\n";
  }
  return 0;
}
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('stdin-waiting-hint')).toBeVisible({
        timeout: 30_000,
      });
      await page.getByTestId('stdin-input').fill('Ada');
      await page.getByTestId('stdin-send-btn').click();
      await expect(page.getByTestId('console-output')).toContainText(
        '[PocketIDE C++20] Ada',
        { timeout: 15_000 },
      );
      await expect(page.getByTestId('console-output')).toContainText('Exited with code 0');

      // 4. Compile error produces clickable diagnostic jumping to offending file & line.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        `#include <iostream>

int main() {
  int broken = ;
  return broken;
}
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      const diagLink = page.getByTestId('console-diag-link').first();
      await expect(diagLink).toBeVisible({ timeout: 30_000 });
      await expect(diagLink).toContainText('src/main.cpp:4');

      await diagLink.click();
      await expect(page.locator('.cm-activeLine')).toContainText('int broken');

      // 5. Infinite loop Stop terminates WASI run worker cleanly while preserving compiler worker.
      await replaceCodeEditorContent(
        page,
        `#include <iostream>

int main() {
  std::cout << "cpp-loop-started\\n" << std::flush;
  while (true) {}
  return 0;
}
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('console-output')).toContainText('cpp-loop-started', {
        timeout: 30_000,
      });
      await page.getByTestId('console-stop-btn').click();
      await expect(page.getByTestId('console-output')).toContainText('Execution stopped');
      await expect(page.getByTestId('run-btn')).toBeVisible();

      // Subsequent run compiles and executes cleanly without re-downloading clang.
      await page.getByTestId('tab-code').click();
      await replaceCodeEditorContent(
        page,
        `#include <iostream>

int main() {
  std::cout << "recovered-cpp\\n";
  return 0;
}
`,
      );
      await expect(page.getByTestId('save-status')).toHaveText('Saved', {
        timeout: 5_000,
      });

      await page.getByTestId('run-btn').click();
      await expect(page.getByTestId('console-output')).toContainText('recovered-cpp', {
        timeout: 30_000,
      });
      await expect(page.getByTestId('console-output')).toContainText('Exited with code 0');
    },
  );
});
