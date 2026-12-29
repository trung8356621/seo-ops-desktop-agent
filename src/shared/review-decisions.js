'use strict';

/**
 * Review decisions of people on Market Research findings (skip, reopen, keep as is). SEO-OPS keeps them with the
 * version of the finding they were made on (session.review_decisions), so every computer sees the same ones. Pure;
 * used by Electron main (enforcement) and the renderer (what the screens show).
 *
 * Older servers do not know them (no `review_decisions`): then the local audit state is all there is, as before.
 * Decisions made on this computer before the server kept them (no `synced` mark) still count here until the user
 * uploads them, as long as the finding has not changed and the server has no decision of its own on it.
 */

const revisionsOf = (session) => {
  const out = new Map();
  for (const [section, sec] of Object.entries((session && session.result && session.result.sections) || {})) {
    for (const f of (sec && sec.findings) || []) out.set(`${section}/${f.key}`, f.revision != null ? Number(f.revision) : 1);
  }
  return out;
};
const shared = (session) => !!session && Array.isArray(session.review_decisions);
/** New decisions go to the server when it can take them for this session; otherwise they stay on this computer. */
const canRecord = (session) => shared(session) && !!(session.actions && session.actions.can_record_decisions);

/** Local decisions the server does not have and that still fit the finding on screen. */
function localOnly(session, state) {
  if (!shared(session)) return [];
  const revisions = revisionsOf(session);
  const known = new Set(session.review_decisions.map((d) => `${d.decision === 'keep' ? 'keep' : 'skip'}:${d.finding}`));
  const out = [];
  for (const [decision, map] of [['skip', state && state.skips], ['keep', state && state.quality_kept]]) {
    for (const [finding, rec] of Object.entries(map || {})) {
      if (!rec || rec.synced || known.has(`${decision}:${finding}`) || !revisions.has(finding)) continue;
      const revision = revisions.get(finding);
      if (rec.revision == null || Number(rec.revision) === revision) out.push({ decision, finding, revision, rec });
    }
  }
  return out;
}

/** The audit state with the decisions in force: the server's, plus local ones not uploaded yet. */
function withDecisions(session, state) {
  if (!state || !shared(session)) return state;
  const revisions = revisionsOf(session);
  const skips = {};
  const kept = {};
  for (const x of localOnly(session, state)) (x.decision === 'skip' ? skips : kept)[x.finding] = x.rec;
  for (const d of session.review_decisions) {
    if (Number(d.revision) !== revisions.get(d.finding)) continue;
    const rec = { finding: d.finding, revision: Number(d.revision), at: d.at || null, server: true };
    if (d.decision === 'skip') skips[d.finding] = { ...rec, reason: d.reason || null, evidence_refs: d.evidence_refs || [], audit_id: d.audit_ref || null, verdict: d.verdict || null };
    else if (d.decision === 'keep') kept[d.finding] = { ...rec, reasons: d.reasons || [], audit_id: d.audit_ref || null };
  }
  return { ...state, skips, quality_kept: kept };
}

/** Decisions waiting for the one upload the user confirms. */
const uploadable = (session, state) => (canRecord(session) ? localOnly(session, state) : []);

module.exports = { canRecord, withDecisions, uploadable };
