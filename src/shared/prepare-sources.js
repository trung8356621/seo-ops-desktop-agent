'use strict';

/**
 * Prepare workspace from its separate sources (pure). Electron main and the renderer build the same shape from it.
 *
 * Each source is a store entry { status: 'loading' | 'ready' | 'error', data, message, kind } read on its own:
 *   overview      industry.overview()        clusters and which website belongs to which
 *   summaries     industry.summary(key)      shared knowledge and Website Direction, one per cluster
 *   research      marketResearch.clusters()  Step 1.5 state per cluster
 *   statuses      foundation.status(site)    Strategy and Keyword Foundation, one per website
 * Data already read stays in use while its source reloads or after a failed reload. A source without data is marked
 * `loading` or `failed` on exactly what depends on it, never reported as "nothing there".
 */

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const host = (s) => String(s || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').toLowerCase();

/** null when the source has data; otherwise why it has none. */
const missing = (e) => (e && e.data != null ? null : e && e.status === 'error' ? 'failed' : 'loading');
const errorOf = (e) => (e && e.status === 'error' ? { kind: e.kind || 'error', message: String(e.message || '').slice(0, 300) } : null);
const list = (x) => (Array.isArray(x) ? x : []);

/** The lifecycle fields the renderer's deriveLifecycle() reads, plus the counts the matrix shows. */
function compactStatus(s) {
  if (!s || typeof s !== 'object') return null;
  const ii = s.industry_init || {};
  const si = s.strategy_init || {};
  const cov = s.coverage || {};
  return {
    state: s.state || null,
    gate: s.gate,
    unlocked: s.unlocked,
    run_ref: s.run_ref || null,
    // Apply + Verify outcome (Topic expansion gate) and the backend's own "decision pending" signal (auto-approved
    // proposals are never Owner work: only `decisions_pending` means the Owner has something to decide).
    unlocked_at: s.unlocked_at || null,
    verified_at: s.verified_at || null,
    reasons: Array.isArray(s.reasons) ? s.reasons.map(String).slice(0, 20) : null,
    // Cần Owner quyết định: the backend's aggregate of the Owner queue (same set as review queue_only / Verify);
    // null when the backend does not report it (older SEO-OPS) — never replaced by another counter.
    owner_pending: num(s.owner_pending),
    // Effective / draft versions read like the Master Strategy detail does (strategy.active_version, draft_version).
    strategy: s.strategy ? {
      active_version: num(s.strategy.active_version), draft_version: num(s.strategy.draft_version), active_legacy: !!s.strategy.active_legacy, draft_legacy: !!s.strategy.draft_legacy, draft_has_changes: s.strategy.draft_has_changes ?? null,
      topics_summary: s.strategy.topics_summary ? { total: num(s.strategy.topics_summary.total), paused: num(s.strategy.topics_summary.paused), proposed_pending: num(s.strategy.topics_summary.proposed_pending) } : null,
    } : null,
    industry_init: {
      step0_ready: ii.step0_ready, can_start_strategy: ii.can_start_strategy, ready: ii.ready, catalog_ready: ii.catalog_ready,
      cluster_direction_ready: ii.cluster_direction_ready, industry_context_key: ii.industry_context_key || null,
    },
    strategy_init: {
      state: si.state || null, can_start_keyword_audit: si.can_start_keyword_audit, can_start_orientations: si.can_start_orientations,
      cluster_direction_ready: si.cluster_direction_ready, confirmed_version: num(si.confirmed_version), confirmed_at: si.confirmed_at || null, blocked_reason: si.blocked_reason || null,
      proposed_additions: si.proposed_additions && Array.isArray(si.proposed_additions.new) ? { new: si.proposed_additions.new.length } : null,
      cluster_direction_pending_sites: Array.isArray(si.cluster_direction_pending_sites) ? si.cluster_direction_pending_sites.map((p) => ({ site_id: Number(p.site_id), domain: p.domain || null })) : null,
    },
    coverage: {
      inventory_total: num(cov.inventory_total), evaluated: num(cov.evaluated), pending: num(cov.pending),
      by_state: cov.by_state && typeof cov.by_state === 'object' ? Object.fromEntries(Object.entries(cov.by_state).map(([k, v]) => [k, num(v)])) : null,
    },
    applied: num(cov.by_state && cov.by_state.applied) ?? num(s.apply_report && s.apply_report.applied),
  };
}

function compactSummary(sum) {
  if (!sum || sum.available === false) return { available: false, reason: (sum && sum.reason) || 'summary_unavailable' };
  const cat = sum.skill_catalog || {};
  const branches = {};
  for (const [k, b] of Object.entries(sum.branches || {})) branches[k] = { active: b && b.active_id != null, updated_at: (b && b.updated_at) || null, stale: !!(b && b.stale), expiry_status: (b && b.expiry_status) || null, stats: b && b.stats && typeof b.stats === 'object' ? Object.fromEntries(Object.entries(b.stats).map(([sk, sv]) => [sk, num(sv)])) : null };
  const cd = sum.cluster_direction || null;
  return {
    available: true,
    key: sum.key || null,
    name: sum.name || null,
    completeness: sum.completeness || null,
    branches,
    skill_catalog: { status: cat.status || null, semantic_ready: !!cat.semantic_ready, revision: num(cat.catalog_revision), activated_at: cat.activated_at || null, node_count: num(cat.node_count), topic_count: num(cat.topic_count), idea_count: num(cat.idea_count) },
    cluster_direction: cd ? { ready: cd.ready === true, total: num(cd.total_sites), confirmed: num(cd.confirmed_count) } : null,
    sites: (sum.sites || []).map((x) => ({
      site_id: Number(x.site_id), domain: x.domain || null, is_primary_domain: !!x.is_primary_domain, step0_ready: x.step0_ready,
      direction: x.direction || null, direction_draft: x.direction_draft || null, direction_confirmed_at: x.direction_confirmed_at || null,
      direction_status: x.direction_status || null, criteria_status: x.criteria_status || null,
      criteria: Array.isArray(x.criteria) ? x.criteria.map((c) => ({ id: c.id, direction: c.direction, weight: num(c.weight) })) : null,
      criteria_draft: Array.isArray(x.criteria_draft) ? x.criteria_draft.map((c) => ({ id: c.id, direction: c.direction, weight: num(c.weight) })) : null,
      direction_lifecycle: x.direction_lifecycle ? {
        version: num(x.direction_lifecycle.active && x.direction_lifecycle.active.version),
        review: (x.direction_lifecycle.review && x.direction_lifecycle.review.state) || 'none',
        depends_on_gaps: ((x.direction_lifecycle.active && x.direction_lifecycle.active.depends_on_gaps) || []).length,
      } : null,
    })),
  };
}

function compactResearchCluster(c) {
  return {
    industry_context_key: c.industry_context_key,
    name: c.name || null,
    site_ids: (c.sites || []).map((s) => Number(s.site_id)),
    current_snapshot: c.current_snapshot ? { snapshot_ref: c.current_snapshot.snapshot_ref, version: c.current_snapshot.version ?? null, approved_at: c.current_snapshot.approved_at || null, research_date: c.current_snapshot.research_date || null } : null,
    open_session: c.open_session ? { session_ref: c.open_session.session_ref, status: c.open_session.status, trigger: c.open_session.trigger || null, attempt: c.open_session.attempt ?? null, has_changes: c.open_session.has_changes ?? null, changed_findings: c.open_session.changed_findings ?? null } : null,
    // "No research yet" differs from "the last research was rejected" (its findings stay readable).
    latest_session: c.latest_session ? { session_ref: c.latest_session.session_ref, status: c.latest_session.status, decided_at: c.latest_session.decided_at || null, findings: c.latest_session.findings ?? null } : null,
    next_action: c.next_action || null,
  };
}

/** Clusters by the industry overview; by the research read while the overview has no data (it lists the same clusters). */
function clusterList(overview, research) {
  if (!missing(overview)) return list(overview.data.industries).map((x) => ({ key: x.key, name: x.name || x.key, site_ids: list(x.sites).map((s) => Number(s.site_id)) }));
  if (!missing(research)) return list(research.data.clusters).map((c) => ({ key: c.industry_context_key, name: c.name || c.industry_context_key, site_ids: list(c.sites).map((s) => Number(s.site_id)) }));
  return [];
}

function composeWorkspace({ sites = [], overview = null, summaries = {}, research = null, statuses = {}, now = Date.now() }) {
  const accessible = sites.map((s) => ({ id: Number(s.id), label: s.label || null })).filter((s) => Number.isInteger(s.id));
  const ov = missing(overview) ? null : overview.data;
  const mr = missing(research) ? null : research.data;
  const industries = clusterList(overview, research);
  const summaryOf = new Map(industries.map((ind) => {
    const e = summaries[ind.key];
    const load = missing(e);
    return [ind.key, load ? { available: false, load, error: errorOf(e) } : compactSummary(e.data)];
  }));

  // Cluster membership: industries[].sites; incomplete bindings keep their key but are flagged.
  const binding = new Map();
  for (const ind of industries) for (const id of ind.site_ids) binding.set(id, { key: ind.key, state: 'bound' });
  for (const s of list(ov && ov.bound_unconfirmed_sites)) binding.set(Number(s.site_id), { key: s.industry_context_key || (binding.get(Number(s.site_id)) || {}).key || null, state: 'bound_unconfirmed' });
  for (const s of list(ov && ov.bound_missing_core_sites)) binding.set(Number(s.site_id), { key: s.industry_context_key || null, state: 'bound_missing_core' });
  for (const s of list(ov && ov.unbound_sites)) binding.set(Number(s.site_id), { key: null, state: 'unbound' });
  const domainOf = new Map();
  for (const rows of [ov && ov.step0_ready_sites, ov && ov.unbound_sites, ov && ov.bound_missing_core_sites, ov && ov.bound_unconfirmed_sites, ...list(ov && ov.industries).map((x) => x.sites), ...[...summaryOf.values()].map((x) => x.sites)]) {
    for (const s of list(rows)) if (s && s.domain) domainOf.set(Number(s.site_id), s.domain);
  }

  const rows = accessible.map((s) => {
    const b = binding.get(s.id) || { key: null, state: ov ? 'unbound' : 'unknown' };
    const sum = b.key ? summaryOf.get(b.key) || null : null;
    const st = statuses[s.id];
    const load = missing(st);
    return {
      site_id: s.id,
      domain: domainOf.get(s.id) || host(s.label) || null,
      label: s.label,
      industry_key: b.key,
      binding: b.state,
      // Why the cluster of this website is not known yet (only with binding `unknown`).
      binding_load: b.state === 'unknown' ? missing(overview) : null,
      direction: (sum && sum.sites && sum.sites.find((x) => x.site_id === s.id)) || null,
      direction_load: (sum && sum.load) || null,
      status: load ? null : compactStatus(st.data),
      status_load: load,
      error: load === 'failed' ? errorOf(st) : null,
    };
  });
  const errors = {};
  if (errorOf(overview)) errors.industry = errorOf(overview);
  if (errorOf(research)) errors.research = errorOf(research);
  return {
    generated_at: new Date(now).toISOString(),
    industries: industries.map((ind) => ({ ...ind, summary: summaryOf.get(ind.key) })),
    clusters_load: missing(overview),
    research: mr ? { gate_mode: mr.gate_mode || 'advisory', clusters: list(mr.clusters).map(compactResearchCluster), unbound_site_ids: list(mr.unbound_sites).map((s) => Number(s.site_id)) } : null,
    research_load: missing(research),
    sites: rows,
    errors,
  };
}

module.exports = { composeWorkspace, clusterList, compactStatus, compactSummary, compactResearchCluster };
