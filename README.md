# PocketIDE

Offline-first mobile code editor and runner built as a static PWA with Svelte 5, TypeScript, and CodeMirror 6. Designed for portrait, one-handed coding on iPhone. Everything executes locally in the browser with no backend required.

Live demo: https://eend1ch.github.io/pocket-ide/

On iPhone, open the site in Safari, tap Share, and choose Add to Home Screen to install it as a standalone offline app.

## Features

- **On-device language runtimes** (downloaded on demand after explicit consent, cached locally for offline use):
  - **HTML / CSS / JS**: live preview served through the Service Worker with console output forwarding and live reload on edit.
  - **TypeScript**: compiled in the browser with `esbuild-wasm`.
  - **Python 3**: powered by `Pyodide`, with interactive `input()`, local modules, and file I/O.
  - **C / C++20**: compiled with `@yowasp/clang` and executed via `@bjorn3/browser_wasi_shim`, with cached `.o` rebuilds and interactive `std::cin`.
- **Python memory visualizer**: step through execution traces to inspect call stack frames, heap objects, reference arrows, and step-by-step output.
- **Mobile-first editor**: CodeMirror 6 with a swipeable symbol bar anchored above the iOS keyboard (`visualViewport`), selection actions (indent, outdent, comment, duplicate, move line), a compact single-row search and replace panel, auto-indent, bracket closing, and smart punctuation normalization.
- **Offline workspace & ZIP import/export**: projects are stored locally in OPFS (with automatic IndexedDB fallback in private browsing). A Service Worker provides offline precaching and injects COOP/COEP headers so `crossOriginIsolated` and `SharedArrayBuffer` work on static hosting.
- **Themes & localization**: 5 built-in dark and light themes (`Obsidian Slate`, `Forge Umber`, `Foundry Mint`, `Nordic Fjord`, `Solar Ink`) verified against WCAG AA text contrast, plus a custom theme editor with JSON import/export. Full UI localization in English, Russian, and Ukrainian.
- **Optional BYOK AI assistant**: connect your own Anthropic or Google Gemini API key for direct browser-to-provider chat and code diffs with manual approval. Keys are stored only in IndexedDB, with optional WebCrypto passphrase encryption (PBKDF2 and AES-GCM).
- **Optional GitHub sync**: back up and sync projects to a private repository using a fine-grained GitHub personal access token limited to a single repository, with manual conflict resolution. The app stays fully usable with no account or keys.

## Tech Stack

- **UI & State**: Svelte 5, TypeScript, Vite
- **Editor**: CodeMirror 6 (`@codemirror/*`)
- **Runtimes**: `esbuild-wasm`, `pyodide`, `@yowasp/clang`, `@bjorn3/browser_wasi_shim`
- **Storage & Archives**: Origin Private File System (OPFS), `idb`, `fflate`
- **Testing**: Vitest (unit tests), Playwright (WebKit iPhone end-to-end suite)

## Getting Started

Prerequisites: Node.js 22+.

```bash
npm install
npm run dev
```

Build the production PWA bundle (copies runtime engine assets into `dist/engines` and generates `dist/precache-manifest.json`):

```bash
npm run build
npm run preview
```

## Checks & Tests

```bash
npm run check      # TypeScript (app + Service Worker) and svelte-check
npm test           # Vitest unit tests
npm run size       # Verify core bundle stays under the 500 KB gzip limit
npm run test:e2e   # Playwright WebKit mobile E2E suite
```

## Project Structure

```text
src/
  adapters/        Language runners (web, typescript, python, cpp)
  core/            Workspace, OPFS/IDB storage, engines, i18n, themes, AI, GitHub sync, trace
  styles/          Design tokens and global styles
  ui/              Svelte components (home, workspace, editor, console, visualizer, settings)
  sw.ts            Service Worker (COOP/COEP isolation, offline cache, web preview)
scripts/           Engine copy, precache manifest generator, and bundle size check
e2e/               Playwright WebKit mobile tests
docs/              Device test checklists, mobile input notes, and architecture docs
```

## Deployment

Pushes to `main` automatically run checks, build the app, verify GitHub Pages size limits, and deploy via [.github/workflows/deploy.yml](.github/workflows/deploy.yml). Large runtime engine files are copied during the build and are never committed to the repository.