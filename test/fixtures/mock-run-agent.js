'use strict';

/**
 * Mock ACP agent for the Agent Run (provider `mock-acp`): NOT a model. It behaves like OpenCode: it lists the tools of the
 * local MCP server, asks permission and calls them for real; the choices come from agent-run-brain.js.
 * Env: MOCK_RUN_SHELL=1 → also asks for a shell command first (must be refused).
 */
const readline = require('node:readline');
const { think } = require('./agent-run-brain');

const sessions = new Map();
let nextReq = 7000;
let seq = 0;
const pending = new Map();
const OPTIONS = [{ optionId: 'once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'reject', kind: 'reject_once', name: 'Reject' }];
const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const update = (sessionId, u) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: u } });
const ask = (method, params) => { const id = nextReq++; send({ jsonrpc: '2.0', id, method, params }); return new Promise((resolve) => pending.set(id, resolve)); };
const rpc = async (server, method, params) => (await (await fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }) })).json()).result;

async function allowed(sessionId, call) {
  update(sessionId, { sessionUpdate: 'tool_call', ...call });
  const a = await ask('session/request_permission', { sessionId, toolCall: call, options: OPTIONS });
  const ok = a && a.outcome && a.outcome.outcome === 'selected' && a.outcome.optionId === 'once';
  if (!ok) update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: call.toolCallId, status: 'failed' });
  return ok;
}

async function prompt(sessionId, text) {
  const s = sessions.get(sessionId);
  const names = (await rpc(s.mcp, 'tools/list', {})).tools.map((t) => t.name);
  if (process.env.MOCK_RUN_SHELL === '1') await allowed(sessionId, { toolCallId: `sh-${++seq}`, name: 'bash', title: 'dir', kind: 'execute', status: 'pending', locations: [], rawInput: { command: 'dir' } });
  const results = [];
  for (let i = 0; i < 12; i += 1) {
    const next = think(text, results);
    if (!next || next.type === 'final') { update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: next ? next.text : 'Tôi chưa hiểu.' } }); return; }
    const tool = next.type === 'ask' ? 'ask_person' : next.tool.replace(/\./g, '_');
    const args = next.type === 'ask' ? { question: next.text } : next.input;
    if (!names.includes(tool)) throw new Error(`no tool ${tool}`);
    const call = { toolCallId: `ar-${++seq}`, name: `${s.mcp.name}_${tool}`, title: `${s.mcp.name}_${tool}`, kind: 'other', status: 'pending', locations: [], rawInput: args };
    if (!(await allowed(sessionId, call))) return;
    const r = await rpc(s.mcp, 'tools/call', { name: tool, arguments: args });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: call.toolCallId, status: r.isError ? 'failed' : 'completed' });
    if (next.type === 'ask') return;
    results.push({ ...JSON.parse(r.content[0].text), cong_cu: next.tool });
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (!msg.method) { if (pending.has(msg.id)) { pending.get(msg.id)(msg.result || msg); pending.delete(msg.id); } return; }
  const reply = (result) => send({ jsonrpc: '2.0', id: msg.id, result });
  if (msg.method === 'initialize') reply({ protocolVersion: 1, agentInfo: { name: 'mock-run-agent', title: 'Mock run agent', version: '0.0.1' }, agentCapabilities: { mcpCapabilities: { http: true }, sessionCapabilities: { close: {} } }, authMethods: [] });
  else if (msg.method === 'session/new') { const sessionId = `ar-${sessions.size + 1}`; sessions.set(sessionId, { mcp: (msg.params.mcpServers || []).find((m) => m.type === 'http') }); reply({ sessionId }); } else if (msg.method === 'session/prompt') {
    const text = (msg.params.prompt || []).map((b) => b.text || '').join('\n');
    try { await prompt(msg.params.sessionId, text); reply({ stopReason: 'end_turn' }); } catch (e) { send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: String(e.message) } }); }
  } else if (msg.id !== undefined) reply({});
});
