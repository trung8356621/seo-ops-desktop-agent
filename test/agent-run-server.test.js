'use strict';
// AG-02 P17A on the Desktop: the token of a Run, an older server, and no way back to the key of the Manager.
const test = require('node:test');
const assert = require('node:assert/strict');
const { AgentRunService } = require('../src/main/agent-run/service');
const { ServerRuns } = require('../src/main/agent-run/server-run');
const { runStores } = require('../src/main/agent-run/store');
const { scriptedPlanner } = require('../src/main/agent-run/planner-mock');
const { SeoOpsMcpClient } = require('../src/main/seoops/mcp-client');
const { BUSINESS_TOOLS } = require('../src/main/adapters/seo-ops/contracts');
const { agentRunWorld } = require('./fixtures/agent-run-world');
const { agentRunServer } = require('./fixtures/agent-run-server');

const READ = { type: 'call', tool: 'prepare.readiness.read', input: {} };
const END = { type: 'final', text: 'xong' };

function app({ script = [READ, END], server = {}, memory = new Map(), box = null, events = [], logs = [] } = {}) {
  const world = agentRunWorld();
  const srv = box || agentRunServer({ ...server, reads: (...a) => world.call(...a) });
  const storeFactory = (...ns) => { const at = (k) => `${ns.join(':')}/${k}`; return { load: (k) => (memory.has(at(k)) ? JSON.parse(memory.get(at(k))) : null), save: (k, v) => memory.set(at(k), JSON.stringify(v)), ids: () => [...memory.keys()].filter((k) => k.startsWith(at(''))).map((k) => k.slice(at('').length)) }; };
  const service = new AgentRunService({
    tools: () => BUSINESS_TOOLS, planner: scriptedPlanner(script), sites: () => world.sites, profileId: () => 'p1', stores: runStores({ product: 'seo-ops', storeFactory }),
    call: () => { throw new Error('every call goes through the server Run'); }, server: new ServerRuns({ workflow: srv.workflow, runs: srv.runs }), emit: (e) => events.push(e), log: (m) => logs.push(m),
  });
  const go = async (text = 'Xem điều kiện Prepare', more = {}) => service.settled(service.start({ text, ...more }).run_id);
  return { service, go, srv, memory, world, logs, events };
}
const paths = (srv) => srv.state.log.map((l) => `${l.as} ${l.path}`);

test('a Run registers at its first read, reads with its token and is closed when it is over', async () => {
  const a = app({ script: [READ, { ...READ, tool: 'prepare.audit' }, END] });
  const run = await a.go('Chỉ lập thử, chưa giao cho ai');
  assert.equal(run.steps[0].state, 'done');
  assert.deepEqual(paths(a.srv).slice(0, 2), ['key runs/', 'run planning/prepare-readiness']);
  assert.equal(paths(a.srv).filter((p) => p === 'key runs/').length, 1);
  const sent = a.srv.state.log[0].body;
  assert.deepEqual([sent.client_run_id, sent.parent_run_ref, sent.site_ids, sent.level], [run.run_id, null, [1, 2, 3, 4, 5, 6], 0]);
  assert.ok(sent.constraints.includes('simulate_only') && sent.constraints.includes('no_assign'));
  assert.equal(a.srv.state.log.at(-1).path, `runs/${run.server.run_ref}/close`);
  assert.ok(a.srv.state.log.filter((l) => l.as === 'key').every((l) => l.path.startsWith('runs/')), 'no read with the key');
});

test('a sentence that only opens a screen registers nothing', async () => {
  const a = app({ script: [END] });
  const run = await a.go('Chào');
  assert.deepEqual([run.server, a.srv.state.log.length], [null, 0]);
});

test('the token is in no record, event, log or error', async () => {
  const a = app();
  await a.go();
  a.srv.state.refuse = { status: 403, body: { error: { code: 'run_scope', message: 'x y' } } };
  await a.go();
  assert.ok(a.srv.state.issued >= 2);
  assert.ok(!JSON.stringify([[...a.memory], a.events, a.logs]).includes('ext_run_'));
});

test('an older server and one that is switched off: as before, reading with the key; asked again for the next order', async () => {
  for (const mode of ['old', 'off']) {
    const a = app({ server: { mode } });
    const run = await a.go();
    assert.deepEqual([run.state, run.server.mode, paths(a.srv)], ['completed', 'none', ['key runs/', 'key planning/prepare-readiness']]);
    a.srv.state.mode = 'on';
    const next = await a.service.settled(a.service.reply(run.run_id, { text: 'Xem lại' }).run_id);
    assert.deepEqual([next.state, next.server.mode, paths(a.srv).slice(2, 4)], ['completed', 'token', ['key runs/', 'run planning/prepare-readiness']]);
  }
});

test('what SEO-OPS refuses for a Run is never sent again with the key', async () => {
  for (const [status, code, kind] of [[403, 'run_scope', 'out_of_scope'], [403, 'run_action_not_allowed', 'not_allowed'], [409, 'run_constraint', 'run_constraint'], [409, 'run_closed', 'run_closed'], [404, 'agent_runs_unavailable', 'capability_required'], [403, 'run_level', 'not_allowed']]) {
    const a = app();
    a.srv.state.refuse = { status, body: { error: { code, message: 'Máy chủ từ chối.' } } };
    const run = await a.go();
    assert.deepEqual([run.steps[0].error.kind, run.steps[0].state], [kind, kind === 'capability_required' ? 'failed' : 'refused'], code);
    assert.deepEqual(paths(a.srv).filter((p) => p.endsWith('planning/prepare-readiness')), ['run planning/prepare-readiness'], code);
  }
  // Also when the registration itself is refused: nothing is read at all.
  const a = app();
  const real = a.srv.runs; a.service.server.runs = async (m, p, o) => (p ? real(m, p, o) : { status: 403, body: { error: { code: 'run_scope', message: 'Website nằm ngoài phạm vi.' } } });
  const run = await a.go();
  assert.deepEqual([run.steps[0].state, run.steps[0].error.message, paths(a.srv)], ['refused', 'Website nằm ngoài phạm vi.', []]);
});

test('SEO-OPS switches the Runs off in the middle: neither the same Run nor the next sentence falls back to the key', async () => {
  for (const mode of ['old', 'off']) {
    const a = app({ script: [READ, { ...READ, tool: 'prepare.audit' }, { ...READ, tool: 'prepare.audit' }, END] });
    const real = a.srv.workflow; let n = 0;
    a.service.server.workflow = async (...x) => { if (n++ === 1) { for (const r of a.srv.state.runs.values()) r.token = 'gone'; const res = await real(...x); a.srv.state.mode = mode; return res; } return real(...x); };
    const run = await a.go();
    assert.deepEqual(run.steps.map((s) => s.state), ['done', 'refused', 'refused'], mode);
    assert.match(run.steps[1].error.message, /Mở cuộc trao đổi mới/);
    const next = await a.service.settled(a.service.reply(run.run_id, { text: 'Xem lại điều kiện Prepare' }).run_id);
    assert.equal(next.steps[0].state, 'refused', mode);
    assert.deepEqual(paths(a.srv).filter((p) => p.startsWith('key ') && !p.startsWith('key runs/')), [], mode);
    const fresh = await a.go(); // a new conversation is an order like on any older server
    assert.deepEqual([fresh.steps[0].state, fresh.server.mode], ['done', 'none'], mode);
  }
});

test('a token that ran out is replaced once, for the same Run; a second refusal is the answer', async () => {
  const a = app({ script: [READ, { ...READ, tool: 'prepare.audit' }, END] });
  const real = a.srv.workflow; let n = 0;
  a.service.server.workflow = async (...x) => { if (n++ === 1) for (const r of a.srv.state.runs.values()) r.token = 'gone'; return real(...x); };
  const run = await a.go();
  assert.deepEqual([run.state, run.steps.map((s) => s.state), a.srv.state.issued, a.srv.state.runs.size], ['completed', ['done', 'done'], 2, 1]);
  const b = app();
  b.service.server.workflow = async () => ({ status: 401, body: { error: { code: 'run_expired', message: 'x' } } });
  const bad = await b.go();
  assert.deepEqual([bad.steps[0].state, bad.steps[0].error.kind, b.srv.state.issued], ['refused', 'run_closed', 2]);
});

test('the next sentence names the Run before it, also over one that never reached the server', async () => {
  const a = app({ script: [READ, END] });
  const one = await a.go('Xem Prepare, chưa giao cho ai');
  const quiet = await a.service.settled(a.service.reply(one.run_id, { text: 'Chưa không giao' }).run_id); // asked back, no call
  const two = await a.service.settled(a.service.reply(quiet.run_id, { text: 'Xem lại điều kiện Prepare' }).run_id);
  assert.equal(quiet.server, null);
  const asks = a.srv.state.log.filter((l) => l.path === 'runs/' && l.method === 'POST');
  assert.deepEqual([asks.length, asks[1].body.parent_run_ref], [2, one.server.run_ref]);
  assert.equal(two.steps[0].state, 'done');
  assert.ok(a.srv.state.runs.get(two.server.run_ref).constraints.includes('no_assign'));
});

test('stop cancels the Run on the server; after a restart the same Run gets a new token', async () => {
  const a = app();
  let open; a.world.state.hold = new Promise((r) => { open = r; });
  const { run_id: id } = a.service.start({ text: 'Xem điều kiện Prepare' });
  await new Promise((r) => { setTimeout(r, 20); });
  a.service.cancel(id); const run = await a.service.settled(id); open();
  await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual([run.state, a.srv.state.log.at(-1).path], ['cancelled', `runs/${run.server.run_ref}/cancel`]);

  const b = app(); b.world.state.hold = new Promise(() => {});
  const { run_id: cut } = b.service.start({ text: 'Xem điều kiện Prepare' });
  await new Promise((r) => { setTimeout(r, 20); });
  const c = app({ memory: b.memory, box: b.srv }); b.world.state.hold = null;
  c.service.get(cut); c.service.resume(cut);
  const done = await c.service.settled(cut);
  assert.deepEqual([done.state, c.srv.state.runs.size, c.srv.state.issued], ['completed', 1, 2]);
});

test('HTTP: a token replaces the key in the header, 401 run_expired is an answer, any other 401 is the key problem', async () => {
  const seen = []; let reply = { status: 200, body: { ok: 1 } };
  const client = new SeoOpsMcpClient({ baseUrl: 'http://127.0.0.1:1', apiKey: 'K', fetchImpl: async (_u, o) => { seen.push(o.headers.Authorization); return { status: reply.status, headers: { get: () => null }, json: async () => reply.body }; } });
  await client.manager('GET', 'runs/x', { token: 'ext_run_1' }); await client.manager('GET', 'session');
  assert.deepEqual(seen, ['Bearer ext_run_1', 'Bearer K']);
  reply = { status: 401, body: { error: { code: 'run_expired' } } };
  assert.equal((await client.manager('GET', 'x', { token: 't' })).status, 401);
  await assert.rejects(client.manager('GET', 'x'), (e) => e.kind === 'auth_required');
  reply = { status: 401, body: { error: { code: 'external_agent_unauthorized' } } };
  await assert.rejects(client.manager('GET', 'x', { token: 't' }), (e) => e.kind === 'auth_required');
});
