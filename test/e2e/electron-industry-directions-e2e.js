'use strict';
/*
 * Industry Context E2E — real Electron (renderer + main + Industry adapter) against the local fake SEO-OPS server
 * (fake-industry.js) and the dev-only Mock ACP agent (scripted industry.group_directions reply). SYNTHETIC data.
 * Not a model-quality test; no real Provider.
 *
 * Default (report-first, Owner P0–P2): a finished group opens on the report overview fetched from industry.summary
 * only (no workspace / direction-context / Official Site Context); Generate builds a compact prompt although
 * direction-context is ~6 MB; generated sentences show under each domain, survive reload, are edited and confirmed;
 * research detail loads only when opened.
 *
 * Usage: node test/e2e/electron-industry-directions-e2e.js <outDir> [--race | --no-summary | --string-ids]
 *   --race        Agent takes ~5 s; mid-Generate the Manager leaves Industry and returns; that summary read is slow
 *                 (9 s) and issued before the save. Sentences must still appear and stay.
 *   --no-summary  older backend without industry.summary → wizard path; directions inside the group website card.
 *   --string-ids  backend returns site ids as strings (wizard path, MySQL-style rows).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TASK_LIMIT = 400000;

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'industry-e2e'));
  const race = process.argv.includes('--race');
  const stringIds = process.argv.includes('--string-ids');
  const noSummary = process.argv.includes('--no-summary') || stringIds;
  fs.mkdirSync(outDir, { recursive: true });
  const server = await start(0, { industry: { stringIds, noSummary, slowReads: race ? { 'summary:2': 9000 } : {} } });
  const fake = server.industry.state;
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-ind-'));
  const promptDump = path.join(outDir, 'mock-prompt.json');
  try { fs.unlinkSync(promptDump); } catch { /* none */ }
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: {
      ...process.env,
      PATH: (process.env.PATH || '').split(path.delimiter).filter((p) => !/[\\/]agy[\\/]/i.test(p)).join(path.delimiter),
      LOCALAPPDATA: path.join(userData, 'no-localappdata'),
      HOME: path.join(userData, 'no-home'),
      DESKTOP_AGENT_DEV_MOCK: '1',
      DESKTOP_AGENT_USER_DATA: userData,
      MOCK_DUMP_PROMPT: promptDump,
      ...(race ? { MOCK_TASK_DELAY_MS: '5000' } : {}),
    },
  });
  const R = { mode: race ? 'race' : noSummary ? (stringIds ? 'no-summary+string-ids' : 'no-summary') : 'report', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  let page;
  const shot = async (name) => { await page.screenshot({ path: path.join(outDir, name), fullPage: true }); };
  const card = () => page.locator('[data-industry-group-directions="1"]');
  const rows = async () => card().locator('[data-direction-site]').evaluateAll((els) => els.map((el) => ({
    site: el.getAttribute('data-direction-site'),
    label: ((el.querySelector('[data-direction-domain]') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    value: (el.querySelector('textarea') || {}).value || '',
  })));
  const waitRows = (filled, timeout = 30000) => page.waitForFunction((f) => {
    const t = [...document.querySelectorAll('[data-industry-group-directions="1"] [data-direction-site] textarea')];
    return t.length === 2 && t.every((x) => (f ? !!x.value.trim() : true));
  }, filled, { timeout });
  const byId = (list, id) => list.find((r) => r.site === id) || {};
  const callsSince = (n) => fake.calls.slice(n);
  const openIndustry = async () => {
    await page.locator('[data-nav="industry"]').click();
    await page.locator(noSummary ? '[data-fnd="industry-wizard"]' : '[data-industry-report="1"]').waitFor({ timeout: 30000 });
  };
  const openGroupStep = async () => {
    await page.locator('[data-wiz-step="group"]').click();
    await card().waitFor({ timeout: 20000 });
  };
  const leaveAndReturn = async () => {
    await page.locator('[data-nav="overview"]').click();
    await sleep(300);
    await openIndustry();
    if (noSummary) await openGroupStep();
  };
  try {
    page = await app.firstWindow();
    const rendererErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') rendererErrors.push(m.text()); });
    page.on('pageerror', (e) => rendererErrors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 1000 }).catch(() => {});

    await page.locator('.settings input').nth(0).waitFor({ timeout: 15000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });
    await page.locator('[data-scope="provider"]').selectOption('mock-acp');

    // R1 open: report overview from industry.summary only (or, older backend, the wizard group card).
    const c0 = fake.calls.length;
    await openIndustry();
    if (noSummary) await openGroupStep();
    await waitRows(false);
    const openCalls = callsSince(c0);
    const before = await rows();
    await shot('ind-01-open.png');
    if (!noSummary) {
      const metric = async (id) => (await page.locator(`[data-ind-metric="${id}"] .metric-value`).innerText()).trim();
      const metrics = { sites: await metric('sites'), nodes: await metric('nodes'), topics: await metric('topics'), ideas: await metric('ideas') };
      const chartRows = await page.locator('[data-ind-structure-chart="1"] [data-ind-node]').count();
      const cards = await page.locator('[data-ind-branch-card]').count();
      const discoveryCard = (await page.locator('[data-ind-branch-card="discovery"]').innerText()).replace(/\s+/g, ' ');
      const researchVisible = await page.getByText('Cây kiến thức Skill Map').count();
      const heavy = openCalls.filter((c) => /workspace|direction-context|skill-catalog|site-summaries|payload/.test(c));
      pass('R1_report_lazy', metrics.sites === '2' && metrics.nodes === '2' && metrics.topics === '2' && metrics.ideas === '2'
        && chartRows === 2 && cards === 5 && /Chủ đề khám phá: 44/.test(discoveryCard) && researchVisible === 0
        && heavy.length === 0 && openCalls.includes('GET summary')
        && before[0].site === '7' && /Domain chính/.test(before[0].label) && before.every((r) => r.value === ''),
      { metrics, chartRows, cards, discoveryCard, researchVisible, openCalls, order: before.map((r) => r.label) });
    } else {
      const inGroupCard = await page.locator('[data-wiz-group-members="1"] [data-industry-group-directions="1"]').count();
      pass('R1_wizard_fallback', inGroupCard === 1 && before[0].site === '7' && before.every((r) => r.value === ''), { inGroupCard, openCalls });
    }

    // R2 one Generate for the whole group → compact prompt → one sentence per website under its own domain.
    await card().getByRole('button', { name: /Generate định hướng/ }).click();
    if (race) {
      await sleep(1200);
      await leaveAndReturn(); // summary #2 is issued now (pre-save) and replies after ~9 s
    }
    await waitRows(true, race ? 40000 : 30000);
    const gen = await rows();
    const prompt = fs.existsSync(promptDump) ? JSON.parse(fs.readFileSync(promptDump, 'utf8')) : [];
    const promptText = prompt.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    const promptChars = promptText.length;
    const genOk = /site7\.test phát triển thương hiệu/.test(byId(gen, '7').value) && /site5\.test phân hóa/.test(byId(gen, '5').value)
      && fake.drafts[5] === byId(gen, '5').value && fake.drafts[7] === byId(gen, '7').value;
    await shot('ind-02-after-generate.png');
    pass('R2_generate_compact_render', genOk && promptChars > 0 && promptChars < 60000 && fake.lastContextChars > TASK_LIMIT
      && /skill_nodes/.test(promptText) && !/domain_link_list/.test(promptText),
    { rows: gen, serverDrafts: { ...fake.drafts }, promptChars, rawDirectionContextChars: fake.lastContextChars });

    if (race) {
      await sleep(11000);
      const afterStale = await rows();
      await shot('ind-02b-after-stale-read.png');
      pass('R2b_stale_read_ignored', (fake.reads.summary || 0) >= 2
        && JSON.stringify(afterStale.map((r) => r.value)) === JSON.stringify(gen.map((r) => r.value)), { summaryReads: fake.reads.summary, rows: afterStale });
    }

    // R3 reload (leave menu, come back) → drafts read back from the server.
    await leaveAndReturn();
    await waitRows(true);
    const reloaded = await rows();
    pass('R3_reload', JSON.stringify(reloaded.map((r) => r.value)) === JSON.stringify(gen.map((r) => r.value)), { rows: reloaded });

    // R4 edit in place + confirm → server keeps the edited sentence; every website marked confirmed, also after reload.
    const edited = 'site5.test tập trung giá sỉ cho khách doanh nghiệp (Manager sửa).';
    await card().locator('[data-direction-site="5"] textarea').fill(edited);
    await card().getByRole('button', { name: /Xác nhận định hướng/ }).click();
    await page.waitForFunction(() => /2\/2 đã xác nhận/.test((document.querySelector('[data-industry-group-directions="1"]') || {}).innerText || ''), null, { timeout: 15000 });
    await sleep(800);
    await shot('ind-03-confirmed.png');
    await leaveAndReturn();
    await page.waitForFunction(() => /2\/2 đã xác nhận/.test((document.querySelector('[data-industry-group-directions="1"]') || {}).innerText || ''), null, { timeout: 15000 });
    const again = await rows();
    pass('R4_edit_confirm_reload', fake.confirmed[5] === edited && fake.confirmed[7] === byId(gen, '7').value
      && byId(again, '5').value === edited && again.every((r) => /Đã xác nhận/.test(r.label)), { serverConfirmed: { ...fake.confirmed }, rows: again });

    if (!noSummary) {
      // R5 detail is fetched only when opened; back returns to the overview.
      const c5 = fake.calls.length;
      await page.locator('[data-act="detail-discovery"]').click();
      await page.locator('[data-wiz-branch="discovery"]').waitFor({ timeout: 30000 });
      const detailCalls = callsSince(c5);
      await shot('ind-04-detail-discovery.png');
      await page.locator('[data-act="back-to-report"]').click();
      await page.locator('[data-industry-report="1"]').waitFor({ timeout: 20000 });
      pass('R5_detail_on_demand', detailCalls.includes('GET workspace'), { detailCalls });

      // R6 Manage + Master Strategy entry.
      await page.locator('[data-act="industry-manage"]').click();
      await page.locator('[data-fnd="industry-manage"]').waitFor({ timeout: 30000 });
      await page.locator('[data-act="back-to-report"]').click();
      await page.locator('[data-industry-report="1"]').waitFor({ timeout: 20000 });
      const goEnabled = await page.locator('[data-act="go-master-strategy"]').isEnabled();
      pass('R6_manage_and_strategy', goEnabled, { goEnabled });
    }

    pass('R7_no_renderer_errors', rendererErrors.length === 0, { rendererErrors: rendererErrors.slice(0, 5) });
  } catch (e) {
    R.error = String((e && e.stack) || e);
    if (page) await shot('ind-99-failure.png').catch(() => {});
  } finally {
    R.serverCalls = fake.calls.filter((c) => /direction|summary|workspace/.test(c));
    fs.writeFileSync(path.join(outDir, 'industry-e2e.json'), JSON.stringify(R, null, 2));
    try { fs.unlinkSync(promptDump); } catch { /* none */ }
    console.log(JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    const failed = R.error || Object.values(R.scenarios).some((s) => s.result !== 'PASS');
    process.exit(failed ? 1 : 0);
  }
})();
