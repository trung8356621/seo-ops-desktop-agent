'use strict';
// AG-02 P7: sentences that follow one another. What they point to is read by code; two readings make a question.
const test = require('node:test');
const assert = require('node:assert/strict');
const { AgentRunService } = require('../src/main/agent-run/service');
const { runStores } = require('../src/main/agent-run/store');
const { jsonPlanner } = require('../src/main/agent-run/planner-json');
const { plannerRouter } = require('../src/main/agent-run/planner-router');
const { resolveItems } = require('../src/main/agent-run/resolve');
const { BUSINESS_TOOLS } = require('../src/main/adapters/seo-ops/contracts');
const V = require('../src/shared/voice-text');
const { agentRunWorld } = require('./fixtures/agent-run-world');
const { focusAfter, resolveSites } = require('../src/main/agent-run/resolve');
const { think } = require('./fixtures/agent-run-brain');

const CLAUDE = 'anthropic-claude-code';
/** The app over the synthetic SEO-OPS; `again()` = the app closed and opened on the same record. */
function app({ world = agentRunWorld(), now = '2027-01-01T03:00:00Z', memory = new Map(), brain = think } = {}) {
  const storeFactory = (...ns) => { const at = (k) => `${ns.join(':')}/${k}`; return { load: (k) => (memory.has(at(k)) ? JSON.parse(memory.get(at(k))) : null), save: (k, v) => memory.set(at(k), JSON.stringify(v)), ids: () => [...memory.keys()].filter((k) => k.startsWith(at(''))).map((k) => k.slice(at('').length)) }; };
  const asked = [];
  const runTask = async (req) => { asked.push(req); return { text: JSON.stringify(brain(req.prompt)), model: {}, metrics: {} }; };
  const of = (provider, label) => jsonPlanner({ provider, label, runTask, today: () => '2027-01-01' });
  const planner = plannerRouter({ planners: { [CLAUDE]: of(CLAUDE, 'Claude'), opencode: of('opencode', 'OpenCode') }, ai: true });
  const service = new AgentRunService({ tools: () => BUSINESS_TOOLS, planner, sites: () => world.sites, profileId: () => 'p1', stores: runStores({ product: 'seo-ops', storeFactory }), call: (w, a, m, d) => world.call(w, a, m, d), log: () => {}, now: () => new Date(now) });
  const say = async (text, { after = null, ...more } = {}) => { const r = after ? service.reply(after.run_id, { text, ...more }) : service.start({ text, provider: CLAUDE, ...more }); return service.settled(r.run_id); };
  return { service, world, say, asked, again: () => app({ world, now, memory, brain }) };
}
const siteScreen = (ids, more = {}) => ({ view: 'prepare', module: 'foundation', visible_list: { list_id: 'prepare:sites', kind: 'site', total: ids.length, page: 1, items: ids.map((id, i) => ({ ordinal: i + 1, id: String(id), label: `w${id}`, site_id: id })) }, ...more });
const topicScreen = (id, label, siteId) => ({ view: 'prepare', module: 'master-strategy', open_item: id, selected_site_id: siteId, visible_list: { list_id: 'prepare:topics', kind: 'topic', total: 2, page: 1, items: [{ ordinal: 1, id: 'd11', label: 'Balo quà tặng doanh nghiệp', site_id: 1 }, { ordinal: 2, id, label, site_id: siteId }] } });

test('A5: "website thứ ba" is the third of the last answer, also after the app was closed and opened', async () => {
  const a = app();
  const first = await a.say('Kiểm tra cả 6 website xem đã đủ điều kiện lập kế hoạch tháng 2 chưa');
  assert.equal(first.state, 'completed');
  const third = first.lists.at(-1).items[2];
  const b = a.again();
  const next = await b.say('Mở danh sách từ khóa chưa xác định của website thứ ba', { after: first });
  assert.deepEqual(next.steps.map((s) => [s.tool, s.state]), [['ui.open', 'done']]);
  assert.deepEqual([next.steps[0].navigate.view, next.steps[0].navigate.module, next.steps[0].navigate.screen, next.steps[0].navigate.params], ['prepare', 'foundation', 'lookup', { siteId: third.site_id, state: 'unknown' }]);
});

test('A5, C3: a table sorted differently on screen and in the last answer makes a question, not a guess', async () => {
  const a = app();
  const first = await a.say('Kiểm tra cả 6 website xem đã đủ điều kiện lập kế hoạch tháng 2 chưa');
  const before = a.world.calls.length;
  const next = await a.say('Mở danh sách từ khóa chưa xác định của website thứ ba', { after: first, screen_context: siteScreen([6, 5, 4, 3, 2, 1]) });
  assert.equal(next.state, 'waiting_input'); assert.match(next.question, /maytuivai\.test.*trong kết quả gần nhất.*maytuicanvas\.test.*trên màn hình/); assert.deepEqual([next.steps.length, a.world.calls.length], [0, before]);
  const same = await a.say('Mở danh sách từ khóa chưa xác định của website thứ ba', { after: first, screen_context: siteScreen([1, 2, 3, 4, 5, 6]) });
  assert.equal(same.steps[0].navigate.params.siteId, 3);
  const fresh = await a.say('Mở danh sách từ khóa chưa xác định của website thứ ba', { screen_context: siteScreen([6, 5, 4, 3, 2, 1]) });
  assert.equal(fresh.steps[0].navigate.params.siteId, 4, 'a new conversation counts the list on screen');
});

test('a month without a year: the next one to come, always said; the last one is asked about when it is nearer', async () => {
  const a = app();
  const run = await a.say('Kiểm tra cả 6 website xem đã đủ điều kiện lập kế hoạch tháng 2 chưa');
  assert.equal(run.scope.month, '2027-02'); assert.match(run.answer, /tháng 02\/2027/);
  const plan = await a.say('Lập thử tháng 2, mỗi người 30 bài, trừ số đã giao, khoan giao bài', { after: run });
  assert.deepEqual([plan.scope.month, plan.scope.month_note, plan.scope.params, plan.constraints], ['2027-02', null, { articles_per_writer: 30 }, ['simulate_only', 'no_assign']]);
  assert.deepEqual(plan.steps.map((s) => [s.tool, s.input, s.state]), [['planning.simulate', { month: '2027-02', articles_per_writer: 30 }, 'done']]);
  assert.match(plan.answer, /Chưa giao bài cho ai/); assert.match(plan.answer, /[Cc]hưa đọc được.*hopphat\.test/s);
  const doubt = await a.say('Lập thử tháng 12');
  assert.deepEqual([doubt.state, doubt.question, doubt.steps.length], ['waiting_input', 'Bạn muốn nói tháng 12/2026 hay tháng 12/2027?', 0]);
  assert.equal((await app({ now: '2027-11-15T03:00:00Z' }).say('Lập thử tháng 2')).scope.month, '2028-02');
  for (const [text, month] of [['Lập thử tháng sau', '2027-02'], ['Lập thử tháng này', '2027-01'], ['lap thu thang toi', '2027-02']]) assert.equal((await a.say(text)).scope.month, month, text);
});

test('"website vừa rồi" is the last website talked about on its own, whatever is on screen', async () => {
  const a = app();
  const one = await a.say('Phân tích từ khóa của maytuivai.test');
  const all = await a.say('Website nào đang thiếu từ khóa phù hợp? Tại sao thiếu?', { after: one });
  assert.equal(all.focus.site_id, null);
  const back = await a.say('Tiếp tục phân tích website vừa rồi', { after: all, screen_context: { view: 'prepare', selected_site_id: 5 } });
  assert.deepEqual([back.references.map((r) => r.site_id), back.steps[0].input], [[3], { site_ids: [3] }]);
  const none = await a.say('Tiếp tục phân tích website vừa rồi');
  assert.deepEqual([none.state, none.steps.length], ['waiting_input', 0]); assert.match(none.question, /cho biết tên website/);
});

test('"chủ đề này" is the topic open on screen; another one just talked about makes a question', async () => {
  const a = app();
  const text = 'Nếu đổi chủ đề này sang website khác thì những kế hoạch và bài viết nào bị ảnh hưởng?';
  const run = await a.say(text, { screen_context: topicScreen('d12', 'Balo laptop cho nhân viên', 1) });
  assert.deepEqual(run.references.map((r) => r.item), [{ kind: 'topic', id: 'd12' }]);
  assert.deepEqual([run.steps[0].tool, run.steps[0].input], ['strategy.move.impact', { site_id: 1, topic_id: 'd12' }]); assert.match(run.answer, /kế hoạch/); assert.match(run.answer, /bài đã giao/);
  const same = await a.say('Còn chủ đề đó thì sao', { after: run, screen_context: topicScreen('d12', 'Balo laptop cho nhân viên', 1) });
  assert.equal(same.references[0].source, 'both');
  const other = await a.say(text, { after: run, screen_context: topicScreen('d31', 'Túi vải không dệt in logo', 3) });
  assert.equal(other.state, 'waiting_input'); assert.match(other.question, /Balo laptop cho nhân viên.*Túi vải không dệt in logo/);
  const nothing = await a.say(text);
  assert.deepEqual([nothing.state, nothing.question], ['waiting_input', 'Bạn muốn nói chủ đề nào?']);
});

test('rows of a list by their number, typed with or without accents', () => {
  const lists = [{ kind: 'idea', items: [{ ordinal: 1, id: 'i1', label: 'A', site_id: 1 }, { ordinal: 2, id: 'i2', label: 'B', site_id: 1 }] }, { kind: 'task', items: [{ ordinal: 5, id: 'task:9', label: 'Bài E', site_id: 2 }] }];
  const at = (text, screen = null, focus = null) => resolveItems({ text, lists, screen, focus });
  assert.deepEqual(at('xem Idea thứ hai').references[0].item, { kind: 'idea', id: 'i2' });
  assert.deepEqual(at('xem bài thứ 5').references[0].item, { kind: 'task', id: 'task:9' });
  assert.deepEqual(at('xem bai thu 5').references[0].item, { kind: 'task', id: 'task:9' });
  assert.match(at('xem bài thứ 7').question, /không có dòng thứ 7/); assert.match(at('xem chủ đề thứ 2').question, /Chưa có danh sách chủ đề/);
  assert.deepEqual(at('mỗi người 30 bài, website thứ hai').references, []);
  const shown = { open_item: null, selected_ids: [], visible_list: { kind: 'article', items: [{ ordinal: 5, id: '2:77', label: 'bài e', site_id: 2 }] } };
  assert.equal(at('xem bài thứ 5', shown).references[0].source, 'both', 'the same article under two ids is one article');
  shown.visible_list.items[0].label = 'Bài khác';
  assert.match(at('xem bài thứ 5', shown).question, /"Bài E".*"Bài khác"/);
});

test('a stop: said with a prohibition, kept for the conversation; what is done and not done is told', async () => {
  for (const t of ['Dừng lại', 'dừng lại, chưa thực hiện gì thêm', 'Dừng, khoan giao bài', 'thôi dừng lại đừng làm gì nữa', 'dung lai, chua thuc hien gi them']) assert.equal(V.isStop(t), true, t);
  for (const t of ['dừng lại rồi mở Kho Idea', 'không dừng', 'dừng lại, lập thử tháng 2', 'bài nào đang dừng', 'dừng lại, chưa giao bài thứ 5 cho An mà giao cho Bình']) assert.equal(V.isStop(t), false, t);
  const world = agentRunWorld(); const a = app({ world });
  let open; world.state.hold = new Promise((r) => { open = r; }); world.state.holdOnly = 'planning/prepare-audit';
  const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok()); };
  const run = a.service.start({ text: 'Kiểm tra cả 6 website xem đã đủ điều kiện lập kế hoạch tháng 2 chưa', provider: CLAUDE });
  await until(() => a.service.get(run.run_id).steps.some((s) => s.tool === 'prepare.audit' && s.state === 'running'));
  a.service.reply(run.run_id, { text: 'Dừng lại, chưa thực hiện gì thêm.' });
  const off = await a.service.settled(run.run_id); open(); world.state.hold = null;
  assert.deepEqual([off.state, off.steps.map((s) => s.state), off.constraints], ['cancelled', ['done', 'cancelled'], ['simulate_only']]);
  assert.match(off.answer, /^Đã dừng\. Đã xong: .+\. Chưa làm: .+\. Chưa ghi gì vào SEO-OPS\.$/);
  const calls = world.calls.length; await new Promise((r) => setTimeout(r, 20)); assert.equal(world.calls.length, calls, 'nothing goes on after the stop');
  assert.deepEqual((await a.say('Website nào đang thiếu từ khóa phù hợp?', { after: off })).constraints, ['simulate_only']);
  assert.equal((await a.say('Dừng lại, chưa thực hiện gì thêm.')).answer, 'Không có việc nào đang chạy.');
});

test('the provider is chosen for each sentence; the conversation goes on with it', async () => {
  const a = app();
  const one = await a.say('Website nào đang thiếu từ khóa phù hợp?');
  const two = await a.say('Phân tích từ khóa của website thứ hai', { after: one, provider: 'opencode' });
  const three = await a.say('Tiếp tục phân tích website vừa rồi', { after: two });
  assert.deepEqual([one, two, three].map((r) => [r.engine.provider, r.thread_id === one.thread_id]), [[CLAUDE, true], ['opencode', true], ['opencode', true]]);
  assert.match(a.asked.at(-1).prompt, /<luot_truoc>[\s\S]*thiếu từ khóa phù hợp/, 'the other provider is told the earlier turns');
  assert.equal(a.asked.every((q) => q.siteId === null), true);
});

test('C4: a website whose Prepare is not finished is checked like the others', async () => {
  const a = app();
  const run = await a.say('balohocsinh.test đã đủ điều kiện lập kế hoạch tháng 2 chưa');
  assert.equal(run.state, 'completed'); assert.match(run.answer, /balohocsinh\.test/); assert.equal(run.steps.every((s) => s.state === 'done'), true);
  const audit = a.service.result(run.run_id, 's2').data.sites.find((s) => s.site_id === 5);
  assert.equal(audit.state, 'incomplete');
});

test('A8: "chạy lại website thứ ba" reads that website only, with the number it had in the whole cluster', async () => {
  const a = app();
  const first = await a.say('Lập thử tháng 2 năm 2027, mỗi người 30 bài, trừ số đã giao, khoan giao bài');
  const before = a.service.result(first.run_id, 's1').data.sites[2]; const calls = a.world.calls.length;
  const again = await a.say('Chạy lại website thứ ba', { after: first });
  const sent = a.world.calls.slice(calls);
  assert.deepEqual(sent.map((c) => [c.action, c.input.site_ids, c.input.share_scope, c.input.articles_per_writer]), [['planning/plan-simulate', [3], 'cluster', 30]]);
  const row = a.service.result(again.run_id, 's1').data.sites[0];
  assert.deepEqual([row.site_id, row.target], [3, before.target]); assert.deepEqual(again.constraints, first.constraints);
});

test('a title that sounds like a website is not a website', () => {
  const sites = [['congtybalo.com', 1], ['baloquatang.net', 2], ['maytuicanvas.com', 3], ['mayhopphat.com', 4]].map(([domain, site_id]) => ({ domain, site_id }));
  const read = (text) => { const r = resolveSites({ text, sites }); return r.question ? '?' : r.references.map((x) => x.site_id).join(); };
  assert.deepEqual(['Đăng bài Balo quà tặng cuối năm lên WordPress đi', 'Chủ đề "Balo quà tặng" của congtybalo chuyển sang maytuicanvas thì sao?', 'dang bai balo qua tang cuoi nam', 'loại từ khóa "balo quà tặng cao cấp" ở congtybalo', 'tìm từ khóa balo laptop', 'từ khóa túi canvas của baloquatang'].map(read), ['', '1,3', '', '1', '', '2']);
  assert.deepEqual(['Kiểm tra balo quà tặng', 'từ khóa của baloquatang.net', 'xem bài baloquatang', 'mở từ khóa may hợp phát', 'mở từ khóa hợp phát', 'kiểm tra hợp phát'].map(read), ['2', '2', '2', '4', '?', '?'], 'a website said as one is still found or asked about');
});

test('"mỗi website 2 Idea" counts Ideas, it is not the second website', () => {
  const sites = [{ site_id: 1, domain: 'congtybalo.test' }, { site_id: 3, domain: 'maytuivai.test' }];
  const read = (text, lists = []) => { const r = resolveSites({ text, sites, lists }); return r.question || r.references.map((x) => `${x.by}:${x.site_id}`).join(); };
  for (const t of ['mỗi website 2 Idea', 'moi website 2 idea', 'từng web hai bài', 'cả 2 website ba Idea']) {
    assert.equal(read(`Đề xuất cho congtybalo.test và maytuivai.test, ${t}`), 'name:1,name:3', t);
    assert.equal(read(`Đề xuất ${t}`), '', t);
  }
  const list = [{ kind: 'sites', items: [{ ordinal: 1, site_id: 3 }, { ordinal: 2, site_id: 1 }] }];
  assert.deepEqual(['Đề xuất cho website 2', 'Lập thử tháng 2 website 2', 'các website 1, mở website 2'].map((t) => read(t, list).includes('ordinal:1')), [true, true, true]);
});

test('"website thứ ba" after one website was read on its own counts in the last list of several', () => {
  const sites = [{ domain: 'a.test', site_id: 1 }, { domain: 'b.test', site_id: 2 }, { domain: 'c.test', site_id: 3 }];
  const list = (...ids) => ({ kind: 'site', items: ids.map((id, i) => ({ ordinal: i + 1, id: String(id), site_id: id })) });
  const read = (text, lists) => { const r = resolveSites({ text, sites, lists }); return r.question ? '?' : r.references.map((x) => x.site_id).join(); };
  assert.deepEqual([read('coi lai web thu 3 di', [list(3, 1, 2), list(1)]), read('website thứ ba', [list(1, 2, 3), list(2, 1)]), read('website thứ nhất', [list(2)])], ['2', '?', '2'], 'a shorter list of several is not stepped over');
});

test('"website đó" is the website of the last answer, not the one an earlier step read', () => {
  const sites = [{ domain: 'a.test', site_id: 1 }, { domain: 'b.test', site_id: 2 }, { domain: 'c.test', site_id: 3 }];
  const focus = { site_id: 3, last_site_id: 3, item: null, from_step: 's1' };
  const after = (answer, references = []) => focusAfter({ focus, answer, references, scope: { sites } });
  const read = (text, f, screen) => { const r = resolveSites({ text, sites, focus: f, screen }); return r.question ? '?' : r.among ? r.among : r.references.map((x) => x.site_id).join(); };
  assert.equal(read('Thử lại website đó', after('Thiếu 9 bài, ở **b.test**.')), '2');
  assert.deepEqual(read('Thử lại website đó', after('Thiếu 9 bài, ở b.test. Riêng a.test chưa đọc được.'), { selected_site_id: 3 }), [1, 2], 'left to the reader of the answer, never the old website or the one on screen');
  assert.equal(read('Thử lại website đó', after('b.test thiếu, c.test đủ.')), '3');
  assert.equal(read('Thử lại website đó', after('Cả nhóm còn 50 bài.')), '3');
  assert.equal(read('Thử lại website đó', after('Giống a.test.', [{ site_id: 3 }])), '3', 'the person said it by name');
  assert.equal(read('Thử lại website đó', after('xa.test thiếu.')), '3', 'a.test is not said in xa.test');
  assert.equal(read('Mở website này', after('a.test và b.test thiếu.'), { selected_site_id: 1 }), '1');
  assert.equal(read('Kiểm tra c.test', after('a.test và b.test thiếu.')), '3');
});

test('goods are not half-said websites, and a question for a website does not name one', () => {
  const sites = ['congtybalo.test', 'baloquatang.test', 'maybalotuixach.test', 'maytuicanvas.test', 'xuongmaytuikhongdet.test', 'mayhopphat.test'].map((domain, i) => ({ site_id: i + 1, domain }));
  const read = (text) => { const r = resolveSites({ text, sites }); return r.question ? '?' : r.references.map((x) => x.site_id).join(); };
  for (const text of ['Khách muốn đặt balo, có Idea nào hợp không?', 'Tháng 2 nên viết về balo hay túi canvas?', 'Nhu cầu túi vải không dệt thế nào', 'Viết về balo quà tặng thì nên đưa cho website nào?']) assert.equal(read(text), '', text);
  for (const text of ['website balo còn thiếu gì', 'mở Prepare của canvas', 'hợp phát còn thiếu gì']) assert.equal(read(text), '?', text);
  assert.deepEqual(['balo quà tặng thiếu từ khóa không', 'baloquatang với website nào thiếu từ khóa', 'website may hợp phát thế nào'].map(read), ['2', '2', '6']);
});

test('a linked business profile without one confirmed fact is never reported as confirmed data', async () => {
  const tool = require('../src/main/adapters/seo-ops/contracts').BUSINESS_TOOLS.find((x) => x.id === 'prepare.audit');
  const site = (site_id, status, code) => ({ site_id, domain: `w${site_id}.test`, state: 'ready', layers: { business_facts: { status, ref: `bf:${site_id}` } }, issues: code ? [{ layer: 'business_facts', code, severity: 'warning', message: 'x' }] : [] });
  const sites = [site(1, 'ok', 'facts_none_confirmed'), site(2, 'ok', 'facts_pending_unknown'), site(3, 'ok', 'facts_pending'), site(4, 'missing', 'facts_not_set'), site(5, 'ok')];
  const r = await tool.handler({}, { siteIds: [1, 2, 3, 4, 5], run: { scope: { sites } }, call: async () => ({ sites }) });
  assert.deepEqual(r.data.sites.map((s) => s.layers.business_facts.status), ['none_confirmed', 'unreadable', 'ok', 'missing', 'ok']);
});
