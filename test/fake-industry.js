'use strict';

/**
 * In-memory fake of the SEO-OPS /manager/workflows/industry/* contract, only the reads the Industry Setup Wizard
 * needs to open on a finished group plus the §12 Group Directions endpoints (direction-context / -draft-save /
 * -confirm). Shapes mirror IndustryContextNativeService; backend behaviour is covered by PHPUnit. SYNTHETIC data.
 *
 * Group "balo": sites 5 and 7; site 7 is the primary domain (seo_is_main) although it is listed second, so the
 * UI ordering (primary first) is actually exercised.
 *
 * slowReads {'action:n': ms} delays the n-th reply of that action (1-based), e.g. {'summary:2': 9000}. The reply carries the state read at
 * request time, like production where composing Official Site Context takes ~1 min: a read issued before the
 * drafts were saved can then arrive after Generate finished.
 *
 * direction-context is deliberately heavy like production (full research branches + full Official Site Context with
 * link lists): its raw JSON exceeds the 400k-char Agent task limit, so Generate only works with the compact input.
 * summary mirrors industry.summary (counts/statuses/directions only); noSummary simulates an older backend.
 */
function createIndustryFake({ stringIds = false, slowReads = {}, noSummary = false, layout = null } = {}) {
  const KEY = 'balo';
  const SITES = [
    { site_id: 5, domain: 'site5.test', is_primary_domain: false },
    { site_id: 7, domain: 'site7.test', is_primary_domain: true },
  ];
  const id = (n) => (stringIds ? String(n) : n); // MySQL-style string ids when requested
  // layout (also switchable at run time through state.layout) for the Prepare Owner workspace:
  //   null → one cluster (5, 7) · 'unassigned' → site 7 has no cluster · 'split' → site 7 forms a second cluster.
  const state = { drafts: {}, confirmed: {}, criteriaDrafts: {}, criteriaConfirmed: {}, confirmedAt: {}, calls: [], reads: {}, layout };
  const KEY2 = 'qua-tang';
  const node = (nid, name) => ({ id: nid, name, scope: `${name} (fake)`, topics: [{ id: `${nid}.t1`, name: `${name} topic`, ideas: [{ id: `${nid}.t1.i1`, title: `${name} idea` }] }] });
  const catalog = { available: true, semantic_ready: true, confirmed: true, status: 'active', synthesis_mode_active: 'semantic',
    active: { revision: 1, nodes: [node('n1', 'Chuyên môn ngành'), node('n2', 'Quà tặng')] }, draft: null, can_activate: false };
  const long = (i) => `Nội dung nghiên cứu chi tiết ${i} `.repeat(30);
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const research = { items: many(40, (i) => ({ id: `r${i}`, topic: `Chủ đề ${i}`, query_examples: many(8, long) })) };
  const heavySiteContext = (s) => ({ company: `Công ty ${s.site_id}`, short_description: `${s.domain} chuyên balo túi xách.`, website_type_label: 'Catalog',
    identity: { domain: s.domain, brand: `Brand ${s.site_id}` }, topics: { items: many(40, (t) => ({ name: `Topic ${s.domain} ${t}` })) },
    domain_link_list: { items: many(2500, (t) => ({ url: `https://${s.domain}/p/${t}`, anchor: long(t) })) } });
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
      let criteria = null;
      if (x.criteria !== undefined && x.criteria !== null) {
        if (!Array.isArray(x.criteria) || x.criteria.length !== 5) return err(422, 'website_strategy_criteria_invalid', 'Cần đủ 5 tiêu chí.');
        const sum = x.criteria.reduce((a, c) => a + Number(c.weight || 0), 0);
        if (sum !== 100) return err(422, 'website_strategy_weight_sum_invalid', 'Tổng tỷ trọng phải bằng 100%.');
        criteria = x.criteria.map((c) => ({ id: String(c.id), direction: String(c.direction || '').trim(), weight: Number(c.weight) }));
        state.criteriaDrafts[Number(x.site_id)] = criteria;
      }
      state.drafts[Number(x.site_id)] = sentence;
      saved.push({ site_id: Number(x.site_id), direction: sentence, criteria });
    }
    return { saved };
  }

  function handle(action, method, input) {
    const out = handleNow(action, method, input);
    state.reads[action] = (state.reads[action] || 0) + 1;
    const delay = Number(slowReads[`${action}:${state.reads[action]}`]) || 0;
    return delay ? { ...out, delay } : out;
  }

  function handleNow(action, method, input) {
    state.calls.push(`${method} ${action}`);
    switch (action) {
      case 'overview':
        if (state.layout) {
          const main = siteRows().filter((r) => Number(r.site_id) !== 7);
          const seven = { site_id: id(7), domain: 'site7.test', is_primary_domain: true };
          return ok({ industries: [{ key: KEY, name: 'Balo túi xách', sites: main }, ...(state.layout === 'split' ? [{ key: KEY2, name: 'Quà tặng doanh nghiệp', sites: [{ ...seven, industry_context_key: KEY2 }] }] : [])],
            primary_domain: { sites: main }, step0_ready_sites: main, bound_unconfirmed_sites: [], bound_missing_core_sites: [], unbound_sites: state.layout === 'unassigned' ? [seven] : [] });
        }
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
      case 'summary': {
        if (noSummary) return err(404, 'unknown_action', 'Unknown workflow action.');
        if (state.layout === 'split' && input.key === KEY2) {
          return ok({ available: true, key: KEY2, name: 'Quà tặng doanh nghiệp', industries: [{ key: KEY2, name: 'Quà tặng doanh nghiệp' }], completeness: { complete: false, core: true, discovery: false, breakout: false, match: false },
            branches: { core: { active_id: 11, updated_at: '2026-12-12T08:00:00Z', expiry_status: 'fresh', stale: false, stats: {} } },
            skill_catalog: { status: 'none', semantic_ready: false, node_count: 0, topic_count: 0, idea_count: 0, nodes: [] },
            sites: [{ site_id: id(7), domain: 'site7.test', is_primary_domain: true, step0_ready: false, direction_draft: null, direction: null, criteria: null, criteria_draft: null }] });
        }
        if (input.key && input.key !== KEY) return err(404, 'industry_not_found', 'Industry Context not found.');
        const nodes = catalog.active.nodes.map((n) => ({ id: n.id, name: n.name, topic_count: n.topics.length, idea_count: n.topics.reduce((a, t) => a + t.ideas.length, 0) }));
        const sites = SITES.map((s) => ({ site_id: id(s.site_id), domain: s.domain, is_primary_domain: s.is_primary_domain, step0_ready: true,
          direction_draft: state.drafts[s.site_id] ?? null, direction: state.confirmed[s.site_id] ?? null, direction_confirmed_at: state.confirmedAt[s.site_id] ?? null,
          criteria_draft: state.criteriaDrafts[s.site_id] ?? null, criteria: state.criteriaConfirmed[s.site_id] ?? null }))
          .sort((a, b) => Number(b.is_primary_domain) - Number(a.is_primary_domain));
        const b = (n, stats) => ({ active_id: n, updated_at: '2026-12-10T08:00:00Z', expiry_status: 'fresh', stale: false, stats });
        return ok({ available: true, key: KEY, name: 'Balo túi xách', industries: [{ key: KEY, name: 'Balo túi xách' }], completeness: step0.completeness,
          branches: { core: b(1, { audiences: 6, product_families: 9, customer_needs: 14, content_territories: 7, authority_topics: 5 }),
            discovery: b(2, { items: 44 }), breakout: b(3, { items: 31 }), match: b(4, { aliases: 27, ambiguities: 21, taxonomy: 4 }) },
          skill_catalog: { status: 'semantic_active', semantic_ready: true, has_draft: false, catalog_revision: 1, activated_at: '2026-12-11T08:00:00Z',
            node_count: nodes.length, topic_count: nodes.reduce((a, n) => a + n.topic_count, 0), idea_count: nodes.reduce((a, n) => a + n.idea_count, 0), nodes },
          sites });
      }
      case 'direction-context': {
        if (input.key !== KEY) return err(404, 'industry_not_found', 'Industry Context not found.');
        const body = { industry_key: KEY, industry_context: { name: 'Balo túi xách', core: { identity: { name: 'Balo túi xách' }, audiences: many(10, (i) => ({ name: `Khách ${i}`, detail: long(i) })) }, discovery: research, breakout: research, match: { aliases: many(200, long) } },
          skill_catalog: catalog.active, primary_domain: { sites: siteRows() },
          sites: SITES.map((s) => ({ site_id: id(s.site_id), domain: s.domain, is_primary_domain: s.is_primary_domain,
            official_site_context: heavySiteContext(s),
            direction_draft: state.drafts[s.site_id] ?? null, direction: state.confirmed[s.site_id] ?? null,
            direction_confirmed_at: state.confirmedAt[s.site_id] ?? null,
            criteria_draft: state.criteriaDrafts[s.site_id] ?? null, criteria: state.criteriaConfirmed[s.site_id] ?? null })) };
        state.lastContextChars = JSON.stringify(body).length;
        return ok(body);
      }
      case 'direction-draft-save': {
        const r = saveDrafts(input.items);
        return r.saved ? ok({ industry_key: KEY, drafts: r.saved, actor_id: 1 }) : r;
      }
      case 'direction-confirm': {
        const r = saveDrafts(input.items);
        if (!r.saved) return r;
        for (const x of r.saved) {
          state.confirmed[x.site_id] = x.direction;
          if (x.criteria) state.criteriaConfirmed[x.site_id] = x.criteria;
          state.confirmedAt[x.site_id] = new Date().toISOString();
        }
        return ok({ industry_key: KEY, confirmed: r.saved });
      }
      default:
        return err(404, 'unknown_action', 'Unknown industry action (fake).');
    }
  }

  return { handle, state, KEY, SITES };
}

module.exports = { createIndustryFake };
