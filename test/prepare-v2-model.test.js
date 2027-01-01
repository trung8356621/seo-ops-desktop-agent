'use strict';
// Prepare UX Redesign V2: the model every screen reads (Overview, modules, website detail) and the rules the Owner set.
// Fixtures mirror the production shape of 2026-12-20 (six websites, rejected research with 49 findings, an older
// effective strategy on two websites, 244 applied keywords on one) with illustrative numbers only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const V2 = path.join(__dirname, '..', 'src', 'renderer', 'views', 'prepare', 'v2');
const load = (f) => import(pathToFileURL(path.join(V2, f)).href);
const loadPrep = (f) => import(pathToFileURL(path.join(V2, '..', f)).href);
const src = (f) => fs.readFileSync(path.join(V2, f), 'utf8');
const { deriveLifecycle } = require('../src/renderer/lifecycle');

const blockedSi = { state: 'confirmed', confirmed_version: 1, can_start_orientations: false, blocked_reason: 'website_direction_required' };
const STATUS = {
  1: { gate: false, unlocked: true, verified_at: '2026-11-30T00:00:00Z', industry_init: { step0_ready: true }, strategy_init: { ...blockedSi }, strategy: { active_version: 1, draft_version: 2 }, coverage: { inventory_total: 985, evaluated: 985, by_state: { applied: 244, approved: 4 } }, applied: 244, reasons: [] },
  2: { gate: true, unlocked: false, industry_init: { step0_ready: true }, strategy_init: { ...blockedSi }, strategy: { active_version: 1, draft_version: 2 }, coverage: { inventory_total: 1168, evaluated: 1168, by_state: { proposed: 222 } }, applied: 0, reasons: ['decisions_pending'] },
  3: { gate: true, industry_init: { step0_ready: true }, strategy_init: { state: 'draft', can_start_orientations: false }, strategy: { active_version: null, draft_version: 1, draft_legacy: true }, coverage: { inventory_total: 921, evaluated: 921, by_state: { proposed: 200 } } },
  4: { gate: true, industry_init: { step0_ready: true }, strategy_init: { state: 'draft', can_start_orientations: false }, strategy: {}, coverage: {} },
  5: { gate: true, industry_init: { step0_ready: true }, strategy_init: {}, strategy: {}, coverage: {} },
  6: { gate: true, industry_init: { step0_ready: true }, strategy_init: {}, strategy: {}, coverage: {} },
};
const DOMAINS = { 1: 'maybalotuixachgiare.com', 2: 'congtybalo.com', 3: 'maytuicanvas.com', 4: 'xuongmaytuikhongdet.com', 5: 'mayhopphat.com', 6: 'baloquatang.net' };
const draftDir = (id) => ({ site_id: id, domain: DOMAINS[id], direction: null, direction_draft: `Nháp ${id}`, direction_status: 'draft', criteria_status: 'draft' });
const confirmedDir = (id) => ({ site_id: id, domain: DOMAINS[id], direction: `Vai trò ${id}`, direction_draft: null, direction_confirmed_at: '2026-12-20T00:00:00Z', direction_status: 'confirmed', criteria_status: 'confirmed', direction_lifecycle: { version: 1, review: 'current', depends_on_gaps: 0 } });

function raw({ ids = [1, 2, 3, 4, 5, 6], dir = draftDir, research = null } = {}) {
  return {
    industries: [{ key: 'bags', name: 'Balo', site_ids: ids, summary: { available: true, key: 'bags', skill_catalog: { status: 'active', revision: 1 }, cluster_direction: { total: ids.length, confirmed: 0 }, sites: ids.map(dir) } }],
    sites: ids.map((id) => ({ site_id: id, domain: DOMAINS[id] || `site${id}.test`, industry_key: 'bags', binding: 'bound', direction: dir(id), status: STATUS[id] || STATUS[6] })),
    research: { gate_mode: 'advisory', clusters: [research || { industry_context_key: 'bags', name: 'Balo', sites: ids.map((site_id) => ({ site_id })), open_session: null, current_snapshot: null, latest_session: { session_ref: 'mr_x', status: 'rejected', decided_at: '2026-12-18T10:00:00Z', findings: 49 } }] },
  };
}
async function workspace(opts) {
  const { buildWorkspace } = await loadPrep('workspaceModel.mjs');
  return buildWorkspace(raw(opts), deriveLifecycle);
}

// A research session: 3 sections, red findings with one or two capabilities, a revised finding (revision 2).
function session({ statusName = 'review', revised = false } = {}) {
  return {
    session: { session_ref: 'mr_x', status: statusName, attempt: 1 },
    actions: { approval_mode: 'single_version', draft_hash: 'h1', can_approve: true, can_reopen: true },
    draft: { draft_revision: 2 },
    result: {
      research_date: '2026-12-18',
      claim_counts: { verified_fact: 99 }, // stale counts must not be used
      sections: {
        market_demand: { findings: [
          { key: 'd1', id: 101, statement: 'Nhu cầu túi vải tăng', claim_type: 'verified_fact', revision: 1, evidence_refs: ['S1'] },
          { key: 'd2', id: 102, statement: revised ? 'Mùa cao điểm là quý 3 (đã phản biện)' : 'Mùa cao điểm là quý 4', claim_type: 'inference', revision: revised ? 2 : 1 },
          { key: 'd3', id: 103, statement: 'Thiếu số liệu volume', claim_type: 'missing_evidence', missing: { what: 'volume', capability: 'keyword_volume_tool' } },
        ] },
        competitors: { findings: [
          { key: 'c1', id: 104, statement: 'Đối thủ X dẫn đầu SERP', claim_type: 'missing_evidence', missing: { what: 'SERP + traffic', capability: ['serp_snapshot', 'competitor_traffic_tool'] } },
          { key: 'c2', id: 105, statement: 'Giá trung bình 50k', claim_type: 'assumption' },
        ] },
        market_trends: { findings: [
          { key: 't1', id: 106, statement: 'Xu hướng tìm kiếm mùa hè', claim_type: 'missing_evidence', missing: { what: 'trends', capability: 'trend_tool' } },
        ] },
      },
    },
    gaps: [
      { id: 'market_demand/d3', kind: 'missing_evidence', capability: 'keyword_volume_tool' },
      { id: 'competitors/c1', kind: 'missing_evidence', capability: 'serp_snapshot' },
      { id: 'competitors/c1', kind: 'missing_evidence', capability: 'serp_snapshot' }, // duplicate (e.g. audit / request) must not double count
      { id: 'market_trends/t1', kind: 'missing_evidence', capability: 'trend_tool' },
      { kind: 'capability_missing', capability: 'gsc' },
    ],
  };
}

test('1 · Overview and website detail read the same state (same rows, same model)', async () => {
  const { assetBars, siteState, ownerTasks } = await load('model.mjs');
  const ws = await workspace();
  const c = ws.clusters[0];
  const bars = assetBars(c);
  const states = c.sites.map((r) => siteState(r, c));
  assert.equal(bars.strategy, states.filter((s) => s.strategy.tone === 'ok').length);
  assert.equal(bars.keywords, states.filter((s) => s.keywords.applied > 0).length);
  assert.equal(bars.direction, states.filter((s) => s.direction.tone === 'ok').length);
  // The detail of congtybalo.com shows the same effective v1 the overview counts.
  assert.equal(states.find((s) => s.site_id === 2).strategy.label, 'Đang dùng v1');
  assert.deepEqual(ownerTasks(c).map((t) => t.id), ownerTasks(c).map((t) => t.id), 'deterministic');
});

test('2 · Market Research lists every finding of every section, counts recomputed from the findings', async () => {
  const { findingsOf, claimStats } = await load('model.mjs');
  const f = findingsOf(session());
  assert.equal(f.length, 6);
  assert.deepEqual(f.map((x) => x.uid), ['market_demand/d1', 'market_demand/d2', 'market_demand/d3', 'competitors/c1', 'competitors/c2', 'market_trends/t1']);
  assert.deepEqual(claimStats(f).by, { verified_fact: 1, inference: 1, assumption: 1, missing_evidence: 3 }, 'stale claim_counts ignored');
});

test('3 · an applied re-audit replaces the main conclusion, keeps the finding id and shows history collapsed', async () => {
  const { findingsOf, claimStats } = await load('model.mjs');
  const before = findingsOf(session()).find((x) => x.uid === 'market_demand/d2');
  const after = findingsOf(session({ revised: true })).find((x) => x.uid === 'market_demand/d2');
  assert.equal(after.id, before.id, 'same finding id');
  assert.equal(after.revision, 2);
  assert.match(after.statement, /quý 3/);
  assert.equal(claimStats(findingsOf(session({ revised: true }))).total, 6, 'no Q&A rows appended');
  const ui = src('ResearchOpinion.jsx');
  assert.match(ui, /findingHistory\(st\.ref, f\.id\)/, 'older versions come from the finding history');
  assert.match(ui, /<details className="p2-advanced"[^>]*data-p2-finding-history/, 'history is collapsed');
  assert.match(ui, /p2-diff-old/, 'old conclusion shown as history, not as the main text');
});

test('4 · red findings are excluded from downstream; eligible findings keep their classification', async () => {
  const { findingsOf, downstreamFindings, approvalScope } = await load('model.mjs');
  const f = findingsOf(session());
  const down = downstreamFindings(f);
  assert.equal(down.length, 3);
  assert.ok(down.every((x) => x.claim !== 'missing_evidence'));
  const scope = approvalScope(f);
  assert.equal(scope.downstream, 3);
  assert.equal(scope.excluded, 3);
  assert.equal(scope.rows.find((r) => r.key === 'assumption').downstream, 'conditional');
  assert.equal(scope.rows.find((r) => r.key === 'missing_evidence').downstream, 'no');
});

test('5 · one approval on the exact report version, no per-finding acknowledgement', async () => {
  const { sessionState } = await load('model.mjs');
  const st = sessionState(session());
  assert.equal(st.singleVersion, true);
  assert.equal(st.draftHash, 'h1');
  const ui = src('ResearchReview.jsx');
  assert.match(ui, /api\.marketResearch\.approve\(st\.ref, \[\], null, st\.draftHash\)/, 'empty ack list + draft hash');
  assert.doesNotMatch(ui, /acknowledgeGaps/);
});

test('6 · "Thiếu bằng chứng" counts distinct finding ids per capability (multi-capability, duplicates, revisions)', async () => {
  const { missingByCapability, missingCount, sourceRows } = await load('model.mjs');
  const s = session();
  const m = missingByCapability(s);
  assert.equal(missingCount(m, 'serp_snapshot'), 1, 'duplicate gap rows count once');
  assert.equal(missingCount(m, 'competitor_traffic_tool'), 1, 'a finding needing two capabilities is in both counters');
  assert.equal(missingCount(m, 'keyword_volume_tool'), 1);
  assert.equal(missingCount(m, 'trend_tool'), 1);
  assert.equal(missingCount(m, 'gsc'), 0, 'capability_missing gaps are not findings');
  const sum = ['serp_snapshot', 'competitor_traffic_tool', 'keyword_volume_tool', 'trend_tool'].reduce((a, k) => a + missingCount(m, k), 0);
  assert.equal(sum, 4, 'counters may sum above the number of red findings (3): never used as a total');
  assert.equal(missingCount(null, 'serp_snapshot'), null, 'no session → "—"');
  assert.equal(missingCount(missingByCapability(null), 'serp_snapshot'), null);
  // A finding upgraded by an applied audit (no longer red) leaves the counter even if a stale gap row remains.
  const up = session();
  up.result.sections.market_trends.findings[0].claim_type = 'inference';
  assert.equal(missingCount(missingByCapability(up), 'trend_tool'), 0);
  // Rows: red counters first.
  const rows = sourceRows(s, null);
  assert.ok(rows[0].missing > 0);
  // The badge: >0 red button (click opens the filtered list), 0 neutral, unknown "—".
  const ui = src('ResearchSources.jsx');
  assert.match(ui, /className="p2-miss hot" onClick=\{onClick\}/);
  assert.match(ui, /open\('list', \{ capability: r\.key[^}]*\}\)/);
  assert.match(src('prepare-v2.css'), /\.p2-miss\.hot \{[^}]*font-weight|\.p2-miss \{[^}]*font-weight: 800/);
});

test('7 · an API connection turning Active never lowers the missing-evidence count', async () => {
  const { sourceRows } = await load('model.mjs');
  const s = session();
  const off = sourceRows(s, { items: [{ key: 'serp_snapshot', connections: [] }] }).find((r) => r.key === 'serp_snapshot');
  const on = sourceRows(s, { items: [{ key: 'serp_snapshot', connections: [{ active: true }], tool_verified: true, coverage: { level: 'sample' } }] }).find((r) => r.key === 'serp_snapshot');
  assert.equal(off.missing, 1);
  assert.equal(on.missing, 1);
  assert.equal(on.connected, true);
});

test('8 · cluster confirmation preview: every website, its change and its check; one confirmation', async () => {
  const { directionChange } = await load('model.mjs');
  assert.equal(directionChange({ confirmed_direction: '', direction: 'A' }), 'Xác nhận lần đầu');
  assert.equal(directionChange({ confirmed_direction: 'A', direction: 'B' }), 'Thay định hướng (phiên bản mới)');
  assert.equal(directionChange({ confirmed_direction: 'A', direction: 'A', confirmed: true }), 'Giữ nguyên');
  assert.equal(directionChange({ confirmed_direction: 'A', direction: 'A', confirmed: false }), 'Thay tiêu chí, tỷ trọng (phiên bản mới)');
  const ui = src('Direction.jsx');
  assert.match(ui, /function Preview\(/);
  assert.match(ui, /confirmDirections\(cluster\.key, payload\(rows\)\)/, 'one call for all websites');
  assert.match(ui, /r\.confirmed\.length !== rows\.length/);
  // The per-website editor never confirms the cluster.
  const edit = ui.slice(ui.indexOf('function Edit('), ui.indexOf('function Preview('));
  assert.doesNotMatch(edit, /confirmDirections/);
  assert.match(edit, /saveDirectionDrafts/);
});

test('9 · assets from earlier cycles never advance the current cycle', async () => {
  const { cycleOf, assetBars, ownerTasks } = await load('model.mjs');
  const ws = await workspace();
  const c = ws.clusters[0];
  const cyc = cycleOf(c);
  assert.equal(cyc.current, 'research', 'research not approved: the cycle is at step 1');
  assert.equal(cyc.doneCount, 0);
  assert.equal(cyc.steps.find((s) => s.id === 'strategy').count, 0, 'effective v1 on two websites is not cycle progress');
  assert.equal(assetBars(c).strategy, 2, '…but it stays visible as an asset in effect');
  const tasks = ownerTasks(c);
  assert.deepEqual(tasks.map((t) => t.step), ['research', 'direction'], 'no strategy / keyword task before the cycle reaches them');
  assert.match(tasks[0].text, /49 phát hiện/);
  // Approved research + confirmed directions: the cycle moves to strategy, still not counting old keywords as done.
  const ws2 = await workspace({ dir: confirmedDir, research: { industry_context_key: 'bags', name: 'Balo', current_snapshot: { snapshot_ref: 's1', version: 1 }, open_session: null, latest_session: null } });
  const c2 = ws2.clusters[0];
  assert.equal(cycleOf(c2).current, 'strategy');
  assert.equal(cycleOf(c2).steps.find((s) => s.id === 'keywords').count, 0);
});

test('10 · no topic expansion before Keyword Foundation Apply + Verify (renderer rule = main rule)', async () => {
  const { expansionGate } = await load('model.mjs');
  assert.equal(expansionGate(STATUS[2]).allowed, false, 'confirmed but not verified');
  assert.deepEqual(expansionGate(STATUS[2]).missing, ['Kho từ khóa chưa áp dụng và xác minh']);
  // FlaUI P1: with the gate off the backend answers unlocked:true — that is a permission, not a verification.
  assert.equal(expansionGate({ ...STATUS[2], gate: false, unlocked: true }).allowed, false, 'gate off: still needs Apply + Verify');
  assert.equal(expansionGate({ ...STATUS[2], gate: false, unlocked: true, unlocked_at: '2026-12-01T00:00:00Z' }).allowed, false, 'unlocked_at alone is not the Verify marker');
  assert.equal(expansionGate({ ...STATUS[2], gate: true, unlocked: true }).allowed, false);
  assert.equal(expansionGate({ ...STATUS[2], gate: false, unlocked: true, verified_at: '2026-12-01T00:00:00Z' }).allowed, true, 'gate off + verified');
  assert.equal(expansionGate({ ...STATUS[2], gate: true, unlocked: true, verified_at: '2026-12-01T00:00:00Z' }).allowed, true, 'gate on + verified');
  assert.equal(expansionGate(STATUS[1]).allowed, true);
  assert.equal(expansionGate(STATUS[3]).allowed, false, 'no confirmed initial strategy');
  // Electron main refuses every expansion path, whatever the screen.
  const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
  const calls = [];
  const mk = (status) => new Foundation({ store: () => null, runTask: async () => ({}), call: async (_wf, action, method, data) => { calls.push(action); return action === 'status' ? status : action === 'strategy' ? { active: { version: 1, body: { directions: [{ id: 'd1', name: 'A' }] } }, draft: { version: 2, body: { directions: [{ id: 'd1', name: 'A' }, { name: 'B' }] } } } : {}; } });
  const locked = mk(STATUS[2]);
  await assert.rejects(() => locked.direction(2, 'add', { name: 'X' }), (e) => e.kind === 'expansion_locked');
  await assert.rejects(() => locked.addDirection(2, { name: 'X' }), (e) => e.kind === 'expansion_locked');
  await assert.rejects(() => locked.orientationConfirm(2), (e) => e.kind === 'expansion_locked');
  await assert.rejects(() => locked.orientationSave(2, { directions: [] }), (e) => e.kind === 'expansion_locked');
  await assert.rejects(() => locked.proposeDirections({ siteId: 2, provider: 'mock' }), (e) => e.kind === 'expansion_locked');
  await assert.rejects(() => locked.proposeOrientations({ siteId: 2, provider: 'mock', additions: true }), (e) => e.kind === 'expansion_locked');
  await assert.rejects(() => locked.strategyActivate(2, 2), (e) => e.kind === 'expansion_locked', 'a draft that adds topics');
  assert.ok(!calls.includes('direction') && !calls.includes('orientation-confirm') && !calls.includes('strategy-activate'), 'nothing reached the backend');
  // The check itself could not be made: nothing is approved without it, and no topic loses its knowledge groups in silence.
  for (const broken of ['status', 'strategy']) {
    const sent = [];
    const f = new Foundation({ store: () => null, runTask: async () => ({}), call: async (_wf, action) => { sent.push(action); if (action === broken) throw new Error('HTTP 500'); return action === 'status' ? { ...STATUS[2], unlocked: true, verified_at: '2026-12-01T00:00:00Z' } : {}; } });
    await assert.rejects(() => f.strategyActivate(2, 2), /500/);
    assert.ok(!sent.includes('strategy-activate'), broken);
    if (broken === 'status') await assert.rejects(() => f.knowledgeGroups(2), /500/);
  }
  // Updating / pausing an existing topic is not an expansion.
  calls.length = 0;
  await locked.direction(2, 'pause', { id: 'd1' });
  assert.ok(calls.includes('direction'));
  // The initial confirmation (Phase A) is not gated.
  calls.length = 0;
  await mk(STATUS[3]).orientationConfirm(3, { directions: [] });
  assert.ok(calls.includes('orientation-confirm'));
  // Verified website: allowed.
  calls.length = 0;
  await mk(STATUS[1]).direction(1, 'add', { name: 'X' });
  assert.ok(calls.includes('direction'));
  // The older Master Strategy screen uses the same rule on its buttons.
  const ms = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'views', 'MasterStrategyView.jsx'), 'utf8');
  assert.match(ms, /expansion=\{fndStatus \? expansionGate\(fndStatus\) : null\}/);
  assert.match(ms, /disabled=\{busy \|\| !!locked\}[^\n]*data-act="add-direction"/);
  const os = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'views', 'OrientationStep.jsx'), 'utf8');
  assert.match(os, /disabled=\{busy \|\| !canPropose \|\| !!locked\}/);
});

test('11 · auto-approved proposals never appear as Owner work (4 auto + 0 manual = 0)', async () => {
  const { kfFromStatus, kfCounts, ownerGroups } = await load('model.mjs');
  const { keywordAsset } = await loadPrep('assetModel.mjs');
  const st = { coverage: { inventory_total: 985, evaluated: 985, proposed: 248, by_state: { applied: 244, approved: 4, proposed: 0 } }, applied: 244, reasons: [], owner_pending: 0 };
  assert.equal(kfFromStatus(st).ownerPending, 0);
  assert.equal(keywordAsset(st).inventory.proposed, 0, 'cumulative coverage.proposed no longer leaks in');
  assert.equal(keywordAsset(st).pending, null);
  // Rows still in `proposed` while the backend aggregate says nothing is pending: still 0 (by_state is not the queue).
  assert.equal(kfFromStatus({ ...st, coverage: { ...st.coverage, by_state: { proposed: 3 } } }).ownerPending, 0);
  const q = kfCounts(st, { topic: { total: 4, auto_approved: 4, pending_owner: 0 }, quarantine: { total: 0, pending_owner: 0 }, doubt: { total: 0, pending_owner: 0 }, case_study: { total: 4, auto_approved: 4 } }, { total: 0, items: [] });
  assert.equal(q.ownerPending, 0);
  assert.equal(q.autoApproved, 4);
  assert.equal(q.proposals, 4, 'Case Study is orthogonal, not added to the proposals');
  const items = [
    { ledger_id: 1, state: 'approved', decision_source: 'auto', phrase: 'a' },
    { ledger_id: 2, state: 'proposed', decision_source: null, phrase: 'b', proposal: { doubt: { reason: 'multiple_nodes' } } },
    { ledger_id: 4, state: 'approved', decision_source: 'owner', phrase: 'd', proposal: { topic_ref: 'topic:1' } },
  ];
  const g = ownerGroups(items);
  assert.equal(g.total, 1);
  assert.equal(g.groups[0].items[0].ledger_id, 2);
  // The older Keyword Foundation screen no longer falls back to the cumulative count.
  const fv = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'views', 'FoundationView.jsx'), 'utf8');
  assert.doesNotMatch(fv, /\(cov\.by_state && cov\.by_state\.proposed\) \|\| cov\.proposed/);
});

test('12 · coverage that was not surveyed is "chưa khảo sát", never 0%', async () => {
  const { coverageRows, pct } = await load('model.mjs');
  assert.deepEqual(coverageRows({ available: false }), { available: false, nodes: [] });
  assert.deepEqual(coverageRows({ available: true, node_coverage: { available: false } }), { available: false, nodes: [] });
  const c = coverageRows({ available: true, node_coverage: { available: true, nodes: [
    { node_id: 'a', name: 'Vật liệu', status: 'ok', coverage: 0.3, numerator: 3, denominator: 10 },
    { node_id: 'b', name: 'Quà tặng', status: 'unavailable', coverage: null, numerator: null, denominator: 0 },
    { node_id: 'c', name: 'Ngoài phạm vi', status: 'out_of_scope' },
  ] } });
  assert.deepEqual(c.nodes.map((r) => r.state), ['actual', 'unavailable', 'out_of_scope']);
  const b = c.nodes.find((r) => r.id === 'b');
  assert.equal(b.ratio, null);
  assert.equal(pct(null), null);
  assert.equal(pct(0.3), 30);
  // Each missing number says why (Owner audit 2026-12-24), never one "Chưa có dữ liệu" for all of them.
  const { GAP_LABEL } = await load('model.mjs');
  const node = (over, k) => coverageRows({ available: true, node_coverage: { available: true, nodes: [{ node_id: 'x', name: 'X', status: 'unavailable', denominator: 4, keywords: 0, ...over }] } }, k).nodes[0];
  const done = { surveyed: 10, applied: 10 };
  assert.deepEqual([node({}, { surveyed: 0, applied: 0 }), node({}, { surveyed: 10, applied: 0 }), node({}, done), node({ denominator: 0 }, done), node({ keywords: 3 }, done)].map((r) => GAP_LABEL[r.gap]),
    ['Chưa khảo sát', 'Thiếu dữ liệu tính độ phủ', 'Chưa có từ khóa', 'Thiếu dữ liệu tính độ phủ', 'Thiếu dữ liệu tính độ phủ']);
  assert.deepEqual([node({ status: 'out_of_scope' }, done).state, node({ status: 'out_of_scope' }, done).gap], ['out_of_scope', null]);
  const zero = node({ status: 'ok', coverage: 0, numerator: 0 }, done);
  assert.deepEqual([zero.state, zero.ratio, zero.gap], ['actual', 0, 'no_keyword'], 'a real 0 stays 0 and says there is no keyword');
  assert.equal(node({ status: 'ok', coverage: 0.5, numerator: 2, keywords: 9 }, { surveyed: 10, applied: 0 }).ratio, null, 'nothing applied: no number');
  assert.doesNotMatch(src('SkillMap.jsx'), /unavailable: <Badge>Chưa có dữ liệu/);
});

test('13 · HTTP 429 ends loading with a retryable error; retry succeeds and keeps the last data', async () => {
  const { createStore } = await load('store.mjs');
  const store = createStore();
  let n = 0;
  const loader = async () => { n += 1; if (n === 1) { const e = new Error('SEO-OPS 429 Too Many Requests'); throw e; } return { ok: n }; };
  await store.load('ws', loader);
  assert.equal(store.entry('ws').status, 'error');
  assert.equal(store.entry('ws').kind, 'rate_limited');
  await store.load('ws', null, true);
  assert.equal(store.entry('ws').status, 'ready');
  assert.deepEqual(store.entry('ws').data, { ok: 2 });
  // Electron main tags 429 as a refusal ('rejected'); the message still marks it as a rate limit.
  const { errKind } = await load('store.mjs');
  assert.equal(errKind(Object.assign(new Error('Too Many Attempts.'), { kind: 'rejected' })), 'rate_limited');
  assert.equal(errKind(Object.assign(new Error('Không có quyền'), { kind: 'forbidden' })), 'forbidden');
  // A read that never settles ends as a timeout error, not an endless spinner.
  const slow = createStore(() => {}, { timeoutMs: 20 });
  await slow.load('x', () => new Promise(() => {}));
  assert.equal(slow.entry('x').status, 'error');
  assert.equal(slow.entry('x').kind, 'timeout');
  // A failed refresh keeps the data shown.
  let m = 0;
  const s2 = createStore();
  await s2.load('k', async () => { m += 1; if (m === 2) { const e = new Error('limited'); e.kind = 'rate_limited'; throw e; } return 'v'; });
  await s2.load('k', null, true);
  assert.equal(s2.entry('k').status, 'error');
  assert.equal(s2.entry('k').data, 'v');
  assert.match(src('ui.jsx'), /data-p2-retry/);
});

test('14 · switching website keeps cluster data: one read per key, no duplicate calls, no eviction', async () => {
  const { createStore } = await load('store.mjs');
  const store = createStore();
  const calls = [];
  const read = (k) => async () => { calls.push(k); return k; };
  await store.load('ws:1,2', read('ws'));
  await store.load('mr:session:mr_x', read('session'));
  await store.load('fnd:status:1', read('s1'));
  await store.load('fnd:status:2', read('s2'));
  await store.load('ws:1,2', read('ws'));
  await store.load('mr:session:mr_x', read('session'));
  await store.load('fnd:status:1', read('s1'));
  assert.deepEqual(calls, ['ws', 'session', 's1', 's2'], 'back to website 1 reuses its read; cluster reads untouched');
  assert.equal(store.entry('ws:1,2').data, 'ws');
  // In-flight reads are shared, not repeated.
  let k = 0;
  const slow = () => new Promise((r) => setTimeout(() => { k += 1; r(k); }, 5));
  await Promise.all([store.load('dup', slow), store.load('dup', slow)]);
  assert.equal(k, 1);
  // Screens key per-website reads by site id and cluster reads by cluster.
  assert.match(src('strategyData.js'), /`fnd:status:\$\{siteId\}`/);
  assert.match(src('Keywords.jsx'), /`fnd:status:\$\{siteId\}`/);
  // The shell shares the keys of the module screens: one read serves both.
  for (const k of [/'ws:industry'/, /'ws:research'/, /`ind:summary:\$\{key\}`/, /`fnd:status:\$\{s\.id\}`/]) assert.match(src('PrepareShell.jsx'), k);
  assert.doesNotMatch(src('PrepareShell.jsx'), /setInterval/, 'no polling');
});

test('15 · statistics are clickable and open the matching screen and filter', async () => {
  const ov = src('Overview.jsx');
  // UX 06: a number filters the table or shows the list it counts; a state opens the screen where it is worked on.
  assert.match(ov, /onFilter\(filter === on \? 'all' : on\)/);
  assert.match(ov, /onClick=\{\(\) => open\(goOf\(p\.id, r, /);
  assert.match(ov, /onClick=\{\(\) => open\(planGo\(r\)\)\}/);
  const { ownerTasks } = await load('model.mjs');
  const ws = await workspace();
  const t = ownerTasks(ws.clusters[0]);
  assert.deepEqual(t.map((x) => [x.go.module, x.go.screen]), [['research', 'main'], ['direction', 'main']]);
  const { moduleOf } = { moduleOf: (m) => ({ research: 'market-research', direction: 'website-strategy', strategy: 'master-strategy', keywords: 'foundation' }[m] || m) };
  assert.equal(moduleOf('research'), 'market-research');
  assert.match(ov, /export function moduleOf/);
  const rs = src('Research.jsx');
  assert.match(rs, /list\(\{ claim: c\.key \}\)/, 'a number opens the findings of that type');
  assert.match(rs, /onOpen\(\{ section: r\.id, claim: c\.key \}\)/, 'a bar opens exactly its findings');
  assert.match(rs, /list\(\{ uid: f\.uid \}\)/, 'a conclusion opens its finding');
  assert.match(src('Keywords.jsx'), /go\('foundation', 'queue', \{ siteId \}\)/);
});

test('any number of websites: no hardcoded six', async () => {
  const { assetBars, cycleOf } = await load('model.mjs');
  const ws = await workspace({ ids: [1, 2, 3] });
  assert.equal(assetBars(ws.clusters[0]).total, 3);
  assert.equal(cycleOf(ws.clusters[0]).steps[1].total, 3);
  for (const f of ['Overview.jsx', 'Sites.jsx', 'Direction.jsx']) assert.doesNotMatch(src(f), /\b6 website|\/6\b/);
});

// ───────────────────────── FlaUI acceptance P1 regressions (2026-12-21) ─────────────────────────

test('P1-1 · expansion condition is independent of SEO_OPS_FOUNDATION_GATE (renderer and Electron main)', async () => {
  const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
  const gateOff = { ...STATUS[2], gate: false, unlocked: true, reasons: [] };
  const calls = [];
  const f = new Foundation({ store: () => null, runTask: async () => ({}), call: async (_wf, action) => { calls.push(action); return action === 'status' ? gateOff : {}; } });
  await assert.rejects(() => f.direction(2, 'add', { name: 'X' }), (e) => e.kind === 'expansion_locked');
  await assert.rejects(() => f.orientationConfirm(2), (e) => e.kind === 'expansion_locked');
  assert.ok(!calls.includes('direction') && !calls.includes('orientation-confirm'));
  // Gate permission and business completion are read apart.
  const { kfFromStatus } = await load('model.mjs');
  assert.equal(kfFromStatus(gateOff).verified, false, '"Đã xác minh" never comes from the gate');
  assert.equal(kfFromStatus({ ...gateOff, verified_at: '2026-12-01T00:00:00Z' }).verified, true);
  // The shared rule reads the Verify marker only.
  const shared = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'strategy-expansion.js'), 'utf8');
  assert.match(shared, /const verified = !!s\.verified_at;/);
});

test('P1-2 · Website Direction cannot be confirmed before the research report is approved', async () => {
  const { directionConfirmGate, directionResearchBlock } = await load('model.mjs');
  const ws = await workspace();
  const c = ws.clusters[0];
  // Rejected / no approved report: preview stays open, confirmation is off, in advisory mode too.
  let g = directionConfirmGate(c, { gateMode: ws.gateMode, researchAvailable: ws.researchAvailable, total: 6, valid: 6 });
  assert.equal(ws.gateMode, 'advisory');
  assert.equal(g.canConfirm, false);
  assert.equal(g.research, false);
  assert.deepEqual(g.unmet, ['Nghiên cứu thị trường chưa có báo cáo được duyệt']);
  // A report waiting for the Owner is still not approved.
  g = directionConfirmGate({ research: { current_snapshot: null, open_session: { status: 'review' } } }, { total: 6, valid: 6 });
  assert.deepEqual([g.canConfirm, g.unmet[0]], [false, 'Báo cáo nghiên cứu thị trường đang chờ bạn duyệt']);
  // Research state not read: blocked too (the button must match what the backend accepts).
  g = directionConfirmGate(c, { gateMode: 'advisory', researchAvailable: false, total: 6, valid: 6 });
  assert.deepEqual([g.canConfirm, g.research], [false, null]);
  // Approved report — even with findings still missing evidence — allows the confirmation.
  const ws2 = await workspace({ research: { industry_context_key: 'bags', name: 'Balo', current_snapshot: { snapshot_ref: 's1', version: 1 }, open_session: null, latest_session: { session_ref: 'mr_y', status: 'approved', findings: 49 } } });
  g = directionConfirmGate(ws2.clusters[0], { gateMode: ws2.gateMode, researchAvailable: true, total: 6, valid: 6 });
  assert.equal(g.canConfirm, true);
  assert.equal(directionConfirmGate(ws2.clusters[0], { total: 6, valid: 5 }).canConfirm, false, 'drafts must be valid too');
  // Gate off: research is not used.
  assert.equal(directionConfirmGate(c, { gateMode: 'off', total: 6, valid: 6 }).canConfirm, true);
  // Legacy cluster editor: same rule from industry.directionContext().
  assert.equal(directionResearchBlock({ market_research: { available: false, reason: 'not_started' }, market_research_gate: 'advisory' }), 'Nghiên cứu thị trường chưa có báo cáo được duyệt.');
  assert.equal(directionResearchBlock({ market_research: { available: false, reason: 'not_approved' } }), 'Nghiên cứu thị trường chưa có báo cáo được duyệt.');
  assert.equal(directionResearchBlock({ market_research: { available: true }, market_research_gate: 'advisory' }), null);
  assert.equal(directionResearchBlock({ market_research: { available: false, reason: 'not_started' }, market_research_gate: 'off' }), null);
  // The preview button is driven by the gate; nothing invalidates the direction in effect.
  const ui = src('Direction.jsx');
  assert.match(ui, /disabled: !gate\.canConfirm \|\| !!act\.busy/);
  const gd = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'views', 'industry', 'GroupDirections.jsx'), 'utf8');
  assert.match(gd, /disabled=\{busy \|\| !valid \|\| !!researchBlock\}/);
});

test('P1-3 · the Owner queue covers every page; counters have one definition and never double count', async () => {
  const { ownerGroups, kfCounts } = await load('model.mjs');
  // 223 open proposals across 2 pages of 200 (ids are synthetic; nothing is hardcoded in the model).
  const mkItem = (i) => ({ ledger_id: i, state: 'proposed', phrase: `kw ${i}`, categories: ['all', i % 5 === 0 ? 'quarantine' : 'topic'], decision: i % 5 === 0 ? 'quarantine' : null,
    proposal: i % 7 === 0 ? { doubt: { reason: 'different_node' } } : { topic_ref: `topic:${i % 9}` }, agent_proposal: i % 7 === 0 ? { doubt: { reason: 'different_node' } } : { topic_ref: `topic:${i % 9}`, topic_name: `Chủ đề ${i % 9}` } });
  const all = Array.from({ length: 223 }, (_, i) => mkItem(i + 1));
  const g = ownerGroups([...all, ...all.slice(0, 10)]);
  assert.equal(g.total, 223, 'every item grouped, duplicates from overlapping pages counted once');
  assert.equal(g.groups.reduce((a, x) => a + x.items.length, 0), 223);
  for (const x of g.groups) assert.doesNotMatch(x.label, /^(all|different_node|topic|quarantine)$/, 'no internal code as a label');
  assert.ok(g.groups.some((x) => x.label === 'Khác nhóm kỹ năng của cụm'));
  // Main-process reader: loops every page until the backend's total, de-duplicates.
  const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
  const pages = [];
  const f = new Foundation({ store: () => null, runTask: async () => ({}), call: async (_wf, action, method, data) => {
    pages.push(data);
    const from = (data.page - 1) * data.per_page;
    return { items: all.slice(from, from + data.per_page), total: all.length, queues: { topic: { total: 300, auto_approved: 50 } } };
  } });
  const r = await f.reviewQueue(2, 'fnd_runsite2');
  assert.equal(r.items.length, 223);
  assert.equal(r.total, 223);
  assert.equal(r.truncated, false);
  assert.deepEqual(pages.map((p) => [p.page, p.queue_only, p.category]), [[1, true, 'all'], [2, true, 'all']]);
  // One definition per counter: Owner pending = the queue's total; auto-approved never in it; proposals counted once.
  const queues = { topic: { total: 180, auto_approved: 40, owner_approved: 5, pending_owner: 120 }, quarantine: { total: 30, auto_approved: 0, pending_owner: 29 }, doubt: { total: 75, pending_owner: 74, owner_approved: 1 }, case_study: { total: 12, auto_approved: 12 } };
  const st = { ...STATUS[2], coverage: { inventory_total: 1168, evaluated: 1168, by_state: { proposed: 222, approved: 0 } }, applied: 0 };
  const c = kfCounts(st, queues, r);
  assert.equal(c.ownerPending, 223, 'the same number the queue shows, not the bucket sum');
  assert.equal(c.autoApproved, 40);
  assert.equal(c.proposals, 285, 'exclusive buckets: a ledger row counts once; Case Study not added');
  assert.equal(c.keywords, 1168);
  assert.equal(c.applied, 0);
  assert.equal(c.verified, null);
  // Screens read one resource and decide groups of any size in chunks.
  const kw = src('Keywords.jsx');
  assert.match(kw, /api\.foundation\.reviewQueue\(siteId, runRef\)/);
  assert.doesNotMatch(kw, /decisionSource: 'pending'/);
  assert.match(kw, /i \+= 500/);
  assert.doesNotMatch(kw, /Đang hiển thị \$\{groups\.total\} từ khóa đầu tiên/);
});

test('P1-4 · coverage: actual, strategic and unavailable are separate, and Apply + Verify never make it 100%', async () => {
  const { coverageSummary, pct } = await load('model.mjs');
  const metrics = { available: true, node_coverage: { available: true, basis: 'official_catalog_topics', nodes: [
    { node_id: 'gift', name: 'Quà tặng', status: 'ok', coverage: 0.5, numerator: 2, denominator: 4, keywords: 82 },
    { node_id: 'travel', name: 'Du lịch', status: 'ok', coverage: 0.75, numerator: 3, denominator: 4, keywords: 40 },
    { node_id: 'new', name: 'Mới', status: 'unavailable', coverage: null, numerator: null, denominator: 0 },
    { node_id: 'outside', name: 'Ngoài', status: 'out_of_scope', coverage: null, numerator: null, denominator: 6, keywords: 9 },
  ] }, data_quality: { keywords_considered: 131, keywords_reaching_catalog_topic: 120, active_catalog_topics_without_keyword: 3 } };
  const st = { ...STATUS[1], coverage: { inventory_total: 244, evaluated: 244, by_state: { applied: 244 } }, applied: 244 };
  const s = coverageSummary(st, metrics);
  const [applied, verified] = s.progress;
  // Every keyword applied and verified, yet coverage is what the topics say.
  assert.deepEqual([pct(applied.ratio), pct(verified.ratio)], [100, 100]);
  assert.deepEqual([s.actual.numerator, s.actual.denominator, s.actual.unit, pct(s.actual.ratio)], [5, 8, 'chủ đề', 63]);
  assert.deepEqual([s.strategic.chosen, s.strategic.total, s.unavailable], [3, 4, 1]);
  assert.deepEqual(s.nodes.map((r) => [r.id, r.state, r.ratio]), [['gift', 'actual', 0.5], ['travel', 'actual', 0.75], ['new', 'unavailable', null], ['outside', 'out_of_scope', null]]);
  assert.equal(s.nodes[3].keywords, 9, 'out-of-scope nodes stay visible with their keywords');
  assert.equal(s.quality.topicsWithoutKeyword, 3);
  // Not verified yet: "Chưa xác minh", never 0%, and the actual number says it is provisional.
  const nv = coverageSummary({ ...st, verified_at: null, unlocked: true, gate: false }, metrics);
  assert.deepEqual([nv.progress[1].ratio, nv.progress[1].pendingLabel], [null, 'Chưa xác minh']);
  assert.match(nv.actual.note, /chưa xác minh/);
  // Nothing applied / no data / zero denominators: no number, never 0%.
  const none = coverageSummary({ coverage: {} }, { available: true, node_coverage: { available: false } });
  for (const m of [none.actual, ...none.progress]) assert.equal(m.ratio, null, m.id);
  assert.equal(none.unavailable, null);
  const zero = coverageSummary({ coverage: { inventory_total: 0 }, applied: 0 }, metrics);
  assert.deepEqual([zero.progress[0].ratio, zero.actual.ratio, zero.actual.pendingLabel], [null, null, 'Chưa khảo sát']);
  // A real 100% is explained.
  const full = coverageSummary(st, { available: true, node_coverage: { nodes: [{ node_id: 'a', name: 'A', status: 'ok', coverage: 1, numerator: 4, denominator: 4 }] } });
  assert.match(full.actual.note, /ít nhất 1 từ khóa/);
  // Near or at 100% the way on is a wider strategy, through the existing expansion screen.
  const { expansionHint } = await load('model.mjs');
  const at = (n) => ({ actual: { ratio: n / 36, numerator: n, denominator: 36 }, outside: 1 });
  assert.equal(expansionHint(at(32), st), null);
  assert.equal(expansionHint(s, st), null);
  assert.match(expansionHint(at(34), st).title, /gần phủ hết: 94% \(34\/36/);
  assert.match(expansionHint(at(36), st).title, /100%/);
  assert.equal(expansionHint(at(36), st).label, 'Đề xuất mở rộng Skill Map');
  assert.match(expansionHint(at(36), { ...st, verified_at: null }).text, /Cần trước khi mở rộng: kho từ khóa chưa áp dụng và xác minh/);
  assert.match(expansionHint(at(36), { ...st, strategy_init: { ...st.strategy_init, proposed_additions: { new: [{}, {}] } } }).text, /2 đề xuất mở rộng chờ/);
  const kw = src('Keywords.jsx');
  assert.match(kw, /chủ đề catalog của nhóm đã có từ khóa áp dụng/);
  assert.match(kw, /không phải độ phủ/);
  assert.match(kw, /<SkillMapCard /, 'the Strategic Skill Map is inside Kho từ khóa');
  // Actual map: what still needs work and what is new first; fully covered groups are hidden, never dropped from the figures.
  const { actualFocus } = await load('model.mjs');
  const N = (id, n, d, state = 'actual') => ({ id, name: id.toUpperCase(), state, numerator: n, denominator: d });
  const fs1 = { nodes: [N('a', 4, 4), N('b', 1, 4), N('c', 3, 3), N('d', null, null, 'out_of_scope'), N('e', null, null, 'unavailable')], actual: { numerator: 8, denominator: 11 } };
  const before = JSON.stringify(fs1);
  assert.deepEqual([actualFocus(fs1, {}, null).nodes.map((r) => r.id), actualFocus(fs1, {}, null).covered], [['b', 'e'], 2]);
  assert.equal(actualFocus(fs1, {}, null, true).nodes.length, 5);
  const nx = actualFocus(fs1, { strategy_init: { proposed_additions: { new: [{ name: 'M', focus: 'x', skill_node_ids: ['d'] }] } } }, { directions: [{ name: 'S', status: 'active', focus: 'Đào sâu Topic: A', skill_node_ids: ['a'] }, { name: 'Cũ', focus: 'khác', skill_node_ids: ['c'] }] });
  assert.deepEqual([nx.nodes.map((r) => r.id), nx.covered, nx.topics.map((t) => [t.name, t.state])], [['a', 'b', 'd', 'e'], 1, [['M', 'pending'], ['S', 'added']]]);
  assert.equal(JSON.stringify(fs1), before);
  // The Owner proposes, reads and decides an expansion here, next to the Actual map; no trip to Chiến lược chủ đề.
  const map = src('SkillMap.jsx');
  assert.match(map, /Actual Skill Map[\s\S]*<ExpandButton /);
  assert.match(map, /<ExpansionView /);
  assert.doesNotMatch(map + kw, /'master-strategy', 'expand'/);
});

test('Topics: creating and expanding show the real step, a running Agent and a failed run', async () => {
  const { topicFlow } = await load('model.mjs');
  const states = (f) => f.steps.map((x) => x.state);
  assert.deepEqual(states(topicFlow({ mode: 'expand', ready: false, proposals: 0, applied: false, run: null })), ['on', 'todo', 'todo', 'todo']);
  assert.deepEqual(states(topicFlow({ mode: 'expand', ready: true, proposals: 0, applied: false, run: null })), ['done', 'on', 'todo', 'todo']);
  const running = topicFlow({ mode: 'expand', ready: true, proposals: 0, applied: false, run: { kind: 'foundation.orientations', live: true, phase: 'agent_running', startedAt: 'x' } });
  assert.deepEqual([running.running, running.phase], [true, 'Agent đang phân tích']);
  assert.deepEqual(states(topicFlow({ mode: 'expand', ready: true, proposals: 2, applied: false, run: null })), ['done', 'done', 'on', 'todo']);
  assert.deepEqual(states(topicFlow({ mode: 'initial', ready: true, proposals: 5, applied: true, run: null })), ['done', 'done', 'done', 'done']);
  const failed = topicFlow({ mode: 'expand', ready: true, proposals: 0, applied: false, run: { kind: 'foundation.orientations', status: 'interrupted', phase: 'error', error: 'hết quota' } });
  assert.deepEqual([failed.failed, failed.error, failed.steps[1].state], [true, 'hết quota', 'failed']);
  // A keyword survey uses the same runner: it is not a topic proposal.
  assert.equal(topicFlow({ mode: 'expand', ready: true, proposals: 0, applied: false, run: { kind: 'foundation.survey', live: true } }).running, false);
});

test('Lock refresh: every per-website change in Prepare tells the app to read its menus again', async () => {
  const { createStore } = await load('store.mjs');
  const seen = [];
  const store = createStore(() => {}, { onSiteChanged: (id) => seen.push(id) });
  store.invalidateSite(5);
  store.invalidate('ind:');
  store.invalidate('ind:', 'fnd:status:');
  assert.deepEqual(seen, [5, null]);
  assert.match(src('PrepareShell.jsx'), /onSiteChanged=\{props\.onLifecycleChanged\}/);
});

test('P2 · website detail lists only assets in effect under "Tài sản đang dùng"', async () => {
  const { siteState } = await load('model.mjs');
  const ws = await workspace();
  const row = ws.clusters[0].sites.find((r) => r.site_id === 2);
  const s = siteState(row, ws.clusters[0]);
  assert.equal(s.inEffect.keywords, null, 'proposals are not an asset in effect');
  assert.equal(s.inEffect.direction, null, 'a draft is not an asset in effect');
  assert.ok(s.drafts.some((d) => d.module === 'foundation' && /đề xuất chưa áp dụng/.test(d.value)));
  assert.ok(s.drafts.some((d) => d.module === 'website-strategy'));
});

test('P1-3b · Owner queue loading state: no stale or fallback number, same count everywhere, per-site isolation', async () => {
  const { kfCounts, ownerQueueState, ownerPendingText } = await load('model.mjs');
  const { createStore } = await load('store.mjs');
  // Status says 222 proposed (another definition); the queue read is what counts.
  const st = { ...STATUS[2] };
  assert.equal(kfCounts(st, null, null).ownerPending, null, 'no fallback to the status signal while the queue is not read');

  // Slow API: while loading, nothing numeric is shown and actions stay off.
  const loading = ownerQueueState({ status: 'loading', data: null });
  assert.deepEqual([loading.state, loading.total, loading.usable], ['loading', null, false]);
  assert.equal(ownerPendingText(loading), 'Đang tải…');
  // A reload keeps the previous data in the cache: still "Đang tải…", never the stale number.
  const reloading = ownerQueueState({ status: 'loading', data: { total: 222, items: [] } });
  assert.equal(ownerPendingText(reloading), 'Đang tải…');
  assert.equal(reloading.usable, false);

  // Loaded: the queue screen and Apply read the same total.
  const data = { total: 223, items: Array.from({ length: 223 }, (_, i) => ({ ledger_id: i + 1 })), queues: { topic: { total: 300, auto_approved: 77 } } };
  const ready = ownerQueueState({ status: 'ready', data });
  assert.deepEqual([ready.state, ready.total, ready.usable], ['ready', 223, true]);
  assert.equal(ownerPendingText(ready), '223');
  assert.equal(kfCounts(st, data.queues, data).ownerPending, ready.total);

  // A truly empty queue is 0, and usable.
  const empty = ownerQueueState({ status: 'ready', data: { total: 0, items: [] } });
  assert.deepEqual([empty.total, empty.usable, ownerPendingText(empty)], [0, true, '0']);

  // Error: no number, no action; Retry reloads.
  const err = ownerQueueState({ status: 'error', data: { total: 222, items: [] }, message: 'HTTP 429' });
  assert.deepEqual([err.state, err.total, err.usable, ownerPendingText(err)], ['error', null, false, 'Không tải được']);

  // Cut by the safety cap: shown, but queue-dependent actions stay off.
  assert.equal(ownerQueueState({ status: 'ready', data: { total: 30000, items: [], truncated: true } }).usable, false);

  // Error then retry through the store.
  let calls = 0;
  const store = createStore();
  await store.load('fnd:ownerq:7:r', async () => { calls += 1; if (calls === 1) throw new Error('HTTP 429 Too Many Requests'); return { total: 223, items: [] }; });
  assert.equal(store.entry('fnd:ownerq:7:r').status, 'error');
  assert.equal(store.entry('fnd:ownerq:7:r').kind, 'rate_limited');
  await store.load('fnd:ownerq:7:r', null, true);
  assert.equal(ownerQueueState(store.entry('fnd:ownerq:7:r')).total, 223);

  // Switching website while the first site is still loading: the late answer lands on its own key only.
  const s2 = createStore();
  let releaseA;
  const pA = s2.load('fnd:ownerq:7:a', () => new Promise((r) => { releaseA = r; }));
  await s2.load('fnd:ownerq:8:b', async () => ({ total: 5, items: [] }));
  releaseA({ total: 223, items: [] });
  await pA;
  assert.equal(ownerQueueState(s2.entry('fnd:ownerq:8:b')).total, 5, 'site 8 keeps its own count');
  assert.equal(ownerQueueState(s2.entry('fnd:ownerq:7:a')).total, 223);

  // Screens: Apply no longer falls back to the status counter; queue-dependent actions wait for the full read.
  const kw = src('Keywords.jsx');
  assert.doesNotMatch(kw, /ownerPendingOf\(k, q\)|k\.ownerPending/);
  assert.match(kw, /ownerPendingText\(oq, fmt\)/);
  assert.match(kw, /testId: 'apply' \}\}/);
  assert.match(kw, /!runRef \|\| !oq\.usable/);
  assert.match(kw, /testId: 'group-approve'/);
  assert.match(kw, /!!act\.busy \|\| !oq\.usable, testId: 'group-approve'/);
});

test('P1-3c · Overview "Cần Owner quyết định" uses the backend aggregate of the queue, never another counter', async () => {
  const { kfFromStatus, ownerPendingOfRow, keywordOwnerTask, kfCounts, siteState } = await load('model.mjs');
  const { compactStatus } = require('../src/main/prepare-workspace');
  const row = (status, extra = {}) => ({ site_id: 2, domain: 'congtybalo.com', status, assets: {}, ...extra });
  // by_state.proposed (222) has another definition than the queue (223): the aggregate wins, by_state is never used.
  const full = { ...STATUS[2], owner_pending: 223 };
  const compact = compactStatus(full);
  assert.equal(compact.owner_pending, 223, 'the workspace summary carries the aggregate');
  assert.equal(kfFromStatus(compact).ownerPending, 223);
  const t = keywordOwnerTask(row(compact));
  assert.match(t.text, /^223 từ khóa cần bạn quyết định/);
  assert.equal(t.count, 223);
  // Same number as the queue screen and Apply (whole queue read): one definition.
  assert.equal(kfCounts(full, null, { total: 223, items: [] }).ownerPending, t.count);
  // Real zero: no task, and auto-approved proposals are not Owner work.
  const zero = compactStatus({ ...STATUS[2], owner_pending: 0, reasons: [], coverage: { by_state: { approved: 4, proposed: 0 } } });
  assert.deepEqual(ownerPendingOfRow(row(zero)), { state: 'ready', total: 0, signal: false });
  assert.equal(keywordOwnerTask(row(zero)), null);
  // Gate off: no decisions_pending reason, but the aggregate still shows the Owner work.
  const gateOff = compactStatus({ ...STATUS[2], gate: false, unlocked: true, reasons: [], owner_pending: 5 });
  assert.equal(keywordOwnerTask(row(gateOff)).count, 5);
  // Older backend without the aggregate: no number from by_state; the yes/no signal of the same set only.
  const old = compactStatus({ ...STATUS[2] });
  assert.equal(old.owner_pending, null);
  assert.deepEqual(ownerPendingOfRow(row(old)), { state: 'unknown', total: null, signal: true });
  const oldTask = keywordOwnerTask(row(old));
  assert.equal(oldTask.count, null);
  assert.doesNotMatch(oldTask.text, /\d/, 'no 222 from by_state.proposed');
  assert.equal(keywordOwnerTask(row(compactStatus({ ...STATUS[2], reasons: [] }))), null);
  // Not loaded yet vs failed: distinct, no number, never 0.
  assert.equal(ownerPendingOfRow(row(null)).state, 'loading');
  assert.equal(keywordOwnerTask(row(null)).text, 'Đang tải…');
  const failed = row(null, { error: { message: 'HTTP 429' } });
  assert.equal(ownerPendingOfRow(failed).state, 'error');
  assert.match(keywordOwnerTask(failed).text, /Không đọc được/);
  assert.equal(keywordOwnerTask(failed).count, null);
  // Website table: Owner work from the same source.
  assert.equal(siteState(row(compact)).ownerWork, 1);
  assert.equal(siteState(row(zero)).ownerWork, 0);
  // The Overview never pages the queue: ownerTasks reads only the workspace rows.
  const m = src('model.mjs');
  const body = m.slice(m.indexOf('export function ownerTasks'), m.indexOf('export function fmtDay'));
  assert.doesNotMatch(body, /reviewQueue|foundation\.review/);
  assert.match(body, /keywordOwnerTask\(row\)/);
});

test('Quick Audit run view: phases, completed / partial / failed / cancelled / interrupted, never back to idle', async () => {
  const { quickAuditView } = await load('model.mjs');
  const F = ['search_intent/serp', 'seasonality/trend', 'market_trends/index'];
  const base = { id: 'sqa_x', provider: { id: 'opencode', label: 'OpenCode', model: null }, started_at: '2026-12-21T02:40:13Z', ended_at: '2026-12-21T02:41:05Z', findings: F, refs: [], calls: [], budget: { max_requests: 3, used: 0, reused: 0, refused: 0, failed: 0 } };
  // Running: the phase from the main process.
  const run = quickAuditView({ running: { phase: 'collecting', provider: base.provider, budget: { max_requests: 3, used: 1, reused: 0 }, calls: 1 }, last: base });
  assert.deepEqual([run.state, run.label, run.used, run.max], ['running', 'Đang thu thập bằng chứng', 1, 3]);
  // The production failure: security stop, 0 searches, specific cause, retry offered.
  const sec = quickAuditView({ last: { ...base, status: 'failed', error: { kind: 'security_violation', message: 'OpenCode: Security enforcement could not be established for this turn (tool.unexpected). The output was discarded.' } } });
  assert.deepEqual([sec.state, sec.label, sec.used, sec.queries, sec.canRetry], ['failed', 'Thất bại', 0, 0, true]);
  assert.match(sec.error.cause, /bảo mật/);
  assert.match(sec.error.message, /tool\.unexpected/);
  assert.deepEqual(sec.stillMissing, F);
  // Completed: counts, synthesis, findings with more evidence, nothing missing.
  const calls = [{ tool: 'serp_search', query: 'a', result: 'searched', ref: 'SERP-1' }, { tool: 'trend_search', query: 'b', result: 'reused', ref: 'TRD-1' }, { tool: 'serp_search', query: 'c', result: 'refused_budget' }];
  const result = { notes: 'Tổng hợp', findings: [
    { finding: F[0], observations: [{ text: 'x', evidence_refs: ['SERP-1'] }], sufficiency: 'sample', remaining_gaps: ['mẫu'] },
    { finding: F[1], observations: [{ text: 'y', evidence_refs: ['TRD-1'] }], sufficiency: 'sample', remaining_gaps: ['tương đối'] },
    { finding: F[2], observations: [], sufficiency: 'none', remaining_gaps: ['thiếu'] }] };
  const part = quickAuditView({ last: { ...base, status: 'partial', calls, refs: ['SERP-1', 'TRD-1'], budget: { max_requests: 3, used: 1, reused: 1, refused: 1, failed: 0 }, result, still_missing: [F[2]] } });
  assert.deepEqual([part.state, part.label, part.queries, part.newEvidence, part.reused, part.used, part.refused], ['partial', 'Hoàn thành một phần', 2, 1, 1, 1, 1]);
  assert.equal(part.summary, 'Tổng hợp');
  assert.deepEqual(part.improved.map((f) => f.finding), [F[0], F[1]]);
  assert.deepEqual(part.stillMissing, [F[2]]);
  const done = quickAuditView({ last: { ...base, status: 'completed', calls: calls.slice(0, 2), result: { ...result, findings: result.findings.slice(0, 2) }, still_missing: [] } });
  assert.deepEqual([done.state, done.canRetry, done.stillMissing.length], ['completed', false, 0]);
  // Cancelled keeps the evidence count; invalid output and deadline have their own cause.
  const can = quickAuditView({ last: { ...base, status: 'cancelled', refs: ['SERP-1'], error: { kind: 'cancelled', message: 'Đã dừng' } } });
  assert.deepEqual([can.label, can.evidenceKept, can.canRetry], ['Đã hủy', 1, true]);
  assert.match(quickAuditView({ last: { ...base, status: 'failed', error: { kind: 'invalid_output', message: 'x' } } }).error.cause, /định dạng/);
  assert.match(quickAuditView({ last: { ...base, status: 'failed', error: { kind: 'budget_exceeded', message: 'x' } } }).error.cause, /thời gian/);
  // A record left "running" with no run in this Desktop (app closed mid-run) is a failure, never a spinner.
  const stale = quickAuditView({ last: { ...base, status: 'running' } });
  assert.deepEqual([stale.state, stale.error.kind], ['failed', 'interrupted']);
  // Remount: the view is derived from main-process state only (same input → same view); no run → nothing shown.
  assert.deepEqual(quickAuditView({ last: { ...base, status: 'failed', error: { kind: 'security_violation' } } }), quickAuditView({ last: { ...base, status: 'failed', error: { kind: 'security_violation' } } }));
  assert.equal(quickAuditView({ last: null, running: null }), null);
  // Screen: the outcome is on the screen itself, not only in the collapsed legacy panel; no "started" notice.
  const r = src('ResearchSources.jsx');
  const audit = r.slice(r.indexOf('function AuditScreen'), r.indexOf('function QaPhases'));
  assert.match(audit, /quickAuditView\(ag\)/);
  assert.match(audit, /<QaOutcome /);
  assert.match(audit, /stopAudit/);
  assert.doesNotMatch(audit, /act\.notice/);
});

test('re-audit lifecycle in the screens: same shared rule as main; Quick Audit button follows it (no re-run invitation while evidence is pending)', async () => {
  const { researchReview, reviewByFinding, nextSearchView, REVIEW_STATE } = await load('model.mjs');
  const session = { gaps: [{ kind: 'missing_evidence', id: 'search_intent/serp', capability: 'serp_snapshot' }],
    result: { sections: { search_intent: { findings: [{ key: 'serp', claim_type: 'missing_evidence', revision: 1 }] } } } };
  const until = new Date(Date.now() + 86400000).toISOString();
  const state = { serp: [{ ref: 'SERP-a', retrieved_at: new Date().toISOString(), fresh_until: until }], trends: [], audits: [],
    serp_audits: [{ id: 'sqa_1', status: 'completed', result: { queries: [{ findings: ['search_intent/serp'], source_ref: 'SERP-a' }], findings: [] } }] };
  assert.equal(researchReview(session, null), null, 'not loaded yet: no state, never a fake 0');
  let rv = researchReview(session, state);
  assert.equal(reviewByFinding(rv).get('search_intent/serp').state, 'pending');
  assert.equal(REVIEW_STATE.pending.label, 'Bằng chứng mới · chờ đánh giá');
  let n = nextSearchView(rv);
  assert.equal(n.mode, 'reaudit_first');
  assert.equal(n.allowed, false);
  assert.match(n.reason, /không tốn lượt tìm kiếm/);
  state.audits = [{ id: 'aud_1', finding: 'search_intent/serp', kind: 'evidence', verdict: 'needs_evidence', base: { revision: 1 }, evidence_basis: ['SERP-a'], remaining_gaps: ['top 20'] }];
  rv = researchReview(session, state);
  n = nextSearchView(rv);
  assert.equal(n.mode, 'gaps');
  assert.equal(n.label, 'Tìm bằng chứng cho phần còn thiếu');
  assert.deepEqual(n.gaps, [{ finding: 'search_intent/serp', gaps: ['top 20'] }]);
  state.audits[0] = { ...state.audits[0], verdict: 'upheld', remaining_gaps: [] };
  n = nextSearchView(researchReview(session, state));
  assert.equal(n.mode, 'expand');
  assert.equal(n.allowed, false);
  assert.equal(n.expand, true);
  state.serp_audits.unshift({ id: 'sqa_2', status: 'failed' });
  assert.equal(nextSearchView(researchReview(session, state)).mode, 'retry');
});

// ───────────────────── Per-source loading ─────────────────────

const entry = { ready: (data) => ({ status: 'ready', data }), loading: () => ({ status: 'loading', data: null }), failed: (kind = 'error') => ({ status: 'error', data: null, kind, message: 'lỗi' }) };
const OVERVIEW = { industries: [{ key: 'bags', name: 'Balo', sites: [{ site_id: 1, domain: DOMAINS[1] }, { site_id: 2, domain: DOMAINS[2] }] }] };
const RESEARCH = { gate_mode: 'advisory', clusters: [{ industry_context_key: 'bags', name: 'Balo', sites: [{ site_id: 1 }, { site_id: 2 }] }] };
const SUMMARY = { available: true, key: 'bags', skill_catalog: { status: 'active', catalog_revision: 1 }, cluster_direction: { total_sites: 2, confirmed_count: 2, ready: true }, sites: [confirmedDir(1), confirmedDir(2)] };
async function composed(over = {}) {
  const { composeWorkspace } = require('../src/shared/prepare-sources');
  const { buildWorkspace } = await loadPrep('workspaceModel.mjs');
  const raw = composeWorkspace({ sites: [{ id: 1, label: 'a' }, { id: 2, label: 'b' }], overview: entry.ready(OVERVIEW), research: entry.ready(RESEARCH), summaries: { bags: entry.ready(SUMMARY) }, statuses: { 1: entry.ready(STATUS[1]), 2: entry.ready(STATUS[2]) }, ...over });
  return { raw, ws: buildWorkspace(raw, deriveLifecycle) };
}

test('per-source loading: one slow or failed source marks only what depends on it, never "nothing there"', async () => {
  // Overview slow: the clusters come from the research read, the module keeps its content.
  let r = await composed({ overview: entry.loading() });
  assert.equal(r.raw.clusters_load, 'loading');
  assert.deepEqual(r.ws.clusters.map((c) => [c.key, c.sites.length]), [['bags', 2]]);
  // Overview failed and no other cluster list: binding is unknown, not "unbound".
  r = await composed({ overview: entry.failed(), research: entry.failed('rate_limited') });
  assert.deepEqual(r.raw.sites.map((s) => [s.binding, s.binding_load]), [['unknown', 'failed'], ['unknown', 'failed']]);
  assert.equal(r.raw.errors.research.kind, 'rate_limited');
  assert.equal((r.ws.unassigned || []).length, 0, 'an unread binding is not reported as an unassigned website');
  // One website's status fails: only that website.
  r = await composed({ statuses: { 1: entry.ready(STATUS[1]), 2: entry.failed() } });
  assert.deepEqual(r.raw.sites.map((s) => s.status_load), [null, 'failed']);
  assert.ok(r.raw.sites[0].status && r.raw.sites[0].status.strategy.active_version === 1);
  // A failed reload keeps the data already read.
  r = await composed({ research: { status: 'error', data: RESEARCH, kind: 'timeout', message: 'x' } });
  assert.equal(r.raw.research_load, null);
  assert.equal(r.raw.research.clusters.length, 1);
});

test('per-source loading: unread sources create no Owner tasks and no false counts', async () => {
  const { ownerTasks, assetBars, clusterDirectionsConfirmed } = await load('model.mjs');
  const r = await composed({ research: entry.loading(), summaries: { bags: entry.loading() }, statuses: { 1: entry.loading(), 2: entry.loading() } });
  const c = r.ws.clusters[0];
  assert.deepEqual(ownerTasks(c), []);
  assert.equal(clusterDirectionsConfirmed(c), null, 'unread is not "not confirmed"');
  const bars = assetBars(c);
  assert.ok(Object.values(bars.unread).some((n) => JSON.stringify(n) !== '0'), 'the bars know what was not read');
  const shell = src('PrepareShell.jsx');
  assert.match(shell, /<SourceStrip /);
  assert.doesNotMatch(shell, /setInterval|setTimeout\(/, 'no polling');
  assert.match(src('ui.jsx'), /data-p2-retry=\{`source-\$\{s\.id\}`\}/, 'every source has its own retry');
});

test('store lanes: bounded concurrency, a failed read frees its slot, refresh during a read re-reads once, one website only', async () => {
  const { createStore } = await load('store.mjs');
  const store = createStore();
  let running = 0; let peak = 0; const calls = [];
  const slow = (k, fail) => async () => { calls.push(k); running += 1; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 5)); running -= 1; if (fail) throw new Error('x'); return k; };
  await Promise.all([1, 2, 3, 4, 5].map((i) => store.load(`fnd:status:${i}`, slow(`s${i}`, i === 2))));
  assert.equal(peak, 2);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => store.entry(`fnd:status:${i}`).status), ['ready', 'error', 'ready', 'ready', 'ready']);
  // Waiting in the lane does not use up the timeout.
  const tight = createStore(() => {}, { timeoutMs: 40, lanes: { 'q:': 1 } });
  await Promise.all([1, 2, 3, 4].map((i) => tight.load(`q:${i}`, () => new Promise((r) => setTimeout(() => r(i), 20)))));
  assert.deepEqual([1, 2, 3, 4].map((i) => tight.entry(`q:${i}`).status), Array(4).fill('ready'));
  // invalidateSite: only this website's reads.
  calls.length = 0;
  await store.load('fnd:strategy:3', slow('st3'));
  await store.load('mr:session:x', slow('mr'));
  calls.length = 0;
  store.invalidateSite(3);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(calls.sort(), ['s3', 'st3']);
  // A change while a read is running: exactly one more read, whose answer wins.
  let n = 0;
  const first = store.load('z', () => new Promise((r) => { const v = ++n; setTimeout(() => r(v), 10); }));
  await new Promise((r) => setTimeout(r, 2));
  store.invalidate('z'); store.invalidate('z');
  await first; await new Promise((r) => setTimeout(r, 40));
  assert.equal(n, 2);
  assert.equal(store.entry('z').data, 2);
});

// ───────────────────── Sources & tools: four separate facts ─────────────────────

const evidenceState = () => {
  const until = new Date(Date.now() + 86400000).toISOString(); const at = new Date().toISOString();
  return { serp: [{ ref: 'SERP-a', query: 'a', retrieved_at: at, fresh_until: until }], trends: [{ ref: 'TRD-b', query: 'b', retrieved_at: at, fresh_until: until }], serp_audits: [], batches: [], audits: [] };
};

test('sources: stored SERP/Trends evidence shows whatever the connection read says; "Kết nối API" only when really absent', async () => {
  const { sourceRows, researchReview } = await load('model.mjs');
  const s = session();
  const review = researchReview(s, evidenceState());
  const row = (tools, opts, k = 'serp_snapshot') => sourceRows(s, tools, { review, ...opts }).find((r) => r.key === k);
  const seen = [
    [row(null, { toolsState: 'loading' }), 'loading'],
    [row(null, { toolsState: 'error' }), 'unknown'],
    [row({ tools_error: { message: 'x' }, items: [{ key: 'serp_snapshot', connections: [] }] }, { toolsState: 'ready' }), 'unknown'],
    [row({ items: [{ key: 'serp_snapshot', connections: [] }] }, { toolsState: 'ready' }), 'none'],
    [row({ items: [{ key: 'serp_snapshot', connections: [{ active: true }] }] }, { toolsState: 'ready' }), 'connected'],
    [row({ items: [{ key: 'serp_snapshot', connections: [{ active: true }], tool_verified: true }] }, { toolsState: 'ready' }), 'verified'],
  ];
  for (const [r, connection] of seen) { assert.equal(r.connection, connection); assert.equal(r.stored, 1, connection); assert.equal(r.missing, 1, connection); }
  assert.equal(row(null, { toolsState: 'loading' }, 'trend_tool').stored, 1);
  assert.equal(sourceRows(s, null, { toolsState: 'loading' }).find((r) => r.key === 'serp_snapshot').stored, null, 'evidence not read yet is unknown, not 0');
  const ui = src('ResearchSources.jsx');
  assert.match(ui, /r\.connection === 'none' && !r\.stored \? <button[^>]*onClick=\{\(\) => ta\.configure\(\)\}/);
  assert.match(ui, /Thiếu công cụ chỉ là cảnh báo/);
});

test('sources: Skip changes the work column only, never the missing-evidence warning; missing tools never block approval', async () => {
  const { sourceRows, researchReview, sessionState } = await load('model.mjs');
  const s = session();
  const state = evidenceState();
  const at = (st) => sourceRows(s, null, { review: researchReview(s, st) }).find((r) => r.key === 'serp_snapshot');
  const before = at(state);
  assert.equal(before.work.pending, 1);
  const rows = researchReview(s, state).rows;
  const after = at({ ...state, skips: Object.fromEntries(rows.map((r) => [r.finding, { at: new Date().toISOString(), evidence_refs: r.refs }])) });
  assert.equal(after.work.skipped, 1);
  assert.equal(after.work.pending, 0);
  assert.equal(after.missing, before.missing);
  assert.equal(after.stored, before.stored);
  assert.equal(sessionState(s).reviewable, true);
  const review = src('ResearchReview.jsx');
  const approve = review.slice(review.indexOf('function Approve('), review.indexOf('function DecisionLink('));
  assert.match(approve, /marketResearch\.approve/);
  assert.doesNotMatch(approve, /useTools|useEvidenceReview|sourceRows/, 'approval reads no tool or re-audit state');
});

test('proposals are optional: the approval button is on the same screen, and skipping all is only offered', () => {
  const ui = src('ResearchReview.jsx');
  const screen = ui.slice(ui.indexOf('function Decisions('));
  assert.match(screen, /Chưa quyết định vẫn duyệt được báo cáo/);
  assert.match(screen, /'Không có đề xuất nào đang chờ\. Bạn có thể duyệt báo cáo\.'/);
  assert.match(screen, /Bỏ qua là tùy chọn/);
  assert.match(screen, /data-p2-sticky-skip="all"/);
  assert.match(ui, /disabled=\{!canApprove \|\| !!act\.busy\}/, 'nothing about proposals locks the approval');
});

test('a locked self-review button names its cause, one per condition', async () => {
  const m = await load('model.mjs');
  const oc = { id: 'opencode', label: 'OpenCode (ACP)', status: 'installed', usable: true };
  const agy = { id: 'google-antigravity', label: 'Google Antigravity', status: 'installed', usable: true };
  const data = { id: 'seo-ops-data', label: 'SEO-OPS dữ liệu', status: 'available', usable: true };
  const why = (o) => m.agentRunBlock({ providers: [data, agy, oc], ...o });
  assert.equal(why({ provider: 'opencode', state: {} }), null);
  assert.equal(why({ provider: '' }).code, 'provider_required');
  assert.match(why({ provider: '' }).text, /Chọn Antigravity hoặc OpenCode ở thanh trên cùng/);
  const off = { ...oc, usable: false, optIn: true, status: 'security_blocked', reason: 'SECURITY_BLOCKED: chưa kiểm thử' };
  assert.match(why({ provider: '', providers: [data, off] }).text, /Bật OpenCode trong Settings trước/);
  assert.match(why({ provider: '', providers: [agy, off] }).text, /OpenCode chưa bật trong Settings/);
  assert.equal(why({ provider: 'opencode', providers: [off] }).code, 'provider_not_usable');
  assert.equal(why({ provider: 'seo-ops-data' }).code, 'provider_unsupported');
  assert.equal(why({ provider: 'opencode', providers: [{ ...oc, quotaBlocked: { reset_at: '2026-12-24T00:00:00Z' } }] }).code, 'provider_quota');
  assert.equal(why({ provider: 'opencode', state: { running: { kind: 'evidence' } } }).code, 'agent_running');
  assert.equal(why({ provider: 'opencode', state: { serp_running: { kind: 'serp_audit' } } }).code, 'quick_audit_running');
  const { RESEARCH_PROVIDERS } = require('../src/main/market-research/service');
  assert.equal(RESEARCH_PROVIDERS, require('../src/shared/research-providers').RESEARCH_PROVIDERS, 'the renderer explains the list the main process enforces');
});

test('unread findings: the banner total is the sum of the two groups shown below it', async () => {
  const m = await load('model.mjs');
  const rows = [...Array(43).fill({ queued: true, bucket: 'agent_todo' }), ...Array(6).fill({ queued: true, bucket: 'missing' }), { queued: false, bucket: 'auto' }];
  assert.deepEqual(m.unreadSplit({ rows }), { total: 49, concluded: 43, missing: 6, text: '43 có kết luận và 6 thiếu bằng chứng' });
  assert.equal(m.unreadSplit({ rows: rows.slice(0, 43) }).text, '');
  assert.equal(m.unreadSplit(null).total, 0);
});

test('an open revision without changes is being edited: no task, no dot source, not awaiting; a changed one counts only what changed', async () => {
  const { ownerTasks, sessionState } = await load('model.mjs');
  const { reportRole, keptInDraft } = await load('researchModel.mjs');
  const { nextAction } = await loadPrep('workspaceModel.mjs');
  const research = (o) => ({ industry_context_key: 'bags', name: 'Balo', current_snapshot: { snapshot_ref: 's1', version: 1 }, latest_session: null, open_session: { session_ref: 'mr_r', status: 'review', trigger: 'revision', ...o } });
  const at = async (o) => { const ws = await workspace({ dir: confirmedDir, research: research(o) }); return { ws, c: ws.clusters[0], task: ownerTasks(ws.clusters[0], { findings: 49 }).find((t) => t.step === 'research') }; };
  const idle = await at({ has_changes: false, changed_findings: 0 });
  assert.equal(idle.task, undefined);
  assert.equal(idle.ws.owner.researchReview, 0);
  assert.notEqual((nextAction(idle.ws) || {}).kind, 'review-research');
  assert.deepEqual(idle.c.assets['market-research'].pending.map((p) => p.kind), ['editing']);
  const two = await at({ has_changes: true, changed_findings: 2 });
  assert.match(two.task.text, /^2 phát hiện thay đổi/);
  assert.equal(two.ws.owner.researchReview, 1);
  assert.doesNotMatch(two.task.text, /49/);

  const s = session();
  const rev = (draft) => ({ ...s, session: { ...s.session, trigger: 'revision' }, draft });
  assert.equal(reportRole(s), 'waiting', 'a report from an Agent');
  const idleRev = rev({ draft_revision: 0, has_changes: false, changed_findings: 0, kept: { decisions: 1, upheld: 0, evidence: 2 } });
  assert.equal(reportRole(idleRev), 'editing');
  assert.deepEqual([sessionState(idleRev).label, sessionState(idleRev).canApprove, sessionState(idleRev).reviewable], ['Đang chỉnh sửa', false, true]);
  assert.equal(keptInDraft(sessionState(idleRev).draft, [], idleRev, null), '1 quyết định, 2 nguồn mới');
  assert.equal(reportRole(rev({ draft_revision: 0 })), 'editing', 'a server without the flags: the draft revision tells');
  assert.equal(reportRole(rev({ draft_revision: 1 })), 'waiting');
});

test('days · a moment in UTC shows its day in Vietnam, a plain date stays as it is', async () => {
  const { fmtDay } = await load('model.mjs');
  assert.deepEqual(['2027-01-01T18:15:06+00:00', '2027-01-01T18:15:06.000Z', '2027-01-01T10:00:00Z', '2026-12-31T17:00:00+00:00', '2027-01-02T01:15:06+07:00', '2027-01-01 18:15:06'].map(fmtDay), ['02/01/2027', '02/01/2027', '01/01/2027', '01/01/2027', '02/01/2027', '02/01/2027']);
  assert.deepEqual(['2027-01-01', '2027-01-01 00:00:00', '', null, 'chưa rõ'].map(fmtDay), ['01/01/2027', '01/01/2027', '', '', 'chưa rõ']);
});
