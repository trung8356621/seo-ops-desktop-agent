'use strict';
// Codex/terminal Provider login lifecycle: one CLI login server at a time, one runtime start at a time,
// no login under a live turn, and the runtime is restarted to read the profile the CLI wrote.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { SessionService } = require('../src/main/session-service');
const { ConversationStore } = require('../src/main/store/conversation-store');
const { STATUS } = require('../src/main/provider-status');

class FakeConn extends EventEmitter {
  constructor(log, startDelay) { super(); this.log = log; this.startDelay = startDelay; this.ready = false; this.stopped = false; }
  get running() { return this.ready && !this.stopped; }
  async start() {
    this.log.starts += 1;
    await new Promise((r) => setTimeout(r, this.startDelay));
    this.ready = true;
    this.info = { authMethods: [{ id: 'chat-gpt', name: 'ChatGPT' }] };
    return this.info;
  }
  stop() { if (!this.stopped) { this.stopped = true; this.log.stops += 1; } }
  async newSession() {
    return { sessionId: `s${this.log.starts}`, configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }] }] };
  }
}

function fakeCodexProvider(log, { startDelay = 30 } = {}) {
  return {
    id: 'openai-codex', kind: 'acp', label: 'OpenAI Codex (ChatGPT)',
    preferredAuthMethodId: 'chat-gpt', preferInteractiveAuth: true, authLabel: 'ChatGPT',
    terminalAuth: () => ({ command: 'C:\codex.exe', args: ['login'], env: { CODEX_HOME: 'X' } }),
    detect: async () => ({ available: true, codex: 'C:\codex.exe', adapter: 'a.js' }),
    availability: async () => ({ status: STATUS.INSTALLED }),
    connect: () => { const c = new FakeConn(log, startDelay); log.conns.push(c); return c; },
  };
}

function service(provider, interactiveAuth) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-life-'));
  const settingsStore = { data: { providerModels: {}, riskAcceptance: {} }, get() { return this.data; }, update(p) { this.data = { ...this.data, ...p }; return this.data; } };
  return new SessionService({
    settingsStore, conversations: new ConversationStore(path.join(dir, 'h')), providers: [provider],
    workspaceRoot: path.join(dir, 'w'), emit: () => {}, fetchImpl: async () => ({ ok: true, json: async () => ({}) }), interactiveAuth,
  });
}

test('double click joins one CLI login; runtime is not started before the CLI login', async () => {
  const log = { starts: 0, stops: 0, conns: [] };
  let logins = 0; let release;
  const gate = new Promise((r) => { release = r; });
  const svc = service(fakeCodexProvider(log), async (spec) => {
    logins += 1;
    assert.deepEqual(spec.args, ['login']);
    if (logins === 1) assert.equal(log.starts, 0, 'first login: no ACP runtime is started before the CLI login');
    await gate;
  });
  const a = svc.loginProvider('openai-codex');
  const b = svc.loginProvider('openai-codex');
  assert.equal(a, b, 'second click returns the same in-flight login');
  await new Promise((r) => setTimeout(r, 20));
  release();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(logins, 1, 'exactly one `codex login` process (one listener on 127.0.0.1:1455)');
  assert.equal(ra.confirmed, true);
  assert.equal(ra.methodId, 'chat-gpt');
  assert.equal(ra.name, 'ChatGPT');
  assert.equal(rb.models, 1);
  assert.equal(log.starts, 1, 'one fresh runtime confirms the login via session/new');
  // A later click starts a new login (in-flight entry cleared).
  await svc.loginProvider('openai-codex');
  assert.equal(logins, 2);
  await svc.stopRuntime('openai-codex');
});

test('failed CLI login clears in-flight state and surfaces the error', async () => {
  const log = { starts: 0, stops: 0, conns: [] };
  let calls = 0;
  const svc = service(fakeCodexProvider(log), async () => {
    calls += 1;
    const e = new Error('Đăng nhập Provider chưa hoàn tất (exit code 1).'); e.kind = 'auth_required'; throw e;
  });
  await assert.rejects(svc.loginProvider('openai-codex'), (e) => e.kind === 'auth_required');
  await assert.rejects(svc.loginProvider('openai-codex'), (e) => e.kind === 'auth_required');
  assert.equal(calls, 2);
  assert.equal(log.starts, 0, 'no runtime started when the login did not complete');
});

test('login is refused while the provider owns a live turn (current run untouched)', async () => {
  const log = { starts: 0, stops: 0, conns: [] };
  let calls = 0;
  const svc = service(fakeCodexProvider(log), async () => { calls += 1; });
  svc.activeTurns.set('run-1', { provider: 'openai-codex' });
  await assert.rejects(svc.loginProvider('openai-codex'), (e) => e.kind === 'busy');
  assert.equal(calls, 0);
  assert.equal(log.stops, 0);
});

test('concurrent runtime() calls during a slow start share one runtime (no orphaned app-server)', async () => {
  const log = { starts: 0, stops: 0, conns: [] };
  const svc = service(fakeCodexProvider(log, { startDelay: 80 }), async () => {});
  const [c1, c2, c3] = await Promise.all([svc.runtime('openai-codex'), svc.runtime('openai-codex'), svc.runtime('openai-codex')]);
  assert.equal(log.conns.length, 1);
  assert.equal(c1, c2); assert.equal(c2, c3);
  assert.equal(await svc.runtime('openai-codex'), c1, 'running runtime is reused');
  // A dead runtime is stopped before being replaced.
  c1.stopped = true;
  const c4 = await svc.runtime('openai-codex');
  assert.notEqual(c4, c1);
  assert.equal(log.conns.length, 2);
  await svc.stopRuntime('openai-codex');
});
