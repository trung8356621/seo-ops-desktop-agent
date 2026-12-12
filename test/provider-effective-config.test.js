'use strict';
// Saved Model/Thinking → Provider-confirmed effective config → applied on the session before session/prompt.
// Regression for Codex (model + reasoning_effort), OpenCode (model + effort, free-only) and Antigravity.
// No inference: discovery/save only call session/new + session/set_config_option.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { SessionService } = require('../src/main/session-service');
const { ConversationStore } = require('../src/main/store/conversation-store');
const { STATUS } = require('../src/main/provider-status');

const sel = (id, name, category, currentValue, values) => ({
  id, name, category, type: 'select', currentValue, options: values.map(([value, n]) => ({ value, name: n })),
});

/** Provider shapes as the real ACP adapters advertise them (values discovered, never hardcoded in Desktop). */
const SHAPES = {
  'openai-codex': {
    // codex-acp: model + reasoning_effort; a new session starts at the model default effort (Medium).
    defaults: () => [
      sel('model', 'Model', 'model', 'gpt-6.2-sol', [['gpt-6.2-sol', '6.2 Sol'], ['gpt-6.2', '6.2']]),
      sel('reasoning_effort', 'Reasoning effort', 'thought_level', 'medium', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]),
    ],
    // Codex keeps the effort when the new model supports it, else falls back to the model default.
    onModelChange: (opts) => opts,
    want: { model: 'gpt-6.2-sol', thoughtLevel: 'low' },
    wantNames: '6.2 Sol · Low',
    default: { model: 'gpt-6.2-sol', thoughtLevel: 'medium' },
  },
  opencode: {
    freeOnlyDefault: true,
    defaults: () => [
      sel('model', 'Model', 'model', 'opencode/big-pickle', [['opencode/big-pickle', 'Big Pickle'], ['opencode/deepseek-v4.1-flash-free', 'DeepSeek V4.1 Flash Free'], ['anthropic/claude-sonnet-5-5', 'Anthropic / Claude Sonnet 5.5']]),
      sel('effort', 'Effort', 'thought_level', 'default', [['default', 'Default'], ['high', 'High']]),
    ],
    // A model switch resets effort to default → Desktop must set thinking AFTER the model.
    onModelChange: (opts) => opts.map((o) => (o.id === 'effort' ? { ...o, currentValue: 'default' } : o)),
    want: { model: 'opencode/deepseek-v4.1-flash-free', thoughtLevel: 'high' },
    wantNames: 'DeepSeek V4.1 Flash Free · High',
    default: { model: 'opencode/big-pickle', thoughtLevel: 'default' },
  },
  'google-antigravity': {
    defaults: () => [
      sel('model', 'Model', 'model', 'gemini-4-neon-high', [['gemini-4-neon-low', 'Gemini 4 Neon (Low)'], ['gemini-4-neon-high', 'Gemini 4 Neon (High)']]),
      sel('thought_level', 'Thinking', 'thought_level', 'high', [['low', 'Low'], ['high', 'High']]),
    ],
    onModelChange: (opts) => opts,
    want: { model: 'gemini-4-neon-low', thoughtLevel: 'low' },
    wantNames: 'Gemini 4 Neon (Low) · Low',
    default: { model: 'gemini-4-neon-high', thoughtLevel: 'high' },
  },
};

class FakeAcp extends EventEmitter {
  constructor(shape, { rejectThought = false } = {}) {
    super();
    this.shape = shape; this.rejectThought = rejectThought;
    this.ready = false; this.sessions = new Map(); this.n = 0;
    this.setCalls = []; this.prompts = [];
  }
  get running() { return this.ready; }
  async start() { this.ready = true; this.info = { authMethods: [] }; return this.info; }
  stop() { this.ready = false; }
  async newSession() {
    const sessionId = `sess-${++this.n}`;
    this.sessions.set(sessionId, this.shape.defaults());
    return { sessionId, configOptions: this.sessions.get(sessionId) };
  }
  async sessionConfigOptions(sessionId) { return this.sessions.get(sessionId) || []; }
  async setConfigOption(sessionId, configId, value) {
    this.setCalls.push({ sessionId, configId, value });
    let opts = this.sessions.get(sessionId);
    const isThought = opts.find((o) => o.id === configId).category === 'thought_level';
    if (isThought && this.rejectThought) return opts; // Provider ignores the change
    opts = opts.map((o) => (o.id === configId ? { ...o, currentValue: value } : o));
    if (!isThought) opts = this.shape.onModelChange(opts);
    this.sessions.set(sessionId, opts);
    return opts;
  }
  /** Records what the adapter would send with this turn (Codex: turn/start { model, effort }). */
  async prompt(sessionId) {
    const opts = this.sessions.get(sessionId);
    this.prompts.push({ sessionId, model: opts.find((o) => o.category === 'model').currentValue, thought: opts.find((o) => o.category === 'thought_level').currentValue });
    return 'end_turn';
  }
}

function setup(providerId, opts = {}) {
  const shape = SHAPES[providerId];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eff-cfg-'));
  const settingsStore = {
    data: { providerModels: {}, riskAcceptance: {} },
    get() { return this.data; },
    update(patch) { this.data = { ...this.data, ...patch }; return this.data; },
  };
  const conns = [];
  const provider = {
    id: providerId, kind: 'acp', label: providerId, freeOnlyDefault: !!shape.freeOnlyDefault,
    detect: async () => ({ available: true }),
    availability: async () => ({ status: STATUS.INSTALLED }),
    connect: () => { const c = new FakeAcp(shape, opts); conns.push(c); return c; },
  };
  const svc = new SessionService({
    settingsStore, conversations: new ConversationStore(path.join(dir, 'h')), providers: [provider],
    workspaceRoot: path.join(dir, 'w'), emit: () => {}, fetchImpl: async () => ({ ok: true, json: async () => ({}) }),
  });
  return { svc, shape, conns, settingsStore };
}

const pinOf = (p) => ({ model: p.model, thoughtLevel: p.thoughtLevel });
const view = async (svc, id) => (await svc.listProviders()).find((p) => p.id === id);

for (const providerId of Object.keys(SHAPES)) {
  test(`${providerId}: Save + Refresh show the Provider-confirmed selection, persisted prefs survive, no prompt`, async () => {
    const { svc, shape, conns, settingsStore } = setup(providerId);
    await svc.runtime(providerId);
    const first = await svc.discoverProviderModels(providerId);
    assert.deepEqual(pinOf(first.effective), shape.default, 'no prefs → Provider default');

    const saved = await svc.saveProviderPrefs(providerId, { ...shape.want, ...(shape.freeOnlyDefault ? { billingMode: 'free' } : {}) });
    assert.deepEqual(pinOf(saved.effective), shape.want, 'Save → Provider confirms the new selection immediately');
    assert.equal(saved.effectiveError, null);
    assert.equal(settingsStore.data.providerModels[providerId].thoughtLevel, shape.want.thoughtLevel, 'persisted');

    // Refresh Models: a brand-new session/new starts at the Provider default — prefs are re-applied.
    const refreshed = await svc.discoverProviderModels(providerId);
    assert.deepEqual(pinOf(refreshed.effective), shape.want, 'Refresh does not fall back to the session default');
    assert.equal(settingsStore.data.providerModels[providerId].model, shape.want.model, 'Refresh never overwrites saved prefs');
    const v = await view(svc, providerId);
    assert.deepEqual(pinOf(v.activeModel), shape.want, '"Đang dùng" = effective');
    assert.equal([v.activeModel.modelName, v.activeModel.thoughtLevelName].join(' · '), shape.wantNames);
    assert.deepEqual(v.prefs.model, shape.want.model);
    assert.equal(conns[0].prompts.length, 0, 'discovery/save never call session/prompt (no inference)');

    // Next request: a conversation session is configured BEFORE session/prompt and the turn carries it.
    const conn = conns[0];
    const { sessionId } = await conn.newSession();
    const turn = { provider: providerId, sessionId, convId: 'c1', sessionConfigPin: null };
    const applied = await svc.applySessionModelConfig(conn, turn);
    await conn.prompt(sessionId);
    assert.deepEqual(pinOf(applied), shape.want);
    assert.deepEqual(conn.prompts.at(-1), { sessionId, model: shape.want.model, thought: shape.want.thoughtLevel }, 'request carries the saved Thinking');
    const order = conn.setCalls.filter((c) => c.sessionId === sessionId).map((c) => c.configId);
    assert.equal(order.at(-1), conn.sessions.get(sessionId).find((o) => o.category === 'thought_level').id, 'thinking set after model');
    assert.deepEqual(pinOf((await view(svc, providerId)).lastTurnModel), shape.want, 'last turn records the actual applied config');
    await svc.stopRuntime(providerId);
  });
}

test('run pin (survey) wins over Owner prefs for its own turn and is not rewritten by Save', async () => {
  const { svc, conns } = setup('openai-codex');
  await svc.runtime('openai-codex');
  await svc.discoverProviderModels('openai-codex');
  await svc.saveProviderPrefs('openai-codex', { model: 'gpt-6.2-sol', thoughtLevel: 'low' });
  const conn = conns[0];
  const { sessionId } = await conn.newSession();
  const pin = { model: 'gpt-6.2-sol', thoughtLevel: 'high' };
  const applied = await svc.applySessionModelConfig(conn, { provider: 'openai-codex', sessionId, convId: 'run', sessionConfigPin: { ...pin } });
  assert.deepEqual(pinOf(applied), pin);
  const v = await view(svc, 'openai-codex');
  assert.equal(v.lastTurnModel.pinned, true);
  assert.deepEqual(pinOf(v.activeModel), { model: 'gpt-6.2-sol', thoughtLevel: 'low' }, 'Owner selection for new runs unchanged');
  await svc.stopRuntime('openai-codex');
});

test('Provider that does not confirm Thinking: error shown, no silent default, prompt blocked', async () => {
  const { svc, conns } = setup('openai-codex', { rejectThought: true });
  await svc.runtime('openai-codex');
  await svc.discoverProviderModels('openai-codex');
  const saved = await svc.saveProviderPrefs('openai-codex', { model: 'gpt-6.2-sol', thoughtLevel: 'low' });
  assert.equal(saved.effective, null);
  assert.match(saved.effectiveError, /không xác nhận thoughtLevel=low/);
  const v = await view(svc, 'openai-codex');
  assert.equal(v.activeModel, null, 'never displays Medium as if it were the selection');
  assert.match(v.effectiveError, /thoughtLevel=low/);
  const conn = conns[0];
  const { sessionId } = await conn.newSession();
  await assert.rejects(svc.applySessionModelConfig(conn, { provider: 'openai-codex', sessionId, convId: 'c' }), (e) => e.kind === 'provider_error');
  assert.equal(conn.prompts.length, 0);
  await svc.stopRuntime('openai-codex');
});

test('saved selection missing from the current catalog is reported, not replaced by a default', async () => {
  const { svc, settingsStore } = setup('google-antigravity');
  settingsStore.data.providerModels = { 'google-antigravity': { model: 'gemini-retired', thoughtLevel: 'low' } };
  await svc.runtime('google-antigravity');
  const r = await svc.discoverProviderModels('google-antigravity');
  assert.equal(r.effective, null);
  const v = await view(svc, 'google-antigravity');
  assert.match(v.effectiveError, /gemini-retired/);
  assert.equal(settingsStore.data.providerModels['google-antigravity'].model, 'gemini-retired', 'prefs untouched');
  await svc.stopRuntime('google-antigravity');
});

test('Save without a running runtime persists and asks for Refresh (no runtime start, no session)', async () => {
  const { svc, conns } = setup('openai-codex');
  const saved = await svc.saveProviderPrefs('openai-codex', { model: 'gpt-6.2-sol', thoughtLevel: 'low' });
  assert.equal(saved.effective, null);
  assert.equal(saved.effectiveError, null);
  assert.equal(conns.length, 0);
});
