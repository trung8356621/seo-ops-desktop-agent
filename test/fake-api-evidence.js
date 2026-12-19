'use strict';

/**
 * Fake shared API Capability & Evidence layer (workflow `api-evidence`, api-evidence.api.v1) for unit tests and the
 * Electron E2E. Mirrors the backend (addons search-intelligence ApiEvidence*, commit 1aa55c2) closely enough for
 * Desktop: fingerprinted reuse of fresh evidence (any client), a daily cap per provider (quota guard refuses before
 * any request with api_quota_exceeded / 429), capability tags (declared → verified / failed), discovery task and a
 * single proposal post, light/payload evidence listing and recovery of Desktop SERP evidence.
 * It shares the SerpApi connection and credits with the market-research fake (`mr.tools`). No real API is called.
 */

const crypto = require('node:crypto');

const API = 'api-evidence.api.v1';
const DAY = 86400000;
const TAXONOMY = {
  serp_snapshot: { label: 'Ảnh chụp SERP', kind: 'direct', market_research: 'serp_snapshot' },
  trend_tool: { label: 'Google Trends / xu hướng (chỉ số tương đối 0–100, không phải volume)', kind: 'direct', market_research: 'trend_tool' },
  keyword_volume_tool: { label: 'Volume từ khóa', kind: 'direct', market_research: 'keyword_volume_tool' },
  competitor_traffic_tool: { label: 'Traffic/authority đối thủ', kind: 'direct', market_research: 'competitor_traffic_tool' },
  keyword_ideas: { label: 'Gợi ý từ khóa', kind: 'indirect', market_research: null },
  competitor_discovery: { label: 'Đối thủ xuất hiện trên SERP', kind: 'indirect', market_research: null },
  gsc: { label: 'Google Search Console (nội bộ)', kind: 'direct', market_research: 'gsc' },
};
const DECLARED = [
  { capability: 'serp_snapshot', operation: 'google', requests: 1, doc_url: 'https://serpapi.com/search-api', note: 'Google Search.' },
  { capability: 'trend_tool', operation: 'google_trends:TIMESERIES', requests: 1, doc_url: 'https://serpapi.com/google-trends-api', note: 'Interest over time (0–100).' },
  { capability: 'trend_tool', operation: 'google_trends:RELATED_QUERIES', requests: 1, doc_url: 'https://serpapi.com/google-trends-api', note: 'Related queries.' },
  { capability: 'keyword_ideas', operation: 'google_autocomplete', requests: 1, doc_url: 'https://serpapi.com/google-autocomplete-api', note: 'Autocomplete.' },
  { capability: 'keyword_ideas', operation: 'derived:serp_related', requests: 0, doc_url: null, note: 'Derived.' },
  { capability: 'competitor_discovery', operation: 'derived:serp_domains', requests: 0, doc_url: null, note: 'Derived.' },
];

function sha(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function norm(q) { return String(q || '').trim().toLowerCase().replace(/\s+/g, ' '); }

/**
 * @param {object} o
 * @param {object} o.mr market-research fake state (`tools.serpapi`, `tools.credits`, `tools.searches`, `tools.failSerp`)
 */
function createApiEvidenceFake({ mr, now = () => Date.now() } = {}) {
  const state = {
    enabled: true, // false → workflow 404 workflow_unavailable (older backend)
    down: false, // true → 503 (backend temporarily unreadable)
    dailyCap: 30, owner: 1,
    evidence: [], ledger: [], tags: new Map(), discovery: null, proposals: [], calls: [],
    failTrends: false, // the plan does not include Google Trends → non-transient failure, tag failed
    connectionUpdatedAt: null,
  };
  const iso = (t = now()) => new Date(t).toISOString();
  const ok = (body) => ({ status: 200, body: { api: API, ...body } });
  const err = (status, code, message, details = null) => ({ status, body: { api: API, error: { code, message, ...(details ? { details } : {}) } } });
  const conn = () => mr.tools.serpapi;
  const connRef = () => `serp:${conn().connection_id}`;
  const usedToday = () => state.ledger.filter((l) => l.outcome !== 'refused' && now() - Date.parse(l.at) < DAY).reduce((a, l) => a + l.requests, 0);

  function syncDeclared() {
    if (!conn().configured) return;
    for (const d of DECLARED) {
      const k = `${connRef()}|${d.capability}|${d.operation}`;
      if (!state.tags.has(k)) state.tags.set(k, { connection_ref: connRef(), provider: 'serpapi', capability: d.capability, operation: d.operation, state: 'declared', source: 'adapter', verified_at: null, evidence_ref: null, last_error: null, checked_at: null, reason: null, doc_url: d.doc_url });
    }
  }
  function present(t) {
    const stale = t.state === 'verified' && t.verified_at && now() - Date.parse(t.verified_at) > 30 * DAY;
    return { ...t, effective_state: stale ? 'stale' : t.state, label: (TAXONOMY[t.capability] || {}).label || t.capability, derived: t.operation.startsWith('derived:'), market_research_capability: (TAXONOMY[t.capability] || {}).market_research || null };
  }
  function tagList() { syncDeclared(); return [...state.tags.values()].filter((t) => t.connection_ref === connRef()).map(present); }
  /** MR `tools` rows: capability_tags (effective state), as MarketResearchToolAccess::capabilityTags. */
  function toolTags(provider) {
    if (state.down) return [{ capability: '*', operation: '', state: 'unknown', source: null, verified_at: null, evidence_ref: null, last_error: null }];
    if (provider !== 'serpapi' || !conn().configured) return [];
    return tagList().map((t) => ({ capability: t.capability, operation: t.operation, state: t.effective_state, source: t.source, verified_at: t.verified_at, evidence_ref: t.evidence_ref, last_error: t.last_error }));
  }
  function recordCheck(capability, operation, okk, ref, error, transient = false) {
    syncDeclared();
    const t = state.tags.get(`${connRef()}|${capability}|${operation}`);
    if (!t) return;
    t.checked_at = iso();
    if (okk) Object.assign(t, { state: 'verified', source: 'quick_audit', verified_at: iso(), evidence_ref: ref, last_error: null });
    else if (transient) t.last_error = error;
    else Object.assign(t, { state: 'failed', last_error: error });
  }
  function presentEvidence(e, withPayload) {
    const { payload, ...rest } = e;
    return { ...rest, fresh: Date.parse(e.fresh_until) > now(), ...(withPayload ? { payload } : {}) };
  }
  function findFresh(fp) { return state.evidence.filter((e) => e.fingerprint === fp && Date.parse(e.fresh_until) > now()).sort((a, b) => b.retrieved_at.localeCompare(a.retrieved_at))[0] || null; }

  /** Shared run: dedupe → reuse → quota guard → one request per remaining item → persist. */
  function run({ capability, operation, prefix, queries, config, input, fetch }) {
    if (!conn().active) return err(409, 'tool_not_connected', 'SerpApi chưa được kết nối hoặc đang tắt trong API Connections của SEO-OPS.');
    const items = [...new Set((queries || []).map((q) => String(q).trim()).filter(Boolean))];
    if (!items.length || items.length > 3) return err(422, 'queries_invalid', 'Cần 1–3 truy vấn.');
    const fp = (q) => sha(`serpapi|${operation}|${JSON.stringify({ q: norm(q), ...config })}`);
    const reuse = {}; const live = [];
    for (const q of items) { const hit = input.force_refresh ? null : findFresh(fp(q)); if (hit) reuse[q] = hit; else live.push(q); }
    const plan = {
      provider: 'serpapi', label: 'SerpApi', connection_id: conn().connection_id, connection_ref: connRef(), capability, operation, queries: items, requests: live.length,
      reuse: Object.entries(reuse).map(([q, e]) => ({ query: q, ref: e.ref, retrieved_at: e.retrieved_at, fresh_until: e.fresh_until })),
      config: { engine: operation.split(':')[0], ...config }, credits_remaining: mr.tools.credits, plan_label: 'Free', usage_checked: true,
      budget: { daily_cap: state.dailyCap, used_today: usedToday() },
    };
    if (input.dry_run === true || input.dry_run === '1') {
      plan.budget.allowed = plan.budget.used_today + live.length <= state.dailyCap && mr.tools.credits >= live.length;
      return ok({ dry_run: true, plan });
    }
    if (live.length) {
      const reason = usedToday() + live.length > state.dailyCap ? 'daily_cap' : mr.tools.credits < live.length ? 'provider_credits' : null;
      if (reason) {
        state.ledger.push({ at: iso(), provider: 'serpapi', operation, requests: 0, outcome: 'refused', note: reason, consumer_ref: input.consumer_ref || null });
        return err(429, 'api_quota_exceeded', reason === 'daily_cap' ? `Vượt giới hạn ${state.dailyCap} lượt/ngày cho serpapi (đã dùng ${usedToday()}).` : `Nhà cung cấp chỉ còn ${mr.tools.credits} lượt, cần ${live.length}.`, { reason, daily_cap: state.dailyCap, used_today: usedToday(), requested: live.length });
      }
    }
    const results = {};
    let used = 0;
    for (const q of live) {
      used++;
      mr.tools.searches++;
      const r = fetch(q);
      const retrieved = iso();
      if (r.ok) {
        mr.tools.credits--;
        const ref = `${prefix}-${sha(`${r.evidence.provenance.search_id}|${q}|${retrieved}`).slice(0, 8)}`;
        const fresh = iso(now() + 7 * DAY);
        const ev = { ref, retrieved_at: retrieved, ...r.evidence, fresh_until: fresh };
        state.evidence.push({ ref, capability, provider: 'serpapi', operation, connection_ref: connRef(), contract: r.evidence.contract, fingerprint: fp(q), query: norm(q), config: { gl: config.gl, hl: config.hl, device: config.device }, provider_request_id: r.evidence.provenance.search_id, origin: 'live', requests_used: 1, created_via: input.created_via || 'api-evidence', consumer_ref: input.consumer_ref || input.session_ref || null, retrieved_at: retrieved, fresh_until: fresh, payload: ev });
        state.ledger.push({ at: retrieved, provider: 'serpapi', operation, requests: 1, outcome: 'used', evidence_ref: ref, consumer_ref: input.consumer_ref || null });
        recordCheck(capability, operation, true, ref, null);
        results[q] = { query: q, ok: true, reused: false, status: 'success_found', http_status: 200, error: null, duration_ms: 900, ref, evidence: ev };
      } else {
        state.ledger.push({ at: retrieved, provider: 'serpapi', operation, requests: 1, outcome: 'failed', note: r.error, consumer_ref: input.consumer_ref || null });
        recordCheck(capability, operation, false, null, r.error, !!r.transient);
        results[q] = { query: q, ok: false, reused: false, status: r.status, http_status: r.http_status, error: r.error, duration_ms: 5, ref: null, evidence: null };
      }
    }
    for (const [q, e] of Object.entries(reuse)) results[q] = { query: q, ok: true, reused: true, status: 'success_found', http_status: null, error: null, duration_ms: 0, ref: e.ref, evidence: { ref: e.ref, retrieved_at: e.retrieved_at, fresh_until: e.fresh_until, ...e.payload } };
    const ordered = items.map((q) => results[q]);
    return ok({ dry_run: false, plan, ran_at: iso(), requests_used: used, reused: Object.keys(reuse).length, credits_after: mr.tools.credits, results: ordered, refs: ordered.map((r) => r.ref).filter(Boolean) });
  }

  function serpFetch(config) {
    return (q) => {
      if (mr.tools.failSerp) return { ok: false, status: 'invalid_credentials', http_status: 401, error: 'Invalid API key. api_key=[redacted]' };
      const sid = `fake${mr.tools.searches}`;
      const ran = iso();
      const feature = (label, on, sample = []) => (on ? { label, status: 'present', count: sample.length || 1, sample } : { label, status: 'not_observed' });
      return { ok: true, evidence: {
        contract: 'seo-ops.market-research-serp-evidence.v1', query: q, config: { engine: 'google', ...config },
        provenance: { provider: 'serpapi', search_id: sid, status: 'Success', created_at: ran, processed_at: ran, google_url: `https://www.google.com.vn/search?q=${encodeURIComponent(q)}&gl=vn&hl=vi`, json_endpoint: `https://serpapi.com/searches/${sid}.json` },
        search_information: { total_results: 120000, query_displayed: q },
        organic: [{ position: 1, title: 'Xưởng may balo A', link: 'https://xuong-a.example.vn/balo', domain: 'xuong-a.example.vn', snippet: 'May balo theo yêu cầu' }, { position: 2, title: 'Balo B trên sàn', link: 'https://shopee.vn/balo-b', domain: 'shopee.vn' }],
        organic_count: 2,
        features: { ads: feature('Quảng cáo (Ads)', false), local_results: feature('Local Pack / bản đồ', true, ['Xưởng C · Q.12']), related_questions: feature('People Also Ask', true, ['May balo giá bao nhiêu?']), ai_overview: feature('AI Overview', false) },
        present_unparsed: ['popular_products'],
        limits: 'Một truy vấn, một vị trí/thiết bị, một thời điểm.',
      } };
    };
  }

  function trendFetch(config) {
    return (q) => {
      if (state.failTrends) return { ok: false, status: 'invalid_request', http_status: 400, error: 'Google Trends is not included in your plan.' };
      const sid = `faketrd${mr.tools.searches}`;
      const prov = { provider: 'serpapi', search_id: sid, status: 'Success', json_endpoint: `https://serpapi.com/searches/${sid}.json` };
      const base = { contract: 'seo-ops.api-evidence-trends.v1', data_type: config.data_type, query: q, config: { engine: 'google_trends', ...config }, provenance: prov, unit: 'relative_interest_0_100', limits: 'Google Trends là chỉ số quan tâm tương đối 0–100; không phải volume.' };
      if (config.data_type === 'RELATED_QUERIES') return { ok: true, evidence: { ...base, related_queries: { top: [{ query: `${q} giá rẻ`, value: '100', extracted_value: 100 }, { query: `${q} đẹp`, value: '62', extracted_value: 62 }], rising: [{ query: `${q} in logo`, value: '+250%', extracted_value: 250 }] } } };
      const months = ['Jan 2026', 'Feb 2026', 'Mar 2026', 'Apr 2026', 'May 2026', 'Jun 2026', 'Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec 2026'];
      const vals = [40, 38, 45, 52, 60, 71, 100, 88, 64, 50, 47, 43];
      return { ok: true, evidence: { ...base, timeline: months.map((d, i) => ({ date: d, timestamp: String(1767225600 + i * 2592000), values: { [q]: vals[i] }, partial: i === 11 })), averages: [{ query: q, value: 58 }] } };
    };
  }

  function handle(action, method, body = {}) {
    state.calls.push({ action, method, at: iso() });
    if (!state.enabled) return { status: 404, body: { error: { code: 'workflow_unavailable', message: 'No Native Manager workflow provider is installed.' } } };
    if (state.down) return err(503, 'api_evidence_failed', 'API Evidence lỗi cục bộ.');
    const ACTIONS = { capabilities: 'GET', 'discovery-task': 'GET', evidence: 'GET', aggregate: 'GET', quota: 'GET', 'capability-propose': 'POST', serp: 'POST', engine: 'POST', recover: 'POST' };
    if (!ACTIONS[action]) return err(404, 'unknown_action', 'Unknown api-evidence action.');
    if (ACTIONS[action] !== method) return err(405, 'method_not_allowed', ACTIONS[action] === 'POST' ? 'Use POST.' : 'Use GET.');
    const flag = (v) => v === true || v === '1' || v === 'true' || v === 1;
    switch (action) {
      case 'capabilities': {
        const c = conn();
        const discovery = { due: !state.discovery || (state.connectionUpdatedAt && state.connectionUpdatedAt > state.discovery.at), reason: !state.discovery ? 'never_run' : 'fresh', last_run_at: state.discovery ? state.discovery.at : null, last_result: state.discovery ? state.discovery.result : null };
        if (state.discovery && discovery.due) discovery.reason = 'connection_changed';
        return ok({ contract: 'seo-ops.api-capabilities.v1', states: ['declared', 'discovered', 'verified', 'failed', 'stale', 'unknown'], taxonomy: TAXONOMY, connections: [{ connection_ref: c.connection_id ? connRef() : 'serp:0', provider: 'serpapi', configured: !!c.configured, active: !!c.active, status: c.active ? 'active' : 'inactive', updated_at: state.connectionUpdatedAt, capabilities: c.configured ? tagList() : [], discovery: c.configured ? discovery : null }], checked_at: iso() });
      }
      case 'discovery-task': {
        if (body.connection_ref !== connRef()) return err(404, 'connection_not_found', 'Không có kết nối này.');
        const caps = handle('capabilities', 'GET', {}).body.connections[0];
        return ok({ contract: 'seo-ops.api-capability-discovery-task.v1', connection_ref: connRef(), provider: 'serpapi', status: caps.discovery, declared: DECLARED, current: tagList(), documentation: ['https://serpapi.com/search-api', 'https://serpapi.com/google-trends-api', 'https://serpapi.com/google-autocomplete-api'], taxonomy: TAXONOMY, proposal_schema: {}, rules: ['Read only public documentation or metadata. Do not call the provider API: discovery spends no quota.', 'Post once (capability-propose), even with zero proposals.'] });
      }
      case 'capability-propose': {
        if (body.connection_ref !== connRef()) return err(404, 'connection_not_found', 'Không có kết nối này.');
        const accepted = []; const rejected = [];
        (body.proposals || []).forEach((p, i) => {
          if (!TAXONOMY[p.capability]) return rejected.push({ index: i, code: 'unknown_capability' });
          if (!p.operation || String(p.operation).startsWith('derived:') || /\//.test(p.operation)) return rejected.push({ index: i, code: 'invalid_operation' });
          if (!p.reason) return rejected.push({ index: i, code: 'reason_required' });
          syncDeclared();
          const k = `${connRef()}|${p.capability}|${p.operation}`;
          const t = state.tags.get(k);
          if (!t) state.tags.set(k, { connection_ref: connRef(), provider: 'serpapi', capability: p.capability, operation: p.operation, state: 'discovered', source: 'agent', verified_at: null, evidence_ref: null, last_error: null, checked_at: iso(), reason: p.reason, doc_url: p.doc_url || null });
          else if (t.state === 'declared') Object.assign(t, { state: 'discovered', source: 'agent', reason: p.reason, doc_url: p.doc_url || t.doc_url });
          accepted.push({ index: i, capability: p.capability, operation: p.operation, state: state.tags.get(k).state });
        });
        state.discovery = { at: iso(), result: { agent: body.agent, accepted: accepted.length, rejected: rejected.length, summary: body.summary || null } };
        state.proposals.push({ at: iso(), body });
        return ok({ accepted, rejected, discovery: { due: false, reason: 'fresh', last_run_at: state.discovery.at, last_result: state.discovery.result } });
      }
      case 'evidence': {
        if (body.ref) { const e = state.evidence.find((x) => x.ref === body.ref); return e ? ok({ evidence: presentEvidence(e, true) }) : err(404, 'evidence_not_found', 'Không có bằng chứng này.'); }
        const refs = body.refs ? String(body.refs).split(',').map((r) => r.trim()).filter(Boolean) : null;
        let list = state.evidence.slice();
        if (body.capability) list = list.filter((e) => e.capability === body.capability);
        if (body.provider) list = list.filter((e) => e.provider === body.provider);
        if (body.query) list = list.filter((e) => e.query === norm(body.query));
        if (refs) list = list.filter((e) => refs.includes(e.ref));
        if (flag(body.fresh_only)) list = list.filter((e) => Date.parse(e.fresh_until) > now());
        list.sort((a, b) => b.retrieved_at.localeCompare(a.retrieved_at));
        return ok({ evidence: list.slice(0, Math.max(1, Math.min(200, Number(body.limit) || 50))).map((e) => presentEvidence(e, flag(body.with_payload))) });
      }
      case 'aggregate': return ok({ contract: 'seo-ops.api-evidence-aggregate.v1', requests_used: 0, evidence_refs: state.evidence.map((e) => e.ref), competitor_domains: [], keyword_ideas: [], limits: 'Không phải traffic hay volume.' });
      case 'quota': {
        const mine = state.ledger.filter((l) => !body.provider || l.provider === body.provider);
        const sum = (o) => mine.filter((l) => l.outcome === o).reduce((a, l) => a + l.requests, 0);
        return ok({ days: Number(body.days) || 30, providers: mine.length || conn().configured ? [{ provider: 'serpapi', used: sum('used'), failed: sum('failed'), refused_runs: mine.filter((l) => l.outcome === 'refused').length, daily_cap: state.dailyCap, used_today: usedToday() }] : [], recent: mine.slice(-20).reverse() });
      }
      case 'serp': {
        const config = { gl: body.gl || 'vn', hl: body.hl || 'vi', device: body.device || 'desktop', num: 10 };
        return run({ capability: 'serp_snapshot', operation: 'google', prefix: 'SERP', queries: body.queries, config, input: body, fetch: serpFetch(config) });
      }
      case 'engine': {
        const op = String(body.operation || '');
        if (!['google_trends:TIMESERIES', 'google_trends:RELATED_QUERIES'].includes(op)) return err(422, 'unsupported_operation', 'Chỉ hỗ trợ google_trends:TIMESERIES, google_trends:RELATED_QUERIES, google_autocomplete.');
        const config = { data_type: op.split(':')[1], geo: String(body.geo || 'VN').toUpperCase(), date: body.date || 'today 12-m', hl: body.hl || 'vi', tz: '-420' };
        return run({ capability: 'trend_tool', operation: op, prefix: 'TRD', queries: body.queries, config, input: body, fetch: trendFetch(config) });
      }
      case 'recover': {
        const recs = Array.isArray(body.records) ? body.records : [];
        if (!recs.length || recs.length > 50) return err(422, 'recover_records_invalid', 'Cần 1–50 bản ghi bằng chứng.');
        const dry = flag(body.dry_run);
        const results = recs.map((r, i) => {
          const sid = r && r.provenance && r.provenance.search_id;
          const issues = [];
          if (!sid) issues.push('provenance_search_id_missing');
          if (r && r.ref !== `SERP-${sha(`${sid}|${r.query}|${r.retrieved_at}`).slice(0, 8)}`) issues.push('ref_mismatch');
          if (issues.length) return { index: i, ref: r && r.ref, ok: false, issues };
          const existing = state.evidence.find((e) => e.ref === r.ref);
          if (dry) return { index: i, ref: r.ref, ok: true, would_store: !existing, existing: !!existing };
          if (existing) return { index: i, ref: r.ref, ok: true, duplicate: true, conflict: false, fresh: Date.parse(existing.fresh_until) > now(), fresh_until: existing.fresh_until };
          const fresh = iso(Date.parse(r.retrieved_at) + 7 * DAY);
          const { provider, connection_id: cid, quick_audit_id: qa, chosen_by: cb, reason, ...payload } = r;
          state.evidence.push({ ref: r.ref, capability: 'serp_snapshot', provider: 'serpapi', operation: 'google', connection_ref: body.connection_ref || null, contract: 'seo-ops.market-research-serp-evidence.v1', fingerprint: sha(`serpapi|google|${JSON.stringify({ q: norm(r.query), gl: r.config && r.config.gl, hl: r.config && r.config.hl, device: r.config && r.config.device, num: 10 })}`), query: norm(r.query), config: r.config || {}, provider_request_id: sid, origin: 'recovered', requests_used: 0, created_via: 'api-evidence.recover', consumer_ref: null, retrieved_at: r.retrieved_at, fresh_until: fresh, payload });
          return { index: i, ref: r.ref, ok: true, duplicate: false, conflict: false, fresh: Date.parse(fresh) > now(), fresh_until: fresh };
        });
        return ok({ dry_run: dry, requests_used: 0, results });
      }
      default: return err(404, 'unknown_action', 'Unknown api-evidence action.');
    }
  }

  return { handle, state, toolTags, serpSearch: (body) => handle('serp', 'POST', { ...body, created_via: 'market-research.serp-quick-audit', consumer_ref: body.session_ref || null }) };
}

module.exports = { createApiEvidenceFake, API };
