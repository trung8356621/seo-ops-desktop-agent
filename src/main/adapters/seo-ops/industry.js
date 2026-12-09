'use strict';

const { taskPrompt, parseTaskResult } = require('./foundation');

function tagged(kind, message, extra = {}) {
  return Object.assign(new Error(message), { kind, ...extra });
}

class Industry {
  /**
   * @param {{ call: Function, runTask: Function }} deps
   */
  constructor({ call, runTask }) {
    this.callWf = call;
    this.runTask = runTask;
  }

  call(action, method, data = {}) {
    return this.callWf('industry', action, method, data);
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

  async proposeAutoGroup({ dataLanguage, provider }) {
    const summaries = await this.siteSummaries();
    const existing = await this.overview();
    const payload = {
      site_summaries: summaries.items || [],
      existing_industries: (existing.industries || []).map((i) => ({
        key: i.key,
        name: i.name,
        site_ids: (i.sites || []).map((s) => s.site_id),
      })),
      unbound_sites: existing.unbound_sites || [],
      output_template: '{"groups":[{"name":"","key":"","key_action":"reuse|create","scope_notes":"","site_ids":[1],"reasons":[""],"differences":[""]}],"ungrouped_site_ids":[],"notes":""}',
    };
    const rules = [
      'Group websites that can share one Industry Context (same industry/business world).',
      'Prefer key_action=reuse when an existing industry key fits; otherwise key_action=create with a kebab-case key.',
      'Do not merge keyword inventories or topics across sites. Grouping is Industry Context only.',
      'Do not invent website facts. Use site_summaries only.',
      'Do not claim external research was performed.',
    ];
    const out = await this.runTask({
      siteId: null,
      dataLanguage,
      provider,
      kind: 'industry.auto_group',
      title: 'Industry · Auto Group websites',
      prompt: taskPrompt('industry.auto_group', payload, rules),
    });
    let parsed = parseTaskResult(out.text) || {};
    const proposal = {
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      ungrouped_site_ids: Array.isArray(parsed.ungrouped_site_ids) ? parsed.ungrouped_site_ids : [],
      notes: parsed.notes || null,
      provenance: { source: 'agent_auto_group_v1', provider, conversationId: out.conversationId },
    };
    if (!proposal.groups.length) throw tagged('unsupported', 'Agent chưa đề xuất nhóm Industry Context.');
    const saved = await this.saveGroupProposal(proposal);
    return { ...saved, conversationId: out.conversationId };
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
        dataLanguage,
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
