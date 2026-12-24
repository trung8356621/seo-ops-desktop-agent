'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { AcpProxyConnection } = require('../src/main/acp/acp-proxy');

const MOCK = path.join(__dirname, 'mock-acp-agent.js');
const mcp = [{ type: 'http', name: 'seo-ops', url: 'https://example.test/api/v1/external-agent/mcp', headers: [{ name: 'Authorization', value: 'Bearer x' }, { name: 'X-Site-Id', value: '5' }] }];

function proxy(env = {}, options = {}) {
  return new AcpProxyConnection({
    clientInfo: { name: 'proxy-test', version: '0' },
    policy: () => ({ autoAllowSeoTools: true }),
    ...('promptTimeoutMs' in options ? { promptTimeoutMs: options.promptTimeoutMs } : { promptTimeoutMs: 2000 }),
    requestTimeoutMs: options.requestTimeoutMs || 1000,
    runtime: {
      command: process.execPath,
      args: [MOCK],
      cwd: process.cwd(),
      env: { ...process.env, ...env },
    },
  });
}

async function session(conn) {
  await conn.start();
  const created = await conn.newSession({ cwd: process.cwd(), mcpServers: mcp });
  return typeof created === 'string' ? created : created.sessionId;
}

test('isolated proxy completes a normal ACP turn and streams events', async () => {
  const conn = proxy();
  const events = [];
  conn.on('session-event', (_sid, event) => events.push(event));
  const sid = await session(conn);
  assert.equal(await conn.prompt(sid, 'hello'), 'end_turn');
  assert.match(events.filter((event) => event.type === 'message.delta').map((event) => event.text).join(''), /Turn 1 · site 5/);
  assert.ok(conn.running);
  conn.stop();
});

test('parent rejects a hung prompt on deadline and terminates the proxy tree', async () => {
  const conn = proxy({ MOCK_HANG_PROMPT: '1' }, { promptTimeoutMs: 120 });
  const sid = await session(conn);
  const started = Date.now();
  await assert.rejects(conn.prompt(sid, 'hang'), (error) => error.kind === 'timeout');
  assert.ok(Date.now() - started < 1000);
  assert.equal(conn.running, false);
});

test('default: a reasoning turn has no hard deadline; it stays pending until the user cancels', async () => {
  const conn = proxy({ MOCK_HANG_PROMPT: '1' }, { promptTimeoutMs: undefined });
  assert.equal(conn.promptTimeoutMs, 0);
  const sid = await session(conn);
  let settled = false;
  const pending = conn.prompt(sid, 'long reasoning').finally(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 2500)); // longer than the transport timeout (1000 ms)
  assert.equal(settled, false);
  assert.ok(conn.running);
  assert.equal(conn.cancel(sid), true);
  await assert.rejects(pending, (error) => error.kind === 'cancelled');
  conn.stop();
});

test('cancel rejects immediately and a responsive proxy can continue the same session', async (t) => {
  const conn = proxy();
  t.after(() => conn.stop()); // a failed assertion must not leave the proxy holding the test run open
  const sid = await session(conn);
  const pending = conn.prompt(sid, 'slow please');
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(conn.cancel(sid), true);
  await assert.rejects(pending, (error) => error.kind === 'cancelled');
  let result;
  for (let i = 0; i < 60 && result === undefined; i++) { // the provider can take a while to wind the cancelled turn down on a busy machine
    await new Promise((resolve) => setTimeout(resolve, 150));
    result = await conn.prompt(sid, 'after cancel').catch((error) => { if (!/already running/.test(error.message)) throw error; });
  }
  assert.equal(result, 'end_turn');
});

test('provider crash rejects the turn and marks the proxy unavailable', async () => {
  const conn = proxy({ MOCK_CRASH_ON_PROMPT: '1' });
  const sid = await session(conn);
  await assert.rejects(conn.prompt(sid, 'crash'), (error) => error.kind === 'offline');
  for (let i = 0; i < 60 && conn.running; i++) await new Promise((resolve) => setTimeout(resolve, 50)); // the exit event can lag on a busy machine
  assert.equal(conn.running, false);
});

test('after a dead provider a fresh proxy creates a session and accepts saved conversation context', async () => {
  const dead = proxy({ MOCK_HANG_PROMPT: '1' }, { promptTimeoutMs: 100 });
  const oldSession = await session(dead);
  await assert.rejects(dead.prompt(oldSession, 'hang'), (error) => error.kind === 'timeout');

  const recovered = proxy();
  await recovered.start();
  await assert.rejects(recovered.openSession({ sessionId: oldSession, cwd: process.cwd(), mcpServers: mcp }), /Resource not found/);
  const created = await recovered.newSession({ cwd: process.cwd(), mcpServers: mcp });
  const newSession = typeof created === 'string' ? created : created.sessionId;
  assert.ok(Array.isArray(created.configOptions));
  assert.equal(await recovered.prompt(newSession, 'saved conversation context: recommendation #2'), 'end_turn');
  assert.ok(recovered.running);
  recovered.stop();
});
