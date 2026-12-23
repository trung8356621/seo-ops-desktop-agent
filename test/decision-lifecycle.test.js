'use strict';
/**
 * Prepare decision lifecycle (Desktop side): apply accepted re-audits to the draft, single approval, analytical
 * Market Research input, Website Direction review fields, proposed topic additions and the grouped Prepare model.
 * No real AI, no network: stub backends only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const R = require('../src/main/market-research/review');
const { MarketResearchService } = require('../src/main/market-research/service');
const { analyticalMarketResearch, approvedMarketResearch, compileGroupDirectionsPayload } = require('../src/main/adapters/seo-ops/industry-direction-payload');
const { validateAgentStrategyOutput, WEBSITE_STRATEGY_CRITERIA } = require('../src/shared/website-strategy');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const REF = 'mrse_lifecycle01';

function auditRecord(extra = {}) {
  return {
    id: 'aud_000000000001', finding: 'market_demand/school-peak', section: 'market_demand', at: '2026-12-19T08:00:00.000Z',
    original: { statement: 'Nhu cầu tăng mạnh vào tháng 8.', claim_type: 'missing_evidence', confidence: 'low', evidence_refs: [], site_ids: [] },
    base: { finding_id: 41, revision: 1 },
    objection: 'SERP cho thấy nhu cầu mùa tựu trường.', verdict: 'revised',
    revised: { statement: 'Nhu cầu "balo học sinh" tăng vào tháng 7-8 (SERP).', claim_type: 'verified_fact', confidence: 'medium', evidence_refs: ['SERP-1a2b3c4d'] },
    reasoning: 'SERP snapshot dated 2026-12-18.',
    evidence: [{ ref: 'SERP-1a2b3c4d', title: 'balo học sinh', url: 'https://www.google.com/search?q=balo+hoc+sinh', date: '2026-12-18', excerpt: 'People also ask…' }],
    untraced_numbers: [], provider: 'mock-acp', model: 'mock', advisory: true, applied: false,
    ...extra,
  };
}

function reviewWith(research, audits) {
  const root = tmp('mr-lifecycle-');
  fs.mkdirSync(path.join(root, 'audits'), { recursive: true });
  fs.writeFileSync(path.join(root, 'audits', `${REF}.json`), JSON.stringify({ contract: R.AUDIT_CONTRACT, session_ref: REF, queue: [], audits, batches: [] }));
  const events = [];
  return { review: new R.MarketResearchReview({ research, rootDir: root, emit: (e) => events.push(e) }), events };
}

test('accepted re-audit updates the current draft finding with the revision it was made on', async () => {
  const calls = [];
  const research = { applyAudit: async (ref, body) => { calls.push({ ref, body }); return { applied: { verdict: 'revised', finding_id: 41, revision: 2, status: 'active' } }; } };
  const { review, events } = reviewWith(research, [auditRecord()]);
  const res = await review.applyAudit(REF, 'aud_000000000001');
  assert.equal(res.applied.revision, 2);
  assert.equal(calls.length, 1);
  const b = calls[0].body;
  assert.equal(b.session_ref, REF);
  assert.equal(b.finding_id, 41);
  assert.equal(b.expected_revision, 1, 'stale concurrent edits are rejected by the backend against this revision');
  assert.equal(b.verdict, 'revised');
  assert.deepEqual(b.revised.evidence_refs, ['SERP-1a2b3c4d']);
  assert.equal(b.evidence[0].url, 'https://www.google.com/search?q=balo+hoc+sinh');
  const state = review.auditState(REF);
  assert.equal(state.audits[0].applied, true);
  assert.equal(state.audits[0].applied_revision, 2);
  assert.ok(events.some((e) => e.type === 'marketResearch.audit' && e.status === 'applied'));
  await assert.rejects(review.applyAudit(REF, 'aud_000000000001'), /đã được áp dụng/);
});

test('findings cited by a revision are sent as references, never as source evidence', async () => {
  // Same check as the backend (AUDIT_EVIDENCE_REF): an evidence item that is not a source refuses the whole revision.
  const SOURCE = /^(SERP|TRD|CTX|EXT|API|RPT)-[A-Za-z0-9_.-]{1,48}$/;
  const session = new Set(['WEB-6']);
  let sent = null;
  const research = { applyAudit: async (ref, body) => {
    const bad = body.evidence.find((e) => !session.has(e.ref) && !SOURCE.test(e.ref));
    if (bad) throw Object.assign(new Error(`Ref bằng chứng ${bad.ref} không hợp lệ.`), { code: 'market_research_evidence_invalid' });
    sent = body;
    return { applied: { verdict: 'revised', finding_id: 41, revision: 2, status: 'active' } };
  } };
  const refs = ['competitors/fabric-bags', 'market_demand/other', 'WEB-6', 'SERP-1a2b3c4d'];
  const revised = { statement: 'Giả thuyết cần thử.', claim_type: 'inference', confidence: 'medium', evidence_refs: refs };
  // Saved audits do not always carry the evidence kind, so the reference form alone must be enough.
  const { review } = reviewWith(research, [auditRecord({ revised, evidence: refs.map((ref, i) => (i === 0 ? { ref, kind: 'finding' } : { ref })) })]);
  await review.applyAudit(REF, 'aud_000000000001');
  assert.deepEqual(sent.evidence.map((e) => e.ref), ['WEB-6', 'SERP-1a2b3c4d']);
  assert.deepEqual(sent.revised.evidence_refs, refs, 'the citations stay on the revision');
  assert.equal(review.auditState(REF).audits[0].apply_error, undefined);
});

test('needs_evidence never changes a finding; backend refusals are kept on the audit', async () => {
  const research = { applyAudit: async () => { throw Object.assign(new Error('Bằng chứng chưa đủ.'), { code: 'market_research_evidence_insufficient', status: 422 }); } };
  const { review } = reviewWith(research, [auditRecord({ id: 'aud_000000000002', verdict: 'needs_evidence', revised: null }), auditRecord({ id: 'aud_000000000003', finding: 'market_demand/other' })]);
  await assert.rejects(review.applyAudit(REF, 'aud_000000000002'), /cần thêm bằng chứng/);
  await assert.rejects(review.applyAudit(REF, 'aud_000000000003'), /chưa đủ/);
  const a = review.auditState(REF).audits.find((x) => x.id === 'aud_000000000003');
  assert.equal(a.applied, false, 'a red finding stays red when the evidence is not enough');
  assert.equal(a.apply_error.code, 'market_research_evidence_insufficient');
});

test('audits made before revisions existed apply only if the finding is unchanged', async () => {
  const session = (statement) => ({ session: { attempt: 1 }, result: { sections: { market_demand: { findings: [{ key: 'school-peak', id: 41, revision: 3, statement, claim_type: 'missing_evidence' }] } } } });
  let current = session('Nhu cầu tăng mạnh vào tháng 8.');
  const calls = [];
  const research = { session: async () => current, applyAudit: async (ref, body) => { calls.push(body); return { applied: { revision: 4, status: 'active' } }; } };
  const { review } = reviewWith(research, [auditRecord({ base: undefined })]);
  current = session('Đã đổi bởi lần gửi lại của agent.');
  await assert.rejects(review.applyAudit(REF, 'aud_000000000001'), /đã đổi/);
  current = session('Nhu cầu tăng mạnh vào tháng 8.');
  await review.applyAudit(REF, 'aud_000000000001');
  assert.equal(calls[0].expected_revision, 3);
});

test('service: single approval sends the draft hash; audit, history and revision endpoints', async () => {
  const calls = [];
  const mr = new MarketResearchService({ call: async (action, method, data) => { calls.push({ action, method, data }); return { ok: true }; }, rootDir: tmp('mr-svc-') });
  await mr.approve(REF, { draftHash: 'a'.repeat(64) });
  await mr.applyAudit(REF, { finding_id: 41, expected_revision: 1, verdict: 'withdrawn' });
  await mr.findingHistory(REF, 41);
  await mr.openRevision('mrsn_snapshot01', 'audit lại');
  assert.deepEqual(calls.map((c) => [c.action, c.method]), [['approve', 'POST'], ['apply-audit', 'POST'], ['finding-history', 'GET'], ['revise', 'POST']]);
  assert.equal(calls[0].data.draft_hash, 'a'.repeat(64));
  assert.deepEqual(calls[0].data.acknowledge_gaps, [], 'no per-gap acknowledgement');
  assert.equal(calls[1].data.session_ref, REF);
  assert.equal(calls[2].data.finding_id, 41);
  await assert.rejects(mr.findingHistory(REF, 0), /không hợp lệ/);
});

const SNAPSHOT = {
  available: true, snapshot_ref: 'mrsn_snapshot01', version: 2, research_date: '2026-12-18',
  sections: {
    market_demand: { findings: [
      { key: 'peak', claim_type: 'verified_fact', statement: 'A', evidence_refs: ['SERP-1'] },
      { key: 'segment', claim_type: 'inference', statement: 'B' },
      { key: 'price', claim_type: 'assumption', statement: 'C' },
      { key: 'volume', claim_type: 'missing_evidence', statement: 'D', missing: { what: 'search volume' } },
      { key: 'old', claim_type: 'verified_fact', statement: 'E', status: 'withdrawn' },
    ] },
  },
};

test('red and withdrawn findings never reach Direction, Strategy or Planning input', () => {
  const out = analyticalMarketResearch(SNAPSHOT);
  assert.deepEqual(out.sections.market_demand.findings.map((f) => f.claim_type), ['verified_fact', 'inference', 'assumption']);
  assert.deepEqual(out.evidence_gaps.items.map((g) => g.id), ['market_demand/volume'], 'gap metadata kept separately');
  const viaContext = approvedMarketResearch({ market_research: SNAPSHOT });
  assert.ok(!JSON.stringify(viaContext.sections).includes('missing_evidence'));
  // A backend that already filtered keeps its own evidence_gaps block.
  const filtered = analyticalMarketResearch({ ...SNAPSHOT, evidence_gaps: { count: 3, items: [] } });
  assert.equal(filtered.evidence_gaps.count, 3);
});

test('Website Direction output keeps durable positioning plus period priorities and gap dependencies', () => {
  const criteria = WEBSITE_STRATEGY_CRITERIA.map((c, i) => ({ id: c.id, direction: `Tiêu chí ${i + 1}`, weight: [40, 20, 20, 10, 10][i] }));
  const r = validateAgentStrategyOutput({ directions: [{ site_id: 5, direction: 'Định hướng', criteria, period_priorities: ['Mùa tựu trường', ''], depends_on_gaps: ['market_demand/volume', 'bad id'] }] }, [{ site_id: 5 }]);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.items[0].period_priorities, ['Mùa tựu trường']);
  assert.deepEqual(r.items[0].depends_on_gaps, ['market_demand/volume']);
  const compiled = compileGroupDirectionsPayload({ sites: [{ site_id: 5, domain: 'a.test' }] }, { criteria: WEBSITE_STRATEGY_CRITERIA, marketResearch: analyticalMarketResearch(SNAPSHOT) });
  assert.deepEqual(compiled.payload.output_template.directions[0].period_priorities, []);
  assert.deepEqual(compiled.payload.output_template.directions[0].depends_on_gaps, []);
});

test('Prepare model: three groups, four axes, new research only suggests a review', async () => {
  const M = await import('../src/renderer/views/prepare/lifecycleModel.mjs');
  const life = { industryReady: true, strategyReady: true, growthReady: true, foundationUnlocked: true, phase: 'ready', access: { 'master-strategy': true } };
  const status = { run_ref: 'run_1', strategy: { active_version: 3, topics_summary: { total: 7, paused: 1, proposed_pending: 2 } }, strategy_init: { state: 'confirmed', confirmed_version: 3, proposed_additions: { new: [{ name: 'X' }, { name: 'Y' }], already_in_registry: [] } } };
  const site = { site_id: 5, direction: 'D', direction_confirmed_at: '2026-12-01', direction_lifecycle: { active: { version: 2, depends_on_gaps: ['market_demand/volume'] }, review: { state: 'review_suggested' } } };
  const research = { gate_mode: 'advisory', cluster: { current_snapshot: { snapshot_ref: 's2', version: 2 } }, notices: [{ kind: 'snapshot_expired', status: 'open' }] };
  const steps = M.prepareSteps({ life, status, site, research, directionReady: true });
  const by = Object.fromEntries(steps.map((s) => [s.id, s]));
  assert.deepEqual(M.groupSteps(steps).map((g) => [g.id, g.steps.map((s) => s.id)]), [
    ['foundation', ['industry']],
    ['research_direction', ['market-research', 'website-strategy']],
    ['strategic_assets', ['master-strategy', 'foundation']],
  ]);
  assert.deepEqual([by['website-strategy'].approval, by['website-strategy'].effect, by['website-strategy'].review, by['website-strategy'].ready], ['approved', 'in_effect', 'review_suggested', true], 'new research does not invalidate the direction');
  assert.deepEqual([by['market-research'].freshness, by['market-research'].ready], ['expired', true], 'expired research is a warning');
  assert.deepEqual([by['master-strategy'].review, by['master-strategy'].detail, by['master-strategy'].ready], ['proposal_pending', '7 chủ đề · 1 tạm dừng', true]);
  assert.deepEqual(M.reviewItems(steps).map((s) => s.id), ['market-research', 'website-strategy', 'master-strategy']);
  const legacy = M.prepareSteps({ life, status, site, research, directionReady: false });
  assert.equal(legacy.find((s) => s.id === 'master-strategy').legacy, true);
  assert.equal(legacy.find((s) => s.id === 'master-strategy').ready, false, 'a legacy strategy is never PASS');
});

test('Owner workspace cells carry review suggestions without changing their state', async () => {
  const { buildWorkspace } = await import('../src/renderer/views/prepare/workspaceModel.mjs');
  const lifecycle = require('../src/renderer/lifecycle');
  const raw = {
    industries: [{ key: 'bags', name: 'Balo', site_ids: [5], summary: { available: true } }],
    research: { gate_mode: 'advisory', clusters: [{ industry_context_key: 'bags', site_ids: [5], current_snapshot: { snapshot_ref: 's2' }, open_session: null }] },
    sites: [{ site_id: 5, domain: 'a.test', industry_key: 'bags', binding: 'bound',
      direction: { direction: 'D', direction_status: 'confirmed', criteria_status: 'confirmed', criteria: [1, 2, 3, 4, 5], direction_lifecycle: { version: 2, review: 'review_suggested', depends_on_gaps: 0 } },
      status: { state: 'ready', unlocked: true, run_ref: 'run_1', industry_init: { step0_ready: true, cluster_direction_ready: true, can_start_strategy: true }, strategy_init: { state: 'confirmed', confirmed_version: 3, can_start_keyword_audit: true, cluster_direction_ready: true }, strategy: { active_version: 3, topics_summary: { total: 5, paused: 0, proposed_pending: 1 } }, coverage: {} } }],
  };
  const ws = buildWorkspace(raw, lifecycle.deriveLifecycle);
  const row = ws.rows ? ws.rows[0] : ws.sites[0];
  assert.equal(row.cells['website-strategy'].state, 'pass');
  assert.equal(row.cells['website-strategy'].review, 'review_suggested');
  assert.equal(row.cells['master-strategy'].review, 'proposal_pending');
});
