'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../src/renderer/planning/master-dashboard.mjs');
const names = { 1: 'one.com', 2: 'two.com', 3: 'three.net' };
const domainOf = (id) => names[id] || null;

const months = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
const perf = (clicks, over = {}) => ({ days_expected: 365, days_complete: 364, complete: false, clicks: clicks.reduce((a, b) => a + b, 0), impressions: 1000, ctr: 1, position: 10, monthly: Object.fromEntries(clicks.map((c, i) => [months[i], { clicks: c, impressions: 1000 }])), ...over });
const gsc = (sites) => ({ window: { start: '2025-12-24', end: '2026-12-22' }, all_sites: Object.entries(sites).map(([id, performance]) => ({ site_id: Number(id), performance })) });

test('Agent texts lose internal references and site numbers, keep their meaning', async () => {
  const { cleanText, headline } = await load();
  const ref = 'mrs_01abcdefgh';
  assert.equal(cleanText(`Suy giảm theo verified_fact — ${ref} / market_demand/owner_drop_90d: site 1 giảm 49,2%.`, domainOf), 'Suy giảm: one.com giảm 49,2%.');
  assert.equal(cleanText(`Rủi ro loãng (inference — ${ref} / content_gaps/gap_x).`, domainOf), 'Rủi ro loãng.');
  assert.equal(cleanText('one.com (site 1) đủ dữ liệu (complete=true, missing_days=0); xử lý site 1, 2 và 3 trên 4/6 site', domainOf), 'one.com đủ dữ liệu; xử lý one.com, two.com, three.net trên 4/6 website');
  assert.equal(headline('two.com duy trì 537 clicks/40.576 impressions 12 tháng, CTR 1,32%, vị trí trung bình 16,46.'), null, 'metrics only: the table has them');
  assert.equal(headline('one.com: 2.283 clicks/69.567 impressions 12 tháng, CTR 3,28%, vị trí 13,59; website tăng +35,3% clicks trong 90 ngày'), 'one.com tăng +35,3% clicks trong 90 ngày');
});

test('horizon: one goal, main actions, article counts come from the current plan', async () => {
  const { horizon } = await load();
  const h = horizon('Trong tháng 2026-12, thực hiện 300 bài (250 mới, 50 viết lại): ưu tiên site 1; rà soát URL (a; b); tối ưu tiêu đề', domainOf, '310 bài trong kỳ');
  assert.deepEqual(h, { goal: '310 bài trong kỳ', actions: ['Ưu tiên one.com', 'Rà soát URL', 'Tối ưu tiêu đề'] });
  assert.equal(horizon('', domainOf), null);
});

test('trend: full months only, small base is not a trend, unread days are not zero', async () => {
  const { siteTrends } = await load();
  const t = siteTrends(gsc({
    1: perf([0, 0, 0, 0, 0, 300, 300, 300, 100, 100, 100, 5]),
    2: perf([0, 0, 0, 0, 0, 2, 2, 2, 10, 10, 10, 1]),
    3: perf([0, 0, 0, 0, 0, 100, 100, 100, 200, 200, 200, 9]),
    4: perf([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], { days_complete: 200 }),
  }), [1, 2, 3, 4]);
  assert.deepEqual([t.before, t.last], [['2026-06', '2026-07', '2026-08'], ['2026-09', '2026-10', '2026-11']], 'December is not a full month');
  assert.deepEqual(t.rows.map((r) => r.status), ['down', 'small', 'up', 'none']);
  assert.equal(Math.round(t.rows[0].clicks), -67);
  assert.equal(t.known, 3);
  assert.equal(siteTrends(null, [1]).rows[0].status, 'none');
});

const history = [{ revision: 1, change_reason: 'created' }, { revision: 2, change_reason: 'Agent phân tích và đề xuất phân bổ', created_at: '2026-12-23 20:42:12' }];
const board = (over = {}) => ({
  capacity: { month: '2026-12', total: 12, used: 3, remaining: 9, usage_available: true, reserved_for_sessions: 0 },
  session: { period_start: '2026-12', period_end: '2026-12', new_percent: 80, revision: 3, history: [...history, { revision: 3, change_reason: 'Owner điều chỉnh tỷ trọng' }] },
  summary: { target: 10, new: 8, rewrite: 2, capacity_available: 10 },
  assessment: { growing_site_ids: [2], declining_site_ids: [] },
  allocation_rows: [
    { site_id: 1, weight: 60, total: 6, new: 5, rewrite: 1, direction: 'Vai trò A; việc B', reason: '12 tháng: 58 clicks/4.195 impressions; nền nhỏ; weight 30 phản ánh vai trò.' },
    { site_id: 2, weight: 40, total: 4, new: 3, rewrite: 1 },
  ],
  ...over,
});
const work = { totals: { planned: 9, unplaced: 1, writers_used: 1 }, workdays: { count: 3 }, sites: [{ site_id: 1, unplaced: 1 }, { site_id: 2, unplaced: 0 }], mix: { shortage: { rewrite: 1 } }, owner_review: { blocking_open: 0 } };
const plans = [{ plan_ref: 'p', items: Array.from({ length: 10 }, (_, i) => ({ ref: 'k' + i, site_id: i < 6 ? 1 : 2, kind: i % 5 ? 'new' : 'rewrite', state: 'candidate', content_type: i < 7 ? 'article' : 'product' })) }];

test('consistency: live capacity replaces the stored one, an adjusted plan is told apart from the Agent report', async () => {
  const m = await load();
  const b = board();
  const rows = m.allocationRows(b, plans, work);
  assert.deepEqual(rows.map((r) => [r.articles, r.products, r.unplaced]), [[6, 0, 1], [1, 3, 0]]);
  const trends = m.siteTrends(gsc({ 1: perf([0, 0, 0, 0, 0, 300, 300, 300, 100, 100, 100, 5]), 2: perf([0, 0, 0, 0, 0, 50, 50, 50, 90, 90, 90, 5]) }), [1, 2]);
  const ctx = { board: b, rows, trends, plans, workPlan: work, domainOf };
  const checks = Object.fromEntries(m.consistency(ctx).map((c) => [c.key, c.ok]));
  assert.deepEqual(checks, { total: true, plans: true, weights: true, ratio: true, capacity: false, placed: false, agent: false, trend: false });
  assert.deepEqual(m.actionList(ctx).map((a) => a.key), ['unplaced', 'time', 'declining', 'growing-low', 'ideas-missing']);
  assert.equal(m.capacityNow(b).value, 9);
  assert.equal(m.capacityNow(board({ session: { period_start: '2026-12', period_end: '2027-02' } })).live, false, 'several months: only the stored figure covers them');
  const off = board();
  off.allocation_rows[0].weight = 30;
  assert.equal(m.consistency({ ...ctx, board: off, rows: m.allocationRows(off, plans, work) }).find((c) => c.key === 'weights').ok, false);
});

test('articles already handed over count towards the month target, also those of a standalone lot', async () => {
  const m = await load();
  const b = board({ capacity: { month: '2026-12', total: 12, used: 5, remaining: 7, usage_available: true, reserved_for_sessions: 0 } });
  const rest = [{ plan_ref: 'p', items: plans[0].items.slice(0, 8).map((it, i) => (i === 0 ? { ...it, task_id: 5 } : it)) }];
  const w = { ...work, totals: { planned: 7, unplaced: 0, writers_used: 1 }, mix: { assigned: { new: 2, rewrite: 1 }, shortage: {} } };
  assert.deepEqual(m.handedOver(w, rest), { total: 3, outside: 2 }, 'one of the three is an item of the month plan itself');
  assert.deepEqual(m.handedOver(null, null), { total: 0, outside: 0 });
  const ctx = { board: b, rows: m.allocationRows(b, rest, w), trends: m.siteTrends(null, [1, 2]), plans: rest, workPlan: w, domainOf };
  const checks = Object.fromEntries(m.consistency(ctx).map((c) => [c.key, c.ok]));
  assert.deepEqual([checks.plans, checks.capacity, checks.placed], [true, true, true]);
  assert.ok(!m.actionList(ctx).some((a) => a.key === 'capacity'), 'seven places are enough for the seven articles left');
});

test('website detail: the reason for an old share is hidden only when the plan was adjusted', async () => {
  const { siteDetail, adjustments } = await load();
  const row = board().allocation_rows[0];
  assert.deepEqual(siteDetail(row, domainOf, true), { role: ['Vai trò A', 'Việc B'], reason: ['Nền nhỏ'], hidden: 1 });
  assert.equal(siteDetail(row, domainOf, false).reason.length, 2);
  assert.equal(adjustments({ history }).changes.length, 0);
  assert.equal(adjustments(board().session).changes.length, 1);
});

test('part of a month: per employee, only articles without a refusal are ready; the website filter narrows both counts', async () => {
  const { handoffRows, reasonCounts } = await import('../src/renderer/planning/plan-flow.mjs');
  const plan = { writers: [{ id: 7, name: 'An' }, { id: 8, name: 'Bình' }], items: [
    { site_id: 1, ref: 'keyword:1', status: 'planned', staff_id: 7, refusal: null },
    { site_id: 2, ref: 'keyword:2', status: 'planned', staff_id: 7, refusal: 'not_approved' },
    { site_id: 1, ref: 'keyword:3', status: 'planned', staff_id: 8, refusal: null },
    { site_id: 1, ref: 'keyword:4', status: 'planned', staff_id: 8, refusal: null },
    { site_id: 1, ref: 'keyword:5', status: 'held', staff_id: 8, refusal: null },
    { site_id: 1, ref: 'keyword:6', status: 'unplaced', staff_id: null, refusal: null },
  ] };
  assert.deepEqual(handoffRows(plan).map((r) => [r.name, r.ready, r.planned, r.sites]), [['Bình', 2, 2, [1]], ['An', 1, 2, [1, 2]]]);
  assert.deepEqual(handoffRows(plan, 2).map((r) => [r.name, r.ready, r.planned]), [['An', 0, 1]]);
  const dup = { ...plan, exceptions: [{ key: 'dup:1', severity: 'blocking', items: ['1:keyword:3'], decision: null }], items: plan.items.map((i) => (i.ref === 'keyword:3' ? { ...i, exception_keys: ['dup:1'] } : i)) };
  assert.equal(handoffRows(dup).find((r) => r.id === 8).ready, 1, 'waits for the Owner');
  dup.exceptions[0].decision = 'keep_site:1';
  assert.equal(handoffRows(dup).find((r) => r.id === 8).ready, 2);
  assert.deepEqual(handoffRows(null), []);
  assert.deepEqual(reasonCounts([{ message: 'a' }, { message: 'b' }, { message: 'b' }]), [{ message: 'b', count: 2 }, { message: 'a', count: 1 }]);
});

test('part of a month: the confirmed hash travels to the server, never a list the screen made up', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', 'src', p), 'utf8');
  const main = read('main/main.js');
  assert.match(main, /'session-handoff-preview', 'POST'/);
  assert.match(main, /'session-handoff', 'POST', \{ session_ref: ref\(sessionRef\), \.\.\.handoffSelection\(sel\), batch_hash: hash \}/);
  assert.match(read('main/preload.js'), /sessionHandoff: \(sessionRef, selection, hash\)/);
  assert.match(read('renderer/planning/HandoffPanel.jsx'), /transport\.sessionHandoff\(sessionRef, selection, preview\.hash\)/);
  assert.match(read('renderer/planning/MasterPlanTab.jsx'), /board\.phase === 'deploying' && !locked && <HandoffPanel/);
});
