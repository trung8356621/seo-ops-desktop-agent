'use strict';

// Quick Audit → finding re-audit lifecycle: the shared rule read by Electron main (enforcement) and Prepare V2.
const test = require('node:test');
const assert = require('node:assert/strict');
const ER = require('../src/shared/evidence-review');

const NOW = Date.parse('2026-12-21T12:00:00Z');
const F = (key, capabilities = [], revision = 1, claim_type = 'missing_evidence') => ({ key, claim_type, revision, capabilities });
const serp = (ref, extra = {}) => ({ ref, query: 'q', retrieved_at: '2026-12-21T03:24:51Z', fresh_until: '2026-12-28T03:24:51Z', quick_audit_id: 'sqa_1', ...extra });
// Shape of the production run sqa_4657f2c7325c (1 SERP + 2 Trends, three findings).
const run = (status = 'completed') => ({ id: 'sqa_1', status, ended_at: '2026-12-21T03:26:03Z', result: {
  queries: [{ query: 'a', findings: ['search_intent/serp'], source_ref: 'SERP-a' }, { query: 'b', findings: ['seasonality/peaks', 'market_trends/growth'], source_ref: 'TRD-b' }, { query: 'c', findings: ['seasonality/peaks', 'market_trends/growth'], source_ref: 'TRD-c' }],
  findings: [{ finding: 'search_intent/serp', observations: [{ text: 'x', evidence_refs: ['SERP-a'] }], sufficiency: 'sample', remaining_gaps: ['top 20'] }],
} });
const FINDINGS = [F('search_intent/serp', ['serp_snapshot']), F('seasonality/peaks', ['trend_tool']), F('market_trends/growth', ['trend_tool']), F('market_demand/volume', ['keyword_volume'])];
const base = () => ({ serp: [serp('SERP-a')], trends: [serp('TRD-b'), serp('TRD-c')], serp_audits: [run()], audits: [] });
const audit = (finding, refs, extra = {}) => ({ id: `aud_${finding.length}${refs.length}`, finding, kind: 'evidence', at: '2026-12-21T04:00:00Z', verdict: 'revised', base: { finding_id: 1, revision: 1 }, original: { statement: 'old', claim_type: 'missing_evidence' }, revised: { statement: 'new', claim_type: 'inference', confidence: 'low' }, evidence_basis: refs, evidence: refs.map((ref) => ({ ref })), remaining_gaps: [], promotion: true, applied: false, ...extra });

test('evidence stored by a completed Quick Audit is linked to its findings and awaits a re-audit; no new search', () => {
  const r = ER.evidenceReview({ findings: FINDINGS, state: base(), now: NOW });
  assert.deepEqual(r.counts, { pending: 3, proposed: 0, needs_evidence: 0, stale: 0, updated: 0 });
  assert.deepEqual(r.rows.find((x) => x.finding === 'seasonality/peaks').new_refs, ['TRD-b', 'TRD-c']);
  assert.ok(r.rows.every((x) => x.linked_by === 'quick_audit'));
  assert.ok(!r.rows.some((x) => x.finding === 'market_demand/volume'), 'no evidence for that capability: not part of the lifecycle');
  assert.deepEqual(r.by_capability, { serp_snapshot: { stored: 1, new: 1, expired: 0 }, trend_tool: { stored: 2, new: 2, expired: 0 } });
  assert.equal(r.new_evidence, 3);
  assert.equal(r.next_search.reason, 'evidence_pending');
  assert.deepEqual(ER.searchAllowed(r), { allowed: false, reason: 'evidence_pending' });
  assert.deepEqual(ER.searchAllowed(r, { expand: true }), { allowed: true, reason: 'expand' }, 'only an explicit Owner expansion (never offered by the screens while evidence is pending)');
});

test('re-audit outcomes: proposed, needs_evidence (gaps open a search), stale after another revision, updated after apply', () => {
  const s = base();
  s.audits = [
    audit('search_intent/serp', ['SERP-a'], { remaining_gaps: ['top 20 cho nhóm balo'] }),
    audit('seasonality/peaks', ['TRD-b', 'TRD-c'], { verdict: 'needs_evidence', revised: null, remaining_gaps: ['nhiều năm'] }),
    audit('market_trends/growth', ['TRD-b', 'TRD-c']),
  ];
  const findings = FINDINGS.map((f) => (f.key === 'market_trends/growth' ? { ...f, revision: 2 } : f));
  let r = ER.evidenceReview({ findings, state: s, now: NOW });
  const by = new Map(r.rows.map((x) => [x.finding, x.state]));
  assert.equal(by.get('search_intent/serp'), 'proposed');
  assert.equal(by.get('seasonality/peaks'), 'needs_evidence');
  assert.equal(by.get('market_trends/growth'), 'stale', 'the finding changed after the re-audit');
  assert.equal(r.by_capability.trend_tool.new, 0);
  assert.equal(r.next_search.reason, 'evidence_pending', 'a stale row must be re-audited first');
  // Owner applied the SERP proposal; the stale one was re-audited on the current revision.
  s.audits[0].applied = true;
  s.audits[2].base.revision = 2;
  r = ER.evidenceReview({ findings, state: s, now: NOW });
  assert.equal(r.rows.find((x) => x.finding === 'search_intent/serp').state, 'updated');
  assert.equal(r.next_search.reason, 'gaps');
  assert.deepEqual(r.next_search.findings.sort(), ['search_intent/serp', 'seasonality/peaks']);
  assert.deepEqual(ER.searchAllowed(r), { allowed: true, reason: 'gaps' });
});

test('an updated finding keeps its state after leaving the missing-evidence list; new evidence makes it pending again', () => {
  const s = base();
  s.audits = [audit('search_intent/serp', ['SERP-a'], { applied: true })];
  const findings = [F('search_intent/serp', [], 2, 'inference')];
  let r = ER.evidenceReview({ findings, state: s, now: NOW });
  assert.equal(r.rows[0].state, 'updated');
  s.serp.push(serp('SERP-z'));
  s.serp_audits.unshift({ id: 'sqa_2', status: 'completed', result: { queries: [{ findings: ['search_intent/serp'], source_ref: 'SERP-z' }], findings: [] } });
  r = ER.evidenceReview({ findings, state: s, now: NOW });
  assert.equal(r.rows[0].state, 'pending');
  assert.deepEqual(r.rows[0].new_refs, ['SERP-z']);
});

test('next search: retry after a failed run, expired evidence, nothing to search (Owner expansion only), first collection', () => {
  const failed = { ...base(), serp_audits: [{ id: 'sqa_9', status: 'failed' }, run()] };
  assert.equal(ER.evidenceReview({ findings: FINDINGS, state: failed, now: NOW }).next_search.reason, 'retry');
  const s = base();
  s.audits = [audit('search_intent/serp', ['SERP-a']), audit('seasonality/peaks', ['TRD-b', 'TRD-c'], { applied: true }), audit('market_trends/growth', ['TRD-b', 'TRD-c'], { verdict: 'upheld', revised: null })];
  let r = ER.evidenceReview({ findings: FINDINGS, state: s, now: NOW });
  assert.equal(r.next_search.reason, 'evaluated');
  assert.deepEqual(ER.searchAllowed(r), { allowed: false, reason: 'evaluated' });
  assert.deepEqual(ER.searchAllowed(r, { expand: true }), { allowed: true, reason: 'expand' });
  r = ER.evidenceReview({ findings: FINDINGS, state: s, now: Date.parse('2027-01-10T00:00:00Z') });
  assert.equal(r.next_search.reason, 'expired');
  assert.equal(r.by_capability.serp_snapshot.expired, 1);
  r = ER.evidenceReview({ findings: FINDINGS, state: { serp: [], trends: [], serp_audits: [], audits: [] }, now: NOW });
  assert.equal(r.next_search.reason, 'no_evidence');
  assert.equal(r.rows.length, 0);
});

test('evidence from a manual Quick Audit (no agent links) is linked by the capability the finding still needs', () => {
  const s = { serp: [serp('SERP-m', { quick_audit_id: null })], trends: [], serp_audits: [], audits: [] };
  const r = ER.evidenceReview({ findings: FINDINGS, state: s, now: NOW });
  assert.deepEqual(r.rows.map((x) => [x.finding, x.state, x.linked_by]), [['search_intent/serp', 'pending', 'capability']]);
});

test('reviewFindingsOf reads the capability from session.gaps (same source as the tool requirements)', () => {
  const session = { gaps: [{ kind: 'missing_evidence', id: 'search_intent/serp', capability: 'serp_snapshot' }, { kind: 'capability_missing', capability: 'trend_tool' }],
    result: { sections: { search_intent: { findings: [{ key: 'serp', claim_type: 'missing_evidence', revision: 3 }, { key: 'gone', withdrawn: true }] } } } };
  assert.deepEqual(ER.reviewFindingsOf(session), [{ key: 'search_intent/serp', claim_type: 'missing_evidence', revision: 3, capabilities: ['serp_snapshot'] }]);
});

test('expired evidence that no re-audit read is to be refreshed, not evaluated', () => {
  const r = ER.evidenceReview({ findings: FINDINGS, state: base(), now: Date.parse('2027-01-10T00:00:00Z') });
  assert.equal(r.counts.pending, 0);
  assert.equal(r.next_search.reason, 'expired');
  assert.deepEqual(ER.searchAllowed(r), { allowed: true, reason: 'expired' });
});
