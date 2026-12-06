# Native Manager — Desktop (SEO-OPS adapter)

Product-independent **Native Manager Platform** (dashboards, reports, editable templates, typed agent output and Plan Preview) with SEO-OPS as the first Product Adapter. See [docs/native-manager-platform.md](docs/native-manager-platform.md) for the Core contracts (Product Adapter, Typed Output, Template Registry, Plan lifecycle).

The Native Read Runtime below is unchanged. Electron + React client. It runs an **official native agent runtime on this machine** and gives it SEO-OPS data through the existing External Agent MCP server. The SEO-OPS server stays the single source of data, permissions and business rules; this app has no business logic and no database.

```
Electron renderer (React, sandboxed) ⇄ preload IPC allowlist ⇄ Electron main
  main ─ IPC with parent-owned deadlines ─▶ isolated ACP proxy process
  proxy ─ stdio / ACP v1 ─▶ `agy acp` (Google Antigravity CLI, unmodified, signed in by the user)
  agy ─ HTTPS MCP (Bearer read-only key, X-Site-Id) ─▶ SEO-OPS /api/v1/external-agent/mcp
```

## Run
```
npm install
npm test             # unit + mock-ACP lifecycle tests (no network, no AI)
npm start            # build renderer, start Electron
npm run start:mock   # dev only: adds the scripted "Mock ACP" provider (not an AI)
node test/e2e/electron-smoke.js <screenshotDir>         # Electron UI smoke test with mock agent + fake SEO-OPS
node test/e2e/electron-proxy-lifecycle.js <outDir>       # ACP timeout release + recovery
node test/e2e/electron-manager-e2e.js <outDir>           # Native Manager scenarios (synthetic fake backend + scripted mock agent)
```

## Prerequisites for the real provider (done by the user, never by the app)
1. Install Antigravity CLI from the official page (`https://antigravity.google/docs/getting-started?tab=cli`) and check `agy --version`.
2. Sign in once in a terminal with `agy` (or `agy acp --login`) using your own Google account. Credentials stay in the OS keyring managed by agy.
3. In SEO-OPS create a **Desktop Manager** connection (read-only `seo:analysis:read`, Manager-or-above user, include or exclude sites) — e.g. `php artisan external-agent:desktop-manager-create <user_id> --exclude=<site_id>` — and paste the key in the app's Settings. Older External Agent keys still connect, but without the Manager API the app shows Manager-only areas as unavailable (capability gaps). The key is encrypted with the OS keystore (Electron `safeStorage`) and is never shown to the renderer.

## Security rules enforced
- Renderer: `contextIsolation`, `sandbox`, no `nodeIntegration`, CSP, navigation and new windows blocked, preload exposes a fixed API only.
- Runtime: spawned with an argument array (no shell), isolated working directory under the app's user data, environment stripped of API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, …) so no paid API path is used, `--sandbox` on by default, `--dangerously-skip-permissions` never used.
- Lifecycle: ACP transport, sessions and pending SDK requests live in an isolated proxy process. Electron owns deadlines and can reject timeout/cancel/crash without waiting for the provider SDK to settle.
- Permissions: only the SEO-OPS read tools (`seo.site_list`, `seo.data_read`, `seo.context_prepare`, `seo.dataset_export`, `seo.dataset_read`, `connection.ping`) may be allowed; every other request (shell, files, URLs, other MCP tools) is rejected automatically.
- Every turn starts from a prompt the user typed. No background worker, no automatic follow-up.
- History is local, per SEO-OPS profile / site / provider (`<userData>/history/...`). A conversation is bound to one site and one provider.
- Implicit skills: the public discovery package (`AGENTS.md`, `seo-analysis/*`, sha256-checked) is copied into the session workspace; there is no skill picker and no `/skill`.
