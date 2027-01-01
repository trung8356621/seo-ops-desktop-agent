'use strict';

/**
 * Writes of an Agent Run (AG-02 P17B + P11). The Agent only proposes: SEO-OPS keeps the proposal, makes the preview and
 * writes exactly that after the person pressed the button. This file carries the card between SEO-OPS and the Run record.
 *
 * `step.proposal` is the answer of SEO-OPS as it stands (reference, preview, hash, outcome). Nothing here decides what would
 * be written, and nothing is sent a second time after an answer was lost: SEO-OPS is asked what became of it.
 */

const REF = /^aa_[a-z0-9]{26}$/;
const tagged = (kind, message, extra = {}) => Object.assign(new Error(message), { kind, ...extra });
const LOST = 'Mất liên lạc khi đang ghi nên chưa rõ đã ghi hay chưa.';
/** The proposal is no longer what SEO-OPS would write: it is previewed again and the person decides again. */
const AGAIN = ['action_changed', 'action_expired'];

class Proposals {
  /** @param {import('./service').AgentRunService} service  @param {(res) => Error} backendError */
  constructor(service, backendError) { Object.assign(this, { service, backendError }); this.busy = new Set(); }

  // ---- steps of a Run ---------------------------------------------------------------------------------------------------

  /** Proposes, waits for the person, writes. Returns the state of the step; throws what was refused. */
  async step(entry, step, tool, { input, siteIds, approved }) {
    const { run, db } = entry;
    const s = this.service;
    if (!s.server) throw tagged('capability_required', 'Chưa kết nối phần ghi của SEO-OPS.');
    let a = step.proposal;
    if (!a) {
      const res = await s.server.act(run, s.serverParent(run, db), 'POST', 'actions', { signal: entry.controller.signal, body: { workflow: tool.propose.workflow, action: tool.propose.action, input: tool.propose.input(input), idempotency_key: step.idempotency_key } });
      const none = emptyOf(res);
      if (none) return this.nothing(run, db, step, input, siteIds, tool, none);
      a = this.view(res);
    } else if (!approved) a = this.view(await s.server.decide(run, 'GET', `actions/${a.action_ref}`)); // after a restart: what is it now?
    step.proposal = a;
    if (a.status === 'proposed' && approved === a.action_hash) return this.write(entry, step, tool, { input, siteIds });
    return this.settle(entry, step, tool, { input, siteIds });
  }

  /** The person agreed to exactly this hash. From here on the answer may be lost, so the record says so first. */
  async write(entry, step, tool, { input, siteIds }) {
    const { run, db } = entry;
    const s = this.service;
    step.confirm = { ...step.confirm, accepted_at: s.now().toISOString() };
    step.state = 'running';
    step.attempts += 1;
    s.persist(run, db);
    entry.writing = true;
    let res;
    try { res = await s.server.decide(run, 'POST', `actions/${step.proposal.action_ref}/confirm`, { action_hash: step.proposal.action_hash }); } catch (err) {
      if (err && err.kind === 'auth_required') throw err; // not let in: nothing ran
      return this.lost(step);
    }
    if (codeOf(res) === 'action_unclear' || res.status >= 500) return this.lost(step);
    if (AGAIN.includes(codeOf(res))) { step.state = 'pending'; return this.again(entry, step, tool, { input, siteIds }); }
    step.proposal = this.view(res);
    return this.settle(entry, step, tool, { input, siteIds });
  }

  /** The step according to what SEO-OPS says about the proposal. */
  async settle(entry, step, tool, { input, siteIds }) {
    const { run, db } = entry;
    const a = step.proposal;
    if (a.status === 'proposed') return this.card(step, tool, false);
    if (a.status === 'done') { this.service.done(run, db, step, input, siteIds, tool.propose.done(a), tool); return step.state; }
    if (a.status === 'executing') return this.lost(step);
    if (a.status === 'expired' || (a.status === 'failed' && a.error_code === 'action_changed')) return this.again(entry, step, tool, { input, siteIds });
    if (a.status === 'void') throw tagged('run_closed', 'Đề xuất này không còn hiệu lực nên không ghi gì.');
    throw tagged('rejected', 'SEO-OPS báo việc này đã không ghi được. Không có gì được ghi.');
  }

  /** The same choice looked at again by SEO-OPS: a new card, which the person has to read and decide on. */
  async again(entry, step, tool, { input, siteIds }) {
    const a = step.proposal;
    const res = await this.service.server.decide(entry.run, 'POST', `actions/${a.action_ref}/select`, { selection: tool.propose.selected(a) });
    const none = emptyOf(res);
    if (none) return this.nothing(entry.run, entry.db, step, input, siteIds, tool, none);
    step.proposal = this.view(res);
    return this.card(step, tool, true);
  }

  card(step, tool, changed) {
    const a = step.proposal;
    step.confirm = { action_hash: a.action_hash, ...tool.propose.card(a.preview), site_ids: a.site_ids, undo: 'Có, với những mục chưa được sửa và chưa được dùng.', changed, expires_at: a.expires_at, asked_at: this.service.now().toISOString(), accepted_at: null };
    step.state = 'waiting_approval';
    return step.state;
  }

  /** Everything proposed is there already: nothing to confirm, and the Agent hears why. */
  nothing(run, db, step, input, siteIds, tool, preview) {
    step.writes = false;
    step.proposal = null;
    this.service.done(run, db, step, input, siteIds, tool.propose.nothing(preview), tool);
    return step.state;
  }

  lost(step) {
    step.state = 'unknown';
    step.error = { kind: 'conflict', code: 'action_unclear', status: null, message: LOST };
    return step.state;
  }

  /** A write of unknown result: asked, never repeated. false: SEO-OPS does not know yet either. */
  async reconcile(entry, step, tool, { input, siteIds }) {
    const a = this.view(await this.service.server.decide(entry.run, 'GET', `actions/${step.proposal.action_ref}`));
    step.proposal = a;
    if (a.status === 'executing') return false;
    if (a.status === 'done') { await this.settle(entry, step, tool, { input, siteIds }); return true; }
    // Certain: not written. A card that never reached SEO-OPS is shown again; anything else is over.
    Object.assign(step, { confirm: null, error: null, state: 'pending' });
    return true;
  }

  // ---- the card ---------------------------------------------------------------------------------------------------------

  /** Another choice of the items: SEO-OPS previews it, and only then there is something to confirm. */
  select(runId, stepId, keys) {
    return this.alone(runId, async () => {
      const { run, step } = this.at(runId, stepId);
      if (run.state !== 'waiting_approval' || step.state !== 'waiting_approval' || !step.proposal) throw tagged('conflict', 'Việc này không còn chờ xác nhận.');
      const res = await this.service.server.decide(run, 'POST', `actions/${step.proposal.action_ref}/select`, { selection: keys });
      if (emptyOf(res)) throw tagged('conflict', 'Các mục vừa chọn đều đã có sẵn nên không có gì để ghi. Chọn mục khác hoặc bấm Không làm.');
      const a = this.view(res);
      const now = this.at(runId, stepId);
      if (now.run.state !== 'waiting_approval' || now.step.state !== 'waiting_approval') return now.run; // the person went on meanwhile
      now.step.proposal = a;
      this.card(now.step, this.toolOf(now.step), false);
      return now;
    });
  }

  // ---- undo -------------------------------------------------------------------------------------------------------------

  /** Asks SEO-OPS what of a finished write can still be taken back. Writes nothing. */
  undo(runId, stepId) {
    return this.alone(runId, async () => {
      const { run, step } = this.at(runId, stepId, true);
      const res = await this.service.server.decide(run, 'POST', `actions/${step.proposal.action_ref}/undo`);
      const none = res.status === 409 && codeOf(res) === 'undo_unavailable' ? (res.body.error.details || {}).preview || null : null;
      const undo = none ? { action_ref: null, status: 'none', preview: none } : this.view(res);
      const now = this.at(runId, stepId, true);
      now.step.undo = undo;
      return now;
    });
  }

  confirmUndo(runId, stepId, hash) {
    return this.alone(runId, async () => {
      const { run, step } = this.at(runId, stepId, true);
      const u = step.undo;
      if (!u || u.status !== 'proposed') throw tagged('conflict', 'Việc hoàn tác này không còn chờ xác nhận.');
      if (u.action_hash !== hash) throw tagged('stale_confirm', 'Nội dung đã khác với bản bạn xem. Xem lại rồi xác nhận.');
      let res = null;
      try { res = await this.service.server.decide(run, 'POST', `actions/${u.action_ref}/confirm`, { action_hash: hash }); } catch (err) { if (err && err.kind === 'auth_required') throw err; }
      const now = this.at(runId, stepId, true);
      if (!res || codeOf(res) === 'action_unclear' || res.status >= 500) { now.step.undo = { ...u, status: 'executing' }; return now; }
      if (AGAIN.includes(codeOf(res))) {
        now.step.undo = null; // the next press asks for what is true now
        this.keep(now);
        throw tagged('conflict', 'Kho Idea vừa thay đổi nên chưa hoàn tác gì. Bấm Hoàn tác để xem lại phần còn hoàn tác được.');
      }
      return this.undone(now, this.view(res));
    });
  }

  /** What became of an undo whose answer was lost. */
  checkUndo(runId, stepId) {
    return this.alone(runId, async () => {
      const { run, step } = this.at(runId, stepId, true);
      if (!step.undo || !step.undo.action_ref) return { run, step };
      const a = this.view(await this.service.server.decide(run, 'GET', `actions/${step.undo.action_ref}`));
      return this.undone(this.at(runId, stepId, true), a);
    });
  }

  dropUndo(runId, stepId) {
    return this.alone(runId, async () => { const now = this.at(runId, stepId, true); if (now.step.undo && now.step.undo.status !== 'executing') now.step.undo = null; return now; });
  }

  undone(now, a) {
    const { step } = now;
    if (a.status !== 'done') { step.undo = ['proposed', 'executing'].includes(a.status) ? a : null; return now; }
    step.undo = null;
    const tool = this.toolOf(step);
    step.undone = [...(step.undone || []), { action_ref: a.action_ref, at: this.service.now().toISOString(), result: a.result }];
    // The next turns of the conversation are told about it.
    step.summary = `${step.summary || ''} ${tool.propose.undone(a.result)}`.trim().slice(0, 2000);
    return now;
  }

  // ---- parts ------------------------------------------------------------------------------------------------------------

  /** One decision at a time per Run; afterwards the record is saved and the screen hears of it. */
  async alone(runId, fn) {
    if (!this.service.server) throw tagged('capability_required', 'Chưa kết nối phần ghi của SEO-OPS.');
    if (this.busy.has(runId)) throw tagged('busy', 'Đang xử lý lựa chọn trước. Chờ một chút.');
    this.busy.add(runId);
    try {
      const out = await fn();
      if (out && out.step) this.keep(out);
      return JSON.parse(JSON.stringify(out.run || out));
    } finally { this.busy.delete(runId); }
  }

  keep({ run, db }) { if (db) this.service.persist(run, db); }

  /** The step as it is stored now. `done`: a finished write of a Run that is not going on. */
  at(runId, stepId, done = false) {
    const { run, db } = this.service.load(runId);
    const step = run.steps.find((s) => s.id === stepId);
    if (!step || this.service.active.has(runId)) throw tagged('conflict', 'Yêu cầu này đang chạy. Chờ xong rồi thử lại.');
    if (done && !(step.state === 'done' && step.proposal && step.proposal.status === 'done')) throw tagged('conflict', 'Bước này không có gì để hoàn tác.');
    return { run, db, step };
  }

  toolOf(step) {
    const tool = this.service.tools().find((t) => t.id === step.tool);
    if (!tool || !tool.propose) throw tagged('capability_required', 'Ứng dụng không còn chức năng này.');
    return tool;
  }

  /** The answer of SEO-OPS about one action, checked before it goes into the record. */
  view(res) {
    if (res.status < 200 || res.status >= 300) throw this.backendError(res);
    const b = res.body || {};
    if (!REF.test(b.action_ref || '') || !/^[0-9a-f]{64}$/.test(b.action_hash || '') || !b.preview || typeof b.preview !== 'object') throw tagged('provider_error', 'answer about an action');
    const { action_ref, status, preview, action_hash, expires_at, confirmed_at, result, error_code, site_ids } = b;
    return { action_ref, status, preview, action_hash, expires_at: expires_at || null, confirmed_at: confirmed_at || null, result: result || null, error_code: error_code || null, site_ids: (site_ids || []).map(Number) };
  }
}

const codeOf = (res) => (res && res.body && res.body.error && res.body.error.code) || null;
/** The preview of a proposal without anything new, or null. */
const emptyOf = (res) => (codeOf(res) === 'action_empty' ? (res.body.error.details || {}).preview || { items: [] } : null);

/**
 * The card as the person saw it, for the orders after it: "chỉ lấy 2 cái đầu" means rows of this card, in this order. Also what
 * became of each row, because the person chooses and undoes after the model has answered.
 */
function cardTold(step) {
  const p = step.proposal && step.proposal.preview;
  if (!p || !Array.isArray(p.items)) return null;
  const written = new Map((((step.proposal.status === 'done' && step.proposal.result) || {}).written || []).map((w) => [w.key, w.ref]));
  const undone = new Set((step.undone || []).flatMap((u) => ((u.result && u.result.removed) || []).map((x) => x.ref)));
  const fate = (i) => (written.has(i.key) ? (undone.has(written.get(i.key)) ? 'đã lưu rồi hoàn tác' : 'đã lưu') : i.verdict && i.verdict !== 'new' ? i.why || 'không lưu được' : i.selected ? 'chưa lưu' : 'người dùng bỏ chọn, chưa lưu');
  return { site: (p.site && p.site.domain) || null, items: p.items.map((i, n) => ({ n: n + 1, name: i.name, reason: i.reason || null, sources: (i.sources || []).map((s) => s.ref).filter(Boolean), fate: fate(i) })) };
}

module.exports = { Proposals, cardTold };
