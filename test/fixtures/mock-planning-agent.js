'use strict';

/**
 * Mock ACP Planning agent (provider `mock-acp`) for tests and the Electron E2E. NOT a model.
 * When the session has Desktop's planning MCP server (seo-ops-planning), it asks for permission and calls
 * `planning_context` for real, once per website of each duplicate, and builds its answer ONLY from the tool results:
 *   - the website whose inventory has an article matching the topic owns it (keep_site), citing wd/ms/kf/inv refs
 *     the tool returned for both websites;
 *   - a website with prepare_complete=false → insufficient;
 *   - no article anywhere → insufficient (never chooses by website id).
 * planning.session: reads planning_context for every website, cites per website only the refs that read returned
 * (wd, ms, ms topic id, kf, mr), marks a website without complete Prepare or approved Market Research as
 * insufficient (weight 0), and echoes the context_ref it read.
 * Env: MOCK_PLANNING_SKIP_TOOL=1 → answers without calling the tool (Desktop must refuse to post).
 *      MOCK_PLANNING_FORGE_REF=1 → cites a ref the tool never returned (backend must reject it).
 */
const readline = require('node:readline');

const sessions = new Map();
let nextReq = 7000;
let toolSeq = 0;
const pending = new Map();
const OPTIONS = [{ optionId: 'once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'reject', kind: 'reject_once', name: 'Reject' }];

function send(msg) { process.stdout.write(`${JSON.stringify(msg)}\n`); }
function update(sessionId, u) { send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: u } }); }
function ask(method, params) { const id = nextReq++; send({ jsonrpc: '2.0', id, method, params }); return new Promise((resolve) => pending.set(id, resolve)); }
function text(sessionId, t) { for (let i = 0; i < t.length; i += 400) update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t.slice(i, i + 400) } }); }

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method) { onRequest(msg); return; }
  if (msg.id != null && pending.has(msg.id)) { pending.get(msg.id)(msg.result || msg); pending.delete(msg.id); }
});
rl.on('close', () => process.exit(0));

async function mcpTool(sessionId, server, toolName, args) {
  const id = `pl-tool-${++toolSeq}`;
  const name = `${server.name}_${toolName}`;
  const call = { toolCallId: id, name, title: name, kind: 'other', status: 'pending', locations: [], rawInput: args };
  update(sessionId, { sessionUpdate: 'tool_call', ...call });
  const answer = await ask('session/request_permission', { sessionId, toolCall: call, options: OPTIONS });
  const allowed = answer && answer.outcome && answer.outcome.outcome === 'selected' && answer.outcome.optionId === 'once';
  if (!allowed) {
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'The user declined this tool call' } }] });
    return null;
  }
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'in_progress' });
  let out = null;
  try {
    const r = await fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: toolSeq, method: 'tools/call', params: { name: toolName, arguments: args } }) });
    const j = await r.json();
    out = j.result && !j.result.isError ? (j.result.structuredContent || JSON.parse(j.result.content[0].text)) : null;
  } catch { out = null; }
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: id, status: out ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: out ? `ok ${out.read_id || ''}` : 'tool error' } }] });
  return out;
}

function taskPayload(prompt) {
  const m = /<manager_task kind="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/manager_task>/.exec(prompt);
  return m ? { kind: m[1], payload: JSON.parse(m[2]) } : null;
}

async function duplicates(sessionId, s, payload) {
  const assessments = [];
  for (const d of payload.duplicates || []) {
    const reads = [];
    for (const site of d.sites) {
      const r = process.env.MOCK_PLANNING_SKIP_TOOL === '1' || !s.mcp ? null : await mcpTool(sessionId, s.mcp, 'planning_context', { site_id: site.site_id, topic: site.keyword });
      reads.push({ site, r });
    }
    if (reads.some((x) => !x.r)) { assessments.push({ key: d.key, decision: 'insufficient', reason: 'Không đọc được ngữ cảnh website.', basis: [] }); continue; }
    const incomplete = reads.filter((x) => !x.r.prepare_complete);
    if (incomplete.length) { assessments.push({ key: d.key, decision: 'insufficient', reason: `Prepare chưa hoàn tất ở website ${incomplete.map((x) => x.site.site_id).join(', ')}.`, basis: [] }); continue; }
    const owners = reads.filter((x) => ((x.r.inventory && x.r.inventory.matching_articles) || []).length > 0);
    if (owners.length !== 1) { assessments.push({ key: d.key, decision: 'insufficient', reason: owners.length ? 'Cả hai website đều đã có bài cùng chủ đề.' : 'Chưa website nào có bài cùng chủ đề; Website Direction và Master Strategy của hai website đều phù hợp.', basis: [] }); continue; }
    const keep = owners[0];
    const basis = [];
    for (const x of reads) {
      const c = x.r.cite;
      if (x === keep) {
        basis.push({ ref: c.website_direction, note: 'Website Direction' }, { ref: (c.master_strategy_directions[0] || c.master_strategy), note: 'Master Strategy' }, { ref: c.keyword_foundation, note: 'Keyword Foundation' });
      }
      basis.push({ ref: c.inventory[0], note: x === keep ? 'Đã có bài cùng chủ đề' : 'Chưa có bài cùng chủ đề' });
    }
    if (process.env.MOCK_PLANNING_FORGE_REF === '1') basis[0] = { ref: `wd:${keep.site.site_id}:999`, note: 'forged' };
    assessments.push({ key: d.key, decision: `keep_site:${keep.site.site_id}`, reason: `Website ${keep.site.site_id} đã có bài cùng chủ đề và đúng hướng Website Direction / Master Strategy.`, basis: basis.filter((b) => b.ref) });
  }
  return { assessments };
}

async function session(sessionId, s, payload) {
  const ctx = payload.context || {};
  const siteIds = ((ctx.foundation && ctx.foundation.sites) || []).map((x) => Number(x.site_id)).filter((x) => x > 0);
  const reads = [];
  for (const siteId of siteIds) {
    const r = process.env.MOCK_PLANNING_SKIP_TOOL === '1' || !s.mcp ? null : await mcpTool(sessionId, s.mcp, 'planning_context', { site_id: siteId });
    reads.push({ siteId, r });
  }
  const decided = reads.filter((x) => x.r && x.r.prepare_complete && x.r.market_research_approved && x.r.cite.master_strategy_directions.length);
  const share = decided.length ? Math.floor(100 / decided.length) : 0;
  const sites = reads.map((x) => {
    if (!decided.includes(x)) return { site_id: x.siteId, weight: 0, decision: 'insufficient', missing: x.r ? ['prepare_or_market_research'] : ['context_not_read'], direction: '', reason: 'Chưa đủ dữ liệu Prepare.' };
    const c = x.r.cite;
    const sources = [c.website_direction, c.master_strategy, c.master_strategy_directions[0], c.keyword_foundation, c.market_research].filter(Boolean);
    if (process.env.MOCK_PLANNING_FORGE_REF === '1') sources[0] = `wd:${x.siteId}:999`;
    return { site_id: x.siteId, weight: share + (x === decided[0] ? 100 - share * decided.length : 0), decision: 'decided', sources, direction: 'Theo Master Strategy', reason: 'Theo Website Direction và Keyword Foundation.' };
  });
  return {
    context_ref: (reads.find((x) => x.r) || { r: {} }).r.context_ref || ctx.context_ref || null,
    summary: 'Kế hoạch theo Prepare của từng website.',
    assessment: { strengths: [], weaknesses: [], growing_site_ids: [], declining_site_ids: [], opportunities: [], risks: [] },
    strategy: { cluster: 'Theo Master Strategy', short_term: '', medium_term: '', long_term: '', reasoning: 'Chỉ dùng dữ liệu planning_context.' },
    sites,
    child_plans: decided.length ? [{ group: 'new', title: 'Chủ đề Master Strategy', goal: 'Mở rộng chủ đề', topics: [], reason: 'Master Strategy',
      sites: decided.map((x) => ({ site_id: x.siteId, count: 1, topic_refs: [x.r.cite.master_strategy_directions[0]] })) }] : [],
  };
}

async function onRequest(msg) {
  const { id, method, params } = msg;
  const reply = (result) => send({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    return reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: true, close: true }, mcpCapabilities: { http: true }, promptCapabilities: { embeddedContext: true } }, authMethods: [], agentInfo: { name: 'mock-planning-agent', version: '1.0.0' } });
  }
  if (method === 'session/new') {
    const sessionId = `pl-sess-${sessions.size + 1}`;
    sessions.set(sessionId, { cancelled: false, mcp: (params.mcpServers || []).find((m) => m && m.type === 'http' && m.name === 'seo-ops-planning') || null });
    return reply({ sessionId, configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'mock-planning', options: [{ value: 'mock-planning', name: 'Mock Planning (không phải AI)' }] }] });
  }
  if (method === 'session/resume' || method === 'session/load' || method === 'session/set_config_option') return reply({ configOptions: [] });
  if (method === 'session/close') return reply({});
  if (method === 'session/cancel') { const s = sessions.get(params.sessionId); if (s) s.cancelled = true; return undefined; }
  if (method !== 'session/prompt') return id !== undefined ? reply({}) : undefined;

  const s = sessions.get(params.sessionId) || { mcp: null };
  const prompt = (params.prompt || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  const task = taskPayload(prompt);
  let out = {};
  if (task && task.kind === 'planning.duplicates') out = await duplicates(params.sessionId, s, task.payload);
  if (task && task.kind === 'planning.session') out = await session(params.sessionId, s, task.payload);
  text(params.sessionId, '```manager-task\n' + JSON.stringify(out) + '\n```');
  return reply({ stopReason: s.cancelled ? 'cancelled' : 'end_turn', usage: { inputTokens: Math.ceil(prompt.length / 4), outputTokens: 50 } });
}
