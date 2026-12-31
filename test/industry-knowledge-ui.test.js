'use strict';
// Kiến thức ngành (2026-12-30): counts, chart, details, comparison and next step come from real relations only; the
// analysis run keeps its state outside the screen. Fixture: a captured industry with production density.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const V2 = path.join(__dirname, '..', 'src', 'renderer', 'views', 'prepare', 'v2');
const load = (f) => import(pathToFileURL(path.join(V2, f)).href);
const src = (f) => fs.readFileSync(path.join(V2, f), 'utf8');
const live = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'industry-direction-live-b2b-bags.json'), 'utf8'));
const copy = (x) => JSON.parse(JSON.stringify(x));

const rev = (id, context, active = true, extra = {}) => ({ id, is_active: active, updated_at: '2026-12-20T00:00:00Z', context, ...extra });
function workspace() {
  const ic = copy(live.industry_context);
  const branch = (id, t) => ({ active_id: id, revisions: [rev(id, ic[t])] });
  return {
    branches: { core: branch(1, 'core'), discovery: branch(2, 'discovery'), breakout: branch(3, 'breakout'), match: branch(4, 'match') },
    skill_catalog: { active: { catalog_revision: 1, activated_at: '2026-12-20', nodes: copy(live.skill_catalog.nodes), source_core_revision_id: 1, source_discovery_revision_id: 2, source_breakout_revision_id: 3, source_match_revision_id: 4 }, draft: null },
  };
}
const summary = (over = {}) => ({
  available: true,
  branches: {
    core: { active_id: 1, stale: false, updated_at: '2026-12-20T00:00:00Z', stats: { audiences: 16, product_families: 16, customer_needs: 51 } },
    discovery: { active_id: 2, stale: false, stats: { items: 44 } }, breakout: { active_id: 3, stale: false, stats: { items: 40 } }, match: { active_id: 4, stale: false, stats: { aliases: 27 } },
  },
  skill_catalog: { semantic_ready: true, node_count: 2, topic_count: 3, idea_count: 9, nodes: [{ id: 'a', name: 'A', topic_count: 1, idea_count: 2 }, { id: 'b', name: 'B', topic_count: 2, idea_count: 7 }] },
  sites: [{ site_id: 1, step0_ready: true }, { site_id: 2, step0_ready: true }],
  ...over,
});

test('overview numbers come from the server; a number it does not give is unknown, never 0', async () => {
  const { industryCounts, groupBars } = await load('industryModel.mjs');
  const c = industryCounts(summary());
  assert.deepEqual(c.main.map((x) => [x.id, x.value]), [['audiences', 16], ['products', 16], ['groups', 2], ['topics', 3], ['ideas', 9]]);
  const none = industryCounts(summary({ skill_catalog: { semantic_ready: false }, branches: { core: { stats: {} } } }));
  assert.ok(none.main.every((x) => x.value === null));
  const bars = groupBars(summary());
  assert.deepEqual(bars.rows.map((r) => [r.id, r.topics, r.ideas]), [['b', 2, 7], ['a', 1, 2]]);
  assert.equal(bars.max, 7);
});

test('details keep every item of a dense industry and link only by real ids', async () => {
  const { industryData, productsOf, topicsFrom } = await load('industryModel.mjs');
  const d = industryData(workspace());
  assert.deepEqual([d.audiences, d.products, d.needs, d.discovery, d.breakout, d.groups, d.topics, d.ideas].map((x) => x.length), [16, 16, 51, 44, 40, 9, 36, 96]);
  assert.ok(d.ideas.every((i) => d.topics.some((t) => t.key === i.topicKey)));
  for (const a of d.audiences) for (const p of productsOf(d, a)) assert.ok((p.audiences || []).includes(a.id), 'a product is shown for an audience only when it names it');
  assert.deepEqual(topicsFrom(d, 'offerings.product_families.khong-co'), []);
});

test('a proposal is newer by id: the version just replaced is not offered again', async () => {
  const { branchRevisions, pendingParts, historyRows } = await load('industryModel.mjs');
  const ws = workspace();
  // Approving version 5 touches the update time of version 1 as well.
  ws.branches.core.revisions = [rev(1, {}, false, { updated_at: '2026-12-30T09:00:01Z' }), rev(5, {}, true, { updated_at: '2026-12-30T09:00:00Z' })];
  assert.equal(branchRevisions(ws, 'core').draft, null);
  assert.deepEqual(pendingParts(ws), []);
  assert.deepEqual(historyRows(ws).filter((r) => r.part === 'core').map((r) => [r.id, r.state]), [[5, 'active'], [1, 'old']]);
  ws.branches.core.revisions.push(rev(6, { audiences: [{ id: 'a', name: 'A' }] }, false), rev(7, { audiences: [{ id: 'b', name: 'B' }] }, false));
  assert.equal(branchRevisions(ws, 'core').draft.id, 7);
  assert.deepEqual(pendingParts(ws, { core: 7 }), [], 'a proposal set aside does not come back');
  assert.equal(pendingParts(ws, { core: 6 }).length, 1, 'a newer one does');
});

test('a proposal equal to the version in use is not announced, unless a person still has to act on it', async () => {
  const { pendingParts, historyRows, industryFlow } = await load('industryModel.mjs');
  const equal = (part, id, active = {}) => { const ws = workspace(); const b = ws.branches[part]; Object.assign(b.revisions[0], active); b.revisions.push(rev(id, copy(b.revisions[0].context), false)); return ws; };
  const parts = (ws) => pendingParts(ws).map((p) => p.part);
  for (const part of ['core', 'discovery', 'breakout', 'match']) assert.deepEqual(parts(equal(part, 9)), [], part);
  const same = equal('core', 9);
  assert.equal(industryFlow(summary(), same).next, null, 'nothing to do on the overview');
  assert.deepEqual(historyRows(same).filter((r) => r.part === 'core').map((r) => r.state), ['same', 'active'], 'history still shows it');

  const changed = equal('match', 9); changed.branches.match.revisions[1].context = { ...changed.branches.match.revisions[1].context, aliases: [] };
  assert.deepEqual(parts(changed), ['match']);
  assert.deepEqual(parts(equal('discovery', 9, { stale: true })), ['discovery'], 'approving marks the part as right for the current products');
  assert.deepEqual(parts(equal('core', 9, { expiry_status: 'expiring' })), ['core'], 'approving renews it');
  const unread = equal('core', 9); unread.branches.core.revisions[1].context = null;
  assert.deepEqual(parts(unread), ['core'], 'a version that cannot be read is never called the same');

  const cat = workspace(); cat.skill_catalog.draft = { ...copy(cat.skill_catalog.active), catalog_revision: 2 };
  assert.deepEqual(parts(cat), []);
  cat.skill_catalog.active.source_core_revision_id = 0;
  assert.deepEqual(parts(cat), ['catalog'], 'approving clears "built from older data"');
});

test('an analysis whose result equals the version in use says so', async () => {
  const { createIndustryRuns } = await load('industryRun.mjs');
  const api = { industry: { runner: async () => ({}), generateBranch: async ({ type }) => ({ type, unchanged: type !== 'match' }), generateSemanticCatalog: async () => ({ draft: { catalog_revision: 1, unchanged: true } }) } };
  const runs = createIndustryRuns({ api, unwrap: async (x) => x });
  await runs.start({ key: 'k', name: 'K', parts: ['discovery', 'breakout', 'match'], provider: 'p' });
  assert.deepEqual([runs.current().status, runs.current().same], ['done', ['discovery', 'breakout']]);
  await runs.start({ key: 'k', name: 'K', parts: ['catalog'], provider: 'p' });
  assert.deepEqual(runs.current().same, ['catalog']);
});

test('comparison lists changes only, by id, with the field that changed', async () => {
  const { industryDiff } = await load('industryModel.mjs');
  const before = live.industry_context.core; const same = industryDiff(before, copy(before), 'core');
  assert.equal(same.changes.length, 0); assert.ok(same.same > 100);
  const after = copy(before);
  after.audiences[0].name = 'Tên mới'; const gone = after.offerings.product_families.pop(); after.audiences.push({ id: 'moi', name: 'Nhóm mới' });
  const d = industryDiff(before, after, 'core');
  assert.ok(d.changes.some((c) => c.kind === 'changed' && c.name === 'Tên mới'));
  assert.ok(d.changes.some((c) => c.kind === 'added' && c.name === 'Nhóm mới'));
  assert.ok(d.changes.some((c) => c.kind === 'removed' && c.name === gone.name));
  const cat = { nodes: copy(live.skill_catalog.nodes) }; cat.nodes[0].name = 'Nhóm đổi tên';
  assert.equal(industryDiff({ nodes: live.skill_catalog.nodes }, cat, 'catalog').changes.length, 1, 'renaming a group is one change, not one per topic');
});

test('next step follows the real state', async () => {
  const { industryFlow, catalogOutdated } = await load('industryModel.mjs');
  const step = (s, ws = workspace(), kept = {}) => { const n = industryFlow(s, ws, kept).next; return n && [n.action, n.step, n.parts.join()]; };
  assert.equal(step(summary()), null);
  assert.deepEqual(step(summary({ sites: [{ site_id: 1, step0_ready: false }] })), ['apply', 'apply', '']);
  const stale = summary(); stale.branches.match.stale = true;
  assert.deepEqual(step(stale), ['analyze', 'expand', 'match']);
  assert.deepEqual(step(summary({ branches: {} }), null), ['analyze', 'core', 'core']);
  const ws = workspace(); ws.branches.core.revisions.push(rev(9, {}, false)); ws.branches.match.revisions.push(rev(10, {}, false));
  assert.deepEqual(step(summary(), ws), ['review', 'core', 'core'], 'customers and products are decided first');
  assert.deepEqual(step(summary(), ws, { core: 9, match: 10 }), null);
  assert.equal(catalogOutdated(workspace()), false);
  const w2 = workspace(); w2.branches.core.revisions = [rev(1, {}, false), rev(9, {}, true)];
  assert.equal(catalogOutdated(w2), true);
});

const unwrap = async (p) => { const r = await p; if (!r.ok) throw new Error(r.error.message); return r.data; };
const ok = (data) => Promise.resolve({ ok: true, data });
function fakeApi(over = {}) {
  const calls = [];
  const api = { onEvent: () => {}, cancel: (id) => { calls.push(['cancel', id]); return ok(true); },
    industry: { runner: () => ok({ execution_active: false }), cancelInit: () => ok({ conversationId: 'c1' }),
      generateBranch: (a) => { calls.push(['branch', a.type, a.activate, a.persist]); return ok({}); }, generateSemanticCatalog: () => { calls.push(['catalog']); return ok({}); }, initializeIndustry: (a) => { calls.push(['init', a.siteIds]); return ok({}); }, ...over } };
  return { api, calls };
}

test('an analysis saves proposals only, one part at a time, and one analysis runs at once', async () => {
  const { createIndustryRuns } = await load('industryRun.mjs');
  const { api, calls } = fakeApi();
  const runs = createIndustryRuns({ api, unwrap });
  const p = runs.start({ key: 'k', name: 'K', parts: ['discovery', 'breakout', 'match'], provider: 'x' });
  await assert.rejects(runs.start({ key: 'k', parts: ['core'], provider: 'x' }), /đang chạy/);
  await p;
  assert.deepEqual(calls, [['branch', 'discovery', false, true], ['branch', 'breakout', false, true], ['branch', 'match', false, true]]);
  assert.equal(runs.current().status, 'done');
  await assert.rejects(runs.start({ key: 'k', parts: ['core'] }), /Chưa chọn AI/);
});

test('one failed part does not lose the others; a full failure and a stop are told apart', async () => {
  const { createIndustryRuns, errorText } = await load('industryRun.mjs');
  const part = fakeApi({ generateBranch: (a) => (a.type === 'breakout' ? Promise.resolve({ ok: false, error: { message: 'thiếu fence JSON' } }) : ok({})) });
  const runs = createIndustryRuns({ api: part.api, unwrap });
  await runs.start({ key: 'k', parts: ['discovery', 'breakout'], provider: 'x' });
  assert.equal(runs.current().status, 'done'); assert.equal(runs.current().failed.length, 1);
  await runs.start({ key: 'k', parts: ['breakout'], provider: 'x' });
  assert.equal(runs.current().status, 'error');
  assert.doesNotMatch(errorText(runs.current().error), /JSON|fence/);
  let release; const slow = fakeApi({ generateBranch: () => new Promise((r) => { release = () => r({ ok: false, error: { message: 'cancelled' } }); }) });
  const stop = createIndustryRuns({ api: slow.api, unwrap });
  const p = stop.start({ key: 'k', parts: ['core'], provider: 'x' }); await new Promise((r) => setTimeout(r, 5));
  await stop.cancel(); release(); await p;
  assert.equal(stop.current().status, 'cancelled'); assert.deepEqual(slow.calls, [['cancel', 'c1']]);
});

test('screens: a failed read is never "not set up", and nothing is approved from an old copy', () => {
  const main = src('Industry.jsx'); const cmp = src('IndustryCompare.jsx');
  assert.match(main, /if \(!sum\.data\) return <LoadState/);
  assert.match(main, /if \(ws\.status === 'error'\) return <StaleNotice/);
  assert.match(cmp, /onClick=\{apply\} disabled=\{!!act\.busy \|\| ws\.status !== 'ready'\}/);
  for (const f of ['Industry.jsx', 'IndustryDetails.jsx', 'IndustryCompare.jsx']) assert.doesNotMatch(src(f), /Skill Node|Knowledge Pack|\bMCP\b/);
});
