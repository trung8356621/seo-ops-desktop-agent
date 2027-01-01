'use strict';
// AG-02 P17B + P11 on the Desktop: propose, choose, confirm, lose the connection, restart, undo. The rules of the server are
// tested in addons on PostgreSQL; here it is the synthetic one of fixtures/agent-run-server.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AgentRunService } = require('../src/main/agent-run/service');
const { ServerRuns } = require('../src/main/agent-run/server-run');
const { runStores } = require('../src/main/agent-run/store');
const { jsonPlanner } = require('../src/main/agent-run/planner-json');
const { mcpPlanner, runAgentFactory } = require('../src/main/agent-run/planner-mcp');
const { think } = require('./fixtures/agent-run-brain');
const { orderText } = require('../src/main/agent-run/prompt');
const { scriptedPlanner } = require('../src/main/agent-run/planner-mock');
const { BUSINESS_TOOLS } = require('../src/main/adapters/seo-ops/contracts');
const { agentRunWorld } = require('./fixtures/agent-run-world');
const { agentRunServer } = require('./fixtures/agent-run-server');

const PROPOSE = (names, site = 1) => ({ type: 'call', tool: 'planning.ideas.propose', input: { site_id: site, ideas: names.map((name) => ({ name, reason: 'Khách hay hỏi.' })) } });
const END = { type: 'final', text: 'xong' };

function app({ script = [PROPOSE(['a', 'b', 'c']), END], server = { maxLevel: 1 }, memory = new Map(), box = null, level = 1, planner = scriptedPlanner(script) } = {}) {
  const world = agentRunWorld();
  const srv = box || agentRunServer({ ...server, reads: (...a) => world.call(...a) });
  const storeFactory = (...ns) => { const at = (k) => `${ns.join(':')}/${k}`; return { load: (k) => (memory.has(at(k)) ? JSON.parse(memory.get(at(k))) : null), save: (k, v) => memory.set(at(k), JSON.stringify(v)), ids: () => [...memory.keys()].filter((k) => k.startsWith(at(''))).map((k) => k.slice(at('').length)) }; };
  const service = new AgentRunService({
    tools: () => BUSINESS_TOOLS, planner, sites: () => world.sites, profileId: () => 'p1', stores: runStores({ product: 'seo-ops', storeFactory }),
    call: () => { throw new Error('never'); }, server: new ServerRuns({ workflow: srv.workflow, runs: srv.runs, level: () => level }), log: () => {},
  });
  const go = async (text = 'Đề xuất thêm 3 Idea') => service.settled(service.start({ text }).run_id);
  const yes = async (run) => { service.confirm(run.run_id, 's1', run.steps[0].confirm.action_hash); return service.settled(run.run_id); };
  return { service, go, yes, srv, memory, state: srv.state, names: () => srv.state.store.map((s) => s.name) };
}

test('the same through both ways of calling a model', async (t) => {
  const today = () => '2027-01-01';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-run-proposals-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  for (const planner of [
    jsonPlanner({ provider: 'anthropic-claude-code', label: 'Claude', today, runTask: async (req) => ({ text: JSON.stringify(think(req.prompt)), model: {}, metrics: {} }) }),
    mcpPlanner({ provider: 'mock-acp', label: 'Mock', today, createAgent: runAgentFactory({ baseDir: dir, mockAgentPath: path.join(__dirname, 'fixtures', 'mock-run-agent.js') }) }),
  ]) {
    const a = app({ planner });
    const run = await a.go('Đề xuất 3 Idea');
    assert.deepEqual([run.state, run.steps.map((s) => [s.tool, s.state]), a.names()], ['waiting_approval', [['planning.ideas.propose', 'waiting_approval']], []]);
    const done = await a.yes(await a.service.select(run.run_id, 's1', ['i1', 'i3']));
    assert.deepEqual([done.state, a.names(), sent(a, '/confirm').length], ['completed', ['a', 'c'], 1]);
    assert.match(done.answer, /Đã lưu 2 Idea/);
  }
});

test('two websites in one order: one card after the other', async () => {
  const a = app({ script: [PROPOSE(['a', 'b'], 1), PROPOSE(['d'], 2), END] });
  const one = await a.go();
  const two = await a.yes(one);
  assert.deepEqual([two.state, two.steps.map((s) => s.state), a.names()], ['waiting_approval', ['done', 'waiting_approval'], ['a', 'b']]);
  a.service.confirm(two.run_id, 's2', two.steps[1].confirm.action_hash);
  assert.deepEqual([(await a.service.settled(two.run_id)).state, a.names()], ['completed', ['a', 'b', 'd']]);
});

test('the next order is told the card before it: its rows in order and what became of each', async () => {
  const told = []; const planner = scriptedPlanner([PROPOSE(['a', 'b', 'c']), END, END]);
  const a = app({ planner: { ...planner, next: (turn) => { told.push(orderText(turn, { today: '2027-01-01' })); return planner.next(turn); } } });
  const card = () => JSON.parse(/<luot_truoc>\n([\s\S]*?)\n<\/luot_truoc>/.exec(told.at(-1))[1]).at(-1).buoc.at(-1).the_de_xuat;
  const run = await a.go();
  const ask = async (text, parent) => a.service.settled(a.service.start({ text, parent_run_id: parent }).run_id);
  await ask('Chỉ lấy 2 cái đầu thôi', run.run_id);
  assert.deepEqual(card().muc.map((i) => [i.thu_tu, i.ten, i.ket_cuc]), [[1, 'a', 'chưa lưu'], [2, 'b', 'chưa lưu'], [3, 'c', 'chưa lưu']]);

  const b = app({ planner: { ...scriptedPlanner([PROPOSE(['a', 'b', 'c']), END, END]), next: (() => { const p = scriptedPlanner([PROPOSE(['a', 'b', 'c']), END, END]); return (turn) => { told.push(orderText(turn, { today: '2027-01-01' })); return p.next(turn); }; })() } });
  const first = await b.go();
  const done = await b.yes(await b.service.select(first.run_id, 's1', ['i1', 'i2']));
  await b.service.settled(b.service.start({ text: 'Đã lưu gì rồi?', parent_run_id: done.run_id }).run_id);
  assert.deepEqual(card().muc.map((i) => i.ket_cuc), ['đã lưu', 'đã lưu', 'người dùng bỏ chọn, chưa lưu']);
  const back = await b.service.undo(first.run_id, 's1');
  await b.service.confirmUndo(first.run_id, 's1', back.steps[0].undo.action_hash);
  await b.service.settled(b.service.start({ text: 'Còn gì không?', parent_run_id: first.run_id }).run_id);
  assert.deepEqual(card().muc.map((i) => i.ket_cuc), ['đã lưu rồi hoàn tác', 'đã lưu rồi hoàn tác', 'người dùng bỏ chọn, chưa lưu']);
});

const sent = (a, end) => a.state.log.filter((l) => l.path.endsWith(end));

test('a proposal writes nothing; the person confirms the preview of the server with the key', async () => {
  const a = app();
  const run = await a.go();
  const [s] = run.steps;
  assert.deepEqual([run.state, s.state, s.confirm.title, s.confirm.count, a.names()], ['waiting_approval', 'waiting_approval', 'Lưu 3 Idea vào Kho Idea của hopphat.test', 3, []]);
  assert.deepEqual([sent(a, '/actions').length, sent(a, '/actions')[0].as], [1, 'run']);
  assert.throws(() => a.service.confirm(run.run_id, 's1', 'f'.repeat(64)), (e) => e.kind === 'stale_confirm');
  const done = await a.yes(run);
  assert.deepEqual([done.state, done.steps[0].state, done.answer, a.names()], ['completed', 'done', 'xong', ['a', 'b', 'c']]);
  assert.deepEqual([sent(a, '/confirm').length, sent(a, '/confirm')[0].as], [1, 'key']);
  assert.deepEqual(a.service.result(run.run_id, 's1').data.saved, ['a', 'b', 'c']);
  assert.throws(() => a.service.confirm(run.run_id, 's1', s.confirm.action_hash), (e) => e.kind === 'conflict');
});

test('another choice is previewed by the server first; the old card counts no more', async () => {
  const a = app();
  const run = await a.go();
  const old = run.steps[0].confirm.action_hash;
  const less = await a.service.select(run.run_id, 's1', ['i2']);
  assert.deepEqual([less.steps[0].confirm.count, less.steps[0].confirm.title, less.state], [1, 'Lưu 1 Idea vào Kho Idea của hopphat.test', 'waiting_approval']);
  assert.throws(() => a.service.confirm(run.run_id, 's1', old), (e) => e.kind === 'stale_confirm');
  const busy = a.service.select(run.run_id, 's1', ['i1', 'i2']);
  assert.throws(() => a.service.confirm(run.run_id, 's1', less.steps[0].confirm.action_hash), (e) => e.kind === 'busy');
  const more = await busy;
  await a.yes(more);
  assert.deepEqual(a.names(), ['a', 'b']);
});

test('stopping, a new order and a prohibition leave nothing behind', async () => {
  const a = app();
  const run = await a.go();
  a.service.cancel(run.run_id);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal([...a.state.runs.values()][0].status, 'cancelled');
  const two = await a.go();
  const child = await a.service.settled(a.service.reply(two.run_id, { text: 'Chỉ 1 thôi' }).run_id);
  assert.equal(child.state, 'waiting_approval', 'the stop of the order before does not reach the new one');
  assert.equal(a.service.get(two.run_id).state, 'cancelled');
  await assert.rejects(a.service.select(two.run_id, 's1', ['i1']), (e) => e.kind === 'conflict');
  const no = await a.go('Đề xuất thêm 3 Idea, chỉ lập thử');
  assert.deepEqual([no.steps[0].state, no.steps[0].error.kind], ['refused', 'run_constraint']);
  assert.deepEqual(a.names(), []);
});

test('a typed yes neither confirms nor throws the card away', async () => {
  const a = app();
  const run = await a.go();
  for (const text of ['ok', 'Đồng ý, lưu hết đi em', 'xác nhận', 'dong y luu di']) assert.throws(() => a.service.reply(run.run_id, { text }), (e) => e.kind === 'needs_button', text);
  assert.deepEqual([a.service.get(run.run_id).state, a.names()], ['waiting_approval', []]);
  for (const text of ['ok nhưng bỏ cái đầu', 'lưu 2 cái đầu thôi', 'được, làm cho xuongmay', 'không lưu']) assert.equal(require('../src/shared/voice-text').isYes(text), false, text);
});

test('a changed store and an expired card come back as a new card', async () => {
  const a = app();
  const run = await a.go();
  a.state.store.push({ name: 'b', ref: 'web' });
  const again = await a.yes(run);
  assert.deepEqual([again.state, again.steps[0].confirm.changed, again.steps[0].confirm.count, a.names()], ['waiting_approval', true, 2, ['b']]);
  a.state.actions.get(again.steps[0].proposal.action_ref).status = 'expired';
  const third = await a.yes(again);
  assert.deepEqual([third.state, third.steps[0].confirm.changed], ['waiting_approval', true]);
  await a.yes(third);
  assert.deepEqual(a.names(), ['b', 'a', 'c']);
  // Everything is there by now: nothing to confirm, and the Agent hears why.
  const none = await a.go();
  assert.deepEqual([none.state, none.steps[0].state, none.steps[0].writes, none.steps[0].proposal], ['completed', 'done', false, null]);
  assert.match(none.steps[0].summary, /Chưa ghi gì/);
});

test('a lost answer is asked for and never sent again', async () => {
  for (const [lose, saved, state] of [['after', ['a', 'b', 'c'], 'completed'], ['unclear', ['a', 'b', 'c'], 'completed'], ['before', [], 'waiting_approval']]) {
    const a = app();
    const run = await a.go();
    a.state.lose = lose;
    const out = await a.yes(run); // the same Run asks at once what became of it
    assert.deepEqual([out.state, a.names(), sent(a, '/confirm').length], [state, saved, 1], lose);
  }
  // SEO-OPS cannot tell yet: the person is told, and may ask again.
  const a = app();
  const run = await a.go();
  a.state.lose = 'after';
  const real = a.srv.runs; let down = true;
  a.service.server.runs = async (m, p, o) => { if (down && m === 'GET') throw Object.assign(new Error('x'), { kind: 'offline' }); return real(m, p, o); };
  const stuck = await a.yes(run);
  assert.deepEqual([stuck.state, stuck.steps[0].state], ['needs_reconcile', 'unknown']);
  down = false;
  a.service.resume(run.run_id);
  const out = await a.service.settled(run.run_id);
  assert.deepEqual([out.state, a.names(), sent(a, '/confirm').length], ['completed', ['a', 'b', 'c'], 1]);
});

test('the app closed while writing, and with a card on screen', async () => {
  const a = app();
  const run = await a.go();
  // Closed right after the confirmation left: the record says "running".
  const key = [...a.memory.keys()].find((k) => k.includes(run.run_id));
  const raw = JSON.parse(a.memory.get(key)); const rec = raw.run_id ? raw : raw.data || raw;
  Object.assign(rec, { state: 'running' }); rec.steps[0].state = 'running';
  a.memory.set(key, JSON.stringify(raw));
  await a.srv.runs('POST', `${run.server.run_ref}/actions/${run.steps[0].proposal.action_ref}/confirm`, { body: { action_hash: run.steps[0].proposal.action_hash } });
  const b = app({ memory: a.memory, box: a.srv });
  assert.equal(b.service.get(run.run_id).state, 'needs_reconcile');
  b.service.resume(run.run_id);
  const out = await b.service.settled(run.run_id);
  assert.deepEqual([out.state, b.names(), sent(b, '/confirm').length], ['completed', ['a', 'b', 'c'], 1]);

  const c = app({ script: [PROPOSE(['d']), END], box: a.srv });
  const card = await c.go();
  const d = app({ memory: c.memory, box: a.srv });
  assert.equal(d.service.get(card.run_id).state, 'interrupted');
  d.service.resume(card.run_id);
  const shown = await d.service.settled(card.run_id);
  assert.deepEqual([shown.state, shown.steps[0].confirm.action_hash], ['waiting_approval', card.steps[0].confirm.action_hash], 'the same card is asked about again');
});

test('undo: a preview first, part of it, lost answers, and the next turn is told', async () => {
  const a = app();
  const run = await a.yes(await a.go());
  a.state.used.push('b');
  const shown = await a.service.undo(run.run_id, 's1');
  assert.deepEqual([shown.steps[0].undo.preview.count, shown.steps[0].undo.preview.kept, a.names().length], [2, 1, 3]);
  await assert.rejects(a.service.confirmUndo(run.run_id, 's1', 'f'.repeat(64)), (e) => e.kind === 'stale_confirm');
  // Used meanwhile: nothing is taken back, and the person looks again.
  a.state.used.push('c');
  await assert.rejects(a.service.confirmUndo(run.run_id, 's1', shown.steps[0].undo.action_hash), (e) => e.kind === 'conflict' && /chưa hoàn tác gì/.test(e.message));
  assert.equal(a.names().length, 3);
  const next = await a.service.undo(run.run_id, 's1');
  a.state.lose = 'after';
  const lost = await a.service.confirmUndo(run.run_id, 's1', next.steps[0].undo.action_hash);
  assert.equal(lost.steps[0].undo.status, 'executing');
  const known = await a.service.checkUndo(run.run_id, 's1');
  assert.deepEqual([known.steps[0].undo, known.steps[0].undone.length, a.names()], [null, 1, ['b', 'c']]);
  assert.match(known.steps[0].summary, /đã hoàn tác 1 Idea, giữ lại 2/);
  const none = await a.service.undo(run.run_id, 's1');
  assert.deepEqual([none.steps[0].undo.status, none.steps[0].undo.preview.count], ['none', 0]);
  assert.equal((await a.service.dropUndo(run.run_id, 's1')).steps[0].undo, null);
  const V = await import('../src/renderer/command/runText.mjs');
  assert.deepEqual([V.savedView(known.steps[0]).left, V.undoView(none.steps[0]).keep.map((k) => k.why)], [2, ['Không còn trong Kho Idea', 'Đã vào kế hoạch nội dung', 'Đã vào kế hoạch nội dung']]);
});

test('a server that only reads, and a writing tool without a proposal', async () => {
  const a = app({ server: { maxLevel: 0 } });
  const run = await a.go();
  assert.deepEqual([run.steps[0].state, run.steps[0].error.kind], ['refused', 'not_allowed']);
  assert.match(run.steps[0].error.message, /chưa bật phần cho Agent đề xuất ghi/);
  const old = await app({ server: { mode: 'old' } }).go();
  assert.deepEqual([old.steps[0].state, old.steps[0].error.kind], ['failed', 'capability_required']);
  const b = app();
  const tool = { id: 'x.write', title: 'Ghi thẳng', description: '', input: BUSINESS_TOOLS.find((t) => t.id === 'planning.ideas.read').input, scope: 'none', risk: 'draft', effects: ['creates_draft'], preview: () => ({ title: 'x' }), handler: () => { throw new Error('ran'); } };
  b.service.tools = () => [tool];
  b.service.planner = scriptedPlanner([{ type: 'call', tool: 'x.write', input: {} }, END]);
  assert.equal((await b.go()).steps[0].error.kind, 'not_allowed');
});
