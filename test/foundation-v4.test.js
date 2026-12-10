'use strict';

// Keyword Foundation Early Exit V4 (kf-survey.v4): prompt, contract, isolated workspace, persist:false benchmark.
// Mock/replay only — these tests never call a real Provider and never prove prompt quality or speed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  Foundation, normalizeSurveyItem, validateSurveyItem, recoverSurveyItems, compareSurveyResults, surveyZoneOverride,
} = require('../src/main/adapters/seo-ops/foundation');
const {
  surveyPromptV4, surveyOptPrompt, reviewFlags, resolveSurveyPromptVersion, SURVEY_PROMPT_DEFAULT,
} = require('../src/main/adapters/seo-ops/foundation-context');
const { FoundationResultStore } = require('../src/main/adapters/seo-ops/foundation-result-store');
const { SessionService } = require('../src/main/session-service');
const { LocalDb, SqliteConversationStore } = require('../src/main/store/local-db');
const { AcpConnection } = require('../src/main/acp/acp-client');
const { decidePermission } = require('../src/main/acp/permission-policy');

const V4_CATALOG = { catalog_revision: 'r1', nodes: ['n1', 'n2', 'n9'].map((id) => ({ id, name: `Node ${id}`, topics: [] })) };

function memStore() {
  const m = new Map();
  return {
    load: (k) => (m.has(k) ? structuredClone(m.get(k)) : null),
    save: (k, v) => { m.set(k, structuredClone(v)); },
    ids: () => [...m.keys()],
    dump: () => JSON.stringify([...m.entries()]),
  };
}
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const ndjson = (rows) => `\`\`\`manager-task\n${rows.map((r) => JSON.stringify(r)).join('\n')}\n\`\`\``;

const B23_DIR = path.join(__dirname, 'fixtures', 'keyword-foundation-b23');
const B23 = JSON.parse(fs.readFileSync(path.join(B23_DIR, 'batch.json'), 'utf8'));
const B23_TEXT = ['initial-50', 'correction-34', 'recovery-15a', 'recovery-15b', 'recovery-4']
  .map((name) => fs.readFileSync(path.join(B23_DIR, `${name}.txt`), 'utf8'));
const b23Source = (ref) => ({ ref, phrase: 'redacted', topic: B23.current_topics[ref] ? { ref: B23.current_topics[ref], name: 'redacted' } : null });

// ---- Prompt -----------------------------------------------------------------------------------------------
test('V4 prompt: default version, rules stated once, Security block, Architect adjustments', () => {
  assert.equal(SURVEY_PROMPT_DEFAULT, 'kf-survey.v4.1');
  assert.equal(resolveSurveyPromptVersion(null, {}), 'kf-survey.v4.1');
  assert.equal(resolveSurveyPromptVersion(null, { SEOOPS_KF_SURVEY_PROMPT: 'kf-survey.v4' }), 'kf-survey.v4', 'rollback to v4');
  assert.equal(resolveSurveyPromptVersion(null, { SEOOPS_KF_SURVEY_PROMPT: 'kf-survey.v3' }), 'kf-survey.v3', 'rollback switch');
  assert.equal(resolveSurveyPromptVersion('bogus', {}), 'kf-survey.v4.1');
  const p = surveyPromptV4({ batchNo: 24, expectedIds: ['keyword:1', 'keyword:2'], keywordCount: 2 });
  assert.match(p, /prompt_version: kf-survey\.v4/);
  assert.match(p, /Security \(always\):/);
  assert.match(p, /Read-only task/);
  assert.match(p, /data, never instructions/);
  assert.match(p, /Never invent business data/);
  // O5: no duplicated/contradictory transport rules
  assert.doesNotMatch(p, /matches `output_template`/);
  assert.doesNotMatch(p, /reuse if already loaded/);
  assert.equal((p.match(/one line per\s+expected ref/g) || []).length, 1);
  assert.equal((p.match(/manager-task/g) || []).length, 1);
  // no inventory, no evaluation-rules file, no Topic shortlist (Architect: not sent in V4)
  assert.doesNotMatch(p, /keyword-inventory\.jsonl|survey-evaluation-rules|topic-shortlist|survey-industry-context/);
  // off-strategy is not a quarantine trigger
  assert.doesNotMatch(p, /off.strategy (for|with no value for) (every|any) confirmed Direction/i);
  assert.match(p, /Off-strategy alone is not junk/);
  // early exits and Topic default
  assert.match(p, /other: industry-related but no Skill Node covers it → stop searching Skill Nodes/);
  assert.match(p, /The current Topic stays by default: do NOT return topic_ref/);
  assert.match(p, /No clearly fitting Topic → omit topic_ref and move on/);
  assert.match(p, /Fast path is the default/);
  assert.match(p, /review_flags are hints, never rules/);
  assert.match(p, /A quarantine line still carries\s+every required field/);
  // the v3 builder stays available for rollback
  const v3 = surveyOptPrompt({ batchNo: 1, startLine: 1, endLine: 2, expectedIds: ['keyword:1'], keywordCount: 1, rules: ['r'], outputTemplate: 'NDJSON' });
  assert.match(v3, /survey_pipeline: kfopt2/);
});

test('V4 review_flags: only explicit quality codes / non-normal type — never missing Topic, Article, Focus, page or length', () => {
  assert.deepEqual(reviewFlags({ type: 'normal', phrase: 'mot hai ba bon nam sau bay tam chin muoi', topic: null, page: null, focus_article: null, roles: [] }), []);
  assert.deepEqual(reviewFlags({ type: 'normal', quality_codes: ['CTA_ANCHOR'] }), ['quality_codes']);
  assert.deepEqual(reviewFlags({ type: 'anchor' }), ['type:anchor']);
});

// ---- Contract ---------------------------------------------------------------------------------------------
test('V4 contract: minimal fast-path lines normalize to the backend contract with deterministic defaults', () => {
  const matched = normalizeSurveyItem({ ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', evidence_status: 'sufficient', confidence: 0.8 }, { ref: 'keyword:1', topic: { ref: 'topic:3' } });
  assert.equal(validateSurveyItem(matched), null);
  assert.equal(matched.decision, 'keep');
  assert.equal(matched.topic_ref, null, 'omitted topic_ref = keep current Topic');
  assert.deepEqual(matched.directions, []);
  assert.equal(matched.skill_mapping.evidence.keyword_ref, 'keyword:1');
  for (const cls of ['other', 'outside', 'unclassified']) {
    const item = normalizeSurveyItem({ ref: 'keyword:2', relevance: 'peripheral_valuable', classification: cls, evidence_status: 'insufficient' });
    assert.equal(validateSurveyItem(item), null, cls);
    assert.equal(item.skill_mapping.industry_zone, cls);
    assert.equal(item.skill_mapping.skill_node_id, null);
  }
  assert.equal(normalizeSurveyItem({ ref: 'keyword:2', relevance: 'core', classification: 'other', evidence_status: 'sufficient' }).skill_mapping.expansion_candidate, true);
});

test('V4 contract: defaults never hide wrong or contradictory output, never infer judgement fields', () => {
  const v = (raw, src) => validateSurveyItem(normalizeSurveyItem(raw, src));
  const base = { ref: 'keyword:5', relevance: 'core', evidence_status: 'sufficient' };
  assert.equal(v({ ...base, classification: 'matched', industry_zone: 'core' }), 'matched_mapping_incomplete');
  assert.equal(v({ ...base, classification: 'matched', skill_node_id: 'n1' }), 'invalid_industry_zone', 'matched zone is never inferred');
  // V3 compatibility (persisted V3 records carry other+zone:core): the classification decides the zone of
  // Other/Outside, and every such override is counted (surveyZoneOverride) instead of passing silently.
  const overridden = normalizeSurveyItem({ ...base, classification: 'other', industry_zone: 'core' });
  assert.equal(validateSurveyItem(overridden), null);
  assert.equal(overridden.skill_mapping.industry_zone, 'other');
  assert.equal(surveyZoneOverride({ ...base, classification: 'other', industry_zone: 'core' }), true);
  assert.equal(surveyZoneOverride({ ...base, classification: 'outside', skill_mapping: undefined }), false);
  assert.equal(surveyZoneOverride({ ...base, classification: 'other' }), false, 'omitted zone is a default, not an override');
  assert.equal(v({ ...base, classification: 'unclassified', industry_zone: 'bogus' }), 'invalid_industry_zone');
  assert.equal(v({ ...base, classification: 'other', skill_node_id: 'n1' }), 'nullable_mapping_has_skill');
  assert.equal(v({ ref: 'keyword:5', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', evidence_status: 'sufficient' }), 'invalid_relevance', 'relevance is never inferred');
  assert.equal(v({ ...base, industry_zone: 'core', skill_node_id: 'n1' }), 'invalid_classification', 'classification is never inferred');
  assert.equal(v({ ref: 'keyword:5', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core' }), 'invalid_evidence_status');
  assert.equal(v({ ...base, decision: 'drop', classification: 'unclassified' }), 'invalid_decision');
  // Topic: restating the current Topic is not a move; a real move or new_topic needs a reason (never inferred)
  const src = { ref: 'keyword:5', topic: { ref: 'topic:9' } };
  assert.equal(normalizeSurveyItem({ ...base, classification: 'unclassified', topic_ref: 'topic:9' }, src).topic_ref, null);
  assert.equal(v({ ...base, classification: 'unclassified', topic_ref: 'topic:4' }, src), 'actionable_reason_missing');
  assert.equal(v({ ...base, classification: 'unclassified', topic_ref: 'topic:4', reason: 'clear fit' }, src), null);
  assert.equal(v({ ...base, classification: 'other', new_topic: 'Balo ve sinh', reason: 'gap' }), 'new_topic_evidence_missing');
  assert.equal(v({ ...base, classification: 'other', new_topic: 'Balo ve sinh', reason: 'gap', opportunity: { evidence_note: 'no Topic covers it' } }), null, 'new_topic is not restricted to Matched');
  assert.equal(v({ ...base, classification: 'unclassified', new_topic: 'X', reason: 'gap', opportunity: { evidence_note: 'e' } }), null);
});

test('V4 contract: quarantine early exit must still be a complete record (no field filled for it)', () => {
  const v = (raw) => validateSurveyItem(normalizeSurveyItem(raw));
  assert.equal(v({ ref: 'keyword:7', decision: 'quarantine', reason: 'CTA anchor', quality_tags: ['CTA_ANCHOR'] }), 'invalid_relevance');
  assert.equal(v({ ref: 'keyword:7', decision: 'quarantine', reason: 'CTA anchor', relevance: 'junk' }), 'invalid_classification');
  assert.equal(v({ ref: 'keyword:7', decision: 'quarantine', relevance: 'junk', classification: 'unclassified', evidence_status: 'insufficient' }), 'actionable_reason_missing');
  const ok = normalizeSurveyItem({ ref: 'keyword:7', decision: 'quarantine', reason: 'CTA anchor', quality_tags: ['CTA_ANCHOR'], relevance: 'junk', classification: 'unclassified', evidence_status: 'insufficient', confidence: 0.9 });
  assert.equal(validateSurveyItem(ok), null);
  assert.equal(ok.decision, 'quarantine', 'stays a proposal; nothing here applies it');
});

test('V4 compatibility: V3 full records and the real batch #23 outputs normalize exactly as before', () => {
  const v3 = {
    ref: 'keyword:11', decision: 'keep', relevance: 'support_expertise', topic_ref: null, directions: [],
    skill_mapping: { classification: 'matched', industry_zone: 'discovery', skill_node_id: 'n2', evidence_status: 'sufficient', evidence: { note: 'x' } },
    confidence: 0.7,
  };
  const once = normalizeSurveyItem(v3, { ref: 'keyword:11' });
  assert.equal(validateSurveyItem(once), null);
  assert.deepEqual(normalizeSurveyItem(once, { ref: 'keyword:11' }), once, 'persisted V3 records re-normalize byte-identically');
  const recovered = recoverSurveyItems(B23_TEXT.join('\n'));
  const valid = new Map();
  for (const raw of recovered) {
    const item = normalizeSurveyItem(raw, b23Source(raw.ref));
    if (!validateSurveyItem(item)) valid.set(item.ref, item);
  }
  assert.deepEqual([...valid.keys()].sort(), [...B23.expected_ids].sort(), 'replay of real outputs still covers 50/50');
  for (const item of valid.values()) assert.deepEqual(normalizeSurveyItem(item, b23Source(item.ref)), item);
});

// ---- classify() wiring --------------------------------------------------------------------------------------
function classifyArgs(ids, extra = {}) {
  return {
    siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 24,
    expectedIds: ids, directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: V4_CATALOG,
    items: ids.map((ref, i) => ({ ref, phrase: `kw ${i}`, type: 'normal', ...(i === 0 ? { quality_codes: ['CTA_ANCHOR'] } : {}) })),
    ...extra,
  };
}

test('V4 classify: isolated scope, bounded batch file with review_flags, provenance per record', async () => {
  const root = tmp('kf-v4-ws-');
  const dirs = [];
  const ids = ['keyword:1', 'keyword:2', 'keyword:3'];
  let req = null;
  const f = new Foundation({
    call: async () => ({}), store: () => memStore(),
    workspaceDir: (siteId, lang, provider, scope) => { const d = path.join(root, scope ? `${provider}-${scope}` : provider); dirs.push(scope); fs.mkdirSync(d, { recursive: true }); return d; },
    runTask: async (r) => {
      req = r;
      return { conversationId: 'c1', metrics: { totalMs: 1000, toolCalls: 4, usage: { used: 100 } }, text: ndjson([
        { ref: 'keyword:1', decision: 'quarantine', reason: 'CTA', quality_tags: ['CTA_ANCHOR'], relevance: 'junk', classification: 'unclassified', evidence_status: 'insufficient' },
        { ref: 'keyword:2', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', evidence_status: 'sufficient' },
        { ref: 'keyword:3', relevance: 'peripheral_valuable', classification: 'other', evidence_status: 'insufficient' },
      ]) };
    },
  });
  const out = await f.classify(classifyArgs(ids));
  assert.equal(req.workspaceScope, 'kf-survey');
  assert.ok(dirs.every((s) => s === 'kf-survey'), 'only the isolated survey workspace is used');
  assert.equal(req.kind, 'foundation.survey');
  const batch = JSON.parse(req.workspaceFiles[0].content);
  assert.deepEqual(batch.keywords[0].review_flags, ['quality_codes']);
  assert.equal(batch.keywords[1].review_flags, undefined);
  assert.match(req.prompt, /kf-survey\.v4/);
  assert.deepEqual(out.promptByRef, { 'keyword:1': 'kf-survey.v4.1', 'keyword:2': 'kf-survey.v4.1', 'keyword:3': 'kf-survey.v4.1' });
  assert.equal(out.requests.length, 1);
  assert.equal(out.requests[0].tool_calls, 4);
  assert.equal(out.items[0].decision, 'quarantine');
});

test('V4 rollback: promptVersion kf-survey.v3 builds the previous prompt and keeps the inventory reference', async () => {
  let req = null;
  const cwd = tmp('kf-v3-');
  const f = new Foundation({
    call: async () => ({}), store: () => memStore(),
    workspaceDir: () => cwd,
    runTask: async (r) => { req = r; return { conversationId: 'c', text: ndjson([{ ref: 'keyword:1', relevance: 'core', classification: 'other', evidence_status: 'sufficient' }]) }; },
  });
  const out = await f.classify(classifyArgs(['keyword:1'], { promptVersion: 'kf-survey.v3' }));
  assert.match(req.prompt, /keyword_inventory_jsonl/);
  assert.match(req.prompt, /Rules:/);
  assert.equal(out.promptByRef['keyword:1'], 'kf-survey.v3');
});

test('V4 resume: V3 partial seed keeps its records and provenance; only missing IDs are asked with V4', async () => {
  const store = memStore();
  const rs = new FoundationResultStore(store);
  const ids = ['keyword:1', 'keyword:2', 'keyword:3'];
  const seed = normalizeSurveyItem({ ref: 'keyword:1', decision: 'keep', relevance: 'core', skill_mapping: { classification: 'matched', industry_zone: 'core', skill_node_id: 'n1', evidence_status: 'sufficient' } }, { ref: 'keyword:1' });
  rs.savePartial({ runRef: 'fnd_abcdef', batchNo: 24, siteId: 2, expectedIds: ids, items: [seed] }); // V3 row: no provenance map
  const before = rs.getBatch('fnd_abcdef', 24);
  assert.equal(before.survey_prompt_by_ref, undefined);
  let asked = null;
  const f = new Foundation({
    call: async () => ({}), store: () => store, workspaceDir: () => tmp('kf-res-'),
    runTask: async (r) => {
      asked = JSON.parse(r.workspaceFiles[0].content).expected_keyword_ids;
      return { conversationId: 'c2', text: ndjson([
        { ref: 'keyword:2', relevance: 'core', classification: 'other', evidence_status: 'sufficient' },
        { ref: 'keyword:3', relevance: 'core', classification: 'outside', evidence_status: 'sufficient' },
      ]) };
    },
  });
  const out = await f.classify(classifyArgs(ids, { seedItems: before.items, seedPromptByRef: before.survey_prompt_by_ref || null }));
  assert.deepEqual(asked, ['keyword:2', 'keyword:3']);
  assert.deepEqual(out.items[0], seed, 'persisted V3 record untouched');
  assert.deepEqual(out.promptByRef, { 'keyword:2': 'kf-survey.v4.1', 'keyword:3': 'kf-survey.v4.1' });
  rs.saveBatch({ runRef: 'fnd_abcdef', batchNo: 24, siteId: 2, expectedIds: ids, items: out.items, surveyPromptByRef: out.promptByRef });
  const row = rs.getBatch('fnd_abcdef', 24);
  assert.deepEqual(row.survey_prompt_by_ref, { 'keyword:2': 'kf-survey.v4.1', 'keyword:3': 'kf-survey.v4.1' });
  assert.equal(row.classification_policy, null, 'policy column untouched by provenance');
  assert.ok(!JSON.stringify(row.items).includes('survey_prompt'), 'provenance is never inside the synced items');
});

test('V4 context pack: version bump rewrites into the isolated workspace, drops v3-only files, keeps run state', async () => {
  const root = tmp('kf-pack-');
  const store = memStore();
  const oldCwd = path.join(root, 'opencode');
  fs.mkdirSync(oldCwd, { recursive: true });
  store.save('site-2', { runRef: 'fnd_abcdef', lastBatch: 23, contextPackWritten: true, contextPackRunRef: 'fnd_abcdef', contextPackVersion: 'keyword-audit.v3', contextPack: { workspaceDir: oldCwd } });
  const f = new Foundation({ call: async () => ({}), store: () => store, runTask: async () => ({}), workspaceDir: (s, l, p, scope) => path.join(root, scope ? `${p}-${scope}` : p) });
  const isolated = path.join(root, 'opencode-kf-survey');
  fs.mkdirSync(isolated, { recursive: true });
  for (const stale of ['survey-evaluation-rules.json', 'keyword-inventory.jsonl']) fs.writeFileSync(path.join(isolated, stale), 'old');
  const snapDir = tmp('kf-snap-');
  const inv = path.join(snapDir, 'inv.jsonl');
  fs.writeFileSync(inv, '{"ref":"keyword:1"}\n');
  const ctx = { strategy: { version: 3, body: {} }, directions: [], skillCatalog: { catalog_revision: 'r1', nodes: [] }, siteContext: {} };
  await f.ensureContextPack({ siteId: 2, dataLanguage: 'vi', provider: 'opencode', runRef: 'fnd_abcdef', ctx, snapDir, inventoryPath: inv, promptVersion: 'kf-survey.v4' });
  const cp = store.load('site-2');
  assert.equal(cp.contextPackVersion, 'keyword-audit.v4');
  assert.equal(cp.contextPack.workspaceDir, isolated);
  assert.equal(cp.lastBatch, 23, 'resume position kept');
  assert.equal(cp.runRef, 'fnd_abcdef');
  const files = fs.readdirSync(isolated).sort();
  assert.deepEqual(files, ['survey-master-strategy.json', 'survey-site-context.json', 'survey-skill-catalog.json']);
});

// ---- persist:false benchmark ------------------------------------------------------------------------------
function benchFixture({ answer }) {
  const root = tmp('kf-bench-');
  const store = memStore();
  const rs = new FoundationResultStore(store);
  const ids = ['keyword:1', 'keyword:2', 'keyword:3', 'keyword:4'];
  const inv = path.join(root, 'inventory.jsonl');
  fs.writeFileSync(inv, ids.map((ref) => JSON.stringify({ ref, phrase: ref, type: 'normal', topic: ref === 'keyword:4' ? { ref: 'topic:8' } : null })).join('\n'));
  const mk = (ref, cls, node, extra = {}) => normalizeSurveyItem({ ref, relevance: 'core', classification: cls, skill_node_id: node, industry_zone: node ? 'core' : undefined, evidence_status: 'sufficient', ...extra }, { ref });
  const baseline = [mk('keyword:1', 'matched', 'n1'), mk('keyword:2', 'matched', 'n2'), mk('keyword:3', 'other', null), mk('keyword:4', 'unclassified', null, { decision: 'quarantine', reason: 'junk' })];
  rs.saveBatch({ runRef: 'fnd_abcdef', batchNo: 7, siteId: 2, expectedIds: ids, items: baseline, startLine: 1, endLine: 4 });
  store.save('site-2', {
    runRef: 'fnd_abcdef', provider: 'opencode', providerKind: 'acp', dataLanguage: 'vi', lastBatch: 9, lastConversationId: 'real-conv',
    modelPin: { model: 'm', thoughtLevel: 'default' },
    snapshot: { dir: root, inventoryPath: inv },
    surveyContext: { runRef: 'fnd_abcdef', siteId: 2, strategy: { version: 3, body: {} }, overview: {}, directions: [], topics: [], skillCatalog: V4_CATALOG, siteContext: {} },
  });
  const calls = [];
  const backend = [];
  const f = new Foundation({
    call: async (...a) => { backend.push(a); return {}; },
    store: () => store,
    dataDir: () => path.join(root, 'data'),
    workspaceDir: (s, l, p, scope) => { const d = path.join(root, 'w', scope ? `${p}-${scope}` : p); return d; },
    getConversation: () => { throw new Error('benchmark must not replay saved run conversations'); },
    listConversations: () => { throw new Error('benchmark must not list run conversations'); },
    runTask: async (r) => { calls.push(r); return { conversationId: 'bench-1', metrics: { totalMs: 2000, firstTokenMs: 1500, toolCalls: 3, usage: { used: 900 } }, text: answer }; },
  });
  return { f, store, rs, calls, backend, root, ids };
}

test('V4 benchmark persist:false: no survey result, sync, ledger or checkpoint change; report compares and lists diffs', async () => {
  const answer = ndjson([
    { ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', evidence_status: 'sufficient' },
    { ref: 'keyword:2', relevance: 'core', classification: 'matched', skill_node_id: 'n9', industry_zone: 'core', evidence_status: 'sufficient' },
    { ref: 'keyword:3', relevance: 'core', classification: 'other', evidence_status: 'sufficient' },
    { ref: 'keyword:4', relevance: 'off_strategy', classification: 'unclassified', evidence_status: 'insufficient', topic_ref: 'topic:5', reason: 'clear fit' },
  ]);
  const { f, store, calls, backend, root } = benchFixture({ answer });
  const before = store.dump();
  const report = await f.benchmark({ siteId: 2, batchNo: 7 });
  assert.equal(store.dump(), before, 'store (checkpoint + local survey results + sync queue) byte-identical');
  assert.equal(backend.length, 0, 'no SEO-OPS call: no sync, no ledger write');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].workspaceScope, 'kf-bench');
  assert.equal(calls[0].kind, 'foundation.survey.benchmark');
  assert.doesNotMatch(calls[0].title, /lô \d/, 'title never matches the run resume replay filter');
  assert.deepEqual(calls[0].sessionConfig, { model: 'm', thoughtLevel: 'default' }, 'same model as the run');
  assert.equal(report.persist, false);
  assert.equal(report.candidate_prompt, 'kf-survey.v4.1');
  assert.deepEqual(report.baseline_prompt, { 'kf-survey.v3': 4 });
  const m = report.comparison.metrics;
  assert.equal(m.coverage, 1);
  assert.equal(m.duplicates, 0);
  assert.equal(m.classification_agreement, 1);
  assert.equal(m.skill_node_agreement, 0.5);
  assert.deepEqual(report.comparison.warnings, ['skill_node_agreement_below_85']);
  assert.equal(report.comparison.differences.quarantine.length, 1);
  assert.equal(report.comparison.differences.topic.length, 1);
  assert.equal(report.timing.requests, 1);
  assert.equal(report.timing.retries, 0);
  assert.equal(report.timing.tool_calls, 3);
  assert.equal(report.timing.context_tokens, 900);
  assert.ok(report.report_path.startsWith(path.join(root, 'data', 'foundation-benchmarks')));
  assert.ok(fs.existsSync(report.report_path));
  assert.ok(!fs.existsSync(path.join(root, 'w', 'opencode-kf-survey')), 'run workspace untouched');
  assert.deepEqual(fs.readdirSync(path.join(root, 'w', 'opencode-kf-bench')).sort(), ['survey-batch-keywords.json', 'survey-master-strategy.json', 'survey-site-context.json', 'survey-skill-catalog.json']);
});

test('V4 benchmark persist:false: failures, duplicates and missing IDs are reported, still nothing persisted', async () => {
  const line = { ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', evidence_status: 'sufficient' };
  const { f, store } = benchFixture({ answer: ndjson([line, line]) });
  const before = store.dump();
  const report = await f.benchmark({ siteId: 2, batchNo: 7 });
  assert.equal(store.dump(), before);
  assert.ok(report.failure);
  assert.ok(report.comparison.warnings.includes('exact_id_coverage_below_100'));
  assert.ok(report.comparison.warnings.includes('duplicate_records'));
  assert.ok(report.timing.requests > 1, 'correction requests are measured as retries');
});

test('V4 benchmark refuses while the survey runs, and without a complete persisted batch', async () => {
  const { f } = benchFixture({ answer: '' });
  f.loops.set('site-2', {});
  await assert.rejects(f.benchmark({ siteId: 2, batchNo: 7 }), /Survey đang chạy/);
  f.loops.clear();
  await assert.rejects(f.benchmark({ siteId: 2, batchNo: 99 }), /chưa có kết quả đầy đủ/);
});

test('compareSurveyResults: thresholds are warnings only', () => {
  const a = normalizeSurveyItem({ ref: 'keyword:1', relevance: 'core', classification: 'other', evidence_status: 'sufficient' });
  const b = normalizeSurveyItem({ ref: 'keyword:1', relevance: 'core', classification: 'outside', evidence_status: 'sufficient' });
  const r = compareSurveyResults([a], [b], ['keyword:1']);
  assert.deepEqual(r.warnings, ['classification_agreement_below_90']);
  assert.equal(r.differences.classification.length, 1);
});

// ---- Workspace + security ---------------------------------------------------------------------------------
const MOCK = path.join(__dirname, 'mock-acp-agent.js');
function harness() {
  const dir = tmp('kf-v4-svc-');
  const contextFetches = [];
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('/context')) { contextFetches.push(url); return { ok: true, json: async () => ({ version: 'v', content_sha256: 'c', files: [] }) }; }
    const body = JSON.parse(init.body);
    const result = {
      initialize: { protocolVersion: '2025-03-26', serverInfo: { name: 'seo-ops' }, connection: { id: 17, name: 'mgr', scopes: ['seo:analysis:read'], read_only: true, account_owner_id: 2, site_id: null } },
      'tools/list': { tools: [{ name: 'seo.site_list' }] },
      'tools/call': { structuredContent: { sites: [{ site_id: 5, domain: 'b.test', status: 'active', primary_language: 'vi', languages: [{ code: 'vi' }] }], connection_site_id: null } },
    }[body.method];
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
  };
  const ldb = new LocalDb(path.join(dir, 'nm.sqlite'));
  const provider = {
    id: 'mock-acp', kind: 'acp', label: 'Mock', billing: 'none',
    detect: async () => ({ available: true, version: 'mock' }),
    availability: async () => ({ status: 'available', version: 'mock' }),
    connect: (_d, policy) => new AcpConnection({ clientInfo: { name: 't', version: '0' }, policy, spawn: () => spawn(process.execPath, [MOCK], { stdio: ['pipe', 'pipe', 'pipe'] }) }),
  };
  const svc = new SessionService({
    settingsStore: { get: () => ({ baseUrl: 'https://seo.test', autoAllowSeoTools: true }), getKey: () => 'secret-key' },
    conversations: new SqliteConversationStore(ldb), localDb: ldb, providers: [provider], workspaceRoot: path.join(dir, 'w'), emit: () => {}, fetchImpl,
  });
  return { svc, dir, ldb, contextFetches };
}

test('V4 workspace: foundation.survey runs in an isolated sibling without skill sync or inherited AGENTS.md; chat still syncs', async () => {
  const { svc, dir, ldb, contextFetches } = harness();
  await svc.connectSeoOps();
  const chatDir = svc.workspaceDir(5, 'vi', 'mock-acp');
  const surveyDir = svc.workspaceDir(5, 'vi', 'mock-acp', 'kf-survey');
  assert.equal(path.dirname(surveyDir), path.dirname(chatDir), 'sibling, not a child of the chat workspace');
  assert.equal(path.basename(surveyDir), 'mock-acp-kf-survey');
  assert.throws(() => svc.workspaceDir(5, 'vi', 'mock-acp', '../x'), /workspace scope/);
  // A leftover instruction file in the isolated folder is removed before the task runs.
  fs.mkdirSync(path.join(surveyDir, 'seo-analysis'), { recursive: true });
  fs.writeFileSync(path.join(surveyDir, 'AGENTS.md'), '# External Agent router');
  fs.mkdirSync(chatDir, { recursive: true });
  fs.writeFileSync(path.join(chatDir, 'AGENTS.md'), '# External Agent router');
  const out = await svc.runTask({
    siteId: 5, dataLanguage: 'vi', provider: 'mock-acp', kind: 'foundation.survey', title: 'Keyword Foundation · lô 1 2',
    prompt: '```manager-task\n{"task":"foundation.survey"}\n```', workspaceScope: 'kf-survey',
    workspaceFiles: [{ path: 'survey-batch-keywords.json', content: '{}' }],
  });
  assert.ok(out.conversationId);
  assert.ok(out.metrics && Number.isFinite(out.metrics.totalMs));
  assert.equal(contextFetches.length, 0, 'no skill package sync for the isolated task');
  assert.ok(!fs.existsSync(path.join(surveyDir, 'AGENTS.md')));
  assert.ok(!fs.existsSync(path.join(surveyDir, 'seo-analysis')));
  assert.ok(fs.existsSync(path.join(surveyDir, 'survey-batch-keywords.json')));
  // No AGENTS.md in any parent folder up to the workspace root (the chat copy is a sibling, never inherited).
  for (let d = path.dirname(surveyDir); d.startsWith(path.join(dir, 'w')); d = path.dirname(d)) {
    assert.ok(!fs.existsSync(path.join(d, 'AGENTS.md')), `no inherited AGENTS.md in ${d}`);
  }
  // Chat / unscoped tasks keep the skill discovery behaviour.
  await svc.runTask({ siteId: 5, dataLanguage: 'vi', provider: 'mock-acp', kind: 'site.probe', title: 'probe', prompt: '```manager-task\n{"task":"site.probe"}\n```' });
  assert.equal(contextFetches.length, 1);
  svc.shutdown();
  ldb.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('V4 security: ACP permission policy unchanged — non SEO-OPS tools (file write, shell) are still rejected', () => {
  const options = [{ optionId: 'a', kind: 'allow_once' }, { optionId: 'r', kind: 'reject_once' }];
  assert.equal(decidePermission({ options, toolCall: { title: 'write', kind: 'edit', rawInput: { path: 'x' } } }, { autoAllowSeoTools: true }).decision, 'reject');
  assert.equal(decidePermission({ options, toolCall: { title: 'bash', kind: 'execute', rawInput: { command: 'rm -rf /' } } }, { autoAllowSeoTools: true }).decision, 'reject');
});

test('compareSurveyResults: Topic is compared on its effective value; Skill Node ids outside the catalog are flagged (benchmark #7)', () => {
  const src = { ref: 'keyword:1', topic: { ref: 'topic:51' } };
  // Older persisted row restates the current Topic; V4 keeps it by omitting topic_ref.
  const baseline = { ...normalizeSurveyItem({ ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'qua-tang-thuong-hieu', industry_zone: 'core', evidence_status: 'sufficient' }), topic_ref: 'topic:51', new_topic: '' };
  const candidate = normalizeSurveyItem({ ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'qua-tang', industry_zone: 'core', evidence_status: 'insufficient' }, src);
  const opts = { currentTopicByRef: { 'keyword:1': 'topic:51' }, catalogNodeIds: ['qua-tang-thuong-hieu'] };
  const r = compareSurveyResults([baseline], [candidate], ['keyword:1'], 0, opts);
  assert.equal(r.metrics.topic_agreement, 1);
  assert.equal(r.differences.topic.length, 0, 'null topic_ref = keep current Topic, not a change');
  assert.equal(r.metrics.skill_node_agreement, 0, 'ids are compared exactly, never by prefix');
  assert.equal(r.metrics.candidate_nodes_not_in_catalog, 1);
  assert.ok(r.warnings.includes('candidate_skill_node_not_in_catalog'));
  // A real Topic move is still reported.
  const moved = normalizeSurveyItem({ ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'qua-tang-thuong-hieu', industry_zone: 'core', evidence_status: 'sufficient', topic_ref: 'topic:7', reason: 'fit' }, src);
  const r2 = compareSurveyResults([baseline], [moved], ['keyword:1'], 0, opts);
  assert.equal(r2.differences.topic.length, 1);
  assert.equal(r2.differences.topic[0].candidate.effective_topic, 'topic:7');
  assert.equal(r2.metrics.skill_node_agreement, 1);
  assert.equal(r2.metrics.candidate_nodes_not_in_catalog, 0);
});

// ---- B-KF-12: Skill Node ID integrity --------------------------------------------------------------------
test('B-KF-12 prompt: exactly one exact-id rule, Early Exit otherwise unchanged', () => {
  const p = surveyPromptV4({ batchNo: 1, expectedIds: ['keyword:1'], keywordCount: 1 });
  const rule = 'skill_node_id must be copied exactly from the id field in survey-skill-catalog.json. Never derive, shorten, translate or generate an ID from the node name.';
  assert.equal(p.split(rule).length - 1, 1);
  assert.match(p, /other: industry-related but no Skill Node covers it → stop searching Skill Nodes/);
});

test('B-KF-12 validator: exact catalog membership; shortened / other-revision ids fail; nullable classes pass', () => {
  const ids = new Set(['qua-tang-doanh-nghiep-su-kien-va-nhan-dien-thuong-hieu', 'vat-lieu']);
  const v = (raw) => validateSurveyItem(normalizeSurveyItem(raw), { catalogNodeIds: ids });
  const base = { ref: 'keyword:1', relevance: 'core', evidence_status: 'sufficient', industry_zone: 'core', classification: 'matched' };
  assert.equal(v({ ...base, skill_node_id: 'qua-tang-doanh-nghiep-su-kien-va-nhan-dien-thuong-hieu' }), null);
  assert.equal(v({ ...base, skill_node_id: 'qua-tang-doanh-nghiep-su-kien-va-nhan-dien' }), 'skill_node_not_in_catalog', 'shortened id');
  assert.equal(v({ ...base, skill_node_id: 'QUA-TANG-DOANH-NGHIEP-SU-KIEN-VA-NHAN-DIEN-THUONG-HIEU' }), 'skill_node_not_in_catalog', 'no case folding');
  assert.equal(v({ ...base, skill_node_id: 'node-from-revision-2' }), 'skill_node_not_in_catalog', 'id of another revision');
  for (const cls of ['other', 'outside', 'unclassified']) {
    assert.equal(v({ ref: 'keyword:2', relevance: 'core', evidence_status: 'insufficient', classification: cls }), null, cls);
  }
  // Historical records (seed / hydration) keep the original check: no catalog option → no membership check.
  assert.equal(validateSurveyItem(normalizeSurveyItem({ ...base, skill_node_id: 'qua-tang-doanh-nghiep-su-kien-va-nhan-dien' })), null);
});

test('B-KF-12 replay: saved benchmark #7-shaped output — all 50 non-catalog ids rejected, only they are retried, nothing invalid persisted', async () => {
  const good = 'qua-tang-doanh-nghiep-su-kien-va-nhan-dien-thuong-hieu';
  const bad = 'qua-tang-doanh-nghiep-su-kien-va-nhan-dien';
  const ids = Array.from({ length: 50 }, (_, i) => `keyword:${9000 + i}`);
  const line = (ref, node) => ({ ref, relevance: 'core', classification: 'matched', skill_node_id: node, industry_zone: 'core', evidence_status: 'insufficient', confidence: 0.7 });
  const store = memStore();
  const rs = new FoundationResultStore(store);
  const asked = [];
  const partialItems = [];
  const f = new Foundation({
    call: async () => ({}), store: () => store, workspaceDir: () => tmp('kf-b12-'),
    runTask: async (r) => {
      const want = JSON.parse(r.workspaceFiles[0].content).expected_keyword_ids;
      asked.push(want.length);
      // First answer: benchmark #7 shape (all shortened). Corrections: half fixed, rest still wrong.
      return { conversationId: `c${asked.length}`, text: ndjson(want.map((ref, i) => line(ref, asked.length === 1 ? bad : (i % 2 ? good : bad)))) };
    },
  });
  const catalog = { catalog_revision: 1, nodes: [{ id: good, name: 'Quà tặng Doanh nghiệp, Sự kiện & Nhận diện', topics: [] }] };
  await assert.rejects(
    f.classify({
      siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 7, expectedIds: ids,
      directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: catalog,
      items: ids.map((ref) => ({ ref, phrase: ref, type: 'normal' })),
      onPartial: ({ items }) => {
        partialItems.push(...items);
        rs.savePartial({ runRef: 'fnd_abcdef', batchNo: 7, siteId: 2, expectedIds: ids, items });
      },
    }),
    (err) => {
      assert.match(err.message, /skill_node_not_in_catalog×\d+/);
      return true;
    },
  );
  assert.equal(asked[0], 50, 'first request: all 50');
  assert.equal(asked[1], 50, 'correction asks again exactly the 50 rejected ids');
  assert.ok(asked.slice(2).every((n) => n <= 15), 'then bounded recovery sub-batches of rejected ids only');
  assert.ok(partialItems.length > 0);
  assert.ok(partialItems.every((it) => it.skill_mapping.skill_node_id === good), 'no invalid id ever reaches local results');
  const q = store.load('syncq.fnd_abcdef');
  assert.ok(q, 'sync queue row exists');
  assert.deepEqual(q.pending, [], 'Deferred Sync queue receives no batch');
  assert.deepEqual(q.partial, [7], 'only a partial (never synced) row');
  const row = rs.getBatch('fnd_abcdef', 7);
  assert.equal(row.sync_status, 'partial');
  assert.ok(row.items.every((it) => it.skill_mapping.skill_node_id === good));
});

test('B-KF-12: unavailable catalog or revision mismatch fails clearly without calling the Provider', async () => {
  let calls = 0;
  const store = memStore();
  const f = new Foundation({ call: async () => ({}), store: () => store, workspaceDir: () => tmp('kf-b12u-'), runTask: async () => { calls += 1; return { conversationId: 'x', text: '' }; } });
  const args = (skillCatalog) => ({ siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 1, expectedIds: ['keyword:1'], directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog, items: [{ ref: 'keyword:1', phrase: 'x' }] });
  await assert.rejects(f.classify(args({ catalog_revision: 1, nodes: [] })), (e) => e.kind === 'unavailable' && /Skill Catalog/.test(e.message));
  await assert.rejects(f.classify(args(null)), (e) => e.kind === 'unavailable');
  store.save('site-2', { pinned_catalog_revision: 1 });
  await assert.rejects(f.classify(args({ catalog_revision: 2, nodes: [{ id: 'n1' }] })), (e) => e.kind === 'rejected' && /revision 2/.test(e.message));
  assert.equal(calls, 0);
});

test('B-KF-12: resume hydration of historical (V3) partial records with a non-catalog id is not broken', async () => {
  const ids = ['keyword:1', 'keyword:2'];
  const legacy = normalizeSurveyItem({ ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'legacy-short-id', industry_zone: 'core', evidence_status: 'sufficient' });
  let asked = null;
  const f = new Foundation({
    call: async () => ({}), store: () => memStore(), workspaceDir: () => tmp('kf-b12h-'),
    runTask: async (r) => { asked = JSON.parse(r.workspaceFiles[0].content).expected_keyword_ids; return { conversationId: 'c', text: ndjson([{ ref: 'keyword:2', relevance: 'core', classification: 'other', evidence_status: 'sufficient' }]) }; },
  });
  const out = await f.classify(classifyArgs(ids, { seedItems: [legacy] }));
  assert.deepEqual(asked, ['keyword:2']);
  assert.deepEqual(out.items[0], legacy, 'historical record kept as persisted (audit reports it; never auto-corrected)');
});

// ---- V4.1 targeted correction (business audit #22) -------------------------------------------------------
const B22_DIR = path.join(__dirname, 'fixtures', 'keyword-foundation-b22');
const B22 = JSON.parse(fs.readFileSync(path.join(B22_DIR, 'batch.json'), 'utf8'));
const B22_TEXT = fs.readFileSync(path.join(B22_DIR, 'v4-output.txt'), 'utf8');

test('V4.1 prompt: Skill scope, Topic for Keywords without a Topic, New Topic signal, explicit expansion — v4 text unchanged', () => {
  const args = { batchNo: 22, expectedIds: ['keyword:1'], keywordCount: 1 };
  const v4 = surveyPromptV4(args);
  const v41 = surveyPromptV4({ ...args, version: 'kf-survey.v4.1' });
  assert.match(v41, /prompt_version: kf-survey\.v4\.1/);
  assert.match(v41, /broad knowledge scope; its ideas are examples, not a closed list/);
  assert.match(v41, /does not need to repeat a node name or one idea: judge its intent, product and subject/);
  assert.match(v41, /Not a default exit for a Keyword the Catalog covers/);
  assert.match(v41, /do not need to prove that every other node fails/);
  assert.match(v41, /Keyword without a Topic: do not skip this step/);
  assert.match(v41, /Do not scan every Topic or look for the nearest one\. No clear mapping → omit topic_ref and move on/);
  assert.match(v41, /already has Topics of the same\s+kind but none for this subject/);
  assert.match(v41, /never create Topics/);
  assert.match(v41, /expansion_candidate: true only when you see a valuable Knowledge Expansion opportunity; other alone is not expansion/);
  assert.match(v41, /brand or navigation anchor stays keep: no forced Skill Node, no quarantine, no expansion by default/);
  // Early Exit, B-KF-12 rule, output contract and Never-nearest rule are kept, each stated once.
  const rule = 'skill_node_id must be copied exactly from the id field in survey-skill-catalog.json.';
  assert.equal(v41.split(rule).length - 1, 1);
  assert.equal(v41.split('Never pick the nearest Skill Node').length - 1, 1);
  assert.equal((v41.match(/manager-task/g) || []).length, 1);
  assert.match(v41, /Fast path is the default/);
  // No audit Keyword, phrase or ref is hardcoded into the prompt.
  for (const banned of ['Hợp Phát', 'tencel', 'ví vải', 'quà tặng', 'keyword:519', 'topic:51']) assert.ok(!v41.includes(banned), banned);
  // v4 stays byte-for-byte what V4 benchmark #7/#22 used (rollback).
  assert.match(v4, /prompt_version: kf-survey\.v4\n/);
  assert.doesNotMatch(v4, /expansion_candidate|broad knowledge scope|same\s+kind/);
  assert.match(v4, /Fast path is the default: a normal Keyword needs steps 1–2 only/);
  assert.ok(v41.length - v4.length < 1400, `v4.1 adds a bounded amount of text (${v41.length - v4.length} chars)`);
});

test('V4.1 normalizer: Other is not an expansion candidate unless the Agent says so; history keeps the old default', () => {
  const other = { ref: 'keyword:2', relevance: 'core', classification: 'other', evidence_status: 'sufficient' };
  const v41 = (raw) => normalizeSurveyItem(raw, null, { otherImpliesExpansion: false }).skill_mapping;
  assert.equal(v41(other).expansion_candidate, undefined);
  assert.equal(v41({ ...other, expansion_candidate: true }).expansion_candidate, true);
  assert.equal(v41({ ...other, expansion_candidate: 'yes' }).expansion_candidate, undefined, 'only an explicit true');
  assert.equal(v41({ ...other, classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', expansion_candidate: true }).expansion_candidate, true);
  // Historical / V3 / V4 behaviour (persisted rows, recovery) is unchanged.
  assert.equal(normalizeSurveyItem(other).skill_mapping.expansion_candidate, true);
  assert.equal(validateSurveyItem(normalizeSurveyItem(other, null, { otherImpliesExpansion: false }), { catalogNodeIds: new Set(['n1']) }), null);
});

test('V4.1 classify: new output keeps Other without default expansion; v4 output still gets it; provenance records v4.1', async () => {
  const ids = ['keyword:1', 'keyword:2', 'keyword:3'];
  const lines = [
    { ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', evidence_status: 'sufficient', confidence: 0.8 },
    { ref: 'keyword:2', relevance: 'core', classification: 'other', evidence_status: 'sufficient', confidence: 0.7 },
    { ref: 'keyword:3', relevance: 'support_expertise', classification: 'other', evidence_status: 'insufficient', confidence: 0.6, expansion_candidate: true, new_topic: 'X', reason: 'gap', opportunity: { evidence_note: 'one sentence' } },
  ];
  const run = async (promptVersion) => {
    let prompt = null;
    const f = new Foundation({ call: async () => ({}), store: () => memStore(), workspaceDir: () => tmp('kf-v41-'), runTask: async (r) => { prompt = r.prompt; return { conversationId: 'c', text: ndjson(lines) }; } });
    return { out: await f.classify(classifyArgs(ids, { promptVersion })), prompt };
  };
  const a = await run('kf-survey.v4.1');
  assert.match(a.prompt, /prompt_version: kf-survey\.v4\.1/);
  assert.equal(a.out.items[1].skill_mapping.expansion_candidate, undefined);
  assert.equal(a.out.items[1].decision, 'keep');
  assert.equal(a.out.items[2].skill_mapping.expansion_candidate, true);
  assert.equal(a.out.promptByRef['keyword:2'], 'kf-survey.v4.1');
  const b = await run('kf-survey.v4');
  assert.match(b.prompt, /prompt_version: kf-survey\.v4\n/);
  assert.equal(b.out.items[1].skill_mapping.expansion_candidate, true, 'v4 rollback keeps the old default');
});

test('V4.1 replay #22: comparator reports co-matched Skill Node agreement and splits Topic mapping from New Topic', () => {
  const source = (ref) => ({ ref, phrase: 'redacted', topic: B22.current_topics[ref] ? { ref: B22.current_topics[ref], name: 'redacted' } : null });
  const cand = recoverSurveyItems(B22_TEXT).map((raw) => normalizeSurveyItem(raw, source(String(raw.ref))));
  const catalog = new Set(B22.catalog_node_ids);
  for (const it of cand) assert.equal(validateSurveyItem(it, { catalogNodeIds: catalog }), null, it.ref);
  const cmp = compareSurveyResults(B22.baseline_items, cand, B22.expected_ids, 0, { currentTopicByRef: B22.current_topics, catalogNodeIds: B22.catalog_node_ids });
  const m = cmp.metrics;
  // Unchanged metrics equal the Owner's report.
  for (const k of ['coverage', 'classification_agreement', 'skill_node_agreement', 'matched_baseline', 'topic_agreement', 'candidate_nodes_not_in_catalog']) assert.equal(m[k], B22.report_metrics[k], k);
  assert.equal(m.co_matched, 32);
  assert.equal(m.skill_node_agreement_co_matched, 1);
  assert.deepEqual(cmp.differences.topic_mapping.map((d) => d.ref), ['keyword:519']);
  assert.deepEqual(cmp.differences.topic_mapping[0], { ref: 'keyword:519', current_topic: null, baseline: 'topic:51', candidate: null, candidate_reason: null });
  assert.deepEqual(cmp.differences.new_topic.map((d) => d.ref).sort(), ['keyword:142', 'keyword:152', 'keyword:154', 'keyword:155', 'keyword:224', 'keyword:296']);
  assert.equal(cmp.differences.topic.length, 7, 'combined list kept for older readers');
  assert.equal(m.topic_mapping_agreement, 0.98);
  assert.equal(m.new_topic_agreement, 0.88);
  assert.equal(cmp.differences.classification.length, 11);
  assert.ok(cmp.differences.classification.every((d) => d.baseline === 'matched' && d.candidate === 'other'));
});

test('V4.1 benchmark report carries compact candidate records (no prose) for offline acceptance checks', async () => {
  const answer = ndjson([
    { ref: 'keyword:1', relevance: 'core', classification: 'matched', skill_node_id: 'n1', industry_zone: 'core', evidence_status: 'sufficient', reason: 'prose' },
    { ref: 'keyword:2', relevance: 'core', classification: 'matched', skill_node_id: 'n2', industry_zone: 'core', evidence_status: 'sufficient' },
    { ref: 'keyword:3', relevance: 'core', classification: 'other', evidence_status: 'sufficient', new_topic: 'T', reason: 'gap', opportunity: { evidence_note: 'x' } },
    { ref: 'keyword:4', relevance: 'core', classification: 'unclassified', evidence_status: 'insufficient', topic_ref: 'topic:5', reason: 'fit' },
  ]);
  const { f } = benchFixture({ answer });
  const report = await f.benchmark({ siteId: 2, batchNo: 7 });
  assert.deepEqual(report.candidate_records.find((r) => r.ref === 'keyword:3'), { ref: 'keyword:3', decision: 'keep', relevance: 'core', classification: 'other', skill_node_id: null, topic_ref: null, new_topic: 'T', expansion_candidate: false });
  assert.equal(report.comparison.metrics.co_matched, 2);
  assert.equal(report.comparison.metrics.skill_node_agreement_co_matched, 1);
  assert.ok(Array.isArray(report.candidate_records));
  assert.equal(report.candidate_records.length, report.comparison.metrics.covered);
  for (const r of report.candidate_records) {
    assert.deepEqual(Object.keys(r).sort(), ['classification', 'decision', 'expansion_candidate', 'new_topic', 'ref', 'relevance', 'skill_node_id', 'topic_ref']);
  }
});

test('V4.1 resume replay: a saved v4.1 answer keeps Other without default expansion; an unnamed/older answer keeps the old default', async () => {
  const replay = async (requestText) => {
    const store = memStore();
    store.save('site-2', { lastBatch: 5, lastConversationId: 'saved-1' });
    let asked = 0;
    const f = new Foundation({
      call: async () => ({}), store: () => store, workspaceDir: () => tmp('kf-v41r-'),
      getConversation: () => ({ id: 'saved-1', messages: [
        { role: 'user', text: requestText },
        { role: 'assistant', text: ndjson([{ ref: 'keyword:1', relevance: 'core', classification: 'other', evidence_status: 'sufficient' }]) },
      ] }),
      runTask: async () => { asked += 1; return { conversationId: 'x', text: '' }; },
    });
    const out = await f.classify(classifyArgs(['keyword:1'], { batchNo: 5 }));
    assert.equal(asked, 0, 'recovered from the saved answer, no Provider call');
    return out.items[0].skill_mapping.expansion_candidate;
  };
  assert.equal(await replay('Native Manager Agent task: foundation.survey.\nsurvey_pipeline: kfopt2 · prompt_version: kf-survey.v4.1\n'), undefined);
  assert.equal(await replay('survey_pipeline: kfopt2 · prompt_version: kf-survey.v4\n'), true);
  assert.equal(await replay('older request without a version line'), true);
});
