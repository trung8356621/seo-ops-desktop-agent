'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const contract = require('../src/shared/agent-run-contract.js');

const R = path.join(__dirname, '..', 'src/renderer');
const load = (f) => import(`../src/renderer/${f}`);
const read = (f) => fs.readFileSync(path.join(R, f), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));
const unwrap = async (p) => { const r = await p; if (!r.ok) throw Object.assign(new Error(r.error.message), { kind: r.error.kind }); return r.data; };

const TOOLS = [
  { id: 'ui.open', title: 'Mở màn hình', risk: 'control', effects: [] }, { id: 'prepare.audit', title: 'Kiểm tra Prepare', risk: 'read', effects: [] },
  { id: 'planning.assign', title: 'Giao bài cho nhân viên', risk: 'assign', effects: ['creates_task', 'changes_owner'] },
];
const run = (over = {}) => ({ run_id: 'run_1', thread_id: 'thr_1', depth: 0, goal: 'kiểm tra Prepare', scope: { sites: [{ n: 1, site_id: 11, domain: 'mot.test' }, { n: 2, site_id: 12, domain: 'hai.test' }], month: '2027-02', params: { articles_per_writer: 30 } }, constraints: [], state: 'running', steps: [], lists: [], answer: null, question: null, row_version: 1, created_at: '2026-12-31T01:00:00Z', ...over });
const waiting = (hash, over = {}) => run({ state: 'waiting_approval', steps: [{ id: 's1', tool: 'planning.assign', input: { site_ids: [12] }, state: 'waiting_approval', confirm: { action_hash: hash, title: 'Giao 30 bài cho An', lines: ['30 bài của tháng 02/2027'], undo: 'Hủy được khi bài chưa viết.' } }], ...over });

async function setup({ enabled = true, runs = [], answer = {}, kept = null } = {}) {
  const { createCommand } = await load('command/commandModel.mjs');
  const { createScreenStore } = await load('command/screenContext.mjs');
  const calls = [];
  let emit = () => {};
  const ok = (data) => Promise.resolve({ ok: true, data });
  const agentRun = Object.fromEntries(['tools', 'list', 'get', 'start', 'reply', 'confirm', 'cancel', 'resume', 'result', 'sent', 'allowSend'].map((name) => [name, (...args) => {
    calls.push([name, ...args]);
    if (answer[name]) return answer[name](...args);
    return ok({ tools: { enabled, tools: TOOLS }, list: runs, start: run(), reply: run({ run_id: 'run_2', parent_run_id: 'run_1', depth: 1, created_at: '2026-12-31T02:00:00Z' }) }[name] ?? null);
  }]));
  const screen = createScreenStore({ now: () => '2026-12-31T09:00:00Z' });
  const model = createCommand({ agentRun, unwrap, onEvent: (fn) => { emit = fn; return () => {}; }, snapshot: screen.snapshot, kept });
  model.listen();
  await model.init('conn_1');
  return { model, screen, calls, ok, emit: (r) => emit({ type: 'agentRun.updated', run: r }), of: (name) => calls.filter((c) => c[0] === name) };
}

// ---- ScreenContext

test('the deepest open screen wins, what it leaves out comes from above, and a closed screen takes its part away', async () => {
  const { createScreenStore } = await load('command/screenContext.mjs');
  const s = createScreenStore({ now: () => 'now' });
  s.publish('planning:items', { view: 'planning', filters: { stage: 'review' }, selected_site_id: null, visible_list: { list_id: 'planning:items', kind: 'article', total: 214, page: 2, items: [{ ordinal: 21, id: '11:keyword:1', label: 'Balo', site_id: 11 }] } });
  s.publish('planning', { view: 'planning', tab: 'items', title: 'Planning · Bài và Idea', month: '2027-02', params: { stage: 'review' } });
  s.publish('app', { view: 'planning', title: 'Planning', site_ids: [11, 12], selected_site_id: 12 });
  const a = s.snapshot();
  assert.deepEqual([a.view, a.tab, a.title, a.month, a.selected_site_id, a.filters.stage, a.site_ids.length], ['planning', 'items', 'Planning · Bài và Idea', '2027-02', 12, 'review', 2]);
  assert.deepEqual([a.visible_list.total, a.visible_list.page, a.visible_list.items[0].ordinal], [214, 2, 21]);
  s.withdraw('planning:items');
  assert.equal(s.snapshot().visible_list, null);
  s.publish('app', { view: 'seo-audit', title: 'SEO Audit' });
  assert.equal(s.snapshot().month, null, 'a part of the menu being left is not mixed into the new one');
  assert.equal(a.visible_list.items.length, 1, 'a snapshot already taken does not change');
});

test('each screen gives ids, labels, order and filters, never business numbers', async () => {
  const m = await load('command/screens.mjs');
  const sites = [{ id: 11, domain: 'mot.test' }, { id: 12, domain: 'hai.test' }];
  assert.equal(m.appScreen({ view: 'planning', title: 'Planning', siteId: 11, sites, dataLanguage: 'vi' }).selected_site_id, null, 'the website of the top bar is hidden there');
  assert.equal(m.appScreen({ view: 'seo-audit', title: 'SEO Audit', siteId: 11, sites, dataLanguage: 'vi' }).selected_site_id, 11);
  const pre = (module, screen, params = {}) => m.prepareScreen({ module, nav: { screen, params }, cluster: null, siteId: 11 }).selected_site_id;
  assert.deepEqual([pre('master-strategy', 'main'), pre('foundation', 'main'), pre('website-strategy', 'main'), pre('website-strategy', 'edit'), pre('master-strategy', 'main', { siteId: 12 })], [null, null, null, 11, 12]);
  assert.deepEqual([pre('foundation', 'lookup'), pre('foundation', 'lookup', { siteId: 12 }), pre('foundation', 'topics'), pre('foundation', 'survey', { siteId: 12 })], [null, 12, 11, 12], 'the keyword store is of the cluster until a website is chosen; its tools are of one website');
  const nav = await load('command/navigation.mjs');
  const to = nav.readTarget({ view: 'prepare', module: 'foundation', screen: 'lookup', params: { siteId: 12, q: 'balo', stage: 'excluded', reason: 'a,b', state: 'open', topic: 't1' } }, [11, 12]);
  assert.deepEqual([to.siteId, to.inner && to.inner.detail.params.stage], [12, 'excluded'], 'the lookup opens with its filters');
  const v = { q: '', site: 12, stage: 'review', staff: 0, kind: '', type: '', hold: '', page: 9, open: '12:keyword:45', scroll: 400 };
  const shown = Array.from({ length: 45 }, (_, i) => ({ key: `12:keyword:${i + 1}`, title: `Bài ${i + 1}`, site_id: 12, proposal: { clicks: 99 } }));
  const items = m.planItemsScreen({ session: { session_ref: 'ps' }, plans: [], v, shown, picked: new Set(['12:keyword:41']), edit: true, size: 20 });
  assert.deepEqual([items.visible_list.page, items.visible_list.items.length, items.visible_list.items[0].ordinal, items.visible_list.items[0].id, items.unsaved_edit], [3, 5, 41, '12:keyword:41', true]);
  assert.ok(!('scroll' in items.filters) && !JSON.stringify(items).includes('clicks'));
  assert.equal(m.planItemsScreen({ session: null, plans: null, v, shown: [], picked: new Set(), edit: false, size: 20 }), null);
  const ideas = m.ideasScreen({ open: true, site: '12', sites, q: 'balo', rows: [{ at: 4, idea: { cluster_ref: 'manual:a', seed_text: 'Balo Tết' } }], total: 1, picked: [{ seed_text: 'Không mã' }], typed: '' });
  assert.deepEqual([ideas.visible_list.items[0], ideas.selected_ids, ideas.selected_site_id, ideas.unsaved_edit], [{ ordinal: 5, id: 'manual:a', label: 'Balo Tết', site_id: 12 }, ['idea:Không mã'], 12, false]);
  assert.equal(m.ideasScreen({ open: false }), null, 'a folded store is not on screen');
  const audit = m.auditScreen({ filters: { domain: '12', review: 'all' }, month: '2027-01', drafts: { total: 70, page: 2, rows: [{ id: 5, stt: 51, title: 'Bài', site_id: 12, seo_score_label: '80' }] }, selected: [5] });
  assert.deepEqual([audit.visible_list.items[0], audit.selected_site_id, audit.selected_ids], [{ ordinal: 51, id: '5', label: 'Bài', site_id: 12 }, 12, ['5']]);
  for (const x of [items, ideas, audit]) assert.equal(contract.screenContext(x).view, x.view);
});

test('the context of an order is the one at the moment of sending', async () => {
  const { model, screen, of } = await setup();
  screen.publish('app', { view: 'content-projects', title: 'Kế hoạch lẻ', site_ids: [11, 12] });
  screen.publish('content-projects:ideas', { view: 'content-projects', screen: 'ideas', title: 'Kho Idea', selected_site_id: 12 });
  model.setText('kiểm tra Prepare');
  const sending = model.send();
  screen.withdraw('content-projects:ideas');
  screen.publish('app', { view: 'settings', title: 'Settings' });
  await sending;
  const sent = of('start')[0][1];
  assert.deepEqual([sent.text, sent.input_mode, sent.screen_context.title, sent.screen_context.selected_site_id], ['kiểm tra Prepare', 'text', 'Kho Idea', 12]);
});

// ---- Orders and Runs

test('text and Run live outside the screens; the next sentence replies in the same conversation', async () => {
  const { model, screen, emit, of } = await setup();
  model.setText('một');
  await model.send();
  model.setText('đang gõ dở');
  screen.publish('app', { view: 'planning' });
  screen.publish('app', { view: 'settings' });
  assert.equal(model.get().text, 'đang gõ dở');
  assert.equal(model.current().run_id, 'run_1');
  assert.match(model.cannotSend(), /đang làm lệnh trước/);
  model.setText('dừng lại');
  assert.equal(model.cannotSend(), '', 'an order to stop always goes through');
  model.setText('đang gõ dở');
  emit(run({ state: 'completed', row_version: 3 }));
  emit(run({ state: 'running', row_version: 2 }));
  assert.equal(model.current().state, 'completed', 'late news of an older version is ignored');
  await model.send();
  assert.deepEqual(of('reply')[0].slice(0, 2), ['reply', 'run_1']);
  assert.deepEqual(Object.keys(of('reply')[0][2]), ['text', 'screen_context']);
  assert.deepEqual(model.thread().map((r) => r.run_id), ['run_1', 'run_2']);
});

test('an order that could not be sent is back in the input', async () => {
  const { model } = await setup({ answer: { start: () => Promise.resolve({ ok: false, error: { kind: 'offline', message: 'Chưa kết nối SEO-OPS.' } }) } });
  model.setText('một');
  const sending = model.send();
  model.setText('hai');
  await sending;
  assert.deepEqual([model.get().text, model.get().error, model.get().pending], ['một\nhai', 'Chưa kết nối SEO-OPS.', null]);
});

test('unfinished work is on screen again after a restart, finished work only in the list; another connection starts empty', async () => {
  const a = await setup({ runs: [run({ state: 'interrupted' })] });
  assert.equal(a.model.current().state, 'interrupted');
  const b = await setup({ runs: [run({ state: 'completed' })] });
  assert.equal(b.model.current(), null);
  assert.equal(b.model.threads().length, 1);
  b.model.setText('còn đây');
  b.model.openThread('thr_1');
  await b.model.init('conn_1');
  assert.equal(b.model.current().run_id, 'run_1', 'the same connection again keeps the conversation');
  const { createCommand } = await load('command/commandModel.mjs');
  let list = [run({ state: 'completed' })];
  const m = createCommand({ unwrap, snapshot: () => ({}), agentRun: { tools: async () => ({ ok: true, data: { enabled: true, tools: [] } }), list: async () => ({ ok: true, data: list }) } });
  await m.init(null);
  assert.equal(m.threads().length, 0, 'nothing is read before there is a connection');
  await m.init('conn_1');
  assert.equal(m.threads().length, 1);
  list = [];
  await m.init('conn_2');
  assert.equal(m.threads().length, 0);
});

// ---- Confirmation

test('confirming sends exactly the hash on the card; changed content has to be read again first', async () => {
  const { model, emit, of } = await setup();
  emit(waiting('hash_a'));
  assert.equal(model.cannotConfirm('run_1', 's1', 'hash_a'), '');
  emit(waiting('hash_b', { row_version: 2 }));
  assert.match(model.cannotConfirm('run_1', 's1', 'hash_a'), /vừa thay đổi/);
  assert.match(model.cannotConfirm('run_1', 's1', 'hash_b'), /vừa thay đổi/, 'new content has not been read yet');
  assert.equal(model.confirm('run_1', 's1', 'hash_b'), null);
  assert.equal(of('confirm').length, 0);
  model.review('run_1', 's1');
  await model.confirm('run_1', 's1', 'hash_b');
  assert.deepEqual(of('confirm'), [['confirm', 'run_1', 's1', 'hash_b']]);
});

test('a card is dead once its step moved on, a newer order exists, or its preview is incomplete', async () => {
  const { model, emit, of } = await setup();
  emit(waiting('hash_a'));
  emit(run({ run_id: 'run_2', depth: 1, state: 'completed', created_at: '2026-12-31T03:00:00Z' }));
  assert.match(model.cannotConfirm('run_1', 's1', 'hash_a'), /lệnh mới/);
  const b = await setup();
  b.emit(waiting('hash_a', { state: 'interrupted', row_version: 2 }));
  assert.match(b.model.cannotConfirm('run_1', 's1', 'hash_a'), /không còn chờ/);
  const c = await setup();
  const bad = waiting('hash_a');
  bad.steps[0].confirm = { title: 'Giao bài', lines: [] };
  c.emit(bad);
  assert.match(c.model.cannotConfirm('run_1', 's1', null), /thiếu thông tin/);
  for (const x of [model, b.model, c.model]) await x.confirm('run_1', 's1', 'hash_a');
  assert.equal([...of('confirm'), ...b.of('confirm'), ...c.of('confirm')].length, 0);
});

test('pressing twice confirms once', async () => {
  let done;
  const s = await setup({ answer: { confirm: () => new Promise((r) => { done = () => r({ ok: true, data: waiting('hash_a', { state: 'running', row_version: 2 }) }); }) } });
  s.emit(waiting('hash_a'));
  const first = s.model.confirm('run_1', 's1', 'hash_a');
  await s.model.confirm('run_1', 's1', 'hash_a');
  done();
  await first;
  assert.equal(s.of('confirm').length, 1);
});

// ---- Speech

test('speech only fills the input: unfinished words stay apart, nothing is sent or confirmed', async () => {
  const { model, emit, calls } = await setup();
  emit(waiting('hash_a'));
  model.openThread('thr_1');
  const before = calls.length;
  model.setText('Lập thử');
  model.submitTranscript({ text: 'đồng ý', final: false });
  assert.deepEqual([model.get().text, model.get().partial], ['Lập thử', 'đồng ý']);
  assert.match(model.cannotSend(), /Đang nghe/);
  model.submitTranscript({ text: 'đồng ý xác nhận ba mươi bài', final: true, source: 'voice', confidence: 0.7, words: [{ text: 'ba mươi', confidence: 0.4 }, { text: 'bài', confidence: 0.9 }] });
  await tick();
  assert.deepEqual([model.get().text, model.get().partial, model.get().voice.unsure], ['Lập thử đồng ý xác nhận ba mươi bài', '', ['ba mươi']]);
  assert.equal(calls.length, before, 'no call of any kind');
  await model.send();
  assert.equal(calls.at(-1)[0], 'reply');
  assert.equal(calls.at(-1)[2].input_mode, 'voice');
  assert.equal(calls.filter((c) => c[0] === 'confirm').length, 0);
});

// ---- Flag

test('off, missing or failing in the main process: the bar does not exist', async () => {
  const off = await setup({ enabled: false });
  assert.equal(off.model.get().enabled, false);
  assert.equal(off.of('list').length, 0);
  const failed = await setup({ answer: { tools: () => Promise.resolve({ ok: false, error: { message: 'x' } }) } });
  assert.equal(failed.model.get().enabled, false);
  const { createCommand } = await load('command/commandModel.mjs');
  const none = createCommand({ agentRun: undefined, unwrap, snapshot: () => ({}) });
  await none.init('conn_1');
  assert.deepEqual([none.get().ready, none.get().enabled], [true, false]);
});

// ---- Words

test('a refusal names the prohibition; codes and ids never reach the person', async () => {
  const t = await load('command/runText.mjs');
  const r = run({ constraints: ['no_assign'], steps: [{ id: 's1', tool: 'planning.assign', state: 'refused', error: { kind: 'run_constraint', message: 'run_constraint' } }] });
  assert.match(t.refusalText(r, r.steps[0], TOOLS), /bạn đã dặn: “Chưa giao cho ai”\./);
  assert.deepEqual(t.constraintChips({ constraints: ['simulate_only', 'no_such'] }), ['Chỉ lập thử, không ghi gì', 'Có một điều cấm app chưa hiểu']);
  assert.equal(t.problemText({ kind: 'timeout', message: 'timeout' }), 'Hết thời gian chờ.');
  assert.equal(t.problemText('weird_code'), 'Có lỗi khi làm bước này.');
  for (const s of contract.RUN_STATES) assert.ok(t.RUN_STATE[s], s);
  for (const s of contract.STEP_STATES) assert.ok(t.STEP_STATE[s], s);
  assert.equal(t.stepTitle(TOOLS, { tool: 'prepare.unknown' }), 'Một bước của lệnh');
  assert.deepEqual(t.ownLists({ run_id: 'run_2', lists: [{ list_id: 'run_1/s1', items: [{}] }, { list_id: 'run_2/s1', items: [{}] }] }).map((l) => l.list_id), ['run_2/s1']);
  assert.equal(t.scopeText(r), '2 website · tháng 02/2027 · 30 bài mỗi người');
});

test('the card is built from the Run: what, which websites, what will not happen, and whether it can be undone', async () => {
  const { confirmView } = await load('command/runText.mjs');
  const r = waiting('hash_a', { constraints: ['no_publish'] });
  assert.deepEqual(confirmView(r, r.steps[0], () => null), { hash: 'hash_a', title: 'Giao 30 bài cho An', lines: ['30 bài của tháng 02/2027'], count: null, sites: ['hai.test'], undo: 'Hủy được khi bài chưa viết.', not: ['Không gửi WordPress'] });
  r.steps[0].confirm.undo = null;
  assert.match(confirmView(r, r.steps[0], () => null).undo, /Coi như không hoàn tác được/);
});

test('unreadable is neither a number nor "missing"', async () => {
  const { resultTable } = await load('command/runText.mjs');
  const list = { list_id: 'l', items: [{ ordinal: 1, id: '11', label: 'mot.test', site_id: 11 }, { ordinal: 2, id: '12', label: 'hai.test', site_id: 12 }] };
  const t = resultTable(list, { sites: [{ site_id: 12, status: 'unreadable', target: 40, planned: 0, shortage: 40 }, { site_id: 11, status: 'short', target: 40, planned: 32, shortage: 8, reasons: ['Hết từ khóa dùng được'] }] }, () => null);
  assert.deepEqual(t.rows.map((r) => [r.ordinal, r.state[0], r.numbers.shortage]), [[1, 'Thiếu bài', 8], [2, 'Chưa đọc được', null]]);
  assert.match(t.rows[1].note, /không phải là thiếu dữ liệu/);
  assert.equal(t.unread, 1);
  assert.deepEqual(resultTable(list, null, () => null).numbers, []);
  const saved = resultTable(list, { step_id: 's1', data: { sites: [{ site_id: 11, state: 'incomplete', issues: [{ message: 'Chưa duyệt Chiến lược chủ đề' }, { message: 'x' }] }] } }, () => null);
  assert.deepEqual([saved.rows[0].state[0], saved.rows[0].note], ['Còn thiếu', 'Chưa duyệt Chiến lược chủ đề (và 1 điểm khác)'], 'the saved form of the main process');
  const ideas = resultTable({ kind: 'idea', items: [{ ordinal: 1, id: 'a', label: 'Balo Tết', site_id: 12 }] }, { sites: [{ site_id: 12, status: 'short' }] }, () => 'hai.test');
  assert.deepEqual([ideas.rows[0].site, ideas.rows[0].state], ['hai.test', null], 'the state of a website is not the state of its Idea');
});

test('a result that cannot be read is said as such and can be read again', async () => {
  let n = 0;
  const s = await setup({ answer: { result: () => { n += 1; return Promise.resolve(n === 1 ? { ok: false, error: { message: 'x' } } : { ok: true, data: { sites: [] } }); } } });
  await s.model.loadResult('run_1', 's1');
  assert.equal(s.model.get().results['run_1/s1'].status, 'unreadable');
  await s.model.loadResult('run_1', 's1');
  assert.equal(n, 1);
  await s.model.loadResult('run_1', 's1', true);
  assert.equal(s.model.get().results['run_1/s1'].status, 'ready');
});

// ---- Navigation

async function nav({ view = 'overview', siteId = 11, life = null, connected = true, waitMs = 60 } = {}) {
  const { createNavigator } = await load('command/navigation.mjs');
  const { createScreenStore } = await load('command/screenContext.mjs');
  const screen = createScreenStore();
  const log = [];
  const at = { view, siteId };
  screen.publish('app', { view });
  const show = (v) => { at.view = v; screen.publish('app', { view: v }); };
  const open = createNavigator({
    screen, waitMs, emit: (name, detail) => log.push(['emit', name, detail]),
    app: () => ({ ...at, siteIds: [11, 12], connected, title: (v) => ({ 'content-projects': 'Kế hoạch lẻ', prepare: 'Prepare', 'seo-audit': 'SEO Audit' }[v] || v), siteName: (i) => ({ 11: 'mot.test', 12: 'hai.test' }[i]), lifeOf: async (i) => (life ? life(i) : null), setView: (v) => { log.push(['view', v]); at.view = v; }, setSite: (i) => { log.push(['site', i]); at.siteId = i; } }),
  });
  return { open, screen, log, show, at };
}

test('the address is handed over only after its menu is on screen', async () => {
  const n = await nav();
  const going = n.open({ view: 'content-projects', tab: 'plans', screen: 'ideas', site_ids: [12], params: { q: 'balo' } });
  await tick();
  assert.deepEqual(n.log, [['view', 'content-projects']], 'nothing delivered to a screen that is not there');
  n.screen.publish('content-projects', { view: 'content-projects' });
  n.show('content-projects');
  assert.deepEqual(await going, { status: 'done', text: 'Đã mở Kế hoạch lẻ.' });
  assert.deepEqual(n.log[1], ['emit', 'content-projects:go', { tab: 'plans', screen: 'ideas', params: { q: 'balo', siteId: 12 }, highlight_ids: [] }]);
  const again = await n.open({ view: 'content-projects', tab: 'plans', screen: 'ideas' });
  assert.deepEqual([again.status, n.log.filter((x) => x[0] === 'view').length], ['done', 1], 'already open: delivered at once');
});

test('a screen that never opens, or a person who went elsewhere, gets no late jump', async () => {
  const n = await nav();
  assert.equal((await n.open({ view: 'planning', tab: 'items', params: { hold: 'decision' } })).status, 'timeout');
  const m = await nav({ waitMs: 5000 });
  const going = m.open({ view: 'planning', tab: 'items' });
  await tick();
  m.show('planning');
  m.show('settings');
  assert.equal((await going).status, 'timeout');
  m.screen.publish('planning', { view: 'planning' });
  assert.equal(m.log.filter((x) => x[0] === 'emit').length, 0);
});

test('locks are read for the website to open, and nothing moves when it is locked', async () => {
  const locked = { access: { 'seo-audit': false }, phase: 'strategy' };
  const n = await nav({ life: (i) => (i === 12 ? locked : null) });
  const r = await n.open({ view: 'seo-audit', site_ids: [12] });
  assert.equal(r.status, 'locked');
  assert.match(r.text, /SEO Audit đang khóa\. Website hai\.test chưa xác nhận Chiến lược chủ đề/);
  assert.deepEqual(n.log, []);
  assert.equal((await n.open({ view: 'seo-audit' })).status, 'done', 'the current website is open');
  assert.equal((await (await nav({ connected: false })).open({ view: 'planning' })).status, 'locked');
});

test('an unsaved edit is asked about first; a change of the selected website is told', async () => {
  const n = await nav({ view: 'planning' });
  n.screen.publish('planning:items', { view: 'planning', unsaved_edit: true });
  const r = await n.open({ view: 'seo-audit', site_ids: [12] });
  assert.equal(r.status, 'ask');
  assert.deepEqual(n.log, []);
  const ok = await n.open({ view: 'seo-audit', site_ids: [12] }, { discard: true });
  assert.equal(ok.text, 'Đã mở SEO Audit. Website đang chọn đổi từ mot.test sang hai.test.');
  assert.deepEqual(n.log, [['site', 12], ['view', 'seo-audit']]);
});

test('an unknown place is refused, not half opened; the addresses are the ones the screens know', async () => {
  const n = await nav();
  for (const t of [{ view: 'nowhere' }, { view: 'planning', tab: 'secret' }, { view: 'prepare', module: 'industry', params: { flash: 'x' } }, { view: 'seo-audit', site_ids: [99] }]) assert.equal((await n.open(t)).status, 'invalid', JSON.stringify(t));
  assert.deepEqual(n.log, []);
  const { INSIDE } = await load('command/navigation.mjs');
  const keys = (src, name) => [...new RegExp(`const ${name} = \\[([\\s\\S]*?)\\n?\\];`).exec(src)[1].matchAll(/(?:\[|id: )'([\w-]+)'/g)].map((m) => m[1]);
  assert.deepEqual(INSIDE.planning.parts, keys(read('planning/v2/PlanningShell.jsx'), 'TABS'));
  assert.deepEqual(INSIDE.prepare.parts, ['overview', ...keys(read('views/prepare/v2/PrepareShell.jsx'), 'MODULES')]);
  assert.deepEqual(INSIDE['content-projects'].parts, keys(read('views/ContentPlansView.jsx'), 'TABS'));
});

test('only an order given in this window opens a screen by itself, once', async () => {
  const target = { v: 1, view: 'planning', tab: 'items', params: {} };
  const done = (over) => run({ state: 'completed', row_version: 5, steps: [{ id: 's1', tool: 'ui.open', state: 'done', navigate: target }], ...over });
  const old = await setup({ runs: [done({ state: 'interrupted' })] });
  assert.equal(old.model.takeNavigation(), null, 'a Run of yesterday moves nothing');
  const s = await setup();
  s.model.setText('mở');
  await s.model.send();
  s.emit(done());
  assert.deepEqual(s.model.takeNavigation(), target);
  assert.equal(s.model.takeNavigation(), null);
  const read = await setup();
  read.model.setText('kiểm tra');
  await read.model.send();
  read.emit(done({ steps: [{ id: 's1', tool: 'prepare.audit', state: 'done', navigate: target }] }));
  assert.equal(read.model.takeNavigation(), null, 'a check only offers the place as a button');
});

// ---- With the real main-process side (fake SEO-OPS, scripted planner)

test('the real Agent Run service answers in the shapes the dock reads: open a screen, table, prohibition, confirmation', async (t) => {
  const os = require('node:os');
  const { z } = require('zod');
  const { registerAgentRunIpc } = require('../src/main/agent-run/ipc');
  const { createCommand, targetOf } = await load('command/commandModel.mjs');
  const { resultTable, ownLists, refusalText, confirmView } = await load('command/runText.mjs');
  const { readTarget } = await load('command/navigation.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmd-dock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'plan.json');
  fs.writeFileSync(script, JSON.stringify({ rules: [
    { when: 'mở', steps: [{ type: 'call', tool: 'ui.open', input: { view: 'content-projects', tab: 'plans', screen: 'ideas', site_ids: [12] } }] },
    { when: 'kiểm tra', steps: [{ type: 'call', tool: 'prepare.audit', input: {} }] },
    { when: 'giao', steps: [{ type: 'call', tool: 'test.assign', input: { site_ids: [12] } }] },
  ] }));
  const { BUSINESS_TOOLS } = require('../src/main/adapters/seo-ops/contracts');
  assert.ok(BUSINESS_TOOLS, 'the tools of the product are exported');
  let assigned = 0;
  let left = 30;
  const assign = {
    id: 'test.assign', title: 'Giao bài', description: 'Giao bài', input: z.object({ site_ids: z.array(z.number()) }).strict(), inputDoc: {}, scope: 'sites', risk: 'assign', effects: ['creates_task'], mode: 'sync', views: [],
    preview: async () => ({ title: `Giao ${left} bài cho An`, lines: [`${left} bài tháng 02/2027`], undo: 'Thu hồi được.', count: left, hash: String(left) }), handler: async () => { assigned += 1; return { summary: 'Đã giao.' }; },
  };
  const channels = {};
  const mem = new Map();
  const storeFactory = (...key) => { const k = key.join('/'); if (!mem.has(k)) mem.set(k, new Map()); const m = mem.get(k); return { ids: () => [...m.keys()], load: (id) => (m.has(id) ? structuredClone(m.get(id)) : null), save: (id, v) => { m.set(id, structuredClone(v)); } }; };
  let emit = () => {};
  const service = registerAgentRunIpc({
    handle: (name, fn) => { channels[name] = fn; }, storeFactory, tx: null, profileId: () => 'p1', emit: (e) => emit(structuredClone(e)), env: { DESKTOP_AGENT_COMMAND_DOCK: '1', DESKTOP_AGENT_RUN_MOCK_PLANNER: script },
    adapter: { id: 'seo-ops', businessTools: () => [...BUSINESS_TOOLS, assign], sites: () => [{ site_id: 11, domain: 'mot.test' }, { site_id: 12, domain: 'hai.test' }], workflow: async () => ({ status: 200, body: { sites: [{ site_id: 11, state: 'ready', layers: {}, issues: [] }] } }) },
  });
  const agentRun = Object.fromEntries(['tools', 'list', 'get', 'start', 'reply', 'confirm', 'cancel', 'resume', 'result'].map((n) => [n, async (...args) => {
    try { return { ok: true, data: structuredClone(await channels[`agentRun:${n}`](...structuredClone(args))) }; } catch (e) { return { ok: false, error: { kind: e.kind, message: e.message } }; }
  }]));
  const model = createCommand({ agentRun, unwrap, onEvent: (fn) => { emit = fn; return () => {}; }, snapshot: () => contract.screenContext({ view: 'planning', site_ids: [11, 12] }) });
  model.listen();
  await model.init('p1');
  assert.equal(model.get().enabled, true);
  const say = async (text) => { model.setText(text); const r = await model.send(); assert.ok(r, model.get().error); await service.settled(r.run_id); return model.current(); };

  const opened = await say('mở Kho Idea');
  assert.equal(opened.state, 'completed', JSON.stringify(opened.error || opened.steps));
  const target = model.takeNavigation();
  assert.deepEqual([target.view, target.screen, target.site_ids], ['content-projects', 'ideas', [12]]);
  assert.ok(readTarget(target, [11, 12]), 'the navigator accepts it');

  const audit = await say('kiểm tra Prepare');
  assert.equal(model.takeNavigation(), null);
  const step = audit.steps[0];
  await model.loadResult(audit.run_id, step.id);
  const saved = model.get().results[`${audit.run_id}/${step.id}`];
  assert.equal(saved.status, 'ready');
  const table = resultTable(ownLists(audit)[0], saved.data, () => null);
  assert.deepEqual(table.rows.map((r) => [r.ordinal, r.label, r.unreadable]), [[1, 'mot.test', false], [2, 'hai.test', true]], 'a website the answer left out is unreadable, not fine');

  const card = await say('giao bài cho An');
  assert.equal(card.state, 'waiting_approval');
  assert.equal(confirmView(card, card.steps[0], () => 'hai.test').title, 'Giao 30 bài cho An');
  const hash = card.steps[0].confirm.action_hash;
  left = 26;
  await model.confirm(card.run_id, 's1', hash);
  await service.settled(card.run_id);
  assert.equal(assigned, 0, 'the preview changed, so nothing ran');
  assert.match(model.cannotConfirm(card.run_id, 's1', model.current().steps[0].confirm.action_hash), /vừa thay đổi/);
  model.review(card.run_id, 's1');
  await model.confirm(card.run_id, 's1', model.current().steps[0].confirm.action_hash);
  await service.settled(card.run_id);
  assert.deepEqual([assigned, model.current().state, targetOf(model.current().steps[0])], [1, 'completed', null]);

  model.newThread();
  const refused = await say('giao bài cho An nhưng chưa giao cho ai');
  assert.equal(refused.steps[0].state, 'refused');
  assert.match(refusalText(refused, refused.steps[0], model.get().tools), /bạn đã dặn/);
  assert.equal(assigned, 1);
});

test('Prepare tells which websites, topics and keywords are on screen, numbered as shown', async () => {
  const sc = await load('command/screenContext.mjs'); const m = await load('command/screens.mjs');
  const snap = (id, v) => { const s = sc.createScreenStore(); s.publish('app', { view: 'prepare', site_ids: [11, 12] }); s.publish('prepare', { view: 'prepare', module: 'foundation' }); s.publish(id, v); return s.snapshot(); };
  const sites = snap('prepare:sites', m.siteTableScreen([{ siteId: 12, domain: 'hai.test' }, { site_id: 11, domain: 'mot.test' }]));
  assert.deepEqual(sites.visible_list.items.map((x) => [x.ordinal, x.site_id]), [[1, 12], [2, 11]]); assert.equal(sites.visible_list.kind, 'site');
  const t = { uid: '12/active/d9', siteId: 12, d: { id: 'd9', name: 'Balo' } };
  const topics = snap('prepare:topics', m.topicsScreen({ rows: [t], at: 20, total: 21, page: 2, sel: t }));
  assert.deepEqual([topics.open_item, topics.selected_site_id, topics.visible_list.items[0].ordinal], ['d9', 12, 21]);
  const keys = snap('prepare:keywords', m.keywordsScreen({ d: { total: 60, page: 2, per_page: 50, items: [{ site_id: 11, keyword_id: 4, phrase: 'balo' }] }, open: '11:4' }));
  assert.deepEqual([keys.open_item, keys.visible_list.items[0].id, keys.visible_list.items[0].ordinal], ['11:4', '11:4', 51]); assert.equal(m.keywordsScreen({ d: null }), null);
});

test('"ok" of a website is worded by what was read', async () => {
  const { resultTable } = await load('command/runText.mjs');
  const word = (x) => resultTable({ kind: 'site', items: [{ ordinal: 1, id: '1', label: 'a', site_id: 1 }] }, { sites: [{ site_id: 1, ...x }] }, () => 'a').rows[0].state[0];
  assert.deepEqual([{ status: 'ok', target: 3, planned: 3 }, { state: 'ok', selectable: 9, lack: null }, { state: 'ok', selectable: 0, lack: 'none_left' }, { state: 'ok', topics: [] }, { state: 'unreadable', selectable: null }].map(word), ['Đủ bài', 'Còn từ khóa', 'Hết từ khóa chọn được', 'Đã có', 'Chưa đọc được']);
});

// ---- What goes to the model

test('reading a message before it goes: off by default, remembered, and only the text that was read can be let go', async () => {
  const saved = [];
  const kept = { get: () => saved.at(-1) === true, set: (on) => saved.push(on) };
  const send = (state) => ({ n: 1, chars: 1200, state, hidden: { staff: 2, phone: 1, field: 4 }, dropped: [] });
  const w = run({ sends: [send('waiting')] });
  const { model, of, emit, ok } = await setup({ kept, answer: { start: () => ok(run()), sent: () => ok({ n: 1, text: 'NS-01 còn mấy bài?', context: null, dropped: [] }) } });
  const { waitingSend, needsPerson } = await load('command/commandModel.mjs');
  const { hiddenText, runState, sendsGone } = await load('command/runText.mjs');
  model.setText('lệnh một'); await model.send();
  assert.equal('review_send' in of('start')[0][1], false);
  model.setReview(true);
  model.setText('lệnh hai'); emit(run({ state: 'completed', row_version: 50 })); await model.send();
  assert.equal(of('reply')[0][2].review_send, true);
  assert.deepEqual(saved, [true]);

  emit({ ...w, run_id: 'run_9', row_version: 60 });
  assert.equal(waitingSend(w).n, 1); assert.equal(needsPerson(w), true); assert.equal(runState(w)[0], 'Chờ bạn cho gửi');
  assert.equal(model.allowSend('run_9', 1), null, 'not read yet');
  assert.equal(of('allowSend').length, 0);
  await model.loadSent('run_9', 1);
  assert.equal(model.allowSend('run_9', 2), null, 'another message than the one on screen');
  await model.allowSend('run_9', 1);
  assert.deepEqual(of('allowSend').map((c) => c.slice(1)), [['run_9', 1]]);

  assert.equal(hiddenText(send('sent')), 'Đã che 1 số điện thoại, 2 nhân sự; không gửi 4 trường dữ liệu');
  assert.equal(hiddenText({ hidden: {} }), 'Không có thông tin riêng cần che');
  assert.equal(sendsGone(run({ sends: [send('sent'), send('not_sent'), send('waiting')] })).length, 1);
  assert.equal(waitingSend({ ...w, state: 'cancelled' }), null);
});
