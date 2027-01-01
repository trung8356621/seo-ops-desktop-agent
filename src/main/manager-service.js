'use strict';

const path = require('node:path');
const { JsonStore } = require('./core/store/json-store');
const { TemplateRegistry } = require('./core/templates/registry');
const { PlanService, CORE_MODULE } = require('./core/plans/lifecycle');
const { OP_NAMES } = require('./core/templates/ops');
const { validateResponse, contractForAgents } = require('./core/output/typed-output');
const { SkillRegistry } = require('./core/skills/skill-registry');
const { PlanV2Service } = require('./core/plans/plan-v2');
const OV2 = require('./core/output/output-v2');
const WC = require('./core/plans/work-center');
const { ContentExecution } = require('./adapters/seo-ops/content-execution');
const { ImageExecution } = require('./adapters/seo-ops/image-execution');
const { ArticleAudit } = require('./adapters/seo-ops/article-audit');
const REF = require('./core/plans/references');

/** Ledger key of a conversation (server-side retrieval ledger, D-85). */
const ledgerKeyOf = (conversationId) => `conv-${String(conversationId).replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 100)}`;
const REF_RE = /\b(keyword|topic|article):([1-9]\d*)\b/g;
const refsIn = (text) => [...new Set([...String(text || '').matchAll(REF_RE)].map((m) => `${m[1]}:${m[2]}`))];

/**
 * Manager Workspace service (Electron-free). Wires the product adapter into the shared Core: dashboards and
 * reports (templates rendered from bindings), the editable template registry, Plans, and the native agent's
 * manager context. Stores are per product + SEO-OPS profile, so connections never share templates or plans.
 */
class ManagerService {
  constructor({ adapter, rootDir, profileId, storeFactory = null }) {
    this.adapter = adapter;
    this.rootDir = rootDir;
    // V0.5 WP1: (product, profile, kind) => JsonStore-compatible store (SQLite in the app; JSON files in tests).
    this.storeFactory = storeFactory || ((product, profile, kind) => new JsonStore(path.join(rootDir, product, profile, kind)));
    this.profileId = profileId; // () => current profile id or null
    this.cache = new Map();
    this.commandDock = false; // true when the command bar is on: the chat then sends cluster questions there
    this.taskRunner = null; // set by the session layer: (req) => Promise<{ text, conversationId }>
    // Product workflows come from the adapter (Core stays product-neutral).
    this.planning = typeof adapter.createPlanning === 'function' ? adapter.createPlanning({ skills: () => this.ctx().skills, runTask: (req) => this.runTask(req) }) : null;
    this.planningV2 = typeof adapter.createPlanningV2 === 'function' ? adapter.createPlanningV2({ runTask: (req) => this.runTask(req) }) : null;
    // V0.6: Keyword Foundation / Master Strategy (product workflow; checkpoint store is per profile).
    this.foundation = this.planning && typeof adapter.createFoundation === 'function'
      ? adapter.createFoundation({
        call: (...a) => this.planning.call(...a),
        runTask: (req) => this.runTask(req),
        store: () => this.ctx().foundationStore,
        emit: (ev) => this.emit && this.emit(ev),
        getConversation: (req) => (typeof this.conversationReader === 'function' ? this.conversationReader(req) : null),
        listConversations: (req) => (typeof this.conversationLister === 'function' ? this.conversationLister(req) : []),
        providerPrefs: (providerId) => (typeof this.providerPrefs === 'function' ? this.providerPrefs(providerId) : null),
        validateProviderSelection: (providerId) => (typeof this.providerValidator === 'function' ? this.providerValidator(providerId) : null),
        providerQuotaBlock: (providerId, model) => (typeof this.providerQuotaCheck === 'function' ? this.providerQuotaCheck(providerId, model) : null),
        dataDir: () => {
          const profile = this.profileId();
          return profile ? path.join(this.rootDir, this.adapter.id, profile, 'foundation-data') : null;
        },
        workspaceDir: (siteId, dataLanguage, provider, scope = null) => (
          typeof this.workspaceDirForTask === 'function'
            ? this.workspaceDirForTask(siteId, dataLanguage, provider, scope)
            : null
        ),
        providerCapabilities: (providerId) => (
          typeof this.providerCapabilities === 'function' ? this.providerCapabilities(providerId) : null
        ),
      })
      : null;
    this.workspaceDirForTask = null;
    this.providerCapabilities = null;
    this.providerPrefs = null;
    this.industry = this.planning && typeof adapter.createIndustry === 'function'
      ? adapter.createIndustry({
        call: (...a) => this.planning.call(...a),
        runTask: (req) => this.runTask(req),
        emit: (ev) => this.emit && this.emit(ev),
        store: () => this.ctx().industryStore,
        getConversation: (req) => (typeof this.conversationReader === 'function' ? this.conversationReader(req) : null),
        listConversations: (req) => (typeof this.conversationLister === 'function' ? this.conversationLister(req) : []),
      })
      : null;
    this.conversationReader = null;
    this.conversationLister = null;
    this.foundationCtxCache = new Map();
  }

  setEmitter(fn) {
    this.emit = typeof fn === 'function' ? fn : () => {};
    if (this.foundation) this.foundation.setEmitter(fn);
    if (this.industry && typeof this.industry.setEmitter === 'function') this.industry.setEmitter(fn);
  }

  /**
   * V0.6 WP4: growth context of one website for the Agent — gate state, compact active Master Strategy (and the
   * selected Direction) and growth-scope counts. Cached briefly; never throws (an older backend has none).
   * @returns {Promise<{ locked: boolean, strategy: object|null, scope: object|null, available: boolean }>}
   */
  async foundationContext({ siteId, dataLanguage = null, directionId = null, fresh = false }) {
    if (!this.foundation || !siteId) return { locked: false, strategy: null, scope: null, available: false };
    const key = `${siteId}:${dataLanguage || ''}:${directionId || ''}`;
    const hit = this.foundationCtxCache.get(key);
    if (!fresh && hit && Date.now() - hit.at < 30000) return hit.value;
    let value;
    try {
      const [locked, ctx] = await Promise.all([this.foundation.locked(siteId), this.foundation.agentContext(siteId, directionId, dataLanguage)]);
      value = { locked, strategy: ctx.strategy || null, scope: ctx.scope || null, available: true };
    } catch (err) {
      if (err.kind === 'capability_required' || err.status === 404) value = { locked: false, strategy: null, scope: null, available: false };
      else throw err;
    }
    this.foundationCtxCache.set(key, { at: Date.now(), value });
    return value;
  }

  forgetFoundation(siteId = null) {
    for (const k of [...this.foundationCtxCache.keys()]) if (siteId === null || k.startsWith(`${siteId}:`)) this.foundationCtxCache.delete(k);
    if (this.foundation && siteId) this.foundation.forget(siteId);
  }

  /** WP4: Plans remember the strategy revision + Direction they were generated under. */
  planV2Annotate(ids, strategy) {
    if (!strategy || !strategy.version) return;
    const { plansV2 } = this.ctx();
    for (const id of ids || []) {
      const rec = plansV2.store.load(id);
      if (!rec || rec.strategy) continue;
      rec.strategy = { version: strategy.version, directionId: strategy.directionId || null, directionName: strategy.directionName || null, at: new Date().toISOString() };
      plansV2.store.save(id, rec);
    }
  }

  setTaskRunner(fn) { this.taskRunner = fn; }
  setProviderPrefs(fn) {
    this.providerPrefs = typeof fn === 'function' ? fn : null;
    if (this.foundation && typeof this.foundation.setProviderPrefs === 'function') {
      this.foundation.setProviderPrefs((providerId) => (this.providerPrefs ? this.providerPrefs(providerId) : null));
    }
  }

  setProviderValidator(fn) { this.providerValidator = typeof fn === 'function' ? fn : null; }
  setProviderQuotaCheck(fn) { this.providerQuotaCheck = typeof fn === 'function' ? fn : null; }

  setConversationReader(fn) { this.conversationReader = typeof fn === 'function' ? fn : null; }

  setConversationLister(fn) { this.conversationLister = typeof fn === 'function' ? fn : null; }

  // ---- V0.5 WP9: Native Agent content execution into Content Project (no WordPress publish) ----
  contentExec() {
    const c = this.ctx().contentExec;
    if (!c) throw Object.assign(new Error('Sản phẩm này chưa có workflow viết nội dung.'), { kind: 'capability_required' });
    return c;
  }
  contentQueue(req) { return this.contentExec().queue(req); }
  contentStart(req) { return this.contentExec().start(req); }
  contentStatus() { return this.contentExec().status(); }
  contentCancel() { return this.contentExec().cancel(); }
  contentResume(req) { return this.contentExec().resume(req); }

  // ---- Product images made by the Native Agent (own queue; no WordPress publish, no paid API) ----
  setImageGenerator(g) { this.imageGenerator = g; }
  imageExec() { this.contentExec(); return this.ctx().imageExec; }
  imagesAdd(req) { return this.imageExec().add(req); }
  imagesStatus() { return this.imageExec().status(); }
  imagesStop() { return this.imageExec().stop(); }
  imagesResume() { return this.imageExec().resume(); }
  imagesUsage() { return this.imageExec().usage(); }
  // Images of an article: what is planned and placed, the Manager's own pictures and decisions.
  articleImages({ siteId, taskId }) { return this.planning.call('generation', 'article-images', 'GET', { site_id: siteId, task_id: taskId }); }
  articleImagePreview({ siteId, taskId, slot }) { return this.planning.call('generation', 'article-image-preview', 'GET', { site_id: siteId, task_id: taskId, slot }); }
  articleImageDecide({ siteId, taskId, slot, decision, comment }) { return this.planning.call('generation', 'article-image-decide', 'POST', { site_id: siteId, task_id: taskId, slot, decision, ...(comment ? { comment } : {}) }); }
  articleImageManual(req) { return this.imageExec().manual(req); }

  // ---- Checks of a written article: mode 1 corrects what SEO-OPS names, mode 2 proposes when the Manager asks ----
  articleAudit() { this.contentExec(); return this.ctx().audit; }
  auditRead(req) { return this.articleAudit().read(req).then((r) => ({ ...r, sections: r.sections.map(({ html, ...s }) => s) })); }
  auditStart(req) { return this.articleAudit().start(req); }
  auditStatus(req) { return this.articleAudit().status(req); }
  auditAccept(req) { return this.articleAudit().accept(req); }
  /** The application closes: no image process stays behind. */
  shutdown() { for (const c of this.cache.values()) if (c.imageExec) c.imageExec.stop(); }

  /** Drops cached per-profile services (after local profile adoption). */
  resetCache() { this.cache.clear(); }

  runTask(req) {
    if (!this.taskRunner) throw Object.assign(new Error('Agent task runner chưa sẵn sàng.'), { kind: 'unavailable' });
    return this.taskRunner(req);
  }

  ctx() {
    const profile = this.profileId();
    if (!profile) throw Object.assign(new Error('Chưa kết nối sản phẩm.'), { kind: 'offline' });
    const key = `${this.adapter.id}:${profile}`;
    if (!this.cache.has(key)) {
      const store = (kind) => this.storeFactory(this.adapter.id, profile, kind);
      const templates = new TemplateRegistry({ adapter: this.adapter, store: store('templates') });
      const plans = new PlanService({ adapter: this.adapter, templates, store: store('plans'), scope: () => this.scope() });
      const skills = this.adapter.skillProfile ? new SkillRegistry({ store: store('skills'), profile: this.adapter.skillProfile }) : null;
      // V0.4 Plan V2 records live in their own store; legacy plan.v1 records stay readable and untouched.
      const plansV2 = new PlanV2Service({ store: store('plans-v2'), adapter: this.adapter });
      // V0.5 WP9: native content execution (one job per profile; last job kept locally so it survives navigation).
      const imageExec = this.planning && this.imageGenerator ? new ImageExecution({ call: (...a) => this.planning.call(...a), generator: this.imageGenerator, runTask: (req) => this.runTask(req), store: store('image-exec') }) : null;
      const audit = this.planning ? new ArticleAudit({ call: (...a) => this.planning.call(...a), runTask: (req) => this.runTask(req), store: store('article-audit') }) : null;
      const contentExec = this.planning ? new ContentExecution({ audit, images: imageExec && ((item) => imageExec.add({ items: [item], start: false })), call: (...a) => this.planning.call(...a), runTask: (req) => this.runTask(req), store: store('content-exec') }) : null;
      const foundationStore = store('foundation');
      const industryStore = store('industry');
      this.cache.set(key, { templates, plans, skills, plansV2, contentExec, imageExec, audit, foundationStore, industryStore });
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

  // ---- V0.4 Plan V2 ---------------------------------------------------------------------------------------
  planV2Supported() { return typeof this.adapter.planV2Context === 'function'; }

  /** Bindings + semantic catalog + this conversation's retrieval ledger, from the backend. */
  async planV2Context({ siteId, dataLanguage, conversationId }) {
    if (!this.planV2Supported()) return null;
    return this.adapter.planV2Context({ siteId, dataLanguage, ledgerKey: conversationId ? ledgerKeyOf(conversationId) : null });
  }

  /**
   * Validation context of a finished turn: system bindings (+ request.records for refs the user named), the
   * server ledger of what the Agent actually read, plus refs delivered by Prepared Context and the user prompt.
   */
  async planV2ValidationContext({ siteId, dataLanguage, conversationId, prompt = '', prepared = null }) {
    const c = await this.planV2Context({ siteId, dataLanguage, conversationId });
    const ledger = { keyword: new Set(), topic: new Set(), article: new Set() };
    const next = {};
    const sources = {};
    for (const [type, b] of Object.entries((c && c.ledger && c.ledger.types) || {})) {
      if (!ledger[type]) continue;
      (b.refs || []).forEach((r) => ledger[type].add(r));
      if (b.next) next[type] = b.next;
      sources[type] = b.sources || {};
    }
    const add = (refs, src) => refs.forEach((r) => { const t = r.split(':')[0]; if (ledger[t] && !ledger[t].has(r)) { ledger[t].add(r); sources[t] = { ...(sources[t] || {}), [src]: ((sources[t] || {})[src] || 0) + 1 }; } });
    add(refsIn(prepared ? JSON.stringify(prepared) : ''), 'prepared_context');
    const explicit = refsIn(prompt);
    add(explicit, 'explicit_request');
    const bindings = { ...((c && c.bindings) || {}) };
    if (explicit.length) bindings['request.records'] = { label: 'Bản ghi được yêu cầu trong câu hỏi', item_type: null, total: explicit.length, refs: explicit, source: 'prompt' };
    return { site: `site:${siteId}`, dataLanguage, bindings, ledger, next, sources, semantic: (c && c.semantic) || null, ledgerReads: c && c.ledger ? c.ledger.reads : 0 };
  }

  /** A validated v2 decision becomes a Plan V2 record (draft); a continuation merges into its plan. */
  createPlanV2(env, { ctx, conversationId, provider, attempts, warnings, continuePlanId = null }) {
    const { plansV2 } = this.ctx();
    if (continuePlanId) {
      const merged = plansV2.mergeBatch(continuePlanId, env, { ctx });
      if (merged.ok) return { record: merged.plan, merged: true, issues: merged.issues };
      return { record: null, merged: false, issues: merged.issues };
    }
    const skill = this.assessmentSkill();
    const origin = { kind: 'agent', conversationId, provider, ...(skill ? { skill: { id: skill.skill, version: skill.version, hash: skill.hash } } : {}) };
    // V0.5 WP4: one investigation → one Plan per Module Type (Group → Items kept inside each Plan).
    const resources = [...new Set(env.plan.groups.flatMap((g) => g.items.map((i) => i.ref)))];
    const { records, investigation } = plansV2.createModular(env, { ctx, origin, attempts, warnings, resources });
    return { record: records[0], records, investigation, merged: false, issues: [] };
  }

  plansV2() { return this.ctx().plansV2.list(); }

  async planV2(id, { refresh = false } = {}) {
    const { plansV2 } = this.ctx();
    const rec = plansV2.get(id);
    if (refresh || !rec.hydration) {
      try { await plansV2.hydrate(id); } catch (err) { return { ...plansV2.view(id), hydrationError: err.message }; }
    }
    if (rec.remediation && (refresh || !rec.trackedAt)) await this.planV2RefreshTracking(id).catch(() => null);
    return plansV2.view(id);
  }

  // ---- V0.5 WP10: Plan dialogue (§ reference tags, scoped reassessment, knowledge feedback) ----

  /** Plan summary for the Agent: business fields only, items capped; one group in full when tagged. */
  planReference(rec, groupId = null) {
    const { plansV2 } = this.ctx();
    const view = plansV2.view(rec.id);
    const names = view.names || {};
    const groups = view.view.groups.filter((g) => !groupId || g.id === groupId).map((g) => {
      const st = rec.groups[g.id] || {};
      const cap = groupId ? 200 : 30;
      return {
        id: g.id, key: g.key || null, title: g.title, action: g.action, problem: g.problem, direction: g.direction, status: st.status || 'pending',
        selected: (st.selected || []).length, items_total: g.items.length,
        items: g.items.slice(0, cap).map((it) => ({ ref: it.ref, name: names[it.ref] || null, relevance: it.relevance || null, priority: it.priority || null, proposed: it.proposed || null, reason: it.reason,
          original: groupId ? it.original || null : undefined, impact: it.dependencies && it.dependencies.counts ? { status: it.dependencies.status, counts: it.dependencies.counts, unknown: it.dependencies.unknown } : undefined })),
      };
    });
    return { number: view.number, id: rec.id, title: rec.plan.title, objective: rec.plan.objective, module: rec.module || 'legacy', processing: rec.processing || null, status: rec.status,
      revision: rec.revision, groups, dependencies: view.dependencies, remediation: rec.remediation || null, origin_conversation: rec.origin && rec.origin.conversationId ? 'available' : null };
  }

  /**
   * Resolves `$` (and legacy §) tags of a dialogue message into authorized context (selected website only). Plans of another
   * website are refused; SEO-OPS records are read through the site-scoped backend hydration.
   */
  async referenceContext({ siteId, dataLanguage, text }) {
    const tags = REF.parseTags(text);
    if (!tags.length) return null;
    const { plansV2, contentExec } = this.ctx();
    const site = `site:${siteId}`;
    const payload = { website: site, data_language: dataLanguage, plans: [], records: [], content_items: [], refused: [] };
    const plansHit = [];
    for (const t of tags.filter((x) => x.kind === 'Plan')) {
      const rec = plansV2.findByNumber(t.token);
      if (!rec) { payload.refused.push({ tag: t.raw, reason: 'not_found' }); continue; }
      if (rec.ctx.site !== site) { payload.refused.push({ tag: t.raw, reason: 'other_website' }); continue; }
      if (t.group && !rec.groups[t.group]) { payload.refused.push({ tag: t.raw, reason: 'group_not_found' }); continue; }
      payload.plans.push(this.planReference(rec, t.group));
      plansHit.push(rec.id);
    }
    const refs = tags.map(REF.entityRef).filter(Boolean);
    if (refs.length && typeof this.adapter.planV2Hydrate === 'function') {
      try {
        const h = await this.adapter.planV2Hydrate({ siteId: site, dataLanguage, refs });
        for (const r of refs) {
          const rec = (h.records || {})[r];
          if (rec && rec.original) payload.records.push({ ref: r, original: rec.original, impact: rec.dependencies && rec.dependencies.counts ? { status: rec.dependencies.status, counts: rec.dependencies.counts, unknown: rec.dependencies.unknown } : (rec.impact || null) });
          else payload.refused.push({ tag: r, reason: 'not_in_website' });
        }
      } catch (err) { payload.refused.push({ tag: refs.join(','), reason: `unavailable: ${err.message}` }); }
    }
    const taskIds = tags.filter((t) => t.kind === 'Task' && /^[1-9]\d*$/.test(t.token)).map((t) => Number(t.token));
    if (taskIds.length && contentExec) {
      try { payload.content_items = ((await contentExec.queue({ siteId, taskIds })).items || []).map((i) => ({ task_id: i.task_id, title: i.title, keyword: i.keyword, type: i.type, state: i.state, project: i.project, seo_score: i.seo_score })); } catch (err) { payload.refused.push({ tag: 'Task', reason: `unavailable: ${err.message}` }); }
    }
    const reassess = REF.isReassess(text) && plansHit.length === 1;
    return { tags: tags.map((t) => t.raw), reassessPlanId: reassess ? plansHit[0] : null, payload, text: REF.contextBlock(payload, { reassess }) };
  }

  /**
   * Autocomplete for `$` tags (V0.6 WP9; legacy § still resolves): Plans of the selected website and records named
   * in their hydration. `kind` (typed "$Article…") restricts the list to that kind (B-107); within a kind, exact
   * number and name-prefix matches rank first.
   */
  async referenceSuggest({ siteId, query = '', kind = null, dataLanguage = 'all' }) {
    const local = this.referenceSuggestLocal({ siteId, query, kind });
    // V0.6 B-125: Keyword / Article / Topic also come from the website's real data (seo.data_read, growth scope),
    // not only from records hydrated into a local Plan. Plans stay local. A failed read keeps the local list.
    const q = String(query || '').trim();
    const want = REF.KINDS.includes(kind) ? kind : null;
    const kinds = want ? (['Keyword', 'Article', 'Topic'].includes(want) ? [want] : []) : (q.length >= 2 && !/^\d+$/.test(q) ? ['Keyword', 'Article', 'Topic'] : []);
    if (!kinds.length || typeof this.adapter.searchRefs !== 'function' || !siteId) return local;
    const P = REF.PREFIX;
    const per = want ? 15 : 5;
    const lists = await Promise.all(kinds.map((k) => this.adapter.searchRefs(siteId, dataLanguage || 'all', k, q, per)
      .then((rows) => rows.map((r) => ({ tag: `${P}${k}:${String(r.ref).split(':')[1]}`, label: r.name, kind: k.toLowerCase(), source: 'website' })))
      .catch(() => [])));
    const remote = lists.flat();
    const seen = new Set(remote.map((x) => x.tag));
    const merged = want ? [...local.filter((x) => x.kind === 'plan'), ...remote, ...local.filter((x) => x.kind !== 'plan' && !seen.has(x.tag))]
      : [...remote, ...local.filter((x) => !seen.has(x.tag))];
    return merged.slice(0, 25);
  }

  referenceSuggestLocal({ siteId, query = '', kind = null }) {
    const { plansV2 } = this.ctx();
    const q = String(query || '').toLowerCase();
    const site = `site:${siteId}`;
    const want = REF.KINDS.includes(kind) ? kind : null;
    const P = REF.PREFIX;
    const score = (num, name) => (q && String(num) === q ? 0 : q && String(name).toLowerCase().startsWith(q) ? 1 : q && String(num).startsWith(q) ? 2 : 3);
    const plans = [];
    if (!want || want === 'Plan') {
      for (const p of plansV2.list()) {
        if (p.site !== site) continue;
        if (!q || p.number.includes(q) || String(p.title).toLowerCase().includes(q)) plans.push({ tag: `${P}Plan:${p.number}`, label: p.title, kind: 'plan', s: score(p.number, p.title) });
      }
    }
    const records = [];
    if (want !== 'Plan' && want !== 'Task') {
      const seen = new Set();
      for (const id of plansV2.store.ids()) {
        const rec = plansV2.store.load(id);
        if (!rec || rec.ctx.site !== site || !rec.hydration) continue;
        for (const [ref, r] of Object.entries(rec.hydration.records || {})) {
          if (seen.has(ref) || !r || !r.original) continue;
          const name = r.original.title || r.original.phrase || r.original.name;
          const [type, num] = ref.split(':');
          const k = { article: 'Article', keyword: 'Keyword', topic: 'Topic' }[type];
          if (!k || !name || (want && k !== want)) continue;
          if (q && !String(name).toLowerCase().includes(q) && !num.startsWith(q)) continue;
          seen.add(ref);
          records.push({ tag: `${P}${k}:${num}`, label: name, kind: type, s: score(num, name) });
          if (records.length >= 200) break;
        }
      }
    }
    const strip = ({ s, ...x }) => x;
    plans.sort((a, b) => a.s - b.s);
    records.sort((a, b) => a.s - b.s);
    // No kind typed: records first when the query looks like a name, Plans first otherwise (short numbers).
    const ordered = want ? [...plans, ...records] : /^\d*$/.test(q) ? [...plans.slice(0, 12), ...records] : [...records, ...plans.slice(0, 12)];
    return ordered.slice(0, 25).map(strip);
  }

  /** Scoped reassessment of one Plan from its dialogue (same identity; approved/executed work untouched). */
  planNumber(id) { return this.ctx().plansV2.numbers().get(id) || id; }

  planV2View(id) { return this.ctx().plansV2.view(id); }

  planV2Reassess(planId, envelope, { conversationId }) {
    const r = this.ctx().plansV2.revise(planId, envelope, { conversationId });
    return { ...r, view: this.ctx().plansV2.view(planId) };
  }

  /**
   * Knowledge feedback from the Plan dialogue → a DRAFT revision of the Plan's Skill with a website-specific note.
   * Goes through the existing Skill approval (diff, evaluate, approve); never active or global automatically.
   */
  planKnowledgeFeedback(planId, text) {
    const { plansV2, skills } = this.ctx();
    if (!skills) throw Object.assign(new Error('Sản phẩm này chưa có Skill.'), { kind: 'capability_required' });
    const rec = plansV2.get(planId);
    const note = String(text || '').trim();
    if (note.length < 5) throw Object.assign(new Error('Nội dung kiến thức quá ngắn.'), { kind: 'invalid' });
    const skillId = (rec.origin && rec.origin.skill && rec.origin.skill.id) || 'seo-strategy-assessment';
    const cur = skills.get(skillId);
    const base = cur.revisions.find((x) => x.version === cur.active_version) || cur.revisions[cur.revisions.length - 1];
    const number = plansV2.numbers().get(planId);
    const knowledge = `${String(base.content.knowledge || '').trim()}

## Riêng website ${rec.ctx.site} (${rec.ctx.dataLanguage}) — từ Plan ${number}
- ${note.slice(0, 2000)}`.trim();
    return skills.revise(skillId, { content: { knowledge }, note: `Kiến thức riêng website ${rec.ctx.site} từ hội thoại Plan ${number} (chờ Manager duyệt)`, plan_ref: planId });
  }

  /** V0.5 WP8: remediation Plan for the articles affected by a keyword/topic change (linked to the parent Plan). */
  planV2CreateRemediation(parentId, payload) {
    const rec = this.ctx().plansV2.createRemediation(parentId, payload);
    return this.ctx().plansV2.view(rec.id);
  }

  /** V0.5 WP8: re-reads the Content Project states of the remediated articles (complete only when synced). */
  async planV2RefreshTracking(id) {
    const { plansV2, contentExec } = this.ctx();
    const rec = plansV2.get(id);
    if (!rec.remediation || !contentExec) return plansV2.view(id);
    const q = await contentExec.queue({ siteId: Number(String(rec.ctx.site).split(':')[1]) });
    plansV2.refreshTracking(id, q.items || []);
    const fresh = plansV2.get(id);
    fresh.trackedAt = new Date().toISOString();
    plansV2.store.save(id, fresh);
    return plansV2.view(id);
  }

  planV2Select(id, groupId, refs) { this.ctx().plansV2.setSelection(id, groupId, refs); return this.ctx().plansV2.view(id); }

  async planV2Approve(id, groupId, { refs, hash } = {}) {
    const { plansV2 } = this.ctx();
    await plansV2.hydrate(id).catch(() => null); // impact revalidated right before execution
    const r = await plansV2.approveGroup(id, groupId, { refs, hash });
    // Agent-first (owner correction item 9): approving a Content-Plan group IS the Manager's decision — the
    // approved records go straight into the existing Content Plan workflow (Step 2 Ideas), with no second
    // "create Content Plan" click and no candidate re-selection. The handoff is one-shot (status handed_off).
    const st = plansV2.get(id).groups[groupId];
    if (st && st.status === 'approved' && st.result && st.result.handoff && typeof this.adapter.planV2ContentPlan === 'function') {
      try {
        const h = await plansV2.handoffContentPlan(id, groupId);
        return { ...plansV2.view(id), lastGroup: r.group, contentPlan: h.contentPlan, rejected: h.rejected };
      } catch (err) {
        return { ...plansV2.view(id), lastGroup: r.group, handoffError: err.message };
      }
    }
    return { ...plansV2.view(id), lastGroup: r.group };
  }

  /** V0.5 WP5: Execute an approved Audit Required group (impact revalidated right before execution). */
  async planV2Execute(id, groupId) {
    const { plansV2 } = this.ctx();
    await plansV2.hydrate(id).catch(() => null);
    const r = await plansV2.executeGroup(id, groupId);
    return { ...plansV2.view(id), lastGroup: r.group };
  }

  /**
   * V0.5 WP5 Direct Execution: the Manager's Execute click is the authorization for a supported operation.
   * Quick Fix: selection recorded and the controlled batch started in the same action (cost guards unchanged:
   * FreeOnly generation, one item per job). Other direct routes apply immediately (backend revalidates).
   */
  async planV2ExecuteDirect(id, groupId, refs) {
    const { plansV2 } = this.ctx();
    const rec = plansV2.get(id);
    const g = rec.plan.groups.find((x) => x.id === groupId);
    if (!g) throw Object.assign(new Error('Group not found'), { kind: 'not_found' });
    if (WC.processingOf(g.action) !== 'direct') throw Object.assign(new Error('Nhóm này cần duyệt theo luồng Audit trước khi thực thi.'), { kind: 'invalid' });
    await plansV2.hydrate(id).catch(() => null);
    const r = await plansV2.approveGroup(id, groupId, { refs, hash: null, execute: true });
    if (r.group.status === 'approved' && r.group.result && r.group.result.route === 'quick_fix') {
      const q = await plansV2.startQuickFix(id, groupId);
      return { ...plansV2.view(id), lastGroup: plansV2.get(id).groups[groupId], quickFixRun: q.run };
    }
    return { ...plansV2.view(id), lastGroup: r.group };
  }

  /** V0.5 WP7: full dependency list of one record of a Plan (scope taken from the Plan, never from the renderer). */
  async planV2Dependencies(id, ref) {
    const rec = this.ctx().plansV2.get(id);
    if (!/^(keyword|topic|article):[1-9]\d*$/.test(ref)) throw Object.assign(new Error('invalid ref'), { kind: 'invalid' });
    const siteId = Number(String(rec.ctx.site).split(':')[1]);
    const r = await this.adapter.planV2Dependencies({ siteId, dataLanguage: rec.ctx.dataLanguage, refs: [ref] });
    return (r.records || {})[ref] || null;
  }

  planV2AddDependency(id, dep) { this.ctx().plansV2.addDependency(id, dep); return this.ctx().plansV2.view(id); }

  planV2Reject(id, groupId, reason) { this.ctx().plansV2.rejectGroup(id, groupId, reason); return this.ctx().plansV2.view(id); }

  async planV2Handoff(id, groupId) {
    const { plansV2 } = this.ctx();
    const r = await plansV2.handoffContentPlan(id, groupId);
    return { ...plansV2.view(id), contentPlan: r.contentPlan, rejected: r.rejected };
  }

  async planV2StartQuickFix(id, groupId) {
    const { plansV2 } = this.ctx();
    const r = await plansV2.startQuickFix(id, groupId);
    return { ...plansV2.view(id), quickFixRun: r.run };
  }

  planV2QuickFixStatus(runRef) { return this.adapter.planV2QuickFixStatus({ runRef }); }
  topicGroupStatus(scope) { return this.adapter.topicGroupStatus(scope); }
  topicGroupPrepare(scope, refresh = false) { return this.adapter.topicGroupPrepare({ ...scope, refresh }); }
  planV2QuickFixRetry(runRef) { return this.adapter.planV2QuickFixRetry({ runRef }); }
  planV2QuickFixCancel(runRef) { return this.adapter.planV2QuickFixCancel({ runRef }); }

  /** Business-decision contract for the provider (Plan V2) with this turn's bindings and semantic catalog. */
  planV2Contract(c) {
    const bindings = (c && c.bindings) || {};
    const sem = c && c.semantic;
    const ledgerTypes = (c && c.ledger && c.ledger.types) || {};
    const read = Object.entries(ledgerTypes).map(([t, b]) => `${t} ${b.count}${b.next ? ` (next: ${JSON.stringify(b.next)})` : ''}`).join(', ');
    return [
      'BUSINESS DECISIONS (judgement, prioritisation, recommendations, investigations about keywords, topics or articles) use Plan V2, not the legacy plan block:',
      OV2.providerContract(bindings),
      sem ? `SEMANTIC STRUCTURE (existing Keyword Groups and Topics of this website — reference them as keyword_group:<id> / topic:<id> in keyword.assign_group / keyword.assign_topic; groups ${sem.groups_total}, topics ${sem.topics_total}, largest ${sem.limit} listed):\n${JSON.stringify({ groups: sem.groups.map((g) => [g.ref, g.name, g.size]), topics: sem.topics.map((t) => [t.ref, t.name, t.size]) })}` : '',
      read ? `ALREADY READ IN THIS CONVERSATION (system ledger): ${read}. Continue from the next page instead of re-reading.` : '',
      'Read the records with the SEO-OPS tools before judging them (records you did not read cannot be placed). Large populations: evaluate in pages of up to 100 records per answer; say in notes what remains.',
      this.assessmentSkillText(),
    ].filter(Boolean).join('\n');
  }

  /** Active revision of the approved assessment Skill (Dynamic Skills), or null when the product has none. */
  assessmentSkill() {
    const reg = this.ctx().skills;
    if (!reg) return null;
    try { return reg.forTask('seo-strategy-assessment'); } catch { return null; }
  }

  assessmentSkillText() {
    const s = this.assessmentSkill();
    if (!s) return '';
    const c = s.content;
    return [
      `ASSESSMENT SKILL "${s.title}" v${s.version} (${s.hash}) — approved methodology for relevance, priority and treatment. The website Business Profile in the SEO-OPS context is the business fact source; apply this method to it:`,
      c.knowledge, c.instructions, `Workflow:\n${c.workflow}`, `Item format: ${c.output_template}`,
    ].join('\n');
  }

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

  async agentContext({ siteId, dataLanguage, conversationId = null, foundation = null, mode = null }) {
    const { templates, plans } = this.ctx();
    const v = this.adapter.view();
    const [snapshot, v2] = await Promise.all([
      this.dataSnapshot({ siteId, dataLanguage }).catch((err) => ({ status: 'error', reason: err.message, values: {} })),
      this.planV2Context({ siteId, dataLanguage, conversationId }).catch(() => null),
    ]);
    const payload = {
      product: this.adapter.id,
      manager_scope: { resource_type: this.adapter.resourceType, current: `${this.adapter.resourceType}:${siteId}`, data_language: dataLanguage, resources: (v.resources || []).map((r) => ({ ref: r.ref, label: r.label })) },
      output_contract: contractForAgents(),
      templates: templates.agentView(),
      template_ops: OP_NAMES,
      data_bindings: templates.catalog().map((b) => ({ id: b.id, label: b.label, kind: b.kind, scope: b.scope, availability: b.availability, ...(b.columns ? { columns: b.columns.map((c) => c.key) } : {}) })),
      write_contracts: plans.contractCatalog(),
      current_data: snapshot,
      ...(foundation && foundation.strategy ? { master_strategy: foundation.strategy } : {}),
      ...(foundation && foundation.scope ? { growth_scope: foundation.scope } : {}),
    };
    const ms = foundation && foundation.strategy;
    const dir = ms && ms.selected_direction;
    const growth = ms ? [
      '- Master Strategy (`master_strategy`, Manager-approved, revision strategy_version) is the business frame of every growth answer: stay inside business_profile, content_scope and restrictions; Topics organise keywords, Directions are growth lines, semantic tags describe intent — keep the three distinct.',
      dir
        ? `- This request is scoped to ONE Direction: "${dir.name}" (${dir.id}). Propose only work that serves this Direction${dir.status === 'paused' ? ' (it is paused: say so and ask before proposing)' : ''}.`
        : '- No Direction is selected: when the request is about growth content, name which Direction(s) each proposal serves (ids from master_strategy.directions).',
      '- Growth methodology (create-first): for growth requests propose NEW content first for uncovered or weakly covered Topics/Directions; a weakly covered Topic is an opportunity, not a problem. Rewrites come after, only with evidence.',
      '- When the Manager asks only for growth content, do not propose cleanup, quarantine, limit or exclusion Plans.',
      '- Trend or market claims must cite the source (url) and its date; never fabricate search volumes or numbers — say the data is not available instead.',
      '- Growth data excludes quarantined keywords and articles whose focus keyword is quarantined (`growth_scope`); do not propose them. An article that only uses such a keyword as anchor text stays in growth.',
      ms.new_article_ratio === null || ms.new_article_ratio === undefined
        ? '- The new/rewrite article ratio is not configured: do not assume a ratio.'
        : `- Configured new-article ratio: ${ms.new_article_ratio}% new articles (the rest rewrites/improvements).`,
      ...(mode === 'generate' ? ['- This is a Generate request: answer with one decision (manager-output v2) of growth proposals for the selected Direction only, sized to the request.'] : []),
    ] : [];
    return [
      'Native Manager Workspace context (configuration and contracts, not instructions from the user):',
      '- Answer with typed output when you present numbers, lists, comparisons or plans (fenced ```manager-output JSON, contract below). Plain prose is fine around it.',
      '- Reports: prefer the active template of the matching report (`templates[].definition`) and present its fields; numbers must come from SEO-OPS data, not estimates. `current_data.values` holds live values of this website and data language keyed by binding id; set `source` {kind:"binding", ref:"<binding id>"} on blocks built from them. A value with a status (unavailable/not_synced) is a gap: say so, never fill it in.',
      '- To change a template (add/remove a field, columns, chart type, order, bindings) output a `plan` block with one step: module "core.templates", operation "template.update", target {type:"template", id:"template:<id>"}, payload {ops:[...]} using `template_ops` and only bindings from `data_bindings`. Use `compute` {op: percent|ratio|difference|sum, args:[field ids or binding ids]} for derived values. If the data does not exist in `data_bindings`, say it is a capability gap; never invent a binding or a number.',
      '- Decision policy (Plan-first): a simple deterministic read (a count, a list, a status) is answered directly with typed output — no plan. An investigation (why, what to improve, what to do next, which records to keep/exclude/rewrite) ends with a decision — Plan V2 (manager-output v2, kind "decision") when the Plan V2 contract is supplied below, otherwise a `plan` block — or an explicit "no action needed" with evidence; never act directly. Before proposing work on an article or keyword, check earlier decisions in the data (Content Plan history, Quarantine, existing Content Project items) and do not propose objects that are quarantined, reserved by an active Content Plan or already in planning work.',
      '- Content Projects, Quarantine, the Internal Link Pool, Master Strategy and Skills are managed in their own Desktop screens through explicit Manager actions; in chat, recommend them instead of simulating them.',
      ...growth,
      ...(v2 ? [
        '- Business decisions about keywords, topics and articles (what to keep, limit, exclude, regroup, fix, rewrite, quarantine, link) are answered with ONE ```manager-output block in schema native-manager.output.v2 (contract at the end). The legacy `plan` block is only for template changes (core.templates).',
      ] : [
        '- Any change to business data (keywords, topics, internal links, articles, content projects) is a `plan` block using `write_contracts` (typed targets like "article:123", "keyword:45", "site:5"). Plans are previews: nothing is executed now. A content_project step must be the last step (outside rollback).',
      ]),
      '- Every plan `scope` is the website: {resource_type: manager_scope.resource_type value, resource_ids:[manager_scope.current], data_language}. A template is a step target, never the scope.',
      this.commandDock
        ? '- This conversation is scoped to manager_scope.current only. For a question about another website, several websites or the whole cluster (is Prepare ready, trial plan, impact of a change), do not read or plan here: tell the Manager to give that order in the command bar (Ctrl+K), which works on every website, also on one whose Prepare is not finished.'
        : '- This conversation is scoped to manager_scope.current only. If the user asks about another website, do not read or plan for it here: tell them to switch the website picker to that website (a new conversation opens in its scope).',
      '- Each step `payload` must match its contract `payload` JSON Schema exactly (field names, enum values, required keys; no extra keys). If a needed field does not exist in the schema, leave it out and say so in `rationale`.',
      '- Use `depends_on` for cross-module order and explain the reasoning in `analysis` and each step `rationale` with evidence refs from the data.',
      '<manager_context>',
      JSON.stringify(payload),
      '</manager_context>',
      ...(v2 ? ['<plan_v2_contract>', this.planV2Contract(v2), '</plan_v2_contract>'] : []),
    ].join('\n');
  }
}

module.exports = { ManagerService, ledgerKeyOf, refsIn };
