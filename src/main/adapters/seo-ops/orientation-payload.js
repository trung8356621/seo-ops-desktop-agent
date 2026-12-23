'use strict';

/**
 * Orientation Context sized for the native transport.
 *
 * agy keeps 192160 bytes of a turn's input (prompt and attachments together) and cuts the rest mid-JSON. The agent then tries to read the file by
 * byte offset, which the read-only policy rejects, and answers with nothing. The context therefore has to fit.
 *
 * Copies of data the payload already carries elsewhere always go. Detail goes only while the payload is still too
 * large, least useful for choosing strategic topics first, and `omitted_for_size` tells the agent what is missing.
 * Website directions, Market Research findings, products, audiences and Skill nodes are never cut.
 */
const ORIENTATION_PAYLOAD_LIMIT = 178000; // leaves about 14 KB for the prompt and transport notes

const bytes = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8');
const without = (row, keys) => (row && typeof row === 'object' && !Array.isArray(row)
  ? Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k))) : row);
const eachItem = (bucket, keys) => {
  if (Array.isArray(bucket)) return bucket.map((x) => without(x, keys));
  if (bucket && Array.isArray(bucket.items)) return { ...bucket, items: bucket.items.map((x) => without(x, keys)) };
  return bucket;
};
const onIndustry = (fn) => (p) => (p.industry_context ? { ...p, industry_context: fn(p.industry_context) } : p);
const onCore = (fn) => onIndustry((i) => (i.core && typeof i.core === 'object' ? { ...i, core: fn(i.core) } : i));

const STEPS = [
  ['industry_context.match: taxonomy, aliases', onIndustry((i) => ({ ...i, match: without(i.match, ['taxonomy', 'aliases']) }))],
  ['industry_context.discovery: query_examples', onIndustry((i) => ({ ...i, discovery: eachItem(i.discovery, ['query_examples']) }))],
  ['industry_context.breakout: keywords', onIndustry((i) => ({ ...i, breakout: eachItem(i.breakout, ['keywords']) }))],
  ['market_research: source list (findings are kept)', (p) => ({ ...p, market_research: without(p.market_research, ['sources']) })],
  ['industry_context.core.audiences: decision_roles, purchase_triggers, content_interests',
    onCore((c) => ({ ...c, audiences: eachItem(c.audiences, ['decision_roles', 'purchase_triggers', 'content_interests']) }))],
  ['industry_context.core: seasonality, search_behavior, trend_sensitivity, industry_taxonomy',
    onCore((c) => without(c, ['seasonality', 'search_behavior', 'trend_sensitivity', 'industry_taxonomy']))],
  ['site_context: domain_link_list', (p) => ({ ...p, site_context: without(p.site_context, ['domain_link_list']) })],
  ['industry_context.discovery, breakout: keywords, attention detail', onIndustry((i) => ({
    ...i,
    discovery: eachItem(i.discovery, ['keywords', 'bridge']),
    breakout: eachItem(i.breakout, ['possible_bridges']),
  }))],
  ['industry_context.core: demand_drivers, customer_needs', onCore((c) => without(c, ['demand_drivers', 'customer_needs']))],
  ['industry_context.core: content_universe', onCore((c) => without(c, ['content_universe']))],
];

/** @returns {{ payload: object, bytes: number, omitted: string[], fits: boolean }} */
function fitOrientationPayload(payload, limit = ORIENTATION_PAYLOAD_LIMIT) {
  // Top-level fields already hold these; step0 repeats the whole Skill Catalog.
  let out = onIndustry((i) => without(i, [
    'step0', 'skill_catalog', 'confirmed_group_direction', 'confirmed_website_strategy', 'cluster_website_directions',
  ]))(payload);
  const omitted = [];
  for (const [label, step] of STEPS) {
    if (bytes(out) <= limit) break;
    const next = step(out);
    if (bytes(next) === bytes(out)) continue;
    out = next;
    omitted.push(label);
  }
  if (omitted.length) out = { ...out, omitted_for_size: omitted };
  const size = bytes(out);
  return { payload: out, bytes: size, omitted, fits: size <= limit + 1000 };
}

module.exports = { fitOrientationPayload, ORIENTATION_PAYLOAD_LIMIT };
