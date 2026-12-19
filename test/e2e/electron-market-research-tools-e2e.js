'use strict';

/**
 * Market Research tool readiness + SERP Quick Audit + evidence-gated re-audit, in Electron against the fake SEO-OPS
 * server (SerpApi connection and searches are simulated there; no real search, no AI: mock research agent).
 *   TL1 readiness bar on all three tabs: missing SERP (red, affected count), GSC green, trend red
 *   TL2 blocked finding: counterargument disabled + specific requirement; unrelated finding not blocked
 *   TL3 "Configure" opens the SEO-OPS API Connection page (captured, not opened)
 *   TL4 newly connected SerpApi: yellow + Quick Audit offer; still blocked (connection is not evidence)
 *   TL5 Quick Audit plan (usage before running, no search) → failed run recorded, still blocked
 *   TL6 successful Quick Audit: SERP evidence with provenance, findings unlocked, no research run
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
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_MOCK_AGENT: MOCK, DESKTOP_AGENT_FAKE_WEB: path.join(__dirname, '..', 'fixtures', 'fake-web.js'), DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1' },
  });
  const R = { started_at: new Date().toISOString(), agent: 'mock-acp (NOT a model)', serp: 'fake SEO-OPS (no real SerpApi search)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 500)); };
  let page;
  const shot = async (name, loc) => { await (loc || page).screenshot({ path: path.join(outDir, name) }); };
  const agent = (fn, ...args) => page.evaluate(fn, ...args);
  const chip = (k) => page.locator(`[data-mr-tool="${k}"]`);
  const state = async (k) => chip(k).getAttribute('data-mr-tool-state');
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
    await page.locator('.settings input[type=password]').fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="site"]').selectOption('7');
    const openMr = async () => {
      await page.locator('[data-nav="prepare"]').click();
      await page.locator('[data-prepare-tab="settings"]').click();
      await page.locator('[data-prepare-step="market-research"]').click();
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
    await page.locator('[data-mr-progress]:not([data-mr-progress="running"])').waitFor({ timeout: 120000 });
    const ov = await agent(() => window.agent.marketResearch.overview(7));
    const ref = ov.data.cluster.open_session.session_ref;
    const before = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    const sessions0 = fake.sessions.length;

    // ---- TL1 readiness on all tabs ------------------------------------------------------------------------------
    await page.locator('[data-mr-act="tools-refresh"]').click();
    await waitState('serp_snapshot', 'red');
    const onTabs = {};
    for (const t of ['research', 'review', 'history']) { await page.locator(`[data-mr-tab="${t}"]`).click(); onTabs[t] = await page.locator('[data-mr-toolbar="1"]').isVisible(); }
    const affected = await chip('serp_snapshot').locator('[data-mr-tool-affected]').getAttribute('data-mr-tool-affected');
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
    await chip('serp_snapshot').click();
    await page.locator('[data-mr-tool-detail="serp_snapshot"] [data-mr-tool-act="configure"]').click();
    await page.waitForTimeout(300);
    const opened = await app.evaluate(() => global.__opened.slice());
    pass('TL3_configure_link', opened.length === 1 && opened[0].startsWith(base) && /\/seo\/settings\/api/.test(opened[0]), { opened });

    // ---- TL4 newly connected ------------------------------------------------------------------------------------
    fake.tools.serpapi = { configured: true, active: true, connection_id: 41 };
    await page.locator('[data-mr-act="tools-refresh"]').click();
    await waitState('serp_snapshot', 'yellow');
    const offer = page.locator('[data-mr-new-connection="serpapi"]');
    await offer.waitFor({ timeout: 10000 });
    const stillBlocked = await page.locator(`[data-mr-blocked="${SERP_FK}"]`).count();
    await shot('T03-new-connection.png', page.locator('[data-mr-toolbar="1"]'));
    pass('TL4_new_connection', stillBlocked === 1, { serp: await state('serp_snapshot'), still_blocked: stillBlocked, banner: (await offer.innerText()).slice(0, 160) });

    // ---- TL5 plan + failed Quick Audit ---------------------------------------------------------------------------
    fake.tools.failSerp = true;
    await offer.locator('[data-mr-act="quick-audit-offer"]').click();
    const qa = page.locator('[data-mr-quick-audit]');
    await qa.waitFor({ timeout: 10000 });
    await qa.locator('[data-mr-qa-query="0"]').fill('may balo theo yêu cầu');
    await qa.locator('[data-mr-act="qa-plan"]').click();
    await qa.locator('[data-mr-qa-plan]').waitFor({ timeout: 10000 });
    const plan = { requests: await qa.locator('[data-mr-qa-plan]').getAttribute('data-mr-qa-plan'), credits: await qa.locator('[data-mr-qa-credits]').getAttribute('data-mr-qa-credits'), searches_before_confirm: fake.tools.searches };
    await shot('T04-quick-audit-plan.png', qa);
    await qa.locator('[data-mr-act="qa-run"]').click();
    await qa.locator('[data-mr-qa-result]').waitFor({ timeout: 15000 });
    const failRes = await qa.locator('[data-mr-qa-result]').getAttribute('data-mr-qa-result');
    await waitState('serp_snapshot', 'yellow');
    const failDetail = await agent((r) => window.agent.marketResearch.tools(7, r), ref);
    await shot('T05-quick-audit-failed.png', qa);
    pass('TL5_quick_audit_failed', plan.requests === '1' && plan.credits === '250' && plan.searches_before_confirm === 0 && failRes === 'failed' && !!failDetail.data.blocked[SERP_FK] && /lỗi/.test(failDetail.data.items.find((i) => i.key === 'serp_snapshot').detail),
      { plan, quick_audit_status: failRes, serp_detail: failDetail.data.items.find((i) => i.key === 'serp_snapshot').detail });

    // ---- TL6 successful Quick Audit ----------------------------------------------------------------------------
    fake.tools.failSerp = false;
    await qa.locator('[data-mr-qa-query="0"]').fill('xưởng may balo');
    await qa.locator('[data-mr-act="qa-add"]').click();
    await qa.locator('[data-mr-qa-query="1"]').fill('may balo theo yêu cầu');
    await qa.locator('[data-mr-act="qa-plan"]').click();
    await qa.locator('[data-mr-qa-plan="2"]').waitFor({ timeout: 10000 });
    await qa.locator('[data-mr-act="qa-run"]').click();
    await qa.locator('[data-mr-qa-result="completed"]').waitFor({ timeout: 15000 });
    await waitState('serp_snapshot', 'green');
    const unlocked = await qa.locator('[data-mr-qa-unlocked]').innerText();
    const serpRefs = await qa.locator('[data-mr-serp]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mr-serp')));
    await qa.locator('[data-mr-serp]').first().evaluate((d) => { d.open = true; });
    const serpText = await qa.locator('[data-mr-serp]').first().innerText();
    const qaCoverage = await qa.locator('[data-mr-qa-coverage]').getAttribute('data-mr-qa-coverage');
    await shot('T06-quick-audit-ok.png', qa);
    await page.locator(`[data-mr-blocked="${SERP_FK}"]`).waitFor({ state: 'detached', timeout: 10000 });
    const st = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const ev = st.serp[0];
    await openSection('search_intent');
    const suff = await page.locator(`[data-mr-ftools="${SERP_FK}"] [data-mr-sufficiency]`).getAttribute('data-mr-sufficiency');
    pass('TL6_quick_audit_ok', qaCoverage === 'sample' && suff === 'sample' && serpRefs.length === 2 && serpRefs.every((r) => /^SERP-[a-f0-9]{8}$/.test(r)) && unlocked.includes(SERP_FK) && /không có nghĩa là không tồn tại/.test(serpText) && ev.provenance.search_id && ev.retrieved_at && fake.sessions.length === sessions0 && fake.tools.searches === 3 && fake.tools.credits === 248,
      { coverage: qaCoverage, finding_sufficiency: suff, refs: serpRefs, unlocked, provenance: ev.provenance, searches_total: fake.tools.searches, credits: fake.tools.credits, sessions_unchanged: fake.sessions.length === sessions0 });
    await qa.locator('[data-mr-act="quick-audit-close"]').click();

    // ---- TL7 unlocked → queued → re-audited; compact advisory result ------------------------------------------
    await openSection('search_intent');
    const ft2 = page.locator(`[data-mr-ftools="${SERP_FK}"]`);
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
