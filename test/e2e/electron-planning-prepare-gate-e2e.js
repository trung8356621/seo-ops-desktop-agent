'use strict';
/*
 * Prepare gate on content plans (new articles, rewrites) in the real Electron UI. SYNTHETIC data only: the fake SEO-OPS
 * server answers with responses of the real backend (PlanningV2ImplementationTest::test_existing_standalone_plan_is_
 * read_only_while_prepare_is_incomplete, PLANNING_GATE_E2E_FIXTURE=<json>). Temporary profile, fake key; 0 production
 * calls, 0 Provider calls. Writes are recorded, never applied.
 *
 * Usage: node test/e2e/electron-planning-prepare-gate-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'planning-prepare-gate.json'), 'utf8'));
const PLAN_ACTIONS = ['standalone-candidates', 'standalone-approve', 'standalone-approve-all', 'standalone-deploy', 'ideas-generate', 'agent-ideas'];

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'planning-prepare-gate-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const server = await start(0);
  const calls = [];
  let readiness = 'blocked'; // blocked | ready | down
  const fx = {};
  for (const [action, r] of Object.entries(fixture.blocked)) {
    fx[`planning/${action}`] = () => {
      calls.push(action);
      if (action !== 'prepare-readiness') return r.body;
      if (readiness === 'down') return Promise.reject(Object.assign(new Error('Bảo trì'), { status: 503 }));
      return fixture[readiness]['prepare-readiness'].body;
    };
  }
  const plan = fixture.blocked['plan-show'].body;
  for (const action of ['plan-create', 'plan-add-items', 'plan-approve-item', 'plan-approve-bulk', 'standalone-deploy', 'ideas-generate', 'ideas-propose']) fx[`planning/${action}`] = () => { calls.push(`WRITE ${action}`); return plan; };
  server.workflowFixtures = fx;
  const writes = () => calls.filter((c) => c.startsWith('WRITE'));
  const reads = () => calls.filter((c) => c === 'prepare-readiness').length;

  const R = { data: 'SYNTHETIC (real backend responses, fake server)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 400)); };
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-gate-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, LOCALAPPDATA: path.join(userData, 'no-localappdata'), HOME: path.join(userData, 'no-home'), DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData },
  });
  let page;
  const gateIs = (s) => page.locator(`[data-panel="standalone-gate"][data-gate="${s}"]`).waitFor({ state: 'attached', timeout: 15000 });
  const disabled = async (act) => { const b = page.locator(`[data-act="${act}"]`).first(); return (await b.count()) ? b.isDisabled() : null; };
  const openTab = async (gate) => { await page.locator('[data-tab="history"]').click(); await page.locator('[data-tab="content"]').click(); await gateIs(gate); await page.locator('[data-panel="standalone"] table.dt').last().waitFor({ timeout: 15000 }); };
  const ipc = (name, ...args) => page.evaluate(async ([n, a]) => { try { return await window.agent.planning[n](...a); } catch (e) { return { thrown: String((e && e.message) || e) }; } }, [name, args]);
  try {
    page = await app.firstWindow();
    await page.setViewportSize({ width: 1366, height: 900 }).catch(() => {});
    await page.locator('.settings input').nth(0).waitFor({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-nav="planning"]').click();
    await page.locator('[data-tab="content"]').waitFor({ timeout: 15000 });

    // Blocked: both create buttons and every plan action are off with a reason; the plan list and detail still open.
    await openTab('blocked');
    const card = await page.locator('[data-panel="standalone-gate"]').innerText();
    const why = await page.locator('[data-act="standalone-new"]').getAttribute('title');
    pass('G1_create_new_and_rewrite_locked', (await disabled('standalone-new')) === true && (await disabled('standalone-rewrite')) === true && /Prepare/.test(why) && /0\/6 website/.test(card), { why, card: card.slice(0, 160) });
    await page.locator('[data-panel="standalone"] table.dt button.link', { hasText: 'Mở' }).first().click();
    await page.getByText('x991').first().waitFor({ timeout: 15000 });
    const locked = Object.fromEntries(await Promise.all(PLAN_ACTIONS.map(async (a) => [a, await disabled(a)])));
    pass('G2_history_readable_plan_actions_locked', Object.values(locked).every((v) => v === true), { locked });
    await page.screenshot({ path: path.join(outDir, '01-blocked.png'), fullPage: true });

    // The same rule in Electron main: a call that skips the UI is refused before anything is sent.
    const refused = [];
    for (const group of ['new', 'rewrite']) refused.push(await ipc('createPlan', { standalone: true, plan_group: group, title: 'x', site_ids: [800] }));
    refused.push(await ipc('ideasGenerate', { plan_ref: plan.plan_ref, site_id: 800, ideas: [{ seed_text: 'a' }] }));
    refused.push(await ipc('standaloneDeploy', plan.plan_ref));
    pass('G3_ipc_refuses_writes', refused.every((r) => /foundation_required/.test(JSON.stringify(r))) && writes().length === 0, { refused: refused.map((r) => JSON.stringify(r).slice(0, 120)), writes: writes() });

    // Unreadable readiness: locked, own message and retry; nothing polls.
    readiness = 'down';
    await openTab('error');
    const lockedDown = await disabled('standalone-new');
    const n = reads();
    await page.waitForTimeout(2500);
    pass('G4_unreadable_is_locked_no_polling', lockedDown === true && reads() === n && (await page.locator('[data-act="prepare-recheck"]').count()) === 1, { lockedDown, reads_idle: reads() - n });
    await page.screenshot({ path: path.join(outDir, '02-unreadable.png'), fullPage: true });

    // Prepare finished: re-check opens the actions and the write goes through once.
    readiness = 'ready';
    await page.locator('[data-act="prepare-recheck"]').click();
    await gateIs('ready');
    await page.locator('[data-act="standalone-rewrite"]').click();
    const title = page.locator('[data-panel="standalone"] input:not([type=checkbox])').first();
    await title.fill('Viết lại tháng này');
    // Prepare regresses while the form is open: main refuses, the screen locks itself, nothing was sent.
    readiness = 'blocked';
    await page.locator('[data-act="standalone-create"]').click();
    await gateIs('blocked');
    pass('G5_regression_after_open_is_refused', writes().length === 0 && (await disabled('standalone-create')) === true, { writes: writes() });
    readiness = 'ready';
    await openTab('ready');
    await page.locator('[data-act="standalone-new"]').click();
    await page.locator('[data-panel="standalone"] input:not([type=checkbox])').first().fill('Viết mới tháng này');
    await page.locator('[data-act="standalone-create"]').click();
    await page.getByText('Đã tạo kế hoạch lẻ.').waitFor({ timeout: 15000 });
    pass('G6_ready_creates_once', writes().join() === 'WRITE plan-create', { writes: writes() });
    await page.screenshot({ path: path.join(outDir, '03-ready.png'), fullPage: true });
  } catch (e) {
    pass('run', false, { error: String((e && e.stack) || e).slice(0, 1200) });
    if (page) await page.screenshot({ path: path.join(outDir, 'error.png'), fullPage: true }).catch(() => {});
  } finally {
    fs.writeFileSync(path.join(outDir, 'e2e-result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
  }
  const failed = Object.entries(R.scenarios).filter(([, v]) => v.result !== 'PASS');
  console.log(failed.length ? `FAILED: ${failed.map(([k]) => k).join(', ')}` : 'ALL PASS');
  process.exit(failed.length ? 1 : 0);
})();
