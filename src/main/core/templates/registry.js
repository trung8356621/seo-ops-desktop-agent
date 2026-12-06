'use strict';

/**
 * Editable Template Registry (product-independent).
 *
 * Layers: System Default (shipped by the product adapter, version 0) and Organization revisions (1..n,
 * append-only, stored by a TemplateStore — local file now, product backend when it offers one).
 * The active version is what dashboards, reports AND the native agent read next time.
 * Rollback appends a new revision copying an older one (history is never rewritten); reset points the
 * active version back to the System Default.
 */

const crypto = require('node:crypto');
const { validateTemplate } = require('./schema');
const { applyOps, diffTemplates } = require('./ops');
const { renderTemplate } = require('./engine');

const hash = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

class TemplateRegistry {
  /**
   * @param {{adapter: object, store: object}} deps  store: {load(templateId) -> {revisions:[], active:number}, save(templateId, record), ids()}
   */
  constructor({ adapter, store }) {
    this.adapter = adapter;
    this.store = store;
  }

  catalog() { return this.adapter.bindings(); }

  systemDefaults() {
    const out = new Map();
    for (const def of this.adapter.defaultTemplates()) {
      const v = validateTemplate(def, this.catalog());
      if (!v.ok) throw new Error(`System template ${def.id} is invalid: ${v.issues.join('; ')}`);
      out.set(def.id, v.definition);
    }
    return out;
  }

  record(id) {
    const r = this.store.load(id) || { revisions: [], active: 0 };
    return { revisions: Array.isArray(r.revisions) ? r.revisions : [], active: Number.isInteger(r.active) ? r.active : 0 };
  }

  ids() {
    const ids = new Set([...this.systemDefaults().keys(), ...this.store.ids()]);
    return [...ids];
  }

  /** Active definition of a template, with its version label (0 = System Default). */
  resolve(id) {
    const system = this.systemDefaults().get(id) || null;
    const rec = this.record(id);
    if (rec.active > 0) {
      const rev = rec.revisions.find((r) => r.version === rec.active);
      if (rev) return { id, version: rev.version, layer: 'organization', definition: rev.definition, hash: rev.hash, system: !!system };
    }
    if (!system) { const e = new Error(`Template "${id}" not found`); e.kind = 'not_found'; throw e; }
    return { id, version: 0, layer: 'system', definition: system, hash: hash(system), system: true };
  }

  list() {
    return this.ids().map((id) => {
      try {
        const r = this.resolve(id);
        const rec = this.record(id);
        return { id, title: r.definition.title, kind: r.definition.kind, area: r.definition.area || null, scope: r.definition.scope, version: r.version, layer: r.layer, revisions: rec.revisions.length, hasSystemDefault: r.system };
      } catch { return null; }
    }).filter(Boolean);
  }

  history(id) {
    const rec = this.record(id);
    const system = this.systemDefaults().get(id);
    const items = rec.revisions.map((r) => ({ version: r.version, at: r.at, author: r.author, note: r.note, origin: r.origin, hash: r.hash, active: r.version === rec.active, kind: r.kind || 'revision' }));
    if (system) items.unshift({ version: 0, at: null, author: 'system', note: 'System Default', origin: 'adapter', hash: hash(system), active: rec.active === 0, kind: 'system' });
    return items;
  }

  definitionAt(id, version) {
    if (version === 0) {
      const system = this.systemDefaults().get(id);
      if (!system) throw Object.assign(new Error('No System Default for this template'), { kind: 'not_found' });
      return system;
    }
    const rev = this.record(id).revisions.find((r) => r.version === version);
    if (!rev) throw Object.assign(new Error(`Template ${id} has no version ${version}`), { kind: 'not_found' });
    return rev.definition;
  }

  /**
   * Builds (does not store) a revision draft from a full definition or from ops on the active version.
   * @returns {{ok, templateId, baseVersion, baseHash, definition, issues, warnings, diff}}
   */
  draft(id, { definition = null, ops = null } = {}) {
    let base;
    try { base = this.resolve(id); } catch { base = null; }
    let next;
    try {
      next = definition ? JSON.parse(JSON.stringify(definition)) : applyOps(base ? base.definition : null, ops);
    } catch (err) {
      return { ok: false, templateId: id, baseVersion: base ? base.version : null, issues: [err.message], warnings: [], diff: [], definition: null };
    }
    if (next && next.id !== id) return { ok: false, templateId: id, baseVersion: base ? base.version : null, issues: [`definition id "${next.id}" does not match template "${id}"`], warnings: [], diff: [], definition: null };
    if (next && next.product !== this.adapter.id) return { ok: false, templateId: id, baseVersion: base ? base.version : null, issues: [`definition product "${next.product}" does not match adapter "${this.adapter.id}"`], warnings: [], diff: [], definition: null };
    const v = validateTemplate(next, this.catalog());
    return {
      ok: v.ok,
      templateId: id,
      baseVersion: base ? base.version : null,
      baseHash: base ? base.hash : null,
      definition: v.ok ? v.definition : next,
      issues: v.issues,
      warnings: v.warnings,
      diff: diffTemplates(base ? base.definition : {}, v.ok ? v.definition : next),
      hash: v.ok ? hash(v.definition) : null,
    };
  }

  /** Renders a definition (active or draft) for preview. */
  async preview(definition, scope, version) {
    return renderTemplate(definition, this.adapter, scope, { version });
  }

  async render(id, scope) {
    const r = this.resolve(id);
    const out = await renderTemplate(r.definition, this.adapter, scope, { version: r.version });
    return { template: { id, version: r.version, layer: r.layer, title: r.definition.title, kind: r.definition.kind, scope: r.definition.scope }, ...out };
  }

  /**
   * Stores an approved draft as the new active revision. The caller (Plan lifecycle) has checked approval.
   * Optimistic concurrency: refuses when the active version moved since the draft was made.
   */
  applyDraft(id, draft, { author = 'manager', note = '', origin = 'editor', planId = null } = {}) {
    if (!draft || !draft.ok) throw Object.assign(new Error('Only a valid draft can be applied'), { kind: 'invalid' });
    const current = (() => { try { return this.resolve(id); } catch { return null; } })();
    if (current && draft.baseHash && current.hash !== draft.baseHash) {
      throw Object.assign(new Error(`Template ${id} changed since the draft was made (draft base v${draft.baseVersion}, active v${current.version}). Create a new draft.`), { kind: 'conflict' });
    }
    const check = validateTemplate(draft.definition, this.catalog());
    if (!check.ok) throw Object.assign(new Error(`Draft is no longer valid: ${check.issues.join('; ')}`), { kind: 'invalid' });
    return this.appendRevision(id, check.definition, { author, note, origin, planId, kind: 'revision' });
  }

  appendRevision(id, definition, { author, note, origin, planId, kind }) {
    const rec = this.record(id);
    const version = rec.revisions.reduce((m, r) => Math.max(m, r.version), 0) + 1;
    const rev = { version, at: new Date().toISOString(), author: String(author || 'manager').slice(0, 120), note: String(note || '').slice(0, 1000), origin, planId, kind, definition, hash: hash(definition) };
    rec.revisions.push(rev);
    rec.active = version;
    this.store.save(id, rec);
    return { version, hash: rev.hash };
  }

  /** Rollback = new revision with the definition of `toVersion` (0 = System Default copy). */
  rollback(id, toVersion, { author = 'manager', note } = {}) {
    const def = this.definitionAt(id, toVersion);
    const check = validateTemplate(def, this.catalog());
    if (!check.ok) throw Object.assign(new Error(`Version ${toVersion} is not valid with the current data catalog: ${check.issues.join('; ')}`), { kind: 'invalid' });
    return this.appendRevision(id, check.definition, { author, note: note || `Rollback to v${toVersion}`, origin: 'rollback', planId: null, kind: 'rollback' });
  }

  /** Reset = active pointer back to the System Default (revisions stay in history). */
  reset(id) {
    if (!this.systemDefaults().has(id)) throw Object.assign(new Error('Template has no System Default to reset to'), { kind: 'invalid' });
    const rec = this.record(id);
    rec.active = 0;
    this.store.save(id, rec);
    return { version: 0 };
  }

  /** Compact view of active templates for the native agent's context. */
  agentView() {
    return this.ids().map((id) => {
      const r = this.resolve(id);
      return { id, version: r.version, definition: r.definition };
    });
  }
}

module.exports = { TemplateRegistry, templateHash: hash };
