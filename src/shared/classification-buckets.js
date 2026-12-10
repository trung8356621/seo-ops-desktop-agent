'use strict';

/**
 * Keyword classification buckets for the current Keyword Foundation run (Skill Map read model).
 * Four buckets always exist. A count is shown only when the server read model for the CURRENT run carries
 * classification data; otherwise every bucket says "no data" — never a fabricated 0.
 */
const BUCKETS = [
  { key: 'matched', label: 'Matched', hint: 'thuộc Skill Node' },
  { key: 'other', label: 'Other / Khác', hint: '≠ Quarantine · không phải trục Radar' },
  { key: 'outside', label: 'Outside / Ngoài ngành', hint: 'tín hiệu, không tự quarantine' },
  { key: 'unclassified', label: 'Unclassified / Chưa xác định', hint: 'thiếu bằng chứng ≠ chưa evaluate' },
];

const NO_DATA = 'chưa có dữ liệu';

function classificationBucketsModel(metrics) {
  const runRef = metrics && metrics.run_ref ? String(metrics.run_ref) : null;
  const cl = runRef && metrics.classification && typeof metrics.classification === 'object' ? metrics.classification : null;
  const counts = cl && cl.counts && typeof cl.counts === 'object' ? cl.counts : null;
  const available = !!counts;
  const denominator = available && Number.isFinite(Number(cl.denominator)) ? Number(cl.denominator) : null;
  let reason = null;
  if (!metrics) reason = 'metrics_unavailable';
  else if (!runRef) reason = 'no_current_run';
  else if (!counts) reason = 'classification_missing';
  return {
    available,
    reason,
    runRef,
    denominator,
    buckets: BUCKETS.map((b) => {
      if (!available) return { ...b, count: null, display: NO_DATA, percent: null };
      const n = Number(counts[b.key]);
      const count = Number.isFinite(n) ? n : 0; // read model present: a missing bucket is a real zero
      const percent = denominator > 0 ? Math.round((count / denominator) * 1000) / 10 : null;
      return { ...b, count, display: String(count), percent };
    }),
  };
}

module.exports = { BUCKETS, NO_DATA, classificationBucketsModel };
