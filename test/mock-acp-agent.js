'use strict';
/*
 * Mock ACP v1 agent for tests and the dev-only "Mock ACP" provider. NOT an AI: it replays a scripted turn.
 * Env (replay): MOCK_ABORT_ON_REJECT=1 → a task first asks to run a shell read and, when the client rejects it, ends the
 * turn with stopReason cancelled (Codex app-server: its only non-accept decision is `cancel`); MOCK_TASK_DELAY_MS=n →
 * per-chunk delay of task replies; MOCK_PID_FILE=path → writes this process pid there; MOCK_DUMP_PROMPT=path → writes
 * the received session/prompt blocks there; with MOCK_ABORT_ON_REJECT the shell read is skipped when the prompt carries
 * embedded resources (Codex-like) unless MOCK_SHELL_ANYWAY=1; MOCK_NO_EMBEDDED=1 → no embeddedContext capability.
 * MOCK_QUOTA_TEXT=text → every prompt is answered with that text only (Provider quota notice replay).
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

/** Discovered options only — mirrors Google ACP (model) and Codex (model + thought_level). */
function defaultConfigOptions() {
  return [
    {
      id: 'model', name: 'Model', category: 'model', type: 'select',
      currentValue: 'mock-model-high',
      options: [
        { value: 'mock-model-low', name: 'Mock Model (Low)' },
        { value: 'mock-model-high', name: 'Mock Model (High)' },
        { value: 'mock-model-max', name: 'Mock Model (Max)' },
      ],
    },
    {
      id: 'reasoning_effort', name: 'Reasoning effort', category: 'thought_level', type: 'select',
      currentValue: 'medium',
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ],
    },
  ];
}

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
          promptCapabilities: { embeddedContext: process.env.MOCK_NO_EMBEDDED !== '1' },
          sessionCapabilities: { resume: {}, close: {} },
        },
        authMethods: [
          { id: 'oauth-personal', name: 'Log in with Google' },
          { id: 'chat-gpt', name: 'ChatGPT' },
          { id: 'api-key', name: 'API Key' },
        ],
      });
    case 'authenticate': {
      const methodId = params && params.methodId;
      if (methodId === 'api-key' || methodId === 'gateway') return fail(-32602, 'API key auth disabled in mock');
      if (methodId !== 'oauth-personal' && methodId !== 'chat-gpt') return fail(-32602, `Unknown auth method ${methodId}`);
      return reply({});
    }
    case 'session/new': {
      if (process.env.MOCK_REQUIRE_AUTH === '1') return fail(-32000, 'Authentication required');
      const sessionId = `mock-${Math.random().toString(36).slice(2, 10)}`;
      const configOptions = defaultConfigOptions();
      sessions.set(sessionId, { turns: [], mcpServers: params.mcpServers, cwd: params.cwd, cancelled: false, configOptions });
      return reply({ sessionId, configOptions });
    }
    case 'session/resume': {
      const s = sessions.get(params.sessionId);
      if (!s) return fail(-32002, 'Resource not found');
      return reply({ configOptions: s.configOptions || defaultConfigOptions() });
    }
    case 'session/set_config_option': {
      const s = sessions.get(params.sessionId);
      if (!s) return fail(-32002, 'Resource not found');
      const opts = (s.configOptions || defaultConfigOptions()).map((o) => ({ ...o, options: o.options.map((v) => ({ ...v })) }));
      const hit = opts.find((o) => o.id === params.configId);
      if (!hit) return fail(-32602, `Unknown configId ${params.configId}`);
      const value = params.type === 'boolean' ? params.value : String(params.value);
      if (hit.type === 'select' && !hit.options.some((v) => v.value === value)) return fail(-32602, `Invalid value ${value}`);
      hit.currentValue = value;
      s.configOptions = opts;
      update(params.sessionId, { sessionUpdate: 'config_option_update', configOptions: opts });
      return reply({ configOptions: opts });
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
      if (process.env.MOCK_QUOTA_TEXT) {
        // Provider quota notice delivered as plain assistant text with a normal end of turn (Antigravity, B-KF-20).
        update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: process.env.MOCK_QUOTA_TEXT } });
        return reply({ stopReason: 'end_turn' });
      }
      const s = sessions.get(params.sessionId);
      if (!s) return fail(-32002, 'Resource not found');
      s.cancelled = false;
      const text = (params.prompt || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      if (process.env.MOCK_DUMP_PROMPT) require('node:fs').writeFileSync(process.env.MOCK_DUMP_PROMPT, JSON.stringify(params.prompt));
      const hasResources = (params.prompt || []).some((b) => b.type === 'resource');
      if (process.env.MOCK_HANG_ON_TEXT && text.includes(process.env.MOCK_HANG_ON_TEXT)) return new Promise(() => {});
      const previous = s.turns.length;
      s.turns.push(text);
      // A later turn of an Agent Run only brings new results: read together with the turns before it.
      const task = taskReply(text.includes('<ket_qua>') && !text.includes('<yeu_cau>') ? s.turns.join('\n') : text, s.cwd);
      if (task) {
        if (process.env.MOCK_ABORT_ON_REJECT === '1' && (!hasResources || process.env.MOCK_SHELL_ANYWAY === '1')) {
          update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 'x1', title: 'Get-Content -Raw ./input.json', kind: 'execute', status: 'pending' });
          const read = await askClient('session/request_permission', {
            sessionId: params.sessionId,
            toolCall: { toolCallId: 'x1', title: 'Get-Content -Raw ./input.json', kind: 'execute', rawInput: { command: 'Get-Content -Raw ./input.json', cwd: '.' } },
            options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }, { optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
          });
          if (read.outcome.optionId !== 'ok' && read.outcome.optionId !== 'always') return reply({ stopReason: 'cancelled' });
        }
        for (const chunk of task.match(/[\s\S]{1,400}/g)) {
          if (s.cancelled) return reply({ stopReason: 'cancelled' });
          update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chunk } });
          await sleep(Number(process.env.MOCK_TASK_DELAY_MS) || 2);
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

if (process.env.MOCK_PID_FILE) require('node:fs').writeFileSync(process.env.MOCK_PID_FILE, String(process.pid));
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
