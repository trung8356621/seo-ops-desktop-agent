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
  constructor({ spawn, clientInfo, policy, initTimeoutMs = 30000, promptTimeoutMs = 0, trace = null }) {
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
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false }, terminal: false,
        auth: { terminal: true },
        _meta: { 'terminal-auth': true },
      },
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
      embeddedContext: !!(caps.promptCapabilities && caps.promptCapabilities.embeddedContext),
      authMethods: Array.isArray(result.authMethods) ? result.authMethods.map((m) => ({
        id: m.id, name: m.name, type: m.type || 'agent', description: m.description || null,
        args: Array.isArray(m.args) ? m.args.map(String) : [],
      })) : [],
    };
    return this.info;
  }

  /** @returns {Promise<{sessionId: string, configOptions: Array, modes: object|null}>} */
  async newSession({ cwd, mcpServers }) {
    this.assertRunning();
    this.assertHttpMcp(mcpServers);
    try {
      const result = await this.peer.request('session/new', { cwd, mcpServers });
      const s = this.trackSession(result.sessionId);
      s.configOptions = Array.isArray(result.configOptions) ? result.configOptions : [];
      s.modes = result.modes || null;
      return { sessionId: result.sessionId, configOptions: s.configOptions, modes: s.modes };
    } catch (err) {
      throw classify(err);
    }
  }

  /**
   * Re-opens a stored provider session (resume preferred: no history replay).
   * @returns {Promise<{status: string, configOptions: Array, modes: object|null}>}
   */
  async openSession({ sessionId, cwd, mcpServers }) {
    this.assertRunning();
    this.assertHttpMcp(mcpServers);
    if (this.sessions.has(sessionId)) {
      const s = this.sessions.get(sessionId);
      return { status: 'active', configOptions: s.configOptions || [], modes: s.modes || null };
    }
    try {
      if (this.info.resume) {
        const result = await this.peer.request('session/resume', { sessionId, cwd, mcpServers }) || {};
        const s = this.trackSession(sessionId);
        s.configOptions = Array.isArray(result.configOptions) ? result.configOptions : (s.configOptions || []);
        s.modes = result.modes || s.modes || null;
        return { status: 'resumed', configOptions: s.configOptions, modes: s.modes };
      }
      if (this.info.loadSession) {
        const s = this.trackSession(sessionId);
        s.replaying = true;
        try {
          const result = await this.peer.request('session/load', { sessionId, cwd, mcpServers }) || {};
          s.configOptions = Array.isArray(result.configOptions) ? result.configOptions : (s.configOptions || []);
          s.modes = result.modes || s.modes || null;
        } finally {
          s.replaying = false;
        }
        return { status: 'loaded', configOptions: s.configOptions || [], modes: s.modes || null };
      }
    } catch (err) {
      this.sessions.delete(sessionId);
      throw classify(err);
    }
    throw new ProviderError('unsupported', 'Agent cannot resume or load sessions.');
  }

  /**
   * Sets one ACP session config option (model / thought_level / …). Value shape follows ACP v1:
   * select → `{ sessionId, configId, value }`; boolean → `{ sessionId, configId, type: 'boolean', value }`.
   */
  async setConfigOption(sessionId, configId, value) {
    this.assertRunning();
    const s = this.sessions.get(sessionId);
    if (!s) throw new ProviderError('unsupported', 'Unknown session.');
    const params = typeof value === 'boolean'
      ? { sessionId, configId, type: 'boolean', value }
      : { sessionId, configId, value: String(value) };
    try {
      const result = await this.peer.request('session/set_config_option', params);
      if (result && Array.isArray(result.configOptions)) s.configOptions = result.configOptions;
      return s.configOptions || [];
    } catch (err) {
      throw classify(err);
    }
  }

  sessionConfigOptions(sessionId) {
    const s = this.sessions.get(sessionId);
    return s && Array.isArray(s.configOptions) ? s.configOptions : [];
  }

  /**
   * ACP `authenticate` with a method advertised at initialize (e.g. Codex `chat-gpt`).
   * Never used for API-key methods — callers must pick ChatGPT / provider-owned login only.
   */
  async authenticate(methodId) {
    this.assertRunning();
    const id = String(methodId || '').trim();
    if (!id) throw new ProviderError('unsupported', 'Thiếu auth method id.');
    // Desktop never selects paid API / gateway auth — only Provider-owned ChatGPT/Google login.
    if (/api[_-]?key|gateway/i.test(id)) {
      throw new ProviderError('unsupported', 'Không dùng API Key / gateway — chỉ đăng nhập ChatGPT/Google chính thức.');
    }
    const allowed = (this.info && this.info.authMethods) || [];
    if (allowed.length && !allowed.some((m) => m.id === id)) {
      throw new ProviderError('unsupported', `Auth method không được Provider quảng bá: ${id}`);
    }
    try {
      return await this.peer.request('authenticate', { methodId: id }, { timeoutMs: Math.max(this.initTimeoutMs, 120000) });
    } catch (err) {
      throw classify(err);
    }
  }

  /** Sends one user prompt; resolves with the stop reason. Events stream through 'session-event'. */
  async prompt(sessionId, text, { resources = null, note = null } = {}) {
    this.assertRunning();
    const s = this.sessions.get(sessionId);
    if (!s) throw new ProviderError('unsupported', 'Unknown session.');
    const attached = Array.isArray(resources) && resources.length ? resources : null;
    if (attached && !(this.info && this.info.embeddedContext)) {
      throw new ProviderError('unsupported', 'Provider không hỗ trợ embedded context (promptCapabilities.embeddedContext) để nhận input không qua shell.');
    }
    // App-read task inputs go first as ACP embedded resources, then an optional transport note, then the task text.
    const blocks = attached
      ? [
        ...attached.map((r) => ({ type: 'resource', resource: { uri: String(r.uri), mimeType: r.mimeType || 'text/plain', text: String(r.text) } })),
        ...(note ? [{ type: 'text', text: String(note) }] : []),
        { type: 'text', text },
      ]
      : [{ type: 'text', text }];
    if (s.running) throw new ProviderError('busy', 'A turn is already running in this conversation.');
    s.running = true;
    s.cancelled = false;
    s.seenReadCalls.clear();
    this.emitSession(sessionId, { type: 'run.started' });
    try {
      const result = await this.peer.request('session/prompt', { sessionId, prompt: blocks }, { timeoutMs: this.promptTimeoutMs });
      const stopReason = result && result.stopReason;
      // ACP PromptResponse.usage (optional): input/output/thought/cached tokens of this turn, when the agent reports it.
      if (result && result.usage && typeof result.usage === 'object') this.emitSession(sessionId, { type: 'usage.turn', usage: result.usage });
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
    this.emitSession(p.sessionId, { type: allow ? 'tool.allowed' : 'tool.blocked', tool: p.tool, title: p.title, by: 'user', ...(allow ? {} : { reason: 'user', reasonText: BLOCK_REASONS.user }) });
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
    const s = {
      running: false, cancelled: false, replaying: false,
      seenReadCalls: new Set(), preparedResources: new Set(),
      configOptions: [], modes: null,
    };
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
        this.emitSession(sessionId, { type: 'tool.started', toolCallId: u.toolCallId, title: u.title, kind: u.kind || 'other', status: u.status || 'pending', request: requestSummary(u) });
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
      case 'config_option_update':
        if (Array.isArray(u.configOptions)) {
          s.configOptions = u.configOptions;
          this.emitSession(sessionId, { type: 'config.updated', configOptions: u.configOptions });
        }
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

/** Arguments of an MCP tool call, whatever wrapper the runtime uses. */
function toolArgs(toolCall) {
  const raw = toolCall && toolCall.rawInput;
  if (!raw || typeof raw !== 'object') return {};
  for (const key of ['arguments', 'args', 'input', 'params']) if (raw[key] && typeof raw[key] === 'object') return raw[key];
  return raw;
}

// Defaults of seo.data_read: a request that only restates them asks for the same first page.
const DATA_READ_DEFAULTS = { offset: 0, page: 1 };
const SCOPE_KEYS = new Set(['site_id', 'data_language']);

/** Canonical form of a data read: scope keys and default paging dropped, keys sorted. */
function normalizedRead(tool, toolCall) {
  const args = toolArgs(toolCall);
  const out = {};
  for (const key of Object.keys(args).sort()) {
    const value = args[key];
    if (value === undefined || value === null || value === '') continue;
    if (SCOPE_KEYS.has(key)) continue;
    if (key in DATA_READ_DEFAULTS && Number(value) === DATA_READ_DEFAULTS[key]) continue;
    out[key] = typeof value === 'string' ? value.trim().toLowerCase() : value;
  }
  return `${tool || ''}:${stableJson(out)}`;
}

/**
 * Why a read would repeat data the agent already has, or null when it is new. Only two cases are refused:
 * - `duplicate_request`: the same tool with the same arguments earlier in this turn;
 * - `already_in_context`: a bare first page of a resource that the prepared context already delivered
 *   (no detail ref, search, filter, task, projection, larger limit, offset or page).
 * Pagination, detail reads, searches, filters and other resources are always allowed.
 */
function redundantReadReason(tool, toolCall, session) {
  if (!tool || !session) return null;
  if (tool === 'seo.intent_route' || tool === 'seo.context_prepare') return 'route_already_prepared';
  if (session.seenReadCalls.has(normalizedRead(tool, toolCall))) return 'duplicate_request';
  if (tool !== 'seo.data_read') return null;
  const args = toolArgs(toolCall);
  const resource = typeof args.resource === 'string' ? args.resource : null;
  if (!resource || !session.preparedResources.has(resource)) return null;
  const extra = Object.keys(JSON.parse(normalizedRead('', toolCall).slice(1))).filter((k) => k !== 'resource' && !(k === 'limit' && Number(args.limit) <= 25));
  return extra.length === 0 ? 'already_in_context' : null;
}

function isRedundantRead(tool, toolCall, session) { return redundantReadReason(tool, toolCall, session) !== null; }

const BLOCK_REASONS = {
  duplicate_request: 'Cùng công cụ, cùng tham số đã chạy trong lượt này; agent đã có kết quả.',
  already_in_context: 'Trang đầu của dữ liệu này đã có trong ngữ cảnh SEO-OPS chuẩn bị sẵn. Phân trang, chi tiết, tìm kiếm và bộ lọc vẫn được phép.',
  route_already_prepared: 'SEO-OPS đã định tuyến và chuẩn bị ngữ cảnh cho lượt này.',
  policy: 'Chính sách quyền của Desktop từ chối (chỉ cho đọc dữ liệu SEO-OPS và file trong workspace).',
  user: 'Người dùng từ chối.',
};

/** Short, display-safe summary of a tool request (arguments only; never headers or credentials). */
function requestSummary(toolCall) {
  const args = toolArgs(toolCall);
  const keys = Object.keys(args);
  if (!keys.length) {
    const loc = toolCall && Array.isArray(toolCall.locations) && toolCall.locations[0] && toolCall.locations[0].path;
    return loc ? { path: String(loc).slice(0, 300) } : null;
  }
  const out = {};
  for (const key of keys.slice(0, 12)) {
    if (/authorization|token|secret|password|api[_-]?key|cookie/i.test(key)) continue;
    const v = args[key];
    out[key] = typeof v === 'string' ? v.slice(0, 200) : (v && typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : v);
  }
  return out;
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

module.exports = { AcpConnection, ProviderError, classify, ACP_PROTOCOL_VERSION, preparedResources, readFingerprint, isRedundantRead, redundantReadReason, normalizedRead, requestSummary, BLOCK_REASONS };
