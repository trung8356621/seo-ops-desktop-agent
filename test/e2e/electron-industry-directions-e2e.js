'use strict';
/*
 * Industry §12 Group Directions E2E — real Electron (renderer + main + Industry adapter) against the local fake
 * SEO-OPS server (fake-industry.js) and the dev-only Mock ACP agent (scripted industry.group_directions reply).
 * SYNTHETIC data. Proves generate → parse → save → render → reload → edit → confirm with the sentences actually
 * shown under each domain, not merely that the component mounted. Not a model-quality test; no real Provider.
 *
 * Usage: node test/e2e/electron-industry-directions-e2e.js <outDir> [--string-ids] [--race]
 *   --string-ids  backend returns site ids as strings (MySQL-style rows).
 *   --race        the Agent takes ~5 s; mid-Generate the Manager leaves the step and comes back, and that re-read
 *                 of direction-context takes 9 s (production: ~1 min) carrying the pre-save state. The stale read
 *                 must not wipe the generated sentences.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'industry-directions-e2e'));
  const stringIds = process.argv.includes('--string-ids');
  const race = process.argv.includes('--race');
  fs.mkdirSync(outDir, { recursive: true });
  // Reads: #1 mount, #2 adapter (inside Generate), #3 remount while Generate runs (slow + stale in --race).
  const server = await start(0, { industry: { stringIds, slowContextReads: race ? { 3: 9000 } : {} } });
  const fake = server.industry.state;
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-ind-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: {
      ...process.env,
      PATH: (process.env.PATH || '').split(path.delimiter).filter((p) => !/[\\/]agy[\\/]/i.test(p)).join(path.delimiter),
      LOCALAPPDATA: path.join(userData, 'no-localappdata'),
      HOME: path.join(userData, 'no-home'),
      DESKTOP_AGENT_DEV_MOCK: '1',
      DESKTOP_AGENT_USER_DATA: userData,
      ...(race ? { MOCK_TASK_DELAY_MS: '5000' } : {}),
    },
  });
  const R = { stringIds, race, scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  let page;
  const shot = async (name) => { await page.screenshot({ path: path.join(outDir, name), fullPage: true }); };
  const card = () => page.locator('[data-industry-group-directions="1"]');
  const rows = async () => card().locator('[data-direction-site]').evaluateAll((els) => els.map((el) => ({
    site: el.getAttribute('data-direction-site'),
    label: ((el.querySelector('[data-direction-domain]') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    value: (el.querySelector('textarea') || {}).value || '',
  })));
  const waitRows = (filled) => page.waitForFunction((f) => {
    const t = [...document.querySelectorAll('[data-industry-group-directions="1"] [data-direction-site] textarea')];
    return t.length === 2 && t.every((x) => (f ? !!x.value.trim() : true));
  }, filled, { timeout: 30000 });
  const openGroupStep = async () => {
    await page.locator('[data-wiz-step="group"]').click();
    await card().waitFor({ timeout: 20000 });
  };
  const byId = (list, id) => list.find((r) => r.site === id) || {};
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

    // D1 Phân nhóm website: the group's website card itself lists domain + textarea (primary first); one instance;
    // no intermediate "Định hướng nhóm website →" button on the final step.
    await page.locator('[data-nav="industry"]').click();
    await page.locator('[data-fnd="industry-wizard"]').waitFor({ timeout: 20000 });
    await page.locator('[data-wiz-catalog="1"]').waitFor({ timeout: 20000 }); // opened on step 6 (completed group)
    const step6Title = (await page.locator('[data-wiz-step="done"] .wiz-label').innerText()).trim();
    const doneNavButtons = await page.getByRole('button', { name: /Định hướng nhóm website/ }).count();
    await shot('ind-00-step6.png');
    await openGroupStep();
    await waitRows(false);
    const inGroupCard = await page.locator('[data-wiz-group-members="1"] [data-industry-group-directions="1"]').count();
    const plainDomainLines = await page.locator('[data-wiz-group-members="1"] [data-member-line]').count();
    const directionsInstances = await card().count();
    const before = await rows();
    await shot('ind-01-group-card-before.png');
    pass('D1_layout', inGroupCard === 1 && directionsInstances === 1 && plainDomainLines === 0 && doneNavButtons === 0
      && step6Title === 'Sẵn sàng Master Strategy'
      && before[0].site === '7' && /Domain chính/.test(before[0].label) && before.every((r) => r.value === ''),
    { step6Title, inGroupCard, directionsInstances, plainDomainLines, doneNavButtons, order: before.map((r) => r.label) });

    // D2 one Generate for the whole group → one sentence per website rendered under its own domain.
    const generateButtons = await card().getByRole('button', { name: /Generate định hướng/ }).count();
    await card().getByRole('button', { name: /Generate định hướng/ }).click();
    if (race) {
      // Leave the step while the Agent still runs, come back: the remount read (#3) is slow and pre-save.
      await sleep(1500);
      await page.locator('[data-wiz-step="done"]').click();
      await sleep(300);
      await openGroupStep();
    }
    await waitRows(true);
    const gen = await rows();
    const genOk = /site7\.test phát triển thương hiệu/.test(byId(gen, '7').value) && /site5\.test phân hóa/.test(byId(gen, '5').value)
      && fake.drafts[5] === byId(gen, '5').value && fake.drafts[7] === byId(gen, '7').value;
    await shot('ind-02-after-generate.png');
    pass('D2_generate_render', generateButtons === 1 && genOk, { generateButtons, rows: gen, serverDrafts: { ...fake.drafts } });

    if (race) {
      // Wait until the slow stale read has certainly replied, then check nothing was wiped.
      await sleep(11000);
      const afterStale = await rows();
      await shot('ind-02b-after-stale-read.png');
      pass('D2b_stale_read_ignored', fake.contextReads >= 3
        && JSON.stringify(afterStale.map((r) => r.value)) === JSON.stringify(gen.map((r) => r.value)),
      { contextReads: fake.contextReads, rows: afterStale });
    }

    // D3 reload: leave the menu and come back → drafts are read back from the server.
    await page.locator('[data-nav="overview"]').click();
    await sleep(300);
    await page.locator('[data-nav="industry"]').click();
    await page.locator('[data-fnd="industry-wizard"]').waitFor({ timeout: 20000 });
    await openGroupStep();
    await waitRows(true);
    const reloaded = await rows();
    pass('D3_reload', JSON.stringify(reloaded.map((r) => r.value)) === JSON.stringify(gen.map((r) => r.value)), { rows: reloaded });

    // D4 edit in place + confirm → server keeps the edited sentence; UI marks every website confirmed.
    const edited = 'site5.test tập trung giá sỉ cho khách doanh nghiệp (Manager sửa).';
    await card().locator('[data-direction-site="5"] textarea').fill(edited);
    await card().getByRole('button', { name: /Xác nhận định hướng/ }).click();
    await page.waitForFunction(() => /2\/2 đã xác nhận/.test((document.querySelector('[data-industry-group-directions="1"]') || {}).innerText || ''), null, { timeout: 15000 });
    await sleep(800);
    const confirmedRows = await rows();
    await shot('ind-03-confirmed.png');
    pass('D4_edit_confirm', fake.confirmed[5] === edited && fake.confirmed[7] === byId(gen, '7').value
      && byId(confirmedRows, '5').value === edited && confirmedRows.every((r) => /Đã xác nhận/.test(r.label)),
    { serverConfirmed: { ...fake.confirmed }, rows: confirmedRows });

    // D5 confirmed state survives a reload.
    await page.locator('[data-wiz-step="done"]').click();
    await openGroupStep();
    await page.waitForFunction(() => /2\/2 đã xác nhận/.test((document.querySelector('[data-industry-group-directions="1"]') || {}).innerText || ''), null, { timeout: 15000 });
    const again = await rows();
    pass('D5_confirmed_reload', byId(again, '5').value === edited && again.every((r) => /Đã xác nhận/.test(r.label)), { rows: again });

    pass('D6_no_renderer_errors', rendererErrors.length === 0, { rendererErrors: rendererErrors.slice(0, 5) });
  } catch (e) {
    R.error = String((e && e.stack) || e);
    if (page) await shot('ind-99-failure.png').catch(() => {});
  } finally {
    R.serverCalls = fake.calls.filter((c) => /direction/.test(c));
    fs.writeFileSync(path.join(outDir, 'industry-directions-e2e.json'), JSON.stringify(R, null, 2));
    console.log(JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    const failed = R.error || Object.values(R.scenarios).some((s) => s.result !== 'PASS');
    process.exit(failed ? 1 : 0);
  }
})();
