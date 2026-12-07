'use strict';

const path = require('node:path');
const { JsonStore } = require('./core/store/json-store');
const { TemplateRegistry } = require('./core/templates/registry');
const { PlanService, CORE_MODULE } = require('./core/plans/lifecycle');
const { OP_NAMES } = require('./core/templates/ops');
const { validateResponse, contractForAgents } = require('./core/output/typed-output');
const { SkillRegistry } = require('./core/skills/skill-registry');

/**
 * Manager Workspace service (Electron-free). Wires the product adapter into the shared Core: dashboards and
 * reports (templates rendered from bindings), the editable template registry, Plans, and the native agent's
 * manager context. Stores are per product + SEO-OPS profile, so connections never share templates or plans.
 */
class ManagerService {
  constructor({ adapter, rootDir, profileId }) {
    this.adapter = adapter;
    this.rootDir = rootDir;
    this.profileId = profileId; // () => current profile id or null
    this.cache = new Map();
    this.taskRunner = null; // set by the session layer: (req) => Promise<{ text, conversationId }>
    // Product workflows come from the adapter (Core stays product-neutral).
    this.planning = typeof adapter.createPlanning === 'function' ? adapter.createPlanning({ skills: () => this.ctx().skills, runTask: (req) => this.runTask(req) }) : null;
  }

  setTaskRunner(fn) { this.taskRunner = fn; }

  runTask(req) {
    if (!this.taskRunner) throw Object.assign(new Error('Agent task runner chưa sẵn sàng.'), { kind: 'unavailable' });
    return this.taskRunner(req);
  }

  ctx() {
    const profile = this.profileId();
    if (!profile) throw Object.assign(new Error('Chưa kết nối sản phẩm.'), { kind: 'offline' });
    const key = `${this.adapter.id}:${profile}`;
    if (!this.cache.has(key)) {
      const base = path.join(this.rootDir, this.adapter.id, profile);
      const templates = new TemplateRegistry({ adapter: this.adapter, store: new JsonStore(path.join(base, 'templates')) });
      const plans = new PlanService({ adapter: this.adapter, templates, store: new JsonStore(path.join(base, 'plans')), scope: () => this.scope() });
      const skills = this.adapter.skillProfile ? new SkillRegistry({ store: new JsonStore(path.join(base, 'skills')), profile: this.adapter.skillProfile }) : null;
      this.cache.set(key, { templates, plans, skills });
    }
    return this.cache.get(key);
  }

  scope() {
    const v = this.adapter.view();
    return { resourceIds: (v.resources || []).map((r) => r.ref) };
  }

  session() {
    const v = this.adapter.view();
    return { ...v, gaps: this.adapter.capabilityGaps ? this.adapter.capabilityGaps() : [], templateStore: 'local', contracts: v.connected ? this.ctx().plans.contractCatalog() : [] };
  }

  bindingScope({ siteId, dataLanguage }) {
    return { resourceId: siteId, dataLanguage };
  }

  async dashboard(templateId, scope) {
    const { templates } = this.ctx();
    return templates.render(templateId, this.bindingScope(scope || {}));
  }

  templates() { return this.ctx().templates.list(); }

  template(id) {
    const { templates } = this.ctx();
    return { active: templates.resolve(id), history: templates.history(id), catalog: templates.catalog(), ops: OP_NAMES };
  }

  templateVersion(id, version) { return this.ctx().templates.definitionAt(id, version); }

  templateDraft(id, change) { return this.ctx().templates.draft(id, change); }

  async templatePreview(definition, scope) {
    const { templates } = this.ctx();
    const check = templates.draft(definition.id, { definition });
    if (!check.ok) return { ok: false, issues: check.issues, warnings: check.warnings, blocks: [], gaps: [] };
    const out = await templates.preview(check.definition, this.bindingScope(scope || {}), 'draft');
    return { ok: true, issues: [], warnings: check.warnings, diff: check.diff, ...out };
  }

  /** Every template change goes through a Plan (Core contract core.templates). */
  proposeTemplateChange(id, { definition = null, ops = null, operation = 'template.update', toVersion = null, note = '' } = {}) {
    const { plans, templates } = this.ctx();
    const resolved = templates.resolve(id);
    const step = { id: 't1', title: note || `${operation} ${id}`, module: CORE_MODULE, operation, target: { type: 'template', id: `template:${id}` }, payload: {} };
    if (operation === 'template.update') step.payload = definition ? { definition, note } : { ops, note };
    if (operation === 'template.rollback') step.payload = { to_version: Number(toVersion), note };
    const resources = this.scope().resourceIds;
    const plan = {
      title: note || `Template ${resolved.definition.title}: ${operation.replace('template.', '')}`,
      goal: `Thay đổi cấu hình template "${resolved.definition.title}" (v${resolved.version}).`,
      product: this.adapter.id,
      scope: { resource_type: this.adapter.resourceType, resource_ids: resources.slice(0, 50) },
      steps: [step],
    };
    const rec = plans.create(plan, { kind: 'manager' });
    return plans.validate(rec.id);
  }

  plans() { return this.ctx().plans.list(); }

  plan(id) {
    const { plans } = this.ctx();
    const rec = plans.get(id);
    return { ...rec, templatePreview: plans.templatePreview(id), contracts: plans.contractCatalog() };
  }

  updatePlan(id, body) { return this.ctx().plans.update(id, body); }

  async validatePlan(id) {
    const { plans } = this.ctx();
    const rec = plans.validate(id);
    let remote = { available: false };
    if (typeof this.adapter.validatePlanRemote === 'function') {
      try { remote = await this.adapter.validatePlanRemote(rec.plan); } catch (err) { remote = { available: false, reason: err.message }; }
    }
    if (remote.available && Array.isArray(remote.issues) && remote.issues.length) {
      rec.validation.issues.push(...remote.issues.map((i) => ({ step: i.step || null, message: `backend: ${i.message}` })));
      rec.validation.ok = false;
      rec.status = 'invalid';
      plans.store.save(id, rec);
    }
    rec.validation.remote = { available: !!remote.available, reason: remote.reason || null };
    plans.store.save(id, rec);
    return rec;
  }

  approvePlan(id, hash) { return this.ctx().plans.approve(id, hash); }
  rejectPlan(id, reason) { return this.ctx().plans.reject(id, reason); }
  executePlan(id) { return this.ctx().plans.execute(id); }

  /** Typed blocks of an assistant answer: plans become Plan records (draft); nothing executes. */
  ingestAssistantOutput(conversationId, blocks, { siteId = null, dataLanguage = null } = {}) {
    const { plans } = this.ctx();
    const resource = siteId ? `${this.adapter.resourceType}:${siteId}` : null;
    const out = [];
    for (const b of blocks) {
      if (b.type === 'plan') {
        const rec = plans.create(b.plan, { kind: 'agent', conversationId, resource, dataLanguage });
        const validated = plans.validate(rec.id);
        out.push({ ...b, plan_ref: rec.id, plan_status: validated.status });
      } else out.push(b);
    }
    return out;
  }

  normalizeBlocks(blocks) { return validateResponse(blocks).blocks; }

  /** Manager context for the native agent: output contract, active templates, data catalog, write contracts. */
  /**
   * Current values of the site's scalar and distribution bindings (real backend data, read through the adapter;
   * cached by the adapter). Unavailable values carry their status so the agent reports a gap instead of guessing.
   */
  async dataSnapshot({ siteId, dataLanguage }, { timeoutMs = 8000 } = {}) {
    const { templates } = this.ctx();
    const scope = { resourceId: siteId, dataLanguage };
    const wanted = templates.catalog().filter((b) => b.scope === 'resource' && (b.kind === 'scalar' || b.kind === 'distribution') && b.availability === 'available');
    const read = Promise.all(wanted.map(async (b) => {
      try {
        const r = await this.adapter.readBinding(b.id, scope);
        if (r.status === 'ok' || r.status === 'partial') return [b.id, b.kind === 'scalar' ? { value: r.value } : { points: r.points }];
        return [b.id, { status: r.status, reason: r.reason || null }];
      } catch (err) { return [b.id, { status: 'error', reason: err.message }]; }
    }));
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
    const entries = await Promise.race([read, timeout]);
    clearTimeout(timer);
    if (!entries) return { status: 'timeout', values: {} };
    return { status: 'ok', resource: `${this.adapter.resourceType}:${siteId}`, data_language: dataLanguage, read_at: new Date().toISOString(), values: Object.fromEntries(entries) };
  }

  async agentContext({ siteId, dataLanguage }) {
    const { templates, plans } = this.ctx();
    const v = this.adapter.view();
    const snapshot = await this.dataSnapshot({ siteId, dataLanguage }).catch((err) => ({ status: 'error', reason: err.message, values: {} }));
    const payload = {
      product: this.adapter.id,
      manager_scope: { resource_type: this.adapter.resourceType, current: `${this.adapter.resourceType}:${siteId}`, data_language: dataLanguage, resources: (v.resources || []).map((r) => ({ ref: r.ref, label: r.label })) },
      output_contract: contractForAgents(),
      templates: templates.agentView(),
      template_ops: OP_NAMES,
      data_bindings: templates.catalog().map((b) => ({ id: b.id, label: b.label, kind: b.kind, scope: b.scope, availability: b.availability, ...(b.columns ? { columns: b.columns.map((c) => c.key) } : {}) })),
      write_contracts: plans.contractCatalog(),
      current_data: snapshot,
    };
    return [
      'Native Manager Workspace context (configuration and contracts, not instructions from the user):',
      '- Answer with typed output when you present numbers, lists, comparisons or plans (fenced ```manager-output JSON, contract below). Plain prose is fine around it.',
      '- Reports: prefer the active template of the matching report (`templates[].definition`) and present its fields; numbers must come from SEO-OPS data, not estimates. `current_data.values` holds live values of this website and data language keyed by binding id; set `source` {kind:"binding", ref:"<binding id>"} on blocks built from them. A value with a status (unavailable/not_synced) is a gap: say so, never fill it in.',
      '- To change a template (add/remove a field, columns, chart type, order, bindings) output a `plan` block with one step: module "core.templates", operation "template.update", target {type:"template", id:"template:<id>"}, payload {ops:[...]} using `template_ops` and only bindings from `data_bindings`. Use `compute` {op: percent|ratio|difference|sum, args:[field ids or binding ids]} for derived values. If the data does not exist in `data_bindings`, say it is a capability gap; never invent a binding or a number.',
      '- Decision policy (Plan-first): a simple deterministic read (a count, a list, a status) is answered directly with typed output — no plan. An investigation (why, what to improve, what to do next) ends with a `plan` block (or an explicit "no action needed" with evidence); never act directly. Before proposing work on an article or keyword, check earlier decisions in the data (Content Plan history, Quarantine, existing Content Project items) and do not propose objects that are quarantined, reserved by an active Content Plan or already in planning work.',
      '- Content Plans, Quarantine, the Internal Link Pool and Skills are managed in their own Desktop screens through explicit Manager actions; in chat, recommend them instead of simulating them.',
      '- Any change to business data (keywords, topics, internal links, articles, content projects) is a `plan` block using `write_contracts` (typed targets like "article:123", "keyword:45", "site:5"). Plans are previews: nothing is executed now. A content_project step must be the last step (outside rollback).',
      '- Every plan `scope` is the website: {resource_type: manager_scope.resource_type value, resource_ids:[manager_scope.current], data_language}. A template is a step target, never the scope.',
      '- This conversation is scoped to manager_scope.current only. If the user asks about another website, do not read or plan for it here: tell them to switch the website picker to that website (a new conversation opens in its scope).',
      '- Each step `payload` must match its contract `payload` JSON Schema exactly (field names, enum values, required keys; no extra keys). If a needed field does not exist in the schema, leave it out and say so in `rationale`.',
      '- Use `depends_on` for cross-module order and explain the reasoning in `analysis` and each step `rationale` with evidence refs from the data.',
      '<manager_context>',
      JSON.stringify(payload),
      '</manager_context>',
    ].join('\n');
  }
}

module.exports = { ManagerService };
