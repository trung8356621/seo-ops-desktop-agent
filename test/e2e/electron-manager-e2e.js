'use strict';
/*
 * Native Manager Platform E2E (Electron UI + main process) against the local fake SEO-OPS server and the dev-only
 * Mock ACP agent (scripted manager replies). Data is SYNTHETIC (site5.test/site7.test/site9.test) and only mirrors
 * backend response shapes. This proves the Desktop pipeline (auth gate, scope, dashboards, typed output, template
 * revisions, Plan Preview, no mutation). It is NOT the live production-data acceptance and NOT a model-quality test.
 *
 * Usage: node test/e2e/electron-manager-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY, PLANNER_KEY, FAKE_KEY } = require('../fake-seo-ops-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'native-manager-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const log = [];
  const server = await start(0, { log });
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: {
      ...process.env,
      PATH: (process.env.PATH || '').split(path.delimiter).filter((p) => !/[\\/]agy[\\/]/i.test(p)).join(path.delimiter),
      LOCALAPPDATA: path.join(userData, 'no-localappdata'),
      HOME: path.join(userData, 'no-home'),
      DESKTOP_AGENT_DEV_MOCK: '1',
      DESKTOP_AGENT_USER_DATA: userData,
    },
  });
  const R = { scenarios: {}, transcript: [] };
  const pass = (id, ok, detail) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  const shot = async (page, name) => { await page.screenshot({ path: path.join(outDir, name) }); };
  let page;
  try {
    page = await app.firstWindow();
    const rendererErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') rendererErrors.push(m.text()); });
    page.on('dialog', (d) => { R.dialog = d.message(); d.dismiss(); });
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});

    R.security = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      const p = w.webContents.getLastWebPreferences();
      return { contextIsolation: p.contextIsolation, sandbox: p.sandbox, nodeIntegration: p.nodeIntegration };
    });

    const url = page.locator('.settings input').nth(0);
    const key = page.locator('.settings input[type=password]');
    const saveAndConnect = async (k) => {
      await url.fill(base);
      await key.fill(k);
      await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    };
    await url.waitFor({ timeout: 15000 });

    // S3 Staff (planner) blocked by the backend.
    await saveAndConnect(PLANNER_KEY);
    await page.locator('[data-error="connect"]').waitFor({ timeout: 15000 });
    const blockedText = await page.locator('[data-error="connect"]').innerText();
    const navDisabled = await page.locator('[data-nav="overview"]').isDisabled();
    await shot(page, '03-staff-blocked.png');
    pass('S3_staff_blocked', /Manager trở lên/.test(blockedText) && navDisabled, { message: blockedText.split('\n')[0], navDisabled });

    // S1 Dashboard (account overview) with the Manager key (exclude mode, site 9 excluded).
    await saveAndConnect(MANAGER_KEY);
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });
    await page.locator('[data-nav="overview"]').click();
    await page.locator('[data-template="account-overview"] .metric-value').first().waitFor({ timeout: 15000 });
    await page.waitForFunction(() => !document.querySelector('[data-template="account-overview"] .skeleton'));
    await sleep(500);
    const overview = await page.locator('[data-template="account-overview"]').innerText();
    await shot(page, '01-dashboard-overview.png');
    // Expected synthetic sums over sites 5 (vi) + 7 (vi): articles 412+128 = 540, keywords 374+88 = 462
    pass('S1_dashboard', /540/.test(overview) && /462/.test(overview) && /không gọi AI/.test(overview), { principal: await page.locator('.who').innerText() });

    // S4 Exclude scope: site 9 not offered and refused by the main process / backend.
    const siteOptions = await page.locator('[data-scope="site"] option').allTextContents();
    const site9 = await page.evaluate(async () => {
      const r = await window.agent.manager.dashboard('site-overview', { siteId: 9, dataLanguage: 'en' });
      return r.ok ? 'served' : r.error.message;
    });
    pass('S4_exclude_scope', !siteOptions.some((o) => /site9/.test(o)) && siteOptions.some((o) => /site5/.test(o)) && site9 !== 'served', { siteOptions, site9 });

    // S2 Site + data language drill-down.
    await page.locator('[data-scope="site"]').selectOption('5');
    await page.locator('[data-template="site-overview"] .metric-value').first().waitFor({ timeout: 15000 });
    await sleep(800);
    const siteVi = await page.locator('[data-template="site-overview"]').innerText();
    await shot(page, '02a-site5-vi.png');
    await page.locator('[data-scope="language"]').selectOption('en');
    await page.waitForFunction(() => /425/.test((document.querySelector('[data-template="site-overview"]') || {}).innerText || ''), null, { timeout: 15000 });
    const siteEn = await page.locator('[data-template="site-overview"]').innerText();
    await shot(page, '02b-site5-en.png');
    await page.locator('[data-scope="language"]').selectOption('all');
    await page.waitForFunction(() => /837/.test((document.querySelector('[data-template="site-overview"]') || {}).innerText || ''), null, { timeout: 15000 });
    await page.locator('[data-scope="language"]').selectOption('vi');
    pass('S2_site_language', /412/.test(siteVi) && /425/.test(siteEn) && !/412/.test(siteEn), { vi: 'articles 412', en: 'articles 425', all: 'articles 837' });

    // Operations + Members dashboards (Manager API, with honest gaps).
    await page.locator('[data-nav="operations"]').click();
    await page.locator('[data-template="operations"] .metric-value').first().waitFor({ timeout: 15000 });
    await sleep(500);
    R.operations = (await page.locator('[data-template="operations"]').innerText()).slice(0, 400);
    await shot(page, '01b-operations.png');
    await page.locator('[data-nav="members"]').click();
    await page.locator('[data-template="members"] .metric-value').first().waitFor({ timeout: 15000 });
    await sleep(500);
    await shot(page, '01c-members.png');

    // Agent area with the scripted Mock ACP provider.
    await page.locator('[data-nav="agent"]').click();
    await page.locator('.agent-side select').selectOption('mock-acp');
    const box = page.locator('.composer textarea');
    const ask = async (text, waitSel, { timeout = 30000 } = {}) => {
      const before = await page.locator('.msg.assistant:not(.live)').count();
      await box.fill(text);
      await box.press('Enter');
      await page.waitForFunction((n) => document.querySelectorAll('.msg.assistant:not(.live)').length > n, before, { timeout });
      const last = page.locator('.msg.assistant:not(.live)').last();
      if (waitSel) await last.locator(waitSel).first().waitFor({ timeout: 5000 });
      const t = await last.innerText();
      R.transcript.push({ user: text, assistant: t.slice(0, 1500) });
      return last;
    };
    await page.getByRole('button', { name: '+ Mới' }).click();

    // S5 Agent report: metric + table + chart + analysis, numbers from current_data.
    const rep = await ask('Tạo báo cáo tổng quan bài viết với metric, bảng và biểu đồ, kèm phân tích.', '.tb-report');
    const repText = await rep.innerText();
    const hasChart = await rep.locator('svg').count();
    const hasTable = await rep.locator('table.dt').count();
    await shot(page, '05-agent-report.png');
    pass('S5_agent_report', /412/.test(repText) && /96/.test(repText) && hasChart > 0 && hasTable > 0 && /Phân tích/.test(repText), { metric: /412/.test(repText), chart: hasChart, table: hasTable });

    // S6 Agent proposes adding a metric to Article Report → plan → validate → approve → apply.
    const tpl = await ask('Thêm số bài viết chưa có internal link và tỷ lệ phần trăm vào Article Report.', '.plan-steps');
    await tpl.getByRole('button', { name: 'Mở trong Plans →' }).click();
    await page.locator('.plans h2').waitFor();
    await page.getByRole('button', { name: 'Kiểm tra' }).click();
    await page.locator('.ok-line').waitFor({ timeout: 10000 });
    const diffText = await page.locator('.diff').first().innerText().catch(() => '');
    await page.getByRole('button', { name: 'Xem trước với dữ liệu thật' }).click();
    await page.locator('.plans .metric-label', { hasText: '% chưa có internal link' }).waitFor({ timeout: 10000 });
    await shot(page, '06a-template-plan-preview.png');
    await page.getByRole('button', { name: 'Duyệt', exact: true }).click();
    await page.locator('.plans .pill-plan-approved').first().waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: 'Thực thi (chỉ cấu hình)' }).click();
    await page.locator('.plans .pill-plan-executed').first().waitFor({ timeout: 10000 });
    await shot(page, '06b-template-plan-executed.png');
    pass('S6_agent_template_change', /no_internal_links/.test(diffText), { diff: diffText.slice(0, 300) });

    // S7 New version used by the Report (no rebuild) and by the next agent turn.
    await page.locator('[data-nav="reports"]').click();
    await page.getByRole('button', { name: /Article Report/ }).click();
    await page.locator('[data-template="article-report"] .metric-label', { hasText: '% chưa có internal link' }).waitFor({ timeout: 15000 });
    await sleep(500);
    const reportText = await page.locator('[data-template="article-report"]').innerText();
    await shot(page, '07a-article-report-v1.png');
    await page.locator('[data-nav="agent"]').click();
    const again = await ask('Thêm số bài viết chưa có internal link vào Article Report lần nữa.', '.plan-steps');
    const againText = await again.innerText();
    // The next agent turn received the active v1 definition: its analysis names v1 and re-adding the same field is rejected.
    const latest = await page.evaluate(async () => {
      const list = (await window.agent.plans.list()).data;
      const rec = (await window.agent.plans.get(list[0].id)).data;
      return { analysis: rec.plan.analysis, status: rec.status, issues: (rec.validation && rec.validation.issues || []).map((i) => i.message) };
    });
    R.reuse = latest;
    pass('S7_preview_approve_reuse', /23[.,]3/.test(reportText) && /v1/.test(latest.analysis || '') && latest.status === 'invalid' && /Thêm chỉ số internal link/.test(againText), { reportVersion: (reportText.match(/v\d+ \((System Default|Organization)\)/) || [])[0] || null, value: '96 / 412 = 23.3%' });

    // S8 Template rollback to v0 through a plan (history tab → Khôi phục → Duyệt & áp dụng).
    await page.locator('[data-nav="templates"]').click();
    await page.locator('.tpl-list li', { hasText: 'Article Report' }).click();
    await page.getByRole('button', { name: /Lịch sử/ }).click();
    await page.locator('tr', { hasText: /^v?0|System/ }).getByRole('button', { name: 'Khôi phục' }).first().click();
    await page.getByRole('button', { name: 'Duyệt & áp dụng' }).waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: 'Duyệt & áp dụng' }).click();
    await page.locator('td', { hasText: 'rollback' }).first().waitFor({ timeout: 10000 });
    await shot(page, '08a-template-history-rollback.png');
    await page.locator('[data-nav="reports"]').click();
    await page.getByRole('button', { name: /Article Report/ }).click();
    await page.locator('[data-template="article-report"] .metric-value').first().waitFor({ timeout: 15000 });
    await sleep(800);
    const afterRollback = await page.locator('[data-template="article-report"]').innerText();
    await shot(page, '08b-article-report-after-rollback.png');
    const versions = await page.evaluate(async () => (await window.agent.templates.get('article-report')).data.history.map((h) => `${h.version}:${h.operation || h.source || ''}`));
    pass('S8_template_rollback', !/% chưa có internal link/.test(afterRollback), { history: versions });

    // S9 + S11 SEO improvement plan, cross-module with dependencies; S12 no mutation.
    await page.locator('[data-nav="agent"]').click();
    const seo = await ask('Phân tích website và lập kế hoạch cải thiện SEO cho Keyword, Internal Link và Article.', '.plan-steps');
    const seoText = await seo.innerText();
    await seo.getByRole('button', { name: 'Mở trong Plans →' }).click();
    await page.locator('.plans h2').waitFor();
    await page.getByRole('button', { name: 'Kiểm tra' }).click();
    await page.locator('.plans .card', { hasText: 'Kết quả kiểm tra' }).waitFor({ timeout: 10000 });
    await sleep(500);
    const planDetail = await page.locator('.plans .tpl-main').innerText();
    await shot(page, '09-seo-plan-validated.png');
    const status = await page.locator('.plans .tv-head .pill').first().innerText();
    let execResult = null;
    if (/Hợp lệ/.test(status)) {
      await page.getByRole('button', { name: 'Duyệt', exact: true }).click();
      await page.locator('.plans .pill-plan-approved').first().waitFor({ timeout: 10000 });
      await page.getByRole('button', { name: 'Thực thi (chỉ cấu hình)' }).click();
      await sleep(800);
      execResult = await page.evaluate(async () => {
        const list = (await window.agent.plans.list()).data;
        const p = list.find((x) => /liên module/.test(x.title));
        const rec = (await window.agent.plans.get(p.id)).data;
        return { status: rec.status, results: rec.execution && rec.execution.results.map((r) => r.status), businessMutations: rec.execution && rec.execution.businessMutations };
      });
      await shot(page, '12-plan-approved-not-executed.png');
    }
    const modules = ['seo.topics', 'seo.keywords', 'seo.articles', 'seo.internal_links', 'seo.content_projects'];
    pass('S9_seo_plan', /Kế hoạch cải thiện SEO/.test(seoText) && /Content Project/.test(planDetail), { status });
    pass('S11_cross_module_plan', modules.every((m) => planDetail.includes(m)) && /k1/.test(planDetail) && /ngoài rollback|outside rollback/i.test(planDetail), { modules });

    // S10 Separate Keyword, Internal Link, Article plans.
    await page.locator('[data-nav="agent"]').click();
    const sep = await ask('Lập 3 kế hoạch riêng cho Keyword, Internal Link và Article.', '.plan-steps');
    const planBlocks = await sep.locator('.plan-steps').count();
    const sepText = await sep.innerText();
    await shot(page, '10-separate-plans.png');
    pass('S10_separate_plans', planBlocks === 3 && /Kế hoạch Keyword/.test(sepText) && /Kế hoạch Internal Link/.test(sepText) && /Kế hoạch Article/.test(sepText), { planBlocks });

    // Unsafe output → safe fallback (no HTML/JS rendered).
    const bad = await ask('Hiển thị bằng html giúp tôi', null);
    const fallback = await bad.locator('.tb-fallback').count();
    R.unsafeOutput = { fallbackBlocks: fallback, dialog: R.dialog || null, scriptTags: await bad.locator('script').count() };

    // S12 No business mutation: only read endpoints and plan validation hit the backend; business steps not_enabled.
    const writes = log.filter((e) => !(e.method === 'GET' || (e.method === 'POST' && (e.path.endsWith('/mcp') || e.path.endsWith('/manager/plans/validate')))));
    const site9Hits = log.filter((e) => e.site === 9);
    pass('S12_no_mutation', writes.length === 0 && (!execResult || (execResult.businessMutations === 0 && execResult.results.every((s) => s === 'not_enabled' || s === 'skipped_dependency_not_executed'))) && fallback > 0 && !R.dialog,
      { backendRequests: log.length, nonReadRequests: writes.length, execution: execResult, site9Requests: site9Hits.length });

    // Legacy backend (no Manager API): honest "unavailable" + gaps, no fake numbers.
    await page.locator('[data-nav="settings"]').click();
    await saveAndConnect(FAKE_KEY);
    await page.locator('.who .pill-partial').waitFor({ timeout: 15000 });
    await page.locator('[data-nav="operations"]').click();
    await page.locator('[data-template="operations"] .metric-value').first().waitFor({ timeout: 15000 });
    await sleep(500);
    R.legacy = { banner: await page.locator('.banner.warn').first().innerText().catch(() => null), operations: (await page.locator('[data-template="operations"]').innerText()).slice(0, 300) };
    await shot(page, '13-legacy-backend-gaps.png');

    R.rendererErrors = rendererErrors.slice(0, 10);
    R.ok = Object.values(R.scenarios).every((s) => s.result === 'PASS');
  } catch (err) {
    R.ok = false;
    R.error = String((err && err.stack) || err);
    try { await page.screenshot({ path: path.join(outDir, '99-failure.png') }); } catch { /* ignore */ }
  } finally {
    await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(outDir, 'e2e-result.json'), JSON.stringify(R, null, 2));
  console.log(JSON.stringify({ ok: R.ok, scenarios: Object.fromEntries(Object.entries(R.scenarios).map(([k, v]) => [k, v.result])), error: R.error }, null, 2));
  process.exit(R.ok ? 0 : 1);
})();
