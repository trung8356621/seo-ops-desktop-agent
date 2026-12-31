/**
 * Nghiên cứu thị trường: what the screens derive from a report (pure; no React, no IPC). Findings, counts per claim
 * type and the review lifecycle stay in model.mjs; here only what the overview, the list and the approval add.
 */

import { CAPABILITY_ROWS, claimStats, findingsOf } from './model.mjs';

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

/** "Mở đầu: (1) … ; (2) …" as an opening line and its points, so a long conclusion can be read. The wording stays. */
export function statementParts(text) {
  const parts = String(text || '').split(/\s*(?=\(\d{1,2}\)\s)/).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 3) return { lead: String(text || ''), points: [] };
  const first = /^\(\d{1,2}\)\s/.test(parts[0]) ? '' : parts.shift();
  return { lead: first, points: parts.map((p) => p.replace(/^\(\d{1,2}\)\s*/, '').replace(/[;,]\s*(và)?\s*$/i, '')) };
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
    if (other) return { ref, type: 'finding', kind: 'Phát hiện khác', title: other.statement, uid: other.uid };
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
 * Role of a report for the cluster: used (websites work from it), waiting (to approve), old (replaced), closed
 * (rejected / cancelled) or running (no result yet).
 */
export function reportRole(session, current = null) {
  const status = session && session.session && session.session.status;
  if (!session || !session.result) return 'running';
  if (status === 'review') return 'waiting';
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
  const steps = (run.steps || []).map((s) => ({ id: s.id, label: STEP_TEXT[s.id] || s.label, state: s.status === 'retry' ? 'running' : s.status, detail: s.detail || null }));
  const now = steps.find((s) => s.state === 'running') || null;
  const running = !!run.running;
  return { running, state: running ? 'running' : run.status === 'running' ? 'failed' : run.status, steps, now, done: steps.filter((s) => ['done', 'skipped'].includes(s.state)).length, startedAt: run.started_at || null,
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
