'use strict';
// Assisted business facts, what a person does with the proposals and the record that follows. Pure part, no window.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/views/prepare/v2/factsAssistModel.mjs')).href);

const KINDS = [['experience', 'Kinh nghiệm'], ['workforce', 'Nhân sự'], ['moq', 'Số lượng đặt tối thiểu'], ['warranty', 'Bảo hành'], ['shipping', 'Giao hàng'], ['address', 'Địa chỉ'], ['commitment', 'Cam kết được dùng']].map(([key, label]) => ({ key, label }));
const opt = (value, more = {}) => ({ key: value, value, writings: [value], refs: ['e1'], site_ids: [1], places: 1, aside: null, ...more });
const item = (kind, condition, options, more = {}) => ({ id: `${kind}|${condition}|${kind === 'address' ? options[0].key : ''}`, kind, condition, conditionFound: true, note: '', near: [], site_ids: [], state: options.length > 1 ? 'choose' : 'confirm', options, ...more });
const P = { siteIds: [1, 2], decided: {}, dropped: [], unread: [], items: [
  item('experience', '', [opt('hơn 10 năm'), opt('hơn 20 năm'), opt('12 năm', { aside: 'số năm của một người' })]),
  item('moq', '', [opt('100 chiếc'), opt('300 sản phẩm'), opt('1000 chiếc', { aside: 'mốc ưu đãi' })]),
  item('moq', 'túi canvas (E12)', [opt('200 chiếc')]),
  item('warranty', '', [opt('12 tháng'), opt('trọn đời')]),
  item('warranty', 'đường may', [opt('6 tháng'), opt('12 tháng')]),
  item('shipping', '', [opt('Giao hàng toàn quốc'), opt('Miễn phí nội thành')]),
  item('address', '', [opt('46 Đường Số 3')], { near: ['46/1 Đường Số 3'] }),
  item('address', '', [opt('46/1 Đường Số 3')], { near: ['46 Đường Số 3'] }),
  item('address', 'khi nêu địa chỉ đăng ký kinh doanh', [opt('Số 46, Đường Số 3')]),
  item('commitment', '', [opt('Hoàn tiền 100%')]),
] };
const fact = (id, kind, value, more = {}) => ({ id, kind, value, condition: '', site_ids: [], mode: 'default', status: 'confirmed', ...more });
const B = { key: 'k', version: 2, name: 'X', site_ids: [1, 2], facts: [
  fact('f_1', 'experience', 'hơn 10 năm', { mode: 'locked' }), fact('f_2', 'workforce', 'hơn 50 thợ'), fact('f_3', 'commitment', 'Hoàn tiền nếu giao trễ'),
  fact('f_4', 'moq', '100 chiếc', { site_ids: [2] }), fact('f_5', 'shipping', 'Giao hàng toàn quốc; Hỗ trợ phí đi tỉnh'), fact('f_6', 'warranty', '3 tháng', { status: 'pending', condition: 'túi giấy' })] };
const brief = (facts) => facts.map((f) => [f.kind, f.value, f.condition, f.site_ids.join(), f.status].join('|'));
const group = (m, kind, business = null) => m.groupsOf(P, business).find((g) => g.kind === kind);

test('one row per group, nothing chosen; staff and promises are not among them; no entry numbers', async () => {
  const m = await load();
  const groups = m.groupsOf(P, null);
  assert.deepEqual(groups.map((g) => g.kind), ['experience', 'moq', 'sample_time', 'production_time', 'warranty', 'shipping', 'design_support', 'address']);
  assert.deepEqual(groups.map((g) => g.count), [2, 3, 0, 0, 3, 2, 0, 3]);
  assert.deepEqual([...new Set(groups.map((g) => m.statusOf(g, m.stateOf(g.kind, null), { business: null })[1]))], ['Chưa chọn', 'Chưa tìm thấy']);
  assert.deepEqual(groups.flatMap((g) => m.linesOf(g, m.stateOf(g.kind, null))).filter((l) => l.on), []);
  assert.equal(group(m, 'moq').cases[0].condition, 'túi canvas');
  assert.equal(group(m, 'warranty').cases[0].value, '', 'a contradiction inside a case is not filled in');
  assert.equal(m.waitingGroups(P, null), 5);
});

test('one value, several offers, addresses with a role, special cases: exactly these become facts', async () => {
  const m = await load();
  const none = (k) => m.stateOf(k, null);
  const lines = (k) => m.linesOf(group(m, k), none(k));
  const ship = lines('shipping');
  let shipping = m.putLine(none('shipping'), ship[0], { on: true });
  shipping = m.putLine(shipping, ship[1], { on: true });
  const adr = lines('address');
  let address = m.putLine(none('address'), adr[0], { on: true, role: 'xưởng sản xuất' });
  address = m.putLine(address, adr[1], { on: true, role: 'văn phòng', some: true, site_ids: [2] });
  address = m.putLine(address, adr[2], { on: true });
  const states = {
    experience: m.setValue(none('experience'), 'hơn 20 năm'), moq: m.putLine(m.setMode(none('moq'), 'none', 'level'), lines('moq')[0], { on: true }),
    warranty: m.setMode(none('warranty'), 'silent', 'level'), shipping, address,
  };
  assert.equal(m.problem(states, KINDS, 'X'), null);
  const body = m.saveBody({ business: null, states, name: 'Xưởng', siteIds: [1, 2] });
  assert.deepEqual(brief(body.facts), [
    'experience|hơn 20 năm|||confirmed',
    'forbidden|một mức chung về số lượng đặt tối thiểu cho mọi sản phẩm (tùy sản phẩm và đơn hàng)|||confirmed', 'moq|200 chiếc|túi canvas||confirmed',
    'forbidden|thời hạn bảo hành (chủ doanh nghiệp chọn không đề cập)|||confirmed',
    'shipping|Giao hàng toàn quốc; Miễn phí nội thành|||confirmed',
    'address|46 Đường Số 3|khi nêu địa chỉ xưởng sản xuất||confirmed', 'address|46/1 Đường Số 3|khi nêu địa chỉ văn phòng|2|confirmed', 'address|Số 46, Đường Số 3|khi nêu địa chỉ đăng ký kinh doanh||confirmed',
  ]);
  const v = m.previewOf(body, null);
  assert.deepEqual([v.use.length, v.silent, v.none, v.never.length, v.open, v.changed], [6, ['warranty'], ['moq'], 0, ['sample_time', 'production_time', 'design_support'], true]);
  // Read back from the record: the same decisions, nothing left to ask in these groups.
  const saved = { key: 'k', version: 1, name: 'Xưởng', site_ids: [1, 2], facts: body.facts.map((f, i) => ({ ...f, id: `f_${i}00` })) };
  assert.deepEqual(['experience', 'moq', 'warranty'].map((k) => m.stateOf(k, saved).mode), ['value', 'none', 'silent']);
  assert.deepEqual(Object.keys(states).map((k) => JSON.stringify(m.factsOf(k, m.stateOf(k, saved))) === JSON.stringify(m.factsOf(k, states[k]))), [true, true, true, true, true]);
  assert.deepEqual(m.linesOf(group(m, 'shipping', saved), m.stateOf('shipping', saved)).map((l) => [l.value, l.on, !!l.extra]), [['Giao hàng toàn quốc', true, false], ['Miễn phí nội thành', true, false]]);
  assert.equal(m.previewOf(m.saveBody({ business: saved, states: { shipping: m.stateOf('shipping', saved) }, name: 'Xưởng', siteIds: [1, 2] }), saved).changed, false);
});

test('an existing record: untouched groups, staff, promises and waiting lines stay; a changed one keeps its id', async () => {
  const m = await load();
  const states = { experience: m.setValue(m.stateOf('experience', B), 'hơn 20 năm'), warranty: m.setValue(m.stateOf('warranty', B), '12 tháng') };
  const body = m.saveBody({ business: B, states, name: 'X', siteIds: [1, 2] });
  assert.deepEqual(brief(body.facts), ['experience|hơn 20 năm|||confirmed', 'workforce|hơn 50 thợ|||confirmed', 'commitment|Hoàn tiền nếu giao trễ|||confirmed', 'moq|100 chiếc||2|confirmed', 'shipping|Giao hàng toàn quốc; Hỗ trợ phí đi tỉnh|||confirmed', 'warranty|12 tháng|||confirmed', 'warranty|3 tháng|túi giấy||pending']);
  assert.deepEqual([body.facts[0].id, body.facts[0].mode], ['f_1', 'locked']);
  const silent = m.saveBody({ business: B, states: { experience: m.setMode(m.stateOf('experience', B), 'silent', 'one') }, name: 'X', siteIds: [1, 2] });
  assert.equal(silent.facts.some((f) => f.kind === 'experience'), false);
  assert.equal(m.statusOf(group(m, 'experience', B), m.stateOf('experience', B), { business: B })[1], 'Có giá trị mới');
});

test('left out is a decision, not chosen is none; what cannot be confirmed is said', async () => {
  const m = await load();
  const g = group(m, 'moq');
  const st = m.stateOf('moq', null);
  assert.deepEqual([m.decided('moq', st), m.decided('moq', m.setMode(st, 'silent', 'level'))], [false, true]);
  const half = m.putLine(st, g.cases[0], { on: true });
  assert.equal(m.statusOf(g, half, { touched: true, business: null })[1], 'Chưa chọn mức chung');
  const says = (s, kind = 'moq') => (m.problem({ [kind]: s }, KINDS, 'X') || {}).text;
  assert.equal(says(half), undefined, 'a case alone can be confirmed');
  assert.match(says(m.setValue(st, 'ít', true)), /số và đơn vị/);
  assert.match(says(m.setValue(st, '', true)), /nhập giá trị/);
  assert.match(says(m.putLine(st, g.cases[0], { on: true, condition: '' })), /điều kiện hoặc website/);
  assert.match(says(m.putLine(m.newLine(half), { ...g.cases[0], id: 'new:1' }, { on: true, value: '50 cái' })), /hai giá trị/);
  assert.match(says(m.putLine(m.stateOf('address', null), group(m, 'address').cases[0], { on: true, some: true }), 'address'), /ít nhất một website/);
  assert.match(m.problem({ moq: half }, KINDS, ' ').text, /tên doanh nghiệp/);
  const back = m.putLine(m.setMode(half, 'silent', 'level'), g.cases[0], { on: true });
  assert.equal(back.mode, '', 'choosing a value takes back “leave it out”');
  assert.deepEqual(m.handled(P, { moq: half }).length, 2);
});

test('websites: only two kinds of match tick a website; a bound one stays with its business', async () => {
  const m = await load();
  const web = { sites: [1, 2, 3, 4].map((id) => ({ site_id: id, domain: `s${id}` })), groups: [{ sites: [
    { site_id: 1, strong: true, reasons: [{ type: 'email', value: 'a' }, { type: 'phone', value: '1' }] },
    { site_id: 2, strong: true, reasons: [{ type: 'email', value: 'a' }, { type: 'phone', value: '1' }] },
    { site_id: 3, strong: false, reasons: [{ type: 'name', value: 'x' }] }] }] };
  assert.deepEqual(m.websiteChoices(web).suggested, [1, 2]);
  assert.deepEqual(m.websiteChoices(web, { 1: 'Y' }).suggested, [2]);
  assert.equal(m.websiteChoices(web).rows.find((r) => r.site_id === 4).why, '');
});

test('the run survives leaving the screen; a stop is no error', async () => {
  const m = await load();
  let end;
  let hear;
  const api = { onEvent: (f) => { hear = f; }, industry: { analyzeFacts: () => new Promise((ok, no) => { end = { ok, no }; }), cancelFactsAnalysis: async () => { end.no(new Error('stopped')); } } };
  const run = m.createFactsRun({ api, unwrap: (p) => p });
  const go = run.start({ slot: '' });
  hear({ type: 'facts.progress', message: 'Đang đọc' });
  assert.equal(run.current().text, 'Đang đọc');
  assert.equal(await run.start({ slot: 'k' }), null, 'one at a time');
  await run.cancel();
  assert.equal(await go, null);
  assert.equal(run.current().status, 'cancelled');
  const bad = run.start({ slot: '' });
  end.no(new Error('hỏng'));
  await bad;
  assert.deepEqual([run.current().status, run.current().error], ['error', 'hỏng']);
});
