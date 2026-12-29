'use strict';
/**
 * Quality self-review of Market Research: the Agent corrects over-claims itself; only real exceptions reach the
 * Owner. Runs on a sanitized copy of a real 49-finding draft with the mock agent. No network, no paid API.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { MarketResearchService } = require('../src/main/market-research/service');
const R = require('../src/main/market-research/review');
const QC = require('../src/main/market-research/quality');
const Q = require('../src/shared/claim-quality');
const { SeoDataService } = require('../src/main/seo-data/service');
const { WebResearch } = require('../src/main/research-tools/web-research');
const { createMarketResearchFake } = require('./fake-market-research');
const { researchAgentFactory } = require('../src/main/market-research/agent');

const SIX_SITES = require('./fixtures/market-research-six-sites');
const N = require('../src/shared/claim-numbers');
const C = require('../src/main/market-research/contract');
const { sourceFixture, SOURCE_SITES } = require('./fixtures/market-research-source');
const REAL_ANSWERS = path.join(__dirname, 'fixtures', 'market-research-49-real-answers.json');
const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'market-research-49-findings.json'), 'utf8'));
const MOCK_AGENT = path.join(__dirname, 'fixtures', 'mock-research-agent.js');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const clone = (v) => JSON.parse(JSON.stringify(v));
const OPPORTUNITY = /rPET|tái chế|phôi|nhiếp ảnh|máy ảnh|EDC|marketplace|sàn thương mại/i;

async function setup({ report = FIXTURE, sites = SIX_SITES, decisions = false } = {}) {
  const fake = createMarketResearchFake({ gsc: true, singleVersion: true, sites, decisions });
  const calls = [];
  const call = async (action, method, data) => {
    if (method === 'POST') calls.push({ action, data });
    const r = fake.handle(action, method, clone(data || {}), [1, 2, 3, 4, 5, 6]);
    if (r.status >= 200 && r.status < 300) return r.body;
    const e = r.body.error || {};
    throw Object.assign(new Error(e.message || `HTTP ${r.status}`), { kind: 'rejected', code: e.code, status: r.status, body: r.body });
  };
  const s = { ref: 'mrs_0123456789ab', status: 'review', trigger: 'manual', attempt: 1, language: 'vi', market: 'VN', notes: null, created_at: '2026-12-17T00:00:00Z', submitted_at: '2026-12-17T00:00:00Z',
    capabilities: { statuses: {}, verified: [], declared: [], missing: [], available: [], drive: { available: false }, required: [] }, decisions: [], exports: [], parent: null,
    output: clone(report.session.result), validated: { sources: new Map(), warnings: [], stats: {} }, validation: { ok: true, issues: [], warnings: [] } };
  fake.state.sessions.push(s);
  const root = tmp('mrq-runs-');
  const seoData = new SeoDataService({ rootDir: tmp('mrq-sd-'), accountKey: () => 'p_x' });
  const research = new MarketResearchService({ call, seoData, rootDir: root, providerId: 'mock-acp', skillEco: { async overview() { return { skills: [] }; }, async toolsView() { return []; } },
    createAgent: researchAgentFactory({ baseDir: tmp('mrq-agent-'), mockAgentPath: MOCK_AGENT }), model: async () => 'mock-research', webResearch: new WebResearch({ fetcher: async () => { throw new Error('no network in this test'); } }) });
  const review = new R.MarketResearchReview({ research, seoData, rootDir: root, emit: () => {} });
  const read = async () => { const session = await research.session(s.ref); return { session, q: review.qualityReviewOf(session, review.auditState(s.ref)) }; };
  const wait = async () => { const e = review.running.get(s.ref); if (e) await e.promise; };
  return { fake, review, research, seoData, ref: s.ref, s, calls, read, wait };
}
const withEnv = async (env, fn) => { Object.assign(process.env, env); try { return await fn(); } finally { for (const k of Object.keys(env)) delete process.env[k]; } };
const findingsOf = (session) => new Map(Object.entries(session.result.sections).flatMap(([sec, v]) => v.findings.map((f) => [`${sec}/${f.key}`, f])));

test('rules on the real draft: every rejected claim is signalled, no kept claim is, opportunities are never dropped', () => {
  const q = Q.qualityReview({ result: FIXTURE.session.result });
  assert.equal(q.counts.total, 49);
  assert.equal(q.counts.missing, 6);
  assert.equal(q.counts.exception, 0, 'a rule signal alone is never Owner work');
  assert.deepEqual([q.counts.auto, q.counts.agent_todo, q.counts.read, q.counts.unread], [0, 43, 0, 49], 'nothing is handled before the Agent has read it');
  const by = new Map(q.rows.map((r) => [r.finding, r]));
  for (const [key, verdict] of Object.entries(FIXTURE.reference_audit)) {
    if (verdict === 'keep') assert.deepEqual(by.get(key).flags, [], `${key} was fine`);
    if (verdict === 'drop') assert.ok(by.get(key).flags.length, `${key} over-claims`);
  }
  assert.ok(q.rows.filter((r) => OPPORTUNITY.test(r.statement)).length > 0, 'fixture holds opportunity findings');
});

test('claim principles: sample, seasonality, cannibalization, mass action, law, capability', () => {
  const src = [{ ref: 'GSC-1', source_type: 'gsc' }, { ref: 'WEB-1', source_type: 'website_public', url: 'https://example.com/a' }];
  const flags = (statement, extra = {}) => {
    const f = { key: 'k', statement, claim_type: 'inference', confidence: 'medium', evidence_refs: ['WEB-1'], ...extra };
    return Q.checkClaim({ ...f, section: 'opportunities' }, Q.contextOf({ sources: src, sections: { opportunities: { findings: [f] } } }));
  };
  assert.ok(flags('Lượt hiển thị GSC tăng quý 3 nên mùa cao điểm của thị trường là quý 3.', { evidence_refs: ['GSC-1'] }).length);
  assert.ok(flags('Hai website cùng xếp hạng một truy vấn nên đang cannibalization.', { evidence_refs: ['GSC-1'] }).length);
  assert.ok(flags('Nên noindex hàng loạt các trang thẻ và redirect về danh mục.', { evidence_refs: ['GSC-1'] }).length);
  assert.ok(flags('Nghị định buộc doanh nghiệp phải mua balo vải tái chế.').length);
  assert.ok(flags('Doanh nghiệp có chứng nhận GRS và nhận MOQ 50 chiếc.').length);
  assert.deepEqual(flags('Có thể viết nội dung về balo vải rPET và túi máy ảnh cho người mua nhỏ lẻ; năng lực sản xuất cần xác minh.'), [], 'an opportunity stated as an opportunity passes');
});

test('one run settles the draft: no Owner queue, ids and history kept, old text untouched in history', async () => {
  const { review, ref, s, calls, read, wait } = await setup();
  const before = await read();
  const first = findingsOf(before.session);
  const run = await review.qualityRevise(ref, { providerId: 'mock-acp' });
  assert.deepEqual([run.items, run.flagged], [49, before.q.rows.filter((r) => r.flags.length).length]);
  await wait();
  const { session, q } = await read();
  assert.deepEqual([q.counts.agent_todo, q.counts.read, q.counts.unread], [0, 49, 0]);
  assert.equal(q.counts.missing, 6, 'missing evidence is never closed by a rewrite');
  assert.equal(q.counts.total, 49, 'nothing dropped');
  const after = findingsOf(session);
  assert.deepEqual([...after.keys()], [...first.keys()], 'same findings');
  let changed = 0;
  let writes = 0;
  for (const [key, f] of after) {
    assert.equal(f.id, first.get(key).id, `${key} keeps its id`);
    if (f.revision > first.get(key).revision) {
      changed += 1;
      writes += f.revision - first.get(key).revision;
      const h = s.revs[key].history;
      assert.equal(h[0].statement, first.get(key).statement, 'first text kept in history');
      assert.ok(f.evidence_refs.every((r) => first.get(key).evidence_refs.includes(r)), 'no evidence added');
    }
  }
  assert.equal(changed, q.counts.fixed);
  const applied = calls.filter((c) => c.action === 'apply-audit');
  assert.equal(applied.length, writes, 'each revision is one recorded change');
  assert.ok(applied.every((c) => c.data.decision_source === 'auto'));
  assert.deepEqual(calls.filter((c) => c.action !== 'apply-audit').map((c) => c.action), ['sync-summary'], 'no approval, no search; the summaries follow once, at the end');
  assert.equal(calls.at(-1).action, 'sync-summary');
  // Same evidence, same version: nothing to read again.
  await assert.rejects(review.qualityRevise(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'invalid');
});

test('real exceptions: withdraw and stubborn over-claim wait for one group decision and never block the approval', async () => {
  const { review, ref, fake, s, calls, read, wait } = await setup();
  const todo = (await read()).q.rows.filter((r) => r.bucket === 'agent_todo' && r.flags.length && !Q.hostFix(findingsOf(FIXTURE.session).get(r.finding), r.flags));
  const hard = (await read()).q.rows.find((r) => r.finding !== todo[0].finding && todo.includes(todo.find((t) => t.finding === r.finding)) && Q.exceptionReasons({ verdict: 'upheld' }, r.flags).length);
  assert.ok(hard, 'fixture has a hard over-claim');
  await withEnv({ MOCK_QUALITY_WITHDRAW: todo[0].finding, MOCK_QUALITY_STUBBORN: hard.finding }, async () => { await review.qualityRevise(ref, { providerId: 'mock-acp' }); await wait(); });
  let { session, q } = await read();
  assert.deepEqual(q.rows.filter((r) => r.bucket === 'exception').map((r) => [r.finding, r.reasons]).sort(), [[todo[0].finding, ['withdraw']], [hard.finding, ['still_overclaims']]].sort());
  assert.ok(findingsOf(session).has(todo[0].finding), 'nothing is withdrawn without the Owner');
  assert.ok(session.actions.draft_hash, 'the report can be approved while exceptions are open');

  const id = (k) => q.rows.find((r) => r.finding === k).audit.id;
  const kept = await review.resolveQuality(ref, [id(hard.finding)], 'keep');
  assert.equal(kept.done, 1);
  const gone = await review.resolveQuality(ref, [id(todo[0].finding)], 'apply');
  assert.equal(gone.done, 1);
  ({ session, q } = await read());
  assert.equal(q.counts.exception, 0);
  assert.equal(q.counts.decided, 1);
  assert.equal(calls.filter((c) => c.action === 'apply-audit').at(-1).data.decision_source, 'owner');
  // The withdrawal outdated the summaries: the next run brings only those up to date, a kept finding is not re-read.
  const batches = review.auditState(ref).batches.length;
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  assert.equal(review.auditState(ref).batches.length, batches);
  assert.equal((await read()).session.result.summary_state.overall, 'current');
  await assert.rejects(review.qualityRevise(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'invalid', 'a kept finding is not re-read');

  // Approved = fixed: no self-review, no exception decision, no server write.
  s.status = 'approved';
  const n = calls.length;
  await assert.rejects(review.qualityRevise(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'not_reviewable');
  await assert.rejects(review.resolveQuality(ref, [id(hard.finding)], 'apply'), (e) => e.kind === 'not_reviewable');
  assert.equal(calls.length, n);
  assert.equal(fake.state.snapshots.length, 0);
});

// Read ledger: which finding versions the Agent was asked about, from the stored batches.
const asked = (review, ref) => review.auditState(ref).batches.filter((b) => b.kind === 'quality' && b.status === 'completed').flatMap((b) => b.audited);

test('coverage: all 49 are read once, also the ones no rule sees; those missed by the rules are among them', async () => {
  const { review, ref, read, wait } = await setup();
  const before = (await read()).q;
  const silent = before.rows.filter((r) => !r.flags.length && r.claim_type !== 'missing_evidence').map((r) => r.finding);
  const missedByRules = silent.filter((k) => FIXTURE.reference_audit[k] && FIXTURE.reference_audit[k] !== 'keep');
  assert.equal(missedByRules.length, 10, 'the independent audit criticised findings the rules do not signal');
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  const list = asked(review, ref);
  assert.deepEqual([list.length, new Set(list).size], [49, 49]);
  assert.ok(missedByRules.every((k) => list.includes(k)));
  const { q } = await read();
  assert.ok(q.rows.every((r) => r.read && r.audit), 'each finding points to the audit that read this very version');
});

test('coverage: no rule signal left but findings unread → they are still read, never counted as handled', async () => {
  const { review, ref, s, read, wait } = await setup();
  for (const sec of Object.values(s.output.sections)) sec.findings = sec.findings.filter((f) => !Q.checkClaim({ ...f, section: 'x' }, Q.contextOf(s.output)).length).slice(0, 3);
  let q = (await read()).q;
  for (const r of q.rows.filter((x) => x.flags.length)) { const [sec, key] = r.finding.split('/'); s.output.sections[sec].findings = s.output.sections[sec].findings.filter((f) => f.key !== key); }
  q = (await read()).q;
  assert.equal(q.rows.filter((r) => r.flags.length).length, 0);
  assert.ok(q.counts.total > 0 && q.counts.unread === q.counts.total && q.counts.auto === 0);
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  q = (await read()).q;
  assert.deepEqual([q.counts.unread, q.counts.read], [0, q.counts.total]);
  await assert.rejects(review.qualityRevise(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'invalid', 'nothing unread: no second round');
});

test('resume: an interrupted run keeps what was read; the next run reads only the rest, one unusable group hides nothing', async () => {
  const { review, ref, read, wait } = await setup();
  const real = review.runAudit.bind(review);
  let n = 0;
  let mode = 'quota';
  review.runAudit = async (sessionRef, batchId, data, provider, entry, opts) => {
    n += 1;
    if (mode === 'quota' && n === 3) { entry.result = { status: 'failed', error_kind: 'provider_quota_exhausted', detail: 'Hết quota.' }; return undefined; }
    if (mode === 'bad' && n === 1) { entry.result = { status: 'failed', error_kind: 'invalid_output', detail: 'Kết quả sai.' }; return undefined; }
    return real(sessionRef, batchId, data, provider, entry, opts);
  };
  const results = [];
  review.emit = (e) => { if (e.type === 'marketResearch.audit' && e.read != null) results.push(e); };
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  let q = (await read()).q;
  assert.deepEqual([q.counts.read, q.counts.unread, results[0].status, results[0].left], [26, 23, 'failed', 23]);
  assert.match(results[0].detail, /Đã đọc 26\/49/);
  // Second run: its first group is unusable, the others are still read.
  n = 0; mode = 'bad';
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  q = (await read()).q;
  assert.deepEqual([q.counts.read, q.counts.unread, results[1].status], [37, 12, 'failed']);
  mode = 'ok';
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  const list = asked(review, ref);
  assert.deepEqual([(await read()).q.counts.unread, list.length, new Set(list).size], [0, 49, 49], 'every finding once over all runs');
});

test('coverage follows the version: a changed finding is unread again, a gap is read but never rewritten', async () => {
  const { review, ref, s, read, wait } = await setup();
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  let { session, q } = await read();
  const gap = q.rows.find((r) => r.claim_type === 'missing_evidence');
  const stored = review.auditState(ref);
  assert.equal(stored.audits.find((a) => a.finding === gap.finding && !a.superseded_by).verdict, 'upheld');
  assert.equal(findingsOf(session).get(gap.finding).revision, findingsOf(FIXTURE.session).get(gap.finding).revision);
  const one = q.rows.find((r) => r.bucket === 'auto');
  const audit = stored.audits.find((a) => a.finding === one.finding && !a.superseded_by);
  if (audit.applied) audit.applied_revision -= 1; else audit.base.revision = 0; // another version was read, not the one on screen
  review.saveAudit(ref, stored);
  ({ q } = await read());
  assert.deepEqual([q.counts.unread, q.rows.find((r) => r.queued).finding], [1, one.finding]);
  assert.ok(s.output);
});

const byKey = (session, k) => findingsOf(session).get(k);
const DEMAND = 'market_demand/owner_cluster_gsc_demand_concentration';
const ROLES = 'business_implications/imp_assign_distinct_roles_across_six_domains';
const THERMAL = 'market_trends/trend_fb_thermal_bag_specialization';
const DATA_REQUEST = 'business_implications/imp_owner_inputs_needed_before_master_strategy';

test('real answers repeated: wrong figures are put right from GSC, a contradiction is never written, one Owner item at most', async () => {
  const { review, ref, read, wait } = await setup();
  await withEnv({ MOCK_QUALITY_ANSWERS: REAL_ANSWERS }, async () => { await review.qualityRevise(ref, { providerId: 'mock-acp' }); await wait(); });
  const { session, q } = await read();
  // The Agent had copied the wrong CTR and shares into two findings: neither is left, whatever it answers.
  for (const k of [DEMAND, ROLES]) assert.deepEqual(N.checkArithmetic(byKey(session, k).statement, SIX_SITES).issues, [], k);
  assert.match(byKey(session, DEMAND).statement, /46\.024 lượt nhấp và 2\.535\.551 lượt hiển thị/);
  assert.match(byKey(session, DEMAND).statement, /CTR cao nhất cụm 3,32%/);
  // It also kept supplier figures that three other findings contradict: refused, and shown as one real exception.
  const row = q.rows.find((r) => r.finding === THERMAL);
  assert.deepEqual([row.bucket, row.reasons], ['exception', ['number_conflict']]);
  assert.equal(byKey(session, THERMAL).revision, 1, 'nothing written');
  // The request for data became an optional note: no withdrawal, no Owner decision, the six gaps are still six.
  const note = byKey(session, DATA_REQUEST);
  assert.deepEqual([note.claim_type, note.confidence, /tùy chọn/.test(note.statement)], ['assumption', 'low', true]);
  assert.equal(q.rows.find((r) => r.finding === DATA_REQUEST).bucket, 'auto');
  assert.deepEqual([q.counts.total, q.counts.missing, q.counts.unread], [49, 6, 0]);
  // A claim that a wording rule still objects to never keeps high confidence, also when the Agent upheld it.
  const flagged = q.rows.filter((r) => r.bucket === 'auto' && r.flags.length);
  assert.ok(flagged.length > 0 && flagged.every((r) => byKey(session, r.finding).confidence !== 'high'), JSON.stringify(flagged.map((r) => r.finding)));
  const open = q.rows.filter((r) => r.bucket === 'exception').map((r) => [r.finding, r.reasons]);
  assert.ok(open.every(([, why]) => why.every((c) => ['number_conflict', 'still_overclaims', 'new_number'].includes(c))), JSON.stringify(open));
  // Same answers again would change nothing: the run is not offered twice.
  await assert.rejects(review.qualityRevise(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'invalid');
});

test('a figure dropped for lack of evidence in one group is read again where another group kept it, once', async () => {
  const { review, ref, s, read, wait } = await setup();
  const list = Object.entries(s.output.sections).flatMap(([sec, v]) => v.findings.filter((f) => f.claim_type !== 'missing_evidence' && f.evidence_refs.length && !Q.checkClaim({ ...f, section: sec }, Q.contextOf(s.output)).length).map((f) => ({ sec, f })));
  const [a, b] = [list.at(-1), list[0]]; // the group that drops it comes after the group that kept it
  a.f.statement = 'Một nhà cung cấp trong mẫu công bố giá 17.350 đồng cho túi rút.';
  b.f.statement = 'Có thể thử trang báo giá túi rút quanh mức 17.350 đồng.';
  const ka = `${a.sec}/${a.f.key}`;
  const kb = `${b.sec}/${b.f.key}`;
  const saved = path.join(tmp('mrq-ans-'), 'answers.json');
  fs.writeFileSync(saved, JSON.stringify({ audits: [{ finding: ka, verdict: 'revised', revised_statement: 'Một nhà cung cấp trong mẫu có công bố giá túi rút.', revised_claim_type: 'inference', revised_confidence: 'low', reasoning: 'Giá không có trong bằng chứng.', rejected_numbers: ['17.350'] }] }));
  await withEnv({ MOCK_QUALITY_ANSWERS: saved }, async () => { await review.qualityRevise(ref, { providerId: 'mock-acp' }); await wait(); });
  const batches = review.auditState(ref).batches.filter((x) => x.kind === 'quality' && x.status === 'completed');
  assert.notEqual(batches.find((x) => x.audited.includes(ka)).id, batches.find((x) => x.audited.includes(kb)).id, 'read in different groups');
  assert.equal(batches.filter((x) => x.audited.includes(kb)).length, 2);
  assert.ok(!/17\.350/.test(byKey((await read()).session, kb).statement));
  assert.equal((await read()).q.counts.exception, 0);
});

test('repair: only the findings that need it are asked again, the others keep their first answer', async () => {
  const { review, ref, s, read, wait } = await setup();
  const [sec, f] = Object.entries(s.output.sections).flatMap(([k, v]) => v.findings.map((x) => [k, x])).find(([k, x]) => x.claim_type === 'inference' && x.evidence_refs.length && Q.checkClaim({ ...x, section: k }, Q.contextOf(s.output)).length);
  const key = `${sec}/${f.key}`;
  // First answer adds a figure that is nowhere in the evidence.
  const saved = path.join(tmp('mrq-ans-'), 'answers.json');
  fs.writeFileSync(saved, JSON.stringify({ first_only: true, audits: [{ finding: key, verdict: 'revised', revised_statement: 'Trong mẫu đã đọc có 987.123 đơn.', revised_claim_type: 'inference', revised_confidence: 'low', reasoning: 'x' }] }));
  await withEnv({ MOCK_QUALITY_ANSWERS: saved }, async () => { await review.qualityRevise(ref, { providerId: 'mock-acp' }); await wait(); });
  const hit = review.auditState(ref).batches.find((b) => b.kind === 'quality' && (b.repaired || []).length);
  assert.deepEqual(hit.repaired, [key]);
  const file = JSON.parse(fs.readFileSync(path.join(review.rootDir, 'audits', 'turns', `${hit.id}.turn-2.json`), 'utf8'));
  assert.deepEqual(JSON.parse(file.answer).audits.map((a) => a.finding), [key]);
  assert.ok(file.prompt.length < 1200, 'the evidence is not sent again');
  const { session, q } = await read();
  assert.ok(!/987/.test(byKey(session, key).statement));
  assert.deepEqual([q.counts.read, q.counts.exception], [49, 0]);
});

test('summaries follow the findings: rewritten once, unknown figures dropped, a failed rewrite leaves none', async () => {
  const { review, ref, calls, read, wait } = await setup();
  const old = (await read()).session.result.summary;
  await withEnv({ MOCK_SUMMARY: 'garbage' }, async () => { await review.qualityRevise(ref, { providerId: 'mock-acp' }); await wait(); });
  let { session, q } = await read();
  assert.deepEqual([session.result.summary, session.result.summary_state.overall, q.counts.unread], [null, 'stale', 0], 'the old text is not kept as if it were current');
  // Only the summaries are left: the next run reads no finding again.
  const n = review.auditState(ref).batches.length;
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  ({ session, q } = await read());
  assert.equal(review.auditState(ref).batches.length, n);
  assert.equal(session.result.summary_state.overall, 'current');
  assert.notEqual(session.result.summary, old);
  assert.ok(!/987654/.test(session.result.summary), 'a figure no finding states is dropped');
  const all = [...findingsOf(session).values()].map((f) => f.statement).join('\n');
  for (const sec of Object.values(session.result.sections)) for (const x of String(sec.summary || '').match(/\d+(?:[.,]\d+)*/g) || []) assert.ok(all.includes(x));
  assert.equal(calls.filter((c) => c.action === 'sync-summary').length, 1);
  await assert.rejects(review.qualityRevise(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'invalid');
});

const DROP = 'market_demand/owner_primary_site_demand_drop_90d'; // finding #5 of the report
const summaryPrompts = (review) => { const dir = path.join(review.rootDir, 'audits', 'turns'); return fs.readdirSync(dir).filter((f) => f.startsWith('aus_') && f.endsWith('.turn-1.json')).map((f) => ({ f, at: fs.statSync(path.join(dir, f)).mtimeMs, ...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) })).sort((a, b) => a.at - b.at).map((x) => x.prompt); };

test('a withdrawn finding (#5) is in no summary, section or overall, and comes back only when the Owner keeps it', async () => {
  const { review, ref, calls, read, wait } = await setup({ report: sourceFixture(), sites: SOURCE_SITES });
  const syncs = () => calls.filter((c) => c.action === 'sync-summary').map((c) => c.data);
  const run = async () => { await review.qualityRevise(ref, { providerId: 'mock-acp' }); await wait(); return read(); };
  let { session, q } = await withEnv({ MOCK_QUALITY_WITHDRAW: DROP }, run);
  const statement = findingsOf(session).get(DROP).statement;
  assert.match(statement, /40,3%/);
  const row = q.rows.find((r) => r.finding === DROP);
  assert.deepEqual([row.bucket, row.audit.verdict], ['exception', 'withdrawn'], 'the Owner has not ruled yet, so the draft still holds it');
  const text = (s) => [s.result.summary, ...Object.values(s.result.sections).map((v) => v.summary)].join('\n');
  assert.ok(!summaryPrompts(review)[0].includes(statement.slice(0, 60)) && !summaryPrompts(review)[0].includes('40,3%'));
  assert.ok(session.result.sections.market_demand.summary && !/40,3/.test(text(session)));
  assert.deepEqual([syncs().length, syncs()[0].without, session.result.summary_state.without], [1, [DROP], [DROP]]);
  await assert.rejects(review.qualityRevise(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'invalid', 'nothing changed: no second run');

  // Kept by the Owner: only that section and the overall text are written again, now with the finding.
  const ui = await import(pathToFileURL(path.join(__dirname, '../src/renderer/views/prepare/v2/model.mjs')).href);
  const shown = async () => ui.withCurrentSummaries((await read()).session, review.auditState(ref)).result;
  assert.equal((await shown()).summary, session.result.summary);
  await review.resolveQuality(ref, [row.audit.id], 'keep');
  const hidden = await shown();
  assert.deepEqual([hidden.summary, hidden.sections.market_demand.summary, hidden.summary_state.stale], [null, null, ['market_demand']], 'the text to rewrite is not shown as current');
  assert.equal(hidden.sections.competitors.summary, session.result.sections.competitors.summary);
  ({ session } = await run());
  assert.deepEqual([syncs().length, syncs()[1].rewrite, syncs()[1].without, session.result.summary_state.without], [2, ['market_demand'], [], []]);
  assert.ok(summaryPrompts(review)[1].includes('40,3%'));
  await assert.rejects(review.qualityRevise(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'invalid');
});

test('summary rules for a withdrawn finding: an old section text is never handed on, its figures are dropped', () => {
  const result = clone(sourceFixture().session.result);
  result.summary_state = { overall: 'current', stale: [], without: [] };
  result.sections.market_demand.summary = 'Nhu cầu giảm 40,3% ở website chính.';
  const rows = [{ finding: DROP, bucket: 'exception', audit: { verdict: 'withdrawn' } }, { finding: 'opportunities/x', bucket: 'exception', audit: { verdict: 'revised' } }];
  assert.deepEqual(Q.summaryNeeds(result, rows), { needed: true, sections: ['market_demand'], without: [DROP] }, 'the server calls it current; the withdrawal alone outdates it');
  assert.equal(Q.summaryNeeds(result, []).needed, false);
  assert.equal(Q.summaryNeeds({ ...result, summary_state: { overall: 'current', stale: [], without: [DROP] } }, rows).needed, false);
  assert.equal(Q.summaryNeeds({ ...result, summary_state: { overall: 'current', stale: [] } }, rows).needed, false, 'an older backend cannot store it: no endless rewriting');
  for (const sections of [['market_demand'], []]) assert.ok(!QC.summaryPrompt({ result, sections, sessionRef: 'mrs_0123456789ab', without: [DROP] }).includes('40,3%'));
  const answer = { summary: 'Nhu cầu ở website chính giảm 40,3%. Dữ liệu chỉ là mẫu.', sections: { market_demand: 'Lượt hiển thị giảm 40,3%. Cần theo dõi thêm.' } };
  const out = QC.readSummary(answer, { result, sections: ['market_demand'], without: [DROP] });
  assert.deepEqual([out.summary, out.sections.market_demand], ['Dữ liệu chỉ là mẫu.', 'Cần theo dõi thêm.']);
  assert.match(QC.readSummary(answer, { result, sections: ['market_demand'] }).summary, /40,3%/);
});

test('the report with its own GSC data: true figures are neither corrected nor called unsourced', async () => {
  const { review, ref, wait } = await setup({ report: sourceFixture(), sites: SOURCE_SITES });
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  const dir = path.join(review.rootDir, 'audits', 'turns');
  const items = fs.readdirSync(dir).filter((f) => f.endsWith('.turn-1.json')).map((f) => /<<<MR_QUALITY_REVIEW_ITEMS\n([\s\S]*?)\nMR_QUALITY_REVIEW_ITEMS>>>/.exec(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).prompt)).filter(Boolean).flatMap((m) => JSON.parse(m[1]));
  const by = new Map(items.map((i) => [i.finding, i]));
  assert.equal(by.size, 49);
  const unsourced = Object.fromEntries(items.filter((i) => i.no_source && /SYS-GSC/.test(i.refs.join())).map((i) => [i.finding, i.no_source]));
  // "hơn 15.300" is the Agent's own sum over the three queries it lists: the host adds the rows up.
  assert.deepEqual(unsourced, {});
  assert.match(by.get('market_demand/owner_cluster_gsc_demand_concentration').statement, /55\.437.*3\.054\.876/s);
  assert.ok(!items.some((i) => (i.numbers || []).some((n) => /tính từ dữ liệu ra/.test(n))), 'no figure is "put right"');
});

test('number source: a decline without its sign and a stored fraction are found, a near miss is not', () => {
  const miss = (statement, evidence) => C.traceNumbers({ sections: { x: { findings: [{ key: 'k', claim_type: 'inference', statement }] } } }, [evidence]).flagged.map((f) => f.number);
  assert.deepEqual(miss('Giảm 40,3% so với kỳ trước', { change_pct: -40.3 }), []);
  assert.deepEqual(miss('CTR đạt 12,68%', { ctr: 0.1268 }), []);
  assert.deepEqual(miss('CTR đạt 13,9%', { ctr: 0.1268 }), ['13,9%']);
  assert.deepEqual(miss('Giảm 45% so với kỳ trước', { change_pct: -40.3 }), ['45%']);
});

test('an older backend without summary state: no write is attempted', async () => {
  const { review, ref, calls, wait } = await setup();
  const real = review.research.session.bind(review.research);
  review.research.session = async (r) => { const x = await real(r); delete x.result.summary_state; return x; };
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  assert.ok(!calls.some((c) => c.action === 'sync-summary'));
});

test('review prompt: evidence once, no foreign GSC series, a missing GSC block is no reason to lower a finding', async () => {
  const { review, ref } = await setup();
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await review.running.get(ref).promise;
  const dir = path.join(review.rootDir, 'audits', 'turns');
  const prompts = fs.readdirSync(dir).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).prompt).filter((p) => p.startsWith('MR_QUALITY_REVIEW'));
  assert.ok(prompts.length >= 4);
  for (const p of prompts) {
    assert.ok(!/available: ?false|không có dữ liệu GSC/i.test(p));
    for (const line of p.split('\n').filter((l) => /^ {2}- site\d/.test(l))) assert.equal(p.split(line).length, 2, 'each website once');
  }
  const { idx } = await review.sessionData(ref);
  idx.sites.get(5).gsc = { available: false };
  const text = QC.reviewPrompt({ ctx: {}, work: [{ finding: DEMAND, original: byKey(FIXTURE.session, DEMAND), q: {}, fe: R.findingEvidence((await review.sessionData(ref)).session, idx, DEMAND) }], sites: idx.sites, renderEvidence: () => '' });
  assert.match(text, /site5\.test: phiên này không kèm số GSC.*không hạ mức/);
});

test('self-check before submit: narrows, refuses promotion and new numbers, survives an unusable answer', () => {
  const output = clone(FIXTURE.session.result);
  const flagged = Q.checkResult(output);
  const [key] = [...flagged.keys()];
  const [section, k] = key.split('/');
  const before = output.sections[section].findings.find((f) => f.key === k);
  const opts = { evidenceValues: [], valid: () => true };
  const get = (o) => o.sections[section].findings.find((f) => f.key === k);
  const bad = QC.applySelfCheck(clone(output), { revisions: [{ finding: key, statement: 'Thị trường đạt 987654 đơn.', claim_type: 'verified_fact', confidence: 'high', evidence_refs: before.evidence_refs }] }, flagged, opts);
  assert.ok(!/987654/.test(get(bad.output).statement), 'an untraced number never enters the report');
  const none = QC.applySelfCheck(clone(output), null, flagged, opts);
  assert.equal(Object.values(none.output.sections).flatMap((v) => v.findings).length, 49, 'an unusable answer loses nothing');
});

test('report overview model: numbers add up, tools count distinct findings, Skip changes nothing', async () => {
  const m = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'views', 'prepare', 'v2', 'model.mjs')).href);
  const session = FIXTURE.session;
  assert.equal(m.reportQuality(session, null), null, 'not read = no number');
  const state = { audits: [], skips: {}, skip_log: [], serp: [], trends: [] };
  const a = m.reportQuality(session, state);
  const c = a.counts;
  assert.equal(c.auto + c.decided + c.agent_todo + c.exception + c.missing, c.total);
  const red = m.findingsOf(session).filter((f) => f.claim === 'missing_evidence');
  for (const r of a.missingBy) assert.ok(r.count <= red.length, `${r.key}: distinct findings`);
  const skipped = { ...state, skips: Object.fromEntries(red.map((f) => [f.uid, { finding: f.uid, at: '2026-12-22T00:00:00Z', revision: 1 }])) };
  const b = m.reportQuality(session, skipped);
  assert.deepEqual([b.counts, b.missingBy], [a.counts, a.missingBy]);
});

test('auto allow offer: shown only when something ordinary waits; an unread or applied answer offers nothing', async () => {
  const m = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'views', 'prepare', 'v2', 'model.mjs')).href);
  assert.equal(m.autoAllowPlan(null), null);
  assert.equal(m.autoAllowPlan({ applied: true, auto_allowed: 3 }), null);
  const p = m.autoAllowPlan({ applied: false, total: 223, auto_allowed: 220, inherited_approved: 0, inherited_rejected: 0, exceptions: 3, by_reason: { doubt: 1, live_seo_target: 2 }, reason_labels: { doubt: 'Nghi vấn' } });
  assert.deepEqual([p.handled, p.exceptions, p.reasons[0]], [220, 3, { key: 'live_seo_target', count: 2, label: 'live_seo_target' }]);
});

// ---- Figures of queries, and summaries that neither lose nor harden a finding -------------------------------------
const REAL = require('./fixtures/market-research-query-real-answers.json');
const COLLAPSE = 'content_gaps/gap_core_b2b_ranking_collapse_on_primary_fabric_sites'; // finding #40
const TEN = ['owner_cluster_gsc_demand_concentration', 'owner_gsc_intent_mix_b2b_vs_informational', 'owner_gsc_offtopic_intent_dilution', 'opp_decree_08_green_packaging_transition', 'opp_thermal_delivery_bags_fb_niche', 'opp_quickwin_b2b_positions_4_to_20', 'trend_fb_thermal_bag_specialization', 'gap_core_b2b_ranking_collapse_on_primary_fabric_sites', 'gap_missing_transparent_pricing_moq_and_spec_pages', 'gap_low_ctr_b2b_near_page_one_queries'];
const turnsOf = (review, prefix) => { const dir = path.join(review.rootDir, 'audits', 'turns'); return fs.readdirSync(dir).filter((f) => f.startsWith(prefix)).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); };

test('regression #40: the 44 impressions of a query are saved as the Agent wrote them, not as the 93.031 of the website', async () => {
  const { review, ref, read, wait } = await setup({ report: sourceFixture(), sites: SOURCE_SITES });
  const answer = REAL.audits.find((a) => a.finding === COLLAPSE);
  assert.match(answer.revised_statement, /3\.978 xuống 44/);
  const saved = path.join(tmp('mrq-real-'), 'answers.json');
  fs.writeFileSync(saved, JSON.stringify({ audits: [answer] }));
  await withEnv({ MOCK_QUALITY_ANSWERS: saved }, async () => { await review.qualityRevise(ref, { providerId: 'mock-acp' }); await wait(); });
  const f = byKey((await read()).session, COLLAPSE);
  assert.equal(f.statement, answer.revised_statement);
  assert.ok(!/93\.031/.test(f.statement));
});

test('the review prompt holds the raw figures of the queries a finding names, on the websites it names', async () => {
  const { review, ref, wait } = await setup({ report: sourceFixture(), sites: SOURCE_SITES });
  await review.qualityRevise(ref, { providerId: 'mock-acp' });
  await wait();
  const prompts = turnsOf(review, 'aub_').map((x) => x.prompt).filter((p) => p.startsWith('MR_QUALITY_REVIEW'));
  // The group that reviews a finding; other groups may cite it as context.
  const promptOf = (key) => prompts.find((x) => x.split('<<<MR_QUALITY_REVIEW_ITEMS')[1].includes(`${key}","statement"`));
  for (const key of TEN) {
    const p = promptOf(key);
    const [evidence, rest] = p.split('<<<MR_QUALITY_REVIEW_ITEMS\n');
    const item = JSON.parse(rest.split('\nMR_QUALITY_REVIEW_ITEMS>>>')[0]).find((x) => x.finding.endsWith(`/${key}`));
    assert.equal(item.no_source, undefined, key);
    // Figures the host matched with a stored row are readable there, not only vouched for.
    const rows = N.checkArithmetic(item.statement, SOURCE_SITES).checked.filter((x) => x.level === 'query').map((x) => x.raw);
    for (const n of rows) assert.ok(new RegExp(`(?<![\\d.,])${n.replace(/\./g, '\\.')}`).test(evidence), `${key}: ${n}`);
  }
  assert.match(promptOf(COLLAPSE), /in túi vải không dệt: 597 nhấp, 14\.444 hiển thị, CTR 4,13%, vị trí 24,9; 28 ngày hiển thị 3\.978→44, nhấp 121→0/);
  assert.match(promptOf('owner_gsc_12m_monthly_peaks_and_troughs'), /site6\.test: .*2026-05 1,44/);
});

test('a figure the host matched is asked back when the Agent calls it unsourced', async () => {
  const { review, ref, wait } = await setup({ report: sourceFixture(), sites: SOURCE_SITES });
  const key = 'opportunities/opp_quickwin_b2b_positions_4_to_20';
  const saved = path.join(tmp('mrq-lost-'), 'answers.json');
  fs.writeFileSync(saved, JSON.stringify({ audits: [{ finding: key, verdict: 'revised', revised_statement: 'Có tín hiệu ở vài truy vấn B2B, cần rà soát trang đích.', revised_claim_type: 'inference', revised_confidence: 'medium', reasoning: 'x', rejected_numbers: ['418'] }] }));
  await withEnv({ MOCK_QUALITY_ANSWERS: saved }, async () => { await review.qualityRevise(ref, { providerId: 'mock-acp' }); await wait(); });
  const repair = turnsOf(review, 'aub_').map((x) => x.prompt).find((p) => p.startsWith('MR_QUALITY_REPAIR') && p.includes(key));
  assert.match(repair, /Các số 418 khớp dữ liệu gốc/);
});

const gapsResult = () => {
  const result = clone(sourceFixture().session.result);
  for (const a of REAL.audits) { const [s, k] = a.finding.split('/'); const f = result.sections[s].findings.find((x) => x.key === k); if (f && a.verdict === 'revised') Object.assign(f, { statement: a.revised_statement, claim_type: a.revised_claim_type || f.claim_type }); }
  return result;
};
const SECS = ['content_gaps', 'business_implications'];

test('summary: the real answer that hardened a finding and lost the content gaps is sent back, then completed', () => {
  const result = gapsResult();
  const opts = { result, sections: SECS, sites: SOURCE_SITES };
  const first = QC.readSummary(REAL.summary, opts);
  assert.match(first.problems.get('business_implications').join(), /ngăn chỉ mục/);
  assert.ok(!/ngăn chỉ mục/.test(first.sections.business_implications));
  // The main sentence stays, only its example with foreign figures goes.
  assert.match(first.sections.content_gaps, /truy vấn thương mại trụ cột sụt hiển thị/);
  assert.match(QC.summaryRepairPrompt(first.problems), /- content_gaps: .*thiếu f/);
  // Findings the text leaves out are added in their own words once no turn is left, never before.
  const some = { summary: REAL.summary.summary, sections: { content_gaps: [{ t: 'Nhiều truy vấn B2B ở vị trí 4–20 gần như không tạo ra lượt nhấp.', f: [1] }] } };
  const early = QC.readSummary(some, { ...opts, sections: ['content_gaps'] });
  assert.match(early.problems.get('content_gaps').join(), /chưa nêu phát hiện/);
  assert.deepEqual(early.added, []);
  const last = QC.readSummary(some, { ...opts, sections: ['content_gaps'], last: true });
  assert.ok(last.added.includes(COLLAPSE));
  assert.match(last.sections.content_gaps, /đồng loạt mất hiển thị|ghi nhận sụt hiển thị/);
});

test('summary: reviewing URLs may be summed up, acting on them may not; what is no fact is not told as one', () => {
  const f = (key, statement, claim_type) => ({ key, statement, claim_type, confidence: 'medium', evidence_refs: [] });
  const result = { sources: [], sections: { content_gaps: { label: 'x', findings: [f('a', 'Có thể rà soát từng URL ngoài ngành trước khi quyết định giữ hoặc noindex.', 'inference'), f('b', 'Giả thuyết: trang giá còn thiếu trên website.', 'assumption')] } } };
  const read = (items) => QC.readSummary({ summary: 'Báo cáo có vài nhận định.', sections: { content_gaps: items } }, { result, sections: ['content_gaps'] });
  const good = read([{ t: 'Rà soát từng URL ngoài ngành trước khi quyết định.', f: [1] }, { t: 'Trang giá còn thiếu trên website.', f: [2] }]);
  assert.equal(good.problems.size, 0);
  assert.equal(good.sections.content_gaps, 'Nhận định: Rà soát từng URL ngoài ngành trước khi quyết định. Giả thuyết: Trang giá còn thiếu trên website.');
  for (const t of ['Ngăn chỉ mục các cụm nội dung ngoài ngành.', 'Nên noindex nội dung ngoài ngành.', 'Chuyển hướng các URL ngoài ngành.']) assert.ok(read([{ t, f: [1] }]).problems.has('content_gaps'), t);
  assert.match(read([{ t: 'Thời tiết hôm nay đẹp.', f: [1, 2] }]).problems.get('content_gaps').join(), /chưa nêu phát hiện 1 .*2 /, 'naming a finding is not covering it');
});

test('second real run: a false "CTR 0,00%" of a whole group is caught, a right sum and "90 ngày" are not', () => {
  const of = (k) => N.checkArithmetic(REAL.second_run.audits.find((a) => a.finding.endsWith(k)).revised_statement, SOURCE_SITES);
  const zero = of('owner_gsc_offtopic_intent_dilution');
  assert.equal(zero.issues.length, 1);
  assert.match(N.describe(zero.issues[0]), /thương hiệu 11 việt nam" có 12 nhấp trên site6\.test/);
  assert.equal(N.fixNumbers('x', zero.issues), null);
  assert.deepEqual(of('opp_thermal_delivery_bags_fb_niche').issues, [], '"tổng 15.329" of the three queries before it');
  assert.deepEqual(of('gap_core_b2b_ranking_collapse_on_primary_fabric_sites').issues, [], '"vị trí trung bình 90 ngày 24,9"');
});

test('second real run: a correction of one sentence replaces that sentence, the rest of the summary stays', () => {
  const [first, second] = REAL.second_run.summary;
  const opts = { result: gapsResult(), sections: ['seasonality'], sites: SOURCE_SITES };
  const read = QC.readSummary(first, opts);
  assert.ok(read.problems.has('summary'));
  const merged = QC.mergeSummaries(first, second, read);
  assert.deepEqual(merged.summary.map((x) => x.t), first.summary.map((x, i) => (i === 3 ? second.summary[0].t : x.t)));
  assert.equal(merged.sections.seasonality.length, 2);
  assert.match(QC.readSummary(merged, { ...opts, last: true }).summary, /quà tặng doanh nghiệp, trường học.*mùa vụ và xu hướng/s);
  // Nothing usable came back: the first text stays, minus what cannot stand.
  assert.deepEqual(QC.mergeSummaries(first, null, read), first);
});

test('summary: a regulation is not told as a sign of demand', () => {
  const result = gapsResult();
  const read = (t) => QC.readSummary({ summary: [{ t, f: [1] }], sections: {} }, { result, sections: [], sites: SOURCE_SITES });
  assert.equal(read('Đoạn trích thị trường và Nghị định 08/2022/NĐ-CP là tín hiệu nhu cầu.'), null, 'nothing of it may stand');
  assert.equal(read('Quy định trong Nghị định 08/2022/NĐ-CP không đồng nghĩa nhu cầu mua; cần khảo sát.').problems.size, 0);
});

test('a legal date keeps its scope and exceptions, or is left out', () => {
  const flags = (statement, over = {}) => Q.checkClaim({ section: 'opportunities', key: 'k', statement, claim_type: 'inference', confidence: 'medium', evidence_refs: ['WEB-1'], ...over }, Q.contextOf({ sources: [{ ref: 'WEB-1', source_type: 'web', url: 'https://a.test/b' }] })).includes('legal_scope_omitted');
  // Other laws and goods than the ones of the report that showed the problem.
  assert.equal(flags('Theo Thông tư 12/2030/TT-ABC, từ ngày 01/07/2031 cấm nhập khẩu đồ chơi có pin tại cửa hàng.'), true);
  assert.equal(flags('Luật mới hạn chế lưu hành sơn dung môi từ năm 2031.'), true);
  assert.equal(flags('Theo Thông tư 12/2030/TT-ABC, từ 01/07/2031 cấm nhập khẩu đồ chơi có pin (theo phạm vi nguồn nêu). Giả thuyết: nhu cầu cần khảo sát.'), true, 'a hedge elsewhere does not restore the scope');
  assert.equal(flags('Theo Thông tư 12/2030/TT-ABC, từ ngày 01/07/2031 cấm nhập khẩu đồ chơi có pin rời dưới 3 V, trừ trường hợp phục vụ nghiên cứu.'), false);
  assert.equal(flags('Giả thuyết: nội dung về đồ chơi an toàn, trong bối cảnh Thông tư 12/2030/TT-ABC, có thể là cơ hội SEO.'), false, 'the opportunity stays without the detail');
  assert.equal(flags('GSC từ 01/07/2031 cho thấy hiển thị giảm ở nhóm balo.'), false);
});

test('a one-time cost divided by a quantity is not told as the price of a piece', () => {
  const cost = 'Chi phí làm khuôn một lần là 4–8 triệu đồng/mẫu.';
  const vague = 'Tương đương 40.000–80.000đ/chiếc ở 100 chiếc.';
  assert.equal(N.costShares(`${cost} ${vague}`).length, 1);
  assert.equal(N.costShares(vague, [cost]).length, 1, 'a summary sentence is judged by the finding it tells');
  assert.equal(N.costShares('Đơn giá 40.000–80.000đ/chiếc.', [`${cost} ${vague}`]).length, 1, 'also when it leaves the quantity out');
  assert.equal(N.costShares(`${cost} Chi phí khuôn phân bổ là 40.000–80.000đ/chiếc tại 100 chiếc.`).length, 1, 'has to say it is not the price');
  assert.deepEqual(N.costShares(`${cost} Chi phí khuôn phân bổ là 40.000–80.000đ/chiếc tại 100 chiếc: phép tính minh họa, không phải giá thành phẩm.`), []);
  assert.deepEqual(N.costShares(`${cost} Giá bán từ 95.000đ/chiếc ở 100 chiếc.`), [], 'a real price is left alone');
  assert.deepEqual(N.costShares('Giá túi từ 5.585đ đến 10.200đ/túi, MOQ từ 100 túi.'), []);
  assert.equal([...N.reviewNumbers(new Map([['a/b', { claim_type: 'verified_fact', statement: `${cost} ${vague}` }]])).values()][0][0].code, 'cost_share_as_price', 'the Agent is asked to correct it');
});

test('the saved canary text is sent back for exactly the reviewed errors', () => {
  const read = (t, f) => QC.unsupportedSentences(t, f.map((statement) => ({ statement, claim_type: 'verified_fact' })), SOURCE_SITES).problems.length;
  const cost = 'Chi phí một lần cho rập và mẫu duyệt khoảng 1,5–3 triệu đồng/mẫu, MOQ 100–300 cái.';
  assert.equal(read('WEB-6 cũng nêu tương đương 30.000–60.000đ/cái ở 50 cái và 5.000–10.000đ/cái ở 300 cái.', [cost, 'WEB-6 nêu 30.000–60.000đ/cái ở 50 cái và 5.000–10.000đ/cái ở 300 cái.']), 1);
  assert.equal(read('Nghị định 08/2022/NĐ-CP (từ 01/01/2026 hạn chế túi nilon khó phân hủy sinh học theo phạm vi nguồn) có thể là cơ hội SEO.', ['Nghị định 08/2022/NĐ-CP, từ 01/01/2026 không sản xuất túi nhỏ hơn 50 cm, trừ trường hợp xuất khẩu.']), 1);
});

test('decisions are kept on SEO-OPS: another computer sees them, a changed finding ends them, a refused call keeps nothing', async () => {
  const { review, research, seoData, ref, s, calls, read, fake } = await setup({ decisions: true });
  const other = new R.MarketResearchReview({ research, seoData, rootDir: tmp('mrq-other-'), emit: () => {} });
  const red = (await review.evidenceReview(ref)).rows.find((r) => r.red && r.can_skip).finding;
  assert.equal((await review.skipFindings(ref, [red], { reason: 'Mẫu nhỏ' })).skipped, 1);
  const sent = calls.at(-1);
  assert.deepEqual([sent.action, sent.data.decision, sent.data.items[0].finding, sent.data.items[0].expected_revision], ['review-decision', 'skip', red, 1]);
  const there = async () => (await other.evidenceReview(ref)).rows.find((r) => r.finding === red);
  assert.deepEqual([(await there()).state, (await there()).skip.reason], ['skipped', 'Mẫu nhỏ']);
  assert.deepEqual(other.auditState(ref).skips, {}, 'nothing was copied to the other computer');

  // The other computer reopens it; this one follows although its own file still has the skip.
  await other.reopenFinding(ref, red);
  assert.ok(review.auditState(ref).skips[red]);
  assert.notEqual((await review.evidenceReview(ref)).rows.find((r) => r.finding === red).state, 'skipped');

  // Keep as is: decided for the other computer too, which has no self-review of its own.
  const { q } = await read();
  const row = q.rows.find((r) => r.bucket === 'agent_todo');
  const st = review.auditState(ref);
  st.audits.unshift({ id: 'aud_keep1', kind: 'quality', finding: row.finding, base: { revision: 1 }, verdict: 'withdrawn', exceptions: ['withdraw'], at: new Date().toISOString() });
  review.saveAudit(ref, st);
  assert.equal((await review.resolveQuality(ref, ['aud_keep1'], 'keep')).done, 1);
  const seen = async (r) => r.qualityReviewOf(await research.session(ref), r.auditState(ref)).rows.find((x) => x.finding === row.finding);
  assert.deepEqual([(await seen(review)).bucket, (await seen(other)).bucket, (await seen(other)).read], ['decided', 'decided', true]);

  // The finding changes: the decision was about the old text.
  s.revs[row.finding].revision = 2;
  assert.deepEqual([(await seen(review)).bucket, (await seen(other)).bucket], ['agent_todo', 'agent_todo']);

  // Server unreachable: an error, and no decision that only this computer would show.
  const before = JSON.stringify(review.auditState(ref).skips);
  const handle = fake.handle;
  fake.handle = (a, ...rest) => (a === 'review-decision' ? { status: 503, body: { error: { code: 'down', message: 'Máy chủ bận' } } } : handle(a, ...rest));
  await assert.rejects(review.skipFindings(ref, [red]), /Máy chủ bận/);
  fake.handle = handle;
  assert.equal(JSON.stringify(review.auditState(ref).skips), before);
});

test('decisions made before SEO-OPS kept them: shown, uploaded once when the user says so, never over a newer one', async () => {
  const ui = await import(pathToFileURL(path.join(__dirname, '../src/renderer/views/prepare/v2/model.mjs')).href);
  const { review, research, ref, s, calls } = await setup({ decisions: true });
  const reds = (await review.evidenceReview(ref)).rows.filter((r) => r.red && r.can_skip).map((r) => r.finding);
  assert.ok(reds.length >= 3);
  const old = (finding, revision) => ({ finding, at: '2026-12-20T03:00:00.000Z', reason: null, evidence_refs: [], audit_id: null, verdict: null, revision });
  const st = review.auditState(ref);
  st.skips = { [reds[0]]: old(reds[0], 1), [reds[1]]: old(reds[1], 1), [reds[2]]: old(reds[2], 9), 'gone/finding': old('gone/finding', 1) };
  review.saveAudit(ref, st);
  s.review_log = [{ finding: reds[1], decision: 'reopen', revision: 1, at: '2026-12-28T00:00:00Z', evidence_refs: [] }];
  const states = async () => { const rows = (await review.evidenceReview(ref)).rows; return reds.slice(0, 3).map((k) => rows.find((r) => r.finding === k).state === 'skipped'); };
  assert.deepEqual(await states(), [true, false, false], 'still in force here; reopened on the server; made on another version');
  const count = async () => ui.decisionsToUpload(await research.session(ref), review.auditState(ref));
  assert.equal(await count(), 1);
  assert.equal(calls.length, 0, 'nothing is sent by itself');
  assert.deepEqual(await review.uploadDecisions(ref), { uploaded: 1, failed: [] });
  assert.deepEqual([calls.length, calls[0].data.source, calls[0].data.items.map((i) => i.finding), calls[0].data.items[0].decided_at], [1, 'import', [reds[0]], '2026-12-20T03:00:00.000Z']);
  assert.deepEqual([await count(), await states()], [0, [true, false, false]]);
  await assert.rejects(review.uploadDecisions(ref), (e) => e.kind === 'invalid');
  assert.equal(calls.length, 1);

  // A closed report takes no decisions: nothing is offered.
  s.status = 'approved';
  assert.equal(await count(), 0);
});

test('a decision is refused when the finding changed after it was shown, and when the server takes none for the report', async () => {
  const { review, research, ref, s, calls, fake } = await setup({ decisions: true });
  const [red, other] = (await review.evidenceReview(ref)).rows.filter((r) => r.red && r.can_skip).map((r) => r.finding);
  s.revs[red].revision = 2;
  const res = await review.skipFindings(ref, [red, other], { seen: { [red]: 1, [other]: 1 } });
  assert.deepEqual([res.findings, res.refused.map((r) => r.finding)], [[other], [red]]);
  assert.match(res.refused[0].message, /đổi nội dung sau khi bạn xem/);
  assert.deepEqual(calls.at(-1).data.items.map((i) => i.finding), [other], 'the changed one is not sent');
  assert.equal(review.auditState(ref).skips[red], undefined);
  assert.equal((await review.skipFindings(ref, [red], { seen: { [red]: 2 } })).skipped, 1, 'decided on the new text');
  await review.reopenFinding(ref, red);

  // Approved on another computer, or an account without every website of the report: nothing is kept only here.
  const sent = calls.length;
  const before = JSON.stringify(review.auditState(ref));
  s.status = 'approved';
  await assert.rejects(review.skipFindings(ref, [red], { seen: { [red]: 2 } }), (e) => e.kind === 'conflict' && /đã duyệt/.test(e.message));
  s.status = 'review';
  const handle = fake.handle;
  fake.handle = (...a) => { const r = handle(...a); if (r.body && r.body.actions) r.body.actions.can_record_decisions = false; return r; };
  await assert.rejects(review.skipFindings(ref, [red]), /đủ website/);
  await assert.rejects(review.resolveQuality(ref, ['aud_x'], 'keep'), /đủ website/);
  assert.equal((await research.session(ref)).actions.can_record_decisions, false);
  assert.deepEqual([calls.length, JSON.stringify(review.auditState(ref))], [sent, before]);
});

test('an older server keeps no decisions: skip and keep stay in the local file, nothing is sent or offered', async () => {
  const ui = await import(pathToFileURL(path.join(__dirname, '../src/renderer/views/prepare/v2/model.mjs')).href);
  const { review, research, ref, calls } = await setup();
  const red = (await review.evidenceReview(ref)).rows.find((r) => r.red && r.can_skip).finding;
  await review.skipFindings(ref, [red]);
  assert.equal((await review.evidenceReview(ref)).rows.find((r) => r.finding === red).state, 'skipped');
  const session = await research.session(ref);
  assert.deepEqual([calls.length, ui.decisionsToUpload(session, review.auditState(ref)), ui.numberWarnings(session).size], [0, 0, 0]);
  await review.reopenFinding(ref, red);
  assert.deepEqual([calls.length, review.auditState(ref).skips], [0, {}]);
  assert.deepEqual([...ui.numberWarnings({ number_warnings: [{ finding: 'a/b', numbers: ['37%'] }] })], [['a/b', ['37%']]]);
});
