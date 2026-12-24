'use strict';

// AI Providers settings (provider-auth): GUI sign-in through Native Agent Core with simulated CLIs only.
// No real provider, account, browser or quota is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('@trung8356621/native-agent-core');
const { registerProviderAuthIpc } = require('../src/main/provider-auth/ipc');

const HAS_SDK = typeof core.createProviderAuth === 'function';
const sdk = HAS_SDK ? test : test.skip;

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'desk-pa-')); }

function setup({ scenario = 'ok', scope, sessions = null } = {}) {
  const dir = tmp();
  const opened = [];
  const events = [];
  const handlers = {};
  const adapters = HAS_SDK ? [core.mockAuthAdapter({ providerId: 'sim-a', displayName: 'Sim A', home: path.join(dir, 'home'), scenario, delayMs: 150, ...(scope ? { scope } : {}) })] : null;
  const { ProviderAuthService } = require('../src/main/provider-auth/service');
  const service = new ProviderAuthService({
    settings: () => ({}), runtimeDir: path.join(dir, 'rt'), dataDir: path.join(dir, 'data'),
    openExternal: (url) => { opened.push(url); }, emit: (e) => events.push(e), sessions, adapters, simulation: false,
  });
  return { dir, service, opened, events, handlers };
}

async function until(pred, ms = 15000) {
  const t0 = Date.now();
  while (!(await pred())) {
    if (Date.now() - t0 > ms) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 25));
  }
}

function waitFor(events, type, ms = 15000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      const e = events.find((x) => x.type === 'provider.auth' && x.event.type === type);
      if (e) return resolve(e.event);
      if (Date.now() - t0 > ms) return reject(new Error(`no ${type}`));
      setTimeout(tick, 25);
    };
    tick();
  });
}

test('older Core without the auth SDK: IPC answers incompatible_version instead of crashing Desktop', async () => {
  const handlers = {};
  const fake = { ...core, createProviderAuth: undefined, buildBuiltinAuthAdapters: undefined };
  const id = require.resolve('@trung8356621/native-agent-core');
  const svcId = require.resolve('../src/main/provider-auth/service');
  const ipcId = require.resolve('../src/main/provider-auth/ipc');
  const saved = require.cache[id];
  delete require.cache[svcId]; delete require.cache[ipcId];
  require.cache[id] = { ...saved, exports: fake };
  try {
    const { registerProviderAuthIpc: reg } = require('../src/main/provider-auth/ipc');
    const dir = tmp();
    const svc = reg({ handle: (c, f) => { handlers[c] = f; }, userData: dir, runtimeDir: path.join(dir, 'rt'), settingsStore: { get: () => ({}) }, shell: {}, emit() {} });
    assert.throws(() => handlers['providerAuth:states'](), (e) => e.kind === 'incompatible_version');
    await svc.shutdown();
  } finally {
    require.cache[id] = saved;
    delete require.cache[svcId]; delete require.cache[ipcId];
  }
});

sdk('IPC: every channel is registered and arguments are validated', async () => {
  const handlers = {};
  const dir = tmp();
  const svc = registerProviderAuthIpc({ handle: (c, f) => { handlers[c] = f; }, userData: dir, runtimeDir: path.join(dir, 'rt'), settingsStore: { get: () => ({ agyPath: '', opencodePath: '', codexPath: '' }) }, shell: { openExternal: () => {} }, emit() {} });
  assert.deepEqual(Object.keys(handlers).sort(), ['providerAuth:begin', 'providerAuth:cancel', 'providerAuth:logout', 'providerAuth:methods', 'providerAuth:modelChoices', 'providerAuth:models', 'providerAuth:openGuide', 'providerAuth:preferences', 'providerAuth:reopen', 'providerAuth:setDefault', 'providerAuth:setModel', 'providerAuth:state', 'providerAuth:states', 'providerAuth:switch', 'providerAuth:usage'].sort());
  assert.throws(() => handlers['providerAuth:methods']('../evil'), (e) => e.kind === 'invalid_config');
  assert.throws(() => handlers['providerAuth:begin']('opencode', 'rm -rf'), (e) => e.kind === 'invalid_config');
  assert.throws(() => handlers['providerAuth:reopen']('https://evil.example'), (e) => e.kind === 'invalid_config');
  assert.throws(() => handlers['providerAuth:logout']('opencode', { credentialId: 'a b' }), (e) => e.kind === 'invalid_config');
  assert.throws(() => handlers['providerAuth:setModel']('opencode', { model: 'x; rm' }), (e) => e.kind === 'invalid_config');
  assert.throws(() => handlers['providerAuth:setModel']('opencode', { model: 'a', thoughtLevel: 'b c' }), (e) => e.kind === 'invalid_config');
  await svc.shutdown();
});

sdk('states: lightweight four-dimension view, no login, no browser', async () => {
  const { service, opened } = setup();
  const s = await service.states();
  const p = s.providers.find((x) => x.providerId === 'sim-a');
  assert.equal(p.installation.status, 'installed');
  assert.equal(p.authentication.status, 'unauthenticated');
  assert.equal(p.availability.status, 'unavailable');
  assert.ok(['verified', 'restricted', 'unverified', 'blocked'].includes(p.security.status));
  assert.equal(p.isDefault, false);
  assert.equal(opened.length, 0);
  assert.equal(service.ownedProcesses().length, 0);
});

sdk('device login: code forwarded transiently, only validated URL opened, success recorded, reopen uses main-process URL', async () => {
  const sessions = { providers: [{ id: 'sim-a', kind: 'acp' }], stopped: [], stopRuntime(id) { this.stopped.push(id); return Promise.resolve(); }, discoverProviderModels: async () => ({ models: 3 }) };
  const { service, opened, events, dir } = setup({ sessions });
  const r = service.begin('sim-a', 'device');
  assert.match(r.loginId, /^[0-9a-f-]{36}$/);
  const dc = await waitFor(events, 'auth.device_code_required');
  assert.equal(dc.userCode, 'MOCK-1234');
  service.reopen(r.loginId);
  await waitFor(events, 'auth.authenticated');
  await waitFor(events, 'auth.models_refreshed');
  assert.deepEqual(opened, ['https://example.test/device?user_code=MOCK-1234', 'https://example.test/device?user_code=MOCK-1234']);
  assert.deepEqual(sessions.stopped, ['sim-a'], 'runtime restarted to pick up the new sign-in');
  assert.throws(() => service.reopen(r.loginId), /Không còn/);
  await until(async () => ((await service.preferences()).lastSuccessful || {}).providerId === 'sim-a');
  const disk = fs.readFileSync(path.join(dir, 'data', 'provider-preferences.json'), 'utf8');
  assert.ok(!/MOCK-1234|example\.test/.test(disk), 'device codes and URLs are never persisted');
  const st = await service.state('sim-a');
  assert.equal(st.authentication.status, 'authenticated');
  assert.equal(st.authentication.account.display, 'u***@example.test');
  await until(() => service.ownedProcesses().length === 0);
});

sdk('cancel: hidden process stopped, auth.cancelled emitted, nothing left running', async () => {
  const { service, events } = setup({ scenario: 'never' });
  const r = service.begin('sim-a', 'browser');
  await waitFor(events, 'auth.browser_required');
  assert.equal(service.ownedProcesses().length, 1);
  assert.equal(service.cancel(r.loginId).cancelled, true);
  await waitFor(events, 'auth.cancelled');
  await until(() => service.ownedProcesses().length === 0);
});

sdk('unexpected CLI prompt fails safe with unexpected_prompt', async () => {
  const { service, events } = setup({ scenario: 'unexpected_prompt' });
  service.begin('sim-a', 'device');
  const f = await waitFor(events, 'auth.failed');
  assert.equal(f.error.code, 'unexpected_prompt');
});

sdk('logout: global sign-out needs confirmation; disconnecting the app leaves the CLI signed in', async () => {
  const { service, events } = setup();
  service.begin('sim-a', 'device');
  await waitFor(events, 'auth.authenticated');
  const app = await service.logout('sim-a', { scope: 'application' });
  assert.equal(app.changed, false);
  assert.equal((await service.state('sim-a')).authentication.status, 'authenticated');
  await assert.rejects(service.logout('sim-a', { scope: 'global' }), (e) => e.code === 'confirmation_required');
  const g = await service.logout('sim-a', { scope: 'global', confirmGlobal: true });
  assert.equal(g.changed, true);
  assert.equal((await service.state('sim-a')).authentication.status, 'unauthenticated');
});

sdk('a provider without its own sign-in (DeepSeek API / Harness) can be the default; unknown and local ones cannot', async () => {
  const { service } = setup({ sessions: { providers: [{ id: 'deepseek-harness', kind: 'acp' }, { id: 'local-data', kind: 'local' }] } });
  await service.setDefault('deepseek-harness');
  assert.equal((await service.preferences()).defaultProvider, 'deepseek-harness');
  await assert.rejects(service.setDefault('local-data'));
  await assert.rejects(service.setDefault('nobody'));
  assert.equal((await service.preferences()).defaultProvider, 'deepseek-harness', 'a refused choice changes nothing');
});

sdk('default provider preference and install guides stay on official hosts', async () => {
  const { service } = setup();
  await service.setDefault('sim-a');
  assert.equal((await service.preferences()).defaultProvider, 'sim-a');
  assert.equal((await service.states()).providers.find((p) => p.providerId === 'sim-a').isDefault, true);
  assert.throws(() => service.guideUrl('sim-a'), (e) => e.kind === 'unsupported');
  assert.match(service.guideUrl('opencode'), /^https:\/\/opencode\.ai\//);
});

sdk('simulation providers appear only with the explicit flag', async () => {
  const { ProviderAuthService } = require('../src/main/provider-auth/service');
  const dir = tmp();
  const base = { settings: () => ({}), runtimeDir: path.join(dir, 'rt'), dataDir: path.join(dir, 'data'), openExternal: () => {}, emit() {} };
  const off = new ProviderAuthService({ ...base, simulation: false });
  assert.ok(!off.auth.listProviderIds().some((id) => id.startsWith('sim-')));
  const on = new ProviderAuthService({ ...base, simulation: true });
  assert.ok(on.auth.listProviderIds().includes('sim-quota'));
  await off.shutdown(); await on.shutdown();
});

sdk('model selection: CLI list for non-ACP providers; only published ids are accepted; saved in Core preferences', async () => {
  const { service } = setup();
  const c = await service.modelChoices('sim-a');
  assert.equal(c.source, 'cli');
  assert.ok(c.models.length >= 1);
  const id = c.models[0].id;
  await assert.rejects(service.setModel('sim-a', { model: 'not-a-model' }), (e) => e.kind === 'invalid_config');
  const r = await service.setModel('sim-a', { model: id });
  assert.equal(r.model, id);
  assert.equal((await service.preferences()).models['sim-a'], id);
  assert.equal((await service.modelChoices('sim-a')).current.model, id);
  await service.setModel('sim-a', { model: null });
  assert.equal((await service.preferences()).models['sim-a'], null, 'provider default can be restored');
});

sdk('model selection: ACP providers use the session catalog and the runtime prefs (provider confirms; no prompt)', async () => {
  const saved = [];
  let catalog = null;
  const sessions = {
    providers: [{ id: 'sim-a', kind: 'acp' }],
    async listProviders() { return [{ id: 'sim-a', prefs: { model: saved.length ? saved[saved.length - 1].model : null, thoughtLevel: null }, models: catalog, thoughtLevels: catalog ? { values: [{ value: 'high', name: 'Cao' }] } : null, effectiveModel: null, effectiveError: null }]; },
    async discoverProviderModels() { catalog = { values: [{ value: 'acp-pro', name: 'ACP Pro' }, { value: 'acp-flash', name: 'ACP Flash', tier: 'free' }] }; return { models: 2 }; },
    async saveProviderPrefs(id, patch) { saved.push(patch); return { ...patch, effective: { model: patch.model }, effectiveError: null }; },
    stopRuntime: async () => {},
  };
  const { service } = setup({ sessions });
  const before = await service.modelChoices('sim-a');
  assert.equal(before.source, 'cli', 'no catalog yet: CLI list with a note');
  assert.match(before.note, /CLI/);
  const after = await service.modelChoices('sim-a', { discover: true });
  assert.equal(after.source, 'session');
  assert.deepEqual(after.models.map((m) => m.id), ['acp-pro', 'acp-flash']);
  assert.deepEqual(after.thoughtLevels, [{ id: 'high', name: 'Cao' }]);
  const r = await service.setModel('sim-a', { model: 'acp-flash', thoughtLevel: 'high' });
  assert.deepEqual(saved[0], { model: 'acp-flash', thoughtLevel: 'high' });
  assert.equal(r.effective.model, 'acp-flash');
  await assert.rejects(service.setModel('sim-a', { model: 'acp-pro', thoughtLevel: 'ultra' }), (e) => e.kind === 'invalid_config');
});
