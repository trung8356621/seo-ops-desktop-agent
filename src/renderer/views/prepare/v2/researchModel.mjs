/**
 * Nghiên cứu thị trường: what the screens derive from a report (pure; no React, no IPC). Findings, counts per claim
 * type and the review lifecycle stay in model.mjs; here only what the overview, the list and the approval add.
 */

import { CAPABILITY_ROWS, CLAIM_BY, claimStats, findingsOf } from './model.mjs';
import { titleOf } from './findingTitle.mjs';
import sharedDraft from '../../../../shared/research-draft.js';
import sharedOpinions from '../../../../shared/research-opinions.js';

const { draftOf } = sharedDraft;

/** The ten parts of a report, in reading order (MarketResearchContract::SECTIONS). */
export const SECTIONS = Object.freeze([
  ['market_demand', 'Nhu cầu thị trường'], ['customer_segments', 'Phân khúc khách hàng'], ['search_intent', 'Ý định tìm kiếm'],
  ['competitors', 'Đối thủ cạnh tranh'], ['products_pricing', 'Sản phẩm và giá'], ['opportunities', 'Cơ hội'], ['seasonality', 'Tính mùa vụ'],
  ['market_trends', 'Xu hướng thị trường'], ['content_gaps', 'Khoảng trống nội dung'], ['business_implications', 'Hàm ý kinh doanh'],
].map(([id, label]) => Object.freeze({ id, label })));
const SECTION_LABEL = Object.fromEntries(SECTIONS.map((s) => [s.id, s.label]));
export const sectionLabel = (id) => SECTION_LABEL[id] || id;

export const CONFIDENCE = Object.freeze({ high: 'Cao', medium: 'Trung bình', low: 'Thấp' });
const CONF_ORDER = { high: 0, medium: 1, low: 2 };
const CLAIM_ORDER = { verified_fact: 0, inference: 1, assumption: 2, missing_evidence: 3 };

/** One row per part of the report: how many findings, split by claim type. Parts without a finding are left out. */
export function sectionBars(findings) {
  const rows = SECTIONS.map((s) => { const st = claimStats(findings.filter((f) => f.section === s.id)); return { ...s, total: st.total, by: st.by }; }).filter((r) => r.total > 0);
  return { rows, max: Math.max(1, ...rows.map((r) => r.total)) };
}

const KEY_SECTIONS = ['business_implications', 'opportunities'];
const strongest = (a, b) => (CONF_ORDER[a.confidence] ?? 3) - (CONF_ORDER[b.confidence] ?? 3) || CLAIM_ORDER[a.claim] - CLAIM_ORDER[b.claim] || b.refs.length - a.refs.length;

/**
 * The conclusions to read first: what the report says to do (Hàm ý kinh doanh) and where to grow (Cơ hội), the most
 * certain ones first. A rule over the report's own fields, never a written selection; missing evidence is not a
 * conclusion. Other parts fill in only when these two are too short.
 */
export function keyConclusions(findings, n = 5) {
  const usable = findings.filter((f) => f.claim !== 'missing_evidence');
  const of = (id) => usable.filter((f) => f.section === id).sort(strongest);
  const [say, grow] = KEY_SECTIONS.map(of);
  const take = Math.max(Math.ceil(n * 0.6), n - grow.length);
  const picked = [...say.slice(0, take), ...grow.slice(0, n - Math.min(take, say.length))];
  const rest = usable.filter((f) => !KEY_SECTIONS.includes(f.section)).sort(strongest);
  return [...picked, ...rest].slice(0, n);
}

// ───────────── Sources and evidence ─────────────

const SOURCE_KIND = {
  gsc: 'Search Console', website: 'Website của bạn', industry_context: 'Kiến thức ngành', web: 'Trang web bên ngoài', serp: 'Kết quả Google',
  tool: 'Công cụ SEO', import: 'Dữ liệu SEO đã nhập', manual: 'Tài liệu bạn cung cấp',
};
export const sourceKind = (type) => SOURCE_KIND[type] || 'Nguồn khác';
export const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; } };
const sourcesOf = (session) => (session && session.result && session.result.sources) || [];

/** What one finding stands on: a source of the report, or another finding it is drawn from. */
export function evidenceOf(finding, session) {
  const sources = new Map(sourcesOf(session).map((s) => [String(s.ref), s]));
  const byUid = new Map(findingsOf(session).map((f) => [f.uid, f]));
  return finding.refs.map((r) => {
    const ref = String(r);
    const other = byUid.get(ref);
    if (other) return { ref, type: 'finding', kind: 'Phát hiện khác', title: other.title, uid: other.uid };
    const s = sources.get(ref);
    if (!s) return { ref, type: 'unknown', kind: 'Nguồn không còn trong báo cáo', title: null };
    return { ref, type: s.source_type, kind: sourceKind(s.source_type), title: s.title || s.url || ref, url: s.url || null, host: hostOf(s.url), at: s.published_at || s.retrieved_at || null };
  });
}

/** The sources of the report by kind, each with the number of findings that cite it. */
export function sourceGroups(session) {
  const cited = new Map();
  for (const f of findingsOf(session)) for (const r of new Set(f.refs.map(String))) cited.set(r, (cited.get(r) || 0) + 1);
  const groups = new Map();
  for (const s of sourcesOf(session)) {
    if (!groups.has(s.source_type)) groups.set(s.source_type, { type: s.source_type, label: sourceKind(s.source_type), items: [] });
    groups.get(s.source_type).items.push({ ref: String(s.ref), title: s.title || s.url || String(s.ref), url: s.url || null, host: hostOf(s.url), at: s.retrieved_at || null, cited: cited.get(String(s.ref)) || 0 });
  }
  return [...groups.values()].map((g) => ({ ...g, used: g.items.filter((x) => x.cited > 0).length, items: g.items.sort((a, b) => b.cited - a.cited) })).sort((a, b) => b.items.length - a.items.length);
}

// ───────────── Which report ─────────────

/** An approved report read as a snapshot, in the shape of a session so every screen counts it the same way. */
export function snapshotSession(payload) {
  const s = payload && (payload.snapshot || payload);
  if (!s || !s.content) return null;
  const { content, ...snapshot } = s;
  return { session: { session_ref: null, status: 'approved' }, result: content, gaps: [], snapshot, decisions: [] };
}

/**
 * Role of a report for the cluster: used (websites work from it), waiting (to approve), editing (a revision without any
 * change yet), old (replaced), closed
 * (rejected / cancelled) or running (no result yet).
 */
export function reportRole(session, current = null) {
  const status = session && session.session && session.session.status;
  if (!session || !session.result) return 'running';
  if (status === 'review') return draftOf(session).changed ? 'waiting' : 'editing';
  if (status === 'approved') {
    const snap = session.snapshot;
    return snap && (snap.current === false || (current && snap.snapshot_ref !== current.snapshot_ref)) ? 'old' : 'used';
  }
  return ['rejected', 'cancelled'].includes(status) ? 'closed' : 'running';
}

/**
 * What the report changes against the approved one, without noise: added, removed, and findings whose wording or claim
 * type changed. Changes of confidence or data only are counted (`minor`), not listed. null = nothing to compare with.
 */
export function reportChanges(comparison) {
  if (!comparison || !comparison.base || !comparison.sections) return null;
  const out = { base: comparison.base, added: [], changed: [], removed: [], minor: 0 };
  const item = (section, x) => ({ uid: `${section}/${x.key}`, section, statement: x.statement || null, claim: x.claim_type || null });
  for (const [section, c] of Object.entries(comparison.sections)) {
    for (const x of c.added || []) out.added.push(item(section, x));
    for (const x of c.removed || []) out.removed.push(item(section, x));
    for (const x of c.changed || []) {
      const from = x.from || {}; const to = x.to || {};
      if (from.statement === to.statement && from.claim_type === to.claim_type) { out.minor += 1; continue; }
      out.changed.push({ uid: `${section}/${x.key}`, section, from: { statement: from.statement || null, claim: from.claim_type || null }, to: { statement: to.statement || null, claim: to.claim_type || null }, evidence: x.evidence || 'same' });
    }
  }
  out.total = out.added.length + out.changed.length + out.removed.length;
  return out;
}

// ───────────── A run ─────────────

/** The steps of a run in the Owner's words; ids from the main process (market-research/service.js STEP_LABELS). */
const STEP_TEXT = {
  discover: 'Chuẩn bị công cụ và dữ liệu', import: 'Gắn dữ liệu SEO đã nhập', gsc: 'Đọc dữ liệu Search Console', probe: 'Kiểm tra tìm kiếm web',
  claim: 'Mở phiên nghiên cứu', research: 'Agent nghiên cứu và viết phát hiện', precheck: 'Kiểm tra kết quả', submit: 'Lưu báo cáo vào SEO-OPS',
};

/** A run as the screen shows it, or null when this computer has no run for the session. */
export function runView(run) {
  if (!run) return null;
  const steps = (run.steps || []).map((s) => ({ id: s.id, label: STEP_TEXT[s.id] || s.label, state: s.status === 'retry' ? 'running' : s.status, detail: s.detail || null, note: s.note || null }));
  const now = steps.find((s) => s.state === 'running') || null;
  const running = !!run.running;
  return { running, state: running ? 'running' : run.status === 'running' ? 'failed' : run.status, steps, now, done: steps.filter((s) => ['done', 'skipped'].includes(s.state)).length, startedAt: run.started_at || null, notes: steps.map((s) => s.note).filter(Boolean),
    error: running || run.status === 'submitted' ? null : run.status === 'cancelled' ? null : (run.error && run.error.message) || 'Lượt chạy dừng giữa chừng.' };
}

/** Why a run stopped, in the Owner's words with what to do; null = only the technical message is known. */
export function runReason(error) {
  const t = String(error || '');
  if (/quota|RESOURCE_EXHAUSTED|hạn mức/i.test(t)) return 'Tài khoản AI đã hết hạn mức. Chọn Agent Provider khác ở đầu trang rồi chạy tiếp, hoặc thử lại sau.';
  if (/sign in to the native runtime|not logged in|chưa đăng nhập/i.test(t)) return 'Tài khoản AI chưa đăng nhập trên máy này. Đăng nhập Agent Provider trong Settings, hoặc chọn provider khác ở đầu trang, rồi chạy tiếp.';
  if (/vượt ngân sách|quá thời gian|timeout|timed out/i.test(t)) return 'Agent dừng vì quá thời gian hoặc quá giới hạn của lượt chạy. Chạy tiếp để làm lại.';
  if (/bị từ chối quyền|vi phạm bảo mật/i.test(t)) return 'Agent bị dừng vì dùng thao tác không được phép. Chạy tiếp, hoặc chọn Agent Provider khác.';
  if (/dừng giữa chừng/i.test(t)) return 'Ứng dụng đã đóng khi Agent đang chạy. Chạy tiếp để hoàn thành báo cáo.';
  return null;
}

/** A capability in the Owner's words, and the filter "findings that lack it". */
export const capabilityName = (key) => (CAPABILITY_ROWS.find((c) => c.key === key) || {}).label || key;
export const missingLabel = (key) => { const n = capabilityName(key); return `Thiếu ${n.charAt(0).toLowerCase()}${n.slice(1)}`; };

// ───────────── What the user thinks of a finding ─────────────

/** SEO-OPS keeps opinions for this report and takes new ones; false = an older server, they stay on this computer. */
export const opinionsShared = (session) => sharedOpinions.canShare(session);
/** The opinion open on SEO-OPS for a finding: the version a new text of the user replaces. */
export const openOpinion = (session, uid) => sharedOpinions.openOn(session, uid);
/** Opinions and answers only this computer has, which SEO-OPS can take once the user agrees. */
export const opinionsToUpload = (session, auditState) => sharedOpinions.uploadable(session, auditState);
/** The audit file of this computer together with what SEO-OPS keeps. */
export const withOpinions = (session, auditState) => sharedOpinions.withOpinions(session, auditState);

/** Findings the user still has to settle, for the approval: a warning only. Readable before the audit file is. */
export function openOpinions(findings, session, state) {
  const g = opinionGroups(findings, session, state || withOpinions(session, { queue: [], audits: [], batches: [] }));
  return { objected: g.objected.size, result: g.result.size, total: new Set([...g.objected, ...g.result]).size };
}

/**
 * Where one finding stands between the user and the agent, from what is really stored: agreements come from SEO-OPS
 * (session.review_decisions, for this version only); objections and verification results from `withOpinions`: SEO-OPS,
 * and this computer's audit file for what is only here. `result` = the latest verification that answered an objection and still fits the text.
 */
export function opinionOf(f, session, state) {
  const agreed = ((session && session.review_decisions) || []).find((d) => d.decision === 'keep' && d.finding === f.uid && Number(d.revision) === f.revision) || null;
  const objection = ((state && state.queue) || []).find((q) => q.finding === f.uid) || null;
  const batch = ((state && state.batches) || [])[0] || null;
  const running = !!(state && state.running && objection && batch && batch.status === 'running' && (batch.items || []).includes(f.uid));
  const mine = ((state && state.audits) || []).filter((a) => a.finding === f.uid && a.objection && a.kind !== 'quality' && a.kind !== 'evidence').sort((a, b) => (a.at < b.at ? 1 : -1));
  const last = mine.find((a) => !a.superseded_by) || null;
  const stale = !!(last && !last.applied && last.base && last.base.revision != null && Number(last.base.revision) !== f.revision);
  const kept = !!(last && agreed && agreed.audit_ref === last.id);
  // Nothing to decide when the agent upheld an approved report: it already says so.
  const settled = !!last && last.verdict === 'upheld' && !!session && !!session.session && session.session.status === 'approved';
  const open = !!(last && !last.applied && !stale && !kept && !objection && !settled);
  return { agreed, objection, running, result: last, stale, kept, open, earlier: mine.filter((a) => a !== last && !a.opinion_ref), own: ((state && state.own) || []).find((q) => q.finding === f.uid) || null };
}

/** Filter of the list by what was decided; an option is offered only when it has findings. */
export const OPINIONS = Object.freeze([
  { key: 'objected', label: 'Có phản biện chưa xác minh' }, { key: 'result', label: 'Có kết quả xác minh chờ quyết định' },
  { key: 'agreed', label: 'Đã đồng ý' }, { key: 'withdrawn', label: 'Không dùng nữa' },
]);
export function opinionGroups(findings, session, state) {
  const out = { objected: new Set(), result: new Set(), agreed: new Set() };
  for (const f of findings) { const o = opinionOf(f, session, state); if (o.objection) out.objected.add(f.uid); if (o.open) out.result.add(f.uid); if (o.agreed) out.agreed.add(f.uid); }
  return out;
}

/** What a revision without changes already holds, in words; '' when nothing was written in it yet. */
export function keptInDraft(draft, findings, session, state) {
  const g = opinionGroups(findings, session, state);
  const k = (draft && draft.kept) || {};
  const decided = Math.max(k.decisions || 0, g.agreed.size);
  return [
    g.objected.size && `${g.objected.size} phản biện chưa xác minh`, g.result.size && `${g.result.size} kết quả xác minh chờ bạn chọn`,
    decided && `${decided} quyết định`, k.upheld && `${k.upheld} phản biện đã xác minh`, k.evidence && `${k.evidence} nguồn mới`,
  ].filter(Boolean).join(', ');
}

/** Findings taken out of the report: kept with their text and history, never counted as findings of the report. */
export function withdrawnOf(session) {
  return ((session && session.result && session.result.withdrawn) || []).map((w) => ({
    uid: `${w.section}/${w.key}`, id: w.id != null ? w.id : null, key: w.key, section: w.section, title: titleOf(w.statement), statement: w.statement || '', claim: CLAIM_BY[w.claim_type] ? w.claim_type : 'assumption',
    revision: Number(w.revision) || 1, confidence: null, missing: null, capabilities: [], refs: [], siteIds: [], withdrawn: true, withdrawnAt: w.withdrawn_at || null, withdrawnBy: w.withdrawn_by || null, withdrawnByName: w.withdrawn_by_name || null, withdrawnWhy: w.reason || null, restorable: w.restorable === true, raw: w,
  }));
}

/**
 * A report that is not waiting for approval. The one in use takes opinions and verification like any other; a decision
 * that changes it goes to a draft: a new one (revise), the one already waiting (draft), none while an agent writes the
 * next report (busy). Older and rejected reports are only read.
 */
export function approvedWay(session, cluster) {
  const r = (cluster && cluster.research) || {};
  const status = session && session.session && session.session.status;
  if (status === 'rejected') return { kind: 'rejected' };
  const snap = session && session.snapshot && session.snapshot.snapshot_ref;
  const current = r.current_snapshot && r.current_snapshot.snapshot_ref;
  if (!snap || snap !== current) return { kind: 'old' };
  if (r.open_session) return r.open_session.status === 'review' ? { kind: 'draft', ref: r.open_session.session_ref } : { kind: 'busy' };
  return { kind: 'revise', snapshot: snap };
}

/** Findings that cite this one: they stand on it, so they are named before it is taken out. */
export const dependentsOn = (f, findings) => findings.filter((x) => x.uid !== f.uid && x.refs.map(String).includes(f.uid));

export const VERDICTS = Object.freeze({
  upheld: { label: 'Agent giữ nguyên nhận định', tone: 'ok' }, revised: { label: 'Agent đề xuất sửa', tone: 'warn' },
  withdrawn: { label: 'Agent đề xuất không dùng', tone: 'warn' }, needs_evidence: { label: 'Chưa đủ bằng chứng để kết luận', tone: '' },
});

const EVENT = {
  created: 'Bản gốc của Agent', agent_submitted: 'Bản gốc của Agent', agent_resubmit: 'Agent viết lại', derived: 'Lấy từ báo cáo đã duyệt', agent_dropped: 'Agent bỏ khỏi báo cáo',
  review_kept: 'Đồng ý với phát hiện', review_skipped: 'Bỏ qua trong lần duyệt này', review_reopened: 'Mở lại để xem xét',
  opinion_saved: 'Ý kiến phản biện', verification_saved: 'Kết quả xác minh của Agent, chưa áp dụng', finding_restored: 'Đưa trở lại báo cáo',
};
/** One entry of a finding's history in the user's words: who changed what and why. */
export function historyEntry(x) {
  const a = x.audit || {};
  const byAgent = !!a.provider;
  const label = x.event === 'reaudit_withdrawn' ? (byAgent ? 'Không dùng nữa, theo kết quả xác minh' : 'Quyết định không dùng')
    : x.event === 'reaudit_revised' ? (a.decision_source === 'auto' ? 'Agent tự thu hẹp kết luận' : 'Cập nhật theo kết quả xác minh')
    : x.event === 'reaudit_upheld' ? 'Giữ nguyên sau khi xác minh' : x.event === 'opinion_closed' ? (a.close_reason === 'resolved' ? 'Ý kiến đã được xử lý' : 'Người viết rút lại ý kiến') : EVENT[x.event] || 'Cập nhật';
  // Someone else may have decided on another computer: a decision carries a name, what an Agent wrote by itself does not.
  const who = a.decision_source !== 'auto' && /^(?:opinion_|review_|reaudit_|finding_restored)/.test(x.event || '') ? x.actor_name || null : null;
  return { revision: x.revision, at: x.at || null, label, who, objection: a.objection || null, reason: a.reasoning || a.reason || null, statement: x.statement || '', claim: x.claim_type || null };
}

// ───────────── Tools that can supply missing data ─────────────

const TOOL_STATE = {
  data: ['Đã có dữ liệu trong báo cáo', 'ok'], files: ['Có file đã nhập, chưa vào báo cáo', 'info'], failed: ['Kết nối đang lỗi', 'warn'], connected: ['Đã kết nối, chưa có dữ liệu', 'info'],
  off: ['Kết nối đang tắt', ''], unknown: ['Chưa đọc được trạng thái', ''], file: ['Chưa có dữ liệu, nhận file', ''], document: ['Chưa có dữ liệu, nhận tài liệu', ''], none: ['Chưa kết nối', ''],
};
const TOOL_ORDER = Object.keys(TOOL_STATE);

/** Real state of one tool for one kind of data. A connection is a way to get data, never the data itself. */
export function toolState(tool, capability, unknown = false) {
  const c = tool.connection;
  const tag = c && c.tags && c.tags[capability];
  const state = tool.evidence[capability] ? 'data' : tool.files[capability] ? 'files' : c && c.active ? (tag && tag.state === 'failed' ? 'failed' : 'connected') : c && c.configured ? 'off'
    : tool.import ? 'file' : tool.document ? 'document' : unknown ? 'unknown' : 'none';
  return { state, label: TOOL_STATE[state][0], tone: TOOL_STATE[state][1], count: tool.evidence[capability] || tool.files[capability] || 0 };
}

/** The tools for the kinds of data a finding lacks: the ones that already have something first. */
export function toolTags(sources, capabilities) {
  if (!sources) return [];
  const byId = new Map(sources.tools.map((t) => [t.id, t]));
  const out = new Map();
  for (const cap of capabilities) for (const id of sources.by_capability[cap] || []) {
    const t = byId.get(id);
    const s = toolState(t, cap, sources.unknown);
    if (!out.has(id) || TOOL_ORDER.indexOf(s.state) < TOOL_ORDER.indexOf(out.get(id).state)) out.set(id, { id, name: t.name, capability: cap, ...s });
  }
  return [...out.values()].sort((a, b) => TOOL_ORDER.indexOf(a.state) - TOOL_ORDER.indexOf(b.state));
}

/** Is there data this finding can be judged on? Separate from whether any tool is connected. */
export function dataState(f, { blocked = {}, sufficiency = {}, known = true } = {}) {
  if (!known) return { ready: false, known: false, text: 'Chưa đọc được trạng thái dữ liệu.' };
  const s = sufficiency[f.uid];
  if (blocked[f.uid] || !s) return { ready: false, known: true, text: 'Chưa có dữ liệu nào trả lời được phát hiện này.' };
  const parts = [s.queries ? `${s.queries} truy vấn mẫu` : null, s.imports ? `${s.imports} bộ dữ liệu đã nhập` : null, s.linked_context ? `${s.linked_context} tài liệu của bạn` : null].filter(Boolean);
  return { ready: true, known: true, text: `Có ${parts.join(', ') || 'dữ liệu mẫu'}. Đủ để Agent đánh giá lại, chưa chắc đủ để kết luận.` };
}
