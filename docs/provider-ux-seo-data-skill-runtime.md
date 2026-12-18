# Provider UX, SEO data import and skill execution (Desktop)

Status 2026-12-18. Native Agent Core pinned at `1b97a15` (v0.2.0); no Core or Laravel changes.

## 1. Provider authentication UX (Settings → AI Providers)

Flow: card (install · login · quota · security) → **Đăng nhập** → method picker (only methods the adapter
publishes) → official browser page or device code → **Chọn model** step → saved.

| Piece | Where |
|---|---|
| Detection, version, login state, methods, begin/cancel/reopen, logout (app / global), switch | `src/main/provider-auth/service.js` → Core `createProviderAuth` |
| Model list for the picker | `ProviderAuthService.modelChoices()` — ACP session catalog (`session/new` configOptions, no prompt) first, else `auth.listModels()` (CLI) |
| Save model | `ProviderAuthService.setModel()` — validates against the published list, writes Core `createProviderPreferences().setDefaultModel`, and for ACP providers the runtime prefs (`SessionService.saveProviderPrefs`) so the provider confirms it on the discovery session |
| UI | `src/renderer/views/providers/ProviderAuthPanel.jsx` (`ModelDialog`) |
| IPC | `providerAuth:modelChoices`, `providerAuth:setModel` (validated ids) |

No visible console: every CLI is spawned by Core with `windowsHide: true, shell: false`. The legacy
`providers:login` IPC (visible terminal login in `SessionService.runTerminalLogin`) is no longer called by any
renderer view; it is kept only for backward compatibility and can be removed with the next cleanup.
No password, token or cookie is collected or read by Desktop; account switching happens on the provider page.

### Provider limitations (from Core compatibility matrix)

| Provider | Login | Models | Limits |
|---|---|---|---|
| Google Antigravity (`agy`) | Browser (Google page) — real account not verified end-to-end | `agy models` (CLI ids ≠ ACP session ids, e.g. `gemini-4-neon` vs `gemini-4-neon-high`) — picker prefers the session catalog | Sign-in is global for the Windows user; switching = sign in again and pick another Google account; no device code |
| OpenCode | Device code (start verified, completion not) | CLI list | Free models work without login; secured jobs stay anonymous; no usage API |
| OpenAI Codex | Browser / device code (unverified completion) | Only from the ACP session catalog (Core returns `null` from CLI) | App-private profile; no account info, no usage |
| Claude Code | Policy-blocked | — | Needs an Owner decision on provider terms |

### Missing generic SDK capabilities (Core, for separate implementation)

1. `listModels()` returns CLI ids only; there is no generic "session catalog" call in the auth SDK, so Desktop
   joins it with its own ACP runtime (`discoverProviderModels`). A Core `listSessionModels(providerId)` (prompt-less
   `session/new`) would remove this.
2. No thinking-level / reasoning-effort metadata in `listModels()`.
3. No mapping between CLI model ids and ACP session ids.
4. `setDefaultModel` stores a string without validation or confirmation; there is no "effective model" concept in
   the preference store.
5. No account-chooser / multi-account listing for global-scope providers (agy, Claude); `switchAccount` requires the
   provider page.
6. No usage/quota API for OpenCode and Codex; no expiry timestamp for sessions.

## 2. Skills & Knowledge independence

`lifecycle.js` sets `access.skills = true` in every phase; `App.jsx` never disables the nav item. Skills, tools and
imported data are account/site scoped data and do not depend on Industry/Strategy/Foundation gates.

Integration states (`SkillEcosystemService.integrationState`): `connected` (real backend/API state), `configured`,
`imported` (snapshot datasets exist), `available` (native tool usable), `recommended` (fills a missing capability of
an installed skill), `unavailable`. GSC (`seo-ops.gsc-sync`) is read from Planning V2 `gsc-status` (connection,
property mapping, permission, data days, 12-month metrics) — never assumed.

## 3. SEO data import

`src/main/seo-data/` — `parse.js` (encodings, delimiters, JSON envelopes), `profiles.js` (dataset types, vendor
signatures, capability mapping), `normalize.js` (mapping, typed parsing, dedupe, redaction), `service.js` (analyze →
preview → commit, history, freshness, coverage). Vendors: Ahrefs, Semrush, DataForSEO, SerpApi, Majestic,
Screaming Frog, Sitebulb, GSC export, generic. Each becomes a Core tool `import.<vendor>` (kind `import`, read only,
`data.mode = snapshot`, quality partial) so the matcher can satisfy read-only historical requirements and never a
`live` one. Cookie jars, HAR captures, browser state, keys are refused; credential-like columns and values dropped.

**Add a vendor**: add an entry to `VENDORS` (types, header signatures, envelope) — catalog, UI strip, import tool and
readiness pick it up. **Add a dataset type**: add to `DATASET_TYPES` (fields, synonyms, key, capabilities).

## 4. Skill execution preview

`src/main/skill-runtime/` — `service.js` (`plan` / `start` / `cancel` / `history`), `analyzers.js` (registry:
`registerAnalyzer({ id, label, capabilities, dataset_types, outputs, run })`). Runs are deterministic (no AI, no
writes); each step records its source, mode (snapshot / backend / live) and evidence. Demo skills in
`skill-runtime/demo-skills` are installed with `DESKTOP_AGENT_SKILL_DEMO=1` (mock porter, no AI).

## 5. Missing backend contracts (Laravel, separate implementation)

| Contract | Needed for | Today |
|---|---|---|
| `seo.data_read` resource `gsc` (query × page × date rows, read-only) | Query/page analysis, cannibalization from live GSC | Only Planning V2 `gsc-status` site totals; query/page needs a GSC export import |
| GSC URL Inspection (read-only proxy) | `index.inspect` | Not available; skills fall back to knowledge only |
| GSC sitemaps list | `index.sitemaps` | Not available |
| Per-site GSC capability list in `gsc-status` (which reports are synced) | Precise capability badges | Derived from `metrics.available` / `daily.present_days` |
| Server-side storage of imported datasets (sync across devices, team sharing) | Multi-device | Imports stay local per SEO-OPS account under `userData/seo-data` |
| Crawl / HTTP status read resource | `website.crawl`, `website.http` live | Screaming Frog / Sitebulb import or manual evidence |
