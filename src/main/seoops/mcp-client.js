'use strict';

const http = require('node:http');
const https = require('node:https');

/** Node's fetch gives up when no response header arrives within 5 minutes, whatever the abort signal says. */
const FETCH_HEADERS_LIMIT_MS = 300000;

/**
 * One ordinary call to SEO-OPS. The Native Manager is the Owner's own tool, so a busy server is waited for instead of
 * reported as a failure; the limit only ends a call that will never answer.
 */
const CALL_TIMEOUT_MS = 120000;
/** How many times one call waits for the server's calls-per-minute limit before it reports it. */
const RATE_WAITS = 2;

/**
 * Milliseconds to wait when the server refused a call for its calls-per-minute limit, else 0. That limit refuses before
 * anything runs, so a write is as safe to repeat as a read. A refusal with its own code (api_quota_exceeded) is an
 * answer, never repeated.
 */
function rateWaitMs(res, body) {
  if (res.status !== 429 || (body && body.error && body.error.code)) return 0;
  const seconds = res.headers ? Number(res.headers.get('retry-after')) : 0;
  return seconds > 0 && seconds <= 65 ? seconds * 1000 + 500 : 0;
}

/** fetch-shaped request without that limit, for the few server jobs that take longer. Ends by `signal` only. */
function longFetch(url, { method = 'GET', headers = {}, body = null, signal } = {}) {
  return new Promise((resolve, reject) => {
    const lib = String(url).startsWith('https:') ? https : http;
    const payload = body == null ? null : Buffer.from(body, 'utf8');
    const req = lib.request(url, { method, signal, headers: { ...headers, ...(payload ? { 'Content-Length': payload.length } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: new Headers(Object.entries(res.headers).map(([k, v]) => [k, String(v)])), json: async () => JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.setSocketKeepAlive(true, 30000); // minutes without traffic: keep NAT/firewall state alive
    req.on('error', reject);
    req.end(payload);
  });
}

/**
 * Minimal client for the SEO-OPS External Agent MCP server, used by the Desktop main process only for
 * the connection check, the website list and the routing step (seo.intent_route) that runs before every
 * native-provider turn. Further data calls, if any, are made by the native agent itself.
 */
class SeoOpsMcpClient {
  constructor({ baseUrl, apiKey, fetchImpl = globalThis.fetch, timeoutMs = CALL_TIMEOUT_MS, pause = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    this.pause = pause;
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.seq = 1;
  }

  /** Calls that need more than the ordinary limit — still below nginx 900s. */
  resolveTimeoutMs(relPath, override = null) {
    if (override != null) return override;
    const path = String(relPath || '');
    // Planning over six websites: context reads, the Agent result and the staff plan each rebuild large candidate pools.
    if (/workflows\/planning\/(session-|schedule|prepare-(readiness|audit))/.test(path)) return Math.max(this.timeoutMs, 180000);
    // The last Apply call maps every kept keyword of the run and verifies it (6,840 keywords take minutes).
    if (/workflows\/foundation\/(apply|verify)\b/.test(path)) return Math.max(this.timeoutMs, 290000);
    // KF V6 Candidate Grouping V2 embeds the whole run inventory + Tag/Catalog concept matches server-side (no
    // Provider) — minutes on a 1k+ inventory, about 9 minutes on 6.8k. Still below nginx 900s.
    if (/workflows\/foundation\/semantic-groups\b/.test(path)) return Math.max(this.timeoutMs, 870000);
    return this.timeoutMs;
  }

  transportError(err, { method, path, timeoutMs }) {
    const aborted = err && (err.name === 'AbortError' || err.code === 'ABORT_ERR');
    const kind = aborted ? 'timeout' : 'offline';
    const cause = aborted ? `AbortError after ${timeoutMs}ms` : String((err && (err.message || err.code)) || 'network failure');
    const message = aborted
      ? `SEO-OPS timeout after ${timeoutMs}ms (${method} ${path}).`
      : `SEO-OPS network error (${method} ${path}): ${cause}.`;
    return new SeoOpsError(kind, message, { method, path, timeoutMs, cause });
  }

  get mcpUrl() { return `${this.baseUrl}/api/v1/external-agent/mcp`; }

  get discoveryUrl() { return `${this.baseUrl}/api/v1/external-agent/context`; }

  async rpc(method, params, { siteId = null, dataLanguage = null, waits = RATE_WAITS } = {}) {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${this.apiKey}`,
    };
    if (siteId) headers['X-Site-Id'] = String(siteId);
    if (dataLanguage) headers['X-SEO-OPS-Data-Language'] = String(dataLanguage);
    const timeoutMs = this.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await this.fetch(this.mcpUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: this.seq++, method, params }),
        signal: controller.signal,
      });
    } catch (err) {
      throw this.transportError(err, { method: `MCP ${method}`, path: this.mcpUrl.replace(this.baseUrl, ''), timeoutMs });
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 401) throw new SeoOpsError('auth_required', 'SEO-OPS rejected the connection key.');
    const body = await res.json().catch(() => null);
    const wait = waits > 0 ? rateWaitMs(res, body) : 0;
    if (wait) {
      await this.pause(wait);
      return this.rpc(method, params, { siteId, dataLanguage, waits: waits - 1 });
    }
    if (res.status === 429) throw new SeoOpsError('rate_limited', 'SEO-OPS đang giới hạn số lượt gọi (HTTP 429). Thử lại sau một phút.');
    if (!body) throw new SeoOpsError('provider_error', `Unexpected SEO-OPS response (HTTP ${res.status}).`);
    if (res.status === 403 && body.error && body.error.code === 'manager_required') {
      throw new SeoOpsError('permission_denied', 'Desktop Manager chỉ dành cho Manager trở lên. Tài khoản của connection key không có (hoặc không còn) quyền Manager.');
    }
    if (body.error) {
      const kind = res.status === 403 || /permission/i.test(body.error.message || '') ? 'permission_denied' : 'provider_error';
      throw new SeoOpsError(kind, body.error.message || 'SEO-OPS error');
    }
    // An answer with neither error nor result is not an empty list: read as one, it showed up as "missing scope".
    if (body.result === undefined) throw new SeoOpsError('provider_error', `Unexpected SEO-OPS response (HTTP ${res.status}).`);
    return body.result;
  }

  /** initialize + connection summary (id, name, scopes, read_only, account_owner_id, site_id). */
  async connect() {
    const result = await this.rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'seo-ops-desktop-agent', version: '0.1.0' },
    });
    const connection = result && result.connection ? result.connection : {};
    return { serverInfo: result && result.serverInfo, protocolVersion: result && result.protocolVersion, connection };
  }

  async listTools() {
    const result = await this.rpc('tools/list', {});
    return (result && result.tools ? result.tools : []).map((t) => t.name);
  }

  async listSites() {
    const result = await this.rpc('tools/call', { name: 'seo.site_list', arguments: {} });
    const data = result && (result.structuredContent || parseText(result));
    return { sites: (data && data.sites) || [], connectionSiteId: data ? data.connection_site_id : null };
  }

  /**
   * R-1 Unified Semantic Skill Routing: the SEO-OPS Semantic Router, implicit skill and context preparation for
   * one question (`seo.intent_route`, no model on the server). Called by the Desktop main process BEFORE a native
   * provider runs, so routing never depends on the provider choosing to call a tool.
   */
  async intentRoute(siteId, dataLanguage, question, history = []) {
    try {
      const result = await this.rpc('tools/call', { name: 'seo.intent_route', arguments: { site_id: siteId, data_language: dataLanguage, question, history } }, { siteId, dataLanguage });
      const data = result && (result.structuredContent || parseText(result));
      if (!data || typeof data !== 'object') throw new SeoOpsError('provider_error', 'Unexpected seo.intent_route response.');
      return data;
    } catch (err) {
      if (err instanceof SeoOpsError && /unknown or unavailable tool|not available/i.test(err.message)) {
        throw new SeoOpsError('route_unavailable', 'SEO-OPS server has no seo.intent_route yet.');
      }
      throw err;
    }
  }

  /** seo.data_read (read-only) -> structuredContent. */
  async dataRead(siteId, dataLanguage, resource, args = {}) {
    const result = await this.rpc('tools/call', { name: 'seo.data_read', arguments: { site_id: siteId, data_language: dataLanguage, resource, ...args } }, { siteId, dataLanguage });
    const data = result && (result.structuredContent || parseText(result));
    if (!data || typeof data !== 'object') throw new SeoOpsError('provider_error', 'Unexpected seo.data_read response.');
    return data;
  }

  /**
   * Native Manager API (same Bearer key; backend enforces Manager-or-above and the effective site scope on
   * every request). Returns {status, body}; 404 means the backend does not offer this capability yet.
   * `headers`: extra headers (an Agent Run names itself and its prohibitions); they never replace the ones below.
   * `signal`: the caller stopped; reported as `cancelled`, not as a timeout.
   */
  async manager(method, relPath, { query = null, body = null, timeoutMs: timeoutOverride = null, waits = RATE_WAITS, headers = null, signal = null, token = null } = {}) {
    const path = relPath.replace(/^\/+/, '');
    const url = new URL(`${this.baseUrl}/api/v1/external-agent/manager/${path}`);
    for (const [k, v] of Object.entries(query || {})) {
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v)) for (const x of v) url.searchParams.append(`${k}[]`, String(x)); // PHP array: refs[]=a&refs[]=b
      else url.searchParams.set(k, String(v));
    }
    const timeoutMs = this.resolveTimeoutMs(path, timeoutOverride);
    const stopped = () => new SeoOpsError('cancelled', 'Đã dừng.');
    if (signal && signal.aborted) throw stopped();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const stop = () => controller.abort();
    if (signal) signal.addEventListener('abort', stop, { once: true });
    let res;
    try {
      const send = timeoutMs > FETCH_HEADERS_LIMIT_MS && this.fetch === globalThis.fetch ? longFetch : this.fetch;
      res = await send(url.toString(), {
        method,
        headers: { ...(headers || {}), Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token || this.apiKey}` }, // token: an Agent Run speaks for itself (P17)
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
    } catch (err) {
      if (signal && signal.aborted) throw stopped();
      throw this.transportError(err, { method, path: `manager/${path}`, timeoutMs });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', stop);
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new SeoOpsError('offline', `SEO-OPS HTTP ${res.status} (${method} manager/${path}).`, {
        method, path: `manager/${path}`, status: res.status, timeoutMs,
      });
    }
    const json = await res.json().catch(() => null);
    const wait = waits > 0 ? rateWaitMs(res, json) : 0;
    if (wait) {
      await this.pause(wait);
      return this.manager(method, relPath, { query, body, timeoutMs: timeoutOverride, waits: waits - 1, headers, signal, token });
    }
    const expired = !!token && !!json && !!json.error && json.error.code === 'run_expired';
    if (res.status === 401 && !expired) throw new SeoOpsError('auth_required', 'SEO-OPS rejected the connection key.');
    return { status: res.status, body: json };
  }

  /** ACP HTTP MCP server entry for a session, pinned to one site, with native (dot-free) tool names. */
  mcpServerEntry(siteId, dataLanguage, ledgerKey = null) {
    return {
      type: 'http',
      name: 'seo-ops',
      url: this.mcpUrl,
      headers: [
        { name: 'Authorization', value: `Bearer ${this.apiKey}` },
        { name: 'X-Site-Id', value: String(siteId) },
        ...(dataLanguage ? [{ name: 'X-SEO-OPS-Data-Language', value: String(dataLanguage) }] : []),
        // B-08: native runtimes (agy) drop dotted tool names; ask SEO-OPS for the dot-free catalog only.
        { name: 'X-SEO-OPS-Tool-Names', value: 'native' },
        // V0.4 Plan V2: server-side retrieval ledger of this conversation (refs delivered; D-85).
        ...(ledgerKey ? [{ name: 'X-Native-Ledger', value: String(ledgerKey) }] : []),
      ],
    };
  }
}

function parseText(result) {
  const text = result && Array.isArray(result.content) && result.content[0] && result.content[0].text;
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

function normalizeBaseUrl(url) {
  const u = new URL(String(url || '').trim());
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) {
    throw new SeoOpsError('permission_denied', 'SEO-OPS URL must use HTTPS.');
  }
  return `${u.protocol}//${u.host}`;
}

class SeoOpsError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.kind = kind;
    Object.assign(this, extra);
  }
}

module.exports = { SeoOpsMcpClient, SeoOpsError, normalizeBaseUrl, CALL_TIMEOUT_MS };
