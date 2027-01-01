'use strict';

/**
 * Claim discipline of Market Research findings: does a statement go beyond its evidence, and who handles it?
 * Pure; shared by Electron main (self-check, group revision) and the renderer (what the Owner sees). The rules are
 * data (claim-rules.json, the same file the backend validator reads).
 *
 * It mirrors the Tag / Auto Allow model of Foundation: everything the rules or the Agent can settle is settled
 * automatically (decision_source = auto) and only real exceptions reach the Owner. There is no per-finding approval
 * and no separate queue: exceptions sit next to the one overall approval of the report, and never block it.
 *
 *   auto       passes the rules, was revised by the Agent, or the Agent re-read it and kept it
 *   decided    the Owner already decided on this exact version (inherited; not asked again)
 *   agent_todo the rules see an over-claim the Agent has not re-read yet
 *   exception  the Agent proposes something only the Owner may decide (see exceptionReasons)
 *   missing    missing_evidence: stays in the report, never strategy input, never blocks
 */

const DATA = require('./claim-rules.json');
const { plainText } = require('./readable-text');

const RULES = DATA.rules.map((r) => ({ ...r, all: (r.all || []).map((p) => new RegExp(p, 'iu')), unless: r.unless ? new RegExp(r.unless, 'iu') : null }));
const RULE_BY = Object.fromEntries(RULES.map((r) => [r.code, r]));
const LIMITER = new RegExp(DATA.limiter, 'iu');
const SENTENCE = /(?<=[.;!?])\s+/u;
const INTERNAL = new Set(['gsc', 'website', 'industry_context']);
const STRENGTH = { missing_evidence: 0, assumption: 1, inference: 2, verified_fact: 3 };
const CONFIDENCE = { low: 0, medium: 1, high: 2 };

/** A search engine results page: its excerpt is snippets, not the source. */
function isSearchPage(s) {
  if (!s) return false;
  if (s.tool && /search/.test(String(s.tool))) return true;
  try { const u = new URL(String(s.url || '')); return /(^|\.)duckduckgo\.com$/.test(u.hostname) || (/(^|\.)(google|bing)\.[a-z.]+$/.test(u.hostname) && /^\/search/.test(u.pathname)); } catch { return false; }
}

/** Does `section/key` rest, directly or through findings it cites, on any external source? */
function externalOf(key, ctx, seen = new Set()) {
  if (seen.has(key)) return false;
  seen.add(key);
  const f = ctx.findings.get(key);
  return !!f && (f.evidence_refs || []).map(String).some((r) => (r.includes('/') ? externalOf(r, ctx, seen) : !isInternal(r, ctx.sources)));
}
function isInternal(ref, sources) { const s = sources.get(ref) || sources.get(ref.replace(/#\d+$/, '')); return s ? INTERNAL.has(s.source_type) : /^SYS-/.test(ref); }

/** Sources a finding rests on, following cited findings: { external, internal, search_only, gsc_season }. */
function evidenceShape(finding, { sources, findings }) {
  const seen = new Set();
  const ext = [];
  let internal = 0;
  const walk = (refs) => {
    for (const raw of refs || []) {
      const r = String(raw);
      if (seen.has(r)) continue;
      seen.add(r);
      if (r.includes('/')) { const f = findings.get(r); if (f) walk(f.evidence_refs); continue; }
      const s = sources.get(r) || sources.get(r.replace(/#\d+$/, ''));
      if (isInternal(r, sources)) internal += 1;
      else ext.push(s || { ref: r });
    }
  };
  walk(finding.evidence_refs);
  // A conclusion drawn from a seasonality finding that itself rests on GSC only inherits that limit.
  const gscSeason = (finding.evidence_refs || []).map(String).some((r) => r.startsWith('seasonality/') && findings.has(r) && !externalOf(r, { sources, findings }));
  return { external: ext.length, internal, search_only: ext.length > 0 && !internal && ext.every(isSearchPage), gsc_season: gscSeason };
}

function contextOf(result) {
  const sources = new Map();
  for (const s of (result && result.sources) || []) if (s && s.ref) sources.set(String(s.ref), s);
  const findings = new Map();
  for (const [section, sec] of Object.entries((result && result.sections) || {})) for (const f of (sec && Array.isArray(sec.findings) ? sec.findings : [])) if (f && f.key && !f.withdrawn) findings.set(`${section}/${f.key}`, { section, ...f });
  return { sources, findings };
}

/** Rule codes a finding triggers. missing_evidence states a gap: it is never an over-claim. */
function checkClaim(finding, ctx) {
  if (!finding || finding.claim_type === 'missing_evidence') return [];
  const text = plainText(finding.statement).normalize('NFC');
  const shape = evidenceShape(finding, ctx);
  const limited = LIMITER.test(text);
  const out = [];
  for (const r of RULES) {
    if (r.sections && !r.sections.includes(finding.section)) continue;
    if (r.claim_types && !r.claim_types.includes(finding.claim_type)) continue;
    if (r.confidence && !r.confidence.includes(finding.confidence)) continue;
    if (r.skip_internal_only && !shape.external) continue;
    if (r.evidence === 'internal_only' && shape.external && !shape.gsc_season) continue;
    if (r.evidence === 'search_page_only' && !shape.search_only) continue;
    // A stated limit answers the text rules; it does not make a results page a source.
    const says = (t, lim) => r.all.every((re) => re.test(t)) && !(r.all.length && ((lim && !r.ignore_limiter) || (r.unless && r.unless.test(t))));
    if (r.scope === 'sentence' ? !text.split(SENTENCE).some((t) => says(t, LIMITER.test(t))) : !says(text, limited)) continue;
    out.push(r.code);
  }
  return out;
}

/** finding key → rule codes, for an agent output or a session result (same shape). */
function checkResult(result) {
  const ctx = contextOf(result);
  const out = new Map();
  for (const [key, f] of ctx.findings) { const flags = checkClaim(f, ctx); if (flags.length) out.set(key, flags); }
  return out;
}

/** The change a rule alone can make (no Agent): only for findings whose every signal has one. */
function hostFix(finding, flags) {
  if (!flags.length || !flags.every((c) => RULE_BY[c] && RULE_BY[c].host_fix)) return null;
  return Object.assign({}, ...flags.map((c) => RULE_BY[c].host_fix));
}

/**
 * Why an Agent proposal is an exception (empty = applied automatically). Automatic changes only ever make a claim
 * weaker or narrower on the evidence already cited; anything that drops a finding from the strategy input, makes it
 * stronger, or adds a number stays with the Owner.
 */
/** Number problems (claim-numbers) that must never be written by an automatic change. */
const HARD_NUMBER = new Set(['number_wrong', 'number_direction', 'number_conflict', 'number_rejected']);
const isHard = (code) => !!(RULE_BY[code] && RULE_BY[code].hard);
function exceptionReasons(audit, flagsAfter = []) {
  const hard = flagsAfter.filter((c) => RULE_BY[c] && RULE_BY[c].hard);
  const why = [];
  if (hard.length) why.push('still_overclaims');
  if (audit.verdict === 'withdrawn') return ['withdraw']; // the text that stays is not proposed any more
  if ((audit.number_issues || []).some((x) => HARD_NUMBER.has(x.code))) why.push('number_conflict');
  if (audit.verdict === 'needs_evidence') return why;
  if (audit.verdict !== 'revised') return why;
  const from = audit.original || {};
  const to = audit.revised || {};
  if (to.claim_type === 'missing_evidence' && from.claim_type !== 'missing_evidence') why.push('leaves_strategy');
  if ((STRENGTH[to.claim_type] || 0) > (STRENGTH[from.claim_type] || 0)) why.push('promotion');
  if (from.confidence && to.confidence && CONFIDENCE[to.confidence] > CONFIDENCE[from.confidence]) why.push('confidence_up');
  if ((audit.untraced_numbers || []).length) why.push('new_number');
  return why;
}

/**
 * A finding that only asks for data the report already lists as gaps. Those gaps keep their own warning, so this one
 * is an optional note: it never leaves the strategy input by itself and never becomes an Owner decision.
 */
function gapsOnly(finding, ctx) {
  const refs = ((finding && finding.evidence_refs) || []).map(String);
  return !!finding && finding.claim_type === 'assumption' && refs.length > 0 && refs.every((r) => (ctx.findings.get(r) || {}).claim_type === 'missing_evidence');
}
const isDataRequest = (finding, ctx) => gapsOnly(finding, ctx) && checkClaim(finding, ctx).includes('owner_precondition');
function optionalNote(finding, ctx) {
  const what = finding.evidence_refs.map((r) => ctx.findings.get(String(r))).map((g) => String((g.missing && g.missing.what) || g.statement || '').split(/[(.;]/)[0].replace(/^Chưa (có|thể)( định lượng| xác nhận)?\s*/iu, '').trim()).filter(Boolean);
  return { statement: `Ghi chú tùy chọn: báo cáo đã ghi riêng ${what.length} khoảng trống dữ liệu (${what.join('; ')}). Có thêm dữ liệu thì tinh chỉnh phần liên quan; thiếu dữ liệu không chặn các bước tiếp theo.`, claim_type: 'assumption', confidence: 'low' };
}

/**
 * The whole finding was lowered although only its interpretation goes too far: a measured observation on the websites'
 * own data keeps its level once the interpretation is written as a hypothesis.
 */
const INTERPRETATION = new Set(['seasonality_gsc_only', 'cannibalization_query_only', 'intensity_without_baseline']);
function loweredObservation(original, revised, ctx) {
  if (!revised || original.claim_type !== 'verified_fact') return false;
  if (revised.claim_type === 'verified_fact' && CONFIDENCE[revised.confidence] >= CONFIDENCE[original.confidence] - 1) return false;
  const shape = evidenceShape(original, ctx);
  const flags = checkClaim(original, ctx);
  return !shape.external && shape.internal > 0 && flags.length > 0 && flags.every((c) => INTERPRETATION.has(c)) && /\d/.test(revised.statement) && !checkClaim({ ...original, ...revised }, ctx).length;
}

const EXCEPTION_LABEL = Object.freeze({
  number_conflict: 'Số liệu vẫn sai hoặc mâu thuẫn sau khi Agent rà lại',
  still_overclaims: 'Agent đã rà lại nhưng kết luận vẫn vượt bằng chứng',
  withdraw: 'Agent đề nghị rút khỏi báo cáo',
  leaves_strategy: 'Agent đề nghị đưa ra khỏi căn cứ chiến lược',
  promotion: 'Agent đề nghị nâng loại khẳng định',
  confidence_up: 'Agent đề nghị tăng độ tin cậy',
  new_number: 'Có số liệu chưa truy được nguồn',
  apply_failed: 'Máy chủ từ chối thay đổi',
  user_opinion: 'Phát hiện đang có ý kiến của người dùng',
  evidence_proposal: 'Có đề xuất sau khi đánh giá bằng chứng mới',
});

/** Latest group self-review of each finding (kept apart from evidence re-audits and objections). */
function qualityAudits(state) {
  const m = new Map();
  for (const a of (state && state.audits) || []) if (a && a.kind === 'quality' && !a.superseded_by) m.set(a.finding, a);
  return m;
}

/**
 * Where every active finding stands. `proposals` = findings with an evidence re-audit proposal waiting for the
 * Owner (evidence-review state `proposed`).
 */
/** Findings whose current version is the outcome of an Owner decision on another audit (counterargument, evidence). */
function ownerDecided(state, revisions) {
  const s = new Set();
  for (const a of (state && state.audits) || []) if (a && a.kind !== 'quality' && a.applied && a.decision_source !== 'auto' && Number(a.applied_revision) === revisions.get(a.finding)) s.add(a.finding);
  return s;
}
/**
 * Coverage is by finding id and revision: `read` = the Agent has read exactly this version (or wrote it). A rule can
 * put a finding first in line; it can never mark one as read, and a finding nobody read is never "handled".
 * `queued` = the next self-review reads it (missing evidence included; an open Owner decision waits for that decision).
 */
function qualityReview({ result, state = {}, proposals = [] } = {}) {
  const ctx = contextOf(result);
  const audits = qualityAudits(state);
  const kept = (state && state.quality_kept) || {};
  const waiting = new Set(proposals);
  const revOf = (f) => (f.revision != null ? Number(f.revision) : 1);
  const byOwner = ownerDecided(state, new Map([...ctx.findings].map(([k, f]) => [k, revOf(f)])));
  const autoFixed = new Set(((state && state.audits) || []).filter((a) => a && a.kind === 'quality' && a.applied && a.decision_source === 'auto').map((a) => a.finding));
  const rows = [];
  for (const [key, f] of ctx.findings) {
    const flags = checkClaim(f, ctx);
    const rev = revOf(f);
    const a = audits.get(key) || null;
    const applied = !!(a && a.applied && Number(a.applied_revision) === rev);
    // Anti-loop: a self-review counts for the version it read, or the version it produced; nothing is re-read twice.
    const current = !!(a && !a.applied && a.base && Number(a.base.revision) === rev);
    const reasons = current ? (a.exceptions || []) : [];
    const ruleOnly = !!(a && a.provider === 'rule');
    const settledByOwner = byOwner.has(key) && !flags.length;
    // Kept as is by a person, on any computer: holds for this version whichever self-review asked about it.
    const keptShared = !!(kept[key] && kept[key].server && Number(kept[key].revision) === rev);
    const read = ((applied || current) && !ruleOnly) || settledByOwner || keptShared;
    let bucket;
    if (f.claim_type === 'missing_evidence' && !waiting.has(key)) bucket = 'missing';
    else if (waiting.has(key)) bucket = 'exception';
    else if (applied && !ruleOnly) bucket = a.decision_source === 'auto' ? 'auto' : 'decided';
    else if (keptShared || (current && kept[key] && kept[key].audit_id === a.id)) bucket = 'decided';
    else if (current) bucket = reasons.length ? 'exception' : 'auto';
    else bucket = settledByOwner ? 'decided' : 'agent_todo';
    rows.push({ finding: key, section: f.section, claim_type: f.claim_type, revision: rev, statement: f.statement, bucket, flags, read, queued: !read && bucket !== 'exception',
      fixed: autoFixed.has(key), source: waiting.has(key) ? 'evidence' : 'quality',
      reasons: waiting.has(key) ? ['evidence_proposal'] : reasons,
      audit: a && (applied || current) ? { id: a.id, verdict: a.verdict, original: a.original || null, revised: a.revised || null, reasoning: a.reasoning || null, apply_error: a.apply_error || null, provider: a.provider || null } : null });
  }
  const n = (b) => rows.filter((r) => r.bucket === b).length;
  return { rows, counts: { total: rows.length, auto: n('auto'), fixed: rows.filter((r) => r.fixed).length, decided: n('decided'), agent_todo: n('agent_todo'), read: rows.filter((r) => r.read).length, unread: rows.filter((r) => r.queued).length, exception: n('exception'), missing: n('missing') } };
}

/** Findings the Agent withdrew and the Owner has not ruled on yet: still in the draft, no longer carried by the report. */
const withdrawnOpen = (rows) => (rows || []).filter((r) => r.bucket === 'exception' && r.audit && r.audit.verdict === 'withdrawn').map((r) => r.finding).sort();

/** A result without the given findings. `partial` marks the sections that lost one: their stored summary may still tell it. */
function withoutFindings(result, keys) {
  const gone = new Set(keys || []);
  if (!gone.size) return result;
  return { ...result, sections: Object.fromEntries(Object.entries(result.sections || {}).map(([k, v]) => {
    const findings = (v.findings || []).filter((f) => !gone.has(`${k}/${f.key}`));
    return [k, findings.length === (v.findings || []).length ? v : { ...v, findings, partial: true }];
  })) };
}

/**
 * Which summaries must be written (again): the ones the server calls stale, and those of a section where the set of
 * withdrawn findings changed since the text was written (withdrawn meanwhile, or kept by the Owner). An older backend
 * does not say what a text left out (`without`): then only its own stale list counts. null = no summary state at all.
 */
function summaryNeeds(result, rows) {
  const st = result && result.summary_state;
  if (!st) return null;
  const without = withdrawnOpen(rows);
  const before = Array.isArray(st.without) ? st.without.map(String) : null;
  const moved = before ? [...without.filter((k) => !before.includes(k)), ...before.filter((k) => !without.includes(k))] : [];
  const sections = [...new Set([...(st.stale || []), ...moved.map((k) => k.split('/')[0])])];
  return { needed: st.overall === 'stale' || sections.length > 0, sections, without };
}

const labelsOf = (codes) => (codes || []).map((c) => (RULE_BY[c] ? RULE_BY[c].label : c));
const fixesOf = (codes) => (codes || []).map((c) => (RULE_BY[c] ? RULE_BY[c].fix : '')).filter(Boolean);

module.exports = { checkClaim, checkResult, contextOf, evidenceShape, isSearchPage, hostFix, exceptionReasons, isHard, HARD_NUMBER, gapsOnly, isDataRequest, optionalNote, loweredObservation, qualityReview, qualityAudits, withdrawnOpen, withoutFindings, summaryNeeds, labelsOf, fixesOf, PRINCIPLES: DATA.principles, RULE_CODES: DATA.rules.map((r) => r.code), EXCEPTION_LABEL, RULES_VERSION: DATA.version };
