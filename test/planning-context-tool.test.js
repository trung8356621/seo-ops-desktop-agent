'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { PlanningV2 } = require('../src/main/adapters/seo-ops/planning-v2');
const { startPlanningContextMcp, planningAgentFactory, planningAppTools, CAPABILITY } = require('../src/main/planning/context-tool');

const MOCK_AGENT = path.join(__dirname, 'fixtures', 'mock-planning-agent.js');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

async function rpc(url, method, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await r.json()).result;
}

/** Fake Planning backend: one open duplicate (sites 2 and 3, no evidence); site 3 already has the article. */
function fakeBackend({ incomplete = [] } = {}) {
  const calls = [];
  const reads = [];
  const cite = (site, article) => ({
    website_direction: `wd:${site}:3`, master_strategy: `ms:${site}:2`, master_strategy_directions: [`ms:${site}:2:dir:d${site}`],
    keyword_foundation: incomplete.includes(site) ? null : `kf:${site}:fr_${site}`, inventory: [article ? `inv:${site}:a${article}` : `inv:${site}:none`],
    market_research: `mr:${site}:mrs_${site}`,
  });
  const plan = (extra = {}) => ({
    month: '2027-01', workflow: 'agent_prepares_staff_reviews',
    items: [{ key: '2:keyword:1', site_id: 2, domain: 'a.test', keyword: 'balo chống nước', kind: 'new' }, { key: '3:keyword:7', site_id: 3, domain: 'b.test', keyword: 'balo chống nước', kind: 'new' }],
    exceptions: [{ key: 'dup:aaaaaaaaaaaa', type: 'cross_site_duplicate', message: 'Cùng chủ đề "balo chống nước" trên 2 website.', items: ['2:keyword:1', '3:keyword:7'], sites: [2, 3], basis: null, decision: null, decision_required: true, decidable: true }],
    owner_review: { decisions_open: 1 },
    ...extra,
  });
  const adapter = {
    async workflow(product, action, method, data) {
      calls.push({ action, method, data });
      if (action === 'session-work-plan') return { status: 200, body: plan() };
      if (action === 'session-agent-context') return { status: 200, body: { context_ref: 'ctx_1111111111111111', foundation: { sites: [{ site_id: 2, versions: {}, missing: [] }, { site_id: 3, versions: {}, missing: [] }, { site_id: 4, versions: {}, missing: [] }] } } };
      if (action === 'session-context-read') {
        assert.equal(method, 'POST');
        const article = data.site_id === 3 ? 501 : null;
        const c = cite(data.site_id, article);
        const out = { site_id: data.site_id, topic: data.topic || null, context_ref: 'ctx_1111111111111111', read_id: `rd_${reads.length + 1}`, run_id: data.run_id,
          prepare_complete: !incomplete.includes(data.site_id), market_research_approved: true, inventory: { published_articles: 10, matching_articles: article ? [{ id: article, title: 'Balo chống nước', ref: `inv:3:a${article}` }] : [] },
          cite: { ...c, all: [c.website_direction, c.master_strategy, ...c.master_strategy_directions, c.keyword_foundation, c.market_research, ...c.inventory].filter(Boolean) },
          candidates: { new: { top: Array.from({ length: 40 }, (_, i) => ({ ref: `k${i}` })) }, ...(article ? { rewrite: { top: [{ ref: `article:${article}`, title: 'Balo chống nước' }] } } : {}) } };
        reads.push(out);
        return { status: 200, body: out };
      }
      if (action === 'session-agent-result') return { status: 200, body: { phase: 'review' } };
      if (action === 'session-work-plan-assess') return { status: 200, body: plan({ assessment: { accepted: 1, insufficient: 0, rejected: [] } }) };
      return { status: 404, body: {} };
    },
  };
  return { adapter, calls, reads };
}

function planning(backend) {
  const pv = new PlanningV2({ adapter: backend.adapter });
  pv.setAgentRuntime({ createAgent: planningAgentFactory({ baseDir: tmp('pl-agent-'), mockAgentPath: MOCK_AGENT }), mockProvider: true });
  return pv;
}

test('planning_context MCP server exposes one read-only tool mapped to planning.context', async () => {
  const seen = [];
  const mcp = await startPlanningContextMcp({ read: async (a) => { seen.push(a); if (a.site_id === 99) throw Object.assign(new Error('out of scope'), { kind: 'site_out_of_scope' }); return { read_id: 'rd_1', context_ref: 'ctx_x', cite: { all: ['wd:2:3'] }, prepare_complete: true }; } });
  try {
    assert.deepEqual(planningAppTools(mcp.name), { 'seo-ops-planning/planning_context': CAPABILITY });
    const list = await rpc(mcp.url, 'tools/list', {});
    assert.deepEqual(list.tools.map((t) => t.name), ['planning_context']);
    assert.equal(list.tools[0].annotations.readOnlyHint, true);
    const ok = await rpc(mcp.url, 'tools/call', { name: 'planning_context', arguments: { site_id: 2, topic: ' balo ' } });
    assert.equal(ok.structuredContent.read_id, 'rd_1');
    assert.deepEqual(seen[0], { site_id: 2, topic: 'balo' });
    assert.equal((await rpc(mcp.url, 'tools/call', { name: 'planning_context', arguments: { site_id: 99 } })).isError, true);
    assert.equal((await rpc(mcp.url, 'tools/call', { name: 'planning_context', arguments: { site_id: 'x' } })).isError, true);
    assert.equal((await rpc(mcp.url, 'tools/call', { name: 'web_fetch', arguments: { url: 'https://x' } })).isError, true);
    assert.deepEqual(mcp.calls.map((c) => c.ok), [true, false, false, false]);
    const wrongPath = await fetch(mcp.url.replace(/mcp\/[a-f0-9]+/, 'mcp/guess'), { method: 'POST', body: '{}' });
    assert.equal(wrongPath.status, 404);
  } finally {
    await mcp.close();
  }
});

test('Agent assesses duplicates through Native Agent Core: real tool calls, cites only returned refs, nothing assigned', async () => {
  const backend = fakeBackend();
  const pv = planning(backend);
  const r = await pv.assessDuplicates({ provider: 'mock-acp', sessionRef: 'ps_abcdef12', month: '2027-01' });
  assert.equal(r.provider_called, true);
  assert.equal(r.auto_approved, false);
  // The Agent really called the tool: one recorded backend read per website of the duplicate, same run id.
  assert.deepEqual(backend.reads.map((x) => x.site_id).sort(), [2, 3]);
  assert.ok(backend.reads.every((x) => x.run_id === r.run_id && /^pa_[a-f0-9]{12}$/.test(r.run_id)));
  assert.equal(r.tool_reads.filter((c) => c.ok).length, 2);
  // Core allowed exactly the planning.context capability (operation app).
  assert.ok(r.tool_events.permissions.length >= 2);
  assert.ok(r.tool_events.permissions.every((p) => p.decision === 'allow' && p.operation === 'app'), JSON.stringify(r.tool_events.permissions));
  // The posted assessment uses the tool results: keep the website that has the article, cite only returned refs.
  const post = backend.calls.find((c) => c.action === 'session-work-plan-assess');
  assert.equal(post.data.context_ref, 'ctx_1111111111111111');
  assert.equal(post.data.run_id, r.run_id);
  const a = post.data.assessments[0];
  assert.equal(a.key, 'dup:aaaaaaaaaaaa');
  assert.equal(a.decision, 'keep_site:3');
  const returned = new Set(backend.reads.flatMap((x) => x.cite.all));
  assert.ok(a.basis.length >= 4 && a.basis.every((b) => returned.has(b.ref)), JSON.stringify(a.basis));
  assert.deepEqual([...new Set(a.basis.map((b) => b.ref.split(':')[0]))].sort(), ['inv', 'kf', 'ms', 'wd']);
  assert.ok(!backend.calls.some((c) => /deploy|execution|approve/.test(c.action)), 'no assignment, no approval');
});

test('Agent answers insufficient when Prepare is incomplete; never decides by website id', async () => {
  const backend = fakeBackend({ incomplete: [2] });
  const r = await planning(backend).assessDuplicates({ provider: 'mock-acp', sessionRef: 'ps_abcdef12' });
  const a = backend.calls.find((c) => c.action === 'session-work-plan-assess').data.assessments[0];
  assert.equal(a.decision, 'insufficient');
  assert.match(a.reason, /Prepare chưa hoàn tất/);
  assert.equal(r.tool_reads.length, 2);
});

test('no tool call → nothing is posted; unsupported provider is refused without fallback', async () => {
  const backend = fakeBackend();
  process.env.MOCK_PLANNING_SKIP_TOOL = '1';
  try {
    await assert.rejects(planning(backend).assessDuplicates({ provider: 'mock-acp', sessionRef: 'ps_abcdef12' }), (e) => e.kind === 'agent_no_tool');
  } finally {
    delete process.env.MOCK_PLANNING_SKIP_TOOL;
  }
  assert.ok(!backend.calls.some((c) => c.action === 'session-work-plan-assess'));
  await assert.rejects(planning(fakeBackend()).assessDuplicates({ provider: 'openai-codex', sessionRef: 'ps_abcdef12' }), (e) => e.kind === 'unsupported' && /Antigravity, OpenCode/.test(e.message));
  const noMock = new PlanningV2({ adapter: fakeBackend().adapter });
  noMock.setAgentRuntime({ createAgent: () => { throw new Error('must not run'); }, mockProvider: false });
  await assert.rejects(noMock.assessDuplicates({ provider: 'mock-acp', sessionRef: 'ps_abcdef12' }), (e) => e.kind === 'unsupported');
});

test('session plan: Agent reads every website and cites only its own reads; Desktop adds no context_ref', async () => {
  const backend = fakeBackend({ incomplete: [4] });
  const r = await planning(backend).analyzeSession({ provider: 'mock-acp', sessionRef: 'ps_abcdef12' });
  assert.equal(r.tool_reads, 3);
  assert.deepEqual(backend.reads.map((x) => x.site_id).sort(), [2, 3, 4]);
  const post = backend.calls.find((c) => c.action === 'session-agent-result').data;
  const runId = post.agent_run.run_id;
  assert.match(runId, /^ps_[a-f0-9]{12}$/);
  assert.ok(backend.reads.every((x) => x.run_id === runId));
  // context_ref is the one the Agent read from the tool (Desktop does not fill it in).
  assert.equal(post.proposal.context_ref, 'ctx_1111111111111111');
  for (const site of post.proposal.sites) {
    const returned = new Set(backend.reads.filter((x) => x.site_id === site.site_id).flatMap((x) => x.cite.all));
    if (site.site_id === 4) {
      assert.equal(site.decision, 'insufficient', 'no Keyword Foundation → not decided');
      assert.equal(site.weight, 0);
      continue;
    }
    assert.ok(site.sources.length >= 5 && site.sources.every((ref) => returned.has(ref)), JSON.stringify(site.sources));
  }
  const cp = post.proposal.child_plans[0];
  assert.deepEqual(cp.sites.map((x) => x.site_id).sort(), [2, 3]);
  assert.ok(cp.sites.every((x) => /^ms:\d+:2:dir:d\d+$/.test(x.topic_refs[0]) && x.topic_refs[0].startsWith(`ms:${x.site_id}:`)));
  assert.ok(!backend.calls.some((c) => /deploy|execution|approve/.test(c.action)), 'no assignment, no approval');
});

test('a provider without tools gets the context Desktop read: same run id, recorded reads, nothing filled in', async () => {
  const backend = fakeBackend();
  const prompts = [];
  const answer = (o) => `\`\`\`manager-task\n${JSON.stringify(o)}\n\`\`\``;
  const pv = new PlanningV2({
    adapter: backend.adapter,
    runTask: async (req) => {
      prompts.push(req);
      return { model: { model: 'deepseek-flash', thoughtLevel: 'high' }, text: req.kind === 'planning.session' ? answer({ context_ref: 'ctx_from_agent', sites: [] }) : answer({ assessments: [{ key: 'dup:aaaaaaaaaaaa', decision: 'insufficient', reason: 'x', basis: [] }] }) };
    },
  });
  const r = await pv.analyzeSession({ provider: 'deepseek-api', sessionRef: 'ps_abcdef12' });
  const post = backend.calls.find((c) => c.action === 'session-agent-result').data;
  assert.equal(prompts[0].workspaceScope, 'planning', 'an isolated task, the only kind these providers run');
  assert.equal(r.tool_reads, 4);
  assert.deepEqual(backend.reads.map((x) => x.site_id).sort(), [2, 3, 3, 4]);
  assert.equal(backend.reads[3].topic, 'Balo chống nước', 'the rewrite candidate is looked up so its inv: ref can be cited');
  assert.match(prompts[0].prompt, /<planning_context_articles>[\s\S]*inv:3:a501/);
  assert.ok(backend.reads.every((x) => x.run_id === post.agent_run.run_id));
  assert.equal(post.agent_run.planning_context_tool.runtime, 'desktop-reads');
  assert.equal(post.agent_run.model, 'deepseek-flash', 'the backend takes the model as text');
  assert.equal(post.proposal.context_ref, 'ctx_from_agent', 'Desktop never fills in what the Agent left wrong');
  assert.ok(backend.reads.every((x) => prompts[0].prompt.includes(x.cite.all[0])));
  const { repeatedFindingsByRef } = require('../src/main/adapters/seo-ops/planning-v2');
  const f = (ref, s) => ({ ref, statement: s, classification: 'inference' });
  const out = repeatedFindingsByRef([{ market_research: { findings: [f('a', 'A'), f('b', 'B')] } }, { market_research: { findings: [f('b', 'B'), f('b', 'B2')] } }, {}], { foundation: { market_research: { 7: { findings: [f('a', 'A')] } } } });
  assert.deepEqual(out.map((x) => x.market_research && x.market_research.findings.map((y) => y.statement || y.text)), [['same as above', 'B'], ['same as above', 'B2'], undefined]);

  const n = backend.reads.length;
  const d = await pv.assessDuplicates({ provider: 'deepseek-api', sessionRef: 'ps_abcdef12' });
  assert.deepEqual(backend.reads.slice(n).map((x) => x.site_id).sort(), [2, 3]);
  assert.ok(backend.reads.slice(n).every((x) => x.run_id === d.run_id && x.topic));
  assert.equal(backend.calls.find((c) => c.action === 'session-work-plan-assess').data.run_id, d.run_id);
  assert.ok(!backend.calls.some((c) => /deploy|execution|approve/.test(c.action)));
});
