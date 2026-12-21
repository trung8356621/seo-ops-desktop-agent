'use strict';

// Quick Audit → finding re-audit lifecycle: the shared rule read by Electron main (enforcement) and Prepare V2.
const test = require('node:test');
const assert = require('node:assert/strict');
const ER = require('../src/shared/evidence-review');
const PROD = require('./fixtures/reaudit-production-2026-12-21.json');

const NOW = Date.parse('2026-12-21T12:00:00Z');
const clone = (x) => JSON.parse(JSON.stringify(x));
const F = (key, capabilities = [], revision = 1, claim_type = 'missing_evidence') => ({ key, claim_type, revision, capabilities });
const serp = (ref, extra = {}) => ({ ref, query: 'q', retrieved_at: '2026-12-21T03:24:51Z', fresh_until: '2026-12-28T03:24:51Z', quick_audit_id: 'sqa_1', ...extra });
const run = (status = 'completed') => ({ id: 'sqa_1', status, findings: ['search_intent/serp', 'seasonality/peaks', 'market_trends/growth'], ended_at: '2026-12-21T03:26:03Z', result: {
  queries: [{ query: 'a', findings: ['search_intent/serp'], source_ref: 'SERP-a' }, { query: 'b', findings: ['seasonality/peaks', 'market_trends/growth'], source_ref: 'TRD-b' }, { query: 'c', findings: ['seasonality/peaks', 'market_trends/growth'], source_ref: 'TRD-c' }],
  findings: [{ finding: 'search_intent/serp', observations: [{ text: 'x', evidence_refs: ['SERP-a'] }], sufficiency: 'sample', remaining_gaps: ['top 20'] }],
} });
const FINDINGS = [F('search_intent/serp', ['serp_snapshot']), F('seasonality/peaks', ['trend_tool']), F('market_trends/growth', ['trend_tool']), F('market_demand/volume', ['keyword_volume_tool'])];
const base = () => ({ serp: [serp('SERP-a')], trends: [serp('TRD-b'), serp('TRD-c')], serp_audits: [run()], audits: [], batches: [] });
const audit = (finding, refs, extra = {}) => ({ id: `aud_${finding.length}${refs.length}`, finding, kind: 'evidence', at: '2026-12-21T04:00:00Z', verdict: 'revised', base: { finding_id: 1, revision: 1 }, original: { statement: 'old', claim_type: 'missing_evidence' }, revised: { statement: 'new', claim_type: 'inference', confidence: 'low' }, evidence_basis: refs, evidence: refs.map((ref) => ({ ref })), remaining_gaps: [], promotion: true, applied: false, ...extra });
const states = (r) => Object.fromEntries(r.rows.map((x) => [x.finding, x.state]));

test('production re-audit (3 × upheld): evaluated, no change, nothing to apply, no new search or re-audit offered', () => {
  const r = ER.evidenceReview({ findings: PROD.findings, state: clone(PROD.state), now: NOW });
  assert.deepEqual(r.results, { evaluated: 3, changes: 0, kept: 3, failed: 0, applied: 0 });
  assert.equal(r.counts.unchanged, 3);
  assert.equal(r.counts.proposed, 0, 'upheld is not a change to apply');
  assert.equal(r.counts.awaiting_evidence, 3, 'volume / traffic / pricing: no suitable tool');
  assert.equal(r.counts.red, 6);
  assert.equal(r.next_search.reason, 'evaluated', 'upheld gaps do not reopen a search by themselves');
  assert.deepEqual(ER.searchAllowed(r), { allowed: false, reason: 'evaluated' });
  for (const row of r.rows.filter((x) => x.state === 'unchanged')) {
    assert.equal(row.action.label, 'Audit lại', 'audited before: never plain "Audit"');
    assert.equal(row.action.allowed, false);
    assert.match(row.action.reason, /bộ bằng chứng này/);
    assert.equal(row.can_skip, true);
    assert.ok(row.audit.remaining_gaps.length >= 3);
  }
  const vol = r.rows.find((x) => x.finding === 'market_demand/missing_external_keyword_search_volume');
  assert.equal(vol.action.allowed, false);
  assert.match(vol.action.reason, /Chưa có công cụ hoặc nguồn dữ liệu phù hợp \(Volume từ khóa\)/);
  assert.equal(vol.action.label, 'Audit');
});

test('skip one, skip the rest: kept as skipped (Mở lại), red counter unchanged; new evidence after the skip reopens it', () => {
  const s = clone(PROD.state);
  const keys = PROD.findings.slice(0, 3).map((f) => f.key);
  const r0 = ER.evidenceReview({ findings: PROD.findings, state: s, now: NOW });
  const rec = (k) => { const row = r0.rows.find((x) => x.finding === k); return { at: '2026-12-21T05:00:00Z', reason: null, evidence_refs: row.refs, audit_id: row.audit.id, verdict: row.audit.verdict }; };
  s.skips = { [keys[0]]: rec(keys[0]) };
  let r = ER.evidenceReview({ findings: PROD.findings, state: s, now: NOW });
  assert.equal(states(r)[keys[0]], 'skipped');
  assert.equal(r.counts.unchanged, 2);
  const sk = r.rows.find((x) => x.finding === keys[0]);
  assert.deepEqual([sk.action.label, sk.action.allowed, sk.can_skip], ['Mở lại', true, false]);
  s.skips[keys[1]] = rec(keys[1]); s.skips[keys[2]] = rec(keys[2]);
  r = ER.evidenceReview({ findings: PROD.findings, state: s, now: NOW });
  assert.equal(r.counts.skipped, 3);
  assert.equal(r.counts.red, 6, 'skip never changes the claim type: still red, still out of downstream');
  assert.equal(r.next_search.reason, 'evaluated');
  // New suitable evidence for one skipped finding: it awaits a re-audit again (Audit lại allowed).
  s.serp.push(serp('SERP-new'));
  s.serp_audits.unshift({ id: 'sqa_2', status: 'completed', findings: [keys[0]], result: { queries: [{ findings: [keys[0]], source_ref: 'SERP-new' }], findings: [] } });
  r = ER.evidenceReview({ findings: PROD.findings, state: s, now: NOW });
  const back = r.rows.find((x) => x.finding === keys[0]);
  assert.equal(back.state, 'pending');
  assert.deepEqual(back.new_refs, ['SERP-new']);
  assert.deepEqual([back.action.label, back.action.allowed], ['Audit lại', true]);
  assert.equal(states(r)[keys[1]], 'skipped', 'others stay skipped');
});

test('work states: untouched (Audit), pending, failed run (Thử lại), proposed, stale, updated', () => {
  const s = base();
  let r = ER.evidenceReview({ findings: FINDINGS, state: { serp: [], trends: [], serp_audits: [], audits: [], batches: [] }, now: NOW });
  assert.deepEqual(states(r), { 'search_intent/serp': 'untouched', 'seasonality/peaks': 'untouched', 'market_trends/growth': 'untouched', 'market_demand/volume': 'awaiting_evidence' });
  assert.equal(r.rows[0].action.label, 'Audit');
  assert.equal(r.rows[0].action.allowed, false, 'no evidence yet: nothing to audit');
  assert.equal(r.next_search.reason, 'no_evidence');
  r = ER.evidenceReview({ findings: FINDINGS, state: s, now: NOW });
  assert.equal(r.counts.pending, 3);
  assert.equal(r.next_search.reason, 'evidence_pending');
  s.batches = [{ id: 'aub_x', kind: 'evidence', status: 'failed', started_at: '2026-12-21T04:10:00Z', items: ['search_intent/serp'], error: { message: 'timeout' } }];
  r = ER.evidenceReview({ findings: FINDINGS, state: s, now: NOW });
  const f = r.rows.find((x) => x.finding === 'search_intent/serp');
  assert.deepEqual([f.state, f.action.label, f.action.allowed], ['failed', 'Thử lại', true]);
  assert.equal(r.results.failed, 1);
  s.audits = [audit('search_intent/serp', ['SERP-a'], { at: '2026-12-21T04:20:00Z' }), audit('seasonality/peaks', ['TRD-b', 'TRD-c']), audit('market_trends/growth', ['TRD-b', 'TRD-c'])];
  const findings = FINDINGS.map((x) => (x.key === 'market_trends/growth' ? { ...x, revision: 2 } : x));
  r = ER.evidenceReview({ findings, state: s, now: NOW });
  assert.equal(states(r)['search_intent/serp'], 'proposed');
  assert.equal(states(r)['market_trends/growth'], 'stale');
  assert.deepEqual(r.results, { evaluated: 3, changes: 3, kept: 0, failed: 0, applied: 0 });
  s.audits[0].applied = true;
  r = ER.evidenceReview({ findings: findings.map((x) => (x.key === 'search_intent/serp' ? { ...x, revision: 2, claim_type: 'inference', capabilities: [] } : x)), state: s, now: NOW });
  assert.equal(states(r)['search_intent/serp'], 'updated');
});

test('next search: needs_evidence opens a scoped search; retry after a failed Quick Audit; expired evidence; Owner expansion', () => {
  const s = base();
  s.audits = [audit('search_intent/serp', ['SERP-a'], { verdict: 'needs_evidence', revised: null, remaining_gaps: ['top 20 nhóm balo'] }), audit('seasonality/peaks', ['TRD-b', 'TRD-c'], { verdict: 'upheld', revised: null }), audit('market_trends/growth', ['TRD-b', 'TRD-c'], { verdict: 'upheld', revised: null })];
  let r = ER.evidenceReview({ findings: FINDINGS, state: s, now: NOW });
  assert.equal(r.next_search.reason, 'gaps');
  assert.deepEqual(r.next_search.findings, ['search_intent/serp']);
  s.skips = { 'search_intent/serp': { at: 'x', evidence_refs: ['SERP-a'] } };
  r = ER.evidenceReview({ findings: FINDINGS, state: s, now: NOW });
  assert.equal(r.next_search.reason, 'evaluated', 'a skipped finding does not reopen a search');
  assert.deepEqual(ER.searchAllowed(r, { expand: true }), { allowed: true, reason: 'expand' });
  const failed = { ...base(), serp_audits: [{ id: 'sqa_9', status: 'failed' }, run()] };
  assert.equal(ER.evidenceReview({ findings: FINDINGS, state: failed, now: NOW }).next_search.reason, 'retry');
  r = ER.evidenceReview({ findings: FINDINGS, state: base(), now: Date.parse('2027-01-10T00:00:00Z') });
  assert.equal(r.counts.pending, 0, 'expired evidence is refreshed, not evaluated');
  assert.equal(r.next_search.reason, 'expired');
});

test('evidence from a manual Quick Audit (no agent links) is linked by the capability the finding still needs', () => {
  const s = { serp: [serp('SERP-m', { quick_audit_id: null })], trends: [], serp_audits: [], audits: [] };
  const r = ER.evidenceReview({ findings: FINDINGS, state: s, now: NOW });
  const row = r.rows.find((x) => x.finding === 'search_intent/serp');
  assert.deepEqual([row.state, row.linked_by], ['pending', 'capability']);
});

test('reviewFindingsOf reads the capability from session.gaps (same source as the tool requirements)', () => {
  const session = { gaps: [{ kind: 'missing_evidence', id: 'search_intent/serp', capability: 'serp_snapshot' }, { kind: 'capability_missing', capability: 'trend_tool' }],
    result: { sections: { search_intent: { findings: [{ key: 'serp', claim_type: 'missing_evidence', revision: 3 }, { key: 'gone', withdrawn: true }] } } } };
  assert.deepEqual(ER.reviewFindingsOf(session), [{ key: 'search_intent/serp', claim_type: 'missing_evidence', revision: 3, capabilities: ['serp_snapshot'] }]);
});
