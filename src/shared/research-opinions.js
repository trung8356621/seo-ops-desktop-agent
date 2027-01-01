'use strict';

/**
 * Objections of people to Market Research findings, and what the agent answered. SEO-OPS keeps them with the version
 * of the finding they are about (session.opinions), so every computer sees the same ones. Pure; used by Electron main
 * (enforcement, runs) and the renderer (what the screens show).
 *
 * Older servers do not know them (no `opinions`): then the audit file of this computer is all there is, as before.
 * What was written on this computer before (no `opinion_ref`) stays here until the user sends it.
 */

const findingsOf = (session) => {
  const out = new Map();
  for (const [section, sec] of Object.entries((session && session.result && session.result.sections) || {})) for (const f of (sec && sec.findings) || []) out.set(`${section}/${f.key}`, { ...f, section, revision: f.revision != null ? Number(f.revision) : 1 });
  return out;
};
const shared = (session) => !!session && Array.isArray(session.opinions);
const canShare = (session) => shared(session) && !!(session.actions && session.actions.can_save_opinions);

/** Why a server that keeps opinions takes none for this report (null: it does, or it is an older server). */
function refusal(session) {
  if (!shared(session) || canShare(session)) return null;
  const status = session.session && session.session.status;
  if (status === 'approved') return 'Báo cáo này đã có bản mới thay thế, hoặc tài khoản chưa có quyền trên đủ website của báo cáo, nên không ghi thêm ý kiến.';
  if (status === 'rejected') return 'Báo cáo đã bị từ chối. Mở lại báo cáo để tiếp tục phản biện.';
  return 'SEO-OPS không nhận ý kiến cho báo cáo này.';
}

const objectionAudit = (a) => !!a.objection && a.kind !== 'quality' && a.kind !== 'evidence';
const current = (session) => { const all = findingsOf(session); return (session.opinions || []).filter((o) => all.has(o.finding) && all.get(o.finding).revision === Number(o.revision)); };

/** A stored answer in the shape of an audit made on this computer. */
function auditOf(o, f) {
  const r = o.result;
  return {
    id: r.audit_ref, finding: o.finding, section: f.section, at: r.audited_at || r.saved_at, kind: 'objection', objection: o.text, context: (o.contexts || []).map((c) => ({ doc_id: c.id, doc_name: c.name })),
    original: { statement: f.statement, claim_type: f.claim_type, confidence: f.confidence || null, evidence_refs: f.evidence_refs || [], site_ids: f.site_ids || [], ...(r.original || {}) },
    base: { finding_id: Number(o.finding_id), revision: Number(o.revision) }, verdict: r.verdict, revised: r.revised || null, reasoning: r.reasoning || null, evidence: r.evidence || [], remaining_gaps: r.remaining_gaps || [],
    untraced_numbers: r.untraced_numbers || [], dependents: [], provider: r.provider || null, provider_label: r.provider_label || null, model: r.model || null, advisory: true, applied: false, opinion_ref: o.opinion_ref, opinion_version: Number(o.version),
  };
}

/**
 * The audit state with the opinions in force: those on SEO-OPS, plus what only this computer has. `own` = opinions of
 * this computer on a finding that already has another one on SEO-OPS: shown, never sent over it.
 */
function withOpinions(session, state) {
  if (!state || !shared(session)) return state;
  const findings = findingsOf(session);
  const server = new Map(current(session).map((o) => [o.finding, o]));
  const openOf = (k) => { const o = server.get(k); return o && o.state === 'open' && !o.decided_in_draft ? o : null; };
  const audits = (state.audits || []).map((a) => ({ ...a }));
  const queue = [];
  const own = [];
  for (const q of state.queue || []) if (!q.opinion_ref) (openOf(q.finding) ? own : queue).push(q);
  for (const o of server.values()) {
    const copy = (state.queue || []).find((q) => q.opinion_ref === o.opinion_ref) || null;
    const mine = audits.find((a) => a.opinion_ref === o.opinion_ref && Number(a.opinion_version) === Number(o.version) && !a.superseded_by && (!o.result || a.id === o.result.audit_ref)) || null;
    if (o.result && (o.state === 'open' || o.close_reason === 'resolved')) {
      const a = mine || audits.find((x) => x.id === o.result.audit_ref) || auditOf(o, findings.get(o.finding));
      if (!audits.includes(a)) audits.push(a);
      for (const x of audits) if (x !== a && x.finding === o.finding && objectionAudit(x) && !x.superseded_by && !x.applied) x.superseded_by = a.id;
      a.shared = true;
      a.applied = !!a.applied || !!o.decided_in_draft || (o.state === 'closed' && o.result.verdict === 'upheld');
    } else if (o.state === 'open' && !o.decided_in_draft) {
      // Answered here, not stored there yet: still the answer to this very text.
      if (mine) { mine.unshared = true; continue; }
      const same = copy && Number(copy.opinion_version) === Number(o.version);
      queue.push({ ...(copy || {}), id: o.opinion_ref, finding: o.finding, objection: o.text, opinion_ref: o.opinion_ref, opinion_version: Number(o.version), contexts: o.contexts || [], context_ids: same ? copy.context_ids || [] : (o.contexts || []).map((c) => c.id),
        author: o.author || null, created_at: o.created_at, updated_at: o.updated_at, status: (copy && copy.status) || 'queued', last_error: same ? copy.last_error || null : null, ...(same ? {} : { report_ref: null, report_rev: null }) });
    }
  }
  // An answer to an opinion that was edited or withdrawn elsewhere is history, not something to decide on.
  for (const a of audits) {
    if (!a.opinion_ref || a.shared || a.unshared || a.applied || a.superseded_by) continue;
    const f = findings.get(a.finding);
    if (f && a.base && Number(a.base.revision) === f.revision) a.superseded_by = 'closed';
  }
  return { ...state, queue, audits, own };
}

/** The opinion SEO-OPS has open on a finding now: what the next text of the user replaces. */
const openOn = (session, finding) => (shared(session) ? current(session).find((o) => o.finding === finding && o.state === 'open') || null : null);

/** Queue items a run may take: a text of this computer that waits behind another opinion on SEO-OPS is not one. */
const runnable = (queue) => queue.filter((q) => q.opinion_ref || !queue.some((x) => x.opinion_ref && x.finding === q.finding));

/** What only this computer has and the server can take, for the one upload the user confirms. */
function uploadable(session, state) {
  if (!canShare(session) || !state) return [];
  const findings = findingsOf(session);
  const view = withOpinions(session, state);
  const taken = new Set(current(session).filter((o) => o.state === 'open').map((o) => o.finding));
  const kept = new Set((session.review_decisions || []).filter((d) => d.decision === 'keep' && d.audit_ref).map((d) => d.audit_ref));
  const out = [];
  for (const q of view.queue) {
    const f = findings.get(q.finding);
    // Written about a text that has changed since: it is not an opinion on what the report says now.
    if (q.opinion_ref || !f || taken.has(q.finding) || (f.revised_at && String(q.updated_at || q.created_at || '') < new Date(f.revised_at).toISOString())) continue;
    out.push({ finding: q.finding, revision: f.revision, text: q.objection, context_ids: q.context_ids || [], at: q.updated_at || q.created_at || null, audit: null });
  }
  for (const a of view.audits) {
    const f = findings.get(a.finding);
    if (!f || !objectionAudit(a) || a.superseded_by || a.applied || kept.has(a.id) || !a.base || Number(a.base.revision) !== f.revision) continue;
    if (a.unshared) out.push({ finding: a.finding, revision: f.revision, audit: a, opinion_ref: a.opinion_ref, version: Number(a.opinion_version) });
    else if (!a.opinion_ref && !taken.has(a.finding) && !out.some((x) => x.finding === a.finding)) out.push({ finding: a.finding, revision: f.revision, text: a.objection, context_ids: [...new Set((a.context || []).map((c) => c.doc_id).filter(Boolean))], at: a.at || null, audit: a });
  }
  return out;
}

/** A person said something about the finding as it reads now: the Agent changes nothing there by itself. */
function personDecided(session, state, finding) {
  const f = findingsOf(session).get(finding);
  const view = withOpinions(session, state) || {};
  if (shared(session) && current(session).some((o) => o.finding === finding && o.state === 'open')) return true;
  if ((view.queue || []).some((q) => q.finding === finding)) return true;
  if (((session && session.review_decisions) || []).some((d) => d.decision === 'keep' && d.finding === finding && f && Number(d.revision) === f.revision)) return true;
  return (view.audits || []).some((a) => a.finding === finding && objectionAudit(a) && !a.applied && !a.superseded_by && f && a.base && Number(a.base.revision) === f.revision && a.verdict !== 'needs_evidence');
}

module.exports = { shared, canShare, refusal, openOn, runnable, withOpinions, uploadable, personDecided };
