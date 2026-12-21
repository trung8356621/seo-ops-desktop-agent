'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSecuredOpenCodeConnection, isSeoOpsRead } = require('../src/main/acp/secured-opencode');
const { SessionService } = require('../src/main/session-service');

const mcp = (...tools) => ({ operation: 'mcp', resources: tools.map((t) => ({ type: 'mcp', value: `seo-ops/${t}` })) });

test('secured OpenCode: only read-only SEO-OPS MCP tools count as SEO reads', () => {
  assert.equal(isSeoOpsRead(mcp('seo_data_read')), true);
  assert.equal(isSeoOpsRead(mcp('seo.site_list')), true);
  assert.equal(isSeoOpsRead(mcp('seo_data_read', 'seo_site_delete')), false);
  assert.equal(isSeoOpsRead(mcp('seo_site_delete')), false);
  assert.equal(isSeoOpsRead({ operation: 'mcp', resources: [{ type: 'mcp', value: 'other/seo_data_read' }] }), false);
  assert.equal(isSeoOpsRead({ operation: 'file.read', resources: [{ type: 'path', value: 'C:\\x' }] }), false);
  assert.equal(isSeoOpsRead({ operation: 'mcp', resources: [] }), false);
});

function connection(policy, { currentUser = () => 'profile-a', dir = null } = {}) {
  dir = dir || fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sec-oc-')));
  const ws = path.join(dir, 'workspaces');
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, '.env'), 'SECRET=x');
  const conn = createSecuredOpenCodeConnection({
    binary: path.join(dir, 'opencode.exe'), env: {}, runtimeDir: path.join(dir, 'runtime'), workspaceRoot: ws,
    policy, clientInfo: { name: 't', version: '0' }, currentUser,
  });
  return { conn, ws, dir };
}

const request = (operation, resources, toolName = 'tool') => ({ toolCallId: 'c1', toolName, title: toolName, operation, resources, problems: [] });

test('secured OpenCode: SEO read tools follow the auto-allow setting; other requests go to the user', async () => {
  let auto = true;
  const { conn } = connection(() => ({ autoAllowSeoTools: auto }));
  const shown = [];
  Object.defineProperty(conn, 'running', { get: () => true });
  conn.on('session-event', (sid, e) => { if (e.type === 'approval.required') { shown.push(e); conn.resolvePermission(e.requestKey, { decision: 'deny', scope: 'once' }); } });
  const ctx = { sessionId: 's1', providerRestriction: conn.security.restriction };

  const read = request('mcp', [{ type: 'mcp', value: 'seo-ops/seo_data_read' }], 'seo-ops_seo_data_read');
  assert.equal((await conn.engine.evaluate(read, ctx)).decision, 'allow');
  assert.equal(shown.length, 0);

  auto = false;
  assert.equal((await conn.engine.evaluate(read, ctx)).decision, 'reject');
  assert.equal(shown.length, 1, 'with auto-allow off the user decides');
  assert.equal(shown[0].permission.operation, 'mcp');
  assert.deepEqual(shown[0].permission.scopes, ['once', 'session', 'persistent']);
});

test('secured OpenCode: shell, sensitive files and denied OpenCode tools never reach the user', async () => {
  const { conn, ws } = connection(() => ({ autoAllowSeoTools: true }));
  Object.defineProperty(conn, 'running', { get: () => true });
  const shown = [];
  conn.on('session-event', (sid, e) => { if (e.type === 'approval.required') shown.push(e); });
  const ctx = { sessionId: 's1', providerRestriction: conn.security.restriction };
  const shell = await conn.engine.evaluate(request('shell', [{ type: 'command', value: 'whoami' }], 'shell'), ctx);
  assert.equal(shell.decision, 'reject');
  const env = await conn.engine.evaluate(request('file.read', [{ type: 'path', value: path.join(ws, '.env') }], 'read'), ctx);
  assert.equal(env.decision, 'reject');
  assert.equal(env.protected, true);
  const auto = await conn.engine.evaluate(request('unknown', [], 'automation_create'), ctx);
  assert.equal(auto.decision, 'reject');
  assert.equal(shown.length, 0);
});

test('secured OpenCode: login is not used by the secured runtime', async () => {
  const { conn } = connection(() => ({}));
  await assert.rejects(conn.authenticate('opencode-login'), (e) => e.kind === 'unsupported');
});

test('session service: scoped answers reach secured runtimes; other runtimes get a boolean', () => {
  const calls = [];
  const secured = { hostCallback() {}, resolvePermission: (k, a) => { calls.push(['secured', k, a]); return true; } };
  const plain = { resolvePermission: (k, a) => { calls.push(['plain', k, a]); return true; } };
  const fake = { activeTurns: new Map(), runtimes: new Map([['opencode', { conn: secured }], ['openai-codex', { conn: plain }]]) };
  const resolve = SessionService.prototype.resolvePermission;
  resolve.call(fake, 'opencode', 'k1', { decision: 'allow', scope: 'session' });
  resolve.call(fake, 'opencode', 'k2', true);
  resolve.call(fake, 'opencode', 'k3', { decision: 'allow', scope: 'forever' });
  resolve.call(fake, 'openai-codex', 'k4', { decision: 'allow', scope: 'persistent' });
  resolve.call(fake, 'openai-codex', 'k5', false);
  assert.deepEqual(calls, [
    ['secured', 'k1', { decision: 'allow', scope: 'session' }],
    ['secured', 'k2', { decision: 'allow', scope: 'once' }],
    ['secured', 'k3', { decision: 'allow', scope: 'once' }],
    ['plain', 'k4', true],
    ['plain', 'k5', false],
  ]);
});

test('secured OpenCode: saved decisions belong to the signed-in SEO-OPS account and are not shared', async () => {
  let user = 'profile-a';
  const { conn, ws, dir } = connection(() => ({}), { currentUser: () => user });
  Object.defineProperty(conn, 'running', { get: () => true });
  let answer = { decision: 'allow', scope: 'persistent' };
  const shown = [];
  conn.on('session-event', (sid, e) => { if (e.type === 'approval.required') { shown.push(e); conn.resolvePermission(e.requestKey, answer); } });
  const ctx = { sessionId: 's1', providerRestriction: conn.security.restriction };
  const note = request('file.write', [{ type: 'path', value: path.join(ws, 'site-1', 'notes.md') }], 'write');

  assert.equal((await conn.engine.evaluate(note, ctx)).decision, 'allow');
  await new Promise((r) => setTimeout(r, 20));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'runtime', 'opencode-permission-rules.json'), 'utf8')).rules;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].userId, 'profile-a');
  assert.equal(saved[0].appId, 'seo-ops-desktop');

  // Another account on the same Desktop installation (same rule file): asked, not allowed silently.
  user = 'profile-b';
  answer = { decision: 'deny', scope: 'once' };
  assert.equal((await conn.engine.evaluate(note, { ...ctx, sessionId: 's2' })).decision, 'reject');
  assert.equal(shown.length, 2);
  // A second connection (app restart) for account B still does not see account A's rule.
  const restarted = connection(() => ({}), { currentUser: () => 'profile-b', dir });
  assert.deepEqual(await restarted.conn.engine.listRules(), []);

  // Signed out: no saved decision is used and "always" is not offered.
  user = null;
  assert.equal((await conn.engine.evaluate(note, { ...ctx, sessionId: 's3' })).decision, 'reject');
  assert.deepEqual(shown[2].permission.scopes, ['once', 'session']);

  // Back to account A: the saved decision applies without asking.
  user = 'profile-a';
  assert.equal((await conn.engine.evaluate(note, { ...ctx, sessionId: 's4' })).decision, 'allow');
  assert.equal(shown.length, 3);
});
