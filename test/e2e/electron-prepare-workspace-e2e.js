'use strict';
/*
 * Prepare Owner workspace E2E (real Electron UI + main process) against the synthetic SEO-OPS fake server.
 * The research run uses the MOCK ACP agent (test/fixtures/mock-research-agent.js): NOT a model, no provider quota.
 *
 * Covers: Owner overview independent of the website selector, cluster cards, readiness matrix, website detail,
 * unassigned websites, a second cluster appearing on refresh, opening a step for one website, and the Market Research
 * review in its cluster and website views (domains, scopes, GSC comparison from the research input).
 *
 * Usage: node test/e2e/electron-prepare-workspace-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const MOCK = path.join(__dirname, '..', 'fixtures', 'mock-research-agent.js');

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'prepare-workspace-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-pw-'));
  const server = await start(0, { log: [] });
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_MOCK_AGENT: MOCK, DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1', DESKTOP_AGENT_FAKE_WEB: path.join(__dirname, '..', 'fixtures', 'fake-web.js') },
  });
  const R = { started_at: new Date().toISOString(), agent: 'mock-acp (NOT a model)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 500)); };
  let page;
  // Tall elements: the app scrolls inside .workspace, so grow the window to the element before capturing it.
  const shot = async (name, loc, full = false) => {
    if (!loc) return page.screenshot({ path: path.join(outDir, name), fullPage: full });
    const box = await loc.boundingBox().catch(() => null);
    const tall = box && box.height > 900 - 120;
    if (tall) { await page.setViewportSize({ width: 1440, height: Math.min(Math.ceil(box.height) + 260, 7000) }); await page.waitForTimeout(250); }
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    await loc.screenshot({ path: path.join(outDir, name) });
    if (tall) await page.setViewportSize({ width: 1440, height: 900 });
  };
  const errors = [];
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

    // ---- Owner overview -----------------------------------------------------------------------------
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="overview"]').click();
    await page.locator('[data-prepare-owner]').waitFor({ timeout: 30000 });
    await page.locator('[data-pw-matrix]').first().waitFor({ timeout: 30000 });
    await shot('W01-owner-overview.png', page.locator('[data-prepare-owner]'));
    const matrixSites = () => page.locator('[data-pw-matrix] [data-pw-site]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pw-site')));
    const before = { clusters: await page.locator('[data-pw-cluster]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pw-cluster'))), matrix: await matrixSites(), unassigned: await page.locator('[data-pw-unassigned-site]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pw-unassigned-site'))) };
    const shared = { industry: await page.locator('[data-pw-shared="industry"]').count(), research: await page.locator('[data-pw-shared="market-research"]').count(), scopeTags: await page.locator('[data-pw-shared] .pw-scope').allInnerTexts() };
    pass('PW1_owner_overview_all_sites_by_cluster', before.clusters.includes('balo') && before.matrix.slice().sort().join() === 'site5.test,site7.test' && before.unassigned.length === 0 && shared.industry === 1 && shared.research === 1, { ...before, ...shared });
    const ids = await page.locator('[data-prepare-owner]').innerText();
    pass('PW2_domains_not_numeric_ids', !/\bsite (5|7|9)\b/.test(ids) && /site5\.test/.test(ids), {});

    // Independent of the website selector.
    // Prepare has no header website selector (2026-12-20): switch the website inside a per-website module, come back.
    await page.locator('[data-prepare-tab="settings"]').click();
    await page.locator('[data-prepare-step="master-strategy"]').click();
    const sel = page.locator('[data-prepare-site-select="master-strategy"]');
    const selBefore = await sel.inputValue();
    await sel.selectOption(selBefore === '7' ? '5' : '7');
    await page.waitForTimeout(800);
    const selAfter = await sel.inputValue();
    await page.locator('[data-prepare-tab="overview"]').click();
    await page.locator('[data-pw-matrix]').first().waitFor({ timeout: 30000 });
    const afterSel = { selector: selAfter, matrix: await matrixSites() };
    pass('PW3_independent_of_selector', afterSel.matrix.join() === before.matrix.join(), { before: selBefore, ...afterSel });

    // ---- Website detail ------------------------------------------------------------------------------
    await page.locator('[data-pw-detail="site7.test"]').click();
    const detail = page.locator('[data-pw-site-detail="site7.test"]');
    await detail.waitFor({ timeout: 15000 });
    await page.waitForTimeout(500);
    await shot('W02-website-detail.png', detail);
    const parts = { direction: await detail.locator('[data-pw-detail-direction]').count(), strategy: await detail.locator('[data-pw-detail-strategy]').count(), foundation: await detail.locator('[data-pw-detail-foundation]').count() };
    // The numbered per-website dashboard is gone: the detail shows the three per-website assets directly.
    const tones = await detail.locator('[data-pw-asset]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-pw-asset')}=${e.getAttribute('data-pw-asset-tone')}`));
    pass('PW4_website_detail', parts.direction && parts.strategy && parts.foundation && tones.length === 3 && tones.every((t) => !/=loading$/.test(t)), { ...parts, tones });

    // ---- Website without a cluster, then a second cluster (fake layout switched; read on refresh) ------
    server.industry.state.layout = 'unassigned';
    await page.locator('[data-pw-refresh]').click();
    await page.locator('[data-pw-unassigned-site="site7.test"]').waitFor({ timeout: 30000 });
    await page.waitForTimeout(400);
    await shot('W04-unassigned-website.png', page.locator('[data-pw-unassigned]'));
    const un = { matrix: await matrixSites(), unassigned: await page.locator('[data-pw-unassigned-site]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pw-unassigned-site'))), detail: await page.locator('[data-pw-unassigned-site="site7.test"]').innerText() };
    pass('PW5_unassigned_website', un.matrix.join() === 'site5.test' && un.unassigned.join() === 'site7.test', un);
    server.industry.state.layout = 'split';
    await page.locator('[data-pw-refresh]').click();
    await page.locator('[data-pw-cluster="qua-tang"]').waitFor({ timeout: 30000 });
    await page.waitForTimeout(400);
    await shot('W05-two-clusters.png', page.locator('[data-prepare-owner]'));
    const two = { clusters: await page.locator('[data-pw-cluster]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pw-cluster'))), unassigned: await page.locator('[data-pw-unassigned]').count(), quaTangMatrix: await page.locator('[data-pw-matrix="qua-tang"] [data-pw-site]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pw-site'))), quaTangResearch: await page.locator('[data-pw-cluster="qua-tang"] [data-pw-shared="market-research"]').innerText() };
    pass('PW6_multiple_clusters', two.clusters.join() === 'balo,qua-tang' && two.unassigned === 0 && two.quaTangMatrix.join() === 'site7.test', two);
    server.industry.state.layout = null;
    await page.locator('[data-pw-refresh]').click();
    await page.locator('[data-pw-cluster="qua-tang"]').waitFor({ state: 'detached', timeout: 30000 });

    // ---- Open a step for one website from the matrix ---------------------------------------------------
    const cell = page.locator('[data-pw-matrix="balo"] [data-pw-asset="site5.test:master-strategy"]');
    await cell.click();
    await page.locator('[data-prepare-settings]').waitFor({ timeout: 15000 });
    const opened = { step: await page.locator('[data-prepare-step-detail]').getAttribute('data-prepare-step-detail'), site: await page.locator('[data-prepare-site-select="master-strategy"]').inputValue() };
    await shot('W06-open-step-for-site.png');
    pass('PW7_cell_opens_step_for_site', opened.step === 'master-strategy' && opened.site === '5', opened);

    // ---- Market Research review: cluster and website views ---------------------------------------------
    await page.locator('[data-prepare-step="market-research"]').click();
    await page.locator('[data-mr-discovery]').waitFor({ timeout: 30000 });
    // Start runs on the global Agent Provider (OpenCode on the mock agent; the isolated profile is not signed in).
    await page.locator('[data-scope="provider"] option[value="opencode"]').waitFor({ state: 'attached', timeout: 30000 });
    await page.evaluate((v) => { const el = document.querySelector('[data-scope="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }, 'opencode');
    await page.locator('[data-mr-run-provider="opencode"]').waitFor({ timeout: 10000 });
    await page.locator('[data-mr-act="start"]').click();
    await page.locator('[data-mr-progress="running"]').waitFor({ timeout: 30000 });
    await page.locator('[data-mr-progress]:not([data-mr-progress="running"])').waitFor({ timeout: 180000 });
    const runEnd = await page.locator('[data-mr-progress]').getAttribute('data-mr-progress');
    await page.locator('[data-mr-tab="review"]').click();
    await page.locator('[data-mr-review="review"]').waitFor({ timeout: 30000 });
    // GSC comparison and scope mix are supporting content in a collapsed <details> below the findings (2026-12-20).
    await page.locator('[data-mr-gsc-details]').waitFor({ timeout: 30000 });
    await page.evaluate(() => document.querySelectorAll('details[data-mr-gsc-details]').forEach((d) => { d.open = true; }));
    await page.locator('[data-mr-site-compare]').waitFor({ timeout: 30000 });
    await page.locator('[data-mr-section="opportunities"] .mr-sec-head').click();
    await page.waitForTimeout(400);
    await shot('W07-mr-cluster-view.png', page.locator('[data-mr-views]'));
    const clusterView = {
      run: runEnd,
      bars: await page.locator('[data-mr-site-bar]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mr-site-bar'))),
      scopeMix: await page.locator('[data-mr-scope-mix]').getAttribute('data-mr-scope-mix'),
      clusterScoped: await page.locator('[data-mr-scope="cluster"]').count(),
    };
    pass('PW8_mr_cluster_view', runEnd === 'submitted' && clusterView.bars.join() === 'site5.test,site7.test' && /cluster:[1-9]/.test(clusterView.scopeMix) && /site:[1-9]/.test(clusterView.scopeMix), clusterView);
    await page.locator('[data-mr-scope-filter="site"]').click();
    const siteOnly = await page.locator('[data-mr-finding]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mr-scope')));
    pass('PW9_scope_filter', siteOnly.length > 0 && siteOnly.every((x) => x === 'site'), { shown: siteOnly });

    await page.locator('[data-mr-view-tab="site"]').click();
    await page.locator('[data-mr-site-tab="site7.test"]').click();
    await page.locator('[data-mr-site-view="site7.test"]').waitFor({ timeout: 10000 });
    await page.evaluate(() => document.querySelectorAll('details[data-mr-site-gsc]').forEach((d) => { d.open = true; }));
    await shot('W08-mr-website-view-site7.png', page.locator('[data-mr-views]'));
    const s7 = { kpis: await page.locator('[data-mr-site-kpis]').innerText(), months: await page.locator('[data-mr-months]').getAttribute('data-mr-months'), groups: await page.locator('[data-mr-site-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mr-site-group'))), queries: await page.locator('[data-mr-site-queries]').getAttribute('data-mr-site-queries') };
    await page.locator('[data-mr-site-tab="site5.test"]').click();
    await page.locator('[data-mr-site-view="site5.test"]').waitFor({ timeout: 10000 });
    const s5 = { groups: await page.locator('[data-mr-site-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mr-site-group'))) };
    await shot('W09-mr-website-view-site5.png', page.locator('[data-mr-views]'));
    pass('PW10_mr_website_view', /\d/.test(s7.kpis) && Number(s7.months) === 6 && s7.groups.includes('cluster') && Number(s7.queries) > 0 && s5.groups.includes('cluster'), { site7: s7, site5: s5 });

    // Back to the Owner overview: the research state reaches the cluster card.
    await page.locator('[data-prepare-tab="overview"]').click();
    const research = page.locator('[data-pw-cluster="balo"] [data-pw-shared="market-research"]');
    await research.waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    const card = await research.innerText();
    await shot('W10-owner-overview-research-review.png', page.locator('[data-prepare-owner]'));
    const next = await page.locator('[data-pw-next]').getAttribute('data-pw-next').catch(() => null);
    pass('PW11_research_state_in_workspace', /Duyệt kết quả/.test(card) && next === 'market-research', { next, card: card.slice(0, 200) });

    // The fake server has no planning.bootstrap (Planning workflow, outside this view): App logs that and falls back.
    const relevant = errors.filter((e) => !/favicon|DevTools|Autofill|planning\.legacy_nav\.bootstrap_failed/i.test(e));
    pass('PW12_no_console_errors', relevant.length === 0, { errors: relevant.slice(0, 5) });
  } catch (e) {
    R.error = String(e && e.stack || e);
    console.error(e);
    if (page) await shot('W99-failure.png').catch(() => {});
  } finally {
    R.ended_at = new Date().toISOString();
    R.summary = { total: Object.keys(R.scenarios).length, pass: Object.values(R.scenarios).filter((s) => s.result === 'PASS').length };
    fs.writeFileSync(path.join(outDir, 'e2e-result.json'), JSON.stringify(R, null, 2));
    console.log(`SUMMARY ${R.summary.pass}/${R.summary.total}`);
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
    process.exit(R.error || R.summary.pass !== R.summary.total ? 1 : 0);
  }
})();
