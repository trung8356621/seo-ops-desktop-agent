'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { compactDirectionContext, MAX_PAYLOAD_CHARS } = require('../src/main/adapters/seo-ops/industry-direction-payload');

const TASK_LIMIT = 400000; // session-service runTask "Agent task rỗng hoặc quá lớn"

function bigContext(siteCount = 6) {
  const long = (i) => `Mô tả rất dài ${i} `.repeat(40);
  const items = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const branch = { schema_version: '1', items: items(60, (i) => ({ id: `d${i}`, topic: `Chủ đề ${i}`, keywords: items(20, (k) => `kw ${i}-${k}`), query_examples: items(10, (q) => long(q)) })) };
  return {
    industry_key: 'bags',
    industry_context: {
      name: 'Sản xuất balo túi xách', industry_context_key: 'bags',
      core: { identity: { name: 'Balo B2B', summary: long(0) }, business: { model: 'OEM/ODM', market: 'Việt Nam' },
        audiences: items(20, (i) => ({ name: `Khách ${i}`, detail: long(i) })),
        offerings: { product_families: items(30, (i) => ({ name: `Dòng ${i}`, detail: long(i) })) },
        customer_needs: { jobs_to_be_done: items(30, (i) => long(i)) },
        content_universe: { content_territories: items(30, (i) => ({ name: `Lãnh địa ${i}`, detail: long(i) })) } },
      discovery: branch, breakout: branch, match: { aliases: items(300, (i) => ({ alias: long(i) })) },
    },
    skill_catalog: { nodes: items(9, (n) => ({ id: `n${n}`, name: `Node ${n}`, description: long(n), knowledge_refs: items(12, (r) => `ref.${r}`),
      topics: items(6, (t) => ({ id: `n${n}t${t}`, name: `Topic ${n}.${t}`, description: long(t), ideas: items(4, (x) => ({ title: long(x) })) })) })) },
    sites: items(siteCount, (i) => ({
      site_id: 10 + i, domain: `site${i}.test`, is_primary_domain: i === 2, direction_draft: null,
      official_site_context: {
        company: `Công ty ${i}`, short_description: long(i), website_type_label: 'Catalog', primary_language: 'vi',
        identity: { domain: `site${i}.test`, brand: `Brand ${i}`, site_title: `Site ${i}` },
        topics: { items: items(80, (t) => ({ name: `Topic site ${i}.${t}`, count: t })) },
        verified_product_cats: { items: items(60, (t) => ({ name: `Cat ${t}`, url: `https://site${i}.test/c/${t}` })) },
        domain_link_list: { items: items(3000, (t) => ({ url: `https://site${i}.test/p/${t}`, anchor: long(t) })) },
        seo_targets: { items: items(1500, (t) => ({ url: `https://site${i}.test/t/${t}`, term: long(t) })) },
      },
    })),
  };
}

describe('industry group directions payload', () => {
  it('raw direction-context exceeds the Agent task limit; compact input stays small and keeps what one sentence needs', () => {
    const ctx = bigContext();
    assert.ok(JSON.stringify(ctx).length > TASK_LIMIT, 'fixture reproduces the production failure');
    const { payload, chars } = compactDirectionContext(ctx);
    assert.ok(chars <= MAX_PAYLOAD_CHARS, `compact ${chars}`);
    assert.equal(payload.primary_domain, 'site2.test');
    assert.equal(payload.sites.length, 6);
    assert.deepEqual(payload.sites.map((s) => s.site_id), [10, 11, 12, 13, 14, 15]);
    const s = payload.sites[2];
    assert.equal(s.is_primary_domain, true);
    assert.equal(s.brand, 'Brand 2');
    assert.ok(s.positioning.length <= 500);
    assert.equal(s.main_topics.length, 12);
    assert.equal(s.domain_link_list, undefined);
    assert.equal(payload.skill_nodes.length, 9);
    assert.ok(payload.skill_nodes[0].topics.includes('Topic 0.0'));
    assert.equal(payload.industry.name, 'Sản xuất balo túi xách');
    assert.ok(payload.industry.core.product_families.includes('Dòng 0'));
    assert.equal(payload.industry.discovery, undefined, 'no raw research branches in the prompt');
  });

  it('shrinks Skill Node topic lists when many websites/nodes would still exceed the budget', () => {
    const ctx = bigContext(40);
    ctx.skill_catalog.nodes = Array.from({ length: 60 }, (_, n) => ({ id: `n${n}`, name: `Node ${n} ${'x'.repeat(100)}`, topics: Array.from({ length: 20 }, (_, t) => ({ name: `Topic ${n}.${t} ${'y'.repeat(70)}` })) }));
    const { chars } = compactDirectionContext(ctx);
    assert.ok(chars <= MAX_PAYLOAD_CHARS, `compact ${chars}`);
  });

  it('tolerates missing parts', () => {
    const { payload } = compactDirectionContext({ sites: [{ site_id: 1, domain: 'a.test' }] });
    assert.deepEqual(payload.sites, [{ site_id: 1, domain: 'a.test', is_primary_domain: false }]);
    assert.deepEqual(payload.skill_nodes, []);
    assert.equal(payload.primary_domain, null);
  });
});
