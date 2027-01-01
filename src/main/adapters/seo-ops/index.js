'use strict';

/**
 * SEO-OPS Product Adapter (`native-manager.adapter.v1`).
 * Owns everything SEO-OPS-specific: backend connection (External Agent MCP + Native Manager API with the same
 * Bearer key), Manager-or-above check (backend-enforced), site resource scope, bindings, default templates and
 * write contracts. The Core reaches SEO-OPS only through this object.
 */

const { ADAPTER_CONTRACT } = require('../../core/adapter/contract');
const { SeoOpsMcpClient } = require('../../seoops/mcp-client');
const { SEO_OPS_PRODUCT } = require('../../seoops/product');
const { BINDINGS } = require('./bindings');
const { DEFAULT_TEMPLATES } = require('./templates');
const { WRITE_CONTRACTS, BUSINESS_TOOLS, validateSeoPlan } = require('./contracts');
const { skillProfile } = require('./skills');
const { ContentPlanning } = require('./content-planning');
const { PlanningV2 } = require('./planning-v2');
const { Foundation } = require('./foundation');
const { Industry } = require('./industry');

const CACHE_MS = 60_000;
const TOPIC_CACHE_MS = 10 * 60_000; // B-125: the topic list for reference suggestions (paged read) changes rarely
const MANAGER_GAP = 'Native Manager API chưa có trên backend SEO-OPS này (chưa deploy). Số liệu không khả dụng — không dùng số giả.';

function tagged(kind, message, extra = {}) { const e = new Error(message); e.kind = kind; return Object.assign(e, extra); }

function pick(obj, path) {
  let cur = obj;
  for (const k of path) { if (cur === null || typeof cur !== 'object') return undefined; cur = cur[k]; }
  return cur;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx], idx); }
  });
  await Promise.all(workers);
  return out;
}

function createSeoOpsAdapter({ fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const state = { client: null, sites: [], connection: null, principal: null, managerApi: null, cache: new Map(), tools: [], protocolVersion: null };

  const cached = (key, fn) => {
    const hit = state.cache.get(key);
    if (hit && now() - hit.at < CACHE_MS) return hit.promise;
    const promise = fn().catch((err) => { state.cache.delete(key); throw err; });
    state.cache.set(key, { at: now(), promise });
    return promise;
  };

  const siteOf = (siteId) => {
    const s = state.sites.find((x) => x.site_id === Number(siteId));
    if (!s) throw tagged('permission_denied', 'Website không thuộc phạm vi hiệu lực của connection.');
    return s;
  };

  const dataRead = (siteId, lang, resource, args = {}) => cached(`dr:${siteId}:${lang}:${resource}:${JSON.stringify(args)}`, () => state.client.dataRead(siteId, lang, resource, { limit: 1, ...args }));

  const managerGet = (path, query) => cached(`mg:${path}:${JSON.stringify(query || {})}`, async () => {
    if (state.managerApi === false) return { status: 404, body: null };
    return state.client.manager('GET', path, { query });
  });

  async function accountRollup() {
    return cached('account:rollup', async () => {
      const rows = await mapLimit(state.sites, 3, async (site) => {
        const lang = site.primary_language || 'all';
        const row = { site_ref: `site:${site.site_id}`, domain: site.domain, primary_language: lang, languages: (site.languages || []).map((l) => l.code).join(', '), articles: null, published: null, draft: null, keywords: null, topics: null, errors: [] };
        const grab = async (resource, fields) => {
          try {
            const d = await dataRead(site.site_id, lang, resource);
            if (d.status && d.status !== 'ok') { row.errors.push(`${resource}: ${d.status}`); return; }
            for (const [k, path] of Object.entries(fields)) { const v = pick(d.data, path); row[k] = typeof v === 'number' ? v : (v === undefined ? row[k] : Number(v) || 0); }
          } catch (err) { row.errors.push(`${resource}: ${err.message}`); }
        };
        await grab('articles', { articles: ['summary', 'total'], published: ['summary', 'status_counts', 'published'], draft: ['summary', 'unpublished_excluded'] });
        await grab('keyword_inventory', { keywords: ['summary', 'keyword_total'] });
        await grab('keywords', { topics: ['summary', 'topic_count'] });
        return row;
      });
      const sum = (k) => { const vals = rows.map((r) => r[k]).filter((v) => typeof v === 'number'); return vals.length === rows.length && rows.length ? vals.reduce((a, b) => a + b, 0) : (vals.length ? vals.reduce((a, b) => a + b, 0) : null); };
      const partial = rows.some((r) => r.errors.length);
      return { rows, partial, sites: rows.length, articles: sum('articles'), published: sum('published'), draft: sum('draft'), keywords: sum('keywords'), topics: sum('topics') };
    });
  }

  const adapter = {
    id: SEO_OPS_PRODUCT.id,
    label: SEO_OPS_PRODUCT.label,
    contractVersion: ADAPTER_CONTRACT,
    resourceType: 'site',
    agentProfile: SEO_OPS_PRODUCT,
    skillProfile,

    /** SEO-OPS Content Planning / Quarantine / Link Pool / SEO Audit / Skill research workflows. */
    createPlanning({ skills, runTask }) { return new ContentPlanning({ adapter, skills, runTask }); },
    createPlanningV2({ runTask } = {}) { return new PlanningV2({ adapter, runTask }); },

    /** V0.6 Keyword Foundation + Master Strategy (workflow foundation): survey runner, strategy, growth gate. */
    createFoundation({ call, runTask, store, emit, getConversation, listConversations, providerPrefs, validateProviderSelection, providerQuotaBlock, dataDir, workspaceDir, providerCapabilities }) {
      return new Foundation({
        call, runTask, store, emit, getConversation, listConversations, providerPrefs, validateProviderSelection, providerQuotaBlock, dataDir, workspaceDir, providerCapabilities,
      });
    },
    createIndustry({ call, runTask, emit, store, getConversation, listConversations }) {
      return new Industry({ call, runTask, emit, store, getConversation, listConversations });
    },

    /**
     * V0.6 B-125 — website entity search for `$Keyword:` / `$Article:` / `$Topic:` reference tags through the
     * read-only seo.data_read capability (site scope enforced by the backend; default data_scope = growth, so
     * quarantined keywords and growth-excluded articles are never suggested). Returns [{ref, name, status?}].
     */
    async searchRefs(siteId, lang, kind, query, limit = 10) {
      siteOf(siteId);
      const q = String(query || '').trim().slice(0, 80);
      const n = Math.max(1, Math.min(25, Number(limit) || 10));
      const ok = (d) => d && (!d.status || d.status === 'ok') && d.data;
      if (kind === 'Keyword') {
        if (q.length < 2) return [];
        const d = await dataRead(siteId, lang, 'keyword_inventory', { query: q, search_mode: 'exact_and_contains', limit: n });
        if (!ok(d)) return [];
        const rows = [...(d.data.items || []), ...((d.data.contains_candidates && d.data.contains_candidates.items) || [])];
        const seen = new Set();
        return rows.filter((r) => r && r.keyword_ref && !seen.has(r.keyword_ref) && seen.add(r.keyword_ref)).slice(0, n).map((r) => ({ ref: r.keyword_ref, name: r.phrase || r.keyword || r.keyword_ref }));
      }
      if (kind === 'Article') {
        if (q.length < 2) return [];
        const d = await dataRead(siteId, lang, 'articles', { query: q, search_mode: 'contains', limit: n });
        if (!ok(d)) return [];
        return (d.data.articles || []).filter((a) => a && a.article_ref).slice(0, n).map((a) => ({ ref: a.article_ref, name: a.title || a.article_ref, status: a.status || null }));
      }
      if (kind === 'Topic') {
        // Topic lookup by query is exact-name only: keep the website's topic list (paged, capped) briefly cached and filter here.
        const tkey = `topics-all:${siteId}:${lang}`;
        const hit = state.topicCache && state.topicCache.get(tkey);
        if (!hit || now() - hit.at > TOPIC_CACHE_MS) {
          if (!state.topicCache) state.topicCache = new Map();
          state.topicCache.set(tkey, { at: now(), promise: (async () => {
          const first = await state.client.dataRead(siteId, lang, 'topics', { page: 1 });
          const pages = Math.min(12, Number(first && first.data && first.data.pagination && first.data.pagination.total_pages) || 1);
          const rest = await mapLimit(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 2), 3, (p) => state.client.dataRead(siteId, lang, 'topics', { page: p }).catch(() => null));
          return [first, ...rest].flatMap((d) => (d && d.data && d.data.topics) || []).filter((t) => t && t.topic_ref);
          })().catch((err) => { state.topicCache.delete(tkey); throw err; }) });
        }
        const all = await state.topicCache.get(tkey).promise;
        const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
        const fq = fold(q);
        return all.filter((t) => !fq || fold(t.name).includes(fq)).slice(0, n).map((t) => ({ ref: t.topic_ref, name: t.name || t.topic_ref, status: t.status || null }));
      }
      return [];
    },

    get client() { return state.client; },

    /** Connects, checks the key is read-only and the principal is Manager-or-above (backend decides). */
    async connect({ baseUrl, apiKey }) {
      if (!apiKey) throw tagged('auth_required', 'Chưa cấu hình connection key SEO-OPS.');
      const client = new SeoOpsMcpClient({ baseUrl, apiKey, fetchImpl });
      const { connection, protocolVersion } = await client.connect();
      if (connection.read_only === false) throw tagged('permission_denied', 'Connection key có quyền ghi. Desktop Manager chỉ nhận key chỉ đọc (seo:analysis:read).');
      const tools = await client.listTools();
      if (!tools.includes('seo.site_list')) {
        if ((connection.scopes || []).includes('seo:analysis:read')) throw tagged('unavailable', 'SEO-OPS chưa bật dịch vụ dữ liệu SEO. Connection key vẫn đủ quyền.');
        throw tagged('permission_denied', 'Connection key thiếu scope seo:analysis:read.');
      }
      let session = null;
      let managerApi = false;
      try {
        const res = await client.manager('GET', 'session');
        if (res.status === 200 && res.body && res.body.principal) { session = res.body; managerApi = true; } else if (res.status === 403) {
          const code = res.body && res.body.error && res.body.error.code;
          throw tagged('permission_denied', code === 'manager_required'
            ? 'Desktop Manager chỉ dành cho Manager trở lên. Tài khoản của connection key không có quyền Manager.'
            : (res.body && res.body.error && res.body.error.message) || 'SEO-OPS từ chối truy cập Desktop Manager.');
        } else if (res.status === 429) throw tagged('rate_limited', 'SEO-OPS đang giới hạn số lượt gọi (HTTP 429). Thử lại sau một phút.');
        else if (res.status >= 500) throw tagged('provider_error', `SEO-OPS đang lỗi (HTTP ${res.status}). Thử kết nối lại.`, { status: res.status });
      } catch (err) {
        // A busy or failing server is not one without the Manager API: connecting anyway would switch its functions off.
        if (['permission_denied', 'auth_required', 'rate_limited', 'timeout'].includes(err.kind) || err.status) throw err;
      }
      const { sites } = await client.listSites();
      state.client = client;
      state.connection = connection;
      state.sites = sites;
      state.tools = tools;
      state.protocolVersion = protocolVersion;
      state.managerApi = managerApi;
      state.cache.clear();
      state.principal = session ? {
        id: session.principal.user_id, name: session.principal.name, role: session.principal.role, seoRole: session.principal.seo_role || null, manager: session.principal.manager === true, verifiedBy: 'backend',
      } : { id: connection.account_owner_id || null, name: null, role: null, manager: null, verifiedBy: 'unverified' };
      return adapter.view();
    },

    view() {
      if (!state.client) return { connected: false };
      const c = state.connection;
      return {
        connected: true,
        product: adapter.id,
        connection: { id: c.id, name: c.name, scopes: c.scopes, readOnly: c.read_only, siteId: c.site_id, siteMode: c.site_mode || (c.site_id ? 'include' : 'all'), excludedSiteIds: c.excluded_site_ids || [], audience: c.audience || null },
        principal: state.principal,
        managerApi: state.managerApi,
        tools: state.tools,
        protocolVersion: state.protocolVersion,
        resources: state.sites.map((x) => ({ id: x.site_id, ref: `site:${x.site_id}`, label: x.domain, status: x.status, primaryLanguage: x.primary_language, languages: x.languages || [] })),
      };
    },

    sites() { return state.sites; },
    raw() { return state; },

    bindings() {
      return BINDINGS.map((b) => ({
        id: b.id, label: b.label, kind: b.kind, scope: b.scope, columns: b.columns,
        availability: b.source.via === 'manager' && state.managerApi !== true ? 'requires_backend' : 'available',
        source: b.source.via === 'data_read' ? `seo.data_read resource=${b.source.resource}` : b.source.via === 'manager' ? `manager API /${b.source.path}` : 'seo.data_read (all websites in scope)',
      }));
    },

    async readBinding(id, scope = {}) {
      const b = BINDINGS.find((x) => x.id === id);
      if (!b) return { status: 'error', reason: `unknown binding ${id}` };
      const src = b.source;
      if (src.via === 'account') {
        const roll = await accountRollup();
        if (src.key === 'rows') return { status: 'ok', rows: roll.rows.map(({ errors, ...r }) => r), total: roll.rows.length, complete: !roll.partial };
        if (src.key === 'articles_by_site') return { status: 'ok', points: roll.rows.map((r) => ({ label: r.domain, value: r.articles })) };
        const v = roll[src.key];
        return typeof v === 'number' ? { status: roll.partial ? 'partial' : 'ok', value: v, ...(roll.partial ? { reason: 'Một số website không trả dữ liệu.' } : {}) } : { status: 'unavailable', reason: 'Không đọc được dữ liệu từ các website.' };
      }
      if (src.via === 'manager') {
        const siteId = b.scope === 'resource' ? siteOf(scope.resourceId).site_id : undefined;
        const res = await managerGet(src.path, { site_id: siteId, data_language: b.scope === 'resource' ? scope.dataLanguage : undefined });
        if (res.status === 404) return { status: 'unavailable', reason: MANAGER_GAP, gap: { id: `manager.${src.path}`, area: src.path } };
        if (res.status !== 200 || !res.body) return { status: 'error', reason: (res.body && res.body.error && res.body.error.message) || `HTTP ${res.status}` };
        const entry = pick(res.body, ['data', ...src.key.split('.')]);
        const meta = res.body.availability && res.body.availability[src.key];
        if (meta && meta.status && meta.status !== 'ok') return { status: meta.status === 'not_synced' ? 'not_synced' : 'unavailable', reason: meta.reason || 'Backend không có dữ liệu này.' };
        if (b.kind === 'scalar') return typeof entry === 'number' ? { status: 'ok', value: entry } : { status: 'unavailable', reason: 'Backend không trả giá trị.' };
        if (b.kind === 'distribution') return entry && typeof entry === 'object' ? { status: 'ok', points: Object.entries(entry).map(([label, value]) => ({ label, value: Number(value) })) } : { status: 'unavailable', reason: 'Backend không trả phân bố.' };
        return Array.isArray(entry) ? { status: 'ok', rows: entry, total: entry.length } : { status: 'unavailable', reason: 'Backend không trả danh sách.' };
      }
      // seo.data_read
      const site = siteOf(scope.resourceId);
      const lang = scope.dataLanguage || site.primary_language || 'all';
      const d = await dataRead(site.site_id, lang, src.resource, src.args || {});
      if (d.status && d.status !== 'ok') return { status: d.status === 'not_synced' ? 'not_synced' : 'unavailable', reason: d.reason || d.status };
      if (b.kind === 'scalar') {
        const v = pick(d.data, src.path);
        if (v === undefined || v === null) return { status: 'unavailable', reason: `Nguồn ${src.resource} không có trường ${src.path.join('.')}.` };
        return { status: 'ok', value: Number(v) };
      }
      if (b.kind === 'distribution') {
        const obj = pick(d.data, src.path) || {};
        const keys = src.keys || Object.keys(obj);
        return { status: 'ok', points: keys.map((k) => ({ label: k, value: typeof obj[k] === 'number' ? obj[k] : Number(obj[k]) || 0 })) };
      }
      const rows = Array.isArray(pick(d.data, [src.list])) ? pick(d.data, [src.list]) : [];
      const total = pick(d, ['pagination', 'total']) ?? pick(d.data, ['summary', 'total']) ?? rows.length;
      return { status: 'ok', rows, total, complete: rows.length >= total };
    },

    defaultTemplates() { return DEFAULT_TEMPLATES; },
    writeContracts() { return WRITE_CONTRACTS; },
    businessTools() { return BUSINESS_TOOLS; },
    validatePlan(plan, ctx) { return validateSeoPlan(plan, ctx); },

    /** Backend plan validation (target existence + website membership), when the backend offers it. */
    async validatePlanRemote(plan) {
      if (state.managerApi !== true) return { available: false, reason: MANAGER_GAP };
      const res = await state.client.manager('POST', 'plans/validate', { body: { plan } });
      if (res.status === 404) return { available: false, reason: MANAGER_GAP };
      return { available: true, status: res.status, ...(res.body || {}) };
    },

    /**
     * SEO-OPS business workflows (/manager/workflows/{workflow}/{action}). The backend re-verifies Manager-or-above,
     * the Desktop Manager audience and website scope on every call (D-60); the read-only MCP key stays read-only.
     * `options`: { headers, signal, token } of an Agent Run.
     */
    async workflow(name, action, method = 'GET', data = {}, options = null) {
      if (!state.client) throw tagged('offline', 'Chưa kết nối SEO-OPS.');
      if (!/^[a-z][a-z0-9-]{0,40}$/.test(name) || !/^[a-z][a-z0-9-]{0,40}$/.test(action)) throw tagged('unsupported', 'Workflow không hợp lệ.');
      const rel = `workflows/${name}/${action}`;
      const extra = options ? { headers: options.headers || null, signal: options.signal || null, token: options.token || null } : {};
      const res = method === 'GET' ? await state.client.manager('GET', rel, { query: data, ...extra }) : await state.client.manager('POST', rel, { body: data, ...extra });
      state.workflows = !(res.status === 404 && res.body && res.body.error && res.body.error.code === 'workflow_unavailable' && name === 'content-plans');
      return res;
    },

    /** Agent Runs kept by the server (/manager/runs, AG-02 P17). Without a token: the Manager key, for what a person decides. */
    async agentRuns(method, path = '', { body = null, signal = null, token = null } = {}) {
      if (!state.client) throw tagged('offline', 'Chưa kết nối SEO-OPS.');
      return state.client.manager(method, path ? `runs/${path}` : 'runs', { body: method === 'GET' ? null : body || {}, signal, token });
    },

    // ---- V0.4 Plan V2 (workflow plan-v2 + explicit Content Plan) ----------------------------------------
    async planV2Call(action, method, data) {
      const res = await adapter.workflow('plan-v2', action, method, data);
      if (res.status >= 200 && res.status < 300) return res.body || {};
      const e = (res.body && res.body.error) || {};
      if (res.status === 404 && (!e.code || e.code === 'unknown_action' || e.code === 'workflow_unavailable')) throw tagged('capability_required', 'System Capability Required: backend chưa có Plan V2 (V0.4).', { code: 'plan_v2_unavailable' });
      throw tagged(res.status === 403 ? 'permission_denied' : res.status === 409 ? 'conflict' : 'rejected', e.message || `HTTP ${res.status}`, { code: e.code || null, status: res.status, body: res.body });
    },
    /** Population bindings + semantic catalog + this conversation's retrieval ledger (D-85). */
    planV2Context({ siteId, dataLanguage, ledgerKey = null }) {
      return adapter.planV2Call('context', 'GET', { site_id: siteId, data_language: dataLanguage, ...(ledgerKey ? { ledger_key: ledgerKey } : {}) });
    },
    /** V0.5 WP7: complete affected-resource list for up to 5 records (backend aggregation). */
    planV2Dependencies({ siteId, dataLanguage, refs }) {
      return adapter.planV2Call('dependencies', 'GET', { site_id: siteId, data_language: dataLanguage, refs });
    },
    async planV2Hydrate({ siteId, dataLanguage, refs }) {
      const out = { records: {}, unavailable: [], impact_summary: {} };
      for (let i = 0; i < refs.length; i += 500) {
        const r = await adapter.planV2Call('hydrate', 'POST', { site_id: siteId, data_language: dataLanguage, refs: refs.slice(i, i + 500) });
        Object.assign(out.records, r.records || {});
        out.unavailable.push(...(r.unavailable || []));
        for (const [k, v] of Object.entries(r.impact_summary || {})) out.impact_summary[k] = (out.impact_summary[k] || 0) + v;
      }
      return out;
    },
    planV2Apply({ siteId, dataLanguage, planRef, groupKey, action, items }) {
      return adapter.planV2Call('apply', 'POST', { site_id: siteId, data_language: dataLanguage, plan_ref: planRef, group_key: groupKey, action, items });
    },
    async planV2ContentPlan({ siteId, dataLanguage, title, candidates, count, rewrite_percent: rewritePercent, article_scope: scope, origin, conversationRef }) {
      const body = candidates
        ? { site_id: siteId, data_language: dataLanguage, title, candidates, origin, conversation_ref: conversationRef }
        : { site_id: siteId, data_language: dataLanguage, title, count, rewrite_percent: rewritePercent, article_scope: scope, conversation_ref: conversationRef };
      const res = await adapter.workflow('content-plans', 'create', 'POST', body);
      if (res.status === 201 || res.status === 200) return res.body || {};
      const e = (res.body && res.body.error) || {};
      return { plan: null, rejected: (res.body && res.body.rejected) || [], error: { code: e.code || `http_${res.status}`, message: e.message || '' } };
    },
    planV2QuickFixStart({ siteId, planRef, groupKey, items }) {
      return adapter.planV2Call('quick-fix-start', 'POST', { site_id: siteId, plan_ref: planRef, group_key: groupKey, items });
    },
    planV2QuickFixStatus({ runRef }) { return adapter.planV2Call('quick-fix-status', 'GET', { run_ref: runRef }); },
    /** Topic Group readiness / idempotent preparation (existing keyword-group analysis, local semantic service). */
    async topicGroups(action, method, data) {
      const res = await adapter.workflow('topic-groups', action, method, data);
      if (res.status >= 200 && res.status < 300) return res.body || {};
      const e = (res.body && res.body.error) || {};
      if (res.status === 404 && (!e.code || e.code === 'unknown_action' || e.code === 'workflow_unavailable')) throw tagged('capability_required', 'System Capability Required: backend chưa có Topic Group readiness.', { code: 'topic_groups_unavailable' });
      throw tagged(res.status === 403 ? 'permission_denied' : res.status === 409 ? 'conflict' : 'rejected', e.message || `HTTP ${res.status}`, { code: e.code || null, status: res.status, body: res.body });
    },
    topicGroupStatus({ siteId, dataLanguage }) { return adapter.topicGroups('status', 'GET', { site_id: siteId, data_language: dataLanguage || 'all' }); },
    topicGroupPrepare({ siteId, dataLanguage, refresh = false }) { return adapter.topicGroups('prepare', 'POST', { site_id: siteId, data_language: dataLanguage || 'all', refresh: refresh === true }); },
    planV2QuickFixRetry({ runRef }) { return adapter.planV2Call('quick-fix-retry', 'POST', { run_ref: runRef }); },
    planV2QuickFixCancel({ runRef }) { return adapter.planV2Call('quick-fix-cancel', 'POST', { run_ref: runRef }); },

    capabilityGaps() {
      const gaps = [];
      if (state.workflows === false) gaps.push({ id: 'manager.workflows', area: 'Content Planning', reason: 'System Capability Required: backend chưa có Native Manager workflows V0.3 (Content Plan, Quarantine, Link Pool, SEO Audit).' });
      if (state.managerApi !== true) {
        gaps.push({ id: 'manager.session', area: 'Manager-only access', reason: 'Backend chưa có /manager/session: quyền Manager chưa được backend xác thực cho key này.' });
        gaps.push({ id: 'manager.metrics', area: 'Reports', reason: 'Chỉ số tổng hợp (bài chưa có internal link, từ khóa chưa gán chủ đề) cần /manager/metrics.' });
        gaps.push({ id: 'manager.operations', area: 'Operations', reason: 'Queue, job lỗi, cron cần /manager/operations.' });
        gaps.push({ id: 'manager.members', area: 'Members', reason: 'Thành viên online/hoạt động gần nhất cần /manager/members.' });
        gaps.push({ id: 'manager.plans.validate', area: 'Plans', reason: 'Kiểm tra target thuộc website (backend) cần /manager/plans/validate.' });
      }
      gaps.push({ id: 'operations.cron_last_run', area: 'Operations', reason: 'Laravel scheduler không lưu lần chạy gần nhất của từng lệnh; backend chỉ suy ra được "đã cấu hình" và "lần chạy kế tiếp" (last_run = unknown).' });
      return gaps;
    },
  };
  return adapter;
}

module.exports = { createSeoOpsAdapter };
