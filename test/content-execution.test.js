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

test('gen bài: isolated workspace, trial run saves nothing, the real run reuses its steps and records metrics', async () => {
  const srv = fakeServer();
  const kv = new Map();
  const store = { load: (k) => kv.get(k) || null, save: (k, v) => kv.set(k, JSON.parse(JSON.stringify(v))) };
  const reqs = [];
  const run = async (r) => { reqs.push(r); return { ...(await runTask(r)), metrics: { totalMs: 1000, promptUsage: { inputTokens: 10, cachedReadTokens: 5, outputTokens: 20, thoughtTokens: 2 } } }; };
  const cx = new ContentExecution({ call: srv.call, runTask: run, store });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'deepseek-harness', taskIds: [21], save: false });
  let st = await wait(cx);
  assert.equal(st.items[0].state, 'drafted');
  assert.equal(srv.calls.some((c) => c.action === 'submit'), false, 'a trial writes nothing to SEO-OPS');
  assert.ok(reqs.every((r) => r.workspaceScope === 'content'), 'providers without tools need an isolated task');
  assert.deepEqual([st.items[0].metrics.calls, st.items[0].metrics.inputTokens, st.items[0].metrics.cachedTokens, st.items[0].metrics.outputTokens], [3, 30, 15, 66]);

  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'deepseek-harness', taskIds: [21] });
  st = await wait(cx);
  assert.equal(st.items[0].state, 'ready_for_review');
  assert.equal(reqs.length, 3, 'no step is paid twice');
  assert.equal(st.items[0].metrics.reusedSteps, 3);
  assert.deepEqual(kv.get('draft-21'), { steps: {} }, 'cleared once SEO-OPS has the article');
});

test('gen bài: network failure on save keeps the steps, a refused article is written again', async () => {
  for (const [kind, again] of [['offline', 0], ['validation', 3]]) {
    const srv = fakeServer();
    let fail = true;
    const call = (wf, action, m, d) => (action === 'submit' && fail ? Promise.reject(Object.assign(new Error('x'), { kind })) : srv.call(wf, action, m, d));
    const kv = new Map();
    let n = 0;
    const cx = new ContentExecution({ call, runTask: (r) => { n++; return runTask(r); }, store: { load: (k) => kv.get(k) || null, save: (k, v) => kv.set(k, JSON.parse(JSON.stringify(v))) } });
    cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [22] });
    assert.equal((await wait(cx)).items[0].state, 'failed');
    fail = false;
    cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [22] });
    assert.equal((await wait(cx)).items[0].state, 'ready_for_review');
    assert.equal(n, 3 + again, kind);
  }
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

test('gen bài: a refused CTA is corrected once by the Agent; refused again, the article is saved without it', async () => {
  for (const [bad, expected] of [[1, 'completed'], [2, 'failed']]) {
    const srv = fakeServer({ spec: { any_required: true, fingerprint: 'fp', cta: { required: true } } });
    const bodies = [];
    let refusals = 0;
    const call = async (wf, action, method, data) => {
      if (action === 'step-input' && data.step === 'post_snippet') return { prompts: { cta: { plan_decision: 'generate', compiled_prompt: 'P-cta', cta_plan_sha256: 'x' } } };
      if (action === 'submit') {
        bodies.push(data);
        if (refusals++ < bad) throw Object.assign(new Error('SPECIALIZED_OUTPUT_INVALID: specialized.cta.output — cta_001:missing_shortcode'), { kind: 'rejected' });
      }
      return srv.call(wf, action, method, data);
    };
    const asked = [];
    const cx = new ContentExecution({ call, runTask: async (r) => { asked.push(r); return { conversationId: 'c', text: `${r.kind}#${asked.length}` }; } });
    cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'x', taskIds: [21] });
    const st = await wait(cx);
    assert.equal(st.items[0].state, 'ready_for_review');
    assert.deepEqual(asked.map((r) => r.kind), ['content.outline', 'content.vocabulary', 'content.paid_writing', 'content.cta', 'content.cta'], 'the article is not written again');
    assert.match(asked[4].prompt, /missing_shortcode[\s\S]*\[website\][\s\S]*content\.cta#4/);
    assert.equal(bodies.at(-1).specialized.cta.status, expected);
    assert.equal(new Set(bodies.map((b) => b.request_id)).size, bodies.length, 'every different submission has its own request id');
    assert.equal(new Set(bodies.map((b) => b.article_body)).size, 1);
  }
});

test('gen bài: the application closed while writing: the job reads as interrupted and the next run reuses the finished steps', async () => {
  const kv = new Map();
  const store = { load: (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), save: (k, v) => kv.set(k, JSON.stringify(v)) };
  const srv = fakeServer();
  let hang = true;
  const kinds = [];
  const run = async (r) => { kinds.push(r.kind); if (hang && r.kind === 'content.paid_writing') return new Promise(() => {}); return runTask(r); };
  const before = new ContentExecution({ call: srv.call, runTask: run, store });
  before.start({ siteId: 5, dataLanguage: 'vi', provider: 'x', taskIds: [31, 32] });
  for (let i = 0; i < 100 && !kinds.includes('content.paid_writing'); i++) await new Promise((r) => setTimeout(r, 5));
  const after = new ContentExecution({ call: srv.call, runTask: run, store });
  const st = after.status();
  assert.equal(st.state, 'interrupted');
  assert.deepEqual(st.items.map((i) => [i.state, i.error.kind]), [['cancelled', 'interrupted'], ['cancelled', 'interrupted']]);
  hang = false;
  kinds.length = 0;
  after.start({ siteId: 5, dataLanguage: 'vi', provider: 'x', taskIds: [31] });
  assert.equal((await wait(after)).items[0].state, 'ready_for_review');
  assert.deepEqual(kinds, ['content.paid_writing']);
});

test('gen bài: the Agent knows the website, the introduction marker never reaches the article, a runtime start that times out is tried once more', async () => {
  const srv = fakeServer();
  const call = async (wf, action, method, data) => {
    const r = await srv.call(wf, action, method, data);
    return action === 'item' ? { ...r, website: { domain: 'congtybalo.com', direction: 'Website chuyên về balo đồng phục', strategy: ['Balo trường học'] } } : r;
  };
  const prompts = [];
  let timeouts = 1;
  const cx = new ContentExecution({ call, runTask: async (r) => {
    if (r.kind === 'content.outline' && timeouts-- > 0) throw Object.assign(new Error('start timed out after 30000 ms'), { kind: 'timeout' });
    prompts.push(r.prompt);
    return { conversationId: 'c', text: r.kind === 'content.paid_writing' ? 'SEO title: X\n\n**[MỞ BÀI — KHÔNG HEADING]**\n\nMở bài thật.\n\n## Mục 1\nNội dung' : 'out' };
  } });
  cx.start({ siteId: 2, dataLanguage: 'vi', provider: 'x', taskIds: [41] });
  assert.equal((await wait(cx)).items[0].state, 'ready_for_review');
  for (const p of prompts) assert.match(p, /congtybalo\.com[\s\S]*balo đồng phục[\s\S]*- Balo trường học/);
  assert.equal(srv.calls.find((c) => c.action === 'submit').data.article_body, 'SEO title: X\n\nMở bài thật.\n\n## Mục 1\nNội dung');
});

test('Rewrite: the existing article reaches Outline and Paid Writing once each; new articles and other steps never get one', async () => {
  const src = { title: 'Mẹo tẩy mực', url: 'https://w.test/tay-muc/', focus_keyword: 'tẩy mực', meta_description: 'Meta cũ', reason: 'Thiếu H2', content: '## Cồn\n\nXưởng dùng [cồn](https://w.test/con/) OLD-BODY', content_truncated: false, unverified_links: ['https://w.test/con/'], performance: { scope: 'website_queries', days: 90, queries: [{ query: 'tẩy mực cặp vải', impressions: 92, clicks: 0, position: 14 }] } };
  const srv = fakeServer({ spec: { any_required: true, faq: { required: true } } });
  const call = async (wf, action, method, data) => { const r = await srv.call(wf, action, method, data); return action === 'item' && data.task_id === 31 ? { ...r, article_id: 5, document_version: 2, rewrite_source: src } : r; };
  const seen = [];
  const cx = new ContentExecution({ call, runTask: async (r) => { seen.push(r); return runTask(r); } });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [31, 32] });
  const st = await wait(cx);
  assert.deepEqual(seen.map((r) => [r.kind.slice(8), r.prompt.split('OLD-BODY').length - 1]), [['outline', 1], ['vocabulary', 0], ['paid_writing', 1], ['faq', 0], ['outline', 0], ['vocabulary', 0], ['paid_writing', 0], ['faq', 0]]);
  for (const s of ['https://w.test/tay-muc/', 'Meta cũ', 'Thiếu H2', 'tẩy mực cặp vải: 92 impressions', 'not measured for this page']) assert.ok(seen[0].prompt.includes(s), s);
  const head = (r) => r.prompt.slice(0, r.prompt.indexOf('OLD ARTICLE>>>'));
  assert.equal(head(seen[0]), head(seen[2]), 'the shared part comes first, so it can be cached');
  assert.deepEqual([!!st.items[0].source, st.items[1].source], [true, null]);
  assert.equal(JSON.stringify(st).includes('OLD-BODY'), false);
  assert.equal(srv.calls.some((c) => 'regenerate_existing' in c.data), false);
});

test('Rewrite: with confirmed business facts the old article is no source for them; without, every prompt stays as it was', async () => {
  const src = { title: 'T', url: 'https://w.test/a/', content: 'Xưởng có hơn 10 năm kinh nghiệm.', reason: 'cũ' };
  const go = async (facts) => {
    const srv = fakeServer();
    const call = async (wf, action, m, d) => { const r = await srv.call(wf, action, m, d); return action === 'item' ? { ...r, rewrite_source: src, ...facts } : action === 'step-input' ? { ...r, ...facts } : r; };
    const seen = {};
    const cx = new ContentExecution({ call, runTask: async (r) => { seen[r.kind.slice(8)] = r.prompt; return runTask(r); } });
    cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [31] });
    await wait(cx);
    return { seen, submit: srv.calls.find((c) => c.action === 'submit').data, notice: cx.status().items[0].notice };
  };
  const [bound, unbound, before] = [await go({ business_facts: 'hop-phat@3' }), await go({ business_facts: null }), await go({})];
  assert.deepEqual(['outline', 'vocabulary', 'paid_writing'].map((s) => bound.seen[s].includes('the approved business facts in the task below decide')), [true, false, true]);
  assert.equal(bound.submit.business_facts, 'hop-phat@3', 'the article records which version it was written with');
  assert.deepEqual(unbound.seen, before.seen);
  assert.equal('business_facts' in unbound.submit, false);
  // Written without facts: the job says whether nobody confirmed any or they could not be read; nothing for an older backend.
  assert.deepEqual([bound.notice, before.notice], [null, null]);
  assert.match((await go({ business_facts: null, business_facts_state: 'none' })).notice, /chưa có dữ kiện doanh nghiệp/);
  assert.match((await go({ business_facts: null, business_facts_state: 'unreadable' })).notice, /Chưa đọc được dữ kiện doanh nghiệp/);
});

test('Product (Case Study): Outline and Paid Writing know it is a design on offer, or a page to keep; an article never does', async () => {
  const srv = fakeServer();
  const call = async (wf, action, method, data) => {
    const r = await srv.call(wf, action, method, data);
    if (action !== 'item') return r;
    if (data.task_id === 61) return { ...r, content_type: 'product' };
    return data.task_id === 62 ? { ...r, content_type: 'product', article_id: 5, document_version: 2, rewrite_source: { title: 'x', content: 'OWN PAGE' } } : { ...r, content_type: 'article' };
  };
  const seen = [];
  const cx = new ContentExecution({ call, runTask: async (r) => { seen.push(r); return runTask(r); } });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [61, 62, 63] });
  await wait(cx);
  const of = (kind) => seen.filter((r) => r.kind === 'content.' + kind).map((r) => [r.prompt.includes('new design on offer'), r.prompt.includes('Never invent a real project, customer')]);
  assert.deepEqual(of('outline'), [[true, true], [false, true], [false, false]]);
  assert.deepEqual(of('paid_writing'), of('outline'));
  assert.ok(of('vocabulary').every(([facts, rule]) => !facts && !rule));
});

test('Writing again: one item, explicit, with the reason in the prompt and the flag on every call', async () => {
  const srv = fakeServer();
  const seen = [];
  const cx = new ContentExecution({ call: srv.call, runTask: async (r) => { seen.push(r); return runTask(r); } });
  assert.throws(() => cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [1, 2], regenerate: true }), /một bài/);
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [41], regenerate: true, note: 'Bản cũ viết về ghế ngồi' });
  const st = await wait(cx);
  assert.equal(st.items[0].state, 'ready_for_review');
  assert.ok(srv.calls.every((c) => c.data.regenerate_existing));
  assert.deepEqual(seen.map((r) => r.prompt.includes('Bản cũ viết về ghế ngồi')), [true, false, true]);
});

test('Rewrite: an article that mentions "bài gốc" to its reader is corrected once before it is saved', async () => {
  const srv = fakeServer();
  const call = async (wf, action, method, data) => { const r = await srv.call(wf, action, method, data); return action === 'item' ? { ...r, article_id: 5, document_version: 2, rewrite_source: { title: 'x', content: 'y' } } : r; };
  let n = 0;
  const seen = [];
  const cx = new ContentExecution({ call, runTask: async (r) => { if (r.kind !== 'content.paid_writing') return runTask(r); seen.push(r.prompt); n += 1; return { conversationId: `c${n}`, text: n === 1 ? '# Bài\nDùng cồn. Cách từ bài gốc vẫn phù hợp.' : '# Bài\nDùng cồn. Cách này phù hợp với vải.' }; } });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [51] });
  await wait(cx);
  assert.equal(seen.length, 2);
  assert.ok(seen[1].includes('Cách từ bài gốc vẫn phù hợp'));
  assert.equal(srv.calls.find((c) => c.action === 'submit').data.article_body, '# Bài\nDùng cồn. Cách này phù hợp với vải.');
});

test('Writing: a table with empty cells is corrected once; rows still empty never reach the article', async () => {
  const table = (rows) => `# Bài\n\nMở.\n\n| Tiêu chí | Tay | Máy |\n|---|:-:|---|\n${rows.join('\n')}\n\nKết.`;
  const run = async (answers) => {
    const srv = fakeServer();
    const seen = [];
    const cx = new ContentExecution({ call: srv.call, runTask: async (r) => { if (r.kind !== 'content.paid_writing') return runTask(r); seen.push(r.prompt); return { conversationId: 'c', text: answers[seen.length - 1] }; } });
    cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [51] });
    await wait(cx);
    return { turns: seen.length, asked: seen[1] || '', body: srv.calls.find((c) => c.action === 'submit').data.article_body };
  };
  const blank = table(['| An toàn | | |', '| Thời gian | | |']);
  const full = table(['| An toàn | Cao | Trung bình |', '| Thời gian | Lâu | Nhanh |']);
  const fixed = await run([blank, full]);
  assert.deepEqual([fixed.turns, fixed.asked.includes('empty cells'), fixed.body], [2, true, full]);
  assert.equal((await run([full])).turns, 1);
  assert.equal((await run([blank, table(['| An toàn | Cao | Trung bình |', '| Thời gian | | |'])])).body, table(['| An toàn | Cao | Trung bình |']));
  assert.equal((await run([blank, blank])).body.includes('|'), false);
  assert.ok((await run([blank, blank])).body.endsWith('Kết.'));
});

test('Rewrite: internal links that were all dropped are asked back once; an image is used one time', async () => {
  const src = { title: 'x', url: 'https://w.test/giat/', content: 'A [gia công](https://w.test/gia-cong/) [chủ](https://w.test/) [cũ](https://w.test/xoa/) [ngoài](https://o.test/a/) ![i](https://w.test/i.jpg)', unverified_links: ['https://w.test/xoa/'] };
  const run = async (answers) => {
    const srv = fakeServer();
    const call = async (wf, action, method, data) => { const r = await srv.call(wf, action, method, data); return action === 'item' ? { ...r, article_id: 5, document_version: 2, rewrite_source: src } : r; };
    const seen = [];
    const cx = new ContentExecution({ call, runTask: async (r) => { if (r.kind !== 'content.paid_writing') return runTask(r); seen.push(r.prompt); return { conversationId: 'c', text: answers[seen.length - 1] }; } });
    cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [51] });
    await wait(cx);
    return { seen, body: srv.calls.find((c) => c.action === 'submit').data.article_body };
  };
  const img = '![i](https://w.test/i.jpg)';
  const none = `# Bài\n\nMột.\n\n${img}\n\nHai.\n\n${img}\n\nBa.`;
  const r = await run([none, none]);
  assert.equal(r.seen.length, 2);
  assert.match(r.seen[1], /does not fit: https:\/\/w\.test\/gia-cong\/\n/);
  assert.equal(r.body, `# Bài\n\nMột.\n\n${img}\n\nHai.\n\nBa.`, 'no link is forced in');
  assert.equal((await run(['Xem [gia công](https://w.test/gia-cong/).'])).seen.length, 1);
});

function memoryStore() {
  const kv = new Map();
  return { load: (k) => kv.get(k) || null, save: (k, v) => kv.set(k, JSON.parse(JSON.stringify(v))), kv };
}

/** A server that keeps what was saved, like SEO-OPS: a written item is `generated`. */
function realServer({ loseAnswerOf = null } = {}) {
  const saved = new Map();
  const submits = [];
  let lose = loseAnswerOf;
  const call = async (wf, action, method, d) => {
    if (action === 'item') return { task_id: d.task_id, title: `Bài ${d.task_id}`, article_id: saved.get(d.task_id) || null, eligibility: { state: saved.has(d.task_id) ? 'generated' : 'eligible' }, specialized_features: { any_required: false }, topic: `Topic ${d.site_id}`, tags: ['Vải'], skill: 'Vật liệu' };
    if (action === 'step-input') return d.step === 'vocabulary' ? { vocabulary: { ai_step_required: false, final_markdown: 'v' } } : { compiled_prompt: `P-${d.step}-${d.task_id}` };
    submits.push({ site: d.site_id, task: d.task_id });
    saved.set(d.task_id, 900 + d.task_id);
    if (lose === d.task_id) { lose = null; throw Object.assign(new Error('mất mạng'), { kind: 'offline' }); }
    return { status: 'saved', article_id: 900 + d.task_id };
  };
  return { call, saved, submits };
}

test('Writing: planned internal links reach the text; one whose text has no address gets it, a missing one is asked for once', async () => {
  const srv = fakeServer({ aiVocab: false });
  const planned = [{ url: 'https://a.vn/do/', anchor: 'Balo màu đỏ' }, { url: 'https://a.vn/vang/', anchor: 'balo màu vàng' }];
  const call = async (wf, action, m, d) => ({ ...(await srv.call(wf, action, m, d)), ...(action === 'item' ? { planned_links: planned } : {}) });
  const prompts = [];
  const cx = new ContentExecution({ call, runTask: async (r) => {
    if (r.kind !== 'content.paid_writing') return runTask(r);
    prompts.push(r.prompt);
    return { conversationId: 'c', text: `# Bài\n\n## Balo màu đỏ\n\nXem [ảnh balo màu đỏ](https://a.vn/anh) và balo màu đỏ khác.${prompts.length > 1 ? ' Hoặc [balo màu vàng](https://a.vn/vang/).' : ''}` };
  } });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [15] });
  await wait(cx);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /\[Balo màu đỏ\]\(https:\/\/a\.vn\/do\/\)/);
  assert.match(prompts[1], /Internal links of the plan are missing[^\n]*a\.vn\/vang/);
  assert.equal(srv.calls.find((c) => c.action === 'submit').data.article_body, '# Bài\n\n## Balo màu đỏ\n\nXem [ảnh balo màu đỏ](https://a.vn/anh) và [balo màu đỏ](https://a.vn/do/) khác. Hoặc [balo màu vàng](https://a.vn/vang/).');
});

test('Bulk: one job writes the articles of several websites, each in its own website and language, with its place in the plan', async () => {
  const srv = realServer();
  const asked = [];
  const cx = new ContentExecution({ call: srv.call, runTask: async (r) => { asked.push(r); return runTask(r); } });
  cx.start({ provider: 'p', sites: [{ siteId: 1, dataLanguage: 'vi', taskIds: [1, 2] }, { siteId: 2, dataLanguage: 'en', taskIds: [3, 1] }] });
  const st = await wait(cx);
  assert.equal(st.state, 'completed');
  assert.deepEqual(srv.submits, [{ site: 1, task: 1 }, { site: 1, task: 2 }, { site: 2, task: 3 }]);
  assert.deepEqual([...new Set(asked.map((r) => `${r.siteId}:${r.dataLanguage}`))], ['1:vi', '2:en']);
  assert.match(asked[0].prompt, /Topic: Topic 1\nTags: Vải\nField of expertise: Vật liệu/);
  assert.throws(() => cx.start({ provider: 'p', sites: [{ siteId: 1, dataLanguage: 'vi', taskIds: Array.from({ length: 501 }, (_, i) => i + 1) }] }), /500/);
});

test('Bulk: stopped in the middle, the job continues with what is left; nothing is written or paid twice', async () => {
  const srv = realServer();
  const store = memoryStore();
  const asked = [];
  let cx;
  const run = async (r) => { asked.push(r.title); if (asked.length === 3) cx.cancel(); return runTask(r); };
  cx = new ContentExecution({ call: srv.call, runTask: run, store });
  cx.start({ provider: 'p', sites: [{ siteId: 1, dataLanguage: 'vi', taskIds: [1, 2, 3] }] });
  let st = await wait(cx);
  assert.deepEqual([st.state, st.items.map((i) => i.state)], ['cancelled', ['ready_for_review', 'cancelled', 'cancelled']]);
  // The application was closed in between.
  cx = new ContentExecution({ call: srv.call, runTask: run, store });
  cx.resume();
  st = await wait(cx);
  assert.deepEqual([st.state, st.items.map((i) => i.state)], ['completed', ['ready_for_review', 'ready_for_review', 'ready_for_review']]);
  assert.deepEqual(srv.submits.map((s) => s.task), [1, 2, 3]);
  assert.equal(new Set(asked).size, asked.length, 'every step was asked once');
  assert.throws(() => cx.resume(), /Không còn bài/);
});

test('Bulk: a provider without quota pauses the job instead of failing the rest; also inside a specialized step', async () => {
  const srv = realServer();
  const call = async (wf, action, method, d) => {
    if (action === 'step-input' && d.step === 'post_snippet') return { prompts: { faq: { compiled_prompt: 'P-faq' } } };
    const r = await srv.call(wf, action, method, d);
    return action === 'item' ? { ...r, specialized_features: { any_required: true, faq: { required: true } } } : r;
  };
  let empty = true;
  const cx = new ContentExecution({ call, store: memoryStore(), runTask: async (r) => { if (empty && r.kind === 'content.faq') throw Object.assign(new Error('Đã hết ngân sách.'), { kind: 'budget_exhausted' }); return runTask(r); } });
  cx.start({ provider: 'p', sites: [{ siteId: 1, dataLanguage: 'vi', taskIds: [1, 2] }] });
  let st = await wait(cx);
  assert.deepEqual([st.state, st.pause.kind, st.items.map((i) => i.state), srv.submits.length], ['paused', 'budget_exhausted', ['cancelled', 'cancelled'], 0]);
  empty = false;
  cx.resume();
  st = await wait(cx);
  assert.deepEqual([st.state, st.pause, st.items.map((i) => i.state)], ['completed', null, ['ready_for_review', 'ready_for_review']]);
  assert.equal(st.items[0].metrics.reusedSteps, 2);
});

test('Bulk: connection lost pauses after two articles; an article saved without an answer counts as saved, never twice', async () => {
  const srv = realServer({ loseAnswerOf: 1 });
  let down = false;
  const call = async (...a) => { if (down) throw Object.assign(new Error('mất mạng'), { kind: 'offline' }); try { return await srv.call(...a); } catch (e) { down = true; throw e; } };
  const cx = new ContentExecution({ call, runTask, store: memoryStore() });
  cx.start({ provider: 'p', sites: [{ siteId: 1, dataLanguage: 'vi', taskIds: [1, 2, 3, 4] }] });
  let st = await wait(cx);
  assert.deepEqual([st.state, st.items.map((i) => i.state)], ['paused', ['failed', 'failed', 'cancelled', 'cancelled']]);
  down = false;
  cx.resume();
  st = await wait(cx);
  assert.equal(st.state, 'completed');
  assert.deepEqual([st.items[0].state, st.items[0].result.status, st.items[0].result.articleId], ['ready_for_review', 'already_saved', 901]);
  assert.deepEqual(srv.submits.map((s) => s.task), [1, 2, 3, 4]);
});

test('Writing screen: progress, time left and what can continue', async () => {
  const { jobSummary, bySite, duration } = await import('../src/renderer/views/writing-job.mjs');
  const it = (state, totalMs = 0) => ({ taskId: 1, state, metrics: { totalMs } });
  const run = jobSummary({ state: 'running', items: [it('ready_for_review', 60000), it('ready_for_review', 120000), it('skipped'), it('writing'), it('queued')] });
  assert.deepEqual([run.saved, run.left, run.percent, run.minutesLeft, run.canResume], [2, 2, 60, 3, false]);
  const stopped = jobSummary({ state: 'cancelled', items: [it('ready_for_review', 60000), it('failed'), it('cancelled')] });
  assert.deepEqual([stopped.left, stopped.minutesLeft, stopped.canResume], [2, null, true]);
  assert.equal(jobSummary({ state: 'completed', items: [it('ready_for_review')] }).canResume, false);
  assert.equal(jobSummary(null).canResume, false);
  assert.deepEqual(bySite([{ task_id: 1, site_id: 5 }, { task_id: 2, site_id: 6 }, { task_id: 3, site_id: 5 }], new Set([1, 2, 3]), (id) => `l${id}`), [{ siteId: 5, dataLanguage: 'l5', taskIds: [1, 3] }, { siteId: 6, dataLanguage: 'l6', taskIds: [2] }]);
  assert.deepEqual([duration(45), duration(120), duration(605)], ['45 phút', '2 giờ', '10 giờ 5 phút']);
});

const memory = () => { const kv = new Map(); return { kv, load: (k) => kv.get(k) || null, save: (k, v) => kv.set(k, JSON.parse(JSON.stringify(v))) }; };

test('steps of one article share a thread without repeating the old article; websites and articles stay apart', async () => {
  const sites = { 31: { site: 5, domain: 'a.test' }, 32: { site: 7, domain: 'b.test' } };
  const srv = fakeServer();
  const call = async (wf, action, m, d) => {
    const r = await srv.call(wf, action, m, d);
    return action === 'item' ? { ...r, website: { domain: sites[d.task_id].domain, direction: `vai trò ${sites[d.task_id].domain}` }, content_type: 'product', rewrite_source: { title: 'Cũ', content: `NỘI DUNG CŨ ${d.task_id}` } } : r;
  };
  const sent = [];
  let live = null; let n = 0; let refusedOnce = false;
  const run = async (r) => {
    const continued = !!live && r.thread.id === live;
    if (!continued) live = `t${++n}`;
    const text = continued ? r.thread.followUp : r.thread.first;
    sent.push({ kind: r.kind, id: live, text, context: r.thread.context });
    let out = (await runTask(r)).text;
    if (r.kind === 'content.paid_writing' && !refusedOnce) { refusedOnce = true; out = '# Bài\nNhư bài viết cũ đã nói.'; }
    return { conversationId: 'c', text: out, metrics: { totalMs: 1, promptUsage: { inputTokens: 1, cachedWriteTokens: 4 }, thread: { id: live, continued } } };
  };
  const cx = new ContentExecution({ call, runTask: run });
  cx.start({ sites: [{ siteId: 5, dataLanguage: 'vi', taskIds: [31] }, { siteId: 7, dataLanguage: 'vi', taskIds: [32] }], provider: 'anthropic-claude-code' });
  const st = await wait(cx);
  assert.equal(st.state, 'completed');
  const a = sent.filter((s) => s.context.includes('a.test')); const b = sent.filter((s) => s.context.includes('b.test'));
  assert.deepEqual(a.map((s) => s.kind), ['content.outline', 'content.vocabulary', 'content.paid_writing', 'content.paid_writing']);
  assert.equal(a.filter((s) => s.text.includes('NỘI DUNG CŨ 31')).length, 1, 'the old article is sent once');
  assert.match(a[2].text, /Already given in this conversation/);
  assert.match(a[3].text, /^Your last answer was refused/);
  assert.ok(!a[3].text.includes('P-paid_writing'), 'a correction repeats neither the prompt nor the answer');
  assert.equal(new Set(a.map((s) => s.id)).size, 1);
  assert.ok(!b.some((s) => s.id === a[0].id || /a\.test|NỘI DUNG CŨ 31/.test(s.text + s.context)), 'nothing of the first website reaches the second');
  assert.ok(sent.every((s) => !s.text.includes('Role: ')), 'the website is in the fixed context only');
  assert.deepEqual([st.items[0].metrics.continued, st.items[0].metrics.inputTokens], [3, 20]);
});

test('a quota notice is never kept as text of the article; the job pauses and continues without a duplicate', async () => {
  const srv = fakeServer();
  const store = memory();
  let limited = true; const asked = [];
  const run = async (r) => {
    asked.push(r.kind);
    if (limited && r.kind === 'content.paid_writing') return { conversationId: 'q', text: 'Claude usage limit reached. Resets in 0d 3h 5m.' };
    return runTask(r);
  };
  const cx = new ContentExecution({ call: srv.call, runTask: run, store });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'anthropic-claude-code', taskIds: [41, 42] });
  let st = await wait(cx);
  assert.equal(st.state, 'paused');
  assert.equal(st.pause.kind, 'provider_quota_exhausted');
  assert.deepEqual(st.items.map((i) => i.state), ['cancelled', 'cancelled']);
  assert.ok(!JSON.stringify([...store.kv]).includes('usage limit reached'));
  assert.ok(!srv.calls.some((c) => c.action === 'submit'));
  limited = false; asked.length = 0;
  cx.resume({});
  st = await wait(cx);
  assert.equal(st.state, 'completed');
  assert.deepEqual(asked.slice(0, 1), ['content.paid_writing'], 'the finished steps are used again');
  assert.deepEqual(srv.calls.filter((c) => c.action === 'submit').map((c) => c.data.task_id), [41, 42]);
});

test('origin: the article goes with the provider, the model and the prompt that wrote it, also when a kept step is reused', async () => {
  const kv = new Map();
  const store = { load: (k) => kv.get(k) || null, save: (k, v) => kv.set(k, JSON.parse(JSON.stringify(v))) };
  const srv = fakeServer();
  let fail = true;
  const call = (wf, action, m, d) => (action === 'submit' && fail ? Promise.reject(Object.assign(new Error('x'), { kind: 'offline' })) : srv.call(wf, action, m, d));
  let n = 0;
  const run = async (r) => { n += 1; return { ...(await runTask(r)), model: { model: `m-${r.kind}`, modelName: 'M' }, promptSha256: String(n).repeat(64) }; };
  const go = async (runner) => { const cx = new ContentExecution({ call, runTask: runner, store }); cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [11] }); return wait(cx); };
  await go(run);
  fail = false;
  await go(run);
  assert.equal(n, 3, 'the second run writes nothing again');
  const sub = srv.calls.find((c) => c.action === 'submit').data;
  assert.deepEqual([sub.provider, sub.model, sub.prompt_sha256], ['agy', 'm-content.paid_writing', '3'.repeat(64)]);
  assert.match(sub.source_prompt, /^[\s\S]*paid/i, 'and with the words of the prompt, also from a kept step');
  assert.deepEqual(sub.steps.map((s) => [s.step, s.model]), [['outline', 'm-content.outline'], ['vocabulary', 'm-content.vocabulary'], ['paid_writing', 'm-content.paid_writing']]);

  const bare = fakeServer();
  const cx = new ContentExecution({ call: bare.call, runTask });
  cx.start({ siteId: 5, dataLanguage: 'vi', provider: 'agy', taskIds: [11] });
  await wait(cx);
  const quiet = bare.calls.find((c) => c.action === 'submit').data;
  assert.equal('model' in quiet || 'prompt_sha256' in quiet, false, 'an unknown model is left out, not guessed');
  assert.equal(quiet.request_id, sub.request_id, 'the origin is no part of the request id');
});
