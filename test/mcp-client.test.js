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

test('manager transport: network failure names path; heavy foundation reads use >=45s budget', async () => {
  const client = new SeoOpsMcpClient({
    baseUrl: 'https://seo-ops.example',
    apiKey: 'k',
    timeoutMs: 20000,
    fetchImpl: async () => {
      const err = new Error('fetch failed');
      err.code = 'ECONNRESET';
      throw err;
    },
  });
  assert.equal(client.resolveTimeoutMs('workflows/foundation/overview'), 45000);
  assert.equal(client.resolveTimeoutMs('workflows/foundation/batch'), 20000);
  assert.equal(client.resolveTimeoutMs('workflows/planning/session-context-read'), 180000);
  assert.equal(client.resolveTimeoutMs('workflows/foundation/apply'), 290000, 'the last Apply maps the whole run');
  assert.equal(client.resolveTimeoutMs('workflows/foundation/semantic-groups'), 870000, 'V6 Candidate Grouping V2 is a long server-side Semantic job');
  assert.equal(client.resolveTimeoutMs('workflows/market-research/submit'), 120000, 'research output must not be lost to a queued worker');
  assert.equal(client.resolveTimeoutMs('workflows/market-research/overview'), 60000);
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

test('too many calls in a minute: writing, checks and images wait as told and go on; other calls are told at once', async () => {
  const waits = []; const answers = [429, 429, 200];
  const client = new SeoOpsMcpClient({
    baseUrl: 'https://seo-ops.example', apiKey: 'k', pause: async (ms) => { waits.push(ms); },
    fetchImpl: async () => { const status = answers.shift() || 429; return { status, headers: new Headers({ 'Retry-After': '7' }), json: async () => ({ ok: status === 200 }) }; },
  });
  assert.deepEqual(await client.manager('GET', 'workflows/generation/audit-read'), { status: 200, body: { ok: true } });
  assert.deepEqual(waits, [7500, 7500]);
  assert.equal((await client.manager('GET', 'workflows/market-research/overview')).status, 429);
  assert.equal(waits.length, 2);
  assert.equal((await client.manager('GET', 'workflows/generation/queue')).status, 429, 'gives up after two waits');
});
