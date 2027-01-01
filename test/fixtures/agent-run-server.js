'use strict';

/**
 * SYNTHETIC /manager/runs of SEO-OPS with the rules of AgentRunRegistry (the real one is tested in addons on PostgreSQL).
 * mode: 'on' · 'off' (agent_runs_unavailable) · 'old' (no such route).
 */
const KEY = 'ext_agent_key';
const no = (status, code, extra = {}) => ({ status, body: { error: { code, message: `máy chủ nói: ${code}`, ...extra } } });

function agentRunServer({ mode = 'on', maxLevel = 0, reads }) {
  const state = { mode, maxLevel, runs: new Map(), issued: 0, log: [], refuse: null, actions: new Map(), store: [], lose: null, used: [] };
  const byToken = (t) => [...state.runs.values()].find((r) => r.token === t) || null;
  const guard = (token) => {
    if (state.mode !== 'on') return no(404, 'agent_runs_unavailable');
    const r = byToken(token);
    if (!r) return no(401, 'run_expired');
    return r.status === 'open' ? null : no(409, 'run_closed');
  };
  async function runs(method, path = '', { body = {}, token = null } = {}) {
    state.log.push({ as: token ? 'run' : 'key', method, path: `runs/${path}`, body });
    if (state.mode === 'old') return { status: 404, body: { message: 'Not Found' } };
    if (state.mode === 'off') return no(404, 'agent_runs_unavailable');
    if (token) { const g = guard(token); if (g) return g; }
    if (!path) {
      if (token) return no(403, 'run_action_not_allowed');
      const cap = (n) => no(403, 'run_level', { details: { max_level: n } });
      if (body.level > state.maxLevel) return cap(state.maxLevel);
      const parent = body.parent_run_ref ? state.runs.get(body.parent_run_ref) : null;
      let r = [...state.runs.values()].find((x) => x.client === body.client_run_id);
      const limit = r || parent;
      if (body.parent_run_ref && !parent) return no(403, 'run_parent');
      if (r && r.status !== 'open') return no(409, 'run_closed');
      if (limit && body.site_ids.some((id) => !limit.sites.includes(id))) return no(403, 'run_scope');
      if (limit && body.level > limit.level) return cap(limit.level);
      const constraints = [...new Set([...(limit ? limit.constraints : []), ...body.constraints])];
      if (!r) { r = { ref: `ar_${String(state.runs.size + 1).padStart(26, '0')}`, client: body.client_run_id, parent: body.parent_run_ref, status: 'open' }; state.runs.set(r.ref, r); }
      Object.assign(r, { sites: body.site_ids, constraints, level: body.level, token: `ext_run_SECRET${state.issued += 1}` });
      return { status: 200, body: { run_ref: r.ref, token: r.token, level: r.level, status: r.status, constraints } };
    }
    const [ref, what] = path.split('/');
    const r = state.runs.get(ref);
    if (!r) return no(404, 'run_not_found');
    if (what === 'close' || what === 'cancel') {
      const end = (x) => { if (x.status === 'open') x.status = what === 'close' ? 'closed' : 'cancelled'; if (what === 'cancel') [...state.runs.values()].filter((c) => c.parent === x.ref).forEach(end); };
      end(r);
      return { status: 200, body: { run_ref: ref, status: r.status } };
    }
    return actions(r, method, path.split('/').slice(2), body, token);
  }
  /** Ideas of one store, with the rules of AgentRunActions and IdeaRunOperations that the Desktop depends on. */
  function actions(r, method, [id, verb], body, token) {
    const hash = (v) => require('node:crypto').createHash('sha256').update(JSON.stringify(v)).digest('hex');
    const all = [...state.actions.values()];
    const add = (input, more = {}) => {
      const preview = more.undo ? previewUndo(input) : previewAdd(input);
      if (!preview.count) return no(409, more.undo ? 'undo_unavailable' : 'action_empty', { details: { preview } });
      all.filter((a) => a.run === r.ref && a.status === 'proposed').forEach((a) => { a.status = 'void'; });
      const ref = `aa_${String(state.actions.size + 1).padStart(26, '0')}`;
      const a = { run: r.ref, input, key: null, action_ref: ref, status: 'proposed', preview, action_hash: hash([ref, { ...preview, context: null }]), expires_at: '2027-01-01T10:10:00Z', site_ids: [input.site_id], result: null, error_code: null, ...more };
      state.actions.set(ref, a);
      return { status: 200, body: a };
    };
    const previewAdd = (input) => {
      const items = input.items.map((i) => { const there = state.store.some((s) => s.name === i.name); const selected = input.selected.includes(i.key); return { ...i, selected, writes: selected && !there, verdict: there ? 'duplicate' : 'new', why: there ? 'Đã có trong Kho Idea của website này' : null, notes: [], sources: [] }; });
      const count = items.filter((i) => i.writes).length;
      return { kind: 'ideas_add', site: { id: input.site_id, domain: 'hopphat.test' }, count, proposed: items.length, basis: { state: 'current' }, items, context: { store_before: state.store.length, store_after: state.store.length + count } };
    };
    const previewUndo = (input) => {
      const items = input.refs.map((w) => { const there = state.store.some((s) => s.ref === w.ref); const used = state.used.includes(w.name); return { ...w, verdict: !there ? 'gone' : used ? 'used' : 'removable', why: !there ? 'Không còn trong Kho Idea' : used ? 'Đã vào kế hoạch nội dung' : null }; });
      const count = items.filter((i) => i.verdict === 'removable').length;
      return { kind: 'ideas_undo', site: { id: input.site_id, domain: 'hopphat.test' }, count, written: items.length, kept: items.length - count, items, context: {} };
    };
    if (!id) {
      if (!token) return no(403, 'run_token_required');
      if (r.level < 1) return no(403, 'run_level');
      const before = all.find((a) => a.run === r.ref && a.key === body.idempotency_key);
      if (before) return { status: 200, body: before };
      const items = body.input.ideas.map((x, i) => ({ key: `i${i + 1}`, name: x.name, reason: x.reason }));
      return add({ site_id: body.input.site_id, items, selected: items.map((i) => i.key) }, { key: body.idempotency_key });
    }
    const a = state.actions.get(id);
    if (!a || a.run !== r.ref) return no(404, 'action_not_found');
    if (!verb) return { status: 200, body: a };
    if (token) return no(403, 'run_action_not_allowed');
    if (verb === 'select') return r.status !== 'open' ? no(409, 'run_closed') : a.status === 'void' ? no(409, 'action_void') : add({ ...a.input, selected: body.selection });
    if (verb === 'undo') return a.status === 'done' ? add({ site_id: a.input.site_id, refs: a.result.written }, { undo: true }) : no(409, 'undo_unavailable');
    if (a.status === 'done') return { status: 200, body: a };
    if (a.status === 'void') return no(409, 'action_void');
    if (a.status === 'expired') return no(409, 'action_expired');
    const now = a.undo ? previewUndo(a.input) : previewAdd(a.input);
    if (hash([id, { ...now, context: null }]) !== body.action_hash) { a.status = 'failed'; a.error_code = 'action_changed'; return no(409, 'action_changed'); }
    const lose = state.lose; state.lose = null;
    if (lose === 'before') throw Object.assign(new Error('offline'), { kind: 'offline' });
    if (a.undo) {
      const gone = now.items.filter((i) => i.verdict === 'removable');
      state.store = state.store.filter((s) => !gone.some((g) => g.ref === s.ref));
      a.result = { count: gone.length, removed: gone, kept: now.items.filter((i) => i.verdict !== 'removable') };
    } else {
      const written = now.items.filter((i) => i.writes).map((i) => ({ key: i.key, name: i.name, ref: `manual:${id.slice(-4)}${i.key}` }));
      const before = state.store.length; state.store.push(...written);
      a.result = { site_id: a.input.site_id, domain: 'hopphat.test', count: written.length, written, store_before: before, store_after: state.store.length, revision: 1 };
    }
    a.status = 'done';
    if (lose === 'after') throw Object.assign(new Error('timeout'), { kind: 'timeout' });
    if (lose === 'unclear') return no(409, 'action_unclear');
    return { status: 200, body: a };
  }
  async function workflow(w, a, method, data, { headers = {}, token = null } = {}) {
    state.log.push({ as: token ? 'run' : 'key', method, path: `${w}/${a}`, headers });
    if (token) {
      const g = guard(token); if (g) return g;
      if (state.refuse) return state.refuse;
    } else if (state.mode === 'on' && [...state.runs.values()].some((r) => r.client === headers['X-Agent-Run'])) return no(403, 'run_token_required');
    return reads(w, a, method, data);
  }
  return { state, runs, workflow, KEY };
}

module.exports = { agentRunServer };
