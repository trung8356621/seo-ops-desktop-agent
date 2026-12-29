'use strict';

/**
 * Master Strategy presentation helpers (Direction UX / Strategic Skill Map / Export).
 * Pure functions — no Provider, no lifecycle mutation.
 */

function strategicNodeIdsFromDirections(directions) {
  const out = [];
  const seen = new Set();
  for (const d of directions || []) {
    if (!d || d.selected === false) continue;
    for (const raw of d.skill_node_ids || []) {
      const id = String(raw || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Build radar axes for Industry + Strategic layers.
 * Coverage values only when Actual Skill Map data exists (after Step 2) — never invent 0%.
 */
function buildStrategicRadarAxes({
  catalogNodes = [],
  strategicIds = [],
  coverageNodes = null,
  maxNodes = 24,
} = {}) {
  const strategic = new Set((strategicIds || []).map(String));
  const covById = new Map();
  for (const n of coverageNodes || []) {
    if (!n || n.node_id == null) continue;
    if (n.applicable === false) continue;
    if (n.status === 'unavailable') continue;
    if (n.coverage == null || !Number.isFinite(Number(n.coverage))) continue;
    covById.set(String(n.node_id), Number(n.coverage));
  }
  const nodes = (Array.isArray(catalogNodes) ? catalogNodes : []).filter((n) => n && n.id).slice(0, maxNodes);
  return nodes.map((n) => {
    const id = String(n.id);
    const inStrategy = strategic.has(id);
    const coverage = covById.has(id) ? covById.get(id) : null;
    return {
      id,
      label: n.name || id,
      fullName: n.name || id,
      value: coverage,
      inStrategy,
      dimmed: !inStrategy,
      layer: inStrategy ? 'strategic' : 'industry',
      note: coverage != null
        ? (inStrategy ? 'Actual Coverage · trong chiến lược' : 'Actual Coverage · ngoài chiến lược')
        : (inStrategy
          ? 'Strategic Skill Map — trong phạm vi phát triển · Actual chưa khảo sát'
          : 'Industry Skill Map — ngoài phạm vi chiến lược đang chọn · không phải Coverage 0%'),
    };
  });
}

function fullJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Authorized export payload — no tokens/credentials.
 */
function buildMasterStrategyExport({
  siteId = null,
  siteLabel = null,
  siteContext = null,
  status = null,
  draft = null,
  active = null,
  directions = null,
  catalog = null,
  strategicScopeIds = null,
} = {}) {
  const dirs = Array.isArray(directions)
    ? directions
    : (draft && draft.directions) || (active && active.body && active.body.directions) || [];
  const scope = Array.isArray(strategicScopeIds)
    ? strategicScopeIds
    : strategicNodeIdsFromDirections(dirs);
  const catalogActive = catalog && catalog.active ? catalog.active : catalog;
  const industryInit = status && status.industry_init ? status.industry_init : null;
  const strategyInit = status && status.strategy_init ? status.strategy_init : null;
  const identity = {
    site_id: siteId,
    site_label: siteLabel || null,
    company: siteContext && siteContext.company ? siteContext.company : null,
    website_type: siteContext && siteContext.website_type ? siteContext.website_type : null,
    website_type_label: siteContext && siteContext.website_type_label ? siteContext.website_type_label : null,
    industry: siteContext && siteContext.industry ? siteContext.industry : null,
    short_description: siteContext && siteContext.short_description ? siteContext.short_description : null,
  };
  return {
    schema: 'native-manager.master-strategy.export.v1',
    exported_at: new Date().toISOString(),
    identity,
    strategy: {
      lifecycle: status && status.lifecycle ? status.lifecycle : null,
      strategy_init_state: strategyInit && strategyInit.state ? strategyInit.state : null,
      confirmed_version: strategyInit && strategyInit.confirmed_version != null ? strategyInit.confirmed_version : null,
      active_version: active && active.version != null ? active.version : null,
      draft_version: draft && draft.version != null ? draft.version : null,
      status: active ? 'active' : (draft || dirs.length ? 'draft' : 'empty'),
      provenance: (draft && draft.provenance) || (active && active.provenance) || null,
    },
    industry_catalog_provenance: {
      industry_init: industryInit ? {
        ready: industryInit.ready,
        step0_ready: industryInit.step0_ready,
        catalog_ready: industryInit.catalog_ready,
        site_confirmed: industryInit.site_confirmed,
        knowledge_complete: industryInit.knowledge_complete,
      } : null,
      skill_catalog: catalogActive ? {
        catalog_revision: catalogActive.catalog_revision ?? null,
        synthesis_mode: catalogActive.synthesis_mode || null,
        node_count: Array.isArray(catalogActive.nodes) ? catalogActive.nodes.length : 0,
        confirmed: !!(catalog && (catalog.confirmed || catalogActive.status === 'active')),
      } : null,
    },
    directions: (dirs || []).map((d) => ({
      name: d.name || '',
      goal: d.goal || '',
      objective: d.objective || '',
      audience: d.audience || '',
      content_scope: d.content_scope || '',
      reason: d.reason || '',
      selected: d.selected !== false,
      content_ideas: Array.isArray(d.content_ideas) ? d.content_ideas.slice(0, 5) : [],
      skill_node_ids: Array.isArray(d.skill_node_ids) ? d.skill_node_ids : [],
      skill_node_reasons: Array.isArray(d.skill_node_reasons) ? d.skill_node_reasons : [],
      id: d.id || null,
      status: d.status || null,
      origin: d.origin || null,
    })),
    skill_node_reasons: (draft && draft.skill_node_reasons)
      || (active && active.body && active.body.skill_node_reasons)
      || [],
    strategic_scope: {
      skill_node_ids: scope,
      count: scope.length,
      industry_node_count: catalogActive && Array.isArray(catalogActive.nodes) ? catalogActive.nodes.length : null,
      note: 'Deduped union of skill_node_ids from selected Directions. Not Coverage / SEO score.',
    },
  };
}

function masterStrategyToMarkdown(payload) {
  const p = payload || {};
  const id = p.identity || {};
  const st = p.strategy || {};
  const scope = p.strategic_scope || {};
  const lines = [
    '# Master Strategy Export',
    '',
    `- Website: ${id.site_label || id.company || `site:${id.site_id || '—'}`}`,
    `- Site id: ${id.site_id ?? '—'}`,
    `- Type: ${id.website_type_label || id.website_type || '—'}`,
    `- Industry: ${id.industry || '—'}`,
    `- Strategy status: ${st.status || '—'}`,
    `- Lifecycle: ${st.lifecycle || '—'}`,
    `- Confirmed version: ${st.confirmed_version ?? '—'}`,
    `- Active version: ${st.active_version ?? '—'}`,
    `- Draft version: ${st.draft_version ?? '—'}`,
    `- Exported at: ${p.exported_at || '—'}`,
    '',
    '## Strategic Skill Map scope',
    `- Strategic nodes: ${scope.count ?? (scope.skill_node_ids || []).length} / ${scope.industry_node_count ?? '—'} industry territories`,
    `- Node ids: ${(scope.skill_node_ids || []).join(', ') || '—'}`,
    `- Note: ${scope.note || '—'}`,
    '',
    '## Directions',
  ];
  (p.directions || []).forEach((d, i) => {
    lines.push(`### ${i + 1}. ${d.name || '(unnamed)'}${d.selected === false ? ' (không chọn)' : ''}`);
    lines.push(`- Mục tiêu SEO: ${d.objective || '—'}`);
    lines.push(`- Đối tượng mục tiêu: ${d.audience || '—'}`);
    lines.push(`- Mục tiêu phát triển: ${d.goal || '—'}`);
    lines.push(`- Phạm vi nội dung: ${d.content_scope || '—'}`);
    lines.push(`- Lý do đề xuất: ${d.reason || '—'}`);
    lines.push(`- Skill Nodes: ${(d.skill_node_ids || []).join(', ') || '—'}`);
    lines.push(`- Content Ideas mẫu (${(d.content_ideas || []).slice(0, 5).filter((x) => x && String(x).trim()).length}/5):`);
    (d.content_ideas || []).slice(0, 5).forEach((idea, k) => {
      lines.push(`  ${k + 1}. ${idea || '—'}`);
    });
    lines.push('');
  });
  const reasons = p.skill_node_reasons || [];
  if (reasons.length) {
    lines.push('## Skill Node reasons (scope)');
    reasons.forEach((r) => {
      lines.push(`- ${r.node_id}: ${r.reason || ''}`);
    });
    lines.push('');
  }
  lines.push('## Full JSON');
  lines.push('```json');
  lines.push(JSON.stringify(p, null, 2));
  lines.push('```');
  return lines.join('\n');
}

module.exports = {
  strategicNodeIdsFromDirections,
  buildStrategicRadarAxes,
  buildMasterStrategyExport,
  masterStrategyToMarkdown,
  fullJson,
};
