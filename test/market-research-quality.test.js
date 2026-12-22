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

const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'market-research-49-findings.json'), 'utf8'));
const MOCK_AGENT = path.join(__dirname, 'fixtures', 'mock-research-agent.js');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const clone = (v) => JSON.parse(JSON.stringify(v));
const OPPORTUNITY = /rPET|tái chế|phôi|nhiếp ảnh|máy ảnh|EDC|marketplace|sàn thương mại/i;

async function setup() {
  const fake = createMarketResearchFake({ gsc: true, singleVersion: true });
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
    output: clone(FIXTURE.session.result), validated: { sources: new Map(), warnings: [], stats: {} }, validation: { ok: true, issues: [], warnings: [] } };
  fake.state.sessions.push(s);
  const root = tmp('mrq-runs-');
  const seoData = new SeoDataService({ rootDir: tmp('mrq-sd-'), accountKey: () => 'p_x' });
  const research = new MarketResearchService({ call, seoData, rootDir: root, providerId: 'mock-acp', skillEco: { async overview() { return { skills: [] }; }, async toolsView() { return []; } },
    createAgent: researchAgentFactory({ baseDir: tmp('mrq-agent-'), mockAgentPath: MOCK_AGENT }), model: async () => 'mock-research', webResearch: new WebResearch({ fetcher: async () => { throw new Error('no network in this test'); } }) });
  const review = new R.MarketResearchReview({ research, seoData, rootDir: root, emit: () => {} });
  const read = async () => { const session = await research.session(s.ref); return { session, q: review.qualityReviewOf(session, review.auditState(s.ref)) }; };
  const wait = async () => { const e = review.running.get(s.ref); if (e) await e.promise; };
  return { fake, review, ref: s.ref, s, calls, read, wait };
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
  for (const [key, f] of after) {
    assert.equal(f.id, first.get(key).id, `${key} keeps its id`);
    if (f.revision > first.get(key).revision) {
      changed += 1;
      const h = s.revs[key].history;
      assert.equal(h[0].statement, first.get(key).statement, 'first text kept in history');
      assert.ok(f.evidence_refs.every((r) => first.get(key).evidence_refs.includes(r)), 'no evidence added');
    }
  }
  assert.equal(changed, q.counts.fixed);
  const applied = calls.filter((c) => c.action === 'apply-audit');
  assert.equal(applied.length, changed);
  assert.ok(applied.every((c) => c.data.decision_source === 'auto'));
  assert.ok(!calls.some((c) => c.action !== 'apply-audit'), 'no approval, no search, no other write');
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

test('coverage: all 49 are read once, also the ones no rule sees; the twelve missed by the rules are among them', async () => {
  const { review, ref, read, wait } = await setup();
  const before = (await read()).q;
  const silent = before.rows.filter((r) => !r.flags.length && r.claim_type !== 'missing_evidence').map((r) => r.finding);
  const missedByRules = silent.filter((k) => FIXTURE.reference_audit[k] && FIXTURE.reference_audit[k] !== 'keep');
  assert.equal(missedByRules.length, 12, 'the independent audit criticised twelve findings the rules do not signal');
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
  assert.deepEqual([q.counts.read, q.counts.unread, results[0].status, results[0].left], [24, 25, 'failed', 25]);
  assert.match(results[0].detail, /Đã đọc 24\/49/);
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
