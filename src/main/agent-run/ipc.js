'use strict';

const { AgentRunService } = require('./service');
const { ServerRuns } = require('./server-run');
const { runStores } = require('./store');
const { jsonPlanner } = require('./planner-json');
const { mcpPlanner, runAgentFactory } = require('./planner-mcp');
const { TRANSPORTS, plannerRouter } = require('./planner-router');
const { plannerFromEnv } = require('./planner-mock');
const { guarded } = require('./privacy');
const { CONSTRAINTS } = require('../../shared/agent-run-contract');

const bad = (what) => { throw Object.assign(new Error(`invalid ${what}`), { kind: 'invalid_input' }); };
const match = (v, re, what) => (typeof v === 'string' && re.test(v) ? v : bad(what));
const runId = (v) => match(v, /^run_[A-Za-z0-9_-]{6,80}$/, 'run id');
const stepId = (v) => match(v, /^s\d{1,3}$/, 'step id');
const itemKeys = (v) => (Array.isArray(v) && v.length > 0 && v.length <= 500 && v.every((k) => typeof k === 'string' && /^[a-z][a-z0-9_-]{0,40}$/i.test(k)) ? [...new Set(v)] : bad('selection'));
const actionHash = (v) => match(v, /^[0-9a-f]{64}$/, 'action hash');

/** One order as the screen sends it. `text` may be left out only when the order of an earlier Run is run again. */
function order(req) {
  const r = req && typeof req === 'object' ? req : bad('request');
  if (r.text != null && (typeof r.text !== 'string' || r.text.length > 8000)) bad('text');
  if (r.input_mode != null && !['text', 'voice'].includes(r.input_mode)) bad('input mode');
  // A prohibition is never dropped because it came in a wrong shape.
  if (r.constraints != null && !(Array.isArray(r.constraints) && r.constraints.length <= 20 && r.constraints.every((c) => typeof c === 'string'))) bad('constraints');
  if (r.screen_context != null && (typeof r.screen_context !== 'object' || JSON.stringify(r.screen_context).length > 200000)) bad('screen context');
  if (r.review_send != null && typeof r.review_send !== 'boolean') bad('review');
  return {
    text: r.text || '', review_send: r.review_send === true, input_mode: r.input_mode || 'text', constraints: r.constraints || [], screen_context: r.screen_context || null,
    ...(r.provider != null ? { provider: match(r.provider, /^[a-z0-9][a-z0-9-]{0,63}$/, 'provider') } : {}),
  };
}

const sendNo = (v) => (Number.isInteger(v) && v > 0 && v <= 500 ? v : bad('send number'));

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * The planner of the app: local rules, then the provider chosen for the order. Real models answer only with
 * DESKTOP_AGENT_RUN_AI=1. The mock provider exists only in test mode; DESKTOP_AGENT_RUN_MOCK_AGENT (a .js ACP agent, tests
 * only) makes it call the tools itself, like OpenCode, instead of answering in JSON, like Claude.
 */
function modelPlanner({ models, env }) {
  const { runTask, agentDir, model, today = localDay } = models;
  const file = env.DESKTOP_AGENT_RUN_MOCK_AGENT;
  const mockAgentPath = file && /\.js$/i.test(file) && require('node:fs').existsSync(file) ? file : null;
  const createAgent = runAgentFactory({ baseDir: agentDir, mockAgentPath });
  const planners = Object.fromEntries(Object.entries(TRANSPORTS).map(([provider, t]) => {
    const deps = { provider, label: t.label, today };
    // No planner that calls a model exists outside the Shield (privacy.js).
    return [provider, guarded(t.transport === 'json' || (t.mock && !mockAgentPath) ? jsonPlanner({ ...deps, runTask }) : mcpPlanner({ ...deps, createAgent, model }), t.label)];
  }));
  return plannerRouter({ planners, ai: env.DESKTOP_AGENT_RUN_AI === '1' });
}

/** Registers the `agentRun:*` IPC channels (allowlisted, validated). Off by default: only `tools` answers, with enabled: false. */
function registerAgentRunIpc({ handle, adapter, storeFactory, tx, profileId, emit, models = {}, env = process.env }) {
  const enabled = env.DESKTOP_AGENT_COMMAND_DOCK === '1' && typeof adapter.businessTools === 'function';
  // DESKTOP_AGENT_RUN_MOCK_PLANNER (tests/E2E only): a .json script instead of the local rules. No real AI.
  const mock = enabled ? plannerFromEnv(env.DESKTOP_AGENT_RUN_MOCK_PLANNER) : null;
  // What SEO-OPS keeps of a Run (P17). An adapter without it: as before, reading with the key.
  // DESKTOP_AGENT_RUN_WRITE=1: the Agent may also propose writes. Without it those tools do not exist and every Run is registered as reading only.
  const write = env.DESKTOP_AGENT_RUN_WRITE === '1';
  const server = enabled && typeof adapter.agentRuns === 'function' ? new ServerRuns({ level: () => (write ? 1 : 0), workflow: (...args) => adapter.workflow(...args), runs: (...args) => adapter.agentRuns(...args) }) : null;
  const service = enabled ? new AgentRunService({
    tools: () => adapter.businessTools().filter((t) => write || !t.propose), planner: mock || modelPlanner({ models, env }), sites: () => adapter.sites().map((s) => ({ site_id: s.site_id, domain: s.domain })), profileId,
    stores: runStores({ product: adapter.id, storeFactory, tx }), call: (...args) => adapter.workflow(...args), server, emit,
  }) : null;
  const on = () => service || (() => { throw Object.assign(new Error('Phần ra lệnh cho Agent chưa được bật.'), { kind: 'unsupported' }); })();

  handle('agentRun:tools', () => ({ enabled, planner: service ? service.planner.id : null, tools: service ? service.catalog() : [], constraints: Object.entries(CONSTRAINTS).map(([id, c]) => ({ id, label: c.label })) }));
  handle('agentRun:list', (o) => on().list({ threadId: o && o.thread_id != null ? match(o.thread_id, /^thr_[A-Za-z0-9_-]{6,80}$/, 'thread id') : null }));
  handle('agentRun:get', (id) => on().get(runId(id)));
  handle('agentRun:start', (req) => on().start({ ...order(req), ...(req.parent_run_id != null ? { parent_run_id: runId(req.parent_run_id) } : {}) }));
  handle('agentRun:reply', (id, req) => on().reply(runId(id), order(req)));
  handle('agentRun:confirm', (id, step, hash) => on().confirm(runId(id), stepId(step), actionHash(hash)));
  handle('agentRun:select', (id, step, keys) => on().select(runId(id), stepId(step), itemKeys(keys)));
  handle('agentRun:undo', (id, step) => on().undo(runId(id), stepId(step)));
  handle('agentRun:undoConfirm', (id, step, hash) => on().confirmUndo(runId(id), stepId(step), actionHash(hash)));
  handle('agentRun:undoCheck', (id, step) => on().checkUndo(runId(id), stepId(step)));
  handle('agentRun:undoDrop', (id, step) => on().dropUndo(runId(id), stepId(step)));
  handle('agentRun:cancel', (id) => on().cancel(runId(id)));
  handle('agentRun:resume', (id) => on().resume(runId(id)));
  handle('agentRun:sent', (id, n) => on().sent(runId(id), sendNo(n)));
  handle('agentRun:allowSend', (id, n) => on().allowSend(runId(id), sendNo(n)));
  handle('agentRun:result', (id, step) => on().result(runId(id), stepId(step)));
  return service;
}

module.exports = { registerAgentRunIpc };
