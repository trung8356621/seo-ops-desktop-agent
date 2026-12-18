'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const core = require('@trung8356621/native-agent-core');
const { SEO_CAPABILITIES, CATEGORY_LABELS } = require('./seo-taxonomy');
const { SEO_TOOLS, SEO_TOOL_PREFERENCES, NATIVE_PROBES, WEB_TOOLS, toCoreTool } = require('./seo-tool-catalog');
const PORTING_CAPABILITIES = require('./porting-capabilities');
const { RECOMMENDED_SOURCES } = require('./recommended-sources');

const HOST_TOOLS = new Map(SEO_TOOLS.map((t) => [t.id, t]));
const GSC_TOOL = 'seo-ops.gsc-sync';
const IMPORT_TOOL_IDS = SEO_TOOLS.filter((t) => t.kind === 'import' && t.implementation === 'implemented').map((t) => t.id);
const GSC_TTL_MS = 10 * 60 * 1000;

/**
 * Skills & Knowledge ecosystem service (main process).
 *
 * - One Core SkillManager + SkillEcosystem per signed-in SEO-OPS account (store namespace derived from
 *   the account profile id), so skills, proposals and tool states never cross accounts.
 * - Tool states are per account and per website. Native SEO-OPS tools are "connected" only for the
 *   websites in the connection key's scope and only after the connection is established.
 * - Import / discovery / update checks need no AI. Porting runs as a background job through the
 *   verified Antigravity skill-porting profile of Native Agent Core and only on explicit user action.
 * - Matching never runs a tool; "test connection" is a read-only `seo.data_read` probe.
 */

const APP_ID = 'seo-ops-desktop';
const HOST_GUIDANCE = [
  'Target host: SEO-OPS Desktop, a desktop SEO operations assistant. It reads website data only through declared host capabilities.',
  'Keep all professional SEO knowledge (principles, methods, thresholds, formulas, diagnostic procedures, interpretation rules) in knowledge_sections, even when the host has no tool for the evidence it needs.',
  'Describe tool needs with capability_taxonomy tags in tool_requirements; keep upstream tool, script, API and product names in "original". Never invent measurements or claim a check was performed.',
  'Write capabilities exist only as plan steps whose execution is not enabled; never present them as executed actions.',
].join('\n');
const MAX_JOBS = 30;
const STATUS_TEXT = {
  queued: 'Đang chờ', running: 'Đang chạy', completed: 'Hoàn tất', partial: 'Hoàn tất một phần', failed: 'Thất bại', cancelled: 'Đã hủy', provider_required: 'Cần provider',
};
const ERROR_TEXT = {
  SOURCE_INVALID: 'Nguồn không hợp lệ. Dùng URL GitHub công khai (https://github.com/owner/repo) hoặc thư mục / file SKILL.md trên máy.',
  SOURCE_NOT_FOUND: 'Không tìm thấy repository, nhánh hoặc thư mục.',
  SOURCE_TOO_LARGE: 'Nguồn quá lớn để nhập an toàn.',
  SOURCE_TOO_MANY_FILES: 'Nguồn có quá nhiều file để nhập an toàn.',
  NETWORK_ERROR: 'Không kết nối được GitHub. Kiểm tra mạng rồi thử lại.',
  RATE_LIMITED: 'Đã chạm giới hạn tần suất (GitHub hoặc quota provider). Thử lại sau; Desktop không tự chuyển sang dịch vụ trả phí.',
  TIMEOUT: 'Hết thời gian chờ.',
  REDIRECT_BLOCKED: 'Nguồn chuyển hướng tới host không được phép.',
  PATH_UNSAFE: 'Đường dẫn không an toàn trong nguồn.',
  PROVIDER_REQUIRED: 'Chưa có provider để chuyển đổi kỹ năng.',
  PORTING_AGENT_NOT_ISOLATED: 'Provider chưa đạt kiểm tra cô lập bảo mật (ví dụ phiên bản agy chưa được kiểm chứng). Không gửi gì tới model.',
  ISOLATION_BREACH: 'Provider đã cố dùng công cụ trong lúc chuyển đổi; kết quả bị hủy để an toàn.',
  INVALID_MODEL_OUTPUT: 'Model trả kết quả không hợp lệ sau số lần thử cho phép.',
  VALIDATION_FAILED: 'Kết quả chuyển đổi không qua kiểm tra an toàn.',
  CANCELLED: 'Đã hủy.',
  SKILL_NOT_FOUND: 'Không tìm thấy kỹ năng.',
  VERSION_NOT_FOUND: 'Không tìm thấy phiên bản.',
  ACTIVATION_BLOCKED: 'Không thể kích hoạt phiên bản này.',
};

function vnError(err) {
  const code = err && err.code;
  const e = new Error(ERROR_TEXT[code] || (err && err.message) || 'Lỗi không xác định.');
  e.kind = (err && err.kind) || 'provider_error';
  e.code = code || null;
  return e;
}

/** Catalog order: tools the app has first, then planned, then suggested products. */
const TOOL_ORDER = { implemented: 0, planned: 1, suggested: 2 };

/** Access the tool's functions need (from the catalog contract, not from the connection). */
function toolPermissions(t) {
  const access = new Set(t.provides.flatMap((p) => p.access || ['read']));
  if (!access.size) return [];
  return [access.has('write') ? 'Đọc và ghi' : 'Chỉ đọc'];
}

/**
 * Where a skill really comes from, so real ported skills are never confused with the bundled synthetic fixtures:
 * fixture = ported by Core's deterministic mock porter (demo), real = ported by an AI provider from a repository or folder.
 */
function originOf(doc) {
  const pv = doc.provenance || {};
  const src = doc.source || {};
  const fixture = pv.provider === 'mock' || /mock/i.test(String(pv.model || ''));
  return {
    kind: fixture ? 'fixture' : src.kind === 'github' ? 'repository' : 'local',
    label: fixture ? 'Mẫu tổng hợp (mock)' : src.kind === 'github' ? 'Kỹ năng thật' : 'Kỹ năng từ thư mục máy',
    detail: fixture
      ? 'Kỹ năng minh họa đi kèm ứng dụng, chuyển đổi bằng bộ port giả lập (không dùng AI).'
      : `${src.repository ? `${src.repository}@${String(src.commit_sha || '').slice(0, 7)}` : src.path || ''}${src.license ? ` · ${src.license}` : ''} · port bởi ${pv.provider || '—'}${pv.model ? ` / ${pv.model}` : ''}`,
  };
}

function hashKey(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 24);
}

/** Accept https://github.com/owner/repo[/tree/<ref>[/<path>]] or an absolute local path. */
function parseSourceInput(input) {
  const raw = String(input || '').trim();
  if (!raw || raw.length > 500) throw Object.assign(new Error(ERROR_TEXT.SOURCE_INVALID), { kind: 'unsupported', code: 'SOURCE_INVALID' });
  if (/^https?:\/\//i.test(raw)) {
    let url;
    try { url = new URL(raw); } catch { throw Object.assign(new Error(ERROR_TEXT.SOURCE_INVALID), { kind: 'unsupported', code: 'SOURCE_INVALID' }); }
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password) throw Object.assign(new Error('Chỉ hỗ trợ repository công khai trên https://github.com.'), { kind: 'unsupported', code: 'SOURCE_INVALID' });
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2) throw Object.assign(new Error(ERROR_TEXT.SOURCE_INVALID), { kind: 'unsupported', code: 'SOURCE_INVALID' });
    const repository = `${parts[0]}/${parts[1].replace(/\.git$/, '')}`;
    let ref = null;
    let sub = '';
    if ((parts[2] === 'tree' || parts[2] === 'blob') && parts[3]) {
      ref = parts[3];
      sub = parts.slice(4).join('/');
      if (parts[2] === 'blob' && /skill\.md$/i.test(sub)) sub = sub.split('/').slice(0, -1).join('/');
    }
    return { kind: 'github', repository, ref, paths: sub ? [sub] : null, label: `${repository}${sub ? `/${sub}` : ''}` };
  }
  if (!path.isAbsolute(raw)) throw Object.assign(new Error(ERROR_TEXT.SOURCE_INVALID), { kind: 'unsupported', code: 'SOURCE_INVALID' });
  let target = raw;
  if (/skill\.md$/i.test(target)) target = path.dirname(target);
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw Object.assign(new Error('Không tìm thấy thư mục kỹ năng trên máy.'), { kind: 'unsupported', code: 'SOURCE_NOT_FOUND' });
  return { kind: 'local', path: target, label: target };
}

class SkillEcosystemService {
  constructor(options = {}) {
    this.rootDir = options.rootDir;
    this.getSeo = options.getSeo || (() => null);
    this.emit = options.emit || (() => {});
    this.state = options.state || { get: (_k, f) => f, set: () => {} };
    this.createPortingAgent = options.createPortingAgent || null;
    /** Optional read-only GSC status reader (Planning V2 `gsc-status`, Manager session): (siteId) => payload. */
    this.readGscStatus = options.readGscStatus || null;
    /** Optional SeoDataService: imported report datasets feed the `import.<vendor>` tools. */
    this.seoData = options.seoData || null;
    /** Optional WebResearch (research-tools/): Desktop's read-only web search / page read, tested by real retrieval. */
    this.webResearch = options.webResearch || null;
    /** Demo mode (DESKTOP_AGENT_SKILL_DEMO=1): synthetic skills ported with Core's deterministic mock porter. */
    this.demo = options.demo === true;
    this.gsc = new Map();
    this.fetchImpl = options.fetchImpl;
    this.now = options.now;
    this.contexts = new Map();
    this.jobs = new Map();
    this.portQueue = Promise.resolve();
    this.timer = null;
    this.probes = new Map();
  }

  // -------------------------------------------------------------------------------------------
  // account context
  // -------------------------------------------------------------------------------------------

  account() {
    const seo = this.getSeo();
    if (seo && seo.profileId) return { key: `p_${hashKey(seo.profileId)}`, seo, connected: true };
    return { key: 'local', seo: null, connected: false };
  }

  ctx() {
    const acc = this.account();
    let c = this.contexts.get(acc.key);
    if (!c) {
      const taxonomy = core.createCapabilityTaxonomy(SEO_CAPABILITIES);
      const tools = core.createToolRegistry(SEO_TOOLS.map(toCoreTool));
      const storage = core.createFileSystemSkillStore({ root: this.rootDir });
      const manager = core.createSkillManager({
        appId: APP_ID,
        namespace: acc.key,
        storage,
        capabilities: PORTING_CAPABILITIES,
        taxonomy,
        agent: this.lazyPortingAgent(),
        hostGuidance: HOST_GUIDANCE,
        maxAttempts: 2,
        fetchImpl: this.fetchImpl,
        now: this.now,
      });
      const ecosystem = core.createSkillEcosystem({ taxonomy, tools, manager, preferences: SEO_TOOL_PREFERENCES, now: this.now });
      ecosystem.on('readiness.changed', (e) => this.emit({ type: 'skillEco.changed', reason: e.reason, revision: e.revision }));
      c = { key: acc.key, taxonomy, tools, manager, ecosystem };
      this.contexts.set(acc.key, c);
    }
    this.syncNativeStates(c, acc);
    this.syncImportStates(c, acc);
    this.syncGscStates(c, acc);
    return c;
  }

  /** Sites whose tool state matters: the key's scope, plus sites that have imported data. */
  knownSites(acc) {
    const ids = new Set((acc.connected ? acc.seo.sites || [] : []).map((s) => String(s.site_id)));
    if (this.seoData) for (const d of this.seoData.list()) ids.add(String(d.site_id));
    return [...ids];
  }

  /**
   * Import tools are always usable (no account needed); per website they report which capabilities have
   * imported data and the collection date (`as_of`, used by Core for freshness).
   */
  syncImportStates(c, acc) {
    if (!this.seoData) return;
    const sites = this.knownSites(acc);
    const coverage = Object.fromEntries(sites.map((id) => [id, this.seoData.coverage(id)]));
    const sig = JSON.stringify(coverage);
    if (c.importSig === sig) return;
    c.importSig = sig;
    const empty = this.seoData.coverage(null);
    const stateOf = (cov) => {
      const caps = Object.entries(cov || {});
      const have = caps.filter(([, v]) => v.available).length;
      return {
        connection: 'connected', authorized: true, granted_access: ['read'],
        data: Object.fromEntries(caps.map(([cap, v]) => [cap, { available: v.available, as_of: v.as_of ? `${v.as_of}T00:00:00Z` : null, reason: v.available ? '' : 'chưa nhập dữ liệu' }])),
        message: have ? `Đã nhập dữ liệu cho ${have} chức năng.` : 'Chưa nhập dữ liệu.',
      };
    };
    for (const id of IMPORT_TOOL_IDS) {
      c.tools.setState(id, stateOf(empty[id]), { userId: acc.key });
      for (const site of sites) c.tools.setState(id, stateOf(coverage[site][id]), { userId: acc.key, siteId: site });
    }
  }

  /** Apply cached GSC read models (Planning V2 gsc-status) to the tool registry. */
  syncGscStates(c, acc) {
    for (const [k, entry] of this.gsc) {
      const [key, site] = k.split('|');
      if (key !== acc.key) continue;
      if (c.gscApplied && c.gscApplied.get(k) === entry.at) continue;
      (c.gscApplied || (c.gscApplied = new Map())).set(k, entry.at);
      c.tools.setState(GSC_TOOL, gscToolState(entry), { userId: acc.key, siteId: site });
    }
  }

  /** Read the GSC status of a site through the backend (cached for 10 minutes unless forced). */
  async refreshGsc(siteId, { force = false } = {}) {
    const acc = this.account();
    if (!this.readGscStatus || !acc.connected || siteId == null) return null;
    const site = (acc.seo.sites || []).find((s) => String(s.site_id) === String(siteId));
    if (!site) return null;
    const k = `${acc.key}|${site.site_id}`;
    const prev = this.gsc.get(k);
    if (!force && prev && Date.now() - prev.at < GSC_TTL_MS) return prev;
    let entry;
    try {
      const payload = await this.readGscStatus(site.site_id);
      const row = ((payload && payload.sites) || []).find((r) => Number(r.site_id) === Number(site.site_id)) || null;
      entry = { at: Date.now(), row, error: row ? null : { kind: 'no_row', message: 'SEO Planning không trả trạng thái GSC cho website này.' }, window: payload && payload.window ? payload.window : null };
    } catch (e) {
      const kind = e && e.kind;
      const message = kind === 'permission_denied' || kind === 'auth_required' ? 'Cần phiên Manager để đọc trạng thái GSC của SEO Planning.'
        : kind === 'capability_required' ? 'Backend chưa có SEO Planning (Planning V2) nên không đọc được trạng thái GSC.'
          : String((e && e.message) || 'Không đọc được trạng thái GSC.').slice(0, 200);
      entry = { at: Date.now(), row: null, error: { kind: kind || 'error', message } };
    }
    this.gsc.set(k, entry);
    const c = this.ctx();
    c.tools.setState(GSC_TOOL, gscToolState(entry), { userId: acc.key, siteId: String(site.site_id) });
    return entry;
  }

  /** True when a catalog tool declares this capability (host-side lookup, no registry state). */
  toolProvides(toolId, capability) {
    const t = SEO_TOOLS.find((x) => x.id === toolId);
    return !!(t && t.provides.some((p) => p.capability === capability));
  }

  gscEntry(siteId) {
    const acc = this.account();
    return siteId == null ? null : this.gsc.get(`${acc.key}|${siteId}`) || null;
  }

  /** Lazy porting agent: nothing starts (no process, no quota) until a port job sends its first prompt. */
  lazyPortingAgent() {
    let adapter = null;
    const self = this;
    return {
      id: 'native-agent:google-antigravity',
      provider: 'google-antigravity',
      model: null,
      async complete(input) {
        if (!adapter) {
          if (!self.createPortingAgent) throw Object.assign(new Error('No porting provider is configured.'), { code: 'PROVIDER_REQUIRED', name: 'SkillError', kind: 'unavailable' });
          const agent = self.createPortingAgent();
          // A Native Agent runtime goes through the secured skill-porting profile (no tools, version pin,
          // fail-closed isolation checks). Tests and demos may pass a deterministic porter directly.
          const model = typeof self.portingModel === 'function' ? await self.portingModel() : null;
          adapter = typeof agent.complete === 'function' ? agent : core.skills.createAgentPortingAdapter(agent, { providerId: 'google-antigravity', timeoutMs: 15 * 60 * 1000, ...(model ? { model } : {}) });
        }
        return adapter.complete(input);
      },
    };
  }

  /** Native SEO-OPS tools are connected only for sites in the key's scope, after the connection is up. */
  syncNativeStates(c, acc) {
    const sig = acc.connected ? `${acc.key}|${(acc.seo.sites || []).map((s) => s.site_id).join(',')}|${acc.seo.connection && acc.seo.connection.read_only}` : `${acc.key}|offline`;
    if (c.nativeSig === sig) return;
    c.nativeSig = sig;
    for (const tool of SEO_TOOLS.filter((t) => t.source === 'data_read')) {
      if (!acc.connected) { c.tools.setState(tool.id, { connection: 'disconnected', message: 'Chưa kết nối SEO-OPS.' }, { userId: acc.key }); continue; }
      c.tools.setState(tool.id, { connection: 'disconnected', message: 'Website ngoài phạm vi connection key.' }, { userId: acc.key });
      for (const site of acc.seo.sites || []) {
        const probe = this.probes.get(`${acc.key}|${tool.id}|${site.site_id}`);
        c.tools.setState(tool.id, probe || { connection: 'connected', authorized: true, granted_access: ['read'] }, { userId: acc.key, siteId: String(site.site_id) });
      }
    }
  }

  context(siteId) {
    const acc = this.account();
    return { userId: acc.key, siteId: siteId != null ? String(siteId) : null, permissions: ['read'] };
  }

  // -------------------------------------------------------------------------------------------
  // read models for the UI
  // -------------------------------------------------------------------------------------------

  toolName(c, id) { const t = c.tools.get(id); return t ? t.name : id; }

  capName(c, id) { const d = id ? c.taxonomy.get(id) : null; return d ? d.display_name : id; }

  /** Human label for a readiness entry: taxonomy name, else the upstream requirement it came from. */
  reqLabel(c, m) {
    if (m.capability && c.taxonomy.get(m.capability)) return this.capName(c, m.capability);
    if (m.capability) return `${m.capability} (đề xuất, chưa xác minh)`;
    return String(m.requirement_id || '').replace(/^upstream-/, '').replace(/-/g, ' ');
  }

  card(c, item, readiness) {
    const { doc, state, lifecycle } = item;
    const missing = readiness.missing_required.map((m) => ({ requirement_id: m.requirement_id, capability: m.capability || null, name: this.reqLabel(c, m), state: m.state }));
    return {
      id: doc.id,
      name: doc.name,
      description: doc.description,
      category: doc.category,
      source: { kind: doc.source.kind, repository: doc.source.repository, path: doc.source.path, commit: doc.source.commit_sha, license: doc.source.license },
      origin: originOf(doc),
      version: doc.native_version,
      lifecycle,
      active: !!state.active_version,
      candidates: state.candidates || [],
      update: state.update || null,
      updated_at: state.updated_at || doc.provenance.ported_at,
      ported_at: doc.provenance.ported_at,
      schema_version: doc.schema_version,
      readiness: {
        primary: readiness.primary_label,
        labels: readiness.labels,
        knowledge: readiness.dimensions.knowledge.status,
        knowledge_sections: readiness.dimensions.knowledge.sections,
        analysis: readiness.dimensions.execution.analysis,
        write: readiness.dimensions.execution.write,
        security: readiness.dimensions.security.status,
        coverage: readiness.dimensions.capabilities.coverage,
      },
      missing_required: missing,
    };
  }

  async installedWithReadiness(siteId) {
    const c = this.ctx();
    const items = await c.ecosystem.installed();
    const ctx = this.context(siteId);
    return { c, rows: items.map((item) => ({ item, readiness: c.ecosystem.readinessFor(item.doc, { context: ctx, lifecycle: item.lifecycle, validation: item.report ? item.report.validation : null, extras: { report: item.report } }) })) };
  }

  async overview(siteId) {
    const { c, rows } = await this.installedWithReadiness(siteId);
    const acc = this.account();
    return {
      account: { connected: acc.connected },
      skills: rows.map(({ item, readiness }) => this.card(c, item, readiness)).sort((a, b) => a.name.localeCompare(b.name)),
      recommended: RECOMMENDED_SOURCES,
      jobs: this.listJobs(),
      demo: this.demo,
      settings: this.getSettings(),
      categories: CATEGORY_LABELS,
    };
  }

  async detail(skillId, siteId, version = null) {
    const c = this.ctx();
    const state = (await c.manager.list({ includeRemoved: true })).find((s) => s.skill_id === skillId);
    if (!state) throw vnError({ code: 'SKILL_NOT_FOUND' });
    const v = version || state.active_version || (state.candidates || []).slice(-1)[0];
    let doc;
    try { doc = await c.manager.get(skillId, { version: v }); } catch (err) { throw vnError(err); }
    const report = await c.manager.getReport(skillId, v).catch(() => null);
    const lifecycle = state.active_version === String(v) ? 'approved' : (state.candidates || []).includes(String(v)) ? 'awaiting_review' : 'previous';
    const layers = c.ecosystem.layersFor(doc, { report });
    const readiness = c.ecosystem.readinessFor(doc, { context: this.context(siteId), lifecycle: lifecycle === 'previous' ? 'inactive' : lifecycle, validation: report ? report.validation : null, extras: { report } });
    const history = await c.manager.history(skillId);
    const requirements = readiness.requirements.map((r) => {
      const req = layers.requirements.items.find((x) => x.id === r.requirement_id) || {};
      const def = r.capability ? c.taxonomy.get(r.capability) : null;
      return {
        id: r.requirement_id,
        capability: r.capability || r.proposed_capability,
        name: def ? def.display_name : (r.proposed_capability || (req.original && req.original[0] && req.original[0].name) || r.requirement_id),
        category: def ? def.category : (r.proposed_capability ? 'proposed' : 'general'),
        description: def ? def.description : '',
        level: r.level,
        access: r.access,
        state: r.state,
        effective: r.effective,
        mechanism: !!r.mechanism,
        reason: r.reason,
        remediation: r.remediation,
        selected_tool: r.selected_tool ? { id: r.selected_tool, name: this.toolName(c, r.selected_tool) } : null,
        alternatives: r.alternative_tools.map((id) => ({ id, name: this.toolName(c, id) })),
        matching: r.matching_tools.map((m) => ({ id: m.tool_id, name: m.name, state: m.state, implementation: m.implementation, cost: m.cost, reason: m.reason })),
        limitations: r.limitations,
        purpose: req.purpose || '',
        enables: req.enables || '',
        when_missing: req.when_missing || '',
        original: (req.original || []).map((o) => ({ name: o.name, kind: o.kind, ref: o.source_ref ? o.source_ref.path : null })),
        knowledge_refs: req.knowledge_refs || [],
        status: req.status,
        origin: req.origin,
      };
    });
    return {
      id: doc.id,
      name: doc.name,
      description: doc.description,
      version: doc.native_version,
      lifecycle,
      schema_version: doc.schema_version,
      source: doc.source,
      provenance: { provider: doc.provenance.provider, model: doc.provenance.model, ported_at: doc.provenance.ported_at, template: doc.provenance.porting_template_version },
      origin: originOf(doc),
      knowledge: { derived: layers.knowledge.derived, sections: layers.knowledge.sections.map(({ tokens, content_hash, ...s }) => s), gaps: layers.knowledge.gaps, summary: layers.knowledge.summary },
      requirements,
      execution: readiness.execution_steps,
      readiness: { ...readiness, requirements: undefined },
      history,
      update: state.update || null,
      active_version: state.active_version,
      candidates: state.candidates,
      removed: state.removed,
    };
  }

  async knowledgeIndex() {
    const c = this.ctx();
    const items = await c.ecosystem.installed();
    return items.map((item) => {
      const layers = c.ecosystem.layersFor(item.doc, { report: item.report });
      return {
        skill_id: item.doc.id,
        name: item.doc.name,
        version: item.doc.native_version,
        lifecycle: item.lifecycle,
        source: { repository: item.doc.source.repository, commit: item.doc.source.commit_sha, license: item.doc.source.license },
        summary: layers.knowledge.summary,
        gaps: layers.knowledge.gaps,
        sections: layers.knowledge.sections.map((s) => ({ id: s.id, type: s.type, title: s.title, content: s.content, origin: s.origin, status: s.status, source_refs: s.source_refs, capabilities: s.capabilities.map((cap) => ({ id: cap, name: this.capName(c, cap) })), evidence_required: s.evidence_required, mandatory: s.mandatory })),
      };
    });
  }

  async toolsView(siteId) {
    if (siteId != null) await this.refreshGsc(siteId).catch(() => null);
    const { c, rows } = await this.installedWithReadiness(siteId);
    const ctx = this.context(siteId);
    const benefit = new Map();
    for (const { item, readiness } of rows) {
      for (const r of readiness.requirements) {
        if (r.mechanism) continue;
        for (const m of r.matching_tools) {
          if (!benefit.has(m.tool_id)) benefit.set(m.tool_id, new Map());
          const prev = benefit.get(m.tool_id).get(item.doc.id);
          if (!prev || r.level === 'required') benefit.get(m.tool_id).set(item.doc.id, { id: item.doc.id, name: item.doc.name, level: r.level });
        }
      }
    }
    const missingCaps = new Set(rows.flatMap(({ readiness }) => readiness.requirements.filter((r) => !r.mechanism && r.state !== 'available' && r.state !== 'partial').map((r) => r.capability).filter(Boolean)));
    const datasets = this.seoData && siteId != null ? this.seoData.list({ siteId }) : [];
    return c.tools.list().map((t) => {
      const st = c.tools.getState(t.id, ctx);
      const skills = [...(benefit.get(t.id) || new Map()).values()];
      const host = HOST_TOOLS.get(t.id) || {};
      const status = toolStatus(t, st, ctx, host);
      const own = t.kind === 'import' ? datasets.filter((d) => d.tool_id === t.id) : [];
      const linked = host.import_tool ? datasets.filter((d) => d.tool_id === host.import_tool) : [];
      const fills = t.provides.filter((p) => missingCaps.has(p.capability)).map((p) => p.capability);
      return {
        id: t.id,
        name: t.name,
        vendor: t.vendor,
        description: t.description,
        category: t.category,
        kind: t.kind,
        implementation: t.implementation,
        cost: t.cost,
        homepage: t.homepage,
        requires_auth: t.requires_auth,
        status,
        integration: integrationState(t, status, { imported: own.length + linked.length, fills: fills.length, skills: skills.length }),
        fills_missing: fills.map((cap) => ({ capability: cap, name: this.capName(c, cap) })),
        existing_data: !!host.existing_data,
        gsc: t.id === GSC_TOOL ? gscView(this.gscEntry(siteId)) : undefined,
        import: t.kind === 'import' || host.import_tool ? importSummary(host.import_tool || t.id, t.kind === 'import' ? own : linked) : undefined,
        state: st ? { connection: st.connection, message: st.message, checked_at: st.checked_at, data: st.data } : null,
        provides: t.provides.map((p) => ({ capability: p.capability, name: this.capName(c, p.capability), access: p.access, data_mode: p.data.mode, quality: p.quality, limitations: p.limitations })),
        limitations: t.limitations,
        permissions: toolPermissions(t),
        configure: t.implementation === 'implemented' && t.configure ? t.configure : null,
        testable: !!NATIVE_PROBES[t.id] || (t.id === GSC_TOOL && !!this.readGscStatus) || (WEB_TOOLS.includes(t.id) && !!this.webResearch),
        web_test: WEB_TOOLS.includes(t.id) && this.webResearch && this.webResearch.lastTest ? webTestView(this.webResearch.lastTest) : undefined,
        mode: t.kind === 'import' ? 'snapshot' : t.implementation === 'implemented' ? (t.provides.some((p) => p.data.mode === 'live') ? 'live' : t.kind === 'manual' ? 'evidence' : 'backend') : null,
        skills,
        skill_count: skills.length,
      };
    }).sort((a, b) => (TOOL_ORDER[a.implementation] ?? 9) - (TOOL_ORDER[b.implementation] ?? 9) || b.skill_count - a.skill_count || a.name.localeCompare(b.name));
  }

  async demand(siteId) {
    const { c, rows } = await this.installedWithReadiness(siteId);
    const d = core.skills.computeToolDemand(rows.map((r) => r.readiness), { tools: c.tools, taxonomy: c.taxonomy });
    const names = new Map(rows.map((r) => [r.item.doc.id, r.item.doc.name]));
    return {
      ...d,
      rows: d.rows.map((row) => ({ ...row, category_label: CATEGORY_LABELS[row.category] || row.category, skills: row.skills.map((s) => ({ ...s, name: names.get(s.skill_id) || s.skill_id })) })),
    };
  }

  // -------------------------------------------------------------------------------------------
  // tool actions
  // -------------------------------------------------------------------------------------------

  /** Read-only probe through `seo.data_read`. Other tools have no connector in Desktop. */
  async testTool(toolId, siteId) {
    const c = this.ctx();
    const acc = this.account();
    const resource = NATIVE_PROBES[toolId];
    if (toolId === GSC_TOOL && this.readGscStatus) return this.testGsc(siteId);
    if (WEB_TOOLS.includes(toolId) && this.webResearch) return this.testWeb(siteId);
    if (!resource) throw Object.assign(new Error('Công cụ này chưa được tích hợp trong SEO-OPS Desktop.'), { kind: 'unsupported' });
    if (!acc.connected) throw Object.assign(new Error('Chưa kết nối SEO-OPS.'), { kind: 'offline' });
    const site = (acc.seo.sites || []).find((s) => String(s.site_id) === String(siteId));
    if (!site) throw Object.assign(new Error('Website không thuộc phạm vi connection key.'), { kind: 'permission_denied' });
    let state;
    try {
      // seo.data_read answers with the retrieval status: ok | unavailable (no data) | error (http_<code>, …).
      const out = await acc.seo.client.dataRead(site.site_id, 'all', resource, { limit: 1 });
      const status = out && typeof out.status === 'string' ? out.status : 'ok';
      const reason = out && out.reason ? String(out.reason).slice(0, 80) : '';
      const caps = ((HOST_TOOLS.get(toolId) || {}).provides || []).map((p) => p.capability);
      if (status === 'ok') state = { connection: 'connected', authorized: true, granted_access: ['read'], message: 'Đọc thử thành công.' };
      else if (status === 'unavailable') state = { connection: 'connected', authorized: true, granted_access: ['read'], data: Object.fromEntries(caps.map((c) => [c, { available: false, reason }])), message: `Chưa có dữ liệu (${reason || 'unavailable'}).` };
      else if (/^http_(401|403)$/.test(reason)) state = { connection: 'connected', authorized: false, message: 'Tài khoản không có quyền đọc dữ liệu này.' };
      else state = { connection: 'error', message: `SEO-OPS trả trạng thái ${status}${reason ? ` (${reason})` : ''}.` };
    } catch (err) {
      const kind = err && err.kind;
      state = kind === 'permission_denied' || kind === 'auth_required'
        ? { connection: 'connected', authorized: false, message: 'Tài khoản không có quyền đọc dữ liệu này.' }
        : { connection: 'error', message: String((err && err.message) || 'Lỗi kết nối').slice(0, 200) };
    }
    state.checked_at = new Date().toISOString();
    this.probes.set(`${acc.key}|${toolId}|${site.site_id}`, state);
    c.tools.setState(toolId, state, { userId: acc.key, siteId: String(site.site_id) });
    return { tool: toolId, status: toolStatus(c.tools.get(toolId), c.tools.getState(toolId, this.context(siteId)), this.context(siteId)), message: state.message || '' };
  }

  /**
   * Desktop web research: one real search and one page read (no AI). Both web tools share the result; the
   * state is per account (not per website).
   */
  async testWeb(siteId, { query = null } = {}) {
    const c = this.ctx();
    const acc = this.account();
    const t = await this.webResearch.selfTest(query ? { query } : {});
    const states = {
      'desktop.web-search': t.search.status === 'verified'
        ? { connection: 'connected', authorized: true, granted_access: ['read'], message: `Tìm thử "${t.search.query}": ${t.search.results} kết quả (${t.backend}).` }
        : { connection: 'error', message: t.search.message || 'Tìm kiếm không trả kết quả.' },
      'desktop.web-fetch': t.fetch.status === 'verified'
        ? { connection: 'connected', authorized: true, granted_access: ['read'], message: `Đọc thử ${t.fetch.url}: ${t.fetch.chars} ký tự.` }
        : { connection: t.search.status === 'verified' ? 'error' : 'unknown', message: t.fetch.message || 'Chưa đọc thử được trang nào.' },
    };
    for (const [id, st] of Object.entries(states)) c.tools.setState(id, { ...st, checked_at: t.checked_at }, { userId: acc.key });
    const ctx = this.context(siteId);
    return { tool: 'desktop.web-search', status: toolStatus(c.tools.get('desktop.web-search'), c.tools.getState('desktop.web-search', ctx), ctx), message: `${states['desktop.web-search'].message} ${states['desktop.web-fetch'].message}`, web: webTestView(t) };
  }

  /** GSC through the backend: connection, property mapping, permission and data (read-only, forced refresh). */
  async testGsc(siteId) {
    const acc = this.account();
    if (!acc.connected) throw Object.assign(new Error('Chưa kết nối SEO-OPS.'), { kind: 'offline' });
    const site = (acc.seo.sites || []).find((s) => String(s.site_id) === String(siteId));
    if (!site) throw Object.assign(new Error('Website không thuộc phạm vi connection key.'), { kind: 'permission_denied' });
    const entry = await this.refreshGsc(site.site_id, { force: true });
    const c = this.ctx();
    const ctx = this.context(siteId);
    const view = gscView(entry);
    return { tool: GSC_TOOL, status: toolStatus(c.tools.get(GSC_TOOL), c.tools.getState(GSC_TOOL, ctx), ctx, HOST_TOOLS.get(GSC_TOOL)), message: view.summary, gsc: view };
  }

  /** "Kiểm tra lại": re-probe native tools for the site and recompute readiness. */
  async recheck(siteId) {
    const c = this.ctx();
    const results = [];
    if (this.account().connected && siteId != null) {
      for (const id of Object.keys(NATIVE_PROBES)) results.push(await this.testTool(id, siteId).catch((e) => ({ tool: id, error: e.message })));
      if (this.readGscStatus) results.push(await this.testGsc(siteId).catch((e) => ({ tool: GSC_TOOL, error: e.message })));
      if (this.webResearch) results.push(await this.testWeb(siteId).catch((e) => ({ tool: 'desktop.web-search', error: e.message })));
      if (this.seoData) this.syncImportStates(c, this.account());
    }
    c.ecosystem.invalidate('manual_recheck');
    return { checked: results.length, results };
  }

  // -------------------------------------------------------------------------------------------
  // import, discovery and porting (background jobs)
  // -------------------------------------------------------------------------------------------

  newJob(type, label) {
    const id = `job_${crypto.randomBytes(10).toString('hex')}`;
    const job = { id, type, label, status: 'queued', status_text: STATUS_TEXT.queued, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), progress: { done: 0, total: 0, current: null }, items: [], result: null, error: null, controller: new AbortController(), account: this.account().key };
    this.jobs.set(id, job);
    while (this.jobs.size > MAX_JOBS) {
      const oldest = [...this.jobs.values()].find((j) => j.status !== 'running' && j.status !== 'queued');
      if (!oldest) break;
      this.jobs.delete(oldest.id);
    }
    return job;
  }

  touch(job, patch = {}) {
    Object.assign(job, patch, { updated_at: new Date().toISOString() });
    if (patch.status) job.status_text = STATUS_TEXT[patch.status] || patch.status;
    this.emit({ type: 'skillEco.job', job: publicJob(job) });
  }

  listJobs() {
    const key = this.account().key;
    return [...this.jobs.values()].filter((j) => j.account === key).map(publicJob).reverse();
  }

  getJob(id) {
    const j = this.jobs.get(String(id));
    if (!j || j.account !== this.account().key) throw Object.assign(new Error('Không tìm thấy tác vụ.'), { kind: 'unsupported' });
    return publicJob(j);
  }

  cancelJob(id) {
    const j = this.jobs.get(String(id));
    if (!j || j.account !== this.account().key) return false;
    j.controller.abort();
    if (j.status === 'queued') this.touch(j, { status: 'cancelled' });
    return true;
  }

  /** Import + discovery (no AI). Returns the job id immediately; the result carries the catalog summary. */
  startDiscover(input) {
    const src = parseSourceInput(input);
    const c = this.ctx();
    const job = this.newJob('discover', src.label);
    this.touch(job, { status: 'running', progress: { done: 0, total: 2, current: 'Đang tải snapshot' } });
    (async () => {
      try {
        const snapshot = src.kind === 'github'
          ? await c.manager.importGithub({ repository: src.repository, ref: src.ref, paths: src.paths || undefined, signal: job.controller.signal })
          : await c.manager.importLocal({ path: src.path, signal: job.controller.signal });
        this.touch(job, { progress: { done: 1, total: 2, current: 'Đang tìm kỹ năng' } });
        const catalog = await c.manager.discover(snapshot);
        const installed = new Map();
        for (const s of await c.manager.list({ includeRemoved: true })) {
          const v = s.active_version || (s.candidates || []).slice(-1)[0];
          if (!v) continue;
          const doc = await c.manager.get(s.skill_id, { version: v }).catch(() => null);
          if (doc) installed.set(s.skill_id, { doc, state: s });
        }
        const full = await c.manager.getSnapshot(snapshot.id);
        const sizeOf = new Map(full.files.map((f) => [f.path, f.size || 0]));
        const skills = catalog.skills.map((s) => {
          const inst = installed.get(s.id);
          const chars = (s.trackedFiles || s.files || []).reduce((n, f) => n + (sizeOf.get(f.path) || f.size || 0), 0);
          let installState = 'new';
          if (inst) installState = inst.doc.source.content_hash === s.contentHash ? (inst.state.removed ? 'removed' : 'installed') : 'update_available';
          return {
            id: s.id, name: s.name, description: s.description, category: s.category, path: s.path,
            portability: s.portability, profile: s.profile,
            requirements: s.requirements.length, required: s.requirements.filter((r) => r.required).length,
            estimated_tokens: Math.min(Math.ceil(chars / 4), 15000) + 2500,
            source_chars: chars,
            install_state: installState,
            installed_version: inst ? inst.doc.native_version : null,
          };
        });
        this.touch(job, {
          status: 'completed',
          progress: { done: 2, total: 2, current: null },
          result: { snapshot_id: snapshot.id, repository: snapshot.repository || null, commit: snapshot.commitSha || null, license: snapshot.license ? snapshot.license.spdx : null, authors: snapshot.authors || [], skills, diagnostics: (catalog.diagnostics || []).slice(0, 20).map((d) => d.message || d.code) },
        });
      } catch (err) {
        this.touch(job, { status: job.controller.signal.aborted ? 'cancelled' : 'failed', error: vnError(err).message });
      }
    })();
    return publicJob(job);
  }

  /** Port selected skills in the background. One port job runs at a time (provider quota). */
  startPort({ snapshotId, skillIds }) {
    if (!/^snap_[a-f0-9]{24}$/.test(String(snapshotId || ''))) throw Object.assign(new Error('Snapshot không hợp lệ.'), { kind: 'unsupported' });
    const ids = (Array.isArray(skillIds) ? skillIds : []).map(String).filter((x) => /^[a-z0-9][a-z0-9-]{0,127}$/.test(x)).slice(0, 50);
    if (!ids.length) throw Object.assign(new Error('Chưa chọn kỹ năng nào.'), { kind: 'unsupported' });
    const c = this.ctx();
    const job = this.newJob('port', `${ids.length} kỹ năng`);
    job.items = ids.map((id) => ({ skill_id: id, status: 'pending' }));
    job.progress = { done: 0, total: ids.length, current: null };
    job.coreJobId = `job_${crypto.randomBytes(10).toString('hex')}`;
    job.request = { snapshotId, skillIds: ids };
    this.touch(job, {});
    const run = async () => {
      if (job.controller.signal.aborted) return;
      this.touch(job, { status: 'running' });
      const off = this.forwardProgress(c, job);
      try {
        const preview = await c.manager.port({ source: snapshotId, skillIds: ids, jobId: job.coreJobId, signal: job.controller.signal });
        this.finishPort(job, preview);
      } catch (err) {
        this.touch(job, { status: job.controller.signal.aborted ? 'cancelled' : 'failed', error: vnError(err).message });
      } finally { off(); }
    };
    this.portQueue = this.portQueue.then(run, run);
    return publicJob(job);
  }

  /** Resume an interrupted or cancelled port job; finished skills are not ported again. */
  resumeJob(id) {
    const job = this.jobs.get(String(id));
    if (!job || job.account !== this.account().key || job.type !== 'port' || !job.coreJobId) throw Object.assign(new Error('Không thể tiếp tục tác vụ này.'), { kind: 'unsupported' });
    if (job.status === 'running' || job.status === 'queued') return publicJob(job);
    const c = this.ctx();
    job.controller = new AbortController();
    this.touch(job, { status: 'queued', error: null });
    const run = async () => {
      this.touch(job, { status: 'running' });
      const off = this.forwardProgress(c, job);
      try {
        // Cancelled before it started: Core has no job record yet, so start it with the same id.
        const started = await c.manager.getJob(job.coreJobId);
        const preview = started
          ? await c.manager.resumePort(job.coreJobId, { signal: job.controller.signal })
          : await c.manager.port({ source: job.request.snapshotId, skillIds: job.request.skillIds, jobId: job.coreJobId, signal: job.controller.signal });
        this.finishPort(job, preview);
      } catch (err) {
        this.touch(job, { status: job.controller.signal.aborted ? 'cancelled' : 'failed', error: vnError(err).message });
      } finally { off(); }
    };
    this.portQueue = this.portQueue.then(run, run);
    return publicJob(job);
  }

  forwardProgress(c, job) {
    const fn = (e) => {
      if (e.jobId !== job.coreJobId) return;
      const item = job.items.find((i) => i.skill_id === e.skillId);
      if (item && e.stage) {
        if (['porting', 'attempt'].includes(e.stage)) item.status = 'running';
        if (['ported', 'failed', 'cancelled', 'provider_required'].includes(e.stage)) item.status = e.stage;
        if (e.error) item.error = vnError(e.error).message;
        if (e.attempt) item.attempt = e.attempt;
      }
      const done = job.items.filter((i) => ['ported', 'failed', 'cancelled', 'provider_required'].includes(i.status)).length;
      this.touch(job, { progress: { done, total: job.items.length, current: e.skillId || null } });
    };
    c.manager.on('progress', fn);
    return () => c.manager.off('progress', fn);
  }

  finishPort(job, preview) {
    for (const it of preview.items) {
      const item = job.items.find((i) => i.skill_id === it.skill_id);
      if (item) { item.status = it.status; item.version = it.candidate_version; item.error = it.error ? vnError(it.error).message : null; }
    }
    this.touch(job, { status: preview.status === 'completed' ? 'completed' : preview.status, result: { preview_id: preview.id }, progress: { done: job.items.length, total: job.items.length, current: null } });
  }

  async preview(previewId, siteId) {
    const c = this.ctx();
    const p = await c.manager.getPreview(String(previewId)).catch((err) => { throw vnError(err); });
    const items = [];
    for (const it of p.items) {
      if (it.status !== 'ported') { items.push({ skill_id: it.skill_id, status: it.status, error: it.error ? vnError(it.error).message : null }); continue; }
      const d = await this.detail(it.skill_id, siteId, it.candidate_version);
      items.push({ skill_id: it.skill_id, status: it.status, version: it.candidate_version, name: d.name, validation: it.validation ? { valid: it.validation.valid, errors: it.validation.errors.length, warnings: it.validation.warnings.length } : null, license: it.license, readiness: d.readiness, knowledge: d.knowledge.summary, requirements: d.requirements.filter((r) => !r.mechanism).length, missing_required: d.readiness.missing_required.map((m) => this.reqLabel(c, m)) });
    }
    return { id: p.id, status: p.status, activated: p.activated, items };
  }

  async activate({ previewId, skillIds, skillId, version }) {
    const c = this.ctx();
    try {
      if (previewId) return await c.manager.activate(String(previewId), { skillIds: (skillIds || []).map(String), acknowledgeLicense: false });
      return await c.manager.activate({ skillId: String(skillId), version: String(version) });
    } catch (err) { throw vnError(err); }
  }

  async reject(previewId, skillIds) {
    const c = this.ctx();
    return c.manager.rejectPreview(String(previewId), { skillIds: (skillIds || []).map(String) });
  }

  async deactivate(skillId) { return this.ctx().manager.deactivate(String(skillId)).catch((e) => { throw vnError(e); }); }

  async rollback(skillId, version) { return this.ctx().manager.rollback(String(skillId), version != null ? String(version) : null).catch((e) => { throw vnError(e); }); }

  async uninstall(skillId) { return this.ctx().manager.uninstall(String(skillId)).catch((e) => { throw vnError(e); }); }

  /** Demo only: import, port (mock porter, no AI) and activate the bundled synthetic demo skills. */
  /** Selective knowledge of one installed skill for a task (Core knowledgeContext; budgeted, secrets redacted). */
  async knowledgeContext(skillId, { task = '', siteId = null, capabilities = [], availableData = [], budget = 1800 } = {}) {
    const c = this.ctx();
    return c.ecosystem.knowledgeContext({ skillIds: [String(skillId)], task, capabilities, availableData, budget }, this.context(siteId));
  }

  async installDemo() {
    if (!this.demo) throw Object.assign(new Error('Chế độ demo chưa bật.'), { kind: 'unsupported' });
    const wait = async (id) => { for (let i = 0; i < 3000; i++) { const j = this.getJob(id); if (!['queued', 'running'].includes(j.status)) return j; await new Promise((r) => setTimeout(r, 25)); } throw new Error('timeout'); };
    const d = await wait(this.startDiscover(path.join(__dirname, '..', 'skill-runtime', 'demo-skills')).id);
    if (d.status !== 'completed') throw Object.assign(new Error(d.error || 'Không đọc được kỹ năng mẫu.'), { kind: 'provider_error' });
    const ids = d.result.skills.filter((x) => x.install_state !== 'installed').map((x) => x.id);
    if (!ids.length) return { installed: [] };
    const p = await wait(this.startPort({ snapshotId: d.result.snapshot_id, skillIds: ids }).id);
    if (!p.result || !p.result.preview_id) throw Object.assign(new Error(p.error || 'Chuyển đổi kỹ năng mẫu thất bại.'), { kind: 'provider_error' });
    await this.activate({ previewId: p.result.preview_id, skillIds: ids });
    return { installed: ids };
  }

  // -------------------------------------------------------------------------------------------
  // updates (no AI to detect; AI only when the user prepares an update)
  // -------------------------------------------------------------------------------------------

  async checkUpdates() {
    const c = this.ctx();
    const results = await c.manager.checkUpdates({});
    this.state.set('skillEco.lastUpdateCheck', { at: new Date().toISOString(), account: this.account().key });
    return results.map((r) => ({ skill_id: r.skill_id, status: r.status, current_commit: r.current_commit, latest_commit: r.latest_commit || null, changes: (r.changes || []).length, affects_content: !!r.affects_content, affects_runtime: !!r.affects_runtime, license_changed: !!r.license_changed, error: r.error ? vnError(r.error).message : null, checked_at: r.checked_at || null }));
  }

  startPrepareUpdate(skillId) {
    const id = String(skillId);
    const c = this.ctx();
    const job = this.newJob('update', id);
    job.items = [{ skill_id: id, status: 'pending' }];
    job.progress = { done: 0, total: 1, current: id };
    this.touch(job, {});
    const run = async () => {
      if (job.controller.signal.aborted) return;
      this.touch(job, { status: 'running' });
      try {
        const r = await c.manager.prepareUpdate(id, { signal: job.controller.signal });
        if (r && r.status === 'no_relevant_change') this.touch(job, { status: 'completed', result: { no_change: true }, items: [{ skill_id: id, status: 'unchanged' }] });
        else if (r && r.status === 'removed_upstream') this.touch(job, { status: 'failed', error: 'Kỹ năng đã bị xóa ở upstream.' });
        else this.finishPort(job, r);
      } catch (err) {
        this.touch(job, { status: job.controller.signal.aborted ? 'cancelled' : 'failed', error: vnError(err).message });
      }
    };
    this.portQueue = this.portQueue.then(run, run);
    return publicJob(job);
  }

  async compare(skillId, version, siteId) {
    const c = this.ctx();
    const state = (await c.manager.list({ includeRemoved: true })).find((s) => s.skill_id === skillId);
    if (!state) throw vnError({ code: 'SKILL_NOT_FOUND' });
    const target = await c.manager.get(skillId, { version: String(version) }).catch((e) => { throw vnError(e); });
    const base = state.active_version ? await c.manager.get(skillId, { version: state.active_version }) : null;
    if (!base) return { base: null, target: target.native_version, diff: null };
    const diff = c.ecosystem.compareVersions(base, target, { context: this.context(siteId) });
    return { base: base.native_version, target: target.native_version, base_commit: base.source.commit_sha, target_commit: target.source.commit_sha, diff, text: core.skills.diffNativeSkills(base, target) };
  }

  getSettings() {
    const s = this.state.get('skillEco.settings', null) || {};
    const last = this.state.get('skillEco.lastUpdateCheck', null);
    return { updateIntervalHours: Number.isFinite(s.updateIntervalHours) ? s.updateIntervalHours : 24, lastUpdateCheck: last ? last.at : null };
  }

  setSettings(patch = {}) {
    const hours = Number(patch.updateIntervalHours);
    const allowed = [0, 6, 12, 24, 72, 168];
    if (!allowed.includes(hours)) throw Object.assign(new Error('Chu kỳ kiểm tra không hợp lệ.'), { kind: 'unsupported' });
    this.state.set('skillEco.settings', { updateIntervalHours: hours });
    return this.getSettings();
  }

  /** Lightweight schedule: a tick every 30 minutes; runs checkUpdates (GitHub API only) when due. */
  startSchedule() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch(() => {}), 30 * 60 * 1000);
    if (this.timer.unref) this.timer.unref();
  }

  stopSchedule() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async tick() {
    const { updateIntervalHours, lastUpdateCheck } = this.getSettings();
    if (!updateIntervalHours) return null;
    if (lastUpdateCheck && Date.now() - Date.parse(lastUpdateCheck) < updateIntervalHours * 3600 * 1000) return null;
    const c = this.ctx();
    if (!(await c.manager.list()).some((s) => s.source && s.source.kind === 'github')) return null;
    const results = await this.checkUpdates();
    const available = results.filter((r) => r.status === 'update_available').length;
    if (available) this.emit({ type: 'skillEco.updates', available });
    return results;
  }
}

function publicJob(j) {
  const { controller: _c, account: _a, coreJobId: _cj, request: _r, ...rest } = j;
  return JSON.parse(JSON.stringify(rest));
}

/** Status badge for a tool in a context. `host` carries Desktop-only catalog flags (existing_data). */
function toolStatus(tool, st, ctx, host = null) {
  if (tool.implementation === 'suggested') return 'suggested';
  if (tool.kind === 'import' && tool.implementation === 'implemented') {
    const data = Object.values((st && st.data) || {});
    if (!data.some((d) => d.available)) return 'ready_to_import';
    return data.some((d) => d.available && d.as_of && Date.now() - Date.parse(d.as_of) > 90 * 86400000) ? 'imported_stale' : 'imported';
  }
  if (host && host.existing_data && tool.implementation !== 'implemented') return 'existing_data';
  if (tool.implementation === 'planned') return 'not_integrated';
  if (st && st.enabled === false) return 'not_connected';
  if (!tool.requires_auth && (!st || st.connection === 'unknown' || st.connection === 'not_required')) return 'available';
  if (!st || ['disconnected', 'not_configured', 'error', 'unknown', 'expired'].includes(st.connection)) return 'not_connected';
  if (st.authorized === false) return 'missing_permission';
  const data = Object.values(st.data || {});
  if (data.length && data.every((d) => d.available === false)) return 'no_data';
  if (data.some((d) => d.as_of && Date.now() - Date.parse(d.as_of) > 45 * 86400000)) return 'stale';
  const readOnly = tool.provides.every((p) => !p.access.includes('write'));
  return readOnly ? 'connected_read_only' : 'connected';
}

/**
 * Integration state shown in Skills & Knowledge (one of): connected · configured · imported · available ·
 * recommended · unavailable. Derived from the real tool state, never from the catalog alone.
 */
function integrationState(tool, status, { imported = 0, fills = 0, skills = 0 } = {}) {
  if (tool.kind === 'import') return imported ? 'imported' : 'available';
  if (tool.implementation === 'implemented') {
    if (status === 'connected' || status === 'connected_read_only' || status === 'stale') return tool.kind === 'manual' ? 'available' : 'connected';
    if (status === 'available') return 'available';
    if (status === 'no_data') return 'configured';
    return 'unavailable';
  }
  if (imported) return 'imported';
  if (tool.implementation === 'suggested' && (fills || skills)) return 'recommended';
  return 'unavailable';
}

/** Tool state of the GSC connection from a Planning V2 gsc-status site row. */
function gscToolState(entry) {
  const at = new Date(entry.at).toISOString();
  if (!entry.row) return { connection: 'error', message: entry.error ? entry.error.message : 'Không đọc được trạng thái GSC.', checked_at: at };
  const r = entry.row;
  const days = (r.daily && r.daily.present_days) || 0;
  const asOf = (r.metrics && r.metrics.updated_at) || (r.daily && r.daily.updated_at) || r.last_sync_at || null;
  const data = { 'search.performance': { available: days > 0 && !r.blank, as_of: asOf ? new Date(String(asOf).replace(' ', 'T')).toISOString() : null, reason: r.blank ? 'website không dùng GSC' : days ? '' : 'chưa có dữ liệu đồng bộ' } };
  if (r.read_error) return { connection: 'error', message: String(r.read_error).slice(0, 200), checked_at: at };
  if (r.blank) return { connection: 'connected', authorized: true, granted_access: ['read'], data, message: 'Website được đánh dấu không dùng GSC.', checked_at: at };
  switch (r.permission) {
    case 'connected': return { connection: 'connected', authorized: true, granted_access: ['read'], data, message: days ? `Có ${days} ngày dữ liệu.` : 'Đã kết nối, chưa có dữ liệu đồng bộ.', checked_at: at };
    case 'token_expired': return { connection: 'expired', message: 'Phiên Google của kết nối GSC đã hết hạn.', checked_at: at };
    case 'permission_error': return { connection: 'connected', authorized: false, message: 'Tài khoản Google không còn quyền trên property.', checked_at: at };
    case 'mapping_required': return { connection: 'not_configured', message: 'Đã có kết nối GSC nhưng website chưa ánh xạ property.', checked_at: at };
    case 'unavailable': return { connection: 'error', message: 'Backend không đọc được kết nối GSC.', checked_at: at };
    default: return { connection: 'not_configured', message: 'Chưa kết nối Google Search Console.', checked_at: at };
  }
}

/** UI read model of the GSC connection: backend connection, property access, data and capabilities. */
function gscView(entry) {
  if (!entry) return { checked: false, summary: 'Chưa kiểm tra.', capabilities: gscCaps(null) };
  if (!entry.row) return { checked: true, checked_at: new Date(entry.at).toISOString(), error: entry.error, summary: entry.error ? entry.error.message : 'Không đọc được trạng thái GSC.', capabilities: gscCaps(null) };
  const r = entry.row;
  const conn = r.connection || {};
  const days = (r.daily && r.daily.present_days) || 0;
  const m = r.metrics || {};
  const summary = r.blank ? 'Website được đánh dấu không dùng GSC.'
    : r.permission === 'connected' ? (days ? `Đã kết nối · ${conn.property_url || 'property'} · ${days} ngày dữ liệu.` : `Đã kết nối · ${conn.property_url || 'property'} · chưa có dữ liệu đồng bộ.`)
      : (conn.block_reason || r.permission_label || 'Chưa kết nối.');
  return {
    checked: true,
    checked_at: new Date(entry.at).toISOString(),
    summary,
    blank: !!r.blank,
    backend: { state: conn.state || 'missing', label: conn.state_label || null, can_sync: !!conn.can_sync },
    property: { url: conn.property_url || null, mapping: conn.mapping || null, mapping_label: conn.mapping_label || null },
    permission: { code: r.permission || 'missing', label: r.permission_label || null },
    data: {
      present_days: days,
      updated_at: (r.daily && r.daily.updated_at) || m.updated_at || null,
      coverage: r.coverage ? { status: r.coverage.status, label: r.coverage.status_label || null } : null,
      last_sync_at: r.last_sync_at || null,
      last_sync_status: r.last_sync_status_label || r.last_sync_status || null,
      window: entry.window || null,
      pending: r.google_pending ? r.google_pending.label : null,
    },
    metrics: m.available === false ? null : { clicks: m.clicks ?? null, impressions: m.impressions ?? null, ctr: m.ctr ?? null, position: m.position ?? null },
    capabilities: gscCaps(r),
  };
}

function gscCaps(r) {
  const ok = !!(r && !r.blank && r.permission === 'connected' && r.daily && r.daily.present_days > 0);
  return [
    { id: 'site_totals', label: 'Hiệu suất cấp website (clicks, impressions, CTR, vị trí)', available: ok, reason: ok ? 'Đọc qua SEO Planning (Desktop).' : 'Cần kết nối, ánh xạ property và dữ liệu đã đồng bộ.' },
    { id: 'query_page', label: 'Chi tiết theo truy vấn / trang cho agent', available: false, reason: 'Thiếu hợp đồng backend: seo.data_read chưa có tài nguyên gsc. Có thể nhập file xuất GSC để thay thế.' },
    { id: 'url_inspection', label: 'URL Inspection (trạng thái index trực tiếp)', available: false, reason: 'SEO-OPS chưa tích hợp URL Inspection API.' },
    { id: 'sitemaps', label: 'Sitemaps API', available: false, reason: 'Chưa tích hợp.' },
  ];
}

/** UI view of a web research self-test (no page text). */
function webTestView(t) {
  return { ok: !!t.ok, checked_at: t.checked_at, backend: t.backend, search: { status: t.search.status, query: t.search.query, results: t.search.results || 0, first_url: t.search.first_url || null, message: t.search.message || null }, fetch: { status: t.fetch.status, url: t.fetch.url || null, title: t.fetch.title || null, chars: t.fetch.chars || 0, message: t.fetch.message || null } };
}

function importSummary(toolId, list) {
  const latest = list.slice().sort((a, b) => (a.collected_at < b.collected_at ? 1 : -1))[0] || null;
  return {
    tool_id: toolId,
    datasets: list.length,
    rows: list.reduce((n, d) => n + d.rows, 0),
    latest: latest ? { id: latest.id, file_name: latest.file_name, dataset_label: latest.dataset_label, collected_at: latest.collected_at, freshness: latest.freshness } : null,
    types: [...new Set(list.map((d) => d.dataset_label))],
  };
}

module.exports = { SkillEcosystemService, parseSourceInput, toolStatus, integrationState, gscToolState, gscView, HOST_GUIDANCE };
