/**
 * Pure read-model helpers for the Planning SEO Intelligence dashboard.
 * Every number comes from the backend GSC bundle; nothing here invents metrics.
 */

const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

export function formatNumber(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return nf.format(Number(value));
}

export function fmtDay(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(String(value))) return '—';
  const [y, m, d] = String(value).slice(0, 10).split('-');
  return d + '/' + m + '/' + y;
}

export function shortNum(n) {
  const v = Number(n || 0);
  if (v >= 1000000) return nf.format(Math.round(v / 100000) / 10) + 'M';
  if (v >= 10000) return nf.format(Math.round(v / 1000)) + 'k';
  return nf.format(Math.round(v));
}

const COVERAGE_BADGE = {
  ready: ['pill-ok', 'Đủ 12 tháng'],
  partial: ['pill-partial', 'Thiếu một phần'],
  short: ['pill-partial', 'Ngắn hơn 12 tháng'],
  unsynced: ['pill-partial', 'Chưa đồng bộ'],
  snapshot_only: ['pill-partial', 'Chỉ có snapshot'],
  error: ['pill-error', 'Lỗi đọc dữ liệu'],
};

export function siteBadge(site, running) {
  if (running) return { cls: '', label: 'Đang đồng bộ' };
  if (site.blank) return { cls: '', label: 'Blank' };
  const hit = COVERAGE_BADGE[site.coverage && site.coverage.status];
  return hit ? { cls: hit[0], label: hit[1] } : { cls: '', label: (site.coverage && site.coverage.status_label) || '—' };
}

const QUERY_BADGE = {
  paginated: ['pill-ok', 'Query đã phân trang'],
  partially_paginated: ['', 'Query đang bổ sung'],
  legacy_capped: ['pill-partial', 'Query nghi thiếu'],
  failed_days: ['pill-error', 'Query lỗi một số ngày'],
  legacy_unverified: ['', 'Query chưa xác minh'],
};

/** Query & Page Intelligence state for one site, or null when the backend has no collection metadata. */
export function queryBadge(site) {
  const q = site && site.query_coverage;
  if (!q || site.blank) return null;
  const hit = QUERY_BADGE[q.status];
  if (!hit) return null;
  const capped = (site.row_capped_months || []).length;
  const label = q.status === 'legacy_capped' && capped ? hit[1] + ' · ' + capped + ' tháng' : hit[1];
  const title = 'Ngày đã phân trang ' + (q.days_paginated || 0) + '/' + (q.days_expected || 0)
    + (q.days_failed ? ' · lỗi ' + q.days_failed + ' ngày' : '')
    + (capped ? ' · chạm giới hạn 25.000 dòng: ' + site.row_capped_months.join(', ') : '');
  return { cls: hit[0], label, title };
}

/**
 * Website Performance is usable from 95 % of the days read. One day still missing must not switch a website to the
 * query rows: they leave out anonymous queries and are far lower.
 */
export function performanceUsable(p) {
  return !!p && (p.complete === true || (Number(p.days_expected) > 0 && Number(p.days_complete) / Number(p.days_expected) >= 0.95));
}

/** Website Performance totals when that site's dataset covers the window; otherwise collected query rows. */
function siteTotals(site) {
  const p = site.performance;
  if (performanceUsable(p)) return { clicks: Number(p.clicks || 0), impressions: Number(p.impressions || 0), available: true, source: 'website_performance' };
  if (site.metrics && site.metrics.available) return { clicks: Number(site.metrics.clicks || 0), impressions: Number(site.metrics.impressions || 0), available: true, source: 'collected_query_rows' };
  return { clicks: 0, impressions: 0, available: false, source: null };
}

export { siteTotals };

/** Blank is only offered for a website that has no GSC facts yet (new site), never for a ready one. */
export function blankEligible(site) {
  if (!site || site.blank || !site.coverage) return false;
  return site.coverage.present_days === 0 && ['unsynced', 'snapshot_only', 'short', 'partial'].includes(site.coverage.status);
}

/**
 * @param {object} gsc  overview.gsc from the backend (statusForSites)
 * @param {(siteId: number) => string} labelOf  domain label for a site id
 */
export function summarizeSeoIntelligence(gsc, labelOf) {
  const bundle = gsc || {};
  const sites = bundle.all_sites || bundle.sites || [];
  const label = labelOf || ((id) => 'Website ' + id);
  const dataQuality = bundle.data_quality || null;
  const rowLimit = (dataQuality && dataQuality.row_limit_per_month) || 25000;
  const eligible = sites.filter((s) => !s.blank);
  const withMetrics = eligible.filter((s) => siteTotals(s).available);
  const clicksOf = (s) => siteTotals(s).clicks;
  const perf = withMetrics.filter((s) => siteTotals(s).source === 'website_performance').map((s) => s.performance);
  const perfSites = perf.length;
  // The label follows the numbers on screen, website by website.
  const metricSource = perfSites === 0 ? 'collected_query_rows' : perfSites === withMetrics.length ? 'website_performance' : 'mixed';
  const gapDays = Math.max(0, ...perf.map((p) => Number(p.days_expected || 0) - Number(p.days_complete ?? p.days_expected ?? 0)));
  const perfMonths = metricSource === 'website_performance' && perf.every((p) => p.monthly) ? [...new Set(perf.flatMap((p) => Object.keys(p.monthly)))].sort() : [];
  const sumMonth = (m, k) => perf.reduce((a, p) => a + Number((p.monthly[m] || {})[k] || 0), 0);
  const perfMonthly = perfMonths.map((month) => ({ month, clicks: sumMonth(month, 'clicks'), impressions: sumMonth(month, 'impressions') }));
  const hasCollection = eligible.some((s) => s.query_coverage);
  const paginatedSites = eligible.filter((s) => s.query_coverage && s.query_coverage.status === 'paginated').length;
  const failedQuerySites = eligible.filter((s) => s.query_coverage && s.query_coverage.status === 'failed_days');
  const covered = eligible.reduce((a, s) => a + Number((s.coverage && s.coverage.present_days) || 0) + Number((s.coverage && s.coverage.synced_empty_days) || 0), 0);
  const expected = eligible.reduce((a, s) => a + Number((s.coverage && s.coverage.expected_days) || 0), 0);

  const warnings = [];
  if (withMetrics.length > 0 && !dataQuality) {
    warnings.push('Clicks và Impressions được tổng hợp từ dòng truy vấn đã thu thập. Độ đầy đủ của nguồn truy vấn chưa được xác nhận.');
  } else if (withMetrics.length > 0) {
    if (metricSource !== 'website_performance') {
      warnings.push(metricSource === 'mixed'
        ? 'Website Performance mới đủ 12 tháng cho ' + perfSites + '/' + eligible.length + ' website. Các website còn lại tạm tính từ dòng truy vấn đã thu thập.'
        : 'Chưa có Website Performance (tổng hiệu suất theo ngày). KPI và biểu đồ tạm tính từ dòng truy vấn đã thu thập, thấp hơn tổng GSC.');
    }
    if (dataQuality.query_rows_verified_complete === false) {
      const parts = (dataQuality.row_capped_sites || []).map((row) => label(row.site_id) + ' (' + (row.months || []).length + ' tháng)');
      warnings.push('Dữ liệu truy vấn nghi thiếu: ' + (dataQuality.row_capped_month_count || 0) + ' tháng chạm giới hạn ' + formatNumber(rowLimit)
        + ' dòng/tháng của lần thu thập cũ' + (parts.length ? ' — ' + parts.join(', ') : '') + '. Cần backfill phân trang.');
    }
    if (failedQuerySites.length > 0) {
      warnings.push('Thu thập truy vấn lỗi ở một số ngày: ' + failedQuerySites.map((s) => label(s.site_id)).join(', ') + '. Thử lại sẽ đọc tiếp từ checkpoint.');
    }
  }
  const qualityWarning = warnings.length ? warnings.join(' ') : null;

  return {
    rowLimit,
    metricSource,
    perfSites,
    hasCollection,
    paginatedSites,
    metricNote: metricSource === 'website_performance'
      ? 'Website Performance GSC, gồm truy vấn ẩn danh' + (gapDays > 0 ? '. Còn thiếu ' + gapDays + ' ngày' : '')
      : (metricSource === 'mixed' ? 'Kết hợp Website Performance và dòng truy vấn' : 'Tổng từ dòng truy vấn đã thu thập'),
    impressionsNote: metricSource === 'website_performance'
      ? 'Tổng hiệu suất theo ngày, 12 tháng'
      : 'Chưa phải tổng hiệu suất GSC chính thức',
    eligibleSites: eligible.length,
    blankSites: sites.length - eligible.length,
    readySites: eligible.filter((s) => s.coverage && s.coverage.status === 'ready').length,
    syncedSites: eligible.filter((s) => s.coverage && s.coverage.missing_days === 0 && s.coverage.status !== 'error').length,
    hasMetrics: withMetrics.length > 0,
    clicks: withMetrics.reduce((a, s) => a + clicksOf(s), 0),
    impressions: withMetrics.reduce((a, s) => a + siteTotals(s).impressions, 0),
    // Time coverage only: days with facts plus days queried without rows. Not keyword/page completeness.
    coverage: expected > 0 ? (covered / expected) * 100 : null,
    siteBars: eligible.map((s) => ({ x: label(s.site_id), y: clicksOf(s) })).sort((a, b) => b.y - a.y),
    rows: [...sites].sort((a, b) => (Number(!!a.blank) - Number(!!b.blank)) || (clicksOf(b) - clicksOf(a))),
    monthly: perfMonthly.length ? perfMonthly : Array.isArray(bundle.monthly) ? bundle.monthly : [],
    monthlyFailed: !perfMonthly.length && bundle.monthly_error === true,
    qualityWarning,
  };
}
