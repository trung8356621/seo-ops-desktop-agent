'use strict';
// Every tool, every earlier turn and the screen of a conversation full of planted private data, up to the text a provider gets.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AgentRunService } = require('../src/main/agent-run/service');
const { runStores } = require('../src/main/agent-run/store');
const { jsonPlanner } = require('../src/main/agent-run/planner-json');
const { mcpPlanner, runAgentFactory } = require('../src/main/agent-run/planner-mcp');
const { guarded } = require('../src/main/agent-run/privacy');
const { BUSINESS_TOOLS } = require('../src/main/adapters/seo-ops/contracts');
const { privateWorld, traces, STAFF } = require('./fixtures/agent-private-world');

const today = () => '2027-01-02';
const CALLS = [
  ['prepare.audit', {}], ['prepare.readiness.read', {}], ['prepare.impact', { site_id: 1, layer: 'market_research', change: { kind: 'version' } }], ['planning.simulate', { month: '2027-02' }], ['planning.ideas.read', {}], ['planning.ideas.basis', { site_id: 1 }], ['planning.capacity.read', { month: '2027-01' }],
  ['planning.session.read', {}], ['keywords.overview.read', { site_ids: [1, 2] }], ['keywords.list.read', { site_id: 1 }], ['strategy.topics.read', { site_ids: [1, 2] }], ['seo_audit.drafts.read', {}], ['writing.queue.read', { site_id: 1, month: '2027-01' }],
];

/** A provider with threads, as SessionService.runTask: `beforeSend` hears each text before it counts as sent. */
function provider(script) {
  const sent = []; const titles = []; let n = 0;
  const runTask = async (req) => {
    titles.push(req.title);
    const text = req.thread.id ? req.thread.followUp : req.thread.first;
    const context = req.thread.id ? null : req.thread.context;
    await req.beforeSend({ context, text });
    sent.push([context, text].filter(Boolean).join('\n'));
    return { text: JSON.stringify(script(n++, sent)), model: { modelUsed: 'test' }, metrics: { thread: { id: 'th1' } } };
  };
  return { runTask, sent, titles };
}

function app(planner, world = privateWorld()) {
  const memory = new Map();
  const storeFactory = (...ns) => { const at = (k) => `${ns.join(':')}/${k}`; return { load: (k) => (memory.has(at(k)) ? JSON.parse(memory.get(at(k))) : null), save: (k, v) => memory.set(at(k), JSON.stringify(v)), ids: () => [...memory.keys()].filter((k) => k.startsWith(`${ns.join(':')}/`)).map((k) => k.slice(ns.join(':').length + 1)) }; };
  const make = () => new AgentRunService({ tools: () => BUSINESS_TOOLS, planner, sites: () => world.sites, profileId: () => 'p1', stores: runStores({ product: 'seo-ops', storeFactory }), call: world.call, log() {} });
  return { world, make, service: make() };
}
const claude = (model) => guarded(jsonPlanner({ provider: 'anthropic-claude-code', label: 'Claude', runTask: model.runTask, today }), 'Claude');
const ORDER = 'Xem giúp chị Lanh và Trần Văn Bỉnh viết được bao nhiêu, máy chị ấy 0912 345 678, mail lanh.nt@vidu-noi-bo.test, khách Đặng Hữu Phước đang đợi';
const SCREEN = { view: 'planning', title: 'Kế hoạch của Nguyễn Thị Lanh', visible_list: { kind: 'writer', total: 2, items: [{ ordinal: 1, id: '900', label: STAFF[0] }, { ordinal: 2, id: '901', label: STAFF[1] }] }, filters: { q: 'mk: Balo@2027!' } };

test('nothing planted in any tool, order, screen or earlier turn reaches the provider, and the person still reads real names', async () => {
  const say = 'Các bài của NS-01 và NS-02 đã đọc xong.';
  const model = provider((n) => (n < CALLS.length ? { type: 'call', tool: CALLS[n][0], input: CALLS[n][1] } : { type: 'final', text: n === CALLS.length ? say : `${say} Còn NG-01 đang đợi.` }));
  const a = app(claude(model));
  const run = await a.service.settled(a.service.start({ text: ORDER, provider: 'x', screen_context: SCREEN }).run_id);
  assert.deepEqual(run.steps.map((s) => [s.tool, s.state]), CALLS.map(([t]) => [t, 'done']), JSON.stringify(run.error));
  const codeOf = (name) => run.people.find((p) => p.name === name).code;
  const nameOf = (code) => run.people.find((p) => p.code === code).name;
  assert.equal(run.answer.split('\n')[0], `Các bài của ${nameOf('NS-01')} và ${nameOf('NS-02')} đã đọc xong.`);
  assert.deepEqual([...STAFF].filter((n) => !run.people.some((p) => p.name === n && p.code.startsWith('NS-'))), []);
  // Later turns, one of them after the app was opened again: the codes are the same, the earlier answer is coded again.
  const next = await a.service.settled(a.service.reply(run.run_id, { text: 'Thế còn khách đó thì sao', screen_context: SCREEN }).run_id);
  const again = a.make();
  const last = await again.settled(again.reply(next.run_id, { text: 'Lanh còn bao nhiêu bài' }).run_id);
  assert.match(last.answer, /Đặng Hữu Phước đang đợi/);
  assert.deepEqual(last.people.slice(0, run.people.length), run.people);
  const all = model.sent.join('\n');
  assert.deepEqual(traces(all), []);
  assert.deepEqual(traces(model.titles.join('\n')), [], 'the title of the conversation');
  // The same numbers under the codes: privacy takes nothing away from the answer.
  const board = model.sent.find((t) => t.includes('"planning.capacity.read"') && t.includes('"remaining":18'));
  for (const [i, left] of [18, 23, 30, 27, 0].entries()) assert.ok(new RegExp(`"name":"${codeOf(STAFF[i])}","capacity":30,"used":\\d+,"remaining":${left}`).test(board), `writer ${i + 1}`);
  assert.ok(!all.includes('internal_note') && !all.includes('"email"') && !/"(?:id|ma)":"?90\d/.test(all));
  // The person can read each text exactly as it went out, with what was hidden.
  assert.equal(run.sends.length, CALLS.length + 1);
  const first = a.service.sent(run.run_id, 1);
  assert.equal([first.context, first.text].join('\n'), model.sent[0]);
  assert.deepEqual([first.hidden.phone > 0, first.hidden.email > 0, first.hidden.staff > 0, first.hidden.person > 0], [true, true, true, true]);
  assert.ok(run.sends.some((s) => s.dropped.includes('internal_note')), 'a field nobody declared is named as left out');
});

test('a model that calls the tools itself (MCP) gets the same clean results', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-run-privacy-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const heard = [];
  const a = app(guarded(mcpPlanner({ provider: 'mock-acp', label: 'Mock', createAgent: runAgentFactory({ baseDir: dir, mockAgentPath: path.join(__dirname, 'fixtures', 'mock-run-agent.js') }), today, trace: (e) => heard.push(JSON.stringify(e)) }), 'Mock'));
  const run = await a.service.settled(a.service.start({ text: `Kiểm tra cả 6 website xem đã đủ điều kiện lập kế hoạch tháng 2 năm 2027 chưa. ${ORDER}`, provider: 'x' }).run_id);
  assert.ok(run.steps.some((s) => s.state === 'done'), JSON.stringify(run.error));
  assert.ok(run.sends.length > run.steps.length);
  assert.deepEqual(traces(run.sends.map((s) => { const m = a.service.sent(run.run_id, s.n); return `${m.context || ''}${m.text}`; }).join('\n')), []);
  const files = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8'));
  assert.deepEqual(traces([...files, ...heard].join('\n')), [], 'files and events of the provider');
});

test('read before it goes: each text waits for the person, and stopping there sends nothing', async () => {
  const model = provider((n) => (n === 0 ? { type: 'call', tool: 'planning.capacity.read', input: { month: '2027-01' } } : { type: 'final', text: 'Xong.' }));
  const a = app(claude(model));
  const { run_id: id } = a.service.start({ text: 'Lanh còn bao nhiêu bài', provider: 'x', review_send: true });
  const waits = async (n) => { for (let i = 0; i < 200; i += 1) { const r = a.service.get(id); if (r.sends.length === n && r.sends[n - 1].state === 'waiting') return r; await new Promise((r2) => { setTimeout(r2, 5); }); } throw new Error(`send ${n} never waited`); };
  await waits(1);
  assert.equal(model.sent.length, 0);
  assert.match(a.service.sent(id, 1).text, /NS-01 còn bao nhiêu bài/);
  assert.throws(() => a.service.allowSend(id, 2), /không còn chờ gửi/);
  a.service.allowSend(id, 1);
  await waits(2);
  assert.equal(model.sent.length, 1);
  assert.ok(a.service.sent(id, 2).text.includes('planning.capacity.read'));
  a.service.cancel(id);
  const end = await a.service.settled(id);
  assert.equal(end.state, 'cancelled');
  assert.deepEqual(end.sends.map((s) => s.state), ['sent', 'not_sent']);
  assert.equal(model.sent.length, 1);
});

test('staff that cannot be read: the order stops before anything is sent', async () => {
  const world = privateWorld();
  const call = (w, x, ...rest) => (x === 'settings' ? Promise.resolve({ status: 500, body: {} }) : world.call(w, x, ...rest));
  const model = provider(() => ({ type: 'final', text: 'x' }));
  const a = app(claude(model), { ...world, call });
  const run = await a.service.settled(a.service.start({ text: 'Lanh còn bao nhiêu bài', provider: 'x' }).run_id);
  assert.equal(run.state, 'failed');
  assert.match(run.error.message, /chưa gửi gì cho Claude/);
  assert.deepEqual([model.sent.length, run.sends.length], [0, 0]);
});
