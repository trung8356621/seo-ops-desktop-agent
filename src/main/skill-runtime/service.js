'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { analyzerFor, listAnalyzers } = require('./analyzers');
const { NATIVE_PROBES } = require('../skill-ecosystem/seo-tool-catalog');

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
  constructor({ skillEco, seoData = null, rootDir, emit = () => {}, now = () => Date.now() }) {
    this.eco = skillEco;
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
}

function describeSource(src) {
  if (!src) return '—';
  if (src.datasets && src.datasets.length) return `${src.name}: ${src.datasets.map((d) => `${d.file_name} (thu thập ${d.collected_at}, ${d.rows} dòng)`).join('; ')}`;
  if (src.gsc) return `${src.name}: ${src.gsc.property || 'property'} · ${src.gsc.present_days} ngày dữ liệu`;
  return `${src.name} (${src.mode_label})`;
}

function publicRun(r) { return JSON.parse(JSON.stringify(r)); }

module.exports = { SkillRunService };
