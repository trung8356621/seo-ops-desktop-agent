'use strict';
/**
 * Market Research is a CLUSTER decision (one research per Owner × Industry Context), so the Desktop resolves it at
 * cluster level, never through "the website selected in the header":
 *   1. an explicit cluster key, 2. the cluster of a given website (none if it is unbound), 3. the only cluster,
 *   4. otherwise the first cluster that has research to show (open session, snapshot, latest session), else the first.
 * Pure functions: shared by the main process and the tests.
 */

const OPEN_STATUSES = Object.freeze(['awaiting_agent', 'researching', 'review']);

function resolveCluster(clusters, { siteId = null, clusterKey = null } = {}) {
  const list = Array.isArray(clusters) ? clusters : [];
  if (clusterKey) {
    const byKey = list.find((c) => c.industry_context_key === clusterKey);
    if (byKey) return byKey;
  }
  if (siteId != null) {
    // A named website outside every cluster is unbound: say so, never fall back to another cluster.
    return list.find((c) => (c.sites || []).some((s) => Number(s.site_id) === Number(siteId))) || null;
  }
  if (list.length === 1) return list[0];
  return list.find((c) => c.open_session || c.current_snapshot || c.latest_session) || list[0] || null;
}

/** The latest session that is no longer open, from a history read (fallback for backends without latest_session). */
function latestClosedFromHistory(history) {
  const s = ((history && history.sessions) || []).find((x) => x && !OPEN_STATUSES.includes(x.status));
  return s ? { session_ref: s.session_ref, status: s.status, trigger: s.trigger || null, decided_at: s.decided_at || null, last_decision: null, findings: null, source: 'history' } : null;
}

module.exports = { OPEN_STATUSES, resolveCluster, latestClosedFromHistory };
