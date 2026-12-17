'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  compactDirectionContext,
  compileGroupDirectionsPayload,
  prepareGroupDirectionsRuntimePrompt,
  MAX_PAYLOAD_CHARS,
} = require('../src/main/adapters/seo-ops/industry-direction-payload');
const { taskPrompt } = require('../src/main/adapters/seo-ops/foundation');
const { WEBSITE_STRATEGY_CRITERIA } = require('../src/shared/website-strategy');

const TASK_LIMIT = 400000;
const FIXTURE = path.join(__dirname, 'fixtures', 'industry-direction-live-b2b-bags.json');

function liveContext() {
  return JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
}

function promptBody(compiled) {
  const inline = taskPrompt('industry.group_directions', compiled.payload, compiled.rules);
  const runtime = prepareGroupDirectionsRuntimePrompt({
    payload: compiled.payload,
    rules: compiled.rules,
    inlinePrompt: inline,
  });
  const delivered = runtime.fileBacked ? runtime.workspaceFiles[0].content : inline;
  return { inline, runtime, delivered };
}

describe('industry group directions payload', () => {
  it('keeps live Core, Discovery 44, Breakout 40, Match, Skill Catalog 9, profile and cluster context', () => {
    const ctx = liveContext();
    assert.ok(JSON.stringify(ctx).length > 100000);
    const { payload, chars } = compactDirectionContext(ctx);
    assert.ok(chars <= MAX_PAYLOAD_CHARS, `compact ${chars}`);

    assert.equal(payload.industry.core.identity.context_name, ctx.industry_context.core.identity.context_name);
    assert.equal(payload.industry.core.identity.language, 'vi');
    assert.match(String(payload.industry.core.identity.market), /Việt Nam/);
    assert.ok(payload.industry.core.business.business_models.includes('B2B'));
    assert.ok(payload.industry.core.business.sales_models.length >= 1);
    assert.ok(payload.industry.core.content_universe.core_topics.length >= 1);
    assert.ok(payload.industry.core.content_universe.core_topics[0].name);
    assert.ok(payload.industry.core.audiences[0].needs.length >= 1);
    assert.ok(payload.industry.core.customer_needs.jobs_to_be_done.length >= 1);

    assert.equal(payload.industry.discovery.length, 44);
    assert.equal(payload.industry.breakout.length, 40);
    assert.equal(payload.industry.discovery[0].id, ctx.industry_context.discovery.items[0].id);
    assert.ok(payload.industry.discovery[0].topic);
    assert.ok(payload.industry.discovery[0].keywords.length >= 1);
    assert.ok(payload.industry.breakout[0].attention_angle);
    assert.equal(payload.industry.match.aliases.length, ctx.industry_context.match.aliases.length);
    assert.equal(payload.industry.match.ambiguities.length, ctx.industry_context.match.ambiguities.length);
    assert.ok(Object.keys(payload.industry.match.taxonomy).length >= 1);
    assert.ok(Object.keys(payload.industry.match.topic_rules).length >= 1);

    assert.equal(payload.skill_nodes.length, 9);
    assert.ok(payload.skill_nodes[0].topics.length >= 1);
    assert.ok(payload.skill_nodes[0].topics[0].ideas.length >= 1);
    assert.ok(payload.skill_nodes[0].topics[0].ideas[0].name);

    assert.equal(payload.sites.length, 6);
    assert.equal(payload.primary_domain, 'mayhopphat.com');
    assert.equal(payload.group_context.primary_site_id, 5);
    assert.equal(payload.cluster_website_directions.length, 6);
    const site1 = payload.sites.find((s) => Number(s.site_id) === 1);
    assert.equal(site1.main_topics.length, 97);
    assert.equal(site1.product_categories.length, 17);
    assert.ok(site1.positioning);
    assert.equal(site1.confirmed_direction, undefined);
    assert.equal(JSON.stringify(payload).includes(ctx.sites[0].direction_draft), false);
    assert.equal(payload.sites.some((s) => s.domain_link_list), false);
  });

  it('delivers the same business content in the compiled prompt or file-backed payload', () => {
    const ctx = liveContext();
    const compiled = compileGroupDirectionsPayload(ctx, { criteria: WEBSITE_STRATEGY_CRITERIA });
    const { runtime, delivered } = promptBody(compiled);
    assert.ok(compiled.chars <= MAX_PAYLOAD_CHARS);
    assert.equal(runtime.fileBacked, true);
    assert.match(runtime.prompt, /group_directions_payload_file/);
    assert.match(delivered, /Sản xuất & Gia công Balo/);
    assert.match(delivered, /hanh-trang-edc-dan-van-phong/);
    assert.match(delivered, /di-chuyen-xe-may-do-thi/);
    assert.match(delivered, /"canonical":"balo"/);
    assert.match(delivered, /vat-lieu-cau-tao-va-ky-thuat-in-theu/);
    assert.match(delivered, /mayhopphat.com/);
    assert.match(delivered, /cluster_website_directions/);
    assert.equal(delivered.includes(ctx.sites[0].direction_draft), false);
    assert.equal(delivered.includes('domain_link_list'), false);
    assert.deepEqual(compiled.payload.criteria_definitions.map((c) => c.id), ['core', 'geo', 'traffic', 'engagement', 'expansion']);
  });

  it('does not treat drafts as confirmed directions and does not leak another cluster', () => {
    const ctx = liveContext();
    ctx.sites.push({
      site_id: 99,
      domain: 'other-cluster.test',
      industry_context_key: 'other-industry',
      official_site_context: { short_description: 'Other cluster site' },
    });
    ctx.industry_context.cluster_website_directions.push({
      site_id: 99,
      domain: 'other-cluster.test',
      industry_context_key: 'other-industry',
      confirmed: true,
      direction: 'Should not leak',
    });
    ctx.sites[0].direction = 'Confirmed sentence';
    ctx.sites[0].direction_confirmed_at = '2026-12-16T00:00:00Z';
    ctx.sites[0].criteria = WEBSITE_STRATEGY_CRITERIA.map((c, i) => ({ id: c.id, direction: `C${i}`, weight: i === 0 ? 40 : 15 }));
    const { payload } = compactDirectionContext(ctx);
    assert.equal(payload.sites.some((s) => s.domain === 'other-cluster.test'), false);
    assert.equal(payload.cluster_website_directions.some((s) => s.domain === 'other-cluster.test'), false);
    const site1 = payload.sites.find((s) => Number(s.site_id) === 1);
    assert.equal(site1.confirmed_direction, 'Confirmed sentence');
    assert.equal(site1.confirmed_criteria.length, 5);
    assert.equal(JSON.stringify(payload).includes(ctx.sites[0].direction_draft), false);
  });

  it('tolerates missing parts and stays under the Agent task limit for a bulky synthetic context', () => {
    const { payload } = compactDirectionContext({ sites: [{ site_id: 1, domain: 'a.test' }] });
    assert.equal(payload.sites[0].site_id, 1);
    assert.equal(payload.sites[0].domain, 'a.test');
    assert.equal(payload.skill_nodes, undefined);
    const long = (i) => `Mô tả rất dài ${i} `.repeat(40);
    const items = (n, f) => Array.from({ length: n }, (_, i) => f(i));
    const ctx = {
      industry_key: 'bags',
      industry_context: {
        name: 'Sản xuất balo túi xách',
        core: { identity: { context_name: 'Balo B2B', language: 'vi', market: ['Việt Nam'] }, business: { business_models: ['B2B'] } },
        discovery: { items: items(44, (i) => ({ id: `d${i}`, topic: `Chủ đề ${i}`, keywords: items(8, (k) => `kw ${i}-${k}`), query_examples: items(4, (q) => long(q)) })) },
        breakout: { items: items(40, (i) => ({ id: `b${i}`, topic: `Break ${i}`, attention_angle: long(i), keywords: items(4, (k) => `bk ${k}`) })) },
        match: { aliases: items(27, (i) => ({ canonical: `term ${i}`, aliases: ['alias'] })) },
      },
      skill_catalog: { nodes: items(9, (n) => ({ id: `n${n}`, name: `Node ${n}`, topics: items(4, (t) => ({ name: `Topic ${n}.${t}`, ideas: items(3, (x) => ({ name: `Idea ${x}` })) })) })) },
      sites: items(6, (i) => ({
        site_id: 10 + i, domain: `site${i}.test`, is_primary_domain: i === 2,
        official_site_context: {
          short_description: long(i),
          topics: { items: items(80, (t) => ({ name: `Topic site ${i}.${t}` })) },
          domain_link_list: { items: items(3000, (t) => ({ url: `https://site${i}.test/p/${t}`, anchor: long(t) })) },
        },
      })),
    };
    assert.ok(JSON.stringify(ctx).length > TASK_LIMIT);
    const compiled = compileGroupDirectionsPayload(ctx, { criteria: WEBSITE_STRATEGY_CRITERIA });
    assert.ok(compiled.chars <= MAX_PAYLOAD_CHARS, `compiled ${compiled.chars}`);
    assert.equal(compiled.payload.industry.discovery.length, 44);
    assert.equal(compiled.payload.sites[0].main_topics.length, 80);
    assert.equal(JSON.stringify(compiled.payload).includes('domain_link_list'), false);
  });
});
