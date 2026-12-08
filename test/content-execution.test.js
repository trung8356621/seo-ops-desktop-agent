'use strict';
// V0.5 WP9 — native content execution pipeline over the server `generation` workflow (fake server + fake provider).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ContentExecution, rawOutput } = require('../src/main/adapters/seo-ops/content-execution');

function fakeServer({ eligibility = 'eligible', spec = { any_required: false }, aiVocab = true } = {}) {
  const calls = [];
  const call = async (wf, action, method, data) => {
    calls.push({ action, method, data });
    if (action === 'item') return { task_id: data.task_id, title: 'May balo', article_id: null, document_version: null, eligibility: { state: eligibility, reason: eligibility }, specialized_features: spec };
    if (action === 'step-input') {
      if (data.step === 'vocabulary') return { compiled_prompt: 'P-voc', vocabulary: { ai_step_required: aiVocab, final_markdown: 'internal vocab', internal_vocabulary_snapshot: 'snap' } };
      if (data.step === 'featured_snippet') return { prompts: { featured_snippet: { compiled_prompt: 'P-fs' } } };
      if (data.step === 'post_snippet') return { prompts: { faq: { compiled_prompt: 'P-faq' }, cta: { plan_decision: 'no_placement' } } };
      return { compiled_prompt: `P-${data.step}`, prompt_bundle_sha256: data.step === 'paid_writing' ? 'b'.repeat(64) : undefined };
    }
    if (action === 'submit') return { status: 'saved', article_id: 900, document_version: 1, specialized: null };
    throw new Error(action);
  };
  return { call, calls };
}
const runTask = async ({ prompt, kind }) => ({ conversationId: `c-${kind}`, text: kind === 'content.paid_writing' ? '```markdown\n# Bài viết\nNội dung\n```' : `out:${kind}` });
const wait = async (cx) => { for (let i = 0; i < 100 && cx.status().state === 'running'; i++) await new Promise((r) => setTimeout(r, 5)); return cx.status(); };

test('WP9: Outline → Vocabulary → Paid Writing → specialized → one submit with deterministic request id', async () => {
  const srv = fakeServer({ spec: { any_required: true, fingerprint: 'fp1', featured_snippet: { required: true }, faq: { required: true }, cta: { required: true } } });
  const cx = new ContentExecution({ call: srv.call, runTask });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [11] });
  const st = await wait(cx);
  assert.equal(st.state, 'completed');
  assert.equal(st.items[0].state, 'ready_for_review');
  const steps = srv.calls.filter((c) => c.action === 'step-input').map((c) => c.data.step);
  assert.deepEqual(steps, ['outline', 'vocabulary', 'paid_writing', 'featured_snippet', 'post_snippet']);
  assert.equal(srv.calls.find((c) => c.data.step === 'paid_writing').data.internal_vocabulary_snapshot, 'snap');
  const sub = srv.calls.find((c) => c.action === 'submit').data;
  assert.equal(sub.article_body, '# Bài viết\nNội dung', 'wrapping fence removed');
  assert.deepEqual(Object.keys(sub.specialized).sort(), ['cta', 'faq', 'featured_snippet']);
  assert.equal(sub.specialized.cta.status, 'not_applicable');
  assert.equal(sub.specialized_features_fingerprint, 'fp1');
  assert.match(sub.request_id, /^nm-11-[0-9a-f]{16}$/);
  assert.equal(srv.calls.find((c) => c.data.step === 'post_snippet').data.featured_snippet, 'out:content.featured_snippet');
});

test('WP9: vocabulary AI step skipped when SEO-OPS says the internal vocabulary is sufficient; no specialized when not required', async () => {
  const srv = fakeServer({ aiVocab: false });
  const prompts = [];
  const cx = new ContentExecution({ call: srv.call, runTask: async (r) => { prompts.push(r.kind); return runTask(r); } });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [12] });
  await wait(cx);
  assert.deepEqual(prompts, ['content.outline', 'content.paid_writing']);
  const sub = srv.calls.find((c) => c.action === 'submit').data;
  assert.equal(sub.vocabulary, 'internal vocab');
  assert.equal(sub.specialized, undefined);
});

test('WP9: an already generated item is skipped, never regenerated; one job at a time', async () => {
  const srv = fakeServer({ eligibility: 'generated' });
  const cx = new ContentExecution({ call: srv.call, runTask });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [13] });
  assert.throws(() => cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [14] }), (e) => e.kind === 'conflict');
  const st = await wait(cx);
  assert.equal(st.items[0].state, 'skipped');
  assert.equal(srv.calls.filter((c) => c.action !== 'item').length, 0, 'no prompt compiled, nothing submitted');
  assert.equal(rawOutput('plain'), 'plain');
});
