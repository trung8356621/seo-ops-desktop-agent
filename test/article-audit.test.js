'use strict';
// Checks and corrections of a finished article, FAQ and table with the article, and the images of its sections.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ArticleAudit, takeFaq, extrasNote, mask, unmask, newFigures } = require('../src/main/adapters/seo-ops/article-audit');
const { parsePlan, planPrompt, parseCheck } = require('../src/main/adapters/seo-ops/article-image-plan');
const { ImageExecution } = require('../src/main/adapters/seo-ops/image-execution');
const { ContentExecution } = require('../src/main/adapters/seo-ops/content-execution');

const err = (kind, message = kind) => Object.assign(new Error(message), { kind });
const memory = () => { const m = new Map(); return { load: (k) => m.get(k) || null, save: (k, v) => m.set(k, JSON.parse(JSON.stringify(v))) }; };
const CTA = '<div class="seo-managed-cta" data-x="1">[seo_ops_cta]Nhắn [zalo].[/seo_ops_cta]</div>';

function site(problems, { editable = true } = {}) {
  const s = { score: 60, version: 3, problems, applied: [], reads: 0, refuse: [] };
  const sections = () => [
    { index: 0, id: 'a', kind: 'intro', heading: '', hash: `h0-${s.version}`, html: '<p>Mở bài.</p>' },
    { index: 1, id: 'b', kind: 'body', heading: 'So sánh vải', hash: `h1-${s.version}`, html: `<h2>So sánh vải</h2><p>Vải bố dày 600D, canvas mềm.</p>${CTA}` },
    { index: 2, id: 'c', kind: 'closing', heading: 'Kết luận', hash: `h2-${s.version}`, html: '<h2>Kết luận</h2><p>BÍ MẬT của kết luận.</p>' },
  ];
  const view = () => ({ title: 'Túi canvas', keyword: 'túi canvas', meta_description: 'cũ', document_version: s.version, score: s.score, editable, blocked_reason: editable ? null : 'bài đã được duyệt', problems: s.problems, sections: sections(), faq_count: 0 });
  s.call = async (_w, action, _m, d) => {
    if (action === 'audit-read') { s.reads += 1; return view(); }
    const e = s.refuse.shift();
    if (e) throw e;
    s.applied.push(d);
    const solved = [...(d.faqs ? ['faq_missing'] : []), ...(d.meta_description ? ['keyword_missing_in_meta'] : []), ...(d.sections || []).map((x) => (x.index === 0 ? 'keyword_missing_in_intro' : 'featured_snippet_missing'))];
    const before = s.score;
    s.score += s.problems.filter((p) => solved.includes(p.key)).reduce((n, p) => n + p.points, 0);
    s.problems = s.problems.filter((p) => !solved.includes(p.key));
    s.version += 1;
    return { ...view(), applied: ['x'], score_before: before };
  };
  return s;
}
const P = {
  intro: { key: 'keyword_missing_in_intro', points: 3, fix: 'ai', section: 0, message: 'm' },
  table: { key: 'featured_snippet_missing', points: 10, fix: 'ai', section: 1, message: 'm' },
  faq: { key: 'faq_missing', points: 10, fix: 'ai', section: null, message: 'm' },
  meta: { key: 'keyword_missing_in_meta', points: 4, fix: 'ai', section: null, message: 'm' },
  trust: { key: 'wiki_trust_missing', points: 15, fix: 'human', section: null, message: 'm' },
  image: { key: 'image_ratio_missing', points: 12, fix: 'image', section: null, message: 'm' },
};
const agent = (answers) => { const a = { prompts: [], runTask: async ({ prompt }) => { a.prompts.push(prompt); const x = answers.shift(); if (x instanceof Error) throw x; return { text: x || '', conversationId: 'c' }; } }; return a; };
const it = { siteId: 1, taskId: 7, dataLanguage: 'vi', provider: 'p' };

test('mode 1: only the failed checks and their sections go to the Agent; what a person has to do is left and named', async () => {
  const s = site([P.intro, P.trust, P.image]);
  const a = agent(['[[SECTION 0]]<p>Túi canvas quen thuộc.</p>[[/SECTION]] [[SECTION 2]]<h2>Kết luận</h2><p>lén sửa</p>[[/SECTION]]']);
  const r = await new ArticleAudit({ call: s.call, runTask: a.runTask }).fix(it);
  assert.deepEqual([r.before, r.after, r.rounds, r.left.map((p) => p.key)], [60, 63, 1, ['wiki_trust_missing', 'image_ratio_missing']]);
  assert.equal(a.prompts.length, 1);
  assert.ok(a.prompts[0].includes('Mở bài.') && !a.prompts[0].includes('BÍ MẬT') && !a.prompts[0].includes('600D'), 'no other section');
  assert.deepEqual(s.applied[0].sections, [{ index: 0, hash: 'h0-3', html: '<p>Túi canvas quen thuộc.</p>' }]);
  const none = site([P.trust, P.image]); const b = agent([]);
  await new ArticleAudit({ call: none.call, runTask: b.runTask }).fix(it);
  assert.equal(b.prompts.length, 0, 'nothing for the Agent: no call');
});

test('mode 1: the FAQ that came with the article costs no call; boxes stay; a table that does not fit is not forced', async () => {
  const s = site([P.faq, P.table]);
  const a = agent([`[[SECTION 1]]<h2>So sánh vải</h2><p>Vải bố dày 600D, canvas mềm.</p><table><tbody><tr><td>Vải bố</td></tr></tbody></table><p>[[KEEP 1]]</p>[[/SECTION]]`]);
  const r = await new ArticleAudit({ call: s.call, runTask: a.runTask }).fix({ ...it, faqs: [{ question: 'A?', answer: 'a' }, { question: 'B?', answer: 'b' }] });
  assert.deepEqual([r.after, a.prompts.length, s.applied[0].mode, s.applied[1].mode], [80, 1, 'faq', 'fix']);
  assert.ok(!a.prompts[0].includes('zalo') && a.prompts[0].includes('[[KEEP 1]]'));
  assert.ok(s.applied[1].sections[0].html.endsWith(`</table>${CTA}`));
  const t = site([P.table]); const b = agent(['[[NONE TABLE]]', 'never']);
  const q = await new ArticleAudit({ call: t.call, runTask: b.runTask }).fix(it);
  assert.deepEqual([q.after, b.prompts.length, t.applied.length], [60, 1, 0]);
});

test('mode 1: invented figures and refused parts are asked for once more, then it ends; nothing is padded', async () => {
  const s = site([P.table]);
  const bad = '[[SECTION 1]]<h2>So sánh vải</h2><p>Vải bố chịu 45 kg.</p>[[KEEP 1]][[/SECTION]]';
  const a = agent([bad, bad, 'never']);
  const r = await new ArticleAudit({ call: s.call, runTask: a.runTask }).fix(it);
  assert.deepEqual([r.rounds, a.prompts.length, s.applied.length, r.after], [2, 2, 0, 60]);
  assert.match(a.prompts[1], /refused[\s\S]*số liệu không có trong bài \(45\)/);
  const t = site([P.intro]); t.refuse = [err('rejected', 'SECTION_INVALID: phần 0 — thiếu liên kết đang có.')];
  const b = agent(['[[SECTION 0]]<p>Túi canvas.</p>[[/SECTION]]', '[[SECTION 0]]<p>Túi canvas đẹp.</p>[[/SECTION]]']);
  assert.equal((await new ArticleAudit({ call: t.call, runTask: b.runTask }).fix(it)).after, 63);
  const stale = site([P.intro]); stale.refuse = [err('conflict', 'AUDIT_STALE: bài đã được sửa')];
  await assert.rejects(new ArticleAudit({ call: stale.call, runTask: agent(['[[SECTION 0]]<p>Túi canvas.</p>[[/SECTION]]']).runTask }).fix(it), /AUDIT_STALE/);
  const locked = site([P.intro], { editable: false });
  assert.equal((await new ArticleAudit({ call: locked.call, runTask: agent([]).runTask }).fix(it)).state, 'locked');
});

test('mode 1: a statement about the company is corrected to the approved fact; another figure is still refused', async () => {
  const fact = { key: 'business_fact:ab', points: 0, fix: 'ai', section: 0, message: 'm', fact: { label: 'Kinh nghiệm', value: 'hơn 10 năm', approved: 'hơn 20 năm', quote: 'Xưởng có hơn 10 năm kinh nghiệm.' } };
  const mk = () => {
    const s = site([fact, { ...fact, key: 'business_fact:cd', fix: 'human', section: null }]);
    const call = async (w, action, m, d) => { const r = await s.call(w, action, m, d); if (action === 'audit-apply') s.problems = r.problems = s.problems.filter((p) => p.key !== fact.key); return { ...r, business_facts: 'x@2' }; };
    return { s, call };
  };
  const a = mk(); const ok = agent(['[[SECTION 0]]<p>Xưởng có hơn 20 năm kinh nghiệm.</p>[[/SECTION]]', 'never']);
  const r = await new ArticleAudit({ call: a.call, runTask: ok.runTask }).fix(it);
  assert.deepEqual([r.rounds, ok.prompts.length, a.s.applied.length, a.s.applied[0].business_facts, r.left.length], [1, 1, 1, 'x@2', 1]);
  for (const t of ['“Xưởng có hơn 10 năm kinh nghiệm.”', 'Approved (Kinh nghiệm): hơn 20 năm', 'except the approved values']) assert.ok(ok.prompts[0].includes(t), t);
  const b = mk(); const bad = agent(['[[SECTION 0]]<p>Xưởng có hơn 25 năm kinh nghiệm.</p>[[/SECTION]]', '']);
  await new ArticleAudit({ call: b.call, runTask: bad.runTask }).fix(it);
  assert.deepEqual([b.s.applied.length, /\(25\)/.test(bad.prompts[1])], [0, true]);
});

test('mode 1: a phrase that does not fit into a sentence is not forced in for the points', async () => {
  const s = site([P.intro, P.meta]);
  const a = agent(['[[NONE INTRO]]\n[[NONE META]]', 'never']);
  const r = await new ArticleAudit({ call: s.call, runTask: a.runTask }).fix(it);
  assert.deepEqual([r.after, a.prompts.length, s.applied.length, r.notes.length], [60, 1, 0, 2]);
});

test('mode 2: proposals change nothing until the Manager picks them; only the picked ones are sent', async () => {
  const s = site([P.trust]);
  const a = agent([`[[SECTION 0 | Vào thẳng câu trả lời]]<p>Mở bài mới.</p>[[/SECTION]][[SECTION 1 | Gọn hơn]]<h2>So sánh vải</h2><p>Bố dày, nặng 900 g.</p>[[KEEP 1]][[/SECTION]][[TITLE]]Túi canvas in logo[[/TITLE]]`]);
  const x = new ArticleAudit({ call: s.call, runTask: a.runTask, store: memory() });
  x.start({ ...it, kind: 'suggest', note: 'bớt lan man' }); await x.running;
  const j = x.status(it);
  assert.equal(s.applied.length, 0);
  assert.ok(a.prompts[0].includes('bớt lan man'));
  assert.deepEqual([j.state, j.result.title, j.result.items.map((i) => [i.heading, i.why, !!i.warning])], ['done', 'Túi canvas in logo', [['Mở bài', 'Vào thẳng câu trả lời', false], ['So sánh vải', 'Gọn hơn', true]]]);
  assert.match(j.result.items[1].after, /\[khối CTA\]/);
  await x.accept({ ...it, indexes: [0] });
  assert.deepEqual([s.applied.length, s.applied[0].mode, s.applied[0].sections.map((q) => q.index)], [1, 'suggestion', [0]]);
  assert.deepEqual(x.status(it).result.items.map((i) => i.index), [1]);
  await assert.rejects(x.accept({ ...it, indexes: [] }), /ít nhất một/);
});

test('small parts: boxes put back once, FAQ taken out of the text, figures compared', () => {
  const m = mask(`<p>a</p>${CTA}<figure><img src="x"></figure>`);
  assert.equal(m.text, '<p>a</p>[[KEEP 1]][[KEEP 2]]');
  assert.equal(unmask('<p>b</p>[[KEEP 1]][[KEEP 1]]', m.kept), `<p>b</p>${CTA}\n<figure><img src="x"></figure>`);
  const t = takeFaq('# T\n\nBài.\n\n[[FAQ]]\nQ: Một?\nA: x\ny\nQ: Hai\nA: z\n[[/FAQ]]\n');
  assert.deepEqual(t, { body: '# T\n\nBài.', faqs: [{ question: 'Một?', answer: 'x\ny' }, { question: 'Hai?', answer: 'z' }] });
  assert.deepEqual(takeFaq('Bài.\n\n[[FAQ]]\nQ: Một?\nA: x'), { body: 'Bài.', faqs: [] });
  assert.deepEqual(takeFaq('Bài.'), { body: 'Bài.', faqs: [] });
  assert.deepEqual(newFigures('<p>3 bước, 1.500 cái, 20%</p>', 'có 1500 cái'), ['20']);
  assert.equal(extrasNote({ faq: false, table: false }), '');
});

test('writing: FAQ and table are asked for in the same call, stored after the article, and the check never fails it', async () => {
  const run = async (item, audit, answer = '# T\n\nBài.\n\n[[FAQ]]\nQ: Một?\nA: x\nQ: Hai?\nA: y\n[[/FAQ]]') => {
    const seen = { prompts: [], submit: null, queued: [] };
    const call = async (_w, action, _m, d) => {
      if (action === 'item') return { task_id: 3, title: 'T', eligibility: { state: 'eligible' }, content_type: 'article', specialized_features: {}, ...item };
      if (action === 'step-input') return d.step === 'vocabulary' ? { vocabulary: { ai_step_required: false, final_markdown: 'v' } } : { compiled_prompt: `P ${d.step}` };
      seen.submit = d; return { status: 'ok', article_id: 9, document_version: 1 };
    };
    const x = new ContentExecution({ call, audit, images: (i) => seen.queued.push(i), runTask: async ({ kind, prompt }) => { seen.prompts.push([kind, prompt]); return { text: kind === 'content.paid_writing' ? answer : 'o', conversationId: 'c' }; } });
    x.start({ siteId: 1, dataLanguage: 'vi', provider: 'p', taskIds: [3], images: true });
    while (x.status().state === 'running') await new Promise((r) => setTimeout(r, 5));
    return { ...seen, item: x.status().items[0], job: x.status() };
  };
  const got = [];
  const ok = await run({}, { fix: async (q) => { got.push(q); return { state: 'done', before: 60, after: 80, applied: ['faq'] }; } });
  assert.equal(ok.prompts.length, 2, 'no call of its own for FAQ and table');
  assert.match(ok.prompts[1][1], /\[\[FAQ\]\][\s\S]*Never add a figure/);
  assert.ok(!ok.submit.article_body.includes('FAQ'));
  assert.deepEqual([got[0].faqs.length, ok.item.state, ok.item.audit.after], [2, 'ready_for_review', 80]);
  assert.deepEqual([ok.queued[0].kind, ok.queued[0].provider], ['article', 'p']);
  const own = await run({ specialized_features: { faq: { required: false, decision: 'materialize_existing' } } }, { fix: async () => ({}) }, 'Bài.');
  assert.ok(!own.prompts[1][1].includes('[[FAQ]]') && own.prompts[1][1].includes('- Table'));
  const bad = await run({}, { fix: async () => { throw err('provider_quota_exhausted', 'hết'); } });
  assert.deepEqual([bad.item.state, bad.item.audit.state, bad.job.state], ['ready_for_review', 'failed', 'paused']);
  const product = await run({ content_type: 'product' }, { fix: async () => { throw new Error('không được gọi'); } }, 'Bài.');
  assert.ok(!product.prompts[1][1].includes('[[FAQ]]') && !product.item.audit);
});

const READ = {
  title: 'Túi gấp gọn: chất liệu', keyword: 'túi gấp gọn', domain: 'a.vn', editable: true, max_sections: 2, thumbnail_open: true, images: [], recent_concepts: [{ scene: 'xưởng may' }],
  sections: [{ id: 'x1', heading: 'Chọn vải', eligible: true, text: 'Vải bố và canvas' }, { id: 'x2', heading: 'Cách in', eligible: true, text: 'In lụa' }, { id: 'x3', heading: 'Kết luận', eligible: false, text: '' }],
};
const long = 'Một người thợ trải ba tấm vải khác nhau lên bàn cắt cạnh cửa sổ, ánh sáng buổi sáng chiếu nghiêng.';
const PLAN = JSON.stringify({ concept: { scene: 'bàn cắt', tone: 'ấm' }, thumbnail: { description: long, title: 'Túi rẻ nhất', alt: 'Túi trên bàn' }, sections: [{ id: 'x1', description: long, title: 'Chọn vải', labels: ['Canvas', 'Da thật'], alt: 'Ba tấm vải' }, { id: 'x3', description: long }, { id: 'x1', description: long }] });

test('image plan: at most what the article takes, only words of the article in the picture, different from the last ones', () => {
  assert.match(planPrompt(READ), /AT MOST 2[\s\S]*Fewer is fine/);
  assert.ok(planPrompt(READ).includes('xưởng may') && !planPrompt(READ).includes('### x3'));
  const p = parsePlan(`Đây:\n${PLAN}`, READ);
  assert.deepEqual(p.images.map((i) => [i.slot, i.section]), [['thumbnail', null], ['s1', 'x1']]);
  assert.ok(p.images[0].prompt.includes('“Túi gấp gọn: chất liệu”') && !p.images[0].prompt.includes('Túi rẻ nhất'));
  assert.ok(p.images[1].prompt.includes('“Canvas”') && !p.images[1].prompt.includes('Da thật'));
  assert.throws(() => parsePlan('không', READ), { kind: 'rejected' });
  assert.deepEqual([parseCheck('{"ok":true,"problems":["sai dấu"]}'), parseCheck('?')], [{ ok: false, note: 'sai dấu' }, null]);
});

function pictures({ checks = [], plan = [], planned = false } = {}) {
  const w = { images: planned ? parsePlan(PLAN, READ).images.map((i) => ({ ...i, state: 'planned' })) : [], submits: [], made: [], plans: 0 };
  w.call = async (_w, action, _m, d) => {
    if (action === 'article-images') return { ...READ, images: w.images };
    if (action === 'article-images-plan') { w.images = d.images.map((i) => ({ ...i, state: 'planned' })); return { images: w.images }; }
    w.submits.push(d); w.images = w.images.map((i) => (i.slot === d.slot ? { ...i, state: 'placed', comment: undefined } : i)); return { images: w.images };
  };
  w.runTask = async () => { w.plans += 1; return { text: PLAN }; };
  w.generator = { provider: 'google-antigravity', usage: async () => null, generate: async (r) => { const p = plan.shift(); if (p instanceof Error) throw p; w.made.push(r.prompt); return { base64: `i${w.made.length}`, mime: 'image/jpeg', model: 'agy' }; }, inspect: async () => { const c = checks.shift(); if (c instanceof Error) throw c; return c || '{"ok":true,"problems":[]}'; } };
  w.x = new ImageExecution({ call: w.call, generator: w.generator, runTask: w.runTask, store: memory() });
  return w;
}
const item = { siteId: 1, taskId: 7, kind: 'article', provider: 'p', dataLanguage: 'vi' };

test('article images: planned once, checked, a faulty one made again once and then stored with its fault named', async () => {
  const w = pictures({ checks: ['{"ok":false,"problems":["sai chữ"]}', '{"ok":false,"problems":["vẫn sai"]}', err('timeout')] });
  w.x.add({ items: [item] }); await w.x.running;
  assert.deepEqual([w.x.status().state, w.plans, w.made.length], ['completed', 1, 3]);
  assert.match(w.made[1], /phải sửa: sai chữ/);
  assert.deepEqual(w.submits.map((s) => [s.slot, s.check_ok, s.check]), [['thumbnail', false, 'vẫn sai'], ['s1', undefined, undefined]]);
  w.x.add({ items: [item] }); await w.x.running;
  assert.equal(w.made.length, 3, 'finished pictures are not made again');
  w.images[1].comment = 'bớt chữ';
  w.x.add({ items: [{ ...item, redo: ['s1'] }] }); await w.x.running;
  assert.deepEqual([w.made.length, /bớt chữ/.test(w.made[3])], [4, true]);
});

test('article images: no quota stops the whole queue and it goes on where it was; products and articles share the queue', async () => {
  const w = pictures({ plan: [undefined, err('provider_quota_exhausted', 'hết')] });
  w.x.add({ items: [item, { ...item, taskId: 8 }] }); await w.x.running;
  assert.deepEqual([w.x.status().state, w.x.status().items.map((i) => i.state), w.made.length], ['paused', ['queued', 'queued'], 1]);
  w.x.resume(); await w.x.running;
  assert.deepEqual([w.x.status().state, w.plans], ['completed', 1]);
});

test('article images by hand: only the plan is made; a picture that is handed in is checked, reported and never made again', async () => {
  const w = pictures({ checks: ['{"ok":false,"problems":["thiếu dấu"]}'] });
  w.x.add({ items: [{ ...item, source: 'manual' }] }); await w.x.running;
  assert.deepEqual([w.x.status().state, w.x.status().items[0].state, w.made.length], ['completed', 'manual', 0]);
  await w.x.manual({ siteId: 1, taskId: 7, slot: 'thumbnail', mime: 'image/png', base64: 'QQ==' });
  assert.deepEqual([w.submits[0].provider, w.submits[0].check_ok, w.submits[0].check, w.x.status().items[0].state], ['manual', false, 'thiếu dấu', 'manual']);
  await w.x.manual({ siteId: 1, taskId: 7, slot: 's1', mime: 'image/png', base64: 'QUE=' });
  assert.deepEqual([w.x.status().items[0].state, w.made.length], ['done', 0]);
  await assert.rejects(w.x.manual({ siteId: 1, taskId: 7, slot: 's3', mime: 'image/png', base64: 'QQ==' }), /không có trong kế hoạch/);
});

test('article images: an overloaded image model is asked again; still busy pauses the queue, nothing fails', async () => {
  const w = pictures({ plan: [err('server_busy'), undefined, undefined] });
  w.x.busyWaits = [1, 1];
  w.x.add({ items: [item] }); await w.x.running;
  assert.deepEqual([w.x.status().state, w.made.length], ['completed', 2]);
  const b = pictures({ plan: [1, 2, 3].map(() => err('server_busy', 'bận')) });
  b.x.busyWaits = [1, 1];
  b.x.add({ items: [item] }); await b.x.running;
  assert.deepEqual([b.x.status().state, b.x.status().items[0].state, b.x.status().pause.kind], ['paused', 'queued', 'server_busy']);
  const c = pictures({ plan: [err('server_busy')] });
  c.x.busyWaits = [60000];
  c.x.add({ items: [item] }); setTimeout(() => c.x.stop(), 20); await c.x.running;
  assert.equal(c.x.status().state, 'stopped');
});

test('origin: a correction carries what wrote it; the request id stays that of the content', async () => {
  const run = async (extra) => {
    const s = site([P.intro]);
    const a = agent(['[[SECTION 0]]<p>Túi canvas mở bài.</p>[[/SECTION]]']);
    await new ArticleAudit({ call: s.call, runTask: async (r) => ({ ...(await a.runTask(r)), ...extra }) }).fix({ ...it });
    return s.applied[0];
  };
  const known = await run({ model: { model: 'm1' }, promptSha256: 'c'.repeat(64) });
  assert.deepEqual([known.provider, known.model, known.prompt_sha256], ['p', 'm1', 'c'.repeat(64)]);
  const unknown = await run({});
  assert.equal(unknown.model, undefined);
  assert.equal(unknown.request_id, known.request_id);
});
