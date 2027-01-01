'use strict';
// AG-02: the business tools of the Agent (same table as the write contracts) and the headers of an Agent Run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSeoOpsAdapter } = require('../src/main/adapters/seo-ops');
const { WRITE_CONTRACTS, BUSINESS_TOOLS } = require('../src/main/adapters/seo-ops/contracts');
const { SeoOpsMcpClient } = require('../src/main/seoops/mcp-client');
const { RISKS, EFFECTS, SCOPES, VIEWS } = require('../src/shared/agent-run-contract');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', 'src', 'main', ...p), 'utf8');
const tool = (id) => BUSINESS_TOOLS.find((t) => t.id === id);
const SITES = [{ site_id: 5, domain: 'mot.test' }, { site_id: 7, domain: 'hai.test' }];
/** Runs a tool against one answer of SEO-OPS and keeps what it asked for. */
async function run(id, input, body, siteIds = [5, 7]) {
  const calls = [];
  const ctx = { run: { scope: { sites: SITES } }, siteIds, constraints: [], signal: null, call: async (...a) => { calls.push(a); if (body instanceof Error) throw body; return body; } };
  const parsed = tool(id).input.parse(input);
  let out = null; let error = null;
  try { out = await tool(id).handler(parsed, ctx); } catch (e) { error = e; }
  return { out, error, calls };
}

test('every business tool has a complete contract; only the proposal of Ideas is more than reading or opening a screen', () => {
  assert.equal(createSeoOpsAdapter().businessTools(), BUSINESS_TOOLS);
  assert.deepEqual(BUSINESS_TOOLS.map((t) => t.id).sort(), ['keywords.list.read', 'keywords.overview.read', 'planning.capacity.read', 'planning.ideas.basis', 'planning.ideas.propose', 'planning.ideas.read', 'planning.session.read', 'planning.simulate', 'prepare.audit', 'prepare.impact', 'prepare.readiness.read', 'seo_audit.drafts.read', 'strategy.move.impact', 'strategy.topics.read', 'ui.open', 'writing.queue.read']);
  for (const t of BUSINESS_TOOLS) {
    assert.match(t.id, /^[a-z_]+(\.[a-z_]+)+$/, t.id);
    assert.ok(t.title && t.description, t.id);
    assert.ok(SCOPES.includes(t.scope) && RISKS.includes(t.risk) && ['sync', 'job'].includes(t.mode), t.id);
    assert.ok(Array.isArray(t.effects) && t.effects.every((e) => EFFECTS.includes(e)), t.id);
    assert.ok(Array.isArray(t.views) && t.views.every((v) => VIEWS.includes(v)), t.id);
    if (t.id === 'planning.ideas.propose') {
      assert.deepEqual([t.risk, t.effects, t.handler, t.propose.workflow, t.propose.action], ['draft', ['creates_draft'], undefined, 'planning', 'ideas-add'], 'no way to write except through the proposal');
    } else {
      assert.equal(typeof t.handler, 'function', t.id);
      assert.ok(['read', 'control'].includes(t.risk), t.id); assert.deepEqual(t.effects, [], t.id);
    }
    assert.equal(t.inputDoc.additionalProperties, false, t.id);
    assert.equal(t.input.safeParse({ made_up_field: 1 }).success, false, t.id);
  }
});

test('nothing a model sees names an IPC channel or a backend action', () => {
  const actions = ['prepare-audit', 'plan-simulate', 'prepare-impact', 'prepare-readiness', 'session-board', 'workflows/', 'keyword-store', 'external-agent', 'generation', 'drafts'];
  const channels = [...read('main.js').matchAll(/handle\('([a-zA-Z0-9]+:[a-zA-Z0-9]+)'/g)].map((m) => m[1]);
  assert.ok(channels.length > 100);
  for (const t of BUSINESS_TOOLS) {
    const seen = JSON.stringify([t.title, t.description, t.inputDoc]);
    for (const bad of [...actions, ...channels]) assert.equal(seen.includes(bad), false, `${t.id} shows ${bad}`);
  }
});

test('a tool and the button of the same screen use the same backend action', async () => {
  const main = read('main.js'); const content = read('adapters', 'seo-ops', 'content-planning.js'); const writing = read('adapters', 'seo-ops', 'content-execution.js');
  const same = [
    ['planning.ideas.read', {}, main, "PV2().call('ideas', 'GET'", ['planning', 'ideas', 'GET']],
    ['planning.capacity.read', { month: '2027-02' }, main, "PV2().call('settings', 'GET'", ['planning', 'settings', 'GET']],
    ['planning.session.read', {}, main, "PV2().call('session-board', 'GET'", ['planning', 'session-board', 'GET']],
    ['prepare.readiness.read', {}, main, "PV2().call('prepare-readiness', 'GET'", ['planning', 'prepare-readiness', 'GET']],
    ['seo_audit.drafts.read', {}, content, "this.call('seo-audit', 'drafts', 'GET'", ['seo-audit', 'drafts', 'GET']],
    ['writing.queue.read', { site_id: 5, month: '2027-01' }, writing, "this.call('generation', 'queue', 'GET'", ['generation', 'queue', 'GET']],
  ];
  for (const [id, input, source, button, action] of same) {
    assert.ok(source.includes(button), button);
    const { calls } = await run(id, input, {});
    assert.deepEqual(calls.map((c) => c.slice(0, 3)), [action], id);
  }
  // New in this wave, no button yet: contract section 4.
  for (const [id, input, action] of [['prepare.audit', {}, 'prepare-audit'], ['planning.simulate', { month: '2027-02' }, 'plan-simulate'], ['prepare.impact', { site_id: 5, layer: 'market_research', change: { kind: 'draft' } }, 'prepare-impact']]) {
    const { calls } = await run(id, input, {});
    assert.deepEqual(calls.map((c) => c.slice(0, 3)), [['planning', action, 'POST']], id);
  }
});

test('an answer that was not read is an error, never an empty list', async () => {
  const inputs = { 'planning.simulate': { month: '2027-02' }, 'planning.capacity.read': { month: '2027-02' }, 'prepare.impact': { site_id: 5, layer: 'market_research', change: { kind: 'draft' } }, 'writing.queue.read': { site_id: 5, month: '2027-01' }, 'strategy.move.impact': { site_id: 5, topic_id: 'd1' }, 'planning.ideas.basis': { site_id: 5 } };
  for (const t of BUSINESS_TOOLS.filter((x) => x.risk === 'read')) for (const body of [{}, null, new Error('boom')]) {
    const { out, error } = await run(t.id, inputs[t.id] || {}, body);
    assert.equal(out, null, t.id); assert.ok(error, t.id);
    if (!(body instanceof Error)) { assert.equal(error.kind, 'unreadable', t.id); assert.match(error.message, /không phải là không có dữ liệu/); }
  }
  assert.equal((await run('planning.ideas.read', {}, { available: false, items: [] })).error.kind, 'unreadable');
});

test('prepare.audit: unreadable is kept apart from missing, a website left out of the answer is unreadable', async () => {
  const body = { checked_at: 'x', sites: [{ site_id: 5, domain: 'mot.test', state: 'incomplete', layers: { market_research: { status: 'missing', ref: null }, website_direction: { status: 'ok', ref: 'wd:1:v2' } }, issues: [{ layer: 'market_research', code: 'missing', severity: 'blocking', message: 'Chưa có nghiên cứu.', fix: { view: 'prepare', step: 'market-research', screen: null, site_id: 5, label: 'Mở Nghiên cứu thị trường' } }] }] };
  const { out, calls } = await run('prepare.audit', {}, body);
  assert.deepEqual(calls[0][3], { site_ids: [5, 7] });
  assert.deepEqual(out.data.sites.map((s) => [s.order, s.site_id, s.state]), [[1, 5, 'incomplete'], [2, 7, 'unreadable']]);
  assert.equal(tool('ui.open').input.safeParse(out.data.sites[0].issues[0].fix.open).success, true, 'the fix opens as it is');
  assert.match(out.summary, /chưa đọc được \(không tính là thiếu\): hai\.test/);
  assert.deepEqual(out.list, { kind: 'site', items: [{ ordinal: 1, id: '5', label: 'mot.test', site_id: 5 }, { ordinal: 2, id: '7', label: 'hai.test', site_id: 7 }] });
  assert.deepEqual(out.evidence, ['wd:1:v2']); assert.equal(out.versions[5].website_direction, 'wd:1:v2');
});

test('planning.simulate: no shortage for a website that could not be read, and only a simulation is accepted', async () => {
  const sites = [{ site_id: 5, status: 'short', target: 30, planned: 20, available: 20, shortage: 10, basis_ref: 'b5' }, { site_id: 7, status: 'unreadable', target: 30, shortage: 30, read_errors: ['x'] }];
  const { out, calls } = await run('planning.simulate', { month: '2027-02', articles_per_writer: 30, site_weights: [{ site_id: 5, weight: 60 }, { site_id: 7, weight: 40 }] }, { simulated: true, sites, capacity: { articles_per_writer: 30, total: 60, writers: [] }, duplicates: [{}] });
  assert.deepEqual(calls[0][3], { month: '2027-02', site_ids: [5, 7], share_scope: 'cluster', articles_per_writer: 30, site_weights: { 5: 60, 7: 40 } });
  const only = await run('planning.simulate', { month: '2027-02', only_these_sites: true }, { simulated: true, sites, capacity: {}, duplicates: [] });
  assert.equal('share_scope' in only.calls[0][3], false, 'every free place for these websites only when the person said so');
  assert.equal(out.data.sites[1].shortage, null); assert.equal(out.data.sites[1].target, null);
  assert.match(out.summary, /thiếu 10 bài/); assert.match(out.summary, /chưa đọc được: hai\.test/); assert.match(out.summary, /Chưa ghi gì/);
  assert.equal((await run('planning.simulate', { month: '2027-02' }, { sites })).error.kind, 'unreadable');
});

test('the other reads: unknown stays unknown, other websites do not leak in', async () => {
  const cap = await run('planning.capacity.read', { month: '2027-02' }, { capacity: { month: '2027-02', writers: [{ id: 1, name: 'A', capacity: 30, used: null, remaining: null }], team_capacity: 30, team_used: null, team_remaining: null, usage_available: false } });
  assert.equal(cap.out.data.remaining, null); assert.match(cap.out.summary, /Chưa đọc được số bài đã giao/);
  const ideas = await run('planning.ideas.read', { site_ids: [5] }, { available: true, items: [{ site_id: 5, seed_text: 'balo laptop' }, { site_id: 9, seed_text: 'lạ' }] }, [5]);
  assert.deepEqual(ideas.calls[0][3], { site_id: 5 }); assert.deepEqual(ideas.out.data.items.map((x) => [x.id, x.site_id]), [['idea:balo laptop', 5]]);
  const empty = await run('planning.ideas.read', {}, { available: true, items: [] });
  assert.equal(empty.error, null); assert.match(empty.out.summary, /có 0 Idea/);
  const gate = await run('prepare.readiness.read', {}, { ready: false, sites: [{ site_id: 5, ready: false }, { site_id: 7, ready: false }], blocking: [{ site_id: 5, reason: 'market_research_required', message: 'Thiếu' }, { site_id: 7, reason: 'prepare_status_unavailable', message: 'Không đọc được' }] });
  assert.deepEqual(gate.out.data.sites.map((s) => s.state), ['incomplete', 'unreadable']);
  const none = await run('planning.session.read', {}, { phase: 'none', session: null, open_sessions: [] });
  assert.equal(none.out.data.session, null); assert.match(none.out.summary, /Chưa có kế hoạch tháng nào/);
  const board = await run('planning.session.read', {}, { phase: 'review', session: { session_ref: 'ps_1', title: 'Tháng 1', period_start: '2027-01-01', period_end: '2027-01-31', revision: 3 }, summary: { target: 214 }, allocation_rows: [{ site_id: 5, total: 100 }, { site_id: 9, total: 1 }], open_sessions: [] });
  assert.match(board.out.summary, /kỳ 2027-01-01 đến 2027-01-31: 214 bài, chưa duyệt/); assert.deepEqual(board.out.data.sites.map((s) => s.site_id), [5]);
  const audit = await run('seo_audit.drafts.read', {}, { rows: [{ id: 1, stt: 1, site_id: 5, title: 'x' }, { id: 2, stt: 2, site_id: 9, title: 'y' }], total: 2, page: 1, last_page: 1, sites: { 5: 'mot.test', 9: 'la.test' } });
  assert.equal(audit.out.data.total, null); assert.equal(audit.out.data.items.length, 1);
  const queue = await run('writing.queue.read', { site_id: 5, month: '2027-01' }, { month: '2027-01', counts: { ready: 1 }, items: [{ task_id: 9, title: 'Bài', state: 'ready' }] }, [5]);
  assert.equal(queue.out.data.items[0].id, 'task:9'); assert.match(queue.out.summary, /mot\.test có 1 bài/);
  const impact = await run('prepare.impact', { site_id: 5, layer: 'market_research', change: { kind: 'draft' } }, { sessions: [], plans: [], items: [{ certainty: 'unknown' }], tasks: [], read_errors: ['x'], blocks_handoff: { will_block: true } }, [5]);
  assert.match(impact.out.summary, /0 mục chắc chắn.*1 mục chưa rõ/); assert.match(impact.out.summary, /chưa đầy đủ/); assert.match(impact.out.summary, /chặn việc giao bài/);
});

/** The same against a backend that answers per action. */
async function ask(id, input, answers, siteIds = [5, 7]) {
  const calls = [];
  const ctx = { run: { scope: { sites: SITES } }, siteIds, constraints: [], signal: null, call: async (w, a, m, d) => { calls.push([`${w}/${a}`, m, d]); const x = answers[`${w}/${a}`]; const v = typeof x === 'function' ? x(d) : x; if (v instanceof Error) throw v; return v; } };
  try { return { out: await tool(id).handler(tool(id).input.parse(input), ctx), error: null, calls }; } catch (error) { return { out: null, error, calls }; }
}
const store = (selectable, priority, more = {}) => ({ counts: { total: 900, usable: 700, unwritten: 300, selectable, distinct: 20, priority, decisions: 0, to_survey: 4 }, stages: { has_article: 300, held: 5, filtered: 90, quarantine: 7 }, filtered: { existing_article: 60, kf_off_strategy: 30 }, states: { unknown: 40, fit: 3 }, topics: [{ id: 'd1', name: 'Balo', priority, open: 2, article: 9 }], strategy_version: 3, read_failed: false, truncated: false, ...more });
const boom = Object.assign(new Error('SEO-OPS HTTP 500 (GET x).'), { kind: 'provider_error' });

test('keywords.overview.read: stale numbers are worked out again, a website that fails is unreadable, the reasons carry their filter', async () => {
  const { out, calls } = await ask('keywords.overview.read', {}, { 'keyword-store/overview': { sites: [{ site_id: 5, stale: false, ...store(0, 0) }, { site_id: 7, stale: true, ...store(1, 1) }], pending: [7] }, 'keyword-store/site': store(80, 0) });
  assert.deepEqual(calls.map((c) => c[0]), ['keyword-store/overview', 'keyword-store/site']); assert.deepEqual(calls[1][2], { site_id: 7 });
  assert.deepEqual(out.data.sites.map((s) => [s.state, s.lack, s.selectable]), [['ok', 'none_left', 0], ['ok', 'no_priority', 80]]);
  assert.deepEqual(out.data.sites[0].not_for_new_articles[0], { reason: 'Đã có bài', count: 300, later: 'Dùng để viết lại. Quay về kho khi bài không còn.', filter: { stage: 'has_article' } });
  assert.match(out.summary, /^mot\.test còn 0 từ khóa chọn được, 0 từ ưu tiên, nhiều nhất là 300 từ đã có bài và 60 từ trùng với bài đã có; hai\.test còn 80/);
  const half = await ask('keywords.overview.read', {}, { 'keyword-store/overview': { sites: [{ site_id: 5, stale: false, ...store(9, 1) }], pending: [7] }, 'keyword-store/site': boom });
  assert.deepEqual([half.out.data.sites[1].state, half.out.data.sites[1].selectable, half.out.unread], ['unreadable', undefined, ['hai.test']]); assert.match(half.out.summary, /không tính là thiếu\): hai\.test/); assert.equal(JSON.stringify(half.out).includes('HTTP 500'), false);
  assert.equal((await ask('keywords.overview.read', {}, { 'keyword-store/overview': { sites: [], pending: [5, 7] }, 'keyword-store/site': boom })).error.kind, 'unreadable');
  assert.equal((await ask('keywords.overview.read', {}, { 'keyword-store/overview': { sites: [] }, 'keyword-store/site': Object.assign(new Error('x'), { kind: 'cancelled' }) })).error.kind, 'cancelled', 'a stop is not a read error of one website');
});

test('keywords.list.read: the filter that was read is the filter that opens; one topic needs its website', async () => {
  const row = { keyword_id: 3, site_id: 5, phrase: 'balo', stage: 'filtered', reason: 'existing_article', state: 'unknown', topic_name: null, article: { id: 1, title: 'Bài' } };
  const { out, calls } = await ask('keywords.list.read', { site_id: 5, state: 'unknown' }, { 'keyword-store/search': { items: [row], total: 120, page: 2, per_page: 50 } }, [5]);
  assert.deepEqual(calls[0][2], { site_id: 5, state: 'unknown', page: 1, per_page: 50 });
  assert.deepEqual([out.data.items[0].ordinal, out.data.items[0].why, out.data.items[0].evaluation], [51, 'Trùng với bài đã có', 'Chưa xác định']);
  assert.deepEqual(out.data.open, { view: 'prepare', module: 'foundation', screen: 'lookup', params: { siteId: 5, state: 'unknown' } }); assert.equal((await tool('ui.open').handler(out.data.open)).navigate.screen, 'lookup');
  assert.equal((await ask('keywords.list.read', { topic: 'd1' }, {})).error.kind, 'invalid_input');
  const other = await ask('keywords.list.read', {}, { 'keyword-store/search': { items: [row, { ...row, site_id: 9 }], total: 2, page: 1, per_page: 50 } });
  assert.equal(other.out.data.total, null); assert.equal(other.out.data.items.length, 1);
});

test('strategy.topics.read: no approved strategy and a failed read are two different things', async () => {
  const active = { version: 4, body: { audiences: 'Công ty', directions: [{ id: 'd1', name: 'Balo quà tặng', status: 'active' }, { name: 'Túi vải' }] } };
  const read = (d) => (d.site_id === 5 ? { active, draft: null } : { active: null });
  const { out } = await ask('strategy.topics.read', { q: 'qua tang' }, { 'foundation/strategy': read });
  assert.deepEqual(out.data.sites.map((s) => [s.state, s.topics.map((t) => t.id)]), [['ok', ['d1']], ['missing', []]]); assert.equal(out.data.sites[0].approved.audiences, 'Công ty'); assert.match(out.summary, /Chưa có chiến lược đã duyệt: hai\.test/);
  const bad = await ask('strategy.topics.read', {}, { 'foundation/strategy': (d) => (d.site_id === 5 ? { active } : {}) });
  assert.equal(bad.out.data.sites[1].state, 'unreadable'); assert.deepEqual(bad.out.unread, ['hai.test']);
});

test('strategy.move.impact: plans, given work and articles apart; what is not known is said', async () => {
  const impact = { change: { topics: [{ id: 'd1', name: 'Balo quà tặng' }] }, sessions: [], plans: [{ certainty: 'possible' }], items: [{ certainty: 'certain' }, { certainty: 'unknown' }], tasks: [{ task_id: 9, title: 'Bài A', site_id: 5, certainty: 'certain' }], read_errors: [] };
  const answers = { 'planning/prepare-impact': impact, 'keyword-store/search': { items: [{ phrase: 'a', article: { id: 1, title: 'Cũ' } }, { phrase: 'b', article: { id: 1, title: 'Cũ' } }], total: 2 }, 'foundation/strategy': { active: { version: 1, body: { directions: [{ id: 'x', name: 'balo  quà tặng' }] } } } };
  const { out, calls } = await ask('strategy.move.impact', { site_id: 5, topic_id: 'd1', to_site_id: 7 }, answers, [5]);
  assert.deepEqual(calls[0][2], { site_id: 5, layer: 'master_strategy', change: { kind: 'topic', topic_ids: ['d1'] } }); assert.ok(calls.every((c) => !/save|swap|activate/.test(c[0])));
  assert.match(out.summary, /1 kế hoạch \(1 có thể\); 2 mục trong kế hoạch \(1 chắc chắn, 1 chưa rõ\); 1 bài đã giao \(1 chắc chắn\)\. 1 bài đã có gắn với chủ đề này\. hai\.test đã có chủ đề cùng tên/); assert.deepEqual(out.list.items, [{ ordinal: 1, id: 'task:9', label: 'Bài A', site_id: 5 }]);
  assert.ok(out.data.notes.some((n) => /chưa tính ảnh hưởng tới kế hoạch của website nhận/.test(n)));
  const half = await ask('strategy.move.impact', { site_id: 5, topic_id: 'd1' }, { ...answers, 'keyword-store/search': boom, 'planning/prepare-impact': { ...impact, plans: [], items: [], tasks: [], read_errors: ['x'] } }, [5]);
  assert.match(half.out.summary, /chưa kết luận được có kế hoạch nào liên quan.*Chưa đọc được các bài đã có.*chưa đầy đủ/); assert.equal(half.out.data.to, null); assert.equal(half.out.unread.length, 2);
  assert.equal((await ask('strategy.move.impact', { site_id: 5, topic_id: 'd1', to_site_id: 5 }, answers, [5])).error.kind, 'invalid_input');
});

test('ui.open refuses a part or a filter the screen does not have, and says which it has', async () => {
  await assert.rejects(tool('ui.open').handler({ view: 'prepare', module: 'kho' }), (e) => e.kind === 'invalid_target' && /foundation/.test(e.message));
  await assert.rejects(tool('ui.open').handler({ view: 'prepare', module: 'foundation', params: { trang_thai: 'x' } }), (e) => e.kind === 'invalid_target' && /state/.test(e.message));
});

test('headers and stop signal of a Run reach SEO-OPS; ordinary calls stay as they were', async () => {
  const seen = [];
  const answer = (method, url, init) => {
    if (init.body && String(url).endsWith('/mcp')) {
      const m = JSON.parse(init.body).method;
      const result = m === 'initialize' ? { connection: { id: 1, read_only: true, scopes: ['seo:analysis:read'], account_owner_id: 1 } } : m === 'tools/list' ? { tools: [{ name: 'seo.site_list' }] } : { structuredContent: { sites: SITES } };
      return { result };
    }
    return String(url).endsWith('/session') ? { principal: { user_id: 1, manager: true } } : { ok: 1 };
  };
  const fetchImpl = async (url, init) => { seen.push({ url: String(url), headers: init.headers }); return { status: 200, headers: new Headers(), json: async () => answer(init.method, url, init) }; };
  const adapter = createSeoOpsAdapter({ fetchImpl });
  await adapter.connect({ baseUrl: 'http://localhost', apiKey: 'k' });
  await adapter.workflow('planning', 'ideas', 'GET', {}, { headers: { 'X-Agent-Run': 'run_abcdef', 'X-Agent-Constraints': 'no_assign', Authorization: 'Bearer other' } });
  assert.equal(seen.at(-1).headers['X-Agent-Run'], 'run_abcdef'); assert.equal(seen.at(-1).headers['X-Agent-Constraints'], 'no_assign');
  assert.equal(seen.at(-1).headers.Authorization, 'Bearer k');
  await adapter.workflow('planning', 'ideas', 'GET', {});
  assert.deepEqual(Object.keys(seen.at(-1).headers).sort(), ['Accept', 'Authorization', 'Content-Type']);
});

test('a stopped call says cancelled, not timeout, and headers survive the wait for the rate limit', async () => {
  const hang = new SeoOpsMcpClient({ baseUrl: 'http://localhost', apiKey: 'k', fetchImpl: (_u, { signal }) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { name: 'AbortError' })))) });
  const c = new AbortController(); setTimeout(() => c.abort(), 5);
  await assert.rejects(hang.manager('GET', 'workflows/planning/ideas', { signal: c.signal }), (e) => e.kind === 'cancelled');
  await assert.rejects(hang.manager('GET', 'workflows/planning/ideas', { signal: c.signal }), (e) => e.kind === 'cancelled');
  const seen = [];
  const busy = new SeoOpsMcpClient({ baseUrl: 'http://localhost', apiKey: 'k', pause: async () => {}, fetchImpl: async (_u, init) => { seen.push(init.headers['X-Agent-Run']); const first = seen.length === 1; return { status: first ? 429 : 200, headers: new Headers(first ? { 'retry-after': '1' } : {}), json: async () => ({}) }; } });
  await busy.manager('POST', 'workflows/planning/plan-simulate', { body: {}, headers: { 'X-Agent-Run': 'run_abcdef' } });
  assert.deepEqual(seen, ['run_abcdef', 'run_abcdef']);
});

test('the write contracts of Plan Preview are what they were', () => {
  assert.equal(WRITE_CONTRACTS.length, 12);
  for (const c of WRITE_CONTRACTS) {
    assert.deepEqual(Object.keys(c).filter((k) => k !== 'terminal').sort(), ['execution', 'label', 'module', 'operation', 'payload', 'payloadDoc', 'rollback', 'target_type']);
    assert.equal(c.execution, 'not_enabled');
  }
  assert.equal(createSeoOpsAdapter().writeContracts(), WRITE_CONTRACTS);
});

// Answers recorded from the real backend (addons PlanningAgentReadsDatabaseLaneTest, AGENT_RUN_FIXTURE=<this file>).
test('the tools read what the backend really answers, and Prepare problems lead to a screen that exists', async () => {
  const { sites, answers } = require('./fixtures/agent-run-backend.json');
  const { BUSINESS_TOOLS: tools } = require('../src/main/adapters/seo-ops/contracts');
  const { navigationTarget: target } = require('../src/shared/agent-run-contract');
  const ids = sites.map((s) => s.site_id);
  const ask = (id, input) => tools.find((t) => t.id === id).handler(input, { siteIds: ids, run: { scope: { sites } }, call: async (_w, action) => answers[action] });

  const plan = await ask('planning.simulate', { month: '2027-02', articles_per_writer: 30 });
  assert.deepEqual(plan.data.sites.map((s) => s.status), ['ok', 'short', 'unreadable']);
  assert.deepEqual([plan.data.sites[2].planned, plan.data.sites[2].shortage], [null, null]);
  assert.match(plan.summary, /chưa đọc được: lane-d\.test/);
  assert.equal(plan.data.capacity.articles_per_writer, 30);
  assert.deepEqual(plan.list.items.map((x) => x.site_id), ids);

  const audit = await ask('prepare.audit', {});
  assert.deepEqual(audit.data.sites.map((s) => s.state), ['ready', 'unreadable', 'ready']);
  const fixes = audit.data.sites.flatMap((s) => s.issues).map((i) => i.fix && i.fix.open).filter(Boolean);
  assert.ok(fixes.length > 0);
  const shell = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/renderer/views/prepare/v2/PrepareShell.jsx'), 'utf8');
  for (const open of fixes) { assert.equal(target(open).view, 'prepare'); assert.ok(shell.includes(`'${open.module}'`), open.module); }

  const impact = await ask('prepare.impact', { site_id: ids[0], layer: 'master_strategy', change: { kind: 'topic', topic_ids: ['dir_topic01'] } });
  assert.match(impact.summary, /2 mục có thể, 1 mục chưa rõ/);
  assert.equal(impact.data.items[0].certainty, 'possible');
});
