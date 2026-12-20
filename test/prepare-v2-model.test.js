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
  const ui = src('Research.jsx');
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
  const ui = src('Research.jsx');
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
  const ui = src('Research.jsx');
  assert.match(ui, /className="p2-miss hot" onClick=\{onClick\}/);
  assert.match(ui, /open\('list', \{ capability: r\.key \}\)/);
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
  assert.equal(expansionGate({ ...STATUS[2], gate: false }).allowed, false, 'a disabled backend gate is not a verification');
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
  const { kfFromStatus, kfQueues, ownerGroups } = await load('model.mjs');
  const { keywordAsset } = await loadPrep('assetModel.mjs');
  const st = { coverage: { inventory_total: 985, evaluated: 985, proposed: 248, by_state: { applied: 244, approved: 4, proposed: 0 } }, applied: 244, reasons: [] };
  assert.equal(kfFromStatus(st).ownerPending, 0);
  assert.equal(keywordAsset(st).inventory.proposed, 0, 'cumulative coverage.proposed no longer leaks in');
  assert.equal(keywordAsset(st).pending, null);
  // Legacy rows still in `proposed` while the backend says nothing is pending: still 0.
  assert.equal(kfFromStatus({ ...st, coverage: { ...st.coverage, by_state: { proposed: 3 } } }).ownerPending, 0);
  const q = kfQueues({ topic: { auto_approved: 4, pending_owner: 0 }, quarantine: { pending_owner: 0 }, doubt: { pending_owner: 0 }, case_study: { auto_approved: 4 } });
  assert.equal(q.ownerPending, 0);
  assert.equal(q.autoApproved, 4);
  const items = [
    { ledger_id: 1, state: 'approved', decision_source: 'auto', phrase: 'a' },
    { ledger_id: 2, state: 'proposed', decision_source: null, phrase: 'b', proposal: { doubt: { reason: 'multiple_nodes' } } },
    { ledger_id: 3, state: 'proposed', decision_source: 'owner', phrase: 'c' },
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
  assert.deepEqual(coverageRows({ available: false }), { available: false, rows: [] });
  assert.deepEqual(coverageRows({ available: true, node_coverage: { available: false } }), { available: false, rows: [] });
  const c = coverageRows({ available: true, node_coverage: { available: true, nodes: [
    { node_id: 'a', name: 'Vật liệu', status: 'ok', coverage: 0.3, numerator: 3, denominator: 10 },
    { node_id: 'b', name: 'Quà tặng', status: 'unavailable', coverage: null, numerator: null, denominator: 0 },
    { node_id: 'c', name: 'Ngoài phạm vi', status: 'out_of_scope' },
  ] } });
  assert.equal(c.rows.length, 2);
  const b = c.rows.find((r) => r.id === 'b');
  assert.equal(b.ratio, null);
  assert.equal(b.surveyed, false);
  assert.equal(pct(null), null);
  assert.equal(pct(0.3), 30);
  assert.match(src('Keywords.jsx'), /r\.surveyed \? `\$\{fmt\(r\.numerator\)\}\/\$\{fmt\(r\.denominator\)\} · \$\{pct\(r\.ratio\)\}%` : 'Chưa khảo sát'/);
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
  assert.match(src('Strategy.jsx'), /`fnd:status:\$\{siteId\}`/);
  assert.match(src('Keywords.jsx'), /`fnd:status:\$\{siteId\}`/);
  assert.match(src('PrepareShell.jsx'), /`ws:\$\{siteKey\}`/);
  assert.doesNotMatch(src('PrepareShell.jsx'), /setInterval/, 'no polling');
});

test('15 · statistics are clickable and open the matching screen and filter', async () => {
  const ov = src('Overview.jsx');
  assert.match(ov, /onClick=\{\(\) => go\('market-research', 'list', \{ claim: c\.key \}\)\}/);
  assert.match(ov, /testId="bar-direction"/);
  assert.match(ov, /go\('website-strategy'\)/);
  assert.match(ov, /go\('sites', 'main', \{ filter: 'strategy' \}\)/);
  assert.match(ov, /go\('sites', 'main', \{ filter: 'keywords' \}\)/);
  const { ownerTasks } = await load('model.mjs');
  const ws = await workspace();
  const t = ownerTasks(ws.clusters[0]);
  assert.deepEqual(t.map((x) => [x.go.module, x.go.screen]), [['research', 'main'], ['direction', 'main']]);
  const { moduleOf } = { moduleOf: (m) => ({ research: 'market-research', direction: 'website-strategy', strategy: 'master-strategy', keywords: 'foundation' }[m] || m) };
  assert.equal(moduleOf('research'), 'market-research');
  assert.match(ov, /export function moduleOf/);
  const rs = src('Research.jsx');
  assert.match(rs, /onPick=\{setClaim\}/, 'claim tabs filter the list');
  assert.match(rs, /open\('finding', \{ uid: f\.uid \}\)/, 'a finding opens its detail');
  assert.match(src('Keywords.jsx'), /go\('foundation', 'queue', \{ siteId \}\)/);
});

test('any number of websites: no hardcoded six', async () => {
  const { assetBars, cycleOf } = await load('model.mjs');
  const ws = await workspace({ ids: [1, 2, 3] });
  assert.equal(assetBars(ws.clusters[0]).total, 3);
  assert.equal(cycleOf(ws.clusters[0]).steps[1].total, 3);
  for (const f of ['Overview.jsx', 'Sites.jsx', 'Direction.jsx']) assert.doesNotMatch(src(f), /\b6 website|\/6\b/);
});

test('industry: counts leave missing stats out; diff lists only changes', async () => {
  const { industryCounts, industryDiff, branchRevisions } = await load('model.mjs');
  const counts = industryCounts({ branches: { core: { stats: { audiences: 16, product_families: 16 } }, discovery: { stats: { items: 44 } } } });
  assert.deepEqual(counts.map((c) => c.id), ['audiences', 'product_families', 'discovery']);
  const d = industryDiff({ audiences: ['A', 'B'], offerings: { product_families: [{ name: 'Túi canvas' }] } }, { audiences: ['A', 'B', 'C'], offerings: { product_families: [{ name: 'Túi canvas' }] } });
  assert.deepEqual(d.changes, [{ kind: 'added', area: 'Nhóm khách hàng', text: 'C' }]);
  assert.equal(d.same, 3);
  const br = branchRevisions({ branches: { core: { revisions: [{ id: 1, is_active: true, updated_at: '2026-12-01' }, { id: 2, is_active: false, updated_at: '2026-12-10' }, { id: 0, is_active: false, updated_at: '2026-11-01' }] } } }, 'core');
  assert.equal(br.draft.id, 2, 'only a revision newer than the one in use is a proposal');
});
