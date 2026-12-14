'use strict';

/**
 * In-memory fake of the SEO-OPS /manager/workflows/industry/* contract, only the reads the Industry Setup Wizard
 * needs to open on a finished group plus the §12 Group Directions endpoints (direction-context / -draft-save /
 * -confirm). Shapes mirror IndustryContextNativeService; backend behaviour is covered by PHPUnit. SYNTHETIC data.
 *
 * Group "balo": sites 5 and 7; site 7 is the primary domain (seo_is_main) although it is listed second, so the
 * UI ordering (primary first) is actually exercised.
 *
 * slowContextReads {n: ms} delays the n-th direction-context reply (1-based). The reply carries the state read at
 * request time, like production where composing Official Site Context takes ~1 min: a read issued before the
 * drafts were saved can then arrive after Generate finished.
 */
function createIndustryFake({ stringIds = false, slowContextReads = {} } = {}) {
  const KEY = 'balo';
  const SITES = [
    { site_id: 5, domain: 'site5.test', is_primary_domain: false },
    { site_id: 7, domain: 'site7.test', is_primary_domain: true },
  ];
  const id = (n) => (stringIds ? String(n) : n); // MySQL-style string ids when requested
  const state = { drafts: {}, confirmed: {}, confirmedAt: {}, calls: [] };
  const node = (nid, name) => ({ id: nid, name, scope: `${name} (fake)`, topics: [{ id: `${nid}.t1`, name: `${name} topic`, ideas: [{ id: `${nid}.t1.i1`, title: `${name} idea` }] }] });
  const catalog = { available: true, semantic_ready: true, confirmed: true, status: 'active', synthesis_mode_active: 'semantic',
    active: { revision: 1, nodes: [node('n1', 'Chuyên môn ngành'), node('n2', 'Quà tặng')] }, draft: null, can_activate: false };
  const branch = (n) => ({ active_id: n, active: { id: n, revision: 1, status: 'active', context: {} }, revisions: [{ id: n, revision: 1, status: 'active' }] });
  const step0 = { step0_ready: true, knowledge_complete: true, catalog_ready: true, site_confirmed: true, industry_context_key: KEY,
    completeness: { complete: true, core: true, discovery: true, breakout: true, match: true }, skill_catalog: catalog };
  const siteRows = () => SITES.map((s) => ({ site_id: id(s.site_id), domain: s.domain, is_primary_domain: s.is_primary_domain,
    industry_context_key: KEY, step0 }));

  const ok = (body) => ({ status: 200, body });
  const err = (status, code, message) => ({ status, body: { error: { code, message } } });

  function saveDrafts(items) {
    const want = SITES.map((s) => s.site_id).sort();
    const got = [...new Set((items || []).map((x) => Number(x.site_id)))].sort();
    if (JSON.stringify(want) !== JSON.stringify(got)) return err(422, 'group_direction_coverage_required', 'GROUP_DIRECTION_COVERAGE_REQUIRED: Cần đúng một câu cho toàn bộ website trong nhóm.');
    const saved = [];
    for (const x of items) {
      const sentence = String(x.direction || '').trim().slice(0, 1000);
      if (!sentence) return err(422, 'group_direction_invalid', 'GROUP_DIRECTION_INVALID: Mỗi website trong nhóm cần đúng một câu định hướng.');
      state.drafts[Number(x.site_id)] = sentence;
      saved.push({ site_id: Number(x.site_id), direction: sentence });
    }
    return { saved };
  }

  function handle(action, method, input) {
    state.calls.push(`${method} ${action}`);
    switch (action) {
      case 'overview':
        return ok({ industries: [{ key: KEY, name: 'Balo túi xách', sites: siteRows() }],
          primary_domain: { sites: siteRows() }, step0_ready_sites: siteRows(), bound_unconfirmed_sites: [], bound_missing_core_sites: [], unbound_sites: [] });
      case 'group-proposal':
        return ok({ latest: { proposal_id: 1, status: 'confirmed', proposal: { groups: [{ name: 'Balo túi xách', site_ids: SITES.map((s) => s.site_id) }] } } });
      case 'workspace':
        if (input.key !== KEY) return err(404, 'industry_not_found', 'Industry Context not found.');
        return ok({ key: KEY, name: 'Balo túi xách', membership_site_ids: SITES.map((s) => id(s.site_id)),
          branches: { core: branch(1), discovery: branch(2), breakout: branch(3), match: branch(4) },
          completeness: step0.completeness, skill_catalog: catalog });
      case 'skill-catalog':
        return ok(catalog);
      case 'site-status':
        return ok(step0);
      case 'site-summaries':
        return ok({ items: siteRows(), primary_domain: { sites: siteRows() } });
      case 'direction-context': {
        if (input.key !== KEY) return err(404, 'industry_not_found', 'Industry Context not found.');
        state.contextReads = (state.contextReads || 0) + 1;
        const delay = Number(slowContextReads[state.contextReads]) || 0;
        return { delay, ...ok({ industry_key: KEY, industry_context: { core: {} }, skill_catalog: catalog.active, primary_domain: { sites: siteRows() },
          sites: SITES.map((s) => ({ site_id: id(s.site_id), domain: s.domain, is_primary_domain: s.is_primary_domain,
            official_site_context: { identity: { domain: s.domain } },
            direction_draft: state.drafts[s.site_id] ?? null, direction: state.confirmed[s.site_id] ?? null,
            direction_confirmed_at: state.confirmedAt[s.site_id] ?? null })) }) };
      }
      case 'direction-draft-save': {
        const r = saveDrafts(input.items);
        return r.saved ? ok({ industry_key: KEY, drafts: r.saved, actor_id: 1 }) : r;
      }
      case 'direction-confirm': {
        const r = saveDrafts(input.items);
        if (!r.saved) return r;
        for (const x of r.saved) { state.confirmed[x.site_id] = x.direction; state.confirmedAt[x.site_id] = new Date().toISOString(); }
        return ok({ industry_key: KEY, confirmed: r.saved });
      }
      default:
        return err(404, 'unknown_action', 'Unknown industry action (fake).');
    }
  }

  return { handle, state, KEY, SITES };
}

module.exports = { createIndustryFake };
