# Market Research Step 1.5: Desktop integration contract

Status: **draft for coordination, 2026-12-18.** Documentation only. Laravel and Native Agent Core are unchanged.

This contract states how the Desktop takes part in Prepare Step 1.5:
- which skills it offers,
- which capabilities it can honestly report,
- how its imported SEO datasets reach the backend,
- how it runs the research agent.

It reuses what Desktop already ships and verified on 2026-12-18:
- Skills & Knowledge
- SEO data import
- the real AI skill run (`skill-runtime/ai-run.js`)

It targets the backend API in `addons/docs/modules/MARKET_RESEARCH_DESKTOP_INTEGRATION.md` (`market-research.api.v1`). The backend is local and not yet deployed.

| Layer | Owner | Contract ids |
|---|---|---|
| Backend workflow | Laravel `content-projects` | `market-research.api.v1`, `market-research.agent-input.v1`, `market-research.agent-output.v1`, `market-research.capability-probe.v1`, `seo-data.dataset.v1` |
| Desktop host | `desktop-agent` | `seo-skill-ecosystem.v1` tools, `seo-data` datasets, `SkillRunService` AI runs (this document) |
| Agent runtime | `native-agent-core` @ `f761012` | `createSession({profile, externalRunId, budget})`, `run() → outcome` |

## 1. Skill discovery

These Desktop APIs already exist in the main process. The IPC name is given in brackets.

| Need | API | Notes |
|---|---|---|
| Installed skills for a site | `skillEco.overview(siteId)` [`skillEco:overview`] | `skills[]` with `id, name, version, source, lifecycle`, plus the real readiness for that site |
| Skill detail and requirements | `skillEco.detail(skillId, siteId)` [`skillEco:detail`] | Requirements resolved against the site: `available`, `partial` or `missing`, and the selected source (`snapshot` or `backend`) |
| Knowledge for a task | `skillEco.knowledgeContext(skillId, {task, siteId, availableData, budget})` (main only) | Core `resolveKnowledgeContext`. Returns `{context, selected[], hash, budget}`; the hash is recorded with the run |
| Execution preview | `skillRun.plan(skillId, siteId)` [`skillRun:plan`] | Tools, sources and fallbacks; no AI |

**Rule MR-S1.** Step 1.5 uses at most one research skill per run, chosen by the Owner or by default.
- Recommended default: none until a market-research skill is ported.
- Fallback: `seo-plan` (AgriciDaniel/claude-seo, MIT) is the closest ported skill.

The skill's `knowledgeContext` is prepended to the backend `agent-input`; it never replaces the backend `rules`. Record `skill_id`, `skill_version`, `knowledge.hash` and `knowledge.tokens` in the output's `agent` block as `skill`, for example `agent.skill = {id, version, hash}`. The backend ignores unknown keys today. Making the field official is open question **Q1**.

**Rule MR-S2.** A skill is shown as *real* only when `source.repository` is set and `lifecycle` is `active`. The demo skills (`source: desktop-demo`) are labelled as mock fixtures, and Step 1.5 must not offer them.

## 2. Capabilities: Desktop taxonomy and backend keys

The backend lists for each research capability the Desktop taxonomy capabilities that satisfy it (`MarketResearchContract::CAPABILITIES[*].desktop`). Desktop reports the following:

| Backend capability | verified_by | Desktop source | How Desktop decides |
|---|---|---|---|
| `gsc` | server | `seo-ops.gsc-sync` (`search.performance`) | Not reported by Desktop; the server checks it. Desktop only shows the server value. |
| `google_drive` | server | — | Not reported. |
| `imported_research` | server | `import.*` datasets | Not reported. It becomes true when an `import` with a `seo-data.dataset.v1` envelope succeeds (section 3). |
| `keyword_volume_tool` | agent | `keyword.volume` / `keyword.research` from a **live** API tool only | `verified` only after a real test call of a connected paid tool. An imported Ahrefs or Semrush file is **not** this capability; it is `imported_research`. |
| `competitor_traffic_tool` | agent | `competitor.discovery` from a live API tool | Same rule as above. |
| `serp_snapshot` | agent | `serp.analysis` from a live API tool | Same rule as above. |
| `web_search`, `web_fetch`, `trend_tool` | agent | provider built-in tools | **Not available** in the verified no-tool profile (`skill-porting`) that Desktop uses for real runs. Report `unavailable`, never `verified`. Enabling them needs a Core profile with an audited web tool allow-list (open question **C1**). |

**Rule MR-C1 (probe).** At `claim` time Desktop sends `capability_probe` (`market-research.capability-probe.v1`) with one entry for each agent-verified capability:
- `status: verified` only with `tool_id` plus `evidence` from an actual successful call made in this claim.
- Otherwise `unavailable` (not connected or not supported) or `untested`.
- Never `verified` because a tool is merely registered, connected or declared.

**Rule MR-C2.** Imported snapshots satisfy *read-only* requirements in Desktop. Step 1.5 does not upload every dataset automatically: the Owner picks which datasets to attach (see section 3), and they become `IMP-*` citable sources.

## 3. Imported datasets → `seo-data.dataset.v1`

Desktop keeps file parsing, mapping, normalisation and dedupe; the backend keeps no second parser. The envelope is filled straight from the Desktop dataset meta (`seo-data/service.js` `commit()`):

| Envelope field | Desktop meta | Notes |
|---|---|---|
| `dataset.id` | `id` (`ds_…`) | Stable; reuse it on retry so the backend can deduplicate |
| `vendor`, `vendor_name`, `tool_id` | same | The vendors match `DATASET_VENDORS` exactly |
| `dataset_type`, `dataset_label` | same | The backend maps `keywords` and `organic_positions` to `keyword_volume_tool`, `competitors` to `competitor_traffic_tool`, `serp` to `serp_snapshot`, for gap analysis only |
| `site_id`, `domain` | same | Must belong to the research cluster (otherwise 422) |
| `subject` | `own` or `competitor` | Desktop has no `market` subject yet (gap **D3**) |
| `collected_at` | `collected_at` (date from the file name, the content or the Owner) | Required; must not be in the future |
| `imported_at`, `file_hash`, `rows`, `capabilities`, `warnings`, `note` | same | `rows` = total rows in Desktop |
| `mode` | always `snapshot` | The backend rejects anything else |
| `status` | `active` | Replaced datasets are not sent |
| `rows` (top-level list) | `seoData.rows(id)` sliced | Send the top N by the dataset's primary metric (Desktop uses `ROWS_PER_PACKET` = 12 for its own runs). The limit is open question **Q2** |

The send path is `POST market-research/import {session_ref, contract: "seo-data.dataset.v1", dataset, rows}`, and the response returns `source_ref: IMP-…`.

Desktop already drops secret-like columns at import (`api_key`, `cookie`, …) and rejects cookie or session exports. The backend checks again (`secret_detected`).

**Freshness.** Desktop's `freshness` (`fresh`, `aging`, `stale`) comes from each dataset type's `max_age_days`. The backend applies `max_source_age_days` for each section; on a conflict the backend wins. Desktop shows both.

## 4. Agent execution

### 4.1 Session

```js
const session = await agent.createSession({
  providerId: 'google-antigravity',            // or the Owner's selected provider with a verified profile
  profile: 'skill-porting',                    // no tools, no MCP; the host supplies all material
  background: true,
  externalRunId: `mr:${session_ref}:${attempt}`, // ties provider events/outcomes to the backend session
  budget: { maxTurns: 3, maxToolCalls: 1, maxDurationMs: 15 * 60 * 1000, maxConsecutiveErrors: 1 },
});
const r = await session.run({ prompt, model }); // model = AI Providers selection for this provider
```

- `maxToolCalls: 1`, not 0. Core checks `toolCalls >= max` before every turn, so 0 refuses the first turn with `budget_exceeded`. This was observed in the real run on 2026-12-18 before any prompt was sent. The no-tool guarantee comes from the profile.
- `maxTurns: 3` allows one research turn plus up to two repair turns after a backend 422 (`details.validation.issues`, sent back in the same session). This is the same pattern the Desktop skill porter uses.
- `model` is validated by Core against the session catalog. Desktop's model picker reads the same catalog prompt-less (`session/new` with `budget: {maxTurns: 0}`).
- Desktop holds the backend `lease_token` in the main process only. It is never put in a prompt.

### 4.2 Prompt assembly (host)

1. Skill knowledge (section 1), marked as background expertise.
2. Backend `input` (`agent-input.v1`): `required_sections`, `claim_types`, `rules`, `citable_sources`, `imported_data`, `input`, and `output_contract`.
3. Evidence packets from the backend `SYS-*` and `IMP-*` sources, rendered as `REF k=v; …` rows. This is the same pattern as Desktop's `E<n>#<row>` packets, except that the refs are the backend's.
4. An instruction to answer with pure `market-research.agent-output.v1` JSON.

### 4.3 Outcome mapping (Core `outcome.status` → Desktop action → backend)

| Core outcome | Desktop action | Backend call |
|---|---|---|
| `completed` and the JSON parses | Desktop pre-check (4.4), then `submit` | `submit` |
| `completed` but the JSON is invalid | One repair turn in the same session | — |
| `budget_exceeded` | Stop and keep the lease; show "Vượt ngân sách" | none (the lease expires) |
| `quota_exhausted` | Stop; show provider quota; the Owner may switch the model or provider | none |
| `permission_denied`, `security_violation` | Stop; report as a security incident; do not retry automatically | none |
| `provider_disconnected`, `timeout` (`retryable: true`) | One retry with a new attempt id while the lease is valid | none, or `claim` again |
| `cancelled` | Stop | none |

Desktop stores every turn's `outcome` with the run, using the same record shape as `SkillRunService` AI runs:
- `externalRunId`
- `outcomes[]`
- `budget` (from `session.budgetStatus()`)
- `context.knowledge`
- `tool_calls[]` (host reads)
- `verification`

### 4.4 Host pre-check before submit

Desktop runs the same independent check it uses for skill runs (`ai-run.js verify`), adapted to backend refs:
- Every `evidence_refs` entry exists in `citable_sources` or `sources[]`, or is a `section/key` reference.
- `data` values that cite an `IMP-*` or `SYS-GSC-*` row match the supplied rows (numbers within 1%).
- Numbers in `statement` that appear in no supplied row and in no cited external source are flagged. A flagged finding is shown to the Owner during review; the submit is not blocked, because the backend validator decides that.
- `capabilities_missing` ⊇ the capabilities the probe did not verify.

## 5. Desktop implementation status (2026-12-18)

| # | Item | Status |
|---|---|---|
| D1 | Prepare Step 1.5 screen (Prepare → Cài đặt, between Industry Context and Website Direction): discovery, one-click start/refresh, live progress, review (sections, claim types, sources, gaps), per-gap acknowledgement with `gaps_hash`, approve / request changes / reject / cancel, history, version compare, export (files + Drive) | **Done**: `src/renderer/views/MarketResearchView.jsx`, Prepare stepper and Overview |
| D2 | Main-process runner: discover → import → gsc-queries → probe → claim → research → host pre-check → submit, with repair loop (≤ 2) | **Done**: `src/main/market-research/{service,contract,agent}.js`, IPC `mr:*`, preload `marketResearch` |
| D3 | `subject: market` option in the SEO data import wizard | Open. The runner passes the dataset's own `subject` when it is own, competitor or market, and `own` otherwise. |
| D4 | Attach imported datasets to a research session (section 3) | **Done**: dataset checkboxes in discovery; the runner calls `import` with `seo-data.dataset.v1` (top 200 rows by primary metric, 30 in the prompt); duplicates are reported by the backend `duplicate` flag |
| D5 | Probe for live paid tools (`keyword_volume_tool` …) | Open. A connected tool is declared `untested`; with no connection it stays `unavailable` with `fallback: imported_research` when an import covers it. |
| D6 | Approved research → Direction and Strategy | **Done**: `industry-direction-payload.js` passes only the current approved compact snapshot plus the backend `consumer_rules`; `foundation.js` adds it to the Orientation and Master Strategy draft payloads; `confirmDirections` maps a 423 / `market_research_required` to a Vietnamese message (enforce mode only) |

Gate: the UI shows the backend `gate_mode`. In `advisory` Step 1.5 is labelled KHUYẾN NGHỊ and never blocks later steps.

## 6. Questions and missing contracts

| # | Owner | Resolution |
|---|---|---|
| Q1 | Backend | **Resolved without a backend change.** The output `agent` block accepts scalar fields (≤ 120 chars). The host sets `skill_id`, `skill_version`, `knowledge_hash` and `run_id` (= Core `externalRunId` `mr:<session_ref>:<run_id>`). |
| Q2 | Backend | **Resolved.** `import` accepts up to 5000 rows. Desktop sends at most 200, ranked by the dataset's primary metric. |
| Q3 | Backend | **Resolved.** `gsc-queries` exists. Desktop calls it for up to 3 sites with the top 20 imported keyword terms, only when `gsc` is verified by the server. |
| Q4 | Backend | **Resolved.** The lease is 90 minutes; the Core budget is 20 minutes (`maxTurns 4`, `maxToolCalls 12`, `maxConsecutiveErrors 2`). |
| C1 | Core | **Handled on the Desktop side, not verified on real Antigravity yet.** Restricted profile plus one `network`-only allow rule (no file, shell or write operations); a probe turn marks `web_search` / `web_fetch` verified only if Core recorded an allowed, completed network call with a search / URL resource. If the real provider refuses, the capability stays unverified and the research reports missing evidence. A Core-verified web profile would still be better. |
| C3 | Core | Open: `maxToolCalls: 0` blocks the first turn. Desktop uses 12. |

## 7. Evidence that the building blocks work

Real run, 2026-12-18, see `D:\AI-Workspace\docs\seo-ops\SEO-OPS-Native-Agent-Integration\reports\SEO-OPS-Desktop-Real-AI-Skill-Run-2026-12-18.md`:
- Antigravity and a model chosen in the UI
- the real `seo-plan` ported by the agent
- synthetic datasets through the import pipeline
- a two-turn session with `externalRunId`, budget and outcomes
- host-verified citations, with and without the skill

Mock end-to-end, 2026-12-18 (`test/e2e/electron-market-research-e2e.js`, mock ACP research agent, no AI): 15/15. The run covers discovery with the real `seo-plan`, web calls through Core's permission gate, the repair loop, review, gaps, approval, export, refresh with comparison, request changes and resume, history, and the Direction hand-off.

## 8. Review tools: known limits (2026-12-19)

**External context selection limit.** One "Audit again" item and one copied prompt carry at most **40 context items** (`contextItems(..., { max: 40 })` in `src/main/market-research/review.js`). Items alternate between the selected documents (round-robin) until the limit, so with two documents each gets up to 20. A reused `web_sources` dataset contributes at most its first 40 rows. Items past the limit are not sent and the AI cannot cite them. To audit against specific items of a large document, import a smaller excerpt as its own context (pasted text or Markdown) and select only that. Site-scoped contexts are offered only for findings of those sites. Removed contexts stay readable for queued items and history. The audit prompt lists only the refs that were sent, and the host rejects any other ref.

**Google Drive shared files.** SEO-OPS Drive uses the `drive.file` scope. It can only see files that SEO-OPS created itself, inside the Owner's chosen root folder. It cannot open a file that someone else owns and shared, such as the Pilot 01/02 contexts (owner trungtien1993, shared read-only), even after the Owner's Drive is connected. In the External Context "Drive" mode the Owner downloads the file and imports the local copy (`access: local_fallback`). The Drive file ID and URL are kept as provenance; content and dates come from the copy. Direct access would need a broader scope (`drive.readonly`) or the Google Picker, and neither is planned. The Desktop does not read Drive itself: Drive reads and writes stay in the backend `GoogleDriveStorage` contract.

**Acceptance (production, 2026-12-19).** Real Drive storage passed S0–S8: upload, no duplicate, update, read/download with MD5, change detection, incremental sync, token refresh and root confinement. Both pending session exports reached Drive with `index.json`. One finding was re-audited twice with Antigravity: `needs_evidence`, advisory, backend unchanged. The second run, after the interleave fix, cited items from both Pilot contexts.

## 9. Review stabilization (2026-12-19)

**Selective audit provider.** "Audit lại (N)" runs on the global **Agent Provider** and the model selected for it in Provider settings. The renderer sends the provider id; `MarketResearchReview.auditProvider` refuses a missing one (`provider_required`) or one without a Market Research security profile (`provider_unsupported`, today only Antigravity and OpenCode). It never falls back to the research provider or to any other provider. The batch, each audit record, the running badge and the result line show the provider and model that actually ran. A failure or stop ends the batch as `failed`/`cancelled`, clears the running state, names the provider in the error and keeps the queue, objections, context selections and RPT reports. Core security checks are unchanged: an Antigravity CLI version that Core has not tested is still refused.

**External investigation prompt.** The market comes from `research_market` (else Industry Context `core.identity.market`), shown as e.g. "Việt Nam (VN)". Industry Context is rendered as readable text ordered by relevance to the finding, cut at item boundaries (never as clipped JSON). The global research summary is left out; the section summary stays. GSC covers the finding's websites, or every cluster website for a market-wide finding (compact per site plus a cluster total and monthly totals), with exact periods: windows end at `gsc_window.end`, and each 28/90-day window is compared with the window of the same length right before it. A "Phạm vi dữ liệu" block separates **omitted** data (in the snapshot and in the JSON evidence packet) from **missing** data (not in the snapshot). Search-result pages are flagged as snippets. The brief carries 13 mandatory evidence rules (no invented figures or URLs, open every source, keep exact values/units/country/period, estimates vs measured facts, snippets are not verification, tables need no prose quote, never divide GSC impressions by search volume, search demand is not B2B purchase demand, no cannibalization from overlapping categories, no traffic-decline causes without evidence, report gaps and conflicts, fewer reliable findings, full plain-text URLs).

**Evidence packet.** Each finding carries the full GSC of its scope (`gsc`), the packet carries `gsc_periods` and the structured Industry Context. The finding actions are a split button: "Sao chép prompt", and the arrow "Tải file bằng chứng (.json)".

**E2E hooks (mock agent only).** With `DESKTOP_AGENT_MR_MOCK_AGENT` set, `DESKTOP_AGENT_MR_MOCK_PROVIDERS=1` runs any selected provider on the mock agent (no AI), and `DESKTOP_AGENT_MR_MOCK_FAIL_PROVIDERS=<ids>` makes those providers fail at session start. Without the mock agent both are ignored.

**Start and Resume use the same rule.** "Bắt đầu nghiên cứu", "Làm mới nghiên cứu" and "Chạy agent cho phiên này" send the global Agent Provider (`providerId`) to `mr:start` / `mr:resume`. The service (`selectProvider`) refuses a missing provider (`provider_required`) or one without a verified Market Research profile (`provider_unsupported`) **before** the backend opens a session, and never falls back to the configured default (`google-antigravity`) or to the provider of an earlier run. The model is read from that provider's AI Providers preference. The Research tab's discovery describes the selected provider (`mr:overview` with `providerId`: label, model, `supported`, `selected_by: 'agent_provider'`), and the buttons are disabled with a banner when it cannot run. A provider that Core refuses at session start fails the run honestly (status `failed`, provider recorded); the session stays open so the Owner can switch provider and resume. Core security checks are unchanged. Read-only callers without `providerId` (Prepare overview, matrix) still see the configured default.

## 10. Tool readiness, SERP Quick Audit and evidence-gated re-audit (2026-12-19)

**Backend actions (content-projects, `market-research` workflow).** `GET tools` lists the SEO-OPS API Connections that can supply research capabilities: provider, label, capabilities, `configured`, `active`, status label, `connection_id`, usage label and the API Connection page path (`config_path`). It never returns keys. A connection is never reported as "verified". `POST serp-quick-audit` (`session_ref`, `queries` 1–3, optional `gl` / `hl` / `device` / `location`, `dry_run`) reuses the Owner's existing SerpApi SERP rank connection. Its `dry_run: true` reads only the free account endpoint and returns the plan: requests, config and searches left. Without `dry_run`, it runs one search per query. Each result is normalized as `seo-ops.market-research-serp-evidence.v1`: query config, provenance (search_id, timestamps, google_url, json_endpoint without the key), organic results, and SERP features marked `present` (count + sample) or `not_observed`. `not_observed` means absent from this one fetch, never "absent in the market". Unknown top-level blocks are listed as `present_unparsed`. Errors are redacted. Before this change the SerpApi integration kept only organic results plus metadata.

**Desktop.** `mr:tools(siteId, ref)` combines API Connections, Desktop web tools, Quick Audit checks (`userData/market-research/tool-checks.json`, provider → connection id, last result; no credentials), SERP evidence, imports attached to the session and linked context. From these it builds the bar: green = verified by a successful Quick Audit, or evidence on hand; yellow = connected but untested, new, or last check failed; red = required by a finding and unavailable, with the count of blocked findings; gray = not required. A connection id seen for the first time is reported once in `new_connections`, with the Quick Audit offer. `mr:quickAuditPlan` / `mr:quickAudit` show the usage first, then store each result as `SERP-<hash>` with provenance in the audit state, together with a Quick Audit record (requests used, searches left, affected and unlocked findings). They never start research or an AI audit. `mr:linkEvidence(ref, finding, contextIds)` links External Context to one finding as Owner-supplied, unverified evidence.

**Evidence-gated re-audit.** A `missing_evidence` finding whose gap names a capability stays blocked until one of these exists:
- SERP evidence (for `serp_snapshot`);
- an import attached to the session with a matching dataset type;
- linked context.

A connection alone never unlocks a finding. A blocked finding cannot be queued. A queued finding that becomes blocked stays in the queue with its counterargument, but is skipped by "Audit lại". When every queued finding is blocked, "Audit lại" is refused. SERP evidence is added to the audit prompt for SERP findings and for findings in the search-intent and competitor sections. The renderer shows the blocked state and its actions on the finding: configure, Quick Audit, import data, link context.

**Compact audit result.** The result shows the latest conclusion, claim type and confidence, "Tư vấn · chưa áp dụng", provider/model, key new evidence and unresolved requirements. The original conclusion, full counterargument, reasoning, citations and earlier audits sit in collapsed sections, with nothing stored shortened.

**Tests.** `MarketResearchToolAccessTest` (backend, Http fake). `market-research-review.test.js` (readiness, blocked, failed/successful Quick Audit, unlocks). `electron-market-research-tools-e2e.js` (TL1–TL10, fake SEO-OPS; no real search). `MOCK_SERP_GAP` in the Owner note makes the mock agent add one SERP finding.

**Tool readiness ≠ evidence sufficiency (2026-12-19, after the first real Quick Audit).** The colour describes the tool. `tool_verified` is true only after a successful Quick Audit on the same connection. Evidence is described separately by `coverage` (per capability) and `sufficiency` (per unlocked finding): `none`, `sample` (n SERP queries at one location/device/moment, plus n imported snapshots) or `owner_context` (linked context, unverified). Neither is ever reported as complete. Unlocking a finding means it now has evidence to audit with, not that the gap is closed. The Quick Audit record carries `coverage`. The SERP text in the audit prompt says it is a sample that does not represent the market. A feature present without content (for example AI Overview, which needs a separate request) is labelled as such.

**Fail closed.** When the session cannot be read (for example HTTP 429 from the 60/min external-agent limit, or saturated php-fpm workers), readiness returns `requirements_unknown` with `session_error`. The bar shows "Chưa xác định", never "Không cần" and never "nothing blocked", and the renderer keeps the last known blocked state. When API Connections cannot be read, the tool detail says so. Queueing and "Audit lại" read the session themselves, so they refuse rather than unlock.

**Real smoke test.** `test/e2e/electron-market-research-serp-smoke-prod.js` runs on a copy of a Desktop profile. Without `MR_SMOKE_RUN=1` it only shows the free plan. With it, it makes exactly one search after checking the plan is 1 request.

## 11. Agent-driven SERP Quick Audit (2026-12-19)

The default Quick Audit is now an agent run. The manual query form moved under "Nâng cao: tự nhập truy vấn".

- **Provider.** The global Agent Provider and its selected model, through `MarketResearchService.selectProvider` (no fallback; `provider_required` / `provider_unsupported` refuse before any call). Runs on the existing `researchAgentFactory` / Native Agent Core session; no new runtime.
- **Tool.** Desktop's research MCP server (`research-tools/mcp-server.js`) started with only `serp_search` (`startResearchMcp({ serp })`). `appToolsFor(name, { web: false, serp: true })` maps it to capability `serp.search`; the one permission rule is `market-research-serp-quick-audit` = allow `app` on `serp.search`, `interactive: false`, profile `restricted`. Web search/fetch, files, shell and other tools are not available.
- **Budget.** At most `SERP_AGENT_MAX` = 3 real searches per run (also capped by the credits SEO-OPS reports). A real call counts before it is sent, including failed ones. Further calls are refused with `budget_exhausted`. Core budget: 3 turns, 10 tool calls, 10 minutes.
- **Reuse.** A query already stored for the session with the same gl/hl/device is returned from `serp[]` for free (`reused: true`). Each real search uses the existing backend action `serp-quick-audit` with one query; no backend change.
- **Input.** Findings whose requirement is `serp_snapshot`, the relevant Industry Context, the cluster's GSC queries (impressions, clicks, best position, sites), stored SERP evidence and the budget.
- **Output.** Contract `seo-ops.market-research-serp-audit.v1`: chosen queries, per finding observations that cite only stored `SERP-` refs, `sufficiency` (`sample` | `none`) and `remaining_gaps` (required). One repair turn; unknown refs are never accepted.
- **Record.** `audit-state.serp_audits[]`: provider/model, budget counters, every call (query, reason, searched / reused / refused / failed), refs, result (`advisory: true`, `applied: false`), coverage and findings unlocked. Evidence is saved as each search returns, so a failed or stopped run keeps it. Findings are never rewritten, nothing is approved, no research run starts. One agent job per session: re-audit and Quick Audit refuse each other (`conflict`).
- **Kiểm tra kết nối.** `serpConnectionCheck` is deterministic: the dry run reads the SerpApi account through SEO-OPS (0 searches, no AI). A pass makes the tool ready (green, `tool_verified`), but unlocks no finding: only stored evidence does.
- IPC: `mr:serpAgentAudit`, `mr:serpConnectionCheck`; events `marketResearch.serpAudit`.

## 12. Shared API Capability & Evidence layer (2026-12-19)

Desktop Quick Audit uses the SEO-OPS `api-evidence` workflow (`api-evidence.api.v1`, addons `1aa55c2a`,
`docs/modules/API_CAPABILITY_EVIDENCE.md`) through `src/main/market-research/api-evidence.js`. Not deployed yet:
production answers `workflow_unavailable`, and Desktop then behaves exactly as in §11.

- **Client.** GETs are cached for 60 s and identical in-flight requests share one call. After an unreadable answer
  Desktop waits 60 s before asking again (10 min when the workflow is missing); "Làm mới" clears both. No timer polls.
  States: `available`, `unavailable` (older backend), `unknown` (unreadable), `untested`.
- **Readiness.** `tools` rows carry `capability_tags`. A server `verified` tag makes the tool green, `failed` wins over
  an older local success, `declared`/`discovered`/`stale` stay yellow, and a `*` unknown tag gives "Chưa xác định".
  A verified tool is not evidence: findings unlock only on stored, citable evidence.
- **Evidence across Desktops.** Evidence the server stores for a session (`consumer_ref` = session ref) is mirrored
  locally with its server ref. Local-only SERP evidence from an older backend is uploaded once through `recover`
  (dry run first); rejected items are marked and not retried.
- **Freshness.** SERP and Trends evidence is reused only before `fresh_until` (else `retrieved_at` + 7 days). Stale
  evidence stays citable as a dated sample and is counted as `stale`; a new request replaces it.
- **Quota.** The agent budget is min(3, plan credits, server daily cap remaining). `api_quota_exceeded` stops the run's
  real requests at once ("Chưa xác định / vượt giới hạn"), is logged as `refused_quota` and never retried; a reuse at 0
  requests is still allowed. The manual form records it as `refused`, not as a connection failure.
- **Trends.** When the SerpApi row has a usable `trend_tool` tag, the agent also gets `trend_search`
  (`trends.search`, TIMESERIES or RELATED_QUERIES) inside the same 3-request budget. TRD evidence is relative interest
  0–100 for a region and period, never volume.
- **Capability discovery.** When `discovery-task` is due, "Khám phá chức năng (agent)" runs the selected Agent Provider
  with only `web_fetch`, limited to the task's documentation hosts (no search, no API call). Proposals are checked
  locally (taxonomy, no `derived:`, https docs) and posted once; the server keeps them `discovered`, never verified.
- **Kept local.** Counterargument queue, audit batches, revision history and the advisory status stay on Desktop.
