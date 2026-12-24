'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/views/prepare/v2/keywordMap.mjs')).href);

const kw = (i, phrase, topic) => ({ ref: `k${i}`, phrase, topic });
const LAP = { id: 1, name: 'Balo laptop' }; const HS = { id: 2, name: 'Balo học sinh' };
const structure = (extra = {}) => ({
  available: true, mode: 'official', data_quality: { keywords_considered: 6 },
  nodes: [
    { node_id: 'n1', name: 'Công sở', keywords: 3, catalog_topics: [
      { catalog_topic_id: 'c1', name: 'Laptop', keywords: 3, direct: { items: [kw(1, 'balo laptop', LAP)] }, tags: [{ tag_id: 't1', label: 'Balo laptop', keywords: 2, items: [kw(2, 'balo laptop nam', LAP), kw(3, 'balo đi học', HS)] }] },
      { catalog_topic_id: 'c2', name: 'Chống sốc', keywords: 0, direct: { items: [] }, tags: [] }] },
    { node_id: 'n2', name: 'Học đường', keywords: 1, catalog_topics: [], catalog_topic_unspecified: { items: [kw(4, 'balo tiểu học', HS)] } },
  ],
  buckets: { tags_without_catalog_topic: [], other: { items: [kw(5, 'tin tức', null)] }, unclassified: { items: [] }, doubt_open: { items: [] } },
  website_topics: [{ id: 1, name: 'Balo laptop', keywords: 2 }, { id: 2, name: 'Balo học sinh', keywords: 3 }, { id: null, keywords: 1 }],
  ...extra,
});
const share = { topical_map: { topic_count: 3, tag_facets: [{ id: 9, name: 'B2B', topic_count: 1 }, { id: 8, name: 'OEM', topic_count: 1 }], topics: [
  { id: 1, name: 'Balo laptop', mcp: 18.5, coverage: 'strong', article_count: 12, dna: ['chống sốc'], tags: [{ id: 9, name: 'B2B' }, { id: 8, name: 'OEM' }] },
  { id: 2, name: 'Balo học sinh', mcp: 0.03, coverage: 'weak', article_count: 0, dna: [], tags: [] },
  { id: 3, name: 'Mới', mcp: 0, coverage: 'weak', article_count: 0, dna: [], tags: [] }] } };

test('keyword index: exact backend counts, rows, Topic / Tag / Catalog Topic links', async () => {
  const m = await load();
  const ix = m.keywordIndex(structure());
  assert.equal(ix.total, 6); assert.equal(ix.listed, 5); assert.equal(ix.complete, false);
  assert.equal(ix.topicById.get('2').keywords, 3); assert.equal(ix.topicById.get('2').listed, 2);
  assert.equal(m.filterKeywords(ix.rows, { search: 'BALO DI HOC' }).length, 1);
  assert.equal(m.filterKeywords(ix.rows, { topic: 'none' }).length, 1);
  assert.equal(m.filterKeywords(ix.rows, { tag: 't1', topic: '1' }).length, 1);
  assert.equal(m.exactCount(ix, { topic: '2' }), 3);
  assert.equal(m.exactCount(ix, { topic: '2', tag: 't1' }), null);
  assert.deepEqual(m.relatedTopics(ix, '1').map((t) => [t.id, t.shared[0]]), [['2', 'Balo laptop']]);
});

test('coverage grid: unknown is null, never 0', async () => {
  const m = await load();
  const ix = m.keywordIndex(structure());
  assert.deepEqual(m.catalogGrid(ix, true)[0].cells.map((c) => c.value), [3, 0]);
  assert.deepEqual(m.catalogGrid(ix, false)[0].cells.map((c) => c.value), [null, null]);
  assert.equal(m.keywordIndex({ available: false, reason: 'x' }).available, false);
});

test('topical map: real share and user tags; without them keywords, and never a made-up share', async () => {
  const m = await load();
  const s = structure(share); const map = m.topicalMap(s, m.keywordIndex(s));
  assert.equal(map.basis, 'share');
  assert.deepEqual(map.topics.map((t) => t.label), ['19%', '0,03%', '0%']);
  assert.deepEqual(map.groups.map((g) => [g.name, g.count]), [['B2B', 1], ['OEM', 1], ['Chưa gắn tag', 2]]);
  assert.deepEqual(m.filterTopics(map.topics, { groups: [m.UNTAGGED] }).map((t) => t.id), ['2', '3']);
  assert.deepEqual(m.filterTopics(map.topics, { groups: ['8', m.UNTAGGED], min: 1 }).map((t) => t.id), ['1']);
  assert.equal(m.defaultGrouping(map), 'node'); // 1 of 3 Topics has a tag
  assert.equal(m.defaultGrouping({ ...map, topics: map.topics.slice(0, 2) }), 'tag');
  const byNode = m.groupByNode(map, m.keywordIndex(s));
  assert.deepEqual(byNode.topics.map((t) => t.label), map.topics.map((t) => t.label));
  assert.deepEqual(byNode.groups.map((g) => [g.name, g.count]), [['Công sở', 2], ['Chưa có nhóm kỹ năng', 1]]);
  const old = m.topicalMap(structure(), m.keywordIndex(structure()));
  assert.equal(old.basis, 'keywords'); assert.equal(old.groupLabel, 'Nhóm kỹ năng');
  assert.ok(old.topics.every((t) => !/%/.test(t.label)));
});

test('structure layout: every Topic once, columns never closer than a name is tall', async () => {
  const m = await load();
  const topics = Array.from({ length: 320 }, (_, i) => ({ id: `${i}`, name: `Topic rất dài số ${i}`, value: i, label: `${i}`, groups: i % 7 ? [{ id: `g${i % 7}` }] : [] }));
  const groups = [...Array(6)].map((_, i) => ({ id: `g${i + 1}`, name: `Nhóm ${i + 1}`, count: 1 }));
  const g = m.structureLayout(topics, groups, { site: 'x' });
  assert.equal(new Set(g.topics.map((n) => n.id)).size, 320);
  const xs = g.topics.map((n) => n.x).sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i += 1) assert.ok(xs[i] - xs[i - 1] >= 18.9, `${xs[i] - xs[i - 1]}`);
  assert.ok(xs[0] >= 0 && xs[xs.length - 1] <= g.w);
  const two = [{ id: 'a', name: 'A', value: 1, label: '1', groups: [{ id: 'g1' }, { id: 'g2' }] }];
  assert.equal(m.structureLayout(two, groups, { chosen: ['g2'] }).topics[0].group, 'g2');
  assert.equal(m.structureLayout([], [], {}).topics.length, 0);
});

test('network and treemap: names have room, area follows the value, a 0 Topic is still drawn', async () => {
  const m = await load();
  const t = (id, value) => ({ id, name: id, value, label: `${value}`, groups: [], dna: ['x', 'y'] });
  const net = m.networkLayout(Array.from({ length: 200 }, (_, i) => t(`t${i}`, i)));
  const [a, b] = net.nodes; assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 12);
  assert.equal(m.focusLayout(t('q', 1)).nodes.length, 2);
  const { cells } = m.treemapLayout([t('big', 30), t('small', 10), t('zero', 0)]);
  const area = Object.fromEntries(cells.map((c) => [c.id, c.w * c.h]));
  assert.ok(Math.abs(area.big / area.small - 3) < 0.05); assert.ok(area.zero > 0);
});

test('steps: not surveyed, waiting for the Owner, slow or failed queue, finished', async () => {
  const m = await load();
  const st = (o) => m.keywordSteps(o).map((s) => s.state);
  const k = { total: 10, surveyed: 10, approved: 0, applied: 4, verified: true, verifiedAt: '2026-12-23' };
  assert.deepEqual(st({ k, q: { agentPending: 0 }, ownerPending: 0 }), ['done', 'done', 'done', 'done', 'done']);
  assert.deepEqual(st({ k }), ['done', 'unknown', 'unknown', 'done', 'done']);
  assert.match(m.keywordSteps({ k, queueFailed: true })[1].text, /Không tải được/);
  const none = m.keywordSteps({ k: { total: 10, surveyed: 0, approved: 0, applied: 0 } });
  assert.deepEqual(none.map((s) => s.state), ['on', 'todo', 'todo', 'todo', 'todo']);
  assert.match(none[0].text, /Chưa khảo sát/);
  const wait = m.keywordSteps({ k: { total: 10, surveyed: 10, approved: 3, applied: 0 }, q: { agentPending: 0 }, ownerPending: 2 });
  assert.deepEqual(wait.map((s) => s.state), ['done', 'done', 'on', 'todo', 'todo']);
  assert.match(wait[2].text, /2 mục cần bạn/);
});
