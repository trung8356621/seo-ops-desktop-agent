'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createSeoOpsAdapter } = require('./adapters/seo-ops');
const { extractTypedOutput } = require('./core/output/extract');
const { validateResponse } = require('./core/output/typed-output');
const { syncSkills } = require('./seoops/skill-sync');
const { profileIdFor } = require('./store/conversation-store');
const { STATUS, isUsable } = require('./provider-status');
const { routingHistory, routingTrace, planRoutedTurn, productDataToolCalls, readModePrefix, typedSummary } = require('./core/routed-turn');
const { SEO_OPS_PRODUCT } = require('./seoops/product');
const { SEO_OPS_OUTPUT_LABELS } = require('./seoops/output-labels');
const OV2 = require('./core/output/output-v2');
const { ledgerKeyOf } = require('./manager-service');

const V2_MARK = /"schema"\s*:\s*"native-manager\.output\.v2"/;
const issueLines = (issues, n = 12) => issues.filter((i) => i.level === 'error').slice(0, n).map((i) => `- ${i.path}: ${i.message}`).join('\n');

/**
 * Orchestrates Desktop conversations: SEO-OPS connection, site scope, native runtime lifecycle,
 * provider sessions and local history. Electron-free so it can be tested with a mock ACP agent.
 */
/** Stable tool name for grouping: the MCP tool id when known, else the title's leading identifier. */
function toolName(tool, title) {
  const raw = String(tool || title || 'tool').trim();
  const strip = (t) => t.replace(/^mcp__?[a-z0-9-]+?__?(?=[a-z])/i, '');
  const parts = raw.split(/\s+/);
  // Runtime titles are "<Verb> <tool id>" (e.g. "Run mcp_seo-ops_seo_data_read") or "<Verb> <path>" ("File C:/…").
  if (parts.length > 1 && /^[A-Z][a-z]+$/.test(parts[0])) return /^[\w.-]+$/.test(parts[1]) ? strip(parts[1]) : parts[0].toLowerCase();
  const m = strip(raw).match(/^[\w.-]+/);
  return m ? m[0] : raw.slice(0, 60);
}

const NO_PROVIDER_NOTE = 'Câu hỏi này cần phân tích. Chưa có native provider khả dụng nên Desktop chỉ hiển thị dữ liệu SEO-OPS ở trên; không dùng model trả phí.';

class SessionService {
  constructor({ settingsStore, conversations, providers, workspaceRoot, emit, fetchImpl = globalThis.fetch, adapter = null, manager = null }) {
    this.settingsStore = settingsStore;
    this.conversations = conversations;
    this.providers = providers;
    this.workspaceRoot = workspaceRoot;
    this.emit = emit;
    this.fetch = fetchImpl;
    this.adapter = adapter || createSeoOpsAdapter({ fetchImpl });
    this.manager = manager; // optional ManagerService hooks: agentContext(), ingestAssistantOutput()
    this.seo = null;              // { client, profileId, connection, sites }
    this.runtimes = new Map();    // providerId -> { conn, detected }
    this.sessionToConv = new Map();
    this.activeTurns = new Map(); // conversationId -> turn state
  }

  // --- SEO-OPS ---------------------------------------------------------------------------------------

  async connectSeoOps() {
    const s = this.settingsStore.get();
    const key = this.settingsStore.getKey();
    if (!key) throw tagged('auth_required', 'Chưa cấu hình connection key SEO-OPS.');
    this.seo = null;
    // Product adapter: read-only key check, Manager-or-above check (backend), effective site scope.
    await this.adapter.connect({ baseUrl: s.baseUrl, apiKey: key });
    const st = this.adapter.raw();
    const profileId = profileIdFor(st.client.baseUrl, st.connection);
    this.seo = { client: st.client, profileId, connection: st.connection, sites: st.sites, tools: st.tools, protocolVersion: st.protocolVersion };
    return this.seoView();
  }

  seoView() {
    if (!this.seo) return { connected: false };
    const c = this.seo.connection;
    return {
      connected: true,
      profileId: this.seo.profileId,
      connection: { id: c.id, name: c.name, scopes: c.scopes, readOnly: c.read_only, siteId: c.site_id },
      tools: this.seo.tools,
      sites: this.seo.sites.map((x) => ({ siteId: x.site_id, domain: x.domain, status: x.status, primaryLanguage: x.primary_language, languages: x.languages || [] })),
      protocolVersion: this.seo.protocolVersion,
      principal: this.adapter.view().principal || null,
      managerApi: this.adapter.view().managerApi === true,
    };
  }

  assertSite(siteId) {
    if (!this.seo) throw tagged('offline', 'Chưa kết nối SEO-OPS.');
    if (!this.seo.sites.some((x) => x.site_id === siteId)) throw tagged('permission_denied', 'Website không thuộc phạm vi connection key.');
  }

  assertDataLanguage(siteId, dataLanguage) {
    this.assertSite(siteId);
    const site = this.seo.sites.find((x) => x.site_id === siteId);
    const allowed = new Set(['all', ...(site.languages || []).map((x) => x.code)]);
    if (!allowed.has(dataLanguage)) throw tagged('permission_denied', 'Ngôn ngữ dữ liệu không thuộc cấu hình website.');
  }

  defaultDataLanguage(siteId) {
    const site = this.seo.sites.find((x) => x.site_id === siteId);
    if (!site) this.assertSite(siteId);
    return site.primary_language || site.languages?.[0]?.code || 'all';
  }

  // --- Providers -------------------------------------------------------------------------------------

  async listProviders() {
    const out = [];
    for (const p of this.providers) {
      const a = await this.availabilityOf(p);
      const rt = this.runtimes.get(p.id);
      out.push({
        id: p.id, kind: p.kind, label: p.label, billing: p.billing,
        status: a.status, usable: isUsable(a.status), available: isUsable(a.status),
        reason: a.reason || null, version: a.version || null, installed: a.installed ?? null,
        optIn: !!a.optIn, riskAccepted: !!a.riskAccepted, warning: a.warning || null, findingId: a.findingId || null,
        running: !!(rt && rt.conn.running),
        info: rt && rt.conn.info ? rt.conn.info : null,
      });
    }
    return out;
  }

  async availabilityOf(p) {
    try {
      return await p.availability();
    } catch (err) {
      return { status: STATUS.INCOMPATIBLE, reason: err.message };
    }
  }

  provider(providerId) {
    const p = this.providers.find((x) => x.id === providerId);
    if (!p) throw tagged('unsupported', 'Provider không tồn tại.');
    return p;
  }

  /** Refuses every provider whose availability is not usable (security, policy, sign-in, install). */
  async assertUsable(p) {
    const a = await this.availabilityOf(p);
    if (!isUsable(a.status)) {
      throw tagged(a.status, a.reason || `Provider không khả dụng (${a.status}).`);
    }
    return a;
  }

  async runtime(providerId) {
    const existing = this.runtimes.get(providerId);
    if (existing && existing.conn.running) return existing.conn;
    const p = this.provider(providerId);
    if (p.kind !== 'acp') throw tagged('unsupported', 'Provider này không chạy native runtime.');
    await this.assertUsable(p);
    const detected = await p.detect();
    if (!detected.available) throw tagged('not_installed', 'Native runtime chưa được cài đặt.');
    const conn = p.connect(detected, () => ({ autoAllowSeoTools: this.settingsStore.get().autoAllowSeoTools }));
    conn.on('session-event', (sessionId, event) => this.onSessionEvent(sessionId, event));
    conn.on('exit', () => {
      for (const [sid, convId] of this.sessionToConv) if (convId.provider === providerId) this.sessionToConv.delete(sid);
      this.emit({ type: 'provider.status', provider: providerId, running: false });
    });
    this.runtimes.set(providerId, { conn, detected });
    const info = await conn.start();
    this.emit({ type: 'provider.status', provider: providerId, running: true, info });
    return conn;
  }

  // --- Conversations ---------------------------------------------------------------------------------

  listConversations(siteId, dataLanguage, provider) {
    if (provider === undefined) { provider = dataLanguage; dataLanguage = this.defaultDataLanguage(siteId); }
    this.assertDataLanguage(siteId, dataLanguage);
    return this.conversations.list(this.seo.profileId, siteId, dataLanguage, provider);
  }

  createConversation(siteId, dataLanguage, provider) {
    if (provider === undefined) { provider = dataLanguage; dataLanguage = this.defaultDataLanguage(siteId); }
    this.assertDataLanguage(siteId, dataLanguage);
    return this.conversations.create(this.seo.profileId, siteId, dataLanguage, provider);
  }

  getConversation(siteId, dataLanguage, provider, id) {
    if (id === undefined) { id = provider; provider = dataLanguage; dataLanguage = this.defaultDataLanguage(siteId); }
    this.assertDataLanguage(siteId, dataLanguage);
    return this.conversations.get(this.seo.profileId, siteId, dataLanguage, provider, id);
  }

  deleteConversation(siteId, dataLanguage, provider, id) {
    if (id === undefined) { id = provider; provider = dataLanguage; dataLanguage = this.defaultDataLanguage(siteId); }
    this.assertDataLanguage(siteId, dataLanguage);
    this.conversations.remove(this.seo.profileId, siteId, dataLanguage, provider, id);
  }

  workspaceDir(siteId, dataLanguage, provider) {
    return path.join(this.workspaceRoot, this.seo.profileId, `site-${siteId}`, `language-${dataLanguage}`, provider);
  }

  /** Sends one user-typed prompt. Each turn starts here; nothing runs in the background. */
  async send({ siteId, dataLanguage, provider, conversationId, text }) {
    dataLanguage ||= this.defaultDataLanguage(siteId);
    this.assertDataLanguage(siteId, dataLanguage);
    const prompt = String(text || '').trim();
    if (prompt === '' || prompt.length > 8000) throw tagged('unsupported', 'Prompt rỗng hoặc quá dài (tối đa 8000 ký tự).');
    const conv = this.conversations.get(this.seo.profileId, siteId, dataLanguage, provider, conversationId);
    if (!conv) throw tagged('unsupported', 'Hội thoại không tồn tại trong phạm vi này.');
    if (this.activeTurns.has(conv.id)) throw tagged('busy', 'Hội thoại đang chạy.');

    const p = this.provider(provider);
    const turn = { convId: conv.id, siteId, dataLanguage, provider, startedAt: Date.now(), firstTokenAt: null, text: '', tools: [], blocked: [], usage: null, sessionId: null };
    this.activeTurns.set(conv.id, turn);
    conv.messages.push({ role: 'user', text: prompt, at: new Date().toISOString() });
    if (conv.messages.filter((m) => m.role === 'user').length === 1) conv.title = prompt.slice(0, 60);
    this.conversations.save(conv);

    let outcome = 'completed';
    let error = null;
    try {
      outcome = await this.sendRouted(p, conv, turn, prompt);
      if (outcome === 'completed' && turn.providerCalled && V2_MARK.test(turn.text) && this.manager && this.manager.planV2Supported && this.manager.planV2Supported()) {
        await this.processPlanV2(conv, turn, prompt);
      }
    } catch (err) {
      if (err.kind === 'cancelled' || turn.cancelRequested) {
        outcome = 'cancelled';
        this.emit({ type: 'run.cancelled', conversationId: conv.id });
      } else {
        outcome = 'failed';
        error = { kind: err.kind || 'provider_error', message: err.message };
        if (error.kind === 'timeout' && turn.sessionId) {
          this.sessionToConv.delete(turn.sessionId);
          conv.providerSessionId = null;
        }
        if (!turn.failedEmitted) this.emit({ type: 'run.failed', conversationId: conv.id, error });
      }
    } finally {
      this.activeTurns.delete(conv.id);
    }

    const output = this.typedOutputOf(conv, turn);
    const endedAt = Date.now();
    const fresh = this.conversations.get(this.seo.profileId, siteId, dataLanguage, provider, conv.id) || conv;
    fresh.providerSessionId = conv.providerSessionId;
    fresh.messages.push({
      role: 'assistant',
      text: turn.text,
      outcome,
      error,
      at: new Date(endedAt).toISOString(),
      metrics: {
        ttftMs: turn.firstTokenAt ? turn.firstTokenAt - turn.startedAt : null,
        totalMs: endedAt - turn.startedAt,
        toolCalls: turn.tools.length,
        tools: turn.tools,
        blocked: turn.blocked,
        usage: turn.usage,
        ...(turn.execution ? { execution: turn.execution } : {}),
        ...(turn.routing ? { routing: { ...turn.routing, providerCalled: turn.providerCalled === true, seoDataToolCalls: productDataToolCalls(turn.tools, SEO_OPS_PRODUCT), context: turn.contextFit || null } } : {}),
        ...(turn.typed ? { typed: turn.typed } : {}),
        ...(turn.readMode ? { readMode: turn.readMode } : {}),
        ...(turn.typedOutput ? { typedOutput: turn.typedOutput } : {}),
        ...(turn.promptBytes ? { promptBytes: turn.promptBytes } : {}),
        ...(turn.planV2 ? { planV2: { ok: turn.planV2.ok, planId: turn.planV2.planId || null, attempts: turn.planV2.attempts, ledger: turn.planV2.ledger || null, merged: turn.planV2.merged || false } } : {}),
      },
      ...(turn.blocks ? { blocks: turn.blocks } : {}),
      ...(output ? { output } : {}),
      ...(turn.planV2 && turn.planV2.raw ? { planV2Raw: turn.planV2.raw } : {}),
      ...(turn.refs && turn.refs.length ? { refs: turn.refs } : {}),
    });
    this.conversations.save(fresh);
    return { outcome, error };
  }

  /**
   * One routed turn (R-1): Routing -> Implicit Skill -> Data happen in the backend, before any provider runs.
   * Plain reads are presented locally by the Output Layer (no model call). Only questions that need reasoning
   * go to the native provider, with structured data; there is no server-side answer model and no paid fallback.
   */
  async sendRouted(p, conv, turn, prompt) {
    const providerAvailable = p.kind !== 'local' && (await this.isProviderUsable(p));
    const plan = await this.routeTurn(conv, turn, prompt, { providerAvailable });
    if (plan.escalated && turn.routing) turn.routing.escalated = plan.escalated;
    if (turn.cancelRequested) return 'cancelled';
    turn.readMode = plan.readMode || null;
    turn.contextFit = plan.context || null;
    if (plan.mode === 'render' || plan.mode === 'local') return this.answerLocally(conv, turn, plan, 'answered_by_router');
    if (!providerAvailable) {
      // No native provider for reasoning: show the data itself and say what is missing (never a paid fallback).
      if (plan.fallback) {
        return this.answerLocally(conv, turn, { ...plan.fallback, text: `${plan.fallback.text}

⚠ ${NO_PROVIDER_NOTE}`, blocks: [...plan.fallback.blocks, { type: 'warning', text: NO_PROVIDER_NOTE }] }, 'answered_from_data');
      }
      if (p.kind === 'local') return this.answerLocally(conv, turn, { text: NO_PROVIDER_NOTE }, 'answered_from_data');
    }
    return this.sendViaAcp(conv, turn, plan);
  }

  /**
   * Typed output (native-manager.output.v1) of the finished turn: router answers are converted from the
   * Output Layer blocks; provider answers are extracted from fenced typed blocks. Plans become drafts.
   */
  typedOutputOf(conv, turn) {
    try {
      let blocks = null;
      if (turn.planV2) {
        blocks = turn.planV2.blocks;
      } else if (turn.providerCalled && turn.text) {
        const ex = extractTypedOutput(turn.text);
        if (ex.typedFences > 0) { blocks = ex.blocks; turn.typedOutput = { fences: ex.typedFences, rejected: ex.rejected }; }
      } else if (Array.isArray(turn.blocks) && turn.blocks.length) {
        blocks = validateResponse(turn.blocks).blocks;
      }
      if (blocks && this.manager && typeof this.manager.ingestAssistantOutput === 'function') blocks = this.manager.ingestAssistantOutput(conv.id, blocks, { siteId: turn.siteId, dataLanguage: turn.dataLanguage });
      if (blocks) this.emit({ type: 'message.output', conversationId: conv.id, blocks });
      return blocks;
    } catch (err) {
      this.emit({ type: 'notice', conversationId: conv.id, level: 'warning', message: `Không đọc được typed output: ${err.message}` });
      return null;
    }
  }

  /**
   * V0.4 Plan V2 (WP2/WP3): validate the provider's native-manager.output.v2 answer against this turn's system
   * bindings and retrieval ledger. One correction turn in the same session when it is invalid; if that also fails
   * the raw answers are kept, a readable failure is shown and NO plan is created (no silent repair, nothing dropped).
   */
  async processPlanV2(conv, turn, prompt) {
    const scope = { siteId: turn.siteId, dataLanguage: turn.dataLanguage, conversationId: conv.id, prompt, prepared: turn.prepared || null };
    let ctx = await this.manager.planV2ValidationContext(scope);
    const attempts = [];
    let text = turn.text;
    let v = OV2.validate(text, ctx);
    attempts.push({ ok: v.ok, issues: v.issues, raw: text.slice(0, 200000) });
    if (!v.ok && !turn.cancelRequested) {
      this.emit({ type: 'notice', conversationId: conv.id, level: 'info', message: 'Kết quả chưa đúng hợp đồng Plan V2 — yêu cầu Agent sửa một lần.' });
      const offset = turn.text.length;
      const sep = '\n\n---\n';
      turn.text += sep;
      this.emit({ type: 'message.delta', conversationId: conv.id, text: sep });
      const correction = [
        'Your previous manager-output block failed validation. Fix ONLY these problems and answer again with exactly one corrected ```manager-output block (same schema native-manager.output.v2, same records you evaluated; do not drop valid records, do not add records you did not read):',
        issueLines(v.issues, 20),
      ].join('\n');
      const conn = await this.runtime(turn.provider);
      const stop = await conn.prompt(turn.sessionId, correction);
      if (stop !== 'cancelled' && !turn.cancelRequested) {
        text = turn.text.slice(offset + sep.length);
        ctx = await this.manager.planV2ValidationContext(scope);
        v = OV2.validate(text, ctx);
        attempts.push({ ok: v.ok, issues: v.issues, raw: text.slice(0, 200000), correction: true });
      }
    }
    const ledgerStats = Object.fromEntries(Object.entries(ctx.ledger).map(([k, set]) => [k, set.size]));
    if (!v.ok) {
      const msg = `Không tạo Plan: câu trả lời của Agent chưa đúng hợp đồng Plan V2 sau ${attempts.length} lần. Câu trả lời gốc vẫn được lưu trong hội thoại.\n${issueLines(v.issues)}`;
      turn.planV2 = { ok: false, attempts: attempts.map((a) => ({ ok: a.ok, issues: a.issues, correction: !!a.correction })), raw: attempts.map((a) => a.raw), ledger: ledgerStats,
        blocks: [{ type: 'warning', text: msg }] };
      return;
    }
    if (v.envelope.kind !== 'decision') {
      turn.planV2 = { ok: true, kind: 'analysis', attempts: attempts.length, ledger: ledgerStats, blocks: [{ type: 'text', text: v.envelope.summary }] };
      return;
    }
    const warnings = v.issues.filter((i) => i.level === 'warning');
    const created = this.manager.createPlanV2(v.envelope, { ctx, conversationId: conv.id, provider: turn.provider, attempts, warnings, continuePlanId: conv.planV2Continue || null });
    if (!created.record) {
      turn.planV2 = { ok: false, attempts: attempts.length, blocks: [{ type: 'warning', text: `Không gộp được lô tiếp theo vào Plan: \n${issueLines(created.issues)}` }] };
      return;
    }
    conv.planV2Continue = null;
    const rec = created.record;
    let view = null;
    try { view = await this.manager.planV2(rec.id, { refresh: true }); } catch { view = null; }
    const groups = (view && view.view ? view.view.groups : rec.plan.groups).map((g) => ({ id: g.id, title: g.title, action: g.action, items: g.items.length, coverage: g.coverage ? g.coverage.text : null, next: g.coverage ? g.coverage.next : null }));
    turn.planV2 = { ok: true, planId: rec.id, merged: created.merged, attempts: attempts.length, ledger: ledgerStats, warnings: warnings.length,
      blocks: [{ type: 'plan_v2', plan_ref: rec.id, title: rec.plan.title, summary: v.envelope.summary, revision: rec.revision, batches: rec.batches, merged: created.merged, groups, attempts: attempts.length }] };
    this.emit({ type: 'plan_v2.created', conversationId: conv.id, planId: rec.id, merged: created.merged });
  }

  /** Continue a Plan V2 group from the next page the ledger knows (same conversation, merged into the same plan). */
  async continuePlanV2({ siteId, dataLanguage, provider, conversationId, planId, groupId }) {
    const view = await this.manager.planV2(planId);
    const g = view.view.groups.find((x) => x.id === groupId);
    if (!g) throw tagged('unsupported', 'Nhóm không tồn tại.');
    const conv = this.conversations.get(this.seo.profileId, siteId, dataLanguage, provider, conversationId);
    if (!conv) throw tagged('unsupported', 'Hội thoại không tồn tại trong phạm vi này.');
    conv.planV2Continue = planId;
    this.conversations.save(conv);
    const next = g.coverage && g.coverage.next ? JSON.stringify(g.coverage.next) : 'the next unread page';
    const text = `Tiếp tục nhóm "${g.title}" (key ${g.key || g.id}, action ${g.action}, population ${g.population}): đọc ${next} và đánh giá tối đa 100 bản ghi tiếp theo. Trả lời bằng một manager-output v2 với cùng group key; chỉ đưa các bản ghi mới đọc.`;
    return this.send({ siteId, dataLanguage, provider, conversationId, text });
  }

  answerLocally(conv, turn, plan, stopReason) {
    this.emit({ type: 'run.started', conversationId: conv.id });
    turn.firstTokenAt = Date.now();
    turn.text = plan.text;
    turn.blocks = plan.blocks || null;
    turn.refs = plan.refs || null;
    turn.providerCalled = false;
    this.emit({ type: 'message.delta', conversationId: conv.id, text: plan.text });
    if (turn.blocks) this.emit({ type: 'message.blocks', conversationId: conv.id, blocks: turn.blocks, refs: turn.refs || [] });
    this.emit({ type: 'run.completed', conversationId: conv.id, stopReason });
    return 'completed';
  }

  async isProviderUsable(p) {
    try { await this.assertUsable(p); return true; } catch { return false; }
  }

  /**
   * Agent task (Content Plan Ideas, link matching, pool replenishment, Skill research): one provider turn in its
   * own task conversation, started by an explicit Manager action. Same provider gate, workspace, cancellation and
   * history as chat; no intent routing, no Manager chat context, no paid fallback. Returns the provider's text.
   */
  async runTask({ siteId, dataLanguage, provider, title, prompt, kind }) {
    dataLanguage ||= this.defaultDataLanguage(siteId);
    this.assertDataLanguage(siteId, dataLanguage);
    const text = String(prompt || '');
    if (text.trim() === '' || text.length > 400000) throw tagged('unsupported', 'Agent task rỗng hoặc quá lớn.');
    const p = this.provider(provider);
    if (p.kind === 'local' || !(await this.isProviderUsable(p))) throw tagged('unavailable', NO_PROVIDER_NOTE);
    const conv = this.conversations.create(this.seo.profileId, siteId, dataLanguage, provider);
    conv.title = String(title || kind || 'Agent task').slice(0, 80);
    conv.task = { kind: String(kind || 'task').slice(0, 60) };
    const turn = { convId: conv.id, siteId, dataLanguage, provider, startedAt: Date.now(), firstTokenAt: null, text: '', tools: [], blocked: [], usage: null, sessionId: null, task: true };
    this.activeTurns.set(conv.id, turn);
    conv.messages.push({ role: 'user', text, at: new Date().toISOString() });
    this.conversations.save(conv);
    this.emit({ type: 'task.started', conversationId: conv.id, kind: conv.task.kind });
    let outcome = 'completed';
    let error = null;
    try {
      outcome = await this.sendViaAcp(conv, turn, { text, context: null }, { managerContext: false });
    } catch (err) {
      outcome = err.kind === 'cancelled' || turn.cancelRequested ? 'cancelled' : 'failed';
      error = { kind: err.kind || 'provider_error', message: err.message };
    } finally {
      this.activeTurns.delete(conv.id);
    }
    const fresh = this.conversations.get(this.seo.profileId, siteId, dataLanguage, provider, conv.id) || conv;
    fresh.providerSessionId = conv.providerSessionId;
    fresh.messages.push({ role: 'assistant', text: turn.text, outcome, error, at: new Date().toISOString(), metrics: { totalMs: Date.now() - turn.startedAt, toolCalls: turn.tools.length, tools: turn.tools, blocked: turn.blocked, usage: turn.usage } });
    this.conversations.save(fresh);
    this.emit({ type: 'task.finished', conversationId: conv.id, kind: conv.task.kind, outcome });
    if (outcome !== 'completed') throw tagged(error ? error.kind : 'cancelled', error ? error.message : 'Agent task đã bị hủy.', { conversationId: conv.id });
    return { conversationId: conv.id, text: turn.text };
  }

  /** Native runtime turn over ACP (provider must be usable: installed and past its security/policy gate). */
  async sendViaAcp(conv, turn, plan, { managerContext = true } = {}) {
    const p = this.provider(turn.provider);
    await this.assertUsable(p);
    const conn = await this.runtime(turn.provider);
    const cwd = this.workspaceDir(turn.siteId, turn.dataLanguage, turn.provider);
    fs.mkdirSync(cwd, { recursive: true });
    await syncSkills({ discoveryUrl: this.seo.client.discoveryUrl, workspaceDir: cwd, fetchImpl: this.fetch })
      .catch((err) => this.emit({ type: 'notice', conversationId: conv.id, level: 'warning', message: `Không đồng bộ được skill package: ${err.message}` }));
    // V0.4: every MCP read of this conversation is recorded in the server ledger under this key (D-85).
    const mcpServers = [this.seo.client.mcpServerEntry(turn.siteId, turn.dataLanguage, ledgerKeyOf(conv.id))];
    turn.prepared = plan.context && plan.context.prepared ? plan.context.prepared : null;
    turn.sessionId = await this.ensureSession(conn, conv, { cwd, mcpServers });
    if (turn.cancelRequested) return 'cancelled';
    turn.providerCalled = true;
    conn.prepareSessionContext(turn.sessionId, plan.context && plan.context.prepared);
    // Read Mode (D-39): the backend's notice is shown by the application before the provider's answer,
    // so it never depends on the model repeating it.
    const prefix = readModePrefix(turn.readMode);
    if (prefix) {
      turn.text = prefix;
      this.emit({ type: 'message.delta', conversationId: conv.id, text: prefix });
    }
    let promptText = plan.text;
    if (this.manager && managerContext) {
      try { promptText = `${plan.text}

${await this.manager.agentContext({ siteId: turn.siteId, dataLanguage: turn.dataLanguage, conversationId: conv.id })}`; } catch (err) {
        this.emit({ type: 'notice', conversationId: conv.id, level: 'warning', message: `Không gắn được Manager context: ${err.message}` });
      }
    }
    turn.promptBytes = Buffer.byteLength(promptText, 'utf8');
    const stop = await conn.prompt(turn.sessionId, promptText);
    return stop === 'cancelled' || turn.cancelRequested ? 'cancelled' : 'completed';
  }

  /** Calls seo.intent_route once for this turn and records the routing trace. */
  async routeTurn(conv, turn, prompt, { providerAvailable = false } = {}) {
    const started = Date.now();
    let route = null;
    let error = null;
    try {
      route = await this.seo.client.intentRoute(turn.siteId, turn.dataLanguage, prompt, routingHistory(conv.messages, prompt));
    } catch (err) {
      if (err.kind === 'auth_required' || err.kind === 'permission_denied') throw err;
      error = err.kind || 'provider_error';
      this.emit({ type: 'notice', conversationId: conv.id, level: 'warning', message: 'Không định tuyến được qua SEO-OPS; provider tự dùng công cụ MCP cho lượt này.' });
    }
    turn.routing = routingTrace(route, { elapsedMs: Date.now() - started, error });
    this.emit({ type: 'routing', conversationId: conv.id, routing: turn.routing });
    return planRoutedTurn(route, prompt, { product: SEO_OPS_PRODUCT, labels: SEO_OPS_OUTPUT_LABELS, providerAvailable });
  }

  async ensureSession(conn, conv, { cwd, mcpServers }) {
    if (conv.providerSessionId) {
      try {
        await conn.openSession({ sessionId: conv.providerSessionId, cwd, mcpServers });
        this.sessionToConv.set(conv.providerSessionId, { convId: conv.id, provider: conv.provider });
        return conv.providerSessionId;
      } catch (err) {
        if (err.kind === 'auth_required' || err.kind === 'offline') throw err;
        this.emit({ type: 'notice', conversationId: conv.id, level: 'warning', message: 'Không mở lại được phiên cũ của runtime; bắt đầu phiên mới (lịch sử local vẫn giữ).' });
      }
    }
    const sessionId = await conn.newSession({ cwd, mcpServers });
    conv.providerSessionId = sessionId;
    this.conversations.save(conv);
    this.sessionToConv.set(sessionId, { convId: conv.id, provider: conv.provider });
    return sessionId;
  }

  cancel(conversationId) {
    const turn = this.activeTurns.get(conversationId);
    if (!turn) return false;
    turn.cancelRequested = true;
    if (typeof turn.abort === 'function') { turn.abort(); return true; }
    const rt = this.runtimes.get(turn.provider);
    if (rt && turn.sessionId) rt.conn.cancel(turn.sessionId);
    return true;
  }

  resolvePermission(provider, requestKey, allow) {
    const rt = this.runtimes.get(provider);
    return rt ? rt.conn.resolvePermission(requestKey, allow === true) : false;
  }

  onSessionEvent(sessionId, event) {
    const ref = this.sessionToConv.get(sessionId);
    if (!ref) return;
    const turn = this.activeTurns.get(ref.convId);
    if (turn) {
      if (event.type === 'message.delta') {
        if (turn.firstTokenAt === null) turn.firstTokenAt = Date.now();
        turn.text += event.text;
      } else if (event.type === 'tool.started') {
        turn.tools.push({ id: event.toolCallId || null, name: toolName(event.tool, event.title), title: event.title, kind: event.kind, status: event.status || 'pending', ...(event.request ? { request: event.request } : {}) });
      } else if (event.type === 'tool.completed' || event.type === 'tool.updated') {
        const t = event.toolCallId ? turn.tools.find((x) => x.id === event.toolCallId) : null;
        if (t && event.status) t.status = event.status;
      } else if (event.type === 'tool.blocked') {
        const t = event.toolCallId ? turn.tools.find((x) => x.id === event.toolCallId) : null;
        if (t) t.status = 'blocked';
        turn.blocked.push({ id: event.toolCallId || null, name: toolName(event.tool, event.title), title: event.title, by: event.by, ...(event.reason ? { reason: event.reason, reasonText: event.reasonText || null } : {}), ...(event.request ? { request: event.request } : {}) });
      } else if (event.type === 'usage.updated') {
        turn.usage = { used: event.used, size: event.size, cost: event.cost };
      } else if (event.type === 'run.failed') {
        turn.failedEmitted = true;
      }
    }
    this.emit({ ...event, conversationId: ref.convId });
  }

  /** Stops a native runtime (e.g. after the user withdraws a risk opt-in). */
  async stopRuntime(providerId) {
    const rt = this.runtimes.get(providerId);
    if (!rt) return false;
    rt.conn.stop();
    this.runtimes.delete(providerId);
    this.emit({ type: 'provider.status', provider: providerId, running: false });
    return true;
  }

  shutdown() {
    for (const [, rt] of this.runtimes) rt.conn.stop();
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tagged(kind, message, extra = {}) {
  const e = new Error(message);
  e.kind = kind;
  Object.assign(e, extra);
  return e;
}

module.exports = { SessionService };
