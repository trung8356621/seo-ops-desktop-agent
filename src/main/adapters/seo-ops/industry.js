'use strict';

const { compileGroupDirectionsPayload, prepareGroupDirectionsRuntimePrompt, MAX_PAYLOAD_CHARS, approvedMarketResearch } = require('./industry-direction-payload');
const { wrapReadOnlyCall, assertNoMutation, previewGroupDirections } = require('./industry-direction-preview');
const { WEBSITE_STRATEGY_CRITERIA, validateAgentStrategyOutput } = require('../../../shared/website-strategy');
const { taskPrompt, parseTaskResult } = require('./foundation');
const { FactsAgent } = require('./facts-agent');
const {
  isActivePhase,
  isReviewPhase,
  isExecutionActive,
  statusForPhase,
  normalizeCheckpoint,
  reconcileWithWorkspace,
  shouldOpportunisticCoreRecover,
} = require('../../../shared/industry-execution');

function tagged(kind, message, extra = {}) {
  return Object.assign(new Error(message), { kind, ...extra });
}

const AUX_TYPES = ['discovery', 'breakout', 'match'];
const RUNNER_KEY = 'runner';

/** ACP/Native truncates inline prompts ~192KB mid-JSON — keep Skill Catalog payload on disk. */
const SKILL_CATALOG_INPUT_FILE = 'industry-skill-catalog-input.json';
const ACP_INLINE_PROMPT_SOFT_LIMIT = 120000;

/** Parse Industry Agent output: prefer fenced blocks, accept raw JSON object (legacy Prompt often returns bare JSON). */
function parseIndustryResult(text) {
  try {
    return parseTaskResult(text);
  } catch (fenceErr) {
    const raw = String(text || '').trim();
    if (!raw) throw fenceErr;
    // Strip optional markdown fences without language / prose wrappers.
    const fenced = raw.match(/```(?:json|manager-task)?\s*\n?([\s\S]*?)```/i);
    const body = fenced ? fenced[1].trim() : raw;
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start < 0 || end <= start) throw fenceErr;
    try {
      const parsed = JSON.parse(body.slice(start, end + 1));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw fenceErr;
      return parsed;
    } catch {
      throw fenceErr;
    }
  }
}

function extractIndustryPayloadJson(prompt) {
  const m = String(prompt || '').match(/industry_payload_json:\n```json\n([\s\S]*?)\n```/);
  return m ? m[1] : null;
}

function skillCatalogFileBackedPrompt({ name, key, language = 'vi', inputFile = SKILL_CATALOG_INPUT_FILE }) {
  const rules = [
    'You build an Industry Skill Node Catalog — shared content territories for ALL websites in this industry.',
    'Synthesize meaningful long-term SEO content territories from Core + Discovery + Breakout (Match only for semantic recognition).',
    'Do NOT hardcode a fixed number of radar axes. Do NOT turn every Discovery/Breakout item into its own radar axis.',
    'Top-level nodes must be distinct territories suitable as Radar axes; detailed themes belong under topics/ideas in the Skill Tree.',
    'Preserve provenance: every node/topic/idea must keep knowledge_refs back to source Core groups or Discovery/Breakout item ids when possible.',
    'You may merge many source refs into one node; one source may map to multiple nodes when justified.',
    'Do NOT invent website-specific strategy, selected flags, directions, content_ideas, or coverage percentages.',
    'Do NOT regenerate Core/Discovery/Breakout/Match. Do NOT create seo_topics or merge Keyword identities.',
    'Use deterministic_scaffold only as a hint for coverage of source material; replace it with semantic territories.',
    'If existing_catalog is present, preserve stable ids for same-named nodes/topics/ideas when meaning is unchanged.',
    'Output ONE JSON object only in your assistant reply (optional markdown fence). Schema: skill_catalog.v1',
    'Required top-level: schema_version="skill_catalog.v1", synthesis_mode="semantic", nodes=[...].',
    'Each node: id, name, description, parent_id|null, status, knowledge_refs[], provenance{sources,refs,classification}, topics[{id,name,description,status,knowledge_refs,ideas[{id,name,description,status,knowledge_refs}]}].',
    `classification values: core|discovery|breakout. Write names/descriptions in ${language}.`,
    'Unknown facts stay empty strings — never invent market volumes, prices, or competitor lists.',
    `READ the full Industry Context JSON from workspace file ./${inputFile} before synthesizing (do not reconstruct from truncated chat logs).`,
    'Do not dig into transcript/brain logs. The workspace file is the authoritative industry_payload.',
  ];
  return [
    'task: industry.skill_catalog.semantic',
    `industry: ${name} (${key})`,
    `industry_payload_file: ./${inputFile}`,
    'rules:',
    ...rules.map((r) => `- ${r}`),
    '',
    'Return JSON now in the assistant message.',
  ].join('\n');
}

/**
 * Classify Skill Catalog parse/persist failures without inventing semantic content.
 * @returns {{ code: string, message: string }}
 */
function diagnoseSkillCatalogOutput(text, parseErr = null) {
  const raw = String(text || '');
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      code: 'empty_assistant_text',
      message: 'Provider trả assistant text rỗng — không có Skill Catalog JSON trong message (thường do prompt inline bị ACP truncate). Output đã lưu conversation để recover; nếu rỗng thì phải Generate lại sau khi Desktop ghi Industry Context ra file workspace.',
    };
  }
  if (/<truncated\s+\d+\s+bytes>/i.test(raw) || /Input payload truncated/i.test(raw)) {
    return {
      code: 'prompt_truncated',
      message: 'Prompt/Industry Context bị truncate trước khi Agent trả Catalog JSON. Generate lại với file-backed payload.',
    };
  }
  if (parseErr) {
    return {
      code: 'parse_error',
      message: `Agent chưa trả Skill Catalog JSON hợp lệ: ${parseErr.message || parseErr}`,
    };
  }
  return {
    code: 'schema_incomplete',
    message: 'Skill Catalog thiếu nodes[] hoặc không đúng object — không persist.',
  };
}

class Industry {
  /**
   * @param {{ call: Function, runTask: Function, emit?: Function, store?: Function, getConversation?: Function, listConversations?: Function }} deps
   */
  constructor({ call, runTask, emit = () => {}, store = null, getConversation = null, listConversations = null }) {
    this.callWf = call;
    this.runTask = runTask;
    this.emit = typeof emit === 'function' ? emit : () => {};
    this.storeFn = typeof store === 'function' ? store : null;
    this.getConversation = typeof getConversation === 'function' ? getConversation : null;
    this.listConversations = typeof listConversations === 'function' ? listConversations : null;
    this._autoGroupBusy = false;
    this._initBusy = false;
    this._cancelled = false;
    this._live = false;
    this._activity = [];
    /** Business facts proposed by an agent; nothing it finds is a fact before a person confirms it. */
    this.factsAgent = new FactsAgent({ call: (...a) => this.call(...a), runTask: (req) => this.runTask(req), parse: parseIndustryResult, store: () => this.store(), emit: (ev) => this.emit(ev) });
  }

  setEmitter(fn) { this.emit = typeof fn === 'function' ? fn : () => {}; }

  call(action, method, data = {}) {
    return this.callWf('industry', action, method, data);
  }

  store() {
    if (!this.storeFn) throw tagged('unsupported', 'Industry runner store chưa sẵn sàng.');
    return this.storeFn();
  }

  checkpoint() {
    try { return this.store().load(RUNNER_KEY) || null; } catch { return null; }
  }

  saveCheckpoint(patch) {
    const cur = this.checkpoint() || {};
    const next = {
      ...cur,
      ...patch,
      updatedAt: new Date().toISOString(),
      activity: Array.isArray(patch.activity) ? patch.activity : (this._activity.slice(-40)),
    };
    try { this.store().save(RUNNER_KEY, next); } catch { /* store may be unavailable before connect */ }
    return next;
  }

  pushActivity(message, extra = {}) {
    const row = { at: new Date().toISOString(), message, ...extra };
    this._activity = [...(this._activity || []), row].slice(-40);
    return row;
  }

  progress(phase, extra = {}) {
    const message = extra.message || phase;
    this.pushActivity(message, { phase, branch: extra.branch || null });
    const prev = this.checkpoint() || {};
    const active = isActivePhase(phase);
    const review = isReviewPhase(phase);
    const terminal = phase === 'done' || phase === 'error' || phase === 'cancelled'
      || phase === 'interrupted' || phase === 'parse_error';
    const now = new Date().toISOString();
    const patch = {
      ...extra,
      phase,
      message,
      branch: extra.branch !== undefined ? extra.branch : null,
      provider: extra.provider || prev.provider || null,
      conversationId: extra.conversationId || prev.conversationId || null,
      key: extra.key || prev.key || null,
      name: extra.name || prev.name || null,
      // Hard lifecycle fields win over ...extra — review/terminal never stay "live".
      status: statusForPhase(phase, extra.status),
      live: active ? !!this._live : false,
      // Keep startedAt across menu switches and after completion so elapsed can be reviewed.
      startedAt: active
        ? (prev.startedAt || now)
        : (extra.startedAt || prev.startedAt || null),
      endedAt: active
        ? null
        : (extra.endedAt || ((review || terminal) ? now : (prev.endedAt || null))),
    };
    if (review || phase === 'done') {
      patch.status = 'idle';
      patch.live = false;
      if (!patch.endedAt) patch.endedAt = now;
    }
    const cp = this.saveCheckpoint(patch);
    this.emit({ type: 'industry.progress', phase, ...extra, checkpoint: cp, activity: this._activity.slice(-12) });
  }

  runnerState() {
    const raw = this.checkpoint() || { status: 'idle', phase: null };
    const normalized = normalizeCheckpoint(raw, {
      processLive: this._live,
      initBusy: this._initBusy,
      autoGroupBusy: this._autoGroupBusy,
    });
    if (normalized.status !== raw.status || normalized.live !== raw.live || normalized.startedAt !== raw.startedAt
      || normalized.phase !== raw.phase) {
      this.saveCheckpoint(normalized);
    }
    return {
      ...normalized,
      live: isExecutionActive(normalized, {
        live: this._live,
        initBusy: this._initBusy,
        autoGroupBusy: this._autoGroupBusy,
      }),
      execution_active: isExecutionActive(normalized, {
        live: this._live,
        initBusy: this._initBusy,
        autoGroupBusy: this._autoGroupBusy,
      }),
    };
  }

  /** Soft reconcile after Manager activated branches — does not wipe activity/conversations. */
  reconcileRunnerWithWorkspace(workspace) {
    const next = reconcileWithWorkspace(this.checkpoint() || {}, workspace);
    const cur = this.checkpoint() || {};
    if (next.phase !== cur.phase || next.startedAt !== cur.startedAt || next.live !== cur.live) {
      this.saveCheckpoint(next);
      this.emit({ type: 'industry.progress', phase: next.phase, message: next.message, checkpoint: next, activity: this._activity.slice(-12) });
    }
    return this.runnerState();
  }

  overview() { return this.call('overview', 'GET', {}); }
  siteSummaries(siteIds = null) {
    return this.call('site-summaries', 'GET', siteIds ? { site_ids: siteIds } : {});
  }
  workspace(key) { return this.call('workspace', 'GET', { key }); }
  groupProposal() { return this.call('group-proposal', 'GET', {}); }
  siteStatus(siteId) { return this.call('site-status', 'GET', { site_id: siteId }); }
  payload(siteId, compact = false) { return this.call('payload', 'GET', { site_id: siteId, compact: !!compact }); }
  prepareSeed(body) { return this.call('prepare-seed', 'GET', body || {}); }

  saveGroupProposal(proposal) { return this.call('group-proposal-save', 'POST', { proposal }); }
  confirmGroupProposal(proposalId) { return this.call('group-proposal-confirm', 'POST', { proposal_id: proposalId }); }
  bindSite(siteId, key) { return this.call('bind-site', 'POST', { site_id: siteId, key }); }
  confirmSite(siteId) { return this.call('confirm-site', 'POST', { site_id: siteId }); }
  confirmIndustrySetup(key) { return this.call('confirm-setup', 'POST', { key }); }
  persist(body) { return this.call('persist', 'POST', body); }
  activate(revisionId) { return this.call('activate', 'POST', { revision_id: revisionId }); }
  compilePrompt(body) { return this.call('compile-prompt', 'POST', body); }
  generate(body) { return this.call('generate', 'POST', body); }
  skillCatalog(key) { return this.call('skill-catalog', 'GET', { key }); }
  skillCatalogScaffold(key) { return this.call('skill-catalog-scaffold', 'GET', { key }); }
  skillCatalogCompilePrompt(body) { return this.call('skill-catalog-compile-prompt', 'POST', body || {}); }
  skillCatalogSave(body) { return this.call('skill-catalog-save', 'POST', body); }
  skillCatalogActivate(key, catalogRevision) {
    return this.call('skill-catalog-activate', 'POST', { key, catalog_revision: catalogRevision });
  }
  /**
   * Report-first overview (counts, statuses, site directions; no revision bodies or Official Site Context).
   * Older backends without industry.summary → { available: false, reason: 'summary_unavailable' } so the
   * Desktop keeps the full wizard path.
   */
  async summary(key = null) {
    try {
      // Never hand back a read that started before the last directions save (that read can take a while).
      const started = Date.now();
      let res = await this.call('summary', 'GET', key ? { key } : {});
      if (this._directionsSavedAt && this._directionsSavedAt >= started) res = await this.call('summary', 'GET', key ? { key } : {});
      return { ...res, directions_generating: !!this._directionsInFlight };
    } catch (err) {
      if (err && (err.code === 'unknown_action' || err.code === 'workflow_unavailable' || err.status === 405)) {
        return { available: false, reason: 'summary_unavailable' };
      }
      throw err;
    }
  }
  directionContext(key) { return this.call('direction-context', 'GET', { key }); }
  /** Impact review outcome "keep": the direction in effect stays, recorded against the current research. */
  keepDirections(key, siteIds) { return this.call('direction-keep', 'POST', { key, site_ids: siteIds }); }
  /** Business facts: what the company confirmed about itself, per business and for its websites. Older SEO-OPS: not available. */
  facts() { return this.ifKnown('facts'); }
  /** Websites with what ties them together. An older SEO-OPS has no evidence to analyse: the facts are entered by hand. */
  factsWebsites() { return this.ifKnown('facts-websites'); }
  async ifKnown(action) {
    try { return await this.call(action, 'GET'); } catch (err) {
      if (err && (err.code === 'unknown_action' || err.code === 'workflow_unavailable' || err.status === 405)) return { available: false };
      throw err;
    }
  }
  factsHistory(key) { return this.call('facts-history', 'GET', { key }); }
  factsSeen(siteIds) { return this.call('facts-seen', 'GET', { site_ids: siteIds.join(',') }); }
  factsArticles({ siteIds, level, kind, month, page }) { return this.call('facts-articles', 'GET', { site_ids: siteIds.join(','), page, ...(level ? { level } : {}), ...(kind ? { kind } : {}), ...(month ? { month } : {}) }); }
  saveFacts(body) { return this.call('facts-save', 'POST', body); }
  scanFacts(body) { return this.call('facts-scan', 'POST', body); }
  directionHistory(key, siteId) { return this.call('direction-history', 'GET', { key, site_id: siteId }); }
  saveDirectionDrafts(key, items) { return this.call('direction-draft-save', 'POST', { key, items }); }
  async confirmDirections(key, items) {
    try {
      return await this.call('direction-confirm', 'POST', { key, items });
    } catch (e) {
      // Enforce mode only (Step 1.5 gate): route the Owner to Market Research instead of a generic error.
      if (e && (e.status === 423 || e.code === 'market_research_required')) {
        throw Object.assign(e, { kind: 'market_research_required', message: 'Cần duyệt Market Research (Bước 1.5) cho cụm website trước khi xác nhận Website Direction.' });
      }
      throw e;
    }
  }

  async generateGroupDirections(req) {
    if (this._directionsInFlight) throw tagged('busy', 'Đang Generate định hướng cho nhóm — chờ hoàn tất.');
    this._directionsInFlight = req && req.key ? req.key : true;
    try {
      const out = await this.generateGroupDirectionsOnce(req);
      this._directionsSavedAt = Date.now();
      this.emit({ type: 'industry.directions_saved', key: req && req.key });
      return out;
    } finally {
      this._directionsInFlight = null;
    }
  }

  async generateGroupDirectionsOnce({ key, dataLanguage, provider }) {
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    const context = await this.directionContext(key);
    const sites = Array.isArray(context.sites) ? context.sites : [];
    if (!sites.length) throw tagged('unsupported', 'Nhóm Industry không có website trong phạm vi được cấp quyền.');
    // Normalize Backend direction-context for the Agent. Keep Core/Discovery/Breakout/Match, Skill Catalog,
    // Website Profile and cluster context. Drop only bulky URL inventories that do not change the direction sentence.
    // Prepare Step 1.5: approved Market Research (advisory gate — Direction still runs without it).
    const marketResearch = approvedMarketResearch(context);
    const compiled = compileGroupDirectionsPayload(context, { criteria: WEBSITE_STRATEGY_CRITERIA, marketResearch, marketResearchRules: context.market_research_rules });
    if (compiled.chars > MAX_PAYLOAD_CHARS) {
      throw tagged('unsupported', `Context định hướng nhóm vẫn quá lớn sau khi chuẩn hóa (${compiled.chars} ký tự).`);
    }
    const inlinePrompt = taskPrompt('industry.group_directions', compiled.payload, compiled.rules);
    const runtime = prepareGroupDirectionsRuntimePrompt({
      payload: compiled.payload,
      rules: compiled.rules,
      inlinePrompt,
    });
    const out = await this.runTask({ siteId: null, dataLanguage: dataLanguage || 'all', provider,
      kind: 'industry.group_directions', title: 'Website Strategy · Định hướng nhóm website',
      prompt: runtime.prompt, workspaceFiles: runtime.workspaceFiles });
    const parsed = parseIndustryResult(out.text);
    const checked = validateAgentStrategyOutput(parsed, sites);
    if (!checked.ok) {
      throw tagged('unsupported', checked.error);
    }
    const items = checked.items;
    const saved = await this.saveDirectionDrafts(key, items);
    const savedCount = Array.isArray(saved && saved.drafts) ? saved.drafts.length : 0;
    if (savedCount !== sites.length) {
      throw tagged('rejected', 'Chưa xác nhận lưu đầy đủ định hướng cho tất cả website trong nhóm.');
    }
    const byId = new Map(sites.map((s) => [Number(s.site_id), s]));
    const fullItems = items.map((x) => {
      const s = byId.get(Number(x.site_id)) || {};
      return {
        site_id: Number(x.site_id),
        domain: s.domain || `Site ${x.site_id}`,
        is_primary_domain: s.is_primary_domain === true,
        direction: x.direction,
        criteria: x.criteria,
        ...(x.period_priorities ? { period_priorities: x.period_priorities } : {}),
        ...(x.depends_on_gaps ? { depends_on_gaps: x.depends_on_gaps } : {}),
        confirmed: false,
      };
    });
    return { items: fullItems, saved: true, conversationId: out.conversationId, market_research: marketResearch ? { snapshot_ref: marketResearch.snapshot_ref, version: marketResearch.version, research_date: marketResearch.research_date } : null };
  }

  /**
   * Isolated Step 2 preview. Compiles the same prompt as Generate, optionally calls Native Runtime,
   * and writes local artifacts only. Never saves drafts or confirms directions.
   */
  async previewGroupDirections({
    key, context = null, outDir, branch = 'A', marketResearch = null, executeProvider = false,
    ownerApproved = false, provider = null, dataLanguage = 'all', model = null,
  } = {}) {
    if (executeProvider === true && ownerApproved !== true) {
      throw tagged('rejected', 'Preview execute cần Owner duyệt. Không gọi Provider khi chưa được phép.');
    }
    const readCall = wrapReadOnlyCall((workflow, action, method, data) => this.callWf(workflow, action, method, data));
    const liveContext = context || await readCall('industry', 'direction-context', 'GET', { key });
    const result = await previewGroupDirections({
      context: liveContext,
      taskPrompt,
      parseIndustryResult,
      runTask: executeProvider ? this.runTask : null,
      outDir,
      branch,
      marketResearch,
      executeProvider: executeProvider === true,
      provider,
      dataLanguage,
      model,
      callLog: readCall.log,
    });
    assertNoMutation(readCall.log);
    return result;
  }

  /**
   * Semantic Skill Catalog (shared Prompt System). Provider chosen explicitly — no API fallback.
   * Scaffold is only a server-side hint inside the compiled prompt; never activate scaffold as complete.
   */
  async generateSemanticCatalog({
    key, provider, providerKind = null, dataLanguage, notes = null, language = 'vi',
  }) {
    if (!key) throw tagged('unsupported', 'Thiếu industry key để Generate Skill Map ngành.');
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    const kind = this.providerKind(provider, providerKind);
    if (!this.isNativeProvider(kind) && !this.isApiProvider(kind)) {
      throw tagged('unsupported', `Provider kind [${kind}] không hỗ trợ Skill Catalog. Chọn Native (ACP) hoặc API Provider.`);
    }
    // Only block on a truly live pipeline — awaiting_aux_review / branches_ready must not block Catalog.
    if (this._live || this._initBusy || this._autoGroupBusy) {
      throw tagged('busy', 'Đang có Industry task — không tạo trùng Skill Catalog.');
    }
    const idleCp = normalizeCheckpoint(this.checkpoint() || {});
    if (idleCp.phase !== 'branches_ready' && (idleCp.phase === 'awaiting_aux_review' || idleCp.phase === 'aux_partial')) {
      this.saveCheckpoint({
        ...idleCp,
        phase: 'branches_ready',
        status: 'idle',
        live: false,
        startedAt: null,
        message: 'Chuyển sang Skill Map ngành — auxiliary review không khóa execution mới.',
      });
    }
    this._live = true;
    this._cancelled = false;
    this._activity = [];
    this.saveCheckpoint({
      status: 'running',
      phase: 'preparing',
      kind: 'industry.skill_catalog.semantic',
      provider,
      providerKind: kind,
      key,
      startedAt: new Date().toISOString(),
      error: null,
      conversationId: null,
      pendingPersist: false,
      recoverExhausted: false,
      parseError: null,
      parseErrorCode: null,
      live: true,
    });
    try {
      this.progress('preparing', { message: 'Đang chuẩn bị Generate Skill Map ngành…', provider, key });
      this.progress('compiling_prompt', { message: 'Đang biên dịch Prompt Skill Map ngành…', provider, key });
      const compiled = await this.skillCatalogCompilePrompt({ key, notes, language });
      if (this._cancelled) throw tagged('cancelled', 'Đã hủy Generate Skill Map ngành.');
      let prompt = String(compiled.prompt || '');
      let workspaceFiles = null;
      const payloadJson = extractIndustryPayloadJson(prompt);
      const promptBytes = Buffer.byteLength(prompt, 'utf8');
      // Native ACP truncates ~192KB mid-JSON — always file-back large Industry Context for ACP.
      if (this.isNativeProvider(kind) && payloadJson && promptBytes > ACP_INLINE_PROMPT_SOFT_LIMIT) {
        workspaceFiles = [{ path: SKILL_CATALOG_INPUT_FILE, content: payloadJson }];
        prompt = skillCatalogFileBackedPrompt({
          name: compiled.industry_name || key,
          key,
          language: language || 'vi',
          inputFile: SKILL_CATALOG_INPUT_FILE,
        });
        this.progress('compiling_prompt', {
          message: `Prompt lớn (${promptBytes} bytes) — ghi Industry Context ra ./${SKILL_CATALOG_INPUT_FILE} để tránh ACP truncate.`,
          provider, key, promptBytes, payloadBytes: Buffer.byteLength(payloadJson, 'utf8'),
        });
      }
      this.progress('connecting_provider', { message: `Đang kết nối Provider ${provider}…`, provider, key });
      this.progress('agent_running', {
        message: `Agent đang tổng hợp lãnh địa nội dung (${kind})…`,
        provider, key,
      });
      const out = await this.runTask({
        siteId: null,
        dataLanguage: dataLanguage || 'all',
        provider,
        kind: 'industry.skill_catalog.semantic',
        title: 'Industry · Skill Map ngành',
        prompt,
        workspaceFiles,
      });
      this.saveCheckpoint({ conversationId: out.conversationId });
      this.progress('receiving_output', { message: 'Đang nhận output Skill Catalog…', conversationId: out.conversationId, key });
      let catalog;
      try {
        this.progress('validating_schema', { message: 'Đang kiểm tra schema Skill Catalog…', conversationId: out.conversationId, key });
        catalog = parseIndustryResult(out.text);
      } catch (err) {
        const diag = diagnoseSkillCatalogOutput(out.text, err);
        this.saveCheckpoint({
          lastConversationId: out.conversationId,
          pendingPersist: true,
          pendingPersistType: 'skill_catalog',
          parseError: diag.message,
          parseErrorCode: diag.code,
          status: 'interrupted',
          phase: 'parse_error',
        });
        this.progress('error', {
          message: diag.message,
          conversationId: out.conversationId,
          key,
          parseErrorCode: diag.code,
        });
        throw tagged('unsupported', diag.message, { conversationId: out.conversationId, parseErrorCode: diag.code });
      }
      if (!catalog || typeof catalog !== 'object' || !Array.isArray(catalog.nodes)) {
        const diag = diagnoseSkillCatalogOutput(out.text, null);
        this.saveCheckpoint({
          lastConversationId: out.conversationId,
          pendingPersist: true,
          pendingPersistType: 'skill_catalog',
          parseError: diag.message,
          parseErrorCode: diag.code,
          status: 'interrupted',
          phase: 'parse_error',
        });
        this.progress('error', { message: diag.message, conversationId: out.conversationId, key, parseErrorCode: diag.code });
        throw tagged('unsupported', diag.message, { conversationId: out.conversationId, parseErrorCode: diag.code });
      }
      catalog.schema_version = catalog.schema_version || compiled.schema_version || 'skill_catalog.v1';
      catalog.synthesis_mode = 'semantic';
      const generator = this.isApiProvider(kind) ? 'api_semantic' : 'native_semantic';
      this.progress('persisting', { message: 'Đang validate + lưu bản nháp semantic…', conversationId: out.conversationId, key });
      const saved = await this.skillCatalogSave({
        key,
        catalog,
        provenance: {
          generator,
          synthesis_mode: 'semantic',
          conversationId: out.conversationId,
          provider,
          provider_kind: kind,
          source_revisions: compiled.source_revisions || null,
        },
      });
      const catalogRevision = (saved && saved.draft && saved.draft.catalog_revision) || null;
      this.saveCheckpoint({
        status: 'idle',
        phase: 'catalog_draft_ready',
        pendingPersist: false,
        recoverExhausted: false,
        parseError: null,
        parseErrorCode: null,
        conversationId: out.conversationId,
        lastConversationId: out.conversationId,
        catalogRevision,
        live: false,
      });
      this.progress('catalog_draft_ready', {
        message: saved && saved.draft && saved.draft.unchanged ? 'Kết quả giống bản đang dùng, không tạo bản nháp mới.' : `Đã lưu bản nháp Skill Map rev #${catalogRevision || '?'} — chờ Manager xác nhận.`,
        conversationId: out.conversationId,
        key,
        catalogRevision,
      });
      return { ...(saved || {}), conversationId: out.conversationId, catalog };
    } catch (err) {
      this.saveCheckpoint({
        status: 'interrupted',
        phase: 'error',
        error: err.message || String(err),
        live: false,
      });
      try {
        this.progress('error', { message: err.message || String(err), key, provider });
      } catch (_) { /* emit best-effort */ }
      throw err;
    } finally {
      this._live = false;
      this.saveCheckpoint({ live: false });
    }
  }

  cancelInit() {
    this._cancelled = true;
    const cp = this.checkpoint() || {};
    return { ok: true, conversationId: cp.conversationId || null };
  }

  providerKind(providerId, explicitKind = null) {
    if (explicitKind) return String(explicitKind);
    return 'acp';
  }

  isNativeProvider(kind) { return kind === 'acp'; }
  isApiProvider(kind) { return kind === 'api' || kind === 'seo-ops-api' || kind === 'cloud_api'; }

  async proposeAutoGroup({ dataLanguage, provider }) {
    if (this._autoGroupBusy || this._live) throw tagged('busy', 'Auto Group đang chạy — không tạo run trùng.');
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    this._autoGroupBusy = true;
    this._live = true;
    this._cancelled = false;
    this._activity = [];
    this.saveCheckpoint({
      status: 'running', phase: 'preparing', kind: 'industry.auto_group', provider,
      startedAt: new Date().toISOString(), error: null, key: null, name: null, notes: null, conversationId: null,
    });
    try {
      this.progress('preparing', { message: 'Đang chuẩn bị ngữ cảnh website trong phạm vi Manager…', provider });
      const summaries = await this.siteSummaries();
      const existing = await this.overview();
      const items = summaries.items || [];
      if (!items.length) throw tagged('unsupported', 'Không có website trong phạm vi được cấp quyền để phân nhóm.');

      const invalidBindings = items.filter((i) => i && (i.binding_issue === 'bound_missing_core' || i.step0?.state === 'bound_missing_core'));
      const compositionErrors = items.filter((i) => i && (i.composition_status === 'error' || (Array.isArray(i.composition_errors) && i.composition_errors.length)));
      const payload = {
        site_summaries: items,
        primary_domain: summaries.primary_domain || existing.primary_domain || null,
        coverage: {
          effective_site_count: items.length,
          effective_site_ids: items.map((i) => i.site_id),
          unbound_count: (existing.unbound_sites || []).length,
          bound_missing_core_count: (existing.bound_missing_core_sites || invalidBindings).length,
          composition_error_count: compositionErrors.length,
        },
        existing_industries: (existing.industries || []).map((i) => ({
          key: i.key,
          name: i.name,
          site_ids: (i.sites || []).map((s) => s.site_id),
          core_active: !!(i.types && i.types.core && i.types.core.has_active),
        })),
        unbound_sites: existing.unbound_sites || [],
        bound_unconfirmed: existing.bound_unconfirmed_sites || [],
        bound_missing_core: existing.bound_missing_core_sites || invalidBindings,
        output_template: '{"groups":[{"name":"","key":"","key_action":"reuse|create","scope_notes":"","site_ids":[1],"reasons":[""],"differences":[""]}],"ungrouped_site_ids":[],"notes":""}',
      };
      const rules = [
        'Cover EVERY site_id in site_summaries (effective Manager scope). Do not group only unbound sites.',
        'Sites with binding_issue=bound_missing_core (stale industry_context_key without active Core) MUST still be grouped; prefer key_action=create or reuse a valid existing industry — do not treat the stale key as ready.',
        'Group websites that can share one Industry Context (same industry/business world).',
        'Prefer key_action=reuse when an existing industry key fits AND has/will have Core; otherwise key_action=create with a kebab-case key.',
        'Do not merge keyword inventories or topics across sites. Grouping is Industry Context only.',
        'Do not invent website facts. Use site_summaries only.',
        'Do not claim external research was performed.',
        'Primary Domain (is_primary_domain / primary_domain) comes from Domain List Main — strategic context only; do not invent a Main Domain or force supporting sites to funnel traffic.',
        'If composition_status=error or a *_total field is null, that component failed or is unavailable — never treat it as literal zero.',
      ];

      this.progress('connecting_provider', { message: `Đang kết nối Provider ${provider}…`, provider, site_count: items.length });
      this.progress('agent_running', {
        message: `Agent đang phân nhóm ${items.length} website…`,
        provider,
        site_count: items.length,
      });
      const out = await this.runTask({
        siteId: null,
        dataLanguage: dataLanguage || 'all',
        provider,
        kind: 'industry.auto_group',
        title: 'Industry · Auto Group websites',
        prompt: taskPrompt('industry.auto_group', payload, rules),
      });

      this.progress('receiving_output', { message: 'Đang nhận kết quả Auto Group…', conversationId: out.conversationId });
      let parsed = parseIndustryResult(out.text) || {};
      const proposal = {
        groups: Array.isArray(parsed.groups) ? parsed.groups : [],
        ungrouped_site_ids: Array.isArray(parsed.ungrouped_site_ids) ? parsed.ungrouped_site_ids : [],
        notes: parsed.notes || null,
        provenance: { source: 'agent_auto_group_v1', provider, conversationId: out.conversationId },
      };
      if (!proposal.groups.length) throw tagged('unsupported', 'Agent chưa đề xuất nhóm Industry Context.');
      this.progress('persisting', { message: 'Đang lưu đề xuất nhóm…', conversationId: out.conversationId });
      const saved = await this.saveGroupProposal(proposal);
      this.progress('done', { message: 'Đã lưu đề xuất nhóm.', proposal_id: saved.proposal_id, conversationId: out.conversationId, status: 'idle' });
      return { ...saved, conversationId: out.conversationId };
    } catch (err) {
      this.progress('error', { message: err.message || String(err), kind: err.kind || 'provider_error', error: err.message });
      throw err;
    } finally {
      this._autoGroupBusy = false;
      this._live = false;
      this.saveCheckpoint({ live: false });
    }
  }

  async generateBranch({
    type = 'core', name, key = null, language = 'vi', market = null, notes = null,
    provider, providerKind = null, dataLanguage, persist = true, activate = false,
  }) {
    if (activate) activate = false;
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    const kind = this.providerKind(provider, providerKind);

    if (this.isApiProvider(kind)) {
      this.progress('generating', { branch: type, message: `API Provider đang Generate ${type}…`, provider, key, name });
      const out = await this.generate({
        type, name, key, language, market, notes, persist, activate: false,
      });
      this.progress('branch_done', { branch: type, revision_id: out.revision_id || null, key: out.key || key, name });
      return out;
    }

    if (!this.isNativeProvider(kind)) {
      throw tagged('unsupported', `Provider kind [${kind}] không hỗ trợ Industry Generate. Chọn Native (ACP) hoặc API Provider.`);
    }

    this.progress('compiling_prompt', { branch: type, message: `Đang biên dịch legacy Prompt System (${type})…`, provider, key, name });
    const compiled = await this.compilePrompt({ type, name, key, language, market, notes });
    this.progress('connecting_provider', { branch: type, message: `Đang kết nối Provider ${provider}…`, provider, key, name });
    this.progress('agent_running', { branch: type, message: `Agent đang Generate ${type} (có thể mất nhiều phút)…`, provider, key, name });
    const out = await this.runTask({
      siteId: null,
      dataLanguage: dataLanguage || 'all',
      provider,
      kind: `industry.generate.${type}`,
      title: `Industry · Gen ${type}`,
      prompt: compiled.prompt,
    });
    this.saveCheckpoint({ conversationId: out.conversationId });
    this.progress('receiving_output', { branch: type, message: 'Đang nhận output từ Agent…', conversationId: out.conversationId, key, name });
    let context;
    try {
      context = parseIndustryResult(out.text);
    } catch (err) {
      this.saveCheckpoint({
        lastConversationId: out.conversationId,
        pendingPersist: true,
        pendingPersistType: type,
        parseError: err.message,
      });
      throw tagged('unsupported', 'Agent chưa trả Industry Context JSON hợp lệ (có thể thiếu fence — output đã lưu trong conversation để recover).', { conversationId: out.conversationId });
    }
    if (!persist) return { type, context, persisted: false, conversationId: out.conversationId };
    this.progress('validating_schema', { branch: type, message: 'Đang validate schema trên server…', conversationId: out.conversationId, key, name });
    this.progress('persisting', { branch: type, message: 'Đang persist draft revision…', conversationId: out.conversationId, key, name });
    const saved = await this.persist({ type, key: key || undefined, name, context, activate: false });
    this.saveCheckpoint({
      pendingPersist: false,
      revisionId: saved.revision_id || null,
      key: saved.key || key,
      lastConversationId: out.conversationId,
    });
    this.progress('branch_done', { branch: type, revision_id: saved.revision_id || null, conversationId: out.conversationId, key: saved.key || key, name });
    return { ...saved, context, persisted: true, conversationId: out.conversationId };
  }

  async initializeIndustry({
    key, name, siteIds = [], provider, providerKind = null, dataLanguage,
    language = null, market = null, notes = null, scopeNotes = null,
  }) {
    if (this._initBusy || this._live) throw tagged('busy', 'Khởi tạo Industry Context đang chạy.');
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    if (!key && !name) throw tagged('unsupported', 'Thiếu industry key/name để khởi tạo.');
    this._initBusy = true;
    this._live = true;
    this._cancelled = false;
    this._activity = [];
    const industryKey = (key || '').trim() || String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const industryName = (name || '').trim() || industryKey;
    const sites = Array.isArray(siteIds) ? siteIds.map((id) => Number(id)).filter((id) => id > 0) : [];
    this.saveCheckpoint({
      status: 'running',
      phase: 'init_preparing',
      kind: 'industry.initialize',
      provider,
      providerKind: providerKind || 'acp',
      key: industryKey,
      name: industryName,
      siteIds: sites,
      notes: notes || null,
      scopeNotes: scopeNotes || null,
      language: language || null,
      market: market || null,
      dataLanguage: dataLanguage || 'all',
      startedAt: new Date().toISOString(),
      error: null,
      conversationId: null,
      revisionId: null,
      pendingPersist: false,
    });
    try {
      this.progress('init_preparing', { message: 'Đang bind website vào Industry Workspace…', key: industryKey, name: industryName, provider });
      for (const siteId of sites) {
        if (this._cancelled) throw tagged('cancelled', 'Đã hủy khởi tạo Industry Context.');
        await this.bindSite(siteId, industryKey);
      }

      this.progress('init_seed', { message: 'Đang chuẩn bị language / market / notes từ Official Site Context…', key: industryKey, name: industryName, provider });
      const seed = await this.prepareSeed({
        key: industryKey,
        name: industryName,
        site_ids: sites.length ? sites : undefined,
      });
      const genLanguage = language || seed.language || 'vi';
      const genMarket = market || seed.market || null;
      let genNotes = notes || seed.notes || null;
      if (scopeNotes) {
        genNotes = [genNotes, `Scope notes: ${scopeNotes}`].filter(Boolean).join('\n');
      }
      this.saveCheckpoint({
        language: genLanguage,
        market: genMarket,
        notes: genNotes,
        seed,
      });

      if (this._cancelled) throw tagged('cancelled', 'Đã hủy khởi tạo Industry Context.');
      this.progress('init_core', { message: 'Đang Generate Core (14 nhóm) — draft, chưa activate…', key: industryKey, name: industryName, branch: 'core', provider });
      const core = await this.generateBranch({
        type: 'core',
        name: industryName,
        key: industryKey,
        language: genLanguage,
        market: genMarket,
        notes: genNotes,
        provider,
        providerKind,
        dataLanguage: dataLanguage || 'all',
        persist: true,
        activate: false,
      });

      this.progress('awaiting_core_review', {
        message: 'Core draft đã lưu. Manager review và Activate Core trước khi Generate Discovery / Breakout / Match.',
        key: industryKey,
        name: industryName,
        revision_id: core.revision_id || null,
        conversationId: core.conversationId || null,
        status: 'idle',
      });
      return {
        key: industryKey,
        name: industryName,
        seed,
        core,
        phase: 'awaiting_core_review',
        next: ['activate_core', 'generate_auxiliaries'],
      };
    } catch (err) {
      this.progress('error', {
        message: err.message || String(err),
        kind: err.kind || 'provider_error',
        branch: 'core',
        conversationId: err.conversationId || (this.checkpoint() || {}).conversationId || null,
        error: err.message,
      });
      throw err;
    } finally {
      this._initBusy = false;
      this._live = false;
      this.saveCheckpoint({ live: false });
    }
  }

  async generateAuxiliaries({
    key, name, provider, providerKind = null, dataLanguage,
    language = null, market = null, notes = null, types = null,
  }) {
    if (this._initBusy || this._live) throw tagged('busy', 'Industry pipeline đang chạy.');
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    if (!key) throw tagged('unsupported', 'Thiếu industry key.');
    this._initBusy = true;
    this._live = true;
    this._cancelled = false;
    this._activity = [];
    const results = {};
    this.saveCheckpoint({
      status: 'running',
      phase: 'generating',
      kind: 'industry.generate_aux',
      provider,
      key,
      name: name || key,
      startedAt: new Date().toISOString(),
      error: null,
    });
    try {
      const ws = await this.workspace(key);
      const industryName = name || ws.name || key;
      const seed = ws.generation_seed || await this.prepareSeed({ key, name: industryName });
      const want = Array.isArray(types) && types.length
        ? types.filter((t) => AUX_TYPES.includes(t))
        : AUX_TYPES.slice();

      for (const type of want) {
        if (this._cancelled) throw tagged('cancelled', `Đã hủy khi đang Generate ${type}.`);
        const branch = ws.branches && ws.branches[type];
        if (branch && branch.active_id) {
          results[type] = { skipped: true, reason: 'already_active', active_id: branch.active_id };
          this.progress('branch_skipped', { branch: type, message: `${type} đã active — giữ nguyên.`, active_id: branch.active_id, key });
          continue;
        }
        this.progress('generating', { branch: type, message: `Đang Generate ${type} dựa trên Core active…`, key, name: industryName, provider });
        try {
          results[type] = await this.generateBranch({
            type,
            name: industryName,
            key,
            language: language || seed.language || 'vi',
            market: market || seed.market || null,
            notes: notes || seed.notes || null,
            provider,
            providerKind,
            dataLanguage: dataLanguage || 'all',
            persist: true,
            activate: false,
          });
        } catch (err) {
          results[type] = { error: err.message || String(err), kind: err.kind || 'provider_error', conversationId: err.conversationId || null };
          this.progress('branch_error', { branch: type, message: err.message || String(err), key });
        }
      }

      const failed = want.filter((t) => results[t] && results[t].error);
      this.progress(failed.length ? 'aux_partial' : 'awaiting_aux_review', {
        message: failed.length
          ? `Một số nhánh lỗi: ${failed.join(', ')}. Nhánh thành công giữ nguyên — retry từng nhánh.`
          : 'Discovery / Breakout / Match draft đã lưu. Manager review và Activate từng nhánh.',
        key,
        name: industryName,
        results,
        status: 'idle',
      });
      return { key, results, phase: failed.length ? 'aux_partial' : 'awaiting_aux_review' };
    } catch (err) {
      this.progress('error', { message: err.message || String(err), kind: err.kind || 'provider_error', error: err.message });
      throw err;
    } finally {
      this._initBusy = false;
      this._live = false;
      this.saveCheckpoint({ live: false });
    }
  }

  /**
   * Persist Core/aux from an already-completed Global Task conversation — no Provider call.
   * Used after parse failures / menu switch / app restart when Agent already returned JSON.
   */
  findRecoverConversation({ conversationId = null, provider = null, dataLanguage = 'all' } = {}) {
    const cp = this.checkpoint() || {};
    const prov = provider || cp.provider || null;
    const langs = [...new Set([dataLanguage || null, cp.dataLanguage || null, 'vi', 'all'].filter(Boolean))];
    const wantedId = conversationId || cp.lastConversationId || cp.conversationId || null;

    // Prefer findById (siteId/dataLanguage-agnostic) when available via getConversation wrapper.
    if (wantedId && this.getConversation) {
      for (const lang of langs) {
        const hit = this.getConversation({
          conversationId: wantedId,
          siteId: 0,
          dataLanguage: lang,
          provider: prov,
        });
        if (hit) return { conv: hit, dataLanguage: lang, conversationId: wantedId };
      }
      // Profile-scoped id lookup without language match.
      const byId = this.getConversation({ conversationId: wantedId, siteId: 0, dataLanguage: 'vi', provider: prov, findById: true });
      if (byId) return { conv: byId, dataLanguage: byId.dataLanguage || 'vi', conversationId: wantedId };
    }

    if (!prov || typeof this.listConversations !== 'function') return null;
    for (const lang of langs) {
      const list = this.listConversations({ siteId: 0, dataLanguage: lang, provider: prov }) || [];
      const hit = list.find((c) => /Industry\s*·\s*Gen\s*core/i.test(String(c.title || ''))
        || (wantedId && c.id === wantedId));
      if (!hit) continue;
      const conv = this.getConversation({
        conversationId: hit.id,
        siteId: 0,
        dataLanguage: lang,
        provider: prov,
      });
      if (conv) return { conv, dataLanguage: lang, conversationId: hit.id };
    }
    return null;
  }

  async recoverPersistFromConversation({
    conversationId = null, type = 'core', key = null, name = null, provider = null, dataLanguage = 'all',
    silent = false,
  } = {}) {
    if (this._initBusy || this._live) throw tagged('busy', 'Industry pipeline đang chạy — không recover trùng.');
    if (!this.getConversation) throw tagged('unsupported', 'Conversation reader chưa sẵn sàng.');
    const cp = this.checkpoint() || {};
    const industryKey = key || cp.key;
    const industryName = name || cp.name || industryKey;
    if (!industryKey) throw tagged('unsupported', 'Thiếu industry key để persist recovery.');
    const prov = provider || cp.provider;
    if (!prov) throw tagged('unavailable', 'Thiếu Provider id để đọc conversation Global Task.');

    this._live = true;
    this._activity = [];
    this.saveCheckpoint({
      status: 'running',
      phase: 'receiving_output',
      kind: 'industry.recover',
      key: industryKey,
      name: industryName,
      provider: prov,
      startedAt: new Date().toISOString(),
      error: null,
      revisionId: null,
      recoverExhausted: false,
    });
    try {
      const lookingFor = (type === 'skill_catalog' || cp.pendingPersistType === 'skill_catalog')
        ? 'Skill Map'
        : 'Gen Core';
      if (!silent) {
        this.progress('receiving_output', {
          message: `Đang tìm conversation ${lookingFor} (siteId=0) — không gọi lại Provider…`,
          key: industryKey,
          name: industryName,
          branch: type,
          provider: prov,
        });
      }
      const found = this.findRecoverConversation({ conversationId, provider: prov, dataLanguage });
      if (!found || !found.conv) {
        throw tagged('unsupported', `Không tìm thấy conversation ${lookingFor} (id=${conversationId || cp.lastConversationId || 'auto'}, langs tried).`);
      }
      const convId = found.conversationId;
      const conv = found.conv;
      this.saveCheckpoint({ conversationId: convId, lastConversationId: convId, dataLanguage: found.dataLanguage });
      if (!silent) {
        this.progress('receiving_output', {
          message: `Đã đọc conversation ${String(convId).slice(0, 8)}… (${found.dataLanguage})`,
          conversationId: convId,
          key: industryKey,
          name: industryName,
          branch: type,
        });
      }
      const assistant = [...(conv.messages || [])].reverse().find((m) => m && m.role === 'assistant');
      if (!assistant) throw tagged('unsupported', 'Conversation chưa có assistant message.');
      const assistantText = String(assistant.text || '');
      if (!assistantText.trim()) {
        const persistHint = (type === 'skill_catalog' || cp.pendingPersistType === 'skill_catalog')
          ? diagnoseSkillCatalogOutput('').message
          : 'Conversation assistant text rỗng — không recover được draft (cần Generate lại, không gọi Provider từ Recover).';
        throw tagged('unsupported', persistHint, { conversationId: convId, parseErrorCode: 'empty_assistant_text' });
      }
      let context;
      try {
        context = parseIndustryResult(assistantText);
      } catch (err) {
        const persistTypeEarly = type === 'skill_catalog' || cp.pendingPersistType === 'skill_catalog' ? 'skill_catalog' : type;
        if (persistTypeEarly === 'skill_catalog') {
          const diag = diagnoseSkillCatalogOutput(assistantText, err);
          throw tagged('unsupported', `Recover parse thất bại: ${diag.message}`, {
            conversationId: convId,
            parseErrorCode: diag.code,
          });
        }
        throw tagged('unsupported', `Parse JSON thất bại: ${err.message}`, { conversationId: convId });
      }
      const persistType = type === 'skill_catalog' || cp.pendingPersistType === 'skill_catalog' ? 'skill_catalog' : type;
      if (persistType === 'skill_catalog') {
        if (!context || typeof context !== 'object' || !Array.isArray(context.nodes)) {
          const diag = diagnoseSkillCatalogOutput(assistantText, null);
          throw tagged('unsupported', `Recover Skill Catalog: ${diag.message}`, {
            conversationId: convId,
            parseErrorCode: diag.code,
          });
        }
        context.schema_version = context.schema_version || 'skill_catalog.v1';
        context.synthesis_mode = 'semantic';
        this.progress('persisting', { message: 'Đang persist Skill Catalog semantic draft…', conversationId: convId, key: industryKey });
        const saved = await this.skillCatalogSave({
          key: industryKey,
          catalog: context,
          provenance: {
            generator: 'native_semantic',
            synthesis_mode: 'semantic',
            conversationId: convId,
            recovered: true,
          },
        });
        this.progress('branch_done', {
          message: saved && saved.draft && saved.draft.unchanged ? 'Kết quả giống bản đang dùng, không tạo bản nháp mới.' : `Recover OK — Skill Catalog draft #${(saved && saved.draft && saved.draft.catalog_revision) || '?'} (chưa Activate).`,
          conversationId: convId,
          key: industryKey,
          status: 'idle',
          pendingPersist: false,
          catalogRevision: (saved && saved.draft && saved.draft.catalog_revision) || null,
        });
        return { ...(saved || {}), recovered: true, conversationId: convId, output_chars: assistantText.length };
      }
      this.progress('validating_schema', {
        message: `Validate schema + persist draft (${Object.keys(context).length} top-level keys, ${assistantText.length} chars)…`,
        conversationId: convId,
        key: industryKey,
        branch: type,
      });
      this.progress('persisting', { message: 'Đang persist Core draft (activate=false)…', conversationId: convId, key: industryKey, branch: type });
      const saved = await this.persist({ type, key: industryKey, name: industryName, context, activate: false });
      if (saved && saved.is_active && !saved.unchanged) {
        // Defensive: recovery must never leave Core active without Manager confirm.
        throw tagged('unsupported', `Persist trả is_active=true (revision ${saved.revision_id}) — expect draft. Kiểm tra server activate=false.`);
      }
      this.progress(type === 'core' && !saved.unchanged ? 'awaiting_core_review' : 'branch_done', {
        message: saved.unchanged ? `Kết quả ${type} giống bản đang dùng #${saved.revision_id}, không tạo đề xuất.` : `Recover OK — ${type} draft #${saved.revision_id} đã lưu (chưa Activate).`,
        revision_id: saved.revision_id,
        conversationId: convId,
        key: saved.key || industryKey,
        name: industryName,
        status: 'idle',
        pendingPersist: false,
        revisionId: saved.revision_id,
      });
      return { ...saved, recovered: true, conversationId: convId, output_chars: assistantText.length };
    } catch (err) {
      if (!silent) {
        this.progress('error', {
          message: err.message || String(err),
          kind: err.kind || 'provider_error',
          error: err.message,
          key: industryKey,
          name: industryName,
        });
      } else {
        this.saveCheckpoint({
          status: 'interrupted',
          phase: 'parse_error',
          live: false,
          startedAt: null,
          parseError: err.message || String(err),
          parseErrorCode: err.parseErrorCode || null,
          recoverExhausted: true,
          pendingPersist: true,
          pendingPersistType: type === 'skill_catalog' || cp.pendingPersistType === 'skill_catalog'
            ? 'skill_catalog'
            : (cp.pendingPersistType || type || 'core'),
        });
      }
      throw err;
    } finally {
      this._live = false;
      this.saveCheckpoint({ live: false });
    }
  }

  /** On Industry menu open: hydrate runner + attempt persist recovery when Provider already finished. */
  async hydrateOnOpen({ provider = null, dataLanguage = 'all', key = null, name = null } = {}) {
    let state = this.runnerState();
    const cp = this.checkpoint() || {};
    const industryKey = key || cp.key || null;
    const industryName = name || cp.name || industryKey;
    const prov = provider || cp.provider || null;
    let workspaceSnapshot = null;

    const tryRecover = async (conversationId, type = 'core') => {
      const recovered = await this.recoverPersistFromConversation({
        conversationId,
        type,
        key: industryKey,
        name: industryName,
        provider: prov,
        dataLanguage: dataLanguage || cp.dataLanguage || 'all',
        silent: true,
      });
      return { runner: this.runnerState(), recovered };
    };

    const finishRecoverFail = (err, conversationId = null) => {
      if (workspaceSnapshot) {
        try { this.reconcileRunnerWithWorkspace(workspaceSnapshot); } catch (_) { /* keep */ }
      }
      return {
        runner: this.runnerState(),
        recoverError: err && err.message ? err.message : String(err || 'recover failed'),
        recoverExhausted: true,
        conversationId,
      };
    };

    // Soft-reconcile with workspace when 4 branches already Active (no wipe).
    if (industryKey && !this._live && !this._initBusy) {
      try {
        workspaceSnapshot = await this.workspace(industryKey);
        state = this.reconcileRunnerWithWorkspace(workspaceSnapshot);
      } catch (_) {
        /* keep normalized runner */
      }
    }

    if (this._live || this._initBusy || !industryKey || !prov) {
      return { runner: state };
    }

    const latest = this.checkpoint() || cp;

    // Empty Skill Catalog output already diagnosed — do not auto-recover every menu open.
    if (latest.recoverExhausted
      || latest.parseErrorCode === 'empty_assistant_text'
      || (latest.pendingPersistType === 'skill_catalog' && latest.parseErrorCode === 'prompt_truncated')) {
      if (workspaceSnapshot) state = this.reconcileRunnerWithWorkspace(workspaceSnapshot);
      return { runner: this.runnerState(), recoverSkipped: true };
    }

    // Explicit pending persist only — skill_catalog recover OK; opportunistic Gen-core blocked during aux review.
    if (latest.pendingPersist && (latest.lastConversationId || latest.conversationId)) {
      const persistType = latest.pendingPersistType || 'core';
      if (persistType === 'skill_catalog' || shouldOpportunisticCoreRecover(latest)) {
        try {
          return await tryRecover(latest.lastConversationId || latest.conversationId, persistType);
        } catch (err) {
          return finishRecoverFail(err, latest.lastConversationId || latest.conversationId);
        }
      }
    }

    if (latest.phase === 'error' && !latest.revisionId && (latest.lastConversationId || latest.conversationId)
      && shouldOpportunisticCoreRecover(latest)) {
      try {
        return await tryRecover(latest.lastConversationId || latest.conversationId, latest.pendingPersistType || 'core');
      } catch (err) {
        return finishRecoverFail(err, latest.lastConversationId || latest.conversationId);
      }
    }

    // Opportunistic Gen-core hunt — blocked during awaiting_aux_review / branches_ready / catalog.
    if (shouldOpportunisticCoreRecover(latest) && typeof this.listConversations === 'function') {
      const langs = [...new Set([dataLanguage || 'all', latest.dataLanguage || null, 'vi', 'all'].filter(Boolean))];
      for (const lang of langs) {
        const list = this.listConversations({ siteId: 0, dataLanguage: lang, provider: prov }) || [];
        const hit = list.find((c) => /Industry\s*·\s*Gen\s*core/i.test(String(c.title || '')));
        if (!hit) continue;
        try {
          this.saveCheckpoint({
            key: industryKey,
            name: industryName,
            provider: prov,
            dataLanguage: lang,
            lastConversationId: hit.id,
            pendingPersist: true,
            pendingPersistType: 'core',
          });
          return await tryRecover(hit.id, 'core');
        } catch (err) {
          return finishRecoverFail(err, hit.id);
        }
      }
    }

    return { runner: this.runnerState() };
  }
}

module.exports = {
  Industry,
  parseIndustryResult,
  diagnoseSkillCatalogOutput,
  extractIndustryPayloadJson,
  skillCatalogFileBackedPrompt,
  SKILL_CATALOG_INPUT_FILE,
  ACP_INLINE_PROMPT_SOFT_LIMIT,
};
