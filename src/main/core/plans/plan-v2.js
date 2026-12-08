'use strict';

/**
 * Plan V2 store and lifecycle (V0.4 WP2/WP3/WP5) — `native-manager.output.v2` plans.
 *
 * Plan → Work Groups → Items. Records live in their own store (`plans-v2/`), so legacy plan.v1 records are kept
 * untouched and stay readable (no migration). Nothing here executes business changes by itself: approval of a group
 * is routed by the system registry (output-v2 ACTIONS[].route) through the product adapter, which revalidates on the
 * backend. Each group keeps its own approval state (partial approval = only the selected refs).
 */

const crypto = require('node:crypto');
const C = require('../output/output-v2');
const WC = require('./work-center');

const GROUP_STATUSES = ['pending', 'approved', 'rejected', 'applying', 'applied', 'partially_applied', 'failed', 'handed_off', 'decision_recorded'];
const newId = () => `plan2_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
const newInvestigationId = () => `inv_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
const hashOf = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 20);
const err = (kind, message) => Object.assign(new Error(message), { kind });
const APPLY_BATCH = 100; // O7 technical batch (not a group capacity limit)
const OK_STATES = new Set(['applied', 'unchanged', 'recorded']);
const TREATMENT = { 'article.rewrite': 'rewrite', 'article.full_rewrite': 'full_rewrite', 'keyword.new_article': 'new' };

/** Explicit Content Plan candidate from an approved item: exact ref + preserved proposal (O5). */
/** WP8 treatments → existing registry actions (Content Plan rewrite path keeps article ID and URL). */
const REMEDIATION = {
  minor: { action: 'article.rewrite', title: 'Chỉnh sửa nhẹ', direction: (to) => `Chỉ thay cách viết thành "${to}" và câu liên quan; giữ cấu trúc bài.`,
    proposed: ({ from, to, note }) => ({ primary_keyword: to, description: `Chỉnh sửa nhẹ: thay "${from}" bằng "${to}" ở tiêu đề, mô tả và các câu liên quan; không viết lại cấu trúc.${note ? ' ' + String(note).slice(0, 300) : ''}`.slice(0, 1000), writing_direction: 'minor_edit: giữ nguyên cấu trúc, dàn ý và độ dài; chỉ chỉnh cụm từ và câu chứa cụm từ.', urgency: 3 }) },
  rewrite: { action: 'article.rewrite', title: 'Viết lại', direction: (to) => `Viết lại bài theo cụm từ chuẩn "${to}".`,
    proposed: ({ from, to, note }) => ({ primary_keyword: to, description: `Viết lại bài, dùng "${to}" thay cho "${from}".${note ? ' ' + String(note).slice(0, 300) : ''}`.slice(0, 1000), urgency: 2 }) },
  full_rewrite: { action: 'article.full_rewrite', title: 'Viết lại toàn bộ (giữ ID và URL)', direction: (to) => `Viết lại toàn bộ với "${to}", giữ nguyên ID và URL bài.`,
    proposed: ({ from, to, title, note }) => ({ title: title || to, primary_keyword: to, description: `Viết lại toàn bộ bài theo "${to}" (thay "${from}").${note ? ' ' + String(note).slice(0, 300) : ''}`.slice(0, 1000), writing_direction: 'Giữ nguyên ID và URL bài; không đổi slug.', urgency: 2 }) },
  keep: { action: 'article.keep', title: 'Giữ nguyên', direction: () => 'Không thay đổi nội dung.', proposed: () => null },
};
const REMEDIATION_LABEL = { 'article.rewrite': 'sửa/viết lại', 'article.full_rewrite': 'viết lại toàn bộ', 'article.keep': 'giữ' };

function explicitCandidate(action, it) {
  const p = it.proposed || {};
  const { urgency, ...proposal } = p;
  return { ref: it.ref, treatment: TREATMENT[action], urgency: urgency || null, reason: it.reason || '', proposal };
}

/** Ledger (Set maps) <-> JSON arrays for storage. */
const ledgerToJson = (l) => Object.fromEntries(Object.entries(l || {}).map(([k, v]) => [k, [...(v || [])]]));
const ledgerFromJson = (j) => Object.fromEntries(Object.entries(j || {}).map(([k, v]) => [k, new Set(v || [])]));

function refsOfPlan(plan) {
  const out = new Set();
  for (const g of plan.groups || []) for (const it of g.items || []) {
    out.add(it.ref);
    if (it.proposed) for (const k of ['duplicate_of', 'topic_ref', 'group_ref', 'into_ref']) if (it.proposed[k]) out.add(it.proposed[k]);
  }
  return [...out];
}

class PlanV2Service {
  /** @param {{store, adapter?, now?: () => Date}} deps */
  constructor({ store, adapter = null, now = () => new Date() }) {
    this.store = store;
    this.adapter = adapter;
    this.now = now;
  }

  list() {
    const all = this.store.ids().map((id) => this.store.load(id)).filter(Boolean);
    const byId = new Map(all.map((p) => [p.id, p]));
    const numbers = this.numbers(all);
    return all
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map((p) => {
        const deps = this.dependencyState(p, byId);
        return {
          id: p.id, number: numbers.get(p.id), format: 'v2', title: p.plan.title, status: p.status, revision: p.revision,
          groups: p.plan.groups.length, items: p.plan.groups.reduce((n, g) => n + g.items.length, 0),
          updatedAt: p.updatedAt, origin: p.origin,
          // V0.6 WP4: strategy revision + Direction the Plan was generated under (null for older Plans)
          strategy: p.strategy || null,
          // V0.5 Work Center fields (legacy mixed Plans: module "legacy", still readable and actionable as in V0.4)
          module: p.module || 'legacy', processing: p.processing || null, description: p.description || null,
          investigation: p.investigation || null, priority: WC.priorityOf(p), progress: WC.progressOf(p),
          workStatus: WC.workStatusOf(p, deps.open), dependencies: deps.list,
          site: p.ctx && p.ctx.site, dataLanguage: p.ctx && p.ctx.dataLanguage,
        };
      });
  }

  /** V0.5 WP10: stable short Plan numbers (§Plan:024) — creation order; Plans are never deleted. */
  numbers(all = null) {
    const list = all || this.store.ids().map((id) => this.store.load(id)).filter(Boolean);
    // Records from before V0.5 get a persisted seq once, in creation order; new records get max+1 at creation.
    const missing = list.filter((p) => !Number.isInteger(p.seq)).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id)));
    if (missing.length) {
      let next = list.reduce((m, p) => (Number.isInteger(p.seq) ? Math.max(m, p.seq) : m), 0);
      for (const p of missing) { p.seq = ++next; this.store.save(p.id, p); }
    }
    return new Map(list.map((p) => [p.id, String(p.seq).padStart(3, '0')]));
  }

  nextSeq() {
    const all = this.store.ids().map((id) => this.store.load(id)).filter(Boolean);
    this.numbers(all);
    return all.reduce((m, p) => Math.max(m, p.seq || 0), 0) + 1;
  }

  /** Resolves "024", "24" or a full plan id to a record (null when unknown). */
  findByNumber(token) {
    const t = String(token || '').trim();
    if (/^plan2_/.test(t)) { try { return this.get(t); } catch { return null; } }
    if (!/^\d{1,5}$/.test(t)) return null;
    const want = String(Number(t)).padStart(3, '0');
    for (const [id, n] of this.numbers()) if (n === want) return this.get(id);
    return null;
  }

  /**
   * V0.5 WP10 — reassessment from the Plan dialogue: a scoped revision of the SAME Plan (identity, number and
   * history kept). Only groups still pending are replaced (matched by group key); new keys are added as pending;
   * approved / executed / handed-off / rejected groups are never overwritten (their new proposals are reported).
   * Module Plans take the groups of their own module; groups of another module are routed to the sibling Plan of
   * that module in the same investigation (created there when missing).
   */
  revise(id, env, { conversationId = null, by = 'agent' } = {}) {
    const rec = this.get(id);
    const all = env.plan.groups || [];
    const sameModule = (g) => !rec.module || rec.module === 'legacy' || WC.moduleOfAction(g.action) === rec.module;
    const own = this.reviseOne(rec, all.filter(sameModule), env, { conversationId, by });
    // Groups of another Module Type go to the sibling Plan of that module in the same investigation (or a new one
    // there): a valid proposal is never dropped just because it belongs to another module. Same guarantees apply —
    // decided groups of the sibling are never overwritten.
    const routed = [];
    const byModule = new Map();
    for (const g of all.filter((x) => !sameModule(x))) {
      const m = WC.moduleOfAction(g.action);
      if (!byModule.has(m)) byModule.set(m, []);
      byModule.get(m).push(g);
    }
    for (const [module, groups] of byModule) {
      const sib = this.siblingOf(rec, module);
      if (sib) {
        const r = this.reviseOne(sib, groups, { ...env, summary: null }, { conversationId, by });
        routed.push({ planId: sib.id, module, created: false, changed: r.changed, added: r.added, kept: r.kept, unchanged: r.unchanged });
      } else {
        const created = this.createSibling(rec, module, groups, env, { conversationId, by });
        routed.push({ planId: created.id, module, created: true, changed: [], added: groups.map((x, i) => created.plan.groups[i].id), kept: [], unchanged: false });
      }
    }
    return { ...own, routed, ownUnchanged: own.unchanged, unchanged: own.unchanged && !routed.some((r) => !r.unchanged) };
  }

  /** Sibling Plan of the given module from the same investigation (null when none). */
  siblingOf(rec, module) {
    const plans = (rec.investigation && rec.investigation.plans) || [];
    for (const p of plans) {
      if (p.id === rec.id || p.module !== module) continue;
      const sib = this.store.load(p.id);
      if (sib && sib.module === module) return sib;
    }
    return null;
  }

  /** New module Plan inside the reassessed Plan's investigation (same scope, origin and Skill). */
  createSibling(rec, module, groups, env, { conversationId }) {
    const ids = new Set();
    const numbered = groups.map((g, i) => { let n = i + 1; while (ids.has(`g${n}`)) n++; ids.add(`g${n}`); return { ...g, id: `g${n}` }; });
    const baseTitle = (rec.investigation && rec.investigation.title) || rec.plan.title;
    const plan = { ...rec.plan, title: `${WC.MODULES[module].label} · ${baseTitle}`, groups: numbered, open_questions: [] };
    const created = this.create({ kind: 'decision', summary: env.summary || rec.summary, notes: [], blocks: [], plan }, {
      ctx: this.ctxOf(rec), origin: { kind: 'agent', conversationId: conversationId || (rec.origin && rec.origin.conversationId) || null, provider: rec.origin && rec.origin.provider, skill: rec.origin && rec.origin.skill },
      extra: { module, processing: WC.planProcessing(numbered), description: WC.describe(module, numbered), investigation: rec.investigation || null, resources: [] },
    });
    if (rec.investigation && rec.investigation.id) {
      const entry = { id: created.id, module };
      const plans = [...(rec.investigation.plans || []), entry];
      for (const p of plans) {
        const r = p.id === created.id ? created : this.store.load(p.id);
        if (!r) continue;
        r.investigation = { ...rec.investigation, plans };
        this.store.save(r.id, r);
      }
    }
    return this.get(created.id);
  }

  reviseOne(rec, incoming, env, { conversationId, by }) {
    const id = rec.id;
    const changed = []; const added = []; const kept = [];
    const used = new Set(rec.plan.groups.map((g) => g.id));
    const nextId = () => { for (let n = 1; n < 100; n++) { const gid = `g${n}`; if (!used.has(gid)) { used.add(gid); return gid; } } throw err('invalid', 'Too many groups.'); };
    for (const g of incoming) {
      const key = g.key || null;
      const idx = rec.plan.groups.findIndex((x) => (key && x.key === key) || (!key && x.title === g.title));
      if (idx >= 0) {
        const cur = rec.plan.groups[idx];
        const st = rec.groups[cur.id];
        if (st && st.status !== 'pending') { kept.push({ group: cur.id, key: cur.key || null, status: st.status }); continue; }
        rec.plan.groups[idx] = { ...g, id: cur.id };
        rec.groups[cur.id] = { status: 'pending', selected: g.items.map((i) => i.ref), result: null, at: null };
        changed.push(cur.id);
      } else {
        const gid = nextId();
        rec.plan.groups.push({ ...g, id: gid });
        rec.groups[gid] = { status: 'pending', selected: g.items.map((i) => i.ref), result: null, at: null };
        added.push(gid);
      }
    }
    if (!changed.length && !added.length) return { plan: rec, changed, added, kept, unchanged: true };
    const now = this.now().toISOString();
    rec.revision += 1;
    rec.hash = hashOf(rec.plan);
    rec.hydration = null; // re-read originals and impact for the revised items
    if (env.summary) rec.summary = env.summary;
    rec.status = this.planStatus(rec);
    rec.revisions = [...(rec.revisions || []), { revision: rec.revision, at: now, by, event: 'reassessed', conversationId, changed, added, kept: kept.map((k) => k.group), hash: rec.hash }];
    rec.history.push({ at: now, event: 'reassessed', by, revision: rec.revision, changed: changed.length, added: added.length, kept: kept.length });
    rec.updatedAt = now;
    this.store.save(id, rec);
    return { plan: rec, changed, added, kept, unchanged: false };
  }

  /** Dependency status: each entry resolved against the referenced Plan's current progress. */
  dependencyState(rec, byId = null) {
    const list = (rec.dependencies || []).map((d) => {
      const other = byId ? byId.get(d.planId) : (() => { try { return this.store.load(d.planId); } catch { return null; } })();
      const prog = other ? WC.progressOf(other) : null;
      const complete = !!(other && prog.total > 0 && prog.done >= prog.total);
      return { ...d, title: other ? other.plan.title : null, module: other ? other.module || 'legacy' : null, complete, missing: !other };
    });
    return { list, open: list.filter((d) => d.required !== false && !d.complete).length };
  }

  /** Records a dependency of one Plan on another (e.g. Keyword remediation waits for Article content work). */
  addDependency(id, dep) {
    const rec = this.get(id);
    if (!dep || !dep.planId || dep.planId === id) throw err('invalid', 'Invalid dependency.');
    this.get(dep.planId);
    rec.dependencies = (rec.dependencies || []).filter((d) => !(d.planId === dep.planId && (d.groupId || null) === (dep.groupId || null)));
    rec.dependencies.push({ planId: dep.planId, groupId: dep.groupId || null, reason: String(dep.reason || '').slice(0, 500), required: dep.required !== false, at: this.now().toISOString() });
    rec.updatedAt = this.now().toISOString();
    rec.history.push({ at: rec.updatedAt, event: 'dependency_added', depends_on: dep.planId, reason: dep.reason || null });
    this.store.save(id, rec);
    return rec;
  }

  /**
   * V0.5 WP4: one validated decision → one Plan per Module Type, linked by an investigation id. Every module Plan
   * keeps the same origin (conversation, provider, Skill version), scope, bindings and ledger, so each can be
   * reviewed, discussed and executed independently. A single-module decision yields one Plan.
   */
  createModular(env, { ctx, origin = {}, attempts = [], warnings = [], resources = [] }) {
    if (!env || env.kind !== 'decision' || !env.plan) throw err('invalid', 'Only a validated decision with a plan can be stored.');
    const investigation = { id: newInvestigationId(), title: env.plan.title, objective: env.plan.objective || null, at: this.now().toISOString() };
    const parts = WC.splitByModule(env.plan);
    const records = parts.map(([module, groups]) => {
      const label = WC.MODULES[module].label;
      const plan = { ...env.plan, title: parts.length > 1 ? `${label} · ${env.plan.title}` : env.plan.title, groups };
      return this.create({ ...env, plan }, { ctx, origin, attempts, warnings, extra: {
        module, processing: WC.planProcessing(groups), description: WC.describe(module, groups), investigation, resources: resources.slice(0, 200),
      } });
    });
    for (const r of records) {
      r.investigation = { ...investigation, plans: records.map((x) => ({ id: x.id, module: x.module })) };
      this.store.save(r.id, r);
    }
    return { investigation: { ...investigation, plans: records.map((x) => x.id) }, records };
  }

  get(id) {
    const p = this.store.load(id);
    if (!p) throw err('not_found', 'Plan not found');
    return p;
  }

  /**
   * Stores a VALIDATED v2 decision. Invalid answers never become plans (the caller shows them as text + issues).
   * @param env validated envelope (kind decision)
   * @param ctx validation context (site, dataLanguage, bindings, ledger Sets, next)
   */
  create(env, { ctx, origin = {}, attempts = [], warnings = [], extra = null }) {
    if (!env || env.kind !== 'decision' || !env.plan) throw err('invalid', 'Only a validated decision with a plan can be stored.');
    const now = this.now().toISOString();
    const id = newId();
    const groups = {};
    for (const g of env.plan.groups) groups[g.id] = { status: 'pending', selected: g.items.map((i) => i.ref), result: null, at: null };
    const record = {
      id, seq: this.nextSeq(), format: 'v2', schema: C.OUTPUT_SCHEMA, status: 'draft', revision: 1,
      summary: env.summary, notes: env.notes || [], blocks: env.blocks || [],
      plan: env.plan, hash: hashOf(env.plan),
      ctx: { site: ctx.site, dataLanguage: ctx.dataLanguage, bindings: ctx.bindings || {}, ledger: ledgerToJson(ctx.ledger), next: ctx.next || {} },
      hydration: null, groups, batches: 1,
      validation: { ok: true, warnings, attempts: attempts.map((a) => ({ ok: a.ok, issues: a.issues })) },
      origin: { kind: origin.kind || 'agent', conversationId: origin.conversationId || null, provider: origin.provider || null, skill: origin.skill || null, site: ctx.site, dataLanguage: ctx.dataLanguage },
      createdAt: now, updatedAt: now,
      history: [{ at: now, event: 'drafted', by: origin.kind || 'agent', revision: 1, attempts: attempts.length }],
      ...(extra ? { module: extra.module, processing: extra.processing, description: extra.description, investigation: extra.investigation, resources: extra.resources || [], dependencies: [], revisions: [{ revision: 1, at: now, by: origin.kind || 'agent', event: 'created', hash: hashOf(env.plan) }] } : {}),
    };
    this.store.save(id, record);
    return record;
  }

  ctxOf(rec) {
    return { site: rec.ctx.site, dataLanguage: rec.ctx.dataLanguage, bindings: rec.ctx.bindings, ledger: ledgerFromJson(rec.ctx.ledger), next: rec.ctx.next || {} };
  }

  /** Continuation batch (same plan): merged by group key + ref; conflicts are reported, never resolved silently. */
  mergeBatch(id, env, { ctx }) {
    const rec = this.get(id);
    const base = { schema: C.OUTPUT_SCHEMA, kind: 'decision', scope: { site: rec.ctx.site, data_language: rec.ctx.dataLanguage }, summary: rec.summary, plan: rec.plan };
    const m = C.mergeBatches([base, env]);
    if (m.issues.some((i) => i.level === 'error')) return { ok: false, issues: m.issues, plan: rec };
    const now = this.now().toISOString();
    const prevLedger = rec.ctx.ledger;
    const nextLedger = ledgerToJson(ctx.ledger);
    for (const k of Object.keys(nextLedger)) nextLedger[k] = [...new Set([...(prevLedger[k] || []), ...nextLedger[k]])];
    rec.plan = m.envelope.plan;
    rec.hash = hashOf(rec.plan);
    rec.revision += 1;
    rec.batches += 1;
    rec.ctx = { ...rec.ctx, ledger: nextLedger, next: ctx.next || {}, bindings: { ...rec.ctx.bindings, ...(ctx.bindings || {}) } };
    for (const g of rec.plan.groups) {
      const st = rec.groups[g.id] || (rec.groups[g.id] = { status: 'pending', selected: [], result: null, at: null });
      if (st.status === 'pending') st.selected = g.items.map((i) => i.ref);
    }
    rec.updatedAt = now;
    rec.history.push({ at: now, event: 'batch_merged', batch: rec.batches, revision: rec.revision, items: rec.plan.groups.reduce((n, g) => n + g.items.length, 0) });
    this.store.save(id, rec);
    return { ok: true, issues: m.issues, plan: rec };
  }

  /** System hydration snapshot (originals, impact, index) from the backend. Refreshed before approval. */
  async hydrate(id) {
    const rec = this.get(id);
    if (!this.adapter || typeof this.adapter.planV2Hydrate !== 'function') return rec;
    const refs = refsOfPlan(rec.plan);
    const h = await this.adapter.planV2Hydrate({ siteId: rec.ctx.site, dataLanguage: rec.ctx.dataLanguage, refs });
    rec.hydration = { at: this.now().toISOString(), records: h.records || {}, unavailable: h.unavailable || [] };
    this.store.save(id, rec);
    return rec;
  }

  /** The plan as the UI shows it: hydrated items, system coverage, index hints. Pure view; changes nothing. */
  view(id) {
    const rec = this.get(id);
    const records = (rec.hydration && rec.hydration.records) || {};
    const h = C.hydrate({ plan: rec.plan }, {
      lookup: (ref) => (records[ref] ? records[ref].original || null : null),
      impact: (ref) => (records[ref] ? records[ref].impact || null : null),
      now: this.now(),
    }, this.ctxOf(rec));
    // V0.5 WP6/WP7: destination names (never raw refs in the review), authoritative dependency summary per item,
    // processing type per group. Pure presentation data derived from the stored hydration.
    const names = {};
    for (const [ref, r] of Object.entries(records)) {
      const o = r && r.original;
      if (o) names[ref] = o.name || o.phrase || o.title || null;
    }
    const groups = (h.plan.groups || []).map((g) => ({
      ...g,
      processing: WC.processingOf(g.action),
      high_impact: WC.isHighImpact(g.action),
      items: (g.items || []).map((it) => ({ ...it, dependencies: records[it.ref] ? records[it.ref].dependencies || null : null })),
    }));
    return { ...rec, number: this.numbers().get(rec.id), view: { ...h.plan, groups }, names, dependencies: this.dependencyState(rec).list, hydrationIssues: rec.hydration ? h.issues : [] };
  }

  setSelection(id, groupId, refs) {
    const rec = this.get(id);
    const g = rec.plan.groups.find((x) => x.id === groupId);
    const st = rec.groups[groupId];
    if (!g || !st) throw err('not_found', 'Group not found');
    if (st.status !== 'pending') throw err('invalid', 'Group already decided.');
    const valid = new Set(g.items.map((i) => i.ref));
    st.selected = [...new Set((refs || []).filter((r) => valid.has(r)))];
    rec.updatedAt = this.now().toISOString();
    this.store.save(id, rec);
    return rec;
  }

  /**
   * Approve one group with the selected refs (partial approval). Routed by the registry:
   *  - backend routes (enrich, exclusion, membership, quarantine, link pool) → adapter.planV2Apply (revalidates);
   *  - content_plan_* → returned as a handoff for the Content Plan workflow (explicit candidates / parameters);
   *  - quick_fix → approval stores the selection; execution is started explicitly (WP9);
   *  - decision-only routes are recorded.
   */
  /**
   * V0.5 WP7: refs of a high-impact group whose authoritative dependency analysis is missing or incomplete.
   * Unknown is never treated as zero: approval is blocked until the backend reports `complete`.
   */
  impactGaps(rec, items) {
    const records = (rec.hydration && rec.hydration.records) || {};
    return items.filter((it) => {
      const d = records[it.ref] && records[it.ref].dependencies;
      return !d || d.status !== 'complete';
    }).map((it) => it.ref);
  }

  async approveGroup(id, groupId, { refs, hash, by = 'manager', execute = false } = {}) {
    const rec = this.get(id);
    if (hash && hash !== rec.hash) throw err('conflict', 'The plan changed after it was shown; review the current revision.');
    const g = rec.plan.groups.find((x) => x.id === groupId);
    const st = rec.groups[groupId];
    if (!g || !st) throw err('not_found', 'Group not found');
    if (!['pending', 'failed'].includes(st.status)) throw err('invalid', `Group already ${st.status}.`);
    const a = g.action ? C.ACTIONS[g.action] : null;
    const chosen = new Set(refs || st.selected);
    const items = g.items.filter((i) => chosen.has(i.ref));
    if (a && a.level === 'item' && items.length === 0) throw err('invalid', 'Select at least one record.');
    if (rec.module && WC.isHighImpact(g.action)) {
      const gaps = this.impactGaps(rec, items);
      if (gaps.length) throw err('impact_required', `Chưa đủ dữ liệu tác động bắt buộc cho ${gaps.length}/${items.length} bản ghi (${gaps.slice(0, 5).join(', ')}${gaps.length > 5 ? '…' : ''}). Làm mới dữ liệu hệ thống hoặc yêu cầu Agent điều tra bổ sung trước khi duyệt.`);
    }
    const now = this.now().toISOString();
    if (st.status === 'failed') execute = true; // retry of a failed execution runs again (explicit Manager click)
    st.selected = items.map((i) => i.ref);
    st.at = now;
    let result = null;
    const route = a ? a.route : 'decision';
    if (!a) { st.status = 'decision_recorded'; result = { route: 'capability_required' }; }
    else if (route === 'content_plan_explicit') {
      // O5: the exact approved records go to Content Plan (backend revalidates, reports rejections, never substitutes).
      st.status = 'approved';
      result = { route, handoff: { mode: 'explicit', candidates: items.map((i) => explicitCandidate(g.action, i)) } };
    } else if (route === 'content_plan_parameters') {
      st.status = 'approved';
      result = { route, handoff: { mode: 'parameters', parameters: g.parameters || {} } };
    } else if (route === 'quick_fix') {
      // Approval stores the selection; the Manager starts the batch explicitly (startQuickFix).
      st.status = 'approved';
      result = { route, quickFix: items.map((i) => ({ ref: i.ref, fixes: (i.proposed && i.proposed.fixes) || [], meta: (i.proposed && i.proposed.meta) || null })) };
      result.apply = await this.applyRemote(rec, g, items); // decision + enrichment (O6)
    } else if (route === 'content_plan_hint' || route === 'topic_merge') {
      st.status = 'decision_recorded';
      result = { route, note: route === 'topic_merge' ? 'Quyết định đã ghi; gộp chủ đề thực hiện thủ công.' : 'Gợi ý cho Content Plan · Bài mới.' };
      result.apply = await this.applyRemote(rec, g, items);
    } else if (g.item_type === 'none') {
      st.status = 'decision_recorded';
      result = { route, note: 'Workflow-level action: open the workflow to continue.' };
    } else if (rec.module && WC.processingOf(g.action) === 'audit_required' && !execute) {
      // V0.5 WP5 Audit Required: Approve records the Manager decision; Execute runs it after revalidation.
      st.status = 'approved';
      result = { route, pendingExecution: true };
    } else {
      st.status = 'applying';
      this.store.save(id, rec);
      result = { route, apply: await this.applyRemote(rec, g, items) };
      const r = result.apply;
      st.status = r.failed === 0 ? 'applied' : (r.applied > 0 ? 'partially_applied' : 'failed');
    }
    st.result = result;
    rec.status = this.planStatus(rec);
    rec.updatedAt = this.now().toISOString();
    rec.history.push({ at: rec.updatedAt, event: 'group_approved', by, group: groupId, action: g.action, items: items.length, status: st.status });
    this.store.save(id, rec);
    return { plan: rec, group: st };
  }

  /** V0.5 WP5: Execute an approved Audit Required group (backend revalidates every item; impact rechecked by caller). */
  async executeGroup(id, groupId, { by = 'manager' } = {}) {
    const rec = this.get(id);
    const g = rec.plan.groups.find((x) => x.id === groupId);
    const st = rec.groups[groupId];
    if (!g || !st) throw err('not_found', 'Group not found');
    if (st.status !== 'approved' || !st.result || !st.result.pendingExecution) throw err('invalid', 'Only an approved group waiting for execution can be executed.');
    const items = g.items.filter((i) => (st.selected || []).includes(i.ref));
    if (WC.isHighImpact(g.action)) {
      const gaps = this.impactGaps(rec, items);
      if (gaps.length) throw err('impact_required', `Dữ liệu tác động đã thay đổi hoặc chưa đầy đủ cho ${gaps.length} bản ghi; làm mới và xem lại trước khi thực thi.`);
    }
    st.status = 'applying';
    this.store.save(id, rec);
    const apply = await this.applyRemote(rec, g, items);
    const fresh = this.get(id);
    const fst = fresh.groups[groupId];
    fst.result = { route: st.result.route, apply, executedAt: this.now().toISOString() };
    fst.status = apply.failed === 0 ? 'applied' : (apply.applied > 0 ? 'partially_applied' : 'failed');
    fresh.status = this.planStatus(fresh);
    fresh.updatedAt = this.now().toISOString();
    fresh.history.push({ at: fresh.updatedAt, event: 'group_executed', by, group: groupId, action: g.action, items: items.length, status: fst.status });
    this.store.save(id, fresh);
    return { plan: fresh, group: fst };
  }

  /** Backend apply in technical batches of 100 (O7); every item is revalidated server-side. */
  async applyRemote(rec, g, items) {
    if (!this.adapter || typeof this.adapter.planV2Apply !== 'function') return { applied: 0, failed: items.length, results: items.map((i) => ({ ref: i.ref, state: 'failed', reason: 'adapter_unavailable' })) };
    const results = [];
    for (let i = 0; i < items.length; i += APPLY_BATCH) {
      const chunk = items.slice(i, i + APPLY_BATCH);
      try {
        const res = await this.adapter.planV2Apply({
          siteId: rec.ctx.site, dataLanguage: rec.ctx.dataLanguage, planRef: rec.id, groupKey: g.key || g.id, revision: rec.revision, action: g.action,
          items: chunk.map((it) => ({ ref: it.ref, relevance: it.relevance || null, priority: it.priority || null, proposed: it.proposed || {}, enrichment: it.enrichment || null, reason: it.reason })),
        });
        results.push(...(res.results || []));
      } catch (e) {
        results.push(...chunk.map((it) => ({ ref: it.ref, state: 'failed', reason: e.message })));
      }
    }
    const ok = (x) => OK_STATES.has(x.state);
    return { applied: results.filter(ok).length, failed: results.filter((x) => !ok(x)).length, results };
  }

  /** Approved Content Plan group → one explicit-candidate Content Plan (Steps 1–4 unchanged). */
  async handoffContentPlan(id, groupId, { title = null } = {}) {
    const rec = this.get(id);
    const st = rec.groups[groupId];
    const g = rec.plan.groups.find((x) => x.id === groupId);
    if (!g || !st) throw err('not_found', 'Group not found');
    if (st.status !== 'approved' || !st.result || !st.result.handoff) throw err('invalid', 'Approve the group first.');
    if (!this.adapter || typeof this.adapter.planV2ContentPlan !== 'function') throw err('unavailable', 'Content Plan is not available in this workspace.');
    const h = st.result.handoff;
    const res = await this.adapter.planV2ContentPlan({
      siteId: rec.ctx.site, dataLanguage: rec.ctx.dataLanguage, title: title || g.title,
      ...(h.mode === 'explicit' ? { candidates: h.candidates } : h.parameters),
      origin: { plan_v2: rec.id, group: g.key || g.id, ...(rec.remediation ? { remediation: '1', month: 'current' } : {}) }, conversationRef: rec.origin.conversationId,
    });
    const plan = res.plan || null;
    const accepted = plan ? (plan.items || []).map((i) => i.ref) : [];
    const rejected = res.rejected || [];
    // O6: enrichment for the records that went into the Content Plan (excluded/rejected ones are not enriched).
    const enrich = h.mode === 'explicit' && accepted.length ? await this.applyRemote(rec, g, g.items.filter((i) => accepted.includes(i.ref))) : null;
    this.recordHandoff(id, groupId, { ref: plan ? plan.plan_ref : null, accepted, rejected, enrichment: enrich ? { applied: enrich.applied, failed: enrich.failed } : null, error: res.error || null });
    return { plan: this.get(id), contentPlan: plan, rejected };
  }

  /** Approved Quick Fix group → explicit start of a controlled batch (no automatic execution). */
  async startQuickFix(id, groupId) {
    const rec = this.get(id);
    const st = rec.groups[groupId];
    const g = rec.plan.groups.find((x) => x.id === groupId);
    if (!g || !st) throw err('not_found', 'Group not found');
    if (st.status !== 'approved' || !st.result || !st.result.quickFix) throw err('invalid', 'Approve the Quick Fix group first.');
    if (!this.adapter || typeof this.adapter.planV2QuickFixStart !== 'function') throw err('unavailable', 'Quick Fix is not available in this workspace.');
    const res = await this.adapter.planV2QuickFixStart({ siteId: rec.ctx.site, planRef: rec.id, groupKey: g.key || g.id, items: st.result.quickFix });
    this.recordHandoff(id, groupId, { ref: res.run ? res.run.run_ref : null, accepted: (res.items || []).filter((i) => i.state === 'queued').map((i) => `${i.ref}/${i.operation}`),
      rejected: (res.items || []).filter((i) => i.state === 'blocked').map((i) => ({ ref: `${i.ref}/${i.operation}`, reason: i.error_code })), quickFixRun: res.run || null });
    return { plan: this.get(id), run: res };
  }

  /**
   * V0.5 WP8 — Keyword/Topic remediation (e.g. "May ba lô" → "May balo"). The Manager picks a treatment per affected
   * article (keep / minor / rewrite / full_rewrite keeping ID and URL). Creates one Article module Plan linked to the
   * parent (the parent waits for it as a dependency). Content goes through the existing Content Plan handoff into
   * the current month's Content Project; the remediation is complete only when every rewritten article is approved
   * and synced (tracking), never at handoff. No Keyword Merge, no URL change.
   */
  createRemediation(parentId, { sourceRef, from, to, treatments, by = 'manager' }) {
    const parent = this.get(parentId);
    const fromP = String(from || '').trim();
    const toP = String(to || '').trim();
    if (!fromP || !toP || fromP === toP) throw err('invalid', 'Cần cụm từ hiện tại và cụm từ chuẩn khác nhau.');
    if (!/^(keyword|topic):[1-9]\d*$/.test(String(sourceRef || ''))) throw err('invalid', 'Nguồn phải là keyword hoặc topic.');
    const list = (treatments || []).filter((t) => /^article:[1-9]\d*$/.test(String(t.ref || '')) && REMEDIATION[t.treatment]);
    if (!list.length) throw err('invalid', 'Chọn cách xử lý cho ít nhất một bài.');
    const groups = [];
    for (const [key, def] of Object.entries(REMEDIATION)) {
      const rows = list.filter((t) => t.treatment === key);
      if (!rows.length) continue;
      const items = rows.map((t) => {
        const it = { ref: t.ref, relevance: 'direct', reason: `Chuẩn hoá "${fromP}" → "${toP}"${t.note ? `: ${String(t.note).slice(0, 300)}` : ''}`, ...(t.score !== undefined && t.score !== null ? { evidence: [`seo_score:${t.score}`] } : {}) };
        const prop = def.proposed({ from: fromP, to: toP, title: String(t.title || '').slice(0, 300), note: t.note });
        if (prop) { C.ACTIONS[def.action].proposed.parse(prop); it.proposed = prop; }
        return it;
      });
      groups.push({ id: `g${groups.length + 1}`, key: `remediation-${key.replace(/_/g, '-')}`, title: def.title, problem: `Bài liên quan còn dùng "${fromP}".`, direction: def.direction(toP), action: def.action, item_type: 'article', population: `${items.length} bài liên quan tới ${sourceRef}`, items });
    }
    const env = { schema: C.OUTPUT_SCHEMA, kind: 'decision', summary: `Chuẩn hoá nội dung "${fromP}" → "${toP}"`, plan: { title: `Chuẩn hoá "${fromP}" → "${toP}"`, objective: `Đưa cách viết "${toP}" vào ${list.length} bài liên quan; giữ ID và URL bài.`, groups } };
    const rec = this.create(env, { ctx: this.ctxOf(parent), origin: { kind: by, conversationId: parent.origin && parent.origin.conversationId, provider: parent.origin && parent.origin.provider, skill: parent.origin && parent.origin.skill },
      extra: { module: 'article', processing: 'audit_required', description: `Chuẩn hoá "${fromP}" → "${toP}" · ${list.length} bài (${groups.map((g) => `${g.items.length} ${REMEDIATION_LABEL[g.action]}`).join(', ')})`, investigation: parent.investigation || null, resources: list.map((t) => t.ref) } });
    rec.remediation = { parentPlanId: parentId, sourceRef, from: fromP, to: toP, treatments: list.map((t) => ({ ref: t.ref, treatment: t.treatment, score: t.score ?? null })) };
    this.store.save(rec.id, rec);
    this.addDependency(parentId, { planId: rec.id, reason: `Nội dung "${fromP}" → "${toP}" phải được duyệt và đồng bộ trước`, required: true });
    return this.get(rec.id);
  }

  /**
   * V0.5 WP8: remediation tracking. A handed-off remediation group is complete only when every accepted article
   * reached `synced` in its Content Project (approved + WordPress sync), read from the generation queue states.
   */
  refreshTracking(id, queueItems) {
    const rec = this.get(id);
    if (!rec.remediation) return rec;
    const byArticle = new Map();
    for (const q of queueItems || []) if (q.article_id) byArticle.set(`article:${q.article_id}`, q.state);
    let changed = false;
    for (const g of rec.plan.groups) {
      const st = rec.groups[g.id];
      if (!st || st.status !== 'handed_off' || !st.result || !st.result.outcome) continue;
      const accepted = st.result.outcome.accepted || [];
      const states = Object.fromEntries(accepted.map((r) => [r, byArticle.get(r) || 'not_in_content_project']));
      const complete = accepted.length > 0 && accepted.every((r) => states[r] === 'synced');
      st.result.outcome.tracking = { kind: 'content_sync', complete, states, at: this.now().toISOString() };
      changed = true;
    }
    if (changed) { rec.updatedAt = this.now().toISOString(); this.store.save(id, rec); }
    return rec;
  }

  /** Records the Content Plan / Quick Fix outcome of a handed-off group (accepted/rejected refs, run id). */
  recordHandoff(id, groupId, outcome) {
    const rec = this.get(id);
    const st = rec.groups[groupId];
    if (!st) throw err('not_found', 'Group not found');
    st.status = 'handed_off';
    // WP8: a remediation handoff is not completion — tracked until the articles are approved and synced.
    if (rec.remediation && !outcome.quickFixRun) outcome = { ...outcome, tracking: { kind: 'content_sync', complete: false, states: {}, at: null } };
    st.result = { ...(st.result || {}), outcome };
    rec.status = this.planStatus(rec);
    rec.updatedAt = this.now().toISOString();
    rec.history.push({ at: rec.updatedAt, event: 'handed_off', group: groupId, outcome: { accepted: (outcome.accepted || []).length, rejected: (outcome.rejected || []).length, ref: outcome.ref || null } });
    this.store.save(id, rec);
    return rec;
  }

  rejectGroup(id, groupId, reason = '', by = 'manager') {
    const rec = this.get(id);
    const st = rec.groups[groupId];
    if (!st) throw err('not_found', 'Group not found');
    if (st.status !== 'pending') throw err('invalid', `Group already ${st.status}.`);
    st.status = 'rejected';
    st.at = this.now().toISOString();
    rec.status = this.planStatus(rec);
    rec.updatedAt = st.at;
    rec.history.push({ at: st.at, event: 'group_rejected', by, group: groupId, reason: String(reason).slice(0, 500) });
    this.store.save(id, rec);
    return rec;
  }

  planStatus(rec) {
    const s = Object.values(rec.groups).map((g) => g.status);
    if (s.every((x) => x === 'pending')) return 'draft';
    if (s.every((x) => x === 'rejected')) return 'rejected';
    if (s.some((x) => x === 'pending')) return 'partially_decided';
    return 'decided';
  }
}

module.exports = { PlanV2Service, GROUP_STATUSES, refsOfPlan, ledgerToJson, ledgerFromJson, explicitCandidate, APPLY_BATCH };
