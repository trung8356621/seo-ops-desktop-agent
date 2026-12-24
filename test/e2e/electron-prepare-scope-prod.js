'use strict';
/*
 * READ-ONLY production acceptance: Prepare website selection inside the steps + Market Research at cluster level.
 *  - Prepare header: no website selector; language and Agent Provider selectors present.
 *  - Industry Context and Market Research show cluster scope, no website selector.
 *  - Market Research shows the latest research of the cluster (rejected session mr_01ma56p9…, 49 findings) in the
 *    review tab, identically whatever website is selected elsewhere; nothing is clicked that writes.
 *  - Website Direction, Master Strategy and Keyword Foundation: the in-section selector walks all six websites.
 *  - Other modules keep the header website selector.
 * Backend calls are reads only. No research run, no AI turn, no approval / reject / reopen, no paid API.
 * Runs on a throwaway copy of the sealed DEV profile (key #20).
 *
 * Usage: node test/e2e/electron-prepare-scope-prod.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth'];
const EXPECT_REF = process.env.MR_EXPECT_REF || 'mr_01ma56p96qabz01mqv9s69re1g';

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'prepare-scope-prod'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-scope-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  const R = { started_at: new Date().toISOString(), mode: 'read-only (production)', steps: {}, writes_attempted: [] };
  const pass = (id, ok, detail = {}) => { R.steps[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 500)); };
  let page;
  const errors = [];
  const shot = (name) => page.screenshot({ path: path.join(outDir, name), fullPage: false });
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    // Guard: record (and refuse to send) any Market Research write the UI might attempt.
    await app.evaluate(({ ipcMain }) => {
      for (const ch of ['mr:approve', 'mr:reject', 'mr:reopen', 'mr:cancel', 'mr:start', 'mr:resume', 'mr:requestChanges', 'mr:auditApply', 'mr:openRevision', 'mr:acknowledgeGaps']) {
        try { ipcMain.removeHandler(ch); ipcMain.handle(ch, () => { global.__mrWrites = (global.__mrWrites || []).concat(ch); return { ok: false, error: { kind: 'blocked', message: 'read-only acceptance' } }; }); } catch { /* not registered */ }
      }
    });
    await page.setViewportSize({ width: 1500, height: 950 }).catch(() => {});
    const connected = await page.locator('.who .pill-ok').waitFor({ timeout: 60000 }).then(() => true).catch(() => false);
    pass('P0_connected', connected);
    if (!connected) return;
    await page.waitForTimeout(Number(process.env.PW_SETTLE_MS || 20000));

    // Other modules keep the header website selector.
    const sites = await page.locator('[data-scope="site"] option').evaluateAll((els) => els.map((e) => ({ id: e.value, label: e.textContent })).filter((o) => /^\d+$/.test(o.id)));
    pass('P1_other_modules_keep_header_selector', sites.length === 6, { sites: sites.map((s) => s.label) });

    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="settings"]').click();
    await page.waitForTimeout(800);
    const header = { site: await page.locator('[data-scope="site"]').count(), language: await page.locator('[data-scope="language"]').count(), provider: await page.locator('[data-scope="provider"]').count(), note: await page.locator('[data-scope="prepare-sections"]').count() };
    pass('P2_prepare_header_without_website_selector', header.site === 0 && header.language === 1 && header.provider === 1 && header.note === 0, header);

    // Industry Context: cluster scope.
    await page.locator('[data-prepare-step="industry"]').click();
    await page.locator('[data-prepare-scope="cluster"]').waitFor({ timeout: 30000 });
    pass('P3_industry_cluster_scope', (await page.locator('[data-prepare-site-select]').count()) === 0, { text: await page.locator('[data-prepare-scope]').innerText() });
    await shot('01-industry-cluster-scope.png');

    // Market Research: cluster level, latest research visible in the review tab.
    await page.locator('[data-prepare-step="market-research"]').click();
    await page.locator('[data-mr-view], [data-mr-presence="error"]').first().waitFor({ timeout: 240000 });
    const presence = await page.locator('[data-mr-presence]').first().getAttribute('data-mr-presence');
    const scopeText = await page.locator('[data-prepare-scope]').innerText();
    pass('P4_market_research_cluster_scope', (await page.locator('[data-prepare-site-select]').count()) === 0 && presence !== 'error', { presence, scope: scopeText, cluster: await page.locator('[data-mr-view]').getAttribute('data-mr-cluster').catch(() => null) });
    await shot('02-market-research-cluster.png');
    await page.locator('[data-mr-tab="review"]').click();
    const review = await page.locator('[data-mr-review]').waitFor({ timeout: 180000 }).then(() => true).catch(() => false);
    const reviewState = review ? await page.locator('[data-mr-review]').getAttribute('data-mr-review') : null;
    const counts = review ? await page.locator('[data-mr-claim-count]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-mr-claim-count'), Number((e.textContent.match(/(\d+)\s*$/) || [])[1])]))) : {};
    const total = Object.values(counts).reduce((n, v) => n + (v || 0), 0);
    const refShown = review ? (await page.locator('[data-mr-review]').innerText()).includes(EXPECT_REF) : false;
    const reopenButton = await page.locator('[data-mr-act="reopen"]').count();
    const reopenUnsupported = await page.locator('[data-mr-reopen-unsupported]').count();
    pass('P5_rejected_research_visible', review && refShown && total === 49, { reviewState, counts, total, refShown, rejectedCard: await page.locator('[data-mr-rejected]').count(), reopenButton, reopenUnsupported });
    if (process.env.EXPECT_REOPEN === '1') pass('P5b_reopen_offered_not_clicked', reopenButton === 1 && reopenUnsupported === 0, { reopenButton });
    // Shared API Capability & Evidence layer seen by the Desktop (read only).
    const se = await page.evaluate(async (ref) => { const ov = await window.agent.marketResearch.overview(null, {}); const r = await window.agent.marketResearch.tools(ov.ok ? ov.data.anchor_site_id : null, ref, {}); return r.ok ? { state: r.data.server_evidence && r.data.server_evidence.state, keys: Object.keys(r.data.server_evidence || {}) } : { error: r.error }; }, EXPECT_REF);
    pass('P9_shared_evidence_layer', !!se && se.state === 'available', se);
    await page.locator('[data-mr-rejected]').first().scrollIntoViewIfNeeded().catch(() => {});
    await shot('03-market-research-rejected-review.png');

    // Per-website steps: in-section selector walks all six websites.
    for (const [step, file] of [['website-strategy', '04'], ['master-strategy', '05'], ['foundation', '06']]) {
      await page.locator(`[data-prepare-step="${step}"]`).click();
      const sel = page.locator(`[data-prepare-site-select="${step}"]`);
      const ok = await sel.waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
      const visited = [];
      if (ok) {
        for (const s of sites) {
          await sel.selectOption(s.id);
          await page.waitForTimeout(Number(process.env.PW_STEP_MS || 2500));
          // Classify only once this website's lifecycle has arrived (no stale lock from the previous website).
          await page.locator(`[data-prepare-life-loading="${step}"]`).waitFor({ state: 'detached', timeout: 60000 }).catch(() => {});
          const value = await sel.inputValue();
          const locked = await page.locator(`[data-prepare-locked="${step}"]`).count();
          const http = ((await page.locator('[data-prepare-step-detail]').innerText().catch(() => '')).match(/HTTP \d{3}/g) || []);
          visited.push({ site: s.label, selected: value === s.id, shows: locked ? 'locked' : 'step', http });
          if (s === sites[sites.length - 1] || s === sites[0]) await shot(`${file}-${step}-site${s.id}.png`);
        }
      }
      if (step === 'master-strategy') {
        await sel.selectOption(sites[0].id);
        await page.waitForTimeout(Number(process.env.PW_STEP_MS || 2500));
        const panel = await page.locator('[data-ms="proposed-additions"]').count();
        pass('P10_master_strategy_proposed_additions_panel', panel === 1, { site: sites[0].label, panel, dismiss: await page.locator('[data-act="dismiss-proposed"]').count() });
        await shot('05b-master-strategy-proposals-site1.png');
      }
      pass(`P6_${step}_six_websites`, ok && visited.length === 6 && visited.every((v) => v.selected), { visited: visited.map((v) => `${v.site}:${v.selected ? v.shows : 'x'}`) });
      pass(`P6b_${step}_content_loaded`, visited.length === 6 && visited.every((v) => v.http.length === 0), { http: visited.filter((v) => v.http.length).map((v) => `${v.site}:${v.http.join(',')}`) });
    }

    // Research persists across website changes: back to Market Research, same session and counts.
    await page.locator('[data-prepare-step="market-research"]').click();
    await page.locator('[data-mr-view]').waitFor({ timeout: 240000 });
    await page.locator('[data-mr-tab="review"]').click();
    const again = await page.locator('[data-mr-review]').waitFor({ timeout: 180000 }).then(() => true).catch(() => false);
    const counts2 = again ? await page.locator('[data-mr-claim-count]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-mr-claim-count'), Number((e.textContent.match(/(\d+)\s*$/) || [])[1])]))) : {};
    pass('P7_research_persists_after_switching_websites', again && JSON.stringify(counts2) === JSON.stringify(counts), { counts2 });
    await shot('07-market-research-after-switching.png');

    // Header selector still there outside Prepare.
    await page.locator('[data-nav="planning"]').click().catch(() => {});
    await page.waitForTimeout(800);
    pass('P8_header_selector_back_outside_prepare', (await page.locator('[data-scope="site"]').count()) === 1);
  } catch (e) {
    pass('ERROR', false, { message: String(e && e.message).slice(0, 400) });
    if (page) await shot('99-error.png').catch(() => {});
  } finally {
    R.writes_attempted = await app.evaluate(() => global.__mrWrites || []).catch(() => ['unknown']);
    R.console_errors = errors.slice(0, 20);
    R.finished_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
    console.log('writes attempted:', JSON.stringify(R.writes_attempted));
  }
})();
