'use strict';

// Prepare Step 1.5 — Market Research runner on Native Agent Core with the Desktop mock research agent
// (provider mock-acp; no real AI) and the fake market-research backend. Covers discovery, dataset import through
// the existing SEO data import, the capability probe, claim, research, host pre-check, repair, submit, review,
// approval, refresh, history, compare and export, plus the contract pre-check rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SeoDataService } = require('../src/main/seo-data/service');
const { MarketResearchService, packets, researchPrompt } = require('../src/main/market-research/service');
const { researchAgentFactory } = require('../src/main/market-research/agent');
const C = require('../src/main/market-research/contract');
const GT = require('../src/main/market-research/gsc-terms');
const { createMarketResearchFake } = require('./fake-market-research');
const { WebResearch } = require('../src/main/research-tools/web-research');
const { fakeFetch } = require('./fixtures/fake-web');

const FX = path.join(__dirname, 'fixtures', 'seo-import');
const MOCK_AGENT = path.join(__dirname, 'fixtures', 'mock-research-agent.js');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function importFixture(seoData, name, siteId = 7) {
  const a = seoData.analyzePath(path.join(FX, name));
  const s = a.suggested;
  return seoData.commit(a.token, { vendor: s.vendor, datasetType: s.dataset_type, mapping: s.mapping, siteId, domain: s.domain || `site${siteId}.test`, collectedAt: s.collected_at || '2026-12-10' });
}

const REAL_SKILL = { id: 'seo-plan', name: 'SEO Plan', description: 'Strategic SEO planning: market, competitors, content strategy', category: 'strategy', version: '1', source: { repository: 'AgriciDaniel/claude-seo', license: 'MIT' }, origin: { kind: 'repository', label: 'Kỹ năng thật' }, lifecycle: 'approved', active: true };
const FIXTURE_SKILL = { id: 'demo-market', name: 'Demo market', description: 'market research demo', version: '1', source: { repository: null }, origin: { kind: 'fixture', label: 'Mẫu tổng hợp (mock)' }, lifecycle: 'approved', active: true };

function setup({ service = {}, gsc = true, sites = null, gscFails = [], onGsc = null, datasets = ['semrush_keyword-magic_balo_2026-12-05.csv', 'generic_competitors.csv', 'ahrefs_site7.test-organic-keywords_2026-12-10.csv'] } = {}) {
  const seoData = new SeoDataService({ rootDir: tmp('mr-sd-'), accountKey: () => 'p_x' });
  for (const f of datasets) importFixture(seoData, f);
  const fake = createMarketResearchFake({ gsc, sites });
  const scope = sites ? sites.map((x) => x.site_id) : [5, 7, 9];
  const knowledgeCalls = [];
  const skillEco = {
    async overview() { return { skills: [FIXTURE_SKILL, REAL_SKILL] }; },
    async toolsView() { return [{ id: 'ahrefs', name: 'Ahrefs API', mode: 'live', status: 'not_connected', provides: [{ capability: 'keyword.volume', data_mode: 'live' }] }]; },
    async knowledgeContext(id, opts) { knowledgeCalls.push({ id, opts }); return { context: '### Phương pháp lập kế hoạch SEO\nXác định nhu cầu, đối thủ, khoảng trống nội dung.', hash: 'khash-1', budget: { used: 42 }, selected: [{ section_id: 'method', title: 'Phương pháp', tokens: 42 }], omitted: [] }; },
  };
  const calls = [];
  const call = async (action, method, data) => {
    calls.push({ action, method, data });
    if (action === 'gsc-queries' && onGsc) await onGsc(data);
    if (action === 'gsc-queries' && gscFails.includes(data.site_id)) throw Object.assign(new Error('SEO-OPS HTTP 503'), { kind: 'offline' });
    const r = fake.handle(action, method, JSON.parse(JSON.stringify(data || {})), scope);
    if (r.status >= 200 && r.status < 300) return r.body;
    const e = r.body.error || {};
    throw Object.assign(new Error(e.message || `HTTP ${r.status}`), { kind: 'rejected', code: e.code, status: r.status, body: r.body });
  };
  const events = [];
  const mr = new MarketResearchService({
    call, skillEco, seoData, rootDir: tmp('mr-runs-'), emit: (e) => events.push(e), providerId: 'mock-acp',
    createAgent: researchAgentFactory({ baseDir: tmp('mr-agent-'), mockAgentPath: MOCK_AGENT }),
    model: async () => 'mock-research',
    webResearch: new WebResearch({ fetcher: fakeFetch }),
    ...service,
  });
  return { mr, fake, seoData, calls, events, knowledgeCalls };
}

test('discovery: real skill only, honest capability states, eligible datasets (dynamic, no hardcoded tools)', async () => {
  const { mr } = setup();
  const d = await mr.discover(7, { siteIds: [5, 7] });
  assert.equal(d.skills.selected.id, 'seo-plan');
  assert.ok(d.skills.excluded.some((s) => s.id === 'demo-market' && /mock/.test(s.reason)), 'fixture skill excluded (MR-S2)');
  const cap = Object.fromEntries(d.capabilities.map((c) => [c.key, c]));
  assert.equal(cap.web_search.status, 'needs_probe');
  assert.equal(cap.keyword_volume_tool.status, 'unavailable', 'imported file is not a live tool');
  assert.equal(cap.keyword_volume_tool.fallback, 'imported_research');
  assert.equal(cap.imported_research.status, 'available');
  assert.equal(cap.trend_tool.status, 'unavailable');
  assert.equal(cap.gsc.status, 'server');
  assert.equal(d.capabilities.length, C.CAPABILITY_KEYS.length);
  assert.ok(d.datasets.length >= 3 && d.datasets.every((x) => x.eligible));
  assert.equal(d.provider.id, 'mock-acp');
});

test('one click: import → probe → claim → research with skill → pre-check → submit (mock provider)', async () => {
  const { mr, fake, calls, events, knowledgeCalls } = setup();
  const started = await mr.start(7, { providerId: 'mock-acp' });
  const ref = started.session.session_ref;
  assert.match(started.run_id, /^mrr_[a-f0-9]{16}$/);
  const state = await mr.wait(ref);
  assert.equal(state.status, 'submitted', JSON.stringify(state.error));
  const rec = mr.runs(ref)[0];
  // datasets through the backend import (existing SEO data import, no re-parse)
  assert.equal(rec.imports.filter((i) => /^IMP-/.test(i.source_ref)).length, 3);
  // probe: Desktop's own web tools verified by a real search + page read, without an AI turn
  const probe = Object.fromEntries(rec.probe.map((p) => [p.capability, p]));
  assert.equal(probe.web_search.status, 'verified');
  assert.equal(probe.web_search.tool_id, 'desktop.web-search');
  assert.equal(probe.web_fetch.status, 'verified');
  assert.equal(probe.keyword_volume_tool.status, 'unavailable');
  // the agent used Desktop's MCP tools: Core mapped them to app capabilities, the one rule allowed them
  assert.deepEqual(rec.tool_calls.map((c) => c.name), ['seo-ops-research_web_search', 'seo-ops-research_web_fetch'], JSON.stringify(rec.tool_calls));
  assert.ok(rec.tool_calls.every((c) => c.operation === 'app' && c.allowed && c.status === 'completed'), JSON.stringify(rec.tool_calls));
  assert.ok(rec.permissions.length >= 2 && rec.permissions.every((p) => p.operation === 'app' && p.decision === 'allow'));
  assert.deepEqual(rec.web_calls.map((c) => `${c.tool}:${c.ok}`), ['web_search:true', 'web_fetch:true']);
  assert.equal(rec.web.searches, 1);
  assert.equal(rec.web.fetches, 1);
  assert.ok(rec.web.records.find((r) => r.kind === 'search').own_site === false);
  // claim carried the probe; backend verified web_search
  const claim = calls.find((c) => c.action === 'claim');
  assert.ok(claim.data.capability_probe.some((p) => p.capability === 'web_search' && p.status === 'verified' && p.evidence));
  assert.ok(!JSON.stringify(rec).includes(fake.state.sessions[0].lease || 'never'), 'lease token not persisted');
  // skill knowledge + run ids + budgets + outcomes
  assert.equal(knowledgeCalls[0].id, 'seo-plan');
  assert.equal(rec.knowledge.hash, 'khash-1');
  assert.match(rec.external_run_ids[0], new RegExp(`^mr:${ref}:mrr_`));
  assert.deepEqual(rec.outcomes.map((o) => o.status), ['completed']);
  assert.deepEqual(rec.turns.map((t) => t.kind), ['research'], 'no AI probe turn');
  assert.ok(rec.budget && rec.budget.turns >= 1);
  assert.equal(rec.provider.profile, 'restricted');
  // gsc-queries with the strongest imported keywords
  assert.ok(rec.gsc.some((g) => g.rows > 0));
  // host pre-check: valid and every statement number traced to the evidence
  assert.equal(rec.precheck.ok, true);
  assert.equal(rec.precheck.trace.untraced, 0, JSON.stringify(rec.precheck.trace.flagged));
  // backend result: review with the scalar agent block (skill + run id)
  const s = await mr.session(ref);
  assert.equal(s.session.status, 'review');
  const submitted = fake.state.sessions[0].output;
  assert.equal(submitted.agent.skill_id, 'seo-plan');
  assert.equal(submitted.agent.run_id, rec.external_run_ids[0]);
  assert.ok(submitted.capabilities_used.includes('web_search') && submitted.capabilities_used.includes('web_fetch'), JSON.stringify({ used: submitted.capabilities_used, refs: submitted.sources.map((x) => [x.ref, x.capability]), verified: rec.claim.verified }));
  // web sources are host-owned: ledger records only (the agent's self-declared W9 was dropped)
  const page = submitted.sources.find((x) => x.url === 'https://xuong-a.example.vn/bao-gia-may-balo');
  assert.ok(page && /^WEB-\d+$/.test(page.ref) && page.source_type === 'web' && page.capability === 'web_fetch' && page.retrieved_at && page.published_at, JSON.stringify(submitted.sources));
  assert.ok(!submitted.sources.some((x) => x.ref === 'W9'));
  const price = submitted.sections.products_pricing.findings[0];
  assert.equal(price.claim_type, 'verified_fact');
  assert.match(price.statement, /95\.000 đ/);
  assert.deepEqual(price.evidence_refs, [page.ref]);
  const comp = submitted.sections.competitors.findings[0];
  assert.match(comp.statement, /xuong-a\.example\.vn/);
  assert.doesNotMatch(comp.statement, /site7\.test/, 'own website is not a competitor');
  assert.ok(s.gaps.some((g) => g.id === 'capability:trend_tool'));
  assert.ok(events.some((e) => e.type === 'marketResearch.progress' && e.step === 'submit' && e.status === 'done'));
  // prompt never carried the lease
  assert.ok(rec.prompt.chars > 1000);
});

test('repair: an invalid answer is caught by the host pre-check and fixed in the same session', async () => {
  const { mr } = setup();
  const { session } = await mr.start(7, { providerId: 'mock-acp', notes: 'MOCK_INVALID_FIRST' });
  const state = await mr.wait(session.session_ref);
  assert.equal(state.status, 'submitted');
  const rec = mr.runs(session.session_ref)[0];
  assert.deepEqual(rec.turns.map((t) => t.kind), ['research', 'repair']);
  assert.ok(rec.steps.find((s) => s.id === 'precheck').status === 'done');
});

test('no web: skill-porting profile, no tool calls, external sections reported as missing evidence', async () => {
  const { mr, fake } = setup();
  const { session } = await mr.start(7, { providerId: 'mock-acp', web: false });
  const state = await mr.wait(session.session_ref);
  assert.equal(state.status, 'submitted', JSON.stringify(state.error));
  const rec = mr.runs(session.session_ref)[0];
  assert.equal(rec.provider.profile, 'skill-porting');
  assert.equal(rec.tool_calls.length, 0);
  assert.deepEqual(rec.turns.map((t) => t.kind), ['research']);
  assert.equal(rec.probe.find((p) => p.capability === 'web_search').status, 'unavailable');
  const out = fake.state.sessions[0].output;
  assert.equal(out.sections.products_pricing.findings[0].claim_type, 'missing_evidence');
  assert.ok(!out.capabilities_used.includes('web_search'));
});

test('requireWeb: no working web tool stops before claim; the session stays open for another provider', async () => {
  const { mr, fake } = setup();
  process.env.FAKE_WEB_BLOCKED = '1';
  let session;
  try {
    ({ session } = await mr.start(7, { providerId: 'mock-acp', requireWeb: true }));
    const state = await mr.wait(session.session_ref);
    assert.equal(state.status, 'failed');
    assert.equal(state.error.kind, 'web_unavailable');
  } finally { delete process.env.FAKE_WEB_BLOCKED; }
  const rec = mr.runs(session.session_ref)[0];
  assert.deepEqual(rec.turns, [], 'no inference spent when the web tools fail their real test');
  assert.equal(rec.probe.find((p) => p.capability === 'web_search').status, 'unavailable');
  assert.match(rec.probe.find((p) => p.capability === 'web_search').limitations[0], /chống bot/);
  assert.equal(rec.steps.find((x) => x.id === 'claim').status, 'pending');
  assert.equal(fake.state.sessions[0].status, 'awaiting_agent');
  // Another run on the same session works (resume).
  await mr.resume(session.session_ref, 7, { providerId: 'mock-acp' });
  assert.equal((await mr.wait(session.session_ref)).status, 'submitted');
});

test('review: gaps acknowledged with hash → approve → snapshot, history, refresh, compare, export', async () => {
  const { mr } = setup();
  const first = await mr.start(7, { providerId: 'mock-acp' });
  await mr.wait(first.session.session_ref);
  let s = await mr.session(first.session.session_ref);
  await assert.rejects(() => mr.approve(first.session.session_ref, {}), /xác nhận/);
  s = await mr.acknowledgeGaps(first.session.session_ref, { gapIds: s.gaps.map((g) => g.id), gapsHash: s.actions.gaps_hash });
  assert.equal(s.actions.approve_requires_ack.length, 0);
  const a = await mr.approve(first.session.session_ref, {});
  assert.match(a.snapshot.snapshot_ref, /^mrsn_/);
  const ov = await mr.overview(7);
  assert.equal(ov.cluster.next_action, 'refresh_optional');
  assert.equal(ov.gate_mode, 'advisory');
  // refresh → second version, compare v1 → v2
  const second = await mr.start(7, { providerId: 'mock-acp', refresh: true, web: false });
  await mr.wait(second.session.session_ref);
  const s2 = await mr.session(second.session.session_ref);
  const diff = s2.comparison && s2.comparison.summary;
  assert.ok(diff && (diff.changed || 0) + (diff.added || 0) + (diff.removed || 0) >= 1, `review shows changes against the current snapshot: ${JSON.stringify(diff)}`);
  await mr.acknowledgeGaps(second.session.session_ref, { gapIds: 'all', gapsHash: s2.actions.gaps_hash });
  const a2 = await mr.approve(second.session.session_ref, {});
  const h = await mr.history(7);
  assert.equal(h.snapshots.length, 2);
  assert.equal(h.current_snapshot.snapshot_ref, a2.snapshot.snapshot_ref);
  const cmp = await mr.compare(a2.snapshot.snapshot_ref);
  assert.ok(cmp.changes.length >= 1);
  const dir = tmp('mr-export-');
  const ex = await mr.saveExport({ snapshotRef: a2.snapshot.snapshot_ref, dir });
  assert.deepEqual(ex.files.sort(), ['00-input.json', 'snapshot.json', 'snapshot.md']);
  assert.ok(fs.readFileSync(path.join(ex.folder, 'snapshot.md'), 'utf8').includes('Market Research'));
});

test('request changes → resume runs the agent again on the next attempt; cancel stops it', async () => {
  const { mr } = setup();
  const r = await mr.start(7, { providerId: 'mock-acp', web: false });
  await mr.wait(r.session.session_ref);
  await assert.rejects(() => mr.requestChanges(r.session.session_ref, ''), /chỉnh sửa/);
  const rc = await mr.requestChanges(r.session.session_ref, 'Bổ sung đối thủ');
  assert.equal(rc.session.attempt, 2);
  await mr.resume(r.session.session_ref, 7, { providerId: 'mock-acp', web: false });
  const st = await mr.wait(r.session.session_ref);
  assert.equal(st.status, 'submitted');
  assert.equal(mr.runs(r.session.session_ref).length, 2);
  const c = await mr.cancel(r.session.session_ref, 'không cần');
  assert.equal(c.session.status, 'cancelled');
});

test('unbound website: start is refused honestly', async () => {
  const { mr } = setup();
  await assert.rejects(() => mr.start(9, { providerId: 'mock-acp' }), /Industry Context/);
  const ov = await mr.overview(9);
  assert.equal(ov.unbound, true);
});

test('contract pre-check mirrors the backend validator and flags untraced numbers', () => {
  const base = { contract: C.CONTRACTS.output, session_ref: 'mrs_x', research_date: '2026-12-18', summary: 's', sources: [{ ref: 'W1', source_type: 'web', capability: 'web_search', url: 'https://a.test', retrieved_at: '2026-12-18T00:00:00Z' }], sections: {} };
  for (const k of Object.keys(C.SECTIONS)) base.sections[k] = { findings: [{ key: 'm', statement: 'x', claim_type: 'missing_evidence', missing: { what: 'x' } }] };
  const ok = C.validateOutput(base, { sessionRef: 'mrs_x', siteIds: [5, 7], verified: ['web_search'] });
  assert.equal(ok.ok, true, JSON.stringify(ok.issues));
  const notVerified = C.validateOutput(base, { sessionRef: 'mrs_x', siteIds: [5, 7], verified: [] });
  assert.ok(notVerified.issues.some((i) => i.code === 'capability_not_verified'));
  const internal = JSON.parse(JSON.stringify(base));
  internal.sections.market_demand.findings = [{ key: 'd', statement: 'Nhu cầu lớn', claim_type: 'verified_fact', evidence_refs: ['SYS-GSC-5'] }];
  const r = C.validateOutput(internal, { sessionRef: 'mrs_x', siteIds: [5, 7], extraSources: [{ ref: 'SYS-GSC-5', source_type: 'gsc' }], verified: ['web_search'] });
  assert.ok(r.issues.some((i) => i.code === 'market_fact_internal_only'));
  const traced = JSON.parse(JSON.stringify(base));
  traced.sections.market_demand.findings = [{ key: 'v', statement: 'Từ khóa có 9843 lượt và thị trường 75.000 tỷ đồng năm 2026', claim_type: 'inference', evidence_refs: ['W1'] }];
  const t = C.traceNumbers(traced, [[{ keyword: 'balo laptop', volume: 9843 }]]);
  assert.equal(t.checked, 2);
  assert.deepEqual(t.flagged.map((f) => f.number), ['75.000']);
  // envelope: top rows by the primary metric, snapshot mode, vendor whitelist
  const env = C.datasetEnvelope({ id: 'ds_1', vendor: 'weird', dataset_type: 'keywords', site_id: 7, collected_at: '2026-12-01', rows: 3, status: 'active', mode: 'snapshot' }, [{ keyword: 'a', volume: 5 }, { keyword: 'b', volume: 50 }, { keyword: 'c' }]);
  assert.equal(env.dataset.vendor, 'generic');
  assert.deepEqual(env.rows.map((x) => x.keyword), ['b', 'a', 'c']);
});

test('Direction and Strategy: only the approved current snapshot is passed, with the backend consumer rules', async () => {
  const { compileGroupDirectionsPayload, approvedMarketResearch } = require('../src/main/adapters/seo-ops/industry-direction-payload');
  const { CONSUMER_RULES } = require('./fake-market-research');
  const ctx = { industry_key: 'balo', industry_context: { name: 'Balo' }, sites: [{ site_id: 5, domain: 'site5.test' }] };
  assert.equal(approvedMarketResearch({ ...ctx, market_research: { available: false, reason: 'not_approved' } }), null);
  assert.equal(approvedMarketResearch({ ...ctx, market_research: { available: true, snapshot_ref: 'mrsn_1', superseded: true } }), null);
  const mr = approvedMarketResearch({ ...ctx, market_research: { available: true, readiness: { ready: true }, snapshot_ref: 'mrsn_1', version: 2, summary: 's', consumer_rules: CONSUMER_RULES } });
  assert.equal(mr.snapshot_ref, 'mrsn_1');
  assert.equal(mr.available, undefined);
  const out = compileGroupDirectionsPayload(ctx, { criteria: [], marketResearch: mr, marketResearchRules: CONSUMER_RULES });
  assert.equal(out.payload.market_research.snapshot_ref, 'mrsn_1');
  assert.ok(out.rules.includes(CONSUMER_RULES[2]));
  assert.ok(out.rules.some((r) => /5 Website Direction criteria/.test(r)));
  const none = compileGroupDirectionsPayload(ctx, { criteria: [] });
  assert.equal(none.payload.market_research, undefined);
  // Master Strategy prompts read the compact snapshot through the market-research workflow (null when none).
  const fake = createMarketResearchFake();
  const calls = [];
  const foundationCall = async (wf, action, method, data) => { calls.push([wf, action, data]); const r = fake.handle(action, method, data, [5, 7]); if (r.status >= 300) throw Object.assign(new Error(r.body.error.message), { status: r.status }); return r.body; };
  const Foundation = require('../src/main/adapters/seo-ops/foundation');
  const F = Foundation.Foundation || Foundation;
  const f = Object.create(F.prototype);
  f.callWf = foundationCall;
  assert.equal(await f.marketResearchFor(7), null);
  assert.deepEqual(calls[0], ['market-research', 'snapshot', { site_id: 7, format: 'compact' }]);
});

test('Master Strategy: research that could not be read stops before the Agent, is not remembered and is never "none"', async () => {
  const F = require('../src/main/adapters/seo-ops/foundation').Foundation;
  const f = Object.create(F.prototype);
  let calls = 0; let answer;
  f.callWf = async () => { calls += 1; const a = answer; if (a instanceof Error) throw a; return a; };
  const error = (extra) => Object.assign(new Error('x'), extra);
  const unreadable = (e) => { assert.deepEqual([e.kind, e.code, e.retryable], ['unavailable', 'prepare_unreadable', true]); assert.match(e.message, /^Chưa đọc được báo cáo Nghiên cứu thị trường/); return true; };
  for (const a of [error({ code: 'market_research_failed', status: 500 }), error({ kind: 'offline' }), error({ code: 'permission_denied', status: 403 }), {}, null]) {
    answer = a;
    await assert.rejects(f.marketResearchFor(7), unreadable);
  }
  assert.equal(calls, 5, 'a failed read is asked again');
  // The next read works at once: the failure was not kept for a minute.
  answer = { snapshot: { snapshot_ref: 'mrsn_1', version: 1 } };
  assert.equal((await f.marketResearchFor(7)).snapshot_ref, 'mrsn_1');
  // "There is none" stays an ordinary answer.
  let site = 20;
  for (const code of ['market_research_snapshot_not_found', 'workflow_unavailable', 'unknown_action']) {
    answer = error({ code, status: 404 });
    assert.equal(await f.marketResearchFor(site += 1), null);
  }
  answer = { snapshot: { snapshot_ref: 'mrsn_0', superseded: true } };
  assert.equal(await f.marketResearchFor(30), null);
  // The redraft asks for it before it calls the Agent.
  let ran = 0;
  Object.assign(f, { runTask: async () => { ran += 1; }, knowledgeGroups: async () => [], normalizeSiteContext: () => null, siteContextForAgent: () => null });
  answer = error({ status: 500 });
  await assert.rejects(f.draftStrategy({ siteId: 40, dataLanguage: 'vi', provider: 'mock', overview: {} }), unreadable);
  assert.equal(ran, 0);
});

test('finalizeOutput derives capabilities from cited evidence when the agent omits them', () => {
  const { finalizeOutput } = require('../src/main/market-research/service');
  const out = finalizeOutput({ sections: { market_demand: { findings: [
    { key: 'a', claim_type: 'verified_fact', evidence_refs: ['SYS-GSC-1'] },
    { key: 'b', claim_type: 'missing_evidence', missing: { what: 'volume', capability: 'keyword_volume_tool' } },
    { key: 'c', claim_type: 'missing_evidence', missing: { what: 'x', capability: 'not_a_capability' } },
  ] } } }, { sessionRef: 'mr_x', providerId: 'google-antigravity', runId: 'mrr_1', verified: ['gsc'] });
  assert.deepEqual(out.capabilities_used, ['gsc']);
  assert.deepEqual(out.capabilities_missing, ['keyword_volume_tool']);
});

test('researchPrompt keeps every site and folds GSC query lists into one deduplicated table', () => {
  const row = (q, n) => ({ query: q, clicks: n, impressions: n * 10, ctr: 0.1, position: 5 });
  const lists = { top_impressions: Array.from({ length: 50 }, (_, k) => row(`q${k}`, k)), top_clicks: Array.from({ length: 50 }, (_, k) => row(`q${k}`, k)) };
  const sites = [1, 2, 3].map((id) => ({ site_id: id, domain: `s${id}.test`, gsc: { site_id: id, performance: { days_with_data: 90 }, queries: { distinct_queries: 50, lists } } }));
  const input = { session_ref: 'mr_x', rules: [], input: { sites, industry_context: { name: 'x', core: { a: 1 }, discovery: { big: 1 }, breakout: { big: 1 }, match: { big: 1 } } } };
  const p = researchPrompt({ input, verified: ['gsc'], knowledge: null, skill: null, gscPackets: '', web: false });
  const o = JSON.parse(p.slice(p.indexOf('<<<MR_INPUT') + 11, p.indexOf('MR_INPUT>>>')));
  assert.equal(o.input.sites.length, 3);
  const t = o.input.sites[2].gsc.queries.query_table;
  assert.equal(t.rows.length, 20);
  assert.equal(t.rows[0][t.columns.indexOf('lists')], 'top_impressions,top_clicks');
  assert.equal(o.input.sites[2].gsc.queries.lists, undefined);
  assert.deepEqual(o.input.industry_context.omitted_for_prompt, ['discovery', 'breakout', 'match']);
  assert.deepEqual(o.input.industry_context.core, { a: 1 });
  assert.equal(input.input.sites[0].gsc.queries.lists.top_clicks.length, 50, 'caller input is not mutated');
});

test('a run takes the data imported for every website of the cluster, whichever website starts it', async () => {
  const { mr } = setup(); // everything is imported for website 7
  const shown = (await mr.overview(null, { providerId: 'mock-acp', selected: true })).discovery.datasets.filter((d) => d.selected).map((d) => d.id).sort();
  assert.ok(shown.length >= 2);
  const { session } = await mr.start(5, { providerId: 'mock-acp' });
  await mr.wait(session.session_ref);
  assert.deepEqual(mr.runs(session.session_ref)[0].imports.map((i) => i.dataset_id).sort(), shown, 'the run imports what the screen offered');
});

// Imported keywords against Search Console (2026-12-31): every website of the session, a few at a time.
const manySites = (n) => Array.from({ length: n }, (_, i) => ({ site_id: 7 + i, domain: `site${7 + i}.test` }));
for (const n of [1, 3, 6, 9]) {
  test(`imported keywords are matched with the GSC of all ${n} websites, at most ${GT.CONCURRENCY} at once`, async () => {
    let now = 0; let peak = 0;
    const { mr, calls } = setup({ sites: manySites(n), onGsc: async () => { now += 1; peak = Math.max(peak, now); await new Promise((r) => setTimeout(r, 15)); now -= 1; } });
    const { session } = await mr.start(7, { providerId: 'mock-acp' });
    assert.equal((await mr.wait(session.session_ref)).status, 'submitted');
    const ids = manySites(n).map((s) => s.site_id);
    assert.deepEqual(calls.filter((c) => c.action === 'gsc-queries').map((c) => c.data.site_id).sort((a, b) => a - b), ids, 'one read per website');
    assert.equal(peak, Math.min(n, GT.CONCURRENCY));
    const rec = mr.runs(session.session_ref)[0];
    assert.deepEqual(rec.gsc.map((g) => g.site_id), ids);
    const st = rec.steps.find((s) => s.id === 'gsc');
    assert.match(st.detail, new RegExp(`${n}/${n} website`));
    assert.equal(st.note, null);
  });
}

test('one website that fails keeps the others, and is named to people and to the agent', async () => {
  const { mr } = setup({ sites: manySites(6), gscFails: [9] });
  const { session } = await mr.start(7, { providerId: 'mock-acp' });
  const state = await mr.wait(session.session_ref);
  assert.equal(state.status, 'submitted', JSON.stringify(state.error));
  const rec = mr.runs(session.session_ref)[0];
  assert.deepEqual(rec.gsc.filter((g) => !g.error).map((g) => g.site_id), [7, 8, 10, 11, 12]);
  assert.equal(rec.gsc.find((g) => g.site_id === 9).error.kind, 'offline');
  const st = state.steps.find((s) => s.id === 'gsc');
  assert.match(st.detail, /5\/6 website/);
  assert.match(st.note, /site9\.test/);
  const p = researchPrompt({ input: { session_ref: 'mr_x' }, verified: ['gsc'], gscPackets: [], gscMissed: [{ site_id: 9, domain: 'site9.test' }], web: false });
  assert.match(p, /Chưa đối chiếu được từ khóa nhập với GSC của: site9\.test/);
});

test('the prompt keeps one size for any number of websites, and every website keeps rows', () => {
  const pk = (n) => Array.from({ length: n }, (_, i) => ({ site_id: i + 1, domain: `s${i + 1}.test`, source_ref: `SYS-GSCQ-${i + 1}`, rows: Array.from({ length: 50 }, (_x, k) => ({ query: `q${k}`, impressions: 500 - k })) }));
  const count = (n) => packets([], pk(n)).split('\n').filter((l) => /^SYS-GSCQ-\d+#/.test(l));
  assert.equal(count(1).length, 50);
  for (const n of [3, 6, 20]) {
    const lines = count(n);
    assert.equal(lines.length, GT.PROMPT_ROWS);
    for (let i = 1; i <= n; i++) assert.ok(lines.filter((l) => l.startsWith(`SYS-GSCQ-${i}#`)).length >= Math.floor(GT.PROMPT_ROWS / n), `website ${i} of ${n}`);
  }
  // rows a website does not need go to the others; a website without matches is said to have none
  const mixed = pk(4); mixed[0].rows = mixed[0].rows.slice(0, 2); mixed[1].rows = [];
  const text = packets([], mixed);
  assert.match(text, /không có truy vấn nào khớp từ khóa nhập ở: s2\.test/);
  assert.equal(text.split('\n').filter((l) => /^SYS-GSCQ-\d+#/.test(l)).length, 2 + 50 + 50);
});

test('a stopped run reads no further website', async () => {
  let stop = false; const read = [];
  await assert.rejects(GT.readSites({ sites: manySites(9), check: () => { if (stop) throw new Error('stopped'); }, read: async (id) => { read.push(id); stop = true; return { rows: [] }; } }), /stopped/);
  assert.ok(read.length <= GT.CONCURRENCY);
});

test('fallback: live web blocked → imported external evidence (EXT-n) cited as dated manual sources', async () => {
  const { mr, fake, seoData } = setup();
  importFixture(seoData, 'web-evidence_research-notes_2026-12-15.csv');
  const d = await mr.discover(7, { siteIds: [5, 7] });
  assert.equal(d.evidence.length, 1);
  process.env.FAKE_WEB_BLOCKED = '1';
  let session;
  try {
    const cap = Object.fromEntries((await mr.discover(7, { siteIds: [5, 7] })).capabilities.map((c) => [c.key, c]));
    assert.equal(cap.web_search.fallback, 'imported_evidence');
    ({ session } = await mr.start(7, { providerId: 'mock-acp' }));
    assert.equal((await mr.wait(session.session_ref)).status, 'submitted');
  } finally { delete process.env.FAKE_WEB_BLOCKED; }
  const rec = mr.runs(session.session_ref)[0];
  assert.equal(rec.probe.find((p) => p.capability === 'web_search').status, 'unavailable');
  assert.equal(rec.tool_calls.length, 0, 'no web tool call when web is not verified');
  assert.equal(rec.provider.profile, 'skill-porting', 'unverified web tools are not given to the agent');
  assert.deepEqual(rec.evidence.map((e) => e.ref), ['EXT-1', 'EXT-2']);
  const out = fake.state.sessions[0].output;
  const ext = out.sources.find((x) => x.ref === 'EXT-1');
  assert.equal(ext.source_type, 'manual');
  assert.equal(ext.url, 'https://xuong-c.example.vn/bang-gia-balo-dong-phuc');
  assert.ok(ext.retrieved_at.startsWith('2026-12-15'));
  assert.ok(!out.capabilities_used.includes('web_search'));
  assert.ok(out.capabilities_missing.includes('web_fetch') || out.capabilities_missing.includes('web_search'));
});

// ---- Start / Resume run on the global Agent Provider (2026-12-19) -------------------------------------------------
// The production default provider (google-antigravity) must never be used unless it is the selected one. OpenCode and
// Antigravity run on the mock agent (simulateProviders); no real AI.
function providerSetup({ failProviders = [] } = {}) {
  const used = [];
  const inner = researchAgentFactory({ baseDir: tmp('mr-agent-'), mockAgentPath: MOCK_AGENT, simulateProviders: true, failProviders });
  const models = [];
  const ctx = setup({ service: {
    providerId: 'google-antigravity',
    createAgent: (o) => { used.push(o.providerId); return inner(o); },
    model: async (p) => { models.push(p); return 'mock-research'; },
  } });
  return { ...ctx, used, models };
}
const backendStarts = (calls) => calls.filter((c) => c.action === 'start' || c.action === 'refresh').length;

test('start: no selected provider is refused before the backend; never the default provider', async () => {
  const { mr, calls, used } = providerSetup();
  for (const providerId of [undefined, null, '', '  ']) {
    await assert.rejects(() => mr.start(7, { providerId, web: false }), (e) => e.kind === 'provider_required' && /Chưa chọn Agent Provider/.test(e.message));
  }
  await assert.rejects(() => mr.start(7, { providerId: 'claude-code', web: false }), (e) => e.kind === 'provider_unsupported' && /không tự chuyển sang provider khác/.test(e.message));
  // mock-acp is not selectable where Desktop does not run the mock research agent.
  await assert.rejects(() => mr.start(7, { providerId: 'mock-acp', web: false }), (e) => e.kind === 'provider_unsupported');
  await assert.rejects(() => mr.start(7, { providerId: '__proto__', web: false }), (e) => e.kind === 'provider_unsupported');
  assert.equal(backendStarts(calls), 0, 'no research session is opened for a refused provider');
  assert.deepEqual(used, [], 'no agent created');
});

test('start on OpenCode runs OpenCode; resume on Antigravity runs Antigravity (switching, no reuse of the first provider)', async () => {
  const { mr, used, models } = providerSetup();
  const r = await mr.start(7, { providerId: 'opencode', web: false });
  const st = await mr.wait(r.session.session_ref);
  assert.equal(st.status, 'submitted');
  const rec1 = mr.runs(r.session.session_ref)[0];
  assert.equal(rec1.provider.id, 'opencode');
  assert.equal(rec1.provider.label, 'OpenCode');
  assert.equal(rec1.provider.selected_by, 'agent_provider');
  assert.equal(rec1.provider.model, 'mock-research');
  assert.ok(used.length && used.every((p) => p === 'opencode'), JSON.stringify(used));
  assert.ok(models.includes('opencode') && !models.includes('google-antigravity'), 'model read for the selected provider only');
  await mr.requestChanges(r.session.session_ref, 'Bổ sung đối thủ');
  used.length = 0;
  await mr.resume(r.session.session_ref, 7, { providerId: 'google-antigravity', web: false });
  assert.equal((await mr.wait(r.session.session_ref)).status, 'submitted');
  assert.equal(mr.runs(r.session.session_ref)[0].provider.id, 'google-antigravity');
  assert.ok(used.length && used.every((p) => p === 'google-antigravity'), JSON.stringify(used));
  // Resume without a provider is refused too (it never reuses the provider of the earlier run).
  await mr.requestChanges(r.session.session_ref, 'Thêm giá');
  await assert.rejects(() => mr.resume(r.session.session_ref, 7, { web: false }), (e) => e.kind === 'provider_required');
});

test('a refused provider fails the run honestly: no fallback, the session stays open for the next try', async () => {
  const { mr, used, fake } = providerSetup({ failProviders: ['google-antigravity'] });
  const r = await mr.start(7, { providerId: 'google-antigravity', web: false });
  const st = await mr.wait(r.session.session_ref);
  assert.equal(st.status, 'failed');
  assert.match(JSON.stringify(st.error), /Provider security could not be verified/);
  assert.equal(mr.runs(r.session.session_ref)[0].provider.id, 'google-antigravity');
  assert.deepEqual([...new Set(used)], ['google-antigravity'], 'no other provider tried');
  assert.equal(mr.runState(r.session.session_ref).running, false);
  assert.ok(['awaiting_agent', 'researching'].includes(fake.state.sessions[0].status), fake.state.sessions[0].status);
  // The Owner switches to OpenCode and runs the same session again.
  await mr.resume(r.session.session_ref, 7, { providerId: 'opencode', web: false });
  assert.equal((await mr.wait(r.session.session_ref)).status, 'submitted');
  assert.equal(mr.runs(r.session.session_ref)[0].provider.id, 'opencode');
});

test('overview with the selected provider describes exactly that provider (or why it cannot run)', async () => {
  const { mr } = providerSetup();
  const none = (await mr.overview(7, { selected: true, providerId: null })).discovery.provider;
  assert.equal(none.supported, false);
  assert.equal(none.reason, 'provider_required');
  assert.equal(none.model, null);
  const oc = (await mr.overview(7, { selected: true, providerId: 'opencode' })).discovery.provider;
  assert.deepEqual([oc.id, oc.label, oc.supported, oc.selected_by, oc.model], ['opencode', 'OpenCode', true, 'agent_provider', 'mock-research']);
  const bad = (await mr.overview(7, { selected: true, providerId: 'claude-code' })).discovery.provider;
  assert.equal(bad.supported, false);
  assert.equal(bad.reason, 'provider_unsupported');
  // Legacy read-only callers (no selection passed) still see the configured default.
  assert.equal((await mr.overview(7)).discovery.provider.id, 'google-antigravity');
});
