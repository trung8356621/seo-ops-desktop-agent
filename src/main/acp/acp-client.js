'use strict';

const { EventEmitter } = require('node:events');
const { loadSdk, SdkPeer, isRpcError } = require('./sdk-peer');
const { decidePermission } = require('./permission-policy');

const ACP_PROTOCOL_VERSION = 1;

/**
 * ACP client for one native agent process (e.g. `agy acp`). Several sessions may share the process.
 * Emits 'session-event' (sessionId, event) with normalized events and 'exit' when the process stops.
 */
class AcpConnection extends EventEmitter {
  /**
   * @param {object} opts
   * @param {() => import('node:child_process').ChildProcess} opts.spawn  starts the native process
   * @param {{name: string, version: string}} opts.clientInfo
   * @param {() => {autoAllowSeoTools: boolean}} opts.policy
   * @param {number} [opts.initTimeoutMs]
   * @param {number} [opts.promptTimeoutMs]
   */
  constructor({ spawn, clientInfo, policy, initTimeoutMs = 30000, promptTimeoutMs = 240000, trace = null }) {
    super();
    this.trace = typeof trace === 'function' ? trace : () => {};
    this.spawnFn = spawn;
    this.clientInfo = clientInfo;
    this.policy = policy;
    this.initTimeoutMs = initTimeoutMs;
    this.promptTimeoutMs = promptTimeoutMs;
    this.child = null;
    this.peer = null;
    this.info = null;
    this.sessions = new Map();
    this.pendingPermissions = new Map();
    this.permissionSeq = 0;
    this.stderrTail = '';
    this.starting = null;
  }

  get running() { return this.peer !== null && !this.peer.closed; }

  start() {
    if (this.running) return Promise.resolve(this.info);
    if (!this.starting) {
      this.starting = this.startOnce().finally(() => { this.starting = null; });
    }
    return this.starting;
  }

  async startOnce() {
    // Load the ESM SDK before spawning so no process event can be missed while the module loads.
    const sdk = await loadSdk();
    const child = this.spawnFn();
    this.child = child;
    child.stderr && child.stderr.on('data', (d) => {
      this.stderrTail = (this.stderrTail + d.toString('utf8')).slice(-4000);
    });
    const peer = new SdkPeer(sdk, child.stdout, child.stdin, {
      name: this.clientInfo && this.clientInfo.name,
      notifications: { 'session/update': (params) => this.onSessionUpdate(params) },
      requests: { 'session/request_permission': (params) => this.onPermissionRequest(params) },
    });
    this.peer = peer;
    child.on('exit', (code, signal) => {
      peer.close(new Error(`agent exited (${code ?? signal})`));
      this.failAllPermissions();
      for (const [sessionId, s] of this.sessions) {
        if (s.running) this.emitSession(sessionId, { type: 'run.failed', error: { kind: 'offline', message: 'Native runtime stopped.' } });
        s.running = false;
      }
      this.peer = null;
      this.emit('exit', { code, signal });
    });
    child.on('error', (err) => {
      peer.close(err);
      this.emit('spawn-error', err);
    });

    const result = await peer.request('initialize', {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: this.clientInfo,
    }, { timeoutMs: this.initTimeoutMs });
    if (!result || result.protocolVersion !== ACP_PROTOCOL_VERSION) {
      this.stop();
      throw new ProviderError('unsupported', `Agent speaks ACP protocol ${result && result.protocolVersion}, client needs ${ACP_PROTOCOL_VERSION}.`);
    }
    const caps = result.agentCapabilities || {};
    this.trace({ event: 'initialize', agentInfo: result.agentInfo || null, agentCapabilities: caps, authMethods: (result.authMethods || []).map((m) => m.id) });
    this.info = {
      agentInfo: result.agentInfo || null,
      protocolVersion: result.protocolVersion,
      loadSession: caps.loadSession === true,
      resume: !!(caps.sessionCapabilities && caps.sessionCapabilities.resume),
      close: !!(caps.sessionCapabilities && caps.sessionCapabilities.close),
      mcpHttp: !!(caps.mcpCapabilities && caps.mcpCapabilities.http),
      authMethods: Array.isArray(result.authMethods) ? result.authMethods.map((m) => ({ id: m.id, name: m.name, type: m.type || 'agent' })) : [],
    };
    return this.info;
  }

  /** @returns {Promise<string>} sessionId */
  async newSession({ cwd, mcpServers }) {
    this.assertRunning();
    this.assertHttpMcp(mcpServers);
    try {
      const result = await this.peer.request('session/new', { cwd, mcpServers });
      this.trackSession(result.sessionId);
      return result.sessionId;
    } catch (err) {
      throw classify(err);
    }
  }

  /** Re-opens a stored provider session (resume preferred: no history replay). */
  async openSession({ sessionId, cwd, mcpServers }) {
    this.assertRunning();
    this.assertHttpMcp(mcpServers);
    if (this.sessions.has(sessionId)) return 'active';
    try {
      if (this.info.resume) {
        await this.peer.request('session/resume', { sessionId, cwd, mcpServers });
        this.trackSession(sessionId);
        return 'resumed';
      }
      if (this.info.loadSession) {
        const s = this.trackSession(sessionId);
        s.replaying = true;
        try {
          await this.peer.request('session/load', { sessionId, cwd, mcpServers });
        } finally {
          s.replaying = false;
        }
        return 'loaded';
      }
    } catch (err) {
      this.sessions.delete(sessionId);
      throw classify(err);
    }
    throw new ProviderError('unsupported', 'Agent cannot resume or load sessions.');
  }

  /** Sends one user prompt; resolves with the stop reason. Events stream through 'session-event'. */
  async prompt(sessionId, text) {
    this.assertRunning();
    const s = this.sessions.get(sessionId);
    if (!s) throw new ProviderError('unsupported', 'Unknown session.');
    if (s.running) throw new ProviderError('busy', 'A turn is already running in this conversation.');
    s.running = true;
    s.cancelled = false;
    s.seenReadCalls.clear();
    this.emitSession(sessionId, { type: 'run.started' });
    try {
      const result = await this.peer.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }, { timeoutMs: this.promptTimeoutMs });
      const stopReason = result && result.stopReason;
      if (stopReason === 'cancelled' || s.cancelled) {
        this.emitSession(sessionId, { type: 'run.cancelled' });
      } else if (stopReason === 'refusal') {
        this.emitSession(sessionId, { type: 'run.failed', error: { kind: 'refusal', message: 'The agent refused this request.' } });
      } else {
        this.emitSession(sessionId, { type: 'run.completed', stopReason });
      }
      return stopReason;
    } catch (err) {
      const e = classify(err);
      if (e.kind === 'timeout') {
        s.cancelled = true;
        this.peer.notify('session/cancel', { sessionId });
        this.sessions.delete(sessionId);
      }
      this.emitSession(sessionId, { type: 'run.failed', error: { kind: e.kind, message: e.message } });
      throw e;
    } finally {
      s.running = false;
    }
  }

  cancel(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s || !s.running || !this.running) return false;
    s.cancelled = true;
    this.peer.notify('session/cancel', { sessionId });
    for (const [key, p] of this.pendingPermissions) {
      if (p.sessionId === sessionId) {
        this.pendingPermissions.delete(key);
        p.resolve({ outcome: { outcome: 'cancelled' } });
      }
    }
    return true;
  }

  prepareSessionContext(sessionId, prepared) {
    const s = this.sessions.get(sessionId);
    if (!s) return false;
    s.preparedResources = preparedResources(prepared);
    return true;
  }

  /** Answers a permission the user was asked about. */
  resolvePermission(requestKey, allow) {
    const p = this.pendingPermissions.get(requestKey);
    if (!p) return false;
    this.pendingPermissions.delete(requestKey);
    const optionId = allow ? p.allowOptionId : p.rejectOptionId;
    p.resolve(optionId ? { outcome: { outcome: 'selected', optionId } } : { outcome: { outcome: 'cancelled' } });
    this.emitSession(p.sessionId, { type: allow ? 'tool.allowed' : 'tool.blocked', tool: p.tool, title: p.title, by: 'user' });
    return true;
  }

  stop() {
    this.failAllPermissions();
    if (this.child && this.child.exitCode === null) {
      try { this.child.stdin.end(); } catch { /* ignore */ }
      const child = this.child;
      setTimeout(() => { if (child.exitCode === null) child.kill(); }, 1500).unref();
    }
  }

  // --- internals -------------------------------------------------------------------------------------

  trackSession(sessionId) {
    const s = { running: false, cancelled: false, replaying: false, seenReadCalls: new Set(), preparedResources: new Set() };
    this.sessions.set(sessionId, s);
    return s;
  }

  assertRunning() {
    if (!this.running || !this.info) throw new ProviderError('offline', 'Native runtime is not running.');
  }

  assertHttpMcp(mcpServers) {
    if (mcpServers.some((m) => m.type === 'http') && !this.info.mcpHttp) {
      throw new ProviderError('unsupported', 'Agent does not advertise HTTP MCP support (mcpCapabilities.http).');
    }
  }

  emitSession(sessionId, event) { this.emit('session-event', sessionId, event); }

  onSessionUpdate(params) {
    const sessionId = params.sessionId;
    const s = this.sessions.get(sessionId);
    if (!s || s.replaying) return;
    const u = params.update || {};
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
        if (u.content && u.content.type === 'text') this.emitSession(sessionId, { type: 'message.delta', text: u.content.text });
        break;
      case 'agent_thought_chunk':
        this.emitSession(sessionId, { type: 'thinking' }); // reasoning text is never forwarded to the UI
        break;
      case 'tool_call':
        this.trace({ event: 'tool_call', title: u.title, kind: u.kind, status: u.status });
        this.emitSession(sessionId, { type: 'tool.started', toolCallId: u.toolCallId, title: u.title, kind: u.kind || 'other', status: u.status || 'pending' });
        break;
      case 'tool_call_update':
        if (u.status === 'completed' || u.status === 'failed') {
          this.emitSession(sessionId, { type: 'tool.completed', toolCallId: u.toolCallId, status: u.status, title: u.title || null });
        } else if (u.status) {
          this.emitSession(sessionId, { type: 'tool.updated', toolCallId: u.toolCallId, status: u.status, title: u.title || null });
        }
        break;
      case 'plan':
        this.emitSession(sessionId, { type: 'plan', entries: (u.entries || []).map((e) => ({ content: e.content, status: e.status })) });
        break;
      case 'usage_update':
        this.emitSession(sessionId, { type: 'usage.updated', used: u.used, size: u.size, cost: u.cost || null });
        break;
      default:
        break;
    }
  }

  onPermissionRequest(params) {
    const toolCall = params.toolCall || {};
    const title = typeof toolCall.title === 'string' ? toolCall.title : (toolCall.toolCallId || 'tool');
    const { decision, tool, optionId } = decidePermission(params, this.policy());
    this.trace({ event: 'permission', decision, tool, toolCall: { title: toolCall.title, kind: toolCall.kind, name: toolCall.name, rawInputKeys: toolCall.rawInput && typeof toolCall.rawInput === 'object' ? Object.keys(toolCall.rawInput) : null }, optionKinds: (params.options || []).map((o) => o.kind) });
    const reject = { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } };
    const session = this.sessions.get(params.sessionId);
    if (decision === 'allow' && isRedundantRead(tool, toolCall, session)) {
      this.emitSession(params.sessionId, { type: 'tool.blocked', tool, title, kind: toolCall.kind || null, by: 'prepared_context' });
      return reject;
    }
    if (decision === 'reject') {
      this.emitSession(params.sessionId, { type: 'tool.blocked', tool: null, title, kind: toolCall.kind || null, by: 'policy' });
      return reject;
    }
    if (decision === 'allow') {
      if (session) session.seenReadCalls.add(readFingerprint(tool, toolCall));
      this.emitSession(params.sessionId, { type: 'tool.allowed', tool, title, by: 'policy' });
      return { outcome: { outcome: 'selected', optionId } };
    }
    const options = Array.isArray(params.options) ? params.options : [];
    const allowOptionId = (options.find((o) => o.kind === 'allow_once') || {}).optionId || null;
    const rejectOptionId = (options.find((o) => o.kind === 'reject_once') || options.find((o) => o.kind === 'reject_always') || {}).optionId || null;
    const requestKey = `perm-${++this.permissionSeq}`;
    return new Promise((resolve) => {
      this.pendingPermissions.set(requestKey, { resolve, sessionId: params.sessionId, tool, title, allowOptionId, rejectOptionId });
      this.emitSession(params.sessionId, { type: 'approval.required', requestKey, tool, title });
    });
  }

  failAllPermissions() {
    for (const [, p] of this.pendingPermissions) p.resolve({ outcome: { outcome: 'cancelled' } });
    this.pendingPermissions.clear();
  }
}

function preparedResources(prepared) {
  const resources = new Set();
  const capability = String(prepared && prepared.capability || '');
  if (/^(?:articles\.|seo_audit\.|biz\.onpage\.)/.test(capability)) resources.add('articles');
  if (/^(?:keywords\.|biz\.keyword\.)/.test(capability)) resources.add('keywords');
  if (/^(?:links\.|biz\.link\.)/.test(capability)) resources.add('internal_links');
  const map = { article: 'articles', seo_audit_result: 'articles', keyword: 'keywords', keyword_group: 'keywords', topic: 'topics', orphan_page_finding: 'internal_links', broken_link_finding: 'internal_links' };
  for (const dataset of Array.isArray(prepared && prepared.datasets) ? prepared.datasets : []) if (map[dataset]) resources.add(map[dataset]);
  return resources;
}

function readFingerprint(tool, toolCall) {
  return `${tool || ''}:${stableJson(toolCall && toolCall.rawInput)}`;
}

function stableJson(value) {
  if (!value || typeof value !== 'object') return JSON.stringify(value || null);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
}

function isRedundantRead(tool, toolCall, session) {
  if (!tool || !session) return false;
  if (tool === 'seo.intent_route' || tool === 'seo.context_prepare') return true;
  const fingerprint = readFingerprint(tool, toolCall);
  if (session.seenReadCalls.has(fingerprint)) return true;
  if (tool !== 'seo.data_read') return false;
  const raw = stableJson(toolCall && toolCall.rawInput).toLowerCase();
  for (const resource of session.preparedResources) {
    if (new RegExp(`\\b${resource.replace('_', '[_-]?')}\\b`).test(raw)) return true;
  }
  return false;
}

class ProviderError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

/** Maps runtime/protocol failures to the provider error kinds of the Native Agent contract. */
function classify(err) {
  if (err instanceof ProviderError) return err;
  const message = String(err && err.message || err);
  if (isRpcError(err)) {
    if (err.code === -32000) return new ProviderError('auth_required', 'Sign in to the native runtime first.');
    if (err.data && err.data.timeout) return new ProviderError('timeout', message);
    if (/quota|resource[_ ]exhausted|rate.?limit|429/i.test(message)) return new ProviderError('quota_exhausted', message);
    if (/connection closed/i.test(message)) return new ProviderError('offline', 'Native runtime stopped.');
    if (err.code === -32601) return new ProviderError('unsupported', message);
    if (/permission|forbidden|403/i.test(message)) return new ProviderError('permission_denied', message);
  }
  if (/quota|resource[_ ]exhausted|429/i.test(message)) return new ProviderError('quota_exhausted', message);
  if (/connection closed|agent exited/i.test(message)) return new ProviderError('offline', 'Native runtime stopped.');
  return new ProviderError('provider_error', message);
}

module.exports = { AcpConnection, ProviderError, classify, ACP_PROTOCOL_VERSION, preparedResources, readFingerprint, isRedundantRead };
