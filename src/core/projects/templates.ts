import type { ProjectTemplate, TemplateId } from './types';

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  {
    id: 'web',
    lang: 'web',
    nameKey: 'templates.web.name',
    descKey: 'templates.web.desc',
    config: {
      lang: 'web',
      entry: 'index.html',
    },
    files: {
      'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>PocketIDE Web Starter</title>
    <link rel="stylesheet" href="./style.css" />
  </head>
  <body>
    <main class="card">
      <img class="logo" src="./logo.svg" alt="PocketIDE emblem" width="56" height="56" />
      <h1>Hello from PocketIDE</h1>
      <p class="subtitle">Edit HTML, CSS, or JavaScript and watch the preview update live.</p>
      <div class="counter-row">
        <button id="increment-btn" type="button">Tap counter: <span id="count">0</span></button>
      </div>
    </main>
    <script src="./app.js" defer></script>
  </body>
</html>
`,
      'style.css': `:root {
  color-scheme: light dark;
  --bg: #f5f5f7;
  --surface: #ffffff;
  --text: #1c1c1e;
  --muted: #636366;
  --accent: #007aff;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #000000;
    --surface: #1c1c1e;
    --text: #f5f5f7;
    --muted: #aeaeb2;
    --accent: #0a84ff;
  }
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: var(--bg);
  color: var(--text);
}

.card {
  width: min(100%, 420px);
  padding: 28px;
  border-radius: 18px;
  background: var(--surface);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
  text-align: center;
}

.logo {
  display: block;
  margin: 0 auto 14px;
}

h1 {
  margin: 0 0 8px;
  font-size: 1.4rem;
}

.subtitle {
  margin: 0 0 20px;
  color: var(--muted);
  line-height: 1.5;
}

button {
  appearance: none;
  border: none;
  border-radius: 12px;
  padding: 12px 20px;
  font-size: 1rem;
  font-weight: 600;
  background: var(--accent);
  color: #ffffff;
  cursor: pointer;
}
`,
      'app.js': `const button = document.getElementById('increment-btn');
const countEl = document.getElementById('count');

let count = 0;

console.log('Web preview initialized.');

button?.addEventListener('click', () => {
  count += 1;
  if (countEl) {
    countEl.textContent = String(count);
  }
  console.log('Counter updated:', count);
});
`,
      'logo.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="16" fill="#007AFF" />
  <path d="M23 22L13 32L23 42" stroke="#FFFFFF" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M41 22L51 32L41 42" stroke="#FFFFFF" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M35 19L29 45" stroke="#BFDBFE" stroke-width="4" stroke-linecap="round" />
</svg>
`,
    },
  },
  {
    id: 'typescript',
    lang: 'typescript',
    nameKey: 'templates.typescript.name',
    descKey: 'templates.typescript.desc',
    config: {
      lang: 'typescript',
      entry: 'src/main.ts',
    },
    files: {
      'src/main.ts': `import { formatGreeting, sumSquares, type BuildSummary } from './greeter';

const summary: BuildSummary = {
  target: 'PocketIDE',
  steps: [1, 2, 3, 4, 5],
};

console.log(formatGreeting(summary.target));
console.log('Sum of squares:', sumSquares(summary.steps));
`,
      'src/greeter.ts': `export interface BuildSummary {
  target: string;
  steps: number[];
}

export function formatGreeting(name: string): string {
  return \`Hello from TypeScript inside \${name}!\`;
}

export function sumSquares(values: readonly number[]): number {
  return values.reduce((total, value) => total + value * value, 0);
}
`,
    },
  },
  {
    id: 'python',
    lang: 'python',
    nameKey: 'templates.python.name',
    descKey: 'templates.python.desc',
    config: {
      lang: 'python',
      entry: 'main.py',
    },
    files: {
      'main.py': `def factorial(n: int) -> int:
    if n <= 1:
        return 1
    return n * factorial(n - 1)


def build_squares(limit: int) -> list[int]:
    result = []
    for i in range(1, limit + 1):
        result.append(i * i)
    return result


def main() -> None:
    n = 5
    fact = factorial(n)
    squares = build_squares(n)
    print(f"factorial({n}) = {fact}")
    print("squares =", squares)


if __name__ == "__main__":
    main()
`,
    },
  },
  {
    id: 'python-visualizer',
    lang: 'python',
    nameKey: 'templates.pythonVisualizer.name',
    descKey: 'templates.pythonVisualizer.desc',
    config: {
      lang: 'python',
      entry: 'main.py',
    },
    files: {
      'main.py': `class Node:
    def __init__(self, value: int, nxt=None):
        self.value = value
        self.next = nxt


def build_chain() -> Node:
    tail = Node(30)
    mid = Node(20, tail)
    head = Node(10, mid)
    return head


def demo_aliasing() -> list[int]:
    primary = [1, 2, 3]
    alias = primary
    alias.append(4)
    return primary


chain = build_chain()
shared_list = demo_aliasing()
print("Aliased list:", shared_list)
print("Head ->", chain.value, "->", chain.next.value)
`,
    },
  },
  {
    id: 'cpp-console',
    lang: 'cpp',
    nameKey: 'templates.cppConsole.name',
    descKey: 'templates.cppConsole.desc',
    config: {
      lang: 'cpp',
      entry: 'src/main.cpp',
      sources: ['src/main.cpp'],
      flags: ['-std=c++20', '-O1'],
      stdinPresets: ['5\n10 20 30 40 50'],
    },
    files: {
      'src/main.cpp': `#include <iostream>
#include <numeric>
#include <vector>

int main() {
  int count = 0;
  std::vector<int> values;

  if (std::cin >> count && count > 0) {
    values.reserve(static_cast<std::size_t>(count));
    for (int i = 0; i < count; ++i) {
      int item = 0;
      if (std::cin >> item) {
        values.push_back(item);
      }
    }
  } else {
    values = {10, 20, 30, 40, 50};
  }

  const int total = std::accumulate(values.begin(), values.end(), 0);
  std::cout << "Count: " << values.size() << "\\n";
  std::cout << "Sum: " << total << "\\n";
  return 0;
}
`,
    },
  },
  {
    id: 'cpp-multifile',
    lang: 'cpp',
    nameKey: 'templates.cppMulti.name',
    descKey: 'templates.cppMulti.desc',
    config: {
      lang: 'cpp',
      entry: 'src/main.cpp',
      sources: ['src/**/*.cpp'],
      include: ['include'],
      flags: ['-std=c++20', '-O1'],
    },
    files: {
      'include/utils.hpp': `#pragma once

#include <string>
#include <vector>

std::string format_banner(const std::string& project_name);
int sum_values(const std::vector<int>& values);
long long factorial(int n);
`,
      'src/math_utils.cpp': `#include "utils.hpp"

int sum_values(const std::vector<int>& values) {
  int total = 0;
  for (int value : values) {
    total += value;
  }
  return total;
}

long long factorial(int n) {
  if (n <= 1) {
    return 1;
  }
  return static_cast<long long>(n) * factorial(n - 1);
}
`,
      'src/greeter.cpp': `#include "utils.hpp"

std::string format_banner(const std::string& project_name) {
  return "[PocketIDE C++20] " + project_name;
}
`,
      'src/main.cpp': `#include "utils.hpp"

#include <iostream>
#include <vector>

int main() {
  const std::vector<int> numbers = {2, 4, 6, 8, 10};
  std::cout << format_banner("Multi-file Build") << "\\n";
  std::cout << "Sum: " << sum_values(numbers) << "\\n";
  std::cout << "5! = " << factorial(5) << "\\n";
  return 0;
}
`,
    },
  },
  {
    id: 'empty',
    lang: 'empty',
    nameKey: 'templates.empty.name',
    descKey: 'templates.empty.desc',
    config: {
      lang: 'empty',
      entry: 'README.md',
    },
    files: {
      'README.md': `# New Project

Add files from the sidebar or import existing code to get started.
`,
    },
  },
];

export function getTemplateById(id: TemplateId): ProjectTemplate {
  const found = PROJECT_TEMPLATES.find((template) => template.id === id);
  if (!found) {
    throw new Error(`Unknown project template: ${String(id)}`);
  }
  return found;
}
