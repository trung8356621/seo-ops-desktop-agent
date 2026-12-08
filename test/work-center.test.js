'use strict';
// V0.5 WP4/WP5 — module Plans from one investigation, Audit Required vs Direct Execution, impact gate, progress.
const test = require('node:test');
const assert = require('node:assert/strict');
const { LocalDb } = require('../src/main/store/local-db');
const { PlanV2Service } = require('../src/main/core/plans/plan-v2');
const WC = require('../src/main/core/plans/work-center');

const item = (ref, proposed = {}) => ({ ref, proposed, reason: 'r', relevance: 'direct', priority: 2 });
function mixedEnv() {
  return {
    schema: 'native-manager.output.v2', kind: 'decision', summary: 'Điều tra tổng hợp',
    plan: {
      title: 'Điều tra site', objective: 'Làm sạch', open_questions: [],
      groups: [
        { id: 'g1', key: 'kw-ex', title: 'Loại từ khóa', problem: 'p', direction: 'd', action: 'keyword.exclude', item_type: 'keyword', population: 'x', items: [item('keyword:1', { duplicate_of: 'keyword:2' }), item('keyword:3')] },
        { id: 'g2', key: 'qf', title: 'Thiếu FAQ', problem: 'p', direction: 'd', action: 'article.quick_fix', item_type: 'article', population: 'x', items: [item('article:10', { fixes: ['faq'] })] },
        { id: 'g3', key: 'rw', title: 'Viết lại', problem: 'p', direction: 'd', action: 'article.rewrite', item_type: 'article', population: 'x', items: [item('article:11', { title: 'T' })] },
        { id: 'g4', key: 'tk', title: 'Giữ chủ đề', problem: 'p', direction: 'd', action: 'topic.keep', item_type: 'topic', population: 'x', items: [item('topic:5')] },
        { id: 'g5', key: 'gap', title: 'Cần đồng bộ điểm', problem: 'p', direction: 'd', action: null, item_type: 'none', population: 'x', capability_required: { title: 'Score sync', reason: 'n/a' }, items: [] },
      ],
    },
  };
}
const ctx = { site: 'site:5', dataLanguage: 'vi', bindings: {}, ledger: { keyword: new Set(), topic: new Set(), article: new Set() }, next: {} };

function fakeAdapter({ completeImpact = true } = {}) {
  const calls = { apply: [], quickFix: [], contentPlan: [] };
  return {
    calls,
    async planV2Hydrate({ refs }) {
      return { records: Object.fromEntries(refs.map((r) => [r, { original: { title: r }, impact: { direct_count: 0, indirect_count: 0 }, dependencies: completeImpact ? { status: 'complete', counts: { articles: 0 } } : { status: 'partial' } }])), unavailable: [] };
    },
    async planV2Apply(req) { calls.apply.push(req); return { results: req.items.map((i) => ({ ref: i.ref, state: 'applied' })) }; },
    async planV2QuickFixStart(req) { calls.quickFix.push(req); return { run: { run_ref: 'qf_1', status: 'queued' }, items: req.items.flatMap((i) => i.fixes.map((f) => ({ ref: i.ref, operation: f, state: 'queued' }))) }; },
    async planV2ContentPlan(req) { calls.contentPlan.push(req); return { plan: { plan_ref: 'cp_1', items: req.candidates.map((c) => ({ ref: c.ref })) }, rejected: [] }; },
  };
}
const svcOf = (adapter) => new PlanV2Service({ store: new LocalDb(':memory:').recordStore('seo-ops:p:plans-v2'), adapter });

test('WP4: one investigation becomes one Plan per module, each keeping origin, scope, resources and Group → Items', () => {
  const svc = svcOf(fakeAdapter());
  const { records, investigation } = svc.createModular(mixedEnv(), { ctx, origin: { conversationId: 'conv-1', provider: 'agy', skill: { id: 's', version: 3 } }, resources: ['keyword:1'] });
  assert.deepEqual(records.map((r) => r.module), ['keyword', 'topic', 'article', 'quick_fix', 'system']);
  assert.ok(records.every((r) => r.investigation.id === investigation.id && r.origin.conversationId === 'conv-1' && r.origin.skill.version === 3 && r.ctx.site === 'site:5'));
  assert.equal(records.find((r) => r.module === 'article').plan.groups.length, 1);
  assert.equal(records.find((r) => r.module === 'keyword').processing, 'audit_required');
  assert.equal(records.find((r) => r.module === 'quick_fix').processing, 'direct');
  const list = svc.list();
  assert.equal(list.length, 5);
  assert.ok(list.every((p) => p.module && p.progress && p.priority && p.workStatus));
  assert.equal(list.find((p) => p.module === 'keyword').priority, 'high', 'high-impact module');
});

test('WP5: Direct Execution — Quick Fix runs from one Execute click (no approval step); keep groups apply immediately', async () => {
  const adapter = fakeAdapter();
  const svc = svcOf(adapter);
  const { records } = svc.createModular(mixedEnv(), { ctx });
  const qf = records.find((r) => r.module === 'quick_fix');
  // ManagerService.planV2ExecuteDirect = approve(execute) + startQuickFix
  await svc.approveGroup(qf.id, 'g2', { execute: true });
  const r = await svc.startQuickFix(qf.id, 'g2');
  assert.equal(r.run.run.run_ref, 'qf_1');
  assert.equal(adapter.calls.quickFix.length, 1);
  assert.equal(svc.get(qf.id).groups.g2.status, 'handed_off');
  const topic = records.find((r) => r.module === 'topic');
  await svc.approveGroup(topic.id, 'g4', { execute: true });
  assert.equal(svc.get(topic.id).groups.g4.status, 'applied');
});

test('WP5/WP7: Audit Required — high-impact approval blocked without complete impact; approve then execute', async () => {
  const partial = svcOf(fakeAdapter({ completeImpact: false }));
  const p1 = partial.createModular(mixedEnv(), { ctx }).records.find((r) => r.module === 'keyword');
  await partial.hydrate(p1.id);
  await assert.rejects(() => partial.approveGroup(p1.id, 'g1', {}), (e) => e.kind === 'impact_required');

  const adapter = fakeAdapter();
  const svc = svcOf(adapter);
  const kw = svc.createModular(mixedEnv(), { ctx }).records.find((r) => r.module === 'keyword');
  await svc.hydrate(kw.id);
  const a = await svc.approveGroup(kw.id, 'g1', { refs: ['keyword:1'] });
  assert.equal(a.group.status, 'approved');
  assert.equal(adapter.calls.apply.length, 0, 'approval alone changes nothing');
  const e = await svc.executeGroup(kw.id, 'g1');
  assert.equal(e.group.status, 'applied');
  assert.deepEqual(adapter.calls.apply[0].items.map((i) => i.ref), ['keyword:1'], 'partial approval kept');
  await assert.rejects(() => svc.executeGroup(kw.id, 'g1'), /approved group/);
});

test('WP5: an acknowledged capability gap never counts as completed; progress and dependencies are tracked', async () => {
  const svc = svcOf(fakeAdapter());
  const { records } = svc.createModular(mixedEnv(), { ctx });
  const sys = records.find((r) => r.module === 'system');
  await svc.approveGroup(sys.id, 'g5', {});
  assert.equal(svc.get(sys.id).groups.g5.status, 'decision_recorded');
  assert.notEqual(svc.list().find((p) => p.id === sys.id).workStatus, 'completed');
  assert.equal(WC.progressOf(svc.get(sys.id)).gaps, 1);

  const kw = records.find((r) => r.module === 'keyword');
  const art = records.find((r) => r.module === 'article');
  svc.addDependency(kw.id, { planId: art.id, reason: 'Bài liên quan phải được sửa trước' });
  await svc.hydrate(kw.id);
  await svc.approveGroup(kw.id, 'g1', {});
  await svc.executeGroup(kw.id, 'g1');
  const row = svc.list().find((p) => p.id === kw.id);
  assert.equal(row.progress.percent, 100);
  assert.equal(row.workStatus, 'waiting_dependencies', 'parent not completed while dependency open');
  assert.equal(row.dependencies[0].complete, false);
});

test('WP4: legacy mixed V2 Plans stay listed (module legacy) and keep V0.4 approve-applies behaviour', async () => {
  const adapter = fakeAdapter();
  const svc = svcOf(adapter);
  const legacy = svc.create(mixedEnv(), { ctx });
  assert.equal(svc.list()[0].module, 'legacy');
  await svc.approveGroup(legacy.id, 'g1', {});
  assert.equal(svc.get(legacy.id).groups.g1.status, 'applied', 'no impact gate / execute split for legacy records');
});

test('WP7: Manager GET query sends arrays as PHP arrays (refs[]=a&refs[]=b)', async () => {
  const { SeoOpsMcpClient } = require('../src/main/seoops/mcp-client');
  let seen = '';
  const c = new SeoOpsMcpClient({ baseUrl: 'https://seo.example', apiKey: 'k', fetchImpl: async (u) => { seen = u; return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' }; } });
  try { await c.manager('GET', 'workflows/content-planning/plan-v2.dependencies', { query: { site_id: 5, refs: ['topic:5', 'keyword:9'] } }); } catch { /* response shape irrelevant */ }
  const u = new URL(seen);
  assert.deepEqual(u.searchParams.getAll('refs[]'), ['topic:5', 'keyword:9']);
  assert.equal(u.searchParams.get('site_id'), '5');
});

test('WP8: remediation Plan per article treatment; parent waits; complete only when every rewritten article is synced', async () => {
  const adapter = fakeAdapter();
  const svc = svcOf(adapter);
  const kw = svc.createModular(mixedEnv(), { ctx }).records.find((r) => r.module === 'keyword');
  const rem = svc.createRemediation(kw.id, { sourceRef: 'keyword:1', from: 'May ba lô', to: 'May balo', treatments: [
    { ref: 'article:20', treatment: 'full_rewrite', title: 'May ba lô giá rẻ', score: 61 },
    { ref: 'article:21', treatment: 'minor', score: null },
    { ref: 'article:22', treatment: 'keep' },
  ] });
  assert.equal(rem.module, 'article');
  assert.deepEqual(rem.plan.groups.map((g) => g.action), ['article.rewrite', 'article.full_rewrite', 'article.keep']);
  const full = rem.plan.groups.find((g) => g.action === 'article.full_rewrite').items[0];
  assert.equal(full.proposed.primary_keyword, 'May balo');
  assert.match(full.proposed.writing_direction, /ID và URL/);
  assert.equal(svc.get(kw.id).dependencies[0].planId, rem.id, 'parent depends on the remediation');
  assert.throws(() => svc.createRemediation(kw.id, { sourceRef: 'keyword:1', from: 'a', to: 'a', treatments: [{ ref: 'article:1', treatment: 'rewrite' }] }), /khác nhau/);

  // full rewrite: approve (audit) → Content Plan handoff to the current month with remediation origin
  await svc.hydrate(rem.id);
  const gFull = rem.plan.groups.find((g) => g.action === 'article.full_rewrite').id;
  await svc.approveGroup(rem.id, gFull, {});
  await svc.handoffContentPlan(rem.id, gFull);
  assert.equal(adapter.calls.contentPlan[0].origin.remediation, '1');
  assert.notEqual(svc.list().find((p) => p.id === rem.id).workStatus, 'completed', 'handoff is not completion');
  svc.refreshTracking(rem.id, [{ article_id: 20, state: 'ready_for_review' }]);
  assert.equal(svc.get(rem.id).groups[gFull].result.outcome.tracking.complete, false);
  svc.refreshTracking(rem.id, [{ article_id: 20, state: 'synced' }]);
  assert.equal(svc.get(rem.id).groups[gFull].result.outcome.tracking.complete, true);
});

test('WP10: § tags parse; reassessment is a scoped revision of the same Plan that never overwrites decided groups', async () => {
  const REF = require('../src/main/core/plans/references');
  const tags = REF.parseTags('Vì sao §Plan:024#g2 đề xuất bỏ §Article:373 và §Keyword:12? §Plan:024#g2');
  assert.deepEqual(tags.map((t) => t.raw), ['§Plan:024#g2', '§Article:373', '§Keyword:12']);
  assert.equal(REF.entityRef(tags[1]), 'article:373');
  assert.equal(REF.isReassess('Hãy đánh giá lại §Plan:024'), true);
  assert.equal(REF.isReassess('Tại sao §Plan:024 lại đề xuất như vậy?'), false);
  assert.match(REF.contextBlock({ plans: [] }, { reassess: false }), /Do not output a manager-output decision/);

  const adapter = fakeAdapter();
  const svc = svcOf(adapter);
  const kw = svc.createModular(mixedEnv(), { ctx }).records.find((r) => r.module === 'keyword');
  assert.equal(svc.findByNumber('1').id, kw.id);
  assert.equal(svc.findByNumber('001').id, kw.id);
  assert.equal(svc.list().find((p) => p.id === kw.id).number, '001');
  await svc.hydrate(kw.id);
  await svc.approveGroup(kw.id, 'g1', {}); // decided (approved, waiting execution)
  const env = mixedEnv();
  env.plan.groups = [
    { ...env.plan.groups[0], items: [item('keyword:1', { duplicate_of: 'keyword:2' })] }, // same key as approved group → kept
    { id: 'g9', key: 'kw-new', title: 'Từ khóa giữ lại', problem: 'p', direction: 'd', action: 'keyword.keep', item_type: 'keyword', population: 'x', items: [item('keyword:7')] },
    env.plan.groups[1], // article.quick_fix → other module: routed to the Quick Fix sibling of the same investigation
    { id: 'g8', key: 'il-new', title: 'Cần inbound link', problem: 'p', direction: 'd', action: 'internal_link.need_inbound', item_type: 'article', population: 'x', items: [item('article:12')] }, // no sibling → new module Plan
  ];
  const r = svc.revise(kw.id, env, { conversationId: 'conv-1' });
  assert.equal(r.plan.id, kw.id, 'identity kept');
  assert.deepEqual(r.kept.map((k) => k.group), ['g1']);
  assert.equal(r.added.length, 1);
  assert.equal(svc.get(kw.id).groups.g1.status, 'approved', 'approved work untouched');
  assert.equal(svc.get(kw.id).revision, 2);
  assert.equal(svc.get(kw.id).revisions.at(-1).event, 'reassessed');
  assert.equal(svc.get(kw.id).plan.groups.length, 2);
  assert.equal(svc.findByNumber('001').id, kw.id, 'number stable after revision');
  // Cross-module proposals are not dropped: routed to the sibling Plan / a new module Plan in the same investigation.
  const qfRoute = r.routed.find((x) => x.module === 'quick_fix');
  assert.equal(qfRoute.created, false);
  assert.deepEqual(qfRoute.changed, ['g2'], 'same key → the pending sibling group is revised in place');
  const ilRoute = r.routed.find((x) => x.module === 'internal_link');
  assert.equal(ilRoute.created, true);
  const il = svc.get(ilRoute.planId);
  assert.equal(il.module, 'internal_link');
  assert.equal(il.investigation.id, kw.investigation.id);
  assert.equal(il.ctx.site, 'site:5');
  assert.ok(svc.get(kw.id).investigation.plans.some((x) => x.id === il.id), 'siblings know the new Plan');
  // A decided group of a sibling is never overwritten by a routed proposal either.
  await svc.approveGroup(il.id, 'g1', { execute: true });
  const r2 = svc.revise(kw.id, { ...env, plan: { ...env.plan, groups: [env.plan.groups[3]] } }, { conversationId: 'conv-1' });
  assert.deepEqual(r2.routed[0].kept.map((k) => k.group), ['g1']);
  assert.equal(svc.get(il.id).groups.g1.status, 'applied');
});
