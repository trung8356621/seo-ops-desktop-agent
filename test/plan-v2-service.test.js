'use strict';
// V0.4 WP2/WP3/WP5/WP6/WP9 — Plan V2 lifecycle with a fake SEO-OPS adapter (no network, temp store only).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const C = require('../src/main/core/output/output-v2');
const { PlanV2Service } = require('../src/main/core/plans/plan-v2');
const { JsonStore } = require('../src/main/core/store/json-store');
const { ManagerService, ledgerKeyOf } = require('../src/main/manager-service');
const BENCH = require('./fixtures/plan-v2/benchmark-r2.json');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'plan-v2-'));
const ledgerOf = (refs) => { const l = { keyword: new Set(), topic: new Set(), article: new Set() }; refs.forEach((r) => l[r.split(':')[0]] && l[r.split(':')[0]].add(r)); return l; };
const ctxOf = (b, refs = b.ledger) => ({ site: b.site, dataLanguage: b.data_language, bindings: b.bindings, ledger: ledgerOf(refs), next: { keyword: { resource: 'keyword_inventory', page: 2 } } });

function fakeAdapter() {
  const calls = { apply: [], hydrate: [], contentPlan: [], quickFix: [] };
  return {
    calls,
    async planV2Hydrate({ refs }) {
      calls.hydrate.push(refs);
      return { records: Object.fromEntries(refs.map((r) => [r, { original: r.startsWith('article:') ? { title: r, url: `https://x.test/${r}`, published_at: '2025-05-01 00:00:00' } : { phrase: r }, impact: { direct: [], indirect: [], direct_count: 0, indirect_count: 0 } }])), unavailable: [] };
    },
    async planV2Apply(req) {
      calls.apply.push(req);
      return { results: req.items.map((i, n) => ({ ref: i.ref, state: n === 0 && req.action === 'keyword.exclude' && calls.apply.length === 1 ? 'rejected' : 'applied' })) };
    },
    async planV2ContentPlan(req) {
      calls.contentPlan.push(req);
      const [first, ...rest] = req.candidates;
      return { plan: { plan_ref: 'cp_x', items: rest.map((c) => ({ ref: c.ref })) }, rejected: first ? [{ ref: first.ref, reason: 'quarantined_or_excluded' }] : [] };
    },
    async planV2QuickFixStart(req) {
      calls.quickFix.push(req);
      return { run: { run_ref: 'qf_1', status: 'queued' }, items: req.items.flatMap((i) => i.fixes.map((f) => ({ ref: i.ref, operation: f, state: 'queued' }))) };
    },
  };
}

function b1Plan() {
  const b = BENCH['B1-r1'];
  const v = C.validate(b.answer, ctxOf(b));
  assert.equal(v.ok, true);
  return { b, env: v.envelope, ctx: ctxOf(b) };
}

test('create stores a validated decision in its own store; view hydrates originals + system coverage with next page', async () => {
  const adapter = fakeAdapter();
  const svc = new PlanV2Service({ store: new JsonStore(tmp()), adapter });
  const { env, ctx } = b1Plan();
  const rec = svc.create(env, { ctx, origin: { conversationId: 'c1', provider: 'agy' }, attempts: [{ ok: true, issues: [] }] });
  assert.equal(rec.status, 'draft');
  assert.throws(() => svc.create({ ...env, kind: 'analysis', plan: undefined }, { ctx }), /validated decision/);
  await svc.hydrate(rec.id);
  const view = svc.view(rec.id).view;
  const g = view.groups[0];
  assert.equal(g.coverage.total, 3741);
  assert.equal(g.coverage.status, 'incomplete');
  assert.deepEqual(g.coverage.next, { resource: 'keyword_inventory', page: 2 });
  assert.ok(g.items.every((i) => i.resolved && i.original));
  assert.equal(svc.list()[0].format, 'v2');
});

test('approval is per group, partial (only selected refs), registry-routed, batched by 100 and revalidated server-side', async () => {
  const adapter = fakeAdapter();
  const svc = new PlanV2Service({ store: new JsonStore(tmp()), adapter });
  const { env, ctx } = b1Plan();
  const rec = svc.create(env, { ctx });
  const ex = rec.plan.groups.find((g) => g.action === 'keyword.exclude');
  const keep = ex.items.slice(1).map((i) => i.ref);
  svc.setSelection(rec.id, ex.id, keep);
  const r = await svc.approveGroup(rec.id, ex.id, { hash: rec.hash });
  assert.equal(adapter.calls.apply[0].action, 'keyword.exclude');
  assert.deepEqual(adapter.calls.apply[0].items.map((i) => i.ref), keep, 'only the selected records');
  assert.equal(r.group.status, keep.length > 1 ? 'partially_applied' : 'failed', 'a rejected item is reported, the others applied');
  if (r.group.status !== 'failed') await assert.rejects(svc.approveGroup(rec.id, ex.id, {}), /already/); // a failed group may be retried
  await assert.rejects(svc.approveGroup(rec.id, rec.plan.groups[1].id, { hash: 'stale' }), /plan changed/);
  const other = rec.plan.groups.find((g) => g.id !== ex.id);
  svc.rejectGroup(rec.id, other.id, 'not now');
  assert.equal(svc.get(rec.id).groups[other.id].status, 'rejected');

  // 250 items → 3 backend calls of ≤100 (technical batches, not a group limit).
  const big = JSON.parse(JSON.stringify(env));
  const refs = Array.from({ length: 250 }, (_, i) => `keyword:${900000 + i}`);
  big.plan.groups = [{ ...env.plan.groups[0], id: 'gbig', key: 'big', action: 'keyword.keep', evaluated: 250, items: refs.map((ref) => ({ ref, relevance: 'direct', reason: 'x' })) }];
  const recBig = svc.create(big, { ctx: { ...ctx, ledger: ledgerOf(refs) } });
  adapter.calls.apply.length = 0;
  const rb = await svc.approveGroup(recBig.id, 'gbig', {});
  assert.deepEqual(adapter.calls.apply.map((c) => c.items.length), [100, 100, 50]);
  assert.equal(rb.group.status, 'applied');
  assert.equal(rb.group.result.apply.applied, 250);
});

test('Content Plan handoff sends the exact approved records with preserved proposals; rejections are reported, never substituted', async () => {
  const adapter = fakeAdapter();
  const svc = new PlanV2Service({ store: new JsonStore(tmp()), adapter });
  const b = BENCH['B2-r2'];
  const v = C.validate(b.answer, ctxOf(b));
  assert.equal(v.ok, true, JSON.stringify(v.issues.slice(0, 3)));
  const rec = svc.create(v.envelope, { ctx: ctxOf(b) });
  const g = rec.plan.groups.find((x) => x.action === 'article.rewrite' && x.items.length > 1);
  assert.ok(g, 'benchmark has a rewrite group');
  await svc.approveGroup(rec.id, g.id, {});
  const out = await svc.handoffContentPlan(rec.id, g.id);
  const sent = adapter.calls.contentPlan[0].candidates;
  assert.deepEqual(sent.map((c) => c.ref), g.items.map((i) => i.ref));
  assert.ok(sent.every((c) => ['rewrite', 'full_rewrite'].includes(c.treatment) && c.proposal && !('urgency' in c.proposal)));
  const st = out.plan.groups[g.id];
  assert.equal(st.status, 'handed_off');
  assert.equal(st.result.outcome.rejected[0].reason, 'quarantined_or_excluded');
  assert.equal(st.result.outcome.accepted.length, g.items.length - 1);
  // O6: enrichment only for the records that entered the Content Plan.
  assert.deepEqual(adapter.calls.apply.at(-1).items.map((i) => i.ref), g.items.slice(1).map((i) => i.ref));
});

test('Quick Fix: approval stores the selection only; the batch starts on an explicit action', async () => {
  const adapter = fakeAdapter();
  const svc = new PlanV2Service({ store: new JsonStore(tmp()), adapter });
  const b = BENCH['B2-r2'];
  const env = JSON.parse(JSON.stringify(C.validate(b.answer, ctxOf(b)).envelope));
  const art = b.ledger.filter((r) => r.startsWith('article:')).slice(0, 2);
  env.plan.groups = [{ id: 'gq', key: 'quick', title: 'Sửa nhanh', problem: 'Thiếu FAQ', direction: 'Thêm FAQ', item_type: 'article', action: 'article.quick_fix', population: Object.keys(b.bindings)[0], evaluated: 2, method: 'x',
    items: art.map((ref) => ({ ref, relevance: 'direct', proposed: { fixes: ['faq', 'meta'], meta: { meta_description: 'Mô tả mới' } }, reason: 'x' })) }];
  const bindings = { [env.plan.groups[0].population]: { label: 'Bài', item_type: 'article', total: 100 } };
  const rec = svc.create(env, { ctx: { ...ctxOf(b), bindings } });
  await svc.approveGroup(rec.id, 'gq', {});
  assert.equal(adapter.calls.quickFix.length, 0, 'nothing runs on approval');
  assert.equal(svc.get(rec.id).groups.gq.status, 'approved');
  const r = await svc.startQuickFix(rec.id, 'gq');
  assert.deepEqual(adapter.calls.quickFix[0].items.map((i) => i.fixes), [['faq', 'meta'], ['faq', 'meta']]);
  assert.equal(r.plan.groups.gq.status, 'handed_off');
  assert.equal(r.plan.groups.gq.result.outcome.quickFixRun.run_ref, 'qf_1');
});

test('continuation batch merges by group key and ref without loss; conflicts are rejected', () => {
  const svc = new PlanV2Service({ store: new JsonStore(tmp()), adapter: fakeAdapter() });
  const b = BENCH['L200-r1'];
  const delivered = [...b.batch_refs[0]];
  const v1 = C.validate(b.batches[0], ctxOf(b, delivered));
  const rec = svc.create(v1.envelope, { ctx: ctxOf(b, delivered) });
  delivered.push(...b.batch_refs[1]);
  const v2 = C.validate(b.batches[1], ctxOf(b, delivered));
  const m = svc.mergeBatch(rec.id, v2.envelope, { ctx: ctxOf(b, b.batch_refs[1]) });
  assert.equal(m.ok, true);
  const refs = m.plan.plan.groups.flatMap((g) => g.items.map((i) => i.ref));
  assert.equal(new Set(refs).size, 200);
  assert.equal(m.plan.batches, 2);
  assert.equal(m.plan.ctx.ledger.keyword.length + (m.plan.ctx.ledger.article || []).length + (m.plan.ctx.ledger.topic || []).length >= 200, true, 'ledger accumulates across batches');
});

test('ManagerService: validation context = backend ledger + prepared context + explicit prompt refs; contract in agent context', async () => {
  const seen = [];
  const adapter = {
    id: 'seo-ops', resourceType: 'site',
    view: () => ({ connected: true, resources: [{ ref: 'site:5', label: 'x' }] }),
    async planV2Context(req) {
      seen.push(req);
      return { bindings: { 'keywords.all': { label: 'Từ khóa', item_type: 'keyword', total: 10 } }, semantic: { groups: [{ ref: 'keyword_group:3', name: 'Balo', size: 4 }], topics: [], groups_total: 1, topics_total: 0, limit: 150 },
        ledger: { reads: 2, types: { keyword: { refs: ['keyword:1', 'keyword:2'], count: 2, next: { resource: 'keyword_inventory', page: 2 }, sources: { mcp: 2 } } } } };
    },
    readBinding: async () => ({ status: 'unavailable' }),
    defaultTemplates: () => [],
    bindings: () => [],
    writeContracts: () => [],
    skillProfile: null,
  };
  const m = new ManagerService({ adapter, rootDir: tmp(), profileId: () => 'p1' });
  const ctx = await m.planV2ValidationContext({ siteId: 5, dataLanguage: 'vi', conversationId: 'c_9', prompt: 'Xem lại article:77 và keyword:2', prepared: { evidence: [{ keyword_ref: 'keyword:3' }] } });
  assert.equal(seen[0].ledgerKey, ledgerKeyOf('c_9'));
  assert.deepEqual([...ctx.ledger.keyword].sort(), ['keyword:1', 'keyword:2', 'keyword:3']);
  assert.deepEqual([...ctx.ledger.article], ['article:77']);
  assert.equal(ctx.bindings['request.records'].total, 2);
  assert.deepEqual(ctx.next.keyword, { resource: 'keyword_inventory', page: 2 });
  const text = await m.agentContext({ siteId: 5, dataLanguage: 'vi', conversationId: 'c_9' });
  assert.match(text, /native-manager\.output\.v2/);
  assert.match(text, /keyword_group:3/);
  assert.match(text, /ALREADY READ IN THIS CONVERSATION \(system ledger\): keyword 2/);
});

test('SessionService.processPlanV2: invalid answer → exactly one correction turn in the same session; still invalid → no plan, raw kept', async () => {
  const { SessionService } = require('../src/main/session-service');
  const b = BENCH['B1-r1'];
  const ctx = ctxOf(b);
  const created = [];
  const prompts = [];
  const manager = {
    planV2Supported: () => true,
    planV2ValidationContext: async () => ctx,
    createPlanV2: (env, o) => { created.push({ env, o }); return { record: { id: 'plan2_x', revision: 1, batches: 1, plan: env.plan }, merged: false, issues: [] }; },
    planV2: async () => null,
  };
  const make = (replies) => {
    const svc = Object.create(SessionService.prototype);
    svc.emit = () => {};
    svc.manager = manager;
    const turn = { provider: 'agy', siteId: 5, dataLanguage: 'vi', sessionId: 's1', text: '' };
    svc.runtime = async () => ({ prompt: async (sid, text) => { prompts.push({ sid, text }); turn.text += replies.shift(); return 'end_turn'; } });
    return { svc, turn };
  };
  const bad = b.answer.replace('"keyword.exclude"', '"keyword.merge_into"');

  // 1) invalid → corrected → plan created, both attempts recorded
  let { svc, turn } = make([b.answer]);
  turn.text = bad;
  await svc.processPlanV2({ id: 'c1' }, turn, 'q');
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].sid, 's1', 'same provider session');
  assert.match(prompts[0].text, /unknown action "keyword.merge_into"/);
  assert.equal(turn.planV2.ok, true);
  assert.equal(created[0].o.attempts.length, 2);
  assert.equal(turn.planV2.blocks[0].type, 'plan_v2');

  // 2) invalid twice → readable failure, no plan, raw answers kept
  prompts.length = 0; created.length = 0;
  ({ svc, turn } = make([bad]));
  turn.text = bad;
  await svc.processPlanV2({ id: 'c2' }, turn, 'q');
  assert.equal(prompts.length, 1, 'only one correction turn');
  assert.equal(created.length, 0, 'no plan');
  assert.equal(turn.planV2.ok, false);
  assert.equal(turn.planV2.raw.length, 2);
  assert.match(turn.planV2.blocks[0].text, /Chưa tạo Plan/);
  assert.match(turn.planV2.blocks[0].text, /Chạy lại/);
  assert.doesNotMatch(turn.planV2.blocks[0].text, /[{}]|schema/, "concise, no raw JSON in the user-facing error");

  // 3) valid first time → no correction
  prompts.length = 0;
  ({ svc, turn } = make([]));
  turn.text = b.answer;
  await svc.processPlanV2({ id: 'c3' }, turn, 'q');
  assert.equal(prompts.length, 0);
  assert.equal(turn.planV2.ok, true);
});

test('V0.4 stabilization: approved SEO Strategy Assessment Skill is injected into the Plan V2 contract (versioned), without record-specific rules', async () => {
  const { skillProfile } = require('../src/main/adapters/seo-ops/skills');
  const adapter = {
    id: 'seo-ops', resourceType: 'site',
    view: () => ({ connected: true, resources: [{ ref: 'site:5', label: 'x' }] }),
    async planV2Context() { return { bindings: { 'keywords.all': { label: 'Từ khóa', item_type: 'keyword', total: 10 } }, semantic: null, ledger: { reads: 0, types: {} } }; },
    readBinding: async () => ({ status: 'unavailable' }),
    defaultTemplates: () => [], bindings: () => [], writeContracts: () => [],
    skillProfile,
  };
  const m = new ManagerService({ adapter, rootDir: tmp(), profileId: () => 'p1' });
  const s = m.assessmentSkill();
  assert.equal(s.skill, 'seo-strategy-assessment');
  assert.equal(s.version, 1);
  const text = await m.agentContext({ siteId: 5, dataLanguage: 'vi', conversationId: 'c_1' });
  assert.ok(text.includes(`ASSESSMENT SKILL "SEO Strategy Assessment" v1 (${s.hash})`));
  assert.match(text, /Limited không phải loại bỏ/);
  assert.match(text, /lý do kinh doanh cụ thể/);
  assert.doesNotMatch(text.slice(text.indexOf('ASSESSMENT SKILL')), /keyword:\d+/, 'no hard-coded records in the methodology');
  // A Manager revision (approved) replaces the injected text; history keeps v1.
  const reg = m.ctx().skills;
  const cur = reg.get('seo-strategy-assessment');
  const r = reg.revise('seo-strategy-assessment', { content: { ...cur.revisions[0].content, knowledge: `${cur.revisions[0].content.knowledge}\nGhi chú Manager.` }, note: 'test' });
  const draft = r.skill.revisions.find((x) => x.version === r.version);
  reg.evaluate('seo-strategy-assessment', draft.version);
  reg.approve('seo-strategy-assessment', draft.version, draft.content_hash);
  assert.equal(m.assessmentSkill().version, 2);
  assert.match(await m.agentContext({ siteId: 5, dataLanguage: 'vi', conversationId: 'c_1' }), /v2 .*\n[\s\S]*Ghi chú Manager\./);
});

test('B-69: request.records coverage counts only the named records of the group type (never "read 23/19")', () => {
  const env = { schema: 'native-manager.output.v2', kind: 'decision', scope: { site: 'site:5', data_language: 'vi' }, summary: 's',
    plan: { title: 't', objective: 'o', groups: [{ id: 'g1', title: 'g', problem: 'p', direction: 'd', item_type: 'keyword', action: 'keyword.limit', population: 'request.records', evaluated: 2, method: 'm',
      items: [{ ref: 'keyword:1', relevance: 'limited', reason: 'r' }, { ref: 'keyword:2', relevance: 'limited', reason: 'r' }] }] } };
  const ctx = { bindings: { 'request.records': { label: 'req', item_type: null, total: 3, refs: ['keyword:1', 'keyword:2', 'article:9'] } },
    ledger: { keyword: new Set(['keyword:1', 'keyword:2', 'keyword:7', 'keyword:8']), topic: new Set(), article: new Set() } };
  const h = C.hydrate(env, { lookup: () => ({}) }, ctx);
  assert.equal(h.plan.groups[0].coverage.total, 2);
  assert.equal(h.plan.groups[0].coverage.retrieved, 2);
  assert.match(h.plan.groups[0].coverage.text, /Đã đọc 2\/2/);
});
