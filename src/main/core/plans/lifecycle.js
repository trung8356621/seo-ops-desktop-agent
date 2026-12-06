'use strict';

/**
 * Plan lifecycle foundation (product-independent).
 *
 * Read -> Analyze -> Draft Plan -> Preview -> Edit -> Validate -> Approval (-> Execute only where a write
 * contract says execution is enabled). A Plan is the typed `plan` output; there is no per-module plan engine.
 *
 * - Steps use typed targets and contract operations (module + operation). Nothing is routed by natural
 *   language: an operation that no write contract declares is invalid.
 * - Approval is bound to a content hash; any edit after approval returns the plan to draft.
 * - In this milestone only Core configuration contracts (templates) execute. Every business contract of a
 *   product adapter reports `execution: 'not_enabled'`, so approving a business plan changes no data.
 */

const crypto = require('node:crypto');
const { validatePlanBody } = require('../output/typed-output');

const CORE_MODULE = 'core.templates';
const STATUSES = ['draft', 'validated', 'invalid', 'approved', 'rejected', 'executed', 'partially_executed', 'approved_not_executed'];

const contentHash = (plan) => crypto.createHash('sha256').update(JSON.stringify(plan)).digest('hex').slice(0, 20);
const newId = () => `plan_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

function topoOrder(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const state = new Map();
  const order = [];
  let cycle = null;
  const visit = (s, trail) => {
    if (cycle) return;
    if (state.get(s.id) === 'done') return;
    if (state.get(s.id) === 'visiting') { cycle = [...trail, s.id]; return; }
    state.set(s.id, 'visiting');
    for (const d of s.depends_on || []) if (byId.has(d)) visit(byId.get(d), [...trail, s.id]);
    state.set(s.id, 'done');
    order.push(s);
  };
  for (const s of steps) visit(s, []);
  return { order, cycle };
}

class PlanService {
  /**
   * @param {{adapter, templates, store, scope: () => ({resourceIds: string[]}), now?}} deps
   *   store: JsonStore-like (load/save/ids); scope(): current manager scope (typed refs)
   */
  constructor({ adapter, templates, store, scope }) {
    this.adapter = adapter;
    this.templates = templates;
    this.store = store;
    this.scope = scope;
  }

  /** Core contracts (template configuration) + the adapter's business contracts. */
  contracts() {
    const core = [
      { module: CORE_MODULE, operation: 'template.update', target_type: 'template', label: 'Update output template', rollback: 'supported', execution: 'enabled', core: true },
      { module: CORE_MODULE, operation: 'template.rollback', target_type: 'template', label: 'Roll back output template', rollback: 'supported', execution: 'enabled', core: true },
      { module: CORE_MODULE, operation: 'template.reset', target_type: 'template', label: 'Reset output template to System Default', rollback: 'supported', execution: 'enabled', core: true },
    ];
    return [...core, ...this.adapter.writeContracts()];
  }

  contract(module, operation) { return this.contracts().find((c) => c.module === module && c.operation === operation) || null; }

  /** Contract catalog for the UI and the native agent (payload schema as JSON Schema where available). */
  contractCatalog() {
    return this.contracts().map((c) => ({
      module: c.module, operation: c.operation, target_type: c.target_type, label: c.label,
      rollback: c.rollback, terminal: !!c.terminal, execution: c.execution,
      payload: c.payloadDoc || (c.core ? (c.operation === 'template.update' ? '{ops:[template ops]} or {definition}, optional note' : c.operation === 'template.rollback' ? '{to_version:int}' : '{}') : null),
    }));
  }

  list() {
    return this.store.ids().map((id) => this.store.load(id)).filter(Boolean)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map((p) => ({ id: p.id, title: p.plan.title, status: p.status, revision: p.revision, steps: p.plan.steps.length, modules: [...new Set(p.plan.steps.map((s) => s.module))], updatedAt: p.updatedAt, origin: p.origin }));
  }

  get(id) {
    const p = this.store.load(id);
    if (!p) throw Object.assign(new Error('Plan not found'), { kind: 'not_found' });
    return p;
  }

  /** Stores a drafted plan (from the agent or the manager). Never executes anything. */
  create(planBody, origin = {}) {
    const v = validatePlanBody(planBody);
    const now = new Date().toISOString();
    const id = newId();
    const plan = v.ok ? v.plan : planBody;
    const record = {
      id, status: v.ok ? 'draft' : 'invalid', revision: 1, plan, hash: contentHash(plan),
      validation: v.ok ? null : { ok: false, issues: v.issues.map((m) => ({ step: null, message: m })), warnings: [], at: now },
      approval: null, execution: null, origin: { kind: origin.kind || 'agent', conversationId: origin.conversationId || null, ...(origin.resource ? { resource: origin.resource, dataLanguage: origin.dataLanguage || null } : {}) },
      createdAt: now, updatedAt: now,
      history: [{ at: now, event: 'drafted', by: origin.kind || 'agent', revision: 1 }],
    };
    this.store.save(id, record);
    return record;
  }

  /** Manager edit: new revision, back to draft, approval cleared. */
  update(id, planBody, by = 'manager') {
    const rec = this.get(id);
    if (['executed', 'partially_executed'].includes(rec.status)) throw Object.assign(new Error('An executed plan cannot be edited; create a new plan.'), { kind: 'invalid' });
    const v = validatePlanBody(planBody);
    const now = new Date().toISOString();
    rec.plan = v.ok ? v.plan : planBody;
    rec.revision += 1;
    rec.hash = contentHash(rec.plan);
    rec.status = v.ok ? 'draft' : 'invalid';
    rec.validation = v.ok ? null : { ok: false, issues: v.issues.map((m) => ({ step: null, message: m })), warnings: [], at: now };
    rec.approval = null;
    rec.updatedAt = now;
    rec.history.push({ at: now, event: 'edited', by, revision: rec.revision });
    this.store.save(id, rec);
    return rec;
  }

  /** Validation: schema, scope, contracts, payloads, dependencies, product rules. Changes no data. */
  validate(id) {
    const rec = this.get(id);
    const now = new Date().toISOString();
    const issues = [];
    const warnings = [];
    const body = validatePlanBody(rec.plan);
    if (!body.ok) {
      for (const m of body.issues) issues.push({ step: null, message: m });
    } else {
      const plan = body.plan;
      if (plan.product !== this.adapter.id) issues.push({ step: null, message: `plan product "${plan.product}" is not handled by adapter "${this.adapter.id}"` });
      const scope = this.scope();
      const allowed = new Set(scope.resourceIds || []);
      if (plan.scope.resource_type !== this.adapter.resourceType) issues.push({ step: null, message: `scope resource_type must be "${this.adapter.resourceType}"` });
      for (const ref of plan.scope.resource_ids) if (!allowed.has(ref)) issues.push({ step: null, message: `scope resource ${ref} is outside the manager's effective scope` });
      // A plan drafted in a conversation belongs to that conversation's resource: the agent read that resource's data.
      const from = rec.origin && rec.origin.resource;
      if (from && (plan.scope.resource_ids.length !== 1 || plan.scope.resource_ids[0] !== from)) {
        issues.push({ step: null, message: `scope ${plan.scope.resource_ids.join(', ')} does not match the conversation's ${from}; switch the picker to that resource and ask there` });
      }
      const ids = new Set();
      for (const s of plan.steps) {
        if (ids.has(s.id)) issues.push({ step: s.id, message: 'duplicate step id' });
        ids.add(s.id);
      }
      for (const s of plan.steps) {
        for (const d of s.depends_on) {
          if (d === s.id) issues.push({ step: s.id, message: 'step depends on itself' });
          else if (!ids.has(d)) issues.push({ step: s.id, message: `depends on unknown step "${d}"` });
        }
        const refType = s.target.id.split(':')[0];
        if (refType !== s.target.type) issues.push({ step: s.id, message: `target id ${s.target.id} is not a ${s.target.type}` });
        const c = this.contract(s.module, s.operation);
        if (!c) { issues.push({ step: s.id, message: `no write contract for ${s.module} / ${s.operation}` }); continue; }
        if (c.target_type !== s.target.type) issues.push({ step: s.id, message: `${s.operation} targets ${c.target_type}, not ${s.target.type}` });
        if (c.core) this.validateTemplateStep(s, issues, warnings);
        else if (c.payload && typeof c.payload.safeParse === 'function') {
          const p = c.payload.safeParse(s.payload);
          if (!p.success) for (const i of p.error.issues.slice(0, 6)) issues.push({ step: s.id, message: `payload.${(i.path || []).join('.')}: ${i.message}` });
        }
      }
      const { cycle } = topoOrder(plan.steps);
      if (cycle) issues.push({ step: cycle[0], message: `dependency cycle: ${cycle.join(' -> ')}` });
      if (typeof this.adapter.validatePlan === 'function') {
        const extra = this.adapter.validatePlan(plan, { contracts: this.contracts(), scope }) || {};
        for (const i of extra.issues || []) issues.push(i);
        for (const w of extra.warnings || []) warnings.push(w);
      }
      const notEnabled = plan.steps.filter((s) => { const c = this.contract(s.module, s.operation); return c && c.execution !== 'enabled'; });
      if (notEnabled.length) warnings.push({ step: null, message: `${notEnabled.length} business step(s) use contracts whose execution is not enabled in this milestone; approval records the decision but changes no business data.` });
    }
    rec.validation = { ok: issues.length === 0, issues, warnings, at: now, hash: rec.hash };
    rec.status = issues.length === 0 ? 'validated' : 'invalid';
    rec.updatedAt = now;
    rec.history.push({ at: now, event: issues.length ? 'validation_failed' : 'validated', by: 'system', revision: rec.revision, issues: issues.length });
    this.store.save(id, rec);
    return rec;
  }

  validateTemplateStep(step, issues, warnings) {
    const templateId = step.target.id.slice('template:'.length);
    if (step.operation === 'template.update') {
      const draft = this.templates.draft(templateId, { definition: step.payload.definition || null, ops: step.payload.ops || null });
      if (!step.payload.definition && !Array.isArray(step.payload.ops)) issues.push({ step: step.id, message: 'template.update needs payload.ops or payload.definition' });
      for (const m of draft.issues) issues.push({ step: step.id, message: m });
      for (const m of draft.warnings) warnings.push({ step: step.id, message: m });
    } else if (step.operation === 'template.rollback') {
      const v = Number(step.payload.to_version);
      if (!Number.isInteger(v) || v < 0) issues.push({ step: step.id, message: 'template.rollback needs payload.to_version (integer >= 0)' });
      else { try { this.templates.definitionAt(templateId, v); } catch (err) { issues.push({ step: step.id, message: err.message }); } }
    } else if (step.operation === 'template.reset') {
      try { this.templates.resolve(templateId); } catch (err) { issues.push({ step: step.id, message: err.message }); }
    }
  }

  /** Template preview data for a plan's template steps (draft definition + diff). */
  templatePreview(id) {
    const rec = this.get(id);
    return rec.plan.steps.filter((s) => s.module === CORE_MODULE && s.operation === 'template.update').map((s) => {
      const templateId = s.target.id.slice('template:'.length);
      const draft = this.templates.draft(templateId, { definition: s.payload.definition || null, ops: s.payload.ops || null });
      return { step: s.id, templateId, draft };
    });
  }

  approve(id, hash, by = 'manager') {
    const rec = this.get(id);
    if (rec.status !== 'validated') throw Object.assign(new Error('Only a validated plan can be approved. Validate it first.'), { kind: 'invalid' });
    if (!hash || hash !== rec.hash || !rec.validation || rec.validation.hash !== rec.hash) throw Object.assign(new Error('The plan changed after it was shown; review and approve the current revision.'), { kind: 'conflict' });
    const now = new Date().toISOString();
    rec.status = 'approved';
    rec.approval = { at: now, by, hash: rec.hash, revision: rec.revision };
    rec.updatedAt = now;
    rec.history.push({ at: now, event: 'approved', by, revision: rec.revision });
    this.store.save(id, rec);
    return rec;
  }

  reject(id, reason = '', by = 'manager') {
    const rec = this.get(id);
    const now = new Date().toISOString();
    rec.status = 'rejected';
    rec.updatedAt = now;
    rec.history.push({ at: now, event: 'rejected', by, revision: rec.revision, reason: String(reason).slice(0, 500) });
    this.store.save(id, rec);
    return rec;
  }

  /**
   * Executes the steps whose contract enables execution (Core template configuration only in this milestone),
   * in dependency order. Business steps are recorded as `not_enabled`; no business data is changed.
   */
  execute(id, by = 'manager') {
    const rec = this.get(id);
    if (rec.status !== 'approved' || !rec.approval || rec.approval.hash !== rec.hash) throw Object.assign(new Error('Plan must be approved (current revision) before execution.'), { kind: 'invalid' });
    const now = new Date().toISOString();
    const { order } = topoOrder(rec.plan.steps);
    const results = [];
    const failed = new Set(); // steps that failed (or depend on one)
    const notRun = new Set(); // steps not executed because their contract is not enabled (or depend on one)
    for (const s of order) {
      const c = this.contract(s.module, s.operation);
      const deps = s.depends_on || [];
      if (deps.some((d) => failed.has(d))) { results.push({ step: s.id, status: 'skipped_dependency_failed' }); failed.add(s.id); continue; }
      if (deps.some((d) => notRun.has(d))) { results.push({ step: s.id, status: 'skipped_dependency_not_executed', note: 'A step it depends on was not executed. No data changed.' }); notRun.add(s.id); continue; }
      if (!c || c.execution !== 'enabled') { results.push({ step: s.id, status: 'not_enabled', note: 'Write Runtime is not enabled for this business contract (read-only milestone). No data changed.' }); notRun.add(s.id); continue; }
      try {
        const templateId = s.target.id.slice('template:'.length);
        let out;
        if (s.operation === 'template.update') {
          const draft = this.templates.draft(templateId, { definition: s.payload.definition || null, ops: s.payload.ops || null });
          out = this.templates.applyDraft(templateId, draft, { author: by, note: s.payload.note || s.title, origin: 'plan', planId: rec.id });
        } else if (s.operation === 'template.rollback') {
          out = this.templates.rollback(templateId, Number(s.payload.to_version), { author: by, note: s.payload.note });
        } else {
          out = this.templates.reset(templateId);
        }
        results.push({ step: s.id, status: 'applied', result: out, rollback: { supported: true, how: 'template history: roll back to the previous version' } });
      } catch (err) {
        results.push({ step: s.id, status: 'failed', error: err.message });
        failed.add(s.id);
      }
    }
    const applied = results.filter((r) => r.status === 'applied').length;
    rec.execution = { at: now, by, results, businessMutations: 0 };
    rec.status = applied === 0 ? 'approved_not_executed' : (applied === results.length ? 'executed' : 'partially_executed');
    rec.updatedAt = now;
    rec.history.push({ at: now, event: 'executed', by, revision: rec.revision, applied, total: results.length });
    this.store.save(id, rec);
    return rec;
  }
}

module.exports = { PlanService, CORE_MODULE, STATUSES, contentHash, topoOrder };
