'use strict';

const { AgentRunService } = require('./service');
const { runStores } = require('./store');
const { localPlanner } = require('./planner-local');
const { plannerFromEnv } = require('./planner-mock');
const { CONSTRAINTS } = require('../../shared/agent-run-contract');

const bad = (what) => { throw Object.assign(new Error(`invalid ${what}`), { kind: 'invalid_input' }); };
const match = (v, re, what) => (typeof v === 'string' && re.test(v) ? v : bad(what));
const runId = (v) => match(v, /^run_[A-Za-z0-9_-]{6,80}$/, 'run id');
const stepId = (v) => match(v, /^s\d{1,3}$/, 'step id');
const actionHash = (v) => match(v, /^[0-9a-f]{64}$/, 'action hash');

/** One order as the screen sends it. `text` may be left out only when the order of an earlier Run is run again. */
function order(req) {
  const r = req && typeof req === 'object' ? req : bad('request');
  if (r.text != null && (typeof r.text !== 'string' || r.text.length > 8000)) bad('text');
  if (r.input_mode != null && !['text', 'voice'].includes(r.input_mode)) bad('input mode');
  // A prohibition is never dropped because it came in a wrong shape.
  if (r.constraints != null && !(Array.isArray(r.constraints) && r.constraints.length <= 20 && r.constraints.every((c) => typeof c === 'string'))) bad('constraints');
  if (r.screen_context != null && (typeof r.screen_context !== 'object' || JSON.stringify(r.screen_context).length > 200000)) bad('screen context');
  return {
    text: r.text || '', input_mode: r.input_mode || 'text', constraints: r.constraints || [], screen_context: r.screen_context || null,
    ...(r.provider != null ? { provider: match(r.provider, /^[a-z0-9][a-z0-9-]{0,63}$/, 'provider') } : {}),
  };
}

/** Registers the `agentRun:*` IPC channels (allowlisted, validated). Off by default: only `tools` answers, with enabled: false. */
function registerAgentRunIpc({ handle, adapter, storeFactory, tx, profileId, emit, env = process.env }) {
  const enabled = env.DESKTOP_AGENT_COMMAND_DOCK === '1' && typeof adapter.businessTools === 'function';
  // DESKTOP_AGENT_RUN_MOCK_PLANNER (tests/E2E only): a .json script instead of the local rules. No real AI.
  const mock = enabled ? plannerFromEnv(env.DESKTOP_AGENT_RUN_MOCK_PLANNER) : null;
  const service = enabled ? new AgentRunService({
    tools: () => adapter.businessTools(), planner: mock || localPlanner, sites: () => adapter.sites().map((s) => ({ site_id: s.site_id, domain: s.domain })), profileId,
    stores: runStores({ product: adapter.id, storeFactory, tx }), call: (...args) => adapter.workflow(...args), emit,
  }) : null;
  const on = () => service || (() => { throw Object.assign(new Error('Phần ra lệnh cho Agent chưa được bật.'), { kind: 'unsupported' }); })();

  handle('agentRun:tools', () => ({ enabled, planner: service ? service.planner.id : null, tools: service ? service.catalog() : [], constraints: Object.entries(CONSTRAINTS).map(([id, c]) => ({ id, label: c.label })) }));
  handle('agentRun:list', (o) => on().list({ threadId: o && o.thread_id != null ? match(o.thread_id, /^thr_[A-Za-z0-9_-]{6,80}$/, 'thread id') : null }));
  handle('agentRun:get', (id) => on().get(runId(id)));
  handle('agentRun:start', (req) => on().start({ ...order(req), ...(req.parent_run_id != null ? { parent_run_id: runId(req.parent_run_id) } : {}) }));
  handle('agentRun:reply', (id, req) => on().reply(runId(id), order(req)));
  handle('agentRun:confirm', (id, step, hash) => on().confirm(runId(id), stepId(step), actionHash(hash)));
  handle('agentRun:cancel', (id) => on().cancel(runId(id)));
  handle('agentRun:resume', (id) => on().resume(runId(id)));
  handle('agentRun:result', (id, step) => on().result(runId(id), stepId(step)));
  return service;
}

module.exports = { registerAgentRunIpc };
