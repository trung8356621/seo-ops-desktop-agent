'use strict';

/**
 * kf-survey.v6 — Semantic-assisted Group Audit (Architect-approved contract, 2026-12-13). Pure, no I/O, no Provider.
 *
 * The Agent judges a Candidate Group once and confirms every member by id; members that differ are declared as
 * exceptions. The Group Expander turns that output deterministically into one V5.2-shaped record per Keyword BEFORE
 * the existing normalize / validate / correction / checkpoint / sync path, which stays unchanged. Nothing is applied
 * to a member that the output does not name.
 */

const SURVEY_PROMPT_V6 = 'kf-survey.v6';
const CONTEXT_PACK_V6 = 'keyword-audit.v6';
const CANDIDATE_GROUP_POLICY = 'kf.grouping.candidate.v2';
const EXCEPTION_REASONS = ['different_node', 'different_catalog_topic', 'different_tags', 'not_in_scope', 'quarantine', 'doubt'];

/** Fields of a group line that describe the shared decision (everything else is envelope or ignored). */
const GROUP_FIELDS = ['decision', 'reason', 'relevance', 'classification', 'industry_zone', 'skill_node_id', 'catalog_topic_id', 'secondary_node_ids', 'tag_ids', 'topic_ref', 'evidence_status', 'confidence', 'quality_tags', 'doubt', 'doubt_reason', 'strategy_fit'];
/** Mapping fields an exception does NOT inherit, by reason: the exception must state its own values. */
const NOT_INHERITED = {
  different_node: ['classification', 'industry_zone', 'skill_node_id', 'catalog_topic_id', 'secondary_node_ids'],
  different_catalog_topic: ['catalog_topic_id'],
  different_tags: ['tag_ids'],
  not_in_scope: GROUP_FIELDS,
  quarantine: GROUP_FIELDS,
  doubt: GROUP_FIELDS,
};

const GROUP_REF = /^cg:\d{1,6}$/;
const KEYWORD_REF = /^keyword:[1-9]\d*$/;

/**
 * Candidate Groups of THIS request: groups with ≥ 2 members among the pending refs (a group left with one pending
 * member — after a correction or resume — is answered as a single Keyword). Deterministic for a given input.
 * @param {string[]} pendingIds
 * @param {object[]|null} groups Candidate Groups of the run (policy v2)
 * @returns {Map<string, {ref: string, intent: string, kind: string, members: string[], candidates: object}>}
 */
function groupsForRequest(pendingIds, groups) {
  const pending = new Set((pendingIds || []).map(String));
  const out = new Map();
  for (const g of Array.isArray(groups) ? groups : []) {
    if (!g || !GROUP_REF.test(String(g.ref || ''))) continue;
    const members = (Array.isArray(g.members) ? g.members : []).map(String).filter((r) => pending.has(r));
    if (members.length >= 2) out.set(String(g.ref), { ref: String(g.ref), intent: g.intent || 'general', kind: g.kind || null, members, candidates: g.candidates || null });
  }
  return out;
}

/** Batch-file `groups` block: refs, intent and candidate hints (ids + scores); never other Keywords' data. */
function groupBlock(requestGroups) {
  return [...requestGroups.values()].map((g) => ({
    group_ref: g.ref,
    intent: g.intent,
    size: g.members.length,
    members: g.members,
    candidates: compactCandidates(g.candidates),
  }));
}

function compactCandidates(c) {
  if (!c || typeof c !== 'object') return null;
  const pick = (list, keys, n) => (Array.isArray(list) ? list : []).slice(0, n).map((x) => Object.fromEntries(keys.filter((k) => x && x[k] != null).map((k) => [k, x[k]])));
  return {
    skill_nodes: pick(c.nodes, ['id', 'score', 'support'], 3),
    catalog_topics: pick(c.catalog_topics, ['id', 'node_id', 'score', 'support'], 4),
    canonical_tags: pick(c.tags, ['id', 'score', 'lexical'], 5),
    website_topics: pick(c.website_topics, ['ref'], 3),
  };
}

/**
 * Group Expander. Checks missing, duplicate, foreign ids and exception conflicts, then expands.
 * @param {object[]} rawItems every record recovered from the answer (group, exception and keyword lines)
 * @param {{requestGroups: Map, targetIds: string[], currentTopicByRef?: Map<string, string|null>}} opts
 * @returns {{items: object[], invalid: Map<string, string>, stats: object}}
 *   items: one raw V5.2 record per expanded ref (plus pass-through keyword lines); invalid: ref → reason for refs the
 *   expander rejected (they go to the existing correction path); stats: counted, never silent.
 */
function expandGroupRecords(rawItems, { requestGroups, targetIds, currentTopicByRef = new Map() }) {
  const targets = new Set((targetIds || []).map(String));
  const memberOf = new Map();
  for (const g of requestGroups.values()) for (const r of g.members) memberOf.set(r, g.ref);
  const stats = { group_lines: 0, exception_lines: 0, keyword_lines: 0, expanded_group: 0, expanded_exception: 0, unknown_group: 0, foreign_ref: 0, group_member_missing: 0, topic_not_propagated: 0, conflicts: 0 };
  const invalid = new Map();
  const reject = (ref, reason) => { if (targets.has(ref) && !invalid.has(ref)) invalid.set(ref, reason); };

  const groupLines = new Map();
  const exceptions = new Map();
  const keywordLines = [];
  for (const raw of Array.isArray(rawItems) ? rawItems : []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const type = String(raw.type || '').toLowerCase();
    if (type === 'group') {
      stats.group_lines += 1;
      const ref = String(raw.group_ref || '');
      if (!requestGroups.has(ref)) { stats.unknown_group += 1; continue; }
      if (!groupLines.has(ref)) groupLines.set(ref, []);
      groupLines.get(ref).push(raw);
    } else if (type === 'exception') {
      stats.exception_lines += 1;
      const ref = String(raw.ref || '');
      if (!exceptions.has(ref)) exceptions.set(ref, []);
      exceptions.get(ref).push(raw);
    } else if (raw.ref != null) {
      stats.keyword_lines += 1;
      keywordLines.push(raw);
    }
  }

  const items = [];
  const covered = new Map(); // ref → 'group' | 'exception'
  for (const [gref, lines] of groupLines) {
    const g = requestGroups.get(gref);
    // Identical repeats count once; different group lines for one group are never arbitrated.
    if (new Set(lines.map((l) => JSON.stringify(l))).size !== 1) { stats.conflicts += 1; g.members.forEach((r) => reject(r, 'group_conflicting_duplicate')); continue; }
    const line = lines[0];
    if (!Array.isArray(line.confirmed)) { g.members.forEach((r) => reject(r, 'group_confirmed_missing')); continue; }
    const confirmed = line.confirmed.map(String);
    const members = new Set(g.members);
    const foreign = confirmed.filter((r) => !members.has(r));
    if (foreign.length) { stats.foreign_ref += foreign.length; g.members.forEach((r) => reject(r, 'group_foreign_ref')); continue; }
    if (new Set(confirmed).size !== confirmed.length) { g.members.forEach((r) => reject(r, 'group_duplicate_ref')); continue; }
    const shared = Object.fromEntries(GROUP_FIELDS.filter((f) => line[f] !== undefined).map((f) => [f, line[f]]));
    for (const ref of confirmed) {
      const record = { ...shared, ref, group_ref: gref, mapping_source: 'group' };
      if (record.topic_ref != null && currentTopicByRef.get(ref)) { delete record.topic_ref; stats.topic_not_propagated += 1; }
      items.push(record);
      covered.set(ref, 'group');
      stats.expanded_group += 1;
    }
    for (const ref of g.members) {
      if (!confirmed.includes(ref) && !exceptions.has(ref)) { stats.group_member_missing += 1; reject(ref, 'group_member_missing'); }
    }
  }

  for (const [ref, lines] of exceptions) {
    const gref = memberOf.get(ref);
    const declared = String(lines[0].group_ref || '');
    if (!gref || declared !== gref) { stats.foreign_ref += 1; reject(ref, 'exception_foreign_ref'); continue; }
    if (new Set(lines.map((l) => JSON.stringify(l))).size !== 1) { stats.conflicts += 1; reject(ref, 'conflicting_duplicate'); continue; }
    if (covered.get(ref) === 'group') {
      // Confirmed AND declared different: never arbitrated. Drop the expanded group record for this ref.
      stats.conflicts += 1;
      const i = items.findIndex((x) => x.ref === ref && x.mapping_source === 'group');
      if (i >= 0) items.splice(i, 1);
      covered.delete(ref);
      stats.expanded_group -= 1;
      reject(ref, 'exception_conflict');
      continue;
    }
    const line = lines[0];
    const reason = String(line.reason_code || '');
    if (!EXCEPTION_REASONS.includes(reason)) { reject(ref, 'invalid_exception_reason'); continue; }
    const groupLine = (groupLines.get(gref) || [])[0];
    const usableGroup = groupLine && !invalid.has(ref) && (groupLines.get(gref) || []).length === 1 ? groupLine : null;
    const inherited = usableGroup
      ? Object.fromEntries(GROUP_FIELDS.filter((f) => usableGroup[f] !== undefined && !NOT_INHERITED[reason].includes(f)).map((f) => [f, usableGroup[f]]))
      : {};
    if (inherited.topic_ref != null && currentTopicByRef.get(ref)) { delete inherited.topic_ref; stats.topic_not_propagated += 1; }
    const own = Object.fromEntries(GROUP_FIELDS.filter((f) => line[f] !== undefined).map((f) => [f, line[f]]));
    if (reason === 'quarantine' && own.decision == null) own.decision = 'quarantine';
    if (reason === 'doubt' && own.doubt == null) own.doubt = true;
    items.push({ ...inherited, ...own, ref, group_ref: gref, mapping_source: 'exception', exception_reason: reason });
    covered.set(ref, 'exception');
    stats.expanded_exception += 1;
  }

  for (const raw of keywordLines) {
    const ref = String(raw.ref);
    if (covered.has(ref)) { stats.conflicts += 1; reject(ref, 'group_record_conflict'); continue; }
    const { type, ...rest } = raw; // eslint-disable-line no-unused-vars
    items.push(memberOf.has(ref) ? { ...rest, group_ref: memberOf.get(ref), mapping_source: 'single' } : { ...rest, mapping_source: 'single' });
  }
  // A ref rejected by the expander must not slip through on another line of the same answer.
  return { items: items.filter((x) => !invalid.has(String(x.ref))), invalid, stats };
}

/** Catalog Topic id → Skill Node id of the pinned catalog. */
function catalogTopicNodeMap(catalogNodes) {
  const map = new Map();
  for (const n of Array.isArray(catalogNodes) ? catalogNodes : []) {
    for (const t of Array.isArray(n && n.topics) ? n.topics : []) if (t && t.id != null && n.id != null) map.set(String(t.id), String(n.id));
  }
  return map;
}

/** @returns {string|null} invalid reason: a non-null catalog_topic_id must belong to the record's own matched Skill Node. */
function validateCatalogTopic(item, topicNode) {
  const m = (item && item.skill_mapping) || {};
  if (m.catalog_topic_id == null) return null;
  if (m.classification !== 'matched' || !m.skill_node_id) return 'catalog_topic_without_node';
  if (!topicNode || topicNode.get(String(m.catalog_topic_id)) !== String(m.skill_node_id)) return 'catalog_topic_not_in_node';
  return null;
}

module.exports = {
  SURVEY_PROMPT_V6,
  CONTEXT_PACK_V6,
  CANDIDATE_GROUP_POLICY,
  EXCEPTION_REASONS,
  GROUP_FIELDS,
  NOT_INHERITED,
  groupsForRequest,
  groupBlock,
  compactCandidates,
  expandGroupRecords,
  catalogTopicNodeMap,
  validateCatalogTopic,
};
