'use strict';

/**
 * Market Research tool readiness + SERP Quick Audit + evidence-gated re-audit, in Electron against the fake SEO-OPS
 * server (SerpApi connection and searches are simulated there; no real search, no AI: mock research agent).
 *   TL1 readiness bar on all three tabs: missing SERP (red, affected count), GSC green, trend red
 *   TL2 blocked finding: counterargument disabled + specific requirement; unrelated finding not blocked
 *   TL3 "Configure" opens the SEO-OPS API Connection page (captured, not opened)
 *   TL4 newly connected SerpApi: yellow + Quick Audit offer; still blocked (connection is not evidence)
 *   TL5 Kiểm tra kết nối (0 searches) + agent Quick Audit on the selected provider with SerpApi failing: still blocked
 *   TL6 agent Quick Audit: agent-chosen queries (≤3 real), evidence with provenance, gaps, findings unlocked, no research run
 *   TL11 shared API Capability & Evidence layer: server status + SerpApi daily quota shown; Trends (relative) evidence
 *   TL12 evidence another Desktop stored for this session appears after Làm mới, without a search here
 *   TL13 agent-assisted capability discovery: documentation only, one post, 0 API requests, result "chưa xác minh"
 *   TL14 server quota used up → Quick Audit plans 0 real requests; backend unreadable → "chưa xác định", never "missing"
 *   TL7 unlocked finding queued and re-audited; compact advisory result
 *   TL8 "Import data" opens Skills & Knowledge → imported data
 * Usage: node test/e2e/electron-market-research-tools-e2e.js [outDir]
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const MOCK = path.join(__dirname, '..', 'fixtures', 'mock-research-agent.js');
const SERP_FK = 'search_intent/intent.serp-features';
const OTHER_FK = 'business_implications/implication.priority';

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'market-research-tools-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-mrt-'));
  const server = await start(0, { log: [] });
  const fake = server.marketResearch.state;
  const ae = server.apiEvidence.state;
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_MOCK_AGENT: MOCK, DESKTOP_AGENT_FAKE_WEB: path.join(__dirname, '..', 'fixtures', 'fake-web.js'), DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1', MOCK_SERP_AGENT_QUERIES: '2' },
  });
  const R = { started_at: new Date().toISOString(), agent: 'mock-acp (NOT a model)', serp: 'fake SEO-OPS (no real SerpApi search)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 500)); };
  let page;
  const shot = async (name, loc) => { await (loc || page).screenshot({ path: path.join(outDir, name) }); };
  const agent = (fn, ...args) => page.evaluate(fn, ...args);
  const chip = (k) => page.locator(`[data-mr-tool="${k}"]`);
  const state = async (k) => chip(k).getAttribute('data-mr-tool-state');
  // The tools panel is a collapsed <details> and finding actions sit in a "Thao tác" menu (Prepare UX 2026-12-20).
  const openTools = () => page.evaluate(() => document.querySelectorAll('details[data-mr-toolbar="1"]').forEach((d) => { d.open = true; }));
  const refreshTools = async () => { await openTools(); await page.locator('[data-mr-act="tools-refresh"]').click(); };
  const openMenu = (fk) => page.evaluate((k) => { const d = document.querySelector(`[data-mr-finding-menu="${k}"]`); if (d) d.open = true; }, fk);
  const waitState = (k, s) => page.locator(`[data-mr-tool="${k}"][data-mr-tool-state="${s}"]`).waitFor({ timeout: 15000 });
  const openSection = async (key) => { const sec = page.locator(`[data-mr-section="${key}"]`); if (!(await sec.locator('.mr-sec-body').count())) await sec.locator('.mr-sec-toggle').click(); await sec.locator('.mr-sec-body').waitFor({ timeout: 10000 }); };
  try {
    page = await app.firstWindow();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
    // Capture SEO-OPS pages instead of opening a browser.
    await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="site"]').selectOption('7');
    const openMr = async () => {
      await page.locator('[data-nav="prepare"]').click();
      await page.locator('[data-prepare-tab="settings"]').click();
      await page.locator('[data-prepare-step="market-research"]').click();
      // The full tools are a closed part since 2026-12-31: below the empty screen, or under Lịch sử once there is a report.
      await page.locator('[data-p2-advanced="research-legacy"], [data-p2-go="research-history"]').first().waitFor({ timeout: 30000 });
      if (await page.locator('[data-p2-go="research-history"]').count()) await page.locator('[data-p2-go="research-history"]').click();
      const full = page.locator('[data-p2-advanced="research-legacy"]');
      await full.waitFor({ timeout: 30000 });
      if (!(await page.locator('[data-mr-tab="research"]').count())) await full.locator('summary').first().click();
      // With a stored result the view opens on "Kết quả & duyệt" (2026-12-20); the run form is on "Chạy nghiên cứu".
      await page.locator('[data-mr-tab="research"]').click();
      await page.locator('[data-mr-discovery]').waitFor({ timeout: 30000 });
    };
    await openMr();
    await page.locator('[data-mr-toolbar="1"]').waitFor({ timeout: 20000 });
    const pre = await state('serp_snapshot');
    await page.locator('[data-scope="provider"] option[value="opencode"]').waitFor({ state: 'attached', timeout: 30000 });
    await page.evaluate((v) => { const el = document.querySelector('[data-scope="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }, 'opencode');
    await page.locator('[data-mr-run-provider="opencode"]').waitFor({ timeout: 10000 });
    await page.locator('[data-mr-notes]').fill('Kiểm tra công cụ. MOCK_SERP_GAP');
    await page.locator('[data-mr-act="start"]').click();
    // The finished report takes over the screen and folds the full tools again.
    await page.locator('[data-rs-screen="overview"]').waitFor({ timeout: 120000 });
    await openMr();
    const ov = await agent(() => window.agent.marketResearch.overview(7));
    const ref = ov.data.cluster.open_session.session_ref;
    const before = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    const sessions0 = fake.sessions.length;

    // ---- TL1 readiness on all tabs ------------------------------------------------------------------------------
    await refreshTools();
    await waitState('serp_snapshot', 'red');
    const onTabs = {};
    for (const t of ['research', 'review', 'history']) { await page.locator(`[data-mr-tab="${t}"]`).click(); onTabs[t] = await page.locator('[data-mr-toolbar="1"]').isVisible(); }
    const affected = await chip('serp_snapshot').getAttribute('data-mr-tool-affected');
    const tl1 = { before_session: pre, serp: await state('serp_snapshot'), affected, gsc: await state('gsc'), trend: await state('trend_tool'), keyword: await state('keyword_volume_tool'), on_tabs: onTabs };
    await shot('T01-toolbar-missing.png', page.locator('[data-mr-toolbar="1"]'));
    pass('TL1_readiness_missing', tl1.serp === 'red' && affected === '2' && tl1.gsc === 'green' && tl1.trend === 'red' && Object.values(onTabs).every(Boolean), tl1);

    // ---- TL2 blocked finding -----------------------------------------------------------------------------------
    await page.locator('[data-mr-tab="review"]').click();
    await openSection('search_intent');
    const blk = page.locator(`[data-mr-blocked="${SERP_FK}"]`);
    await blk.waitFor({ timeout: 10000 });
    const ft = page.locator(`[data-mr-ftools="${SERP_FK}"]`);
    const counterDisabled = await ft.locator('[data-mr-act="counter-open"]').isDisabled();
    await openSection('business_implications');
    const otherEnabled = !(await page.locator(`[data-mr-ftools="${OTHER_FK}"] [data-mr-act="counter-open"]`).isDisabled());
    const otherBlocked = await page.locator(`[data-mr-blocked="${OTHER_FK}"]`).count();
    await shot('T02-blocked-finding.png', page.locator(`[data-mr-finding="${SERP_FK}"]`));
    pass('TL2_blocked_audit', counterDisabled && otherEnabled && otherBlocked === 0 && (await blk.getAttribute('data-mr-blocked-cap')) === 'serp_snapshot' && /SERP/.test(await blk.innerText()),
      { counter_disabled: counterDisabled, unrelated_enabled: otherEnabled, text: (await blk.innerText()).slice(0, 200) });

    // ---- TL3 configure → SEO-OPS API Connection page ------------------------------------------------------------
    await openTools();
    await chip('serp_snapshot').locator('[data-mr-tool-act="configure"]').click();
    await page.waitForTimeout(300);
    const opened = await app.evaluate(() => global.__opened.slice());
    pass('TL3_configure_link', opened.length === 1 && opened[0].startsWith(base) && /\/seo\/settings\/api/.test(opened[0]), { opened });

    // ---- TL4 newly connected ------------------------------------------------------------------------------------
    fake.tools.serpapi = { configured: true, active: true, connection_id: 41 };
    await refreshTools();
    await waitState('serp_snapshot', 'yellow');
    const offer = page.locator('[data-mr-new-connection="serpapi"]');
    await offer.waitFor({ timeout: 10000 });
    const stillBlocked = await page.locator(`[data-mr-blocked="${SERP_FK}"]`).count();
    await shot('T03-new-connection.png', page.locator('[data-mr-toolbar="1"]'));
    pass('TL4_new_connection', stillBlocked === 1, { serp: await state('serp_snapshot'), still_blocked: stillBlocked, banner: (await offer.innerText()).slice(0, 160) });

    // ---- TL5 Kiểm tra kết nối (free) + agent Quick Audit with SerpApi failing ------------------------------------
    await offer.locator('[data-mr-act="quick-audit-offer"]').click();
    const qa = page.locator('[data-mr-quick-audit="agent"]');
    await qa.waitFor({ timeout: 10000 });
    const qaProvider = await qa.locator('[data-mr-qa-agent-provider]').getAttribute('data-mr-qa-agent-provider');
    const manualForm = await qa.locator('[data-mr-qa-query]').isVisible().catch(() => false);
    await qa.locator('[data-mr-act="qa-connection-check"]').click();
    await qa.locator('[data-mr-qa-connection="ok"]').waitFor({ timeout: 10000 });
    const conn = { credits: await qa.locator('[data-mr-qa-credits]').getAttribute('data-mr-qa-credits'), searches: fake.tools.searches };
    const connBlocked = !!(await agent((r) => window.agent.marketResearch.tools(7, r), ref)).data.blocked[SERP_FK];
    await shot('T04-connection-check.png', qa);
    // Trends fail too: new evidence that nobody re-audited yet would rightly stop the second Quick Audit of TL6.
    fake.tools.failSerp = true;
    server.apiEvidence.state.failTrends = true;
    await qa.locator('[data-mr-act="qa-agent-run"]').click();
    await qa.locator('[data-mr-qa-agent-result]').waitFor({ timeout: 120000 });
    const st5 = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const r5 = st5.serp_audits[0];
    const fail5 = await agent((r) => window.agent.marketResearch.tools(7, r), ref);
    await shot('T05-agent-quick-audit-serp-failed.png', qa);
    pass('TL5_connection_check_and_failed_search', qaProvider === 'opencode' && !manualForm && conn.credits === '250' && conn.searches === 0 && connBlocked
      && r5.provider.id === 'opencode' && r5.calls.some((c) => (c.tool || 'serp_search') === 'serp_search') && r5.calls.filter((c) => (c.tool || 'serp_search') === 'serp_search').every((c) => c.result === 'failed') && st5.serp.length === 0 && !!fail5.data.blocked[SERP_FK],
      { provider: qaProvider, manual_form_visible: manualForm, connection: conn, run: { status: r5.status, budget: r5.budget, calls: r5.calls.map((c) => `${c.tool || 'serp_search'}:${c.result}`) }, still_blocked: !!fail5.data.blocked[SERP_FK] });

    // ---- TL6 agent Quick Audit succeeds: agent-chosen queries, evidence persisted, gaps, findings unlocked ---------
    fake.tools.failSerp = false;
    server.apiEvidence.state.failTrends = false;
    server.apiEvidence.state.tags.clear(); // the plan includes trends again
    const searches5 = fake.tools.searches;
    await qa.locator('[data-mr-act="qa-agent-run"]').click();
    await qa.locator('[data-mr-qa-agent-result="completed"][data-mr-qa-agent-result]').waitFor({ timeout: 120000 });
    await page.waitForFunction(() => { const r = document.querySelector('[data-mr-qa-agent-result]'); return r && r.querySelector('[data-mr-qa-unlocked]'); }, null, { timeout: 15000 });
    await waitState('serp_snapshot', 'green');
    const unlocked = await qa.locator('[data-mr-qa-unlocked]').innerText();
    const used = await qa.locator('[data-mr-qa-used]').getAttribute('data-mr-qa-used');
    const gaps = await qa.locator('[data-mr-qa-gaps]').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-mr-qa-gaps'))));
    const advisory = await qa.locator('[data-mr-qa-advisory]').count();
    await shot('T06-agent-quick-audit-ok.png', qa);
    await page.locator(`[data-mr-blocked="${SERP_FK}"]`).waitFor({ state: 'detached', timeout: 10000 });
    const st = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const rec = st.serp_audits[0];
    const ev = st.serp[0];
    await openSection('search_intent');
    const suff = await page.locator(`[data-mr-ftools="${SERP_FK}"] [data-mr-sufficiency]`).getAttribute('data-mr-sufficiency');
    pass('TL6_agent_quick_audit_ok', rec.status === 'completed' && rec.provider.id === 'opencode' && rec.budget.used === 3 && used === '3' && rec.budget.max_requests === 3
      && st.serp.length === 2 && /^SERP-[a-f0-9]{8}$/.test(ev.ref) && ev.chosen_by === 'agent' && ev.provenance.search_id && ev.retrieved_at
      && gaps.length > 0 && gaps.every((n) => n > 0) && advisory === 1 && rec.result.applied === false && unlocked.includes(SERP_FK) && suff === 'sample'
      && fake.sessions.length === sessions0 && rec.calls.filter((c) => c.ref.startsWith('SERP-')).length === 2 && fake.tools.searches === searches5 + 3,
      { provider: rec.provider, budget: rec.budget, queries: rec.calls.map((c) => [c.query, c.result, c.ref]), refs: st.serp.map((e) => e.ref), unlocked, finding_sufficiency: suff, gaps, searches_total: fake.tools.searches, credits: fake.tools.credits, sessions_unchanged: fake.sessions.length === sessions0 });
    await qa.locator('[data-mr-act="quick-audit-close"]').click();

    // ---- TL7 unlocked → queued → re-audited; compact advisory result ------------------------------------------
    await openSection('search_intent');
    const ft2 = page.locator(`[data-mr-ftools="${SERP_FK}"]`);
    await openMenu(SERP_FK);
    await ft2.locator('[data-mr-act="counter-open"]').click();
    await ft2.locator('[data-mr-counter-text]').fill('SERP Quick Audit cho thấy People Also Ask và Local Pack; hãy đánh giá lại.');
    await ft2.locator('[data-mr-act="counter-confirm"]').click();
    await page.locator(`[data-mr-queued="${SERP_FK}"]`).waitFor({ timeout: 10000 });
    await page.locator('[data-mr-act="audit-again"][data-mr-audit-runnable="1"]').click();
    await page.locator(`[data-mr-audit="${SERP_FK}"]`).waitFor({ timeout: 120000 });
    const aud = page.locator(`[data-mr-audit="${SERP_FK}"]`);
    const compact = { advisory: await aud.locator('[data-mr-advisory]').count(), by: await aud.locator('[data-mr-audit-by]').getAttribute('data-mr-audit-by'), closed: await aud.locator('details').evaluateAll((ds) => ds.every((d) => !d.open)) };
    const st7 = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const batch = st7.batches[0];
    await shot('T07-compact-audit.png', page.locator(`[data-mr-finding="${SERP_FK}"]`));
    pass('TL7_unlocked_reaudit', batch.status === 'completed' && compact.advisory === 1 && compact.by === 'opencode' && compact.closed, { ...compact, batch: { status: batch.status, provider: batch.provider && batch.provider.id } });

    // ---- TL8 import action ---------------------------------------------------------------------------------------
    await openSection('market_demand');
    const vol = page.locator('[data-mr-blocked="market_demand/demand.volume"]');
    await vol.waitFor({ timeout: 10000 });
    await vol.locator('[data-mr-blocked-act="import"]').click();
    await page.locator('[data-se-tab="data"].on').waitFor({ timeout: 10000 });
    pass('TL8_import_action', true, { opened: 'skills/data' });

    // ---- TL11 shared layer status, quota and Trends evidence -------------------------------------------------------
    await openMr(); // TL8 left Market Research for Skills & Knowledge
    await page.locator('[data-mr-toolbar="1"]').waitFor({ timeout: 20000 });
    await refreshTools();
    const srv = page.locator('[data-mr-server-evidence]');
    await page.locator('[data-mr-server-evidence="available"]').waitFor({ timeout: 15000 });
    const quotaShown = await srv.locator('[data-mr-server-quota]').getAttribute('data-mr-server-quota');
    const st11 = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const rd11 = (await agent((r) => window.agent.marketResearch.tools(7, r), ref)).data;
    const trendItem = rd11.items.find((i) => i.key === 'trend_tool');
    await shot('T11-shared-layer-trends.png', page.locator('[data-mr-toolbar="1"]'));
    const usedToday = ae.ledger.filter((l) => l.outcome !== 'refused').reduce((a, l) => a + l.requests, 0);
    pass('TL11_shared_status_quota_trends', Number(quotaShown) === usedToday && st11.trends.length >= 1 && /^TRD-[a-f0-9]{8}$/.test(st11.trends[0].ref) && st11.trends[0].unit === 'relative_interest_0_100'
      && trendItem.state === 'green' && /tương đối 0–100/.test(trendItem.coverage.note) && st11.serp.every((e) => e.server_synced) && ae.evidence.length === st11.serp.length + st11.trends.length,
      { quota_shown: quotaShown, used_today: usedToday, trends: st11.trends.map((e) => e.ref), trend_state: trendItem.state, trend_tag: trendItem.server_tag && trendItem.server_tag.state, server_evidence: ae.evidence.length });

    // ---- TL12 evidence stored by another Desktop for this session ---------------------------------------------------
    const other = server.apiEvidence.handle('serp', 'POST', { queries: ['balo du lịch'], consumer: 'market-research', consumer_ref: ref });
    const otherRef = other.body.refs[0];
    const searches12 = fake.tools.searches;
    await refreshTools();
    await page.waitForFunction(() => { const el = document.querySelector('[data-mr-server-evidence="available"]'); return el && /vừa nhận 1 bằng chứng/.test(el.textContent); }, null, { timeout: 15000 });
    const st12 = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const mirrored = st12.serp.find((e) => e.ref === otherRef);
    await shot('T12-cross-client-evidence.png', page.locator('[data-mr-toolbar="1"]'));
    pass('TL12_cross_client_evidence', !!mirrored && mirrored.origin === 'server' && fake.tools.searches === searches12, { ref: otherRef, origin: mirrored && mirrored.origin, searches_here: fake.tools.searches - searches12 });

    // ---- TL13 agent-assisted capability discovery -------------------------------------------------------------------
    const due = page.locator('[data-mr-discovery-due]');
    await due.waitFor({ timeout: 15000 });
    const searches13 = fake.tools.searches;
    await due.locator('[data-mr-act="capability-discovery"]').click();
    await page.locator('[data-mr-discovery-result="ran"]').waitFor({ timeout: 120000 });
    const discText = await page.locator('[data-mr-discovery-result]').innerText();
    await shot('T13-capability-discovery.png', page.locator('[data-mr-toolbar="1"]'));
    const geo = server.apiEvidence.toolTags('serpapi').find((t) => t.operation === 'google_trends:GEO_MAP');
    await page.locator('[data-mr-discovery-due]').waitFor({ state: 'detached', timeout: 15000 });
    pass('TL13_capability_discovery', ae.proposals.length === 1 && geo && geo.state === 'discovered' && fake.tools.searches === searches13 && /0 lượt API/.test(discText) && ae.proposals[0].body.proposals.every((p) => !p.operation.startsWith('derived:')),
      { proposals_posted: ae.proposals.length, geo_map: geo && geo.state, agent: ae.proposals[0] && ae.proposals[0].body.agent, text: discText.slice(0, 200) });

    // ---- TL14 server quota used up; backend unreadable ----------------------------------------------------------------
    const capBefore = ae.dailyCap;
    ae.dailyCap = ae.ledger.filter((l) => l.outcome !== 'refused').reduce((a, l) => a + l.requests, 0);
    await refreshTools();
    await page.waitForFunction((cap) => { const el = document.querySelector('[data-mr-server-quota]'); return el && el.parentElement && el.parentElement.textContent.includes(`/${cap} lượt`); }, ae.dailyCap, { timeout: 15000 });
    await openTools();
    await chip('serp_snapshot').locator('[data-mr-tool-act="quick-audit"]').click();
    const qa14 = page.locator('[data-mr-quick-audit="agent"]');
    await qa14.waitFor({ timeout: 10000 });
    const expected = await qa14.locator('[data-mr-qa-expected]').getAttribute('data-mr-qa-expected');
    await shot('T14-quota-used-up.png', qa14);
    await qa14.locator('[data-mr-act="quick-audit-close"]').click();
    ae.down = true;
    await refreshTools();
    await page.locator('[data-mr-server-evidence="unknown"]').waitFor({ timeout: 15000 });
    const serpWhenDown = await state('serp_snapshot');
    await shot('T14b-backend-unknown.png', page.locator('[data-mr-toolbar="1"]'));
    ae.down = false; ae.dailyCap = capBefore;
    pass('TL14_quota_and_unknown', expected === '0' && serpWhenDown !== 'red' && serpWhenDown !== 'gray', { expected_requests: expected, serp_when_backend_down: serpWhenDown });

    const after = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    pass('TL9_research_untouched', after.session.status === 'review' && after.session.attempt === before.session.attempt && JSON.stringify(after.result) === JSON.stringify(before.result), { status: after.session.status });
    const own = errors.filter((e) => !/planning\.legacy_nav\.bootstrap_failed/.test(e));
    pass('TL10_no_console_errors', own.length === 0, { errors: own.slice(0, 5), ignored_unrelated: errors.length - own.length });
  } catch (e) {
    console.error(e);
    R.aborted = String(e && e.message).slice(0, 500);
    await shot('T99-failure.png').catch(() => {});
  } finally {
    const all = Object.values(R.scenarios);
    R.summary = `${all.filter((s) => s.result === 'PASS').length}/${all.length}${R.aborted ? ' (aborted)' : ''}`;
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(R, null, 2));
    console.log('SUMMARY', R.summary);
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
})();
