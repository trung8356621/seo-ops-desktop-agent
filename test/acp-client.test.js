'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { AcpConnection, classify, preparedResources, isRedundantRead, redundantReadReason, normalizedRead, requestSummary, BLOCK_REASONS } = require('../src/main/acp/acp-client');

const MOCK = path.join(__dirname, 'mock-acp-agent.js');
const mcp = [{ type: 'http', name: 'seo-ops', url: 'https://example.test/api/v1/external-agent/mcp', headers: [{ name: 'Authorization', value: 'Bearer x' }, { name: 'X-Site-Id', value: '5' }] }];

function connection(env = {}, policy = { autoAllowSeoTools: true }) {
  return new AcpConnection({
    clientInfo: { name: 'test', version: '0' },
    policy: () => policy,
    spawn: () => spawn(process.execPath, [MOCK], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] }),
  });
}

function spawnMock(env = {}) {
  return spawn(process.execPath, [MOCK], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
}

function collect(conn) {
  const events = [];
  conn.on('session-event', (sid, e) => events.push({ sid, ...e }));
  return events;
}

test('initialize, new session, streamed prompt, policy decisions', async () => {
  const conn = connection();
  const events = collect(conn);
  const info = await conn.start();
  assert.equal(info.protocolVersion, 1);
  assert.equal(info.mcpHttp, true);
  assert.equal(info.resume, true);
  const created = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  assert.equal(typeof created.sessionId, 'string');
  assert.ok(Array.isArray(created.configOptions) && created.configOptions.length >= 1);
  const sid = created.sessionId;
  const stop = await conn.prompt(sid, 'hello');
  assert.equal(stop, 'end_turn');
  const text = events.filter((e) => e.type === 'message.delta').map((e) => e.text).join('');
  assert.match(text, /Turn 1 · site 5 · shell=no · previous turns 0/);
  assert.ok(events.some((e) => e.type === 'tool.allowed' && e.tool === 'seo.site_list'));
  assert.ok(events.some((e) => e.type === 'tool.blocked' && e.by === 'policy' && /run_command/.test(e.title)));
  assert.ok(!JSON.stringify(events).includes('internal reasoning'), 'thought text must not be forwarded');
  assert.ok(events.some((e) => e.type === 'usage.updated' && e.used === 1234));
  assert.ok(events.some((e) => e.type === 'run.completed'));
  conn.stop();
});
test('follow-up keeps the same provider session', async () => {
  const conn = connection();
  const events = collect(conn);
  await conn.start();
  const { sessionId: sid } = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  await conn.prompt(sid, 'first');
  events.length = 0;
  await conn.prompt(sid, 'second');
  const text = events.filter((e) => e.type === 'message.delta').map((e) => e.text).join('');
  assert.match(text, /Turn 2 .* previous turns 1/);
  conn.stop();
});

test('cancel stops a running turn with run.cancelled', async () => {
  const conn = connection();
  const events = collect(conn);
  await conn.start();
  const { sessionId: sid } = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  const p = conn.prompt(sid, 'slow please');
  await new Promise((r) => {
    const t = setInterval(() => { if (events.some((e) => e.type === 'message.delta')) { clearInterval(t); r(); } }, 5);
  });
  assert.equal(conn.cancel(sid), true);
  assert.equal(await p, 'cancelled');
  assert.ok(events.some((e) => e.type === 'run.cancelled'));
  conn.stop();
});

test('ask mode: user approval resolves pending permission; cancel answers pending with cancelled', async () => {
  const conn = connection({}, { autoAllowSeoTools: false });
  const events = collect(conn);
  await conn.start();
  const { sessionId: sid } = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  const p = conn.prompt(sid, 'hello');
  await new Promise((r) => {
    const t = setInterval(() => { if (events.some((e) => e.type === 'approval.required')) { clearInterval(t); r(); } }, 5);
  });
  const ask = events.find((e) => e.type === 'approval.required');
  assert.equal(ask.tool, 'seo.site_list');
  assert.equal(conn.resolvePermission(ask.requestKey, true), true);
  assert.equal(await p, 'end_turn');
  assert.ok(events.some((e) => e.type === 'tool.allowed' && e.by === 'user'));
  conn.stop();
});

test('resume re-opens a stored session; unknown session is reported', async () => {
  const conn = connection();
  await conn.start();
  const { sessionId: sid } = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  conn.sessions.delete(sid); // simulate a client restart that forgot the session
  const opened = await conn.openSession({ sessionId: sid, cwd: process.cwd(), mcpServers: mcp });
  assert.equal(opened.status, 'resumed');
  assert.ok(Array.isArray(opened.configOptions));
  await assert.rejects(conn.openSession({ sessionId: 'nope', cwd: process.cwd(), mcpServers: mcp }));
  conn.stop();
});

test('session config options: discover model/thought and set_config_option', async () => {
  const conn = connection();
  const events = collect(conn);
  await conn.start();
  const created = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  const model = created.configOptions.find((o) => o.category === 'model');
  const thought = created.configOptions.find((o) => o.category === 'thought_level');
  assert.ok(model && model.currentValue === 'mock-model-high');
  assert.ok(thought && thought.currentValue === 'medium');
  const next = await conn.setConfigOption(created.sessionId, 'model', 'mock-model-low');
  assert.equal(next.find((o) => o.id === 'model').currentValue, 'mock-model-low');
  assert.ok(events.some((e) => e.type === 'config.updated'));
  conn.stop();
});

test('authenticate accepts ChatGPT method and rejects api-key', async () => {
  const conn = connection();
  const info = await conn.start();
  assert.ok(info.authMethods.some((m) => m.id === 'chat-gpt'));
  await conn.authenticate('chat-gpt');
  await assert.rejects(conn.authenticate('api-key'), (e) => e.kind === 'unsupported' || e.kind === 'provider_error');
  conn.stop();
});

test('authentication required maps to auth_required', async () => {
  const conn = connection({ MOCK_REQUIRE_AUTH: '1' });
  await conn.start();
  await assert.rejects(conn.newSession({ cwd: process.cwd(), mcpServers: mcp }), (e) => e.kind === 'auth_required');
  conn.stop();
});

test('agent without HTTP MCP support is refused before session/new', async () => {
  const conn = connection({ MOCK_NO_HTTP: '1' });
  await conn.start();
  await assert.rejects(conn.newSession({ cwd: process.cwd(), mcpServers: mcp }), (e) => e.kind === 'unsupported');
  conn.stop();
});

test('runtime exit fails the running turn as offline', async () => {
  const conn = connection();
  const events = collect(conn);
  await conn.start();
  const { sessionId: sid } = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  const p = conn.prompt(sid, 'slow please');
  await new Promise((r) => {
    const t = setInterval(() => { if (events.some((e) => e.type === 'message.delta')) { clearInterval(t); r(); } }, 5);
  });
  conn.child.kill();
  await assert.rejects(p, (e) => e.kind === 'offline');
  assert.ok(events.some((e) => e.type === 'run.failed'));
});

test('cancel while an approval is pending answers it with cancelled', async () => {
  const conn = connection({}, { autoAllowSeoTools: false });
  const events = collect(conn);
  await conn.start();
  const { sessionId: sid } = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  const p = conn.prompt(sid, 'hello');
  await new Promise((r) => {
    const t = setInterval(() => { if (events.some((e) => e.type === 'approval.required')) { clearInterval(t); r(); } }, 5);
  });
  assert.equal(conn.cancel(sid), true);
  assert.equal(conn.pendingPermissions.size, 0);
  assert.equal(await p, 'cancelled');
  conn.stop();
});

test('ACP transport is the pinned official SDK; the hand-written JSON-RPC peer is gone', () => {
  const pkg = require('../package.json');
  assert.match(pkg.dependencies['@agentclientprotocol/sdk'], /^\d+\.\d+\.\d+$/, 'SDK version must be pinned exactly');
  assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'node_modules', '@agentclientprotocol', 'sdk', 'package.json'), 'utf8')).version, pkg.dependencies['@agentclientprotocol/sdk']);
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'src', 'main', 'acp', 'jsonrpc.js')));
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'acp', 'acp-client.js'), 'utf8'), /require\('\.\/sdk-peer'\)/);
});

test('concurrent start() spawns the runtime once', async () => {
  let spawns = 0;
  const conn = new AcpConnection({ spawn: () => { spawns++; return spawnMock(); }, clientInfo: { name: 't', version: '0' }, policy: () => ({ autoAllowSeoTools: true }) });
  const [a, b] = await Promise.all([conn.start(), conn.start()]);
  assert.equal(spawns, 1);
  assert.equal(a, b);
  conn.stop();
});

test('initialize timeout maps to timeout without retry', async () => {
  let spawns = 0;
  const conn = new AcpConnection({ spawn: () => { spawns++; return spawnMock({ MOCK_SILENT: '1' }); }, clientInfo: { name: 't', version: '0' }, policy: () => ({ autoAllowSeoTools: true }), initTimeoutMs: 300 });
  await assert.rejects(conn.start().catch((e) => { throw classify(e); }), (e) => e.kind === 'timeout');
  assert.equal(spawns, 1);
  conn.stop();
});

test('prepared context blocks route/context refetch, exact duplicates and bare re-reads only', () => {
  const session = { seenReadCalls: new Set(), preparedResources: preparedResources({ capability: 'seo_audit.worst_articles', datasets: ['article'] }) };
  const read = (args) => ({ rawInput: { arguments: args } });
  assert.equal(redundantReadReason('seo.intent_route', { rawInput: {} }, session), 'route_already_prepared');
  assert.equal(redundantReadReason('seo.context_prepare', { rawInput: {} }, session), 'route_already_prepared');
  // Bare first page of a prepared resource is already in context (scope keys and default paging don't change that).
  assert.equal(redundantReadReason('seo.data_read', read({ resource: 'articles' }), session), 'already_in_context');
  assert.equal(redundantReadReason('seo.data_read', read({ resource: 'articles', site_id: 5, offset: 0, limit: 25 }), session), 'already_in_context');
  // Pagination, larger pages, detail, search, filters and tasks are valid additional retrieval.
  for (const extra of [{ offset: 25 }, { page: 2 }, { limit: 100 }, { article_ref: 'abc' }, { query: 'túi vải' }, { status: 'published' }, { task: 'improve' }, { projection: 'full' }, { period: '30d' }]) {
    assert.equal(redundantReadReason('seo.data_read', read({ resource: 'articles', ...extra }), session), null, JSON.stringify(extra));
  }
  // Another resource is new; the same request again in the turn is a duplicate (even with reordered/default args).
  assert.equal(isRedundantRead('seo.data_read', read({ resource: 'internal_links' }), session), false);
  session.seenReadCalls.add(normalizedRead('seo.data_read', read({ resource: 'internal_links', page: 1 })));
  assert.equal(redundantReadReason('seo.data_read', read({ data_language: 'vi', resource: 'internal_links' }), session), 'duplicate_request');
  assert.equal(redundantReadReason('seo.data_read', read({ resource: 'internal_links', page: 2 }), session), null);
  // The request summary never carries credential-like keys.
  assert.deepEqual(requestSummary(read({ resource: 'articles', api_key: 'x', token: 'y' })), { resource: 'articles' });
  assert.ok(BLOCK_REASONS.already_in_context);
});

test('prompt timeout cancels and removes the stuck session so a new turn can recover', async () => {
  const conn = new AcpConnection({ spawn: () => spawnMock(), clientInfo: { name: 't', version: '0' }, policy: () => ({ autoAllowSeoTools: true }), promptTimeoutMs: 50 });
  await conn.start();
  const { sessionId: sid } = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  await assert.rejects(conn.prompt(sid, 'slow please'), (e) => e.kind === 'timeout');
  assert.equal(conn.sessions.has(sid), false);
  conn.stop();
});

