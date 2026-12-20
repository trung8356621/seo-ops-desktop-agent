'use strict';

/**
 * §12 Website Strategy (Định hướng website) — 5 fixed strategic criteria, validation, and downstream contract.
 * Shared between Electron main (Agent prompt/validation) and renderer (overview chart + editor).
 */
const WEBSITE_STRATEGY_CRITERIA = [
  { id: 'core', label: 'Chủ lực', description: 'Sản phẩm, dịch vụ và thế mạnh kinh doanh.', color: '#3b82f6' },
  { id: 'geo', label: 'GEO', description: 'Chuyên môn, giải đáp, khả năng được hệ thống AI tìm thấy và trích dẫn.', color: '#8b5cf6' },
  { id: 'traffic', label: 'Traffic', description: 'Mở rộng lượng truy cập tự nhiên.', color: '#10b981' },
  { id: 'engagement', label: 'Tương tác', description: 'Hướng dẫn, tư vấn, so sánh và nội dung hữu ích.', color: '#f59e0b' },
  { id: 'expansion', label: 'Mở rộng', description: 'Khoảng trống kiến thức, sản phẩm và cơ hội phát triển mới.', color: '#ec4899' },
];

const CRITERION_IDS = WEBSITE_STRATEGY_CRITERIA.map((c) => c.id);

function emptyCriteria() {
  return WEBSITE_STRATEGY_CRITERIA.map((c) => ({ id: c.id, direction: '', weight: '' }));
}

/**
 * Normalize server criteria array into canonical order. Returns null when legacy/unset (never fabricates weights).
 */
function normalizeCriteria(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const byId = new Map();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    if (!CRITERION_IDS.includes(id) || byId.has(id)) continue;
    const direction = String(item.direction || '').trim();
    const w = item.weight;
    const weight = (w === '' || w === null || w === undefined) ? '' : (Number.isInteger(Number(w)) ? Number(w) : '');
    byId.set(id, { id, direction, weight });
  }
  if (byId.size !== CRITERION_IDS.length) return null;
  return CRITERION_IDS.map((id) => byId.get(id));
}

function criteriaWeightSum(criteria) {
  if (!Array.isArray(criteria)) return 0;
  return criteria.reduce((acc, c) => {
    const n = Number(c && c.weight);
    return acc + (c && c.weight !== '' && c.weight !== null && Number.isInteger(n) && n >= 0 ? n : 0);
  }, 0);
}

function isCriteriaComplete(criteria) {
  if (!Array.isArray(criteria) || criteria.length !== CRITERION_IDS.length) return false;
  const seen = new Set();
  let sum = 0;
  for (const c of criteria) {
    if (!c || !CRITERION_IDS.includes(c.id) || seen.has(c.id)) return false;
    seen.add(c.id);
    if (!String(c.direction || '').trim()) return false;
    if (c.weight === '' || c.weight === null || c.weight === undefined) return false;
    const w = Number(c.weight);
    if (!Number.isInteger(w) || w < 0 || w > 100) return false;
    sum += w;
  }
  return seen.size === CRITERION_IDS.length && sum === 100;
}

/**
 * Validate Agent JSON output for the whole Industry group before saving drafts to PostgreSQL.
 */
function validateAgentStrategyOutput(parsed, sites) {
  const got = parsed && Array.isArray(parsed.directions) ? parsed.directions : [];
  const expectedIds = new Set((Array.isArray(sites) ? sites : []).map((s) => Number(s.site_id)));
  if (!expectedIds.size) return { ok: false, error: 'Nhóm Industry không có website hợp lệ.' };

  const seenSites = new Set();
  const items = [];
  for (const raw of got) {
    const siteId = Number(raw && raw.site_id);
    if (!expectedIds.has(siteId) || seenSites.has(siteId)) continue;
    const direction = String((raw && raw.direction) || '').trim().slice(0, 1000);
    if (!direction) {
      return { ok: false, error: `Website #${siteId} thiếu câu định hướng tổng thể.` };
    }
    const rawCriteria = Array.isArray(raw && raw.criteria) ? raw.criteria : [];
    if (rawCriteria.length !== CRITERION_IDS.length) {
      return { ok: false, error: `Website #${siteId} cần đủ ${CRITERION_IDS.length} tiêu chí chiến lược.` };
    }
    const byId = new Map();
    let sum = 0;
    for (const c of rawCriteria) {
      const id = String((c && c.id) || '').trim();
      if (!CRITERION_IDS.includes(id) || byId.has(id)) {
        return { ok: false, error: `Website #${siteId} có ID tiêu chí không hợp lệ hoặc bị trùng (${id || 'empty'}).` };
      }
      const cDir = String((c && c.direction) || '').trim().slice(0, 1000);
      if (!cDir) {
        return { ok: false, error: `Website #${siteId} thiếu câu định hướng cho tiêu chí ${id}.` };
      }
      const w = Number(c && c.weight);
      if (!Number.isInteger(w) || w < 0 || w > 100) {
        return { ok: false, error: `Website #${siteId} có tỷ trọng không hợp lệ ở tiêu chí ${id}.` };
      }
      sum += w;
      byId.set(id, { id, direction: cDir, weight: w });
    }
    if (sum !== 100) {
      return { ok: false, error: `Website #${siteId} có tổng tỷ trọng ${sum}% (bắt buộc đúng 100%).` };
    }
    seenSites.add(siteId);
    // Optional: current-period priorities and the evidence-gap ids the direction directly relies on (backend
    // keeps only gap ids of the snapshot the direction is confirmed on).
    const strings = (v, max, len) => (Array.isArray(v) ? v : []).map((x) => String(x == null ? '' : x).trim().slice(0, len)).filter(Boolean).slice(0, max);
    const periodPriorities = strings(raw && raw.period_priorities, 10, 300);
    const dependsOnGaps = strings(raw && raw.depends_on_gaps, 20, 130).filter((x) => /^[a-z0-9_]{1,40}\/[A-Za-z0-9_.-]{1,80}$/.test(x));
    items.push({
      site_id: siteId,
      direction,
      criteria: CRITERION_IDS.map((id) => byId.get(id)),
      ...(periodPriorities.length ? { period_priorities: periodPriorities } : {}),
      ...(dependsOnGaps.length ? { depends_on_gaps: dependsOnGaps } : {}),
    });
  }

  if (items.length !== expectedIds.size) {
    return { ok: false, error: `Agent phải trả đủ định hướng và 5 tiêu chí cho tất cả ${expectedIds.size} website trong nhóm.` };
  }
  return { ok: true, items };
}

module.exports = {
  WEBSITE_STRATEGY_CRITERIA,
  CRITERION_IDS,
  emptyCriteria,
  normalizeCriteria,
  criteriaWeightSum,
  isCriteriaComplete,
  validateAgentStrategyOutput,
};
