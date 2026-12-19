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
 */

const C = require('./contract');

/** Capabilities shown in the bar, in order. */
const BAR = Object.freeze(['web_search', 'web_fetch', 'serp_snapshot', 'keyword_volume_tool', 'competitor_traffic_tool', 'trend_tool', 'gsc', 'imported_research']);
/** Desktop import (Skills & Knowledge → Dữ liệu) dataset types that carry a capability's data. */
const IMPORT_TYPES = Object.freeze({ keyword_volume_tool: ['keywords', 'organic_positions'], competitor_traffic_tool: ['competitors'], serp_snapshot: ['serp'], imported_research: C.MARKET_DATASET_TYPES });
const SHORT = Object.freeze({ web_search: 'Tìm kiếm web', web_fetch: 'Đọc trang web', serp_snapshot: 'SERP', keyword_volume_tool: 'Volume từ khóa', competitor_traffic_tool: 'Traffic đối thủ', trend_tool: 'Xu hướng', gsc: 'GSC', imported_research: 'Dữ liệu nhập' });
const VERIFY_MAX_AGE_MS = 30 * 86400000;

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
function evidenceFor(cap, { serp = [], datasets = [] } = {}) {
  const refs = [];
  if (cap === 'serp_snapshot') for (const e of serp) if (e && e.ref) refs.push(e.ref);
  for (const d of datasets) if (d.eligible && (IMPORT_TYPES[cap] || []).includes(d.dataset_type)) refs.push(d.source_ref || d.id);
  return { available: refs.length > 0, refs };
}

function connectionsFor(cap, tools) { return ((tools && tools.tools) || []).filter((t) => (t.capabilities || []).includes(cap)); }

/**
 * Bar items. `discovery` = MarketResearchService.discover() capability states (web tools, GSC, imports);
 * `checks` = Desktop Quick Audit checks per provider; `seen` = connection ids seen before (new connection detection).
 */
function readiness({ session = null, discovery = null, tools = null, checks = {}, serp = [], datasets = [], links = {}, seen = {}, now = Date.now() }) {
  const req = requirements(session);
  const capState = new Map(((discovery && discovery.capabilities) || []).map((c) => [c.key, c]));
  const blocked = blockedFindings({ session, serp, datasets, links });
  const configPath = (tools && tools.config_path) || '/seo/settings/api';
  return BAR.map((key) => {
    const def = C.CAPABILITIES[key] || { label: key };
    const required = req.required.has(key);
    const affected = [...blocked.values()].filter((b) => b.capability === key).length;
    const needing = [...req.byFinding.values()].filter((r) => r.capability === key).length;
    const conns = connectionsFor(key, tools).filter((t) => t.configured);
    const active = conns.filter((t) => t.active);
    const ev = evidenceFor(key, { serp, datasets });
    const cs = capState.get(key);
    const actions = [];
    const item = { key, label: def.label, short: SHORT[key] || key, required, affected, needing, connections: conns.map((t) => ({ provider: t.provider, label: t.label, active: !!t.active, status_label: t.status_label, usage_label: t.usage_label || null, quick_audit: !!t.quick_audit, is_new: !!(t.active && t.connection_id != null && seen[t.provider] !== t.connection_id) })) };
    const configure = (provider = null) => actions.push({ kind: 'configure', label: 'Cấu hình API Connection', path: provider ? ((connectionsFor(key, tools).find((t) => t.provider === provider) || {}).config_path || configPath) : (connectionsFor(key, tools)[0] || {}).config_path || configPath });
    if (IMPORT_TYPES[key]) actions.push({ kind: 'import', label: 'Nhập dữ liệu', dataset_types: IMPORT_TYPES[key] });
    let state; let detail;
    if (key === 'web_search' || key === 'web_fetch') {
      const st = cs ? cs.status : 'unavailable';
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
    } else {
      const qa = active.find((t) => t.quick_audit);
      const check = qa ? checks[qa.provider] : null;
      const verified = !!(check && check.last_ok_at && check.connection_id === qa.connection_id && now - Date.parse(check.last_ok_at) < VERIFY_MAX_AGE_MS);
      const failed = !!(check && check.last && !check.last.ok && check.connection_id === qa.connection_id);
      if (qa) actions.push({ kind: 'quick_audit', label: 'Quick Audit', provider: qa.provider });
      if (verified || ev.available) {
        state = 'green';
        detail = verified ? `${qa.label}: Quick Audit thành công ${String(check.last_ok_at).slice(0, 16).replace('T', ' ')}${ev.refs.length ? ` · ${ev.refs.length} bằng chứng trong phiên` : ''}.` : `Có ${ev.refs.length} bằng chứng nhập/đã lấy (${ev.refs.slice(0, 3).join(', ')}).`;
      } else if (active.length) {
        state = 'yellow';
        detail = failed ? `${qa.label}: Quick Audit gần nhất lỗi (${check.last.error || 'không rõ'}). Thử lại sau hoặc kiểm tra cấu hình.`
          : qa ? `${qa.label} đã kết nối nhưng chưa kiểm chứng: chạy Quick Audit (1–3 truy vấn) để xác nhận dữ liệu thật.`
            : `${active.map((t) => t.label).join(', ')} đã kết nối; Desktop chưa có lệnh kiểm chứng cho provider này nên chưa coi là đã xác minh.`;
      } else if (conns.length) {
        state = 'yellow';
        detail = `${conns.map((t) => `${t.label} (${t.status_label})`).join(', ')}: đã cấu hình nhưng chưa hoạt động.`;
        configure(conns[0].provider);
      } else {
        state = required ? 'red' : 'gray';
        detail = key === 'trend_tool' ? 'SEO-OPS chưa có kết nối xu hướng (Google Trends). Gắn bối cảnh ngoài có dữ liệu xu hướng cho phát hiện cần nó.' : 'Chưa có API Connection nào cung cấp chức năng này.';
        if (key !== 'trend_tool') configure();
      }
    }
    if (!required && state === 'red') state = 'gray';
    return { ...item, state, detail, evidence: ev.refs.slice(0, 20), actions };
  });
}

/** Missing-evidence findings whose capability has no evidence yet: AI re-audit stays off for them. */
function blockedFindings({ session, serp = [], datasets = [], links = {} }) {
  const out = new Map();
  for (const r of requirements(session).byFinding.values()) {
    const ev = evidenceFor(r.capability, { serp, datasets });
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

module.exports = { BAR, IMPORT_TYPES, requirements, evidenceFor, readiness, blockedFindings, suggestQueries };
