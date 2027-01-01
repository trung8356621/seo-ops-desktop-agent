'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Shield, guarded, withoutPrivate } = require('../src/main/agent-run/privacy');
const { SENDS } = require('../src/main/agent-run/privacy-fields');
const { CORE_TOOLS } = require('../src/main/agent-run/core-tools');
const { BUSINESS_TOOLS } = require('../src/main/adapters/seo-ops/contracts');

const ROSTER = ['Nguyễn Thị Lan', 'Trần Văn Bình', 'Lê Hoàng Ngọc Anh', 'Phạm Ngọc Anh', 'An', 'huyen.nguyen'];
const shield = (o = {}) => new Shield({ roster: ROSTER, sites: [1, 2], ...o });

test('contacts and secrets leave no trace, whatever field they stand in', () => {
  const gone = {
    'Gọi 0912 345 678 để nhận mẫu': '345', 'hotline 0912.345.678': '345', 'zalo +84 912 345 678': '912', 'điện thoại (028) 3812 3456': '3812', 'Gọi 19006750 ngay': '6750',
    'mail lan.nt@congtybalo.com nhé': 'lan.nt', 'lan (at) congtybalo (dot) com': 'congtybalo', 'email: lan@cty.vn.': 'cty',
    'mật khẩu wordpress là Balo@2027!': 'Balo@2027', 'password: "abc def"': 'abc def', 'pass: hunter2': 'hunter2', 'mã OTP là 482913': '482913', 'api key = abcdEFGH1234': 'abcdEFGH',
    'dùng sk-ant-api03-AbCdEf0123456789': 'AbCdEf', 'Authorization: Bearer abcdef123456.zz': 'abcdef123456', 'https://admin:s3cret@site.vn/wp': 's3cret', 'https://x.vn/a?token=abc123&b=1': 'abc123', 'ghp_abcdefghijklmnop1234': 'ghp_abc',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-DEF': 'eyJ', 'khóa kQ9xT2mBv7RpL4nZc8WyH3sDf6JgA1': 'kQ9x', 'STK 0123456789 Vietcombank': '0123456789', 'CCCD: 079123456789': '079123', 'thẻ 4111 1111 1111 1111': '4111',
    'Địa chỉ nhận hàng: 12 Lê Lợi, Quận 1': 'Quận 1',
  };
  for (const [text, trace] of Object.entries(gone)) { const out = withoutPrivate(text); assert.ok(!out.includes(trace), `${text} → ${out}`); assert.match(out, /\[đã ẩn /); }
});

test('ordinary titles, keywords, numbers, dates and references stay as they are', () => {
  const same = [
    'Pin là gì, mật khẩu là gì, cách đặt mật khẩu cho khóa số balo', 'Balo 290.000–650.000 đ, đặt từ 1.000.000 cái', 'ngày 02-01-2027 01:15', '2027-01-01T18:15:06+00:00', 'tỷ lệ 0.123456789', 'kw:100200300400', 'run_mk3a91f0c2d4e6b8a0c2/s1',
    'strategy v12, basis_ref prepare:9f8e7d6c5b4a39281706f5e4d3c2b1a0', 'Website có 12400 lượt hiển thị trong 90 ngày', 'mã số 1234567', 'giá 0 đồng, 2026, 2027', 'an toàn lao động', 'balo cho bé gái lớp 1', 'túi vải bố đẹp', 'May balo Hồ Chí Minh', 'Bà Rịa, Anh Quốc, Cô Giáo', 'Balo Cho Bà Bầu Đi Du Lịch', 'Đồng phục Lê Lợi',
  ];
  const s = shield();
  for (const text of same) assert.equal(s.text(text), text.normalize('NFC'));
  assert.deepEqual(s.counts, {});
});

test('staff get one code for the whole conversation, in every way their name is written', () => {
  const s = shield();
  const lan = s.code('Nguyễn Thị Lan');
  assert.equal(lan, 'NS-01');
  for (const t of ['Bài của Nguyễn Thị Lan', 'bài của nguyễn thị lan', 'bai cua nguyen thi lan', 'NGUYỄN THỊ LAN viết', 'giao cho chị Lan', 'Thị Lan viết', 'nhân viên Lan']) assert.ok(s.text(t).includes(lan) && !/lan/i.test(s.text(t).replace(/NS-01/g, '')), `${t} → ${s.text(t)}`);
  // In the words of the person itself the given name alone is enough.
  assert.equal(s.text('tháng này Lan viết được bao nhiêu', { order: true }), 'tháng này NS-01 viết được bao nhiêu');
  assert.equal(s.text('giao cho lan 5 bài', { order: true }), 'giao cho NS-01 5 bài');
  // Two people share "Ngọc Anh": neither of them is guessed, and the model sees that it can be either.
  const both = s.text('giao cho Ngọc Anh');
  assert.match(both, /^giao cho NS-\d+ hoặc NS-\d+$/);
  assert.equal((s.back(both).match(/Ngọc Anh/g) || []).length, 2);
  // The next Run of the conversation, also after the app was opened again.
  const next = new Shield({ people: JSON.parse(JSON.stringify(s.people)), roster: [...ROSTER].reverse(), sites: [1] });
  assert.equal(next.code('Nguyễn Thị Lan'), lan);
  assert.equal(next.text(s.back('NS-01 và ns-1')), 'NS-01 và NS-01');
});

test('a person nobody listed is coded too, and a text that looks like a code is not mistaken for one', () => {
  const s = shield();
  for (const [t, name] of [['Mẫu balo của khách Đặng Hữu Phước', 'Phước'], ['trần văn nam đặt balo', 'nam'], ['Quà tặng anh Tuấn Kiệt', 'Kiệt'], ['liên hệ bà Hạnh để lấy mẫu', 'Hạnh'], ['ĐẶNG HỮU PHƯỚC', 'PHƯỚC']]) { const out = s.text(t); assert.ok(!out.includes(name) && /NG-\d+/.test(out), `${t} → ${out}`); assert.equal(s.back(out).toLowerCase(), t.toLowerCase()); }
  const t = 'Balo mã NS-01 màu đen';
  assert.equal(s.back(s.text(t)), t);
});

test('only declared fields of the websites in scope, for every tool of the catalog', () => {
  assert.deepEqual([...BUSINESS_TOOLS, ...CORE_TOOLS].map((x) => x.id).filter((id) => !SENDS[id] && id !== 'conversation.result.read'), [], 'a tool without declared fields');
  const s = shield();
  const o = s.observation({ step: 's1', tool: 'writing.queue.read', state: 'done', result_ref: 'r', summary: 'x', error: null, list: null, data: {
    site_id: 1, total: 2, secret_note: 'nội bộ', items: [{ ordinal: 1, id: 'task:9', title: 'Balo', staff: 'Trần Văn Bình', staff_email: 'b@x.vn', site_id: 1 }, { ordinal: 2, id: 'task:10', title: 'Của website khác', site_id: 77 }], counts: { draft: 2 },
  } });
  assert.deepEqual(o.data, { site_id: 1, total: 2, items: [{ ordinal: 1, id: 'task:9', title: 'Balo', staff: 'NS-01', site_id: 1 }], counts: { draft: 2 } });
  assert.deepEqual([...s.droppedFields].sort(), ['secret_note', 'staff_email']);
  assert.equal(s.counts.row, 1);
  // The writers of a trial, also a name of one word, and the same result read again in a later turn.
  const w = { capacity: { writers: [{ id: 7, name: 'An', used: 3 }, { id: 8, name: 'huyen.nguyen', used: 1 }] } };
  const a = s.observation({ tool: 'planning.simulate', summary: '', data: w });
  assert.deepEqual(a.data.capacity.writers.map((x) => Object.keys(x).join()), ['name,used', 'name,used']);
  assert.deepEqual(s.observation({ tool: 'conversation.result.read', summary: '', data: { read_at: 't', tool: 'planning.simulate', data: w } }).data.data, a.data);
  const unknown = s.observation({ tool: 'new.tool', summary: 'Có 3 mục.', data: { x: 1 } });
  assert.equal(unknown.data, null);
  assert.match(unknown.summary, /chưa được khai báo/);
});

const turnOf = (over = {}) => {
  const sent = []; let people = [];
  return { sent, people: () => people, turn: {
    run: { run_id: 'run_1', goal: 'Lan viết được mấy bài, số 0912345678', scope: { sites: [{ n: 1, site_id: 1, domain: 'a.test' }], month: null, params: {}, screen: {} }, constraints: [], heard: { numbers: [], terms: [] }, lists: [], focus: {}, references: [], steps: [] },
    tools: [], observations: [], history: [], signal: new AbortController().signal, act: async (_t, input) => ({ tool: 'planning.ideas.read', summary: '', data: null, input }),
    privacy: { roster: async () => ROSTER, keep: (p) => { people = p; }, send: async (m) => { sent.push(m); }, ...over },
  } };
};

test('the planner sees codes, the person and the tools see names', async () => {
  const { turn, sent, people } = turnOf();
  let goal;
  const p = guarded({ id: 'x', async next(t) { goal = t.run.goal; await t.send({ context: 'quy tắc', text: t.run.goal }); return { type: 'call', tool: 'keywords.list.read', input: { q: 'NS-01', deep: [{ name: 'ns-1' }] } }; } });
  const next = await p.next(turn);
  assert.equal(goal, 'Lan viết được mấy bài, số [đã ẩn số điện thoại]'.replace('Lan', 'NS-01'));
  assert.deepEqual(next.input, { q: 'Nguyễn Thị Lan', deep: [{ name: 'Nguyễn Thị Lan' }] });
  assert.deepEqual(sent.map((m) => [m.text, m.hidden]), [[goal, { phone: 1, staff: 1 }]]);
  assert.deepEqual(people().map((x) => x.code), ['NS-01']);
  const say = await guarded({ id: 'x', next: async () => ({ type: 'final', text: '**NS-01** viết 5 bài' }) }).next({ ...turn, run: { ...turn.run, people: people() } });
  assert.equal(say.text, '**Nguyễn Thị Lan** viết 5 bài');
});

test('nothing goes out when names cannot be known, when something is left, or when a tool input holds a hidden part', async () => {
  const off = turnOf({ roster: async () => { throw new Error('500'); } });
  let called = false;
  await assert.rejects(guarded({ id: 'x', next: async () => { called = true; } }, 'Claude').next(off.turn), (e) => e.kind === 'privacy_unready' && /chưa gửi gì cho Claude/.test(e.plain));
  assert.equal(called, false);
  const { turn, sent } = turnOf();
  // A planner that builds its text from somewhere else is stopped at the last check.
  for (const text of ['gọi 0912 345 678', 'x@y.vn', 'bài của Nguyễn Thị Lan', 'token=abcdef']) await assert.rejects(guarded({ id: 'x', next: (t) => t.send({ text }) }, 'Claude').next(turn), (e) => e.kind === 'privacy_blocked');
  assert.equal(sent.length, 0);
  let answer;
  await guarded({ id: 'x', async next(t) { answer = await t.act('planning.ideas.propose', { ideas: [{ name: 'gọi [đã ẩn số điện thoại]' }] }); return null; } }).next(turn);
  assert.equal(answer.state, 'refused');
});

test('a phone number does not come back in pieces', () => {
  const s = new Shield({});
  assert.ok(!/912/.test(s.text('gọi 0912 345 678 giao 30 bài')));
  assert.deepEqual(s.left('{"so_trong_cau":[912,345,678]}'), ['number'], 'the last check stops it, whatever field it stands in');
  assert.deepEqual(s.left('{"so_trong_cau":[30],"kho":[912,350,678]}'), []);
});
