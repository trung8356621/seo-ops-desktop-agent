'use strict';
/*
 * Planning — Agent assesses cross-site duplicates through the Planning Context tool, in the real Electron UI.
 * Backend answers are REAL backend responses on synthetic data (PlanningV2ImplementationTest::
 * test_agent_assesses_duplicates_…, PLANNING_E2E_ASSESS_FIXTURE=<json>). The Agent is the Desktop mock planning agent
 * on provider `mock-acp`, run through Native Agent Core (restricted profile, capability planning.context): it calls
 * planning_context for real and decides only from what it gets. The fake server checks that every cited ref is one
 * it served. Temporary profile, fake key; no production call, no real assignment, no real AI.
 *
 * Usage: node test/e2e/electron-planning-duplicate-assess-fixture.js <fixture.json> <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(process.argv[2]), 'utf8'));
  const outDir = path.resolve(process.argv[3] || path.join(os.tmpdir(), 'planning-assess-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const server = await start(0, { log: [] });
  const calls = [];
  const served = new Set();
  const R = { scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  const body = (key) => { const r = fixture.responses[key]; return r ? r.body : null; };
  const fx = {};
  for (const action of ['bootstrap', 'overview', 'settings', 'catalog', 'prepare-readiness', 'history-sessions']) {
    fx['planning/' + action] = (input) => { calls.push({ action, input }); return body(action); };
  }
  let assessed = false;
  fx['planning/session-board'] = (input) => { calls.push({ action: 'session-board', input }); return body(input && input.session_ref ? 'session-board#ref' : 'session-board') || body('session-board#ref'); };
  fx['planning/session-work-plan'] = (input) => { calls.push({ action: 'session-work-plan', input }); return assessed ? body('session-work-plan-assess') : body('session-work-plan#ref'); };
  fx['planning/session-agent-context'] = (input) => { calls.push({ action: 'session-agent-context', input }); return body('session-agent-context#ref'); };
  fx['planning/session-context-read'] = (input) => {
    calls.push({ action: 'session-context-read', input });
    const read = fixture.reads[String(input.site_id)];
    if (!read) return Promise.reject(Object.assign(new Error('Website không thuộc phiên kế hoạch.'), { status: 422 }));
    for (const ref of read.cite.all) served.add(ref);
    return { ...read, run_id: input.run_id };
  };
  fx['planning/session-work-plan-assess'] = (input) => {
    calls.push({ action: 'session-work-plan-assess', input });
    assessed = true;
    return body('session-work-plan-assess');
  };
  server.workflowFixtures = fx;

  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pla-ud-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: {
      ...process.env, LOCALAPPDATA: path.join(userData, 'no-localappdata'), HOME: path.join(userData, 'no-home'), DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData,
      DESKTOP_AGENT_PLANNING_MOCK_AGENT: path.join(__dirname, '..', 'fixtures', 'mock-planning-agent.js'),
    },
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
    await page.locator('select:has(option[value="mock-acp"])').first().selectOption('mock-acp');

    await page.locator('[data-nav="planning"]').click();
    await page.locator('[data-tab="master"]').waitFor({ timeout: 15000 });
    await page.locator('[data-tab="master"]').click();
    const panel = page.locator('[data-section="work-plan"]');
    await panel.waitFor({ timeout: 20000 });
    await sleep(400);
    await page.locator('[data-section="exceptions"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(outDir, '01-before-assess.png') });
    const openBefore = await panel.locator('[data-section="exceptions"] > [data-exception="cross_site_duplicate"]').count();
    pass('A1_two_duplicates_without_basis_wait', openBefore === 2, { open: openBefore });

    const btn = page.locator('[data-act="agent-assess"]');
    pass('A2_assess_button', await btn.count() === 1 && /2 chủ đề trùng/.test(await btn.innerText()));
    await btn.click();
    await page.locator('[data-field="assessment"]').waitFor({ timeout: 60000 });
    await sleep(300);

    const reads = calls.filter((c) => c.action === 'session-context-read');
    const post = calls.find((c) => c.action === 'session-work-plan-assess');
    pass('A3_agent_called_tool_for_every_site', reads.length === 4 && new Set(reads.map((r) => r.input.site_id)).size === 4 && reads.every((r) => /^pa_[a-f0-9]{12}$/.test(r.input.run_id)), { sites: reads.map((r) => r.input.site_id) });
    const cited = post ? post.input.assessments.flatMap((a) => (a.basis || []).map((b) => b.ref)) : [];
    pass('A4_basis_only_refs_returned_by_tool', !!post && cited.length >= 4 && cited.every((r) => served.has(r)), { cited });
    const keep = post && post.input.assessments.find((a) => String(a.decision).startsWith('keep_site:'));
    const insufficient = post && post.input.assessments.find((a) => a.decision === 'insufficient');
    pass('A5_keep_site_from_inventory_and_insufficient_where_prepare_incomplete', !!keep && keep.decision === 'keep_site:' + fixture.sites[1] && !!insufficient && /Prepare/.test(insufficient.reason), { posted: post && post.input.assessments.map((a) => a.decision) });
    pass('A6_context_ref_echoed', !!post && post.input.context_ref === body('session-agent-context#ref').context_ref);

    const openAfter = await panel.locator('[data-section="exceptions"] > [data-exception="cross_site_duplicate"]').count();
    pass('A7_owner_keeps_only_what_lacks_basis', openAfter === 1 && await panel.locator('[data-field="agent-insufficient"]').count() === 1, { open: openAfter });
    await panel.locator('[data-section="resolved"] summary').click();
    const resolved = panel.locator('[data-section="resolved"] [data-source="agent"]');
    const basisText = await resolved.locator('[data-field="agent-basis"]').innerText().catch(() => '');
    pass('A8_resolved_by_agent_shows_basis_and_stays_overridable', await resolved.count() === 1 && /wd:/.test(basisText) && /kf:/.test(basisText) && /inv:/.test(basisText) && await resolved.locator('select[data-field="decision"]').count() === 1);
    await page.locator('[data-section="resolved"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(outDir, '02-after-assess.png') });
    const items = await panel.locator('[data-section="items"] thead').textContent();
    pass('A9_one_employee_reviews_agent_draft', /Nhân viên duyệt/.test(items) && /Agent soạn xong/.test(items) && !/Người viết/.test(items));
    const writes = calls.filter((c) => !['bootstrap', 'overview', 'settings', 'catalog', 'prepare-readiness', 'history-sessions', 'session-board', 'session-work-plan', 'session-agent-context', 'session-context-read'].includes(c.action)).map((c) => c.action);
    pass('A10_no_assignment_calls', writes.length === 1 && writes[0] === 'session-work-plan-assess', { writes });
  } catch (e) {
    R.error = e.stack || String(e);
    if (page) await page.screenshot({ path: path.join(outDir, '99-error.png'), fullPage: true }).catch(() => {});
  } finally {
    R.calls = calls.map((c) => c.action);
    fs.writeFileSync(path.join(outDir, 'planning-duplicate-assess-e2e-result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    console.log(JSON.stringify(R.scenarios, null, 1), R.error || '');
    process.exit(R.error || Object.values(R.scenarios).some((s) => s.result !== 'PASS') ? 1 : 0);
  }
})();
