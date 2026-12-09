'use strict';

const { taskPrompt, parseTaskResult } = require('./foundation');

function tagged(kind, message, extra = {}) {
  return Object.assign(new Error(message), { kind, ...extra });
}

class Industry {
  /**
   * @param {{ call: Function, runTask: Function, emit?: Function }} deps
   */
  constructor({ call, runTask, emit = () => {} }) {
    this.callWf = call;
    this.runTask = runTask;
    this.emit = typeof emit === 'function' ? emit : () => {};
    this._autoGroupBusy = false;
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

  saveGroupProposal(proposal) { return this.call('group-proposal-save', 'POST', { proposal }); }
  confirmGroupProposal(proposalId) { return this.call('group-proposal-confirm', 'POST', { proposal_id: proposalId }); }
  bindSite(siteId, key) { return this.call('bind-site', 'POST', { site_id: siteId, key }); }
  confirmSite(siteId) { return this.call('confirm-site', 'POST', { site_id: siteId }); }
  persist(body) { return this.call('persist', 'POST', body); }
  activate(revisionId) { return this.call('activate', 'POST', { revision_id: revisionId }); }
  compilePrompt(body) { return this.call('compile-prompt', 'POST', body); }
  generate(body) { return this.call('generate', 'POST', body); }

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

  async generateBranch({
    type = 'core', name, key = null, language = 'vi', market = null, notes = null,
    provider, dataLanguage, persist = true, activate = false,
  }) {
    try {
      return await this.generate({ type, name, key, language, market, notes, persist, activate });
    } catch (err) {
      if (!(err && (err.status === 409 || err.kind === 'capability_required' || err.kind === 'rejected'))) throw err;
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
      const saved = await this.persist({ type, key: key || undefined, name, context, activate });
      return { ...saved, context, persisted: true, conversationId: out.conversationId };
    }
  }
}

module.exports = { Industry };
