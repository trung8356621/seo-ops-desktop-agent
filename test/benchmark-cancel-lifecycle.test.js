'use strict';

// Replay tests for the 2026-12-11 Owner evidence (KF Kit benchmark):
//  - Bug 1: a benchmark had no Cancel → task-scoped cancel through runTask.onStart (exact turn + ACP session only),
//    no carry-over, runtime cleanup when Electron goes away.
//  - Bug 2: Codex ended the turn "cancelled" ~6.5 s in, request 0 — the app declined its shell read and Codex's only
//    non-accept decision is `cancel`. Replayed with the mock agent (MOCK_ABORT_ON_REJECT) — no real Provider.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, fork } = require('node:child_process');
const { SessionService } = require('../src/main/session-service');
const { LocalDb, SqliteConversationStore } = require('../src/main/store/local-db');
const { AcpConnection } = require('../src/main/acp/acp-client');

const MOCK = path.join(__dirname, 'mock-acp-agent.js');
const TASK = '<manager_task kind="link_pool.replenish">\n{"candidates":[{"article_id":1,"inbound":0,"focus_keyword":"a"}]}\n</manager_task>';

function fakeSeoOps() {
  return async (url, init = {}) => {
    if (url.endsWith('/context')) return { ok: true, json: async () => ({ version: 'v', content_sha256: 'c', files: [] }) };
    const body = JSON.parse(init.body);
    const result = {
      initialize: { protocolVersion: '2025-03-26', serverInfo: { name: 'seo-ops' }, connection: { id: 17, name: 'mgr', scopes: ['seo:analysis:read'], read_only: true, account_owner_id: 2, site_id: null } },
      'tools/list': { tools: [{ name: 'seo.site_list' }] },
      'tools/call': { structuredContent: { sites: [{ site_id: 3, domain: 'a.test', status: 'active', primary_language: 'vi', languages: [{ code: 'vi' }] }], connection_site_id: null } },
    }[body.method];
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
}

function service(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-cancel-'));
  const ldb = new LocalDb(path.join(dir, 'nm.sqlite'));
  const events = [];
  const provider = {
    id: 'mock-acp', kind: 'acp', label: 'Mock', billing: 'none',
    detect: async () => ({ available: true, version: 'mock' }),
    availability: async () => ({ status: 'available', version: 'mock' }),
    connect: (_d, policy) => new AcpConnection({
      clientInfo: { name: 't', version: '0' }, policy,
      spawn: () => spawn(process.execPath, [MOCK], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } }),
    }),
  };
  const svc = new SessionService({
    settingsStore: { get: () => ({ baseUrl: 'https://seo.test', autoAllowSeoTools: true }), getKey: () => 'k' },
    conversations: new SqliteConversationStore(ldb), localDb: ldb, providers: [provider],
    workspaceRoot: path.join(dir, 'w'), emit: (e) => events.push(e), fetchImpl: fakeSeoOps(),
  });
  return { svc, events, ldb };
}

const task = (extra = {}) => ({ siteId: 3, dataLanguage: 'vi', provider: 'mock-acp', kind: 'foundation.survey.benchmark', title: 'KF benchmark', prompt: TASK, workspaceScope: 'kf-bench', ...extra });

test('Bug 2 replay: Provider ends the turn "cancelled" after the app declines a shell read → provider_stopped, not "task cancelled"', async () => {
  const { svc, events, ldb } = service({ MOCK_ABORT_ON_REJECT: '1' });
  try {
    await svc.connectSeoOps();
    const err = await svc.runTask(task()).then(() => null, (e) => e);
    assert.ok(err, 'must fail');
    assert.equal(err.kind, 'provider_stopped');
    assert.match(err.message, /Provider tự dừng turn sau khi ứng dụng chặn 1 thao tác/);
    assert.match(err.message, /Get-Content/);
    assert.doesNotMatch(err.message, /Agent task đã bị hủy/);
    const finished = events.find((e) => e.type === 'task.finished');
    assert.equal(finished.outcome, 'failed');
  } finally { svc.shutdown(); ldb.close(); }
});

test('Bug 1: onStart cancel stops exactly that task + its ACP session; a parallel task completes; a rerun is not cancelled', async () => {
  const { svc, ldb } = service({ MOCK_TASK_DELAY_MS: '600' });
  try {
    await svc.connectSeoOps();
    let handle = null;
    const cancelled = svc.runTask(task({ onStart: (h) => { handle = h; } })).then(() => null, (e) => e);
    const other = svc.runTask(task({ kind: 'foundation.strategy', title: 'other task' }));
    while (!handle || !svc.activeTurns.get(handle.conversationId).sessionId) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50)); // prompt in flight
    assert.equal(handle.cancel(), true);
    const err = await cancelled;
    assert.equal(err && err.kind, 'cancelled');
    const ok = await other;
    assert.match(ok.text, /manager-task/, 'other task/session unaffected');
    assert.equal(svc.activeTurns.size, 0, 'no active turn left behind');
    const again = await svc.runTask(task());
    assert.match(again.text, /manager-task/, 'rerun after cancel completes (no carried-over cancellation)');
  } finally { svc.shutdown(); ldb.close(); }
});

test('Bug 1: shutdown cancels running turns before stopping runtimes', async () => {
  const { svc, ldb } = service({ MOCK_TASK_DELAY_MS: '2000' });
  try {
    await svc.connectSeoOps();
    let handle = null;
    const run = svc.runTask(task({ onStart: (h) => { handle = h; } })).then(() => null, (e) => e);
    while (!handle || !svc.activeTurns.get(handle.conversationId).sessionId) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    const turn = svc.activeTurns.get(handle.conversationId);
    svc.shutdown();
    assert.equal(turn.cancelRequested, true);
    const err = await run;
    assert.equal(err && err.kind, 'cancelled');
  } finally { ldb.close(); }
});

test('Bug 1: Electron killed (IPC disconnect) → ACP proxy host kills the provider process tree before exiting', async () => {
  const pidFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bench-pid-')), 'agent.pid');
  const host = fork(path.join(__dirname, '..', 'src', 'main', 'acp', 'acp-proxy-host.js'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const reply = new Promise((resolve) => host.on('message', (m) => { if (m && m.type === 'response') resolve(m); }));
  host.send({ type: 'configure', clientInfo: { name: 't', version: '0' }, policy: { autoAllowSeoTools: false }, runtime: { command: process.execPath, args: [MOCK], env: { ...process.env, MOCK_PID_FILE: pidFile } } });
  host.send({ type: 'request', id: 1, method: 'start', args: [] });
  const started = await reply;
  assert.equal(started.ok, true);
  const agentPid = Number(fs.readFileSync(pidFile, 'utf8'));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.equal(alive(agentPid), true);
  const exited = new Promise((resolve) => host.on('exit', resolve));
  host.disconnect(); // what a force-closed Electron main looks like to the proxy host
  await exited;
  for (let i = 0; i < 50 && alive(agentPid); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(agentPid), false, 'provider process must not outlive the proxy host');
});
