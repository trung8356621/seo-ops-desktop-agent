'use strict';
/*
 * Market Research from start to finish on the research screens of Prepare: real Electron UI, main process and Native Agent
 * Core against the synthetic SEO-OPS fake server (single-version mode, like production). The research agent is the MOCK ACP
 * agent (test/fixtures/mock-research-agent.js): NOT a model, no provider quota. Core still runs the real session
 * (restricted profile, permission rules, budget, external run id) and the mock's web calls pass Core's network gate.
 *
 * R1 no provider chosen: the start button is locked and says why
 * R2 a provider that the Core refuses: the run fails, the session and its note are kept, "chạy tiếp" is offered
 * R3 the same session runs on another provider to the end, with one repair of an invalid answer and the SEO files imported
 * R4 web tools only through the Core gate
 * R5 one approval makes the report the one in use; Website Direction receives exactly that version
 * R6 files can be exported
 * R7 a second research: the user asks for changes, the Agent runs again on the same session, a new version is approved
 * R8 history shows both runs, and two versions can be compared
 * R9 a website outside the cluster is refused
 *
 * Findings, decisions, opinions and two computers have their own scripts (electron-market-research-*-e2e.js).
 * Usage: node test/e2e/electron-market-research-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');
const { AGY_SECURITY } = require('../../src/main/providers');
const { approvedMarketResearch, compileGroupDirectionsPayload } = require('../../src/main/adapters/seo-ops/industry-direction-payload');

const FIX = path.join(__dirname, '..', 'fixtures');
const FILES = ['ahrefs_site7.test-organic-keywords_2026-12-10.csv', 'semrush_keyword-magic_balo_2026-12-05.csv', 'generic_competitors.csv', 'gsc_query-page_2026-12-01.csv'];

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'market-research-e2e'));
  const exportDir = path.join(outDir, 'export');
  fs.rmSync(exportDir, { recursive: true, force: true });
  fs.mkdirSync(exportDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-mr-'));
  const at = new Date().toISOString();
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ riskAcceptance: { opencode: { findingId: 'opencode-acp-unverified-filesystem', at }, 'google-antigravity': { findingId: AGY_SECURITY.findingIds['win32-10'], at } } }));
  const server = await start(0, { log: [], marketResearch: { singleVersion: true, decisions: true } });
  const fake = server.marketResearch;
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_EXPORT_DIR: exportDir, DESKTOP_AGENT_MR_MOCK_AGENT: path.join(FIX, 'mock-research-agent.js'), DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1', DESKTOP_AGENT_MR_MOCK_FAIL_PROVIDERS: 'google-antigravity', DESKTOP_AGENT_FAKE_WEB: path.join(FIX, 'fake-web.js') },
  });
  const R = { started_at: at, agent: 'mock-acp (NOT a model)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 600)); };
  const errors = [];
  let page;
  const shot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
  const agent = (fn, ...args) => page.evaluate(fn, ...args);
  const go = async (screen, params = {}) => { await page.evaluate((d) => window.dispatchEvent(new CustomEvent('prepare:go', { detail: d })), { module: 'market-research', screen, params }); await page.waitForTimeout(300); };
  const pick = (id) => page.evaluate((v) => { const el = document.querySelector('[data-scope="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }, id);
  const openSession = async () => { const o = await agent(() => window.agent.marketResearch.overview(7)); return o.data.cluster.open_session; };
  const lastRun = async (ref) => (await agent((r) => window.agent.marketResearch.runs(r), ref)).data[0];
  const reported = () => page.locator('[data-rs-screen="new"][data-rs-phase="done"]').waitFor({ timeout: 120000 });
  const approve = async () => {
    const before = fake.state.snapshots.length;
    await go('approve');
    await page.locator('[data-p2-primary="approve"]').click({ timeout: 20000 });
    for (let i = 0; i < 80 && fake.state.snapshots.length === before; i += 1) await page.waitForTimeout(250);
    return fake.state.snapshots.length === before + 1 ? fake.state.snapshots[before].ref : null;
  };
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="site"]').selectOption('7').catch(() => {});

    // SEO files of the website, through the real import.
    await page.locator('[data-nav="skills"]').click();
    await page.locator('[data-se-tab="data"]').click();
    for (const f of FILES) {
      await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, path.join(FIX, 'seo-import', f));
      await page.locator('[data-act="data-import"]').click();
      await page.locator('[data-act="data-pick"]').click();
      for (const [step, act] of [[1, 'data-preview'], [2, 'data-commit'], [3, 'data-done']]) {
        await page.locator(`[data-se="data-wizard"][data-step="${step}"]`).waitFor({ timeout: 15000 });
        await page.locator(`[data-act="${act}"]`).click();
      }
    }

    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-v2="1"]').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="provider"] option[value="opencode"]').waitFor({ state: 'attached', timeout: 30000 });
    await pick('');
    await go('new');
    const startBtn = page.locator('[data-p2-primary="research-start"]');
    const why = page.locator('[data-rs-form-note]');
    await startBtn.waitFor({ timeout: 30000 });
    const none = { locked: await startBtn.isDisabled(), why: await why.innerText(), files: await page.locator('[data-rs-dataset]').count() };
    await shot('R1-chua-chon-provider');
    pass('R1_no_provider_says_why', none.locked && /Chưa chọn Agent Provider/.test(none.why) && none.files === FILES.length, none);

    await pick('google-antigravity');
    await page.waitForFunction(() => { const b = document.querySelector('[data-p2-primary="research-start"]'); return b && !b.disabled; }, null, { timeout: 15000 });
    await page.locator('[data-p2-note="research"]').fill('Tập trung balo laptop văn phòng. MOCK_INVALID_FIRST');
    await startBtn.click();
    await page.locator('[data-rs-run="failed"]').waitFor({ timeout: 60000 });
    const resume = page.locator('[data-p2-primary="research-resume"]');
    const ref = (await openSession()).session_ref;
    const refused = await lastRun(ref);
    const said = await page.locator('[data-rs-screen="new"]').innerText();
    await shot('R2-provider-bi-tu-choi');
    pass('R2_refused_provider_keeps_the_session', refused.provider.id === 'google-antigravity' && !!refused.error && await resume.count() === 1 && /chưa hoàn tất/.test(said), { ref, error: String((refused.error && refused.error.message) || refused.error).slice(0, 200), said: said.slice(0, 260) });

    await pick('opencode');
    await page.waitForFunction(() => { const b = document.querySelector('[data-p2-primary="research-resume"]'); return b && !b.disabled; }, null, { timeout: 15000 });
    await resume.click();
    await page.locator('[data-rs-run="running"]').waitFor({ timeout: 30000 });
    await shot('R3a-dang-chay');
    await reported();
    await shot('R3b-da-gui-bao-cao');
    const run = await lastRun(ref);
    fs.writeFileSync(path.join(outDir, 'run-record-1.json'), JSON.stringify(run, null, 2));
    const steps = Object.fromEntries(run.steps.map((s) => [s.id, s.status]));
    const repairs = run.turns.filter((t) => t.kind === 'repair').length;
    pass('R3_same_session_runs_to_the_end', run.session_ref === ref && run.status === 'submitted' && steps.submit === 'done' && steps.import === 'done' && repairs >= 1 && run.precheck.ok && run.imports.length > 0, { ref, provider: run.provider.id, steps, repairs, imports: run.imports.length });
    const web = (run.web && run.web.records) || [];
    pass('R4_web_only_through_the_core_gate', run.tool_calls.length > 0 && run.tool_calls.every((c) => c.operation === 'app' && c.allowed) && web.some((r) => r.kind === 'fetch'), { tool_calls: run.tool_calls.length, web: web.length });

    const snap1 = await approve();
    await go('main');
    await page.locator('[data-rs-screen="overview"]').waitFor({ timeout: 20000 });
    await shot('R5-dang-dung');
    const compact = fake.compactCurrent();
    const direction = compileGroupDirectionsPayload({ industry_key: 'balo', industry_context: {}, sites: [{ site_id: 7 }], market_research: compact }, { criteria: [], marketResearch: approvedMarketResearch({ market_research: compact }), marketResearchRules: compact.consumer_rules });
    pass('R5_approved_report_reaches_direction', /^mrsn_/.test(snap1 || '') && compact.snapshot_ref === snap1 && direction.payload.market_research.snapshot_ref === snap1, { snap1 });

    // Export and version comparison sit in "Công cụ nghiên cứu đầy đủ" on the history page.
    const tools = async () => {
      await go('history');
      await page.locator('[data-rs-screen="history"] [data-p2-tr]').first().waitFor({ timeout: 20000 });
      await page.locator('[data-p2-advanced-toggle="research-legacy"]').click();
      await page.locator('[data-mr-view]').waitFor({ timeout: 20000 });
    };
    await tools();
    await page.locator('[data-mr-tab="review"]').click();
    await page.locator('[data-mr-act="export-menu"]').first().click({ timeout: 20000 });
    await page.locator('[data-mr-act="export-save"]').first().click();
    await page.locator('[data-mr-export-saved]').waitFor({ timeout: 15000 });
    const saved = fs.readdirSync(exportDir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
    await shot('R6-xuat-file');
    pass('R6_export_files', saved.length >= 2, { saved });

    await go('new');
    await page.locator('[data-p2-note="research"]').fill('Làm mới sau 1 tuần.');
    await startBtn.click();
    await reported();
    const ref2 = (await openSession()).session_ref;
    await go('approve');
    await page.locator('[data-p2-advanced-toggle="approve-other"]').click({ timeout: 20000 });
    await page.locator('[data-p2-note="approve"]').fill('Bổ sung bằng chứng cho phân khúc khách văn phòng.');
    await page.locator('[data-p2-act="request-changes"]').click();
    for (let i = 0; i < 60 && (await openSession()).status === 'review'; i += 1) await page.waitForTimeout(250);
    await go('new');
    await resume.waitFor({ timeout: 20000 });
    const asked = await page.locator('[data-rs-screen="new"]').innerText();
    await shot('R7-yeu-cau-chinh-sua');
    const inUse = fake.compactCurrent().snapshot_ref;
    await resume.click();
    await reported();
    const attempt = (await agent((r) => window.agent.marketResearch.session(r), ref2)).data.session.attempt;
    const snap2 = await approve();
    pass('R7_changes_then_a_new_version', ref2 !== ref && /phân khúc khách văn phòng/.test(asked) && inUse === snap1 && attempt === 2 && !!snap2 && fake.compactCurrent().snapshot_ref === snap2, { ref2, attempt, in_use_meanwhile: inUse, snap2 });

    await tools();
    const listed = await page.locator('[data-rs-screen="history"] [data-p2-tr]').evaluateAll((els) => els.map((e) => e.getAttribute('data-p2-tr')));
    await page.locator('[data-mr-tab="history"]').click();
    await page.locator('[data-mr-act="compare"]').first().click({ timeout: 15000 });
    await page.locator('[data-mr-history] [data-mr-comparison]').waitFor({ timeout: 10000 });
    await shot('R8-lich-su-so-sanh');
    pass('R8_history_and_comparison', listed.length === 2 && listed.includes(ref) && listed.includes(ref2), { listed });

    const outside = await agent(() => window.agent.marketResearch.start(9, { web: false, providerId: 'opencode' }));
    pass('R9_website_outside_the_cluster_refused', !outside.ok && fake.state.sessions.length === 2, { error: outside.error && (outside.error.code || outside.error.message) });

    // The fake server has no planning.bootstrap action; App.jsx logs that.
    const real = errors.filter((e) => !/React DevTools|favicon|planning\.legacy_nav/i.test(e));
    pass('R10_no_console_errors', real.length === 0, { errors: real.slice(0, 5) });
  } catch (e) {
    R.error = String((e && e.stack) || e);
    console.error(R.error);
    if (page) await shot('R99-loi').catch(() => {});
  } finally {
    const all = Object.values(R.scenarios);
    R.summary = { total: all.length, pass: all.filter((s) => s.result === 'PASS').length };
    fs.writeFileSync(path.join(outDir, 'e2e-result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
    console.log(`SUMMARY ${R.summary.pass}/${R.summary.total}`);
    process.exit(R.error || R.summary.pass !== R.summary.total ? 1 : 0);
  }
})();
