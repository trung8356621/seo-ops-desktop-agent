'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SeoOpsMcpClient, SeoOpsError } = require('../src/main/seoops/mcp-client');

test('manager transport: AbortError becomes timeout with endpoint detail (not generic unreachable)', async () => {
  const client = new SeoOpsMcpClient({
    baseUrl: 'https://seo-ops.example',
    apiKey: 'k',
    timeoutMs: 50,
    fetchImpl: async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    },
  });
  await assert.rejects(
    () => client.manager('GET', 'workflows/foundation/overview', { query: { site_id: 2 } }),
    (e) => e instanceof SeoOpsError
      && e.kind === 'timeout'
      && /timeout after/i.test(e.message)
      && /workflows\/foundation\/overview/.test(e.message)
      && !/unreachable/i.test(e.message),
  );
});

test('manager transport: network failure names path; every call has at least two minutes, heavy ones more', async () => {
  const client = new SeoOpsMcpClient({
    baseUrl: 'https://seo-ops.example',
    apiKey: 'k',
    fetchImpl: async () => {
      const err = new Error('fetch failed');
      err.code = 'ECONNRESET';
      throw err;
    },
  });
  assert.equal(client.resolveTimeoutMs('workflows/foundation/overview'), 120000);
  assert.equal(client.resolveTimeoutMs('workflows/foundation/batch'), 120000);
  assert.equal(client.resolveTimeoutMs('workflows/planning/session-context-read'), 180000);
  assert.equal(client.resolveTimeoutMs('workflows/foundation/apply'), 290000, 'the last Apply maps the whole run');
  assert.equal(client.resolveTimeoutMs('workflows/foundation/semantic-groups'), 870000, 'V6 Candidate Grouping V2 is a long server-side Semantic job');
  assert.equal(client.resolveTimeoutMs('workflows/market-research/submit'), 120000, 'research output must not be lost to a queued worker');
  assert.equal(client.resolveTimeoutMs('workflows/market-research/overview'), 120000);
  assert.equal(client.resolveTimeoutMs('workflows/industry/direction-context'), 120000);
  assert.equal(client.resolveTimeoutMs('workflows/industry/workspace'), 120000);
  await assert.rejects(
    () => client.manager('POST', 'workflows/foundation/batch', { body: { site_id: 2 } }),
    (e) => e.kind === 'offline' && /network error/i.test(e.message) && /foundation\/batch/.test(e.message),
  );
});

test('manager HTTP 502 surfaces status instead of silent unreachable', async () => {
  const client = new SeoOpsMcpClient({
    baseUrl: 'https://seo-ops.example',
    apiKey: 'k',
    fetchImpl: async () => ({ status: 502, json: async () => null }),
  });
  await assert.rejects(
    () => client.manager('GET', 'workflows/foundation/status'),
    (e) => e.kind === 'offline' && /HTTP 502/.test(e.message),
  );
});

test('a request allowed more than 5 minutes does not use fetch (its header limit); status, body and abort still work', async () => {
  const http = require('node:http');
  const seen = [];
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => {
      seen.push([req.method, req.headers.authorization, b]);
      if (/run=hang/.test(req.url)) return;
      res.writeHead(/run=bad/.test(req.url) ? 502 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ name: 'Túi vải' }));
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('fetch must not be used'); };
  try {
    const client = new SeoOpsMcpClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k' });
    const path = 'workflows/foundation/semantic-groups';
    const r = await client.manager('POST', path, { body: { a: 'ữ' } });
    assert.deepEqual([r.status, r.body.name], [200, 'Túi vải']);
    assert.deepEqual(seen[0], ['POST', 'Bearer k', '{"a":"ữ"}']);
    await assert.rejects(client.manager('POST', path, { query: { run: 'bad' }, body: {} }), (e) => e.kind === 'offline');
    client.resolveTimeoutMs = () => 300050;
    const realSet = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms) => realSet(fn, ms === 300050 ? 50 : ms);
    try {
      await assert.rejects(client.manager('POST', path, { query: { run: 'hang' }, body: {} }), (e) => e.kind === 'timeout');
    } finally { globalThis.setTimeout = realSet; }
  } finally { globalThis.fetch = realFetch; server.closeAllConnections(); server.close(); }
});

test('too many calls in a minute: every call waits as told and goes on, writes too; it reports the limit after two waits', async () => {
  const waits = []; const answers = [429, 429, 200];
  const client = new SeoOpsMcpClient({
    baseUrl: 'https://seo-ops.example', apiKey: 'k', pause: async (ms) => { waits.push(ms); },
    fetchImpl: async () => { const status = answers.shift() || 429; return { status, headers: new Headers({ 'Retry-After': '7' }), json: async () => (status === 200 ? { ok: true } : { message: 'Too Many Attempts.' }) }; },
  });
  assert.deepEqual(await client.manager('POST', 'workflows/foundation/batch', { body: {} }), { status: 200, body: { ok: true } });
  assert.deepEqual(waits, [7500, 7500]);
  assert.equal((await client.manager('GET', 'workflows/market-research/overview')).status, 429);
  assert.equal(waits.length, 4, 'gives up after two waits');
});

test('a refusal with its own code (quota) is an answer: never repeated', async () => {
  let calls = 0;
  const client = new SeoOpsMcpClient({
    baseUrl: 'https://seo-ops.example', apiKey: 'k', pause: async () => assert.fail('must not wait'),
    fetchImpl: async () => { calls += 1; return { status: 429, headers: new Headers({ 'Retry-After': '7' }), json: async () => ({ error: { code: 'api_quota_exceeded' } }) }; },
  });
  assert.equal((await client.manager('POST', 'workflows/market-research/tool', { body: {} })).status, 429);
  assert.equal(calls, 1);
});

/** One SEO-OPS server for the connection check; `limited` = how many calls it refuses first. */
function connectServer({ limited = 0, tools = ['seo.site_list'], scopes = ['seo:analysis:read'], session = 200 } = {}) {
  let refuse = limited;
  return async (url, init) => {
    const reply = (status, body, h = {}) => ({ status, headers: new Headers(h), json: async () => body });
    if (refuse > 0) { refuse -= 1; return reply(429, { message: 'Too Many Attempts.' }, { 'Retry-After': '1' }); }
    if (/manager\/session/.test(url)) return reply(session, session === 200 ? { principal: { user_id: 1, manager: true } } : { message: 'x' });
    const { method } = JSON.parse(init.body);
    if (method === 'initialize') return reply(200, { result: { protocolVersion: 'x', connection: { id: 3, read_only: true, scopes } } });
    if (method === 'tools/list') return reply(200, { result: { tools: tools.map((name) => ({ name })) } });
    return reply(200, { result: { structuredContent: { sites: [] } } });
  };
}

test('connection check: a busy or broken server is never reported as a missing scope', async () => {
  const { createSeoOpsAdapter } = require('../src/main/adapters/seo-ops');
  const go = (opts) => createSeoOpsAdapter({ fetchImpl: connectServer(opts) }).connect({ baseUrl: 'https://seo-ops.example', apiKey: 'k' });
  assert.equal((await go({ limited: 1 })).connected, true, 'waits, then connects');
  const busy = new SeoOpsMcpClient({ baseUrl: 'https://seo-ops.example', apiKey: 'k', pause: async () => {}, fetchImpl: connectServer({ limited: 99 }) });
  await assert.rejects(busy.listTools(), (e) => e.kind === 'rate_limited');
  const broken = new SeoOpsMcpClient({ baseUrl: 'https://seo-ops.example', apiKey: 'k', fetchImpl: async () => ({ status: 500, json: async () => ({ message: 'Server Error' }) }) });
  await assert.rejects(broken.listTools(), (e) => e.kind === 'provider_error');
  await assert.rejects(go({ tools: [] }), (e) => e.kind === 'unavailable' && /vẫn đủ quyền/.test(e.message));
  await assert.rejects(go({ tools: [], scopes: ['prompt:read'] }), (e) => e.kind === 'permission_denied' && /thiếu scope/.test(e.message));
  assert.equal((await go({ session: 404 })).managerApi, false, 'an older server still connects');
  await assert.rejects(go({ session: 503 }), (e) => e.kind === 'offline', 'a failed read does not switch the Manager functions off');
});
