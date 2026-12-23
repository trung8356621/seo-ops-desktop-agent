'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { DeepSeekApiConnection, DeepSeekBudget, createDeepSeekAuthorize, costUsd, isPeak } = require('../src/main/acp/deepseek-api');
const { SettingsStore } = require('../src/main/store/settings-store');
const { validateSettingsPatch } = require('../src/main/store/settings-validation');
const { buildProviders } = require('../src/main/providers');

const KEY = 'sk-test0123456789abcdef';
const OFF_PEAK = Date.UTC(2026, 11, 23, 15);
const PEAK = Date.UTC(2026, 11, 23, 2);
const USAGE = { prompt_tokens: 1000, prompt_cache_hit_tokens: 200, prompt_cache_miss_tokens: 800, completion_tokens: 500, completion_tokens_details: { reasoning_tokens: 300 } };

async function harness(t, { budgetUsd = 8, balance = '10.64', replies = [], now = OFF_PEAK, key = KEY } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.headers.authorization !== `Bearer ${KEY}`) { res.writeHead(401); res.end('{}'); return; }
      if (req.url === '/user/balance') { res.end(JSON.stringify({ is_available: true, balance_infos: [{ currency: 'USD', total_balance: h.balance }] })); return; }
      seen.push(JSON.parse(body));
      const r = replies.length > 1 ? replies.shift() : replies[0] || {};
      if (r.status) { res.writeHead(r.status); res.end('{}'); return; }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': keep-alive\n\n');
      for (const part of r.parts || ['Xin ', 'chào']) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      if (r.hang) return;
      if (r.drop) { res.destroy(); return; }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: r.finish || 'stop' }], usage: USAGE })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsk-')), 'spend.json');
  const budget = new DeepSeekBudget({ file, budgetUsd: () => budgetUsd });
  const trace = [];
  const conn = new DeepSeekApiConnection({ getKey: () => key, budget, trace: (e) => trace.push(e), baseUrl: `http://127.0.0.1:${server.address().port}`, retryDelays: [1, 1], now: () => now });
  const events = [];
  conn.on('session-event', (_id, e) => events.push(e));
  const h = { conn, budget, seen, trace, events, file, balance };
  return h;
}
const open = async (h) => { await h.conn.start(); return (await h.conn.newSession()).sessionId; };

test('one turn: no tools sent, inputs attached, answer and real price reported, key never traced', async (t) => {
  const h = await harness(t);
  const id = await open(h);
  assert.equal(await h.conn.prompt(id, 'Phân loại', { resources: [{ uri: 'file:///x/a%20b.json', text: '{"k":1}' }], note: 'NOTE' }), 'end_turn');
  const body = h.seen[0];
  assert.equal(body.model, 'deepseek-flash');
  assert.equal(body.tools, undefined);
  assert.deepEqual([body.thinking, body.reasoning_effort], [{ type: 'enabled' }, 'high']);
  assert.match(body.messages[1].content, /<input_file name="a b.json">\n\{"k":1\}\n<\/input_file>\n\nNOTE\n\nPhân loại$/);
  assert.equal(h.events.filter((e) => e.type === 'message.delta').map((e) => e.text).join(''), 'Xin chào');
  const usd = costUsd({ hit: 200, miss: 800, output: 500 }, OFF_PEAK);
  assert.ok(Math.abs(h.budget.view().spentUsd - usd) < 1e-12);
  assert.ok(Math.abs(usd - (200 * 0.003 + 800 * 0.15 + 500 * 0.6) / 1e6) < 1e-12);
  assert.equal(h.budget.reserved, 0);
  assert.ok(!JSON.stringify([h.trace, h.events, fs.readFileSync(h.file, 'utf8')]).includes(KEY));
});

test('thinking can be turned off; unknown models are refused', async (t) => {
  const h = await harness(t);
  const id = await open(h);
  await h.conn.setConfigOption(id, 'effort', 'none');
  await assert.rejects(h.conn.setConfigOption(id, 'model', 'deepseek-v4-pro'), (e) => e.kind === 'unsupported');
  await h.conn.prompt(id, 'x');
  assert.deepEqual([h.seen[0].thinking, h.seen[0].reasoning_effort], [{ type: 'disabled' }, undefined]);
});

test('peak hours cost double, weekends do not', () => {
  assert.equal(isPeak(PEAK), true);
  assert.equal(isPeak(OFF_PEAK), false);
  assert.equal(isPeak(Date.UTC(2026, 11, 26, 2)), false);
  assert.equal(costUsd({ output: 1e6 }, PEAK), 1.2);
  assert.equal(costUsd({ output: 1e6 }, Date.UTC(2026, 11, 23, 0, 59), PEAK), 1.2);
});

test('nothing is sent when the budget, the kept balance or a missing budget forbids it', async (t) => {
  const over = await harness(t);
  let id = await open(over);
  over.budget.write({ spentUsd: 7.99, turns: 1, inputTokens: 0, cachedTokens: 0, outputTokens: 0, startBalanceUsd: 10.64 });
  await assert.rejects(over.conn.prompt(id, 'x'), (e) => e.kind === 'budget_exhausted' && /7\.990\/8\.00/.test(e.message));
  over.budget.write({ spentUsd: 0, turns: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, startBalanceUsd: 10.64 });
  over.balance = '2.65'; // spent elsewhere: 2.64 must stay
  await assert.rejects(over.conn.prompt(id, 'x'), (e) => e.kind === 'budget_exhausted' && /giữ lại 2\.64/.test(e.message));
  fs.writeFileSync(over.file, 'broken');
  await assert.rejects(over.conn.prompt(id, 'x'), (e) => e.kind === 'budget_exhausted');
  assert.equal(over.seen.length, 0);
  const none = await harness(t, { budgetUsd: 0 });
  id = await open(none);
  await assert.rejects(none.conn.prompt(id, 'x'), (e) => e.kind === 'budget_exhausted');
  assert.equal(none.seen.length, 0);
});

test('busy server is retried for free; no balance and a bad key stop at once', async (t) => {
  const busy = await harness(t, { replies: [{ status: 429 }, { status: 503 }, {}] });
  assert.equal(await busy.conn.prompt(await open(busy), 'x'), 'end_turn');
  assert.equal(busy.seen.length, 3);
  assert.equal(busy.budget.view().turns, 1);
  const empty = await harness(t, { replies: [{ status: 402 }] });
  await assert.rejects(empty.conn.prompt(await open(empty), 'x'), (e) => e.kind === 'budget_exhausted');
  assert.equal(empty.budget.view().spentUsd, 0);
  assert.equal(empty.seen.length, 1);
  const bad = await harness(t, { key: 'sk-wrong' });
  await assert.rejects(bad.conn.start(), (e) => e.kind === 'auth_required');
});

test('a turn that breaks after it was accepted counts at the highest price; cancel ends as cancelled', async (t) => {
  const h = await harness(t, { replies: [{ drop: true }, { finish: 'length' }, { hang: true }] });
  const id = await open(h);
  await assert.rejects(h.conn.prompt(id, 'x'), (e) => e.kind === 'provider_error');
  const worst = h.budget.view().spentUsd;
  assert.ok(worst > 0.038);
  await assert.rejects(h.conn.prompt(id, 'x'), /quá dài/);
  assert.ok(h.budget.view().spentUsd - worst < 0.001, 'real usage was reported');
  const p = h.conn.prompt(id, 'x');
  while (h.seen.length < 3) await new Promise((r) => setTimeout(r, 5));
  h.conn.cancel(id);
  assert.equal(await p, 'cancelled');
  assert.equal(h.budget.reserved, 0);
});

test('Harness requests use the same ledger, price and limits', async (t) => {
  const h = await harness(t);
  const authorize = createDeepSeekAuthorize({ getKey: () => KEY, budget: h.budget, baseUrl: h.conn.baseUrl, now: () => OFF_PEAK });
  const g = await authorize({ bytes: 4000, maxTokens: 64000 });
  assert.equal(g.apiKey, KEY);
  assert.ok(h.budget.reserved > 0.038);
  g.settle({ input: 800, cached: 200, output: 500, reasoning: 300 });
  g.settle(null); // already booked
  assert.ok(Math.abs(h.budget.view().spentUsd - costUsd({ hit: 200, miss: 800, output: 500 }, OFF_PEAK)) < 1e-12);
  assert.equal(h.budget.reserved, 0);
  (await authorize({ bytes: 10, maxTokens: 10 })).settle(false);
  assert.equal(h.budget.view().turns, 1);
  h.budget.write({ ...h.budget.read(), spentUsd: 7.99 });
  await assert.rejects(authorize({ bytes: 4000, maxTokens: 64000 }), (e) => e.kind === 'budget_exhausted');
});

test('inputs already sent go first, so the beginning of the next request repeats', async (t) => {
  const h = await harness(t);
  const r = (name, text) => ({ uri: `file:///w/${name}`, text });
  for (const n of [1, 2, 3]) await h.conn.prompt((await open(h)), `task ${n}`, { resources: [r('batch.json', `B${n}`), r('catalog.json', 'CATALOG')] });
  const [, second, third] = h.seen.map((b) => b.messages[1].content);
  assert.ok(second.startsWith('<input_file name="catalog.json">') && third.startsWith('<input_file name="catalog.json">'));
  assert.ok(second.indexOf('CATALOG') < second.indexOf('B2'));
});

test('settings: the key is encrypted, never returned, and the provider needs key and budget', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsk-set-'));
  const store = new SettingsStore(dir, { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).map((b) => b ^ 90), decryptString: (b) => Buffer.from(b.map((x) => x ^ 90)).toString() });
  const budget = new DeepSeekBudget({ file: path.join(dir, 'spend.json'), budgetUsd: () => store.get().deepseekBudgetUsd });
  const p = buildProviders({ settings: () => store.get(), runtimeDir: path.join(dir, 'rt'), deepseek: { hasKey: () => store.hasDeepSeekKey(), getKey: () => store.getDeepSeekKey(), budget } }).find((x) => x.id === 'deepseek-api');
  assert.equal((await p.availability()).status, 'auth_required');
  assert.throws(() => validateSettingsPatch({ deepseekKey: 'ext_agent_x' }), (e) => /sk-/.test(e.fields.deepseekKey) && !/ext_agent_x/.test(JSON.stringify(e.fields)));
  assert.throws(() => validateSettingsPatch({ deepseekBudgetUsd: '' }), (e) => !!e.fields.deepseekBudgetUsd);
  store.setDeepSeekKey(validateSettingsPatch({ deepseekKey: ` ${KEY} ` }).deepseekKey);
  assert.equal(store.getDeepSeekKey(), KEY);
  assert.equal((await p.availability()).status, 'auth_required', 'no budget yet');
  store.update(validateSettingsPatch({ deepseekBudgetUsd: '8' }));
  assert.equal((await p.availability()).status, 'available');
  const hp = buildProviders({ settings: () => store.get(), runtimeDir: path.join(dir, 'rt'), platform: 'linux', deepseek: { hasKey: () => true, getKey: () => KEY, budget } }).find((x) => x.id === 'deepseek-harness');
  assert.equal((await hp.availability()).status, 'not_installed');
  assert.equal(hp.isolatedTasksOnly, true);
  assert.equal(store.publicView().deepseekKeyConfigured, true);
  assert.equal(store.hasKey(), false);
  for (const f of fs.readdirSync(dir)) if (fs.statSync(path.join(dir, f)).isFile()) assert.ok(!fs.readFileSync(path.join(dir, f), 'latin1').includes(KEY), f);
});

test('Tags: a planned Website Topic written without its prefix is recognized; any other number is not', () => {
  const { parseGenerateTagsRecords, uncoveredTopics } = require('../src/main/adapters/seo-ops/foundation-mapping-context');
  const plan = { catalog_topics: [{ id: '7' }], website_topics: [{ id: 'topic:112' }, { id: 'topic:113' }] };
  const { records } = parseGenerateTagsRecords('{"label":"A","topics":["112","topic:113"]}\n{"label":"B","topics":["7","999"]}', 5, plan);
  assert.deepEqual(records.map((r) => r.topics), [['site:5:topic:112', 'site:5:topic:113'], ['catalog:7', 'catalog:999']]);
  assert.deepEqual(uncoveredTopics(plan, records, 5), []);
});
