'use strict';

/**
 * The server side of an Agent Run (AG-02 P17). SEO-OPS keeps the websites, prohibitions and level of every Run and gives it
 * a token for an hour; every read of a tool goes out with that token, never with the key of the Manager.
 *
 * The token stays in the memory of this process: not in the Run record, a log, the renderer or a prompt. The key is used
 * for reading only when the registration itself says that this server has no such thing yet (an older SEO-OPS, or switched
 * off), and only for a conversation SEO-OPS has kept nothing of. Anything SEO-OPS refuses for a Run is refused: it is
 * never sent again with the key, also when SEO-OPS switches this off in the middle of a conversation.
 */
class ServerRuns {
  /** @param {{ workflow: (workflow, action, method, data, options) => Promise<{status, body}>, runs: (method, path, options) => Promise<{status, body}>, level?: () => number }} deps */
  constructor({ workflow, runs, level = () => 0 }) {
    Object.assign(this, { workflow, runs, level });
    this.tokens = new Map(); // run_id → token
    this.opening = new Map(); // run_id → promise of the registration going on
    this.ending = new Map(); // run_ref → promise of the stop going on
  }

  /** { status, body } of one read. `parentRef`: the nearest earlier Run of the conversation this server knows. */
  async read(run, parentRef, [workflow, action, method, data], { headers, signal }) {
    await this.ensure(run, parentRef, signal);
    if (run.server.mode === 'none') return this.workflow(workflow, action, method, data, { headers, signal });
    return this.withToken(run, parentRef, signal, (token) => this.workflow(workflow, action, method, data, { headers, signal, token }));
  }

  /** A call of the Run itself (propose, ask for an outcome). Needs a server that keeps Runs. */
  async act(run, parentRef, method, path, { body = null, signal = null } = {}) {
    await this.ensure(run, parentRef, signal);
    if (run.server.mode === 'none') return missing();
    return this.withToken(run, parentRef, signal, (token) => this.runs(method, `${run.server.run_ref}/${path}`, { body, signal, token }));
  }

  /** What the person decided with a button of the app: with the key of the Manager. */
  decide(run, method, path, body = null) {
    if (!run.server || run.server.mode === 'none') return Promise.resolve(missing());
    return this.runs(method, `${run.server.run_ref}/${path}`, { body });
  }

  /** One new token when the old one ran out, for the same Run. A second refusal is the answer. */
  async withToken(run, parentRef, signal, send) {
    const first = await send(this.tokens.get(run.run_id));
    if (!(first.status === 401 && codeOf(first) === 'run_expired')) return first;
    this.tokens.delete(run.run_id);
    await this.ensure(run, parentRef, signal);
    return run.server.mode === 'none' ? first : send(this.tokens.get(run.run_id));
  }

  /** Registers the Run once, or again after the app was restarted. Fills `run.server`; throws what SEO-OPS refused. */
  async ensure(run, parentRef, signal) {
    if (run.server && (run.server.mode === 'none' || this.tokens.has(run.run_id))) return;
    if (!this.opening.has(run.run_id)) this.opening.set(run.run_id, this.register(run, parentRef, signal).finally(() => this.opening.delete(run.run_id)));
    await this.opening.get(run.run_id);
  }

  async register(run, parentRef, signal) {
    // Stopping a Run also stops the ones after it: the stop of the last order has to be over before this one begins.
    if (parentRef && this.ending.has(parentRef)) await this.ending.get(parentRef);
    const known = run.server && run.server.run_ref ? run.server : null;
    const ask = (level) => this.runs('POST', '', { signal, body: { client_run_id: run.run_id, parent_run_ref: parentRef || null, site_ids: run.scope.sites.map((s) => s.site_id), constraints: run.constraints, level } });
    let level = known ? known.level : this.level();
    let res = await ask(level);
    const most = codeOf(res) === 'run_level' ? Number(res.body.error.details && res.body.error.details.max_level) : NaN;
    if (Number.isInteger(most) && most < level) { level = most; res = await ask(level); } // less than asked is fine, more never is
    const unavailable = res.status === 404 && (!codeOf(res) || codeOf(res) === 'agent_runs_unavailable');
    // Once SEO-OPS keeps this Run, or the one before it, its limits hold there: without them nothing is read at all.
    if (unavailable && (known || parentRef)) throw Object.assign(new Error('register'), { refused: switchedOff() });
    if (unavailable) { run.server = { mode: 'none', run_ref: null, level: 0 }; return; }
    if (res.status !== 200 || !res.body || !/^ar_[a-z0-9]{26}$/.test(res.body.run_ref || '') || typeof res.body.token !== 'string') throw Object.assign(new Error('register'), { refused: res });
    this.tokens.set(run.run_id, res.body.token);
    run.server = { mode: 'token', run_ref: res.body.run_ref, level: Number(res.body.level) || 0 };
  }

  /** The Run is over. Nothing depends on the answer: the token runs out by itself. */
  async end(run, cancelled) {
    const ref = run.server && run.server.run_ref;
    this.tokens.delete(run.run_id);
    if (!ref) return null;
    const going = Promise.resolve().then(() => this.runs('POST', `${ref}/${cancelled ? 'cancel' : 'close'}`, {})).catch(() => null).finally(() => this.ending.delete(ref));
    this.ending.set(ref, going);
    return going;
  }
}

const codeOf = (res) => (res && res.body && res.body.error && res.body.error.code) || null;
const missing = () => ({ status: 404, body: { error: { code: 'agent_runs_unavailable', message: 'SEO-OPS trên máy chủ chưa bật phần cho Agent đề xuất ghi.' } } });
const switchedOff = () => ({ status: 404, body: { error: { code: 'agent_runs_off', message: 'SEO-OPS vừa tắt phần dành cho Agent nên cuộc trao đổi này không đọc tiếp được. Mở cuộc trao đổi mới để tiếp tục.' } } });

module.exports = { ServerRuns };
