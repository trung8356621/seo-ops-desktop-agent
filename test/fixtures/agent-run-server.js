'use strict';

/**
 * SYNTHETIC /manager/runs of SEO-OPS with the rules of AgentRunRegistry (the real one is tested in addons on PostgreSQL).
 * mode: 'on' · 'off' (agent_runs_unavailable) · 'old' (no such route).
 */
const KEY = 'ext_agent_key';
const no = (status, code, extra = {}) => ({ status, body: { error: { code, message: `máy chủ nói: ${code}`, ...extra } } });

function agentRunServer({ mode = 'on', maxLevel = 0, reads }) {
  const state = { mode, maxLevel, runs: new Map(), issued: 0, log: [], refuse: null };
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
    return no(404, 'action_not_found');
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
