'use strict';

const { taskPrompt, parseTaskResult } = require('./foundation');

function tagged(kind, message, extra = {}) {
  return Object.assign(new Error(message), { kind, ...extra });
}

const AUX_TYPES = ['discovery', 'breakout', 'match'];

class Industry {
  /**
   * @param {{ call: Function, runTask: Function, emit?: Function, resolveProvider?: Function }} deps
   */
  constructor({ call, runTask, emit = () => {}, resolveProvider = null }) {
    this.callWf = call;
    this.runTask = runTask;
    this.emit = typeof emit === 'function' ? emit : () => {};
    this.resolveProvider = typeof resolveProvider === 'function' ? resolveProvider : null;
    this._autoGroupBusy = false;
    this._initBusy = false;
    this._cancelled = false;
  }

  setEmitter(fn) { this.emit = typeof fn === 'function' ? fn : () => {}; }

  call(action, method, data = {}) {
    return this.callWf('industry', action, method, data);
  }

  progress(phase, extra = {}) {
    this.emit({ type: 'industry.progress', phase, ...extra });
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
  persist(body) { return this.call('persist', 'POST', body); }
  activate(revisionId) { return this.call('activate', 'POST', { revision_id: revisionId }); }
  compilePrompt(body) { return this.call('compile-prompt', 'POST', body); }
  generate(body) { return this.call('generate', 'POST', body); }

  cancelInit() {
    this._cancelled = true;
  }

  providerKind(providerId, explicitKind = null) {
    if (explicitKind) return String(explicitKind);
    if (this.resolveProvider && providerId) {
      try {
        const p = this.resolveProvider(providerId);
        if (p && p.kind) return String(p.kind);
      } catch (_) { /* ignore */ }
    }
    return 'acp';
  }

  isNativeProvider(kind) {
    return kind === 'acp';
  }

  isApiProvider(kind) {
    return kind === 'api' || kind === 'seo-ops-api' || kind === 'cloud_api';
  }

  /**
   * Agent Auto Group — global Industry task. Does NOT require Growth unlock or Foundation ready.
   * Uses runTask(siteId: null) → session site-global path (no Growth gate).
   */
  async proposeAutoGroup({ dataLanguage, provider }) {
    if (this._autoGroupBusy) throw tagged('busy', 'Auto Group đang chạy — không tạo run trùng.');
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    this._autoGroupBusy = true;
    try {
      this.progress('preparing', { message: 'Đang chuẩn bị ngữ cảnh website trong phạm vi Manager…' });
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

      this.progress('running', {
        message: `Agent đang phân nhóm ${items.length} website (gồm binding lỗi nếu có)…`,
        provider,
        site_count: items.length,
      });
      // siteId null on purpose — global Industry task; must not hit Growth/Foundation site gates.
      const out = await this.runTask({
        siteId: null,
        dataLanguage: dataLanguage || 'all',
        provider,
        kind: 'industry.auto_group',
        title: 'Industry · Auto Group websites',
        prompt: taskPrompt('industry.auto_group', payload, rules),
      });

      this.progress('saving', { message: 'Đang lưu đề xuất nhóm…', conversationId: out.conversationId });
      let parsed = parseTaskResult(out.text) || {};
      const proposal = {
        groups: Array.isArray(parsed.groups) ? parsed.groups : [],
        ungrouped_site_ids: Array.isArray(parsed.ungrouped_site_ids) ? parsed.ungrouped_site_ids : [],
        notes: parsed.notes || null,
        provenance: { source: 'agent_auto_group_v1', provider, conversationId: out.conversationId },
      };
      if (!proposal.groups.length) throw tagged('unsupported', 'Agent chưa đề xuất nhóm Industry Context.');
      const saved = await this.saveGroupProposal(proposal);
      this.progress('done', { message: 'Đã lưu đề xuất nhóm.', proposal_id: saved.proposal_id });
      return { ...saved, conversationId: out.conversationId };
    } catch (err) {
      this.progress('error', { message: err.message || String(err), kind: err.kind || 'provider_error' });
      throw err;
    } finally {
      this._autoGroupBusy = false;
    }
  }

  /**
   * Provider-independent branch generate.
   * Native (acp): compile Prompt System → Global Task → server persist (schema validate).
   * API: industry.generate path only.
   * Never API-then-Native fallback. Never auto-activate.
   */
  async generateBranch({
    type = 'core', name, key = null, language = 'vi', market = null, notes = null,
    provider, providerKind = null, dataLanguage, persist = true, activate = false,
  }) {
    if (activate) {
      // Desktop init path must not auto-activate; Manager activates explicitly.
      activate = false;
    }
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    const kind = this.providerKind(provider, providerKind);

    if (this.isApiProvider(kind)) {
      this.progress('generating', { branch: type, message: `API Provider đang Generate ${type}…`, provider });
      const out = await this.generate({
        type, name, key, language, market, notes, persist, activate: false,
      });
      this.progress('branch_done', { branch: type, revision_id: out.revision_id || null });
      return out;
    }

    if (!this.isNativeProvider(kind)) {
      throw tagged('unsupported', `Provider kind [${kind}] không hỗ trợ Industry Generate. Chọn Native (ACP) hoặc API Provider.`);
    }

    this.progress('generating', { branch: type, message: `Native Provider đang Generate ${type}…`, provider });
    const compiled = await this.compilePrompt({ type, name, key, language, market, notes });
    const out = await this.runTask({
      siteId: null,
      dataLanguage: dataLanguage || 'all',
      provider,
      kind: `industry.generate.${type}`,
      title: `Industry · Gen ${type}`,
      prompt: compiled.prompt,
    });
    let context = parseTaskResult(out.text);
    if (!context || typeof context !== 'object' || Array.isArray(context)) {
      throw tagged('unsupported', 'Agent chưa trả Industry Context JSON hợp lệ.');
    }
    if (!persist) return { type, context, persisted: false, conversationId: out.conversationId };
    // Server validate + persist; Desktop JSON parse alone is never enough.
    const saved = await this.persist({ type, key: key || undefined, name, context, activate: false });
    this.progress('branch_done', { branch: type, revision_id: saved.revision_id || null, conversationId: out.conversationId });
    return { ...saved, context, persisted: true, conversationId: out.conversationId };
  }

  /**
   * Agent-driven Industry Initialization after Auto Group confirm.
   * Binds pending sites, prepares seed, generates Core draft only (Manager reviews Core first).
   * Does not activate. Does not re-run Auto Group.
   */
  async initializeIndustry({
    key, name, siteIds = [], provider, providerKind = null, dataLanguage,
    language = null, market = null, notes = null, scopeNotes = null,
  }) {
    if (this._initBusy) throw tagged('busy', 'Khởi tạo Industry Context đang chạy.');
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    if (!key && !name) throw tagged('unsupported', 'Thiếu industry key/name để khởi tạo.');
    this._initBusy = true;
    this._cancelled = false;
    try {
      const industryKey = (key || '').trim() || String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const industryName = (name || '').trim() || industryKey;
      const sites = Array.isArray(siteIds) ? siteIds.map((id) => Number(id)).filter((id) => id > 0) : [];

      this.progress('init_preparing', { message: 'Đang bind website vào Industry Workspace…', key: industryKey });
      for (const siteId of sites) {
        if (this._cancelled) throw tagged('cancelled', 'Đã hủy khởi tạo Industry Context.');
        await this.bindSite(siteId, industryKey);
      }

      this.progress('init_seed', { message: 'Đang chuẩn bị language / market / notes từ Official Site Context…', key: industryKey });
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

      if (this._cancelled) throw tagged('cancelled', 'Đã hủy khởi tạo Industry Context.');
      this.progress('init_core', { message: 'Đang Generate Core (14 nhóm) — draft, chưa activate…', key: industryKey, branch: 'core' });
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
        revision_id: core.revision_id || null,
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
      this.progress('error', { message: err.message || String(err), kind: err.kind || 'provider_error', branch: 'core' });
      throw err;
    } finally {
      this._initBusy = false;
    }
  }

  /**
   * After Core is active — generate Discovery / Breakout / Match drafts (resume-safe).
   * Skips branches that already have an active revision. Does not activate.
   */
  async generateAuxiliaries({
    key, name, provider, providerKind = null, dataLanguage,
    language = null, market = null, notes = null, types = null,
  }) {
    if (this._initBusy) throw tagged('busy', 'Industry pipeline đang chạy.');
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI Provider khả dụng.');
    if (!key) throw tagged('unsupported', 'Thiếu industry key.');
    this._initBusy = true;
    this._cancelled = false;
    const results = {};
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
          this.progress('branch_skipped', { branch: type, message: `${type} đã active — giữ nguyên.`, active_id: branch.active_id });
          continue;
        }
        this.progress('generating', { branch: type, message: `Đang Generate ${type} dựa trên Core active…`, key });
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
          results[type] = { error: err.message || String(err), kind: err.kind || 'provider_error' };
          this.progress('branch_error', { branch: type, message: err.message || String(err) });
          // Resume: continue other branches; do not regenerate completed ones.
        }
      }

      const failed = want.filter((t) => results[t] && results[t].error);
      this.progress(failed.length ? 'aux_partial' : 'awaiting_aux_review', {
        message: failed.length
          ? `Một số nhánh lỗi: ${failed.join(', ')}. Nhánh thành công giữ nguyên — retry từng nhánh.`
          : 'Discovery / Breakout / Match draft đã lưu. Manager review và Activate từng nhánh.',
        key,
        results,
      });
      return { key, results, phase: failed.length ? 'aux_partial' : 'awaiting_aux_review' };
    } catch (err) {
      this.progress('error', { message: err.message || String(err), kind: err.kind || 'provider_error' });
      throw err;
    } finally {
      this._initBusy = false;
    }
  }
}

module.exports = { Industry };
