'use strict';

/**
 * Desktop Planning Context tool for agents run through Native Agent Core.
 *
 * One MCP server per Planning Agent run: Streamable HTTP (JSON responses), bound to 127.0.0.1 on a random port,
 * behind an unguessable path. It exposes ONE read-only tool:
 *   planning_context {site_id, topic?} → the Planning context of one website of the plan (Website Direction,
 *   Master Strategy, Market Research findings, Keyword Foundation, inventory matching the topic, ranked candidates)
 *   with the plan's context_ref and the refs the Agent may cite.
 * Core maps it to the application capability `planning.context` (appTools → operation `app`); the run's one allow
 * rule permits only that capability. The handler (`read`) owns the guards: Desktop limits the websites to the
 * plan / the duplicate under review, the backend checks owner, session, Prepare gate and records every read.
 */

const http = require('node:http');
const crypto = require('node:crypto');

const SERVER_NAME = 'seo-ops-planning';
const CAPABILITY = 'planning.context';
const PROTOCOL = '2025-06-18';

const PLANNING_CONTEXT_TOOL = {
  name: 'planning_context',
  description: 'Read-only SEO-OPS Planning context of ONE website of this plan: effective Website Direction, Master Strategy directions, approved Market Research findings (keep their classification), Keyword Foundation status, existing published articles matching the topic, ranked content candidates with their signals, the plan context_ref and `cite` (the only refs you may cite as basis). Call it once per website (and topic) you need; data is never invented.',
  inputSchema: {
    type: 'object',
    properties: {
      site_id: { type: 'integer', minimum: 1, description: 'Website id from the plan.' },
      topic: { type: 'string', maxLength: 120, description: 'Topic / keyword words to focus on (optional).' },
    },
    required: ['site_id'],
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

/** appTools for Native Agent Core: `server/tool` → application capability. */
function planningAppTools(serverName = SERVER_NAME) {
  return { [`${serverName}/planning_context`]: CAPABILITY };
}

/**
 * @param {object} o
 * @param {(args: {site_id: number, topic: string|null}) => Promise<object>} o.read
 * @param {(e: object) => void} [o.trace]
 * @returns {Promise<{url: string, name: string, entry: object, close: () => Promise<void>, calls: object[]}>}
 */
async function startPlanningContextMcp({ read, trace = () => {}, name = SERVER_NAME }) {
  if (typeof read !== 'function') throw new Error('planning_context needs a read handler');
  const token = crypto.randomBytes(18).toString('hex');
  const route = `/mcp/${token}`;
  const calls = [];
  const sessionId = crypto.randomUUID();

  const handle = async (msg) => {
    if (msg.method === 'initialize') {
      return { protocolVersion: (msg.params && msg.params.protocolVersion) || PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name, version: '1.0.0' } };
    }
    if (msg.method === 'ping') return {};
    if (msg.method === 'tools/list') return { tools: [PLANNING_CONTEXT_TOOL] };
    if (msg.method === 'tools/call') {
      const p = msg.params || {};
      const args = p.arguments || {};
      const started = Date.now();
      const siteId = Number(args.site_id);
      const topic = args.topic == null ? null : String(args.topic).slice(0, 120);
      const call = { tool: p.name, at: new Date().toISOString(), args: { site_id: Number.isFinite(siteId) ? siteId : null, topic } };
      calls.push(call);
      try {
        if (p.name !== PLANNING_CONTEXT_TOOL.name) throw Object.assign(new Error(`Unknown tool ${p.name}`), { kind: 'unknown_tool' });
        if (!Number.isInteger(siteId) || siteId <= 0) throw Object.assign(new Error('site_id must be a website id of this plan'), { kind: 'invalid_args' });
        const out = await read({ site_id: siteId, topic: topic && topic.trim() ? topic.trim() : null });
        Object.assign(call, { ok: true, ms: Date.now() - started, read_id: out.read_id || null, context_ref: out.context_ref || null, refs: out.cite && Array.isArray(out.cite.all) ? out.cite.all.length : 0, prepare_complete: out.prepare_complete === true });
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

/** Providers whose Native Agent Core sessions can call Desktop MCP tools under the restricted profile. */
const PLANNING_TOOL_PROVIDERS = Object.freeze({
  'google-antigravity': { label: 'Antigravity' },
  opencode: { label: 'OpenCode' },
  'mock-acp': { label: 'Mock ACP (giả lập, không phải AI thật)', mock: true },
});

/**
 * Native Agent Core agent for Planning runs: `restricted` profile, Desktop's planning MCP server, ONE allow rule for
 * the capability `planning.context`. Every other tool (provider web, files, shell, other MCP) stays refused; the run
 * is unattended (`interactive: false`), so nothing asks the Owner.
 */
function planningAgentFactory({ baseDir, mockAgentPath = null, logger = null, createAgent = null }) {
  const path = require('node:path');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  return ({ providerId, mcp }) => {
    const core = createAgent || require('@trung8356621/native-agent-core').createAgent;
    return core({
      appId: 'seo-ops-desktop-planning',
      provider: providerId,
      workspace: path.join(baseDir, providerId, 'workspace'),
      jobsDir: path.join(baseDir, providerId, 'jobs'),
      permissionPolicy: { allowedTools: [], autoAllowTools: false },
      mcpServers: [mcp.entry],
      appTools: planningAppTools(mcp.name),
      permissions: { rules: [{ id: 'planning-context-read', effect: 'allow', operations: ['app'], resources: [CAPABILITY] }], interactive: false },
      ...(providerId === 'mock-acp' && mockAgentPath ? { mockAgentPath } : {}),
      logger: logger || quiet,
    });
  };
}

module.exports = { startPlanningContextMcp, planningAppTools, planningAgentFactory, PLANNING_CONTEXT_TOOL, PLANNING_TOOL_PROVIDERS, SERVER_NAME, CAPABILITY };
