'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { analyzerFor, listAnalyzers } = require('./analyzers');
const { NATIVE_PROBES } = require('../skill-ecosystem/seo-tool-catalog');
const AI = require('./ai-run');

/**
 * Skill execution preview and demonstration runs ("Chạy thử").
 *
 * `plan()` explains what an installed skill does for a website: purpose, required / optional tools, which
 * capabilities are available or missing, the data source chosen for each one (live, backend, imported
 * snapshot, user evidence) with its fallbacks, the expected inputs and outputs.
 *
 * `run()` executes that plan deterministically: for every requirement with a usable source and a registered
 * analyzer it reads the data (imported rows, the SEO-OPS GSC read model, or a read-only `seo.data_read`
 * sample), runs the analyzer and records evidence. No AI call, no write, no paid API. Results are kept per
 * account as run history.
 */

const MAX_RUNS = 20;
const GSC_TOOL = 'seo-ops.gsc-sync';
const PRIMARY = { awaiting_review: 'Chờ duyệt', ready_for_analysis: 'Sẵn sàng phân tích', ready_with_limitations: 'Sẵn sàng, có giới hạn', advisory_only: 'Chỉ tư vấn', blocked: 'Bị chặn', disabled: 'Tạm ngưng' };
const MODE_LABEL = { snapshot: 'Ảnh chụp dữ liệu nhập', backend: 'Dữ liệu SEO-OPS (backend)', live: 'Trực tiếp', evidence: 'Bằng chứng người dùng cung cấp' };

function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }

class SkillRunService {
  /**
   * @param {object} o
   * @param {object} o.skillEco SkillEcosystemService
   * @param {object} [o.seoData] SeoDataService
   * @param {string} o.rootDir run history root
   * @param {(e: object) => void} [o.emit]
   */
  constructor({ skillEco, seoData = null, rootDir, emit = () => {}, now = () => Date.now(), createAnalysisAgent = null, defaultModel = async () => null, providerId = 'google-antigravity' }) {
    this.eco = skillEco;
    /** Real AI runs: () => Native Agent Core agent (no tools, no MCP); null disables AI runs. */
    this.createAnalysisAgent = createAnalysisAgent;
    this.defaultModel = defaultModel;
    this.providerId = providerId;
    this.seoData = seoData;
    this.rootDir = rootDir;
    this.emit = emit;
    this.now = now;
    this.active = new Map();
  }

  file(skillId) {
    const key = String(this.eco.account().key).replace(/[^a-z0-9_-]/gi, '') || 'local';
    return path.join(this.rootDir, key, `${skillId}.json`);
  }

  toolInfo(toolId) {
    const t = this.eco.ctx().tools.get(toolId);
    if (!t) return null;
    const mode = t.kind === 'import' ? 'snapshot' : t.kind === 'manual' ? 'evidence' : t.provides.some((p) => p.data.mode === 'live') ? 'live' : 'backend';
    return { id: t.id, name: t.name, kind: t.kind, implementation: t.implementation, cost: t.cost, mode, mode_label: MODE_LABEL[mode] };
  }

  /** Data the selected source would use for a capability (metadata only). */
  sourceDetail(toolId, capability, siteId) {
    const info = this.toolInfo(toolId);
    if (!info) return null;
    if (info.kind === 'import' && this.seoData && siteId != null) {
      const vendor = toolId.replace(/^import\./, '');
      const ds = this.seoData.datasetsFor(siteId, capability).filter((d) => d.vendor === vendor);
      info.datasets = ds.slice(0, 3).map((d) => ({ id: d.id, file_name: d.file_name, dataset_label: d.dataset_label, collected_at: d.collected_at, rows: d.rows, freshness: d.freshness }));
    }
    if (toolId === GSC_TOOL) {
      const g = this.eco.gscEntry(siteId);
      if (g && g.row) info.gsc = { property: (g.row.connection || {}).property_url || null, present_days: (g.row.daily || {}).present_days || 0, updated_at: (g.row.daily || {}).updated_at || null };
    }
    return info;
  }

  /** Can the demonstration run read data from this source? */
  loadable(toolId) {
    const t = this.toolInfo(toolId);
    return !!t && t.implementation === 'implemented' && (t.kind === 'import' || toolId === GSC_TOOL || !!NATIVE_PROBES[toolId]);
  }

  async plan(skillId, siteId) {
    if (siteId != null && typeof this.eco.refreshGsc === 'function') await this.eco.refreshGsc(siteId).catch(() => null);
    const d = await this.eco.detail(skillId, siteId);
    const sections = (d.knowledge && d.knowledge.sections) || [];
    const reqs = d.requirements.filter((r) => !r.mechanism);
    const used = new Map();
    const steps = reqs.map((r) => {
      const analyzer = r.capability ? analyzerFor(r.capability) : null;
      const usable = r.state === 'available' || r.state === 'partial';
      // The matcher's preferred source first, then the usable alternatives in its order (fallback chain).
      const chain = usable ? [r.selected_tool, ...(r.alternatives || [])].filter(Boolean) : [];
      const preferred = chain[0] ? this.sourceDetail(chain[0].id, r.capability, siteId) : null;
      const runId = chain.find((t) => this.loadable(t.id));
      const source = runId ? this.sourceDetail(runId.id, r.capability, siteId) : preferred;
      const fallbacks = (r.matching || []).filter((m) => !source || m.id !== source.id).map((m) => ({ id: m.id, name: m.name, state: m.state, implementation: m.implementation, cost: m.cost }));
      let runnable = !!(source && analyzer && runId);
      let note = null;
      if (preferred && source && preferred.id !== source.id) note = `Nguồn ưu tiên "${preferred.name}" không đọc tự động được; chạy thử dùng nguồn thay thế "${source.name}".`;
      if (source && source.kind === 'manual') { runnable = false; note = 'Cần người dùng dán bằng chứng vào hội thoại Agent; chạy thử không tự lấy được.'; }
      if (source && analyzer && analyzer.id === 'native_read' && !NATIVE_PROBES[source.id]) { runnable = false; note = 'Nguồn này chưa có cách đọc mẫu trong chạy thử.'; }
      if (runnable) {
        const k = `${analyzer.id}|${source.id}`;
        if (used.has(k)) { note = `Dùng chung kết quả với bước "${used.get(k)}".`; runnable = false; } else used.set(k, r.name);
      }
      if (!source && !note) note = r.state === 'requires_review' ? 'Chức năng đề xuất chưa được duyệt.' : 'Không có nguồn dữ liệu khả dụng: kỹ năng chỉ dùng kiến thức cho phần này.';
      if (source && !analyzer) note = 'Có nguồn dữ liệu nhưng chưa có bộ phân tích tất định; agent sẽ phân tích khi chạy thật.';
      return {
        requirement_id: r.id,
        capability: r.capability,
        name: r.name,
        level: r.level,
        access: r.access,
        state: r.state,
        source,
        fallbacks,
        analyzer: analyzer ? { id: analyzer.id, label: analyzer.label, inputs: analyzer.inputs, outputs: analyzer.outputs } : null,
        runnable,
        shared: !!(note && note.startsWith('Dùng chung')),
        note,
        knowledge: sections.filter((s) => (s.capabilities || []).includes(r.capability)).slice(0, 4).map((s) => ({ id: s.id, title: s.title, type: s.type })),
      };
    });
    const site = this.site(siteId);
    const outputs = [...new Set(steps.filter((s) => s.runnable).flatMap((s) => s.analyzer.outputs))];
    return {
      skill: { id: d.id, name: d.name, version: d.version, lifecycle: d.lifecycle, description: d.description },
      purpose: {
        description: d.description,
        summary: d.knowledge && d.knowledge.summary,
        principles: sections.filter((s) => ['principle', 'methodology', 'workflow'].includes(s.type)).slice(0, 4).map((s) => s.title),
      },
      site,
      readiness: { primary: d.readiness.primary_label, analysis: d.readiness.dimensions && d.readiness.dimensions.execution.analysis },
      tools: {
        required: steps.filter((s) => s.level === 'required'),
        optional: steps.filter((s) => s.level !== 'required'),
      },
      capabilities: {
        available: steps.filter((s) => s.state === 'available' || s.state === 'partial').map((s) => ({ capability: s.capability, name: s.name, partial: s.state === 'partial', source: s.source ? s.source.name : null })),
        missing: steps.filter((s) => !(s.state === 'available' || s.state === 'partial')).map((s) => ({ capability: s.capability, name: s.name, level: s.level, state: s.state })),
      },
      inputs: [
        { label: 'Website', value: site ? (site.domain || `#${site.site_id}`) : 'Chưa chọn' },
        ...steps.filter((s) => s.runnable).map((s) => ({ label: s.name, value: describeSource(s.source) })),
      ],
      outputs: [...outputs, 'Bằng chứng cho từng bước (nguồn, ngày thu thập, số dòng đã dùng)', 'Căn cứ kiến thức của kỹ năng liên quan tới từng bước'],
      steps,
      runnable: steps.filter((s) => s.runnable).length,
      guarantees: ['Không gọi AI / model.', 'Không ghi dữ liệu lên SEO-OPS hay website.', 'Không gọi API trả phí.'],
      analyzers: listAnalyzers().map((a) => ({ id: a.id, label: a.label, capabilities: a.capabilities })),
    };
  }

  site(siteId) {
    const acc = this.eco.account();
    if (siteId == null) return null;
    const s = acc.connected ? (acc.seo.sites || []).find((x) => String(x.site_id) === String(siteId)) : null;
    return { site_id: Number(siteId), domain: s ? (s.domain || s.url || null) : null };
  }

  /** Start a demonstration run in the background; progress arrives as `skillRun.progress` events. */
  async start(skillId, siteId) {
    const plan = await this.plan(skillId, siteId);
    const run = {
      id: `run_${crypto.randomBytes(8).toString('hex')}`,
      skill_id: skillId,
      skill_name: plan.skill.name,
      version: plan.skill.version,
      site: plan.site,
      started_at: new Date(this.now()).toISOString(),
      finished_at: null,
      status: 'running',
      ai_calls: 0,
      writes: 0,
      steps: [
        { id: 'readiness', label: 'Kiểm tra sẵn sàng & chọn nguồn dữ liệu', status: 'pending' },
        ...plan.steps.map((s) => ({ id: s.requirement_id, label: s.name, capability: s.capability, level: s.level, status: s.runnable ? 'pending' : 'skipped', note: s.note, source: s.source, analyzer: s.analyzer ? s.analyzer.label : null, knowledge: s.knowledge })),
        { id: 'summary', label: 'Tổng hợp kết quả', status: 'pending' },
      ],
      summary: null,
    };
    const ctl = { cancelled: false };
    this.active.set(run.id, ctl);
    this.progress(run);
    this.execute(run, plan, siteId, ctl).catch((e) => { run.status = 'failed'; run.error = String(e && e.message || e).slice(0, 300); this.finish(run); });
    return publicRun(run);
  }

  cancel(runId) { const c = this.active.get(String(runId)); if (c) c.cancelled = true; return { cancelled: !!c }; }

  progress(run) { this.emit({ type: 'skillRun.progress', run: publicRun(run) }); }

  async execute(run, plan, siteId, ctl) {
    const step = (id) => run.steps.find((s) => s.id === id);
    const tick = () => new Promise((r) => setImmediate(r));
    const r0 = step('readiness');
    r0.status = 'running'; this.progress(run); await tick();
    r0.status = 'done';
    r0.output = { metrics: [{ label: 'Bước chạy được', value: plan.runnable }, { label: 'Bỏ qua / dùng chung', value: plan.steps.length - plan.runnable }, { label: 'Mức sẵn sàng', value: PRIMARY[plan.readiness.primary] || plan.readiness.primary }], tables: [], findings: plan.runnable ? [] : [{ tone: 'warn', text: 'Không có bước nào có nguồn dữ liệu và bộ phân tích: chỉ có phần kiến thức.' }] };
    this.progress(run);
    for (const s of plan.steps.filter((x) => x.runnable)) {
      if (ctl.cancelled) break;
      const st = step(s.requirement_id);
      st.status = 'running'; st.started_at = new Date(this.now()).toISOString(); this.progress(run); await tick();
      try {
        const { input, evidence } = await this.load(s, siteId);
        const a = analyzerFor(s.capability);
        st.output = a.run({ ...input, site: plan.site });
        st.evidence = evidence;
        st.status = 'done';
      } catch (e) {
        st.status = 'failed';
        st.error = String((e && e.message) || e).slice(0, 300);
      }
      st.finished_at = new Date(this.now()).toISOString();
      this.progress(run);
    }
    if (ctl.cancelled) {
      for (const s of run.steps) if (s.status === 'pending' || s.status === 'running') s.status = 'cancelled';
      run.status = 'cancelled';
      return this.finish(run);
    }
    const done = run.steps.filter((s) => s.status === 'done' && s.output && s.id !== 'readiness');
    const findings = done.flatMap((s) => (s.output.findings || []).filter((f) => f.tone !== 'info').map((f) => ({ ...f, step: s.label })));
    const sm = step('summary');
    sm.status = 'done';
    sm.output = { metrics: [{ label: 'Bước đã phân tích', value: done.length }, { label: 'Phát hiện cần xử lý', value: findings.filter((f) => f.tone === 'warn').length }], tables: [], findings };
    run.summary = { analyzed: done.length, skipped: run.steps.filter((s) => s.status === 'skipped').length, failed: run.steps.filter((s) => s.status === 'failed').length, warnings: findings.filter((f) => f.tone === 'warn').length };
    run.status = run.summary.failed ? 'partial' : 'completed';
    return this.finish(run);
  }

  finish(run) {
    run.finished_at = new Date(this.now()).toISOString();
    this.active.delete(run.id);
    const file = this.file(run.skill_id);
    const list = readJson(file, []);
    list.unshift(publicRun(run));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list.slice(0, MAX_RUNS)));
    this.progress(run);
    return publicRun(run);
  }

  /** Read the data for one step and describe it as evidence. */
  async load(s, siteId) {
    const src = s.source;
    if (src.kind === 'import') {
      if (!this.seoData) throw new Error('Không có kho dữ liệu nhập.');
      const vendor = src.id.replace(/^import\./, '');
      const a = analyzerFor(s.capability);
      const ds = this.seoData.datasetsFor(siteId, s.capability).filter((d) => d.vendor === vendor && (!a.dataset_types.length || a.dataset_types.includes(d.dataset_type)));
      // Newest snapshot per dataset type.
      const pick = [];
      for (const d of ds) if (!pick.some((p) => p.dataset_type === d.dataset_type)) pick.push(d);
      const rows = pick.flatMap((d) => this.seoData.rows(d.id));
      return {
        input: { rows, dataset_types: pick.map((d) => d.dataset_type) },
        evidence: { mode: 'snapshot', mode_label: MODE_LABEL.snapshot, source: src.name, rows_used: rows.length, datasets: pick.map((d) => ({ id: d.id, file_name: d.file_name, vendor: d.vendor_name, dataset_label: d.dataset_label, collected_at: d.collected_at, imported_at: d.imported_at, rows: d.rows, freshness: d.freshness })) },
      };
    }
    if (src.id === GSC_TOOL) {
      const g = await this.eco.refreshGsc(siteId);
      if (!g || !g.row) throw new Error((g && g.error && g.error.message) || 'Không đọc được GSC từ SEO-OPS.');
      const r = g.row;
      const gsc = { property: (r.connection || {}).property_url || null, present_days: (r.daily || {}).present_days || 0, updated_at: (r.daily || {}).updated_at || null, coverage: r.coverage ? r.coverage.status_label : null, metrics: r.metrics || {} };
      return { input: { gsc, rows: [] }, evidence: { mode: 'backend', mode_label: MODE_LABEL.backend, source: src.name, rows_used: 1, read_at: new Date(g.at).toISOString(), property: gsc.property, window: g.window || null } };
    }
    const resource = NATIVE_PROBES[src.id];
    if (resource) {
      const acc = this.eco.account();
      if (!acc.connected) throw new Error('Chưa kết nối SEO-OPS.');
      const out = await acc.seo.client.dataRead(Number(siteId), 'all', resource, { limit: 20 });
      const items = Array.isArray(out && out.items) ? out.items : Array.isArray(out && out.data) ? out.data : [];
      return { input: { native: { items, status: (out && out.status) || 'ok' }, rows: [] }, evidence: { mode: 'backend', mode_label: MODE_LABEL.backend, source: src.name, rows_used: items.length, resource, read_only: true } };
    }
    throw new Error('Nguồn này chưa đọc được trong chạy thử.');
  }

  history(skillId) { return readJson(this.file(skillId), []); }

  // -------------------------------------------------------------------------------------------
  // real AI runs (Native Agent Core)
  // -------------------------------------------------------------------------------------------

  aiFile(skillId) { return path.join(this.rootDir, this.eco.account().key, 'ai', `${skillId}.json`); }

  /** Verification is re-derived from the stored result and packets, so a corrected verifier applies to old runs (no AI call). */
  aiHistory(skillId) {
    return readJson(this.aiFile(skillId), []).map((r) => (r.result && Array.isArray(r.packets) ? { ...r, verification: AI.verify(r.result, r.packets, { requested: (r.selection && r.selection.requested) || [] }) } : r));
  }

  /** Read one capability for the agent (read-only) as an evidence packet with row references. */
  async packet(capability, siteId, id) {
    const base = { id, capability };
    if (this.seoData) {
      const ds = this.seoData.datasetsFor(siteId, capability);
      if (ds.length) {
        const d = ds[0];
        const order = ['volume', 'traffic', 'clicks', 'impressions', 'common_keywords', 'organic_traffic', 'referring_domains', 'domain_rating', 'inlinks'];
        const key = order.find((k) => this.seoData.rows(d.id).some((r) => typeof r[k] === 'number'));
        const all = this.seoData.rows(d.id).slice().sort((a, b) => (key ? (Number(b[key]) || 0) - (Number(a[key]) || 0) : 0));
        const rows = all.slice(0, AI.ROWS_PER_PACKET).map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v != null && v !== '' && String(v).length <= 120).slice(0, 9)));
        return { ...base, available: true, source: `${d.vendor_name} · ${d.dataset_label} (${d.file_name})`, source_id: d.tool_id, mode: 'snapshot', as_of: d.collected_at, freshness: d.freshness, dataset_id: d.id, rows_total: all.length, sort: key || null, rows };
      }
    }
    if (capability === 'search.performance' && siteId != null) {
      const g = await this.eco.refreshGsc(siteId);
      const r = g && g.row;
      if (r && r.metrics && r.metrics.available) {
        const m = r.metrics;
        return { ...base, available: true, source: 'Google Search Console (qua SEO-OPS, cấp website)', source_id: GSC_TOOL, mode: 'backend', as_of: (r.daily || {}).updated_at || null, rows_total: 1, rows: [{ property: (r.connection || {}).property_url, days_with_data: (r.daily || {}).present_days, clicks_12m: m.clicks, impressions_12m: m.impressions, ctr: m.ctr, avg_position: m.position, coverage: r.coverage ? r.coverage.status_label : null }] };
      }
    }
    const tool = Object.entries(NATIVE_PROBES).find(([tid]) => (this.eco.toolProvides ? this.eco.toolProvides(tid, capability) : false));
    if (tool && siteId != null) {
      const acc = this.eco.account();
      if (acc.connected) {
        const out = await acc.seo.client.dataRead(Number(siteId), 'all', tool[1], { limit: AI.ROWS_PER_PACKET });
        const items = Array.isArray(out && out.items) ? out.items : Array.isArray(out && out.data) ? out.data : [];
        if (items.length) {
          const rows = items.slice(0, AI.ROWS_PER_PACKET).map((it) => Object.fromEntries(Object.entries(it).filter(([, v]) => v != null && typeof v !== 'object' && String(v).length <= 120).slice(0, 8)));
          return { ...base, available: true, source: `SEO-OPS ${tool[1]} (seo.data_read)`, source_id: tool[0], mode: 'backend', as_of: null, rows_total: items.length, rows };
        }
      }
    }
    return { ...base, available: false, reason: 'Không có nguồn dữ liệu cho website này (chưa nhập file, chưa có API).' };
  }

  /**
   * Real AI run in the background. `withSkill=false` is the control run: same task, catalog, model and budget,
   * without the skill knowledge. Progress arrives as `skillRun.ai` events; the record is kept in AI run history.
   */
  async startAi(skillId, siteId, { withSkill = true, model = null, task = null } = {}) {
    if (!this.createAnalysisAgent) throw Object.assign(new Error('Chưa cấu hình provider AI cho chạy thật.'), { kind: 'unavailable' });
    if (siteId == null) throw Object.assign(new Error('Chọn website trước khi chạy.'), { kind: 'invalid_config' });
    if ([...this.active.values()].some((c) => c.ai)) throw Object.assign(new Error('Đang có một lượt chạy AI khác.'), { kind: 'busy' });
    const d = await this.eco.detail(skillId, siteId);
    await this.eco.refreshGsc(siteId).catch(() => null);
    const site = this.site(siteId);
    const tools = await this.eco.toolsView(siteId);
    const catalog = AI.buildCatalog(tools, { coverage: this.seoData ? this.seoData.coverage(siteId) : {}, gsc: this.eco.gscEntry(siteId) });
    const chosenModel = model || (await this.defaultModel()) || null;
    const theTask = task || `Áp dụng kỹ năng "${d.name}" cho website: ${String(d.description || '').slice(0, 300)}`;
    const run = {
      id: `ai_${crypto.randomBytes(8).toString('hex')}`,
      kind: 'ai', mode: withSkill ? 'with_skill' : 'without_skill',
      skill_id: skillId, skill_name: d.name, skill_version: d.version, skill_source: d.source || null, skill_origin: d.origin || null,
      site, provider: this.providerId, model: chosenModel, task: theTask,
      started_at: new Date(this.now()).toISOString(), finished_at: null, status: 'running', step: 'context',
      context: null, tool_calls: [], packets: [], outcomes: [], budget: null, raw: [], result: null, verification: null, error: null, events: [],
    };
    let knowledge = null;
    if (withSkill) {
      knowledge = await this.eco.knowledgeContext(skillId, { task: theTask, siteId, availableData: catalog.filter((c) => c.available).map((c) => c.capability), budget: 1800 });
    }
    const prompt1 = AI.selectionPrompt({ task: theTask, site: site ? site.domain || `#${site.site_id}` : '—', catalog, knowledge: knowledge ? knowledge.context : null });
    run.context = {
      knowledge: knowledge ? { tokens: knowledge.budget.used, sections: knowledge.selected.map((s) => ({ skill_id: s.skill_id, section_id: s.section_id, title: s.title, type: s.type, origin: s.origin, tokens: s.tokens })), hash: knowledge.hash, omitted: knowledge.omitted.length } : null,
      catalog: catalog.map((c) => ({ capability: c.capability, name: c.name, available: c.available, sources: c.sources.map((s) => `${s.name} · ${s.mode}`) })),
      catalog_hash: crypto.createHash('sha256').update(AI.catalogText(catalog)).digest('hex').slice(0, 16),
      prompts: [prompt1],
    };
    const ctl = { cancelled: false, ai: true, abort: new AbortController() };
    this.active.set(run.id, ctl);
    this.emit({ type: 'skillRun.ai', run: publicRun(run) });
    this.executeAi(run, prompt1, siteId, ctl).catch((e) => { run.status = 'failed'; run.error = errInfo(e); }).finally(() => this.finishAi(run));
    return publicRun(run);
  }

  async executeAi(run, prompt1, siteId, ctl) {
    const agent = this.createAnalysisAgent();
    let session = null;
    const onEvent = (e) => {
      if (['turn.outcome', 'budget.exceeded', 'turn.failed', 'turn.cancelled', 'permission.requested', 'tool.call', 'security'].includes(e.type)) {
        run.events.push({ type: e.type, externalRunId: e.externalRunId || null, turnId: e.turnId || null, at: e.timestamp || null, detail: e.event ? JSON.parse(JSON.stringify(e.event, (k, v) => (k === 'text' ? undefined : v))) : null });
      }
    };
    const turn = async (prompt) => {
      try {
        const r = await session.run({ prompt, onEvent, signal: ctl.abort.signal, model: run.model || null });
        run.outcomes.push(r.outcome || { status: r.status });
        run.raw.push(r.text || '');
        return r;
      } catch (err) {
        run.outcomes.push(err.outcome || { status: 'error', code: err.kind || err.code || null, reason: String(err.message || err).slice(0, 300) });
        throw err;
      }
    };
    try {
      run.step = 'session';
      this.emit({ type: 'skillRun.ai', run: publicRun(run) });
      session = await agent.createSession({ providerId: this.providerId, profile: 'skill-porting', background: true, externalRunId: run.id, budget: AI.BUDGET });
      run.session = { profile: 'skill-porting', verified: !!(session.verification), checked_at: (session.verification && session.verification.checkedAt) || null, provider_version: (session.verification && session.verification.providerVersion) || null };
      run.step = 'select';
      this.emit({ type: 'skillRun.ai', run: publicRun(run) });
      const r1 = await turn(prompt1);
      if (r1.outcome && r1.outcome.status !== 'completed') throw Object.assign(new Error(`Lượt chọn chức năng kết thúc: ${r1.outcome.status}`), { kind: r1.outcome.status });
      const sel = AI.parseJson(r1.text);
      const requested = sel.ok && Array.isArray(sel.value.request) ? [...new Set(sel.value.request.map(String))].slice(0, AI.MAX_REQUEST) : [];
      run.selection = { requested, why: sel.ok ? sel.value.why || {} : {}, parse_error: sel.ok ? null : sel.error };
      if (ctl.cancelled) throw Object.assign(new Error('Đã hủy.'), { kind: 'cancelled' });
      run.step = 'read';
      this.emit({ type: 'skillRun.ai', run: publicRun(run) });
      let n = 0;
      for (const cap of requested) {
        const p = await this.packet(cap, siteId, `E${n + 1}`).catch((e) => ({ id: `E${n + 1}`, capability: cap, available: false, reason: String(e.message || e).slice(0, 200) }));
        if (p.available) n += 1; else p.id = null;
        run.packets.push(p);
        run.tool_calls.push({ type: 'host.capability_read', capability: cap, packet: p.id, source: p.source || null, mode: p.mode || null, rows_total: p.rows_total || 0, rows_sent: p.rows ? p.rows.length : 0, available: p.available, read_only: true });
      }
      const prompt2 = AI.analysisPrompt({ packets: run.packets });
      run.context.prompts.push(prompt2);
      run.step = 'analyze';
      this.emit({ type: 'skillRun.ai', run: publicRun(run) });
      const r2 = await turn(prompt2);
      if (r2.outcome && r2.outcome.status !== 'completed') throw Object.assign(new Error(`Lượt phân tích kết thúc: ${r2.outcome.status}`), { kind: r2.outcome.status });
      const res = AI.parseJson(r2.text);
      if (!res.ok) throw Object.assign(new Error(res.error), { kind: 'invalid_output' });
      run.result = res.value;
      run.verification = AI.verify(res.value, run.packets, { requested });
      run.status = 'completed';
    } catch (err) {
      run.status = ctl.cancelled || (err && err.kind === 'cancelled') ? 'cancelled' : 'failed';
      run.error = errInfo(err);
    } finally {
      if (session) {
        try { run.budget = session.budgetStatus(); } catch { /* older core */ }
        await session.close().catch(() => {});
      }
      if (typeof agent.shutdown === 'function') await agent.shutdown().catch(() => {});
    }
  }

  finishAi(run) {
    run.finished_at = new Date(this.now()).toISOString();
    run.step = 'done';
    this.active.delete(run.id);
    const file = this.aiFile(run.skill_id);
    const list = readJson(file, []);
    list.unshift(publicRun(run));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list.slice(0, MAX_RUNS), null, 1));
    this.emit({ type: 'skillRun.ai', run: publicRun(run) });
  }

  cancelAi(runId) {
    const c = this.active.get(String(runId));
    if (!c || !c.ai) return { cancelled: false };
    c.cancelled = true;
    c.abort.abort();
    return { cancelled: true };
  }

  /** Latest completed run with and without the skill, side by side. */
  compareAi(skillId) {
    const h = this.aiHistory(skillId);
    const a = h.find((r) => r.mode === 'with_skill' && r.status === 'completed');
    const b = h.find((r) => r.mode === 'without_skill' && r.status === 'completed' && (!a || r.model === a.model));
    return AI.compareRuns(a || null, b || null);
  }
}

function describeSource(src) {
  if (!src) return '—';
  if (src.datasets && src.datasets.length) return `${src.name}: ${src.datasets.map((d) => `${d.file_name} (thu thập ${d.collected_at}, ${d.rows} dòng)`).join('; ')}`;
  if (src.gsc) return `${src.name}: ${src.gsc.property || 'property'} · ${src.gsc.present_days} ngày dữ liệu`;
  return `${src.name} (${src.mode_label})`;
}

function publicRun(r) { return JSON.parse(JSON.stringify(r)); }

function errInfo(e) { return { kind: (e && (e.kind || e.code)) || 'error', message: String((e && e.message) || e).slice(0, 400), outcome: (e && e.outcome) || null }; }

module.exports = { SkillRunService };
