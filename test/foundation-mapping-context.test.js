'use strict';

// kf-survey.v5 builders (KF Architecture Revision P4). Pure, mock data only — no Provider, no prompt-quality claim.

const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../src/main/adapters/seo-ops/foundation-mapping-context');

const catalog = { catalog_revision: 3, nodes: [{ id: 'n1', name: 'May balo', topics: [{ id: 't1', name: 'Chất liệu', ideas: [{ id: 'i1', name: 'Vải bố là gì' }] }] }] };

test('mapping catalog keeps nodes and Catalog Topics, drops Ideas', () => {
  const c = m.catalogForMapping(catalog);
  assert.deepEqual(c, { catalog_revision: 3, nodes: [{ id: 'n1', name: 'May balo', topics: [{ id: 't1', name: 'Chất liệu' }] }] });
  assert.ok(!JSON.stringify(c).includes('Vải bố là gì'));
});

test('strategy for mapping is directions + restrictions only', () => {
  const s = m.strategyForMapping({ version: 2, body: { business_profile: 'long text', restrictions: ['no X'], foundation_summary: 'big' } }, [{ id: 'd1', name: 'B2B' }]);
  assert.deepEqual(s, { version: 2, restrictions: ['no X'], directions: [{ id: 'd1', name: 'B2B' }] });
});

test('site context excerpt uses this website only and derives brand terms from its own identity', () => {
  const ex = m.siteContextExcerpt({
    site_ref: 'site:2', company: 'Công ty A', identity: { brand: 'Thương hiệu A', domain: 'https://www.example-a.vn/', site_title: 'A' },
    primary_domain: { primary_domain: 'other-site.vn' }, verified_product_cats: { items: [{ name: 'Balo' }] },
  });
  assert.deepEqual(ex.brand_terms, ['Thương hiệu A', 'Công ty A', 'A', 'example-a']);
  assert.equal(ex.brand_scope, 'this_website_only');
  assert.ok(!JSON.stringify(ex).includes('other-site.vn'), 'owner ecosystem is not gathered');
  assert.deepEqual(ex.products, ['Balo']);
});

test('v5 fields: tag ids exact, doubt guardrails enforced', () => {
  const tags = new Set([12, 13]);
  assert.deepEqual(m.normalizeV5Fields({ tag_ids: ['12', 12, 99, -1, 13, 14] }), { tag_ids: [12, 99, 13] });
  assert.equal(m.validateV5Fields({ tag_ids: [12, 99] }, { tagIds: tags }), 'tag_not_in_index');
  assert.equal(m.validateV5Fields({ tag_ids: [12] }, { tagIds: tags }), null);
  assert.deepEqual(m.normalizeV5Fields({ doubt: true, doubt_reason: 'nonsense' }), { doubt: true, doubt_reason: 'unclear_meaning' });
  assert.equal(m.validateV5Fields({ doubt: true, tag_ids: [12] }), 'doubt_with_tags');
  assert.equal(m.validateV5Fields({ doubt: true, decision: 'quarantine' }), 'doubt_with_quarantine');
  assert.equal(m.validateV5Fields({ doubt: true, skill_mapping: { classification: 'matched' } }), 'doubt_with_match');
  assert.equal(m.validateV5Fields({ user_protected_input: true, decision: 'quarantine' }), 'quarantine_user_protected');
});

test('prompt v5 states the guardrails and never hardcodes a brand', () => {
  const p = m.surveyPromptV5({ batchNo: 1, expectedIds: ['keyword:1'], keywordCount: 1, files: { batch: 'b.json', skillCatalog: 's.json', strategy: 'm.json', siteContext: 'c.json' } });
  assert.match(p, /prompt_version: kf-survey\.v5/);
  assert.match(p, /user_protected=true/);
  assert.match(p, /Never answer a group with one line/);
  assert.match(p, /brand_terms of THIS website/);
  assert.ok(!/Hợp Phát/i.test(p));
});

// ---- kf-survey.v5 through Foundation.classify (mock Provider; no real ACP call)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');

function memStore() {
  const s = new Map();
  return { load: (k) => (s.has(k) ? structuredClone(s.get(k)) : null), save: (k, v) => { s.set(k, structuredClone(v)); }, ids: () => [...s.keys()] };
}
const ndjson = (rows) => `\`\`\`manager-task\n${rows.map((r) => JSON.stringify(r)).join('\n')}\n\`\`\``;

test('v5 classify: group context + protection flags in the batch file, tag/doubt guardrails, explicit expansion only', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-v5-'));
  const ids = ['keyword:1', 'keyword:2', 'keyword:3', 'keyword:4'];
  const groups = [{ ref: 'g1', intent: 'transactional', members: ['keyword:1', 'keyword:2'], representative: 'keyword:1' }];
  const requests = [];
  const answers = [
    [
      { ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', tag_ids: [12], evidence_status: 'sufficient' },
      { ref: 'keyword:2', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', tag_ids: [99], evidence_status: 'sufficient' },
      { ref: 'keyword:3', decision: 'quarantine', reason: 'CTA', relevance: 'junk', classification: 'unclassified', evidence_status: 'insufficient' },
      { ref: 'keyword:4', relevance: 'peripheral_valuable', classification: 'other', evidence_status: 'insufficient' },
    ],
    [
      { ref: 'keyword:2', relevance: 'support_traffic', classification: 'unclassified', doubt: true, doubt_reason: 'multiple_nodes', evidence_status: 'insufficient' },
      { ref: 'keyword:3', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', evidence_status: 'sufficient' },
    ],
  ];
  const f = new Foundation({
    call: async () => ({}), store: () => memStore(),
    workspaceDir: () => { fs.mkdirSync(root, { recursive: true }); return root; },
    runTask: async (r) => { requests.push(r); return { conversationId: `c${requests.length}`, text: ndjson(answers[requests.length - 1]) }; },
  });
  const out = await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 1, expectedIds: ids,
    directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, promptVersion: 'kf-survey.v5', groups, tagIds: [12],
    skillCatalog: { catalog_revision: 1, nodes: [{ id: 'n1', name: 'N1', topics: [] }] },
    items: ids.map((ref, i) => ({ ref, phrase: `kw ${i}`, type: 'normal', ...(ref === 'keyword:3' ? { user_protected: true } : {}) })),
  });
  const batch = JSON.parse(requests[0].workspaceFiles[0].content);
  assert.deepEqual(batch.keywords[0].group, { ref: 'g1', size: 2, intent: 'transactional', representative: 'keyword:1' });
  assert.equal(batch.keywords[2].user_protected, true);
  assert.equal(batch.keywords[3].group, undefined);
  assert.match(requests[0].prompt, /prompt_version: kf-survey\.v5/);
  // Unknown tag id and quarantine of a user-protected keyword are invalid → asked again, never fixed silently.
  assert.deepEqual(JSON.parse(requests[1].workspaceFiles[0].content).expected_keyword_ids, ['keyword:2', 'keyword:3']);
  const by = Object.fromEntries(out.items.map((i) => [i.ref, i]));
  assert.deepEqual(by['keyword:1'].tag_ids, [12]);
  assert.deepEqual([by['keyword:2'].doubt, by['keyword:2'].doubt_reason], [true, 'multiple_nodes']);
  assert.equal(by['keyword:3'].decision, 'keep');
  assert.equal(by['keyword:4'].skill_mapping.expansion_candidate, undefined, 'v5: Other alone is not expansion (B-KF-13)');
});

// ---- K19: kf-survey.v5.1 (Other from the Topic relation, no New Topic, no Outside) — v5 stays a frozen snapshot
const crypto = require('node:crypto');
const ctxFiles = require('../src/main/adapters/seo-ops/foundation-context').FILES;

test('K19: v5 prompt is byte-identical to the benchmark snapshot; v5.1 asks no New Topic, expansion or Outside', () => {
  const args = { batchNo: 22, expectedIds: ['keyword:1', 'keyword:2'], keywordCount: 2, files: ctxFiles };
  const v5 = m.surveyPromptV5(args);
  assert.equal(crypto.createHash('sha256').update(v5).digest('hex'), '88a46923e5a39dda7422d53a3501881416e731623c88623ad92f4ef31ff7165a', 'v5 snapshot unchanged (OpenCode transport comparison)');
  const v51 = m.surveyPromptV5({ ...args, version: 'kf-survey.v5.1' });
  assert.match(v51, /prompt_version: kf-survey\.v5\.1/);
  assert.doesNotMatch(v51, /new_topic|opportunity|expansion|outside/i);
  assert.match(v51, /Never suggest or create Topics/);
  assert.match(v51, /other: no Skill Node fits/);
  // Everything except Skill / Topic steps and the optional field list is shared word for word.
  const strip = (p) => p.split('\n').filter((l) => !/^(2\.|5\.|   |- Optional|  quality_tags|survey_pipeline)/.test(l)).join('\n');
  assert.equal(strip(v51), strip(v5));
});

test('K19: v5.1 output sanitizer drops New Topic / expansion fields and folds Outside into Skill other (counted)', () => {
  const s = m.sanitizeK19Output({ ref: 'keyword:1', classification: 'outside', industry_zone: 'outside', new_topic: 'Vải dù', opportunity: { evidence_note: 'x' }, expansion_candidate: true, topic_ref: 'topic:3' });
  assert.deepEqual(s.dropped.sort(), ['expansion_candidate', 'new_topic', 'opportunity']);
  assert.equal(s.outsideFolded, true);
  assert.deepEqual([s.raw.classification, s.raw.industry_zone, s.raw.topic_ref, s.raw.new_topic], ['other', 'other', 'topic:3', undefined]);
  const matched = m.sanitizeK19Output({ classification: 'matched', skill_node_id: 'n1', industry_zone: 'core' });
  assert.deepEqual([matched.dropped, matched.outsideFolded], [[], false]);
});

test('K19 v5.1 classify: same pack/flow as v5; New Topic never reaches the proposal; Outside read as Skill other', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-v51-'));
  const ids = ['keyword:1', 'keyword:2', 'keyword:3'];
  const requests = [];
  const answer = [
    { ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', tag_ids: [12], evidence_status: 'sufficient' },
    { ref: 'keyword:2', relevance: 'support_traffic', classification: 'other', new_topic: 'Vải dù', reason: 'gap', opportunity: { evidence_note: 'x' }, evidence_status: 'insufficient' },
    { ref: 'keyword:3', relevance: 'off_strategy', classification: 'outside', industry_zone: 'outside', expansion_candidate: true, evidence_status: 'insufficient' },
  ];
  const f = new Foundation({
    call: async () => ({}), store: () => memStore(),
    workspaceDir: () => { fs.mkdirSync(root, { recursive: true }); return root; },
    runTask: async (r) => { requests.push(r); return { conversationId: `c${requests.length}`, text: ndjson(answer) }; },
  });
  const out = await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 1, expectedIds: ids,
    directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, promptVersion: 'kf-survey.v5.1', groups: [], tagIds: [12],
    skillCatalog: { catalog_revision: 1, nodes: [{ id: 'n1', name: 'N1', topics: [] }] },
    items: ids.map((ref, i) => ({ ref, phrase: `kw ${i}`, type: 'normal' })),
  });
  assert.equal(requests.length, 1, 'dropped fields are not invalid: no retry');
  assert.match(requests[0].prompt, /prompt_version: kf-survey\.v5\.1/);
  const by = Object.fromEntries(out.items.map((i) => [i.ref, i]));
  assert.equal(by['keyword:2'].new_topic, undefined);
  assert.equal(by['keyword:2'].opportunity, undefined);
  assert.equal(by['keyword:3'].skill_mapping.classification, 'other');
  assert.equal(by['keyword:3'].skill_mapping.expansion_candidate, undefined);
  assert.deepEqual(out.k19Sanitized, { dropped: { new_topic: 1, opportunity: 1, expansion_candidate: 1 }, outside_folded: 1, normalized: {} });
});
