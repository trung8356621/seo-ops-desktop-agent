'use strict';

/**
 * Desktop client of the shared SEO-OPS API Capability & Evidence layer (backend workflow `api-evidence`,
 * contract api-evidence.api.v1, docs/modules/API_CAPABILITY_EVIDENCE.md in addons).
 *
 * The server owns credentials, quota enforcement, evidence freshness and reuse across every Desktop client of the
 * owner. This client only reads and calls; it never stores a key. It keeps three disciplines:
 *  - status: `available` (last call worked), `unavailable` (the backend has no api-evidence workflow yet: an older
 *    deploy), `unknown` (offline, 5xx, timeout, rate limited: the state could not be read) or `untested`.
 *    Unknown never means "no capability" or "no evidence": consumers fail closed.
 *  - no polling: GET results are cached for `ttlMs`, identical in-flight GETs share one request, and after a
 *    failure the client waits `backoffMs` (unknown) or `unavailableMs` (unavailable) before asking again, unless
 *    the caller forces a refresh (the Owner pressed "Làm mới").
 *  - quota: `api_quota_exceeded` (HTTP 429 from the server's guard) is surfaced as a refusal, never retried.
 */

const API = 'api-evidence.api.v1';

function tagged(kind, message, extra = {}) { return Object.assign(new Error(message), { kind }, extra); }

/** Classifies a failed backend call. */
function classify(e) {
  const code = (e && e.code) || null;
  const status = (e && e.status) || null;
  if (code === 'api_quota_exceeded') return 'quota';
  if (code === 'workflow_unavailable' || e && (e.kind === 'capability_required' || e.kind === 'unsupported') || (status === 404 && (!code || code === 'unknown_action'))) return 'unavailable';
  if (code === 'conflict' || status === 409) return 'conflict';
  if (status === 403 || e && e.kind === 'permission_denied') return 'denied';
  if (status === 422 || status === 400) return 'invalid';
  if (status === 404) return 'not_found';
  return 'unknown'; // offline, timeout, 429 without quota code, 5xx
}

class ApiEvidenceClient {
  /**
   * @param {object} o
   * @param {(action: string, method: string, data: object) => Promise<object>} o.call backend `api-evidence` workflow
   */
  constructor({ call, now = () => Date.now(), ttlMs = 60_000, backoffMs = 60_000, unavailableMs = 10 * 60_000 } = {}) {
    this.callWf = call;
    this.now = now;
    this.ttlMs = ttlMs;
    this.backoffMs = backoffMs;
    this.unavailableMs = unavailableMs;
    this.state = { state: 'untested', checked_at: null, error: null, until: 0 };
    this.cache = new Map(); // key → { at, value }
    this.inflight = new Map(); // key → Promise
    this.requests = 0; // backend calls actually made (tests check that caches hold)
  }

  status() { const { until, ...s } = this.state; return { ...s }; }
  iso() { return new Date(this.now()).toISOString(); }
  invalidate(prefix = '') { for (const k of [...this.cache.keys()]) if (k.startsWith(prefix)) this.cache.delete(k); }

  /** Clears the failure backoff and caches (Owner "Làm mới"). */
  refresh() { this.state.until = 0; this.invalidate(); }

  async request(action, method = 'GET', data = {}, { cache = method === 'GET', force = false } = {}) {
    if (!this.callWf) throw tagged('unavailable', 'Desktop chưa được nối với kho bằng chứng dùng chung.', { code: 'server_evidence_unavailable' });
    const t = this.now();
    if (!force && this.state.until > t && (this.state.state === 'unavailable' || this.state.state === 'unknown')) {
      throw tagged(this.state.state, this.state.error || 'Kho bằng chứng dùng chung chưa đọc được.', { code: this.state.state === 'unavailable' ? 'server_evidence_unavailable' : 'server_evidence_unknown', cached: true });
    }
    const key = `${action}|${method}|${JSON.stringify(data)}`;
    if (cache && !force) {
      const hit = this.cache.get(key);
      if (hit && t - hit.at < this.ttlMs) return hit.value;
      if (this.inflight.has(key)) return this.inflight.get(key);
    }
    const p = (async () => {
      this.requests++;
      try {
        const body = await this.callWf(action, method, data);
        if (body && body.api && body.api !== API) throw tagged('contract', `Kho bằng chứng trả hợp đồng khác (${body.api}).`, { code: 'contract_mismatch' });
        this.state = { state: 'available', checked_at: this.iso(), error: null, until: 0 };
        if (cache) this.cache.set(key, { at: this.now(), value: body });
        return body;
      } catch (e) {
        const c = classify(e);
        const message = String((e && e.message) || e).slice(0, 300);
        if (c === 'unavailable') this.state = { state: 'unavailable', checked_at: this.iso(), error: 'Máy chủ SEO-OPS chưa có kho bằng chứng dùng chung (api-evidence). Desktop dùng bằng chứng đã lưu trên máy này.', until: this.now() + this.unavailableMs };
        else if (c === 'unknown') this.state = { state: 'unknown', checked_at: this.iso(), error: `Không đọc được kho bằng chứng dùng chung lúc này (${message}).`, until: this.now() + this.backoffMs };
        else if (c !== 'quota' && c !== 'conflict' && c !== 'invalid' && c !== 'not_found') this.state = { ...this.state, checked_at: this.iso(), error: message };
        throw Object.assign(e instanceof Error ? e : new Error(message), { evidenceClass: c, code: (e && e.code) || (c === 'unavailable' ? 'server_evidence_unavailable' : null) });
      } finally { this.inflight.delete(key); }
    })();
    if (cache) this.inflight.set(key, p);
    return p;
  }

  // ---- reads -------------------------------------------------------------------------------------------
  capabilities(opts = {}) { return this.request('capabilities', 'GET', {}, opts); }
  /** Light list (no payload) unless withPayload. refs: up to 100 refs. */
  evidenceList({ capability = null, provider = null, query = null, refs = null, freshOnly = false, limit = 100, withPayload = false } = {}, opts = {}) {
    return this.request('evidence', 'GET', {
      ...(capability ? { capability } : {}), ...(provider ? { provider } : {}), ...(query ? { query } : {}),
      ...(refs && refs.length ? { refs: refs.slice(0, 100).join(',') } : {}), ...(freshOnly ? { fresh_only: '1' } : {}),
      limit: Math.max(1, Math.min(200, limit)), ...(withPayload ? { with_payload: '1' } : {}),
    }, opts);
  }
  evidence(ref, opts = {}) { return this.request('evidence', 'GET', { ref }, opts); }
  aggregate(refs = null, opts = {}) { return this.request('aggregate', 'GET', refs && refs.length ? { refs: refs.slice(0, 100).join(',') } : {}, opts); }
  quota(provider = 'serpapi', opts = {}) { return this.request('quota', 'GET', { provider, days: 30 }, opts); }
  discoveryTask(connectionRef, opts = {}) { return this.request('discovery-task', 'GET', { connection_ref: connectionRef }, opts); }

  // ---- writes (never cached; caches of what they change are dropped) ------------------------------------
  async serp(body) { try { return await this.request('serp', 'POST', { consumer: 'market-research', ...body }, { cache: false }); } finally { if (!body.dry_run) { this.invalidate('evidence|'); this.invalidate('quota|'); this.invalidate('capabilities|'); } } }
  async engine(body) { try { return await this.request('engine', 'POST', { consumer: 'market-research', ...body }, { cache: false }); } finally { if (!body.dry_run) { this.invalidate('evidence|'); this.invalidate('quota|'); this.invalidate('capabilities|'); } } }
  async recover(records, { dryRun = false, connectionRef = null, sourceLabel = 'desktop' } = {}) {
    try { return await this.request('recover', 'POST', { records, dry_run: dryRun, ...(connectionRef ? { connection_ref: connectionRef } : {}), source_label: sourceLabel }, { cache: false }); } finally { if (!dryRun) { this.invalidate('evidence|'); this.invalidate('capabilities|'); } }
  }
  async propose(body) { try { return await this.request('capability-propose', 'POST', body, { cache: false }); } finally { this.invalidate('capabilities|'); this.invalidate('discovery-task|'); } }
}

const TAG_RANK = Object.freeze({ verified: 5, stale: 4, discovered: 3, declared: 2, failed: 1 });

/**
 * Server capability tags of one API Connections row for one capability (best state across its provider
 * operations; derived operations are ignored: they need stored evidence, not the API).
 * null = the backend sends no tags (older deploy); {state:'unknown'} = tags were unreadable.
 */
function tagState(row, capability) {
  const tags = row && Array.isArray(row.capability_tags) ? row.capability_tags : null;
  if (!tags) return null;
  if (tags.some((t) => t && t.capability === '*' && t.state === 'unknown')) return { state: 'unknown', operations: [] };
  const mine = tags.filter((t) => t && t.capability === capability && !String(t.operation || '').startsWith('derived:'));
  if (!mine.length) return null;
  const best = mine.reduce((a, b) => ((TAG_RANK[b.state] || 0) > (TAG_RANK[a.state] || 0) ? b : a));
  const failed = mine.find((t) => t.state === 'failed');
  return { state: best.state, verified_at: best.verified_at || null, evidence_ref: best.evidence_ref || null, last_error: failed ? failed.last_error || null : null, source: best.source || null, operations: mine.map((t) => ({ operation: t.operation, state: t.state, verified_at: t.verified_at || null, last_error: t.last_error || null })) };
}

module.exports = { ApiEvidenceClient, classify, tagState, API };
