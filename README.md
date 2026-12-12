# Native Manager — Desktop (SEO-OPS)

Electron + React desktop app for SEO-OPS Managers. It runs **official native AI runtimes on the user's machine**
(ACP providers: Google Antigravity `agy acp`, OpenAI Codex, OpenCode; plus the model-free "SEO-OPS dữ liệu" provider)
and gives them SEO-OPS data through the External Agent MCP server. Product-independent Native Manager Platform with
SEO-OPS as the first Product Adapter: [docs/native-manager-platform.md](docs/native-manager-platform.md).

## Role in SEO-OPS

| Repo | Role |
| --- | --- |
| `omnichannel-client` | Laravel 12 application shell + `App\Core` runtime, External Agent MCP / Manager API |
| `omnichannel-addons` | Business addons (SEO, Content, Content Projects, Keyword Foundation, …) |
| `desktop-agent` | Native Manager Desktop (Electron) — native AI providers, Keyword Foundation Survey |
| `seo-ops-semantic` | Python semantic engine — embeddings, keyword grouping |

The server (PostgreSQL) stays the source of truth for data, permissions and business rules. Desktop workflows:
Keyword Foundation Survey (`src/main/adapters/seo-ops/foundation*.js`, local SQLite research workspace synced to the
server ledger) and Content Project execution (`content-execution.js`).

```
Electron renderer (React, sandboxed) ⇄ preload IPC allowlist ⇄ Electron main
  main ─ IPC with parent-owned deadlines ─▶ isolated ACP proxy process
  proxy ─ stdio / ACP v1 ─▶ provider CLI (agy / codex / opencode, unmodified, signed in by the user)
  provider ─ HTTPS MCP (Bearer key, X-Site-Id) ─▶ SEO-OPS /api/v1/external-agent/mcp
```

## Requirements

Node 20+, Windows/macOS/Linux desktop; a provider CLI signed in by the user; a SEO-OPS Desktop Manager connection.

## Run and test

```bash
npm install
npm test             # unit + mock-ACP lifecycle + Keyword Foundation regression (no network, no AI)
npm start            # build renderer, start Electron
npm run start:mock   # dev only: adds the scripted "Mock ACP" provider (not an AI)
node test/e2e/electron-smoke.js <screenshotDir>          # UI smoke with mock agent + fake SEO-OPS
node test/e2e/electron-proxy-lifecycle.js <outDir>        # ACP timeout release + recovery
node test/e2e/electron-manager-e2e.js <outDir>            # Native Manager scenarios (fake backend + mock agent)
node test/e2e/electron-content-planning-e2e.js <outDir>   # Content Planning flow (mock)
```

## Release to the Manager machine

The app runs from source: `npm run build`, then restart it (`npm start`). Deploy backend changes that a new
Desktop version needs **before** switching the Desktop. Back up the user-data profile first (without `seo-ops-key.bin`).

## Provider setup (done by the user, never by the app)
1. Install the provider CLI from its official page (e.g. Antigravity `agy`, `https://antigravity.google/docs/getting-started?tab=cli`; OpenAI Codex; OpenCode) and check its `--version`.
2. Sign in once with your own account (e.g. `agy acp --login`). Credentials stay with the provider CLI.
3. In SEO-OPS create a **Desktop Manager** connection (read-only `seo:analysis:read`, Manager-or-above user, include or exclude sites) — e.g. `php artisan external-agent:desktop-manager-create <user_id> --exclude=<site_id>` — and paste the key in the app's Settings. Older External Agent keys still connect, but without the Manager API the app shows Manager-only areas as unavailable (capability gaps). The key is encrypted with the OS keystore (Electron `safeStorage`) and is never shown to the renderer.

## Structure

`src/main` (Electron main: `acp/` proxy, `adapters/seo-ops/` product adapter, `store/` SQLite + settings, providers) ·
`src/renderer` (React UI) · `test/` (node tests, fixtures, e2e) · `docs/`.

## Security
- Renderer: `contextIsolation`, `sandbox`, no `nodeIntegration`, CSP, navigation and new windows blocked, preload exposes a fixed API only.
- Runtime: spawned with an argument array (no shell), isolated working directory under the app's user data, environment stripped of API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, …) so no paid API path is used, `--sandbox` on by default, `--dangerously-skip-permissions` never used.
- Lifecycle: ACP transport, sessions and pending SDK requests live in an isolated proxy process. Electron owns deadlines and can reject timeout/cancel/crash without waiting for the provider SDK to settle.
- Permissions: only the SEO-OPS read tools (`seo.site_list`, `seo.data_read`, `seo.context_prepare`, `seo.dataset_export`, `seo.dataset_read`, `connection.ping`) may be allowed; every other request (shell, files, URLs, other MCP tools) is rejected automatically.
- Chat turns start from a prompt the user typed. Background work is limited to user-started jobs (Keyword Foundation Survey batches + sync, queued Content Project execution).
- Local data is SQLite (`src/main/store/local-db.js`; legacy JSON history is imported once). A conversation is bound to one site and one provider.
- Implicit skills: the public discovery package (`AGENTS.md`, `seo-analysis/*`, sha256-checked) is copied into the session workspace; there is no skill picker and no `/skill`.

## Documentation

[docs/native-manager-platform.md](docs/native-manager-platform.md) · [AGENTS.md](AGENTS.md) (rules for AI agents).
