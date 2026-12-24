'use strict';
/*
 * Prepare UX finishing pass (FlaUI re-audit 2026-12-21) — real Electron against the local fake SEO-OPS server and the
 * dev-only Mock ACP agent. SYNTHETIC data; 0 real Provider calls, 0 production calls.
 *
 * F1 Website Direction: cluster-wide confirmation is a separate card with the exact website list before execution;
 *    editing names its single-website scope; the confirm call still sends every website (backend rule unchanged).
 * F2 Master Strategy: Website Direction wording.
 * F3 Keyword Foundation: pending review count has "Mở hàng chờ duyệt" when permitted, the exact prerequisite when blocked.
 * F4 HTTP 429: the failed read ends loading, shows the error and an inline retry that recovers.
 *
 * Usage: node test/e2e/electron-prepare-ux-finishing-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const MOCK = path.join(__dirname, '..', 'fixtures', 'mock-research-agent.js');

// foundation/status fixtures: site 5 = Strategy not confirmed (KF blocked) with 120 proposals;
// site 7 = Strategy confirmed (KF open) with 40 proposals.
const kfStatus = (siteId) => {
  const open = Number(siteId) === 7;
  return {
    site_id: Number(siteId), state: open ? 'review' : 'blocked', lifecycle: open ? 'keyword_review' : 'strategy',
    industry_init: { step0_ready: true, ready: true, catalog_ready: true, can_start_strategy: true, state: 'confirmed' },
    strategy_init: open ? { state: 'confirmed', confirmed_version: 1, can_start_keyword_audit: true } : { state: 'draft', can_start_keyword_audit: false },
    strategy: open ? { active_version: 1 } : { active_version: null },
    coverage: { inventory_total: 500, evaluated: 500, pending: 0, retrieved: 500, by_state: { proposed: open ? 40 : 120, applied: 0 } },
    gate: true, unlocked: false, reasons: [],
  };
};

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'prepare-ux-finishing-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-fin-'));
  const server = await start(0, { log: [] });
  server.workflowFixtures = { 'foundation/status': (input) => kfStatus(input.site_id) };
  const ind = server.industry.state;
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_MOCK_AGENT: MOCK, DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1' },
  });
  const R = { started_at: new Date().toISOString(), agent: 'mock-acp (NOT a model)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 600)); };
  let page;
  const shot = async (name, loc) => { if (loc) { await loc.scrollIntoViewIfNeeded().catch(() => {}); await loc.screenshot({ path: path.join(outDir, name) }).catch(() => page.screenshot({ path: path.join(outDir, name) })); } else await page.screenshot({ path: path.join(outDir, name) }); };
  const errors = [];
  const step = async (id) => { await page.locator(`[data-prepare-step="${id}"]`).click(); await page.waitForTimeout(400); };
  const pickSite = async (module, siteId) => {
    const sel = page.locator(`[data-prepare-site-select="${module}"]`);
    if (await sel.count() && (await sel.inputValue()) !== String(siteId)) { await sel.selectOption(String(siteId)); await page.waitForTimeout(600); }
  };
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 1000 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="provider"]').selectOption('mock-acp').catch(() => {});
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="settings"]').click().catch(() => {});

    // ---- F1 Website Direction ---------------------------------------------------------------------
    await step('website-strategy');
    const wsCard = page.locator('[data-industry-group-directions="1"]');
    await wsCard.waitFor({ timeout: 30000 });
    // Generate drafts for the cluster with the mock agent (no model), so the preview has valid weights.
    await wsCard.locator('[data-ws-generate="1"] > summary').click();
    await wsCard.locator('[data-act="group-directions-generate"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-industry-group-directions="1"] [data-ws-stacked-bar]').length === 2, null, { timeout: 60000 });
    const scope = wsCard.locator('[data-ws-cluster-scope="1"]');
    const order = await page.evaluate(() => {
      const c = document.querySelector('[data-ws-cluster-scope="1"]'); const e = document.querySelector('[data-ws-editor]');
      return !!(c && e && (c.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING));
    });
    const confirmBeforePreview = await wsCard.locator('[data-act="group-directions-confirm"]').count();
    const editScope = (await wsCard.locator('[data-ws-edit-scope]').first().innerText().catch(() => '')).trim();
    const countText = await scope.locator('[data-ws-cluster-confirmed]').getAttribute('data-ws-cluster-confirmed');
    await shot('F1a-direction-cluster-scope.png', scope);
    await scope.locator('[data-act="group-directions-preview"]').click();
    const preview = scope.locator('[data-ws-confirm-preview]');
    await preview.waitFor({ timeout: 10000 });
    const listed = await preview.locator('[data-ws-preview-site]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ws-preview-site')));
    const confirmBtn = preview.locator('[data-act="group-directions-confirm"]');
    const btnText = (await confirmBtn.innerText()).trim();
    await shot('F1b-direction-confirm-preview.png', scope);
    // Cancel executes nothing.
    const callsBeforeCancel = ind.calls.filter((c) => /direction-confirm/.test(c)).length;
    await scope.locator('[data-act="group-directions-preview-cancel"]').click();
    const callsAfterCancel = ind.calls.filter((c) => /direction-confirm/.test(c)).length;
    const previewGone = (await scope.locator('[data-ws-confirm-preview]').count()) === 0;
    pass('F1_cluster_confirmation_separate_with_exact_list', order && confirmBeforePreview === 0 && /site5\.test|site7\.test|Chỉnh sửa ở đây chỉ thay đổi bản nháp/.test(editScope)
      && listed.slice().sort().join() === 'site5.test,site7.test' && /Xác nhận 2 website/.test(btnText) && countText === '0/2'
      && callsBeforeCancel === 0 && callsAfterCancel === 0 && previewGone,
    { order, confirmBeforePreview, editScope: editScope.slice(0, 160), countText, listed, btnText, callsAfterCancel });
    // Execute: one call, every website of the cluster (backend rule unchanged).
    await scope.locator('[data-act="group-directions-preview"]').click();
    await scope.locator('[data-act="group-directions-confirm"]').click();
    await page.waitForFunction(() => (document.querySelector('[data-ws-cluster-confirmed]') || {}).getAttribute && document.querySelector('[data-ws-cluster-confirmed]').getAttribute('data-ws-cluster-confirmed') === '2/2', null, { timeout: 20000 });
    const confirmCalls = ind.calls.filter((c) => /direction-confirm/.test(c)).length;
    pass('F1b_confirm_sends_whole_cluster_once', confirmCalls === 1 && Object.keys(ind.confirmed).map(Number).sort().join() === '5,7', { confirmCalls, confirmed: Object.keys(ind.confirmed) });
    await shot('F1c-direction-confirmed.png', scope);

    // ---- F3 Keyword Foundation --------------------------------------------------------------------
    await step('foundation');
    await pickSite('foundation', 5);
    const blocked = page.locator('[data-prepare-kf-review-blocked="1"]');
    await blocked.waitFor({ timeout: 30000 });
    const blockedText = (await blocked.innerText()).trim();
    const pendingLine = (await page.locator('[data-prepare-pending="review"]').innerText()).trim();
    const goBtn = await page.locator('[data-prepare-kf-review-go="master-strategy"]').count();
    const openWhenBlocked = await page.locator('[data-prepare-kf-review-open]').count();
    await shot('F3a-kf-blocked-prerequisite.png', page.locator('[data-prepare-step-detail]'));
    pass('F3a_blocked_prerequisite_beside_count', /120 keyword đề xuất chờ duyệt/.test(pendingLine) && /duyệt cần Master Strategy đã xác nhận cho website này/.test(blockedText) && goBtn === 1 && openWhenBlocked === 0, { pendingLine, blockedText });
    await pickSite('foundation', 7);
    const openBtn = page.locator('[data-prepare-kf-review-open="1"]');
    await openBtn.waitFor({ timeout: 30000 });
    const pendingOpen = (await page.locator('[data-prepare-pending="review"]').innerText()).trim();
    await page.locator('[data-view="foundation"] [data-fnd="steps"]').waitFor({ timeout: 30000 });
    await page.locator('[data-view="foundation"] [data-step="0"]').click().catch(() => {});
    await openBtn.click();
    await page.waitForTimeout(900);
    const tabOn = await page.locator('[data-view="foundation"] [data-step="2"]').getAttribute('class');
    const target = await page.evaluate(() => {
      const el = document.querySelector('[data-fnd="review"], [data-fnd="review-gated"], [data-fnd="need-step1"]') || document.querySelector('[data-fnd="steps"]');
      if (!el) return null; const r = el.getBoundingClientRect(); return { fnd: el.getAttribute('data-fnd'), top: Math.round(r.top), inView: r.top < window.innerHeight && r.bottom > 0 };
    });
    await shot('F3b-kf-open-review.png');
    pass('F3b_direct_access_to_pending_review', /40 keyword đề xuất chờ duyệt/.test(pendingOpen) && /\bon\b/.test(tabOn || '') && !!target && target.inView, { pendingOpen, tabOn, target });

    // ---- F2 Master Strategy wording -----------------------------------------------------------------
    await step('master-strategy');
    await pickSite('master-strategy', 5);
    await page.locator('[data-view="master-strategy"], [data-ms="load-error"]').first().waitFor({ timeout: 30000 });
    const msText = await page.locator('[data-prepare-step-detail]').innerText();
    pass('F2_master_strategy_direction_wording', !/Website Strategy được xác nhận/.test(msText), { hasDirectionWording: /Website Direction/.test(msText) });

    // ---- F4 HTTP 429 --------------------------------------------------------------------------------
    server.force429 = new Set(['foundation/status', 'foundation/strategy']);
    await step('foundation');
    await pickSite('foundation', 5);
    await page.waitForTimeout(25000); // let the Desktop's 20 s status cache expire, then switch site to force fresh reads
    await pickSite('foundation', 7);
    await step('master-strategy');
    await step('foundation');
    const errLoc = page.locator('[data-prepare-asset-error="foundation"], [data-prepare-load-failed]').first();
    await errLoc.waitFor({ timeout: 30000 });
    const loadingStill = await page.locator('[data-prepare-step-detail]').evaluate((el) => /Đang tải…/.test(el.innerText));
    const errText = (await errLoc.innerText()).trim();
    const retry = page.locator('[data-prepare-retry="foundation"], [data-prepare-retry="all"]').first();
    const hasRetry = await retry.count();
    await shot('F4a-429-error-retry.png', page.locator('[data-prepare-step-detail]'));
    server.force429 = null;
    await retry.click();
    await page.locator('[data-prepare-pending="review"]').waitFor({ timeout: 30000 });
    const recovered = (await page.locator('[data-prepare-asset-error="foundation"]').count()) === 0;
    await shot('F4b-429-recovered.png', page.locator('[data-prepare-step-detail]'));
    pass('F4_429_error_with_inline_retry', !loadingStill && /429|Too Many/i.test(errText) && hasRetry === 1 && recovered, { loadingStill, errText: errText.slice(0, 200), hasRetry, recovered });

    // planning.legacy_nav.* comes from the uncommitted Planning work (the fake has no planning.bootstrap); not part of this pass.
    pass('F9_no_renderer_errors', errors.filter((e) => !/429|Too Many/i.test(e) && !/^planning\.legacy_nav\.bootstrap_failed/.test(e)).length === 0, { errors: errors.slice(0, 5) });
  } catch (e) {
    R.error = String(e && e.stack || e);
    console.log('ERROR', R.error);
    if (page) await page.screenshot({ path: path.join(outDir, 'F-error.png') }).catch(() => {});
  } finally {
    R.finished_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'prepare-ux-finishing-e2e.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    const failed = Object.entries(R.scenarios).filter(([, v]) => v.result !== 'PASS').map(([k]) => k);
    console.log(R.error ? 'RESULT: ERROR' : failed.length ? `RESULT: FAIL ${failed.join(',')}` : `RESULT: PASS ${Object.keys(R.scenarios).length}/${Object.keys(R.scenarios).length}`);
    process.exit(R.error || failed.length ? 1 : 0);
  }
})();
