'use strict';
// Skill Map expansion from Kho từ khóa: the Agent gets the website's real figures, and what it proposes is checked.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
const { buildSkillMapEvidence, checkAddition } = require('../src/main/adapters/seo-ops/skill-map-evidence');

const METRICS = {
  available: true,
  node_coverage: { nodes: [
    { node_id: 'n1', name: 'Balo', status: 'ok', numerator: 2, denominator: 2, coverage: 1, keywords: 47 },
    { node_id: 'n2', name: 'Vali', status: 'out_of_scope', keywords: 0 },
  ] },
  search_demand: { days: 90, topics: [{ id: 7, name: 'Balo laptop', impressions: 12300, clicks: 40, queries: 9 }], uncovered: [{ query: 'vali keo quang cao', impressions: 900, clicks: 1, position: 22.1 }] },
};
const STRUCTURE = {
  available: true, mode: 'official',
  nodes: [{ node_id: 'n1', name: 'Balo', keywords: 47, catalog_topics: [
    { catalog_topic_id: 'c1', name: 'Balo laptop', keywords: 45, tags: [{ tag_id: 3, label: 'chống sốc', keywords: 12 }] },
    { catalog_topic_id: 'c2', name: 'Vệ sinh balo', keywords: 2, tags: [] },
  ] }],
  website_topics: [{ id: 7, name: 'Balo laptop', keywords: 45 }, { id: null, name: 'Other', keywords: 3 }],
  topical_map: { topics: [{ id: 7, name: 'Balo laptop', article_count: 6, tags: [{ id: 1, name: 'B2B' }] }] },
};
const STRATEGY = { active: { version: 2, body: { directions: [{ id: 'dir_1', name: 'Balo đồng phục', goal: 'g', status: 'active' }] } } };
const CATALOG = { catalog_revision: 1, nodes: [{ id: 'n1', name: 'Balo', topics: [] }, { id: 'n2', name: 'Vali', topics: [] }] };
const DIR = (o) => ({ name: 'X', goal: 'g', objective: 'Traffic', audience: 'a', content_scope: 's', reason: 'Lý do', content_ideas: ['1', '2', '3', '4', '5'], skill_node_ids: ['n1'], ...o });

function app(answer, { fail = null } = {}) {
  const calls = [];
  const tasks = [];
  const store = new Map();
  const call = async (wf, action, method, data) => {
    if (wf === 'market-research') throw Object.assign(new Error('none approved'), { code: 'market_research_snapshot_not_found', status: 404 });
    calls.push([action, method, data]);
    if (action === fail) throw new Error('503');
    return {
      status: { verified_at: '2026-12-20', unlocked: true, gate: true, applied: 40, strategy: { active_version: 2 }, industry_init: { ready: true, knowledge_complete: true, catalog_ready: true, site_confirmed: true, step0_ready: true, can_start_strategy: true },
        strategy_init: { state: 'confirmed', can_start_orientations: true, cluster_direction_ready: true, skill_catalog: { active: CATALOG } } },
      overview: { inventory_total: 50, topics: [{ ref: 'topic:7', name: 'Balo laptop', keywords: 45 }], topics_total: 1 },
      'site-context': { company: 'Shop', website_type: 'ecommerce' },
      metrics: METRICS, 'review-structure': STRUCTURE, strategy: STRATEGY, 'orientation-save': { ok: true },
    }[action] || null;
  };
  const f = new Foundation({ call, runTask: async (r) => { tasks.push(r); return { conversationId: 'c1', text: '```manager-task\n' + JSON.stringify(answer) + '\n```' }; }, store: () => ({ load: (k) => store.get(k) || null, save: (k, v) => { store.set(k, v); return v; }, remove: (k) => store.delete(k) }) });
  return { f, calls, tasks, saved: () => calls.filter((c) => c[0] === 'orientation-save').map((c) => c[2]) };
}
const go = (a) => a.f.proposeOrientations({ siteId: 5, dataLanguage: 'vi', provider: 'mock', providerKind: 'api', additions: true, current: [] });

test('Evidence: coverage, Topics, Tags, Topical Map, Google demand and strategy of the website, without invented data', () => {
  const e = buildSkillMapEvidence({ metrics: METRICS, structure: STRUCTURE, strategy: STRATEGY });
  assert.deepEqual(e.coverage, { covered: 2, total: 2, knowledge_groups_outside_strategy: 1 });
  assert.deepEqual(e.knowledge_groups.map((g) => [g.id, g.in_strategy, g.thin]), [['n1', true, ['Vệ sinh balo']], ['n2', false, []]]);
  assert.deepEqual(e.website_topics.items, [{ name: 'Balo laptop', keywords: 45, articles: 6, tags: ['B2B'], impressions: 12300, clicks: 40 }]);
  assert.deepEqual(e.tags.items, [{ name: 'chống sốc', keywords: 12, knowledge: 'Balo laptop' }]);
  assert.equal(e.search_demand.searches_without_keyword[0].query, 'vali keo quang cao');
  assert.deepEqual(e.master_strategy.map((d) => d.name), ['Balo đồng phục']);
  assert.equal(buildSkillMapEvidence({ metrics: { ...METRICS, search_demand: undefined }, structure: STRUCTURE, strategy: STRATEGY }).search_demand.available, false);
});

test('The Agent reads that evidence; a deeper Topic and a wider group are saved as pending additions with our own figures', async () => {
  const a = app({ directions: [
    DIR({ name: 'Balo laptop chống sốc', expansion: 'deepen', parent_topic: 'balo laptop', keywords_hint: ['balo laptop chống sốc 15 inch', ''] }),
    DIR({ name: 'Vali quảng cáo', expansion: 'widen', skill_node_ids: ['n2'] }),
    DIR({ name: 'Balo đồng phục', expansion: 'widen' }),
    DIR({ name: 'Không có ý tưởng', content_ideas: [] }),
  ] });
  const r = await go(a);
  const { prompt } = a.tasks[0];
  for (const part of ['"skill_map":', 'vali keo quang cao', 'chống sốc', 'Balo đồng phục', '"widen" adds a knowledge group']) assert.ok(prompt.includes(part), part);
  assert.ok(!/exactly 5 distinct/.test(prompt) && !prompt.includes('"existing_directions"'));
  assert.deepEqual(a.calls.find((c) => c[0] === 'metrics')[2], { site_id: 5, demand: 1 });
  assert.deepEqual(r.directions.map((d) => d.name), ['Balo laptop chống sốc', 'Vali quảng cáo']);
  const [deep, wide] = a.saved()[0].directions;
  assert.equal(deep.focus, 'Đào sâu Topic: Balo laptop');
  assert.match(deep.reason, /Topic “Balo laptop” có 45 từ khóa, 6 bài, 12\.300 lượt hiển thị Google; nhóm “Balo” phủ 2\/2 chủ đề/);
  assert.deepEqual(deep.keywords_hint, ['balo laptop chống sốc 15 inch']);
  assert.equal(wide.focus, 'Mở rộng nhóm kiến thức: Vali');
  assert.match(wide.reason, /chưa nằm trong chiến lược/);
  assert.equal(a.calls.some((c) => ['start', 'apply', 'orientation-confirm'].includes(c[0])), false, 'no survey, no apply, nothing confirmed');
});

test('A running proposal is found again on a surveyed website; one cut off by a restart is not shown as running', async () => {
  const a = app({ directions: [DIR({ name: 'Mới', expansion: 'widen' })] });
  const answer = a.f.runTask;
  let release;
  const started = new Promise((r) => { a.f.runTask = async (x) => { r(); await new Promise((ok) => { release = ok; }); return answer(x); }; });
  const p = go(a);
  await started;
  assert.deepEqual([a.f.topicRunner(5).live, a.f.topicRunner(5).kind], [true, 'foundation.orientations']);
  release();
  await p;
  assert.equal(a.f.topicRunner(5).live, false);
  a.f.saveOrientationCheckpoint(5, { status: 'running', live: true });
  assert.deepEqual([a.f.topicRunner(5).status, a.f.topicRunner(5).live], ['interrupted', false]);
});

test('A deeper Topic that does not exist is not called one', () => {
  const e = buildSkillMapEvidence({ metrics: METRICS, structure: STRUCTURE, strategy: STRATEGY });
  assert.equal(checkAddition({ expansion: 'deepen', parent_topic: 'Topic bịa' }, DIR({}), e).focus, 'Mở rộng nhóm kiến thức: Balo');
});

test('Nothing justified is a valid answer and saves nothing; unread Skill Map data stops before the Agent', async () => {
  const a = app({ directions: [], none_reason: 'Các Topic đang đủ sâu.' });
  assert.equal((await go(a)).none_reason, 'Các Topic đang đủ sâu.');
  assert.deepEqual([a.saved().length, a.f.orientationRunnerState(5).noneReason], [0, 'Các Topic đang đủ sâu.']);
  const b = app({ directions: [] }, { fail: 'review-structure' });
  await assert.rejects(() => go(b), /Chưa đọc được dữ liệu Skill Map/);
  assert.equal(b.tasks.length, 0);
});
