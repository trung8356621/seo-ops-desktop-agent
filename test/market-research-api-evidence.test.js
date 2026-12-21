'use strict';

// Desktop Quick Audit on the shared SEO-OPS API Capability & Evidence layer (api-evidence.api.v1), against the fake
// backend (test/fake-api-evidence.js) and the mock research agent: no real AI, no real SerpApi search.
// Covers: server readiness tags, cross-client evidence reuse, server quota refusal, freshness, Trends, one-time
// upload of local evidence, agent-assisted capability discovery, unknown/unavailable backend and no polling.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SeoDataService } = require('../src/main/seo-data/service');
const { MarketResearchService } = require('../src/main/market-research/service');
const { researchAgentFactory } = require('../src/main/market-research/agent');
const R = require('../src/main/market-research/review');
const T = require('../src/main/market-research/tools');
const { ApiEvidenceClient, tagState, classify } = require('../src/main/market-research/api-evidence');
const { createMarketResearchFake } = require('./fake-market-research');
const { createApiEvidenceFake } = require('./fake-api-evidence');
const { WebResearch } = require('../src/main/research-tools/web-research');
const { fakeFetch } = require('./fixtures/fake-web');

const MOCK_AGENT = path.join(__dirname, 'fixtures', 'mock-research-agent.js');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const withEnv = async (vars, fn) => { const old = {}; for (const [k, v] of Object.entries(vars)) { old[k] = process.env[k]; process.env[k] = v; } try { return await fn(); } finally { for (const k of Object.keys(vars)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } } };
const asCall = (handle) => async (action, method, data) => {
  const r = handle(action, method, JSON.parse(JSON.stringify(data || {})));
  if (r.status >= 200 && r.status < 300) return r.body;
  const e = (r.body && r.body.error) || {};
  throw Object.assign(new Error(e.message || `HTTP ${r.status}`), { kind: r.status === 403 ? 'permission_denied' : r.status === 409 ? 'conflict' : 'rejected', code: e.code || null, status: r.status, body: r.body });
};
const SERP_FINDINGS = ['search_intent/intent.serp-features', 'search_intent/intent.unknown'];
const TREND_FINDINGS = ['market_trends/trend.direction', 'seasonality/season.peaks'];

/** One SEO-OPS backend (market-research + api-evidence fakes) and a research session made by the mock agent. */
async function backend() {
  const fake = createMarketResearchFake({ gsc: true });
  const ae = createApiEvidenceFake({ mr: fake.state });
  fake.state.shared = ae;
  const mrCall = asCall((a, m, d) => fake.handle(a, m, d, [5, 7, 9]));
  const seoData = new SeoDataService({ rootDir: tmp('mae-sd-'), accountKey: () => 'p_x' });
  const mr0 = desktopService(mrCall, seoData, tmp('mae-runs-'));
  const started = await mr0.start(7, { providerId: 'mock-acp', notes: 'MOCK_SERP_GAP' });
  const ref = started.session.session_ref;
  const st = await mr0.wait(ref);
  assert.equal(st.status, 'submitted', JSON.stringify(st.error));
  return { fake, ae, mrCall, seoData, ref, root0: mr0.rootDir };
}
function desktopService(call, seoData, root) {
  return new MarketResearchService({
    call, seoData, rootDir: root, providerId: 'mock-acp',
    skillEco: { async overview() { return { skills: [] }; }, async toolsView() { return []; } },
    createAgent: researchAgentFactory({ baseDir: tmp('mae-agent-'), mockAgentPath: MOCK_AGENT }),
    model: async () => 'mock-research', webResearch: new WebResearch({ fetcher: fakeFetch }),
  });
}
/** A Desktop client of that backend: its own userData (rootDir), its own api-evidence client. */
function desktop(b, { root = null, shared = true } = {}) {
  const rootDir = root || tmp('mae-desk-');
  const mr = desktopService(b.mrCall, b.seoData, rootDir);
  const apiEvidence = shared ? new ApiEvidenceClient({ call: asCall((a, m, d) => b.ae.handle(a, m, d)) }) : null;
  const events = [];
  const review = new R.MarketResearchReview({ research: mr, seoData: b.seoData, rootDir, emit: (e) => events.push(e), apiEvidence });
  return { review, mr, apiEvidence, events, rootDir };
}
// These tests exercise reuse, quota and freshness across repeated runs: each repeat is an explicit Owner expansion
// (`expand`), since the lifecycle otherwise asks for a re-audit of the stored evidence first (test/evidence-review.test.js).
async function agentRun(review, ref, env = {}) {
  return withEnv({ MOCK_SERP_AGENT_QUERIES: '1', ...env }, async () => { const s = await review.serpAgentAudit(ref, { providerId: 'mock-acp', expand: true }); await review.waitSerpAudit(ref); return s; });
}

// ---- client -------------------------------------------------------------------------------------------------

test('client: cached GETs, shared in-flight request, backoff after unavailable/unknown, refresh forces a read', async () => {
  let n = 0;
  let mode = 'ok';
  const call = async (action) => {
    n++;
    await new Promise((r) => setTimeout(r, 5));
    if (mode === 'missing') throw Object.assign(new Error('No workflow'), { kind: 'capability_required', code: 'workflow_unavailable', status: 404 });
    if (mode === 'down') throw Object.assign(new Error('HTTP 503'), { kind: 'rejected', code: 'api_evidence_failed', status: 503 });
    return { api: 'api-evidence.api.v1', action };
  };
  let t = 1000;
  const c = new ApiEvidenceClient({ call, now: () => t, ttlMs: 60_000, backoffMs: 60_000, unavailableMs: 600_000 });
  assert.equal(c.status().state, 'untested');
  await Promise.all([c.capabilities(), c.capabilities(), c.capabilities()]);
  assert.equal(n, 1, 'identical in-flight GETs share one request');
  await c.capabilities();
  assert.equal(n, 1, 'cached');
  t += 61_000;
  await c.capabilities();
  assert.equal(n, 2, 'cache expires');
  assert.equal(c.status().state, 'available');
  mode = 'down';
  await assert.rejects(c.quota(), (e) => e.evidenceClass === 'unknown');
  assert.equal(c.status().state, 'unknown');
  await assert.rejects(c.quota(), (e) => e.cached === true);
  assert.equal(n, 3, 'no new request during the backoff (no polling)');
  mode = 'missing';
  await assert.rejects(c.quota('serpapi', { force: true }), (e) => e.evidenceClass === 'unavailable');
  assert.equal(c.status().state, 'unavailable');
  await assert.rejects(c.evidenceList({}), (e) => e.code === 'server_evidence_unavailable' && e.cached);
  assert.equal(n, 4);
  mode = 'ok';
  c.refresh();
  await c.capabilities();
  assert.equal(c.status().state, 'available', 'refresh clears the backoff');
  assert.equal(classify({ code: 'api_quota_exceeded', status: 429 }), 'quota');
  assert.equal(classify({ status: 429 }), 'unknown', 'a 429 without the quota code is a temporary failure');
});

test('tagState: no tags (older backend) = null, unreadable = unknown, best state across operations, derived ignored', () => {
  assert.equal(tagState({ capabilities: ['serp_snapshot'] }, 'serp_snapshot'), null);
  assert.equal(tagState({ capability_tags: [{ capability: '*', operation: '', state: 'unknown' }] }, 'trend_tool').state, 'unknown');
  const row = { capability_tags: [
    { capability: 'trend_tool', operation: 'google_trends:TIMESERIES', state: 'failed', last_error: 'plan' },
    { capability: 'trend_tool', operation: 'google_trends:RELATED_QUERIES', state: 'verified', verified_at: '2026-12-19T00:00:00Z' },
    { capability: 'keyword_ideas', operation: 'derived:serp_related', state: 'verified' },
  ] };
  const t = tagState(row, 'trend_tool');
  assert.equal(t.state, 'verified');
  assert.equal(t.last_error, 'plan');
  assert.equal(tagState(row, 'keyword_ideas'), null, 'derived operations need stored evidence, not the API');
});

test('readiness from server tags: verified/declared/failed/stale/unknown; Trends relative only; evidence unlocks', () => {
  const session = { gaps: [
    { kind: 'missing_evidence', id: 'search_intent/intent.serp-features', capability: 'serp_snapshot' },
    { kind: 'missing_evidence', id: 'market_trends/trend.direction', capability: 'trend_tool' },
  ] };
  const row = (tags) => ({ tools: [{ provider: 'serpapi', label: 'SerpApi', capabilities: ['serp_snapshot'], quick_audit: true, configured: true, active: true, connection_id: 41, status_label: 'Đang hoạt động', capability_tags: tags }] });
  const item = (tags, extra = {}) => { const items = T.readiness({ session, tools: row(tags), ...extra }); return (k) => items.find((i) => i.key === k); };
  const declared = [{ capability: 'serp_snapshot', operation: 'google', state: 'declared' }, { capability: 'trend_tool', operation: 'google_trends:TIMESERIES', state: 'declared' }];
  let get = item(declared);
  assert.equal(get('serp_snapshot').state, 'yellow');
  assert.equal(get('serp_snapshot').tool_verified, false);
  assert.equal(get('trend_tool').state, 'yellow', 'declared Trends = not verified on the plan');
  assert.match(get('trend_tool').detail, /không phải volume/);
  assert.equal(get('trend_tool').server_tag.state, 'declared');
  get = item([{ capability: 'serp_snapshot', operation: 'google', state: 'verified', verified_at: '2026-12-19T07:00:00Z' }, { capability: 'trend_tool', operation: 'google_trends:TIMESERIES', state: 'failed', last_error: 'Not in plan' }]);
  assert.equal(get('serp_snapshot').state, 'green');
  assert.equal(get('serp_snapshot').tool_verified, true);
  assert.match(get('serp_snapshot').detail, /SEO-OPS xác minh/);
  assert.match(get('serp_snapshot').detail, /chưa có bằng chứng SERP/, 'tool ready ≠ evidence');
  assert.equal(get('trend_tool').state, 'yellow');
  assert.match(get('trend_tool').detail, /Not in plan/);
  get = item([{ capability: 'serp_snapshot', operation: 'google', state: 'stale' }]);
  assert.equal(get('serp_snapshot').state, 'yellow');
  assert.match(get('serp_snapshot').detail, /đã cũ/);
  get = item([{ capability: '*', operation: '', state: 'unknown' }]);
  assert.equal(get('serp_snapshot').state, 'unknown', 'unreadable tags fail closed');
  // A server failure wins over this Desktop's older local success.
  get = item([{ capability: 'serp_snapshot', operation: 'google', state: 'failed', last_error: 'Invalid API key' }], { checks: { serpapi: { connection_id: 41, last_ok_at: new Date().toISOString() } } });
  assert.equal(get('serp_snapshot').state, 'yellow');
  assert.match(get('serp_snapshot').detail, /Invalid API key/);
  // Trends evidence unlocks only the trend finding and reads as relative interest.
  const trends = [{ ref: 'TRD-00000001', query: 'balo', retrieved_at: new Date().toISOString(), data_type: 'TIMESERIES' }];
  get = item(declared, { trends });
  assert.equal(get('trend_tool').state, 'green');
  assert.match(get('trend_tool').coverage.note, /tương đối 0–100/);
  const blocked = T.blockedFindings({ session, trends });
  assert.deepEqual([...blocked.keys()], ['search_intent/intent.serp-features']);
  // Older backend (no tags): behaviour unchanged.
  const old = T.readiness({ session, tools: { tools: [{ provider: 'serpapi', label: 'SerpApi', capabilities: ['serp_snapshot'], quick_audit: true, configured: true, active: true, connection_id: 41, status_label: 'x' }] } });
  assert.equal(old.find((i) => i.key === 'serp_snapshot').server_tag, null);
  assert.equal(old.find((i) => i.key === 'trend_tool').state, 'red');
});

test('freshness: stale evidence is not reused, still counted as a (dated) sample', () => {
  const now = Date.parse('2026-12-19T00:00:00Z');
  assert.equal(T.isFresh({ fresh_until: '2026-12-20T00:00:00Z' }, 'serp_snapshot', now), true);
  assert.equal(T.isFresh({ fresh_until: '2026-12-18T00:00:00Z' }, 'serp_snapshot', now), false);
  assert.equal(T.isFresh({ retrieved_at: '2026-12-15T00:00:00Z' }, 'serp_snapshot', now), true);
  assert.equal(T.isFresh({ retrieved_at: '2026-12-01T00:00:00Z' }, 'serp_snapshot', now), false);
  const cov = T.coverage('serp_snapshot', { serp: [{ ref: 'SERP-1', query: 'a', retrieved_at: '2026-12-01T00:00:00Z' }], now });
  assert.equal(cov.level, 'sample');
  assert.equal(cov.stale, 1);
  assert.match(cov.note, /quá hạn dùng lại/);
});

test('MCP + factory: trend_search maps to trends.search; discovery exposes web_fetch only', async () => {
  const { startResearchMcp, appToolsFor } = require('../src/main/research-tools/mcp-server');
  assert.deepEqual(appToolsFor('s', { web: false, serp: true, trends: true }), { 's/serp_search': 'serp.search', 's/trend_search': 'trends.search' });
  assert.deepEqual(appToolsFor('s', { web: true, fetchOnly: true }), { 's/web_fetch': 'web.fetch' });
  const mcp = await startResearchMcp({ serp: { search: async () => ({ source_ref: 'SERP-1' }) }, trends: { search: async (a) => ({ source_ref: 'TRD-1', got: a.data_type }) } });
  const docs = await startResearchMcp({ ledger: { search: async () => ({ source_ref: 'WEB-1' }), fetch: async () => ({ source_ref: 'WEB-2' }) }, webTools: ['web_fetch'] });
  try {
    const rpc = async (m, method, params) => (await (await fetch(m.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
    assert.deepEqual((await rpc(mcp, 'tools/list')).tools.map((t) => t.name), ['serp_search', 'trend_search']);
    assert.equal((await rpc(mcp, 'tools/call', { name: 'trend_search', arguments: { query: 'balo', reason: 'x', data_type: 'RELATED_QUERIES' } })).structuredContent.got, 'RELATED_QUERIES');
    assert.deepEqual((await rpc(docs, 'tools/list')).tools.map((t) => t.name), ['web_fetch']);
    assert.equal((await rpc(docs, 'tools/call', { name: 'web_search', arguments: { query: 'x' } })).isError, true, 'unlisted tool refused even with a ledger');
  } finally { await mcp.close(); await docs.close(); }
  let opts = null;
  const f = researchAgentFactory({ baseDir: tmp('mae-f-'), createAgent: (o) => { opts = o; return {}; } });
  const m = { name: 'seo-ops-research', entry: { type: 'http', name: 'seo-ops-research', url: 'http://127.0.0.1:1/mcp/x' } };
  f({ providerId: 'opencode', web: false, serp: true, trends: true, mcp: m });
  assert.deepEqual(opts.permissions.rules, [{ id: 'market-research-serp-quick-audit', effect: 'allow', operations: ['app'], resources: ['serp.search', 'trends.search'] }]);
  f({ providerId: 'opencode', web: true, fetchOnly: true, mcp: m });
  assert.deepEqual(opts.permissions.rules, [{ id: 'api-capability-discovery-docs', effect: 'allow', operations: ['app'], resources: ['web.fetch'] }]);
  assert.equal(opts.permissions.interactive, false);
});

// ---- agent Quick Audit on the shared layer ----------------------------------------------------------------------

test('shared evidence: server refs stored, Trends via trend_search, another Desktop reuses everything for free', async () => {
  const b = await backend();
  b.fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const A = desktop(b);
  const rd0 = await A.review.toolReadiness(7, b.ref);
  assert.equal(rd0.server_evidence.state, 'available');
  assert.equal(rd0.items.find((i) => i.key === 'trend_tool').state, 'yellow', 'declared Trends: offered, not verified');
  assert.deepEqual(rd0.quick_audit.agent.tools, ['serp_search', 'trend_search']);
  assert.deepEqual(rd0.quick_audit.agent.trend_findings.sort(), TREND_FINDINGS);
  assert.deepEqual(rd0.quick_audit.agent.server_budget, { daily_cap: 30, used_today: 0, remaining_today: 30 });
  const before = JSON.stringify((await A.review.sessionData(b.ref)).session.result);
  const started = await agentRun(A.review, b.ref, { MOCK_SERP_AGENT_QUERIES: '2' });
  assert.deepEqual(started.tools, ['serp_search', 'trend_search']);
  assert.deepEqual(started.findings.sort(), [...TREND_FINDINGS, ...SERP_FINDINGS].sort());
  const st = A.review.auditState(b.ref);
  const rec = st.serp_audits[0];
  assert.equal(rec.status, 'completed', JSON.stringify(rec.error));
  assert.deepEqual(rec.provider.tools, ['serp.search', 'trends.search']);
  assert.equal(rec.budget.used, 3, '2 SERP + 1 Trends = the shared budget of 3');
  assert.equal(b.fake.state.tools.searches, 3);
  assert.equal(rec.server.shared, true);
  const serverRefs = b.ae.state.evidence.map((e) => e.ref).sort();
  assert.deepEqual([...st.serp, ...st.trends].map((e) => e.ref).sort(), serverRefs, 'Desktop keeps the server refs');
  assert.ok(st.serp.every((e) => e.server_synced && /^SERP-[0-9a-f]{8}$/.test(e.ref)));
  assert.equal(st.trends.length, 1);
  assert.match(st.trends[0].ref, /^TRD-[0-9a-f]{8}$/);
  assert.equal(st.trends[0].unit, 'relative_interest_0_100');
  assert.ok(b.ae.state.evidence.every((e) => e.consumer_ref === b.ref), 'session recorded as consumer_ref');
  assert.deepEqual(rec.unlocked.sort(), [...TREND_FINDINGS, ...SERP_FINDINGS].sort());
  assert.equal(rec.trend_coverage.level, 'sample');
  const trendFinding = rec.result.findings.find((f) => f.finding === 'market_trends/trend.direction');
  assert.ok(trendFinding.observations[0].evidence_refs[0].startsWith('TRD-'));
  assert.equal(rec.result.applied, false);
  assert.equal(JSON.stringify((await A.review.sessionData(b.ref)).session.result), before, 'findings not rewritten');
  const tags = b.ae.toolTags('serpapi');
  assert.equal(tags.find((t) => t.operation === 'google').state, 'verified');
  assert.equal(tags.find((t) => t.operation === 'google_trends:TIMESERIES').state, 'verified');
  // Desktop B: its own userData, same Owner. It mirrors the session's evidence without a single search.
  const B = desktop(b);
  const rdB = await B.review.toolReadiness(7, b.ref);
  assert.equal(rdB.server_evidence.sync.added, 3);
  assert.deepEqual(Object.keys(rdB.blocked).filter((k) => [...SERP_FINDINGS, ...TREND_FINDINGS].includes(k)), [], 'unlocked on B by shared evidence');
  assert.equal(rdB.items.find((i) => i.key === 'serp_snapshot').state, 'green');
  assert.equal(rdB.items.find((i) => i.key === 'serp_snapshot').tool_verified, true, 'verified by the server tag, not by B');
  assert.equal(rdB.items.find((i) => i.key === 'trend_tool').state, 'green');
  await agentRun(B.review, b.ref, { MOCK_SERP_AGENT_QUERIES: '2' });
  const recB = B.review.auditState(b.ref).serp_audits[0];
  assert.equal(recB.status, 'completed', JSON.stringify(recB.error));
  assert.equal(recB.budget.used, 0);
  assert.equal(recB.budget.reused, 3);
  assert.ok(recB.calls.every((c) => c.result === 'reused' && c.where === 'server'));
  assert.equal(b.fake.state.tools.searches, 3, 'no new request on the second Desktop');
  assert.equal(b.fake.state.sessions.length, 1, 'no research run started');
});

test('server-side reuse: evidence stored by another consumer is returned by the server at 0 requests', async () => {
  const b = await backend();
  b.fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const A = desktop(b);
  await agentRun(A.review, b.ref, { MOCK_TREND_AGENT: '0' });
  assert.equal(b.fake.state.tools.searches, 1);
  for (const e of b.ae.state.evidence) e.consumer_ref = 'content-planning:other'; // not mirrored into the session
  const B = desktop(b);
  await agentRun(B.review, b.ref, { MOCK_TREND_AGENT: '0' });
  const rec = B.review.auditState(b.ref).serp_audits[0];
  // Trends turned off in this run: the trend findings still lack evidence → partial, not completed.
  assert.equal(rec.status, 'partial', JSON.stringify(rec.error));
  assert.ok(rec.still_missing.length > 0, 'the findings left without evidence are listed');
  assert.equal(rec.calls[0].result, 'reused');
  assert.equal(rec.calls[0].where, 'server');
  assert.equal(rec.budget.used, 0);
  assert.equal(b.fake.state.tools.searches, 1, 'the server reused it: no SerpApi request');
  assert.equal(B.review.auditState(b.ref).serp[0].ref, b.ae.state.evidence[0].ref);
});

test('server quota guard: api_quota_exceeded refuses, is never retried, keeps evidence and queue', async () => {
  const b = await backend();
  b.fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  b.ae.state.dailyCap = 3;
  const A = desktop(b);
  await A.review.queueObjection(b.ref, { finding: 'business_implications/implication.priority', objection: 'Ưu tiên này chưa tính kênh B2B.' });
  const started = await withEnv({ MOCK_SERP_AGENT_QUERIES: '3', MOCK_TREND_AGENT: '0' }, async () => {
    const s = await A.review.serpAgentAudit(b.ref, { providerId: 'mock-acp' });
    // Another Desktop of the Owner spends 2 of the 3 daily requests before this agent's first call.
    b.ae.state.ledger.push({ at: new Date().toISOString(), provider: 'serpapi', operation: 'google', requests: 2, outcome: 'used' });
    await A.review.waitSerpAudit(b.ref);
    return s;
  });
  assert.equal(started.budget.max_requests, 3);
  const rec = A.review.auditState(b.ref).serp_audits[0];
  // Trends turned off in this run: the trend findings still lack evidence → partial, not completed.
  assert.equal(rec.status, 'partial', JSON.stringify(rec.error));
  assert.ok(rec.still_missing.length > 0, 'the findings left without evidence are listed');
  assert.deepEqual(rec.calls.map((c) => c.result), ['searched', 'refused_quota', 'refused_quota']);
  assert.match(rec.quota_stop, /Vượt giới hạn 3 lượt\/ngày/);
  assert.equal(b.ae.state.ledger.filter((l) => l.outcome === 'refused').length, 1, 'one refusal on the server, then no retry');
  assert.equal(b.fake.state.tools.searches, 1);
  assert.equal(A.review.auditState(b.ref).serp.length, 1, 'evidence kept');
  assert.equal(A.review.auditState(b.ref).queue.length, 1, 'queue kept');
  // Daily cap used up: the next run is refused before starting the agent when nothing is stored... but evidence exists,
  // so it may run on reuse only (budget 0).
  const s2 = await agentRun(A.review, b.ref, { MOCK_TREND_AGENT: '0' });
  assert.equal(s2.budget.max_requests, 0);
  const rec2 = A.review.auditState(b.ref).serp_audits[0];
  assert.equal(rec2.budget.used, 0);
  assert.equal(rec2.calls[0].result, 'reused');
  // Manual Quick Audit: the refusal is labelled, not a connection failure.
  await assert.rejects(A.review.quickAudit(b.ref, { queries: ['một truy vấn mới'] }), (e) => e.kind === 'quota_exceeded' && /Chưa xác định \/ vượt giới hạn/.test(e.message));
  assert.equal(A.review.auditState(b.ref).quick_audits[0].status, 'refused');
  const checks = A.review.toolChecks().checks.serpapi || {};
  assert.ok(!checks.last || checks.last.ok !== false || !/giới hạn/.test(checks.last.error || ''), 'quota refusal is not recorded as a connection failure');
});

test('freshness on reuse: stale stored evidence is fetched again, fresh evidence is reused', async () => {
  const b = await backend();
  b.fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const A = desktop(b);
  await agentRun(A.review, b.ref, { MOCK_TREND_AGENT: '0' });
  assert.equal(b.fake.state.tools.searches, 1);
  // Age the evidence on both sides past its reuse window.
  const old = new Date(Date.now() - 10 * 86400000).toISOString();
  for (const e of b.ae.state.evidence) e.fresh_until = old;
  const s = A.review.auditState(b.ref);
  for (const e of s.serp) e.fresh_until = old;
  A.review.saveAudit(b.ref, s);
  await agentRun(A.review, b.ref, { MOCK_TREND_AGENT: '0' });
  const rec = A.review.auditState(b.ref).serp_audits[0];
  assert.equal(rec.calls[0].result, 'searched', 'stale → new request');
  assert.equal(b.fake.state.tools.searches, 2);
  const rd = await A.review.toolReadiness(7, b.ref);
  assert.equal(rd.sufficiency['search_intent/intent.unknown'].stale, 1, 'the old one stays citable, marked stale');
});

test('one-time upload of local evidence; older backend (unavailable) and unreadable backend (unknown) fall back safely', async () => {
  const b = await backend();
  b.fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  // Older backend: no api-evidence workflow, Quick Audit computes local refs.
  b.ae.state.enabled = false;
  b.fake.state.shared = null;
  const A = desktop(b);
  const rd0 = await A.review.toolReadiness(7, b.ref);
  assert.equal(rd0.server_evidence.state, 'unavailable');
  assert.equal(rd0.server_evidence.sync.state, 'unavailable');
  assert.deepEqual(rd0.quick_audit.agent.tools, ['serp_search'], 'no Trends without the shared layer');
  await agentRun(A.review, b.ref);
  const local = A.review.auditState(b.ref).serp;
  assert.equal(local.length, 1);
  assert.equal(local[0].ref, R.serpRef(local[0]), 'local formula on an older backend');
  assert.ok(!local[0].server_synced);
  const callsUnavailable = b.ae.state.calls.length;
  await A.review.toolReadiness(7, b.ref);
  assert.equal(b.ae.state.calls.length, callsUnavailable, 'no polling of a missing workflow');
  // Backend upgraded: the local evidence is uploaded once (dry run first), then never again.
  b.ae.state.enabled = true;
  b.fake.state.shared = b.ae;
  const rd1 = await A.review.toolReadiness(7, b.ref, { refresh: true });
  assert.equal(rd1.server_evidence.sync.uploaded, 1);
  assert.equal(b.ae.state.evidence[0].ref, local[0].ref);
  assert.equal(b.ae.state.evidence[0].origin, 'recovered');
  assert.equal(A.review.auditState(b.ref).serp[0].server_synced, true);
  const recovers = () => b.ae.state.calls.filter((c) => c.action === 'recover').length;
  const r0 = recovers();
  await A.review.toolReadiness(7, b.ref, { refresh: true });
  assert.equal(recovers(), r0, 'uploaded once');
  // Unreadable backend: unknown, never "absent"; queue and audits untouched.
  await A.review.queueObjection(b.ref, { finding: 'business_implications/implication.priority', objection: 'Phản biện giữ nguyên.' });
  b.ae.state.down = true;
  const rd2 = await A.review.toolReadiness(7, b.ref, { refresh: true });
  assert.equal(rd2.server_evidence.sync.state, 'unknown');
  assert.equal(rd2.items.find((i) => i.key === 'serp_snapshot').state, 'green', 'evidence on hand stays usable');
  assert.equal(rd2.items.find((i) => i.key === 'trend_tool').state, 'unknown', 'unreadable capability → unknown, not missing');
  assert.equal(A.review.auditState(b.ref).queue.length, 1);
  const n = b.ae.state.calls.length;
  await A.review.toolReadiness(7, b.ref);
  assert.equal(b.ae.state.calls.length, n, 'backoff: no new request right after a failure');
});

test('agent-assisted discovery: due only, documentation only, one post, never verified', async () => {
  const b = await backend();
  b.fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const A = desktop(b);
  const rd = await A.review.toolReadiness(7, b.ref);
  assert.deepEqual(rd.server_evidence.discovery, [{ connection_ref: 'serp:41', provider: 'serpapi', due: true, reason: 'never_run', last_run_at: null }]);
  await assert.rejects(A.review.capabilityDiscovery('serp:41', {}), (e) => e.kind === 'provider_required');
  const searchesBefore = b.fake.state.tools.searches;
  const out = await withEnv({ MOCK_DISCOVERY_TRY_SEARCH: '1' }, () => A.review.capabilityDiscovery('serp:41', { providerId: 'mock-acp' }));
  assert.equal(out.ran, true);
  assert.equal(out.requests_used, 0);
  assert.deepEqual(out.docs_read, ['https://serpapi.com/google-trends-api']);
  assert.equal(out.accepted.length, 1);
  assert.equal(out.local_rejected.length, 1, 'derived: proposal dropped before the post');
  assert.equal(out.local_rejected[0].code, 'invalid_operation');
  assert.equal(b.ae.state.proposals.length, 1, 'posted once');
  assert.match(b.ae.state.proposals[0].body.summary, /web_search không có/, 'web search not available to discovery');
  assert.equal(b.ae.toolTags('serpapi').find((t) => t.operation === 'google_trends:GEO_MAP').state, 'discovered', 'never verified by discovery');
  assert.equal(b.fake.state.tools.searches, searchesBefore, 'no API quota');
  const again = await A.review.capabilityDiscovery('serp:41', { providerId: 'mock-acp' });
  assert.equal(again.ran, false, 'not due any more');
  assert.equal(b.ae.state.proposals.length, 1);
  const v = R.validateDiscovery({ proposals: [{ capability: 'trend_tool', operation: 'https://evil.example/x', reason: 'x' }, { capability: 'nope', operation: 'google', reason: 'x' }, { capability: 'serp_snapshot', operation: 'google', reason: '' }, { capability: 'trend_tool', operation: 'google_trends:GEO_MAP', reason: 'ok', doc_url: 'http://x' }] }, { taxonomy: { trend_tool: {}, serp_snapshot: {} } });
  assert.deepEqual(v.rejected.map((r) => r.code), ['invalid_operation', 'unknown_capability', 'reason_required', 'doc_url_not_https']);
});

test('re-audit cites Trends evidence as relative interest; queue and history preserved', async () => {
  const b = await backend();
  b.fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const A = desktop(b);
  await agentRun(A.review, b.ref);
  const s = A.review.auditState(b.ref);
  const src = R.trendSource(s.trends[0]);
  assert.equal(src.source_type, 'trends_api');
  assert.match(src.excerpt, /TƯƠNG ĐỐI 0–100/);
  assert.match(src.excerpt, /cao nhất Jul 2026: 100/);
  const data = await A.review.sessionData(b.ref);
  assert.equal(A.review.blockedOf(data.session, s).has('market_trends/trend.direction'), false);
  await A.review.queueObjection(b.ref, { finding: 'market_trends/trend.direction', objection: 'Xu hướng không giảm như kết luận.' });
  assert.equal(A.review.auditState(b.ref).queue.length, 1);
  assert.equal(A.review.auditState(b.ref).serp_audits.length, 1, 'audit history kept');
  const x = A.review.exportExtras(b.ref);
  assert.equal(JSON.parse(x.content).trend_evidence.length, 1);
});
