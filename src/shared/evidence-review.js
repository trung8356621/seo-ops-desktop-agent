'use strict';

/**
 * Quick Audit → finding re-audit lifecycle (Market Research), one rule set for Electron main (enforcement) and the
 * renderer (what the screens show). Pure: it reads the session's findings and the local audit state
 * (`audits/<session>.json`: serp, trends, serp_audits, audits) and derives, per finding, where it stands:
 *
 *   pending         stored evidence linked to the finding that no re-audit has read yet (Re-audit is the next step)
 *   proposed        the latest re-audit read all of it and proposes a change the Owner can apply
 *   needs_evidence  the latest re-audit read all of it and names what is still missing (no change to apply)
 *   stale           the finding changed after that re-audit (another revision): re-audit again on the current text
 *   updated         the Owner applied the re-audit: the finding's conclusion was updated (same id, new revision)
 *
 * Three separate facts are never merged: a tool connected and verified (tool readiness), a finding with new
 * evidence to evaluate (pending), and a finding whose conclusion was updated (updated).
 *
 * Evidence ↔ finding links come from what the Quick Audit agent itself reported (queries[].findings and
 * findings[].observations[].evidence_refs of a completed or partial run). A finding that still needs a capability
 * but has no explicit link is linked to the stored evidence of that capability.
 *
 * Next evidence search (anti-loop): never while new evidence awaits a re-audit. Otherwise only when a re-audit named
 * specific gaps, when evidence of a needed capability expired, or when the Owner explicitly expands the sample.
 */

const CAPABILITY_OF = Object.freeze({ serp: 'serp_snapshot', trends: 'trend_tool' });
const RUN_OK = new Set(['completed', 'partial']);

const time = (v) => { const t = Date.parse(v || ''); return Number.isNaN(t) ? null : t; };

/** ref → { ref, capability, query, retrieved_at, fresh_until, expired, quick_audit_id } for every stored evidence item. */
function evidenceItems(state, now = Date.now()) {
  const m = new Map();
  const add = (e, capability) => {
    if (!e || !e.ref) return;
    const until = time(e.fresh_until);
    m.set(String(e.ref), { ref: String(e.ref), capability, query: e.query || null, retrieved_at: e.retrieved_at || null, fresh_until: e.fresh_until || null, expired: until != null && until <= now, quick_audit_id: e.quick_audit_id || null });
  };
  for (const e of (state && state.serp) || []) add(e, CAPABILITY_OF.serp);
  for (const e of (state && state.trends) || []) add(e, CAPABILITY_OF.trends);
  return m;
}

/** finding → Set(ref): links the Quick Audit agent reported, kept only for evidence still stored. */
function explicitLinks(state, items) {
  const links = new Map();
  const put = (finding, ref) => {
    if (!finding || !ref || !items.has(String(ref))) return;
    if (!links.has(finding)) links.set(finding, new Set());
    links.get(finding).add(String(ref));
  };
  for (const run of (state && state.serp_audits) || []) {
    if (!run || !RUN_OK.has(run.status) || !run.result) continue;
    for (const q of run.result.queries || []) for (const f of q.findings || []) put(String(f), q.source_ref);
    for (const f of run.result.findings || []) for (const o of f.observations || []) for (const r of o.evidence_refs || []) put(String(f.finding), r);
  }
  return links;
}

/** The Quick Audit agent's own notes for a finding (latest run first): observations and remaining gaps. */
function quickAuditNotes(state, finding) {
  for (const run of (state && state.serp_audits) || []) {
    if (!run || !RUN_OK.has(run.status) || !run.result) continue;
    const f = (run.result.findings || []).find((x) => x && x.finding === finding);
    if (f) return { run_id: run.id, at: run.ended_at || run.started_at || null, sufficiency: f.sufficiency || null, observations: (f.observations || []).map((o) => ({ text: String(o.text || ''), evidence_refs: (o.evidence_refs || []).map(String) })), remaining_gaps: (f.remaining_gaps || []).map(String) };
  }
  return null;
}

/** Refs a re-audit was given (newer audits record `evidence_basis`; older ones only what they cited). */
function basisOf(audit) {
  if (!audit) return new Set();
  if (Array.isArray(audit.evidence_basis)) return new Set(audit.evidence_basis.map(String));
  return new Set((audit.evidence || []).map((e) => e && e.ref).filter(Boolean).map(String));
}

const SEARCH_CAPS = new Set(['serp_snapshot', 'trend_tool']);
const CHANGES = new Set(['revised', 'withdrawn']);
const KEPT = new Set(['upheld', 'needs_evidence']);
const CAP_LABEL = { serp_snapshot: 'Kết quả Google', trend_tool: 'Xu hướng tìm kiếm', keyword_volume_tool: 'Volume từ khóa', keyword_volume: 'Volume từ khóa', competitor_traffic_tool: 'Traffic đối thủ', competitor_traffic: 'Traffic đối thủ', imported_research: 'Dữ liệu nội bộ / nhập', gsc: 'Search Console' };
const NOT_AGAIN = 'Đã đánh giá với bộ bằng chứng này. Chỉ mở lại khi có bằng chứng mới.';

/**
 * Per-finding action, from what already happened (Audit → Audit lại; failed → Thử lại; skipped → Mở lại). The label
 * says what was done before; `allowed` says whether it may run now (anti-loop: a label never means "allowed").
 */
function actionOf(row) {
  const caps = row.needs.map((c) => CAP_LABEL[c] || c).join(', ');
  const label = row.audited ? 'Audit lại' : 'Audit';
  switch (row.state) {
    case 'skipped': return { kind: 'reopen', label: 'Mở lại', allowed: true };
    case 'failed': return { kind: 'reaudit', label: 'Thử lại', allowed: true };
    case 'pending': case 'stale': return { kind: 'reaudit', label, allowed: true };
    case 'unchanged': case 'proposed': case 'updated': return { kind: 'reaudit', label: 'Audit lại', allowed: false, reason: NOT_AGAIN };
    case 'untouched': return { kind: 'reaudit', label, allowed: false, reason: 'Chưa có bằng chứng mới. Thu thập bằng Quick Audit trước.' };
    default: return { kind: 'reaudit', label, allowed: false, reason: row.needs.some((c) => SEARCH_CAPS.has(c)) ? 'Quick Audit chưa thu được bằng chứng phù hợp cho phát hiện này.' : `Chưa có công cụ hoặc nguồn dữ liệu phù hợp${caps ? ` (${caps})` : ''}.` };
  }
}

/**
 * Work state of each finding, separate from the quality of its evidence (claim type). A missing-evidence finding
 * stays red whatever its work state:
 *
 *   untouched          not handled yet (no evidence; a search tool could collect it)
 *   awaiting_evidence  waiting for evidence (no suitable tool / source, or nothing found yet)
 *   pending            new evidence to evaluate            stale   finding changed after its re-audit
 *   failed             the last re-audit of it failed      proposed  a change awaits the Owner's decision
 *   unchanged          evaluated on this evidence, conclusion kept (upheld / needs_evidence)
 *   skipped            the Owner skipped it in this cycle  updated   the Owner applied a change
 *
 * Skip (state.skips[finding]) holds until evidence the skip did not cover arrives.
 *
 * @param {object} o
 * @param {Array<{key:string, claim_type:string, revision?:number|null, capabilities?:string[]}>} o.findings current findings of the session
 * @param {object} o.state local audit state (serp, trends, serp_audits, audits, batches, skips)
 * @param {number} [o.now]
 */
function evidenceReview({ findings = [], state = {}, now = Date.now() } = {}) {
  const items = evidenceItems(state, now);
  const explicit = explicitLinks(state, items);
  const skips = (state && state.skips && typeof state.skips === 'object') ? state.skips : {};
  // Quality self-reviews (claim-quality.js) judge wording against evidence already cited: they are not evidence
  // re-audits, so they never count as "audited" here and never reopen an evaluation that is already done.
  const quality = ((state && state.audits) || []).filter((a) => a && a.kind === 'quality');
  const audits = ((state && state.audits) || []).filter((a) => a && a.kind !== 'quality');
  const latest = new Map();
  for (const a of audits) if (!a.superseded_by) latest.set(a.finding, a);
  const audited = new Set(audits.map((a) => a.finding));
  // The revision a finding has after the quality changes made on top of `rev` (same evidence, narrower wording).
  const afterQuality = (key, rev) => {
    let r = Number(rev);
    for (;;) { const q = quality.find((a) => a.finding === key && a.applied && a.base && Number(a.base.revision) === r && Number(a.applied_revision) > r); if (!q) return r; r = Number(q.applied_revision); }
  };
  const evBatches = ((state && state.batches) || []).filter((b) => b && b.kind === 'evidence');
  const targeted = new Set(((state && state.serp_audits) || []).flatMap((r) => (r && r.findings) || []));

  const rows = [];
  for (const f of findings) {
    const key = String(f.key);
    const red = f.claim_type === 'missing_evidence';
    let refs = explicit.get(key);
    if (!refs || !refs.size) {
      const caps = new Set(f.capabilities || []);
      refs = new Set([...items.values()].filter((e) => caps.has(e.capability)).map((e) => e.ref));
    }
    const a = latest.get(key) || null;
    const ea = a && a.kind === 'evidence' ? a : null;
    if (!red && !refs.size && !(ea && ea.applied)) continue;
    if (!red && !ea && !refs.size) continue;
    const basis = basisOf(a);
    // Expired evidence is not "new to evaluate": it is to be refreshed (next_search.reason = expired).
    const fresh = [...refs].filter((r) => !basis.has(r) && !items.get(r).expired);
    const skip = skips[key] || null;
    const skipped = new Set(((skip && skip.evidence_refs) || []).map(String));
    const afterSkip = fresh.filter((r) => !skipped.has(r));
    const lastBatch = evBatches.find((b) => (b.items || []).includes(key)) || null;
    const failedRun = !!(lastBatch && (lastBatch.status === 'failed' || lastBatch.status === 'cancelled') && (!a || (time(lastBatch.started_at) || 0) > (time(a.at) || 0)));
    const sameRevision = !a || !a.base || a.base.revision == null || f.revision == null || afterQuality(key, ea && ea.applied && ea.applied_revision != null ? ea.applied_revision : a.base.revision) === Number(f.revision) || Number(a.base.revision) === Number(f.revision);
    const live = [...refs].filter((r) => !items.get(r).expired);
    let st;
    if (skip && !afterSkip.length) st = 'skipped';
    else if (ea && ea.applied && !fresh.length) st = 'updated';
    else if (fresh.length) st = failedRun ? 'failed' : 'pending';
    else if (a && live.length && !sameRevision) st = 'stale';
    else if (ea && live.length && CHANGES.has(ea.verdict)) st = 'proposed';
    else if (a && live.length && KEPT.has(a.verdict)) st = 'unchanged';
    else st = (f.capabilities || []).some((c) => SEARCH_CAPS.has(c)) && !targeted.has(key) && !live.length ? 'untouched' : 'awaiting_evidence';
    const row = {
      finding: key, state: st, claim_type: f.claim_type || null, red, revision: f.revision != null ? Number(f.revision) : null,
      refs: [...refs], new_refs: st === 'skipped' ? [] : fresh, linked_by: explicit.has(key) ? 'quick_audit' : refs.size ? 'capability' : null,
      capabilities: [...new Set([...refs].map((r) => items.get(r).capability))], needs: (f.capabilities || []).slice(),
      audited: audited.has(key),
      audit: a ? { id: a.id, verdict: a.verdict, kind: a.kind || 'objection', at: a.at, applied: !!a.applied, evidence_run: !!ea,
        current: a.original ? { statement: a.original.statement, claim_type: a.original.claim_type } : null,
        proposed: a.revised ? { statement: a.revised.statement, claim_type: a.revised.claim_type, confidence: a.revised.confidence || null } : null,
        reasoning: a.reasoning || null, promotion: !!a.promotion, remaining_gaps: a.remaining_gaps || [], apply_error: a.apply_error || null } : null,
      gaps: a && !fresh.length ? (a.remaining_gaps || []) : [],
      skip: skip ? { at: skip.at || null, reason: skip.reason || null, evidence_refs: [...skipped], audit_id: skip.audit_id || null, verdict: skip.verdict || null } : null,
      failed_run: failedRun ? { batch_id: lastBatch.id, status: lastBatch.status, error: lastBatch.error || null } : null,
    };
    row.action = actionOf(row);
    row.can_skip = !['skipped', 'updated'].includes(st);
    rows.push(row);
  }

  const STATES = ['untouched', 'awaiting_evidence', 'pending', 'stale', 'failed', 'proposed', 'unchanged', 'skipped', 'updated'];
  const counts = Object.fromEntries(STATES.map((s) => [s, rows.filter((r) => r.state === s).length]));
  counts.red = rows.filter((r) => r.red).length;

  // Re-audit results (evidence re-audits on screen): evaluated, with a change, conclusion kept, failed.
  const evaluated = rows.filter((r) => r.audit && r.audit.evidence_run);
  const results = { evaluated: evaluated.length, changes: evaluated.filter((r) => CHANGES.has(r.audit.verdict) && !r.audit.applied).length,
    kept: evaluated.filter((r) => KEPT.has(r.audit.verdict)).length, failed: counts.failed, applied: evaluated.filter((r) => r.audit.applied).length };

  const byCapability = {};
  for (const e of items.values()) {
    const c = byCapability[e.capability] || (byCapability[e.capability] = { stored: 0, new: 0, expired: 0 });
    c.stored += 1;
    if (e.expired) c.expired += 1;
  }
  const newRefs = new Set(rows.flatMap((r) => r.new_refs));
  for (const r of newRefs) { const e = items.get(r); if (e) byCapability[e.capability].new += 1; }

  // Anti-loop: what would justify another (paid) evidence search, and for which findings. Skipped findings and
  // findings already evaluated on their evidence never reopen a search by themselves.
  const open = rows.filter((r) => r.state !== 'skipped');
  const gapRows = open.filter((r) => r.state === 'unchanged' && r.audit && r.audit.verdict === 'needs_evidence' && r.gaps.length && r.needs.some((c) => SEARCH_CAPS.has(c)));
  const expired = [...items.values()].filter((e) => e.expired && open.some((r) => r.needs.includes(e.capability) && r.refs.includes(e.ref)));
  const untouched = open.filter((r) => r.state === 'untouched');
  // A Quick Audit that failed or was stopped may be retried: it reuses what it already stored (no duplicate request).
  const last = ((state && state.serp_audits) || [])[0] || null;
  let next;
  if (last && (last.status === 'failed' || last.status === 'cancelled')) next = { allowed: true, reason: 'retry', run_id: last.id, findings: [] };
  else if (counts.pending || counts.stale || counts.failed) next = { allowed: false, reason: 'evidence_pending', findings: rows.filter((r) => ['pending', 'stale', 'failed'].includes(r.state)).map((r) => r.finding) };
  else if (gapRows.length) next = { allowed: true, reason: 'gaps', findings: gapRows.map((r) => r.finding), gaps: gapRows.map((r) => ({ finding: r.finding, gaps: r.gaps })) };
  else if (expired.length) next = { allowed: true, reason: 'expired', findings: open.filter((r) => r.needs.some((c) => expired.some((e) => e.capability === c))).map((r) => r.finding), refs: expired.map((e) => e.ref) };
  else if (untouched.length) next = { allowed: true, reason: 'no_evidence', findings: untouched.map((r) => r.finding) };
  else next = { allowed: false, reason: 'evaluated', expand: true, findings: [] };

  return { rows, counts, results, by_capability: byCapability, new_evidence: newRefs.size, next_search: next };
}

/**
 * Findings of a Market Research session in the shape evidenceReview reads: `section/key`, claim type, revision and
 * the capability each still needs (session.gaps, kind missing_evidence; the same source as tools.requirements).
 * Used by main and the renderer alike, so both see the same lifecycle state.
 */
function reviewFindingsOf(session) {
  const caps = new Map();
  for (const g of (session && session.gaps) || []) {
    if (!g || g.kind !== 'missing_evidence' || !g.id || !g.capability) continue;
    const list = (Array.isArray(g.capability) ? g.capability : [g.capability]).map(String).filter(Boolean);
    caps.set(String(g.id), [...new Set([...(caps.get(String(g.id)) || []), ...list])]);
  }
  const out = [];
  for (const [section, sec] of Object.entries((session && session.result && session.result.sections) || {})) {
    for (const f of (sec && Array.isArray(sec.findings) ? sec.findings : [])) {
      if (!f || !f.key || f.withdrawn) continue;
      const key = `${section}/${f.key}`;
      out.push({ key, claim_type: f.claim_type || null, revision: f.revision != null ? Number(f.revision) : null, capabilities: caps.get(key) || [] });
    }
  }
  return out;
}

/**
 * May a new Quick Audit start? Without `expand` only for a reason the lifecycle gives (retry, gaps, expired evidence,
 * first collection). `expand` = the Owner explicitly chose to widen the sample: a decision of theirs, never offered
 * by the screens while new evidence awaits a re-audit.
 */
function searchAllowed(review, { expand = false } = {}) {
  const n = review && review.next_search;
  if (!n) return { allowed: true, reason: null };
  if (n.allowed) return { allowed: true, reason: n.reason };
  return expand ? { allowed: true, reason: 'expand' } : { allowed: false, reason: n.reason };
}

module.exports = { evidenceReview, reviewFindingsOf, searchAllowed, evidenceItems, explicitLinks, quickAuditNotes, CAPABILITY_OF };
