'use strict';

/**
 * Market Research tool readiness (Desktop, advisory) — pure functions over data Desktop already has:
 *   - the session's gaps (backend): which finding needs which capability;
 *   - SEO-OPS API Connections (backend `tools` action): configured / active, never "verified" by itself;
 *   - Quick Audit checks and SERP evidence (Desktop audit state), imported datasets, External Context links.
 *
 * Colours: green = connected and verified by a real call (or evidence on hand), yellow = connected but untested,
 * new or last check failed, red = required by a finding and unavailable, gray = not required.
 * A finding that misses a capability is "blocked" for AI re-audit until suitable evidence exists: an API
 * connection alone never unlocks it.
 *
 * Tool readiness (the colour) and evidence sufficiency are separate: a verified tool says the connection returns
 * real data; the evidence it produced is a SAMPLE (a few queries, one location/device/moment) and never market-wide
 * coverage. Unlocking a finding means "there is something to audit with", not "the gap is closed".
 *
 * Server capability tags (shared API Capability & Evidence layer, `tools[].capability_tags`) take precedence over
 * this Desktop's own checks because every client of the owner sees them: verified → tool ready; declared/discovered →
 * not verified yet; failed → error with last_error; stale → re-check; unknown → fail closed (never "absent").
 * Trends evidence (SerpApi Google Trends via the shared layer) is relative interest 0–100, never volume.
 */

const C = require('./contract');
const { tagState } = require('./api-evidence');

/** Capabilities shown in the bar, in order. */
const BAR = Object.freeze(['web_search', 'web_fetch', 'serp_snapshot', 'keyword_volume_tool', 'competitor_traffic_tool', 'trend_tool', 'gsc', 'imported_research']);
/** Desktop import (Skills & Knowledge → Dữ liệu) dataset types that carry a capability's data. */
const IMPORT_TYPES = Object.freeze({ keyword_volume_tool: ['keywords', 'organic_positions'], competitor_traffic_tool: ['competitors'], serp_snapshot: ['serp'], imported_research: C.MARKET_DATASET_TYPES });
const SHORT = Object.freeze({ web_search: 'Tìm kiếm web', web_fetch: 'Đọc trang web', serp_snapshot: 'SERP', keyword_volume_tool: 'Volume từ khóa', competitor_traffic_tool: 'Traffic đối thủ', trend_tool: 'Xu hướng', gsc: 'GSC', imported_research: 'Dữ liệu nhập' });
const VERIFY_MAX_AGE_MS = 30 * 86400000;
/** Reuse window of stored evidence when the server gives no fresh_until (SERP 7 days, as on the server). */
const FRESH_DAYS = Object.freeze({ serp_snapshot: 7, trend_tool: 7 });

/** Is a stored evidence item still fresh enough to be reused instead of a new request? */
function isFresh(e, cap = 'serp_snapshot', now = Date.now()) {
  if (!e) return false;
  if (e.fresh_until) return Date.parse(e.fresh_until) > now;
  const t = Date.parse(e.retrieved_at || '');
  return !Number.isNaN(t) && now - t < (FRESH_DAYS[cap] || 7) * 86400000;
}

/** Evidence sufficiency for a capability: what the evidence on hand covers (never "complete" for SERP samples). */
function coverage(cap, { serp = [], trends = [], datasets = [], now = Date.now() } = {}) {
  const imports = datasets.filter((d) => d.eligible && (IMPORT_TYPES[cap] || []).includes(d.dataset_type));
  const items = cap === 'serp_snapshot' ? serp : cap === 'trend_tool' ? trends : [];
  const queries = [...new Set(items.map((e) => String(e.query || '').toLowerCase()).filter(Boolean))];
  const stale = items.filter((e) => !isFresh(e, cap, now)).length;
  if (!queries.length && !imports.length) return { level: 'none', queries: 0, imports: 0, stale: 0, note: 'Chưa có bằng chứng.' };
  const parts = [];
  if (queries.length && cap === 'trend_tool') parts.push(`Google Trends ${queries.length} truy vấn (${queries.slice(0, 3).map((q) => `"${q}"`).join(', ')}${queries.length > 3 ? ', …' : ''}): chỉ số quan tâm tương đối 0–100 trong một khu vực/giai đoạn, không phải volume`);
  else if (queries.length) parts.push(`mẫu SERP ${queries.length} truy vấn (${queries.slice(0, 3).map((q) => `"${q}"`).join(', ')}${queries.length > 3 ? ', …' : ''}), một vị trí/thiết bị/thời điểm`);
  if (imports.length) parts.push(`${imports.length} dataset nhập (snapshot tại ngày thu thập)`);
  const old = stale ? ` ${stale} bằng chứng đã quá hạn dùng lại (vẫn trích dẫn được kèm ngày lấy; lần sau sẽ lấy mới).` : '';
  return { level: 'sample', queries: queries.length, imports: imports.length, stale, note: `Bằng chứng mẫu: ${parts.join(' + ')}. Đủ để audit lại phát hiện, chưa đủ để kết luận cho toàn thị trường.${old}` };
}

/** finding (section/key) → requirement, from the backend gaps; and capability → required. */
function requirements(session) {
  const byFinding = new Map();
  const required = new Set();
  for (const g of (session && session.gaps) || []) {
    if (!g || !g.capability) continue;
    if (g.kind === 'missing_evidence' && g.id) {
      byFinding.set(String(g.id), { finding: String(g.id), capability: g.capability, gap_id: g.id, what: g.what || g.statement || null });
      required.add(g.capability);
    } else if (g.kind === 'capability_missing') required.add(g.capability);
  }
  return { byFinding, required };
}

/** Evidence on hand for a capability (not a connection: data a re-audit can actually cite). */
function evidenceFor(cap, { serp = [], trends = [], datasets = [] } = {}) {
  const refs = [];
  if (cap === 'serp_snapshot') for (const e of serp) if (e && e.ref) refs.push(e.ref);
  if (cap === 'trend_tool') for (const e of trends) if (e && e.ref) refs.push(e.ref);
  for (const d of datasets) if (d.eligible && (IMPORT_TYPES[cap] || []).includes(d.dataset_type)) refs.push(d.source_ref || d.id);
  return { available: refs.length > 0, refs };
}

/** Rows that provide a capability: declared by Market Research, or tagged for it by the shared capability layer. */
function connectionsFor(cap, tools) { return ((tools && tools.tools) || []).filter((t) => (t.capabilities || []).includes(cap) || !!tagState(t, cap)); }

/**
 * Bar items. `discovery` = MarketResearchService.discover() capability states (web tools, GSC, imports);
 * `checks` = Desktop Quick Audit checks per provider; `seen` = connection ids seen before (new connection detection).
 */
function readiness({ session = null, discovery = null, tools = null, toolsError = null, requirementsUnknown = false, checks = {}, serp = [], trends = [], datasets = [], links = {}, seen = {}, now = Date.now() }) {
  const req = requirements(session);
  const capState = new Map(((discovery && discovery.capabilities) || []).map((c) => [c.key, c]));
  const blocked = blockedFindings({ session, serp, trends, datasets, links });
  const configPath = (tools && tools.config_path) || '/seo/settings/api';
  return BAR.map((key) => {
    const def = C.CAPABILITIES[key] || { label: key };
    const required = req.required.has(key);
    const affected = [...blocked.values()].filter((b) => b.capability === key).length;
    const needing = [...req.byFinding.values()].filter((r) => r.capability === key).length;
    const conns = connectionsFor(key, tools).filter((t) => t.configured);
    const active = conns.filter((t) => t.active);
    const ev = evidenceFor(key, { serp, trends, datasets });
    const cs = capState.get(key);
    const cov = coverage(key, { serp, trends, datasets, now });
    const actions = [];
    const item = { key, label: def.label, short: SHORT[key] || key, required, affected, needing, connections: conns.map((t) => ({ provider: t.provider, label: t.label, active: !!t.active, status_label: t.status_label, usage_label: t.usage_label || null, quick_audit: !!t.quick_audit, is_new: !!(t.active && t.connection_id != null && seen[t.provider] !== t.connection_id) })) };
    const configure = (provider = null) => actions.push({ kind: 'configure', label: 'Cấu hình API Connection', path: provider ? ((connectionsFor(key, tools).find((t) => t.provider === provider) || {}).config_path || configPath) : (connectionsFor(key, tools)[0] || {}).config_path || configPath });
    if (IMPORT_TYPES[key]) actions.push({ kind: 'import', label: 'Nhập dữ liệu', dataset_types: IMPORT_TYPES[key] });
    let state; let detail; let toolVerified = false;
    if (key === 'web_search' || key === 'web_fetch') {
      const st = cs ? cs.status : 'unavailable';
      toolVerified = st === 'verified';
      state = st === 'verified' || st === 'available' ? 'green' : st === 'needs_probe' || st === 'untested' ? 'yellow' : required ? 'red' : 'gray';
      detail = cs ? cs.detail : 'Chưa có trạng thái công cụ web.';
    } else if (key === 'gsc') {
      const g = connectionsFor('gsc', tools)[0];
      state = g && g.active ? 'green' : g && g.configured ? 'yellow' : required ? 'red' : 'gray';
      detail = g ? `${g.label}: ${g.status_label}` : 'Backend kiểm tra GSC khi bắt đầu phiên.';
      if (!(g && g.active)) configure('google_search_console');
    } else if (key === 'imported_research') {
      state = ev.available ? 'green' : required ? 'red' : 'gray';
      detail = ev.available ? `${ev.refs.length} dataset đã nhập (snapshot, không phải API trực tiếp).` : 'Chưa có dataset SEO đã nhập cho cụm.';
    } else if (key === 'trend_tool') {
      // Only the shared capability layer knows a Trends connection (SerpApi Google Trends). Its tag is the truth:
      // declared/discovered = adapter can call it, plan not proven; verified = a contract-checked request succeeded.
      const tr = active.map((t) => ({ t, tag: tagState(t, 'trend_tool') })).find((x) => x.tag);
      const tag = tr ? tr.tag : null;
      toolVerified = !!tag && tag.state === 'verified';
      if (tr && tr.t.quick_audit) actions.push({ kind: 'quick_audit', label: 'Quick Audit (agent)', provider: tr.t.provider });
      if (toolVerified || ev.available) {
        state = 'green';
        detail = `${toolVerified ? `Công cụ: ${tr.t.label} Google Trends đã được SEO-OPS xác minh${tag.verified_at ? ` ${String(tag.verified_at).slice(0, 16).replace('T', ' ')}` : ''}.` : 'Công cụ: chưa xác minh; xanh nhờ bằng chứng đã có.'} ${ev.available ? cov.note : 'Phiên này chưa có bằng chứng xu hướng: chạy Quick Audit (agent) để lấy.'}`;
      } else if (tag && tag.state === 'unknown') {
        state = 'unknown';
        detail = 'SEO-OPS không đọc được trạng thái chức năng của kết nối lúc này: chưa xác định (không có nghĩa là không có). Bấm Làm mới.';
      } else if (tag && tag.state === 'failed') {
        state = 'yellow';
        detail = `${tr.t.label} Google Trends: lần gọi gần nhất lỗi (${tag.last_error || 'không rõ'}).`;
      } else if (tag) {
        state = 'yellow';
        detail = `${tr.t.label} có Google Trends theo tài liệu (${tag.state === 'stale' ? 'xác minh đã cũ, cần kiểm tra lại' : 'chưa xác minh trên gói hiện tại'}). Quick Audit (agent) có thể thử 1 truy vấn; kết quả là chỉ số tương đối 0–100, không phải volume.`;
      } else if (toolsError) {
        state = required ? 'yellow' : 'gray';
        detail = `Không đọc được API Connections từ SEO-OPS lúc này (${toolsError.message}). Trạng thái chưa xác định; bấm Làm mới.`;
      } else {
        state = required ? 'red' : 'gray';
        detail = 'SEO-OPS chưa có kết nối xu hướng (Google Trends) được khai báo. Gắn bối cảnh ngoài có dữ liệu xu hướng cho phát hiện cần nó.';
      }
    } else {
      const qa = active.find((t) => t.quick_audit);
      const check = qa ? checks[qa.provider] : null;
      const tag = qa ? tagState(qa, key) : null;
      const same = !!(check && qa && check.connection_id === qa.connection_id);
      const fresh = (t) => !!t && now - Date.parse(t) < VERIFY_MAX_AGE_MS;
      // Tool readiness: a real search that returned data (last_ok_at) or a passed "Kiểm tra kết nối" (free account read).
      // Neither is evidence: findings unlock only on stored SERP evidence (ev.available).
      const searched = same && fresh(check.last_ok_at);
      const connOk = same && check.connection && check.connection.ok && fresh(check.connection.at);
      // Shared tag first (every client sees it); this Desktop's own checks only when the server has no verdict.
      const serverVerified = !!tag && tag.state === 'verified';
      const serverFailed = !!tag && tag.state === 'failed';
      const verified = serverVerified || (!serverFailed && (searched || connOk));
      const failed = serverFailed || (same && ((check.last && !check.last.ok && !(check.last_ok_at && check.last.at && check.last_ok_at >= check.last.at)) || (check.connection && !check.connection.ok)));
      if (qa) actions.push({ kind: 'connection_check', label: 'Kiểm tra kết nối', provider: qa.provider }, { kind: 'quick_audit', label: 'Quick Audit (agent)', provider: qa.provider });
      toolVerified = verified;
      if (verified || ev.available) {
        state = 'green';
        detail = `${verified ? (serverVerified ? `Công cụ: ${qa.label} đã được SEO-OPS xác minh (dùng chung cho mọi máy)${tag.verified_at ? ` ${String(tag.verified_at).slice(0, 16).replace('T', ' ')}` : ''}.` : searched ? `Công cụ: ${qa.label} đã trả dữ liệu SERP thật ${String(check.last_ok_at).slice(0, 16).replace('T', ' ')}.` : `Công cụ: ${qa.label} qua Kiểm tra kết nối ${String(check.connection.at).slice(0, 16).replace('T', ' ')}.`) : toolsError ? `Công cụ: không đọc được API Connections từ SEO-OPS lúc này (${toolsError.message}); xanh nhờ bằng chứng đã có.` : 'Công cụ: chưa kiểm chứng trực tiếp; trạng thái xanh nhờ bằng chứng đã có.'} ${ev.available ? cov.note : 'Phiên này chưa có bằng chứng SERP: kết nối hoạt động không mở khóa phát hiện; chạy Quick Audit (agent) để lấy bằng chứng.'}`;
      } else if (tag && tag.state === 'unknown') {
        state = 'unknown';
        detail = `${qa.label}: SEO-OPS không đọc được trạng thái chức năng lúc này. Chưa xác định (không có nghĩa là không có); bấm Làm mới.`;
      } else if (active.length) {
        state = 'yellow';
        detail = failed ? `${qa.label}: lần kiểm tra gần nhất lỗi (${(serverFailed ? tag.last_error : check.connection && !check.connection.ok ? check.connection.error : check.last && check.last.error) || 'không rõ'}). Thử lại sau hoặc kiểm tra cấu hình.`
          : tag && tag.state === 'stale' ? `${qa.label}: xác minh trên SEO-OPS đã cũ (quá 30 ngày). Bấm Kiểm tra kết nối hoặc chạy Quick Audit (agent) để kiểm tra lại.`
          : qa ? `${qa.label} đã kết nối nhưng chưa kiểm chứng: bấm Kiểm tra kết nối (miễn phí) hoặc chạy Quick Audit (agent, tối đa 3 lượt).`
            : `${active.map((t) => t.label).join(', ')} đã kết nối; Desktop chưa có lệnh kiểm chứng cho provider này nên chưa coi là đã xác minh.`;
      } else if (conns.length) {
        state = 'yellow';
        detail = `${conns.map((t) => `${t.label} (${t.status_label})`).join(', ')}: đã cấu hình nhưng chưa hoạt động.`;
        configure(conns[0].provider);
      } else if (toolsError) {
        state = required ? 'yellow' : 'gray';
        detail = `Không đọc được API Connections từ SEO-OPS lúc này (${toolsError.message}). Trạng thái chưa xác định; bấm Làm mới.`;
      } else {
        state = required ? 'red' : 'gray';
        detail = key === 'trend_tool' ? 'SEO-OPS chưa có kết nối xu hướng (Google Trends). Gắn bối cảnh ngoài có dữ liệu xu hướng cho phát hiện cần nó.' : 'Chưa có API Connection nào cung cấp chức năng này.';
        if (key !== 'trend_tool') configure();
      }
    }
    if (!required && state === 'red') state = 'gray';
    // Requirements unreadable (session not loaded): "not required" would be a guess → unknown.
    if (requirementsUnknown && state === 'gray') { state = 'unknown'; detail = `Chưa đọc được phiên nghiên cứu nên chưa biết phát hiện nào cần chức năng này. ${detail}`; }
    const tagRow = conns.map((t) => tagState(t, key)).find(Boolean) || null;
    return { ...item, state, detail, tool_verified: toolVerified, server_tag: tagRow ? { state: tagRow.state, verified_at: tagRow.verified_at, last_error: tagRow.last_error, operations: tagRow.operations } : null, coverage: cov, evidence: ev.refs.slice(0, 20), actions };
  });
}

/** Missing-evidence findings whose capability has no evidence yet: AI re-audit stays off for them. */
function blockedFindings({ session, serp = [], trends = [], datasets = [], links = {} }) {
  const out = new Map();
  for (const r of requirements(session).byFinding.values()) {
    const ev = evidenceFor(r.capability, { serp, trends, datasets });
    const linked = (links[r.finding] || []).filter(Boolean);
    if (ev.available || linked.length) continue;
    const def = C.CAPABILITIES[r.capability] || { label: r.capability };
    out.set(r.finding, { ...r, label: def.label, short: SHORT[r.capability] || r.capability, import_types: IMPORT_TYPES[r.capability] || [], message: `Cần ${def.label}${r.what ? ` — ${r.what}` : ''}. Audit lại bằng AI chưa có ích khi chưa có dữ liệu này.` });
  }
  return out;
}

/** Up to n queries for a Quick Audit: the cluster's top GSC queries by impressions (input snapshot). */
function suggestQueries(input, n = 3) {
  const sum = new Map();
  for (const s of (input && input.sites) || []) {
    const lists = s && s.gsc && s.gsc.queries && s.gsc.queries.lists;
    for (const q of (lists && lists.top_impressions) || []) {
      const k = String(q.query || q.q || '').trim().toLowerCase();
      if (k && k.length <= 120) sum.set(k, (sum.get(k) || 0) + (Number(q.impressions) || 0));
    }
  }
  return [...sum.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([q]) => q);
}

module.exports = { BAR, IMPORT_TYPES, coverage, isFresh, requirements, evidenceFor, readiness, blockedFindings, suggestQueries };
