'use strict';
/**
 * GSC data that fits the ALTERED figures of market-research-49-findings.json (its GSC figures were changed when names
 * were replaced), so these are not the websites' real numbers, and windows, months and most queries are missing.
 * Use it to test the number rules. To judge the report itself, use market-research-source.js.
 */
const total = (clicks, impressions) => ({ clicks, impressions, ctr: Math.round((clicks / impressions) * 10000) / 10000, position: null, days: 364 });
const q28 = (query, prev, now, position) => ({ query, impressions_28d: now, impressions_prev_28d: prev, position });
const q90 = (query, impressions, position, clicks = null) => ({ query, impressions, position, clicks });
const SITES = [
  [1, 58, 3381, []],
  [2, 445, 33962, []],
  [3, 623, 50279, [q28('sản xuất túi vải canvas', 358, 24, 61.3), q28('công ty sản xuất túi vải bố', 299, 2, 67.8), q90('may túi vải không dệt', 137, 15.1, 0)]],
  [4, 758, 47113, [q28('in túi vải không dệt', 1878, 87, 52.9), q90('in túi vải không dệt số lượng ít', 48, 10.1, 0)]],
  [5, 42238, 2343471, [q28('in túi vải không dệt', 3302, 44, 24.2), q28('túi giữ nhiệt lạnh', 2781, 44, 11.5), q28('túi vải đay', 1802, 123, 24.6), q28('sản xuất túi vải đay', 1569, 84, 24.4), q90('công ty may balo', 347, 5.9), q90('xưởng may balo học sinh', 211, 6, 0), q90('túi giữ nhiệt giao hàng', 303, 16.7, 0)]],
  [6, 1902, 57345, [q90('balo quà tặng', 155, 9.9), q90('xưởng may balo quà tặng', 125, 2.2)]],
];
module.exports = SITES.map(([id, clicks, impressions, rows]) => ({ site_id: id, domain: `site${id}.test`,
  gsc: { available: true, performance: { total_12m: total(clicks, impressions), windows: null }, monthly: [], seasonality: null, trend: null, queries: { lists: { top: rows } } } }));
