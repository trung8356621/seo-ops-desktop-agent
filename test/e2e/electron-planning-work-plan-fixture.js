'use strict';
/*
 * Planning V2 WIP — draft staff plan in the real Electron UI with SYNTHETIC data.
 * The fake SEO-OPS server answers the planning workflow with responses produced by the REAL backend
 * (PlanningV2ImplementationTest::test_owner_rules_…, PLANNING_E2E_FIXTURE=<json>): 12 staff accounts of which 11 are
 * eligible (capacity 330 vs target 360), Settings mix 80/20 (264/66), a NEW shortage that is not filled with REWRITE,
 * and one cross-site duplicate without evidence (Owner must name the website).
 * Temporary user-data profile, fake key; no production call, no real assignment.
 *
 * Usage: node test/e2e/electron-planning-work-plan-fixture.js <fixture.json> <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(process.argv[2]), 'utf8'));
  const outDir = path.resolve(process.argv[3] || path.join(os.tmpdir(), 'planning-work-plan-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const log = [];
  const server = await start(0, { log });
  const calls = [];
  const R = { scenarios: {}, calls };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  const resp = (key) => {
    const r = fixture.responses[key];
    if (!r) return null;
    if (r.status >= 300) { const e = new Error((r.body && r.body.error && r.body.error.message) || 'fixture error'); e.status = r.status; return Promise.reject(e); }
    return r.body;
  };
  const fx = {};
  for (const key of Object.keys(fixture.responses)) {
    const action = key.split('#')[0];
    fx['planning/' + action] = (input) => {
      calls.push({ action, input });
      return action === 'session-board' || action === 'session-work-plan' ? resp(input && input.session_ref ? action + '#ref' : action) || resp(action + '#ref') : resp(key);
    };
  }
  // Writes the UI may send: recorded, never applied (the draft does not change).
  for (const action of ['session-work-plan-decide', 'session-approve-plan']) {
    fx['planning/' + action] = (input) => {
      calls.push({ action, input });
      return action === 'session-work-plan-decide' ? resp('session-work-plan#ref') : { ...resp('session-board#ref'), approved_only: true, assigned: 0 };
    };
  }
  server.workflowFixtures = fx;

  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-ud-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, LOCALAPPDATA: path.join(userData, 'no-localappdata'), HOME: path.join(userData, 'no-home'), DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData },
  });
  let page;
  try {
    page = await app.firstWindow();
    await page.setViewportSize({ width: 1500, height: 1000 }).catch(() => {});
    await page.locator('.settings input').nth(0).waitFor({ timeout: 15000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });

    await page.locator('[data-nav="planning"]').click();
    await page.locator('[data-tab="master"]').waitFor({ timeout: 15000 });
    await page.locator('[data-tab="master"]').click();
    const panel = page.locator('[data-section="work-plan"]');
    await panel.waitFor({ timeout: 20000 });
    await sleep(500);
    await page.screenshot({ path: path.join(outDir, '01-review-work-plan.png'), fullPage: true });
    const text = await panel.innerText();
    R.panel_excerpt = text.slice(0, 3000);

    const mix = await page.locator('[data-section="mix"]').innerText();
    pass('P1_mix_target_from_settings', /80\/20/.test(mix) && /264 mới/.test(mix) && /66 tối ưu/.test(mix), { mix });
    const shortage = await page.locator('[data-field="new-shortage"]').innerText();
    pass('P2_new_shortage_not_filled', /204/.test(shortage) && /không bù bằng bài tối ưu/.test(shortage), { shortage });
    const staff = await page.locator('[data-section="staff"]').innerText();
    pass('P3_staff_11_of_12_capacity_330_short_30', /11 \/ 12/.test(staff) && /330/.test(staff) && /thiếu 30/.test(staff) && /chưa có quyền SEO Content Manager/.test(staff), { staff });

    const dup = panel.locator('[data-exception="cross_site_duplicate"]').first();
    const hasDup = await dup.count() > 0;
    const options = hasDup ? await dup.locator('select[data-field="decision"] option').evaluateAll((os) => os.map((o) => o.value)) : [];
    pass('P4_duplicate_without_evidence_offers_named_site', hasDup && !options.includes('recommended') && options.filter((v) => v.startsWith('keep_site:')).length === 2 && options.includes('keep_all') && options.includes('hold_all'), { options });
    pass('P5_no_bulk_accept_without_evidence', await panel.locator('[data-act="accept-all"]').count() === 0);
    pass('P6_not_ready_until_owner_decides', (await panel.getAttribute('data-ready')) === '0');

    if (hasDup) {
      const keep = options.find((v) => v.startsWith('keep_site:'));
      await dup.locator('select[data-field="decision"]').selectOption(keep);
      await panel.locator('[data-act="save-decisions"]').click();
      await page.locator('[data-field="decision-notice"]').waitFor({ timeout: 10000 });
      const sent = calls.filter((c) => c.action === 'session-work-plan-decide').pop();
      const decisions = (sent && sent.input && sent.input.decisions) || {};
      pass('P7_decision_sent_keep_site', Object.values(decisions).length === 1 && Object.values(decisions)[0] === keep && /^dup:[a-f0-9]{12}$/.test(Object.keys(decisions)[0]), { decisions });
      pass('P8_notice_says_not_assigned', /Chưa giao việc/.test(await page.locator('[data-field="decision-notice"]').innerText()));
    }

    const approve = page.locator('[data-act="session-approve-plan"]');
    pass('P9_approve_button_is_plan_only', await approve.count() === 1 && /chưa giao việc/.test(await approve.innerText()));
    await page.screenshot({ path: path.join(outDir, '02-after-decision.png'), fullPage: true });
    const writes = calls.filter((c) => !['bootstrap', 'overview', 'settings', 'catalog', 'prepare-readiness', 'history-sessions', 'session-board', 'session-work-plan'].includes(c.action)).map((c) => c.action);
    pass('P10_no_assignment_calls', !writes.some((a) => /deploy|execution|schedule|assign/.test(a)), { writes });
  } catch (e) {
    R.error = e.stack || String(e);
    if (page) await page.screenshot({ path: path.join(outDir, '99-error.png'), fullPage: true }).catch(() => {});
  } finally {
    R.calls = calls.map((c) => c.action);
    fs.writeFileSync(path.join(outDir, 'planning-work-plan-e2e-result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    console.log(JSON.stringify(R.scenarios, null, 1), R.error || '');
    process.exit(R.error || Object.values(R.scenarios).some((s) => s.result !== 'PASS') ? 1 : 0);
  }
})();
