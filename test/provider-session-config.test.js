'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  catalogView, planConfigApply, sanitizeProviderPrefs, pinFromCatalog, classifyModelTier, selectionError,
} = require('../src/main/provider-session-config');
const { SettingsStore } = require('../src/main/store/settings-store');
const { validateSettingsPatch } = require('../src/main/store/settings-validation');
const { SessionService } = require('../src/main/session-service');
const { ConversationStore } = require('../src/main/store/conversation-store');
const { buildProviders } = require('../src/main/providers');

const SAMPLE = [
  {
    id: 'model', name: 'Model', category: 'model', type: 'select',
    currentValue: 'gemini-4-neon-high',
    options: [
      { value: 'gemini-4-neon-low', name: 'Gemini 4 Neon (Low)' },
      { value: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
    ],
  },
  {
    id: 'reasoning_effort', name: 'Reasoning', category: 'thought_level', type: 'select',
    currentValue: 'high',
    options: [
      { value: 'low', name: 'Low' },
      { value: 'high', name: 'High' },
    ],
  },
];

test('catalogView discovers model and thought_level without hardcoding values', () => {
  const cat = catalogView(SAMPLE);
  assert.equal(cat.available, true);
  assert.equal(cat.model.current.value, 'gemini-4-neon-high');
  assert.equal(cat.model.values.length, 2);
  assert.equal(cat.thoughtLevel.current.value, 'high');
  assert.deepEqual(pinFromCatalog(cat), {
    model: 'gemini-4-neon-high',
    modelName: 'Gemini 4 Neon (High)',
    thoughtLevel: 'high',
    thoughtLevelName: 'High',
  });
});

test('planConfigApply: empty prefs leave Provider default; ordered model then thought', () => {
  assert.deepEqual(planConfigApply(SAMPLE, {}), []);
  assert.deepEqual(planConfigApply(SAMPLE, { model: null, thoughtLevel: null }), []);
  const steps = planConfigApply(SAMPLE, { model: 'gemini-4-neon-low', thoughtLevel: 'low' });
  assert.deepEqual(steps.map((s) => s.kind), ['model', 'thoughtLevel']);
  assert.equal(steps[0].value, 'gemini-4-neon-low');
  assert.equal(steps[1].configId, 'reasoning_effort');
  assert.deepEqual(planConfigApply(SAMPLE, { model: 'gemini-4-neon-high' }), [], 'already current → no-op');
  assert.deepEqual(planConfigApply(SAMPLE, { model: 'not-a-real-model' }), [], 'unknown value ignored');
});

test('foundationReasoningBatchSize accepts 50/100/200 only', () => {
  assert.equal(validateSettingsPatch({ foundationReasoningBatchSize: 100 }).foundationReasoningBatchSize, 100);
  assert.equal(validateSettingsPatch({ foundationReasoningBatchSize: 200 }).foundationReasoningBatchSize, 200);
  assert.throws(() => validateSettingsPatch({ foundationReasoningBatchSize: 75 }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-'));
  const store = new SettingsStore(dir, { isEncryptionAvailable: () => false });
  store.update({ foundationReasoningBatchSize: 200 });
  assert.equal(store.get().foundationReasoningBatchSize, 200);
  store.update({ foundationReasoningBatchSize: 33 });
  assert.equal(store.get().foundationReasoningBatchSize, 200, 'invalid batch ignored');
});

test('providerModels prefs are sanitised and writable via settings validation', () => {
  assert.deepEqual(sanitizeProviderPrefs({
    'google-antigravity': { model: 'gemini-4-neon-low', thoughtLevel: 'low', extra: 1 },
    'Bad Id': { model: 'x' },
    'openai-codex': { model: ' gpt-5.4 ', thoughtLevel: 'high' },
  }), {
    'google-antigravity': { model: 'gemini-4-neon-low', thoughtLevel: 'low' },
    'openai-codex': { model: 'gpt-5.4', thoughtLevel: 'high' },
  });
  const patch = validateSettingsPatch({
    providerModels: { 'google-antigravity': { model: 'gemini-4-neon-low', thoughtLevel: 'low' } },
  });
  assert.equal(patch.providerModels['google-antigravity'].model, 'gemini-4-neon-low');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-'));
  const store = new SettingsStore(dir, { isEncryptionAvailable: () => false });
  store.update({ providerModels: { 'openai-codex': { model: 'gpt-x', thoughtLevel: 'medium' } } });
  assert.equal(store.get().providerModels['openai-codex'].model, 'gpt-x');
});

test('SessionService.setProviderPrefs is per-provider and blocked while a turn is active', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-svc-'));
  const settingsStore = {
    data: { baseUrl: 'https://seo.test', autoAllowSeoTools: true, agyPath: path.join(dir, 'none'), providerModels: {} },
    get() { return this.data; },
    getKey() { return 'secret-key'; },
    update(patch) { this.data = { ...this.data, ...patch }; return this.data; },
  };
  const providers = buildProviders({
    settings: () => settingsStore.get(), runtimeDir: dir, devMock: true, platform: 'win32', release: '10.0.19045', env: { PATH: '' },
  });
  const svc = new SessionService({
    settingsStore,
    conversations: new ConversationStore(path.join(dir, 'h')),
    providers,
    workspaceRoot: path.join(dir, 'w'),
    emit: () => {},
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  });
  const saved = svc.setProviderPrefs('mock-acp', { model: 'mock-model-low', thoughtLevel: 'high' });
  assert.deepEqual(saved, { model: 'mock-model-low', thoughtLevel: 'high', freeOnly: false });
  assert.deepEqual(svc.providerPrefs('mock-acp'), saved);
  assert.deepEqual(svc.providerPrefs('google-antigravity'), { model: null, thoughtLevel: null, freeOnly: false });

  svc.activeTurns.set('busy-1', { provider: 'mock-acp' });
  assert.throws(() => svc.setProviderPrefs('mock-acp', { model: 'mock-model-max' }), (e) => e.kind === 'busy');
  svc.activeTurns.delete('busy-1');
});

test('loginProvider uses ChatGPT auth on mock ACP and refuses when busy prefs rules still apply', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-svc-'));
  const settingsStore = {
    data: { baseUrl: 'https://seo.test', autoAllowSeoTools: true, agyPath: path.join(dir, 'none'), providerModels: {}, riskAcceptance: {} },
    get() { return this.data; },
    getKey() { return 'secret-key'; },
    update(patch) { this.data = { ...this.data, ...patch }; return this.data; },
  };
  const providers = buildProviders({
    settings: () => settingsStore.get(), runtimeDir: dir, devMock: true, platform: 'win32', release: '10.0.19045', env: { PATH: '' },
  });
  const svc = new SessionService({
    settingsStore,
    conversations: new ConversationStore(path.join(dir, 'h')),
    providers,
    workspaceRoot: path.join(dir, 'w'),
    emit: () => {},
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  });
  // mock-acp is AVAILABLE without risk opt-in
  const r = await svc.loginProvider('mock-acp');
  assert.equal(r.ok, true);
  assert.equal(r.confirmed, true);
  assert.ok(r.models >= 1, 'authentication is confirmed by a no-prompt discovery session');
  assert.ok(r.methodId === 'oauth-personal' || r.methodId === 'chat-gpt');
  await svc.stopRuntime('mock-acp');
});

test('OpenCode free-only: classify tiers and refuse paid model when freeOnly prefs set', () => {
  assert.equal(classifyModelTier({ value: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash Free' }), 'free');
  assert.equal(classifyModelTier({ value: 'opencode/big-pickle', name: 'Big Pickle' }), 'free');
  assert.equal(classifyModelTier({ value: 'anthropic/claude-sonnet-5-5', name: 'Anthropic / Claude Sonnet 5.5' }), 'payg');
  assert.equal(classifyModelTier({ value: 'openai/gpt-5.4', name: 'OpenAI / GPT' }), 'payg');
  assert.equal(classifyModelTier({ value: 'opencode-go/kimi-k3', name: 'OpenCode Go / Kimi K3' }), 'go');

  const openCodeOptions = [
    {
      id: 'model', name: 'Model', category: 'model', type: 'select',
      currentValue: 'opencode/big-pickle',
      options: [
        { value: 'opencode/big-pickle', name: 'Big Pickle' },
        { value: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash Free' },
        { value: 'anthropic/claude-sonnet-5-5', name: 'Anthropic / Claude Sonnet 5.5' },
      ],
    },
    {
      id: 'effort', name: 'Effort', category: 'thought_level', type: 'select',
      currentValue: 'default',
      options: [
        { value: 'default', name: 'Default' },
        { value: 'high', name: 'High' },
      ],
    },
  ];

  const freeCat = catalogView(openCodeOptions, { freeOnly: true });
  assert.equal(freeCat.model.values.length, 2);
  assert.ok(freeCat.model.values.every((v) => v.tier === 'free'));
  assert.equal(freeCat.thoughtLevel.id, 'effort');

  assert.deepEqual(
    planConfigApply(openCodeOptions, { model: 'anthropic/claude-sonnet-5-5', freeOnly: true }),
    [],
    'paid model blocked when freeOnly',
  );
  assert.deepEqual(
    planConfigApply(openCodeOptions, { model: 'opencode/deepseek-v4.1-flash-free', freeOnly: true }).map((s) => s.value),
    ['opencode/deepseek-v4.1-flash-free'],
  );

  assert.deepEqual(
    sanitizeProviderPrefs({ opencode: { model: 'opencode/big-pickle', freeOnly: true } }).opencode,
    { model: 'opencode/big-pickle', thoughtLevel: null, freeOnly: true },
  );
  assert.deepEqual(
    sanitizeProviderPrefs({ opencode: { model: 'opencode-go/kimi-k3', billingMode: 'go' } }).opencode,
    { model: 'opencode-go/kimi-k3', thoughtLevel: null, billingMode: 'go' },
  );
});

test('selected model/tier must exist; unavailable values are explicit errors', () => {
  const options = [{
    id: 'model', category: 'model', type: 'select', currentValue: 'opencode/big-pickle',
    options: [
      { value: 'opencode/big-pickle', name: 'Big Pickle' },
      { value: 'opencode-go/kimi-k3', name: 'OpenCode Go / Kimi K3' },
      { value: 'openai/gpt-5.4', name: 'OpenAI / GPT' },
    ],
  }];
  assert.equal(selectionError(options, { model: 'missing/model', billingMode: 'free' }), 'Model đã chọn không có trong catalog hiện tại: missing/model');
  assert.match(selectionError(options, { model: 'opencode-go/kimi-k3', billingMode: 'free' }), /không thuộc chế độ free/);
  assert.equal(selectionError(options, { model: 'opencode-go/kimi-k3', billingMode: 'go' }), null);
  assert.equal(catalogView(options, { billingMode: 'go' }).model.values[0].value, 'opencode-go/kimi-k3');
  assert.equal(catalogView(options, { billingMode: 'payg' }).model.values[0].value, 'openai/gpt-5.4');
});
