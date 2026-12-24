'use strict';
/*
 * Native Manager V0.3 E2E (Electron UI + main process): Kế hoạch lẻ (scope → Ideas → hand-over), Quarantine, Internal Link Pool,
 * Planning by website and Backup — against the local fake SEO-OPS server (in-memory V0.3 workflow
 * contract) and the dev-only Mock ACP agent (deterministic <manager_task> replies). Data is SYNTHETIC.
 * Proves the Desktop pipeline and UI rules; backend business rules are proven by PHPUnit on the real services.
 * It is NOT a live production acceptance and NOT a model-quality test.
 *
 * Usage: node test/e2e/electron-content-planning-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'native-manager-v03-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const log = [];
  const server = await start(0, { log });
  const fake = server.contentPlanning.state;
  const strategy = { 'foundation/strategy': () => ({ active: { version: 1, new_article_ratio: null } }), 'planning/settings': () => ({ new_percent: 50, rewrite_percent: 50 }), 'planning/bootstrap': () => ({ sites: [5, 7, 9].map((id) => ({ id, domain: `site${id}.test` })), gsc: {} }) };
  server.workflowFixtures = strategy;
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-v03-'));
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
  const R = { scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  const shot = async (name) => { await page.screenshot({ path: path.join(outDir, name) }); };
  const text = async (sel) => page.locator(sel).first().innerText();
  let page;
  try {
    page = await app.firstWindow();
    const rendererErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') rendererErrors.push(m.text()); });
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});

    await page.locator('.settings input').nth(0).waitFor({ timeout: 15000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });
    // Pick the scripted Mock ACP provider (App-level provider state shared by all screens).
    await page.locator('[data-nav="agent"]').click();
    await page.locator('[data-scope="provider"]').selectOption('mock-acp');
    await page.locator('[data-scope="site"]').selectOption('5');

    const row = (ref) => `[data-table="ideas"] [data-item="${ref}"]`;
    const pick = (ref) => page.locator(`${row(ref)} input[type=checkbox]`).check();
    const stage = (ref, st) => page.locator(`${row(ref)}[data-stage="${st}"]`).waitFor({ timeout: 30000 });
    const item = (id) => fake.plans[0].items.find((x) => x.object_id === id);

    // V1 Kế hoạch lẻ → create: count + ratio + live counts; shortage reported, ratio kept, nothing reserved.
    await page.locator('[data-nav="content-projects"]').click();
    R.headerSelectors = await page.locator('[data-scope="site"]').count();
    await page.locator('[data-panel="standalone-gate"][data-gate="ready"]').waitFor({ state: 'attached', timeout: 15000 });
    await page.locator('[data-act="new-plan"]').click();
    await page.locator('[data-cp="site"]').selectOption('5');
    await page.locator('[data-cp="rewrite-wanted"]').waitFor({ timeout: 15000 });
    await page.locator('[data-cp="count"]').fill('30');
    await page.locator('[data-cp="shortage-hint"]').waitFor({ timeout: 10000 });
    const outside = Number(await text('[data-metric="rewrite-eligible"] .metric-value'));
    await page.locator('[data-act="create-plan"]').click();
    await page.locator('[data-cp="shortage"]').waitFor({ timeout: 10000 });
    const shortageText = await text('[data-cp="shortage"]');
    await shot('v03-01-create-shortage.png');
    pass('V1_create_shortage', /\/15/.test(shortageText) && /giữ nguyên/.test(shortageText) && fake.plans.length === 0 && R.headerSelectors === 0, { shortage: shortageText.split('\n')[0] });

    // V2 Article scope changes live counts.
    await page.locator('[data-cp="shortage"] button', { hasText: 'Đổi lựa chọn' }).click();
    await page.locator('[data-scope-mode="inside_projects"]').click();
    await page.waitForFunction((n) => Number((document.querySelector('[data-metric="rewrite-eligible"] .metric-value') || {}).innerText) !== n, outside, { timeout: 10000 });
    const inside = Number(await text('[data-metric="rewrite-eligible"] .metric-value'));
    pass('V2_scope_modes', outside === 9 && inside === 3, { outside, inside });
    await page.locator('[data-scope-mode="outside_projects"]').click();

    // V3 Step 1 is read only (no checkbox), then Agent Ideas; the run is followed from another screen.
    await page.locator('[data-cp="count"]').fill('6');
    await page.locator('[data-act="create-plan"]').click();
    await page.locator('[data-plan-status="candidates"] [data-flow="scope"]').waitFor({ timeout: 15000 });
    const step1Checks = await page.locator('[data-panel="scope"] input[type=checkbox]').count();
    await shot('v03-02-step1-scope.png');
    await page.locator('[data-panel="scope"] [data-act="create-ideas"]').click();
    await stage('article:5001', 'review');
    await page.locator('[data-job="done"]').waitFor({ timeout: 30000 });
    await shot('v03-03-step2-ideas.png');
    pass('V3_ideas', step1Checks === 0 && fake.plans[0].items.every((x) => x.state === 'idea' && x.reserved && !x.approved_at) && /Cải thiện: Bài 5-1/.test(await text(row('article:5001'))), { step1Checks });

    // V4 Regenerate only the selected Idea with an instruction.
    await pick('article:5001');
    await page.locator('[data-act="ideas-regen"]').click();
    await page.locator('[data-field="regen-instruction"]').fill('ngắn hơn');
    await page.locator('[data-act="ideas-regen-confirm"]').click();
    await page.waitForFunction((sel) => /bản mới \(ngắn hơn\)/.test((document.querySelector(sel) || {}).innerText || ''), row('article:5001'), { timeout: 30000 });
    pass('V4_regen_selected_only', item(5001).regen_count === 1 && item(5002).regen_count === 0);

    // V5 Edit.
    await page.locator(`${row('keyword:501')} [data-act="idea-edit"]`).click();
    await page.locator('[data-form="idea-edit"] [data-field="title"]').fill('Tiêu đề do Manager sửa');
    await page.locator('[data-act="idea-save"]').click();
    await page.waitForFunction((sel) => /Tiêu đề do Manager sửa/.test((document.querySelector(sel) || {}).innerText || ''), row('keyword:501'), { timeout: 10000 });
    pass('V5_edit', item(501).proposal.title === 'Tiêu đề do Manager sửa');

    // V5b Internal links: shown on the Idea; the Owner changes the anchor, drops one and adds a suggested page.
    const linkText = await page.locator(`${row('keyword:501')} [data-links]`).innerText();
    const before = item(501).embed_links[0].target_article_id;
    await page.locator(`${row('keyword:501')} [data-act="idea-edit"]`).click();
    await page.locator('[data-form="idea-links"] [data-link] [data-field="anchor"]').fill('mẫu balo nên xem');
    await page.waitForFunction(() => document.querySelectorAll('[data-field="link-add"] option').length > 1, null, { timeout: 10000 });
    await page.locator('[data-field="link-add"]').selectOption({ index: 1 });
    await shot('v03-05b-links.png');
    await page.locator('[data-act="idea-save"]').click();
    await page.locator(`${row('keyword:501')} [data-links="2"]`).waitFor({ timeout: 10000 });
    const kept = item(501).embed_links.map((l) => [l.target_article_id, l.anchor]);
    await page.locator(`${row('keyword:501')} [data-act="idea-edit"]`).click();
    await page.locator('[data-form="idea-links"] [data-act="link-remove"]').last().click();
    await page.locator('[data-act="idea-save"]').click();
    await page.locator(`${row('keyword:501')} [data-links="1"]`).waitFor({ timeout: 10000 });
    pass('V5b_links', /xem thêm trang liên quan/.test(linkText) && kept.length === 2 && kept[0][0] === before && kept[0][1] === 'mẫu balo nên xem' && item(501).embed_links.length === 1, { linkText, kept });

    // V6 Exclude, put back, quarantine; Select All approves the rest; the hand-over waits until every Idea is decided.
    await pick('article:5003'); await page.locator('[data-act="ideas-exclude"]').click(); await stage('article:5003', 'excluded');
    await pick('article:5003'); await page.locator('[data-act="ideas-include"]').click(); await stage('article:5003', 'review');
    await pick('article:5003'); await page.locator('[data-act="ideas-exclude"]').click(); await stage('article:5003', 'excluded');
    await pick('keyword:503'); await page.locator('[data-act="bulk-quarantine"]').click(); await stage('keyword:503', 'quarantined');
    await page.locator('[data-step="handoff"]').click();
    await page.locator('[data-act="handoff"]').waitFor();
    const early = { disabled: await page.locator('[data-act="handoff"]').isDisabled(), why: await text('[data-field="handoff-why"]') };
    await page.locator('[data-step="ideas"]').click();
    await page.locator('[data-filter="review"]').click();
    await page.locator('[data-act="select-all"]').check();
    await page.locator('[data-act="ideas-approve"]').click();
    await page.locator('[data-filter="approved"]').waitFor({ timeout: 10000 });
    await page.locator('[data-filter="all"]').click();
    await stage('article:5001', 'approved');
    await shot('v03-04-step2-approved.png');
    const approved = fake.plans[0].items.filter((x) => x.approved_at).map((x) => x.object_id).sort();
    pass('V6_decide', early.disabled && /4 Idea chờ duyệt/.test(early.why) && approved.join() === '5001,5002,501,502' && fake.quarantine.some((x) => x.object_id === 503), { early, approved });

    // V7 Link Pool: Agent proposal is not saved until Manager confirms; 100 = batch size.
    if (!(await page.locator('[data-nav="link-pool"]').count())) await page.getByText('Khác', { exact: false }).first().click();
    await page.locator('[data-nav="link-pool"]').click();
    await page.locator('[data-view="link-pool"]').waitFor();
    await page.locator('[data-act="propose"]').click();
    await page.locator('[data-pool="proposal"]').waitFor({ timeout: 30000 });
    const proposed = await page.locator('[data-proposal-entry]').count();
    const waiting = () => fake.pool.filter((r) => r.status === 'waiting').length; // links of Ideas are 'matched'
    const savedBefore = waiting();
    await shot('v03-05-link-pool-proposal.png');
    await page.locator('[data-act="confirm-replenish"]').click();
    await page.waitForFunction(() => (document.querySelector('[data-metric="waiting"] .metric-value') || {}).innerText === '3', null, { timeout: 10000 });
    pass('V7_pool_confirm', proposed === 3 && savedBefore === 0 && waiting() === 3, { proposed, savedBefore, savedAfter: waiting() });

    // V8 Links → hand-over to Content Project → completed, read only with every article and its history.
    await page.locator('[data-nav="content-projects"]').click();
    await page.locator('[data-plan="cplan:1"] [data-act="plan-open"]').click();
    await page.locator('[data-plan-status="ideas"]').waitFor({ timeout: 10000 });
    await page.locator('[data-step="handoff"]').click();
    await page.locator('[data-field="handoff-staff"] input').first().waitFor({ timeout: 10000 });
    await page.locator('[data-field="handoff-staff"] input').first().check();
    await shot('v03-06-step3-handoff.png');
    await page.locator('[data-act="handoff"]').click();
    await page.locator('[data-plan-status="completed"]').waitFor({ timeout: 15000 });
    const transferred = fake.plans[0].items.filter((x) => x.state === 'transferred').map((x) => x.object_id).sort();
    await page.locator('[data-step="ideas"]').click();
    const done = { cancel: await page.locator('[data-act="cancel-plan"]').count(), actions: await page.locator('[data-panel="idea-actions"]').count(), rows: await page.locator('[data-table="ideas"] [data-item]').count() };
    await shot('v03-07-completed.png');
    pass('V8_handoff', transferred.join() === '5001,5002,501,502' && done.cancel === 0 && done.actions === 0 && done.rows === 6 && fake.publishes.some((x) => (x.embed_links || []).length), { transferred, ...done });

    // V8b Bulk cancel, then the cancelled plan still shows its articles and history.
    await page.locator('[data-act="plans-back"]').click();
    await page.locator('[data-act="new-plan"]').click();
    await page.locator('[data-cp="site"]').selectOption('7');
    await page.locator('[data-cp="count"]').fill('4');
    await page.locator('[data-act="create-plan"]').click();
    await page.locator('[data-plan-detail="cplan:2"]').waitFor({ timeout: 15000 });
    const site = await text('[data-field="plan-website"]');
    await page.locator('[data-act="plans-back"]').click();
    await page.locator('[data-act="plans-select-all"]').check();
    await page.locator('[data-act="plans-cancel"]').click();
    await page.locator('[data-act="plans-cancel-confirm"]').click();
    await page.locator('[data-group="cancelled"]', { hasText: '(1)' }).waitFor({ timeout: 10000 });
    await page.locator('[data-group="cancelled"]').click();
    await page.locator('[data-plan="cplan:2"] [data-act="plan-open"]').click();
    await page.locator('[data-state="read-only"]').waitFor({ timeout: 10000 });
    await page.locator('[data-step="ideas"]').click();
    const cancelledRows = await page.locator('[data-table="ideas"] [data-item]').count();
    const checks = await page.locator('[data-table="ideas"] input[type=checkbox]').count();
    await shot('v03-07b-cancelled.png');
    pass('V8b_cancelled_readable', /site7/.test(site) && cancelledRows === 4 && checks === 0 && await page.locator('[data-panel="plan-history"][open]').count() === 1, { site, cancelledRows, checks });

    // V8c Planning: six-website style list from one child plan of several websites; each website stays separate.
    const child = { id: 90, plan_ref: 'cplan:90', session: true, site_id: 5, status: 'candidates', items: [] };
    for (const [sid, n] of [[5, 2], [7, 3]]) for (let x = 0; x < n; x++) child.items.push({ site_id: sid, kind: 'new', object_type: 'keyword', object_id: sid * 100 + 20 + x, state: 'candidate', reserved: true, original: { phrase: `cụm ${sid}-${x}` }, proposal: { title: 'điền sẵn' }, embed_links: [], regen_count: 0 });
    fake.plans.push(child);
    const sites = [5, 7, 9].map((id) => ({ id, domain: `site${id}.test` }));
    const board = { phase: 'review', session: { session_ref: 'ps_e2e', title: 'Kế hoạch tổng', revision: 1, period_start: '2026-12', period_end: '2026-12' }, allocation_rows: [], summary: {}, assessment: {}, strategy: {}, child_plans: { new: [{ plan_ref: 'cplan:90', group: 'new', title: 'Viết mới', target: 5, items: 5, period: ['2026-12', '2026-12'], site_counts: { 5: 2, 7: 3 }, topics: [], shortage: 0 }], rewrite: [] } };
    server.workflowFixtures = { ...strategy, 'planning/bootstrap': () => ({ sites, gsc: {} }), 'planning/overview': () => ({ gsc: {}, lifecycle: null }), 'planning/settings': () => ({}), 'planning/catalog': () => ({ sites }), 'planning/session-board': () => board };
    await page.locator('[data-nav="planning"]').click();
    await page.locator('[data-tab="master"]').click();
    await page.locator('[data-website="7"]').waitFor({ timeout: 20000 });
    const websites = await page.locator('[data-website]').count();
    await page.locator('[data-website="7"] [data-act="website-open"]').click();
    await page.locator('[data-website="7"] [data-act="create-ideas"]').click();
    await page.locator('[data-website="7"] [data-job="done"]').waitFor({ timeout: 30000 });
    await page.locator('[data-website="7"] [data-act="select-all"]').check();
    await page.locator('[data-website="7"] [data-act="ideas-approve"]').click();
    await page.locator('[data-website="7"] [data-field="website-ideas"]', { hasText: '3/3 Idea đã duyệt' }).waitFor({ timeout: 10000 });
    await shot('v03-07c-planning-websites.png');
    pass('V8c_planning_website', websites === 3 && child.items.filter((x) => x.site_id === 7).every((x) => x.approved_at) && child.items.filter((x) => x.site_id === 5).every((x) => x.state === 'candidate'), { websites });
    server.workflowFixtures = strategy;

    // V9 Verify links: matched ≠ fulfilled until the generated article contains the link.
    if (!(await page.locator('[data-nav="link-pool"]').count())) await page.getByText('Khác', { exact: false }).first().click();
    await page.locator('[data-nav="link-pool"]').click();
    await page.locator('[data-act="verify"]').click();
    await page.locator('[data-pool="msg"]').waitFor({ timeout: 10000 });
    pass('V9_verify', fake.pool.some((r) => r.status === 'fulfilled'), { msg: await text('[data-pool="msg"]') });

    // V10 Quarantine list: WP admin link + restore.
    await page.locator('[data-nav="quarantine"]').click();
    await page.locator('[data-qtype="keyword"]').click();
    await page.locator('[data-qitem="keyword:503"]').waitFor({ timeout: 10000 });
    await page.locator('[data-qtype="article"]').click();
    await shot('v03-08-quarantine.png');
    await page.locator('[data-qtype="keyword"]').click();
    await page.locator('[data-qitem="keyword:503"] [data-act="restore"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-qitem="keyword:503"]'), null, { timeout: 10000 });
    pass('V10_quarantine_restore', !fake.quarantine.some((x) => x.object_id === 503));

    // V14 Backup ZIP (Manager-only) excludes settings / keys.
    const zipPath = path.join(outDir, 'v03-backup-test.zip');
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, zipPath);
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-act="backup"]').click();
    await page.locator('[data-backup="msg"]').waitFor({ timeout: 10000 });
    const buf = fs.readFileSync(zipPath);
    const names = [];
    for (let off = 0; buf.readUInt32LE(off) === 0x04034b50;) {
      const comp = buf.readUInt32LE(off + 18); const n = buf.readUInt16LE(off + 26); const x = buf.readUInt16LE(off + 28);
      names.push(buf.slice(off + 30, off + 30 + n).toString('utf8'));
      off += 30 + n + x + comp;
    }
    const zipText = buf.toString('latin1');
    await shot('v03-13-backup.png');
    pass('V14_backup', names.includes('manifest.json') && names.includes('data/native-manager-local-db.json') && !names.some((n) => /settings|token|auth|key\.json/i.test(n)) && !zipText.includes(MANAGER_KEY.slice(0, 18)), { files: names.length, names });
    fs.rmSync(zipPath, { force: true });

    R.backendWrites = log.filter((e) => e.method === 'POST' && e.path.includes('/manager/workflows/')).map((e) => e.path.replace(/^.*\/workflows\//, '')).reduce((a, p) => { a[p] = (a[p] || 0) + 1; return a; }, {});
    R.site9Requests = log.filter((e) => e.site === 9).length;
    R.rendererErrors = rendererErrors.slice(0, 10);
    R.ok = Object.values(R.scenarios).every((s) => s.result === 'PASS') && rendererErrors.length === 0;
  } catch (err) {
    R.ok = false;
    R.error = String((err && err.stack) || err);
    try { await page.screenshot({ path: path.join(outDir, 'v03-99-failure.png') }); } catch { /* ignore */ }
  } finally {
    await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(outDir, 'v03-e2e-result.json'), JSON.stringify(R, null, 2));
  console.log(JSON.stringify({ ok: R.ok, scenarios: Object.fromEntries(Object.entries(R.scenarios).map(([k, v]) => [k, v.result])), error: R.error && R.error.slice(0, 1200), rendererErrors: R.rendererErrors }, null, 2));
  process.exit(R.ok ? 0 : 1);
})();
