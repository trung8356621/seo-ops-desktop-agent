/** Pure helpers for the report-first Industry overview (unit-tested). */

const LABELS = {
  core: [['audiences', 'Nhóm khách hàng'], ['product_families', 'Dòng sản phẩm'], ['content_territories', 'Lãnh địa nội dung'], ['authority_topics', 'Chủ đề chuyên gia']],
  discovery: [['items', 'Chủ đề khám phá']],
  breakout: [['items', 'Hướng mở rộng']],
  match: [['aliases', 'Alias'], ['ambiguities', 'Ambiguity'], ['taxonomy', 'Nhóm taxonomy']],
};

/** Stat lines for one branch card; missing stats → no lines (never invented zeros). */
export function branchCardLines(type, stats) {
  if (!stats || typeof stats !== 'object') return [];
  return (LABELS[type] || [])
    .filter(([k]) => Number.isFinite(Number(stats[k])))
    .map(([k, label]) => ({ label, value: Number(stats[k]) }));
}

/** Report is the default only for a finished group: 4 branches + confirmed Skill Map, and no live Industry task. */
export function shouldShowReport(summary, { runnerLive = false } = {}) {
  return !!(summary && summary.available
    && summary.completeness && summary.completeness.complete
    && summary.skill_catalog && summary.skill_catalog.semantic_ready
    && !runnerLive);
}
