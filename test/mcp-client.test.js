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
  assert.equal(client.resolveTimeoutMs('workflows/foundation/semantic-groups'), 600000, 'V6 Candidate Grouping V2 is a long server-side Semantic job');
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
