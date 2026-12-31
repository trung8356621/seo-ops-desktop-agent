'use strict';
// Business facts proposed by an agent: what is accepted, what is put to a person, what is not asked again. No AI, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const { review, against, numbered, relevantLines, figure, keyOf, signature, LEGAL } = require('../src/shared/facts-proposal');
const { FactsAgent } = require('../src/main/adapters/seo-ops/facts-agent');
const { Industry } = require('../src/main/adapters/seo-ops/industry');

const KINDS = [['experience', 0, 1], ['workforce', 0, 1], ['moq', 0, 1], ['sample_time', 0, 1], ['production_time', 0, 1], ['warranty', 0, 1], ['shipping', 0, 0], ['design_support', 0, 0], ['address', 1, 0], ['commitment', 1, 0], ['forbidden', 1, 0]]
  .map(([key, many, figureOf]) => ({ key, label: key, many: !!many, figure: !!figureOf }));
const art = (kind, value, text, places = 1, site = 5) => ({ source: 'article', title: 'Bài', kind, value, text, places, site_ids: [site], article_id: 9 });
const page = (text, site = 5) => ({ source: 'page', title: 'Giới thiệu', text, site_ids: [site], url: 'https://a.test/gioi-thieu/' });
const run = (rows, reply, siteIds = [5, 7]) => { const evidence = numbered(rows); return { evidence, ...review(typeof reply === 'function' ? reply(evidence) : reply, { evidence, kinds: KINDS, siteIds }) }; };
const item = (r, kind, i = 0) => r.items.filter((x) => x.kind === kind)[i];

test('one reading of figures and addresses', () => {
  assert.deepEqual([figure('experience', 'hơn 10 năm'), figure('experience', 'hơn một thập kỷ'), figure('warranty', '1 năm'), figure('warranty', 'trọn đời'), figure('moq', '1.000 cái'), figure('sample_time', '1–2 tuần'), figure('warranty', 'có bảo hành')],
    ['10-10', '10-10', '12-12', '9999-9999', '1000-1000', '7-14', null]);
  assert.equal(keyOf('address', '46/1 Đường Số 3, Bình Hưng Hoà'), keyOf('address', 'Số 46/1, đường Số 3, Quận X'));
  assert.notEqual(keyOf('address', '46 Đường Số 3'), keyOf('address', '46/1 Đường Số 3'));
});

test('a value the agent leaves out is still shown; the frequent one is not chosen', () => {
  const r = run([art('experience', 'hơn 10 năm', 'Xưởng có hơn 10 năm kinh nghiệm.', 273), art('experience', 'hơn 20 năm', 'Xưởng có hơn 20 năm kinh nghiệm.', 55), art('experience', 'hơn một thập kỷ', 'Hơn một thập kỷ trong nghề.', 17)],
    { facts: [{ kind: 'experience', value: 'hơn 10 năm', refs: ['E1'] }] });
  const x = item(r, 'experience');
  assert.equal(x.state, 'choose');
  assert.deepEqual(x.options.map((o) => [o.value, o.places]), [['hơn 10 năm', 290], ['hơn 20 năm', 55]]);
  assert.deepEqual(x.options[0].writings, ['hơn 10 năm', 'hơn một thập kỷ']);
  assert.ok(!('chosen' in x) && !('value' in x), 'no value is preselected');
  assert.ok(!JSON.stringify(r.items).includes('confirmed'));
});

test('values without a source, invented numbers and a founding year are refused', () => {
  const r = run([page('Công ty thành lập năm 2008, chuyên may balo.'), page('Xưởng bảo hành đường may 12 tháng.'), page('Sản phẩm có bảo hành.')], { facts: [
    { kind: 'experience', value: '18 năm', refs: ['E1'] }, { kind: 'experience', value: '2008 năm', refs: ['E1'] }, { kind: 'moq', value: '300 sản phẩm', refs: [] }, { kind: 'moq', value: '300 sản phẩm', refs: ['E99'] },
    { kind: 'warranty', value: '24 tháng', refs: ['E2'] }, { kind: 'warranty', value: '12 tháng', refs: ['E2'] }, { kind: 'forbidden', value: 'rẻ nhất', refs: ['E2'] }, { kind: 'shipping', value: 'Hoàn tiền 100% nếu giao trễ', refs: ['E2'] },
  ] });
  assert.deepEqual(r.items.map((x) => [x.kind, x.options[0].value]), [['warranty', '12 tháng']]);
  assert.equal(r.dropped.length, 6, 'a kind nobody asks for is left out without a word');
  assert.match(r.dropped[1].why, /năm thành lập/);
  assert.ok(r.missing.includes('experience') && r.missing.includes('moq') && !r.missing.includes('forbidden'));
});

test('the register gives a name and the registered address, nothing else', () => {
  const reg = (kind, text) => ({ source: 'registry', title: 'Đăng ký thuế', kind, ...(kind === 'address' ? { value: text } : {}), text, site_ids: [5] });
  const r = run([reg('name', 'CÔNG TY TNHH MẪU'), reg('address', '12 Đường Hoa Mai, Phường 1'), { source: 'official', title: 'Địa chỉ', kind: 'address', value: '46 Đường Số 3', text: '46 Đường Số 3', site_ids: [5] }, page('Xưởng sản xuất: 48/3 Đường Số 3.')],
    { name: { value: 'CÔNG TY TNHH MẪU', refs: ['E1'] }, facts: [{ kind: 'address', value: '12 Đường Hoa Mai, Phường 1', condition: 'xưởng', refs: ['E2'] }, { kind: 'experience', value: '10 năm', refs: ['E1'] }, { kind: 'address', value: '48/3 Đường Số 3', condition: 'Xưởng sản xuất', refs: ['E4'] }] });
  const a = r.items.filter((x) => x.kind === 'address');
  assert.deepEqual(a.map((x) => [x.options[0].value, x.condition]), [['46 Đường Số 3', ''], ['48/3 Đường Số 3', 'Xưởng sản xuất'], ['12 Đường Hoa Mai, Phường 1', LEGAL]]);
  assert.deepEqual([a[0].near, a[1].near, a[2].near], [['48/3 Đường Số 3'], ['46 Đường Số 3'], []]);
  assert.equal(r.name, 'CÔNG TY TNHH MẪU');
  assert.equal(r.items.some((x) => x.kind === 'experience'), false);
});

test('a price step is no minimum order; a condition stays its own case', () => {
  const r = run([page('Xưởng nhận tối thiểu 300 sản phẩm, giảm giá từ 500 sản phẩm.'), page('Mẫu có sẵn của xưởng: nhận từ 100 sản phẩm.'), page('Giá giảm cho đơn từ 1.000 sản phẩm.')], { facts: [
    { kind: 'moq', value: '300 sản phẩm', refs: ['E1'] }, { kind: 'moq', value: '500 sản phẩm', refs: ['E1'] }, { kind: 'moq', value: '1.000 sản phẩm', refs: ['E3'] },
    { kind: 'moq', value: '100 sản phẩm', condition: 'mẫu có sẵn của xưởng', refs: ['E2'] }, { kind: 'moq', value: '100 sản phẩm', condition: 'khách hàng thân thiết miền Tây', refs: ['E2'] },
  ] });
  const m = r.items.filter((x) => x.kind === 'moq');
  assert.deepEqual(m.map((x) => [x.condition, x.conditionFound, x.state, x.options.map((o) => o.value).join()]), [['', true, 'confirm', '300 sản phẩm'], ['mẫu có sẵn của xưởng', true, 'confirm', '100 sản phẩm'], ['khách hàng thân thiết miền Tây', false, 'confirm', '100 sản phẩm']]);
  assert.ok(r.dropped.every((d) => /mốc giá/.test(d.why)) && r.dropped.length === 2);
});

test('what the agent sets aside is last, not gone; kinds with sentences but no proposal are named', () => {
  const r = run([art('experience', 'hơn 80 năm', 'Vải của hãng X có hơn 80 năm kinh nghiệm.', 99), art('experience', 'hơn 20 năm', 'Xưởng có hơn 20 năm kinh nghiệm.'), art('shipping', 'giao hàng toàn quốc', 'Chúng tôi giao hàng toàn quốc.')],
    { facts: [{ kind: 'experience', value: 'hơn 20 năm', refs: ['E2'] }], not_company: [{ ref: 'E1', why: 'Nói về hãng vải' }] });
  assert.deepEqual(item(r, 'experience').options.map((o) => [o.value, o.aside]), [['hơn 20 năm', null], ['hơn 80 năm', 'Nói về hãng vải']]);
  assert.equal(item(r, 'experience').state, 'choose');
  assert.deepEqual(r.unread, [{ kind: 'shipping', sentences: 1 }]);
});

test('a long answer is read to the end; beyond the limit the person is told', () => {
  const E = [page('Xưởng bảo hành 6 tháng cho đường may.'), page('Đặt tối thiểu 100 sản phẩm.')];
  const moq = { kind: 'moq', value: '100 sản phẩm', refs: ['E2'] };
  const last = { kind: 'warranty', value: '6 tháng', refs: ['E1'] };
  assert.ok(run(E, { facts: [...Array(200).fill(moq), last] }).items.some((x) => x.kind === 'warranty'));
  assert.match(run(E, { facts: [...Array(500).fill(moq), last] }).dropped[0].why, /500 dòng đầu/);
});

test('one sentence holds several facts: each is read from its own part', () => {
  const r = run([
    art('warranty', '12 tháng', 'Chúng tôi nhận gia công may theo yêu cầu từ 50 sản phẩm trở lên, cam kết bảo hành đường may 12 tháng.', 69),
    art('production_time', '10-12 ngày', 'Đơn 100-300 cái mất khoảng 10-12 ngày; đơn 300-1000 cái mất 15-18 ngày; đơn trên 1000 cái mất 18-25 ngày.'),
    art('sample_time', '12–18 ngày', 'Thời gian này bao gồm: 3–5 ngày may mẫu và duyệt mẫu, 12–18 ngày sản xuất hàng loạt.'),
    art('workforce', 'hơn 50 thợ', 'Xưởng có hơn 50 thợ, đơn hàng từ 100 đến 50.000 chiếc.'),
    page('Sản xuất hàng loạt thường từ 7 đến 25 ngày sau khi mẫu được duyệt.'),
  ], { facts: [
    { kind: 'moq', value: '50 sản phẩm', condition: 'gia công may theo yêu cầu', refs: ['E1'] }, { kind: 'production_time', value: '15-18 ngày', condition: 'đơn 300-1000 cái', refs: ['E2'] },
    { kind: 'sample_time', value: '3–5 ngày', refs: ['E3'] }, { kind: 'production_time', value: '12–18 ngày', refs: ['E3'] }, { kind: 'production_time', value: '3–5 ngày', refs: ['E3'] },
    { kind: 'moq', value: '100 chiếc', refs: ['E4'] }, { kind: 'production_time', value: '7 đến 25 ngày', refs: ['E5'] }, { kind: 'workforce', value: 'hơn 50 thợ', refs: ['E4'] }] });
  assert.deepEqual(r.dropped.map((d) => [d.kind, d.value]), [['production_time', '3–5 ngày'], ['moq', '100 chiếc']]);
  assert.deepEqual(item(r, 'sample_time').options.map((o) => o.value), ['3–5 ngày'], 'days the agent read as making time are not offered as sample time');
  assert.equal(item(r, 'moq').options[0].places, 1, 'the count of another value is not the count of this one');
  assert.equal(r.items.some((x) => x.kind === 'workforce'), false);
});

test('days of another step, added days and advice are set aside with the reason, not lost', () => {
  const r = run([
    art('sample_time', '10-15 ngày', 'Cụ thể: 5 ngày làm mẫu sample, 10-15 ngày sản xuất đại trà.'), art('sample_time', '3-5 ngày', 'Xưởng làm mẫu trong 3-5 ngày.'),
    art('production_time', '1–2 ngày', 'Phối nhiều màu mực in thì thời gian sản xuất kéo dài thêm 1–2 ngày.'), art('moq', '1000 túi', 'Với sự kiện lớn, bạn nên đặt tối thiểu 1.000 túi.'),
  ], { facts: [] });
  assert.deepEqual(item(r, 'sample_time').options.map((o) => [o.value, o.aside]), [['3-5 ngày', null], ['10-15 ngày', 'Câu này nói về thời gian sản xuất']]);
  assert.match(item(r, 'production_time').options[0].aside, /cộng thêm/);
  assert.match(item(r, 'moq').options[0].aside, /không rõ là số lượng tối thiểu/);
});

test('a level for a better price is named as such; entry numbers never reach a person', () => {
  const r = run([art('moq', '500 cái', 'Đặt từ 500 cái: chính sách độc quyền, hỗ trợ marketing.', 16), art('moq', '50 sản phẩm', 'Xưởng nhận đơn từ 50 sản phẩm cho túi canvas.'), art('moq', '200 chiếc', 'Túi có bánh xe tối thiểu 200 chiếc.')], { facts: [
    { kind: 'moq', value: '50 sản phẩm', condition: 'túi canvas (E2)', refs: ['E2'], note: 'E2 ghi khác E3.' }], not_company: [] });
  const [general, one] = r.items;
  assert.deepEqual(general.options.map((o) => [o.value, !!o.aside]), [['200 chiếc', false], ['500 cái', true]]);
  assert.deepEqual([one.condition, one.note], ['túi canvas', '“Bài” ghi khác “Bài”.']);
  const two = run([art('moq', '200 chiếc', 'Túi canvas in nhiều màu tối thiểu 200 chiếc.'), art('moq', '200 chiếc', 'Túi có bánh xe: số lượng tối thiểu 200 chiếc.')], { facts: [{ kind: 'moq', value: '200 chiếc', condition: 'túi canvas in nhiều màu (E1); túi có bánh xe (E2)', refs: ['E1', 'E2'] }] });
  assert.deepEqual(two.items.map((x) => [x.condition, x.options[0].refs]), [['túi canvas in nhiều màu', ['E1']], ['túi có bánh xe', ['E2']]]);
});

test('a broken or hostile answer gives nothing instead of an error', () => {
  for (const reply of [null, [], { facts: 'x' }, { facts: [null, 5, { kind: 'moq' }], not_company: [null], name: 'x' }]) assert.deepEqual(run([page('Xưởng có hơn 20 năm kinh nghiệm.')], reply).items, []);
  const r = run([page('Xưởng <b>giao hàng</b> toàn quốc.')], { facts: [{ kind: 'shipping', value: '<img src=x onerror=1>giao hàng toàn quốc', refs: ['E1'] }] });
  assert.equal(item(r, 'shipping').options[0].value, 'giao hàng toàn quốc');
});

const FACT = { id: 'f1', kind: 'experience', value: 'hơn 20 năm', condition: '', site_ids: [], mode: 'default', status: 'confirmed' };
test('against a record only differences are asked, and a decision is not asked twice', () => {
  const r = run([art('experience', 'hơn 10 năm', 'Xưởng có hơn 10 năm kinh nghiệm.', 40), art('experience', 'hơn 20 năm', 'Xưởng có hơn 20 năm kinh nghiệm.'), art('warranty', '12 tháng', 'Bảo hành 12 tháng.')], { facts: [] });
  const b = { facts: [FACT] };
  const c = against(r.items, b);
  assert.deepEqual(c.items.map((x) => [x.kind, x.change, x.options.map((o) => o.value).join(), x.current && x.current.value]), [['experience', 'different', 'hơn 10 năm', 'hơn 20 năm'], ['warranty', 'new', '12 tháng', undefined]]);
  const decided = Object.fromEntries(c.items.flatMap((x) => x.options.map((o) => [signature(x, o), '2026-12-31'])));
  assert.deepEqual(against(r.items, b, decided), { items: [], same: 1, known: 2 });
  const same = against(run([art('experience', 'hơn 20 năm', 'Hơn 20 năm kinh nghiệm.')], {}).items, b);
  assert.deepEqual([same.items, same.same], [[], 1]);
});

test('lines of a page: only what the record has a field for, each once', () => {
  assert.deepEqual(relevantLines('Trang chủ\nXưởng có hơn 20 năm kinh nghiệm.\nXưởng có hơn 20 năm kinh nghiệm.\nVải dù 600D chống thấm.\nBảo hành 12 tháng cho đường may.'), ['Xưởng có hơn 20 năm kinh nghiệm.', 'Bảo hành 12 tháng cho đường may.']);
  assert.deepEqual(relevantLines('Với hơn 10 năm kinh nghiệm, ch&uacute;ng t&ocirc;i đổi trả h&agrave;ng lỗi &ndash; miễn phí.'), ['Với hơn 10 năm kinh nghiệm, chúng tôi đổi trả hàng lỗi – miễn phí.']);
  assert.deepEqual(relevantLines('Hình Ảnh Văn Phòng\nThời gian giao hàng là bao lâu vậy công ty may balo Hợp Phát?\nĐội ngũ thiết kế luôn tư vấn tận tình cho từng khách hàng của xưởng.\nGiao hàng miễn phí tại TP.HCM.\nBảo hành 1 năm.', { max: 2 }), ['Giao hàng miễn phí tại TP.HCM.', 'Bảo hành 1 năm.'], 'what can be confirmed comes before what only names a subject');
});

// ── the run ──
function agent({ reply, sites, web = null, facts = {}, fail = null } = {}) {
  const calls = []; const store = {}; const prompts = [];
  let checked = false;
  const a = new FactsAgent({
    call: async (action, method, data) => {
      calls.push(action);
      if (action === 'facts') return { ready: true, businesses: [], kinds: KINDS, ...facts };
      if (action === 'facts-evidence') return { sites: (sites || [{ site_id: 5, domain: 'a.test', readable: 150, pages: [{ type: 'about', title: 'Giới thiệu', url: 'https://a.test/gioi-thieu/' }] }]).map((s) => ({ checked: checked ? s.readable : 0, ...s })), evidence: checked ? [art('experience', 'hơn 10 năm', 'Xưởng có hơn 10 năm kinh nghiệm.', 40)] : [], more: {} };
      if (action === 'facts-scan') { if (fail && calls.filter((x) => x === 'facts-scan').length === 1) throw fail; const last = data.after > 0; if (last) checked = true; return { checked: last ? 50 : 100, unread: 0, total: 150, next: last ? null : 100 }; }
      throw new Error(action);
    },
    runTask: async (req) => { prompts.push(req); if (req.onStart) req.onStart({ conversationId: 'c1', cancel: () => {} }); return { text: typeof reply === 'function' ? reply(req) : reply, conversationId: 'c1', model: 'fake' }; },
    parse: JSON.parse, store: () => ({ load: (k) => store[k], save: (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } }), web, sleep: async () => {},
  });
  return { a, calls, prompts, store };
}
const web = (pages) => ({ newLedger: () => { const recs = {}; return { fetch: async ({ url }) => { if (!pages[url]) throw new Error('HTTP 404'); recs[url] = { text: pages[url], title: 't' }; return { url, source_ref: url }; }, get: (r) => recs[r] }; } });

test('a run: unchecked articles first, pages, register, one agent call, nothing saved to SEO-OPS', async () => {
  const w = web({ 'https://a.test/gioi-thieu/': 'Xưởng có hơn 20 năm kinh nghiệm.\nMenu', 'https://api.vietqr.io/v2/business/0123456789': '{"code":"00","data":{"name":"CÔNG TY MẪU","address":"12 Đường Hoa Mai, Phường 1"}}' });
  const t = agent({ web: w, reply: '{"facts":[]}', fail: Object.assign(new Error('HTTP 429'), { kind: 'rejected' }) });
  const r = await t.a.analyze({ siteIds: [5], taxCode: '0123456789', provider: 'mock' });
  assert.deepEqual(t.calls, ['facts', 'facts-evidence', 'facts-scan', 'facts-scan', 'facts-scan', 'facts-evidence']);
  assert.equal(t.prompts.length, 1);
  assert.equal(t.prompts[0].workspaceScope, 'facts', 'isolated: Claude Code and DeepSeek accept nothing else');
  const p = t.prompts[0].prompt;
  assert.ok(p.includes('hơn 20 năm') && p.includes('CÔNG TY MẪU') && !p.includes('0123456789') && !p.includes('"places"') && !p.includes('Menu'));
  assert.deepEqual(r.items.map((x) => [x.kind, x.options.map((o) => o.value).join('|')]), [['experience', 'hơn 10 năm'], ['address', '12 Đường Hoa Mai, Phường 1']]);
  assert.deepEqual([r.read.pages, r.read.registry, r.read.articles], [1, 'ok', 150]);
  assert.equal(t.a.proposal('').at, r.at);
  assert.equal(t.a.state(), null);
});

test('an unreadable answer, a wrong tax code and a cancel leave the earlier proposal', async () => {
  const t = agent({ reply: '{"facts":[]}' });
  const first = await t.a.analyze({ siteIds: [5], provider: 'mock' });
  await assert.rejects(t.a.analyze({ siteIds: [5], provider: 'mock', taxCode: '12' }), /10 số/);
  t.a.runTask = async () => ({ text: 'xin lỗi', conversationId: 'c2' });
  await assert.rejects(t.a.analyze({ siteIds: [5], provider: 'mock' }), /định dạng/);
  t.a.runTask = async ({ onStart }) => new Promise((_, reject) => { onStart({ cancel: () => reject(new Error('stopped')) }); setImmediate(() => t.a.cancel()); });
  await assert.rejects(t.a.analyze({ siteIds: [5], provider: 'mock' }), (e) => e.kind === 'cancelled');
  assert.equal(t.a.proposal('').at, first.at);
  assert.equal(t.a.state(), null);
});

test('decisions move with the record and stay for the next analysis', async () => {
  const t = agent({ reply: '{"facts":[]}' });
  const r = await t.a.analyze({ siteIds: [5], provider: 'mock' });
  const next = t.a.decide({ slot: '', key: 'xuong', version: 1, itemIds: [r.items[0].id] });
  assert.deepEqual([next.items.length, next.version, t.a.proposal('')], [r.items.length, 1, null], 'the values stay to look at');
  assert.deepEqual(Object.keys(t.a.proposal('xuong').decided), ['experience||10-10']);
  t.a.call = ((call) => async (a, m, d) => (a === 'facts' ? { kinds: KINDS, businesses: [{ key: 'xuong', version: 1, facts: [{ ...FACT }] }] } : call(a, m, d)))(t.a.call);
  const again = await t.a.analyze({ slot: 'xuong', siteIds: [5], provider: 'mock' });
  assert.deepEqual([against(again.items, { facts: [{ ...FACT }] }, again.decided).items, again.known], [[], 1]);
});

test('a proposal read by older rules is read again from the kept answer, without the agent', async () => {
  const t = agent({ reply: JSON.stringify({ facts: [{ kind: 'experience', value: 'hơn 10 năm', refs: ['E1'] }] }) });
  const r = await t.a.analyze({ siteIds: [5], provider: 'mock' });
  const old = { ...r, reading: 1, answer: undefined, items: [{ id: 'commitment||x', kind: 'commitment', condition: '', options: [] }], evidence: [], decided: { a: 'b' } };
  t.store['facts-agent'] = { '': old };
  assert.equal(t.a.proposal('').items[0].kind, 'commitment', 'the conversation is gone: the old proposal stays');
  t.a.conversation = () => ({ messages: [{ role: 'user', text: t.prompts[0].prompt }, { role: 'assistant', text: '{"facts":[{"kind":"experience","value":"hơn 10 năm","refs":["E1"]}]}' }] });
  const now = t.a.proposal('');
  assert.deepEqual([now.items.map((x) => x.kind), now.at, now.decided, t.prompts.length], [['experience'], r.at, { a: 'b' }, 1]);
  t.a.conversation = () => { throw new Error('read twice'); };
  assert.equal(t.a.proposal('').items.length, 1);
});

test('evidence beyond one prompt: sentences of articles stay out first and are counted', () => {
  const t = agent({});
  const many = numbered([page('Bảo hành 12 tháng.'), ...Array.from({ length: 900 }, (_, i) => art('shipping', `giao ${i}`, `Giao hàng số ${i} ${'x'.repeat(200)}`))]);
  const { prompt, left } = t.a.prompt(many, KINDS, [{ site_id: 5, domain: 'a.test' }]);
  assert.ok(prompt.length <= 110000 && left > 0 && prompt.includes('Bảo hành 12 tháng.'));
});

test('an older SEO-OPS has no analysis; the facts are entered by hand as before', async () => {
  const i = new Industry({ call: async () => { throw Object.assign(new Error('x'), { code: 'unknown_action', status: 404 }); }, runTask: async () => {} });
  assert.deepEqual(await i.factsWebsites(), { available: false });
});
