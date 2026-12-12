'use strict';

/**
 * Keyword buckets for the current Keyword Foundation run (shown below the Skill Map; never Radar axes).
 *
 * K19: Other = evaluated Keywords that belong to no Website Topic. The server decides it from the Keyword–Topic
 * relation (`metrics.topic_scope`), never from Skill Node, zone or Strategy. Outside is no longer a group of its own.
 * Skill Mapping (`metrics.classification`) is shown separately: matched vs not matched (historical other / outside /
 * unclassified Skill buckets are read as "not matched", never as Other).
 * A count is shown only when the server read model for the CURRENT run carries the data; otherwise "no data" —
 * never a fabricated 0.
 */
const BUCKETS = [
  { key: 'in_topic', source: 'topic', label: 'Thuộc Website Topic', hint: 'quan hệ Keyword–Topic' },
  { key: 'other', source: 'topic', label: 'Other / Khác', hint: 'chưa thuộc Website Topic nào · ≠ Quarantine' },
  { key: 'skill_matched', source: 'skill', label: 'Skill Node: Matched', hint: 'Skill Mapping' },
  { key: 'skill_unmatched', source: 'skill', label: 'Skill Node: chưa khớp', hint: 'Skill Mapping, không phải Other' },
];

const NO_DATA = 'chưa có dữ liệu';

function countsOf(block) {
  return block && typeof block === 'object' && block.counts && typeof block.counts === 'object' ? block.counts : null;
}

function classificationBucketsModel(metrics) {
  const runRef = metrics && metrics.run_ref ? String(metrics.run_ref) : null;
  const topic = runRef ? countsOf(metrics.topic_scope) : null;
  const skill = runRef ? countsOf(metrics.classification) : null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0); // read model present: a missing bucket is a real zero
  const values = {
    in_topic: topic ? num(topic.in_topic) : null,
    other: topic ? num(topic.other) : null,
    skill_matched: skill ? num(skill.matched) : null,
    skill_unmatched: skill ? num(skill.other) + num(skill.outside) + num(skill.unclassified) : null,
  };
  const denominators = {
    topic: topic && Number.isFinite(Number(metrics.topic_scope.denominator)) ? Number(metrics.topic_scope.denominator) : null,
    skill: skill && Number.isFinite(Number(metrics.classification.denominator)) ? Number(metrics.classification.denominator) : null,
  };
  const available = !!(topic || skill);
  let reason = null;
  if (!metrics) reason = 'metrics_unavailable';
  else if (!runRef) reason = 'no_current_run';
  else if (!available) reason = 'classification_missing';
  return {
    available,
    reason,
    runRef,
    denominator: denominators.topic,
    denominators,
    buckets: BUCKETS.map((b) => {
      const count = values[b.key];
      if (count === null) return { ...b, count: null, display: NO_DATA, percent: null };
      const d = denominators[b.source];
      const percent = d > 0 ? Math.round((count / d) * 1000) / 10 : null;
      return { ...b, count, display: String(count), percent };
    }),
  };
}

module.exports = { BUCKETS, NO_DATA, classificationBucketsModel };
