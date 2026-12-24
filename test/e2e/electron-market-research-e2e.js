'use strict';
/*
 * Prepare Step 1.5 — Market Research E2E (real Electron UI + main process + Native Agent Core f761012) against the
 * synthetic SEO-OPS fake server. The research agent is the MOCK ACP agent (test/fixtures/mock-research-agent.js):
 * NOT a model, no provider quota. Core still runs the real session (restricted profile, permission rules, budget,
 * externalRunId, outcomes) and the mock's web calls go through Core's network permission gate.
 *
 * Optionally reuses a COPY of a previous real-AI profile (REAL_AI_USER_DATA_SRC) so the real ported community skill
 * (claude-seo · seo-plan) and the synthetic datasets imported through the real pipeline are discovered. The copy is
 * discarded afterwards; the source profile is never modified.
 *
 * MR_REAL=1 (final acceptance only, uses quota): no mock agent; the Owner's existing Antigravity sign-in runs the
 * research (probe + research turn, at most 2 repair turns, budget 4 turns / 12 tool calls). Accounts are never logged out.
 *
 * Usage: node test/e2e/electron-market-research-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const REAL = process.env.MR_REAL === '1';
const MOCK = path.join(__dirname, '..', 'fixtures', 'mock-research-agent.js');
const FX = path.join(__dirname, '..', 'fixtures', 'seo-import');
const FILES = ['ahrefs_site7.test-organic-keywords_2026-12-10.csv', 'semrush_keyword-magic_balo_2026-12-05.csv', 'generic_competitors.csv', 'gsc_query-page_2026-12-01.csv'];

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'market-research-e2e'));
  const exportDir = path.join(outDir, 'export');
  fs.mkdirSync(exportDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-mr-'));
  const src = process.env.REAL_AI_USER_DATA_SRC;
  const reused = !!(src && fs.existsSync(path.join(src, 'skill-ecosystem')));
  if (reused) for (const d of ['skill-ecosystem', 'seo-data', 'settings.json', 'seo-ops-key.bin', 'native-manager.sqlite']) if (fs.existsSync(path.join(src, d))) fs.cpSync(path.join(src, d), path.join(userData, d), { recursive: true });
  const server = await start(Number(process.env.REAL_AI_PORT || 0), { log: [] });
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, ...(REAL ? {} : { DESKTOP_AGENT_MR_MOCK_AGENT: MOCK }), DESKTOP_AGENT_MR_EXPORT_DIR: exportDir, ...(REAL ? {} : { DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1', DESKTOP_AGENT_MR_MOCK_FAIL_PROVIDERS: 'google-antigravity' }), ...(REAL ? {} : { DESKTOP_AGENT_FAKE_WEB: path.join(__dirname, '..', 'fixtures', 'fake-web.js') }) },
  });
  const R = { started_at: new Date().toISOString(), reused_profile: reused, agent: REAL ? 'google-antigravity (REAL inference)' : 'mock-acp (NOT a model)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 400)); };
  let page;
  const shot = async (name, loc) => { await (loc || page).screenshot({ path: path.join(outDir, name) }); };
  const agent = (fn, ...args) => page.evaluate(fn, ...args);
  const mr = () => page.locator('[data-mr-view]');
  const waitRun = async (status, timeout = REAL ? 25 * 60000 : 120000) => {
    await page.locator('[data-mr-progress]:not([data-mr-progress="running"])').waitFor({ timeout });
    const got = await page.locator('[data-mr-progress]').getAttribute('data-mr-progress');
    if (got !== status) { await shot(`M98-run-${got}.png`).catch(() => {}); throw new Error(`research run ended as ${got}: ${await page.locator('[data-mr-run-error]').innerText().catch(() => '')}`); }
  };
  try {
    await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(String(u)); }; });
    page = await app.firstWindow();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});

    // Connect (reused profiles may already be connected).
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 }).catch(() => {});
    if (!(await page.locator('.who .pill-ok').isVisible().catch(() => false))) {
      await page.locator('.settings input').nth(0).fill(base);
      await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
      await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    }
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="site"]').selectOption('7');

    // Import datasets through the real pipeline when the profile has none.
    const ds = await agent(() => window.agent.seoData.list(7));
    const dsList = ds.ok ? (Array.isArray(ds.data) ? ds.data : (ds.data.datasets || [])) : [];
    R.datasets_before = dsList.length;
    if (!dsList.length) {
      await page.locator('[data-nav="skills"]').click();
      await page.locator('[data-se-tab="data"]').click();
      for (const f of FILES) {
        await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, path.join(FX, f));
        await page.locator('[data-act="data-import"]').click();
        await page.locator('[data-act="data-pick"]').click();
        await page.locator('[data-se="data-wizard"][data-step="1"]').waitFor({ timeout: 15000 });
        await page.locator('[data-act="data-preview"]').click();
        await page.locator('[data-se="data-wizard"][data-step="2"]').waitFor({ timeout: 15000 });
        await page.locator('[data-act="data-commit"]').click();
        await page.locator('[data-se="data-wizard"][data-step="3"]').waitFor({ timeout: 15000 });
        await page.locator('[data-act="data-done"]').click();
      }
    }

    // ---- Open Prepare → Step 1.5 -----------------------------------------------------------------------
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="settings"]').click();
    await page.locator('[data-prepare-step="market-research"]').click();
    await mr().waitFor({ timeout: 30000 });
    await page.locator('[data-mr-discovery]').waitFor({ timeout: 30000 });
    await shot('M01-step-1-5-discovery.png');
    // The Owner note goes into the backend session when it opens, so it is typed before the first Start.
    await page.locator('[data-mr-notes]').fill(REAL ? 'Tập trung balo laptop văn phòng.' : 'Tập trung balo laptop văn phòng. MOCK_INVALID_FIRST');

    // ---- Start runs only on the global Agent Provider (mock: OpenCode/Antigravity run on the mock agent) ---------
    // The isolated profile is not signed in, so the selector lists the providers disabled: set the value the way the
    // Owner's signed-in Desktop has it. Antigravity is refused like Core refuses an unverified CLI.
    const RUN_PROVIDER = REAL ? (process.env.MR_E2E_PROVIDER || 'google-antigravity') : 'opencode';
    const pickProvider = (id) => page.evaluate((v) => { const el = document.querySelector('[data-scope="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }, id);
    await page.locator('[data-scope="provider"] option[value="opencode"]').waitFor({ state: 'attached', timeout: 30000 });
    await pickProvider('');
    await page.locator('[data-mr-run-blocked]').waitFor({ timeout: 10000 });
    const noneBlocked = { disabled: await page.locator('[data-mr-act="start"]').isDisabled(), banner: await page.locator('[data-mr-run-blocked]').innerText() };
    await shot('M02b-start-blocked-no-provider.png', page.locator('[data-mr-discovery]'));
    let agyFail = null;
    if (!REAL) {
      await pickProvider('google-antigravity');
      await page.locator('[data-mr-run-provider="google-antigravity"]').waitFor({ timeout: 10000 });
      await page.locator('[data-mr-act="start"]').click();
      await page.locator('[data-mr-act="resume"]').waitFor({ timeout: 60000 });
      const ovF = await agent(() => window.agent.marketResearch.overview(7));
      const refF = ovF.data.cluster.open_session && ovF.data.cluster.open_session.session_ref;
      const runsF = refF ? (await agent((r) => window.agent.marketResearch.runs(r), refF)).data : [];
      const errF = runsF[0] && runsF[0].error;
      agyFail = { status: await page.locator('[data-mr-progress]').getAttribute('data-mr-progress'), run_provider: runsF[0] && runsF[0].provider && runsF[0].provider.id, error: errF ? String(errF.message || JSON.stringify(errF)).slice(0, 200) : null, open_session: !!refF, resume_offered: await page.locator('[data-mr-act="resume"]').count() };
      await shot('M02c-start-failed-antigravity.png', page.locator('[data-mr-progress]'));
    }
    await pickProvider(RUN_PROVIDER);
    await page.locator(`[data-mr-run-provider="${RUN_PROVIDER}"]`).waitFor({ timeout: 10000 });
    const ready = { banner: await page.locator('[data-mr-run-blocked]').count(), shown: await page.locator('[data-mr-run-provider]').innerText() };
    pass('MR2b_start_uses_selected_provider_only', noneBlocked.disabled && /Chưa chọn Agent Provider/.test(noneBlocked.banner) && ready.banner === 0 && (RUN_PROVIDER === 'opencode' ? /OpenCode/ : /Antigravity/).test(ready.shown)
      && (REAL || (agyFail && agyFail.status === 'failed' && agyFail.run_provider === 'google-antigravity' && /Provider security could not be verified/.test(agyFail.error || '') && agyFail.open_session && agyFail.resume_offered === 1)),
    { no_provider: noneBlocked, antigravity_refused: agyFail, selected: RUN_PROVIDER, discovery_line: ready.shown });

    // Discovery describes the selected provider (web tools need a provider that can use them).
    const skillOptions = await page.locator('[data-mr-skill] option').evaluateAll((els) => els.map((e) => ({ v: e.value, t: e.textContent })));
    const selectedSkill = await page.locator('[data-mr-skill]').inputValue();
    const excluded = await page.locator('[data-mr-excluded]').innerText().catch(() => '');
    const caps = await page.locator('[data-mr-cap]').evaluateAll((els) => els.map((e) => ({ key: e.getAttribute('data-mr-cap'), status: e.getAttribute('data-mr-cap-status') })));
    const dsRows = await page.locator('[data-mr-datasets] input[type=checkbox]').count();
    const gateBadge = await mr().locator('[data-mr-gate]').first().getAttribute('data-mr-gate'); // plain line, not a badge (Prepare UX 2026-12-20)
    await page.locator('[data-mr-capabilities]').screenshot({ path: path.join(outDir, 'M02-capabilities-honest.png') });
    pass('MR1_dynamic_discovery', caps.length >= 5 && caps.some((c) => c.status === 'needs_probe') && caps.some((c) => c.status === 'unavailable') && dsRows > 0, { selected_skill: selectedSkill, skills: skillOptions.map((o) => o.t), excluded: excluded.slice(0, 200), capabilities: caps, datasets: dsRows });
    pass('MR2_gate_advisory', /advisory/i.test(gateBadge), { gate: gateBadge });

    // ---- One click: start (with a forced invalid first answer to show the host pre-check + repair) --------
    // Mock: the refused Antigravity attempt left the session open, so "Chạy agent cho phiên này" runs it on OpenCode.
    await page.locator(REAL ? '[data-mr-act="start"]' : '[data-mr-act="resume"]').click();
    await page.locator('[data-mr-progress="running"]').waitFor({ timeout: 30000 });
    await page.waitForTimeout(400);
    await shot('M03-progress-running.png', page.locator('[data-mr-progress]'));
    await waitRun('submitted');
    await page.locator('[data-mr-tool-calls]').waitFor({ timeout: 10000 }).catch(() => {});
    await page.locator('[data-mr-progress] details').evaluateAll((ds) => ds.forEach((d) => { d.open = true; })).catch(() => {});
    await shot('M04-progress-submitted.png', page.locator('[data-mr-progress]'));
    const ov1 = await agent(() => window.agent.marketResearch.overview(7));
    const ref1 = ov1.data.cluster.open_session.session_ref;
    const runs1 = (await agent((r) => window.agent.marketResearch.runs(r), ref1)).data;
    const rec = runs1[0];
    fs.writeFileSync(path.join(outDir, 'run-record-1.json'), JSON.stringify(rec, null, 2));
    const steps = Object.fromEntries(rec.steps.map((s) => [s.id, s.status]));
    const repairTurns = rec.turns.filter((t) => t.kind === 'repair').length;
    const verified = (rec.probe || []).filter((p) => p.status === 'verified').map((p) => p.capability);
    pass('MR3_one_click_full_run', rec.status === 'submitted' && steps.submit === 'done' && steps.import === 'done', { steps, provider: rec.provider, skill: rec.skill, external_run_ids: rec.external_run_ids, outcomes: rec.outcomes.map((o) => o.status), budget: rec.budget });
    const webRecords = (rec.web && rec.web.records) || [];
    pass('MR4_desktop_web_tools_through_core_gate', verified.includes('web_search') && rec.tool_calls.length > 0 && rec.tool_calls.every((c) => c.operation === 'app' && c.allowed) && webRecords.some((r) => r.kind === 'fetch') && !rec.turns.some((t) => t.kind === 'probe'), { verified, web_test: rec.web_test && { search: rec.web_test.search.status, fetch: rec.web_test.fetch.status }, tool_calls: rec.tool_calls.map((c) => `${c.name}:${c.operation}:${c.resource}:${c.allowed}:${c.status}`), web_records: webRecords.map((r) => `${r.ref}:${r.kind}:${r.url}`) });
    pass('MR5_precheck_repair', (REAL || repairTurns >= 1) && rec.precheck && rec.precheck.ok, { repair_turns: repairTurns, untraced: rec.precheck && rec.precheck.trace ? rec.precheck.trace.untraced : null });
    pass('MR6_imports_and_skill_knowledge', rec.imports.length > 0 && (!selectedSkill || (rec.knowledge && rec.knowledge.hash)), { imports: rec.imports.map((i) => `${i.source_ref}:${i.dataset_type}:${i.duplicate ? 'dup' : 'new'}`), knowledge: rec.knowledge ? { hash: rec.knowledge.hash, tokens: rec.knowledge.tokens } : null });

    // ---- Review: findings, sources, gaps → acknowledge → approve ----------------------------------------
    await page.locator('[data-mr-tab="review"]').click();
    await page.locator('[data-mr-review="review"]').waitFor({ timeout: 20000 });
    for (const key of ['competitors', 'products_pricing', 'seasonality', 'content_gaps']) await page.locator(`[data-mr-section="${key}"] .mr-sec-head`).click();
    await shot('M05-review-findings.png');
    const claimCounts = await page.locator('[data-mr-claim-count]').evaluateAll((els) => els.map((e) => e.textContent));
    await page.locator('[data-mr-sources] summary').click();
    await page.locator('[data-mr-sources]').scrollIntoViewIfNeeded();
    await shot('M06-sources.png', page.locator('[data-mr-sources]'));
    const sources = await page.locator('[data-mr-source]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mr-source')));
    const gapCount = Number(await page.locator('[data-mr-gaps]').getAttribute('data-mr-gaps'));
    const approveDisabledBefore = await page.locator('[data-mr-act="approve"]').isDisabled();
    await page.locator('[data-mr-gaps]').scrollIntoViewIfNeeded();
    await shot('M07-missing-evidence-gaps.png', page.locator('[data-mr-gaps]'));
    pass('MR7_review_findings_sources_gaps', claimCounts.length === 4 && sources.length > 0 && gapCount > 0 && approveDisabledBefore, { claim_counts: claimCounts, sources, gaps: gapCount, approve_blocked_until_ack: approveDisabledBefore });
    await page.locator('[data-mr-act="ack-all-select"]').click();
    await page.locator('[data-mr-act="ack"]').click();
    await page.locator('[data-mr-notice]').waitFor({ timeout: 10000 });
    await page.locator('[data-mr-act="approve"]').click();
    await page.locator('[data-mr-approved]').waitFor({ timeout: 20000 });
    const snap1 = await page.locator('[data-mr-approved]').getAttribute('data-mr-approved');
    await shot('M08-approved.png');
    pass('MR8_ack_and_approve', /^mrsn_/.test(snap1 || ''), { snapshot: snap1 });

    // ---- Export -----------------------------------------------------------------------------------------
    await page.locator('[data-mr-review] [data-mr-act="export-menu"]').click(); // exports sit in the "Xuất" menu (2026-12-20)
    await page.locator('[data-mr-review] [data-mr-act="export-preview"]').click();
    await page.locator('[data-mr-export-files]').waitFor({ timeout: 10000 });
    await page.locator('[data-mr-review] [data-mr-act="export-save"]').click();
    await page.locator('[data-mr-export-saved]').waitFor({ timeout: 10000 });
    await page.locator('[data-mr-review] [data-mr-act="export-drive"]').click();
    await page.locator('[data-mr-export-drive]').waitFor({ timeout: 10000 });
    await shot('M09-export.png', page.locator('[data-mr-review] [data-mr-export]'));
    const exported = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else exported.push(path.relative(exportDir, p)); } };
    walk(exportDir);
    pass('MR9_export', exported.length >= 2, { files: exported, drive: await page.locator('[data-mr-export-drive]').innerText() });

    // ---- Direction and Strategy receive the approved snapshot -------------------------------------------
    await page.locator('[data-mr-tab="review"]').click(); // "Đang dùng" sits with the result, not on the run form (2026-12-20)
    await page.locator('[data-mr-used-by]').waitFor({ timeout: 15000 });
    await shot('M10-used-by-direction-strategy.png', page.locator('[data-mr-used-by]'));
    const ctx = await fetch(`${base}/api/v1/external-agent/manager/workflows/industry/direction-context?key=balo&site_id=7`, { headers: { Authorization: `Bearer ${MANAGER_KEY}` } }).then((r) => r.json()).catch(() => null);
    const compact = server.marketResearch.compactCurrent();
    const { approvedMarketResearch, compileGroupDirectionsPayload } = require('../../src/main/adapters/seo-ops/industry-direction-payload');
    const dirPayload = compileGroupDirectionsPayload({ industry_key: 'balo', industry_context: {}, sites: [{ site_id: 7 }], market_research: compact }, { criteria: [], marketResearch: approvedMarketResearch({ market_research: compact }), marketResearchRules: compact.consumer_rules });
    pass('MR10_direction_strategy_handoff', compact && compact.snapshot_ref === snap1 && dirPayload.payload.market_research && dirPayload.payload.market_research.snapshot_ref === snap1, { compact_ref: compact && compact.snapshot_ref, server_direction_context_snapshot: ctx && ctx.market_research ? ctx.market_research.snapshot_ref : null, server_gate: ctx && ctx.market_research_gate, rules: dirPayload.rules.length });

    // ---- Refresh → comparison → request changes → resume → approve v2 (mock only: saves real quota) ------
    if (!REAL) {
    await page.locator('[data-mr-tab="research"]').click();
    await page.locator('[data-mr-notes]').fill('Làm mới sau 1 tuần.');
    await page.locator('[data-mr-act="refresh"]').click();
    await waitRun('submitted');
    await page.locator('[data-mr-tab="review"]').click();
    await page.locator('[data-mr-review="review"]').waitFor({ timeout: 20000 });
    const hasCmp = await page.locator('[data-mr-comparison]').count();
    await shot('M11-refresh-comparison.png');
    await page.locator('[data-mr-note]').fill('Bổ sung bằng chứng cho phân khúc khách hàng văn phòng.');
    await page.locator('[data-mr-act="request-changes"]').click();
    await page.locator('[data-mr-notice]').waitFor({ timeout: 10000 });
    await page.locator('[data-mr-tab="research"]').click();
    await page.locator('[data-mr-act="resume"]').click();
    await waitRun('submitted');
    const ov2 = await agent(() => window.agent.marketResearch.overview(7));
    const ref2 = ov2.data.cluster.open_session.session_ref;
    const sess2 = (await agent((r) => window.agent.marketResearch.session(r), ref2)).data;
    await page.locator('[data-mr-tab="review"]').click();
    await page.locator('[data-mr-review="review"]').waitFor({ timeout: 20000 });
    await page.locator('[data-mr-act="ack-all-select"]').click();
    await page.locator('[data-mr-act="ack"]').click();
    await page.locator('[data-mr-notice]').waitFor({ timeout: 10000 });
    await page.locator('[data-mr-act="approve"]').click();
    await page.locator('[data-mr-approved]').waitFor({ timeout: 20000 });
    const snap2 = await page.locator('[data-mr-approved]').getAttribute('data-mr-approved');
    pass('MR11_refresh_compare_changes_resume', hasCmp === 1 && sess2.session.attempt === 2 && snap2 !== snap1, { comparison_shown: hasCmp === 1, attempt: sess2.session.attempt, snapshot_v2: snap2 });
    }

    // ---- History + compare versions ---------------------------------------------------------------------
    await page.locator('[data-mr-tab="history"]').click();
    await page.locator('[data-mr-history]').waitFor({ timeout: 15000 });
    if (!REAL) {
      await page.locator('[data-mr-act="compare"]').first().click();
      await page.locator('[data-mr-history] [data-mr-comparison]').waitFor({ timeout: 10000 });
    }
    await shot('M12-history-compare.png');
    const snaps = await page.locator('[data-mr-snapshot]').count();
    const sessions = await page.locator('[data-mr-history-session]').count();
    pass('MR12_history', snaps === (REAL ? 1 : 2) && sessions >= (REAL ? 1 : 2), { snapshots: snaps, sessions });

    // ---- Prepare stepper shows Step 1.5 -----------------------------------------------------------------
    await page.locator('[data-prepare-step="market-research"]').scrollIntoViewIfNeeded();
    // Prepare UX 2026-12-20: three asset groups, no step numbers or PASS badges; Market Research is a cluster asset.
    await page.locator('[data-prepare-nav]').waitFor({ timeout: 15000 });
    await shot('M13-prepare-asset-groups.png', page.locator('[data-prepare-nav]'));
    const mrNav = page.locator('[data-prepare-step="market-research"]');
    const navTone = await mrNav.getAttribute('data-prepare-step-tone');
    const navText = await mrNav.innerText();
    await page.locator('[data-prepare-tab="overview"]').click();
    const card = page.locator('[data-pw-cluster="balo"] [data-pw-shared="market-research"]');
    await card.waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    await shot('M14-prepare-overview.png');
    const overviewText = await card.innerText();
    const matrixHasResearch = await page.locator('[data-pw-matrix="balo"] [data-pw-asset$=":market-research"]').count();
    pass('MR13_prepare_integration', /Market Research/.test(overviewText) && /Snapshot v\d/.test(overviewText) && navTone === 'effective' && /Snapshot v\d/.test(navText) && !/PASS/.test(navText) && matrixHasResearch === 0,
      { nav_tone: navTone, nav: navText.replace(/\s+/g, ' ').slice(0, 160), card: overviewText.replace(/\s+/g, ' ').slice(0, 200), per_site_research_cells: matrixHasResearch });

    // ---- Unbound website: honest refusal ----------------------------------------------------------------
    // Site 9 is outside the cluster (and outside this connection's scope): no cluster, start refused honestly.
    const unbound = await agent(() => window.agent.marketResearch.overview(9));
    const refused = await agent((p) => window.agent.marketResearch.start(9, { web: false, providerId: p }), RUN_PROVIDER);
    pass('MR14_site_without_cluster_refused', unbound.ok && !unbound.data.cluster && !refused.ok, { unbound: unbound.data && unbound.data.unbound, start_error: refused.error && (refused.error.code || refused.error.message) });

    // planning.legacy_nav.* is pre-existing App.jsx logging: the fake server has no planning.bootstrap action.
    const relevant = errors.filter((e) => !/Download the React DevTools|favicon|planning\.legacy_nav/i.test(e));
    R.ignored_console = errors.filter((e) => /planning\.legacy_nav/.test(e)).length;
    pass('MR15_no_console_errors', relevant.length === 0, { errors: relevant.slice(0, 5) });
  } catch (e) {
    R.error = String(e && e.stack || e);
    console.error(e);
    if (page) await shot('M99-failure.png').catch(() => {});
  } finally {
    R.ended_at = new Date().toISOString();
    R.summary = { total: Object.keys(R.scenarios).length, pass: Object.values(R.scenarios).filter((s) => s.result === 'PASS').length };
    fs.writeFileSync(path.join(outDir, 'e2e-result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
    console.log(`SUMMARY ${R.summary.pass}/${R.summary.total}`);
    process.exit(R.error || R.summary.pass !== R.summary.total ? 1 : 0);
  }
})();
