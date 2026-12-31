'use strict';
/*
 * Local fake of the SEO-OPS External Agent MCP, discovery and Native Manager API, for Electron tests.
 * All data is SYNTHETIC (site5.test, site7.test, site9.test) and only mirrors the response SHAPES of the real
 * backend (seo.data_read composers, /manager/* {data, availability}). It is never shown as real customer data.
 *
 * Keys (dummy values in the real ext_agent_{8hex}_{secret} format; not real credentials):
 *  - FAKE_KEY     legacy External Agent key (include mode, no Manager API → 404, as an old backend)
 *  - MANAGER_KEY  Desktop Manager key of the Owner, exclude mode (site 9 excluded)
 *  - PLANNER_KEY  Desktop Manager key of a Staff planner → 403 manager_required everywhere (backend re-check)
 */
const http = require('node:http');
const crypto = require('node:crypto');

const FAKE_KEY = 'ext_agent_0a1b2c3d_' + 'FakeSecretForLocalTestsOnly0123456789abc';
const { createContentPlanningFake } = require('./fake-content-planning');
const { createIndustryFake } = require('./fake-industry');
const { createMarketResearchFake } = require('./fake-market-research');
const MANAGER_KEY = 'ext_agent_1a2b3c4d_' + 'FakeManagerKeyForLocalTestsOnly012345678';
const PLANNER_KEY = 'ext_agent_5e6f7a8b_' + 'FakePlannerKeyForLocalTestsOnly012345678';

const ACCOUNT_SITES = [
  { site_id: 5, domain: 'site5.test', status: 'active', primary_language: 'vi', languages: [{ code: 'vi', label: 'Tiếng Việt' }, { code: 'en', label: 'English' }] },
  { site_id: 7, domain: 'site7.test', status: 'active', primary_language: 'vi', languages: [{ code: 'vi', label: 'Tiếng Việt' }] },
  { site_id: 9, domain: 'site9.test', status: 'active', primary_language: 'en', languages: [{ code: 'en', label: 'English' }] },
];

/** Deterministic synthetic numbers per site + language. */
const DATA = {
  '5:vi': { total: 412, published: 380, draft: 32, keywords: 374, topics: 22, strong: 9, medium: 8, weak: 5, cp: 3, cpItems: 41, withLinks: 301, withoutLinks: 96, unknown: 15 },
  '5:en': { total: 425, published: 401, draft: 24, keywords: 99, topics: 9, strong: 3, medium: 4, weak: 2, cp: 1, cpItems: 12, withLinks: 340, withoutLinks: 70, unknown: 15 },
  '7:vi': { total: 128, published: 120, draft: 8, keywords: 88, topics: 7, strong: 2, medium: 3, weak: 2, cp: 1, cpItems: 9, withLinks: 90, withoutLinks: 30, unknown: 8 },
  '9:en': { total: 55, published: 50, draft: 5, keywords: 40, topics: 4, strong: 1, medium: 2, weak: 1, cp: 0, cpItems: 0, withLinks: 40, withoutLinks: 10, unknown: 5 },
};
function dataFor(siteId, lang) {
  const site = ACCOUNT_SITES.find((s) => s.site_id === siteId);
  if (lang === 'all') {
    const parts = site.languages.map((l) => DATA[`${siteId}:${l.code}`]).filter(Boolean);
    const out = {};
    for (const k of Object.keys(parts[0])) out[k] = parts.reduce((a, p) => a + p[k], 0);
    return out;
  }
  return DATA[`${siteId}:${lang}`] || null;
}

function articleRows(siteId, lang, n) {
  const rows = [];
  for (let i = 1; i <= n; i++) {
    const id = siteId * 1000 + i;
    rows.push({ article_ref: `article:${id}`, title: `Bài mẫu ${i} (${lang}) site${siteId}.test`, status: i % 7 === 0 ? 'draft' : 'published', language: lang, focus_keyword: `từ khóa ${i}`, seo_score: 40 + ((i * 13) % 55), internal_link_count: i % 4 === 0 ? 0 : i % 5, external_link_count: i % 3, updated_at: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T08:00:00Z` });
  }
  return rows;
}

function dataRead(siteId, lang, resource, args) {
  const d = dataFor(siteId, lang);
  if (!d) return { status: 'not_synced', reason: `Không có dữ liệu ngôn ngữ ${lang}.` };
  switch (resource) {
    case 'site': return { status: 'ok', resource, data: { site_ref: `site:${siteId}` } };
    case 'articles': {
      const rows = articleRows(siteId, lang === 'all' ? 'vi' : lang, Math.min(Number(args.limit) || 25, 25));
      return { status: 'ok', resource, data: { summary: { total: d.total, status_counts: { published: d.published, draft: d.draft } }, articles: rows }, pagination: { total: d.total, next_offset: null } };
    }
    case 'keyword_inventory': return { status: 'ok', resource, data: { summary: { keyword_total: d.keywords } } };
    case 'keywords': return { status: 'ok', resource, data: { summary: { topic_count: d.topics, coverage_counts: { strong: d.strong, medium: d.medium, weak: d.weak } } } };
    case 'content_projects': return { status: 'ok', resource, data: { summary: { total: d.cp, item_total: d.cpItems } } };
    default: return { status: 'unsupported', reason: `resource ${resource}` };
  }
}

function principalOf(key) {
  if (key === MANAGER_KEY) return { kind: 'manager', connection: { id: 41, name: 'Desktop Manager (owner)', scopes: ['seo:analysis:read'], read_only: true, account_owner_id: 1, site_id: null, audience: 'desktop_manager', site_mode: 'exclude', excluded_site_ids: [9] } };
  if (key === PLANNER_KEY) return { kind: 'planner' };
  if (key === FAKE_KEY) return { kind: 'legacy', connection: { id: 1, name: 'fake-readonly', scopes: ['seo:analysis:read'], read_only: true, account_owner_id: 1, site_id: null } };
  return null;
}

function effectiveSites(p) {
  if (p.kind === 'manager') return ACCOUNT_SITES.filter((s) => !p.connection.excluded_site_ids.includes(s.site_id));
  return ACCOUNT_SITES.filter((s) => s.site_id !== 9); // legacy fake keeps its original two sites
}

function start(port = 0, { log = [], workflows = true, industry = {}, marketResearch = {}, apiEvidence = true } = {}) {
  const cp = createContentPlanningFake();
  const ind = createIndustryFake(industry);
  const mr = createMarketResearchFake(marketResearch);
  // Shared API Capability & Evidence layer (api-evidence workflow). apiEvidence:false = an older backend without it.
  const ae = require('./fake-api-evidence').createApiEvidenceFake({ mr: mr.state });
  ae.state.enabled = apiEvidence !== false;
  if (ae.state.enabled) mr.state.shared = ae;
  const skill = '# SEO-OPS skill (fake)';
  const sha = crypto.createHash('sha256').update(skill).digest('hex');
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    const json = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
    if (req.method === 'GET' && url.pathname === '/api/v1/external-agent/context') {
      return json(200, { version: 'fake', content_sha256: 'fake1', files: [{ path: 'seo-analysis/SKILL.md', url: `${base}/api/v1/external-agent/context/files/seo-analysis/SKILL.md`, sha256: sha }] });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/v1/external-agent/context/files/')) return res.end(skill);

    const key = (String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/) || [])[1];
    const p = key ? principalOf(key) : null;
    if (!url.pathname.startsWith('/api/v1/external-agent/')) { res.statusCode = 404; return res.end(); }
    if (!p) return json(401, { error: { code: 'external_agent_unauthorized', message: 'Invalid External Agent API key.' } });
    // Backend re-check on every request: a demoted / non-manager Desktop Manager key is refused everywhere.
    if (p.kind === 'planner') return json(403, { error: { code: 'manager_required', message: 'Desktop Manager requires Manager or above for this account.' } });

    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const requested = Number(req.headers['x-site-id'] || 0);
      const sites = effectiveSites(p);
      log.push({ method: req.method, path: url.pathname, site: requested || null, kind: p.kind });
      if (requested && !sites.some((s) => s.site_id === requested)) {
        return json(403, { error: { code: 'external_agent_site_scope_denied', message: 'Requested site is outside this connection scope.' } });
      }

      if (url.pathname === '/api/v1/external-agent/mcp' && req.method === 'POST') {
        const msg = JSON.parse(body || '{}');
        if (msg.id === undefined) { res.statusCode = 202; return res.end(); }
        const native = String(req.headers['x-seo-ops-tool-names'] || '').toLowerCase() === 'native';
        const names = ['seo.site_list', 'seo.data_read', 'seo.context_prepare', 'seo.intent_route'];
        const out = (result) => json(200, { jsonrpc: '2.0', id: msg.id, result });
        const rpcErr = (message) => json(200, { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message } });
        if (msg.method === 'initialize') return out({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fake-seo-ops', version: '0' }, connection: p.connection });
        if (msg.method === 'tools/list') return out({ tools: names.map((n) => (native ? n.replace('.', '_') : n)).map((name) => ({ name, description: `Read-only ${name} (fake)`, inputSchema: { type: 'object', properties: { site_id: { type: 'integer' } } } })) });
        if (msg.method === 'tools/call') {
          const raw = String(msg.params.name || ''); const tool = raw.includes('.') ? raw : raw.replace('_', '.');
          const a = msg.params.arguments || {};
          if (tool === 'seo.site_list') return out({ structuredContent: { sites: p.kind === 'legacy' ? sites.map(({ site_id, domain, status }) => ({ site_id, domain, status })) : sites, connection_site_id: null } });
          const siteId = Number(a.site_id || requested);
          if (!sites.some((s) => s.site_id === siteId)) return rpcErr('Requested site is outside connection scope.');
          if (tool === 'seo.data_read') return out({ structuredContent: dataRead(siteId, a.data_language || 'vi', a.resource, a) });
          if (tool === 'seo.intent_route') return out({ structuredContent: { provider_policy: 'provider_without_context', outcome: 'no_route', context: {} } });
          return rpcErr('Unknown or unavailable tool.');
        }
        return rpcErr('Method not found');
      }

      if (url.pathname === '/api/v1/external-agent/mcp' && req.method === 'GET') return json(200, { ok: true, connection: p.connection });

      const m = url.pathname.match(/^\/api\/v1\/external-agent\/manager\/(.+)$/);
      if (m) {
        if (p.kind === 'legacy') return json(404, { message: 'Not Found' }); // old backend: no Manager API
        const route = `${req.method} ${m[1]}`;
        if (route === 'GET session') {
          return json(200, { schema: 'native-manager.session.v1', principal: { user_id: 1, name: 'Owner (fake)', role: 'owner', seo_role: 'manager', manager: true, account_owner_id: 1 }, connection: { id: 41, name: p.connection.name, audience: 'desktop_manager', read_only: true }, scope: { resource_type: 'site', mode: 'exclude', site_id: null, excluded_site_ids: [9], effective_site_ids: sites.map((s) => s.site_id) }, checked_at: new Date().toISOString() });
        }
        if (route === 'GET metrics') {
          const siteId = Number(String(url.searchParams.get('site_id') || '').replace('site:', ''));
          if (!siteId) return json(422, { error: { code: 'site_required', message: 'site_id is required.' } });
          if (!sites.some((s) => s.site_id === siteId)) return json(403, { error: { code: 'external_agent_site_scope_denied', message: 'Requested site is outside this connection scope.' } });
          const lang = url.searchParams.get('data_language') || 'vi';
          const d = dataFor(siteId, lang);
          if (!d) return json(200, { site_id: siteId, data_language: lang, data: {}, availability: { 'articles.without_internal_links': { status: 'not_synced', reason: 'Chưa đồng bộ.' } } });
          return json(200, { site_id: siteId, data_language: lang, data: { articles: { total: d.withLinks + d.withoutLinks + d.unknown, with_internal_links: d.withLinks, without_internal_links: d.withoutLinks, internal_link_unknown: d.unknown }, keywords: {} }, availability: { 'articles.total': { status: 'ok' }, 'articles.with_internal_links': { status: 'ok' }, 'articles.without_internal_links': { status: 'ok' }, 'articles.internal_link_unknown': { status: 'ok' }, 'keywords.unassigned': { status: 'unavailable', reason: 'No canonical keyword→topic assignment query yet (capability gap).' } } });
        }
        if (route === 'GET operations') {
          // Mirrors the backend: queue/failed-job/schedule metrics are system-wide, so a tenant Manager gets
          // "unavailable" until tenant filtering exists. FAKE_SYSTEM_ADMIN=1 simulates a system administrator.
          if (process.env.FAKE_SYSTEM_ADMIN !== '1') {
            const reason = 'System-wide operations metrics require a system administrator; tenant-scoped filtering is not supported yet.';
            const availability = Object.fromEntries(['queue.pending', 'queue.failed_24h', 'queue.by_queue', 'failed_jobs', 'schedule', 'events'].map((k) => [k, { status: 'unavailable', reason }]));
            return json(200, { tenant_scoped: false, system_wide: 'restricted', data: {}, availability });
          }
          return json(200, { tenant_scoped: false, system_wide: 'allowed', detail: 'counts', data: { queue: { pending: 14, failed_24h: 2, by_queue: { default: 9, seo: 5 } }, failed_jobs: [], schedule: [], events: [] }, availability: { 'queue.pending': { status: 'ok' }, 'queue.by_queue': { status: 'ok' }, 'queue.failed_24h': { status: 'ok' }, failed_jobs: { status: 'unavailable', reason: 'Failed job details are hidden (external_agent.manager_operations=counts).' }, schedule: { status: 'unavailable', reason: 'Scheduler definitions are only loaded by the console kernel; no schedule snapshot is published to the API yet.' }, events: { status: 'unavailable', reason: 'No tenant-scoped operations event log exists yet.' } } });
        }
        if (route === 'GET members') {
          const members = [
            { user_ref: 'user:1', name: 'Owner (fake)', role: 'owner', status: 'normal', online: true, last_activity_at: new Date().toISOString(), last_activity: null },
            { user_ref: 'user:2', name: 'Staff A (fake)', role: 'staff · seo.manager', status: 'normal', online: false, last_activity_at: '2026-12-05T09:12:00Z', last_activity: null },
            { user_ref: 'user:3', name: 'Staff B (fake)', role: 'staff · seo.planner', status: 'normal', online: true, last_activity_at: new Date().toISOString(), last_activity: null },
          ];
          return json(200, { online_window_minutes: 15, data: { total: 3, online: 2, members }, availability: { total: { status: 'ok' }, members: { status: 'ok' }, online: { status: 'ok' } } });
        }
        const wf = m[1].match(/^workflows\/([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*)$/);
        if (wf) {
          if (!workflows) return json(404, { error: { code: 'workflow_unavailable', message: 'No Native Manager workflow provider is installed.' } });
          const input = req.method === 'GET' ? Object.fromEntries(url.searchParams) : (JSON.parse(body || '{}') || {});
          // Test switch: simulate the SEO-OPS rate limit (HTTP 429) for chosen workflow actions, e.g. 'foundation/status'.
          if (server.force429 && server.force429.has(`${wf[1]}/${wf[2]}`)) return json(429, { message: 'Too Many Attempts.' });
          // Test fixtures for workflows this fake does not model (e.g. 'foundation/status'): (input) => body.
          const fixture = server.workflowFixtures && server.workflowFixtures[`${wf[1]}/${wf[2]}`];
          if (fixture) {
            const r = fixture(input);
            // A fixture may answer later (a Promise) to simulate a slow SEO-OPS read.
            if (r && typeof r.then === 'function') return r.then((b) => json(200, b), (e) => json((e && e.status) || 500, (e && e.body) || { message: String((e && e.message) || e) }));
            return json(200, r);
          }
          let out;
          if (wf[1] === 'market-research') out = mr.handle(wf[2], req.method, input, sites.map((s) => s.site_id));
          else if (wf[1] === 'api-evidence') out = ae.handle(wf[2], req.method, input);
          else if (wf[1] === 'industry') {
            out = ind.handle(wf[2], req.method, input);
            // Like IndustryContextNativeService::directionContext: the approved snapshot (compact) + consumer rules.
            if (wf[2] === 'direction-context' && out.status === 200 && out.body) out = { ...out, body: { ...out.body, market_research: mr.compactCurrent(), market_research_rules: mr.consumerRules(), market_research_gate: 'advisory' } };
          } else out = cp.handle(wf[1], wf[2], req.method, input, sites.map((s) => s.site_id));
          // Snapshot now; a delayed reply still carries the state as read at request time (stale read).
          if (out.delay) { const body = JSON.stringify(out.body); return setTimeout(() => { res.statusCode = out.status; res.setHeader('Content-Type', 'application/json'); res.end(body); }, out.delay); }
          return json(out.status, out.body);
        }
        if (route === 'POST plans/validate') {
          const plan = (JSON.parse(body || '{}') || {}).plan || {};
          const allowed = sites.map((s) => `site:${s.site_id}`);
          const issues = [];
          for (const ref of (plan.scope && plan.scope.resource_ids) || []) if (!allowed.includes(ref)) issues.push({ step: null, message: `Website ${ref} is outside this connection scope.` });
          let checked = 0;
          for (const s of plan.steps || []) {
            const t = s.target || {};
            if (t.type === 'site' && !allowed.includes(t.id)) issues.push({ step: s.id, message: `Target ${t.id} is outside this connection scope.` });
            if (t.type === 'article') {
              const n = Number(String(t.id).split(':')[1]);
              const siteOfArticle = Math.floor(n / 1000);
              const scopeSite = Number(String(((plan.scope || {}).resource_ids || [])[0] || '').split(':')[1]);
              if (siteOfArticle !== scopeSite) issues.push({ step: s.id, message: `Target ${t.id} belongs to another website.` });
            }
            checked++;
          }
          return json(200, { schema: 'native-manager.plan-validation.v1', ok: issues.length === 0, issues, warnings: [], checked, mutations: 0 });
        }
        return json(404, { message: 'Not Found' });
      }
      res.statusCode = 404;
      return res.end();
    });
    return undefined;
  });
  server.force429 = null;
  server.workflowFixtures = null;
  server.contentPlanning = cp;
  server.industry = ind;
  server.marketResearch = mr;
  server.apiEvidence = ae;
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

module.exports = { start, FAKE_KEY, MANAGER_KEY, PLANNER_KEY, ACCOUNT_SITES };
if (require.main === module) start(Number(process.argv[2] || 8765)).then((s) => console.log(`fake SEO-OPS on ${s.address().port}`));
