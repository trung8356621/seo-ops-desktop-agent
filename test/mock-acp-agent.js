'use strict';
/*
 * Mock ACP v1 agent for tests and the dev-only "Mock ACP" provider. NOT an AI: it replays a scripted turn.
 * Env: MOCK_REQUIRE_AUTH=1 → session/new fails with -32000; MOCK_NO_HTTP=1 → mcpCapabilities.http=false; MOCK_SILENT=1 → never answers.
 */
const readline = require('node:readline');
const { managerReply } = require('./mock-manager-script');
const { taskReply } = require('./mock-task-script');

const sessions = new Map();
let nextReq = 1000;
const pendingClient = new Map();

function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
function update(sessionId, u) { send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: u } }); }
function askClient(method, params) {
  const id = nextReq++;
  send({ jsonrpc: '2.0', id, method, params });
  return new Promise((resolve) => pendingClient.set(id, resolve));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function onRequest(msg) {
  const { id, method, params } = msg;
  const reply = (result) => send({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: 1,
        agentInfo: { name: 'mock-acp-agent', version: '0.0.1' },
        agentCapabilities: {
          loadSession: true,
          mcpCapabilities: { http: process.env.MOCK_NO_HTTP !== '1', sse: false },
          sessionCapabilities: { resume: {}, close: {} },
        },
        authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }],
      });
    case 'session/new': {
      if (process.env.MOCK_REQUIRE_AUTH === '1') return fail(-32000, 'Authentication required');
      const sessionId = `mock-${Math.random().toString(36).slice(2, 10)}`;
      sessions.set(sessionId, { turns: [], mcpServers: params.mcpServers, cwd: params.cwd, cancelled: false });
      return reply({ sessionId });
    }
    case 'session/resume': {
      if (!sessions.has(params.sessionId)) return fail(-32002, 'Resource not found');
      return reply({});
    }
    case 'session/load': {
      const s = sessions.get(params.sessionId);
      if (!s) return fail(-32002, 'Resource not found');
      for (const t of s.turns) update(params.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: t } });
      return reply({});
    }
    case 'session/prompt': {
      if (process.env.MOCK_CRASH_ON_PROMPT === '1') process.exit(17);
      if (process.env.MOCK_HANG_PROMPT === '1') return new Promise(() => {});
      const s = sessions.get(params.sessionId);
      if (!s) return fail(-32002, 'Resource not found');
      s.cancelled = false;
      const text = (params.prompt || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      if (process.env.MOCK_HANG_ON_TEXT && text.includes(process.env.MOCK_HANG_ON_TEXT)) return new Promise(() => {});
      const previous = s.turns.length;
      s.turns.push(text);
      const task = taskReply(text);
      if (task) {
        for (const chunk of task.match(/[\s\S]{1,400}/g)) {
          if (s.cancelled) return reply({ stopReason: 'cancelled' });
          update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chunk } });
          await sleep(2);
        }
        return reply({ stopReason: s.cancelled ? 'cancelled' : 'end_turn' });
      }
      const server = (s.mcpServers || [])[0];
      const siteHeader = server && (server.headers || []).find((h) => h.name === 'X-Site-Id');
      update(params.sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'internal reasoning must not reach the UI' } });
      update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'seo-ops: seo.site_list', kind: 'other', status: 'pending' });
      const allowed = await askClient('session/request_permission', {
        sessionId: params.sessionId,
        toolCall: { toolCallId: 't1', title: 'seo-ops: seo.site_list', rawInput: { server: 'seo-ops', tool: 'seo.site_list' } },
        options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
      });
      update(params.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: allowed.outcome.optionId === 'ok' ? 'completed' : 'failed' });
      update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 't2', title: 'run_command: cat .env', kind: 'execute', status: 'pending' });
      const shell = await askClient('session/request_permission', {
        sessionId: params.sessionId,
        toolCall: { toolCallId: 't2', title: 'run_command: cat .env', kind: 'execute' },
        options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
      });
      update(params.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 't2', status: shell.outcome.optionId === 'ok' ? 'completed' : 'failed' });
      const scripted = managerReply(text);
      if (scripted) {
        for (const chunk of scripted.match(/[\s\S]{1,400}/g)) {
          if (s.cancelled) return reply({ stopReason: 'cancelled' });
          update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chunk } });
          await sleep(2);
        }
        return reply({ stopReason: s.cancelled ? 'cancelled' : 'end_turn' });
      }
      const words = `Turn ${previous + 1} · site ${siteHeader ? siteHeader.value : '?'} · shell=${shell.outcome.optionId || shell.outcome.outcome} · previous turns ${previous}. ${text.includes('slow') ? 'slow '.repeat(40) : 'done'}`.split(' ');
      for (const w of words) {
        if (s.cancelled) return reply({ stopReason: 'cancelled' });
        update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: w + ' ' } });
        await sleep(text.includes('slow') ? 50 : 2);
      }
      update(params.sessionId, { sessionUpdate: 'usage_update', used: 1234, size: 100000 });
      return reply({ stopReason: s.cancelled ? 'cancelled' : 'end_turn' });
    }
    default:
      return fail(-32601, `Method not found: ${method}`);
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (process.env.MOCK_SILENT === '1') return; // never answers: client-side timeout test
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method && msg.id !== undefined) { onRequest(msg); return; }
  if (msg.method === 'session/cancel') {
    const s = sessions.get(msg.params.sessionId);
    if (s) s.cancelled = true;
    return;
  }
  if (msg.id !== undefined && pendingClient.has(msg.id)) {
    pendingClient.get(msg.id)(msg.result);
    pendingClient.delete(msg.id);
  }
});
rl.on('close', () => process.exit(0));
