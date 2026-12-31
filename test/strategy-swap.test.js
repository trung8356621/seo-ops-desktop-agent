'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const nodes = [['n1', 'Chất liệu'], ['n2', 'Quà tặng'], ['n3', 'Túi canvas']];
const catalog = new Map(nodes);
const topic = (id, name, groups = [], over = {}) => ({ id, name, status: 'active', skill_node_ids: groups, ...over });
const site = (siteId, topics, over = {}) => ({ siteId, domain: `site${siteId}.test`, load: null, stale: null, legacy: false, draft: null, closable: false, topics, active: { version: siteId, body: { directions: [...topics, ...(over.paused || [])] } }, ...over });
const websites = () => [
  site(1, [topic('a1', 'Balo quà tặng', ['n2']), topic('a2', 'Chọn vải', ['n1'])]),
  site(2, [topic('b1', 'Túi canvas in logo', ['n3']), topic('b2', 'Vải canvas', ['n1', 'n3'])]),
  site(3, [topic('c1', 'Quà Tết', ['n2'])]),
];
const at = (siteId, id) => ({ siteId, id });
const names = (rows) => rows.map((r) => r.topics.map((d) => d.id).join(' '));

async function play(rows, pairs) {
  const m = await import('../src/renderer/views/prepare/v2/swapModel.mjs');
  const swaps = [];
  for (const [a, b] of pairs) { const r = m.makeSwap(m.replaySwaps(rows, swaps), a, b); assert.equal(r.error, undefined); swaps.push(r.swap); }
  return { m, swaps, plan: m.replaySwaps(rows, swaps) };
}

test('two topics change places: same count everywhere, nothing copied, the versions in effect are not touched', async () => {
  const rows = websites();
  const { m, plan } = await play(rows, [[at(1, 'a1'), at(2, 'b1')]]);
  assert.deepEqual(names(plan.rows), ['b1 a2', 'a1 b2', 'c1']);
  assert.deepEqual(names(rows), ['a1 a2', 'b1 b2', 'c1']);
  assert.deepEqual(plan.moves.map((x) => [x.id, x.from, x.to]), [['b1', 2, 1], ['a1', 1, 2]]);
  assert.deepEqual(m.swapRequest(plan), { swaps: [{ site_a: 1, topic_a: 'a1', site_b: 2, topic_b: 'b1' }], versions: [{ site_id: 1, version: 1 }, { site_id: 2, version: 2 }] });
});

test('several exchanges go in one request; one that a later exchange builds on is undone after it', async () => {
  const { m, swaps, plan } = await play(websites(), [[at(1, 'a1'), at(2, 'b1')], [at(2, 'a1'), at(3, 'c1')], [at(1, 'a2'), at(2, 'b2')]]);
  assert.deepEqual(names(plan.rows), ['b1 b2', 'c1 a2', 'a1']);
  assert.deepEqual(plan.swaps.map((s) => s.usedBy), [2, null, null]);
  assert.equal(m.swapRequest(plan).swaps.length, 3);
  assert.deepEqual(m.swapRequest(plan).versions.map((v) => v.site_id), [1, 2, 3]);
  const undone = m.replaySwaps(websites(), swaps.filter((_, i) => i !== 1));
  assert.deepEqual(names(undone.rows), ['b1 b2', 'a1 a2', 'c1']);
  assert.equal(undone.swaps[0].usedBy, null);
});

test('exchanging back leaves nothing to approve', async () => {
  const { m, plan } = await play(websites(), [[at(1, 'a1'), at(2, 'b1')], [at(1, 'b1'), at(2, 'a1')]]);
  assert.deepEqual(names(plan.rows), names(websites()));
  assert.deepEqual([plan.moves, m.swapRequest(plan)], [[], null]);
});

test('the heatmap follows the plan: same groups in the same order, each cell with its difference', async () => {
  const rows = websites();
  const { m, plan } = await play(rows, [[at(1, 'a1'), at(2, 'b1')]]);
  const mx = m.swapMatrix(rows, plan.rows, catalog);
  assert.deepEqual(mx.groups.map((g) => g.key), mx.base.groups.map((g) => g.key));
  const g = Object.fromEntries(mx.groups.map((x) => [x.key, x]));
  assert.deepEqual([g.n2.cells, g.n2.delta], [{ 1: 0, 2: 1, 3: 1 }, { 1: -1, 2: 1, 3: 0 }]);
  assert.deepEqual([g.n3.cells, g.n3.delta], [{ 1: 1, 2: 1, 3: 0 }, { 1: 1, 2: -1, 3: 0 }]);
  assert.deepEqual([g.n1.changed, g.n2.changed], [false, true]);
  assert.equal(mx.groups.reduce((n, x) => n + x.total, 0), mx.base.groups.reduce((n, x) => n + x.total, 0));
  const notes = m.notesBySwap(plan, mx, catalog, [{ topic_id: 'a1', warnings: [{ code: 'direction_silent', message: 'x' }] }]);
  assert.deepEqual(notes[0].map((x) => [x.id, x.notes.map((w) => w.code)]), [['b1', ['group_new']], ['a1', ['direction_silent', 'group_new', 'group_lost']]]);
});

test('what cannot be exchanged says why and changes nothing', async () => {
  const m = await import('../src/renderer/views/prepare/v2/swapModel.mjs');
  const error = (rows, a, b) => m.makeSwap(m.replaySwaps(rows, []), a, b).error || '';
  const [one, two, three] = websites();
  assert.match(error([one, two], at(1, 'a1'), at(1, 'a2')), /cùng một website/);
  assert.match(error([one, { ...two, draft: { version: 9 } }], at(1, 'a1'), at(2, 'b1')), /Bản nháp v9 chưa duyệt/);
  assert.match(error([one, { ...two, stale: 'lỗi' }], at(1, 'a1'), at(2, 'b1')), /Lần đọc mới nhất bị lỗi/);
  assert.match(error([one, { ...two, active: null, topics: [] }], at(1, 'a1'), at(2, 'b1')), /Chưa có chiến lược/);
  assert.match(error([one, site(2, two.topics, { paused: [topic('p', ' balo  QUÀ tặng ', [], { status: 'paused' })] })], at(1, 'a1'), at(2, 'b1')), /đã có chủ đề tên/);
  assert.equal(error([one, { ...two, draft: { version: 9 }, legacy: true }, three], at(1, 'a1'), at(2, 'b1')), '', 'a draft of the earlier method is history and blocks nothing');
  assert.equal(error([one, site(2, [topic('b1', 'Balo quà tặng', ['n2'])])], at(1, 'a1'), at(2, 'b1')), '', 'the two topics that change places may share a name');
});

test('an exchange that no longer fits what SEO-OPS returned is marked, and nothing can be approved until it is undone', async () => {
  const { m, swaps } = await play(websites(), [[at(1, 'a1'), at(2, 'b1')], [at(1, 'a2'), at(3, 'c1')]]);
  const rows = websites();
  rows[1] = site(2, [topic('b2', 'Vải canvas', ['n1', 'n3'])]);
  const plan = m.replaySwaps(rows, swaps);
  assert.match(plan.swaps[0].broken, /“Túi canvas in logo” không còn/);
  assert.equal(plan.swaps[1].broken, null);
  assert.equal(m.swapRequest(plan), null);
  assert.deepEqual(m.swapRequest(m.replaySwaps(rows, [swaps[1]])).versions.map((v) => v.site_id), [1, 3]);
});

test('the Desktop sends one request for all websites and shows the sentence of SEO-OPS without its code', async () => {
  const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
  const calls = [];
  let answer = () => ({ moves: [] });
  const f = Object.create(Foundation.prototype);
  f.callWf = async (...a) => { calls.push(a); return answer(); };
  const req = { swaps: [{ site_a: 1, topic_a: 'a', site_b: 2, topic_b: 'b' }], versions: [{ site_id: 1, version: 3 }, { site_id: 2, version: 4 }] };
  await f.strategySwap(req, { check: true });
  await f.strategySwap(req);
  assert.deepEqual(calls, [['foundation', 'strategy-swap-preview', 'POST', req], ['foundation', 'strategy-swap', 'POST', req]]);
  answer = () => { throw Object.assign(new Error('STRATEGY_CHANGED: Chiến lược vừa đổi.'), { kind: 'conflict', status: 409 }); };
  await assert.rejects(f.strategySwap(req), (e) => e.message === 'Chiến lược vừa đổi.' && e.kind === 'conflict');
  answer = () => { throw Object.assign(new Error('HTTP 500'), { kind: 'rejected', status: 500 }); };
  await assert.rejects(f.strategySwap(req), (e) => /hoặc tất cả đã đổi, hoặc không website nào đổi/.test(e.message));
  await assert.rejects(f.strategySwap(req, { check: true }), (e) => e.message === 'HTTP 500');
  answer = () => { throw Object.assign(new Error('Unknown action'), { code: 'unknown_action' }); };
  await assert.rejects(f.strategySwap(req), (e) => /Cần cập nhật máy chủ/.test(e.message) && e.kind === 'capability_required');
});
