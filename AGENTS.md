# SEO-OPS Native Agent Workspace

- Use `D:\Projects\seo-ops\desktop-agent` as the primary working directory for `trung8356621/seo-ops-desktop-agent`. `D:\work\desktop-agent` remains the backup checkout.
- Prefer current local/workspace source over Git history. Do not inspect history, remotes, or branches unless the task requires it.
- Keep changes minimal and task-scoped. Do not refactor unrelated code or commit unless explicitly requested.
- Inspect only directly relevant files, classes, services, and symbols. Do not scan or index all of `D:\work`, this repository, or all addons.
- Exclude bulk reads of `node_modules`, `vendor`, `dist`, `build`, caches, backups, and runtime transcripts.
- Use `D:\Projects\seo-ops\addons` and `D:\Projects\seo-ops\client` only when an API contract must be checked.
- Reuse reports in `D:\AI-Workspace\docs\seo-ops` before rediscovering architecture, especially the latest Native Agent reports.
- Shared handoff root: `D:\AI-Workspace\docs\seo-ops\SEO-OPS-Native-Agent-Integration` (the existing equivalent of `Native-Agent`). At task start read `CURRENT_TASK.md` and `CURRENT_STATE.md`; consult `DECISIONS.md`, `BUG_REGISTER.md`, `PROVIDER_STATUS.md`, or linked reports only as needed.
- Update `CURRENT_TASK.md` at material checkpoints and before handoff. Record implementation, technical verification, Owner E2E status, blockers, files/commit, and the exact next step. Do not mark complete without evidence.
- Keep shared handoff files concise; store detailed reports under `reports/` and sanitized artifacts under `evidence/`. Never store secrets, credentials, tokens, cookies, or private session identifiers.
- Never read secrets, credentials, or authentication tokens.
- Test policy (Owner decision, 2026-12-30): run the focused tests for what the change affects, not the full regression after each fix. Work in this checkout; no clone, worktree, temporary source copy, Docker or new environment is required. When a check needs the backend database, use PostgreSQL; use MySQL only to verify compatibility between the two engines. See `D:\Projects\seo-ops\AGENTS.md`.
- For coding tasks, follow the global `compact-coding` skill; report files changed and checks run with `Verify: PASS / FAIL`.
