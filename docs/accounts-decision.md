# Accounts & Sync Architecture Decision (`pocket-ide`)

This document compares PocketIDE's **zero-backend GitHub Fine-Grained PAT private-repo sync** (implemented in UX Round 1 Section G) against managed backend alternatives (**Supabase** and **Firebase**) so you can decide later whether to stay purely client-side or adopt a hosted backend.

---

## Executive Summary

| Dimension | GitHub Fine-Grained PAT (Current / Zero Backend) | Supabase (Auth + Postgres + Storage) | Firebase (Auth + Firestore + Cloud Storage) |
| --- | --- | --- | --- |
| **Backend infrastructure** | **None** - direct browser HTTPS calls to `https://api.github.com` | Managed project + Postgres RLS policies + Storage buckets | Managed Google Cloud project + Security Rules |
| **Account friction (iPhone PWA)** | Optional; developer pastes a single-repo PAT | Email/OTP or OAuth flow inside standalone PWA | Email/OTP or OAuth flow inside standalone PWA |
| **Credential scope & blast radius** | Restricted to **1 named private repo**, `Contents: Read and write` only | User JWT scoped via Row-Level Security (RLS) to `auth.uid()` | Firebase ID token scoped via Firestore/Storage Rules |
| **Data ownership & portability** | Plain UTF-8/JSON files inside a standard Git repo owned by the user | Exportable SQL/Storage via PocketIDE or Supabase APIs | Proprietary document schema + Cloud Storage blobs |
| **Offline-first & conflict handling** | Full OPFS/IDB offline work; SHA-256 baseline + Last-Write-Wins hint + Keep Mine / Keep Remote modal | Custom local queue + timestamp/vector conflict resolver | Built-in Firestore offline cache (for metadata), still needs custom workspace file merge UI |
| **Recurring cost & maintenance** | **\$0/month**, zero servers, zero SLA burden on PocketIDE | Free tier pauses inactive projects after 7 days; \$25+/mo Pro for production | Generous Spark free tier (no pause); Blaze pay-as-you-go if Storage scales |
| **Privacy & CSP posture** | Strict CSP (`connect-src` allows `api.github.com` only); zero third-party SDK scripts | Requires Supabase SDK or direct REST + `*.supabase.co` in CSP | Requires Firebase SDK (`gstatic` / `googleapis.com` / `firebaseapp.com`) and larger bundle |
| **Binary / large project limits** | GitHub Contents API ~1 MB-100 MB per file; slower per-file HTTP PUTs for large repos | Multi-GB Storage buckets with resumable/signed uploads | Multi-GB Cloud Storage buckets |

---

## Option 1: GitHub Fine-Grained PAT Sync (Implemented in Section G)

### How it works
1. PocketIDE remains **100% usable with zero account** - all projects live locally in OPFS (`IdbWorkspace` fallback on private browsing).
2. If the user opts in under **Settings -> Sync**:
   - The user creates a **Fine-grained Personal Access Token** scoped to:
     - **Repository access**: *Only select repositories* -> **1 private repository**
     - **Repository permissions**: `Contents: Read and write` (**no** Account permissions, no Actions/Workflows/Webhooks)
   - PocketIDE encrypts the PAT in IndexedDB (`pocket-ide-secrets`) with non-extractable WebCrypto AES-GCM-256 (or optional PBKDF2 passphrase encryption).
   - Sync metadata (`owner`, `repo`, `branch`, `lastSyncedAt`, `lastSyncedHashes`) sits cleanly in `pocket-ide-meta` without any secret material.
3. Snapshots are written to `pocket-ide-sync/manifest.json` and `pocket-ide-sync/projects/{id}.json` in the chosen branch via GitHub's REST Contents API, with deterministic SHA-256 baseline comparison and an explicit **Keep Mine / Keep Remote** conflict modal guided by a **Last-Write-Wins** badge.

### Strengths
- **Zero backend ops**: Zero auth server, zero database migrations, zero privacy-policy/GDPR data-controller footprint, and **$0 cost forever** on GitHub Pages.
- **Git version history for free**: Every sync is a real Git commit on the user's private repo - even accidental overwrites can be recovered in Git history.
- **Tiny bundle footprint**: ~3-5 KB gzip lazy-loaded chunk; no vendor auth SDK in the critical path.
- **CSP cleanliness**: No third-party scripts or iframes needed.

### Limitations
- **Developer-centric onboarding**: Non-technical beginners may find creating a GitHub fine-grained PAT and private repo unfamiliar compared to "Continue with Apple / Email Magic Link".
- **iOS PWAs & OAuth**: Even without a PAT, standard GitHub OAuth requires a server callback/client secret and often drops out of iOS standalone Home Screen mode into Safari, whereas pasting a scoped PAT works cleanly inside standalone WKWebView.
- **API throughput & rate limits**: Unbundled file trees would burn GitHub API calls quickly; batching each project into a single JSON snapshot minimizes requests (~1 GET manifest + 1 GET/PUT per changed project), but binary uploads above GitHub's single-file limit (25 MB Web / 100 MB API) or very large repos won't scale cleanly.

---

## Option 2: Supabase (Auth + Postgres + Storage)

### Strengths
- **Consumer-friendly auth**: Magic-link email codes or Passkeys / Sign in with Apple work better for beginners than managing PATs. Note: on iOS Home Screen PWAs, **6-digit email OTP codes** work far better than magic-link URLs (which open Safari instead of returning to the standalone PWA!).
- **Relational schema & Postgres RLS**: Project metadata and per-file deltas normalize naturally in SQL tables with fine-grained RLS policies (`user_id = auth.uid()`).
- **Large binary support**: Supabase Storage handles multi-megabyte images, fonts, and datasets natively.

### Weaknesses / Trade-offs
- **Free-tier project pausing**: Free projects pause after 7 days of inactivity, breaking student/occasional-user sync unless you pay \$25/month Pro.
- **Operational & legal responsibility**: Hosting user source code turns PocketIDE into a SaaS data controller (abuse moderation, DMCA/copyright notices, GDPR account deletion pipelines, passwordless auth deliverability).
- **CSP & bundle cost**: Adding `@supabase/supabase-js` enlarges the client bundle (requiring aggressive lazy-loading) and broadens `connect-src`.

---

## Option 3: Firebase (Auth + Firestore + Cloud Storage)

### Strengths
- **No free-tier auto-pause**: Spark plan stays warm continuously during early adoption.
- **Mature identity UI & Apple Sign-In**: Works smoothly if you eventually ship a wrapped Capacitor/native iOS app alongside the PWA.

### Weaknesses / Trade-offs
- **Heavy SDK footprint & CSP impact**: Firebase Web SDK is noticeably heavier than REST calls, and popup/redirect OAuth flows require subtle COOP/COEP workarounds! Crucially, PocketIDE sets `Cross-Origin-Opener-Policy: same-origin` for `SharedArrayBuffer` / WASI / Pyodide - **COOP `same-origin` breaks cross-origin OAuth popups (`window.opener` is severed)** unless a separate non-isolated callback flow or OTP code exchange is built.
- **NoSQL query limits & billing unpredictability**: Poorly throttled auto-sync loops on mobile Safari can spike Firestore document write charges quickly.

---

## Decision & Recommendation

1. **Right now (UX Round 1 -> Beta / Early Release): Stay on Zero-Backend GitHub Fine-Grained PAT Sync.**
   - Fits PocketIDE's core positioning (*offline-first, privacy-first, runs 100% on device, hosted statically on GitHub Pages*).
   - Avoids breaking COOP/COEP isolation (`same-origin`) that `window.open` OAuth popups suffer from on mobile PWAs.
   - Gives every user portable Git history with strict per-repo blast-radius isolation and optional PBKDF2 passphrase encryption.

2. **Revisit Managed Backend (Supabase with 6-digit Email OTP + REST API) only if ALL three triggers occur:**
   - PocketIDE graduates beyond developers/CS students into a general consumer classroom product where **>30% of onboarding drop-offs happen at PAT creation**;
   - Users routinely sync multi-megabyte binary projects or real-time classroom submissions beyond GitHub's single-repo PAT ergonomics; and
   - The project has dedicated funding/ownership for **\$25+/mo Pro hosting, privacy/GDPR deletion flows, and SLA monitoring**.

3. **Clean Migration Path Preserved by Design:**
   - Because `src/core/sync/types.ts` isolates project snapshots (`SyncProjectSnapshot`), SHA-256 change baselines (`lastSyncedHashes`), and LWW conflict resolution (`SyncConflict`) inside a lazy-loaded module behind `AppSettings.syncConfig`, introducing a `SupabaseSyncClient` alongside `GitHubSyncClient` later requires **zero changes** to `CodeEditor`, OPFS `Workspace`, `ProjectWorkspace`, or the `SecretVault` encryption layer.
