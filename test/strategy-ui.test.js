'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const V2 = path.join(__dirname, '..', 'src/renderer/views/prepare/v2');
const load = () => import('../src/renderer/views/prepare/v2/strategyModel.mjs');
const read = (f) => fs.readFileSync(path.join(V2, f), 'utf8');

const sites = [1, 2, 3, 4, 5].map((n) => ({ site_id: n, domain: `site${n}.test` }));
const nodes = [{ id: 'n1', name: 'Chất liệu' }, { id: 'n2', name: 'Quà tặng' }, { id: 'n3', name: 'Túi canvas' }];
const topic = (id, name, groups = [], over = {}) => ({ id, name, status: 'active', skill_node_ids: groups, ...over });
const rev = (version, directions, over = {}) => ({ version, body: { directions, ...(over.body || {}) }, ...over, ...(over.body ? { body: { directions, ...over.body } } : {}) });
const ready = (data) => ({ status: 'ready', data });
const status = (over = {}) => ready({ verified_at: 'x', strategy: { active_version: 1 }, strategy_init: { state: 'confirmed', skill_catalog: { active: { nodes } }, ...over } });

async function cluster() {
  const m = await load();
  const strategies = {
    1: ready({ active: rev(1, [topic('a', 'Balo quà tặng', ['n2', 'n1']), topic('b', 'Balo cũ', ['n1'], { status: 'paused' })]), draft: rev(2, [topic('a', 'Balo quà tặng', ['n2', 'n1'], { goal: 'Mục tiêu mới' }), topic('c', 'Balo sự kiện', ['n2'])]), history: [] }),
    2: ready({ active: rev(1, [topic('d', 'Quà tặng Tết', ['n2']), topic('e', 'Không nhóm')]), draft: rev(2, [topic('d', 'Quà tặng Tết', ['n2']), topic('e', 'Không nhóm')]), history: [] }),
    3: ready({ active: rev(1, [topic('f', 'Giặt túi', ['gone'])]), draft: null, history: [] }),
    4: ready({ active: null, draft: null, history: [] }),
    5: { status: 'error', data: null, message: 'Máy chủ không trả lời.' },
  };
  const statuses = { 1: status(), 2: status(), 3: status({ proposed_additions: { new: [{ name: 'Túi mới', skill_node_ids: ['n3'] }] } }), 4: ready({ strategy: {}, strategy_init: { state: 'none' } }), 5: status() };
  const rows = m.siteRows({ sites, strategies, statuses, directions: { 1: { confirmed_direction: 'Hướng 1' } } });
  const catalog = m.groupCatalog(Object.values(statuses).map((e) => e.data));
  return { m, rows, catalog, topics: m.allTopics(rows, catalog) };
}

test('one website that fails leaves the others complete, and is never counted as zero', async () => {
  const { m, rows, catalog } = await cluster();
  assert.deepEqual(rows.map((r) => r.state), ['review', 'draft_same', 'proposals', 'none', 'error']);
  const s = m.clusterStats(rows);
  assert.deepEqual([s.active, s.topics, s.paused, s.proposals, s.waiting, s.none, s.failed, s.unread], [3, 4, 1, 1, 1, 1, 1, 1]);
  for (const g of m.topicMatrix(rows, catalog).groups) assert.equal(g.cells[5], null, g.key);
});

test('the version in effect, the draft and the proposals are never added together', async () => {
  const { m, rows, topics } = await cluster();
  const active = m.filterTopics(topics, { kind: 'active' });
  assert.equal(active.length, m.clusterStats(rows).topics);
  assert.ok(!topics.some((t) => t.d.name === 'Balo sự kiện'), 'a topic that exists only in a draft is not listed');
  assert.deepEqual(m.filterTopics(topics, { kind: 'proposal' }).map((t) => t.d.name), ['Túi mới']);
  assert.deepEqual(m.filterTopics(topics, { kind: 'paused' }).map((t) => t.d.name), ['Balo cũ']);
});

test('every cell of the matrix opens exactly its topics; groups come from links, never from names', async () => {
  const { m, rows, catalog, topics } = await cluster();
  const mx = m.topicMatrix(rows, catalog);
  for (const g of mx.groups) for (const r of rows) if (g.cells[r.siteId] != null) assert.equal(m.filterTopics(topics, { kind: 'active', group: g.key, siteId: r.siteId }).length, g.cells[r.siteId], `${g.label} ${r.domain}`);
  assert.deepEqual([mx.shared, mx.usable, mx.empty.map((e) => e.label)], [1, true, ['Túi canvas']]);
  assert.deepEqual(mx.groups.slice(-2).map((g) => g.key).sort(), ['none', 'unnamed'], 'unlinked topics are last');
  assert.ok(!mx.groups.some((g) => g.label.includes('gone')), 'a raw group id is never shown');
  assert.deepEqual(m.alsoIn(topics.find((t) => t.d.id === 'a'), topics), [{ siteId: 2, domain: 'site2.test', count: 1 }]);
  assert.equal(m.topicMatrix(rows, new Map()).usable, false, 'without named groups another chart is used');
});

test('the comparison counts kept, added, changed and left-out topics', async () => {
  const { m, rows } = await cluster();
  const d = rows[0].diff;
  assert.deepEqual(d.count, { same: 1, added: 1, changed: 1, removed: 0, resumed: 0 });
  assert.deepEqual(d.rows.find((r) => r.kind === 'changed').fields, [{ field: 'goal', label: 'Mục tiêu', from: '', to: 'Mục tiêu mới' }]);
  assert.equal(m.changeText(d), 'thêm 1, sửa 1 chủ đề');
  assert.equal(rows[1].diff.changes, 0);
  const left = m.compareStrategy(rev(1, [topic('a', 'A'), topic('b', 'B')], { new_article_ratio: 80 }), rev(2, [topic('a', 'A', [], { status: 'paused' })], { new_article_ratio: 60, body: { goals: 'x' } }));
  assert.equal(left.count.removed, 2);
  assert.deepEqual(left.general.map((g) => g.field), ['goals', 'ratio']);
});

test('a draft without changes asks for nothing; an old-method draft is never offered', async () => {
  const { m, rows } = await cluster();
  assert.equal(m.siteTask(rows[1]).primary, undefined);
  assert.equal(m.waiting(rows[1]), false);
  const [old] = m.siteRows({ sites: [sites[0]], strategies: { 1: ready({ active: rev(1, [topic('a', 'A')]), draft: rev(2, [topic('z', 'Z')], { legacy: true }), history: [] }) }, statuses: { 1: status() } });
  assert.deepEqual([old.state, old.diff], ['ok', null]);
});

test('the next step follows the order of the work', async () => {
  const { m, rows } = await cluster();
  const next = (list, ok = true) => m.nextTask(list, ok);
  assert.deepEqual([next(rows).id, next(rows).siteId], ['review', 1]);
  assert.equal(next(rows.slice(1)).id, 'proposals');
  assert.equal(next([rows[3]]).id, 'none');
  assert.equal(next([rows[3]], false).id, 'direction');
  assert.equal(next([rows[4]]), null, 'nothing is called done while a website was not read');
  assert.equal(next([rows[1]]).id, 'done');
});

test('saving a draft keeps what the form does not show', async () => {
  const { m } = await cluster();
  const base = rev(1, [topic('a', 'A', ['n1'], { reason: 'giữ' })], { body: { business_profile: 'Cũ', industry: 'balo', skill_node_ids: ['n1'], goals: 'g' } });
  const body = m.draftBody({ ...m.draftForm(base), goals: 'g2', core_topics: 'một, hai' }, base, null);
  assert.deepEqual([body.business_profile, body.industry, body.goals, body.core_topics, body.skill_node_ids], ['Cũ', 'balo', 'g2', ['một', 'hai'], ['n1']]);
  assert.deepEqual(body.directions[0], base.body.directions[0]);
});

test('the screens do not touch Electron, technical names stay in the raw data, text is Markdown', () => {
  for (const f of ['StrategyOverview.jsx', 'StrategyTopics.jsx', 'StrategySite.jsx', 'StrategyFirst.jsx', 'StrategyParts.jsx', 'StrategySwap.jsx']) {
    const src = read(f);
    assert.doesNotMatch(src, /\bapi\b\.|window\.agent|from '\.\/(data|strategyData|strategyService)'|useResource/, f);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML/, f);
  }
  assert.match(read('StrategyParts.jsx'), /<Readable text=\{text\}/);
  assert.match(read('StrategySite.jsx'), /<Readable text=\{row\.direction\}/);
  assert.doesNotMatch(read('Strategy.jsx'), /MasterStrategyView/, 'the older screen is not shown a second time');
});

test('a draft without a business change never waits for the Manager, whoever says so', async () => {
  const m = await load();
  const build = (draft, active = rev(1, [topic('a', 'Balo', ['n1', 'n2'])], { body: { goals: 'GEO', skill_node_ids: ['n1', 'n2'], skill_node_reasons: [{ node_id: 'n1', reason: 'x' }] } })) => m.siteRows({ sites: [sites[0]], strategies: { 1: ready({ active, draft, history: [] }) }, statuses: { 1: status() }, directions: {} })[0];
  const body = { goals: 'GEO', skill_node_ids: ['n2', 'n1'], skill_node_reasons: [{ node_id: 'n1', reason: 'x' }] };
  // The survey note and the order of groups, also against a server that does not send has_changes yet.
  const note = build(rev(2, [topic('a', 'Balo', ['n2', 'n1'])], { body: { ...body, foundation_summary: 'Topic mới đề xuất: 0 nhóm.' } }));
  assert.deepEqual([note.state, m.waiting(note), note.closable], ['draft_same', false, false]);
  // The server's word wins after topics were added: the old draft must not read as "removes them".
  const later = build(rev(2, [topic('a', 'Balo', ['n1', 'n2'])], { has_changes: false }), rev(3, [topic('a', 'Balo', ['n1', 'n2']), topic('b', 'Mới')]));
  assert.deepEqual([later.state, m.waiting(later), later.closable], ['draft_same', false, true]);
  // Real changes still wait, including the groups of the strategy itself.
  for (const over of [{ goals: 'Traffic' }, { skill_node_ids: ['n1'] }, { skill_node_reasons: [{ node_id: 'n1', reason: 'y' }] }]) {
    const row = build(rev(2, [topic('a', 'Balo', ['n1', 'n2'])], { has_changes: true, body: { ...body, ...over } }));
    assert.deepEqual([row.state, m.waiting(row), row.closable], ['review', true, false], JSON.stringify(over));
  }
});
