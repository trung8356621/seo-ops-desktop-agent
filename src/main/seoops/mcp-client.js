'use strict';

/**
 * Minimal client for the SEO-OPS External Agent MCP server, used by the Desktop main process only for
 * the connection check, the website list and the routing step (seo.intent_route) that runs before every
 * native-provider turn. Further data calls, if any, are made by the native agent itself.
 */
class SeoOpsMcpClient {
  constructor({ baseUrl, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 20000 }) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.seq = 1;
  }

  get mcpUrl() { return `${this.baseUrl}/api/v1/external-agent/mcp`; }

  get discoveryUrl() { return `${this.baseUrl}/api/v1/external-agent/context`; }

  async rpc(method, params, { siteId = null, dataLanguage = null } = {}) {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${this.apiKey}`,
    };
    if (siteId) headers['X-Site-Id'] = String(siteId);
    if (dataLanguage) headers['X-SEO-OPS-Data-Language'] = String(dataLanguage);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res;
    try {
      res = await this.fetch(this.mcpUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: this.seq++, method, params }),
        signal: controller.signal,
      });
    } catch (err) {
      throw new SeoOpsError(err.name === 'AbortError' ? 'timeout' : 'offline', 'SEO-OPS server unreachable.');
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 401) throw new SeoOpsError('auth_required', 'SEO-OPS rejected the connection key.');
    const body = await res.json().catch(() => null);
    if (!body) throw new SeoOpsError('provider_error', `Unexpected SEO-OPS response (HTTP ${res.status}).`);
    if (body.error) {
      const kind = /permission/i.test(body.error.message || '') ? 'permission_denied' : 'provider_error';
      throw new SeoOpsError(kind, body.error.message || 'SEO-OPS error');
    }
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

  /** ACP HTTP MCP server entry for a session, pinned to one site, with native (dot-free) tool names. */
  mcpServerEntry(siteId, dataLanguage) {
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
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

module.exports = { SeoOpsMcpClient, SeoOpsError, normalizeBaseUrl };
