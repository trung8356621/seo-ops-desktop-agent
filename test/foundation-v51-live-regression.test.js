'use strict';

// Survey Stability (2026-12-12): replay of REAL raw Agent output of the live kf-survey.v5.1 run (site 2) from three
// Providers — Antigravity, OpenCode, Codex — through the real classify() loop. Sanitized fixtures (see run.json note).
// No Provider call: runTask returns the recorded text. Temp workspace only, never real storage.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const m = require('../src/main/adapters/seo-ops/foundation-mapping-context');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');

const DIR = path.join(__dirname, 'fixtures', 'keyword-foundation-v51-live');
const RUN = JSON.parse(fs.readFileSync(path.join(DIR, 'run.json'), 'utf8'));
const out = (name) => fs.readFileSync(path.join(DIR, `${name}.txt`), 'utf8');
const KW = new Map(RUN.keywords.map((k) => [k.ref, k]));

function memStore() {
  const s = new Map();
  return { load: (k) => (s.has(k) ? structuredClone(s.get(k)) : null), save: (k, v) => { s.set(k, structuredClone(v)); }, ids: () => [...s.keys()] };
}

/** classify() of one recorded batch; `texts` are returned in order, one per Provider request. */
async function replay(name, texts, { promptVersion = 'kf-survey.v5.1' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-v51-live-'));
  const ids = RUN.outputs[name].expected_ids;
  const requests = [];
  const f = new Foundation({
    call: async () => ({}), store: () => memStore(),
    workspaceDir: () => { fs.mkdirSync(root, { recursive: true }); return root; },
    runTask: async (r) => {
      requests.push(r);
      const text = texts[Math.min(requests.length - 1, texts.length - 1)];
      return { conversationId: `c${requests.length}`, text };
    },
  });
  const args = {
    siteId: 2, dataLanguage: 'vi', provider: 'mock', providerKind: 'acp', batchNo: 1, expectedIds: ids,
    directions: [], topics: RUN.website_topics, strategy: { version: 1, body: {} }, siteContext: {}, promptVersion, groups: [],
    tagIds: RUN.range_tags.map((t) => t.id), skillCatalog: RUN.catalog,
    items: ids.map((ref) => ({ ref, phrase: `kw ${ref}`, type: 'normal', ...(KW.get(ref) && KW.get(ref).topic ? { topic: KW.get(ref).topic } : {}) })),
  };
  try {
    return { result: await f.classify(args), requests, error: null };
  } catch (error) {
    return { result: null, requests, error };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('live #46 Codex: catalog/site-key topic_ref no longer rejects the batch — 50/50 in one request, every drop counted', async () => {
  const { result, requests, error } = await replay('codex-b46-initial-50', [out('codex-b46-initial-50')]);
  assert.equal(error, null, error && error.message);
  assert.equal(requests.length, 1, 'no correction needed');
  assert.equal(result.items.length, 50);
  for (const it of result.items) if (it.topic_ref != null) assert.match(it.topic_ref, /^topic:[1-9]\d*$/);
  const n = result.k19Sanitized.normalized;
  assert.equal((n.topic_ref_dropped_not_website_topic || 0) + (n.topic_ref_site_key || 0) >= 21, true, JSON.stringify(n));
  assert.ok(!JSON.stringify(result.items).includes('catalog:'), 'a Catalog Topic never becomes a topic_ref');
});

test('live #46 Codex correction / sub-batch outputs (same mistake repeated) are all accepted after normalization', async () => {
  for (const name of ['codex-b46-correction-21', 'codex-b46-recovery-15', 'codex-b46-recovery-6']) {
    const { result, error } = await replay(name, [out(name)]);
    assert.equal(error, null, `${name}: ${error && error.message}`);
    assert.equal(result.items.length, RUN.outputs[name].expected_ids.length, name);
  }
});

test('live #44 OpenCode: quarantine-as-classification is normalized; truncated Skill Node stays a per-record correction with its reason', async () => {
  const { result, requests, error } = await replay('opencode-b44-initial-50', [out('opencode-b44-initial-50'), out('opencode-b44-correction-14')]);
  assert.equal(error, null, error && error.message);
  assert.equal(result.items.length, 50);
  assert.equal(requests.length, 2, 'one correction for the business field (Skill Node), none for optional fields');
  const p = requests[1].prompt;
  assert.match(p, /Correction — your previous lines/);
  assert.match(p, /keyword:\d+: skill_node_not_in_catalog — skill_node_id must be copied character by character/);
  assert.ok(!/invalid_classification/.test(p), 'quarantine classification fixed by the system, not asked again');
  const q = result.items.filter((i) => i.decision === 'quarantine');
  assert.ok(q.length >= 2);
  for (const it of q) assert.equal(it.skill_mapping.classification, 'unclassified');
  for (const it of result.items) for (const c of it.quality_tags || []) assert.ok(m.QUALITY_CODE_KEYS.includes(c), c);
  assert.ok(result.k19Sanitized.normalized.quarantine_classification >= 2);
});

test('live #44 OpenCode/Codex single-record recovery (9861) is accepted', async () => {
  for (const name of ['opencode-b44-recovery-1', 'codex-b44-recovery-1']) {
    const { result, error } = await replay(name, [out(name)]);
    assert.equal(error, null, `${name}: ${error && error.message}`);
    assert.equal(result.items.length, 1, name);
  }
});

test('live #42 Antigravity and #45 Codex: valid batches stay 50/50 in one request (no regression)', async () => {
  for (const name of ['antigravity-b42-initial-50', 'codex-b45-initial-50']) {
    const { result, requests, error } = await replay(name, [out(name)]);
    assert.equal(error, null, `${name}: ${error && error.message}`);
    assert.equal(result.items.length, 50, name);
    assert.equal(requests.length, 1, name);
  }
});

test('final error reports reasons of every missing record over all requests (S-1), not only the last request', async () => {
  // Every request answers with the truncated Skill Node again: the batch keeps its 12 failures, all reported.
  const { error, requests } = await replay('opencode-b44-initial-50', [out('opencode-b44-initial-50')]);
  assert.ok(error, 'still fails: a business field is never guessed');
  assert.ok(requests.length > 1);
  assert.equal(error.missingIds.length, 12);
  assert.equal(error.invalidCounts.skill_node_not_in_catalog, 12);
  assert.equal(error.invalid.length, 12);
});

test('v5.2 prompt: exact topic_ref format, Website Topic list, Quarantine line rule and quality codes stated once', () => {
  const files = { industry: 'i.json', skillCatalog: 'c.json', strategy: 's.json', siteContext: 'survey-site-context.json', rules: 'r.json', batch: 'b.json' };
  const p = m.surveyPromptV5({ batchNo: 1, expectedIds: ['keyword:1'], keywordCount: 1, files, version: 'kf-survey.v5.2' });
  assert.match(p, /prompt_version: kf-survey\.v5\.2/);
  assert.match(p, /website_topics/);
  assert.match(p, /copy its\n?\s*ref exactly \("topic:N"\)/);
  assert.match(p, /Catalog Topics and range_tags catalog_topics are NOT Website Topics/);
  assert.match(p, /classification "unclassified"/);
  assert.match(p, /"quarantine" is\n?\s*a decision, never a classification/);
  for (const c of m.QUALITY_CODE_KEYS) assert.ok(p.includes(c), c);
  assert.ok(!/new_topic|expansion_candidate/.test(p.replace(/never suggest|Never\s+suggest/gi, '')), 'K19: no New Topic / expansion fields');
  assert.match(p, /"decision":"quarantine".*"classification":"unclassified"/);
});

test('v5.2 context pack: Website Topics as topic:N, Tag topics split into website_topics / catalog_topics', () => {
  const files = m.buildV5ContextFiles({
    catalog: RUN.catalog, tags: RUN.range_tags, strategy: { version: 1, body: {} }, directions: [], siteContext: {},
    topics: RUN.website_topics, version: 'kf-survey.v5.2',
  });
  assert.equal(files.siteContext.website_topics.length, RUN.website_topics.length);
  for (const t of files.siteContext.website_topics) assert.match(t.ref, /^topic:[1-9]\d*$/);
  const tag = files.skillCatalog.range_tags.find((t) => t.website_topics.length && t.catalog_topics.length) || files.skillCatalog.range_tags[0];
  for (const r of tag.website_topics) assert.match(r, /^topic:[1-9]\d*$/);
  for (const c of tag.catalog_topics) assert.ok(!c.startsWith('catalog:') && !c.startsWith('site:'), c);
  // v5.1 pack is unchanged (a pinned v5.1 run keeps its exact context).
  const v51 = m.buildV5ContextFiles({ catalog: RUN.catalog, tags: RUN.range_tags, strategy: { version: 1, body: {} }, directions: [], siteContext: {}, topics: RUN.website_topics, version: 'kf-survey.v5.1' });
  assert.equal(v51.siteContext.website_topics, undefined);
  assert.ok(Array.isArray(v51.skillCatalog.range_tags[0].topics));
});

test('normalizeAgentRecord: never guesses — foreign site key and unknown codes are dropped, not mapped; unknown Topic only counted', () => {
  const refs = new Set(['topic:5']);
  assert.equal(m.normalizeAgentRecord({ topic_ref: 'site:3:topic:5' }, { siteId: 2, websiteTopicRefs: refs }).raw.topic_ref, undefined);
  const unknown = m.normalizeAgentRecord({ topic_ref: 'topic:9' }, { siteId: 2, websiteTopicRefs: refs });
  assert.deepEqual([unknown.raw.topic_ref, unknown.fixes], ['topic:9', ['topic_ref_not_in_context']], 'existence is the backend check (Topic list may be capped)');
  assert.equal(m.normalizeAgentRecord({ topic_ref: 'topic:5' }, { siteId: 2, websiteTopicRefs: refs }).fixes.length, 0);
  const keep = m.normalizeAgentRecord({ classification: 'quarantine', decision: 'keep' }, { siteId: 2 });
  assert.equal(keep.raw.classification, 'quarantine', 'only a quarantine decision lets the system fix classification');
  assert.deepEqual(m.normalizeAgentRecord({ quality_tags: ['copied_sentence'] }).raw.quality_tags, undefined);
});
