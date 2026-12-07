'use strict';

const crypto = require('node:crypto');

/**
 * Dynamic Skills (Core, product-neutral). Local-first, versioned guidance documents the Agent reads for a task.
 *
 * A Skill revision has four independently versioned parts — knowledge, instructions, workflow, output_template —
 * so a change to one part never silently re-versions the others. Every revision carries its sources (provenance
 * and verification freshness), a static package validation and, before activation, a before/after evaluation.
 * Activation (approve) and rollback are explicit Manager actions; a Skill never executes code, never grants
 * permissions and never declares a capability the product adapter does not support ("System Capability Required").
 * External research is data: it can only produce a draft revision; it never changes the active version.
 */

const PARTS = ['knowledge', 'instructions', 'workflow', 'output_template'];
const FRESH_YELLOW_DAYS = 90; // 3 months
const FRESH_RED_DAYS = 180; // 6 months
const FORBIDDEN_KEYS = ['permissions', 'tools', 'scripts', 'script', 'exec', 'command', 'commands', 'shell', 'hooks', 'mcpServers', 'endpoints', 'credentials', 'api_key', 'apiKey'];
const MAX_PART = 60000;
const DAY = 86400000;

const hash = (v) => crypto.createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex').slice(0, 16);
const tagged = (kind, message, extra = {}) => Object.assign(new Error(message), { kind, ...extra });

function normContent(raw = {}) {
  const out = {};
  for (const p of PARTS) {
    const v = raw[p];
    out[p] = typeof v === 'string' ? v.slice(0, MAX_PART) : '';
  }
  out.required_capabilities = Array.isArray(raw.required_capabilities) ? [...new Set(raw.required_capabilities.filter((c) => typeof c === 'string').map((c) => c.slice(0, 80)))].slice(0, 30) : [];
  return out;
}

/**
 * Source states. `verified_at` = when the Skill's claim was last confirmed against the source;
 * `reviewed_at` = when the source itself was last re-checked for changes (it may be newer than the verification).
 * Only a Manager review sets `verified` / `failed` / `superseded`; Agent research can only attach an assessment.
 */
const SOURCE_STATUS = ['verified', 'unverified', 'failed', 'superseded'];
const AGENT_ASSESSMENT = ['supports', 'contradicts', 'unreachable', 'superseded', 'not_used'];
const isoOrNull = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

function normSources(list = []) {
  return (Array.isArray(list) ? list : []).slice(0, 40).filter((s) => s && typeof s === 'object').map((s, i) => {
    const verified = isoOrNull(s.verified_at);
    const status = SOURCE_STATUS.includes(s.status) ? s.status : (verified ? 'verified' : 'unverified');
    return {
      id: String(s.id || `src${i + 1}`).slice(0, 40),
      kind: ['url', 'file', 'note', 'system'].includes(s.kind) ? s.kind : 'note',
      title: String(s.title || s.ref || '').slice(0, 300),
      ref: String(s.ref || '').slice(0, 2000),
      excerpt: typeof s.excerpt === 'string' ? s.excerpt.slice(0, 4000) : '',
      selected_by: s.selected_by === 'agent' ? 'agent' : (s.selected_by === 'system' ? 'system' : 'manager'),
      status: status === 'verified' && !verified ? 'unverified' : status,
      verified_at: verified,
      reviewed_at: isoOrNull(s.reviewed_at),
      superseded_by: typeof s.superseded_by === 'string' && s.superseded_by ? s.superseded_by.slice(0, 2000) : null,
      status_note: typeof s.status_note === 'string' ? s.status_note.slice(0, 500) : '',
      agent_assessment: AGENT_ASSESSMENT.includes(s.agent_assessment) ? s.agent_assessment : null,
      agent_note: typeof s.agent_note === 'string' ? s.agent_note.slice(0, 500) : '',
      trust: 'research_data', // never runtime authority
    };
  });
}

const sourceKey = (s) => `${s.kind}:${String(s.ref || s.title || '').trim().toLowerCase()}`.slice(0, 400);

/** Line diff (LCS) for preview: [{op:'=',' +',' -', text}]. */
function lineDiff(a, b) {
  const x = String(a || '').split(/\r?\n/);
  const y = String(b || '').split(/\r?\n/);
  if (x.length * y.length > 4_000_000) return [{ op: '-', text: `(${x.length} lines)` }, { op: '+', text: `(${y.length} lines)` }];
  const m = x.length; const n = y.length;
  const t = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = [];
  let i = 0; let j = 0;
  while (i < m && j < n) {
    if (x[i] === y[j]) { out.push({ op: '=', text: x[i] }); i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) { out.push({ op: '-', text: x[i++] }); } else { out.push({ op: '+', text: y[j++] }); }
  }
  while (i < m) out.push({ op: '-', text: x[i++] });
  while (j < n) out.push({ op: '+', text: y[j++] });
  return out;
}

class SkillRegistry {
  /**
   * @param {{ store, profile: { capabilities: () => string[], systemSkills: () => object[], evaluate?: (skillId, content) => object }, now?: () => number }} opts
   */
  constructor({ store, profile, now = () => Date.now() }) {
    this.store = store;
    this.profile = profile;
    this.now = now;
  }

  iso() { return new Date(this.now()).toISOString(); }

  /** Seeds the product's system Skills once (v1, approved, origin system). Manager revisions are never overwritten. */
  ensureSystem() {
    for (const s of this.profile.systemSkills()) {
      if (this.store.load(s.id)) continue;
      const content = normContent(s.content);
      const rec = { id: s.id, title: s.title, kind: 'reusable', plan_ref: null, task: s.task || null, created_at: this.iso(), active_version: 1, revisions: [] };
      rec.revisions.push(this.revision(rec, content, normSources(s.sources), { origin: 'system', author: 'system', note: 'Initial system Skill' }, 'approved'));
      rec.revisions[0].approved_at = s.verified_at || this.iso();
      rec.revisions[0].approved_by = 'system';
      this.store.save(s.id, rec);
    }
  }

  revision(rec, content, sources, provenance, status) {
    const prev = rec.revisions.length ? rec.revisions[rec.revisions.length - 1] : null;
    const parts = {};
    for (const p of PARTS) {
      const h = hash(content[p]);
      const before = prev && prev.parts ? prev.parts[p] : null;
      parts[p] = { rev: before ? (before.hash === h ? before.rev : before.rev + 1) : 1, hash: h };
    }
    const validation = this.validate(content, sources);
    return {
      version: rec.revisions.length + 1,
      status,
      content,
      parts,
      sources,
      provenance: { origin: provenance.origin, author: provenance.author || 'manager', note: String(provenance.note || '').slice(0, 500), research_task: provenance.research_task || null, plan_ref: provenance.plan_ref || null },
      validation,
      evaluation: null,
      content_hash: hash(content),
      created_at: this.iso(),
      approved_at: null,
      approved_by: null,
    };
  }

  /** Static package validation: structure, size, no execution / permission grants, supported capabilities only. */
  validate(content, sources = []) {
    const issues = [];
    const warnings = [];
    if (!content.instructions.trim()) issues.push('instructions: bắt buộc');
    const supported = new Set(this.profile.capabilities());
    const missing = content.required_capabilities.filter((c) => !supported.has(c));
    const all = PARTS.map((p) => content[p]).join('\n');
    for (const key of FORBIDDEN_KEYS) {
      if (new RegExp(`(^|[\\s"{,])${key}\\s*[:=]`, 'im').test(all)) issues.push(`Skill không được khai báo quyền/thực thi (${key}).`);
    }
    if (/```(?:bash|sh|powershell|cmd|python|js|javascript)\b/i.test(all)) issues.push('Skill không được chứa mã thực thi (khối mã script).');
    if (/https?:\/\/\S+/i.test(content.instructions) && !sources.length) warnings.push('Có URL trong hướng dẫn nhưng chưa khai báo nguồn.');
    const st = (k) => sources.filter((s) => s.status === k).length;
    if (st('failed')) warnings.push(`${st('failed')} nguồn lỗi (không truy cập được / mâu thuẫn).`);
    if (st('superseded')) warnings.push(`${st('superseded')} nguồn đã bị thay thế.`);
    if (st('unverified')) warnings.push(`${st('unverified')} nguồn chưa được xác minh.`);
    if (sources.some((s) => s.agent_assessment === 'contradicts')) warnings.push('Agent đánh giá có nguồn mâu thuẫn với nội dung đề xuất.');
    return { ok: issues.length === 0 && missing.length === 0, issues, warnings, capability_required: missing, checked_at: this.iso() };
  }

  load(id) {
    if (!this.seeded) { this.ensureSystem(); this.seeded = true; }
    const rec = this.store.load(id);
    if (!rec) throw tagged('unsupported', `Skill ${id} không tồn tại.`);
    return rec;
  }

  active(id) {
    const rec = this.load(id);
    const r = rec.revisions.find((x) => x.version === rec.active_version) || null;
    return { rec, revision: r };
  }

  /** A revision's sources with the Manager's source-review ledger applied (revisions themselves stay immutable). */
  effectiveSources(rec, revision) {
    const ledger = rec.source_ledger || {};
    return (revision ? revision.sources : []).map((s) => {
      const l = ledger[sourceKey(s)];
      if (!l) return { ...s, key: sourceKey(s) };
      return { ...s, key: sourceKey(s), status: l.status, verified_at: l.verified_at || s.verified_at, reviewed_at: l.reviewed_at || s.reviewed_at, superseded_by: l.superseded_by ?? s.superseded_by, status_note: l.note || s.status_note, reviewed_by: l.by || null };
    });
  }

  /**
   * Freshness keeps the approved thresholds (yellow ≥ 3 months, red ≥ 6 months) and is measured from the oldest
   * last-review of the active revision's *verified* sources (review falls back to verification). Failed,
   * superseded and unverified sources never make a Skill look fresh; they are reported separately.
   */
  freshness(rec) {
    const r = rec.revisions.find((x) => x.version === rec.active_version);
    const summary = { verified: 0, unverified: 0, failed: 0, superseded: 0 };
    if (!r) return { level: 'red', days: null, basis: null, basis_kind: null, oldest_verified_at: null, oldest_reviewed_at: null, sources: summary, unverified: true };
    const srcs = this.effectiveSources(rec, r);
    for (const s of srcs) summary[s.status] = (summary[s.status] || 0) + 1;
    const ok = srcs.filter((s) => s.status === 'verified');
    const oldest = (vals) => (vals.length ? [...vals].sort()[0] : null);
    const oldestVerified = oldest(ok.map((s) => s.verified_at).filter(Boolean));
    const oldestReviewed = oldest(ok.map((s) => s.reviewed_at || s.verified_at).filter(Boolean));
    const basis = oldestReviewed || r.approved_at || r.created_at;
    const days = Math.floor((this.now() - Date.parse(basis)) / DAY);
    return {
      level: days >= FRESH_RED_DAYS ? 'red' : days >= FRESH_YELLOW_DAYS ? 'yellow' : 'green',
      days, basis, basis_kind: oldestReviewed ? 'source_review' : 'approval',
      oldest_verified_at: oldestVerified, oldest_reviewed_at: oldestReviewed, sources: summary, unverified: ok.length === 0,
    };
  }

  /**
   * Manager source review (ledger, no new revision): verified (claim re-confirmed → verified_at = now), unverified,
   * failed (unreachable / contradicts the Skill) or superseded (replaced by `superseded_by`). Always stamps reviewed_at.
   */
  reviewSource(id, key, { status, note = '', superseded_by = null } = {}, author = 'manager') {
    const rec = this.load(id);
    if (!SOURCE_STATUS.includes(status)) throw tagged('unsupported', `Trạng thái nguồn không hợp lệ: ${status}`);
    const known = rec.revisions.some((r) => r.sources.some((s) => sourceKey(s) === key));
    if (!known) throw tagged('unsupported', 'Nguồn không thuộc Skill này.');
    if (status === 'superseded' && !superseded_by) throw tagged('unsupported', 'Nguồn bị thay thế cần ghi nguồn thay thế.');
    rec.source_ledger = rec.source_ledger || {};
    const prev = rec.source_ledger[key] || null;
    const at = this.iso();
    rec.source_ledger[key] = {
      status,
      reviewed_at: at,
      verified_at: status === 'verified' ? at : (prev ? prev.verified_at : null),
      superseded_by: status === 'superseded' ? String(superseded_by).slice(0, 2000) : null,
      note: String(note || '').slice(0, 500),
      by: author,
      history: [...(prev ? prev.history || [] : []), { status, at, by: author, note: String(note || '').slice(0, 200) }].slice(-50),
    };
    this.store.save(id, rec);
    return this.get(id);
  }

  list() {
    this.ensureSystem();
    return this.store.ids().map((id) => this.store.load(id)).filter(Boolean).map((rec) => {
      const r = rec.revisions.find((x) => x.version === rec.active_version);
      const pending = rec.revisions.filter((x) => x.status === 'draft').length;
      return { id: rec.id, title: rec.title, kind: rec.kind, plan_ref: rec.plan_ref, task: rec.task, active_version: rec.active_version, active_hash: r ? r.content_hash : null, drafts: pending, freshness: this.freshness(rec), capability_required: r ? r.validation.capability_required : [], origin: r ? r.provenance.origin : null };
    }).sort((a, b) => (a.kind === b.kind ? a.title.localeCompare(b.title) : a.kind === 'reusable' ? -1 : 1));
  }

  get(id) {
    this.ensureSystem();
    const rec = this.load(id);
    return {
      ...rec,
      freshness: this.freshness(rec),
      revisions: rec.revisions.map((r) => {
        const effective = this.effectiveSources(rec, r);
        // Source warnings follow the Manager's review ledger (B-55); issues / capability gate stay as validated.
        return { ...r, effective_sources: effective, validation: { ...r.validation, warnings: this.validate(r.content, effective).warnings } };
      }),
    };
  }

  /** Creates a new Skill (reusable, or Plan-specific with plan_ref) as an approved-pending draft v1. */
  create({ id, title, kind = 'reusable', plan_ref = null, task = null, content, sources = [], note = '' }, author = 'manager') {
    const sid = String(id || '').trim();
    if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(sid)) throw tagged('unsupported', 'Skill id: chữ thường, số, dấu gạch (2–61 ký tự).');
    if (this.store.load(sid)) throw tagged('conflict', `Skill ${sid} đã tồn tại.`);
    const rec = { id: sid, title: String(title || sid).slice(0, 200), kind: kind === 'plan' ? 'plan' : 'reusable', plan_ref: kind === 'plan' ? String(plan_ref || '').slice(0, 80) || null : null, task, created_at: this.iso(), active_version: null, revisions: [] };
    rec.revisions.push(this.revision(rec, normContent(content), normSources(sources), { origin: 'manager', author, note }, 'draft'));
    this.store.save(sid, rec);
    return this.get(sid);
  }

  /** Revision draft (Manager edit or Agent research result). Never touches the active version. */
  revise(id, { content, sources = null, note = '', origin = 'manager', research_task = null, plan_ref = null }, author = 'manager') {
    const rec = this.load(id);
    const base = rec.revisions.find((x) => x.version === rec.active_version) || rec.revisions[rec.revisions.length - 1];
    const merged = normContent({ ...base.content, ...(content || {}) });
    const srcs = sources === null ? base.sources : normSources(sources);
    if (hash(merged) === base.content_hash && JSON.stringify(srcs) === JSON.stringify(base.sources)) throw tagged('unsupported', 'Không có thay đổi so với phiên bản đang dùng.');
    const r = this.revision(rec, merged, srcs, { origin: origin === 'agent_research' ? 'agent_research' : 'manager', author, note, research_task, plan_ref }, 'draft');
    rec.revisions.push(r);
    this.store.save(id, rec);
    return { skill: this.get(id), version: r.version, diff: this.diff(id, r.version) };
  }

  diff(id, version, against = null) {
    const rec = this.load(id);
    const r = rec.revisions.find((x) => x.version === Number(version));
    const base = rec.revisions.find((x) => x.version === Number(against || rec.active_version)) || null;
    if (!r) throw tagged('unsupported', 'Phiên bản không tồn tại.');
    const parts = {};
    for (const p of PARTS) {
      const changed = !base || base.parts[p].hash !== r.parts[p].hash;
      parts[p] = { changed, rev: r.parts[p].rev, lines: changed ? lineDiff(base ? base.content[p] : '', r.content[p]) : [] };
    }
    return { skill: id, from: base ? base.version : null, to: r.version, parts, sources_added: r.sources.filter((s) => !base || !base.sources.some((b) => b.ref === s.ref && b.title === s.title)).map((s) => s.title || s.ref) };
  }

  /** Before/after evaluation with the product's deterministic evaluation cases (evidence before activation). */
  evaluate(id, version) {
    const rec = this.load(id);
    const r = rec.revisions.find((x) => x.version === Number(version));
    if (!r) throw tagged('unsupported', 'Phiên bản không tồn tại.');
    const base = rec.revisions.find((x) => x.version === rec.active_version) || null;
    const run = (content) => (this.profile.evaluate ? this.profile.evaluate(rec.task || rec.id, content) : { cases: [], passed: 0, total: 0 });
    const after = run(r.content);
    const before = base && base.version !== r.version ? run(base.content) : null;
    r.evaluation = { before, after, regression: before ? after.passed < before.passed : false, evaluated_at: this.iso(), content_hash: r.content_hash };
    this.store.save(id, rec);
    return r.evaluation;
  }

  /** Activation: explicit Manager approval of an exact content hash; requires validation + fresh evaluation without regression. */
  approve(id, version, contentHash, author = 'manager') {
    const rec = this.load(id);
    const r = rec.revisions.find((x) => x.version === Number(version));
    if (!r || r.status !== 'draft') throw tagged('unsupported', 'Chỉ duyệt được bản nháp.');
    if (r.content_hash !== contentHash) throw tagged('conflict', 'Nội dung đã thay đổi; xem lại diff trước khi duyệt.');
    if (r.validation.capability_required.length) throw tagged('unsupported', `System Capability Required: ${r.validation.capability_required.join(', ')}`, { capability_required: r.validation.capability_required });
    if (!r.validation.ok) throw tagged('unsupported', `Skill không hợp lệ: ${r.validation.issues.join('; ')}`);
    if (!r.evaluation || r.evaluation.content_hash !== r.content_hash) throw tagged('unsupported', 'Cần chạy đánh giá trước/sau trước khi kích hoạt.');
    if (r.evaluation.regression) throw tagged('unsupported', 'Đánh giá cho thấy bản mới kém hơn bản đang dùng; không kích hoạt.');
    for (const x of rec.revisions) if (x.status === 'approved') x.status = 'superseded';
    r.status = 'approved';
    r.approved_at = this.iso();
    r.approved_by = author;
    rec.active_version = r.version;
    this.store.save(id, rec);
    return this.get(id);
  }

  reject(id, version, reason = '') {
    const rec = this.load(id);
    const r = rec.revisions.find((x) => x.version === Number(version));
    if (!r || r.status !== 'draft') throw tagged('unsupported', 'Chỉ từ chối được bản nháp.');
    r.status = 'rejected';
    r.rejected_reason = String(reason).slice(0, 500);
    this.store.save(id, rec);
    return this.get(id);
  }

  /** Rollback = new approved revision copying an earlier one (history is never rewritten). */
  rollback(id, toVersion, author = 'manager') {
    const rec = this.load(id);
    const target = rec.revisions.find((x) => x.version === Number(toVersion));
    if (!target || !['approved', 'superseded'].includes(target.status)) throw tagged('unsupported', 'Chỉ rollback về phiên bản đã từng được duyệt.');
    if (target.version === rec.active_version) throw tagged('unsupported', 'Phiên bản này đang được dùng.');
    const r = this.revision(rec, target.content, target.sources, { origin: 'rollback', author, note: `Rollback về v${target.version}` }, 'approved');
    r.evaluation = target.evaluation;
    r.approved_at = this.iso();
    r.approved_by = author;
    r.rollback_of = target.version;
    for (const x of rec.revisions) if (x.status === 'approved') x.status = 'superseded';
    rec.revisions.push(r);
    rec.active_version = r.version;
    this.store.save(id, rec);
    return this.get(id);
  }

  /** What a task injects: the active revision (and its exact version/hash, recorded on the Plan). */
  forTask(id) {
    const { rec, revision } = this.active(id);
    if (!revision) throw tagged('unsupported', `Skill ${id} chưa có phiên bản được duyệt.`);
    return { skill: rec.id, title: rec.title, version: revision.version, hash: revision.content_hash, freshness: this.freshness(rec).level, content: revision.content };
  }
}

module.exports = { SkillRegistry, PARTS, lineDiff, FRESH_YELLOW_DAYS, FRESH_RED_DAYS, SOURCE_STATUS, sourceKey };
