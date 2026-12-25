'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('../src/renderer/planning/seo-intelligence.mjs');
const label = (id) => ({ 1: 'a.com', 2: 'b.com', 3: 'c.com' }[id] || 'Website ' + id);

function site(id, over = {}) {
  return {
    site_id: id,
    blank: false,
    metrics: { available: true, clicks: 10, impressions: 100 },
    coverage: { status: 'ready', present_days: 300, synced_empty_days: 65, missing_days: 0, expected_days: 365 },
    row_capped_months: [],
    ...over,
  };
}

test('ready: KPIs sum backend metrics, time coverage counts queried-empty days, bars sorted desc with low-traffic sites', async () => {
  const { summarizeSeoIntelligence } = await load();
  const out = summarizeSeoIntelligence({
    all_sites: [site(1, { metrics: { available: true, clicks: 8, impressions: 1549 } }), site(2, { metrics: { available: true, clicks: 34004, impressions: 1386976 } }), site(3, { metrics: { available: true, clicks: 0, impressions: 5 } })],
    data_quality: { query_rows_verified_complete: true, row_limit_per_month: 25000, row_capped_sites: [], row_capped_month_count: 0 },
    monthly: [{ month: '2026-01', clicks: 1, impressions: 2 }],
  }, label);
  assert.equal(out.clicks, 34012);
  assert.equal(out.impressions, 1388530);
  assert.equal(out.readySites, 3);
  assert.equal(out.syncedSites, 3);
  assert.equal(out.eligibleSites, 3);
  assert.equal(out.coverage, 100);
  assert.deepEqual(out.siteBars.map((b) => b.x), ['b.com', 'a.com', 'c.com']);
  assert.equal(out.siteBars[2].y, 0);
  // KPIs still come from query rows: the dashboard must say so.
  assert.match(out.qualityWarning, /Chưa có Website Performance/);
  assert.equal(out.metricSource, 'collected_query_rows');
  assert.equal(out.monthly.length, 1);
});

test('website performance: KPIs use the date-only dataset, query coverage is separate from time coverage', async () => {
  const { summarizeSeoIntelligence, queryBadge, siteTotals } = await load();
  const perf = (clicks, impressions) => ({ complete: true, days_expected: 365, days_complete: 365, clicks, impressions, monthly: {} });
  const sites = [
    site(1, { performance: perf(120, 9000), query_coverage: { status: 'paginated', days_expected: 365, days_paginated: 365, days_failed: 0 } }),
    site(2, { performance: perf(50, 3000), row_capped_months: ['2026-02'], query_coverage: { status: 'legacy_capped', days_expected: 365, days_paginated: 0, days_failed: 0, legacy_capped_months: ['2026-02'] } }),
  ];
  const out = summarizeSeoIntelligence({
    all_sites: sites,
    data_quality: { metric_source: 'website_performance', query_rows_verified_complete: false, row_limit_per_month: 25000, row_capped_sites: [{ site_id: 2, months: ['2026-02'] }], row_capped_month_count: 1 },
    monthly: [],
  }, label);
  // Performance totals win over the (smaller) query-row sums.
  assert.equal(out.clicks, 170);
  assert.equal(out.impressions, 12000);
  assert.equal(out.metricSource, 'website_performance');
  assert.match(out.metricNote, /Website Performance/);
  assert.equal(out.paginatedSites, 1);
  assert.equal(out.coverage, 100);
  assert.match(out.qualityWarning, /Dữ liệu truy vấn nghi thiếu: 1 tháng/);
  assert.doesNotMatch(out.qualityWarning, /Chưa có Website Performance/);
  assert.equal(queryBadge(sites[0]).label, 'Query đã phân trang');
  assert.match(queryBadge(sites[1]).label, /Query nghi thiếu · 1 tháng/);
  assert.equal(siteTotals(site(3)).source, 'collected_query_rows');
  assert.equal(queryBadge(site(3)), null);
});

test('one missing day keeps Website Performance for totals and months; a real gap falls back per website', async () => {
  const { summarizeSeoIntelligence } = await load();
  const perf = (clicks, days) => ({ complete: false, days_expected: 365, days_complete: days, clicks, impressions: clicks * 10, monthly: { '2026-10': { clicks, impressions: clicks * 10 } } });
  // The server reports query rows as soon as one day is missing.
  const data_quality = { metric_source: 'collected_query_rows', query_rows_verified_complete: true };
  const monthly = [{ month: '2026-10', clicks: 20, impressions: 200 }];
  const near = summarizeSeoIntelligence({ all_sites: [site(1, { performance: perf(500, 364) }), site(2, { performance: perf(100, 364) })], data_quality, monthly }, label);
  assert.equal(near.clicks, 600);
  assert.equal(near.metricSource, 'website_performance');
  assert.match(near.metricNote, /Còn thiếu 1 ngày/);
  assert.deepEqual(near.monthly, [{ month: '2026-10', clicks: 600, impressions: 6000 }]);
  assert.equal(near.qualityWarning, null);
  const gap = summarizeSeoIntelligence({ all_sites: [site(1, { performance: perf(500, 364) }), site(2, { performance: perf(100, 200) })], data_quality, monthly }, label);
  assert.equal(gap.clicks, 510);
  assert.equal(gap.metricSource, 'mixed');
  assert.deepEqual(gap.monthly, monthly);
  assert.match(gap.qualityWarning, /1\/2 website/);
});

test('partial + row limit: warning names sites from backend metadata, not a hard-coded domain', async () => {
  const { summarizeSeoIntelligence, siteBadge } = await load();
  const partial = site(3, { coverage: { status: 'partial', present_days: 200, synced_empty_days: 0, missing_days: 165, expected_days: 365 } });
  const out = summarizeSeoIntelligence({
    all_sites: [site(1), partial],
    data_quality: { query_rows_verified_complete: false, row_limit_per_month: 25000, row_capped_sites: [{ site_id: 1, months: ['2026-02', '2026-03'] }], row_capped_month_count: 2 },
  }, label);
  assert.equal(out.syncedSites, 1);
  assert.equal(out.readySites, 1);
  assert.equal(Math.round(out.coverage * 10) / 10, Math.round(((365 + 200) / 730) * 1000) / 10);
  assert.match(out.qualityWarning, /2 tháng chạm giới hạn 25\.000 dòng/);
  assert.match(out.qualityWarning, /a\.com \(2 tháng\)/);
  assert.deepEqual(siteBadge(partial, false), { cls: 'pill-partial', label: 'Thiếu một phần' });
});

test('missing row-limit metadata shows only the generic warning', async () => {
  const { summarizeSeoIntelligence } = await load();
  const out = summarizeSeoIntelligence({ all_sites: [site(1)] }, label);
  assert.match(out.qualityWarning, /chưa được xác nhận/);
});

test('blank: excluded from KPIs and coverage; Blank action only for sites without facts', async () => {
  const { summarizeSeoIntelligence, blankEligible, siteBadge } = await load();
  const blank = site(3, { blank: true, metrics: { available: false }, coverage: { status: 'blank', present_days: 0, missing_days: 365, expected_days: 365 } });
  const fresh = site(2, { metrics: { available: false }, coverage: { status: 'unsynced', present_days: 0, synced_empty_days: 0, missing_days: 365, expected_days: 365 } });
  const out = summarizeSeoIntelligence({ all_sites: [site(1), fresh, blank], data_quality: { query_rows_verified_complete: true } }, label);
  assert.equal(out.blankSites, 1);
  assert.equal(out.eligibleSites, 2);
  assert.equal(out.clicks, 10);
  assert.equal(out.rows[out.rows.length - 1].site_id, 3);
  assert.equal(siteBadge(blank, false).label, 'Blank');
  assert.equal(blankEligible(fresh), true);
  assert.equal(blankEligible(site(1)), false);
  assert.equal(blankEligible(blank), false);
});

test('error + loading: no fake numbers when the backend has nothing', async () => {
  const { summarizeSeoIntelligence, siteBadge, formatNumber } = await load();
  const empty = summarizeSeoIntelligence(undefined, label);
  assert.equal(empty.hasMetrics, false);
  assert.equal(empty.coverage, null);
  assert.equal(empty.qualityWarning, null);
  assert.deepEqual(empty.monthly, []);
  const err = site(1, { metrics: { available: false }, coverage: { status: 'error', present_days: null, missing_days: null } });
  const out = summarizeSeoIntelligence({ all_sites: [err], monthly_error: true }, label);
  assert.equal(out.monthlyFailed, true);
  assert.equal(out.syncedSites, 0);
  assert.deepEqual(siteBadge(err, false), { cls: 'pill-error', label: 'Lỗi đọc dữ liệu' });
  assert.equal(siteBadge(err, true).label, 'Đang đồng bộ');
  assert.equal(formatNumber(1386976), '1.386.976');
});

test('dashboard layout contract', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'planning', 'PlanningApp.jsx'), 'utf8');
  const lib = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'planning', 'seo-intelligence.mjs'), 'utf8');
  assert.match(app, /SEO Intelligence/);
  for (const kpi of ['clicks', 'impressions', 'ready-sites', 'time-coverage']) assert.match(app, new RegExp('data-kpi="' + kpi + '"'));
  assert.match(lib, /Tổng từ dòng truy vấn đã thu thập/);
  assert.match(lib, /Chưa phải tổng hiệu suất GSC chính thức/);
  assert.match(app, /intel\.metricNote/);
  assert.match(app, /data-field="query-coverage"/);
  assert.match(app, /data-chart="gsc-monthly"/);
  assert.match(app, /data-act="chart-clicks"/);
  assert.match(app, /data-act="chart-impressions"/);
  assert.match(app, /chart: 'horizontal_bar'/);
  assert.match(app, /from '\.\.\/output\/Chart'/);
  for (const col of ['Website', 'Clicks', 'Impressions', 'Ngày có dữ liệu', 'Ngày trống đã truy vấn', 'Ngày chưa đồng bộ', 'Trạng thái']) assert.ok(app.includes('<th>' + col + '</th>'), col);
  assert.match(app, /data-panel="sync-details"/);
  assert.match(app, /data-warning="data-quality"/);
  // No period picker for the 12-month dashboard, no per-site sync, no input Blank by default.
  assert.equal(/data-act="gsc-sync-site"|gscSync\(/.test(app), false);
  assert.equal(app.includes('placeholder="Lý do Blank (site mới chưa dữ liệu)"'), false);
  assert.match(app, /blankEligible\(s\)/);
  // Existing planning sections remain.
  for (const kept of ['Việc tiếp theo', 'Tổng năng lực tháng', 'Cài đặt NEW/REWRITE']) assert.ok(app.includes(kept), kept);
  assert.match(app, /data-panel="lifecycle"/);
  // No hard-coded domain or sample metrics.
  for (const src of [app, lib]) {
    assert.equal(/mayhopphat|maybalo|congtybalo|maytuicanvas|xuongmay|baloquatang/i.test(src), false);
    assert.equal(/34004|1386976|1\.386\.976/.test(src), false);
  }
});
