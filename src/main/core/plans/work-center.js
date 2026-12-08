'use strict';

/**
 * V0.5 WP4/WP5 — Plan Work Center model.
 *
 * One investigation (one validated `native-manager.output.v2` decision) becomes several smaller Plans, one per
 * Module Type. Each module Plan keeps the proven V0.4 Group → Items contract and the Plan V2 engine (approval,
 * apply, Content Plan handoff, Quick Fix), plus: module, processing type, investigation link, dependencies,
 * progress and revisions. Legacy mixed V2 Plans and plan.v1 records stay readable as-is (module "legacy").
 */

const MODULES = {
  keyword: { label: 'Keyword', order: 1 },
  topic: { label: 'Topic', order: 2 },
  article: { label: 'Article', order: 3 },
  quick_fix: { label: 'Quick Fix', order: 4 },
  internal_link: { label: 'Internal Link', order: 5 },
  system: { label: 'System', order: 6 },
  legacy: { label: 'Plan cũ', order: 9 },
};

/** Group action → module. Unknown / capability-gap groups go to System. */
function moduleOfAction(action) {
  const a = String(action || '');
  if (a === 'article.quick_fix') return 'quick_fix';
  if (a === 'keyword.new_article') return 'article'; // content creation is Article work (Content Project)
  if (a.startsWith('keyword.')) return 'keyword';
  if (a.startsWith('topic.')) return 'topic';
  if (a.startsWith('article.')) return 'article';
  if (a.startsWith('internal_link.') || a.startsWith('link_pool.')) return 'internal_link';
  return 'system';
}

/**
 * Processing type (WP5).
 *  - audit_required: business judgement / dependency analysis / substantial content decisions.
 *    Investigate → Audit (impact) → Review → Approve → Execute → Verify.
 *  - direct: an identified issue with an existing remediation path. Inspect → Select → Execute → Monitor.
 *    The explicit Execute click IS the Manager authorization; no separate approval step.
 */
const AUDIT_REQUIRED = new Set([
  'keyword.exclude', 'keyword.assign_topic', 'keyword.assign_group', 'keyword.new_article',
  'topic.exclude', 'topic.merge_into', 'topic.needs_content',
  'article.rewrite', 'article.full_rewrite', 'article.quarantine',
  'content_plan.start',
]);
/** High-impact operations: approval is blocked until authoritative impact data is complete (WP7). */
const HIGH_IMPACT = new Set(['keyword.exclude', 'keyword.assign_topic', 'keyword.assign_group', 'topic.exclude', 'topic.merge_into', 'article.quarantine', 'article.full_rewrite']);

function processingOf(action) {
  if (!action) return 'capability_gap';
  return AUDIT_REQUIRED.has(action) ? 'audit_required' : 'direct';
}

const isHighImpact = (action) => HIGH_IMPACT.has(String(action || ''));

/** Terminal group states for progress. "decision_recorded" on a capability gap is NOT completion (WP5). */
const DONE = new Set(['applied', 'handed_off', 'decision_recorded']);
const CLOSED = new Set(['rejected']);

function groupDone(g, st) {
  if (!st) return false;
  if (!g.action || g.capability_required) return false; // a gap acknowledged by the Manager is not "done"
  if (st.status === 'handed_off' && st.result && st.result.outcome && st.result.outcome.tracking && st.result.outcome.tracking.complete === false) return false;
  return DONE.has(st.status);
}

/** Progress of one module Plan: items in finished groups / items in non-rejected groups. */
function progressOf(rec) {
  let total = 0; let done = 0; let rejected = 0; let failed = 0; let gaps = 0;
  for (const g of (rec.plan && rec.plan.groups) || []) {
    const st = rec.groups && rec.groups[g.id];
    const n = Math.max(1, (g.items || []).length);
    if (!g.action || g.capability_required) gaps++;
    if (st && CLOSED.has(st.status)) { rejected += n; continue; }
    total += n;
    if (st && ['failed', 'partially_applied'].includes(st.status)) failed++;
    if (groupDone(g, st)) done += n;
  }
  const pct = total ? Math.round((done / total) * 100) : (rejected ? 100 : 0);
  return { done, total, rejected, failed, gaps, percent: pct };
}

const PRIORITY_RANK = { high: 3, medium: 2, low: 1 };
/** Plan priority: the highest item/group priority (P1 = high), else high-impact → high, else medium. */
function priorityOf(rec) {
  let best = 0;
  for (const g of (rec.plan && rec.plan.groups) || []) {
    if (g.priority) best = Math.max(best, g.priority <= 1 ? 3 : g.priority === 2 ? 2 : 1);
    for (const it of g.items || []) {
      const p = it.priority;
      if (typeof p === 'number') best = Math.max(best, p <= 1 ? 3 : p === 2 ? 2 : 1);
      else if (PRIORITY_RANK[p]) best = Math.max(best, PRIORITY_RANK[p]);
    }
  }
  if (((rec.plan && rec.plan.groups) || []).some((g) => isHighImpact(g.action))) best = 3; // high-impact work is always reviewed first
  if (!best) best = 2;
  return best === 3 ? 'high' : best === 2 ? 'medium' : 'low';
}

/** Work Center status of a module Plan (business-oriented; groups keep their own detailed states). */
function workStatusOf(rec, depsOpen = 0) {
  const p = progressOf(rec);
  const sts = Object.values(rec.groups || {}).map((g) => g.status);
  if (sts.length && sts.every((s) => s === 'rejected')) return 'rejected';
  if (sts.some((s) => s === 'applying')) return 'executing';
  if (p.failed > 0) return 'attention';
  if (p.total > 0 && p.done >= p.total) return depsOpen > 0 ? 'waiting_dependencies' : 'completed';
  if (sts.some((s) => ['approved', 'handed_off', 'applied', 'partially_applied', 'decision_recorded'].includes(s))) return 'in_progress';
  return rec.module && rec.processing === 'direct' ? 'ready' : 'awaiting_review';
}

/** Splits a validated decision's groups by module (order kept). */
function splitByModule(plan) {
  const out = new Map();
  for (const g of plan.groups || []) {
    const m = moduleOfAction(g.action);
    if (!out.has(m)) out.set(m, []);
    out.get(m).push(g);
  }
  return [...out.entries()].sort((a, b) => MODULES[a[0]].order - MODULES[b[0]].order);
}

/** Short business description of a module Plan (no raw field names). */
function describe(module, groups) {
  const items = groups.reduce((n, g) => n + (g.items || []).length, 0);
  const titles = groups.map((g) => g.title).filter(Boolean).slice(0, 3);
  return `${items} bản ghi trong ${groups.length} nhóm${titles.length ? ': ' + titles.join(' · ') : ''}${groups.length > 3 ? ' …' : ''}`;
}

/**
 * Processing type of a whole module Plan: direct only when every group is direct (otherwise the Plan follows the
 * audit workflow; direct groups inside it still get an Execute button).
 */
function planProcessing(groups) {
  const kinds = new Set(groups.map((g) => processingOf(g.action)));
  if (kinds.has('audit_required')) return 'audit_required';
  if (kinds.size === 1 && kinds.has('capability_gap')) return 'capability_gap';
  return 'direct';
}

module.exports = { MODULES, moduleOfAction, processingOf, planProcessing, isHighImpact, progressOf, priorityOf, workStatusOf, splitByModule, describe, groupDone, AUDIT_REQUIRED, HIGH_IMPACT };
