'use strict';

/**
 * §12 Group Directions prompt input. The backend direction-context carries the full Core/Discovery/Breakout/Match
 * research, the whole Skill Catalog and every site's full Official Site Context (link lists, SEO targets, product
 * cats…) — far beyond what one sentence per website needs and above the Agent task limit. This keeps only an industry
 * summary, Skill Nodes with their Catalog Topic names, the primary domain and a short positioning per website.
 */
const MAX_PAYLOAD_CHARS = 60000;

const str = (v, max) => {
  if (v == null) return null;
  const s = String(typeof v === 'object' ? (v.name || v.label || v.title || v.term || '') : v).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const names = (list, n, max = 80) => (Array.isArray(list) ? list : [])
  .map((x) => str(x && typeof x === 'object' ? (x.name || x.label || x.title || x.term || x.topic || x.id) : x, max))
  .filter(Boolean).slice(0, n);
const listOf = (bucket) => (Array.isArray(bucket) ? bucket : (bucket && Array.isArray(bucket.items) ? bucket.items : []));

function compactCore(core) {
  const c = core && typeof core === 'object' ? core : {};
  const identity = c.identity && typeof c.identity === 'object' ? c.identity : {};
  const pick = (o, keys, max) => Object.fromEntries(keys.map((k) => [k, str(o && o[k], max)]).filter(([, v]) => v));
  return {
    identity: pick(identity, ['name', 'industry_name', 'summary', 'description', 'market', 'language'], 300),
    business: c.business && typeof c.business === 'object' ? pick(c.business, Object.keys(c.business).slice(0, 8), 240) : str(c.business, 400),
    audiences: names(c.audiences, 10),
    product_families: names(c.offerings && c.offerings.product_families, 15),
    customer_needs: names(c.customer_needs && c.customer_needs.jobs_to_be_done, 8),
    content_territories: names(c.content_universe && c.content_universe.content_territories, 15),
  };
}

function compactSite(s) {
  const o = s.official_site_context && typeof s.official_site_context === 'object' ? s.official_site_context : {};
  const id = o.identity && typeof o.identity === 'object' ? o.identity : {};
  const wc = o.writing_context && typeof o.writing_context === 'object' ? o.writing_context : {};
  const out = {
    site_id: s.site_id,
    domain: s.domain || id.domain || null,
    is_primary_domain: s.is_primary_domain === true,
    brand: str(id.brand || o.company, 120),
    site_title: str(id.site_title, 160),
    website_type: str(o.website_type_label || id.website_type_label || o.website_type, 60),
    discovery_strategy: str(o.discovery_strategy, 80),
    primary_language: str(o.primary_language, 20),
    positioning: str(o.short_description || id.short_description || wc.business_summary, 500),
    main_topics: names(listOf(o.topics), 12),
    product_categories: names(listOf(o.verified_product_cats), 12),
    current_direction: str(s.direction || s.direction_draft, 300),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v != null && !(Array.isArray(v) && v.length === 0)));
}

function compactSkillNodes(catalog, topicsPerNode) {
  const nodes = catalog && Array.isArray(catalog.nodes) ? catalog.nodes : [];
  return nodes.map((n) => ({
    id: n.id,
    name: str(n.name, 120),
    scope: str(n.description || n.scope, 200),
    topics: names(n.topics, topicsPerNode),
  }));
}

/** @returns {{ payload: object, chars: number }} */
function compactDirectionContext(ctx) {
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  const ind = c.industry_context && typeof c.industry_context === 'object' ? c.industry_context : {};
  const sites = (Array.isArray(c.sites) ? c.sites : []).map(compactSite);
  const primary = sites.find((s) => s.is_primary_domain) || null;
  const build = (topicsPerNode) => ({
    industry: { key: c.industry_key || ind.industry_context_key || null, name: str(ind.name, 160), core: compactCore(ind.core) },
    skill_nodes: compactSkillNodes(c.skill_catalog, topicsPerNode),
    primary_domain: primary ? primary.domain : null,
    sites,
  });
  let payload = build(10);
  let chars = JSON.stringify(payload).length;
  for (const n of [5, 2, 0]) {
    if (chars <= MAX_PAYLOAD_CHARS) break;
    payload = build(n);
    chars = JSON.stringify(payload).length;
  }
  return { payload, chars };
}

module.exports = { compactDirectionContext, MAX_PAYLOAD_CHARS };
