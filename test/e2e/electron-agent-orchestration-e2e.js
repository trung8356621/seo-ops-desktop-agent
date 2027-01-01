'use strict';
/*
 * Acceptance of AG-02 round 2 in the real Electron app: real preload, main process, Run store (SQLite), provider runtime and
 * SEO-OPS client; synthetic SEO-OPS (test/fixtures/agent-run-world.js). NO real AI: the "model" is
 * test/fixtures/agent-run-brain.js, reached through the real provider path of `mock-acp`.
 *   json: answers one step at a time, like Claude · mcp: calls the tools itself over the local MCP server, like OpenCode
 *
 * Usage: npx vite build --outDir <tmp> --emptyOutDir && node test/e2e/electron-agent-orchestration-e2e.js <tmp> <json|mcp> [shotDir]
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const F = require('../fake-seo-ops-server');
const { planningServer } = require('../fixtures/planning-server');
const { agentRunWorld } = require('../fixtures/agent-run-world');
const { writesBackend } = require('../fixtures/agent-run-writes');
const { FAIL_ONCE } = require('../fixtures/agent-run-brain');

const INDEX = path.join(path.resolve(process.argv[2]), 'index.html');
const transport = process.argv[3] === 'mcp' ? 'mcp' : 'json';
const shots = path.resolve(process.argv[4] || path.join(os.tmpdir(), `agent-orchestration-${transport}`));
fs.mkdirSync(shots, { recursive: true });
fs.rmSync(FAIL_ONCE, { force: true });

(async () => {
  const world = agentRunWorld();
  const base = F.ACCOUNT_SITES[0];
  F.ACCOUNT_SITES.length = 0;
  world.sites.forEach((s) => F.ACCOUNT_SITES.push({ ...base, site_id: s.site_id, domain: s.domain }));
  const server = await F.start(0, { log: [] });
  const seen = [];
  server.prependListener('request', (req) => { const m = /\/manager\/workflows\/([^?]+)/.exec(req.url); if (m && req.headers['x-agent-run']) seen.push({ method: req.method, action: m[1], run: req.headers['x-agent-run'], constraints: req.headers['x-agent-constraints'] || null }); });
  const p = planningServer({ sites: world.sites, phase: 'deploying' });
  const writes = writesBackend();
  server.workflowFixtures = { ...p.handlers, ...world.workflowFixtures, ...writes.handlers };

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ao-ud-'));
  const R = {}; const errors = []; const took = {};
  const check = (id, ok, detail = null) => { R[id] = ok ? 'PASS' : { result: 'FAIL', detail }; if (!ok) console.error('FAIL', id, JSON.stringify(detail).slice(0, 900)); };
  let app; let page; let D4 = null;
  const open = async (first) => {
    app = await electron.launch({ args: [path.join(__dirname, 'agent-run-test-app.js')], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_COMMAND_DOCK: '1', DESKTOP_AGENT_RUN_AI: '', ...(transport === 'mcp' ? { DESKTOP_AGENT_RUN_MOCK_AGENT: path.join(__dirname, '..', 'fixtures', 'mock-run-agent.js') } : {}) } });
    page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e.message)));
    await app.evaluate(({ BrowserWindow }, f) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1500, 950); return w.loadFile(f).catch(() => {}); }, INDEX);
    if (first) {
      await page.locator('.settings input').nth(0).waitFor({ timeout: 30000 });
      await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
      await page.locator('.settings input[type=password]').first().fill(F.MANAGER_KEY);
      await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    }
    await page.locator('.who .pill-ok').waitFor({ timeout: 40000 });
    await page.locator('[data-scope="provider"]').selectOption('mock-acp');
  };
  const cmd = (id) => page.locator(`[data-cmd="${id}"]`);
  const nav = (v) => page.locator(`[data-nav="${v}"]`).click();
  const last = () => page.locator('.cmd-run').last();
  const runs = () => page.evaluate(() => window.agent.agentRun.list().then((r) => r.data));
  const newest = async () => (await runs()).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.row_version - a.row_version)[0];
  const until = async (fn, ms = 40000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timeout: ${fn}`); await new Promise((r) => setTimeout(r, 120)); } };
  const order = async (text) => { const had = (await runs()).map((r) => r.run_id); await cmd('input').fill(text); await cmd('send').click(); return (await until(async () => (await runs()).find((r) => !had.includes(r.run_id)))).run_id; };
  const ended = async (id, states = ['completed', 'completed_with_errors', 'failed', 'waiting_input', 'waiting_approval', 'cancelled']) => { const run = await until(async () => { const r = (await runs()).find((x) => x.run_id === id); return r && states.includes(r.state) ? r : null; }); await page.waitForTimeout(250); return run; };
  const say = async (text, name = null) => { const at = Date.now(); const run = await ended(await order(text)); took[name || text.slice(0, 40)] = { ms: Date.now() - at, steps: run.steps.length }; if (name) await page.screenshot({ path: path.join(shots, `${transport}-${name}.png`) }); return run; };
  const fresh = async () => { if (await cmd('new').count()) await cmd('new').click(); };
  const tools = (run) => run.steps.map((s) => `${s.tool}:${s.state}`).join(' ');

  try {
    await open(true);
    await nav('seo-audit');

    // The seven sentences of the request, in one conversation.
    const one = await say('Kiểm tra cả 6 website xem đã đủ điều kiện lập kế hoạch tháng 2 chưa.', '01-kiem-tra-6-website');
    check('1_six_websites_checked', one.state === 'completed' && one.scope.month === '2027-02' && one.scope.sites.length === 6 && tools(one) === 'prepare.readiness.read:done prepare.audit:done', one);
    check('1_unreadable_is_not_missing', /[Cc]hưa đọc được[^\n]*hopphat\.test/.test(one.answer) && !/còn thiếu hoặc cần sửa:[^;]*hopphat/i.test(one.answer), one.answer);
    check('1_month_is_said', /tháng 02\/2027/.test(one.answer), one.answer);
    check('C6_same_dock_on_seo_audit', one.engine && one.engine.provider === 'mock-acp' && one.engine.transport === transport, one.engine);

    const two = await say('Lập thử tháng 2, mỗi người 30 bài, trừ số đã giao, khoan giao bài.', '02-lap-thu');
    check('2_trial_plan', two.state === 'completed' && two.scope.params.articles_per_writer === 30 && two.constraints.join() === 'simulate_only,no_assign' && tools(two) === 'planning.simulate:done', two);
    check('2_table_fits_the_panel', await page.evaluate(() => [...document.querySelectorAll('.cmd-result')].every((x) => x.scrollWidth <= x.clientWidth + 1)), await page.evaluate(() => [...document.querySelectorAll('.cmd-result')].map((x) => [x.scrollWidth, x.clientWidth])));
    check('2_prohibitions_reach_seo_ops', seen.filter((c) => c.run === two.run_id).every((c) => c.constraints === 'simulate_only,no_assign'), seen);
    check('planning_to_prepare_shortage_is_explained', /xuongmay\.test[\s\S]*Thiếu 9 bài/.test(two.answer) && /chưa đọc được/i.test(two.answer), two.answer);

    const redo = await say('Chạy lại website thứ ba', '02b-chay-lai-website-thu-ba');
    const redone = world.calls.filter((c) => c.action === 'planning/plan-simulate').at(-1).input;
    check('A8_only_the_third_website_is_read_again', redo.state === 'completed' && redone.site_ids.join() === '3' && redone.share_scope === 'cluster' && redone.articles_per_writer === 30 && redo.constraints.includes('no_assign'), { redone, redo });

    const three = await say('Website nào đang thiếu từ khóa phù hợp? Tại sao thiếu?', '03-thieu-tu-khoa');
    check('3_why_keywords_are_missing', three.state === 'completed' && tools(three) === 'keywords.overview.read:done' && /hopphat\.test/.test(three.answer), three);

    const four = await say('Mở danh sách từ khóa chưa xác định của website thứ ba.', '04-mo-tu-khoa');
    await page.locator('[data-ks-page="lookup"]').waitFor({ timeout: 20000 });
    const filters = await page.evaluate(() => ['site', 'state'].map((k) => document.querySelector(`[data-ks-filter="${k}"]`).value));
    check('4_opens_the_right_place', four.state === 'completed' && filters.join() === '3,unknown', { filters, steps: four.steps });
    await page.locator('[data-ks-row]').first().waitFor({ timeout: 20000 });
    await page.screenshot({ path: path.join(shots, `${transport}-04b-man-hinh-tu-khoa.png`) });

    // "chủ đề này" = the topic open on the strategy screen.
    await nav('prepare');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('prepare:go', { detail: { module: 'master-strategy', screen: 'list', params: {} } })));
    await page.locator('[data-st-screen="list"] .st-row').nth(1).waitFor({ timeout: 20000 });
    await page.locator('[data-st-screen="list"] .st-row').nth(1).click();
    await page.waitForTimeout(200);
    const title = await page.locator('[data-st-title]').innerText();
    const five = await say('Nếu đổi chủ đề này sang website khác thì những kế hoạch và bài viết nào bị ảnh hưởng?', '05-anh-huong-chu-de');
    check('5_prepare_to_planning_impact', five.state === 'completed' && tools(five) === 'strategy.move.impact:done' && five.references[0].label === title && /chắc chắn/.test(five.answer) && /có thể/.test(five.answer) && /chưa rõ/.test(five.answer), { title, five });

    const six = await say('Tiếp tục phân tích website vừa rồi.', '06-website-vua-roi');
    check('6_last_website', six.state === 'completed' && JSON.stringify(six.steps[0].input.site_ids) === JSON.stringify([five.references[0].site_id]), six);

    // Stop in the middle, with a change of screen before it.
    let free; world.state.hold = new Promise((r) => { free = r; }); world.state.holdOnly = 'planning/prepare-audit';
    const seven = await order('Kiểm tra cả 6 website xem đã đủ điều kiện lập kế hoạch tháng 2 chưa');
    await until(async () => (await runs()).find((r) => r.run_id === seven).steps.some((s) => s.tool === 'prepare.audit' && s.state === 'running'));
    await nav('planning');
    await page.locator('[data-tab="items"]').waitFor({ timeout: 20000 });
    check('C1_goes_on_after_a_change_of_menu', await page.locator('[data-step-state="running"]').count() === 1);
    await page.screenshot({ path: path.join(shots, `${transport}-07a-dang-chay-doi-man-hinh.png`) });
    await cmd('input').fill('Dừng lại, chưa thực hiện gì thêm.'); await cmd('send').click();
    const off = await ended(seven); free(); world.state.hold = null;
    const calls = seen.length; await page.waitForTimeout(600);
    check('7_C5_stop_tells_done_and_not_done', off.state === 'cancelled' && /^Đã dừng\. Đã xong: .+ Chưa làm: .+ Chưa ghi gì vào SEO-OPS\.$/.test(off.answer) && seen.length === calls && off.constraints.includes('simulate_only'), off);
    await page.screenshot({ path: path.join(shots, `${transport}-07b-da-dung.png`) });

    // C2, C3
    await fresh();
    const dup = await say('Mở các bài trùng chủ đề', '08-bai-trung-chu-de');
    await page.locator('[data-filter="hold"]').waitFor({ timeout: 20000 });
    check('C2_opens_duplicates', dup.state === 'completed' && await page.locator('[data-filter="hold"]').inputValue() === 'decision', dup.steps);
    await fresh();
    await say('Kiểm tra cả 6 website xem đã đủ điều kiện lập kế hoạch tháng 2 chưa');
    await nav('prepare');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('prepare:go', { detail: { module: 'master-strategy', screen: 'main', params: {} } })));
    await page.locator('[data-st-sites]').waitFor({ timeout: 20000 });
    const filtered = await page.evaluate(() => [...document.querySelectorAll('[data-st-sites] tbody tr')].map((x) => x.innerText.split(/\s/)[0]));
    const third = await say('Phân tích từ khóa của website thứ ba');
    check('A5_same_order_same_website', filtered[2].startsWith('maytuivai') && third.references[0].site_id === 3, { filtered, third });

    // The provider breaks between two steps.
    await fresh();
    fs.writeFileSync(FAIL_ONCE, '1');
    const broken = await say('Website nào đang thiếu từ khóa phù hợp?', '09-loi-provider');
    if (transport === 'json') {
      check('provider_error_is_said', broken.state === 'failed' && broken.steps[0].state === 'done' && await cmd('failed').count() >= 1 && !/exit|code|C:\\/i.test(broken.error.message), { state: broken.state, error: broken.error, answer: broken.answer, steps: tools(broken), retry: await cmd('retry').count() });
      await cmd('retry').click();
      const on = await ended(broken.run_id, ['completed', 'failed']);
      check('goes_on_after_a_provider_error', on.state === 'completed' && on.steps.length === 1 && on.steps[0].attempts === 1, on);
    } else fs.rmSync(FAIL_ONCE, { force: true });

    // A read that fails.
    await fresh();
    world.state.down.add('keyword-store/overview'); world.state.down.add('keyword-store/site');
    const dark = await say('Website nào đang thiếu từ khóa phù hợp?', '10-khong-doc-duoc');
    check('a_failed_read_is_not_an_empty_answer', dark.state === 'completed_with_errors' && /[Cc]hưa đọc được/.test(dark.answer) && !/còn 0/.test(dark.answer), dark);
    world.state.down.clear();

    // Waiting for the person, the app closed, opened again: a new preview, then to the end.
    await fresh();
    const card = await say('Bổ sung phần thiếu của balohocsinh.test rồi chạy lại tháng 2 năm 2027', '11-the-xac-nhan');
    check('A7_waits_for_the_person', card.state === 'waiting_approval' && writes.state.posts === 0 && await cmd('confirm').count() === 1, card);
    await app.close();
    writes.state.have = 55;
    await open(false);
    await cmd('open').click().catch(() => {});
    await page.locator('.cmd-run[data-run-state="interrupted"]').last().waitFor({ timeout: 20000 });
    await page.screenshot({ path: path.join(shots, `${transport}-12-mo-lai-app.png`) });
    await cmd('resume').click();
    const fresh2 = await ended(card.run_id, ['waiting_approval']);
    check('A10_new_preview_after_reopening', fresh2.steps[1].confirm.lines[0].includes('55') && writes.state.posts === 0 && fresh2.steps[0].attempts === 1, fresh2);
    await page.screenshot({ path: path.join(shots, `${transport}-13-xem-truoc-lai.png`) });
    await cmd('confirm-yes').click();
    const done = await ended(card.run_id, ['completed', 'completed_with_errors', 'failed']);
    check('A10_goes_on_to_the_end', done.state === 'completed' && tools(done) === 'prepare.audit:done test.add:done planning.simulate:done' && writes.state.posts === 1, done);

    // "Website thứ ba" of an answer given before the app was closed.
    const old = (await runs()).find((r) => r.run_id === one.run_id);
    check('A5_lists_are_kept', old.lists.at(-1).items[2].site_id === 3);

    const all = (await runs()).filter((r) => r.engine);
    check('A6_every_number_was_read', all.length > 8 && all.every((r) => (r.engine.unsourced || []).length === 0), all.map((r) => [r.goal, r.engine]));
    D4 = { orders: all.length, turns: all.reduce((a, r) => a + r.engine.turns, 0), repairs: all.reduce((a, r) => a + r.engine.repairs, 0), ms: all.reduce((a, r) => a + r.engine.ms, 0), steps: all.reduce((a, r) => a + r.steps.length, 0), wrong_tool_or_input: all.flatMap((r) => r.steps).filter((s) => s.state === 'refused').length };

    const wrote = seen.filter((c) => c.method !== 'GET' && !['planning/plan-simulate', 'planning/prepare-audit', 'planning/prepare-impact', 'test-writes/add'].includes(c.action));
    check('no_order_wrote_business_data', wrote.length === 0, wrote);
    check('no_page_errors', errors.length === 0, errors);
  } catch (e) {
    check('finished', false, String(e.stack).slice(0, 900));
    await page.screenshot({ path: path.join(shots, `${transport}-failure.png`) }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(FAIL_ONCE, { force: true });
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  const bad = Object.values(R).filter((v) => v !== 'PASS').length;
  const text = `${JSON.stringify({ transport, results: R, took, D4 }, null, 1)}\n${Object.keys(R).length - bad}/${Object.keys(R).length} PASS`;
  fs.writeFileSync(path.join(shots, `result-${transport}.txt`), text);
  console.log(text);
  process.exit(bad ? 1 : 0);
})();
