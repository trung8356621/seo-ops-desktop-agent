'use strict';
/*
 * Orders to the Agent in the real Electron app: real preload, main process, Run store (SQLite) and SEO-OPS client, on the
 * synthetic server. The planner is a written script (no AI, no key of a real account); the trial plan and the Prepare
 * check answer with what the real backend answered (test/fixtures/agent-run-backend.json).
 * Covers: opening a screen from another menu, a trial plan with "khoan giao" (headers that reach SEO-OPS, nothing written),
 * the same order without accents, changing the menu, closing the app in the middle, going on after it opens again, stop.
 *
 * Usage: npx vite build --outDir <tmp> --emptyOutDir && node test/e2e/electron-agent-run-e2e.js <tmp> [shotDir]
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const F = require('../fake-seo-ops-server');
const { planningServer } = require('../fixtures/planning-server');
const recorded = require('../fixtures/agent-run-backend.json');

const ROOT = path.join(__dirname, '..', '..');
const INDEX = path.join(path.resolve(process.argv[2]), 'index.html');
const shots = path.resolve(process.argv[3] || path.join(os.tmpdir(), 'agent-run-e2e'));
fs.mkdirSync(shots, { recursive: true });

(async () => {
  const sites = recorded.sites;
  const base = F.ACCOUNT_SITES[0];
  F.ACCOUNT_SITES.length = 0;
  sites.forEach((s) => F.ACCOUNT_SITES.push({ ...base, site_id: s.site_id, domain: s.domain }));
  const server = await F.start(0, { log: [] });
  const seen = []; // every business call with the headers of the Run
  server.prependListener('request', (req) => { const m = /\/manager\/workflows\/([^?]+)/.exec(req.url); if (m) seen.push({ method: req.method, action: m[1], run: req.headers['x-agent-run'] || null, constraints: req.headers['x-agent-constraints'] || null }); });
  let hold = null; // a slow SEO-OPS: the answer waits until released
  const p = planningServer({ sites, phase: 'deploying' });
  const answer = (a) => () => (hold ? hold.then(() => recorded.answers[a]) : recorded.answers[a]);
  server.workflowFixtures = { ...p.handlers, 'planning/plan-simulate': answer('plan-simulate'), 'planning/prepare-audit': answer('prepare-audit') };

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-ud-'));
  const script = path.join(userData, 'planner.json');
  fs.writeFileSync(script, JSON.stringify({ rules: [
    { when: 'kho idea', steps: [{ type: 'call', tool: 'ui.open', input: { view: 'content-projects', tab: 'plans', screen: 'ideas' } }, { type: 'final', text: 'Đã mở Kho Idea.' }] },
    { when: 'prepare', steps: [{ type: 'call', tool: 'prepare.audit', input: {} }, { type: 'final', text: '$summary' }] },
  ], steps: [{ type: 'call', tool: 'planning.simulate', input: { month: '2027-02', articles_per_writer: 30 } }, { type: 'final', text: '$summary' }] }));

  const R = {};
  const check = (id, ok, detail = null) => { R[id] = ok ? 'PASS' : { result: 'FAIL', detail }; };
  const errors = [];
  let app; let page;
  const open = async (first) => {
    app = await electron.launch({ args: [ROOT], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_COMMAND_DOCK: '1', DESKTOP_AGENT_RUN_MOCK_PLANNER: script } });
    page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e.message)));
    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].loadFile(f).catch(() => {}), INDEX);
    if (first) {
      await page.locator('.settings input').nth(0).waitFor({ timeout: 30000 });
      await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
      await page.locator('.settings input[type=password]').first().fill(F.MANAGER_KEY);
      await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    }
    await page.locator('.who .pill-ok').waitFor({ timeout: 40000 });
  };
  const cmd = (id) => page.locator(`[data-cmd="${id}"]`);
  const order = async (text) => { await cmd('input').fill(text); await cmd('send').click(); };
  const last = () => page.locator('.cmd-run').last();
  const state = (s) => page.locator(`.cmd-run[data-run-state="${s}"]`).last().waitFor({ timeout: 20000 });
  const shot = (n) => page.screenshot({ path: path.join(shots, `${n}.png`) });
  const runs = () => page.evaluate(() => window.agent.agentRun.list().then((r) => r.data));
  const fresh = async () => { if (await cmd('new').count()) await cmd('new').click(); };

  try {
    await open(true);
    await page.locator('[data-nav="seo-audit"]').click();
    await order('Mở Kho Idea');
    await page.locator('details[data-panel="idea-warehouse"][open]').waitFor({ timeout: 20000 });
    check('an_order_given_in_seo_audit_opens_kho_idea', true);
    await shot('e1-kho-idea');

    await fresh();
    const before = seen.length;
    await order('Lập kế hoạch tháng 2 năm 2027 cho sáu website, mỗi người 30 bài, khoan giao nhé');
    await state('completed');
    const call = seen.slice(before).filter((c) => c.run);
    check('the_trial_reaches_seo_ops_with_its_run_and_prohibition', call.length === 1 && call[0].action === 'planning/plan-simulate' && /^run_/.test(call[0].run) && call[0].constraints === 'no_assign', call);
    check('unreadable_is_not_a_shortage', /chưa đọc được: lane-d\.test/.test(await last().innerText()) && (await last().innerText()).includes('Chưa đọc được'), await last().innerText());
    await shot('e2-trial-plan');

    await page.locator('[data-nav="planning"]').click();
    await page.locator('[data-tab="items"]').waitFor({ timeout: 20000 });
    check('the_conversation_stays_on_another_menu', (await last().innerText()).includes('khoan giao nhé'));

    await fresh();
    await order('kiem tra prepare, chua giao cho ai');
    await state('completed');
    check('a_prohibition_typed_without_accents_holds', seen.at(-1).constraints === 'no_assign' && await last().locator('[data-cmd="constraints"] li').count() === 1, seen.at(-1));

    // Closed in the middle of a read, opened again.
    await fresh();
    hold = new Promise(() => {});
    await order('Lập thử tháng 2 năm 2027');
    await page.locator('[data-step-state="running"]').waitFor({ timeout: 20000 });
    const cut = (await runs())[0].run_id;
    await app.close();
    hold = null;
    await open(false);
    await cmd('open').click().catch(() => {});
    await state('interrupted');
    check('after_reopening_the_run_waits_for_the_person', (await runs()).find((r) => r.run_id === cut).state === 'interrupted');
    await shot('e3-interrupted');
    await cmd('resume').click();
    await state('completed');
    const again = (await runs()).find((r) => r.run_id === cut);
    check('it_goes_on_with_the_same_run_and_prohibition', again.steps.length === 1 && again.steps[0].attempts === 2 && again.constraints.includes('simulate_only') && seen.filter((c) => c.run === cut).every((c) => c.constraints === 'simulate_only'), again);

    // Stop by typing.
    await fresh();
    let release; hold = new Promise((r) => { release = r; });
    await order('Lập thử tháng 2 năm 2027');
    await page.locator('[data-step-state="running"]').waitFor({ timeout: 20000 });
    await order('dừng lại');
    await state('cancelled');
    check('typing_stop_stops', true);
    release(); hold = null;

    const wrote = seen.filter((c) => c.run && !['planning/plan-simulate', 'planning/prepare-audit'].includes(c.action));
    const planningWrites = p.calls.filter((c) => /session-(start|advance|adjust|approve|handoff|cancel|reanalyze|retry)|plan-(create|add|approve|remove)|settings-save|execution-confirm/.test(c.action));
    check('no_order_wrote_anything', wrote.length === 0 && planningWrites.length === 0, { wrote, planningWrites });
    check('no_page_errors', errors.length === 0, errors);
  } catch (e) {
    check('finished', false, String(e.message).slice(0, 800));
    await shot('failure').catch(() => {});
  } finally {
    await app.close().catch(() => {});
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  console.log(JSON.stringify(R, null, 1));
  const bad = Object.values(R).filter((v) => v !== 'PASS').length;
  console.log(`${Object.keys(R).length - bad}/${Object.keys(R).length} PASS`);
  process.exit(bad ? 1 : 0);
})();
