# PocketIDE Implementation Progress

## Phase 0 — Project Skeleton, PWA, Unified COI Service Worker, 3-Language i18n & CI Deploy

### Summary of What Was Built
- Placed specification in `CLAUDE.md` with project directives (English engineering/docs, 3-language UI `en`/`ru`/`uk`, self-hosted engine asset layout, Phases 0–6 guardrail).
- Scaffolded Svelte 5 + Vite 8 + TypeScript 5.9 (`strict: true`, `noUncheckedIndexedAccess: true`) project with Vitest 5 and Playwright 1.65.2 (`webkit` iPhone 15 emulation).
- Implemented unified classic-IIFE Service Worker (`src/sw.ts`, `src/sw.helpers.ts`) built via `vite.sw.config.ts`:
  - Injects `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, and `Cross-Origin-Resource-Policy: same-origin` on non-opaque same-origin responses so `SharedArrayBuffer` works on GitHub Pages without custom server headers.
  - Precaches core shell assets via `scripts/generate-precache.mjs` while strictly excluding `engines/**` and preserving `engine-*` caches across shell updates.
  - Registers SW and performs a single `sessionStorage`-guarded reload via `src/core/coi.ts` until `window.crossOriginIsolated === true`.
- Implemented 3-language i18n (`src/core/i18n/locales/{en,ru,uk}.ts`, reactive `localeStore` and derived `t` store) with native iOS Pro light/dark CSS tokens (`src/styles/tokens.css`, `src/styles/global.css`), PWA manifest, generated PNG app icons, and `.github/workflows/deploy.yml`.
- Added bundle-size verification (`scripts/check-bundle-size.mjs`) and plain static test server (`scripts/serve-dist.mjs`, zero COOP/COEP headers) for honest WebKit testing.

### Decisions & Gotchas
- Used `Cross-Origin-Embedder-Policy: require-corp` unconditionally because Safari/WebKit does not support `credentialless`.
- Built `src/sw.ts` in classic IIFE format (`vite.sw.config.ts`) to avoid ES module chunk import limitations in Service Workers across Safari/WebKit.
- Skipped copying headers on opaque responses (`status === 0`) and stripped `mode: 'navigate'` fetch quirks by fetching `request.url` explicitly on navigation requests.
- Pinned `@playwright/test` to `1.65.2` to match the preinstalled WebKit 2388 binary and `typescript@^5.8.3` for `svelte-check` peer compatibility.

### Verification
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 29/29 unit tests passed (`sw.helpers.test.ts`, `i18n.test.ts`).
- `npm run size`: Core bundle **27.67 KB gzip** (82.73 KB raw; limit 500.00 KB gzip).
- `npm run test:e2e`: WebKit iPhone 15 passed (`e2e/phase0-pwa-coi.spec.ts` — verified `crossOriginIsolated === true`, `SharedArrayBuffer`, manifest/icons, `EN/RU/UK` switching, zero horizontal overflow, and offline reload isolation).

## Phase 1 — Workspace (OPFS + IDB Fallback), MetaStore, Projects, CodeMirror 6, Accessory Bar & Import/Export

### Summary of What Was Built
- Implemented strict `Workspace` abstraction (`src/core/workspace/`):
  - `path.ts`: `WorkspacePathError`, `normalizeWorkspacePath`, `joinWorkspacePath`, and `resolveProjectPath`, blocking `..`, `.`, leading `/`, `//`, trailing `/`, `\`, `\0`, and encoded traversal (`%2e%2e`, `%2f`, etc.).
  - `opfs.ts` + `opfs-worker.ts`: `OpfsWorkspace` rooted at OPFS `/workspace` (`projects/` and `.cache/`), calling `navigator.storage.persist()`, with `SyncAccessHandle` worker fallback when `createWritable()` is absent.
  - `idb-fallback.ts`: `IdbWorkspace` fallback (plus `MemoryWorkspace` for unit tests / restricted contexts) when OPFS rejects at runtime (e.g., WebKit ephemeral / Private Browsing contexts).
- Implemented IndexedDB `MetaStore` (`src/core/meta/store.ts` via `idb`), project templates & lifecycle manager (`src/core/projects/` covering all 6 templates: Web, TypeScript, Python, C++ console, C++ multi-file, Empty), and `fflate` zip/file import & export (`archive.ts`) with Web Share API + `<a download>` fallback.
- Built CodeMirror 6 editor (`src/ui/editor/`) with lazy-loaded language packs (keeping initial bundle compact), iOS Pro dark/light themes, preserved native single-finger touch gestures, 2-finger pinch-to-zoom font sizing, shortcuts (`Mod-s`, `Mod-r`, `Mod-/`, `Mod-p`), and multi-language snippet tabstops.
- Built `AccessoryBar.svelte` (`src/ui/accessory-bar/`) anchored above the software keyboard via `window.visualViewport`, featuring language-specific symbols, long-press variant popovers, cursor arrows, undo/redo, snippet picker, `Next` tabstop button, and automatic hiding when a hardware keyboard is detected.
- Built `HomeView.svelte`, `NewProjectModal.svelte`, `FileTreeDrawer.svelte` (touch long-press + right-click + `...` menu, in-app prompt/confirm dialogs), `QuickOpenModal.svelte`, `SettingsSheet.svelte`, and `ProjectWorkspace.svelte` with debounced autosave and flush on switch/background.
- Expanded `en`, `ru`, and `uk` translations across every Phase 1 screen with 100% key parity.

### Decisions & Gotchas
- **WebKit OPFS Ephemeral Context Behavior**: Empirical WebKit testing showed `navigator.storage.getDirectory()` throws `UnknownError` in Playwright's default ephemeral `browser.newContext()` (mirroring Safari Private Browsing), whereas `webkit.launchPersistentContext` (mirroring regular Safari / Home Screen PWA) supports OPFS natively. Added `IdbWorkspace` fallback in `createWorkspace()` so Private Browsing works without errors, and added `e2e/fixtures.ts` (`persistentTest`) to test real OPFS persistence across reloads.
- **FileTreeDrawer async seeding**: Deferred `seededProjectId` marking until `treeNodes.length > 0` so multi-file folders expand properly after async workspace listing resolves.
- **Minification-safe backend tag**: Added explicit `readonly backend: 'opfs' | 'idb' | 'memory'` on `Workspace` instead of relying on `constructor.name` which Vite minifies in production builds.

### Verification
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 13 test files, 126/126 unit tests passed.
- `npm run size`: Core bundle **317.40 KB gzip** (954.98 KB raw; limit 500.00 KB gzip).
- `npm run test:e2e`: 3/3 WebKit iPhone 15 tests passed (`phase0-pwa-coi.spec.ts` + `phase1-files-editor.spec.ts` covering OPFS reload persistence, path traversal rejection, Private Browsing IDB fallback, and EN/RU/UK switching).

## Phase 2 — Live Web Preview (Service Worker OPFS) & TypeScript (`esbuild-wasm`)

### Summary of What Was Built
- Extended Service Worker (`src/sw.ts`, `src/sw.helpers.ts`) with full `/preview/<projectId>/<relPath...>` handling:
  - Serves HTML, CSS, JS, SVG, PNG, and font assets directly from OPFS `/workspace/projects/<projectId>/` with accurate MIME types, `Cache-Control: no-store`, and COOP/COEP/CORP isolation headers.
  - Falls back seamlessly via `MessageChannel` (`src/core/preview/sw-bridge.ts`) when OPFS is unavailable in SW context (e.g., Private Browsing `IdbWorkspace`).
  - Injects a compact console/error forwarding bridge into `.html` responses so `console.log`/`warn`/`error`, `window.onerror`, and `unhandledrejection` stream to the IDE Console.
- Built `PreviewPane.svelte` (`src/ui/preview/`) with toolbar, debounced auto-refresh via `workspace.watch`, fullscreen overlay, and `WebAdapter` (`src/adapters/web/adapter.ts`).
- Implemented engine manifest & Cache API streaming downloader (`src/core/engines/{types,manifest,cache}.ts`), `SharedArrayBuffer` + `Atomics` synchronous `StdinHost`/`StdinWorkerClient` (`src/core/runner/stdin-channel.ts`), and unified diagnostic parser (`src/core/runner/diagnostics.ts`).
- Installed `esbuild-wasm@^0.28.2`, updated `scripts/copy-engines.mjs` to copy `browser.min.js` + `esbuild.wasm` into `dist/engines/typescript-0.28.2/`, and implemented `TypeScriptAdapter` (`src/adapters/typescript/{adapter,worker,run-worker}.ts`) with virtual-FS multi-file bundling and worker-isolated execution + Stop termination.
- Built `ConsoleView.svelte` (`src/ui/console/`) with streaming stdout/stderr, clickable `file:line` diagnostic links, MB engine download progress bar, preset/buffer Stdin drawer, and inline interactive stdin prompt bar.
- Expanded `en`/`ru`/`uk` dictionaries for all Phase 2 Preview, Console, and Engine UI strings.

### Decisions & Gotchas
- **WebKit COEP Dedicated Worker Requirement**: WebKit strictly blocks `new Worker(..., { type: 'module' })` under `COEP: require-corp` unless the worker script response itself includes `Cross-Origin-Embedder-Policy: require-corp` and `Cross-Origin-Opener-Policy: same-origin` (which our SW `withIsolationHeaders` attaches). Also used `esbuild.initialize({ wasmURL, worker: false })` inside the dedicated module worker and bundled TS user code as `iife` inside `run-worker.ts` to avoid `blob:` URL restrictions under COEP.
- **AccessoryBar Positioning**: Changed `AccessoryBar.svelte` to sit `position: relative` in-flow above the bottom tab bar when the software keyboard is closed (`bottomOffset <= 20`) and switch to `position: fixed` only when `bottomOffset > 20` above the iOS keyboard, preventing it from overlapping the Run button and bottom tabs.
- **Svelte 5 `$state.raw` & Keyed WebKit Iframe**: Changed `workspace` and `metaStore` in `src/App.svelte` to `$state.raw` so `ProjectMeta` updates during autosave do not re-trigger downstream `PreviewPane` watcher effects and cancel debounce timers; keyed `<iframe>` by `revision` in `PreviewPane.svelte` so WebKit always navigates cleanly after hidden-tab edits.
- **WebKit `Ctrl+A` Emacs Keybinding**: On WebKit iPhone emulation, `Control+a` moves to line start while `document.execCommand('selectAll')` selects all reliably; updated `e2e/fixtures.ts` (`replaceCodeEditorContent`) accordingly and added `switchTab` save flushing on tab switches.

### Verification
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 18 test files, 164/164 unit tests passed.
- `npm run size`: Core bundle **338.84 KB gzip** (1026.94 KB raw; limit 500.00 KB gzip).
- `npm run test:e2e`: 5/5 WebKit iPhone 15 tests passed (`phase0-pwa-coi.spec.ts`, `phase1-files-editor.spec.ts`, `phase2-web-typescript.spec.ts`).

## Phase 3 — Python Runtime (`pyodide@0.29.5`), Interactive `input()`, Stop & Project I/O

### Summary of What Was Built
- Installed `pyodide@0.29.5` and updated `scripts/copy-engines.mjs` to copy its 5 self-hosted runtime files (`pyodide.mjs`, `pyodide.asm.js`, `pyodide.asm.wasm`, `python_stdlib.zip`, `pyodide-lock.json`) into `dist/engines/python-0.29.5/`.
- Registered `python` (`engine-python-0.29.5`, `heavy: true`) in `src/core/engines/manifest.ts`.
- Implemented `PythonAdapter` (`src/adapters/python/adapter.ts`), dedicated module worker (`src/adapters/python/worker.ts`), and traceback diagnostic parser (`src/adapters/python/diagnostics.ts`):
  - Syncs project files into Pyodide Emscripten MEMFS `/project/`, evicts cached project modules from `sys.modules` between runs, sets `sys.path[0] = '/project'`, and diffs `/project` on exit to persist created/modified/deleted files back into `Workspace`.
  - Streams stdout/stderr chunk-by-chunk immediately via `TextDecoder` so prompts like `input("Enter word: ")` flush before blocking on `SharedArrayBuffer` + `Atomics.wait`.
  - Supports instant `worker.terminate()` on Stop with clean worker recreation on the next run.
- Extracted `EngineDownloadSkeleton.svelte` (`src/ui/common/`) with MB progress bar & offline caching hint and `StdinPrompt.svelte` (`src/ui/console/`) with auto-focus + highlight when waiting on `stdin`, plus Phase 3 `en`/`ru`/`uk` localization keys.

### Decisions & Gotchas
- **Streaming Flush Before Blocking**: Used Pyodide's `setStdout({ write })` and kept `setStdin` non-TTY so prompts without trailing newlines flush immediately before `Atomics.wait` blocks the worker thread.
- **Module Cache Eviction**: Cleared user modules whose `__file__` starts with `/project/` from `sys.modules` and cleared `linecache` before every run so edits to imported modules (`helper.py`) apply immediately without tearing down the entire Pyodide runtime.

### Verification
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 19 test files, 176/176 unit tests passed.
- `npm run size`: Core bundle **345.71 KB gzip** (1052.90 KB raw; limit 500.00 KB gzip).
- `npm run test:e2e`: 6/6 WebKit iPhone 15 tests passed (`phase0-pwa-coi.spec.ts`, `phase1-files-editor.spec.ts`, `phase2-web-typescript.spec.ts`, `phase3-python.spec.ts`).

## Phase 4 — C / C++ Toolchain (`@yowasp/clang` + `@bjorn3/browser_wasi_shim`)

### Summary of What Was Built
- Evaluated WebKit-compatible C/C++ browser toolchains and recorded the ADR in `docs/decisions/cpp-toolchain.md`.
- Installed `@yowasp/clang@^22.0.0-git20695-13` and `@bjorn3/browser_wasi_shim@^0.4.2`, updated `scripts/copy-engines.mjs` to copy the 6 self-hosted Clang/LLVM assets (`bundle.js`, `llvm.core{,2,3,4}.wasm`, `llvm-resources.tar` — 104,399,981 bytes total) into `dist/engines/cpp-22.0.0-git20695-13/`, added `.tar` MIME handling in `vite.config.ts` and `src/core/engines/cache.ts`, and registered `cpp` in `src/core/engines/manifest.ts`.
- Optimized `src/core/engines/cache.ts` to prefer `Content-Length` headers over full buffer reads and store downloaded chunks via single-allocation `Blob` responses, keeping peak memory near 1x for 74 MB+ WASM assets.
- Implemented incremental compilation & caching (`src/adapters/cpp/{build-cache,compiler,diagnostics}.ts`):
  - Resolves `sources` globs (`src/**/*.cpp`), discovers transitive `#include "..."` dependencies recursively, and hashes compiler version, compiler mode, normalized flags, source bytes, and transitive header bytes with SHA-256 into `.cache/build/<projectId>/<hash>.o`.
  - Parses Clang compile errors/warnings and `wasm-ld` linker errors into clickable IDE `file:line` diagnostics.
- Implemented WASI runtime & two-worker execution architecture (`src/adapters/cpp/{wasi-runner,worker,run-worker,adapter}.ts`):
  - Persistent `@yowasp/clang` compiler worker preserves initialized LLVM modules and unpacked sysroot across builds.
  - Disposable `@bjorn3/browser_wasi_shim` execution worker implements synchronous `std::cin` / `scanf` via `SharedArrayBuffer` + `Atomics.wait`, streaming UTF-8 stdout/stderr decoding, unified `/` and `.` virtual project preopens with workspace writeback, and instant `worker.terminate()` on Stop without discarding the compiler worker.
- Registered `cpp: new CppAdapter()` in `src/App.svelte` and added full WebKit E2E coverage in `e2e/phase4-cpp.spec.ts`.

### Decisions & Gotchas
- **C++ Exception Runtime (`-fno-exceptions`)**: Empirical Node and WebKit testing established that `@yowasp/clang`'s WASI `libc++abi` omits unwinding/throw symbols (`__cxa_allocate_exception`, `__cxa_throw`) required by throwing `std::string` helpers. Automatically appending `-fno-exceptions` for C++ translation units and linking lets standard C++20 STL headers compile and link cleanly.
- **Peak Memory on 74.47 MB Asset Caching**: Eliminating the double `Uint8Array` copy in `installEngineAssets` and preferring `content-length` in `measureResponseBytes` prevented excess memory amplification in WebKit persistent contexts.

### Verification
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 24 test files, 206/206 unit tests passed.
- `npm run size`: Core bundle **358.78 KB gzip** (1103.91 KB raw; limit 500.00 KB gzip).
- `PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright npm run test:e2e`: 7/7 WebKit iPhone 15 tests passed (`phase0-pwa-coi.spec.ts` through `phase4-cpp.spec.ts`).

## Phase 5 — Engine Manager, Storage UI & Heavy-Worker Eviction

### Summary of What Was Built
- Extended `src/core/engines/cache.ts` with cache inventory & cleanup utilities (`parseEngineCacheNameInfo`, `measureCacheSizeByName` honoring `Content-Length` without buffering huge WASM assets, `listEngineCachesForId`, `removeStaleEngineCaches`, `removeEngineCachesForId`, and `clearAllEngineCaches`).
- Implemented `EngineManager` (`src/core/engines/manager.ts`) + unit tests (`src/core/engines/manager.test.ts`):
  - Reports per-engine statuses (`installed`, `not_installed`, `update_available`) from Cache API caches + `ENGINE_MANIFEST` + `MetaStore` engine records.
  - Enforces single-heavy-engine worker eviction (`prepareAdapterForRun`) so switching between heavy workers (`python` <-> `cpp`) terminates the inactive worker while leaving lightweight runtimes (`typescript`, `web`) untouched.
  - Supports single-engine install with stale version pruning, sequential multi-engine offline bundle download with aggregate byte progress, and four-tier graduated cleanup (`removeEngine`, `clearBuildCache`, `removeAllEngines`, and `deleteEverything`).
  - Measures live storage usage across Cache API engine caches, C++ `.cache/build` object files, user projects, and `navigator.storage.estimate()`.
- Built Phase 5 UI components and 3-language (`en`/`ru`/`uk`) localizations (`src/core/i18n/types.ts`, `locales/{en,ru,uk}.ts`):
  - `StorageView.svelte`: segmented Storage bar (Engines / Build Cache / Projects) that updates immediately on engine removal/install, engine lifecycle rows with active-RAM badges and inline progress, offline batch downloader, and graduated cleanup actions.
  - `DangerDeleteModal.svelte`: two-step wipe dialog offering a full ZIP export backup first and gating final wipe behind typing the localized confirmation word (`delete` / `удалить` / `видалити`).
  - Updated `SettingsSheet.svelte`, `ProjectWorkspace.svelte`, and `App.svelte` (`engineManager` wiring, `window.__pocketIde.getActiveHeavyEngine`, `onAfterDeleteAll` reset).
- Added WebKit E2E coverage in `e2e/phase5-engine-manager.spec.ts`.

### Verification
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 25 test files, 215/215 unit tests passed.
- `npm run size`: Core bundle **369.18 KB gzip** (1151.50 KB raw; limit 500.00 KB gzip).
- `PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright npm run test:e2e`: 8/8 WebKit iPhone 15 tests passed (`phase0-pwa-coi.spec.ts` through `phase5-engine-manager.spec.ts`).

## Phase 6 — Python Memory Visualizer (`sys.settrace` & SVG Reference Graph)

### Summary of What Was Built
- Designed language-agnostic execution trace schema (`src/core/trace/types.ts`) and step-diff / navigation helpers (`src/core/trace/diff.ts`, `diff.test.ts`), and added optional `trace?(project, ws, io, limits)` on `LanguageAdapter` (`src/core/engines/types.ts`).
- Implemented Python `sys.settrace` execution tracer (`src/adapters/python/tracer.ts`, `tracer.test.ts`), worker `'trace'` request/response handling (`src/adapters/python/worker.ts`), and `PythonAdapter.trace()` (`src/adapters/python/adapter.ts`):
  - Traces strictly user project files under `/project/`, filtering internal dunders and modules while capturing `call`, `line`, `return` (with `returnValue`), and `exception` events, active stack frames, reachable heap objects (`list`/`tuple`/`set`/`dict`/`instance`/`function`), cyclic object graphs with persistent `obj_<seq>` IDs, and cumulative `stdout` per step.
  - Enforces configurable `maxSteps` limits (default `20,000`, configurable in Settings) cleanly via `_PocketIdeStepLimitReached` without crashing.
- Built the Visualizer UI (`src/ui/visualizer/{CodeTracePane,MemoryDiagram,TimelineControls,VisualizerView}.svelte`) with 3-language (`en`/`ru`/`uk`) localizations (`src/core/i18n/`):
  - `CodeTracePane.svelte`: file-switching code pane with line numbers, event pills, exception banner, and highlighted active line auto-scrolling into view.
  - `MemoryDiagram.svelte`: stack frame cards, typed heap cards (indexed cell arrays, key-value dict tables, class instance field cards), curved cubic Bezier SVG reference arrows (`memory-svg-arrows`) connecting both stack locals and heap references, amber diff highlights (`data-changed="true"`), and cumulative stdout display.
  - `TimelineControls.svelte`: timeline scrubber slider, step counter, and >=44px touch buttons (`Back`, `Step`, `Next Call`, `End`).
  - `VisualizerView.svelte`: responsive portrait (`<700px` Code/Memory toggle + horizontal touch swipe gestures) and landscape (`>=700px` side-by-side layout), step-limit warning banner, and `EngineDownloadSkeleton` support.
- Wired `VisualizerView` into `ProjectWorkspace.svelte`'s `Memory` tab and added the `Visualizer Step Limit` (`traceMaxSteps`) setting in `SettingsSheet.svelte`.
- Added WebKit E2E coverage in `e2e/phase6-visualizer.spec.ts` (recursive `factorial(4)` stack growth & rewind highlights, 3-node linked list `Node` heap instances with SVG reference arrows, `traceMaxSteps` limit banner without crash, and portrait/landscape layout checks).

### Verification
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 27 test files, 228/228 unit tests passed.
- `npm run size`: Core bundle **386.98 KB gzip** (1232.93 KB raw; limit 500.00 KB gzip).
- `PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright npm run test:e2e`: 9/9 WebKit iPhone 15 tests passed (`phase0-pwa-coi.spec.ts` through `phase6-visualizer.spec.ts`).
