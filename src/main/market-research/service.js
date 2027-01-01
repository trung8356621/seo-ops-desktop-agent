'use strict';

/**
 * Prepare Step 1.5 — Market Research runner (main process).
 *
 * One click: start (or refresh) a backend session → discover skills, tools and datasets → attach imported SEO
 * datasets (`import`) → targeted GSC reads (`gsc-queries`) → probe agent capabilities with a real tool call →
 * `claim` with the probe → one research turn on Native Agent Core → host pre-check → `submit`, repairing in the
 * same agent session on local or backend (422) validation issues. The Owner then reviews, acknowledges gaps,
 * approves, requests changes, refreshes or exports through the backend actions exposed here.
 *
 * Reuses: SEO-OPS workflow client (`call`), Skills & Knowledge (`skillEco`), SEO data import (`seoData`) and the
 * AI Providers model preference. It never re-imports files and never puts the backend lease token in a prompt.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const C = require('./contract');
const gscTerms = require('./gsc-terms');
const Q = require('../../shared/claim-quality');
const QC = require('./quality');
const { MARKDOWN_RULE } = require('../../shared/readable-text');
const { resolveCluster, latestClosedFromHistory } = require('./cluster-scope');
const { needsSession, withDraft } = require('../../shared/research-draft');
const { startResearchMcp } = require('../research-tools/mcp-server');

// maxToolCalls covers Desktop web tools (research-tools DEFAULT_LIMITS: 5 searches + 6 pages) plus headroom for
// calls refused by the Desktop budget; maxTurns = research + quality self-check + MAX_REPAIRS. Core ends the turn and discards its output when this is exceeded.
const BUDGET = Object.freeze({ maxTurns: 4, maxToolCalls: 16, maxDurationMs: 20 * 60 * 1000, maxConsecutiveErrors: 2 });
const MAX_REPAIRS = 2;
const LIVE_TOOL_STATUSES = new Set(['connected', 'connected_read_only', 'available']);
/** Providers with a verified Core security profile that can run research; web tools need the restricted profile. */
const { RESEARCH_PROVIDERS } = require('../../shared/research-providers');
// Skill Ecosystem cards: an installed skill is `active` with lifecycle 'approved'; these never run.
const INACTIVE_LIFECYCLE = ['awaiting_review', 'inactive', 'previous', 'rejected', 'quarantined'];
const SKILL_TERMS = ['market', 'research', 'competitor', 'plan', 'strategy', 'keyword', 'content', 'thị trường', 'đối thủ', 'chiến lược'];
const STEP_LABELS = Object.freeze({
  discover: 'Tìm kỹ năng, công cụ, dữ liệu',
  import: 'Gắn dữ liệu SEO đã nhập',
  gsc: 'Đọc GSC theo từ khóa',
  probe: 'Kiểm tra công cụ web (Desktop)',
  claim: 'Nhận phiên nghiên cứu',
  research: 'Agent nghiên cứu',
  precheck: 'Kiểm tra trước khi gửi',
  submit: 'Gửi kết quả cho backend',
});
const STEPS = Object.freeze(Object.keys(STEP_LABELS));

function tagged(kind, message, extra = {}) { return Object.assign(new Error(message), { kind }, extra); }
function writeJson(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file); }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function sha(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function refArg(v) { const s = String(v || ''); if (!/^[A-Za-z0-9_-]{4,64}$/.test(s)) throw tagged('invalid', 'Mã phiên không hợp lệ.'); return s; }

/** First JSON object in a model answer (fenced or bare). */
function parseJson(text) {
  const s = String(text || '');
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const body = fence ? fence[1] : s;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(body.slice(start, end + 1)); } catch { return null; }
}

function errInfo(e) { return { kind: (e && (e.kind || e.code)) || 'error', code: (e && e.code) || null, message: String((e && e.message) || e).slice(0, 400), outcome: (e && e.outcome) || null }; }

class MarketResearchService {
  /**
   * @param {object} o
   * @param {(action: string, method: string, data: object) => Promise<object>} o.call backend `market-research` workflow
   * @param {object} o.skillEco SkillEcosystemService
   * @param {object} o.seoData SeoDataService
   * @param {(opts: {providerId: string}) => object} o.createAgent Core agent factory
   * @param {(providerId: string) => Promise<string|null>} [o.model] AI Providers model preference
   * @param {string} [o.providerId]
   * @param {string} o.rootDir local run records
   */
  constructor({ call, skillEco, seoData, createAgent, model = async () => null, providerId = 'google-antigravity', rootDir, emit = () => {}, now = () => Date.now(), webResearch = null }) {
    /** Desktop read-only web tools (research-tools/WebResearch); null = no live web evidence. */
    this.webResearch = webResearch;
    this.callWf = call;
    this.skillEco = skillEco;
    this.seoData = seoData;
    this.createAgent = createAgent;
    this.model = model;
    this.providerId = providerId;
    this.rootDir = rootDir;
    this.emit = emit;
    this.now = now;
    this.active = new Map(); // session_ref → { controller, record, session }
  }

  call(action, method = 'GET', data = {}) { return this.callWf(action, method, data); }

  // -----------------------------------------------------------------------------------------------
  // Read models
  // -----------------------------------------------------------------------------------------------

  /** Step 1.5 state for a website: backend overview of its cluster, readiness, local discovery and run state. */
  /**
   * Cluster-level Step 1.5 state. Resolved by cluster key, else by website, else the Owner's cluster(s) — never only
   * through the website picked elsewhere. A cluster without an open session also carries its latest closed session
   * (rejected / cancelled research stays visible; older backends: read from history).
   */
  async overview(siteId, { providerId = null, selected = false, clusterKey = null } = {}) {
    const ov = await this.overviewRead();
    let cluster = resolveCluster(ov.clusters, { siteId, clusterKey });
    const unbound = !cluster && siteId != null && (ov.unbound_sites || []).some((s) => Number(s.site_id) === Number(siteId));
    const anchor = cluster && cluster.sites && cluster.sites[0] ? Number(cluster.sites[0].site_id) : (siteId != null ? Number(siteId) : null);
    let latestUnknown = false;
    if (cluster && !cluster.open_session && !Object.prototype.hasOwnProperty.call(cluster, 'latest_session') && anchor != null) {
      try { cluster = { ...cluster, latest_session: latestClosedFromHistory(await this.history(anchor)) }; } catch { latestUnknown = true; }
    }
    const siteIds = cluster ? cluster.sites.map((s) => Number(s.site_id)) : (siteId != null ? [Number(siteId)] : []);
    const discovery = anchor != null ? await this.discover(anchor, { siteIds, providerId, selected }).catch((e) => ({ error: errInfo(e) })) : null;
    const ref = cluster && cluster.open_session ? cluster.open_session.session_ref : null;
    let notices = [];
    try { notices = ((await this.call('notices', 'GET', {})).notices || []).filter((n) => !cluster || !n.context || !n.context.industry_context_key || n.context.industry_context_key === cluster.industry_context_key); } catch { /* optional */ }
    return {
      gate_mode: ov.gate_mode || 'advisory',
      cluster,
      clusters: (ov.clusters || []).map((c) => ({ industry_context_key: c.industry_context_key, name: c.name, sites: (c.sites || []).map((s) => ({ site_id: s.site_id, domain: s.domain })) })),
      anchor_site_id: anchor,
      latest_unknown: latestUnknown,
      unbound,
      discovery,
      notices,
      run: ref ? this.runState(ref) : null,
      steps: STEPS.map((id) => ({ id, label: STEP_LABELS[id] })),
    };
  }

  /** The overview, where every open revision says whether it changes the report (an older server: read its session). */
  async overviewRead() {
    const ov = await this.call('overview', 'GET', {});
    const clusters = await Promise.all((ov.clusters || []).map(async (c) => {
      if (!needsSession(c.open_session)) return c;
      try { return { ...c, open_session: withDraft(c.open_session, await this.session(c.open_session.session_ref)) }; } catch { return c; }
    }));
    return { ...ov, clusters };
  }

  /** Step 1.5 state of every cluster the Owner can access (one read; used by the Prepare Owner workspace). */
  async clusters() {
    const ov = await this.overviewRead();
    return { gate_mode: ov.gate_mode || 'advisory', clusters: ov.clusters || [], unbound_sites: ov.unbound_sites || [] };
  }

  /**
   * Per-website GSC metrics exactly as the research received them, taken from the session or snapshot input
   * (export-preview 00-input.json, read only). Lets the review compare websites without a second GSC read and
   * without storing anything new. Inputs are immutable once claimed, so the compact result is kept in memory.
   */
  async siteMetrics({ sessionRef = null, snapshotRef = null }) {
    const key = snapshotRef ? `snap:${snapshotRef}` : `sess:${sessionRef}`;
    if (!this._metricsCache) this._metricsCache = new Map();
    if (this._metricsCache.has(key)) return this._metricsCache.get(key);
    const p = await this.exportPreview({ sessionRef, snapshotRef });
    const file = (p.files || []).find((f) => /(^|[/_-])00-input\.json$|^input\.json$/.test(String(f.name || '')));
    let doc = null;
    try { doc = file ? JSON.parse(String(file.content || '')) : null; } catch { doc = null; }
    const input = doc && (doc.input || doc);
    if (!input || !Array.isArray(input.sites)) return { available: false, reason: 'input_unavailable' };
    const out = { available: true, input_hash: (doc && doc.input_hash) || null, gsc_window: input.gsc_window || null, sites: input.sites.map(compactSiteGsc) };
    this._metricsCache.set(key, out);
    if (this._metricsCache.size > 8) this._metricsCache.delete(this._metricsCache.keys().next().value);
    return out;
  }

  /**
   * Dynamic discovery for one cluster: research skill candidates, every backend capability with its real Desktop
   * state (live tools, provider web tools, imported datasets, server-verified ones), and eligible datasets.
   */
  /**
   * The global Agent Provider as a Market Research provider: supported only with a verified Core security profile
   * (RESEARCH_PROVIDERS); the mock provider only where Desktop runs the mock research agent. Never a fallback.
   */
  describeProvider(providerId) {
    const id = providerId == null ? '' : String(providerId).trim();
    if (!id) return { id: null, label: 'Chưa chọn Agent Provider', supported: false, web: false, mock: false, reason: 'provider_required', message: 'Chưa chọn Agent Provider. Chọn provider ở thanh trên cùng.' };
    const p = Object.prototype.hasOwnProperty.call(RESEARCH_PROVIDERS, id) ? RESEARCH_PROVIDERS[id] : null;
    if (!p || (p.mock && this.providerId !== id)) {
      const ok = Object.values(RESEARCH_PROVIDERS).filter((x) => !x.mock).map((x) => x.label).join(', ');
      return { id, label: p ? p.label : id, supported: false, web: false, mock: !!(p && p.mock), reason: 'provider_unsupported', message: `Agent Provider "${id}" chưa hỗ trợ Market Research (hỗ trợ: ${ok}). Desktop không tự chuyển sang provider khác.` };
    }
    return { id, label: p.label, supported: true, web: !!p.web, mock: !!p.mock };
  }

  /** The selected provider for a run (start, resume, selective audit); refuses a missing or unsupported one. */
  selectProvider(providerId) {
    const d = this.describeProvider(providerId);
    if (!d.supported) throw tagged(d.reason, d.message);
    return d;
  }

  /**
   * `selected: true` = the caller passes the global Agent Provider (possibly none): discovery describes exactly that
   * provider. Without it (older read-only callers), the configured default is described.
   */
  async discover(siteId, { siteIds = null, skillId = null, providerId = null, selected = false } = {}) {
    const sites = (siteIds && siteIds.length ? siteIds : [siteId]).filter((x) => x != null).map(Number);
    const sel = selected ? this.describeProvider(providerId) : null;
    const provider = sel ? sel.id : (providerId && RESEARCH_PROVIDERS[providerId] ? providerId : this.providerId);
    const [ov, tools] = await Promise.all([
      this.skillEco ? this.skillEco.overview(siteId).catch(() => ({ skills: [] })) : { skills: [] },
      this.skillEco ? this.skillEco.toolsView(siteId).catch(() => []) : [],
    ]);
    const skills = this.skillCandidates(ov.skills || [], skillId);
    const datasets = [];
    const evidence = [];
    for (const sid of sites) {
      for (const d of (this.seoData ? this.seoData.list({ siteId: sid }) : [])) {
        if (d.dataset_type === 'web_sources') {
          // External research evidence (URL list): cited as dated manual sources (EXT-n), not a backend dataset.
          evidence.push({ id: d.id, site_id: d.site_id, vendor_name: d.vendor_name, dataset_label: d.dataset_label, collected_at: d.collected_at, rows: d.rows, freshness: d.freshness || null, selected: d.status === 'active' });
          continue;
        }
        const e = C.datasetEligible(d, sites);
        datasets.push({ id: d.id, site_id: d.site_id, domain: d.domain, vendor: d.vendor, vendor_name: d.vendor_name, dataset_type: d.dataset_type, dataset_label: d.dataset_label, subject: d.subject, collected_at: d.collected_at, rows: d.rows, freshness: d.freshness || null, eligible: e.ok, market: !!e.market, reason: e.ok ? null : e.reason, selected: e.ok && !!e.market });
      }
    }
    const model = provider && (!sel || sel.supported) ? await Promise.resolve(this.model(provider)).catch(() => null) : null;
    const capabilities = C.CAPABILITY_KEYS.map((key) => this.capabilityState(key, { tools, datasets, provider, evidence }));
    return {
      site_ids: sites,
      skills,
      capabilities,
      datasets,
      evidence,
      web_tools: this.webResearch ? { backends: this.webResearch.backends(), last_test: this.webResearch.lastTest ? { ok: this.webResearch.lastTest.ok, checked_at: this.webResearch.lastTest.checked_at, search: this.webResearch.lastTest.search.status, fetch: this.webResearch.lastTest.fetch.status } : null } : null,
      provider: sel ? { id: sel.id, label: sel.label, model, mock: sel.mock, web: sel.web, supported: sel.supported, selected_by: 'agent_provider', ...(sel.supported ? {} : { reason: sel.reason, message: sel.message }) } : { id: provider, label: (RESEARCH_PROVIDERS[provider] || {}).label || provider, model, mock: !!(RESEARCH_PROVIDERS[provider] || {}).mock, web: !!(RESEARCH_PROVIDERS[provider] || {}).web, supported: true },
      providers: Object.entries(RESEARCH_PROVIDERS).filter(([id, p]) => !p.mock || id === this.providerId).map(([id, p]) => ({ id, label: p.label, web: p.web })),
      budget: BUDGET,
    };
  }

  /** MR-S1 / MR-S2: real (repository) active skills only, ranked by relevance; fixtures are listed as excluded. */
  skillCandidates(list, wanted = null) {
    const real = [];
    const excluded = [];
    for (const s of list) {
      const origin = (s.origin && s.origin.kind) || (s.source && s.source.repository ? 'repository' : 'local');
      const row = { id: s.id, name: s.name, version: s.version, category: s.category || null, origin, origin_label: (s.origin && s.origin.label) || null, repository: (s.source && s.source.repository) || null, license: (s.source && s.source.license) || null, lifecycle: s.lifecycle, active: !!s.active };
      if (origin !== 'repository' || !s.active || INACTIVE_LIFECYCLE.includes(s.lifecycle)) { excluded.push({ ...row, reason: origin === 'fixture' ? 'Kỹ năng mẫu (mock), không dùng cho nghiên cứu thật.' : origin !== 'repository' ? 'Không có nguồn repository được kiểm chứng.' : 'Kỹ năng chưa kích hoạt.' }); continue; }
      const text = `${s.id} ${s.name} ${s.description || ''} ${s.category || ''}`.toLowerCase();
      row.score = SKILL_TERMS.reduce((n, t) => n + (text.includes(t) ? 1 : 0), 0) + (/seo-plan|market|competitor/.test(s.id) ? 3 : 0);
      real.push(row);
    }
    real.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    const selected = (wanted && real.find((s) => s.id === wanted)) || real[0] || null;
    return { selected, candidates: real, excluded };
  }

  capabilityState(key, { tools, datasets, provider, evidence = [] }) {
    const def = C.CAPABILITIES[key];
    const base = { key, label: def.label, verified_by: def.verified_by, source: def.source };
    if (def.verified_by === 'server') {
      if (key === 'imported_research') {
        const n = datasets.filter((d) => d.eligible).length;
        return { ...base, status: n ? 'available' : 'unavailable', detail: n ? `${n} dataset đã nhập có thể gắn làm bằng chứng (snapshot, không phải API trực tiếp).` : 'Chưa có dataset SEO đã nhập cho cụm này.', mode: 'snapshot' };
      }
      return { ...base, status: 'server', detail: 'Backend kiểm tra khi bắt đầu phiên.' };
    }
    if (def.source === 'provider') {
      // Web evidence comes from Desktop's own read-only tools (the provider's built-in web tools stay blocked).
      const p = RESEARCH_PROVIDERS[provider] || {};
      const toolId = key === 'web_search' ? 'desktop.web-search' : 'desktop.web-fetch';
      const ev = evidence.filter((e) => e.selected);
      const fallback = ev.length ? { fallback: 'imported_evidence', fallback_detail: `${ev.reduce((n, e) => n + e.rows, 0)} nguồn ngoài đã nhập (EXT-n) vẫn được trích dẫn.` } : {};
      if (!this.webResearch || !p.web) return { ...base, status: 'unavailable', detail: !this.webResearch ? 'Desktop chưa bật công cụ web.' : !provider ? 'Chưa chọn Agent Provider.' : `${p.label || provider} không nhận được MCP server của Desktop.`, tools: [toolId], ...fallback };
      const t = this.webResearch.lastTest;
      const part = t ? (key === 'web_search' ? t.search : t.fetch) : null;
      if (part && part.status !== 'verified' && part.status !== 'untested') {
        return { ...base, status: 'unavailable', detail: `Lần kiểm tra thật gần nhất (${t.checked_at}): ${part.message || part.status}. Có thể nhập bằng chứng ngoài (CSV/JSON) thay thế.`, tools: [toolId], ...fallback };
      }
      return { ...base, status: 'needs_probe', detail: `Công cụ Desktop ${toolId} (chỉ đọc): Desktop tìm/đọc thử thật trước khi nhận phiên${part ? `; lần gần nhất: ${part.status === 'verified' ? 'đạt' : part.status}` : ''}.`, tools: [toolId], mode: 'live', ...fallback };
    }
    // Paid / live tools: only a connected tool with a LIVE capability counts; an import never does.
    const live = (tools || []).filter((t) => t.mode === 'live' && LIVE_TOOL_STATUSES.has(t.status) && (t.provides || []).some((p) => def.desktop.includes(p.capability) && p.data_mode === 'live'));
    const imported = datasets.filter((d) => d.eligible && C.DATASET_TYPES.includes(d.dataset_type) && importCovers(key, d.dataset_type));
    if (live.length) return { ...base, status: 'untested', detail: `Đã kết nối ${live.map((t) => t.name).join(', ')}; Desktop chưa có lệnh gọi thử cho công cụ này nên chưa báo "verified" (D5).`, tools: live.map((t) => t.id), mode: 'live' };
    return { ...base, status: 'unavailable', detail: imported.length ? `Không có API trực tiếp. Dữ liệu nhập (${imported.map((d) => d.vendor_name).join(', ')}) được dùng qua "Dữ liệu nhập", không thay cho công cụ này.` : 'Chưa kết nối công cụ trực tiếp nào cung cấp chức năng này.', fallback: imported.length ? 'imported_research' : null };
  }

  async session(ref) { return this.call('session', 'GET', { session_ref: refArg(ref) }); }
  /** SEO-OPS API Connections relevant to research (configured / active; never "verified" by themselves). */
  async tools() { return this.call('tools', 'GET', {}); }
  /** SERP Quick Audit through the Owner's SerpApi connection on SEO-OPS (dry_run: plan and searches left only). */
  async serpQuickAudit(body) { return this.call('serp-quick-audit', 'POST', body); }
  async history(siteId) { return this.call('history', 'GET', { site_id: siteId }); }
  async snapshot(snapshotRef, format = 'full') { return this.call('snapshot', 'GET', { snapshot_ref: refArg(snapshotRef), format: format === 'compact' ? 'compact' : 'full' }); }
  async compare(targetRef, baseRef = null) { return this.call('compare', 'GET', { target_ref: refArg(targetRef), ...(baseRef ? { base_ref: refArg(baseRef) } : {}) }); }
  async exportPreview({ sessionRef = null, snapshotRef = null }) { return this.call('export-preview', 'GET', snapshotRef ? { snapshot_ref: refArg(snapshotRef) } : { session_ref: refArg(sessionRef) }); }
  async exportDrive({ sessionRef = null, snapshotRef = null }) { return this.call('export', 'POST', snapshotRef ? { snapshot_ref: refArg(snapshotRef) } : { session_ref: refArg(sessionRef) }); }

  /** Writes the backend export files into a folder the Owner picked (main-process dialog). */
  async saveExport({ sessionRef = null, snapshotRef = null, dir }) {
    if (!dir) throw tagged('invalid', 'Chưa chọn thư mục.');
    const p = await this.exportPreview({ sessionRef, snapshotRef });
    const folder = path.join(dir, String(p.drive_folder || 'market-research').split('/').map((x) => x.replace(/[^\w.-]+/g, '_')).join(path.sep));
    fs.mkdirSync(folder, { recursive: true });
    const written = [];
    for (const f of p.files || []) {
      const name = String(f.name || '').replace(/[^\w.-]+/g, '_');
      if (!name) continue;
      fs.writeFileSync(path.join(folder, name), String(f.content == null ? '' : f.content));
      written.push(name);
    }
    return { folder, files: written, kind: p.kind };
  }

  // -----------------------------------------------------------------------------------------------
  // Owner decisions (backend authority)
  // -----------------------------------------------------------------------------------------------

  async acknowledgeGaps(ref, { gapIds, gapsHash, note = null }) {
    return this.call('acknowledge-gaps', 'POST', { session_ref: refArg(ref), gap_ids: gapIds === 'all' ? 'all' : (Array.isArray(gapIds) ? gapIds.map(String).slice(0, 500) : []), gaps_hash: gapsHash || null, ...(note ? { note: String(note).slice(0, 2000) } : {}) });
  }

  /**
   * One explicit Owner approval of the exact draft version shown (draft_hash) and its unresolved-gap summary.
   * acknowledgeGaps is only sent for old backends that still require per-gap acknowledgement.
   */
  async approve(ref, { acknowledgeGaps = [], note = null, draftHash = null } = {}) {
    return this.call('approve', 'POST', { session_ref: refArg(ref), acknowledge_gaps: acknowledgeGaps.map(String).slice(0, 500), ...(draftHash ? { draft_hash: String(draftHash).slice(0, 80) } : {}), ...(note ? { note: String(note).slice(0, 2000) } : {}) });
  }

  /** Accepted re-audit → updates the current draft finding (backend authority; stale or weak evidence is refused). */
  async applyAudit(ref, body) { return this.call('apply-audit', 'POST', { ...body, session_ref: refArg(ref) }); }

  /** Skip / reopen / keep decisions of people, stored on SEO-OPS with the finding version. */
  async reviewDecision(ref, body) { return this.call('review-decision', 'POST', { ...body, session_ref: refArg(ref) }); }

  /** Objections of people and the agent's answers, stored on SEO-OPS; the report does not change. */
  async opinion(ref, body) { return this.call('opinion', 'POST', { ...body, session_ref: refArg(ref) }); }

  /** A finding taken out of the report under review comes back (backend authority). */
  async restoreFinding(ref, body) { return this.call('restore-finding', 'POST', { ...body, session_ref: refArg(ref) }); }

  /** Summaries rewritten from the current findings of a draft (refused when the draft changed meanwhile). */
  async syncSummary(ref, body) { return this.call('sync-summary', 'POST', { ...body, session_ref: refArg(ref) }); }

  async findingHistory(ref, findingId) {
    const id = Number(findingId);
    if (!Number.isInteger(id) || id <= 0) throw tagged('invalid', 'Mã phát hiện không hợp lệ.');
    return this.call('finding-history', 'GET', { session_ref: refArg(ref), finding_id: id });
  }

  /** New draft revision from the current approved snapshot (the snapshot itself is never edited). */
  async openRevision(snapshotRef, note = null) { return this.call('revise', 'POST', { snapshot_ref: refArg(snapshotRef), ...(note ? { note: String(note).slice(0, 2000) } : {}) }); }

  async requestChanges(ref, note) {
    if (!String(note || '').trim()) throw tagged('invalid', 'Nhập yêu cầu chỉnh sửa cho agent.');
    return this.call('request-changes', 'POST', { session_ref: refArg(ref), note: String(note).slice(0, 2000) });
  }

  /** Owner reopens a REJECTED session for review in place (same ref and findings; no agent run). */
  async reopen(ref, note = null) { return this.call('reopen', 'POST', { session_ref: refArg(ref), ...(note ? { note: String(note).slice(0, 2000) } : {}) }); }
  async reject(ref, note = null) { return this.call('reject', 'POST', { session_ref: refArg(ref), ...(note ? { note: String(note).slice(0, 2000) } : {}) }); }

  async cancel(ref, note = null) {
    this.stopLocal(ref, 'cancelled');
    return this.call('cancel', 'POST', { session_ref: refArg(ref), ...(note ? { note: String(note).slice(0, 2000) } : {}) });
  }

  stopLocal(ref, reason = 'cancelled') {
    const a = this.active.get(ref);
    if (!a) return false;
    a.cancelReason = reason;
    a.controller.abort();
    if (a.session && typeof a.session.cancel === 'function') a.session.cancel().catch(() => {});
    return true;
  }

  // -----------------------------------------------------------------------------------------------
  // One-click start / refresh / resume
  // -----------------------------------------------------------------------------------------------

  /** A run covers the whole cluster: data imported for any of its websites is on offer, as the screens show it. */
  async clusterSites(siteId) {
    const cluster = resolveCluster((await this.call('overview', 'GET', {})).clusters, { siteId });
    return cluster ? cluster.sites.map((s) => Number(s.site_id)) : null;
  }

  /**
   * Starts (or refreshes) research for the website's cluster and runs the agent in the background.
   * Returns at once with the backend session and the local run id; progress arrives as `marketResearch.progress`.
   */
  async start(siteId, opts = {}) {
    // The selected provider is checked before anything reaches the backend: no session is opened for a refused one.
    const sel = this.selectProvider(opts.providerId);
    const discovery = await this.discover(siteId, { siteIds: await this.clusterSites(siteId), skillId: opts.skillId, providerId: sel.id, selected: true });
    const web = opts.web !== false && discovery.provider.web;
    const declared = [];
    if (web) declared.push('web_search', 'web_fetch');
    for (const c of discovery.capabilities) if (c.status === 'untested') declared.push(c.key);
    const body = {
      site_id: Number(siteId),
      language: opts.language || 'vi',
      ...(opts.market ? { market: String(opts.market).slice(0, 64) } : {}),
      capabilities: [...new Set(declared)],
      ...(opts.notes ? { notes: String(opts.notes).slice(0, 2000) } : {}),
    };
    const res = await this.call(opts.refresh ? 'refresh' : 'start', 'POST', body);
    const sessionRef = res.session && res.session.session_ref;
    if (!sessionRef) throw tagged('rejected', 'Backend không trả mã phiên nghiên cứu.');
    const runId = this.launch(sessionRef, { ...opts, discovery, web });
    return { ...res, run_id: runId };
  }

  /** Runs the agent for an existing open session (after "request changes" or an interrupted run). */
  async resume(ref, siteId, opts = {}) {
    const sessionRef = refArg(ref);
    const sel = this.selectProvider(opts.providerId);
    const discovery = await this.discover(siteId, { siteIds: await this.clusterSites(siteId), skillId: opts.skillId, providerId: sel.id, selected: true });
    const web = opts.web !== false && discovery.provider.web;
    return { session_ref: sessionRef, run_id: this.launch(sessionRef, { ...opts, discovery, web }) };
  }

  launch(sessionRef, opts) {
    if (this.active.has(sessionRef)) throw tagged('conflict', 'Phiên này đang chạy trên Desktop.');
    const runId = `mrr_${crypto.randomBytes(8).toString('hex')}`;
    const controller = new AbortController();
    const entry = { controller, record: null, session: null, cancelReason: null };
    this.active.set(sessionRef, entry);
    const p = this.run(sessionRef, runId, opts, entry)
      .catch(() => null)
      .finally(() => { this.active.delete(sessionRef); });
    entry.promise = p;
    return runId;
  }

  /** Waits for a background run (tests and the E2E harness). */
  async wait(sessionRef) { const a = this.active.get(sessionRef); if (a && a.promise) await a.promise; return this.runState(sessionRef); }

  runsDir(ref) { return path.join(this.rootDir, 'runs', ref); }

  runs(ref) {
    const dir = this.runsDir(refArg(ref));
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /^mrr_[a-f0-9]{16}\.json$/.test(f)); } catch { return []; }
    return files.map((f) => readJson(path.join(dir, f))).filter(Boolean).sort((a, b) => (a.started_at < b.started_at ? 1 : -1));
  }

  run_(ref, id) { return readJson(path.join(this.runsDir(refArg(ref)), `${id}.json`)); }

  runState(ref) {
    const a = this.active.get(ref);
    if (a && a.record) return { ...summary(a.record), running: true };
    const last = this.runs(ref)[0];
    return last ? { ...summary(last), running: false } : null;
  }

  // -----------------------------------------------------------------------------------------------
  // The run
  // -----------------------------------------------------------------------------------------------

  async run(sessionRef, runId, opts, entry) {
    const { discovery } = opts;
    const signal = entry.controller.signal;
    const providerId = discovery.provider.id;
    const model = opts.model || discovery.provider.model || null;
    const skill = discovery.skills.selected && opts.skill !== false ? discovery.skills.selected : null;
    const rec = {
      id: runId,
      contract: 'seo-ops.market-research-run.v1',
      session_ref: sessionRef,
      started_at: new Date(this.now()).toISOString(),
      status: 'running',
      provider: { id: providerId, label: discovery.provider.label, selected_by: discovery.provider.selected_by || null, model, mock: discovery.provider.mock, profile: opts.web && this.webResearch ? 'restricted' : 'skill-porting', web: !!opts.web && !!this.webResearch },
      skill: skill ? { id: skill.id, version: skill.version, repository: skill.repository, origin: skill.origin } : null,
      external_run_ids: [],
      steps: STEPS.map((id) => ({ id, label: STEP_LABELS[id], status: 'pending', detail: null, at: null })),
      discovery: { capabilities: discovery.capabilities.map((c) => ({ key: c.key, status: c.status })), datasets: discovery.datasets.filter((d) => d.selected).map((d) => d.id), skills: discovery.skills.candidates.map((s) => s.id) },
      imports: [],
      gsc: [],
      probe: [],
      web: null,
      web_calls: [],
      evidence: [],
      tool_calls: [],
      permissions: [],
      outcomes: [],
      turns: [],
      precheck: null,
      submit: null,
      budget: null,
      knowledge: null,
      error: null,
    };
    entry.record = rec;
    const save = () => { try { writeJson(path.join(this.runsDir(sessionRef), `${runId}.json`), rec); } catch { /* best effort */ } };
    const step = (id, status, detail = null, note = null) => {
      const s = rec.steps.find((x) => x.id === id);
      if (s) Object.assign(s, { status, detail, note, at: new Date(this.now()).toISOString() });
      save();
      this.emit({ type: 'marketResearch.progress', sessionRef, runId, step: id, status, detail, run: summary(rec) });
    };
    const aborted = () => { if (signal.aborted) throw tagged(entry.cancelReason || 'cancelled', 'Đã dừng nghiên cứu.'); };
    let agent = null;
    let session = null;
    let mcp = null;
    let ledger = null;
    try {
      step('discover', 'done', `${discovery.skills.candidates.length} kỹ năng thật · ${discovery.capabilities.filter((c) => ['available', 'needs_probe', 'untested', 'server'].includes(c.status)).length}/${discovery.capabilities.length} chức năng có thể dùng · ${discovery.datasets.filter((d) => d.selected).length} dataset`);

      // 1. Attach imported datasets (existing SEO data import; the backend deduplicates by dataset id / hash).
      const chosen = Array.isArray(opts.datasetIds) ? discovery.datasets.filter((d) => d.eligible && opts.datasetIds.includes(d.id)) : discovery.datasets.filter((d) => d.selected);
      step('import', 'running', `${chosen.length} dataset`);
      for (const d of chosen) {
        aborted();
        const meta = this.seoData.meta(d.id);
        const env = C.datasetEnvelope(meta, this.seoData.rows(d.id));
        try {
          const r = await this.call('import', 'POST', { session_ref: sessionRef, ...env });
          rec.imports.push({ dataset_id: d.id, vendor: d.vendor, dataset_type: d.dataset_type, source_ref: r.source_ref, import_ref: r.import_ref, duplicate: !!r.duplicate, rows_sent: env.rows.length, rows_total: env.dataset.rows });
        } catch (e) {
          rec.imports.push({ dataset_id: d.id, vendor: d.vendor, dataset_type: d.dataset_type, error: errInfo(e) });
        }
      }
      const okImports = rec.imports.filter((i) => i.source_ref);
      step('import', chosen.length && !okImports.length ? 'failed' : 'done', chosen.length ? `${okImports.length}/${chosen.length} dataset đã gắn (${okImports.map((i) => i.source_ref).join(', ') || '—'})` : 'Không có dataset nhập phù hợp');

      // External evidence imported by the Owner (URL lists): dated manual sources EXT-n (no network needed).
      const evidence = this.externalEvidence(discovery, opts);
      rec.evidence = evidence.map((e) => ({ ref: e.ref, url: e.url, dataset_id: e.dataset_id, retrieved_at: e.retrieved_at }));

      // 2. Agent session. Web on: Desktop's read-only research MCP server (web_search / web_fetch) mapped to the
      // app capabilities web.search / web.fetch, the only tools the restricted profile + rule allow. Web off:
      // skill-porting (no tools at all).
      aborted();
      // 3a. Desktop's web tools are verified first by a real search + page read (no AI turn). Only verified tools
      // are given to the agent; otherwise the run has no tools at all.
      step('probe', 'running');
      let webTest = null;
      if (opts.web && this.webResearch) {
        const q = probeQuery(discovery, opts);
        webTest = await this.webResearch.selfTest({ query: q, market: opts.market || 'VN', signal });
        webTest.query = q;
        rec.web_test = { ok: webTest.ok, checked_at: webTest.checked_at, backend: webTest.backend, search: webTest.search, fetch: webTest.fetch };
      }
      const useWeb = !!webTest && webTest.search.status === 'verified';
      rec.provider.profile = useWeb ? 'restricted' : 'skill-porting';
      rec.provider.web = useWeb;
      if (useWeb) {
        ledger = this.webResearch.newLedger({ runId, market: opts.market || 'VN' });
        mcp = await startResearchMcp({ ledger, signal, trace: (e) => { rec.web_calls.push(e); save(); } });
      }
      agent = this.createAgent({ providerId, web: useWeb, mcp });
      const externalRunId = `mr:${sessionRef}:${runId}`;
      rec.external_run_ids.push(externalRunId);
      session = await agent.createSession({ providerId, profile: useWeb ? 'restricted' : 'skill-porting', background: true, externalRunId, budget: BUDGET });
      entry.session = session;
      const onEvent = (e) => this.capture(rec, e);
      const turn = async (kind, prompt) => {
        aborted();
        const t = { kind, prompt_chars: prompt.length, prompt_hash: sha(prompt).slice(0, 16), started_at: new Date(this.now()).toISOString() };
        rec.turns.push(t);
        const transcript = (answer) => {
          // Local evidence only (userData/market-research/runs): exact context and answer of each turn.
          try { writeJson(path.join(this.runsDir(sessionRef), `${runId}.turn-${rec.turns.length}-${kind}.json`), { kind, prompt, answer: answer == null ? null : String(answer) }); } catch { /* best effort */ }
        };
        try {
          const r = await session.run({ prompt, model, onEvent, signal });
          transcript(r.text);
          t.outcome = r.outcome || { status: 'completed' };
          t.chars = String(r.text || '').length;
          rec.outcomes.push(t.outcome);
          return r;
        } catch (e) {
          transcript(null);
          t.outcome = e.outcome || { status: signal.aborted ? 'cancelled' : 'error', reason: String(e.message || e).slice(0, 300) };
          rec.outcomes.push(t.outcome);
          throw Object.assign(e, { outcome: t.outcome });
        } finally {
          t.ended_at = new Date(this.now()).toISOString();
          try { rec.budget = session.budgetStatus(); } catch { /* older core */ }
          save();
        }
      };
      const stopOn = (r, what) => {
        const st = r && r.outcome && r.outcome.status;
        if (st && st !== 'completed') throw tagged(st, `${what} kết thúc: ${outcomeLabel(st)}.`, { outcome: r.outcome });
      };

      // 3b. Probe declaration for the claim: Desktop web self-test results; paid tools stay honest.
      const probe = [];
      const checkedAt = () => new Date(this.now()).toISOString();
      if (webTest) {
        const t = webTest;
        const q = t.query;
        probe.push(t.search.status === 'verified'
          ? { capability: 'web_search', status: 'verified', checked_at: t.checked_at, tool_id: 'desktop.web-search', evidence: `Desktop tìm thử "${q.slice(0, 60)}" qua ${t.backend}: ${t.search.results} kết quả (${String(t.search.first_url || '').slice(0, 100)}).` }
          : { capability: 'web_search', status: 'unavailable', checked_at: t.checked_at, limitations: [String(t.search.message || t.search.status).slice(0, 200)] });
        probe.push(t.fetch.status === 'verified'
          ? { capability: 'web_fetch', status: 'verified', checked_at: t.checked_at, tool_id: 'desktop.web-fetch', evidence: `Desktop đọc thử ${String(t.fetch.url).slice(0, 120)}: HTTP ${t.fetch.http_status}, ${t.fetch.chars} ký tự.` }
          : { capability: 'web_fetch', status: t.search.status === 'verified' ? 'untested' : 'unavailable', checked_at: t.checked_at, limitations: [String(t.fetch.message || 'Chưa đọc thử được trang nào.').slice(0, 200)] });
      } else {
        const why = opts.web ? 'Desktop chưa bật công cụ web.' : 'Chạy không dùng công cụ web (hồ sơ skill-porting).';
        probe.push({ capability: 'web_search', status: 'unavailable', checked_at: checkedAt(), limitations: [why] });
        probe.push({ capability: 'web_fetch', status: 'unavailable', checked_at: checkedAt(), limitations: [why] });
      }
      for (const c of discovery.capabilities) {
        if (c.verified_by !== 'agent' || c.source === 'provider') continue;
        probe.push({ capability: c.key, status: c.status === 'untested' ? 'untested' : 'unavailable', checked_at: checkedAt(), limitations: [String(c.detail || '').slice(0, 200)] });
      }
      rec.probe = probe;
      step('probe', 'done', probe.map((p) => `${p.capability}: ${p.status}`).join(' · '));
      // requireWeb: stop before claiming when no web tool works, so the session stays open (awaiting_agent) for
      // another provider instead of producing a research draft without external evidence.
      if (opts.requireWeb && !probe.some((p) => ['web_search', 'web_fetch'].includes(p.capability) && p.status === 'verified')) {
        throw tagged('web_unavailable', `Provider ${providerId} không dùng được công cụ web; phiên chưa được nhận, có thể chạy lại bằng provider khác.`);
      }

      // 4. Claim with the probe; the lease token stays in this process.
      aborted();
      step('claim', 'running');
      const claim = await this.call('claim', 'POST', { session_ref: sessionRef, agent: `seo-ops-desktop/${providerId}`, capability_probe: probe });
      const lease = claim.lease_token;
      const input = claim.input || {};
      const verified = (claim.capabilities && claim.capabilities.verified) || [];
      if (ledger) ledger.own = new Set(((input.input && input.input.sites) || []).map((x) => String(x.domain || '').replace(/^www\./, '').toLowerCase()).filter(Boolean));
      rec.claim = { lease_expires_at: claim.lease_expires_at, verified, probe_issues: claim.probe_issues || [], citable_sources: (input.citable_sources || []).length, imported_data: (input.imported_data || []).length };
      step('claim', 'done', `Đã nhận phiên · chức năng kiểm chứng: ${verified.join(', ') || 'không có'}`);

      // 5. Targeted GSC reads (live backend data) for the strongest imported keywords.
      const gscPackets = [];
      const gscMissed = [];
      if (verified.includes('gsc')) {
        step('gsc', 'running');
        const terms = keywordTerms(input.imported_data || []);
        const domains = new Map(((input.input && input.input.sites) || []).map((x) => [Number(x.site_id), x.domain || null]));
        const siteList = [...new Set(((input.input && input.input.cluster && input.input.cluster.site_ids) || discovery.site_ids).map(Number))].map((id) => ({ site_id: id, domain: domains.get(id) || null }));
        if (terms.length) {
          const results = await gscTerms.readSites({
            sites: siteList,
            check: aborted,
            read: (sid) => this.call('gsc-queries', 'GET', { session_ref: sessionRef, site_id: sid, terms: terms.join(','), days: 90, limit: gscTerms.ROWS_PER_SITE, sort: 'impressions' }),
          });
          for (const r of results) {
            const site = { site_id: r.site_id, domain: r.domain };
            if (r.error) { rec.gsc.push({ ...site, error: errInfo(r.error) }); gscMissed.push(site); continue; }
            rec.gsc.push({ ...site, terms: terms.length, rows: (r.data.rows || []).length, source_ref: r.data.source_ref || null });
            gscPackets.push({ ...site, ...r.data });
          }
          const text = gscTerms.resultText(results, terms.length);
          step('gsc', 'done', text.detail, text.note);
        } else step('gsc', 'done', 'Không có từ khóa nhập để đối chiếu; dùng số liệu GSC trong input');
      } else {
        const gscState = ((claim.capabilities && claim.capabilities.statuses) || {}).gsc || {};
        step('gsc', 'skipped', gscState.detail === 'read_failed' ? 'Chưa đọc được dữ liệu Search Console khi mở phiên. Đây là lỗi đọc dữ liệu, không phải website không có Search Console.' : 'GSC chưa được backend xác nhận cho cụm này');
      }

      // 6. Skill knowledge (Core resolveKnowledgeContext) + research turn.
      let knowledge = null;
      if (skill && this.skillEco) {
        try {
          knowledge = await this.skillEco.knowledgeContext(skill.id, { task: 'Market research for SEO strategy: demand, segments, search intent, competitors, pricing, seasonality, trends, content gaps', siteId: discovery.site_ids[0], capabilities: ['keyword.research', 'competitor.discovery', 'serp.analysis', 'search.performance'], availableData: verified, budget: 1800 });
          rec.knowledge = { skill_id: skill.id, hash: knowledge && knowledge.hash, tokens: knowledge && knowledge.budget ? knowledge.budget.used || null : null, sections: ((knowledge && knowledge.selected) || []).map((s) => ({ section_id: s.section_id, title: s.title, tokens: s.tokens })).slice(0, 20) };
        } catch (e) { rec.knowledge = { skill_id: skill.id, error: errInfo(e) }; }
      }
      step('research', 'running', skill ? `Kỹ năng: ${skill.name}` : 'Không dùng kỹ năng');
      const prompt = researchPrompt({ input, verified, knowledge, skill, gscPackets, gscMissed, web: useWeb, evidence, market: opts.market || 'VN' });
      rec.prompt = { chars: prompt.length, hash: sha(prompt).slice(0, 16) };
      let r = await turn('research', prompt);
      stopOn(r, 'Lượt nghiên cứu');
      step('research', 'done', `${String(r.text || '').length} ký tự${ledger ? ` · ${ledger.searches} lượt tìm, ${ledger.fetches} trang đọc qua công cụ Desktop` : ''}`);

      // 7. Pre-check / submit with repairs in the same session.
      const extraSources = (input.citable_sources || []).map((s) => ({ ...s }));
      const inputEvidence = [input.imported_data || [], input.citable_sources || [], (input.input && input.input.sites) || [], gscPackets];
      let repairs = 0;
      const siteIds = (input.input && input.input.cluster && input.input.cluster.site_ids) || discovery.site_ids;
      const evidenceValues = (o) => [...inputEvidence, (o.sources || []).filter((s) => s.excerpt).map((s) => s.excerpt), rec.tool_calls.map((c) => c.result || ''), ledger ? ledger.evidenceText() : [], evidence.map((e) => `${e.title} ${e.excerpt}`)];
      let checked = null; // output after the quality self-check (submitted as is unless the backend asks for a repair)
      for (;;) {
        aborted();
        step('precheck', 'running');
        let output = checked || parseJson(r.text);
        checked = null;
        let issues;
        if (!output) issues = [{ path: '$', code: 'json_invalid', message: 'Answer is not a JSON object.' }];
        else {
          output = finalizeOutput(output, { sessionRef, providerId, model, runId, skill, knowledge, verified, ledger, evidence, market: opts.market || 'VN' });
          const v = C.validateOutput(output, { sessionRef, siteIds, extraSources, verified });
          const trace = C.traceNumbers(output, evidenceValues(output));
          rec.precheck = { ok: v.ok, issues: v.issues.slice(0, 50), warnings: v.warnings.slice(0, 50), stats: v.stats, trace };
          issues = v.issues;
        }
        // Quality self-check, once per run: the Agent corrects its own over-claims before the Owner sees the report.
        // It never blocks: an unusable answer leaves the valid output as it was.
        if (!issues.length && !rec.quality) {
          const flagged = Q.checkResult(output);
          rec.quality = { rules_version: Q.RULES_VERSION, flagged: [...flagged].map(([finding, codes]) => ({ finding, codes })), revised: [], host_fixed: [], refused: [], remaining: [...flagged.keys()], error: null };
          if (flagged.size) {
            step('precheck', 'running', `Agent tự rà ${flagged.size} kết luận vượt bằng chứng`);
            let answer = null;
            try {
              const q = await turn('quality', QC.selfCheckPrompt(output, flagged, sessionRef));
              stopOn(q, 'Lượt tự rà soát');
              answer = parseJson(q.text);
              if (!answer) rec.quality.error = { kind: 'json_invalid' };
            } catch (e) {
              if (signal.aborted) throw e;
              rec.quality.error = errInfo(e);
            }
            const res = QC.applySelfCheck(output, answer, flagged, { evidenceValues: evidenceValues(output), valid: (o) => C.validateOutput(o, { sessionRef, siteIds, extraSources, verified }).ok });
            Object.assign(rec.quality, { revised: res.revised, host_fixed: res.host_fixed, refused: res.refused, remaining: res.remaining });
            checked = res.output;
            continue;
          }
        }
        if (!issues.length) {
          rec.quality.remaining = [...Q.checkResult(output).keys()]; // a later repair may have rewritten a finding
          step('precheck', 'done', `${rec.precheck.stats.findings} phát hiện · ${rec.precheck.trace.untraced} số chưa truy được nguồn`);
          step('submit', 'running');
          try {
            const sub = await this.call('submit', 'POST', { session_ref: sessionRef, lease_token: lease, output });
            rec.submit = { ok: true, status: sub.session && sub.session.status, validation: sub.validation ? { ok: sub.validation.ok, warnings: (sub.validation.warnings || []).length } : null, repairs };
            step('submit', 'done', `Đã gửi · trạng thái ${sub.session && sub.session.status}`);
            break;
          } catch (e) {
            const v = e.body && e.body.error && e.body.error.details && e.body.error.details.validation;
            if (!v || repairs >= MAX_REPAIRS) throw e;
            issues = (v.issues || []).slice(0, 40);
            rec.submit = { ok: false, rejected: issues.length, repairs };
            step('submit', 'retry', `Backend từ chối (${issues.length} lỗi) — sửa trong cùng phiên`);
          }
        } else if (repairs >= MAX_REPAIRS) {
          throw tagged('invalid_output', `Kết quả vẫn sai sau ${repairs} lần sửa: ${issues.slice(0, 3).map((i) => `${i.path} ${i.code}`).join('; ')}`);
        } else {
          step('precheck', 'retry', `${issues.length} lỗi — yêu cầu agent sửa`);
        }
        repairs += 1;
        r = await turn('repair', repairPrompt(issues, sessionRef));
        stopOn(r, 'Lượt sửa');
      }
      rec.status = 'submitted';
    } catch (e) {
      rec.error = errInfo(e);
      rec.status = signal.aborted ? 'cancelled' : 'failed';
      const cur = rec.steps.find((s) => s.status === 'running' || s.status === 'retry');
      if (cur) Object.assign(cur, { status: rec.status === 'cancelled' ? 'cancelled' : 'failed', detail: rec.error.message, at: new Date(this.now()).toISOString() });
    } finally {
      if (session) { try { rec.budget = session.budgetStatus(); } catch { /* older core */ } await session.close().catch(() => {}); }
      if (ledger) { rec.web = ledger.summary(); rec.web_evidence = ledger.evidenceRecords(); }
      if (mcp) await mcp.close().catch(() => {});
      if (agent && typeof agent.shutdown === 'function') await agent.shutdown().catch(() => {});
      rec.ended_at = new Date(this.now()).toISOString();
      save();
      this.emit({ type: 'marketResearch.progress', sessionRef, runId, step: null, status: rec.status, detail: rec.error ? rec.error.message : null, run: summary(rec) });
    }
    return rec;
  }

  /** Rows of selected `web_sources` imports as dated manual sources EXT-n (Owner-supplied external evidence). */
  externalEvidence(discovery, opts = {}) {
    const out = [];
    const ids = Array.isArray(opts.evidenceIds) ? opts.evidenceIds : (discovery.evidence || []).filter((e) => e.selected).map((e) => e.id);
    for (const id of ids) {
      const meta = this.seoData && this.seoData.meta(id);
      if (!meta || meta.dataset_type !== 'web_sources') continue;
      for (const r of (this.seoData.rows(id) || []).slice(0, 60)) {
        if (!r || !r.url || !/^https?:\/\//i.test(String(r.url))) continue;
        out.push({
          ref: `EXT-${out.length + 1}`,
          dataset_id: id,
          url: String(r.url).slice(0, 2048),
          title: String(r.title || r.source_name || r.url).slice(0, 300),
          excerpt: String(r.excerpt || '').slice(0, 1000),
          published_at: r.published_at || null,
          retrieved_at: r.retrieved_at || meta.collected_at,
          market: r.market || opts.market || null,
          topic: r.topic || null,
        });
        if (out.length >= 60) return out;
      }
    }
    return out;
  }

  /** Tool calls and permission decisions from Core events (no prompt text, no tool output beyond 300 chars). */
  capture(rec, e) {
    if (!e || typeof e !== 'object') return;
    if (e.type === 'security' && e.security && e.security.type === 'permission.decided') {
      const s = e.security;
      const res = (s.resources || [])[0] || {};
      rec.permissions.push({ toolCallId: s.toolCallId || null, tool: s.toolName || null, operation: s.operation || null, decision: s.decision, layer: s.layer || null, resource_type: res.type || null, resource: res.value ? String(res.value).slice(0, 200) : null, at: e.timestamp || null });
      const call = rec.tool_calls.find((c) => c.toolCallId && c.toolCallId === s.toolCallId);
      if (call) Object.assign(call, { operation: s.operation, network: s.operation === 'network', allowed: s.decision === 'allow', resource_type: res.type || call.resource_type, resource: res.value ? String(res.value).slice(0, 200) : call.resource });
      return;
    }
    if (!/^tool\./.test(String(e.type))) return;
    const at = e.timestamp || null;
    e = e.event && typeof e.event === 'object' ? e.event : e; // Core wraps provider tool events in `event`
    let call = rec.tool_calls.find((c) => c.toolCallId && c.toolCallId === e.toolCallId);
    if (!call) {
      const perm = rec.permissions.find((p) => p.toolCallId && p.toolCallId === e.toolCallId);
      call = { toolCallId: e.toolCallId || null, name: e.name || null, title: e.title ? String(e.title).slice(0, 160) : null, kind: e.kind || null, status: e.status || 'pending', operation: perm ? perm.operation : null, network: perm ? perm.operation === 'network' : e.kind === 'fetch', allowed: perm ? perm.decision === 'allow' : null, resource_type: perm ? perm.resource_type : null, resource: perm ? perm.resource : (e.request && (e.request.url || e.request.query) ? String(e.request.url || e.request.query).slice(0, 200) : null), at };
      rec.tool_calls.push(call);
    }
    if (e.name && !call.name) call.name = e.name;
    if (e.type === 'tool.blocked') { call.status = 'blocked'; call.allowed = false; call.reason = e.reason || e.by || null; }
    else if (e.type !== 'tool.allowed' && e.status) call.status = e.status;
    if (e.failure) call.failure = String(e.failure).slice(0, 200);
  }
}

function importCovers(capability, datasetType) {
  const map = { keyword_volume_tool: ['keywords', 'organic_positions'], competitor_traffic_tool: ['competitors'], serp_snapshot: ['serp'] };
  return (map[capability] || []).includes(datasetType);
}

function outcomeLabel(status) {
  return ({ budget_exceeded: 'vượt ngân sách', quota_exhausted: 'hết quota provider', permission_denied: 'bị từ chối quyền', security_violation: 'vi phạm bảo mật', provider_disconnected: 'mất kết nối provider', timeout: 'quá thời gian', cancelled: 'đã hủy' })[status] || status;
}

function summary(rec) {
  return {
    id: rec.id,
    session_ref: rec.session_ref,
    status: rec.status,
    started_at: rec.started_at,
    ended_at: rec.ended_at || null,
    provider: rec.provider,
    skill: rec.skill,
    steps: rec.steps,
    imports: rec.imports.length,
    tool_calls: rec.tool_calls.length,
    outcomes: rec.outcomes.map((o) => o.status),
    budget: rec.budget,
    precheck: rec.precheck ? { ok: rec.precheck.ok, issues: rec.precheck.issues.length, untraced: rec.precheck.trace ? rec.precheck.trace.untraced : null } : null,
    quality: rec.quality ? { flagged: rec.quality.flagged.length, revised: rec.quality.revised.length + rec.quality.host_fixed.length, remaining: rec.quality.remaining.length, error: rec.quality.error ? rec.quality.error.kind || 'error' : null } : null,
    error: rec.error,
  };
}

/** Keywords from imported keyword/position datasets, strongest first (for `gsc-queries`). */
function keywordTerms(imported) {
  const rows = [];
  for (const d of imported) for (const r of (d.rows || [])) if (r && r.keyword) rows.push(r);
  const seen = new Set();
  return C.topRows('keywords', rows, 200).map((r) => String(r.keyword).trim().toLowerCase()).filter((k) => k && k.length <= 120 && !seen.has(k) && seen.add(k)).slice(0, C.LIMITS.gsc_query_terms);
}

function probeQuery(discovery, opts) {
  return String(opts.probeQuery || `${opts.industryName || (discovery.cluster && discovery.cluster.name) || 'thị trường ngành hàng'} ${opts.market === 'VN' || !opts.market ? 'Việt Nam' : opts.market}`).replace(/\s+/g, ' ').trim().slice(0, 120);
}

function probePrompt(discovery, opts) {
  const q = String(opts.probeQuery || `${opts.market || ''} thị trường ${opts.industryName || 'ngành hàng của website'}`).trim().slice(0, 120);
  return [
    'MR_PROBE — kiểm tra công cụ cho phiên nghiên cứu thị trường SEO-OPS.',
    `1. Dùng công cụ tìm kiếm web đúng một lần với truy vấn: "${q}".`,
    '2. Mở (fetch) đúng một URL đầu tiên trong kết quả.',
    'Không làm gì khác, không đọc hay ghi file. Trả lời DUY NHẤT một JSON: {"results": <số kết quả thấy được>, "first_url": "<url>", "fetched": true|false}.',
  ].join('\n');
}

function compactInput(input) {
  const i = input || {};
  const out = { ...i };
  delete out.output_contract;
  delete out.submit;
  delete out.probe;
  out.imported_data = (i.imported_data || []).map((d) => ({ source_ref: d.source_ref, tool: d.tool, title: d.title, collected_at: d.collected_at, rows_in_prompt: Math.min((d.rows || []).length, C.PROMPT_ROWS) }));
  if (i.input && typeof i.input === 'object') {
    // Prompt budget: with the full production input (405k chars) the model reported the GSC detail of sites 2-6 as
    // cut off although it was in the prompt. Keep every site, in compact form, instead of all detail for a few.
    const inner = { ...i.input };
    if (inner.industry_context && typeof inner.industry_context === 'object') {
      const { discovery, breakout, match, ...ic } = inner.industry_context;
      inner.industry_context = { ...ic, omitted_for_prompt: ['discovery', 'breakout', 'match'].filter((k) => inner.industry_context[k] != null) };
    }
    if (Array.isArray(inner.sites)) inner.sites = inner.sites.map(compactSite);
    out.input = inner;
  }
  return out;
}

const QUERY_LIST_ROWS = 20;
const QUERY_COLUMNS = ['query', 'clicks', 'impressions', 'ctr', 'position', 'clicks_28d', 'impressions_28d', 'clicks_prev_28d', 'impressions_prev_28d'];

/** One site for the prompt: GSC query lists deduplicated into one table (top rows per list, list tags kept). */
function compactSite(site) {
  if (!site || typeof site !== 'object' || !site.gsc || !site.gsc.queries || !site.gsc.queries.lists) return site;
  const q = site.gsc.queries;
  const rows = new Map();
  for (const [list, items] of Object.entries(q.lists || {})) {
    for (const r of (Array.isArray(items) ? items : []).slice(0, QUERY_LIST_ROWS)) {
      if (!r || !r.query) continue;
      if (!rows.has(r.query)) rows.set(r.query, { row: QUERY_COLUMNS.map((c) => (r[c] === undefined ? null : r[c])), lists: [] });
      rows.get(r.query).lists.push(list);
    }
  }
  const { lists, ...rest } = q;
  return {
    ...site,
    gsc: {
      ...site.gsc,
      queries: {
        ...rest,
        query_table: { columns: [...QUERY_COLUMNS, 'lists'], rows: [...rows.values()].map((x) => [...x.row, x.lists.join(',')]), rows_per_list: QUERY_LIST_ROWS, lists: Object.keys(lists || {}) },
      },
    },
  };
}

function packets(imported, gsc) {
  const lines = [];
  for (const d of imported) {
    lines.push(`### ${d.source_ref} · ${d.title || d.tool} · thu thập ${d.collected_at || '?'}`);
    (d.rows || []).slice(0, C.PROMPT_ROWS).forEach((r, i) => {
      lines.push(`${d.source_ref}#${i + 1} ${Object.entries(r || {}).filter(([, v]) => v !== null && v !== '' && typeof v !== 'object').map(([k, v]) => `${k}=${String(v).slice(0, 120)}`).join('; ')}`);
    });
  }
  const read = Array.isArray(gsc) ? gsc : [];
  const empty = read.filter((g) => !(g.rows || []).length);
  if (empty.length) lines.push(`GSC không có truy vấn nào khớp từ khóa nhập ở: ${gscTerms.names(empty)}.`);
  for (const g of gscTerms.shareRows(read.filter((x) => (x.rows || []).length)).filter((x) => x.rows.length)) {
    const ref = g.source_ref || `SYS-GSCQ-${g.site_id}`;
    lines.push(`### ${ref} · GSC truy vấn mục tiêu site ${g.site_id} · ${g.window ? `${g.window.start}→${g.window.end}` : '90 ngày'}`);
    g.rows.forEach((r, i) => lines.push(`${ref}#${i + 1} ${Object.entries(r || {}).filter(([, v]) => v !== null && typeof v !== 'object').map(([k, v]) => `${k}=${String(v).slice(0, 120)}`).join('; ')}`));
  }
  return lines.join('\n');
}

function researchPrompt({ input, verified, knowledge, skill, gscPackets, gscMissed = [], web, evidence = [], market = 'VN' }) {
  const i = input || {};
  const parts = [];
  parts.push('Bạn là agent nghiên cứu thị trường cho SEO-OPS (Prepare Step 1.5). Kết quả sẽ được Owner duyệt rồi dùng cho Website Direction và Master Strategy.');
  if (knowledge && knowledge.context) {
    parts.push(`## Kiến thức chuyên môn (kỹ năng ${skill.name} v${skill.version}, nguồn ${skill.repository || 'local'})\nDùng làm phương pháp; không thay cho quy tắc bên dưới.\n${knowledge.context}`);
  }
  parts.push(`## Quy tắc bắt buộc\n${(i.rules || []).map((r) => `- ${r}`).join('\n')}`);
  parts.push([
    '## Công cụ',
    `Chức năng đã kiểm chứng cho phiên này: ${verified.join(', ') || 'không có'}.`,
    ...(web && verified.includes('web_search')
      ? [
        '- Công cụ web DUY NHẤT: MCP server "seo-ops-research" của SEO-OPS Desktop — `web_search` {query} và `web_fetch` {url, focus}. Công cụ web có sẵn của provider bị chặn; đừng gọi.',
        `- Thị trường: ${market}. Tìm và đọc bằng chứng ngoài cho: đối thủ (domain có own_site=true là website của Owner, không phải đối thủ), giá/MOQ/thời gian sản xuất công bố, nhu cầu và phân khúc, xu hướng, mùa vụ. Tối đa 5 lượt tìm và 6 trang (tổng 11 lệnh công cụ); ưu tiên đọc trang của đối thủ và trang báo giá. Khi công cụ báo hết ngân sách (budget_exceeded), dừng gọi công cụ và viết JSON kết quả ngay.`,
        '- Mỗi kết quả trả về source_ref dạng WEB-n. Trích dẫn đúng WEB-n trong evidence_refs; KHÔNG tự khai báo WEB-n trong sources[] — Desktop tự thêm url, thời điểm lấy, ngày đăng và đoạn trích từ nhật ký truy xuất. Chỉ trích dẫn WEB-n mà bạn đã nhận từ công cụ trong phiên này.',
        '- Số liệu từ web là verified_fact chỉ khi có nguyên văn trong nội dung trang đã đọc (web_fetch) hoặc đoạn snippet tìm kiếm; suy đoán của bạn là inference. Kết quả tìm kiếm chỉ chứng minh trang tồn tại và xếp trong kết quả, không chứng minh thị phần.',
      ]
      : ['- Không có công cụ web: không được gọi công cụ nào. Phần cần bằng chứng ngoài mà dữ liệu nhập không có thì ghi missing_evidence (capability tương ứng).']),
    '- Không đọc/ghi file, không chạy lệnh.',
    '- Dữ liệu nhập (IMP-*) là snapshot do Owner xuất từ công cụ SEO, không phải API trực tiếp: nêu ngày thu thập khi dùng.',
  ].join('\n'));
  parts.push(`## Nguồn có thể trích dẫn (không khai báo lại trong sources[], chỉ dùng ref trong evidence_refs)\n${(i.citable_sources || []).map((s) => `- ${s.ref} (${s.source_type}, ${s.scope}) ${s.title || ''}${s.url ? ` ${s.url}` : ''}`).join('\n') || '- (không có)'}`);
  if (evidence.length) {
    parts.push(`## Bằng chứng ngoài do Owner nhập (nguồn thủ công có ngày; trích dẫn bằng EXT-n, không khai báo lại)\n${evidence.map((e) => `- ${e.ref} ${e.title} ${e.url} · lấy ${e.retrieved_at || '?'}${e.published_at ? ` · đăng ${e.published_at}` : ''}${e.topic ? ` · ${e.topic}` : ''}${e.excerpt ? `\n  "${String(e.excerpt).slice(0, 400)}"` : ''}`).join('\n')}`);
  }
  const pk = packets(i.imported_data || [], gscPackets || []);
  if (pk) parts.push(`## Dữ liệu bằng chứng (dòng tiêu biểu; ref dòng: <ref>#<n>)\n${pk}`);
  if (gscMissed.length) parts.push(`Chưa đối chiếu được từ khóa nhập với GSC của: ${gscTerms.names(gscMissed)}. Đây là thiếu dữ liệu, không phải website không có truy vấn.`);
  parts.push(`## Input phiên\n<<<MR_INPUT\n${JSON.stringify(compactInput(i))}\nMR_INPUT>>>`);
  parts.push([
    '## Đầu ra',
    `Trả lời DUY NHẤT một JSON theo ${C.CONTRACTS.output}:`,
    `{"contract":"${C.CONTRACTS.output}","session_ref":"${i.session_ref}","research_date":"${i.research_date}","language":"vi","summary":"...","sections":{<đủ 10 mục: ${Object.keys(C.SECTIONS).join(', ')}>:{"summary":"...","findings":[{"key":"a-z0-9_.-","statement":"...","claim_type":"verified_fact|inference|assumption|missing_evidence","confidence":"high|medium|low","evidence_refs":["IMP-…","SYS-…","W1","section/key"],"site_ids":[],"missing":{"what":"","why":"","how_to_obtain":"","capability":""},"data":{}}]}},"sources":[{"ref":"W1","source_type":"web","capability":"web_search","url":"https://…","title":"","publisher":"","retrieved_at":"ISO-8601","published_at":"YYYY-MM-DD","market":"VN","excerpt":""}],"capabilities_used":[],"capabilities_missing":[]}`,
    '- Mỗi mục ít nhất một finding. Không bịa số, giá, đối thủ: số trong statement phải lấy từ dòng dữ liệu hoặc excerpt của nguồn đã trích.',
    `- statement và summary (chung, từng mục) là chữ cho Owner đọc. ${MARKDOWN_RULE}`,
    '- Số liệu GSC/website chỉ nói về website của Owner: finding dùng chúng làm verified_fact phải có site_ids.',
    '- capabilities_missing: liệt kê các chức năng chưa kiểm chứng mà lẽ ra cần cho mục bị thiếu.',
  ].join('\n'));
  // A backend that already sends these principles in its rules is not repeated.
  if (!(input.rules || []).includes(Q.PRINCIPLES[0])) parts.push(`## Mức khẳng định\n${QC.principlesText()}`);
  return parts.join('\n\n');
}

function repairPrompt(issues, sessionRef) {
  return [
    `MR_REPAIR — kết quả cho phiên ${sessionRef} chưa hợp lệ. Sửa đúng các lỗi sau và trả lại TOÀN BỘ JSON (cùng contract), không giải thích:`,
    ...issues.slice(0, 40).map((x) => `- ${x.path}: ${x.code} — ${x.message}`),
    'Nếu không có nguồn hợp lệ cho một dữ kiện, đổi claim_type thành inference (có evidence_refs) hoặc missing_evidence (có missing.what). Không bịa nguồn.',
  ].join('\n');
}

/** Host-owned fields: contract ids and the scalar `agent` block (backend keeps scalars only — Q1). */
function compactSiteGsc(site) {
  const g = (site && site.gsc) || {};
  const perf = g.performance || {};
  const pick = (w) => (w ? { clicks: w.clicks ?? null, impressions: w.impressions ?? null, ctr: w.ctr ?? null, position: w.position ?? null, days: w.days ?? null } : null);
  const win = (w) => (w ? { current: pick(w.current), previous: pick(w.previous), change: w.change || null } : null);
  const q = g.queries || {};
  const top = (q.lists && (q.lists.top_impressions || q.lists.top_clicks)) || [];
  return {
    site_id: Number(site.site_id),
    domain: site.domain || null,
    available: g.available !== false && !!perf.total_12m,
    days_with_data: perf.days_with_data ?? null,
    first_date: perf.first_date || null,
    last_date: perf.last_date || null,
    total_12m: pick(perf.total_12m),
    last_28: win(perf.windows && perf.windows.last_28),
    last_90: win(perf.windows && perf.windows.last_90),
    monthly: (perf.monthly || []).map((m) => ({ month: m.month, clicks: m.clicks ?? null, impressions: m.impressions ?? null })),
    queries: q.available === false ? null : { window_days: q.window_days ?? null, distinct: q.distinct_queries ?? null, totals_90d: q.totals_90d || null, top: top.slice(0, 5).map((x) => ({ query: x.query, clicks: x.clicks ?? null, impressions: x.impressions ?? null, position: x.position ?? null })) },
    limitations: Array.isArray(g.limitations) ? g.limitations.slice(0, 5) : [],
    captured_at: g.captured_at || null,
  };
}

function finalizeOutput(output, { sessionRef, providerId, model, runId, skill, knowledge, verified, ledger = null, evidence = [], market = null }) {
  const o = { ...output, contract: C.CONTRACTS.output, session_ref: sessionRef };
  delete o.lease_token;
  // Agents often omit these lists: the host also derives them from the evidence actually cited.
  const findings = Object.values(o.sections || {}).flatMap((sec) => (sec && Array.isArray(sec.findings) ? sec.findings : []));
  const refs = findings.flatMap((f) => (Array.isArray(f.evidence_refs) ? f.evidence_refs : []));
  // Web and external-evidence sources are host-owned: WEB-n come only from Desktop's retrieval ledger and EXT-n from
  // the Owner's imports. Agent-declared web/serp sources outside the ledger are dropped (their citations then fail
  // validation and go to repair instead of reaching the backend as unverifiable retrievals).
  const ext = new Map(evidence.map((e) => [e.ref, e]));
  const cited = new Set(refs.map(String));
  o.sources = (Array.isArray(o.sources) ? o.sources : []).filter((src) => {
    if (!src || typeof src !== 'object') return false;
    const ref = String(src.ref || '');
    if (/^WEB-\d+$/.test(ref) || ext.has(ref)) return false;
    return !['web', 'serp'].includes(String(src.source_type || ''));
  });
  for (const ref of cited) {
    if (/^WEB-\d+$/.test(ref) && ledger && ledger.get(ref)) o.sources.push(ledger.source(ref, { market }));
    else if (ext.has(ref)) {
      const e = ext.get(ref);
      o.sources.push({ ref, source_type: 'manual', title: e.title, url: e.url, retrieved_at: e.retrieved_at ? new Date(e.retrieved_at).toISOString() : null, ...(e.published_at ? { published_at: e.published_at } : {}), market: e.market || market || null, excerpt: e.excerpt || '' });
    }
  }
  const used = new Set([].concat(o.capabilities_used || []));
  if (verified.includes('gsc') && refs.some((r) => /^SYS-GSC/.test(String(r)))) used.add('gsc');
  if (refs.some((r) => /^IMP-/.test(String(r)))) used.add('imported_research');
  for (const src of Array.isArray(o.sources) ? o.sources : []) if (src && src.capability && verified.includes(src.capability)) used.add(src.capability);
  o.capabilities_used = [...used].filter((c) => verified.includes(c) || c === 'imported_research' || c === 'gsc');
  const missing = new Set([].concat(o.capabilities_missing || [], findings.map((f) => f && f.missing && f.missing.capability).filter(Boolean)).filter((c) => C.CAPABILITY_KEYS.includes(c)));
  o.capabilities_missing = [...missing].filter((c) => !verified.includes(c));
  o.agent = {
    name: 'seo-ops-desktop',
    version: 'market-research-runner.v1',
    model: String(model || providerId).slice(0, 120),
    run_id: `mr:${sessionRef}:${runId}`,
    provider: providerId,
    ...(skill ? { skill_id: skill.id, skill_version: String(skill.version), skill_repository: String(skill.repository || '').slice(0, 120) } : {}),
    ...(knowledge && knowledge.hash ? { knowledge_hash: String(knowledge.hash).slice(0, 64) } : {}),
  };
  return o;
}

module.exports = { compactSiteGsc, MarketResearchService, BUDGET, RESEARCH_PROVIDERS, STEPS, STEP_LABELS, parseJson, researchPrompt, probePrompt, repairPrompt, finalizeOutput, keywordTerms, packets };
