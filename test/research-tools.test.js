'use strict';

// Desktop read-only web research tools: URL safety, robots.txt, extraction, the keyless search parser, the run
// ledger (budgets, host-owned sources) and the MCP server the agent calls. No network: fixture fetcher only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkUrl, isPrivateIp, parseRobots, Robots } = require('../src/main/research-tools/fetcher');
const { extractPage } = require('../src/main/research-tools/extract');
const { WebResearch } = require('../src/main/research-tools/web-research');
const { startResearchMcp, appToolsFor } = require('../src/main/research-tools/mcp-server');
const { researchAgentFactory } = require('../src/main/market-research/agent');
const { WEB_TOOLS, NATIVE_TOOLS } = require('../src/main/skill-ecosystem/seo-tool-catalog');
const { SEO_CAPABILITIES } = require('../src/main/skill-ecosystem/seo-taxonomy');
const { fakeFetch } = require('./fixtures/fake-web');

test('fetcher refuses internal, credentialed and non-web URLs', () => {
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://10.1.2.3/', 'http://192.168.1.5/x', 'http://[::1]/', 'http://169.254.169.254/latest', 'https://intranet.local/', 'http://a.example:8080/', 'https://user:pw@a.example/', 'file:///c:/x', 'ftp://a.example/']) {
    assert.throws(() => checkUrl(u), (e) => ['blocked_host', 'invalid_url'].includes(e.kind), u);
  }
  assert.equal(checkUrl('https://xuong-a.example.vn/bao-gia#x').toString(), 'https://xuong-a.example.vn/bao-gia');
  assert.ok(isPrivateIp('172.16.0.1') && isPrivateIp('100.64.0.1') && isPrivateIp('::ffff:127.0.0.1') && isPrivateIp('fd00::1'));
  assert.ok(!isPrivateIp('8.8.8.8') && !isPrivateIp('2606:4700::1111'));
});

test('robots.txt: the * group decides, the longest rule wins', async () => {
  const rules = parseRobots('User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /noi-bo/\nAllow: /noi-bo/cong-khai\n');
  assert.deepEqual(rules.map((r) => `${r.allow}:${r.path}`), ['false:/noi-bo/', 'true:/noi-bo/cong-khai']);
  const robots = new Robots({ fetcher: async () => ({ status: 200, body: 'User-agent: *\nDisallow: /noi-bo/\nAllow: /noi-bo/cong-khai\n' }) });
  assert.equal(await robots.allowed('https://a.example/noi-bo/x'), false);
  assert.equal(await robots.allowed('https://a.example/noi-bo/cong-khai'), true);
  assert.equal(await robots.allowed('https://a.example/bao-gia'), true);
});

test('extractPage: title, publication date, main text without navigation', () => {
  const p = extractPage('<html lang="vi"><head><title>Giá &amp; MOQ</title><meta property="article:published_time" content="2026-11-20T08:00:00+07:00"></head><body><nav>menu xyz</nav><main><h1>Báo giá</h1><p>Giá từ 95.000&nbsp;đ</p></main><script>var a=1</script></body></html>');
  assert.equal(p.title, 'Giá & MOQ');
  assert.equal(p.published_at, '2026-11-20T01:00:00.000Z');
  assert.equal(p.lang, 'vi');
  assert.match(p.text, /Giá từ 95\.000 đ/);
  assert.doesNotMatch(p.text, /menu xyz|var a/);
});

test('search: results parsed from the HTML endpoint, ads skipped, redirect links decoded, own sites marked', async () => {
  const w = new WebResearch({ fetcher: fakeFetch });
  const ledger = w.newLedger({ market: 'VN', ownDomains: ['site7.test'] });
  const s = await ledger.search({ query: 'báo giá may balo' });
  assert.equal(s.source_ref, 'WEB-1');
  assert.deepEqual(s.results.map((r) => `${r.domain}${r.own_site ? '*' : ''}`), ['xuong-a.example.vn', 'site7.test*', 'xuong-b.example.vn']);
  const src = ledger.source('WEB-1');
  assert.equal(src.source_type, 'web');
  assert.equal(src.capability, 'web_search');
  assert.ok(src.retrieved_at && src.url.includes('duckduckgo.com'));
});

test('search: a bot challenge is reported as unavailable, never bypassed', async () => {
  process.env.FAKE_WEB_BLOCKED = '1';
  try {
    const w = new WebResearch({ fetcher: fakeFetch });
    const t = await w.selfTest({ query: 'x y' });
    assert.equal(t.ok, false);
    assert.equal(t.search.status, 'blocked');
    assert.equal(t.fetch.status, 'untested');
  } finally { delete process.env.FAKE_WEB_BLOCKED; }
});

test('ledger: page read with date and focus, robots.txt honoured, budgets enforced, cache reused', async () => {
  const w = new WebResearch({ fetcher: fakeFetch });
  const ledger = w.newLedger({ market: 'VN', limits: { searches: 1, fetches: 1 } });
  const f = await ledger.fetch({ url: 'https://xuong-a.example.vn/bao-gia-may-balo', focus: 'MOQ' });
  assert.equal(f.source_ref, 'WEB-1');
  assert.ok(f.published_at.startsWith('2026-11-20'));
  assert.match(f.text, /MOQ\) 100 chiếc/);
  const again = await ledger.fetch({ url: 'https://xuong-a.example.vn/bao-gia-may-balo' });
  assert.equal(again.source_ref, 'WEB-1', 'same page is not read twice');
  await assert.rejects(() => ledger.fetch({ url: 'https://xuong-b.example.vn/may-tui-vai-canvas' }), (e) => e.kind === 'budget_exceeded');
  await ledger.search({ query: 'a b' });
  await assert.rejects(() => ledger.search({ query: 'c d' }), (e) => e.kind === 'budget_exceeded');
  const l2 = w.newLedger({});
  await assert.rejects(() => l2.fetch({ url: 'https://xuong-b.example.vn/noi-bo/gia-von' }), (e) => e.kind === 'robots_disallowed');
  assert.ok(ledger.evidenceText().join('\n').includes('95.000 đ'));
  // The run record keeps the retrieved text per WEB-n so findings stay auditable after the run.
  const ev = ledger.evidenceRecords();
  assert.deepEqual(ev.map((r) => r.ref), ledger.summary().records.map((r) => r.ref));
  const page = ev.find((r) => r.kind === 'fetch');
  assert.match(page.text, /MOQ\) 100 chiếc/);
  const hits = ev.find((r) => r.kind === 'search');
  assert.ok(hits.results.length > 0 && hits.results.every((x) => x.url && 'snippet' in x));
});

test('self-test: one real search and one page read through the same code the agent uses', async () => {
  const w = new WebResearch({ fetcher: fakeFetch });
  const t = await w.selfTest({ query: 'báo giá may balo' });
  assert.equal(t.ok, true);
  assert.equal(t.search.results, 3);
  assert.equal(t.fetch.url, 'https://xuong-a.example.vn/bao-gia-may-balo');
  assert.equal(w.lastTest, t);
});

test('MCP server: tools/list and tools/call over local HTTP, unknown paths refused, errors as tool errors', async () => {
  const w = new WebResearch({ fetcher: fakeFetch });
  const ledger = w.newLedger({ market: 'VN' });
  const traces = [];
  const m = await startResearchMcp({ ledger, trace: (e) => traces.push(e) });
  try {
    assert.match(m.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp\/[a-f0-9]{36}$/);
    const rpc = async (method, params, url = m.url) => { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); return r.status === 200 ? r.json() : { status: r.status }; };
    assert.equal((await rpc('tools/list', {}, m.url.replace(/[a-f0-9]{36}$/, 'x'.repeat(36)))).status, 404);
    assert.deepEqual((await rpc('tools/list', {})).result.tools.map((t) => t.name), ['web_search', 'web_fetch']);
    const s = await rpc('tools/call', { name: 'web_search', arguments: { query: 'báo giá may balo' } });
    assert.equal(s.result.structuredContent.source_ref, 'WEB-1');
    const bad = await rpc('tools/call', { name: 'web_fetch', arguments: { url: 'http://169.254.169.254/latest/meta-data' } });
    assert.equal(bad.result.isError, true);
    assert.match(bad.result.content[0].text, /blocked_host/);
    assert.deepEqual(m.calls.map((c) => `${c.tool}:${c.ok}`), ['web_search:true', 'web_fetch:false']);
    assert.ok(!JSON.stringify(traces).includes('95.000'), 'trace keeps no page text');
  } finally { await m.close(); }
});

test('agent factory: Desktop MCP mapped to two app capabilities; no network rule, no other allow rule', () => {
  let opts = null;
  const make = researchAgentFactory({ baseDir: 'C:/tmp/mr', createAgent: (o) => { opts = o; return {}; } });
  make({ providerId: 'google-antigravity', web: true, mcp: { name: 'seo-ops-research', entry: { type: 'http', name: 'seo-ops-research', url: 'http://127.0.0.1:1/mcp/x', headers: [] } } });
  assert.deepEqual(opts.appTools, appToolsFor('seo-ops-research'));
  assert.deepEqual(opts.appTools, { 'seo-ops-research/web_search': 'web.search', 'seo-ops-research/web_fetch': 'web.fetch' });
  assert.deepEqual(opts.permissions.rules, [{ id: 'market-research-desktop-web', effect: 'allow', operations: ['app'], resources: ['web.search', 'web.fetch'] }]);
  assert.equal(opts.permissions.interactive, false);
  assert.equal(opts.mcpServers.length, 1);
  make({ providerId: 'google-antigravity', web: false });
  assert.equal(opts.permissions, undefined);
  assert.equal(opts.mcpServers, undefined);
});

test('catalog: Desktop web tools registered with taxonomy capabilities (dynamic registry)', () => {
  assert.deepEqual(WEB_TOOLS, ['desktop.web-search', 'desktop.web-fetch']);
  const caps = new Set(SEO_CAPABILITIES.map((c) => c.id));
  for (const id of WEB_TOOLS) {
    const t = NATIVE_TOOLS.find((x) => x.id === id);
    assert.equal(t.implementation, 'implemented');
    assert.equal(t.requires_auth, false);
    for (const p of t.provides) { assert.ok(caps.has(p.capability), p.capability); assert.equal(p.data.mode, 'live'); }
  }
});

test('budgets: Desktop web budget stays below the Core tool-call budget (Core would discard the turn)', () => {
  const { DEFAULT_LIMITS } = require('../src/main/research-tools/web-research');
  const { BUDGET, probePrompt } = require('../src/main/market-research/service');
  assert.ok(DEFAULT_LIMITS.searches + DEFAULT_LIMITS.fetches + 3 <= BUDGET.maxToolCalls, JSON.stringify({ DEFAULT_LIMITS, BUDGET }));
  assert.equal(typeof probePrompt, 'function');
});
