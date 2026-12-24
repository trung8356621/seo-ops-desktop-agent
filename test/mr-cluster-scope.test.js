'use strict';
/**
 * Market Research at cluster level + rejected research stays visible + Prepare website selection inside the steps.
 * Regression for production session mr_01ma56p9… (49 findings, rejected 6 s after acknowledging every gap with the old
 * one-click "Từ chối", then invisible in the review tab). No network, no AI: stub backends only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveCluster, latestClosedFromHistory } = require('../src/main/market-research/cluster-scope');
const { MarketResearchService } = require('../src/main/market-research/service');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const src = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const SITES = [1, 2, 3, 4, 5, 6].map((id) => ({ site_id: id, domain: `site${id}.test` }));
const REJECTED = { session_ref: 'mr_01ma56p96qabz01mqv9s69re1g', status: 'rejected', trigger: 'start', decided_at: '2026-12-19 09:29:41', last_decision: { decision: 'rejected', actor_id: 2, at: '2026-12-19 09:29:41', note: null }, findings: 49, active_findings: 49 };
const cluster = (extra = {}) => ({ industry_context_key: 'b2b-bag-backpack-manufacturing', name: 'B2B balo', sites: SITES, open_session: null, current_snapshot: null, next_action: 'start', ...extra });

function service(backend) {
  const calls = [];
  const mr = new MarketResearchService({
    call: async (action, method, data) => { calls.push({ action, method, data }); return backend(action, data); },
    rootDir: tmp('mr-cluster-'),
  });
  mr.discover = async () => ({ provider: { id: 'p' }, skills: { candidates: [], excluded: [] }, capabilities: [], datasets: [] });
  return { mr, calls };
}

test('cluster resolution: key, then website, then the only cluster, never the header website', () => {
  const a = cluster();
  const b = { ...cluster({ industry_context_key: 'other', sites: [{ site_id: 9 }] }) };
  assert.equal(resolveCluster([a, b], { clusterKey: 'other', siteId: 1 }), b, 'explicit cluster key wins');
  assert.equal(resolveCluster([a, b], { siteId: 9 }), b);
  assert.equal(resolveCluster([a], { siteId: null }), a, 'no website needed with one cluster');
  for (const id of [1, 2, 3, 4, 5, 6]) assert.equal(resolveCluster([a, b], { siteId: id }), a, `site ${id} → same cluster`);
  assert.equal(resolveCluster([b, { ...a, latest_session: REJECTED }], { siteId: null }).industry_context_key, 'b2b-bag-backpack-manufacturing', 'without a website: the cluster that has research');
  assert.equal(resolveCluster([], {}), null);
  assert.equal(resolveCluster([a], { siteId: 42 }), null, 'a named website outside every cluster is unbound');
});

test('latest closed session from history (older backends): open sessions are skipped', () => {
  assert.equal(latestClosedFromHistory({ sessions: [{ session_ref: 'mr_open', status: 'review' }, { session_ref: REJECTED.session_ref, status: 'rejected' }] }).session_ref, REJECTED.session_ref);
  assert.equal(latestClosedFromHistory({ sessions: [] }), null);
  assert.equal(latestClosedFromHistory(null), null);
});

test('presence model: a load failure is never "no research"; rejected research is "closed", not empty', async () => {
  const { researchPresence } = await import('../src/renderer/views/market-research/presence.mjs');
  assert.equal(researchPresence({ error: new Error('HTTP 502') }).state, 'error');
  assert.equal(researchPresence({ loading: true }).state, 'loading');
  assert.equal(researchPresence({ overview: { cluster: cluster({ latest_session: REJECTED }) } }).state, 'closed');
  assert.equal(researchPresence({ overview: { cluster: cluster({ latest_session: REJECTED }) } }).latest.findings, 49);
  assert.equal(researchPresence({ overview: { cluster: cluster({ latest_session: null }) } }).state, 'empty');
  assert.equal(researchPresence({ overview: { cluster: cluster(), latest_unknown: true } }).state, 'error', 'history unreadable ≠ empty');
  assert.equal(researchPresence({ overview: { cluster: cluster({ open_session: { session_ref: 'mr_x', status: 'review' } }) } }).state, 'open');
  assert.equal(researchPresence({ overview: { cluster: cluster({ current_snapshot: { snapshot_ref: 'mrs_1', version: 1 } }) } }).state, 'approved');
  assert.equal(researchPresence({ overview: { cluster: null, unbound: true } }).state, 'unbound');
});

test('overview without a website resolves the cluster and keeps the rejected session visible (new backend)', async () => {
  const { mr, calls } = service((action) => (action === 'overview' ? { gate_mode: 'advisory', clusters: [cluster({ latest_session: REJECTED })], unbound_sites: [] } : { notices: [] }));
  const ov = await mr.overview(null, {});
  assert.equal(ov.cluster.industry_context_key, 'b2b-bag-backpack-manufacturing');
  assert.equal(ov.anchor_site_id, 1);
  assert.equal(ov.cluster.latest_session.session_ref, REJECTED.session_ref);
  assert.equal(ov.latest_unknown, false);
  assert.equal(calls.filter((c) => c.action === 'history').length, 0, 'latest_session from the backend, no extra read');
  for (const id of [1, 2, 3, 4, 5, 6]) assert.equal((await mr.overview(id, {})).cluster.latest_session.session_ref, REJECTED.session_ref, `site ${id}`);
});

test('overview against the deployed backend (no latest_session): read from history; a failed read is flagged', async () => {
  let fail = false;
  const { mr } = service((action) => {
    if (action === 'overview') return { gate_mode: 'advisory', clusters: [cluster()], unbound_sites: [] };
    if (action === 'history') { if (fail) throw new Error('HTTP 500'); return { sessions: [{ session_ref: REJECTED.session_ref, status: 'rejected', trigger: 'start', decided_at: REJECTED.decided_at }] }; }
    return { notices: [] };
  });
  const ov = await mr.overview(null, {});
  assert.equal(ov.cluster.latest_session.session_ref, REJECTED.session_ref);
  assert.equal(ov.cluster.latest_session.source, 'history');
  fail = true;
  const bad = await mr.overview(null, {});
  assert.equal(bad.latest_unknown, true);
  const { researchPresence } = await import('../src/renderer/views/market-research/presence.mjs');
  assert.equal(researchPresence({ overview: bad }).state, 'error');
});

test('reopen goes to the backend as an Owner decision on the same session (no agent run)', async () => {
  const { mr, calls } = service(() => ({ session: { session_ref: REJECTED.session_ref, status: 'review' } }));
  await mr.reopen(REJECTED.session_ref, 'Từ chối nhầm');
  assert.deepEqual(calls.at(-1), { action: 'reopen', method: 'POST', data: { session_ref: REJECTED.session_ref, note: 'Từ chối nhầm' } });
  assert.match(src('src/main/main.js'), /handle\('mr:reopen'/);
  assert.match(src('src/main/preload.js'), /reopen: \(ref, note\) => call\('mr:reopen'/);
  assert.match(src('src/main/main.js'), /handle\('mr:overview', \(siteId, o\) => marketResearch\.overview\(siteId == null \? null : int\(siteId\)/, 'overview accepts no website');
});

test('Market Research view: reject needs a confirmation and a reason; rejected sessions offer reopen', () => {
  const v = src('src/renderer/views/MarketResearchView.jsx');
  assert.match(v, /data-mr-act="reject">Từ chối…<\/button>/, 'first click only opens the confirmation');
  assert.match(v, /disabled=\{busy === 'reject' \|\| !note\.trim\(\)\} onClick=\{reject\} data-mr-act="reject-confirm"/);
  assert.match(v, /data-mr-act="reopen"/);
  assert.match(v, /latest_session\?\.session_ref/, 'loads the latest closed session when nothing is open');
  assert.doesNotMatch(v, /Chọn website để mở Market Research/, 'no website needed');
  assert.match(v, /data-mr-load-error="1"/);
  assert.match(v, /data-mr-history-error="1"/, 'history failures are not shown as empty lists');
});

test('Prepare: no header website selector; cluster scope for Industry/Market Research; selector inside per-website steps', () => {
  const app = src('src/renderer/App.jsx');
  assert.match(app, /!\['prepare', 'planning', 'content-projects'\]\.includes\(view\) && \(\s*<label>Website/, 'cluster-wide modules never show the global website selector');
  assert.doesNotMatch(app, /chọn trong từng bước/);
  assert.match(app, /data-scope="language"/, 'language selector unchanged');
  assert.match(app, /data-scope="provider"/, 'Agent Provider selector unchanged');
  assert.equal((app.match(/data-scope="site"/g) || []).length, 1, 'other modules keep the header website selector');
  const ps = src('src/renderer/views/PrepareSettings.jsx');
  assert.match(ps, /STEP_SCOPE = Object\.freeze\(\{ industry: 'cluster', 'market-research': 'cluster', 'website-strategy': 'site', 'master-strategy': 'site', foundation: 'site' \}\)/);
  assert.match(ps, /data-prepare-site-select=\{step\}/);
  // Modules are never disabled in the nav: a module whose new actions are restricted still opens, shows its
  // existing assets and lets the Owner switch website (the restriction sits next to the action).
  assert.match(ps, /onClick=\{\(\) => onStepChange\(id\)\} data-prepare-step=\{id\}/);
  assert.doesNotMatch(ps, /data-prepare-step=\{[^}]+\}[^>]*disabled=/, 'a module restricted for one website still opens to switch website');
  assert.match(ps, /data-prepare-locked="master-strategy"/);
  assert.match(ps, /data-prepare-locked="foundation"/);
  assert.match(ps, /<MarketResearchView siteId=\{null\}/);
  assert.match(ps, /api\.marketResearch\.overview\(null\)/);
  assert.match(ps, /focusSiteId=\{siteId\} onSelectSite=\{onSelectSite\}/);
  assert.match(src('src/renderer/views/industry/GroupDirections.jsx'), /onClick=\{\(\) => pickSite\(x\.site_id\)\}/);
});

test('Master Strategy proposals: dismiss goes to the backend; rejected gap references are shown', async () => {
  const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
  const calls = [];
  const f = Object.create(Foundation.prototype);
  f.call = async (action, method, data) => { calls.push({ action, method, data }); return { ok: true }; };
  await f.orientationDismissAdditions(4, 'Chưa cần');
  assert.deepEqual(calls[0], { action: 'orientation-dismiss-additions', method: 'POST', data: { site_id: 4, note: 'Chưa cần' } });
  assert.match(src('src/main/preload.js'), /orientationDismissAdditions: \(siteId, note\) => call\('fnd:orientationDismissAdditions'/);
  const v = src('src/renderer/views/OrientationStep.jsx');
  assert.match(v, /data-act="dismiss-proposed"/);
  assert.match(v, /data-ms-gap-refs-rejected=/);
});

test('Master Strategy proposals: the panel is reachable on a confirmed strategy, not only while orientation is pending', () => {
  const v = src('src/renderer/views/MasterStrategyView.jsx');
  // Rendered outside the orientation-pending gate (OrientationStep is hidden once the strategy is confirmed).
  assert.match(v, /\{!showOrientation && fndStatus && \(\s*<StrategyAdditions/);
  const o = src('src/renderer/views/OrientationStep.jsx');
  assert.match(o, /export function StrategyAdditions\(/);
  assert.match(o, /status\.strategy_init\.state === 'confirmed'\)\) return null;/);
  assert.match(o, /data-ms="strategy-additions"/);
});

test('Prepare locks follow the selected website: stale or out-of-order lifecycle responses are ignored', () => {
  const a = src('src/renderer/App.jsx');
  assert.match(a, /const lifeStatus = lifeEntry\.siteId === lifeSiteId \? lifeEntry\.status : null;/);
  assert.match(a, /const seq = \+\+lifeSeq\.current;/);
  assert.match(a, /if \(seq === lifeSeq\.current\) setLifeEntry\(\{ siteId: lifeSiteId, status \}\);/);
  assert.doesNotMatch(a, /setLifeStatus\(/);
  assert.match(a, /const lifeLoading = !!\(session\.connected && lifeSiteId && lifeEntry\.siteId !== lifeSiteId\);/);
  const p = src('src/renderer/views/PrepareSettings.jsx');
  assert.match(p, /data-prepare-life-loading=\{activeStep\}/);
  assert.match(p, /activeStep === 'master-strategy' && siteId && !life\.loading && strategyOpen/);
  assert.match(p, /activeStep === 'foundation' && siteId && !life\.loading && foundationOpen/);
  assert.match(p, /siteId && !life\.loading && !strategyOpen/);
  // Site state is read for the selected website only; a response for another website is discarded.
  assert.match(p, /const st = siteStatus\.siteId === siteId \? siteStatus/);
});
