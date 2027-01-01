'use strict';
// AG-02 P8: confirmation, closing the app, provider failures. The writing tool exists only in tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AgentRunService } = require('../src/main/agent-run/service');
const { runStores } = require('../src/main/agent-run/store');
const { jsonPlanner } = require('../src/main/agent-run/planner-json');
const { mcpPlanner, runAgentFactory } = require('../src/main/agent-run/planner-mcp');
const { BUSINESS_TOOLS } = require('../src/main/adapters/seo-ops/contracts');
const { agentRunWorld } = require('./fixtures/agent-run-world');
const { tools: WRITES, writesBackend } = require('./fixtures/agent-run-writes');
const { think } = require('./fixtures/agent-run-brain');

const ORDER = 'Bổ sung phần thiếu của balohocsinh.test rồi chạy lại tháng 2 năm 2027';
const today = () => '2027-01-01';
const json = (brain = think) => jsonPlanner({ provider: 'anthropic-claude-code', label: 'Claude', today, runTask: async (req) => ({ text: JSON.stringify(brain(req.prompt)), model: {}, metrics: {} }) });

function app(planner, { memory = new Map(), world = agentRunWorld(), writes = writesBackend() } = {}) {
  const storeFactory = (...ns) => { const at = (k) => `${ns.join(':')}/${k}`; return { load: (k) => (memory.has(at(k)) ? JSON.parse(memory.get(at(k))) : null), save: (k, v) => memory.set(at(k), JSON.stringify(v)), ids: () => [...memory.keys()].filter((k) => k.startsWith(at(''))).map((k) => k.slice(at('').length)) }; };
  const call = async (w, a, m, d) => { const h = writes.handlers[`${w}/${a}`]; return h ? { status: 200, body: h(d) } : world.call(w, a, m, d); };
  const service = new AgentRunService({ tools: () => [...BUSINESS_TOOLS, ...WRITES], planner, sites: () => world.sites, profileId: () => 'p1', stores: runStores({ product: 'seo-ops', storeFactory }), call, log: () => {}, now: () => new Date('2027-01-01T03:00:00Z') });
  const go = async (text, more = {}) => service.settled(service.start({ text, ...more }).run_id);
  const yes = async (run) => { const s = run.steps.find((x) => x.state === 'waiting_approval'); service.confirm(run.run_id, s.id, s.confirm.action_hash); return service.settled(run.run_id); };
  return { service, go, yes, writes: writes.state, world, again: (p = planner) => app(p, { memory, world, writes }) };
}

test('A7, A10: waits for the person; closed and opened again, a new preview is needed, then it goes on to the end (both ways)', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-run-confirm-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const mcp = mcpPlanner({ provider: 'mock-acp', label: 'Mock', today, createAgent: runAgentFactory({ baseDir: dir, mockAgentPath: path.join(__dirname, 'fixtures', 'mock-run-agent.js') }) });
  for (const planner of [json(), mcp]) {
    const a = app(planner);
    const asked = await a.go(ORDER);
    assert.deepEqual([asked.state, asked.steps.map((s) => [s.tool, s.state])], ['waiting_approval', [['prepare.audit', 'done'], ['test.add', 'waiting_approval']]]);
    const old = asked.steps[1].confirm; assert.deepEqual([old.title, old.lines, old.count, old.site_ids, a.writes.posts], ['Bổ sung 20 từ khóa', ['Kho hiện có 40 từ khóa'], 20, [5], 0]);

    const b = a.again(); b.writes.have = 55; // somebody else changed it while the app was closed
    assert.equal(b.service.get(asked.run_id).state, 'interrupted');
    assert.throws(() => b.service.confirm(asked.run_id, 's2', old.action_hash), (e) => e.kind === 'conflict');
    b.service.resume(asked.run_id);
    const again = await b.service.settled(asked.run_id);
    assert.deepEqual([again.state, again.steps[1].confirm.lines, again.steps[0].attempts, b.writes.posts], ['waiting_approval', ['Kho hiện có 55 từ khóa'], 1, 0], 'what was read stays, the preview is new');
    assert.throws(() => b.service.confirm(asked.run_id, 's2', old.action_hash), (e) => e.kind === 'stale_confirm');
    const done = await b.yes(again);
    assert.deepEqual([done.state, done.steps.map((s) => [s.tool, s.state]), b.writes.posts], ['completed', [['prepare.audit', 'done'], ['test.add', 'done'], ['planning.simulate', 'done']], 1]);
  }
});

test('a write whose answer was lost is looked up, never sent twice', async () => {
  const a = app(json()); a.writes.lose = true;
  const run = await a.yes(await a.go(ORDER));
  assert.deepEqual([run.state, run.steps[1].state, run.steps[1].summary, a.writes.posts, a.writes.have], ['completed', 'done', 'Đã bổ sung 20 từ khóa từ trước.', 1, 60]);
});

test('a new order while a card waits makes the card void; words never confirm', async () => {
  const a = app(json());
  const asked = await a.go(ORDER); const { action_hash: hash } = asked.steps[1].confirm;
  // Only a yes: the card stays and the person is told to press its button. Any other order makes it void.
  assert.throws(() => a.service.reply(asked.run_id, { text: 'đồng ý' }), (e) => e.kind === 'needs_button'); assert.deepEqual([a.service.get(asked.run_id).state, a.writes.posts], ['waiting_approval', 0]);
  a.service.reply(asked.run_id, { text: 'làm cách khác đi' });
  const old = a.service.get(asked.run_id);
  assert.deepEqual([old.state, old.steps[1].state, old.steps[1].confirm, a.writes.posts], ['cancelled', 'cancelled', null, 0]); assert.match(old.answer, /đã bỏ\. Chưa ghi gì/);
  assert.throws(() => a.service.confirm(asked.run_id, 's2', hash), (e) => e.kind === 'conflict');
  const two = await a.go(ORDER); const off = a.service.reply(two.run_id, { text: 'Dừng lại, chưa thực hiện gì thêm.' });
  assert.deepEqual([off.state, a.writes.posts], ['cancelled', 0]); assert.match(off.answer, /Đã xong: .+ Chưa làm: Bổ sung từ khóa.+ Chưa ghi gì vào SEO-OPS/);
});

test('a prohibition refuses the write before any card', async () => {
  const run = await app(json()).go(`${ORDER}, chưa thực hiện gì cả`);
  assert.deepEqual([run.steps[1].state, run.steps[1].error.kind, run.steps[1].confirm, run.state], ['refused', 'run_constraint', null, 'completed_with_errors']);
});

test('the provider fails between two steps: what is done stays, "Thử tiếp" goes on from there', async () => {
  let n = 0;
  const flaky = jsonPlanner({ provider: 'anthropic-claude-code', label: 'Claude', today, runTask: async (req) => { n += 1; if (n === 2) throw Object.assign(new Error('x'), { kind: 'timeout' }); return { text: JSON.stringify(think(req.prompt)), model: {}, metrics: {} }; } });
  const a = app(flaky);
  const run = await a.go('Website nào đang thiếu từ khóa phù hợp? Tại sao thiếu?');
  assert.deepEqual([run.state, run.error.kind, run.steps.map((s) => s.state)], ['failed', 'timeout', ['done']]);
  const reads = a.world.calls.length; a.service.resume(run.run_id);
  const on = await a.service.settled(run.run_id);
  assert.deepEqual([on.state, on.error, on.steps.length, a.world.calls.length], ['completed', null, 1, reads], 'nothing is read twice');
  assert.throws(() => a.service.resume(run.run_id), (e) => e.kind === 'conflict');
});
