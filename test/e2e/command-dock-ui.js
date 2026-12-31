'use strict';
/*
 * The command bar in the real renderer build, in headless Chrome, with a fake preload: synthetic planning data
 * (test/fixtures/planning-server.js) and Runs written here in the shape of the AG-02 contract. No Electron profile, no
 * SEO-OPS, no AI. The main-process side has its own tests.
 *
 * Usage: npx vite build --outDir <tmp> --emptyOutDir && node test/e2e/command-dock-ui.js <tmp> [shotDir]
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { planningServer } = require('../fixtures/planning-server');

const dist = path.resolve(process.argv[2]);
const shots = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const NAMES = ['baloquatang.test', 'xuongmaybalo.test', 'tuikhongdet.test', 'tuicanvas.test', 'congtybalo.test', 'mayhopphat.test'];
const sites = NAMES.map((domain, i) => ({ site_id: i + 1, domain }));
const IDEAS = ['Balo quà tặng Tết 2027', 'Túi vải in logo cho hội nghị', 'Balo laptop chống sốc', 'Cách chọn vải canvas', 'Balo học sinh đồng phục', 'Túi giữ nhiệt quà tặng'];

/** Runs in the page: window.agent as the preload would give it. */
function fakePreload({ sites, IDEAS, enabled }) {
  const ok = (data) => Promise.resolve({ ok: true, data });
  const no = (message = 'Không có trong bản thử này.') => Promise.resolve({ ok: false, error: { kind: 'unavailable', message } });
  const listeners = new Set();
  window.__calls = [];
  window.__runs = [];
  window.__results = {};
  window.__emit = (run) => listeners.forEach((fn) => fn({ type: 'agentRun.updated', run }));
  const planning = {
    bootstrap: ['planning/bootstrap'], sessionBoard: ['planning/session-board', 'session_ref'], planShow: ['planning/plan-show', 'plan_ref'], sessionWorkPlan: ['planning/session-work-plan'], settings: ['planning/settings'], overview: ['planning/overview'], historySessions: ['planning/history-sessions'],
  };
  const group = (known) => new Proxy(known, { get: (t, k) => t[k] || (() => no()) });
  const resources = sites.map((s) => ({ id: s.site_id, label: s.domain, domain: s.domain, primaryLanguage: 'vi', languages: [{ code: 'vi', label: 'Tiếng Việt' }] }));
  const agentRun = {
    tools: () => ok({ enabled, tools: [
      { id: 'ui.open', title: 'Mở màn hình', risk: 'control', effects: [], views: [] }, { id: 'prepare.audit', title: 'Kiểm tra Prepare', risk: 'read', effects: [], views: [] },
      { id: 'planning.simulate', title: 'Lập thử kế hoạch', risk: 'read', effects: [], views: [] }, { id: 'planning.assign', title: 'Giao bài cho nhân viên', risk: 'assign', effects: ['creates_task', 'changes_owner'], views: [] },
    ] }),
    list: () => ok(window.__runs),
    start: (body) => { window.__calls.push(['start', body]); return ok(window.__next(body, null)); },
    reply: (id, body) => { window.__calls.push(['reply', id, body]); return ok(window.__next(body, id)); },
    confirm: (...a) => { window.__calls.push(['confirm', ...a]); return ok(null); },
    cancel: (...a) => { window.__calls.push(['cancel', ...a]); return ok(null); },
    resume: (...a) => { window.__calls.push(['resume', ...a]); return ok(null); },
    result: (id, step) => (window.__results[`${id}/${step}`] ? ok(window.__results[`${id}/${step}`]) : no()),
  };
  window.agent = group({
    ...(enabled === null ? { agentRun: undefined } : { agentRun }),
    onEvent: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    getSettings: () => ok({ keyConfigured: true, baseUrl: 'http://127.0.0.1' }),
    listProviders: () => ok([]), connect: () => ok(true),
    providerAuth: group({ preferences: () => ok({}) }),
    manager: group({ session: () => ok({ connected: true, managerApi: true, connection: { id: 'conn_test', name: 'Bản thử', siteMode: 'all' }, principal: { name: 'Người quản lý', verifiedBy: 'backend', seoRole: 'manager' }, resources }) }),
    templates: group({ list: () => ok([]) }), ui: { get: () => ok({ view: 'content-projects' }), set: () => ok(true) },
    foundation: group({ status: () => ok(null) }),
    industry: group({}), marketResearch: group({}), seoData: group({}), skillEco: group({}),
    seoAudit: group({ overview: () => ok({ draft: { counts: { all: 2, reviewed: 1, unreviewed: 1 } }, month: '2027-01', publish_month: '2027-01' }), publishPreview: () => no(), drafts: () => ok({ page: 1, last_page: 1, per_page: 50, total: 2, sites: { 1: sites[0].domain }, counts: { all: 2, reviewed: 1, unreviewed: 1 }, source_counts: { manual_plan: 2, agent_plan: 0 }, rows: [1, 2].map((n) => ({ id: 500 + n, stt: n, title: `Bài nháp ${n}`, keyword: 'balo', site_id: 1, domain: sites[0].domain, type: 'rewrite', planning_source: 'manual_plan' })) }) }),
    planning: new Proxy({
      ideas: (id) => ok({ available: true, items: IDEAS.map((t, i) => ({ site_id: id, cluster_ref: `manual:${id}-${i}`, seed_text: `${t}`, dna: [] })) }),
      plansScoped: () => ok({ plans: [] }), prepareReadiness: () => ok({ ready: true }),
    }, { get: (t, k) => t[k] || (planning[k] ? (v) => window.__planning(planning[k][0], planning[k][1] ? { [planning[k][1]]: v } : {}) : () => no()) }),
  });
}

(async () => {
  const p = planningServer({ sites, phase: 'deploying' });
  const server = http.createServer((req, res) => {
    const f = path.join(dist, req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const R = {};
  const errors = [];
  const check = (id, ok, detail = null) => { R[id] = ok ? 'PASS' : { result: 'FAIL', detail }; };
  const newPage = async (enabled, size = { width: 1280, height: 860 }) => {
    const page = await browser.newPage({ viewport: size });
    page.on('pageerror', (e) => errors.push(String(e.message)));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(m.text().slice(0, 300)); });
    await page.exposeFunction('__planning', async (action, input) => { try { return { ok: true, data: await p.handlers[action](input) }; } catch (e) { return { ok: false, error: { kind: 'rejected', message: e.message } }; } });
    await page.addInitScript(fakePreload, { sites, IDEAS, enabled });
    await page.goto(url);
    await page.locator('.who .pill-ok').waitFor({ timeout: 20000 });
    return page;
  };
  let page;
  const cmd = (id) => page.locator(`[data-cmd="${id}"]`);
  const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, `${n}.png`) }); };
  const emit = (run) => page.evaluate((r) => window.__emit(r), run);
  const calls = (name) => page.evaluate((n) => window.__calls.filter((c) => c[0] === n), name);
  const menu = (k) => page.locator(`[data-nav="${k}"]`).click();
  const base = { thread_id: 'thr_a', depth: 0, scope: { sites: sites.map((s, i) => ({ n: i + 1, ...s })), month: '2027-02', params: { articles_per_writer: 30 } }, constraints: ['simulate_only', 'no_assign'], steps: [], lists: [], answer: null, question: null, state: 'running', row_version: 1, created_at: '2026-12-31T02:00:00Z' };
  try {
    // --- off: the app as it was
    page = await newPage(null);
    const without = await page.locator('.shell').evaluate((e) => [e.children.length, getComputedStyle(e.querySelector('.workspace')).paddingBottom]);
    check('no_preload_no_bar', without[0] === 2 && without[1] === '0px' && await page.locator('.cmd').count() === 0, without);
    await page.keyboard.press('Control+K');
    check('no_shortcut_when_off', await page.locator('.cmd').count() === 0);
    await page.close();
    page = await newPage(false);
    check('flag_off_no_bar', await page.locator('.cmd').count() === 0);
    await page.close();

    // --- Kho Idea, the starting point
    page = await newPage(true);
    await cmd('bar').waitFor();
    await page.evaluate(() => { window.__next = (body, parent) => ({ ...window.__base, run_id: parent ? 'run_b' : 'run_a', depth: parent ? 1 : 0, created_at: parent ? '2026-12-31T03:00:00Z' : window.__base.created_at, parent_run_id: parent, goal: body.text }); });
    await page.evaluate((b) => { window.__base = b; }, base);
    await page.locator('[data-panel="idea-warehouse"] summary').click();
    await page.locator('[data-panel="idea-warehouse"] .si-toggle button').nth(2).click();
    await page.locator('[data-field="ideas-filter"]').fill('balo');
    await page.keyboard.press('Control+K');
    check('shortcut_focuses_the_input', await cmd('input').evaluate((e) => e === document.activeElement));
    await page.waitForFunction(() => /Kho Idea/.test(document.querySelector('[data-cmd="where"]').textContent));
    await page.waitForTimeout(200);
    await shot('01-empty-on-kho-idea');
    const goal = 'Kiểm tra Prepare của sáu website rồi lập thử kế hoạch tháng 2 năm 2027, mỗi nhân viên 30 bài, chưa giao cho ai.';
    await page.keyboard.type(goal);
    await page.keyboard.press('Shift+Enter');
    check('shift_enter_does_not_send', (await calls('start')).length === 0);
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await cmd('steps').or(cmd('state')).first().waitFor();
    const sent = (await calls('start'))[0][1];
    const ctx = sent.screen_context;
    check('context_of_kho_idea', sent.text === goal && ctx.screen === 'ideas' && ctx.selected_site_id === 3 && ctx.filters.q === 'balo' && ctx.visible_list.items.length === 3 && ctx.visible_list.items[2].ordinal === 5 && ctx.site_ids.length === 6, ctx);

    // --- progress survives a menu change, typed text too
    const audit = { id: 's1', tool: 'prepare.audit', state: 'done', result_ref: 'run_a/s1', summary: 'Đọc được Prepare của 5 trên 6 website.' };
    await emit({ ...base, run_id: 'run_a', goal, row_version: 2, steps: [audit, { id: 's2', tool: 'planning.simulate', state: 'running' }] });
    await cmd('input').fill('gõ dở câu kế tiếp');
    await menu('planning');
    await page.locator('[data-pn-sheet]').first().waitFor();
    check('menu_change_keeps_text_and_run', await cmd('input').inputValue() === 'gõ dở câu kế tiếp' && await page.locator('[data-step-state="running"]').count() === 1);
    check('cannot_send_while_running', await cmd('send').isDisabled());
    await shot('02-progress-on-planning');
    await cmd('input').focus();
    await page.keyboard.press('Escape');
    check('escape_folds_and_does_not_stop', await cmd('bar').count() === 1 && (await calls('cancel')).length === 0);
    await shot('03-compact-bar-running');
    check('compact_bar_keeps_text', await cmd('input').inputValue() === 'gõ dở câu kế tiếp');
    await cmd('open').click();
    check('open_puts_cursor_in_input', await cmd('input').evaluate((e) => e === document.activeElement));
    await cmd('input').fill('');

    // --- answer, numbered table, one website unreadable
    await page.evaluate((list) => {
      window.__results['run_a/s2'] = { run_id: 'run_a', step_id: 's2', data: { sites: list.map((s, i) => (i === 3 ? { order: 4, site_id: 4, status: 'unreadable', target: 30, planned: 0, shortage: 30 } : { order: i + 1, site_id: s.site_id, status: i === 2 ? 'short' : 'ok', target: 90 - i * 10, planned: i === 2 ? 41 : 90 - i * 10, shortage: i === 2 ? 29 : 0, reasons: i === 2 ? ['Hết từ khóa còn dùng được cho nhóm Túi vải không dệt'] : [] })) } };
    }, sites);
    await emit({ ...base, run_id: 'run_a', goal, row_version: 3, state: 'completed_with_errors', steps: [audit, { id: 's2', tool: 'planning.simulate', state: 'done', result_ref: 'run_a/s2', summary: 'x' }, { id: 's3', tool: 'planning.assign', state: 'refused', error: { kind: 'run_constraint', message: 'run_constraint' } }],
      lists: [{ list_id: 'run_a/s2', step: 's2', kind: 'site', items: sites.map((s, i) => ({ ordinal: i + 1, id: String(s.site_id), label: s.domain, site_id: s.site_id })) }],
      answer: '**Lập thử xong, chưa ghi gì.** Năm website đủ dữ liệu để tính.\n\n- Website thứ ba thiếu 29 bài.\n- Website thứ tư chưa đọc được, cần thử lại trước khi kết luận.' });
    await cmd('result').waitFor();
    await page.locator('[data-row="3"]').waitFor();
    await page.waitForFunction(() => /Chưa đọc được/.test(document.querySelector('[data-row="4"]').textContent));
    await page.waitForTimeout(100);
    const row4 = await page.locator('[data-row="4"]').innerText();
    check('unreadable_has_no_number', !/\b(30|0)\b/.test(row4.replace(NAMES[3], '')), row4);
    check('answer_is_rendered_markdown', await cmd('answer').locator('li').count() === 2 && !(await cmd('answer').innerText()).includes('**'));
    check('refusal_in_plain_words', /Chưa giao cho ai/.test(await cmd('refused').innerText()) && !/run_constraint|planning\.|s3/.test(await page.locator('.cmd-panel').innerText()));
    await shot('04-answer-table-refused');
    await cmd('answer').scrollIntoViewIfNeeded();
    await shot('05-answer-end');

    // --- confirmation
    await cmd('input').fill('Giao 30 bài cho An');
    await cmd('send').click();
    const card = (hash, over = {}, row = 2) => ({ ...base, run_id: 'run_b', parent_run_id: 'run_a', depth: 1, created_at: '2026-12-31T03:00:00Z', constraints: ['no_publish'], goal: 'Giao 30 bài cho An', row_version: row, state: 'waiting_approval', steps: [{ id: 's1', tool: 'planning.assign', input: { site_ids: [1, 3] }, state: 'waiting_approval', confirm: { action_hash: hash, title: 'Giao 30 bài tháng 02/2027 cho Nguyễn Minh An', lines: ['22 bài viết mới, 8 bài viết lại', 'Tạo việc trong 2 dự án'], undo: 'Thu hồi được khi nhân viên chưa bắt đầu viết.', ...over } }] });
    await emit(card('hash_1'));
    await cmd('confirm').waitFor();
    check('reply_in_same_conversation', (await calls('reply'))[0][1] === 'run_a' && await page.locator('.cmd-run').count() === 2);
    await cmd('confirm').scrollIntoViewIfNeeded();
    await shot('06-confirm-card');
    await cmd('input').focus();
    await page.keyboard.press('Enter');
    check('enter_in_input_never_confirms', (await calls('confirm')).length === 0);
    await menu('seo-audit');
    await page.locator('[data-view="seo-audit"]').waitFor();
    check('card_survives_menu_change', await cmd('confirm').count() === 1);
    await emit(card('hash_2', { title: 'Giao 30 bài tháng 02/2027 cho Trần Hoài An' }, 3));
    await cmd('review').waitFor();
    check('changed_card_cannot_be_confirmed', await cmd('confirm-yes').isDisabled());
    await shot('07-confirm-changed');
    await cmd('review').click();
    await cmd('confirm-yes').focus();
    await page.keyboard.press('Enter');
    check('confirm_sends_the_shown_hash', JSON.stringify(await calls('confirm')) === '[["confirm","run_b","s1","hash_2"]]', await calls('confirm'));

    // --- the other states
    await emit(card('hash_2', {}, 4).steps && { ...card('hash_2', {}, 4), state: 'interrupted', steps: [{ ...audit, id: 's1' }, { id: 's2', tool: 'planning.simulate', state: 'pending' }] });
    await cmd('interrupted').waitFor();
    await shot('08-interrupted');
    await emit({ ...card('hash_2', {}, 5), state: 'needs_reconcile', steps: [{ id: 's1', tool: 'planning.assign', state: 'unknown' }] });
    await cmd('reconcile').waitFor();
    await cmd('recheck').click();
    check('reconcile_asks_before_writing_again', /bạn sẽ được hỏi trước/.test(await cmd('reconcile').innerText()) && (await calls('confirm')).length === 1 && (await calls('resume')).length === 1);
    await shot('09-needs-reconcile');
    await emit({ ...card('hash_2', {}, 6), state: 'waiting_input', steps: [], question: 'Bạn muốn nói **tuikhongdet.test** hay **mayhopphat.test**?' });
    await cmd('question').waitFor();
    await cmd('history').click();
    await cmd('threads').waitFor();
    await shot('10-history');
    await cmd('history').click();

    // --- navigation: to Kho Idea of a website, with a filter, from another menu
    const openRun = (id, target, row = 2) => ({ ...base, run_id: id, thread_id: 'thr_a', depth: 2, constraints: [], created_at: '2026-12-31T04:00:00Z', goal: 'x', row_version: row, state: 'completed', steps: [{ id: 's1', tool: 'ui.open', state: 'done', navigate: target }], answer: 'Đang mở.' });
    await page.evaluate((r) => { window.__next = () => r; }, openRun('run_nav', { v: 1, view: 'content-projects', tab: 'plans', screen: 'ideas', site_ids: [5], params: { q: 'quà tặng' } }));
    await cmd('input').fill('mở Kho Idea của congtybalo, lọc quà tặng');
    await page.keyboard.press('Enter');
    await page.locator('[data-panel="idea-warehouse"][open]').waitFor();
    await page.waitForFunction(() => /quà tặng/.test((document.querySelector('[data-field="ideas-filter"]') || {}).value || ''));
    const store = await page.locator('[data-panel="idea-warehouse"]').evaluate((e) => [e.querySelector('.si-toggle .on').textContent, e.querySelectorAll('label input[type=checkbox]').length]);
    check('deep_link_kho_idea', store[0] === 'congtybalo.test' && store[1] === 3, store);
    await cmd('went').scrollIntoViewIfNeeded();
    await shot('11-opened-kho-idea');
    await page.evaluate((r) => { window.__next = () => r; }, openRun('run_nav2', { v: 1, view: 'planning', tab: 'items', params: { stage: 'review', site: 2 } }));
    await cmd('input').fill('mở các Idea chờ duyệt của website thứ hai');
    await page.keyboard.press('Enter');
    await page.locator('[data-pn-sheet="items"]').waitFor();
    check('deep_link_planning_filters', await page.locator('[data-filter="stage"]').inputValue() === 'review' && await page.locator('[data-filter="site"]').inputValue() === '2');
    await page.locator('tr[data-item]').first().locator('.pn-name').click();
    await page.locator('[data-act="item-edit"]').click();
    await page.evaluate((r) => { window.__next = () => r; }, openRun('run_nav3', { v: 1, view: 'seo-audit', site_ids: [4] }));
    await cmd('input').fill('mở SEO Audit');
    await page.keyboard.press('Enter');
    await cmd('anyway').waitFor();
    check('unsaved_edit_is_asked', await page.locator('[data-pn-sheet="items"]').count() === 1);
    await cmd('anyway').scrollIntoViewIfNeeded();
    await shot('12-unsaved-edit');
    await cmd('anyway').click();
    await page.locator('[data-view="seo-audit"]').waitFor();
    check('website_change_is_told', /sang tuicanvas\.test/.test(await cmd('went').innerText()) && await page.locator('[data-scope="site"]').inputValue() === '4');

    // --- keyboard order in the panel: header, conversation, input, send
    await cmd('history').focus();
    const order = [];
    for (let i = 0; i < 12; i += 1) { order.push(await page.evaluate(() => document.activeElement.dataset.cmd || document.activeElement.className)); await page.keyboard.press('Tab'); }
    check('tab_order', order.indexOf('close') < order.indexOf('cmd-talk') && order.indexOf('cmd-talk') < order.indexOf('input'), order);
    check('live_region', await cmd('live').getAttribute('aria-live') === 'polite');
    await page.close();

    // --- smallest window of the app, and a wide one
    page = await newPage(true, { width: 1100, height: 700 });
    await cmd('bar').waitFor();
    await shot('13-small-window-bar');
    await menu('planning');
    await page.locator('[data-pn-sheet]').first().waitFor();
    await page.keyboard.press('Control+K');
    await shot('13b-small-window-panel');
    await page.close();
    page = await newPage(true, { width: 1760, height: 940 });
    await menu('planning');
    await page.locator('[data-pn-sheet]').first().waitFor();
    await page.keyboard.press('Control+K');
    await shot('14-wide-window');
    const beside = await page.evaluate(() => document.querySelector('.workspace').getBoundingClientRect().right <= document.querySelector('.cmd-panel').getBoundingClientRect().left + 1);
    check('wide_window_panel_beside_screen', beside);
    check('no_page_errors', errors.length === 0, errors.slice(0, 5));
  } catch (e) {
    R.crash = { result: 'FAIL', detail: String(e.stack || e).slice(0, 1500), errors: errors.slice(0, 5) };
    await shot('99-failure').catch(() => {});
  } finally {
    await browser.close();
    server.close();
  }
  const values = Object.values(R);
  console.log(JSON.stringify(R, null, 1));
  console.log(`${values.filter((v) => v === 'PASS').length}/${values.length} PASS`);
  process.exit(values.every((v) => v === 'PASS') ? 0 : 1);
})();
