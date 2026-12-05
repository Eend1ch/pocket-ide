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
