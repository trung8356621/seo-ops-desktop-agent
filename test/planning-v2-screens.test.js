'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../src/renderer/planning/v2/planModel.mjs');
const sites = [{ id: 1, domain: 'one.com' }, { id: 2, domain: 'two.com' }];
const item = (id, site, over = {}) => ({ ref: 'keyword:' + id, site_id: site, kind: 'new', content_type: 'article', state: 'candidate', original: { phrase: 'balo ' + id }, ...over });
const idea = (over = {}) => ({ state: 'idea', proposal: { title: 'Bài đã có Idea', primary_keyword: 'may balo' }, ...over });
const plans = [{ plan_ref: 'cp_1', items: [
  item(1, 1), item(2, 1, idea()), item(3, 1, idea({ approved_at: 'x' })), item(4, 2, idea({ approved_at: 'x' })),
  item(5, 2, { ...idea(), state: 'transferred', task_id: 9, handed_to: { staff_id: 7, staff_name: 'An', project_id: 3 } }), item(6, 2, { state: 'excluded' }), item(7, 2, idea({ approved_at: 'x' })),
] }];
const row = (id, site, over = {}) => ({ key: site + ':keyword:' + id, ref: 'keyword:' + id, site_id: site, status: 'planned', staff_id: 7, refusal: null, exception_keys: [], ...over });
const work = { month: '2027-01', writers: [{ id: 7, name: 'An' }], items: [row(1, 1, { refusal: 'not_approved' }), row(2, 1, { refusal: 'not_approved' }), row(3, 1), row(4, 2, { exception_keys: ['dup:a'] }), row(7, 2, { refusal: 'keyword_open_task' })],
  exceptions: [{ key: 'dup:a', severity: 'blocking', items: ['2:keyword:4'], decision: null, decision_required: true }] };
const board = (over = {}) => ({ today: '2026-12-31', months_ahead: 3, site_count: 2, phase: 'deploying', prepare: { ready: true }, session: { session_ref: 'ps_1', period_start: '2027-01', period_end: '2027-01' }, summary: { target: 10, scope_sites: 2 }, progress: { assigned: 3 }, open_sessions: [{ session_ref: 'ps_1', phase: 'deploying', period_start: '2027-01', period_end: '2027-01' }], ...over });

test('the four stages add up to the plan, per website too, and equal what the list shows', async () => {
  const m = await load();
  const all = m.stageCounts(m.itemsOf(plans));
  assert.deepEqual(all, { missing: 1, review: 1, approved: 3, handed: 1, total: 6, out: 1 });
  assert.equal(m.STAGES.reduce((a, s) => a + all[s.id], 0), all.total);
  const bySite = m.siteRows(plans, sites);
  assert.equal(bySite.reduce((a, r) => a + r.total, 0), all.total);
  const rows = m.articleRows(plans, work);
  assert.equal(m.filterArticles(rows, m.NO_FILTER).length, all.total, 'excluded articles only show when asked for');
  for (const s of m.STAGES) assert.equal(m.filterArticles(rows, { ...m.NO_FILTER, stage: s.id }).length, all[s.id], s.id);
  assert.equal(m.filterArticles(rows, { ...m.NO_FILTER, stage: 'excluded' }).length, 1);
  assert.equal(m.filterArticles(rows, { ...m.NO_FILTER, q: 'BALO 1' }).length, 1);
});

test('an article says who does it and why it cannot be handed over', async () => {
  const m = await load();
  const by = Object.fromEntries(m.articleRows(plans, work).map((r) => [r.ref, r]));
  assert.equal(by['keyword:4'].hold, 'decision');
  assert.equal(by['keyword:7'].hold, 'keyword_open_task');
  assert.equal(by['keyword:3'].hold, '');
  assert.equal(by['keyword:2'].hold, '', 'an Idea still to approve is a stage, not an obstacle');
  assert.deepEqual([by['keyword:5'].staffName, by['keyword:5'].hold], ['An', '']);
});

test('next step: duplicates, then Ideas, then the hand-over; a plan to approve comes first', async () => {
  const m = await load();
  assert.deepEqual(m.todoList({ board: board(), plans, workPlan: work }).map((t) => t.key), ['decide', 'review', 'handoff', 'missing', 'held']);
  const h = m.handoffState(work);
  assert.deepEqual([h.ready, h.planned, h.staff], [1, 5, 1]);
  assert.deepEqual(m.todoList({ board: board({ phase: 'review' }), plans, workPlan: work }).map((t) => t.key), ['approve', 'decide', 'review', 'missing', 'held'], 'nothing is handed over before the approval');
  assert.deepEqual(m.todoList({ board: board({ phase: 'cancelled' }), plans, workPlan: null }), []);
  assert.deepEqual(m.todoList({ board: board(), plans: null, workPlan: null }), [], 'not read yet is not "nothing to do"');
});

test('the target and the list are told apart instead of contradicting each other', async () => {
  const { targetNotes } = await load();
  assert.deepEqual(targetNotes(board(), plans), ['Mục tiêu 10 bài, danh sách hiện có 8 bài, còn thiếu 2.', '2 bài giao từ kế hoạch lẻ cũng tính vào mục tiêu.', '1 bài đã loại khỏi kế hoạch.']);
  assert.deepEqual(targetNotes(board({ summary: { target: 6 }, progress: { assigned: 1 } }), [{ plan_ref: 'cp_1', items: plans[0].items.filter((i) => i.state !== 'excluded') }]), []);
});

test('closed plans are read only; a new plan starts at the first free month; comparing reads older to newer', async () => {
  const m = await load();
  for (const p of ['completed', 'cancelled', 'superseded']) assert.ok(m.readOnlyWhy(board({ phase: p })), p);
  assert.equal(m.readOnlyWhy(board()), '');
  assert.ok(m.readOnlyWhy(board({ session: { eligibility: { eligible: false } } })));
  assert.deepEqual(m.startMonths(board()), ['2026-12', '2027-01', '2027-02', '2027-03']);
  assert.equal(m.defaultMonth(board()), '2027-02', 'the 31st is too late to plan the same month');
  assert.equal(m.defaultMonth(board({ today: '2026-12-05' })), '2026-12');
  assert.equal(m.defaultMonth(board({ today: '2027-01-05' })), '2027-02');
  assert.deepEqual(m.monthsOf({ period_start: '2026-11', period_end: '2027-01' }), ['2026-11', '2026-12', '2027-01']);
  const list = [{ session_ref: 'b', period_start: '2027-01', created_at: '2' }, { session_ref: 'a', period_start: '2026-12', created_at: '1' }];
  assert.deepEqual(m.olderFirst(list, ['b', 'a']).map((r) => r.session_ref), ['a', 'b']);
});

test('Agent text keeps its paragraphs and lists when references are cleaned out', async () => {
  const { agentNote, rowNote } = await load();
  assert.equal(agentNote('**Trọng tâm** là quà tặng.\n\n- site 1 dẫn dắt.\n- Tỷ trọng site 2 là 20%.', () => 'one.com', true), '**Trọng tâm** là quà tặng.\n\n- one.com dẫn dắt.');
  assert.equal(rowNote({ title: 'Balo quà tặng giá sỉ', proposal: { primary_keyword: 'balo quà tặng' }, original: { phrase: 'balo quà tặng' }, kind: 'new', cluster: 'giá balo' }), 'giá balo');
});

test('the Agent step runs once: not twice at a time, not again by itself after it ended', async () => {
  const { createAnalysisRuns } = await import('../src/renderer/planning/v2/runs.mjs');
  const runs = createAnalysisRuns();
  let n = 0; let end;
  const first = runs.run('ps_1', () => { n += 1; return new Promise((r) => { end = r; }); });
  assert.equal(runs.get('ps_1').running, true);
  assert.equal(await runs.run('ps_1', () => { n += 1; }), null);
  end({ ok: 1 });
  assert.deepEqual(await first, { ok: 1 });
  assert.equal(n, 1);
  assert.deepEqual(runs.get('ps_1'), { running: false, error: '' }, 'kept, so nothing starts it again by itself');
  assert.equal(await runs.run('ps_1', () => Promise.reject(new Error('hết quota'))), null);
  assert.equal(runs.get('ps_1').error, 'hết quota');
  runs.clear('ps_1');
  assert.equal(runs.get('ps_1'), null);
});
