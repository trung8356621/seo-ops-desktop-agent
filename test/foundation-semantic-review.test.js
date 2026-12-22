'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
const ctx = require('../src/main/adapters/seo-ops/foundation-mapping-context');

const TOPICS = [{ ref: 'topic:1', name: 'Balo laptop' }, { ref: 'topic:2', name: 'Vải dù' }];
const item = (id, extra = {}) => ({ ledger_id: id, ref: `keyword:${1000 + id}`, waiting: true, phrase: `từ khóa ${id}`, decision: 'keep', topic_ref: 'topic:2', codes: ['topic_from_tag_only'], candidate_topic_refs: ['topic:1'], live_target: false, ...extra });
const answer = (rows) => `\`\`\`manager-task\n${rows.map((r) => JSON.stringify(r)).join('\n')}\n\`\`\``;
const basis = 'Tiêu đề trang nói về balo laptop.';

/** A backend that behaves like foundation.auto-allow / propose: an answered row stops waiting. */
function rig(items, reply) {
  const waiting = new Map(items.map((i) => [i.ref, i]));
  const calls = [];
  const tasks = [];
  const f = new Foundation({
    store: () => ({ load: () => null, save: () => {} }),
    call: async (_wf, action, method, data) => {
      calls.push({ action, method, data });
      if (action === 'auto-allow' || action === 'auto-allow-preview') return { applied: action === 'auto-allow', agent_items: [...waiting.values()], agent_review: waiting.size, topics: TOPICS, reason_labels: { topic_from_tag_only: 'Topic được suy từ một Tag' } };
      if (action === 'overview') return { site_context: { company: 'X', industry_context: { name: 'Balo' } } };
      if (action === 'propose') {
        return { results: data.items.map((p) => { waiting.delete(p.ref); return { ref: p.ref, state: p.doubt ? 'evaluated' : p.topic_ref ? 'approved' : 'evaluated', ...(p.doubt ? { semantic: 'parked' } : {}) }; }) };
      }
      return {};
    },
    runTask: async (req) => { tasks.push(req); return { text: await reply(req, tasks.length) }; },
  });
  return { f, calls, tasks, waiting, proposes: () => calls.filter((c) => c.action === 'propose') };
}
const idsOf = (req) => JSON.parse(req.workspaceFiles.find((x) => x.path === 'review-keywords.json').content).items.map((i) => i.id);

describe('Agent semantic review (Keyword Foundation)', () => {
  it('sends the evidence, and turns only usable answers into proposals', () => {
    const items = [1, 2, 3, 4, 5, 6, 7].map((n) => item(n));
    const files = ctx.semanticReviewFiles([item(1, { analysis_text: 'balo laptop', page_title: 'Balo laptop nam' })], { topics: TOPICS, labels: { topic_from_tag_only: 'Từ Tag' } });
    const row = JSON.parse(files[0].content).items[0];
    assert.deepEqual([row.analysis_text, row.page_title, row.proposed.topic.name, row.candidate_topics[0].name, row.codes], ['balo laptop', 'Balo laptop nam', 'Vải dù', 'Balo laptop', ['Từ Tag']]);
    const out = ctx.parseSemanticReview(answer([
      { id: 1, action: 'topic', topic_ref: 'topic:1', confidence: 0.8, basis },
      { id: 2, action: 'keep', confidence: 0.6, basis },
      { id: 3, action: 'unsure', basis },
      { id: 4, action: 'topic', topic_ref: 'topic:99', confidence: 0.9, basis }, // not a Topic of this website
      { id: 5, action: 'topic', topic_ref: 'topic:1', confidence: 0.9, basis: 'ok' }, // no reason given
      { id: 6, action: 'quarantine', basis }, // no certainty given
      { id: 77, action: 'keep', basis },
    ]), items, TOPICS);
    assert.deepEqual(out.proposals.map((p) => [p.ref, p.decision, p.topic_ref || null, !!p.doubt]), [['keyword:1001', 'keep', 'topic:1', false], ['keyword:1002', 'keep', null, false], ['keyword:1003', 'keep', null, true]]);
    assert.ok(out.proposals.every((p) => p.semantic_review.basis === basis));
    assert.deepEqual(out.missing, [4, 5, 6, 7]);
    assert.deepEqual(out.invalid.map((x) => x.reason), ['unknown_topic', 'basis_missing', 'confidence_missing', 'unknown_id']);
  });

  it('the product prompt carries the parent Topic rule and the facts a move depends on', () => {
    const p = ctx.SEMANTIC_REVIEW_PROMPT_V2;
    for (const need of [/broader parent Topic that covers the same product or service AND the same search intent/, /Never a specific Topic of a different product, feature, audience or price segment/, /never "quarantine"/, /nobody is asked/, /owner_history/]) assert.match(p, need);
    const files = ctx.semanticReviewFiles([item(1, { live_target: true, topic_locked: true, owner_history: { state: 'rejected', decision: 'keep', topic_ref: 'topic:2' } }), item(2)], { topics: TOPICS });
    const [a, b] = JSON.parse(files[0].content).items;
    assert.deepEqual([a.is_seo_target, a.topic_locked, a.owner_history], [true, true, { state: 'rejected', decision: 'keep', topic: { ref: 'topic:2', name: 'Vải dù' } }]);
    assert.deepEqual(['is_seo_target', 'topic_locked', 'owner_history'].filter((k) => k in b), []);
  });

  it('works in parts, saves each part, and a run after quota takes only what is left', async () => {
    const items = Array.from({ length: 95 }, (_, i) => item(i + 1));
    let quota = true;
    const r = rig(items, (req, n) => (quota && n === 2 ? 'You have hit your usage limit. Resets in 3h.' : answer(idsOf(req).map((id) => ({ id, action: 'topic', topic_ref: 'topic:1', confidence: 0.8, basis })))));
    const run = () => r.f.semanticReview({ siteId: 2, runRef: 'fnd_x', dataLanguage: 'vi', provider: 'mock' });
    await assert.rejects(run(), /Đã lưu 40\/95/);
    assert.equal(r.waiting.size, 55);
    assert.equal(r.f.taskStatus({ siteId: 2, kind: 'semantic-review' }).status, 'failed');
    quota = false;
    assert.deepEqual(await run(), { total: 55, answered: 55, allowed: 55, kept: 0, parked: 0, owner: 0, left: 0 });
    const asked = r.tasks.flatMap(idsOf);
    assert.equal(asked.length, 95 + 40, 'only the interrupted part is read again');
    assert.deepEqual(await run(), { total: 0, answered: 0, allowed: 0, kept: 0, parked: 0, owner: 0, left: 0 });
    assert.equal(r.tasks.length, 4, 'nothing left: no Provider call');
  });

  it('unanswered Keywords stay with the Agent and are not asked again in the same run', async () => {
    const r = rig([item(1), item(2), item(3)], (req) => answer([{ id: 1, action: 'topic', topic_ref: 'topic:1', confidence: 0.7, basis }, { id: 2, action: 'unsure', basis }]));
    const report = await r.f.semanticReview({ siteId: 2, runRef: 'fnd_x', provider: 'mock' });
    assert.deepEqual(report, { total: 3, answered: 2, allowed: 1, kept: 0, parked: 1, owner: 0, left: 1 });
    assert.deepEqual([[...r.waiting.keys()], r.tasks.length], [['keyword:1003'], 1]);
  });

  it('after a Survey it never applies the policy to an older backlog', async () => {
    const r = rig([item(1), item(2, { waiting: false })], (req) => answer(idsOf(req).map((id) => ({ id, action: 'keep', basis }))));
    await r.f.semanticReview({ siteId: 2, runRef: 'fnd_x', provider: 'mock', settle: false });
    assert.equal(r.calls.some((c) => c.action === 'auto-allow'), false);
    assert.deepEqual(r.proposes().flatMap((c) => c.data.items.map((p) => p.ref)), ['keyword:1001']);
  });

  it('Prepare shows Agent work apart from Owner work', async () => {
    const m = await import('../src/renderer/views/prepare/v2/model.mjs');
    const plan = m.autoAllowPlan({ applied: false, auto_allowed: 160, corrected: 4, agent_review: 53, exceptions: 3, by_reason: { doubt: 1 }, agent_by_reason: { too_broad: 1, topic_from_tag_only: 12 }, reason_labels: { too_broad: 'Quá rộng', topic_from_tag_only: 'Từ Tag' } });
    assert.deepEqual([plan.handled, plan.corrected, plan.agent, plan.exceptions, plan.agentReasons.map((x) => x.count)], [164, 4, 53, 3, [12, 1]]);
    const q = m.kfCounts({}, { topic: { pending_agent: 50, pending_owner: 1 }, quarantine: { pending_agent: 3, pending_owner: 2 }, doubt: { pending_agent: 1 }, parked: { total: 4 } }, { total: 3 });
    assert.deepEqual([q.agentPending, q.ownerPending, q.parked], [54, 3, 4]);
  });
});
