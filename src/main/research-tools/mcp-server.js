'use strict';

/**
 * Desktop research MCP server: Streamable HTTP (JSON responses), bound to 127.0.0.1 on a random port, one
 * per research run, behind an unguessable path. It exposes two read-only tools backed by a run Ledger:
 *   web_search {query, limit?}   → results with a source_ref (WEB-n)
 *   web_fetch  {url, focus?}     → page text with a source_ref (WEB-n)
 * Native Agent Core maps them to application capabilities (appTools → operation `app`); the run's permission
 * rule allows only those. Every JSON-RPC exchange is traced (no page text in the trace).
 *
 * Optional third tool (Market Research agent Quick Audit): serp_search {query, reason, gl?, device?} → a Google SERP
 * snapshot through the Owner's SerpApi connection on SEO-OPS (capability `serp.search`). The handler owns the
 * budget and the reuse of stored evidence; this server only routes the call. A server exposes only the tools it is
 * given (web tools need a ledger, serp_search a serp handler).
 */

const http = require('node:http');
const crypto = require('node:crypto');

const SERVER_NAME = 'seo-ops-research';
const PROTOCOL = '2025-06-18';

const TOOLS = [
  {
    name: 'web_search',
    description: 'Read-only web search run by SEO-OPS Desktop for the research market. Returns up to 8 organic results (url, title, snippet, domain, own_site) and a source_ref (WEB-n) to cite. own_site=true marks the Owner\'s own websites.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Search query in the research language.' }, limit: { type: 'integer', minimum: 1, maximum: 8 } }, required: ['query'] },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'web_fetch',
    description: 'Read-only: SEO-OPS Desktop downloads one public web page (http/https, robots.txt respected) and returns its title, publication date when present, headings and readable text with a source_ref (WEB-n) to cite. Use "focus" (comma-separated terms) to get the text around those terms.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, focus: { type: 'string' } }, required: ['url'] },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

const SERP_TOOL = {
  name: 'serp_search',
  description: 'Google SERP snapshot (organic results, SERP features, provenance) through the Owner\'s SerpApi connection on SEO-OPS. A NEW query spends 1 real search from a small paid quota; a query already fetched for this research session is returned from stored evidence for free (reused: true). The run has a hard budget of real searches; when it is used up the tool refuses. Features are "present" or "not_observed" — not_observed means not seen in this one fetch, never "absent". Cite the returned source_ref (SERP-xxxxxxxx).',
  inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Search query exactly as a user in the research market would type it.' }, reason: { type: 'string', description: 'Which finding(s) this query helps verify and why.' }, gl: { type: 'string', description: 'Country code, default = research market.' }, device: { type: 'string', enum: ['desktop', 'mobile'] } }, required: ['query', 'reason'] },
  annotations: { readOnlyHint: true, openWorldHint: true },
};

/** appTools for Native Agent Core: `server/tool` → application capability id (only the tools the server exposes). */
function appToolsFor(serverName = SERVER_NAME, { web = true, serp = false } = {}) {
  return { ...(web ? { [`${serverName}/web_search`]: 'web.search', [`${serverName}/web_fetch`]: 'web.fetch' } : {}), ...(serp ? { [`${serverName}/serp_search`]: 'serp.search' } : {}) };
}

/**
 * @param {object} o
 * @param {import('./web-research').Ledger} o.ledger
 * @param {(e: object) => void} [o.trace]
 * @param {AbortSignal} [o.signal] run signal (aborts in-flight requests)
 * @returns {Promise<{url: string, name: string, entry: object, close: () => Promise<void>, calls: object[]}>}
 */
async function startResearchMcp({ ledger = null, serp = null, trace = () => {}, signal = null, name = SERVER_NAME }) {
  const tools = [...(ledger ? TOOLS : []), ...(serp ? [SERP_TOOL] : [])];
  const token = crypto.randomBytes(18).toString('hex');
  const route = `/mcp/${token}`;
  const calls = [];
  const sessionId = crypto.randomUUID();

  const handle = async (msg) => {
    if (msg.method === 'initialize') {
      return { protocolVersion: (msg.params && msg.params.protocolVersion) || PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name, version: '1.0.0' } };
    }
    if (msg.method === 'ping') return {};
    if (msg.method === 'tools/list') return { tools };
    if (msg.method === 'tools/call') {
      const p = msg.params || {};
      const args = p.arguments || {};
      const started = Date.now();
      const call = { tool: p.name, at: new Date().toISOString(), args: p.name === 'web_search' ? { query: String(args.query || '').slice(0, 200), limit: args.limit || null } : p.name === 'serp_search' ? { query: String(args.query || '').slice(0, 200), reason: String(args.reason || '').slice(0, 200), gl: args.gl || null, device: args.device || null } : { url: String(args.url || '').slice(0, 500), focus: args.focus ? String(args.focus).slice(0, 120) : null } };
      calls.push(call);
      try {
        let out;
        if (p.name === 'web_search' && ledger) out = await ledger.search({ query: args.query, limit: args.limit }, { signal });
        else if (p.name === 'web_fetch' && ledger) out = await ledger.fetch({ url: args.url, focus: args.focus }, { signal });
        else if (p.name === 'serp_search' && serp) out = await serp.search({ query: args.query, reason: args.reason, gl: args.gl, device: args.device }, { signal });
        else throw Object.assign(new Error(`Unknown tool ${p.name}`), { kind: 'unknown_tool' });
        Object.assign(call, { ok: true, ms: Date.now() - started, source_ref: out.source_ref, results: out.results ? out.results.length : undefined, url: out.url || undefined, chars: out.chars, reused: out.reused, searches_left: out.searches_left });
        trace({ dir: 'call', ...call });
        return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
      } catch (e) {
        Object.assign(call, { ok: false, ms: Date.now() - started, error: e.kind || 'error', message: String(e.message || e).slice(0, 200) });
        trace({ dir: 'call', ...call });
        return { content: [{ type: 'text', text: JSON.stringify({ error: e.kind || 'error', message: String(e.message || e).slice(0, 300) }) }], isError: true };
      }
    }
    if (typeof msg.method === 'string' && msg.method.startsWith('notifications/')) return undefined;
    throw Object.assign(new Error(`Method not found: ${msg.method}`), { rpc: -32601 });
  };

  const server = http.createServer((req, res) => {
    const remote = req.socket.remoteAddress || '';
    if (!/^(::ffff:)?127\.0\.0\.1$|^::1$/.test(remote) || req.url !== route) { res.writeHead(404).end(); return; }
    if (req.method === 'GET') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
    if (req.method === 'DELETE') { res.writeHead(200).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; if (body.length > 1_000_000) req.destroy(); });
    req.on('end', async () => {
      let msgs;
      try { msgs = JSON.parse(body); } catch { res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })); return; }
      const batch = Array.isArray(msgs);
      const replies = [];
      for (const msg of batch ? msgs : [msgs]) {
        if (!msg || typeof msg !== 'object') continue;
        try {
          const result = await handle(msg);
          if (msg.id !== undefined && msg.id !== null) replies.push({ jsonrpc: '2.0', id: msg.id, result: result || {} });
        } catch (e) {
          if (msg.id !== undefined && msg.id !== null) replies.push({ jsonrpc: '2.0', id: msg.id, error: { code: e.rpc || -32603, message: String(e.message || e).slice(0, 300) } });
        }
        if (msg.method && msg.method !== 'tools/call') trace({ dir: 'rpc', method: msg.method });
      }
      if (!replies.length) { res.writeHead(202, { 'Mcp-Session-Id': sessionId }).end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId });
      res.end(JSON.stringify(batch ? replies : replies[0]));
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}${route}`;
  return {
    name,
    url,
    calls,
    entry: { type: 'http', name, url, headers: [] },
    close: () => new Promise((resolve) => { server.closeAllConnections && server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

module.exports = { startResearchMcp, appToolsFor, TOOLS, SERP_TOOL, SERVER_NAME };
