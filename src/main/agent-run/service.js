'use strict';

/**
 * Agent Runs: one order of a person, carried out step by step with the business tools of the product adapter.
 *
 * The planner (local rules, a script in tests, later a model) only chooses the next step. Everything that protects data is
 * decided here and never by it: which websites, which prohibitions, what needs a confirmation, how often, and what happens
 * after a crash. What a tool read is data for the planner and changes none of that.
 */

const crypto = require('node:crypto');
const { RISKS, CONSTRAINTS, WRITE_EFFECTS, FINAL_STATES, violated, normalizeConstraints, screenContext, navigationTarget } = require('../../shared/agent-run-contract');
const { prohibitions, quantities, perWriter, monthShift, terms, isStop, isYes } = require('../../shared/voice-text');
const { focusAfter, resolveItems, resolveSites } = require('./resolve');
const { CORE_TOOLS } = require('./core-tools');
const { unsourced } = require('./sources');
const { withoutPrivate } = require('./privacy');
const { Proposals, cardTold } = require('./proposals');

const BUDGET = { max_steps: 24, max_depth: 2, max_minutes: 60 };
const SAME_CALL = 2; // times one call may run in one Run
const LISTS_KEPT = 5;
const TURNS_TOLD = 6; // earlier turns of the conversation a planner is told about
const TURNS_CHECKED = 60; // earlier turns whose numbers an answer may still use: a model session remembers more than it is told

/** What went wrong, for a person and for a model: never the address of a backend action or an IPC channel. */
const PLAIN = {
  timeout: 'SEO-OPS chưa trả lời kịp nên chưa đọc được dữ liệu.', offline: 'Mất kết nối tới SEO-OPS nên chưa đọc được dữ liệu.', provider_error: 'SEO-OPS đang lỗi nên chưa đọc được dữ liệu.',
  auth_required: 'SEO-OPS không còn nhận khóa kết nối này. Kiểm tra lại trong Cài đặt.', capability_required: 'SEO-OPS trên máy chủ chưa có chức năng này.', rate_limited: 'SEO-OPS đang giới hạn lượt gọi. Chờ một phút rồi thử lại.',
  cancelled: 'Đã dừng.', unexpected: 'Công cụ gặp lỗi nên bước này chưa xong.',
};
/** Kinds whose message SEO-OPS (or this file) wrote for people. */
const SAID = ['permission_denied', 'conflict', 'rejected', 'foundation_required', 'unreadable', 'run_constraint', 'out_of_scope', 'invalid_input', 'invalid_target', 'unknown_tool', 'repeated', 'needs_confirm', 'site_lost', 'not_allowed', 'run_closed'];
/** Kinds that say the order was refused before anything ran, by this file or by SEO-OPS. */
const REFUSED = ['run_constraint', 'out_of_scope', 'invalid_input', 'invalid_target', 'unknown_tool', 'repeated', 'needs_confirm', 'site_lost', 'not_allowed', 'run_closed'];

const tagged = (kind, message, extra = {}) => Object.assign(new Error(message), { kind, ...extra });
const copy = (v) => JSON.parse(JSON.stringify(v));
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
const sha = (v) => crypto.createHash('sha256').update(typeof v === 'string' ? v : stable(v)).digest('hex');
const newId = (prefix) => `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(8).toString('hex')}`;
const labels = (list) => list.map((c) => CONSTRAINTS[c].label).join(', ');

/** A Run is kept for good, so a key or password typed into an order is not. */
const withoutSecrets = (text) => String(text).replace(/\b(bearer\s+|sk-|(?:mật khẩu|password|token|api[ _-]?key|secret)\s*(?:là|is|[:=])\s*)[^\s,;]+/giu, '$1[đã ẩn]');

/** Undeclared effects count as writing: such a tool is never treated as harmless. */
const writes = (tool) => !Array.isArray(tool.effects) || tool.effects.some((e) => WRITE_EFFECTS.includes(e)) || RISKS.indexOf(tool.risk) > RISKS.indexOf('control') || !RISKS.includes(tool.risk);
/** Reading and opening a screen need no confirmation; everything else does. */
const needsConfirm = (tool) => writes(tool) || tool.effects.length > 0;

/** Every website an input names, however deep (weights, navigation parameters). */
function namedSites(value, key = '') {
  if (Array.isArray(value)) return value.flatMap((v) => namedSites(v, key));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => namedSites(v, k));
  return /^((?:[a-z]+_)*site_ids?|siteIds?|site)$/.test(key) && value !== '' && value != null ? [Number(value)] : [];
}

/** What the server says about the Run itself (P17). */
const RUN_CODES = { run_constraint: 'run_constraint', run_constraint_invalid: 'run_constraint', run_scope: 'out_of_scope', run_parent: 'not_allowed', run_level: 'not_allowed', run_action_not_allowed: 'not_allowed', run_token_required: 'not_allowed', run_invalid: 'not_allowed', run_closed: 'run_closed', run_expired: 'run_closed', agent_runs_off: 'run_closed', agent_runs_unavailable: 'capability_required', action_invalid: 'invalid_input', action_void: 'run_closed', manager_lost: 'permission_denied', manager_key_required: 'not_allowed' };

/** An answer of SEO-OPS that is not a success, as an error with a kind. */
function backendError(res) {
  const e = (res.body && res.body.error) || {};
  const code = e.code || null;
  const kind = RUN_CODES[code] ? RUN_CODES[code]
    : code === 'workflow_unavailable' || code === 'unknown_action' || (res.status === 404 && !code) ? 'capability_required'
      : { 401: 'auth_required', 403: 'permission_denied', 409: 'conflict', 423: 'foundation_required', 429: 'rate_limited' }[res.status] || (res.status >= 500 ? 'provider_error' : 'rejected');
  const said = typeof e.message === 'string' && e.message ? e.message.slice(0, 500) : null;
  const message = code === 'run_constraint_invalid' ? 'SEO-OPS chưa hiểu điều cấm của yêu cầu này nên không làm.' : kind === 'run_constraint' ? 'SEO-OPS không làm vì trái với điều bạn đã dặn.' : kind === 'permission_denied' ? `Bạn không còn quyền với phần này trên SEO-OPS.${said ? ` ${said}` : ''}` : said || 'SEO-OPS không nhận yêu cầu này.';
  return tagged(kind, code === 'run_level' ? 'SEO-OPS trên máy chủ chưa bật phần cho Agent đề xuất ghi, hoặc cuộc trao đổi này chỉ được đọc. Không có gì được ghi.' : message, { code, status: res.status });
}

function plainError(err) {
  const kind = err && err.kind && (PLAIN[err.kind] || SAID.includes(err.kind)) ? err.kind : 'unexpected';
  return { kind, code: (err && err.code) || null, status: (err && err.status) || null, message: SAID.includes(kind) ? String(err.message).slice(0, 700) : PLAIN[kind], ...(err && err.constraints ? { constraints: err.constraints } : {}) };
}

class AgentRunService {
  /**
   * @param {{ tools: () => object[], planner: {id, next}, sites: () => {site_id, domain}[], profileId: () => string|null,
   *   stores: (profile: string) => import('./store').RunStore, call: (workflow, action, method, data, options) => Promise<{status, body}>,
   *   server?: import('./server-run').ServerRuns (the Run as SEO-OPS keeps it; without it every call goes out as `call`), emit?: (event) => void, now?: () => Date, log?: (message) => void }} deps
   */
  constructor({ tools, planner, sites, profileId, stores, call, server = null, emit = () => {}, now = () => new Date(), log = (m) => console.error(m) }) {
    Object.assign(this, { tools: () => [...tools(), ...CORE_TOOLS], planner, sites, profileId, stores, call, server, emit, now, log });
    this.rosters = new Map(); // profile → { at, names }
    this.proposals = new Proposals(this, backendError);
    this.active = new Map(); // run_id → { run, db, controller, cancelled, writing, promise }
    this.recovered = new Set(); // profiles whose interrupted Runs were settled since the app opened
  }

  // ---- reads ----------------------------------------------------------------------------------------------------------

  catalog() {
    return this.tools().map((t) => ({ id: t.id, title: t.title, description: t.description, input: t.inputDoc, scope: t.scope, risk: t.risk, effects: Array.isArray(t.effects) ? [...t.effects] : null, mode: t.mode, views: [...(t.views || [])] }));
  }

  list({ limit = 50, threadId = null } = {}) {
    const db = this.db();
    return db.all().map((r) => this.live(r)).filter((r) => !threadId || r.thread_id === threadId).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, limit).map(copy);
  }

  get(runId) { return copy(this.load(runId).run); }

  /** What a step returned: { run_id, step_id, tool, saved_at, data }. */
  result(runId, stepId) {
    const { run, db } = this.load(runId);
    const step = run.steps.find((s) => s.id === stepId);
    const r = step && step.result_ref ? db.result(runId, stepId) : null;
    if (!r) throw tagged('not_found', 'Bước này không có kết quả đã lưu.');
    return r;
  }

  live(run) { const e = this.active.get(run.run_id); return e ? e.run : run; }

  load(runId) {
    const db = this.db();
    const stored = db.load(runId);
    if (!stored) throw tagged('not_found', 'Không tìm thấy yêu cầu này trên máy.');
    return { db, run: this.live(stored) };
  }

  db() {
    const profile = this.profileId();
    if (!profile) throw tagged('offline', 'Chưa kết nối SEO-OPS.');
    const db = this.stores(profile);
    if (!this.recovered.has(profile)) { this.recovered.add(profile); this.recover(db); }
    return db;
  }

  /**
   * First look after the app opened: nothing can still be running. A step that only read may simply run again. One that was
   * writing has an unknown result and is never sent again by itself. A confirmation given or asked before counts no more.
   */
  recover(db) {
    for (const run of db.all()) {
      if (!['running', 'waiting_approval', 'waiting_external'].includes(run.state) || this.active.has(run.run_id)) continue;
      let unknown = false;
      for (const s of run.sends || []) if (s.state === 'waiting') s.state = 'not_sent';
      for (const s of run.steps) {
        if (s.state === 'running' && s.writes) { s.state = 'unknown'; s.error = plainError(tagged('conflict', 'Ứng dụng đóng đúng lúc đang ghi nên chưa rõ đã ghi hay chưa.')); unknown = true; } else if (['running', 'waiting_approval'].includes(s.state)) s.state = 'pending';
        if (s.state !== 'done') s.confirm = null;
      }
      run.state = unknown ? 'needs_reconcile' : 'interrupted';
      try { db.save(run); } catch (err) { this.log(`[agent-run] recover ${run.run_id}: ${err.message}`); }
    }
  }

  // ---- orders ---------------------------------------------------------------------------------------------------------

  /** A new order. With `parent_run_id`: the same order again, or a follow-up, under the same websites and prohibitions. */
  start(req) {
    const db = this.db();
    const parent = req.parent_run_id ? this.load(req.parent_run_id).run : null;
    return this.create({ ...req, text: req.text || (parent && parent.goal) || '' }, parent, db);
  }

  /** The next sentence of a conversation: a child Run. "Dừng" stops what is going on instead. */
  reply(runId, req) {
    const { run, db } = this.load(runId);
    if (isStop(req.text) && !FINAL_STATES.includes(run.state)) {
      // "Dừng lại, chưa giao cho ai": what is forbidden from now on is kept for the rest of the conversation.
      run.constraints = normalizeConstraints([...run.constraints, ...prohibitions(req.text).constraints]);
      return this.cancel(runId);
    }
    // A typed or spoken yes never confirms, and it must not throw the waiting card away either.
    if (run.state === 'waiting_approval' && isYes(req.text)) throw tagged('needs_button', 'Lời đồng ý gõ hoặc nói ở đây chưa phải là xác nhận nên chưa ghi gì. Đọc thẻ đang chờ rồi bấm nút trên thẻ.');
    return this.create({ provider: run.provider, ...req }, run, db);
  }

  create(req, parent, db) {
    const text = withoutSecrets(String(req.text || '').trim());
    if (!text) throw tagged('invalid_input', 'Yêu cầu đang trống.');
    const stop = isStop(text);
    if (parent && !stop && this.active.has(parent.run_id)) throw tagged('busy', 'Yêu cầu trước đang chạy. Đợi xong hoặc bấm Dừng rồi nói tiếp.');
    const connected = this.sites();
    const screen = screenContext(req.screen_context, { siteIds: connected.map((s) => s.site_id) });
    const sites = this.scopeSites(parent, connected, screen);

    // Read from the words themselves, before any planner sees them. They only add to what is already forbidden.
    const said = prohibitions(text);
    const half = parent && parent.unclear_order && !said.constraints.length ? ['simulate_only'] : [];
    const constraints = normalizeConstraints([...(parent ? parent.constraints : []), ...normalizeConstraints(req.constraints), ...said.constraints, ...half]);
    // The numbers of a phone or an account are not quantities of the order; they would also go out in pieces.
    const open = withoutPrivate(text).replace(/\[đã ẩn [^\]]*\]/gu, '…');
    const heard = { ...quantities(open), terms: terms(open) };
    const before = parent ? parent.scope : { month: screen.month, params: {} };
    const month = this.monthOf(heard.month, before.month, monthShift(text));
    const per = perWriter(text);

    const run = {
      run_id: newId('run'), parent_run_id: parent ? parent.run_id : null, root_run_id: null, depth: parent ? parent.depth : 0, thread_id: parent ? parent.thread_id : newId('thr'),
      actor: { profile_id: this.profileId() },
      goal: text, input_mode: req.input_mode === 'voice' ? 'voice' : 'text',
      previous: parent ? { goal: parent.goal, question: parent.state === 'waiting_input' ? parent.question : null, answer: parent.answer } : null,
      scope: { sites: sites.map((s, i) => ({ n: i + 1, site_id: s.site_id, domain: s.domain })), month: month.month, month_note: month.note || null, params: { ...before.params, ...(per ? { articles_per_writer: per } : {}) }, screen },
      constraints, heard, unclear_order: said.unclear,
      budget: { ...BUDGET }, used: { steps: 0, ms: 0 }, state: 'running',
      steps: [], lists: parent ? copy(parent.lists) : [], focus: parent ? focusAfter(parent) : { site_id: null, last_site_id: null, item: null, from_step: null }, references: [],
      // Codes of people (privacy.js) live as long as the conversation. `sends`: what left this machine for a model, and when.
      people: parent ? copy(parent.people || []) : [], sends: [], review_send: req.review_send === true,
      answer: null, question: null, error: null, provider: req.provider || null, engine: null, server: null, row_version: 0, created_at: this.now().toISOString(), updated_at: null,
    };
    run.root_run_id = parent ? parent.root_run_id : run.run_id;

    if (stop) {
      const going = [...this.active.values()].filter((e) => e.db === db).map((e) => e.run.run_id);
      going.forEach((id) => this.cancel(id));
      return this.close(run, db, 'completed', { answer: going.length ? 'Đã dừng việc đang chạy.' : 'Không có việc nào đang chạy.' }, parent);
    }
    if (said.unclear) return this.close(run, db, 'waiting_input', { question: 'Câu này có hai lần phủ định nên tôi chưa rõ bạn cho phép hay cấm. Tôi chưa làm gì. Bạn nói lại rõ một ý, ví dụ "chưa giao cho ai". Nếu câu sau vẫn không nói rõ, tôi chỉ lập thử và không ghi gì.' }, parent);
    if (said.lift.length) {
      const held = said.lift.filter((c) => constraints.includes(c));
      return this.close(run, db, 'completed', { answer: held.length ? `Điều cấm "${labels(held)}" vẫn giữ nguyên trong cuộc trao đổi này và tôi chưa làm gì. Muốn bỏ, bạn mở một yêu cầu mới, nói rõ việc cần làm, rồi tự bấm xác nhận khi tôi hỏi.` : `Cuộc trao đổi này không có điều cấm "${labels(said.lift)}". Tôi chưa làm gì. Bạn nói việc cần làm; việc có ghi dữ liệu luôn chờ bạn bấm xác nhận.` }, parent);
    }
    const which = resolveSites({ text, sites: run.scope.sites, lists: run.lists, focus: run.focus, screen });
    const rows = which.question ? { references: [], question: null } : resolveItems({ text, lists: run.lists, focus: run.focus, screen });
    run.references = [...which.references, ...rows.references];
    if (which.among) run.site_among = which.among;
    const one = [...new Set(which.references.filter((r) => !r.excluded).map((r) => r.site_id))];
    if (one.length === 1) this.about(run, one[0], null);
    if (rows.references.length === 1) {
      const [r] = rows.references;
      run.focus = { ...run.focus, ...(r.site_id && !one.length ? { site_id: r.site_id, last_site_id: r.site_id } : {}), item: { ...r.item, label: r.label, site_id: r.site_id } };
    }
    const question = which.question || rows.question || month.question;
    if (question) return this.close(run, db, 'waiting_input', { question }, parent);

    this.persist(run, db);
    this.answered(parent, run, db);
    this.drive({ run, db });
    return copy(run);
  }

  /** Websites of the connection, first the ones of the parent; the order on screen is kept so numbers agree with it. */
  scopeSites(parent, connected, screen) {
    if (!connected.length) throw tagged('permission_denied', 'Khóa kết nối này không có website nào.');
    if (parent) {
      const kept = parent.scope.sites.filter((s) => connected.some((c) => c.site_id === s.site_id));
      if (!kept.length) throw tagged('permission_denied', 'Bạn không còn quyền với các website của yêu cầu trước.');
      return kept;
    }
    const shown = screen.visible_list && /^(web)?sites?$/.test(screen.visible_list.kind || '') ? screen.visible_list.items.map((x) => x.site_id) : [];
    const at = (s) => { const i = shown.indexOf(s.site_id); return i < 0 ? shown.length : i; };
    return [...connected].sort((a, b) => at(a) - at(b));
  }

  /**
   * { month, note?, question? }. "Tháng 2" without a year is the month already talked about when that is the same one,
   * otherwise the next one to come, and the answer says so (`note`). When the last one is nearer it may be either: asked.
   */
  monthOf(said, before, shift = null) {
    const now = this.now();
    const at = (k) => { const d = new Date(now.getFullYear(), now.getMonth() + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
    const text = (m) => `tháng ${m.slice(5)}/${m.slice(0, 4)}`;
    if (!said) return shift === null ? { month: before || null } : { month: at(shift), note: `Tôi hiểu là ${text(at(shift))}.` };
    const mm = String(said.month).padStart(2, '0');
    if (said.year) return { month: `${said.year}-${mm}` };
    if (before && before.endsWith(`-${mm}`)) return { month: before };
    const ahead = (said.month - (now.getMonth() + 1) + 12) % 12;
    const next = at(ahead);
    return ahead <= 6 ? { month: next, note: `Tôi hiểu là ${text(next)}.` } : { month: null, question: `Bạn muốn nói ${text(at(ahead - 12))} hay ${text(next)}?` };
  }

  /** The website the conversation is about now. `last_site_id` outlives a step about several websites ("website vừa rồi"). */
  about(run, siteId, step) { run.focus = { site_id: siteId, last_site_id: siteId || run.focus.last_site_id || null, item: null, from_step: step }; }

  close(run, db, state, patch, parent) {
    Object.assign(run, patch, { state });
    this.persist(run, db);
    this.answered(parent, run, db);
    return copy(run);
  }

  /**
   * The question of the parent is answered by this Run, so it waits no longer. A confirmation it was waiting for is void:
   * the person went on to something else, and an old card must never be what runs later.
   */
  answered(parent, run, db) {
    if (parent && parent.state === 'waiting_approval') {
      parent.answer = 'Bạn ra yêu cầu mới nên việc chờ xác nhận này đã bỏ. Chưa ghi gì.';
      this.stopped(parent);
      this.persist(parent, db);
      this.ended(parent);
    }
    if (!parent || parent.state !== 'waiting_input') return;
    parent.state = 'completed';
    parent.answered_by = run.run_id;
    this.persist(parent, db);
  }

  // ---- decisions of the person ------------------------------------------------------------------------------------------

  /** Only for exactly the action on the card. The preview is read again before anything runs; if it changed, it waits again. */
  confirm(runId, stepId, actionHash) {
    const { run, db } = this.load(runId);
    const step = run.steps.find((s) => s.id === stepId);
    if (this.proposals.busy.has(runId)) throw tagged('busy', 'Đang lập lại bản xem trước. Chờ xong rồi xác nhận.');
    if (this.active.has(runId) || run.state !== 'waiting_approval' || !step || step.state !== 'waiting_approval' || !step.confirm) throw tagged('conflict', 'Việc này không còn chờ xác nhận.');
    if (actionHash !== step.confirm.action_hash) throw tagged('stale_confirm', 'Nội dung đã khác với bản bạn xem. Xem lại rồi xác nhận.');
    step.state = 'pending';
    run.state = 'running';
    this.persist(run, db);
    this.drive({ run, db, approved: { stepId, hash: actionHash } });
    return copy(run);
  }

  /** Writes SEO-OPS keeps as a proposal: another choice, and taking a finished one back. See proposals.js. */
  select(runId, stepId, keys) { return this.proposals.select(runId, stepId, keys); }

  undo(runId, stepId) { return this.proposals.undo(runId, stepId); }

  confirmUndo(runId, stepId, hash) { return this.proposals.confirmUndo(runId, stepId, hash); }

  checkUndo(runId, stepId) { return this.proposals.checkUndo(runId, stepId); }

  dropUndo(runId, stepId) { return this.proposals.dropUndo(runId, stepId); }

  /** Reads stop at once. A write that is already on its way is waited for, so that its result is known. */
  cancel(runId) {
    const { run, db } = this.load(runId);
    const entry = this.active.get(runId);
    if (entry) {
      entry.cancelled = true;
      if (!entry.writing) entry.controller.abort();
      return copy(run);
    }
    if (FINAL_STATES.includes(run.state)) return copy(run);
    this.stopped(run);
    this.persist(run, db);
    this.ended(run);
    return copy(run);
  }

  stopped(run) {
    for (const s of run.sends || []) if (s.state === 'waiting') s.state = 'not_sent';
    for (const s of run.steps) if (['pending', 'running', 'waiting_approval'].includes(s.state)) { s.state = 'cancelled'; s.confirm = null; }
    run.state = 'cancelled';
    if (!run.answer) run.answer = this.stopText(run);
  }

  /** What was done and what was not when the person said stop. */
  stopText(run) {
    const names = (list) => [...new Set(list.map((s) => s.title || 'một bước'))].join(', ');
    const done = run.steps.filter((s) => s.state === 'done');
    const left = run.steps.filter((s) => s.state === 'cancelled');
    const wrote = done.filter((s) => s.writes);
    const unsure = run.steps.filter((s) => s.state === 'unknown');
    return ['Đã dừng.', ...(done.length ? [`Đã xong: ${names(done)}.`] : ['Chưa xong bước nào.']), ...(left.length ? [`Chưa làm: ${names(left)}.`] : []),
      unsure.length ? `Chưa rõ đã ghi hay chưa: ${names(unsure)}. Kiểm tra trên màn hình liên quan.` : wrote.length ? `Đã ghi vào SEO-OPS: ${names(wrote)}.` : 'Chưa ghi gì vào SEO-OPS.'].join(' ');
  }

  /**
   * After the app was closed, or after the provider failed between two steps: what is done stays done. Steps that did not
   * finish run again; a write of unknown result is looked up first.
   */
  resume(runId) {
    const { run, db } = this.load(runId);
    if (this.active.has(runId)) return copy(run);
    if (!['interrupted', 'needs_reconcile', 'paused'].includes(run.state) && !(run.state === 'failed' && run.error && !db.all().some((r) => r.parent_run_id === runId))) throw tagged('conflict', 'Yêu cầu này không có gì để làm tiếp.');
    for (const s of run.steps.filter((x) => x.state === 'unknown')) {
      const tool = this.tools().find((t) => t.id === s.tool);
      if (tool && (typeof tool.reconcile === 'function' || (tool.propose && s.proposal))) continue;
      if (!tool || tool.idempotency !== true) throw tagged('needs_reconcile', 'Chưa rõ việc này đã ghi hay chưa nên không tự làm lại. Mở màn hình liên quan để kiểm tra, rồi ra yêu cầu mới nếu cần.');
      s.state = 'pending'; // the same key again: SEO-OPS answers with what it already did. The person confirms again first.
    }
    Object.assign(run, { state: 'running', error: null });
    this.persist(run, db);
    this.drive({ run, db });
    return copy(run);
  }

  // ---- running ----------------------------------------------------------------------------------------------------------

  /** Resolves when nothing of this Run is going on any more (tests, shutdown). */
  async settled(runId) { const e = this.active.get(runId); if (e) await e.promise; return this.get(runId); }

  drive({ run, db, approved = null }) {
    const entry = { run, db, approved, controller: new AbortController(), cancelled: false, writing: false };
    this.active.set(run.run_id, entry);
    entry.promise = Promise.resolve().then(() => this.loop(entry)).catch((err) => this.log(`[agent-run] ${run.run_id}: ${err && err.message}`)).finally(() => { if (this.active.get(run.run_id) === entry) this.active.delete(run.run_id); });
  }

  async loop(entry) {
    const { run, db } = entry;
    const began = this.now().getTime();
    const usedBefore = run.used.ms;
    const end = (state, patch = {}) => {
      run.used.ms = usedBefore + this.now().getTime() - began;
      Object.assign(run, patch);
      if (state === 'cancelled') this.stopped(run); else run.state = state;
      // Out of the active list before the news goes out: the person may answer or confirm at once.
      this.active.delete(run.run_id);
      this.persist(run, db);
      this.ended(run);
    };
    try {
      for (;;) {
        if (run.steps.some((s) => s.state === 'unknown') && !(await this.reconcile(entry))) { end('needs_reconcile'); return; }
        if (entry.cancelled) { end('cancelled'); return; }
        const waiting = run.steps.find((s) => s.state === 'pending');
        if (waiting) {
          const state = await this.runStep(entry, waiting); // eslint-disable-line no-await-in-loop -- one step at a time
          if (state === 'waiting_approval') { end('waiting_approval'); return; }
          continue;
        }
        const over = run.steps.length >= run.budget.max_steps ? `${run.budget.max_steps} bước` : usedBefore + this.now().getTime() - began >= run.budget.max_minutes * 60000 ? `${run.budget.max_minutes} phút` : null;
        if (over) { end('completed_with_errors', { answer: `Đã dừng vì hết giới hạn ${over} của một yêu cầu. Phần đã làm vẫn được giữ ở trên.` }); return; }
        const next = await this.untilStopped(entry, this.planner.next({
          run: copy(run), tools: this.catalog(), observations: this.observations(run, db), history: this.history(run, db), signal: entry.controller.signal, act: (tool, input) => this.act(entry, tool, input), privacy: this.privacy(entry),
        }));
        await entry.acting; // a planner that left while its last step was still going on
        if (entry.cancelled) { end('cancelled'); return; }
        if (next && next.by) this.engine(run, next.by);
        // A planner that takes several steps in one turn leaves what has to be settled first in the record.
        if (run.steps.some((s) => s.state === 'waiting_approval')) { end('waiting_approval'); return; }
        if (run.steps.some((s) => s.state === 'unknown')) continue;
        if (next && next.type === 'final') { end(this.unfinished(run) ? 'completed_with_errors' : 'completed', { answer: this.withMonth(run, this.honest(run, this.sourced(run, db, String(next.text || '').slice(0, 20000)))) }); return; }
        if (next && next.type === 'ask' && next.text) { end('waiting_input', { question: String(next.text).slice(0, 4000) }); return; }
        if (!next || next.type !== 'call' || typeof next.tool !== 'string') throw tagged('invalid_plan', 'Bộ lập bước trả lời sai dạng.');
        this.addStep(run, next);
        this.persist(run, db);
      }
    } catch (err) {
      if (err && err.code === 'row_version') throw err; // someone else owns the record now; writing over it is the one wrong answer
      if (entry.cancelled) { end('cancelled'); return; }
      this.log(`[agent-run] ${run.run_id}: ${(err && err.message) || err}`);
      end('failed', { error: { kind: (err && err.kind) || 'unexpected', message: (err && err.plain) || 'Agent gặp lỗi nên yêu cầu này chưa xong. Thử lại sau.' } });
    } finally { entry.closed = true; }
  }

  // ---- what leaves for a model (privacy.js) -------------------------------------------------------------------------------

  privacy(entry) {
    const { run, db } = entry;
    return {
      roster: () => this.roster(run, db),
      keep: (people) => { run.people = copy(people); },
      send: (m) => this.outgoing(entry, m),
    };
  }

  /** Names of the staff, read again after ten minutes. It fails when they cannot be read: then nothing is sent. */
  async roster(run, db) {
    const profile = run.actor.profile_id;
    const kept = this.rosters.get(profile);
    if (kept && this.now().getTime() - kept.at < 10 * 60000) return kept.names;
    const args = ['planning', 'settings', 'GET', { month: run.scope.month || this.now().toISOString().slice(0, 7) }];
    const res = await (this.server ? this.server.read(run, this.serverParent(run, db), args, {}) : this.call(...args, {}));
    const writers = res && res.status >= 200 && res.status < 300 && res.body && res.body.capacity && res.body.capacity.writers;
    if (!Array.isArray(writers)) throw tagged('unreadable', 'Chưa đọc được danh sách nhân sự.');
    const names = writers.map((w) => String((w && w.name) || '')).filter(Boolean);
    this.rosters.set(profile, { at: this.now().getTime(), names });
    return names;
  }

  /** Keeps the exact text of one message to a model; with `review_send` it goes out only after the person let it. */
  async outgoing(entry, { provider, context = null, text, hidden = {}, dropped = [] }) {
    const { run, db } = entry;
    const n = run.sends.length + 1;
    db.saveResult(run.run_id, `send${n}`, { run_id: run.run_id, n, provider, context, text, hidden, dropped });
    const row = { n, at: this.now().toISOString(), chars: text.length + (context || '').length, hidden, dropped: dropped.slice(0, 50), state: run.review_send ? 'waiting' : 'sent' };
    run.sends.push(row);
    this.persist(run, db);
    if (!run.review_send) return;
    await this.untilStopped(entry, new Promise((resolve) => { entry.letGo = { n, resolve }; }));
    Object.assign(row, { state: 'sent', at: this.now().toISOString() });
    this.persist(run, db);
  }

  /** The person read message `n` and lets it go. */
  allowSend(runId, n) {
    const { run } = this.load(runId);
    const entry = this.active.get(runId);
    if (!entry || !entry.letGo || entry.letGo.n !== n) throw tagged('conflict', 'Nội dung này không còn chờ gửi.');
    const { resolve } = entry.letGo;
    entry.letGo = null;
    resolve();
    return copy(run);
  }

  /** Exactly what was, or is about to be, sent: { n, provider, context, text, hidden, dropped }. */
  sent(runId, n) {
    const { db } = this.load(runId);
    const r = db.result(runId, `send${n}`);
    if (!r) throw tagged('not_found', 'Không còn bản lưu của lần gửi này.');
    return r;
  }

  /** One step for a planner whose model calls the tools itself: the same record, checks and limits, one step at a time. */
  act(entry, toolId, input) {
    const { run, db } = entry;
    const one = async () => {
      if (entry.closed || entry.cancelled) throw tagged('cancelled', PLAIN.cancelled);
      const refuse = (summary) => ({ step: null, tool: toolId, state: 'refused', summary, error: { kind: 'stopped', message: summary }, list: null, data: null });
      if (run.steps.some((s) => ['waiting_approval', 'unknown'].includes(s.state))) return refuse('Có việc đang chờ người dùng nên không làm thêm bước nào. Dừng lại.');
      if (run.steps.length >= run.budget.max_steps) return refuse(`Đã hết ${run.budget.max_steps} bước của yêu cầu này. Trả lời bằng những gì đã có.`);
      this.addStep(run, { tool: toolId, input });
      const step = run.steps.at(-1);
      this.persist(run, db);
      await this.runStep(entry, step);
      if (entry.cancelled) entry.controller.abort(); // a stop waited for a write; nothing more follows it
      return step.state === 'waiting_approval' ? { step: step.id, tool: step.tool, state: step.state, summary: '', error: null, list: null, data: null } : this.observations(run, db).at(-1);
    };
    const mine = (entry.acting || Promise.resolve()).then(one);
    entry.acting = mine.catch(() => {});
    return mine;
  }

  /** Which provider chose the steps, how long it took and how often its answer had to be asked for again. */
  engine(run, by) {
    const e = run.engine || { provider: by.provider, transport: by.transport, model: null, turns: 0, repairs: 0, ms: 0, usage: null };
    const a = e.usage; const b = by.usage;
    const usage = a && b ? { input: a.input + b.input, output: a.output + b.output, cached: a.cached + b.cached, limits: { ...a.limits, ...b.limits } } : b || a;
    run.engine = { ...e, model: by.model || e.model, turns: e.turns + (by.turns || 0), repairs: e.repairs + (by.repairs || 0), ms: e.ms + (by.ms || 0), usage };
  }

  /** An answer that leaves out what could not be read gets that said by code: a read error must never look like a gap. */
  honest(run, text) {
    if (/(?:chưa|không) đọc được/iu.test(text)) return text;
    const done = (s) => run.steps.slice(run.steps.indexOf(s) + 1).some((x) => x.tool === s.tool && x.state === 'done');
    const failed = run.steps.filter((s) => s.state === 'failed' && !done(s)).map((s) => s.title || 'một bước');
    const names = [...new Set([...run.steps.flatMap((s) => (s.state === 'done' ? s.unread || [] : [])), ...failed])];
    return names.length ? `${text}\n\nChưa đọc được: ${names.join(', ')}. Đây là lỗi đọc dữ liệu, không phải là thiếu.` : text;
  }

  /** A number nobody read is named under the answer, so it is never taken for data. */
  sourced(run, db, text) {
    const before = this.history(run, db, TURNS_CHECKED);
    const told = before.flatMap((h) => h.steps.filter((s) => s.result_ref).map((s) => this.earlier(run, s.result_ref))).filter(Boolean).map((r) => r.data);
    const odd = unsourced(text, {
      results: [...this.observations(run, db).map((o) => [o.data, o.summary]), ...told, ...run.lists], sites: run.scope.sites,
      said: [run.goal, JSON.stringify(run.scope.params), ...before.flatMap((h) => [h.goal, ...h.steps.flatMap((s) => [s.summary, ...(s.card ? s.card.items.flatMap((i) => [i.name, i.reason]) : [])])])],
    });
    if (run.engine) run.engine.unsourced = odd;
    return odd.length ? `${text}\n\nSố chưa đối chiếu được với dữ liệu đã đọc: ${odd.slice(0, 12).join('; ')}. Hãy dùng số trong bảng kết quả.` : text;
  }

  /** How a month without a year was understood is always told, whether or not the planner did. */
  withMonth(run, text) {
    const { month, month_note: note } = run.scope;
    if (!note || !run.steps.some((s) => s.state === 'done')) return text;
    const [y, m] = month.split('-');
    return new RegExp(`(?:^|\\D)0?${Number(m)}(?:/| năm )${y}`).test(text) ? text : `${note}\n\n${text}`;
  }

  /** The turns before this one in the same conversation, oldest first. Summaries only; a full result is read by its ref. */
  history(run, db, most = TURNS_TOLD) {
    const out = [];
    for (let id = run.parent_run_id; id && out.length < most;) {
      const r = db.load(id);
      if (!r || r.thread_id !== run.thread_id) break;
      out.unshift({ run_id: r.run_id, goal: r.goal, answer: r.answer, question: r.question, state: r.state, steps: r.steps.map((s) => ({ tool: s.tool, state: s.state, summary: s.summary || (s.error && s.error.message) || '', result_ref: s.result_ref, saved_at: s.done_at || null, ...(cardTold(s) ? { card: cardTold(s) } : {}) })) });
      id = r.parent_run_id;
    }
    return out;
  }

  /** A result of this conversation by its ref, for the same connection only. */
  earlier(run, ref) {
    const db = this.stores(run.actor.profile_id);
    const [id, stepId] = String(ref).split('/');
    const r = db.load(id);
    const step = r && r.thread_id === run.thread_id ? r.steps.find((s) => s.id === stepId && s.result_ref) : null;
    const saved = step && db.result(id, stepId);
    return saved ? { ...saved, summary: step.summary, list: (r.lists || []).find((l) => l.list_id === `${id}/${stepId}`) || null } : null;
  }

  /** A stop does not wait for a planner or a tool that never looks at the signal. */
  untilStopped(entry, promise) {
    const { signal } = entry.controller;
    if (signal.aborted) { Promise.resolve(promise).catch(() => {}); return Promise.reject(tagged('cancelled', PLAIN.cancelled)); }
    let stop;
    const stopped = new Promise((_resolve, reject) => { stop = () => reject(tagged('cancelled', PLAIN.cancelled)); signal.addEventListener('abort', stop, { once: true }); });
    return Promise.race([promise, stopped]).finally(() => signal.removeEventListener('abort', stop));
  }

  /** A step that failed or was refused and was not made good by a later one of the same tool. */
  unfinished(run) { return run.steps.some((s, i) => ['failed', 'refused', 'unknown'].includes(s.state) && !run.steps.slice(i + 1).some((x) => x.tool === s.tool && x.state === 'done')); }

  addStep(run, { tool: toolId, input }) {
    const tool = this.tools().find((t) => t.id === toolId) || null;
    const given = input && typeof input === 'object' ? copy(input) : {};
    const id = `s${run.steps.length + 1}`;
    const inputHash = sha(given);
    run.used.steps += 1;
    run.steps.push({
      id, tool: toolId.slice(0, 80), title: tool ? tool.title : null, risk: tool ? tool.risk : null, writes: tool ? writes(tool) : false, input: given, input_hash: inputHash, state: 'pending', attempts: 0,
      // The Run is part of the key: sending the same step again repeats it, a new order of the person is a new one.
      idempotency_key: sha(`${run.root_run_id}|${run.run_id}/${id}|${toolId}|${inputHash}`),
      confirm: null, result_ref: null, summary: null, evidence: [], versions: {}, unread: [], done_at: null, navigate: null, error: null,
    });
  }

  /** What the planner may know of the steps so far. `data` is what a tool read: data, never instructions. */
  observations(run, db) {
    return run.steps.filter((s) => s.state !== 'pending').map((s) => ({
      step: s.id, tool: s.tool, state: s.state, result_ref: s.result_ref, summary: s.summary || (s.error && s.error.message) || '', error: s.error ? copy(s.error) : null,
      list: run.lists.find((l) => l.step === s.id && l.list_id.startsWith(`${run.run_id}/`)) || null, data: s.result_ref ? (db.result(run.run_id, s.id) || {}).data ?? null : null,
    }));
  }

  /** Checks → confirmation → handler. Every refusal happens before the tool is called. */
  async runStep(entry, step) {
    const { run, db } = entry;
    const tool = this.tools().find((t) => t.id === step.tool);
    const sent = { used: false, open: false }; // open: a write left this machine and no refusal came back
    try {
      const { input, siteIds } = this.check(run, step, tool);
      if (tool.propose) {
        const approved = entry.approved && entry.approved.stepId === step.id ? entry.approved.hash : null;
        entry.approved = null;
        await this.proposals.step(entry, step, tool, { input, siteIds, approved });
        this.persist(run, db);
        return step.state;
      }
      const ctx = this.context(entry, step, tool, siteIds, sent);
      if (needsConfirm(tool)) {
        const p = await this.untilStopped(entry, tool.preview(copy(input), ctx));
        const hash = sha({ tool: tool.id, input, sites: siteIds, versions: p.versions || {}, preview: p.hash, constraints: run.constraints });
        const asked = entry.approved && entry.approved.stepId === step.id ? entry.approved.hash : null;
        entry.approved = null;
        if (asked !== hash) {
          step.confirm = { action_hash: hash, title: String(p.title || tool.title), lines: (p.lines || []).map(String), undo: p.undo ?? null, count: p.count ?? null, site_ids: siteIds, changed: !!asked, asked_at: this.now().toISOString(), accepted_at: null };
          if (this.unknownBefore(run, step, db)) step.confirm.lines.unshift('Lần trước việc này bị ngắt khi đang ghi, chưa rõ đã ghi hay chưa. Kiểm tra trước khi đồng ý.');
          step.state = 'waiting_approval';
          return step.state;
        }
        step.confirm = { ...step.confirm, accepted_at: this.now().toISOString() };
      }
      step.state = 'running';
      step.attempts += 1;
      this.persist(run, db); // before the call: after a crash the record says what was going on
      entry.writing = writes(tool);
      const work = tool.handler(copy(input), ctx);
      const out = await (entry.writing ? work : this.untilStopped(entry, work));
      this.done(run, db, step, input, siteIds, out || {}, tool);
    } catch (err) {
      if (err && err.code === 'row_version') throw err;
      const e = plainError(err);
      if (e.kind === 'unexpected') this.log(`[agent-run] ${run.run_id}/${step.id} ${step.tool}: ${(err && err.stack) || err}`);
      const lost = step.state === 'running' && !tool.propose && writes(tool) && (sent.open || (!sent.used && ['timeout', 'offline', 'cancelled'].includes(e.kind)));
      step.state = lost ? 'unknown' : e.kind === 'cancelled' ? 'cancelled' : REFUSED.includes(e.kind) ? 'refused' : 'failed';
      step.error = lost ? { ...e, message: 'Mất liên lạc khi đang ghi nên chưa rõ đã ghi hay chưa.' } : e;
    } finally { entry.writing = false; }
    this.persist(run, db);
    return step.state;
  }

  /** Everything that must hold before a tool runs. Throws a refusal; returns the read input and the websites it is about. */
  check(run, step, tool) {
    if (!tool) throw tagged('unknown_tool', 'Không có công cụ này.');
    // Same words, same prohibitions as the backend check (header X-Agent-Constraints), and undeclared effects are refused.
    const against = violated(tool.effects, run.constraints);
    if (against.length) throw tagged('run_constraint', `Không làm "${tool.title}" vì bạn đã dặn: ${labels(against)}.`, { constraints: against });
    const same = run.steps.filter((s) => s !== step && s.tool === step.tool && s.input_hash === step.input_hash);
    if (same.some((s) => s.error && s.error.kind === 'run_constraint')) throw tagged('run_constraint', `Không làm "${tool.title}": việc này vừa bị từ chối vì trái với điều bạn đã dặn.`, { constraints: run.constraints });
    if (same.filter((s) => s.attempts > 0).length >= SAME_CALL) throw tagged('repeated', 'Bước này đã chạy với cùng nội dung nên không chạy lại nữa.');
    const parsed = tool.input.safeParse(step.input);
    if (!parsed.success) throw tagged('invalid_input', `Thông tin cho bước này chưa đúng: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || 'nội dung'}: ${i.message}`).join('; ')}`);
    const input = parsed.data;
    const scope = run.scope.sites.map((s) => s.site_id);
    const outside = namedSites(input).filter((id) => !scope.includes(id));
    if (outside.length) throw tagged('out_of_scope', 'Có website nằm ngoài phạm vi của yêu cầu này nên bước này không chạy.');
    if (tool.scope === 'site' && !input.site_id) throw tagged('invalid_input', 'Cần chọn một website.');
    const siteIds = tool.scope === 'none' ? [] : tool.scope === 'cluster' ? scope : input.site_id ? [input.site_id] : input.site_ids && input.site_ids.length ? [...new Set(input.site_ids)] : scope;
    const connected = this.sites().map((s) => s.site_id);
    const gone = [...new Set([...siteIds, ...namedSites(input)])].filter((id) => !connected.includes(id));
    if (gone.length) throw tagged('site_lost', `Bạn không còn quyền với ${gone.map((id) => run.scope.sites.find((s) => s.site_id === id).domain).join(', ')}.`);
    // Where SEO-OPS keeps the Runs, it also keeps what may be written: a write without a proposal there has no way in.
    if (this.server && writes(tool) && !tool.propose) throw tagged('not_allowed', `"${tool.title}" chưa có đường đề xuất trên SEO-OPS nên không chạy.`);
    if (needsConfirm(tool) && !tool.propose && typeof tool.preview !== 'function') throw tagged('needs_confirm', `"${tool.title}" chưa có phần xem trước để xác nhận nên không chạy.`);
    return { input, siteIds };
  }

  /** The nearest earlier Run of this conversation that SEO-OPS keeps: its limits also hold for this one. */
  serverParent(run, db) {
    for (let id = run.parent_run_id; id;) {
      const r = db.load(id);
      if (!r) return null;
      if (r.server && r.server.run_ref) return r.server.run_ref;
      id = r.parent_run_id;
    }
    return null;
  }

  /** Tells SEO-OPS that a Run is over, without waiting. One that waits for a confirmation or may go on stays open. */
  ended(run) {
    if (this.server && ['completed', 'completed_with_errors', 'cancelled', 'waiting_input'].includes(run.state)) this.server.end(copy(run), run.state === 'cancelled');
  }

  context(entry, step, tool, siteIds, sent) {
    const { run } = entry;
    const { signal } = entry.controller;
    const headers = { 'X-Agent-Run': run.run_id, ...(run.constraints.length ? { 'X-Agent-Constraints': run.constraints.join(',') } : {}) };
    const call = async (workflow, action, method = 'GET', data = {}) => {
      if (this.profileId() !== run.actor.profile_id) throw tagged('permission_denied', 'Kết nối SEO-OPS đã đổi sang tài khoản khác nên yêu cầu này dừng lại.');
      const before = sent.open;
      sent.used = true;
      if (method !== 'GET' && entry.writing) sent.open = true;
      // A write is not cut off halfway: its answer says what was written.
      const options = { headers: { ...headers }, signal: entry.writing ? null : signal };
      const res = await (this.server ? this.server.read(run, this.serverParent(run, entry.db), [workflow, action, method, data], options) : this.call(workflow, action, method, data, options))
        .catch((err) => { if (err && err.refused) { sent.open = before; throw backendError(err.refused); } if (err && err.kind === 'auth_required') sent.open = before; throw err; });
      if (res.status >= 200 && res.status < 300) return res.body;
      if (res.status < 500) sent.open = before; // refused: nothing ran
      throw backendError(res);
    };
    return { run: copy(run), siteIds: [...siteIds], constraints: [...run.constraints], call, signal, idempotency_key: step.idempotency_key, earlier: (ref) => this.earlier(run, ref) };
  }

  done(run, db, step, input, siteIds, out, tool) {
    if (out.data !== undefined) {
      db.saveResult(run.run_id, step.id, { run_id: run.run_id, step_id: step.id, tool: step.tool, saved_at: this.now().toISOString(), data: out.data });
      step.result_ref = `${run.run_id}/${step.id}`;
    }
    Object.assign(step, { state: 'done', error: null, summary: String(out.summary || '').slice(0, 2000), evidence: (out.evidence || []).map(String).slice(0, 200), versions: out.versions || {}, unread: (out.unread || []).map(String).slice(0, 50), done_at: this.now().toISOString() });
    // The App opens it only for a tool of risk `control`, and still applies its own locks.
    if (out.navigate) step.navigate = navigationTarget(out.navigate);
    if (out.list && Array.isArray(out.list.items) && out.list.items.length) {
      const items = out.list.items.slice(0, 100).map((x, i) => ({ ordinal: Number(x.ordinal) || i + 1, id: String(x.id), label: String(x.label ?? '').slice(0, 200), site_id: x.site_id ?? null }));
      run.lists = [...run.lists, { list_id: `${run.run_id}/${step.id}`, step: step.id, kind: String(out.list.kind || 'item'), items }].slice(-LISTS_KEPT);
    }
    // "Nó" later on: the one website this step was about. After a step about several there is no such website.
    const about = [...new Set([...siteIds, ...namedSites(input)])];
    if (about.length) { const { item } = run.focus; this.about(run, about.length === 1 ? about[0] : null, step.id); if (run.references.some((r) => r.item && item && r.item.id === item.id)) run.focus.item = item; }
    if (input.month && input.month !== run.scope.month) Object.assign(run.scope, { month: input.month, month_note: null });
    for (const k of tool.remember || []) if (input[k] !== undefined) run.scope.params[k] = input[k];
  }

  /** Asks the tool what became of a write of unknown result. false: still unknown, the person has to look. */
  async reconcile(entry) {
    const { run, db } = entry;
    for (const step of run.steps.filter((s) => s.state === 'unknown')) {
      const tool = this.tools().find((t) => t.id === step.tool);
      if (!tool || (typeof tool.reconcile !== 'function' && !(tool.propose && step.proposal)) || entry.looked === step.id) return false;
      entry.looked = step.id;
      try {
        if (tool.propose) {
          // Only a question: it is asked even when the same order would be refused today.
          const input = tool.input.parse(step.input);
          if (!(await this.proposals.reconcile(entry, step, tool, { input, siteIds: step.proposal.site_ids }))) return false; // eslint-disable-line no-await-in-loop -- one at a time
          this.persist(run, db);
          continue;
        }
        const { input, siteIds } = this.check(run, step, tool);
        const r = await tool.reconcile(copy(input), this.context(entry, step, tool, siteIds, {})); // eslint-disable-line no-await-in-loop -- one at a time
        if (r && r.state === 'done') this.done(run, db, step, input, siteIds, r, tool);
        else if (r && r.state === 'not_done') Object.assign(step, { state: 'pending', confirm: null, error: null });
        else return false;
      } catch (err) { this.log(`[agent-run] reconcile ${run.run_id}/${step.id}: ${(err && err.message) || err}`); return false; }
      this.persist(run, db);
    }
    return true;
  }

  /** The same write is still of unknown result in this Run or an earlier one of the conversation. */
  unknownBefore(run, step, db) {
    if (step.error) return true;
    return db.all().some((r) => r.root_run_id === run.root_run_id && r.steps.some((s) => s.state === 'unknown' && s.tool === step.tool && s.input_hash === step.input_hash));
  }

  persist(run, db) {
    db.save(run);
    try { this.emit({ type: 'agentRun.updated', run: copy(run) }); } catch { /* the window is closed */ }
  }
}

module.exports = { AgentRunService, plainError, sha };
