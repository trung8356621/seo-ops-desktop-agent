'use strict';
/*
 * Industry Context + Website Strategy E2E — real Electron against local fake SEO-OPS server (fake-industry.js)
 * and dev-only Mock ACP agent. SYNTHETIC data; 0 real Provider calls.
 *
 * Verifies:
 * - Industry Context report-first overview (no GroupDirections form, button to Website Strategy).
 * - Website Strategy (Định hướng website) Global Workspace: light summary load, primary domain first,
 *   no fake chart when weights are unset, single Generate for whole group with normalized prompt (no URL inventories),
 *   horizontal stacked bar charts, single-site editor (not all sites expanded), 100% weight validation,
 *   edit & confirm persistence across reload, and stale-read race protection.
 *
 * Usage: node test/e2e/electron-industry-directions-e2e.js <outDir> [--race | --string-ids]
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
  fs.mkdirSync(outDir, { recursive: true });
  const server = await start(0, { industry: { stringIds, slowReads: race ? { 'summary:3': 9000 } : {} } });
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
  const R = { mode: race ? 'race' : stringIds ? 'string-ids' : 'report', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  let page;
  const shot = async (name) => { await page.screenshot({ path: path.join(outDir, name), fullPage: true }); };
  const card = () => page.locator('[data-industry-group-directions="1"]');
  const overviewRows = async () => card().locator('[data-direction-site]').evaluateAll((els) => els.map((el) => ({
    site: el.getAttribute('data-direction-site'),
    label: ((el.querySelector('[data-direction-domain]') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    hasBar: !!el.querySelector('[data-ws-stacked-bar]'),
    hasNoWeights: !!el.querySelector('[data-ws-no-weights]'),
  })));
  const editorOverall = async () => (await card().locator('[data-ws-overall-input]').inputValue());
  const waitGeneratedBars = (timeout = 30000) => page.waitForFunction(() => {
    const bars = [...document.querySelectorAll('[data-industry-group-directions="1"] [data-ws-stacked-bar]')];
    return bars.length === 2;
  }, null, { timeout });
  const callsSince = (n) => fake.calls.slice(n);
  const openIndustry = async () => {
    await page.locator('[data-nav="industry"]').click();
    await page.locator('[data-industry-report="1"]').waitFor({ timeout: 30000 });
  };
  const openWebsiteStrategy = async () => {
    await page.locator('[data-nav="website-strategy"]').click();
    await page.locator('[data-website-strategy="1"]').waitFor({ timeout: 30000 });
  };
  const leaveAndReturn = async () => {
    await page.locator('[data-nav="overview"]').click();
    await sleep(300);
    await openWebsiteStrategy();
  };

  try {
    page = await app.firstWindow();
    const rendererErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') rendererErrors.push(m.text()); });
    page.on('pageerror', (e) => rendererErrors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 1000 }).catch(() => {});

    await page.locator('.settings input').nth(0).waitFor({ timeout: 15000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });
    await page.locator('[data-scope="provider"]').selectOption('mock-acp');

    // R1: Industry Context opens report-first without GroupDirections form, and leads to Website Strategy.
    const c0 = fake.calls.length;
    await openIndustry();
    const openCalls = callsSince(c0);
    const metric = async (id) => (await page.locator(`[data-ind-metric="${id}"] .metric-value`).innerText()).trim();
    const metrics = { sites: await metric('sites'), nodes: await metric('nodes'), topics: await metric('topics'), ideas: await metric('ideas') };
    const chartRows = await page.locator('[data-ind-structure-chart="1"] [data-ind-node]').count();
    const cards = await page.locator('[data-ind-branch-card]').count();
    const hasFormInIndustry = await page.locator('[data-industry-report="1"] [data-industry-group-directions="1"]').count();
    const heavy = openCalls.filter((c) => /workspace|direction-context|skill-catalog|site-summaries|payload/.test(c));
    await shot('ws-01-industry-report.png');
    pass('R1_industry_report_no_form', metrics.sites === '2' && metrics.nodes === '2' && chartRows === 2 && cards === 5
      && hasFormInIndustry === 0 && heavy.length === 0 && openCalls.includes('GET summary'),
    { metrics, chartRows, cards, hasFormInIndustry, openCalls });

    // R1b: Navigate to Định hướng website via continue button; Global Workspace, light read, no fake chart when unset.
    const c1 = fake.calls.length;
    await page.locator('[data-act="go-website-strategy"]').click();
    await page.locator('[data-website-strategy="1"]').waitFor({ timeout: 30000 });
    const wsCalls = callsSince(c1);
    const before = await overviewRows();
    const editorCountBefore = await card().locator('[data-ws-editor]').count();
    const domainSelectorCount = await page.locator('[data-scope="site"]').count();
    await shot('ws-02-open-empty.png');
    pass('R1b_website_strategy_open', before.length === 2 && before[0].site === '7' && /Domain chính/.test(before[0].label)
      && before.every((r) => !r.hasBar && r.hasNoWeights)
      && editorCountBefore === 1 && domainSelectorCount === 0
      && wsCalls.filter((c) => /workspace|direction-context|payload/.test(c)).length === 0,
    { before, editorCountBefore, domainSelectorCount, wsCalls });

    // R2: Generate toàn nhóm -> compact prompt -> differentiated 5 criteria + weights -> stacked bars rendered.
    await card().locator('[data-act="group-directions-generate"]').click();
    if (race) {
      await sleep(1200);
      await leaveAndReturn();
    }
    await waitGeneratedBars(race ? 40000 : 30000);
    const afterGen = await overviewRows();
    const prompt = fs.existsSync(promptDump) ? JSON.parse(fs.readFileSync(promptDump, 'utf8')) : [];
    const promptText = prompt.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    const promptChars = promptText.length;
    const editorCountAfter = await card().locator('[data-ws-editor]').count();
    await shot('ws-03-generated-overview.png');
    const fileBacked = /group_directions_payload_file/.test(promptText);
    pass('R2_generate_compact_render', afterGen.every((r) => r.hasBar && !r.hasNoWeights)
      && editorCountAfter === 1
      && promptChars > 0 && fake.lastContextChars > TASK_LIMIT
      && (fileBacked || /skill_nodes/.test(promptText)) && !/domain_link_list/.test(promptText)
      && Array.isArray(fake.criteriaDrafts[7]) && fake.criteriaDrafts[7].length === 5
      && Array.isArray(fake.criteriaDrafts[5]) && fake.criteriaDrafts[5].length === 5
      && JSON.stringify(fake.criteriaDrafts[7].map((c) => c.weight)) !== JSON.stringify(fake.criteriaDrafts[5].map((c) => c.weight)),
    { afterGen, promptChars, rawDirectionContextChars: fake.lastContextChars, weights7: fake.criteriaDrafts[7]?.map((c) => c.weight), weights5: fake.criteriaDrafts[5]?.map((c) => c.weight) });

    if (race) {
      await sleep(11000);
      const afterStale = await overviewRows();
      await shot('ws-03b-after-stale-read.png');
      pass('R2b_stale_read_ignored', (fake.reads.summary || 0) >= 3 && afterStale.every((r) => r.hasBar),
      { summaryReads: fake.reads.summary, afterStale });
    }

    // R3: Reload (leave menu, come back) -> drafts & stacked bars persist.
    await leaveAndReturn();
    await waitGeneratedBars();
    const reloaded = await overviewRows();
    pass('R3_reload', reloaded.every((r) => r.hasBar), { reloaded });

    // R4: Select site 5, test 100% weight validation block, edit overall + criterion, confirm, reload.
    await card().locator('[data-act="select-site-5"]').click();
    await card().locator('[data-ws-editor="5"]').waitFor({ timeout: 10000 });
    await card().locator('[data-ws-criterion-weight="core"]').fill('20'); // 20+15+25+20+10 = 90%
    const confirmDisabledOn90 = await card().locator('[data-act="group-directions-confirm"]').isDisabled();
    const sumWarnVisible = await card().locator('[data-ws-sum-warning="1"]').isVisible();
    await card().locator('[data-ws-criterion-weight="core"]').fill('30'); // back to 100%
    const edited = 'site5.test tập trung giá sỉ cho khách doanh nghiệp (Manager sửa).';
    await card().locator('[data-ws-overall-input="5"]').fill(edited);
    await card().locator('[data-act="group-directions-confirm"]').click();
    await page.waitForFunction(() => /2\/2 đã xác nhận/.test((document.querySelector('[data-ws-confirmed-count="1"]') || {}).innerText || ''), null, { timeout: 15000 });
    await sleep(500);
    await shot('ws-04-confirmed.png');

    await leaveAndReturn();
    await page.waitForFunction(() => /2\/2 đã xác nhận/.test((document.querySelector('[data-ws-confirmed-count="1"]') || {}).innerText || ''), null, { timeout: 15000 });
    await card().locator('[data-act="select-site-5"]').click();
    await card().locator('[data-ws-editor="5"]').waitFor({ timeout: 10000 });
    const persistedOverall5 = await editorOverall();
    pass('R4_validation_edit_confirm_reload', confirmDisabledOn90 && sumWarnVisible
      && fake.confirmed[5] === edited && persistedOverall5 === edited
      && Array.isArray(fake.criteriaConfirmed[5]) && fake.criteriaConfirmed[5].length === 5,
    { confirmDisabledOn90, sumWarnVisible, persistedOverall5, serverConfirmed5: fake.confirmed[5] });

    // R5: Industry Context detail & Manage still work on demand.
    await openIndustry();
    const c5 = fake.calls.length;
    await page.locator('[data-act="detail-discovery"]').click();
    await page.locator('[data-wiz-branch="discovery"]').waitFor({ timeout: 30000 });
    const detailCalls = callsSince(c5);
    await page.locator('[data-act="back-to-report"]').click();
    await page.locator('[data-industry-report="1"]').waitFor({ timeout: 20000 });
    await page.locator('[data-act="industry-manage"]').click();
    await page.locator('[data-fnd="industry-manage"]').waitFor({ timeout: 30000 });
    await page.locator('[data-act="back-to-report"]').click();
    await page.locator('[data-industry-report="1"]').waitFor({ timeout: 20000 });
    pass('R5_industry_detail_on_demand', detailCalls.includes('GET workspace'), { detailCalls });

    pass('R6_no_renderer_errors', rendererErrors.length === 0, { rendererErrors: rendererErrors.slice(0, 5) });
  } catch (e) {
    R.error = String((e && e.stack) || e);
    if (page) await shot('ws-99-failure.png').catch(() => {});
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
