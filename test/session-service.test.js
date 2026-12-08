'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { SessionService } = require('../src/main/session-service');
const { ConversationStore } = require('../src/main/store/conversation-store');
const { AcpConnection } = require('../src/main/acp/acp-client');

const MOCK = path.join(__dirname, 'mock-acp-agent.js');

function fakeSeoOps({ readOnly = true, sites = [{ site_id: 5, domain: 'a.test', status: 'active' }] } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('/context')) return { ok: true, json: async () => ({ version: 'v', content_sha256: 'c', files: [] }) };
    const body = JSON.parse(init.body);
    calls.push({ method: body.method, auth: init.headers.Authorization, site: init.headers['X-Site-Id'] || null });
    const result = {
      initialize: { protocolVersion: '2025-03-26', serverInfo: { name: 'seo-ops' }, connection: { id: 9, name: 'native-poc', scopes: ['seo:analysis:read'], read_only: readOnly, account_owner_id: 1, site_id: 5 } },
      'tools/list': { tools: [{ name: 'seo.site_list' }, { name: 'seo.data_read' }, { name: 'seo.context_prepare' }] },
      'tools/call': { structuredContent: { sites, connection_site_id: 5 } },
    }[body.method];
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
  return { fetchImpl, calls };
}

function service(fetchImpl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svc-'));
  const settings = { baseUrl: 'https://seo.test', autoAllowSeoTools: true };
  const settingsStore = { get: () => settings, getKey: () => 'secret-key' };
  const events = [];
  const providers = [{
    id: 'mock-acp', kind: 'acp', label: 'Mock', billing: 'none',
    detect: async () => ({ available: true, version: 'mock' }),
    availability: async () => ({ status: 'available', version: 'mock' }),
    connect: (_d, policy) => new AcpConnection({ clientInfo: { name: 't', version: '0' }, policy, spawn: () => spawn(process.execPath, [MOCK], { stdio: ['pipe', 'pipe', 'pipe'] }) }),
  }];
  const svc = new SessionService({ settingsStore, conversations: new ConversationStore(path.join(dir, 'h')), providers, workspaceRoot: path.join(dir, 'w'), emit: (e) => events.push(e), fetchImpl });
  return { svc, events, dir };
}

test('end-to-end with mock runtime: site scope, history, follow-up, key never in history', async () => {
  const { fetchImpl, calls } = fakeSeoOps();
  const { svc, events, dir } = service(fetchImpl);
  const state = await svc.connectSeoOps();
  assert.deepEqual(state.sites.map((s) => s.siteId), [5]);
  assert.ok(calls.every((c) => c.auth === 'Bearer secret-key'));
  assert.throws(() => svc.createConversation(6, 'mock-acp'), (e) => e.kind === 'permission_denied');

  const conv = svc.createConversation(5, 'mock-acp');
  const r1 = await svc.send({ siteId: 5, provider: 'mock-acp', conversationId: conv.id, text: 'Website có bao nhiêu bài?' });
  assert.equal(r1.outcome, 'completed');
  const r2 = await svc.send({ siteId: 5, provider: 'mock-acp', conversationId: conv.id, text: 'Còn bài yếu nhất?' });
  assert.equal(r2.outcome, 'completed');
  const saved = svc.getConversation(5, 'mock-acp', conv.id);
  assert.equal(saved.messages.length, 4);
  assert.match(saved.messages[1].text, /Turn 1 · site 5/);
  assert.match(saved.messages[3].text, /Turn 2 .* previous turns 1/);
  assert.ok(saved.messages[3].metrics.totalMs >= 0);
  assert.equal(saved.messages[3].metrics.blocked.length, 1);
  assert.ok(events.some((e) => e.conversationId === conv.id && e.type === 'message.delta'));

  const allFiles = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((f) => (f.isDirectory() ? walk(path.join(d, f.name)) : allFiles.push(path.join(d, f.name))));
  walk(dir);
  for (const f of allFiles) assert.ok(!fs.readFileSync(f, 'utf8').includes('secret-key'), `key leaked into ${f}`);
  svc.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('write-capable connection keys are refused', async () => {
  const { fetchImpl } = fakeSeoOps({ readOnly: false });
  const { svc } = service(fetchImpl);
  await assert.rejects(svc.connectSeoOps(), (e) => e.kind === 'permission_denied');
});

test('P0 lifecycle: run survives renderer, snapshot while running, single terminal event, counts', async () => {
  const { fetchImpl } = fakeSeoOps();
  const { svc, events, dir } = service(fetchImpl);
  await svc.connectSeoOps();
  const conv = svc.createConversation(5, 'mock-acp');
  const pending = svc.send({ siteId: 5, provider: 'mock-acp', conversationId: conv.id, text: 'slow question' });
  // "Navigate away and back": the renderer only re-reads state; the run keeps executing in main.
  await new Promise((r) => setTimeout(r, 300));
  const snap = svc.activeTurn(conv.id);
  assert.ok(snap, 'snapshot available while running');
  assert.equal(snap.conversationId, conv.id);
  assert.ok(['routing', 'provider'].includes(snap.phase));
  const mid = svc.getConversation(5, 'mock-acp', conv.id);
  assert.equal(mid.running, true);
  assert.equal(mid.messages.filter((m) => m.role === 'assistant').length, 0, 'not settled as interrupted while live');
  assert.ok(svc.listConversations(5, 'mock-acp').find((c) => c.id === conv.id).running);
  await assert.rejects(svc.send({ siteId: 5, provider: 'mock-acp', conversationId: conv.id, text: 'again' }), (e) => e.kind === 'busy');
  const r = await pending;
  assert.equal(r.outcome, 'completed');
  assert.equal(svc.activeTurn(conv.id), null);
  const finished = events.filter((e) => e.type === 'turn.finished' && e.conversationId === conv.id);
  assert.equal(finished.length, 1, 'exactly one terminal event');
  assert.equal(finished[0].outcome, 'completed');
  assert.equal(events.filter((e) => e.type === 'turn.started' && e.conversationId === conv.id).length, 1);
  const saved = svc.getConversation(5, 'mock-acp', conv.id);
  assert.equal(saved.running, false);
  assert.equal(saved.activeTurn, null);
  assert.equal(saved.messages.length, 2);
  assert.equal(saved.messages[1].metrics.providerPrompts, 1, 'one provider invocation');
  svc.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('P0 lifecycle: stale running marker settles once as interrupted; retry is explicit and re-sends', async () => {
  const { fetchImpl } = fakeSeoOps();
  const { svc, events, dir } = service(fetchImpl);
  await svc.connectSeoOps();
  const conv = svc.createConversation(5, 'mock-acp');
  // Simulate an app crash mid-run: the user message and the running marker were persisted, no answer.
  const stored = svc.conversations.get(svc.seo.profileId, 5, conv.dataLanguage, 'mock-acp', conv.id);
  stored.messages.push({ role: 'user', text: 'Website có bao nhiêu bài?', at: new Date().toISOString() });
  stored.activeTurn = { startedAt: new Date(Date.now() - 5000).toISOString() };
  svc.conversations.save(stored);
  const first = svc.getConversation(5, 'mock-acp', conv.id);
  assert.equal(first.running, false);
  assert.equal(first.messages.length, 2);
  assert.equal(first.messages[1].outcome, 'interrupted');
  const second = svc.getConversation(5, 'mock-acp', conv.id);
  assert.equal(second.messages.length, 2, 'settled only once; reopening never resubmits');
  assert.equal(events.filter((e) => e.type === 'turn.started').length, 0, 'no automatic run on reopen');
  const r = await svc.retry({ siteId: 5, provider: 'mock-acp', conversationId: conv.id });
  assert.equal(r.outcome, 'completed');
  const after = svc.getConversation(5, 'mock-acp', conv.id);
  assert.equal(after.messages.length, 4);
  assert.equal(after.messages[2].text, 'Website có bao nhiêu bài?');
  assert.equal(events.filter((e) => e.type === 'turn.finished').length, 1);
  svc.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});
