'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fitOrientationPayload, ORIENTATION_PAYLOAD_LIMIT } = require('../src/main/adapters/seo-ops/orientation-payload');

const size = (v) => Buffer.byteLength(JSON.stringify(v), 'utf8');
const rows = (n, len, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `Mục ${i}`, topic: `Chủ đề ${i}`, ...Object.fromEntries(Object.entries(extra).map(([k]) => [k, ['ê'.repeat(len)]])) }));
const payload = (scale) => ({
  website: 'site:4',
  site_context: { products_services: 'Túi vải không dệt', domain_link_list: rows(5, 20, { url: 1 }) },
  market_research: { snapshot_ref: 'mr1', sections: { opportunities: { findings: [{ id: 'f1', claim: 'Nhu cầu' }] } }, sources: rows(10, 20 * scale, { url: 1 }) },
  industry_context: {
    core: { offerings: { product_families: [{ id: 'p1', name: 'Túi' }] }, audiences: rows(20, 20 * scale, { needs: 1, decision_roles: 1, content_interests: 1 }), seasonality: rows(5, 20 * scale, { x: 1 }) },
    discovery: { items: rows(30, 20 * scale, { query_examples: 1, keywords: 1 }) },
    breakout: { items: rows(30, 20 * scale, { keywords: 1 }) },
    match: { taxonomy: { products: rows(50, 20 * scale, { aliases: 1 }) }, aliases: [], ambiguities: [{ term: 'túi' }] },
    step0: { skill_catalog: { active: 'x'.repeat(100000) } },
    cluster_website_directions: [{ site_id: 1 }], confirmed_group_direction: 'G', confirmed_website_strategy: { d: 1 },
  },
  confirmed_group_direction: 'G', confirmed_website_strategy: { d: 1 }, cluster_website_directions: [{ site_id: 1 }],
  skill_catalog: { nodes: [{ id: 'n1' }] },
});

test('duplicates always go, detail stays while the payload is small enough', () => {
  const p = payload(1);
  const r = fitOrientationPayload(p);
  assert.deepEqual(r.omitted, []);
  assert.equal(r.fits, true);
  assert.equal('omitted_for_size' in r.payload, false);
  for (const k of ['step0', 'cluster_website_directions', 'confirmed_group_direction', 'confirmed_website_strategy']) assert.equal(k in r.payload.industry_context, false);
  assert.deepEqual(r.payload.cluster_website_directions, p.cluster_website_directions);
  assert.deepEqual(r.payload.industry_context.match, p.industry_context.match);
  assert.ok(p.industry_context.step0, 'the source object is not changed');
});

test('a large context is reduced below the transport limit without losing the essentials', () => {
  const p = payload(30);
  assert.ok(size(p) > 250000);
  const r = fitOrientationPayload(p);
  assert.ok(r.fits && size(r.payload) <= ORIENTATION_PAYLOAD_LIMIT + 1000);
  assert.ok(r.omitted.length > 0);
  assert.deepEqual(r.payload.omitted_for_size, r.omitted);
  assert.deepEqual(r.payload.confirmed_website_strategy, p.confirmed_website_strategy);
  assert.deepEqual(r.payload.cluster_website_directions, p.cluster_website_directions);
  assert.deepEqual(r.payload.market_research.sections, p.market_research.sections);
  assert.deepEqual(r.payload.skill_catalog, p.skill_catalog);
  assert.deepEqual(r.payload.industry_context.core.offerings, p.industry_context.core.offerings);
  assert.equal(r.payload.industry_context.core.audiences.length, 20);
  assert.deepEqual(r.payload.industry_context.match.ambiguities, p.industry_context.match.ambiguities);
});

test('website lists lose bookkeeping before any industry knowledge is cut', () => {
  const p = payload(1);
  const target = (i) => ({
    id: `product_cat:${i}`, kind: 'product_cat', name: `Balo ${i}`, url: `https://site.test/${'balo-'.repeat(30)}${i}`, normalized_url: 'x'.repeat(200),
    parent_term_id: 1, focus_keyword: { keyword_ref: null, phrase: `balo quà tặng ${i}` }, source_provenance: [{ source: 'verified_product_cat', term_id: i }],
  });
  p.site_context.seo_targets = { total: 400, items: Array.from({ length: 400 }, (_, i) => target(i)) };
  const r = fitOrientationPayload(p);
  assert.equal(r.fits, true);
  assert.equal(r.omitted.length, 1);
  assert.match(r.omitted[0], /site_context lists/);
  assert.equal(r.payload.site_context.seo_targets.items.length, 400);
  assert.deepEqual(r.payload.site_context.seo_targets.items[3], { id: 'product_cat:3', name: 'Balo 3', keyword: 'balo quà tặng 3', kind: 'product_cat', parent_term_id: 1 });
  assert.deepEqual(r.payload.industry_context.match, p.industry_context.match);
});

test('a context that cannot fit is reported instead of being sent cut', () => {
  const p = payload(1);
  p.market_research.sections.big = 'x'.repeat(200000);
  assert.equal(fitOrientationPayload(p).fits, false);
});
