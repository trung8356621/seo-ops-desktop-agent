'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ClaudeCliConnection, claudeEnvironment, turnArgs, initProblems, resolveClaudeBinary } = require('../src/main/acp/claude-cli');
const { providerQuotaNotice } = require('@trung8356621/native-agent-core/src/providers/quota');

const INIT = { type: 'system', subtype: 'init', tools: [], mcp_servers: [], skills: [], apiKeySource: 'none', permissionMode: 'dontAsk', claude_code_version: '2.1.355' };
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
