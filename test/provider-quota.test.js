'use strict';

// Shared Provider quota state (B-KF-20 detector reused): per Provider/Model hold, persisted in Settings, lifted at
// reset_at, checked by Main before every task. Mock/replay only — no real Provider is called.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const PQ = require('../src/main/provider-quota');
const { SettingsStore } = require('../src/main/store/settings-store');
const { SessionService } = require('../src/main/session-service');
const { LocalDb, SqliteConversationStore } = require('../src/main/store/local-db');
const { AcpConnection } = require('../src/main/acp/acp-client');

// Exact assistant text of live batch #43 (Antigravity, 2026-12-12).
const B43 = '\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 13h8m34s.\n';
const MOCK = path.join(__dirname, 'mock-acp-agent.js');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('quota store: model scope, provider scope, expiry at reset_at, fallback hold without reset, manual clear', () => {
  const t0 = Date.parse('2026-12-12T12:02:56.529Z');
  const notice = PQ.providerQuotaNotice(B43, new Date(t0));
  let all = PQ.recordQuota({}, 'google-antigravity', { model: 'gemini-4-hydrogen', modelName: 'Gemini 4 Hydrogen', selection: 'gemini-4-hydrogen' }, notice, t0);
  const hold = PQ.quotaFor(all, 'google-antigravity', 'gemini-4-hydrogen', t0 + 1000);
  assert.equal(hold.reset_at, '2026-12-13T01:11:30.529Z');
  assert.equal(hold.reset_estimated, false);
  assert.equal(PQ.quotaFor(all, 'google-antigravity', 'claude-x', t0 + 1000), null, 'another Model of the same Provider stays usable');
  assert.equal(PQ.quotaFor(all, 'opencode', 'gemini-4-hydrogen', t0 + 1000), null, 'other Providers untouched');
  assert.equal(PQ.quotaFor(all, 'google-antigravity', 'gemini-4-hydrogen', Date.parse('2026-12-13T01:11:31Z')), null, 'lifted at reset_at, no Provider call');
  // Model unknown → provider-wide hold; no reset time → bounded fallback hold, never indefinite.
  all = PQ.recordQuota(all, 'agy2', {}, PQ.providerQuotaNotice('Rate limit exceeded.'), t0);
  const p = PQ.quotaFor(all, 'agy2', 'any-model', t0);
  assert.equal(p.scope, 'provider');
  assert.equal(p.reset_estimated, true);
  assert.equal(Date.parse(p.reset_at) - t0, PQ.QUOTA_FALLBACK_HOLD_MS);
  assert.equal(PQ.quotaFor(all, 'agy2', 'any-model', t0 + PQ.QUOTA_FALLBACK_HOLD_MS + 1), null);
  // Manual refresh of one Model / a whole Provider.
  all = PQ.clearQuota(all, 'google-antigravity', 'gemini-4-hydrogen');
  assert.equal(PQ.quotaFor(all, 'google-antigravity', 'gemini-4-hydrogen', t0), null);
  assert.ok(PQ.quotaFor(all, 'agy2', 'x', t0));
  all = PQ.clearQuota(all, 'agy2');
  assert.deepEqual(all, {});
  // Garbage in settings never becomes a hold.
  assert.deepEqual(PQ.sanitizeProviderQuota({ 'Bad Id': [{}], x: [{ scope: 'model', reset_at: 'nope' }], y: 'z' }), {});
});

function harness(dir, { quotaText = null, prefs = { model: 'mock-model-high' } } = {}) {
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('/context')) return { ok: true, json: async () => ({ version: 'v', content_sha256: 'c', files: [] }) };
    const body = JSON.parse(init.body);
    const result = {
      initialize: { protocolVersion: '2025-03-26', serverInfo: { name: 'seo-ops' }, connection: { id: 17, name: 'mgr', scopes: ['seo:analysis:read'], read_only: true, account_owner_id: 2, site_id: null } },
      'tools/list': { tools: [{ name: 'seo.site_list' }] },
      'tools/call': { structuredContent: { sites: [{ site_id: 5, domain: 'b.test', status: 'active', primary_language: 'vi', languages: [{ code: 'vi' }] }], connection_site_id: null } },
    }[body.method];
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
  const settingsStore = new SettingsStore(path.join(dir, 'settings'), null);
  settingsStore.getKey = () => 'secret-key';
  settingsStore.update({ baseUrl: 'https://seo.test', providerModels: { 'mock-acp': prefs } });
  const ldb = new LocalDb(path.join(dir, `nm-${Math.random().toString(36).slice(2)}.sqlite`));
  const env = { ...process.env, ...(quotaText ? { MOCK_QUOTA_TEXT: quotaText } : {}) };
  const provider = {
    id: 'mock-acp', kind: 'acp', label: 'Mock', billing: 'none',
    detect: async () => ({ available: true, version: 'mock' }),
    availability: async () => ({ status: 'available', version: 'mock' }),
    connect: (_d, policy) => new AcpConnection({ clientInfo: { name: 't', version: '0' }, policy, spawn: () => spawn(process.execPath, [MOCK], { stdio: ['pipe', 'pipe', 'pipe'], env }) }),
  };
  const events = [];
  const svc = new SessionService({
    settingsStore, conversations: new SqliteConversationStore(ldb), localDb: ldb, providers: [provider],
    workspaceRoot: path.join(dir, 'w'), emit: (e) => events.push(e), fetchImpl,
  });
  return { svc, ldb, events, settingsStore };
}
const task = (svc, extra = {}) => svc.runTask({
  siteId: 5, dataLanguage: 'vi', provider: 'mock-acp', kind: 'foundation.survey', title: 'Keyword Foundation · lô 43 50',
  prompt: '```manager-task\n{"task":"foundation.survey"}\n```', workspaceScope: 'kf-survey', ...extra,
});

test('Main: a quota reply is recorded for the Provider/Model, survives restart, blocks the next task before any session; other Model allowed; manual refresh', async () => {
  const dir = tmp('pq-svc-');
  const a = harness(dir, { quotaText: B43 });
  await a.svc.connectSeoOps();
  const out = await task(a.svc);
  assert.match(out.text, /Individual quota reached/, 'the turn itself is not altered (callers still see the notice)');
  assert.ok(a.events.some((e) => e.type === 'provider.quota'));
  const saved = a.settingsStore.get().providerQuota['mock-acp'];
  assert.equal(saved.length, 1);
  assert.equal(saved[0].model, 'mock-model-high');
  assert.equal(saved[0].reset_estimated, false);
  a.svc.shutdown(); a.ldb.close();

  // Restart Desktop: new process state, same settings file.
  const b = harness(dir);
  await b.svc.connectSeoOps();
  const listed = (await b.svc.listProviders()).find((p) => p.id === 'mock-acp');
  assert.equal(listed.quota.length, 1);
  assert.equal(listed.quotaBlocked.model, 'mock-model-high', 'saved selection is shown as blocked');
  const before = b.ldb.db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n;
  await assert.rejects(task(b.svc), (e) => e.kind === 'provider_quota_exhausted' && e.providerQuota.model === 'mock-model-high' && /reset lúc/.test(e.message));
  assert.equal(b.ldb.db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n, before, 'refused before a conversation/session is created');
  // A different Model of the same Provider is not locked.
  const other = await task(b.svc, { sessionConfig: { model: 'mock-model-low', thoughtLevel: null } });
  assert.ok(other.conversationId);
  // Validation used by a Provider switch refuses a held selection without opening a session.
  const v = await b.svc.validateProviderSelection('mock-acp');
  assert.equal(v.ok, false);
  assert.match(v.error, /hết quota/);
  // Manual refresh (upgraded plan / other account) — no Provider call.
  b.svc.clearProviderQuota('mock-acp', 'mock-model-high');
  assert.equal((await b.svc.listProviders()).find((p) => p.id === 'mock-acp').quotaBlocked, null);
  const again = await task(b.svc);
  assert.ok(again.conversationId);
  b.svc.shutdown(); b.ldb.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Main: an expired hold no longer blocks; a hold without reset time is bounded; Provider default selection is matched after restart', async () => {
  const dir = tmp('pq-exp-');
  const a = harness(dir, { quotaText: 'Usage limit reached for your account.', prefs: { model: null } });
  await a.svc.connectSeoOps();
  await task(a.svc);
  const saved = a.settingsStore.get().providerQuota['mock-acp'][0];
  assert.equal(saved.reset_estimated, true);
  assert.ok(Date.parse(saved.reset_at) - Date.now() <= PQ.QUOTA_FALLBACK_HOLD_MS);
  assert.equal(saved.selection, null);
  a.svc.shutdown(); a.ldb.close();
  const b = harness(dir, { prefs: { model: null } });
  await b.svc.connectSeoOps();
  await assert.rejects(task(b.svc), (e) => e.kind === 'provider_quota_exhausted' && /ước tính|không báo giờ reset/.test(e.message));
  // Clock passes reset_at: write the same hold in the past → usable again without any Provider check.
  b.settingsStore.update({ providerQuota: { 'mock-acp': [{ ...saved, reset_at: new Date(Date.now() - 1000).toISOString() }] } });
  assert.equal(b.svc.quotaBlock('mock-acp', null), null);
  const ok = await task(b.svc);
  assert.ok(ok.conversationId);
  b.svc.shutdown(); b.ldb.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ordinary task answers never create a hold', async () => {
  const dir = tmp('pq-ok-');
  const a = harness(dir);
  await a.svc.connectSeoOps();
  await task(a.svc);
  await task(a.svc);
  assert.deepEqual(a.settingsStore.get().providerQuota, {});
  a.svc.shutdown(); a.ldb.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
