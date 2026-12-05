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
