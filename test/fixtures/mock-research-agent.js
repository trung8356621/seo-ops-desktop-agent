'use strict';

/**
 * Mock ACP research agent for Prepare Step 1.5 tests and the Electron E2E (provider `mock-acp`).
 * NOT a model: when the session has Desktop's research MCP server (seo-ops-research), it calls `web_search` and
 * `web_fetch` on it for real (asking for permission first, OpenCode-style tool name `<server>_<tool>`), and builds
 * a `market-research.agent-output.v1` answer only from the evidence rows in the prompt and the tool results, so
 * every number in it is traceable. Without the server it falls back to faked provider web tools (`search_web`).
 *
 * Env: MOCK_MR_INVALID_FIRST=1 → first research answer breaks a validator rule (tests the repair loop).
 *      MOCK_MR_DENY_TOOLS=1   → tool calls report failure even when allowed.
 *      MOCK_MR_QUOTA=1        → every prompt ends with an ACP error that looks like a quota failure.
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const sessions = new Map();
let nextReq = 5000;
let toolSeq = 0;
const pending = new Map();
const OPTIONS = [{ optionId: 'once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'reject', kind: 'reject_once', name: 'Reject' }];
const MOCK_URL = 'https://mock-market.example/vn/bao-cao-thi-truong-balo-2026';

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

async function tool(sessionId, name, rawInput) {
  const id = `mr-tool-${++toolSeq}`;
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId: id, name, title: name, kind: 'fetch', status: 'pending', locations: [], rawInput });
  const answer = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: id, name, title: name, kind: 'fetch', status: 'pending', locations: [], rawInput }, options: OPTIONS });
  const allowed = answer && answer.outcome && answer.outcome.outcome === 'selected' && answer.outcome.optionId === 'once';
  if (!allowed || process.env.MOCK_MR_DENY_TOOLS === '1') {
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'The user declined this tool call' } }] });
    return false;
  }
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'in_progress' });
  if (process.env.FAKE_JOB_ROOT) fs.appendFileSync(path.join(process.env.FAKE_JOB_ROOT, 'executed.log'), `${JSON.stringify({ id, name })}\n`);
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'mock result' } }] });
  return true;
}

/** Calls a tool of Desktop's research MCP server after the host allowed it; returns the result or null. */
async function mcpTool(sessionId, server, toolName, args) {
  const id = `mr-tool-${++toolSeq}`;
  const name = `${server.name}_${toolName}`;
  const call = { toolCallId: id, name, title: name, kind: 'other', status: 'pending', locations: [], rawInput: args };
  update(sessionId, { sessionUpdate: 'tool_call', ...call });
  const answer = await ask('session/request_permission', { sessionId, toolCall: call, options: OPTIONS });
  const allowed = answer && answer.outcome && answer.outcome.outcome === 'selected' && answer.outcome.optionId === 'once';
  if (!allowed || process.env.MOCK_MR_DENY_TOOLS === '1') {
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
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: id, status: out ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: out ? `ok ${out.source_ref}` : 'tool error' } }] });
  return out;
}

async function onRequest(msg) {
  const { id, method, params } = msg;
  const reply = (result) => send({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    return reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: true, close: true }, mcpCapabilities: { http: true }, promptCapabilities: { embeddedContext: true } }, authMethods: [], agentInfo: { name: 'mock-research-agent', version: '1.0.0' } });
  }
  if (method === 'session/new') {
    const sessionId = `mr-sess-${sessions.size + 1}`;
    sessions.set(sessionId, { turns: 0, cancelled: false, last: null, probe: null, mcp: (params.mcpServers || []).find((m) => m && m.type === 'http' && m.name === 'seo-ops-research') || null });
    return reply({ sessionId, configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'mock-research', options: [{ value: 'mock-research', name: 'Mock Research (không phải AI)' }] }] });
  }
  if (method === 'session/resume' || method === 'session/load') return reply({ configOptions: [] });
  if (method === 'session/set_config_option') return reply({ configOptions: [] });
  if (method === 'session/close') return reply({});
  if (method === 'session/cancel') { const s = sessions.get(params.sessionId); if (s) s.cancelled = true; return undefined; }
  if (method !== 'session/prompt') return id !== undefined ? reply({}) : undefined;

  const s = sessions.get(params.sessionId) || { turns: 0, last: null };
  sessions.set(params.sessionId, s);
  s.turns += 1;
  s.cancelled = false;
  const prompt = (params.prompt || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  if (process.env.MOCK_MR_QUOTA === '1') return send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'RESOURCE_EXHAUSTED: quota exceeded for model mock-research' } });
  let out;
  if (prompt.includes('MR_PROBE')) {
    const q = (/truy vấn:\s*"([^"]*)"/.exec(prompt) || [])[1] || 'thị trường';
    const searched = await tool(params.sessionId, 'search_web', { query: q });
    const fetched = searched ? await tool(params.sessionId, 'read_url_content', { url: MOCK_URL }) : false;
    s.probe = { searched, fetched };
    out = JSON.stringify({ results: searched ? 3 : 0, first_url: searched ? MOCK_URL : null, fetched });
  } else if (prompt.includes('<<<API_DISCOVERY_TASK')) {
    // Capability discovery (documentation only). Reads the first documentation page when web_fetch is exposed,
    // proposes one new operation and one invalid one (Desktop must drop it before the single post).
    const task = JSON.parse(/<<<API_DISCOVERY_TASK\n([\s\S]*?)\nAPI_DISCOVERY_TASK>>>/.exec(prompt)[1]);
    let read = null;
    if (s.mcp && (task.documentation || []).length) read = await mcpTool(params.sessionId, s.mcp, 'web_fetch', { url: task.documentation[1] || task.documentation[0] });
    let searched = null;
    if (s.mcp && process.env.MOCK_DISCOVERY_TRY_SEARCH === '1') searched = await mcpTool(params.sessionId, s.mcp, 'web_search', { query: 'serpapi trends' });
    out = JSON.stringify({ contract: 'seo-ops.api-capability-discovery.v1', proposals: [
      { capability: 'trend_tool', operation: 'google_trends:GEO_MAP', reason: `MOCK: tài liệu Google Trends có data_type GEO_MAP${read ? ' (đã đọc trang)' : ''}.`, doc_url: task.documentation[1] || task.documentation[0] },
      { capability: 'competitor_discovery', operation: 'derived:serp_domains', reason: 'MOCK: không được đề xuất derived.' },
    ], summary: `MOCK discovery; web_search ${searched ? 'được phép (SAI)' : 'không có'}.` });
  } else if (prompt.includes('MR_SERP_AUDIT_REPAIR')) {
    // MOCK_SERP_AGENT_BAD=2 → the repair is wrong too (the run must fail as invalid output, evidence kept).
    out = process.env.MOCK_SERP_AGENT_BAD === '2' ? JSON.stringify({ contract: 'seo-ops.market-research-serp-audit.v1', findings: [] }) : JSON.stringify(s.serpGood || {});
  } else if (prompt.includes('<<<MR_SERP_AUDIT_ITEMS')) {
    // Agent Quick Audit (serp_search only). Deterministic: reuse a stored query first, then GSC queries, then
    // synthetic ones; MOCK_SERP_AGENT_QUERIES = how many queries to try (default 1). MOCK_SERP_AGENT_BAD=1 → the
    // first answer cites an unknown ref (tests the repair turn).
    const items = JSON.parse(/<<<MR_SERP_AUDIT_ITEMS\n([\s\S]*?)\nMR_SERP_AUDIT_ITEMS>>>/.exec(prompt)[1]);
    const n = Number(process.env.MOCK_SERP_AGENT_QUERIES || 1);
    const pool = [...(items.existing || []).map((e) => e.query), ...(items.gsc_queries || []), ...Array.from({ length: 6 }, (_, i) => `mock serp query ${i + 1}`)];
    const chosen = [...new Set(pool)].slice(0, n);
    const queries = [];
    for (const q of chosen) {
      const r = s.mcp ? await mcpTool(params.sessionId, s.mcp, 'serp_search', { query: q, reason: `kiểm chứng ${items.findings.map((f) => f.finding).join(', ')}` }) : null;
      queries.push({ query: q, findings: items.findings.map((f) => f.finding), reason: 'mock', source_ref: r ? r.source_ref : null, result: r });
    }
    const got = queries.filter((q) => q.result);
    // MOCK_SERP_AGENT_HANG=1 → after the searches the agent never answers (cancel / deadline tests).
    if (process.env.MOCK_SERP_AGENT_HANG === '1') await new Promise((r) => setTimeout(r, 120000));
    // trend_search (shared layer, when Desktop exposes it): one TIMESERIES request for the trend findings.
    const trendFindings = items.findings.filter((f) => f.capability === 'trend_tool');
    let trend = null;
    if ((items.tools || []).includes('trend_search') && trendFindings.length && s.mcp && process.env.MOCK_TREND_AGENT !== '0') {
      const tq = (items.existing_trends || []).map((e) => e.query)[0] || (items.gsc_queries || [])[0] || 'balo';
      const r = await mcpTool(params.sessionId, s.mcp, 'trend_search', { query: tq, reason: `xu hướng cho ${trendFindings.map((f) => f.finding).join(', ')}`, data_type: 'TIMESERIES' });
      queries.push({ query: tq, findings: trendFindings.map((f) => f.finding), reason: 'mock trends', source_ref: r ? r.source_ref : null });
      trend = r;
    }
    const good = { contract: 'seo-ops.market-research-serp-audit.v1', queries: queries.map(({ result, ...q }) => q), findings: items.findings.map((f) => {
      const isTrend = f.capability === 'trend_tool';
      const obs = isTrend
        ? (trend ? [{ text: `MOCK: chỉ số quan tâm tương đối của "${trend.query}" cao nhất ${trend.series && trend.series.peak ? trend.series.peak.date : '?'} (tương đối, không phải volume).`, evidence_refs: [trend.source_ref] }] : [])
        : (got.length ? [{ text: `MOCK: top organic cho "${got[0].query}" gồm ${(got[0].result.organic || []).slice(0, 2).map((o) => o.domain).join(', ') || '—'}.`, evidence_refs: [got[0].source_ref] }] : []);
      return { finding: f.finding, observations: obs, sufficiency: obs.length ? 'sample' : 'none', remaining_gaps: [isTrend ? 'Trends là chỉ số tương đối của một truy vấn; chưa có volume.' : 'Chỉ là mẫu vài truy vấn; chưa có volume và xu hướng.'] };
    }), notes: 'MOCK — không phải AI thật.' };
    s.serpGood = good;
    if (process.env.MOCK_SERP_AGENT_BAD === '2') out = 'không phải JSON';
    else if (process.env.MOCK_SERP_AGENT_BAD === '1' && got.length) { const bad = JSON.parse(JSON.stringify(good)); bad.findings[0].observations[0].evidence_refs = ['SERP-deadbeef']; out = JSON.stringify(bad); } else out = JSON.stringify(good);
  } else if (prompt.includes('<<<MR_QUALITY_ITEMS')) {
    // Self-check before submit: narrows each flagged finding (no numbers added). MOCK_QUALITY=garbage → unusable answer;
    // =promote → tries to raise the claim (the host must refuse it).
    const items = JSON.parse(/<<<MR_QUALITY_ITEMS\n([\s\S]*?)\nMR_QUALITY_ITEMS>>>/.exec(prompt)[1]);
    if (process.env.MOCK_QUALITY === 'garbage') out = 'không phải JSON';
    else out = JSON.stringify({ revisions: items.map((it) => ({ finding: it.finding, statement: 'Trong mẫu đã đọc có tín hiệu này; chưa đủ bằng chứng để kết luận cho thị trường.', claim_type: process.env.MOCK_QUALITY === 'promote' ? 'verified_fact' : (it.claim_type === 'verified_fact' ? 'inference' : it.claim_type), confidence: 'low', evidence_refs: it.evidence_refs })) });
  } else if (prompt.includes('<<<MR_QUALITY_REVIEW_ITEMS')) {
    // Group self-review of a draft. MOCK_QUALITY_WITHDRAW=<finding> → that one is proposed for withdrawal;
    // MOCK_QUALITY_STUBBORN=<finding> → that one is kept although it over-claims.
    const items = JSON.parse(/<<<MR_QUALITY_REVIEW_ITEMS\n([\s\S]*?)\nMR_QUALITY_REVIEW_ITEMS>>>/.exec(prompt)[1]);
    // MOCK_QUALITY_ANSWERS=<file> → the answers a real Agent gave earlier, repeated as they are (also when asked to correct).
    const saved = process.env.MOCK_QUALITY_ANSWERS ? new Map(JSON.parse(require('node:fs').readFileSync(process.env.MOCK_QUALITY_ANSWERS, 'utf8')).audits.map((a) => [a.finding, a])) : null;
    const good = { contract: 'seo-ops.market-research-audit.v1', audits: items.map((it) => {
      if (saved && saved.has(it.finding)) return saved.get(it.finding);
      if (it.finding === process.env.MOCK_QUALITY_WITHDRAW) return { finding: it.finding, verdict: 'withdrawn', reasoning: 'MOCK: trùng với phát hiện pháp lý khác.', evidence_refs: [], affects: [] };
      if (!((it.signals || []).length || (it.numbers || []).length) || it.finding === process.env.MOCK_QUALITY_STUBBORN) return { finding: it.finding, verdict: 'upheld', reasoning: 'MOCK: đúng mức.', evidence_refs: it.refs, affects: [] };
      return { finding: it.finding, verdict: 'revised', revised_statement: 'Trong mẫu đã đọc có tín hiệu này; chưa đủ bằng chứng để kết luận cho thị trường.', revised_claim_type: it.claim_type === 'assumption' ? 'assumption' : 'inference', revised_confidence: 'low', reasoning: 'MOCK: thu hẹp kết luận theo bằng chứng.', evidence_refs: it.refs, affects: [] };
    }) };
    s.auditGood = good;
    out = JSON.stringify(good);
  } else if (prompt.includes('<<<MR_SUMMARY_ITEMS')) {
    // Summary sync: the first sentence of every finding, plus one figure no finding states (the host drops it).
    // MOCK_SUMMARY_ANSWERS=<file> → the replies [first, correction] a real Agent gave, as they are.
    const { sections } = JSON.parse(/<<<MR_SUMMARY_ITEMS\n([\s\S]*?)\nMR_SUMMARY_ITEMS>>>/.exec(prompt)[1]);
    const line = (x) => (x.findings.length ? x.findings.map((f) => ({ t: f.s.split(/(?<=[.!?])\s/)[0].replace(/[.;]?$/, '.'), f: [f.n] })) : [{ t: 'Mục này còn thiếu bằng chứng.', f: [] }]);
    s.summaryReplies = process.env.MOCK_SUMMARY_ANSWERS ? JSON.parse(require('node:fs').readFileSync(process.env.MOCK_SUMMARY_ANSWERS, 'utf8')) : null;
    const good = { summary: [{ t: 'MOCK tóm tắt theo phát hiện hiện tại.', f: [1] }, { t: 'Thị trường đạt 987654 đơn.', f: [1] }], sections: Object.fromEntries(sections.filter((x) => x.rewrite).map((x) => [x.section, line(x)])) };
    out = process.env.MOCK_SUMMARY === 'garbage' ? 'không phải JSON' : JSON.stringify(s.summaryReplies ? s.summaryReplies[0] : good);
  } else if (prompt.startsWith('MR_SUMMARY_REPAIR')) {
    out = JSON.stringify((s.summaryReplies && s.summaryReplies[1]) || {});
  } else if (prompt.includes('MR_QUALITY_REPAIR')) {
    // Correction turn: only the named findings, narrowed. A stubborn one, and saved answers (unless first_only), stay as they were.
    const saved = process.env.MOCK_QUALITY_ANSWERS ? JSON.parse(require('node:fs').readFileSync(process.env.MOCK_QUALITY_ANSWERS, 'utf8')) : { audits: [] };
    const keep = new Set([process.env.MOCK_QUALITY_STUBBORN, ...(saved.first_only ? [] : saved.audits.map((a) => a.finding))]);
    const keys = [...prompt.matchAll(/^- ([a-z_]+\/[^\s:]+):/gm)].map((m) => m[1]);
    out = JSON.stringify({ audits: ((s.auditGood || {}).audits || []).filter((a) => keys.includes(a.finding)).map((a) => (keep.has(a.finding) ? a : { ...a, verdict: 'revised', revised_statement: 'Trong mẫu đã đọc có tín hiệu này; chưa đủ bằng chứng để kết luận cho thị trường.', revised_claim_type: a.revised_claim_type || 'inference', revised_confidence: 'low' })) });
  } else if (prompt.includes('MR_AUDIT_REPAIR')) {
    out = JSON.stringify(s.auditGood || s.last || {});
  } else if (prompt.includes('<<<MR_AUDIT_ITEMS')) {
    // Selective counterargument audit (no tools). Deterministic: an objection mentioning "giữ" is rejected (upheld);
    // otherwise the finding is downgraded to an inference citing only refs it was given (first source + CTX items).
    // MOCK_MR_AUDIT_BAD_REF=1 → first answer cites an unknown ref (tests the audit repair turn).
    const items = JSON.parse(/<<<MR_AUDIT_ITEMS\n([\s\S]*?)\nMR_AUDIT_ITEMS>>>/.exec(prompt)[1]);
    const good = { contract: 'seo-ops.market-research-audit.v1', audits: items.map((it) => {
      // Evidence re-audit (MR_EVIDENCE_REAUDIT): judged on the new stored evidence. MOCK_EVIDENCE_AUDIT=needs → names a
      // gap only; =nocite → raises the claim type citing old sources only (the host must refuse it).
      if (Array.isArray(it.new_evidence)) {
        const ne = it.new_evidence;
        const gaps = ['Chưa có mẫu cho các nhóm từ khóa còn lại của cụm.'];
        if (process.env.MOCK_EVIDENCE_AUDIT === 'needs') return { finding: it.finding, verdict: 'needs_evidence', reasoning: 'Mẫu mới chỉ phủ một truy vấn; chưa đủ để đổi kết luận.', evidence_refs: ne.slice(0, 1), remaining_gaps: gaps, affects: [] };
        const old = (it.refs || []).filter((r) => !ne.includes(r) && !/^CTX/.test(r)).slice(0, 1);
        const cite = process.env.MOCK_EVIDENCE_AUDIT === 'nocite' ? old : ne.slice(0, 2);
        return { finding: it.finding, verdict: 'revised', revised_statement: 'Mẫu kết quả tìm kiếm đã lưu cho thấy một phần bức tranh của phát hiện này; đây là mẫu nhỏ, chưa đại diện toàn thị trường.', revised_claim_type: 'inference', revised_confidence: 'low', reasoning: 'Bằng chứng mới trực tiếp cho thấy một phần nội dung, đủ cho một nhận định có giới hạn.', evidence_refs: cite, remaining_gaps: gaps, affects: [] };
      }
      const refs = (it.refs || []).filter((r) => !/^CTX/.test(r)).slice(0, 1).concat((it.refs || []).filter((r) => /^CTX/.test(r)).slice(0, 2));
      if (/giữ/i.test(it.objection)) return { finding: it.finding, verdict: 'upheld', reasoning: 'Bằng chứng gốc vẫn ủng hộ kết luận; phản biện không đưa nguồn mâu thuẫn.', evidence_refs: refs.slice(0, 1), affects: [] };
      return { finding: it.finding, verdict: 'revised', revised_statement: `${String(it.statement).replace(/\d[\d.,]*\s?%?/g, '').trim()} (chỉ là nhận định sau phản biện, cần kiểm chứng thêm)`, revised_claim_type: 'inference', revised_confidence: 'low', reasoning: `Phản biện hợp lý: ${String(it.objection).slice(0, 120)}`, evidence_refs: refs, affects: [] };
    }) };
    s.auditGood = good;
    if (process.env.MOCK_MR_AUDIT_BAD_REF === '1' && !s.auditBroke) {
      s.auditBroke = true;
      const bad = JSON.parse(JSON.stringify(good));
      bad.audits[0].evidence_refs = ['WEB-999'];
      out = JSON.stringify(bad);
    } else out = JSON.stringify(good);
  } else if (prompt.includes('MR_REPAIR')) {
    out = JSON.stringify(s.good || s.last || {});
  } else if (prompt.includes('<<<MR_INPUT')) {
    const input = JSON.parse(/<<<MR_INPUT\n([\s\S]*?)\nMR_INPUT>>>/.exec(prompt)[1]);
    const verified = ((/Chức năng đã kiểm chứng cho phiên này: ([^\n.]*)/.exec(prompt) || [])[1] || '').split(',').map((x) => x.trim()).filter(Boolean);
    let web = false;
    if (verified.includes('web_search') && s.mcp) {
      const search = await mcpTool(params.sessionId, s.mcp, 'web_search', { query: `báo giá may balo theo yêu cầu ${input.input && input.input.research_market ? input.input.research_market : ''}`.trim() });
      const target = search && search.results.find((x) => !x.own_site);
      const page = target ? await mcpTool(params.sessionId, s.mcp, 'web_fetch', { url: target.url, focus: 'giá' }) : null;
      web = search ? { search, page } : false;
    } else if (verified.includes('web_search')) web = await tool(params.sessionId, 'search_web', { query: `giá ${input.input && input.input.cluster ? input.input.cluster.name : ''} 2026` });
    const good = build(input, prompt, verified, web);
    s.good = good;
    if ((process.env.MOCK_MR_INVALID_FIRST === '1' || String(input.input && input.input.owner_notes || '').includes('MOCK_INVALID_FIRST')) && !s.brokeOnce) {
      s.brokeOnce = true;
      const bad = JSON.parse(JSON.stringify(good));
      bad.sections.market_trends.findings = [{ key: 'trend.unsourced', statement: 'Nhu cầu tăng mạnh.', claim_type: 'verified_fact', evidence_refs: [] }];
      out = JSON.stringify(bad);
    } else out = JSON.stringify(good);
  } else {
    out = 'Mock research agent: không có nhiệm vụ.';
  }
  s.last = out.startsWith('{') ? JSON.parse(out) : s.last;
  text(params.sessionId, out);
  return reply({ stopReason: s.cancelled ? 'cancelled' : 'end_turn', usage: { inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.ceil(out.length / 4) } });
}

/** Evidence rows from the prompt packets: `<REF>#<n> k=v; k=v`. */
function rowsFrom(prompt) {
  const by = {};
  for (const line of prompt.split('\n')) {
    const m = /^((?:IMP|SYS)-[A-Za-z0-9-]+)#(\d+) (.*)$/.exec(line);
    if (!m) continue;
    const row = {};
    for (const kv of m[3].split('; ')) { const i = kv.indexOf('='); if (i > 0) row[kv.slice(0, i)] = kv.slice(i + 1); }
    (by[m[1]] = by[m[1]] || []).push(row);
  }
  return by;
}

function build(input, prompt, verified, web) {
  const rows = rowsFrom(prompt);
  const imports = input.imported_data || [];
  const cluster = (input.input && input.input.cluster) || {};
  const siteIds = cluster.site_ids || [];
  const sysGsc = (input.citable_sources || []).find((s) => /^SYS-GSC-\d+$/.test(s.ref));
  const date = input.research_date;
  const byType = (re) => imports.find((d) => re.test(`${d.title} ${d.tool}`) && rows[d.source_ref]);
  const kw = imports.find((d) => rows[d.source_ref] && rows[d.source_ref].some((r) => r.keyword && r.volume));
  const comp = imports.find((d) => rows[d.source_ref] && rows[d.source_ref].some((r) => r.domain && (r.common_keywords || r.organic_traffic)));
  const missing = (key, what, capability, why) => ({ key, statement: `Chưa có bằng chứng: ${what}.`, claim_type: 'missing_evidence', confidence: 'low', evidence_refs: [], missing: { what, why, how_to_obtain: capability ? `Kết nối/kiểm chứng ${capability} hoặc nhập báo cáo tương ứng.` : 'Nhập báo cáo tương ứng.', capability } });
  const sections = {};
  const sources = [];
  const desktopWeb = web && web.search ? web : null;
  if (web && !desktopWeb) sources.push({ ref: 'W1', source_type: 'web', capability: 'web_search', url: 'https://mock-market.example/vn/bao-cao-thi-truong-balo-2026', title: 'Báo cáo thị trường (MOCK — không phải nguồn thật)', publisher: 'mock-market.example', retrieved_at: new Date().toISOString(), published_at: date, market: 'VN', excerpt: 'MOCK: giá bán phổ biến 450.000 đ – 1.200.000 đ.' });
  // A web source the agent declares on its own (never retrieved through Desktop): the host must drop it.
  if (desktopWeb) sources.push({ ref: 'W9', source_type: 'web', capability: 'web_search', url: 'https://invented.example/', title: 'Nguồn tự khai (không qua công cụ)', retrieved_at: new Date().toISOString(), excerpt: 'không có thật' });
  const ext = (prompt.match(/^- (EXT-\d+) /gm) || []).map((l) => l.slice(2).trim());

  if (kw) {
    const top = rows[kw.source_ref].filter((r) => r.keyword && r.volume).sort((a, b) => Number(b.volume) - Number(a.volume))[0];
    sections.market_demand = { summary: `Nhu cầu đo từ ${kw.title} (thu thập ${kw.collected_at}).`, findings: [{ key: 'demand.top-keyword', statement: `Từ khóa "${top.keyword}" có ${top.volume} lượt tìm/tháng theo ${kw.title} (thu thập ${kw.collected_at}).`, claim_type: 'verified_fact', confidence: 'medium', evidence_refs: [kw.source_ref], data: { keyword: top.keyword, volume: Number(top.volume) } }] };
    const intents = {};
    for (const r of rows[kw.source_ref]) if (r.intent) intents[r.intent] = (intents[r.intent] || 0) + 1;
    const ik = Object.keys(intents).sort((a, b) => intents[b] - intents[a])[0];
    sections.search_intent = { findings: [ik ? { key: 'intent.dominant', statement: `Ý định "${ik}" chiếm nhiều nhất trong các từ khóa tiêu biểu đã nhập (${intents[ik]} từ khóa).`, claim_type: 'inference', confidence: 'medium', evidence_refs: [kw.source_ref], data: intents } : missing('intent.unknown', 'phân loại ý định tìm kiếm', 'serp_snapshot', 'Dữ liệu nhập không có cột intent')] };
  } else {
    sections.market_demand = { findings: [missing('demand.volume', 'volume tìm kiếm thị trường', 'keyword_volume_tool', 'Không có dataset từ khóa và không có công cụ volume trực tiếp')] };
    sections.search_intent = { findings: [missing('intent.unknown', 'phân loại ý định tìm kiếm', 'serp_snapshot', 'Không có dữ liệu từ khóa')] };
  }
  if (desktopWeb) {
    const others = desktopWeb.search.results.filter((r) => !r.own_site).map((r) => r.domain);
    sections.competitors = { findings: [{ key: 'competitor.web-results', statement: `Kết quả tìm kiếm có các xưởng khác ngoài website của Owner: ${[...new Set(others)].join(', ')}.`, claim_type: 'verified_fact', confidence: 'medium', evidence_refs: [desktopWeb.search.source_ref] }] };
  }
  if (comp && !desktopWeb) {
    const top = rows[comp.source_ref].filter((r) => r.domain).sort((a, b) => Number(b.common_keywords || 0) - Number(a.common_keywords || 0))[0];
    sections.competitors = { findings: [{ key: 'competitor.top-overlap', statement: `${top.domain} trùng ${top.common_keywords} từ khóa với website theo ${comp.title} (thu thập ${comp.collected_at}).`, claim_type: 'verified_fact', confidence: 'medium', evidence_refs: [comp.source_ref], data: { domain: top.domain, common_keywords: Number(top.common_keywords) } }] };
  } else if (!desktopWeb) sections.competitors = { findings: [missing('competitor.list', 'danh sách đối thủ organic', 'competitor_traffic_tool', 'Không có dataset đối thủ')] };
  const price = desktopWeb && desktopWeb.page ? /từ ([\d.]+ đ) đến ([\d.]+ đ)/.exec(desktopWeb.page.text) : null;
  sections.products_pricing = price
    ? { findings: [{ key: 'pricing.published', statement: `${desktopWeb.page.title} công bố giá từ ${price[1]} đến ${price[2]} mỗi chiếc.`, claim_type: 'verified_fact', confidence: 'medium', evidence_refs: [desktopWeb.page.source_ref] }] }
    : web && !desktopWeb
      ? { findings: [{ key: 'pricing.range', statement: 'Nguồn web (MOCK) nêu giá bán phổ biến 450.000 đ – 1.200.000 đ.', claim_type: 'verified_fact', confidence: 'low', evidence_refs: ['W1'] }] }
      : ext.length
        ? { findings: [{ key: 'pricing.imported', statement: 'Bằng chứng ngoài do Owner nhập có thông tin giá cần đối chiếu.', claim_type: 'inference', confidence: 'low', evidence_refs: [ext[0]] }] }
        : { findings: [missing('pricing.range', 'khoảng giá thị trường', 'web_fetch', 'Không có công cụ đọc web')] };
  sections.customer_segments = { findings: [{ key: 'segment.assumed', statement: 'Giả định: nhóm mua chính là khách mua lẻ trực tuyến; cần xác nhận bằng khảo sát hoặc dữ liệu bán hàng.', claim_type: 'assumption', confidence: 'low', evidence_refs: [] }] };
  sections.seasonality = { findings: [missing('season.peaks', 'đỉnh mùa vụ theo tháng', 'trend_tool', 'Không có công cụ xu hướng')] };
  sections.market_trends = { findings: [missing('trend.direction', 'xu hướng thị trường 12 tháng', 'trend_tool', 'Không có công cụ xu hướng')] };
  sections.opportunities = { findings: [sections.market_demand.findings[0].claim_type === 'verified_fact'
    ? { key: 'opportunity.top-keyword', statement: 'Có khả năng đây là cụm nhu cầu nên ưu tiên nội dung trước.', claim_type: 'inference', confidence: 'medium', evidence_refs: ['market_demand/demand.top-keyword'] }
    : missing('opportunity.unknown', 'cơ hội dựa trên nhu cầu', 'keyword_volume_tool', 'Thiếu nhu cầu')] };
  sections.opportunities.findings[0].site_ids = siteIds; // cluster-wide (scope metadata)
  sections.content_gaps = { findings: [sysGsc && siteIds.length
    ? { key: 'gap.gsc-coverage', statement: 'Dữ liệu GSC của website cho thấy phạm vi truy vấn hiện có; đối chiếu với từ khóa nhập để tìm khoảng trống.', claim_type: 'inference', confidence: 'low', evidence_refs: [sysGsc.ref], site_ids: [siteIds[0]] }
    : missing('gap.coverage', 'độ phủ truy vấn hiện tại', 'gsc', 'GSC chưa có dữ liệu')] };
  sections.business_implications = { findings: [{ key: 'implication.priority', statement: 'Nhận định: ưu tiên nội dung theo cụm nhu cầu đã có bằng chứng, chưa đặt mục tiêu số cho các mục thiếu bằng chứng.', claim_type: 'inference', confidence: 'low', evidence_refs: ['opportunities/' + sections.opportunities.findings[0].key] }] };
  // MOCK_SERP_GAP (Owner note, tests only): one extra finding that needs a SERP snapshot (tool readiness tests).
  if (String(input.input && input.input.owner_notes || '').includes('MOCK_SERP_GAP')) {
    sections.search_intent = { ...(sections.search_intent || {}), findings: [...((sections.search_intent && sections.search_intent.findings) || []), missing('intent.serp-features', 'tính năng SERP (People Also Ask, Local Pack, quảng cáo) cho truy vấn chính', 'serp_snapshot', 'Không có công cụ SERP')] };
  }
  const used = ['imported_research', ...(sysGsc ? ['gsc'] : []), ...(web && !desktopWeb ? ['web_search'] : [])].filter((c) => verified.includes(c) || c === 'imported_research');
  return {
    contract: 'market-research.agent-output.v1',
    session_ref: input.session_ref,
    research_date: date,
    language: 'vi',
    summary: `MOCK — nghiên cứu tổng hợp từ ${imports.length} dataset nhập${web ? ' và 1 nguồn web giả lập' : ''}; các mục thiếu bằng chứng được ghi rõ.`,
    sections,
    sources,
    capabilities_used: used,
    capabilities_missing: ['trend_tool', ...(web ? [] : ['web_search', 'web_fetch'])],
  };
}
