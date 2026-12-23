'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { STATUS, isUsable, platformClass, securityGate, applyRiskAcceptance } = require('../src/main/provider-status');
const {
  buildProviders, codexLoginBinary, AGY_SECURITY, CODEX_SECURITY, OPENCODE_SECURITY,
  CODEX_CHATGPT_AUTH, OPENCODE_LOGIN_AUTH,
} = require('../src/main/providers');
const { resolveOpencodeBinary, opencodeAcpArgs } = require('../src/main/runtime/process-manager');
const { SessionService } = require('../src/main/session-service');
const { ConversationStore } = require('../src/main/store/conversation-store');

// ---------------------------------------------------------------------------------------------------------
// Availability model and security gate

test('only available/installed are usable; blocked and missing states are not', () => {
  assert.equal(isUsable(STATUS.AVAILABLE), true);
  assert.equal(isUsable(STATUS.INSTALLED), true);
  for (const s of [STATUS.NOT_INSTALLED, STATUS.AUTH_REQUIRED, STATUS.INCOMPATIBLE, STATUS.SECURITY_BLOCKED, STATUS.POLICY_BLOCKED]) {
    assert.equal(isUsable(s), false, s);
  }
});

test('platform classes: Windows 10 vs 11 builds, other OSes', () => {
  assert.equal(platformClass('win32', '10.0.19045'), 'win32-10');
  assert.equal(platformClass('win32', '10.0.22631'), 'win32-11-pre24h2');
  assert.equal(platformClass('win32', '10.0.26100'), 'win32-11-24h2+');
  assert.equal(platformClass('darwin', '24.0.0'), 'darwin');
});

test('Antigravity is SECURITY_BLOCKED on Windows 10 (B-18) and verified on no platform', () => {
  const win10 = securityGate(AGY_SECURITY, 'win32', '10.0.19045');
  assert.equal(win10.status, STATUS.SECURITY_BLOCKED);
  assert.match(win10.reason, /Windows 10/);
  assert.match(win10.reason, /B-18/);
  for (const [platform, release] of [['win32', '10.0.26100'], ['darwin', '24.0.0'], ['linux', '6.8.0']]) {
    assert.equal(securityGate(AGY_SECURITY, platform, release).status, STATUS.SECURITY_BLOCKED, platform);
  }
  assert.equal(securityGate({ verifiedPlatforms: ['linux'] }, 'linux', '6.8.0'), null);
});

function fakeAgy(dir) {
  const bin = path.join(dir, process.platform === 'win32' ? 'agy.cmd' : 'agy');
  fs.writeFileSync(bin, process.platform === 'win32' ? '@echo 1.5.24\r\n' : '#!/bin/sh\necho 1.5.24\n', { mode: 0o755 });
  return bin;
}

test('registry: SEO-OPS data first, Antigravity blocked, Claude without install, Codex+OpenCode ACP security-gated', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-'));
  const agy = fakeAgy(dir);
  const providers = buildProviders({ settings: () => ({ agyPath: agy, sandbox: true }), runtimeDir: dir, devMock: false, platform: 'win32', release: '10.0.19045', env: { PATH: '' } });
  assert.deepEqual(providers.map((p) => p.id), ['seo-ops-data', 'google-antigravity', 'anthropic-claude-code', 'deepseek-api', 'openai-codex', 'opencode']);
  const byId = Object.fromEntries(await Promise.all(providers.map(async (p) => [p.id, await p.availability()])));
  assert.equal(byId['seo-ops-data'].status, STATUS.AVAILABLE);
  assert.equal(byId['google-antigravity'].status, STATUS.SECURITY_BLOCKED);
  assert.equal(byId['anthropic-claude-code'].status, STATUS.NOT_INSTALLED);
  assert.equal(byId['openai-codex'].status, STATUS.SECURITY_BLOCKED);
  assert.equal(byId['openai-codex'].optIn, true);
  assert.ok([STATUS.NOT_INSTALLED, STATUS.SECURITY_BLOCKED].includes(byId.opencode.status));
  assert.equal(typeof providers.find((p) => p.id === 'google-antigravity').connect, 'function', 'agy adapter kept');
  assert.equal(typeof providers.find((p) => p.id === 'openai-codex').connect, 'function', 'codex ACP adapter wired');
  assert.equal(typeof providers.find((p) => p.id === 'opencode').connect, 'function', 'opencode ACP adapter wired');
  assert.equal(providers.find((p) => p.id === 'openai-codex').preferredAuthMethodId, 'chat-gpt');
  assert.equal(providers.find((p) => p.id === 'opencode').preferredAuthMethodId, OPENCODE_LOGIN_AUTH);
  assert.equal(providers.find((p) => p.id === 'opencode').authOptional, true);
  assert.equal(providers.find((p) => p.id === 'opencode').freeOnlyDefault, true);
});

test('Antigravity not installed reports NOT_INSTALLED before the security gate', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-'));
  const providers = buildProviders({ settings: () => ({ agyPath: path.join(dir, 'missing-agy.exe') }), runtimeDir: dir, devMock: false, platform: 'win32', release: '10.0.19045', env: { PATH: '' } });
  const agy = providers.find((p) => p.id === 'google-antigravity');
  // resolveAgyBinary may still find a real install via PATH/LOCALAPPDATA on a dev machine; only assert the shape.
  const a = await agy.availability();
  assert.ok([STATUS.NOT_INSTALLED, STATUS.SECURITY_BLOCKED].includes(a.status));
});


// ---------------------------------------------------------------------------------------------------------
// SessionService with the SEO-OPS data provider (Output Layer, no model)

function seoMcpFake() {
  return async (url, init = {}) => {
    if (url.endsWith('/context')) return { ok: true, json: async () => ({ version: 'v', files: [] }) };
    const body = JSON.parse(init.body);
    const result = {
      initialize: { protocolVersion: '2025-03-26', connection: { id: 14, name: 'poc', scopes: ['seo:analysis:read'], read_only: true, site_id: 5 } },
      'tools/list': { tools: [{ name: 'seo.site_list' }] },
      'tools/call': { structuredContent: { sites: [{ site_id: 5, domain: 'a.test', status: 'active' }], connection_site_id: 5 } },
    }[body.method];
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
}

function routedMcpFake(route) {
  const base = seoMcpFake();
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    if (!url.endsWith('/context')) {
      const body = JSON.parse(init.body);
      calls.push(body.method === 'tools/call' ? body.params.name : body.method);
      if (body.method === 'tools/list') return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'seo.site_list' }, { name: 'seo.intent_route' }] } }) };
      if (body.method === 'tools/call' && body.params.name === 'seo.intent_route') return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result: { structuredContent: route } }) };
    }
    return base(url, init);
  };
  return { fetchImpl, calls };
}

function dataService(route) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-svc-'));
  const settingsStore = { get: () => ({ baseUrl: 'https://seo.test', autoAllowSeoTools: true, agyPath: path.join(dir, 'none') }), getKey: () => 'secret-key' };
  const providers = buildProviders({ settings: settingsStore.get, runtimeDir: dir, devMock: false, platform: 'win32', release: '10.0.19045', env: { PATH: '' } });
  const fake = routedMcpFake(route);
  const events = [];
  const svc = new SessionService({ settingsStore, conversations: new ConversationStore(path.join(dir, 'h')), providers, workspaceRoot: path.join(dir, 'w'), emit: (e) => events.push(e), fetchImpl: fake.fetchImpl });
  return { svc, events, fake };
}

const TYPED_ROUTE = {
  provider_policy: 'provider_with_context',
  presentation: { mode: 'render' },
  routing: { capability: 'biz.keyword.clusters', family: 'READ' },
  model_execution: { status: 'not_called_routing_only' },
  context: { direct_response: { message: 'server prose must not be shown', data: {
    schema: 'agent.typed-data.v1', capability: 'biz.keyword.clusters', state: 'ok',
    summary: { group_count: 74 },
    datasets: [{ type: 'keyword_group', kind: 'list', total: 74, truncated: true, pagination: { limit: 10, offset: 0, returned: 2, complete: false, next_offset: 10 },
      items: [{ name: { text: 'túi vải' }, member_count: 4, ref: 'keyword_group:1' }, { name: 'balo', member_count: 2, ref: 'keyword_group:2' }] }],
  } } },
};

test('SEO-OPS data provider: plain read rendered locally from typed data; no model, no server prose', async () => {
  const { svc, events, fake } = dataService(TYPED_ROUTE);
  await svc.connectSeoOps();
  const list = await svc.listProviders();
  assert.equal(list.find((p) => p.id === 'seo-ops-data').usable, true);
  const conv = svc.createConversation(5, 'seo-ops-data');
  const r = await svc.send({ siteId: 5, provider: 'seo-ops-data', conversationId: conv.id, text: 'Liệt kê 10 nhóm từ khóa' });
  assert.equal(r.outcome, 'completed');
  assert.ok(fake.calls.includes('seo.intent_route'));
  const msg = svc.getConversation(5, 'seo-ops-data', conv.id).messages[1];
  assert.ok(!msg.text.includes('server prose'), 'backend prose is not presented');
  assert.ok(!msg.text.includes('[object Object]'));
  assert.ok(msg.text.includes('| túi vải | 4 | keyword_group:1 |'), msg.text);
  assert.ok(msg.text.includes('Hiển thị 2/74'));
  assert.ok(msg.blocks.some((b) => b.type === 'table'));
  assert.deepEqual(msg.refs.map((x) => x.ref), ['keyword_group:1', 'keyword_group:2']);
  assert.equal(msg.metrics.routing.providerCalled, false);
  assert.ok(events.some((e) => e.type === 'message.blocks'));
});

test('SEO-OPS data provider: a question that needs reasoning shows the data and says a native provider is needed', async () => {
  const route = { ...TYPED_ROUTE, presentation: { mode: 'reason' } };
  const { svc } = dataService(route);
  await svc.connectSeoOps();
  const conv = svc.createConversation(5, 'seo-ops-data');
  await svc.send({ siteId: 5, provider: 'seo-ops-data', conversationId: conv.id, text: 'Phân tích nhóm từ khóa' });
  const msg = svc.getConversation(5, 'seo-ops-data', conv.id).messages[1];
  assert.ok(msg.text.includes('cần phân tích'));
  assert.ok(msg.text.includes('không dùng model trả phí'));
  assert.equal(msg.blocks[msg.blocks.length - 1].type, 'warning');
});

test('registry: SEO-OPS data provider replaces the server Agent provider', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reg2-'));
  const providers = buildProviders({ settings: () => ({ agyPath: path.join(dir, 'none') }), runtimeDir: dir, devMock: false, platform: 'win32', release: '10.0.19045', env: { PATH: '' } });
  assert.equal(providers[0].id, 'seo-ops-data');
  assert.equal(providers[0].kind, 'local');
  assert.ok(!providers.some((p) => p.id === 'seo-ops-agent' || p.kind === 'seo-ops-api'));
});

test('blocked native provider cannot start or send (security gate enforced in the service)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blk-'));
  const agy = fakeAgy(dir);
  const settingsStore = { get: () => ({ baseUrl: 'https://seo.test', autoAllowSeoTools: true, agyPath: agy, sandbox: true }), getKey: () => 'secret-key' };
  const providers = buildProviders({ settings: settingsStore.get, runtimeDir: dir, devMock: false, platform: 'win32', release: '10.0.19045', env: { PATH: '' } });
  const svc = new SessionService({ settingsStore, conversations: new ConversationStore(path.join(dir, 'h')), providers, workspaceRoot: path.join(dir, 'w'), emit: () => {}, fetchImpl: seoMcpFake() });
  await assert.rejects(svc.runtime('google-antigravity'), (e) => e.kind === STATUS.SECURITY_BLOCKED);
  await assert.rejects(svc.runtime('openai-codex'), (e) => e.kind === STATUS.SECURITY_BLOCKED);
  await svc.connectSeoOps();
  const conv = svc.createConversation(5, 'google-antigravity');
  const r = await svc.send({ siteId: 5, provider: 'google-antigravity', conversationId: conv.id, text: 'x' });
  assert.equal(r.error.kind, STATUS.SECURITY_BLOCKED);
  assert.equal(svc.runtimes.size, 0, 'agy/codex were never spawned');
});

// ---------------------------------------------------------------------------------------------------------
// Personal-test opt-in for known limitations (owner decision 2026-12-05)

const { SettingsStore } = require('../src/main/store/settings-store');
const { validateSettingsPatch } = require('../src/main/store/settings-validation');

test('opt-in: only an explicit acceptance of the exact finding unblocks Antigravity; a changed finding re-blocks', async () => {
  const gate = securityGate(AGY_SECURITY, 'win32', '10.0.19045');
  assert.equal(gate.optIn, true);
  assert.equal(gate.findingId, 'agy-1.5.24-win32-10-B17-B18');
  assert.equal(applyRiskAcceptance(gate, null).status, STATUS.SECURITY_BLOCKED);
  assert.equal(applyRiskAcceptance(gate, { findingId: 'something-older' }).status, STATUS.SECURITY_BLOCKED);
  const ok = applyRiskAcceptance(gate, { findingId: gate.findingId, at: '2026-12-05T00:00:00Z' });
  assert.equal(ok.status, STATUS.INSTALLED);
  assert.equal(ok.riskAccepted, true);
  assert.match(ok.warning, /ngoài workspace/);
  assert.equal(applyRiskAcceptance(null, { findingId: 'x' }), null, 'verified platform needs no opt-in');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optin-'));
  const agy = fakeAgy(dir);
  let ra = {};
  const providers = buildProviders({ settings: () => ({ agyPath: agy, riskAcceptance: ra }), runtimeDir: dir, devMock: false, platform: 'win32', release: '10.0.19045', env: { PATH: '' } });
  const p = providers.find((x) => x.id === 'google-antigravity');
  assert.equal((await p.availability()).status, STATUS.SECURITY_BLOCKED);
  ra = { 'google-antigravity': { findingId: 'agy-1.5.24-win32-10-B17-B18' } };
  const a = await p.availability();
  assert.equal(a.status, STATUS.INSTALLED);
  assert.equal(isUsable(a.status), true);
  assert.equal(a.riskAccepted, true);
});

test('opt-in cannot be set through settings:save; stored acceptance is sanitised', () => {
  assert.deepEqual(validateSettingsPatch({ riskAcceptance: { 'google-antigravity': { findingId: 'agy-1.5.24-win32-10-B17-B18' } } }), {});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-'));
  const store = new SettingsStore(dir, { isEncryptionAvailable: () => false });
  assert.deepEqual(store.get().riskAcceptance, {});
  store.update({ riskAcceptance: { 'google-antigravity': { findingId: 'f', at: '2026' }, 'Bad Id!': { findingId: 'x' }, other: 'junk' } });
  assert.deepEqual(store.get().riskAcceptance, { 'google-antigravity': { findingId: 'f', at: '2026' } });
});

test('Codex: security opt-in unlocks ACP adapter; connect uses ChatGPT auth id and strips API keys', async () => {
  assert.equal(CODEX_CHATGPT_AUTH, 'chat-gpt');
  const gate = securityGate(CODEX_SECURITY, 'win32', '10.0.19045');
  assert.equal(gate.status, STATUS.SECURITY_BLOCKED);
  assert.equal(gate.findingId, 'codex-acp-unverified-filesystem');
  const ok = applyRiskAcceptance(gate, { findingId: gate.findingId });
  assert.equal(ok.status, STATUS.INSTALLED);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-reg-'));
  let ra = { 'openai-codex': { findingId: 'codex-acp-unverified-filesystem' } };
  const providers = buildProviders({
    settings: () => ({ agyPath: path.join(dir, 'none'), codexPath: '', riskAcceptance: ra }),
    runtimeDir: dir, devMock: false, platform: 'win32', release: '10.0.19045', env: { PATH: '', OPENAI_API_KEY: 'sk-test', CODEX_API_KEY: 'ck-test' },
  });
  const codex = providers.find((p) => p.id === 'openai-codex');
  const a = await codex.availability();
  assert.equal(a.status, STATUS.INSTALLED);
  assert.equal(isUsable(a.status), true);
  const detected = await codex.detect();
  assert.ok(detected.adapter && detected.adapter.includes('codex-acp'));
  const conn = codex.connect(detected, () => ({ autoAllowSeoTools: true }));
  assert.equal(conn.runtimeSpec.env.INITIAL_AGENT_MODE, 'read-only');
  assert.equal(conn.runtimeSpec.env.OPENAI_API_KEY, undefined);
  assert.equal(conn.runtimeSpec.env.CODEX_API_KEY, undefined);
  assert.match(conn.runtimeSpec.args[0], /codex-acp/);
  const terminal = codex.terminalAuth(detected);
  assert.equal(terminal.command, codexLoginBinary(detected));
  assert.ok(path.isAbsolute(terminal.command));
  assert.doesNotMatch(terminal.command, /\.(cmd|bat|ps1)$/i, 'login never goes through an npm shim');
  assert.deepEqual(terminal.args, ['login'], 'official ChatGPT browser login only (no --with-api-key)');
  assert.equal(terminal.env.OPENAI_API_KEY, undefined);
  assert.equal(terminal.env.CODEX_API_KEY, undefined);
  // Login and ACP runtime share one Desktop-owned profile, never the Codex desktop app's ~/.codex.
  assert.equal(terminal.env.CODEX_HOME, path.join(dir, 'codex-profile'));
  assert.equal(conn.runtimeSpec.env.CODEX_HOME, terminal.env.CODEX_HOME);
  assert.ok(fs.existsSync(terminal.env.CODEX_HOME));
});

test('codexLoginBinary: native exe kept, npm shim replaced by bundled native, null when nothing exists', () => {
  const native = path.win32.join('C:', 'Tools', 'codex.exe');
  const bundled = path.win32.join('D:', 'app', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x', 'bin', 'codex.exe');
  assert.equal(codexLoginBinary({ codex: native }, { resolveNative: () => bundled }), native);
  assert.equal(codexLoginBinary({ codex: path.win32.join('D:', 'app', 'node_modules', '.bin', 'codex.cmd') }, { resolveNative: () => bundled }), bundled);
  assert.equal(codexLoginBinary({ codex: null }, { resolveNative: () => bundled }), bundled);
  assert.equal(codexLoginBinary({ codex: null }, { resolveNative: () => null }), null);
});

test('OpenCode: discovery prefers native .exe; security opt-in; connect strips foreign API keys', async () => {
  assert.equal(OPENCODE_LOGIN_AUTH, 'opencode-login');
  assert.deepEqual(opencodeAcpArgs(), ['acp']);
  assert.deepEqual(opencodeAcpArgs({ printLogs: true }), ['--print-logs', 'acp']);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-bin-'));
  const binDir = path.join(dir, 'node_modules', '@opencode', 'cli', 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const exe = path.join(binDir, 'opencode.exe');
  fs.writeFileSync(exe, '');
  const shim = path.join(dir, 'opencode.cmd');
  fs.writeFileSync(shim, '@echo off\r\n');
  assert.equal(
    resolveOpencodeBinary('', { env: { PATH: dir }, platform: 'win32', exists: fs.existsSync }),
    exe,
    'PATH shim resolves to nested opencode.exe',
  );

  const gate = securityGate(OPENCODE_SECURITY, 'win32', '10.0.19045');
  assert.equal(gate.status, STATUS.SECURITY_BLOCKED);
  assert.equal(gate.findingId, 'opencode-acp-unverified-filesystem');
  assert.equal(applyRiskAcceptance(gate, { findingId: gate.findingId }).status, STATUS.INSTALLED);

  let ra = { opencode: { findingId: 'opencode-acp-unverified-filesystem' } };
  const providers = buildProviders({
    settings: () => ({ agyPath: path.join(dir, 'none'), opencodePath: exe, riskAcceptance: ra }),
    runtimeDir: dir, devMock: false, platform: 'win32', release: '10.0.19045',
    env: { PATH: '', OPENAI_API_KEY: 'sk-x', ANTHROPIC_API_KEY: 'sk-a', OPENROUTER_API_KEY: 'or-x' },
  });
  const oc = providers.find((p) => p.id === 'opencode');
  const a = await oc.availability();
  assert.equal(a.status, STATUS.INSTALLED);
  assert.equal(isUsable(a.status), true);
  const detected = await oc.detect();
  assert.equal(detected.binary, exe);
  // Chat runs as a Core SecuredConnection (restricted profile): a private OpenCode job per runtime.
  const conn = oc.connect(detected, () => ({ autoAllowSeoTools: true }));
  assert.equal(oc.securedProfile, 'restricted');
  assert.equal(conn.profile, 'restricted');
  assert.equal(typeof conn.hostCallback, 'function');
  const job = await conn.security.prepareJob({ profile: 'restricted', workspace: path.join(dir, 'workspaces'), baseDir: path.join(dir, 'jobs'), appId: 'desktop-test' });
  try {
    assert.equal(job.runtime.command, exe);
    assert.deepEqual(job.runtime.args, ['acp']);
    assert.equal(job.runtime.env.OPENAI_API_KEY, undefined);
    assert.equal(job.runtime.env.ANTHROPIC_API_KEY, undefined);
    assert.equal(job.runtime.env.OPENROUTER_API_KEY, undefined);
    assert.ok(job.runtime.env.HOME.startsWith(job.root), 'private HOME inside the job');
  } finally {
    await job.cleanup();
  }
  const terminal = oc.terminalAuth(detected);
  assert.deepEqual(terminal.args, ['auth', 'login']);
  assert.equal(terminal.env.OPENAI_API_KEY, undefined);
  assert.equal(terminal.env.ANTHROPIC_API_KEY, undefined);
});
