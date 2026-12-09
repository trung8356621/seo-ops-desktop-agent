/** Counts derived from Industry Context JSON — never hardcode display totals. */

export function arrLen(v) {
  return Array.isArray(v) ? v.length : 0;
}

export function coreGroupCount(key, ctx) {
  if (!ctx) return 0;
  const v = ctx[key];
  switch (key) {
    case 'identity':
      return v && (v.context_name || v.context_slug) ? 1 : 0;
    case 'industry_taxonomy':
      return arrLen(v?.hierarchy) + arrLen(v?.industry_keywords);
    case 'business':
      return arrLen(v?.business_models) + arrLen(v?.sales_models) + arrLen(v?.primary_revenue_sources);
    case 'audiences':
      return arrLen(v);
    case 'offerings':
      return arrLen(v?.product_families) + arrLen(v?.adjacent_products) + arrLen(v?.substitutes);
    case 'customer_needs':
      return arrLen(v?.jobs_to_be_done) + arrLen(v?.pain_points) + arrLen(v?.questions) + arrLen(v?.decision_factors);
    case 'demand_drivers':
      return arrLen(v);
    case 'purchase_behavior':
      return v ? Object.values(v).filter((x) => x != null && x !== '').length : 0;
    case 'seasonality':
      return arrLen(v?.events) + arrLen(v?.peak_quarters)
        + arrLen(v?.annual_pattern?.peak_months) + arrLen(v?.annual_pattern?.strong_months)
        + arrLen(v?.annual_pattern?.normal_months) + arrLen(v?.annual_pattern?.low_months);
    case 'market_context':
      return arrLen(v?.geographies) + arrLen(v?.climate_factors) + arrLen(v?.cultural_factors);
    case 'trend_sensitivity':
      return (v?.level ? 1 : 0) + arrLen(v?.trend_sources);
    case 'content_universe':
      return ['core_topics', 'adjacent_topics', 'lifestyle_topics', 'educational_topics', 'commercial_topics', 'business_topics']
        .reduce((n, k) => n + arrLen(v?.[k]), 0);
    case 'search_behavior':
      return arrLen(v?.common_intents) + arrLen(v?.query_patterns)
        + arrLen(v?.modifier_groups?.audience) + arrLen(v?.modifier_groups?.use_case)
        + arrLen(v?.modifier_groups?.attributes) + arrLen(v?.modifier_groups?.price);
    case 'content_boundaries':
      return arrLen(v?.excluded_topics) + (v?.relevance_rule ? 1 : 0)
        + (v?.allowed_distance ? Object.keys(v.allowed_distance).length : 0);
    default:
      return 0;
  }
}

export function coreZoneCounts(ctx, zoneGroups) {
  const out = {};
  for (const [zoneId, groups] of Object.entries(zoneGroups)) {
    out[zoneId] = groups.reduce((n, g) => n + coreGroupCount(g, ctx), 0);
  }
  return out;
}

export function discoveryBreakoutCount(ctx) {
  return arrLen(ctx?.items);
}

export function matchCount(ctx, matchResearch) {
  if (ctx && typeof ctx === 'object') {
    const tax = ctx.taxonomy || {};
    const rules = ctx.topic_rules || {};
    let n = arrLen(ctx.aliases) + arrLen(ctx.ambiguities);
    for (const k of Object.keys(tax)) n += arrLen(tax[k]);
    for (const k of Object.keys(rules)) n += arrLen(rules[k]);
    if (n > 0) return n;
  }
  const groups = matchResearch?.groups || {};
  const secondary = matchResearch?.secondary || {};
  let n = 0;
  for (const rows of Object.values(groups)) n += arrLen(rows);
  for (const rows of Object.values(secondary)) n += arrLen(rows);
  return n;
}

export function branchRevisionSummary(branch) {
  const revs = (branch && branch.revisions) || [];
  const active = revs.find((r) => r.is_active) || null;
  const draft = revs.find((r) => !r.is_active) || null;
  return {
    status: branch?.status || 'not_generated',
    revisionCount: revs.length,
    activeId: active?.id || branch?.active_id || null,
    draftId: draft?.id || null,
    hasActive: !!(active || branch?.active_id),
    hasDraft: !!draft,
    stale: !!(draft?.stale || revs.some((r) => r.stale)),
  };
}
