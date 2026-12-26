'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ClaudeCliConnection, claudeEnvironment, turnArgs, initProblems, resolveClaudeBinary } = require('../src/main/acp/claude-cli');
const { providerQuotaNotice } = require('@trung8356621/native-agent-core/src/providers/quota');

const INIT = { type: 'system', subtype: 'init', tools: [], mcp_servers: [], skills: [], apiKeySource: 'none', permissionMode: 'dontAsk', claude_code_version: '2.1.355', model: 'claude-test-5' };
const OK = { type: 'result', subtype: 'success', is_error: false, result: 'Kết quả', usage: { input_tokens: 5, output_tokens: 3 } };
const SIGNED_IN = { loggedIn: true, authMethod: 'claude.ai' };

/** A fake CLI: `auth status` prints `auth`; a turn stores its arguments, input and environment, then prints `events`. */
function fake({ auth = SIGNED_IN, events = [INIT, OK], hang = false, env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-cli-'));
  const script = path.join(dir, 'cli.js');
  fs.writeFileSync(script, `
const fs = require('node:fs');
if (process.argv[2] === 'auth') { console.log(${JSON.stringify(JSON.stringify(auth))}); process.exit(${auth.loggedIn ? 0 : 1}); }
const input = fs.readFileSync(0, 'utf8');
fs.writeFileSync(${JSON.stringify(path.join(dir, 'call.json'))}, JSON.stringify({ args: process.argv.slice(2), input, env: Object.keys(process.env) }));
for (const e of ${JSON.stringify(events)}) console.log(JSON.stringify(e));
${hang ? 'setInterval(() => {}, 1000);' : ''}`);
  const conn = new ClaudeCliConnection({ binary: process.execPath, prefixArgs: [script], workDir: path.join(dir, 'work'), env: { ...process.env, ...env } });
  const seen = [];
  conn.on('session-event', (_id, e) => seen.push(e));
  return { conn, seen, call: () => JSON.parse(fs.readFileSync(path.join(dir, 'call.json'), 'utf8')) };
}

const textOf = (seen) => seen.filter((e) => e.type === 'message.delta').map((e) => e.text).join('');

test('a turn runs without tools, MCP, skills or settings and returns the answer', async () => {
  const f = fake({ env: { ANTHROPIC_API_KEY: 'x', ANTHROPIC_BASE_URL: 'https://example.test', CLAUDE_CODE_OAUTH_TOKEN: 'x' } });
  await f.conn.start();
  const { sessionId } = await f.conn.newSession();
  await f.conn.setConfigOption(sessionId, 'model', 'haiku');
  const stop = await f.conn.prompt(sessionId, 'Đọc a.json', { resources: [{ uri: 'file:///w/a.json', text: '{"k":1}' }], note: 'NOTE' });
  assert.equal(stop, 'end_turn');
  assert.equal(textOf(f.seen), 'Kết quả');
  const call = f.call();
  const after = (flag) => call.args[call.args.indexOf(flag) + 1];
  assert.equal(after('--tools'), '');
  assert.equal(after('--setting-sources'), '');
  assert.equal(after('--model'), 'haiku');
  for (const flag of ['--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(call.args.includes(flag), flag);
  assert.ok(!call.args.some((a) => /dangerously|bypass/i.test(a)));
  assert.match(call.input, /<input_file name="a\.json">\n\{"k":1\}\n<\/input_file>\n\nNOTE\n\nĐọc a\.json/);
  assert.ok(!call.env.some((k) => /^(ANTHROPIC|CLAUDE)/i.test(k)), 'no API key, gateway or other token reaches the CLI');
});

test('fails closed when the CLI does not confirm the lockdown or calls a tool', async () => {
  const toolCall = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read' }] } };
  for (const events of [
    [{ ...INIT, tools: ['Read'] }, OK], [{ ...INIT, mcp_servers: [{ name: 'x' }] }, OK], [{ ...INIT, skills: undefined }, OK],
    [{ ...INIT, apiKeySource: 'ANTHROPIC_API_KEY' }, OK], [INIT, toolCall, OK],
  ]) {
    const f = fake({ events });
    await f.conn.start();
    const { sessionId } = await f.conn.newSession();
    await assert.rejects(f.conn.prompt(sessionId, 'x'), (e) => e.kind === 'security_blocked');
    assert.equal(textOf(f.seen), '', 'no answer is accepted');
  }
  const f = fake({ events: [OK] });
  await f.conn.start();
  const { sessionId } = await f.conn.newSession();
  await assert.rejects(f.conn.prompt(sessionId, 'x'), (e) => e.kind === 'provider_error', 'an answer without init is refused');
  assert.deepEqual(initProblems(INIT), []);
});

test('only a subscription sign-in is used', async () => {
  await assert.rejects(fake({ auth: { loggedIn: false, authMethod: 'none' } }).conn.start(), (e) => e.kind === 'auth_required');
  await assert.rejects(fake({ auth: { loggedIn: true, authMethod: 'api_key' } }).conn.start(), (e) => e.kind === 'unsupported');
  assert.deepEqual(Object.keys(claudeEnvironment({ ANTHROPIC_AUTH_TOKEN: 'a', CLAUDE_CONFIG_DIR: 'b', TEMP: 'c' })), ['TEMP']);
});

test('a usage limit and paid extra usage become the shared quota notice with the reset time', async () => {
  const resetsAt = Math.floor(Date.now() / 1000) + 3 * 3600;
  const limited = { type: 'result', is_error: true, api_error_status: 429, result: 'limit' };
  for (const events of [
    [INIT, { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt } }, limited],
    [INIT, { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt, isUsingOverage: true } }, OK],
  ]) {
    const f = fake({ events });
    await f.conn.start();
    const { sessionId } = await f.conn.newSession();
    await f.conn.prompt(sessionId, 'x');
    const notice = providerQuotaNotice(textOf(f.seen));
    assert.ok(notice, textOf(f.seen));
    assert.ok(Math.abs(Date.parse(notice.reset_at) - resetsAt * 1000) < 2 * 60000);
  }
});

test('cancel stops the process and an earlier session is never resumed', async () => {
  const f = fake({ events: [INIT], hang: true });
  await f.conn.start();
  const { sessionId } = await f.conn.newSession();
  f.conn.once('session-event', () => setImmediate(() => f.conn.cancel(sessionId)));
  assert.equal(await f.conn.prompt(sessionId, 'x'), 'cancelled');
  await assert.rejects(f.conn.openSession({ sessionId }), (e) => e.kind === 'unsupported');
  assert.ok(turnArgs({ model: 'sonnet', effort: 'low' }).includes('dontAsk'));
});

test('finds the CLI on PATH, else in the official install folder, never inside the Claude desktop app', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-bin-'));
  const env = { LOCALAPPDATA: dir, USERPROFILE: dir };
  const bundled = path.join(dir, 'Claude-Data', 'x', 'claude-code', '2.1.355');
  fs.mkdirSync(bundled, { recursive: true });
  fs.writeFileSync(path.join(bundled, 'claude.exe'), '');
  const find = (onPath) => resolveClaudeBinary({ onPath, env, platform: 'win32' });
  assert.equal(find(() => null), null);
  const installed = path.join(dir, '.local', 'bin', 'claude.exe');
  fs.mkdirSync(path.dirname(installed), { recursive: true });
  fs.writeFileSync(installed, '');
  assert.equal(find(() => null), installed);
  assert.equal(find(() => 'C:\\tools\\claude.exe'), 'C:\\tools\\claude.exe');
  assert.equal(find(() => 'C:\\npm\\claude.cmd'), installed, 'a .cmd shim needs a shell and is not used');
});

test('the Settings sign-in uses the official CLI and accepts only a subscription', async () => {
  const { claudeCodeAuthAdapter } = require('../src/main/provider-auth/claude-code-adapter');
  const a = claudeCodeAuthAdapter({ env: { ANTHROPIC_API_KEY: 'x' }, resolve: () => 'claude.exe' });
  const calls = [];
  const run = (status) => ({ env: {}, run: async (o) => { calls.push(o); return { outcome: 'exited', code: 0, lines: [JSON.stringify(status)] }; } });
  assert.equal((await a.status(run(SIGNED_IN))).status, 'authenticated');
  assert.equal((await a.status(run({ loggedIn: true, authMethod: 'api_key' }))).status, 'unauthenticated');
  assert.ok(!('ANTHROPIC_API_KEY' in calls[0].env));
  let started = null;
  await a.login({ timeoutMs: 1, onCancel() {}, emit() {}, browserUrl() {}, runHidden: (o) => { started = o; o.onLine('open https://claude.ai/oauth'); return { done: Promise.resolve({ outcome: 'exited', code: 0 }) }; } }, 'claude-browser');
  assert.deepEqual(started.args, ['auth', 'login', '--claudeai']);
});

/** A fake CLI that stays alive: each input line is one turn, answered with its number, the process id and the input. */
function fakeThread({ limitAt = 0, signedOutAt = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-thread-'));
  const script = path.join(dir, 'cli.js');
  fs.writeFileSync(script, `
if (process.argv[2] === 'auth') { console.log(${JSON.stringify(JSON.stringify(SIGNED_IN))}); process.exit(0); }
const args = process.argv.slice(2);
const system = args[args.indexOf('--system-prompt') + 1];
let n = 0;
const out = (e) => console.log(JSON.stringify(e));
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  n += 1;
  out(${JSON.stringify(INIT)});
  if (n === ${limitAt}) { out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 3600 } }); out({ type: 'result', is_error: true, api_error_status: 429, result: 'limit' }); return; }
  if (n === ${signedOutAt}) { out({ type: 'assistant', error: 'authentication_failed', message: { content: [{ type: 'text', text: 'Not logged in' }] } }); out({ type: 'result', is_error: true, result: 'Not logged in' }); return; }
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 0.2 } }, resetsAt: 1 } });
  out({ type: 'result', is_error: false, result: JSON.stringify({ n, pid: process.pid, system, model: args[args.indexOf('--model') + 1], text: JSON.parse(line).message.content }), usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: n * 100 } });
});`);
  const conn = new ClaudeCliConnection({ binary: process.execPath, prefixArgs: [script], workDir: path.join(dir, 'work') });
  const seen = [];
  conn.on('session-event', (_id, e) => seen.push(e));
  const ask = async (id, text) => { seen.length = 0; await conn.prompt(id, text); return JSON.parse(textOf(seen)); };
  return { conn, seen, ask };
}

test('a thread keeps one process and its context; another thread shares neither', async () => {
  const { conn, seen, ask } = fakeThread();
  await conn.start();
  const a = (await conn.newSession()).sessionId;
  conn.openThread(a, { context: 'website A' });
  assert.equal(conn.isLive(a), false, 'nothing to continue before the first turn');
  const one = await ask(a, 'bước 1');
  assert.equal(conn.isLive(a), true);
  await conn.openSession({ sessionId: a });
  const two = await ask(a, 'bước 2');
  assert.deepEqual([one.n, two.n, two.text], [1, 2, 'bước 2']);
  assert.equal(one.pid, two.pid);
  assert.match(two.system, /website A$/);
  assert.deepEqual(seen.find((e) => e.type === 'usage.turn').usage.limit, { status: 'allowed', type: 'five_hour', utilization: 0.2, resetsAt: 1 });

  const b = (await conn.newSession()).sessionId;
  conn.openThread(b, { context: 'website B' });
  assert.equal(conn.isLive(a), false, 'the earlier thread is closed');
  const other = await ask(b, 'bước 1');
  assert.equal(other.n, 1);
  assert.doesNotMatch(other.system, /website A/);

  await conn.setConfigOption(b, 'model', 'haiku');
  assert.equal(conn.isLive(b), false, 'another model starts a new process');
  assert.equal((await ask(b, 'x')).model, 'haiku');
  conn.stop();
});

test('a limit or a lost sign-in ends the thread', async () => {
  const limited = fakeThread({ limitAt: 2 });
  await limited.conn.start();
  const id = (await limited.conn.newSession()).sessionId;
  limited.conn.openThread(id, {});
  await limited.ask(id, '1');
  limited.seen.length = 0;
  await limited.conn.prompt(id, '2');
  assert.ok(providerQuotaNotice(textOf(limited.seen)));
  assert.equal(limited.conn.isLive(id), false);

  const out = fakeThread({ signedOutAt: 1 });
  await out.conn.start();
  const s = (await out.conn.newSession()).sessionId;
  out.conn.openThread(s, {});
  await assert.rejects(out.conn.prompt(s, '1'), (e) => e.kind === 'auth_required');
  limited.conn.stop(); out.conn.stop();
});

test('cancel ends a running thread turn', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hang-'));
  fs.writeFileSync(path.join(dir, 'cli.js'), `process.stdin.resume(); console.log(${JSON.stringify(JSON.stringify(INIT))});`);
  const conn = new ClaudeCliConnection({ binary: process.execPath, prefixArgs: [path.join(dir, 'cli.js')], workDir: dir });
  conn.running = true;
  const { sessionId } = await conn.newSession();
  conn.openThread(sessionId, {});
  conn.once('session-event', () => setImmediate(() => conn.cancel(sessionId)));
  assert.equal(await conn.prompt(sessionId, 'x'), 'cancelled');
  assert.equal(conn.isLive(sessionId), false);
});

test('SessionService: later steps go to the live thread, a lost thread gets the complete first text again', async () => {
  const { SessionService } = require('../src/main/session-service');
  const { originOf } = require('../src/main/adapters/seo-ops/article-audit');
  const { LocalDb, SqliteConversationStore } = require('../src/main/store/local-db');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-svc-'));
  const ldb = new LocalDb(path.join(dir, 'nm.sqlite'));
  const { conn } = fakeThread();
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('/context')) return { ok: true, json: async () => ({ version: 'v', content_sha256: 'c', files: [] }) };
    const body = JSON.parse(init.body);
    const result = {
      initialize: { protocolVersion: '2025-03-26', serverInfo: { name: 'seo-ops' }, connection: { id: 17, name: 'mgr', scopes: ['seo:analysis:read'], read_only: true, account_owner_id: 2, site_id: null } },
      'tools/list': { tools: [{ name: 'seo.site_list' }] },
      'tools/call': { structuredContent: { sites: [{ site_id: 3, domain: 'a.test', status: 'active', primary_language: 'vi', languages: [{ code: 'vi' }] }], connection_site_id: null } },
    }[body.method];
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
  const svc = new SessionService({
    settingsStore: { get: () => ({ baseUrl: 'https://seo.test', autoAllowSeoTools: true }), getKey: () => 'k', update() {} },
    conversations: new SqliteConversationStore(ldb), localDb: ldb, workspaceRoot: path.join(dir, 'w'), emit() {}, fetchImpl,
    providers: [{ id: 'anthropic-claude-code', kind: 'acp', label: 'Claude', billing: '', isolatedTasksOnly: true, taskInputs: 'embedded', detect: async () => ({ available: true }), availability: async () => ({ status: 'available' }), connect: () => conn }],
  });
  await svc.connectSeoOps();
  const run = async (thread) => { const r = await svc.runTask({ siteId: 3, dataLanguage: 'vi', provider: 'anthropic-claude-code', kind: 'content.x', title: 't', prompt: 'FULL', workspaceScope: 'content', thread }); return { ...JSON.parse(r.text), metrics: r.metrics, origin: originOf(r, 'anthropic-claude-code') }; };
  const one = await run({ id: null, context: 'CTX', first: 'FIRST', followUp: 'NEXT' });
  assert.deepEqual([one.text, one.metrics.thread.continued], ['FIRST', false]);
  assert.match(one.system, /CTX$/);
  assert.equal(one.origin.model, 'claude-test-5', 'the model that ran, not the alias of the setting');
  assert.match(one.origin.prompt_sha256, /^[a-f0-9]{64}$/);
  const two = await run({ id: one.metrics.thread.id, context: 'CTX', first: 'FIRST', followUp: 'NEXT' });
  assert.deepEqual([two.text, two.n, two.metrics.thread], ['NEXT', 2, { id: one.metrics.thread.id, continued: true }]);
  conn.closeThread(one.metrics.thread.id);
  const three = await run({ id: one.metrics.thread.id, context: 'CTX', first: 'FIRST', followUp: 'NEXT' });
  assert.deepEqual([three.text, three.n, three.metrics.thread.continued], ['FIRST', 1, false]);
  conn.stop(); ldb.close && ldb.close();
});
