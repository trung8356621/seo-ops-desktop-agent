'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PrepareWorkspace, mapLimit } = require('../src/main/prepare-workspace');
const { MarketResearchService, compactSiteGsc } = require('../src/main/market-research/service');

const { pathToFileURL } = require('node:url');
const model = () => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'views', 'prepare', 'workspaceModel.mjs')).href);
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

// Same readiness rules as src/renderer/lifecycle.js (deriveLifecycle), reduced to what the model reads.
function derive(status) {
  if (!status || status.state === 'unavailable') return { phase: 'unknown', access: {} };
  const ii = status.industry_init || {};
  const si = status.strategy_init || {};
  const industryReady = !!(ii.step0_ready || ii.can_start_strategy || (ii.ready && ii.catalog_ready));
  const strategyReady = !!(si.state === 'confirmed' || si.can_start_keyword_audit);
  const growthReady = status.gate === false || !!status.unlocked;
  const canStartStrategy = !!(si.can_start_orientations ?? ii.can_start_strategy);
  return { phase: growthReady ? 'growth' : strategyReady ? 'foundation' : industryReady ? 'strategy' : 'industry', industryReady, strategyReady, growthReady, foundationUnlocked: strategyReady,
    access: { 'master-strategy': canStartStrategy || strategyReady || growthReady } };
}

const crit = [1, 2, 3, 4, 5].map((i) => ({ id: `c${i}`, direction: `Tiêu chí ${i}`, weight: 20 }));
function fakes({ failStatus = [], slow = 0 } = {}) {
  let inFlight = 0; let peak = 0;
  const calls = [];
  const industry = {
    overview: async () => ({
      industries: [
        { key: 'bags', name: 'Balo', sites: [{ site_id: 1, domain: 'a.vn' }, { site_id: 2, domain: 'b.vn' }, { site_id: 9, domain: 'hidden.vn' }] },
        { key: 'gifts', name: 'Quà tặng', sites: [{ site_id: 3, domain: 'c.vn' }] },
      ],
      unbound_sites: [{ site_id: 4, domain: 'd.vn' }],
      bound_missing_core_sites: [{ site_id: 5, domain: 'e.vn', industry_context_key: 'old' }],
      bound_unconfirmed_sites: [],
    }),
    summary: async (key) => {
      calls.push(`summary:${key}`);
      if (key === 'bags') {
        return { available: true, key, name: 'Balo', branches: { core: { active_id: 1, updated_at: '2026-12-01', stale: false } }, skill_catalog: { status: 'semantic_active', node_count: 4, topic_count: 20, idea_count: 80, nodes: [{ id: 'huge', topics: new Array(50).fill({}) }] },
          sites: [{ site_id: 1, domain: 'a.vn', direction: 'Xưởng balo B2B', criteria: crit }, { site_id: 2, domain: 'b.vn', direction_draft: 'Nháp', criteria: null }] };
      }
      return { available: true, key, name: 'Quà tặng', sites: [{ site_id: 3, domain: 'c.vn', direction: 'Quà tặng', criteria: crit }] };
    },
  };
  const statusOf = {
    1: { gate: false, unlocked: true, industry_init: { step0_ready: true }, strategy_init: { state: 'confirmed', confirmed_version: 3 }, coverage: { inventory_total: 400, evaluated: 400, by_state: { applied: 380 } } },
    2: { gate: true, industry_init: { step0_ready: true }, strategy_init: { state: 'confirmed', confirmed_version: 1 }, coverage: { inventory_total: 100, evaluated: 20 } },
    3: { gate: true, industry_init: { step0_ready: true }, strategy_init: { state: 'draft', can_start_orientations: true }, coverage: {} },
    4: { gate: true, industry_init: {}, strategy_init: {}, coverage: {} },
    5: { gate: true, industry_init: {}, strategy_init: {}, coverage: {} },
  };
  const foundation = {
    status: async (id) => {
      inFlight += 1; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, slow));
      inFlight -= 1;
      calls.push(`status:${id}`);
      if (failStatus.includes(id)) throw Object.assign(new Error('upstream timeout'), { kind: 'timeout' });
      return statusOf[id];
    },
  };
  const marketResearch = {
    clusters: async () => ({ gate_mode: 'advisory', clusters: [
      { industry_context_key: 'bags', name: 'Balo', sites: [{ site_id: 1 }, { site_id: 2 }], open_session: { session_ref: 'mr_x', status: 'review', trigger: 'start' }, current_snapshot: null },
      { industry_context_key: 'gifts', name: 'Quà tặng', sites: [{ site_id: 3 }], open_session: null, current_snapshot: { snapshot_ref: 'mrs_1', version: 2 } },
    ], unbound_sites: [{ site_id: 4 }] }),
  };
  return { industry, foundation, marketResearch, calls, peak: () => peak };
}

const SITES = [1, 2, 3, 4, 5].map((id) => ({ id, label: `${'abcde'[id - 1]}.vn` }));

test('workspace aggregates every accessible website by cluster with bounded per-site reads', async () => {
  const f = fakes({ slow: 5 });
  const ws = new PrepareWorkspace({ industry: () => f.industry, foundation: () => f.foundation, marketResearch: f.marketResearch, concurrency: 2 });
  const raw = await ws.workspace({ sites: SITES });
  assert.equal(raw.sites.length, 5);
  assert.ok(f.peak() <= 2, 'per-site reads respect the concurrency limit');
  assert.deepEqual(f.calls.filter((c) => c.startsWith('summary')).sort(), ['summary:bags', 'summary:gifts'], 'one summary per cluster');
  assert.equal(raw.sites.find((s) => s.site_id === 4).binding, 'unbound');
  assert.equal(raw.sites.find((s) => s.site_id === 5).binding, 'bound_missing_core');
  assert.equal(raw.sites.find((s) => s.site_id === 1).direction.direction, 'Xưởng balo B2B');
  assert.equal(raw.sites.find((s) => s.site_id === 1).status.strategy_init.confirmed_version, 3);
  assert.equal(raw.sites.find((s) => s.site_id === 1).status.applied, 380);
  assert.ok(!JSON.stringify(raw.industries).includes('"nodes"'), 'catalog bodies are not passed through');
  assert.equal(raw.research.clusters[0].open_session.status, 'review');
});

test('a failed read stays unavailable for that cell only (never a lock or a PASS)', async () => {
  const f = fakes({ failStatus: [2] });
  const raw = await new PrepareWorkspace({ industry: f.industry, foundation: f.foundation, marketResearch: f.marketResearch }).workspace({ sites: SITES });
  const { buildWorkspace } = await model();
  const ws = buildWorkspace(raw, derive);
  const b = ws.rows.find((r) => r.site_id === 2);
  assert.equal(b.cells['master-strategy'].state, 'unavailable');
  assert.equal(b.cells.foundation.state, 'unavailable');
  assert.equal(b.cells['website-strategy'].state, 'pending', 'direction still read from the cluster summary');
  assert.equal(ws.owner.unavailable, 1);

  const broken = await new PrepareWorkspace({ industry: { overview: async () => { throw new Error('down'); } }, foundation: f.foundation, marketResearch: f.marketResearch }).workspace({ sites: SITES });
  assert.equal(broken.errors.industry.message, 'down');
  assert.equal(broken.sites.length, 5, 'websites are still listed');
});

test('model: clusters, matrix states, owner totals, unassigned websites and next action', async () => {
  const f = fakes();
  const raw = await new PrepareWorkspace({ industry: f.industry, foundation: f.foundation, marketResearch: f.marketResearch }).workspace({ sites: SITES });
  const { buildWorkspace, nextAction, STEP_IDS } = await model();
  const ws = buildWorkspace(raw, derive);
  assert.deepEqual(ws.clusters.map((c) => [c.key, c.sites.map((r) => r.domain)]), [['bags', ['a.vn', 'b.vn']], ['gifts', ['c.vn']]]);
  assert.deepEqual(ws.clusters[0].hiddenSiteIds, [9], 'cluster websites outside the connection scope are counted, not shown');
  assert.deepEqual(ws.unassigned.map((r) => r.domain), ['d.vn', 'e.vn']);
  const a = ws.rows.find((r) => r.site_id === 1);
  assert.deepEqual(STEP_IDS.map((id) => a.cells[id].state), ['pass', 'review', 'pass', 'pass', 'pass']);
  assert.equal(a.ready, true);
  const b = ws.rows.find((r) => r.site_id === 2);
  assert.equal(b.cells['website-strategy'].state, 'pending');
  assert.equal(b.cells['master-strategy'].state, 'needs_update', 'confirmed Strategy without a confirmed Direction needs an update (same rule as the gate)');
  assert.equal(b.cells.foundation.state, 'pending');
  const c = ws.rows.find((r) => r.site_id === 3);
  assert.equal(c.cells['market-research'].state, 'pass');
  assert.equal(c.cells.foundation.state, 'blocked');
  assert.equal(ws.rows.find((r) => r.site_id === 4).cells['market-research'].state, 'unassigned');
  assert.equal(ws.owner.readySites, 1);
  assert.equal(ws.owner.researchApproved, 1);
  assert.equal(ws.owner.researchReview, 1);
  assert.equal(ws.owner.keywordsApplied, 380);
  assert.equal(ws.clusters[0].perStep['website-strategy'].pass, 1);
  const next = nextAction(ws);
  assert.equal(next.kind, 'review-research');
  assert.equal(next.siteId, 1);
});

test('model: finding scope from site_ids, per-site findings and comparable GSC rows', async () => {
  const { findingScope, classifyFindings, scopeCounts, findingsForSite, sourcesForSite, compareSites } = await model();
  const cluster = [1, 2, 3];
  assert.equal(findingScope({ site_ids: [] }, cluster), 'shared');
  assert.equal(findingScope({ site_ids: [3, 1, 2] }, cluster), 'cluster');
  assert.equal(findingScope({ site_ids: [1, 2] }, cluster), 'multi');
  assert.equal(findingScope({ site_ids: [2] }, cluster), 'site');
  const result = { sections: { market_demand: { findings: [{ key: 'm', site_ids: [] }, { key: 'all', site_ids: [1, 2, 3] }] }, opportunities: { findings: [{ key: 'one', site_ids: [2] }, { key: 'two', site_ids: [1, 2] }] } } };
  const items = classifyFindings(result, cluster);
  assert.deepEqual(scopeCounts(items), { shared: 1, cluster: 1, multi: 1, site: 1 });
  assert.deepEqual(findingsForSite(items, 2).map((x) => x.finding.key), ['all', 'one', 'two']);
  assert.deepEqual(findingsForSite(items, 3).map((x) => x.finding.key), ['all']);
  const sources = [{ ref: 'SYS-GSC-2', source_type: 'gsc', title: 'GSC Website Performance b.vn' }, { ref: 'WEB-1', source_type: 'web', title: 'b.vn competitor' }, { ref: 'SYS-GSC-1', source_type: 'gsc', title: 'GSC a.vn' }];
  assert.deepEqual(sourcesForSite(sources, 'b.vn').map((s) => s.ref), ['SYS-GSC-2']);
  const cmp = compareSites({ sites: [
    { site_id: 1, domain: 'a.vn', available: true, total_12m: { clicks: 900, impressions: 9000, ctr: 0.1, position: 10 }, last_28: { change: { clicks_pct: -10 } } },
    { site_id: 2, domain: 'b.vn', available: true, total_12m: { clicks: 100, impressions: 1000, ctr: 0.1, position: 20 } },
    { site_id: 3, domain: 'c.vn', available: false },
  ] });
  assert.equal(cmp.totalClicks, 1000);
  assert.deepEqual(cmp.rows.map((r) => [r.domain, r.clickShare]), [['a.vn', 0.9], ['b.vn', 0.1]]);
  assert.equal(cmp.rows[0].change28, -10);
  assert.deepEqual(cmp.unavailable, ['c.vn']);
});

test('siteMetrics: compact per-site GSC from the research input, read once per session', async () => {
  const input = { input_hash: 'h1', input: { gsc_window: { start: '2025-12-17', end: '2026-12-16', days: 365 }, sites: [
    { site_id: 5, domain: 'mayhopphat.com', website_direction: { big: 'x'.repeat(1000) }, gsc: { available: true,
      performance: { days_with_data: 364, first_date: '2025-12-17', last_date: '2026-12-15', total_12m: { clicks: 50889, impressions: 2823458, ctr: 0.018, position: 15.4, days: 364 },
        windows: { last_28: { current: { clicks: 949 }, previous: { clicks: 1866 }, change: { clicks_pct: -49.1 } } }, monthly: [{ month: '2026-01', clicks: 3231, impressions: 323508 }] },
      queries: { available: true, window_days: 90, distinct_queries: 11676, lists: { top_impressions: new Array(9).fill(0).map((_, i) => ({ query: `q${i}`, clicks: i, impressions: 100 - i, position: 5 })) } },
      limitations: ['Chỉ có tối đa 12 tháng'], captured_at: '2026-12-18T18:30:07+00:00' } },
  ] } };
  let reads = 0;
  const svc = Object.create(MarketResearchService.prototype);
  svc.call = async (action) => { assert.equal(action, 'export-preview'); reads += 1; return { files: [{ name: '00-input.json', content: JSON.stringify(input) }, { name: '02-report.md', content: '# r' }] }; };
  const m = await svc.siteMetrics({ sessionRef: 'mr_x' });
  await svc.siteMetrics({ sessionRef: 'mr_x' });
  assert.equal(reads, 1, 'immutable input is read once');
  assert.equal(m.sites[0].domain, 'mayhopphat.com');
  assert.equal(m.sites[0].total_12m.clicks, 50889);
  assert.equal(m.sites[0].last_28.change.clicks_pct, -49.1);
  assert.equal(m.sites[0].queries.top.length, 5);
  assert.ok(!JSON.stringify(m).includes('website_direction'), 'only GSC metrics leave the input');
  svc.call = async () => ({ files: [] });
  assert.equal((await svc.siteMetrics({ sessionRef: 'mr_empty' })).available, false);
  assert.equal(compactSiteGsc({ site_id: 2, gsc: { available: false } }).available, false);
});

test('mapLimit keeps order', async () => {
  assert.deepEqual(await mapLimit([3, 1, 2], 2, async (x) => { await new Promise((r) => setTimeout(r, x)); return x * 10; }), [30, 10, 20]);
});

test('Prepare overview is the Owner workspace, independent of the website selector; steps keep their own views', () => {
  // Redesign V2: the cluster workspace is read once for all websites, source by source (keys never depend on the selected site).
  const shell = read('src/renderer/views/prepare/v2/PrepareShell.jsx');
  assert.match(shell, /useResource\('ws:industry', \(\) => unwrap\(api\.industry\.overview\(\)\)\)/);
  assert.match(shell, /useResource\('ws:research', \(\) => unwrap\(api\.marketResearch\.clusters\(\)\)\)/);
  assert.doesNotMatch(shell, /api\.prepare\.workspace/, 'no single read every module waits for');
  assert.match(shell, /deriveLifecycle/);
  const ov = read('src/renderer/views/prepare/v2/Overview.jsx');
  assert.doesNotMatch(ov, /api\.marketResearch\.(approve|start|cancel|reject)|api\.industry\.(confirm|save)/, 'read only: actions open the modules');
  const app = read('src/renderer/App.jsx');
  assert.match(app, /sites=\{resources\} onSelectSite=\{setSiteId\}/);
  const mr = read('src/renderer/views/MarketResearchView.jsx');
  assert.match(mr, /<ReviewViews /);
  assert.doesNotMatch(mr, /chỉ cho site \{/, 'findings show domains, not numeric site ids');
});
