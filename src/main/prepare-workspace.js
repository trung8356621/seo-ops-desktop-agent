'use strict';

/**
 * Prepare Owner workspace (read only).
 *
 * One aggregated view over every website the connection can access, grouped by industry cluster and independent of
 * the global website selector. It only composes reads the Desktop already makes elsewhere:
 *   - industry.overview()      → clusters (industries) with their websites, plus unbound / incomplete bindings
 *   - industry.summary(key)    → shared Industry Context state and per-site Direction / criteria
 *   - marketResearch.clusters() → Step 1.5 state per cluster (snapshot, open session, gate)
 *   - foundation.status(site)  → per-site Strategy / Keyword Foundation lifecycle (same source as the lifecycle gate)
 * Nothing is written and nothing is cached beyond the adapters' own caches. Every read fails on its own: a failed
 * cell is reported as unavailable and never turned into a lock or a PASS.
 *
 * Production runs php-fpm with few workers, so per-site reads use a small concurrency limit.
 */

const errInfo = (e) => ({ kind: (e && (e.kind || e.code)) || 'error', message: String((e && e.message) || e).slice(0, 300) });
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const host = (s) => String(s || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').toLowerCase();

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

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
      active_version: num(s.strategy.active_version), draft_version: num(s.strategy.draft_version), active_legacy: !!s.strategy.active_legacy, draft_legacy: !!s.strategy.draft_legacy,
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
      criteria_draft: Array.isArray(x.criteria_draft) ? x.criteria_draft.length : null,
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
    open_session: c.open_session ? { session_ref: c.open_session.session_ref, status: c.open_session.status, trigger: c.open_session.trigger || null, attempt: c.open_session.attempt ?? null } : null,
    // "No research yet" differs from "the last research was rejected" (its findings stay readable).
    latest_session: c.latest_session ? { session_ref: c.latest_session.session_ref, status: c.latest_session.status, decided_at: c.latest_session.decided_at || null, findings: c.latest_session.findings ?? null } : null,
    next_action: c.next_action || null,
  };
}

class PrepareWorkspace {
  /** Adapters may be given as values or as functions (resolved per call: the manager connects after start-up). */
  constructor({ industry = null, foundation = null, marketResearch = null, concurrency = 2, now = () => Date.now() } = {}) {
    this.deps = { industry, foundation, marketResearch };
    this.concurrency = concurrency;
    this.now = now;
  }

  dep(name) { const d = this.deps[name]; return typeof d === 'function' ? d() : d; }
  get industry() { return this.dep('industry'); }
  get foundation() { return this.dep('foundation'); }
  get marketResearch() { return this.dep('marketResearch'); }

  /**
   * @param {{ sites: Array<{ id: number, label?: string }> }} opts  the websites the connection can access
   */
  async workspace({ sites = [], fresh = false, onSite = null } = {}) {
    const accessible = sites.map((s) => ({ id: Number(s.id), label: s.label || null })).filter((s) => Number.isInteger(s.id));
    const errors = {};
    const [ov, mr] = await Promise.all([
      this.industry ? this.industry.overview().catch((e) => { errors.industry = errInfo(e); return null; }) : null,
      this.marketResearch ? this.marketResearch.clusters().catch((e) => { errors.research = errInfo(e); return null; }) : null,
    ]);

    // Cluster membership: industries[].sites; incomplete bindings keep their key but are flagged.
    const binding = new Map();
    const rowsOf = (list) => (Array.isArray(list) ? list : []);
    const industries = rowsOf(ov && ov.industries).map((x) => ({ key: x.key, name: x.name || x.key, site_ids: rowsOf(x.sites).map((s) => Number(s.site_id)) }));
    for (const ind of industries) for (const id of ind.site_ids) binding.set(id, { key: ind.key, state: 'bound' });
    for (const s of rowsOf(ov && ov.bound_unconfirmed_sites)) binding.set(Number(s.site_id), { key: s.industry_context_key || (binding.get(Number(s.site_id)) || {}).key || null, state: 'bound_unconfirmed' });
    for (const s of rowsOf(ov && ov.bound_missing_core_sites)) binding.set(Number(s.site_id), { key: s.industry_context_key || null, state: 'bound_missing_core' });
    for (const s of rowsOf(ov && ov.unbound_sites)) binding.set(Number(s.site_id), { key: null, state: 'unbound' });
    const domainOf = new Map();
    for (const list of [ov && ov.step0_ready_sites, ov && ov.unbound_sites, ov && ov.bound_missing_core_sites, ov && ov.bound_unconfirmed_sites, ...industries.map((i) => rowsOf((ov.industries.find((x) => x.key === i.key) || {}).sites))]) {
      for (const s of rowsOf(list)) if (s && s.domain) domainOf.set(Number(s.site_id), s.domain);
    }

    // Shared Industry Context per cluster (one summary read per cluster).
    const summaries = new Map();
    await mapLimit(industries, this.concurrency, async (ind) => {
      try { summaries.set(ind.key, compactSummary(await this.industry.summary(ind.key))); } catch (e) { summaries.set(ind.key, { available: false, error: errInfo(e) }); }
    });
    for (const sum of summaries.values()) for (const s of (sum.sites || [])) if (s.domain) domainOf.set(s.site_id, s.domain);

    // Per-site lifecycle (Strategy, Keyword Foundation).
    const statuses = await mapLimit(accessible, this.concurrency, async (s) => {
      if (!this.foundation) return { error: { kind: 'unsupported', message: 'Keyword Foundation không khả dụng.' } };
      let out;
      try { out = { status: compactStatus(await this.foundation.status(s.id, { fresh })) }; } catch (e) { out = { error: errInfo(e) }; }
      // Progress for the Overview: each website's state as soon as it arrives (loading is never shown as a lock).
      if (onSite) { try { onSite({ site_id: s.id, label: s.label, ...out }); } catch { /* progress only */ } }
      return out;
    });

    const research = mr ? { gate_mode: mr.gate_mode || 'advisory', clusters: rowsOf(mr.clusters).map(compactResearchCluster), unbound_site_ids: rowsOf(mr.unbound_sites).map((s) => Number(s.site_id)) } : null;
    const siteRows = accessible.map((s, i) => {
      const b = binding.get(s.id) || { key: null, state: ov ? 'unbound' : 'unknown' };
      const sum = b.key ? summaries.get(b.key) : null;
      const dir = sum && sum.sites ? sum.sites.find((x) => x.site_id === s.id) || null : null;
      return {
        site_id: s.id,
        domain: domainOf.get(s.id) || host(s.label) || null,
        label: s.label,
        industry_key: b.key,
        binding: b.state,
        direction: dir,
        status: statuses[i].status || null,
        error: statuses[i].error || null,
      };
    });
    return {
      generated_at: new Date(this.now()).toISOString(),
      industries: industries.map((ind) => ({ ...ind, summary: summaries.get(ind.key) || { available: false } })),
      research,
      sites: siteRows,
      errors,
    };
  }
}

module.exports = { PrepareWorkspace, compactStatus, compactSummary, compactResearchCluster, mapLimit };
