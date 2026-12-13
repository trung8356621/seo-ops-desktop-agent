'use strict';

// kf-survey.v6 Semantic-assisted Group Audit — Group Expander unit tests + the real classify() loop with a scripted
// Agent (no Provider call; runTask returns text built from the batch file it was given). Temp workspace only.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GA = require('../src/main/adapters/seo-ops/foundation-group-audit');
const m = require('../src/main/adapters/seo-ops/foundation-mapping-context');
const ctx = require('../src/main/adapters/seo-ops/foundation-context');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
const { nextGroupAwareBatch } = require('../src/main/adapters/seo-ops/foundation-grouping');

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'kf-v6-candidate-groups-1168.json'), 'utf8'));
const V6 = 'kf-survey.v6';
const NODE_A = FX.catalog.nodes[0];
const NODE_B = FX.catalog.nodes[1];

const groupLine = (ref, confirmed, extra = {}) => ({ type: 'group', group_ref: ref, scope: 's', relevance: 'core', classification: 'matched', skill_node_id: NODE_A.id, industry_zone: 'core', catalog_topic_id: NODE_A.topics[0].id, evidence_status: 'sufficient', confidence: 0.8, confirmed, ...extra });
const kwLine = (ref, extra = {}) => ({ type: 'keyword', ref, relevance: 'support_traffic', classification: 'unclassified', evidence_status: 'insufficient', confidence: 0.4, ...extra });
const ndjson = (lines) => '```manager-task\n' + lines.map((l) => JSON.stringify(l)).join('\n') + '\n```';

function memStore() {
  const s = new Map();
  return { load: (k) => (s.has(k) ? structuredClone(s.get(k)) : null), save: (k, v) => { s.set(k, structuredClone(v)); }, ids: () => [...s.keys()] };
}

// ---------------------------------------------------------------- Group Expander (pure)

const G2 = [{ ref: 'cg:0001', intent: 'general', members: ['keyword:1', 'keyword:2', 'keyword:3'] }, { ref: 'cg:0002', intent: 'general', members: ['keyword:4', 'keyword:5'] }];
const expand = (lines, targets = ['keyword:1', 'keyword:2', 'keyword:3', 'keyword:4', 'keyword:5', 'keyword:6'], topics = new Map()) => GA.expandGroupRecords(lines, { requestGroups: GA.groupsForRequest(targets, G2), targetIds: targets, currentTopicByRef: topics });

test('expander: confirmed members get the group decision, exception overrides only its own fields, singles pass through', () => {
  const out = expand([
    groupLine('cg:0001', ['keyword:1', 'keyword:3'], { tag_ids: [7], topic_ref: 'topic:31', reason: 'fits' }),
    { type: 'exception', group_ref: 'cg:0001', ref: 'keyword:2', reason_code: 'different_node', classification: 'matched', skill_node_id: NODE_B.id, industry_zone: 'discovery', catalog_topic_id: null },
    groupLine('cg:0002', ['keyword:4', 'keyword:5']),
    kwLine('keyword:6'),
  ], undefined, new Map([['keyword:3', 'topic:9']]));
  assert.equal(out.invalid.size, 0);
  const by = new Map(out.items.map((x) => [x.ref, x]));
  assert.deepEqual([...by.keys()].sort(), ['keyword:1', 'keyword:2', 'keyword:3', 'keyword:4', 'keyword:5', 'keyword:6']);
  assert.equal(by.get('keyword:1').mapping_source, 'group');
  assert.equal(by.get('keyword:1').group_ref, 'cg:0001');
  assert.equal(by.get('keyword:1').topic_ref, 'topic:31', 'member without a current topic gets the group proposal');
  assert.equal(by.get('keyword:3').topic_ref, undefined, 'member with a current topic keeps it (K19, mapping preserved)');
  assert.equal(out.stats.topic_not_propagated, 1);
  const ex = by.get('keyword:2');
  assert.deepEqual([ex.mapping_source, ex.exception_reason, ex.skill_node_id, ex.industry_zone, ex.catalog_topic_id], ['exception', 'different_node', NODE_B.id, 'discovery', null]);
  assert.deepEqual(ex.tag_ids, [7], 'different_node keeps the group Tags');
  assert.equal(by.get('keyword:6').mapping_source, 'single');
  assert.equal(by.get('keyword:6').type, undefined);
  for (const x of out.items) { assert.equal(x.confirmed, undefined); assert.equal(x.scope, undefined); }
});

test('expander: quarantine / doubt / not_in_scope exceptions inherit nothing from the group', () => {
  const out = expand([
    groupLine('cg:0001', ['keyword:1'], { tag_ids: [7] }),
    { type: 'exception', group_ref: 'cg:0001', ref: 'keyword:2', reason_code: 'quarantine', reason: 'cut', relevance: 'junk', classification: 'unclassified', evidence_status: 'sufficient' },
    { type: 'exception', group_ref: 'cg:0001', ref: 'keyword:3', reason_code: 'doubt', doubt_reason: 'multiple_nodes', relevance: 'core', classification: 'unclassified', evidence_status: 'insufficient' },
  ], ['keyword:1', 'keyword:2', 'keyword:3']);
  const by = new Map(out.items.map((x) => [x.ref, x]));
  assert.equal(by.get('keyword:2').decision, 'quarantine');
  assert.equal(by.get('keyword:2').skill_node_id, undefined);
  assert.equal(by.get('keyword:2').tag_ids, undefined);
  assert.equal(by.get('keyword:3').doubt, true);
  assert.equal(by.get('keyword:3').catalog_topic_id, undefined);
});

test('expander: missing, duplicate, foreign id and exception conflicts are rejected, never guessed', () => {
  const missing = expand([groupLine('cg:0001', ['keyword:1', 'keyword:2'])], ['keyword:1', 'keyword:2', 'keyword:3']);
  assert.equal(missing.invalid.get('keyword:3'), 'group_member_missing');
  assert.equal(missing.items.length, 2, 'confirmed members still expand');

  const foreign = expand([groupLine('cg:0001', ['keyword:1', 'keyword:2', 'keyword:3', 'keyword:4'])]);
  for (const r of ['keyword:1', 'keyword:2', 'keyword:3']) assert.equal(foreign.invalid.get(r), 'group_foreign_ref');
  assert.equal(foreign.items.length, 0, 'a group line naming another group\'s member is not expanded at all');

  const dup = expand([groupLine('cg:0001', ['keyword:1', 'keyword:1', 'keyword:2', 'keyword:3'])]);
  assert.equal(dup.invalid.get('keyword:1'), 'group_duplicate_ref');

  const noList = expand([{ ...groupLine('cg:0001', []), confirmed: undefined }]);
  assert.equal(noList.invalid.get('keyword:2'), 'group_confirmed_missing', 'no implicit "all members"');

  const conflict = expand([
    groupLine('cg:0001', ['keyword:1', 'keyword:2', 'keyword:3']),
    { type: 'exception', group_ref: 'cg:0001', ref: 'keyword:2', reason_code: 'different_tags', tag_ids: [9] },
  ]);
  assert.equal(conflict.invalid.get('keyword:2'), 'exception_conflict');
  assert.ok(!conflict.items.some((x) => x.ref === 'keyword:2'));

  const wrongGroup = expand([groupLine('cg:0001', ['keyword:1', 'keyword:3']), { type: 'exception', group_ref: 'cg:0002', ref: 'keyword:2', reason_code: 'different_tags' }]);
  assert.equal(wrongGroup.invalid.get('keyword:2'), 'exception_foreign_ref');

  const badReason = expand([groupLine('cg:0001', ['keyword:1', 'keyword:3']), { type: 'exception', group_ref: 'cg:0001', ref: 'keyword:2', reason_code: 'because' }]);
  assert.equal(badReason.invalid.get('keyword:2'), 'invalid_exception_reason');

  const twoGroupLines = expand([groupLine('cg:0001', ['keyword:1', 'keyword:2', 'keyword:3']), groupLine('cg:0001', ['keyword:1', 'keyword:2', 'keyword:3'], { relevance: 'support_traffic' })]);
  assert.equal(twoGroupLines.invalid.get('keyword:1'), 'group_conflicting_duplicate');
  const sameTwice = expand([groupLine('cg:0001', ['keyword:1', 'keyword:2', 'keyword:3']), groupLine('cg:0001', ['keyword:1', 'keyword:2', 'keyword:3'])]);
  assert.equal(sameTwice.invalid.size, 0, 'an identical repeat counts once');

  const alsoSingle = expand([groupLine('cg:0001', ['keyword:1', 'keyword:2', 'keyword:3']), kwLine('keyword:2')]);
  assert.equal(alsoSingle.invalid.get('keyword:2'), 'group_record_conflict');

  const unknown = expand([groupLine('cg:0099', ['keyword:1'])], ['keyword:1', 'keyword:2', 'keyword:3']);
  assert.equal(unknown.stats.unknown_group, 1);
  assert.equal(unknown.items.length, 0);
});

test('groupsForRequest: only pending members; a group left with one pending member is answered as a single Keyword', () => {
  const g = GA.groupsForRequest(['keyword:1', 'keyword:2', 'keyword:4'], G2);
  assert.deepEqual([...g.keys()], ['cg:0001']);
  assert.deepEqual(g.get('cg:0001').members, ['keyword:1', 'keyword:2']);
});

test('validateCatalogTopic: Catalog Topic must belong to the record\'s own Skill Node; null is valid', () => {
  const map = GA.catalogTopicNodeMap(FX.catalog.nodes);
  const rec = (sm) => ({ skill_mapping: { classification: 'matched', skill_node_id: NODE_A.id, ...sm } });
  assert.equal(GA.validateCatalogTopic(rec({}), map), null);
  assert.equal(GA.validateCatalogTopic(rec({ catalog_topic_id: NODE_A.topics[1].id }), map), null);
  assert.equal(GA.validateCatalogTopic(rec({ catalog_topic_id: NODE_B.topics[0].id }), map), 'catalog_topic_not_in_node');
  assert.equal(GA.validateCatalogTopic({ skill_mapping: { classification: 'unclassified', catalog_topic_id: NODE_A.topics[0].id } }, map), 'catalog_topic_without_node');
});

test('v6 is the default for new runs; v5.2 remains an explicit rollback and keeps its prompt family checks', () => {
  assert.equal(ctx.SURVEY_PROMPT_DEFAULT, V6);
  assert.equal(ctx.resolveSurveyPromptVersion(null, {}), V6);
  assert.equal(ctx.resolveSurveyPromptVersion(null, { SEOOPS_KF_SURVEY_PROMPT: V6 }), V6);
  for (const fam of [ctx.SURVEY_PROMPT_V5_FAMILY, ctx.SURVEY_PROMPT_K19_FAMILY, ctx.SURVEY_PROMPT_V4_FAMILY]) assert.ok(fam.includes(V6));
  assert.equal(ctx.CONTEXT_PACK_BY_PROMPT[V6], 'keyword-audit.v6');
  const p = m.surveyPromptV6({ batchNo: 3, expectedIds: ['keyword:1'], groupRefs: ['cg:0001'], keywordCount: 1, files: ctx.FILES });
  assert.match(p, /prompt_version: kf-survey\.v6/);
  assert.match(p, /confirmed lists, by exact ref, every member/);
  assert.match(p, /A word such as "may" or "xưởng" alone never decides the Node/);
  assert.match(p, /never derived from a Website Topic or from a Tag/);
  assert.ok(!/new_topic/.test(p), 'K19: no New Topic in v6');
  const v52 = m.surveyPromptV5({ batchNo: 3, expectedIds: ['keyword:1'], keywordCount: 1, files: ctx.FILES, version: 'kf-survey.v5.2' });
  assert.ok(!/catalog_topic_id|group_ref/.test(v52), 'v5.2 prompt untouched');
});

test('Keyword Survey exposes current pinned config separately from the effective new-run V6 config', () => {
  const store = memStore();
  store.save('site-2', { runRef: 'fnd_old', promptPin: 'kf-survey.v5.2', surveyGroups: { policy: 'kf.grouping.hybrid+intent_guard.v1' }, status: 'done' });
  const runner = new Foundation({ store: () => store }).runnerState(2);
  assert.equal(runner.currentRunPrompt, 'kf-survey.v5.2');
  assert.equal(runner.currentGroupingPolicy, 'kf.grouping.hybrid+intent_guard.v1');
  assert.equal(runner.nextRunPrompt, V6);
  assert.equal(runner.nextGroupingPolicy, GA.CANDIDATE_GROUP_POLICY);
  assert.equal(store.load('site-2').promptPin, 'kf-survey.v5.2', 'read-only config display never rewrites the old pin');
  const view = fs.readFileSync(path.join(__dirname, '../src/renderer/views/FoundationView.jsx'), 'utf8');
  assert.match(view, /data-fnd="survey-version-policy"/);
  assert.match(view, /Prompt Version/);
  assert.match(view, /Grouping Policy/);
});

// ---------------------------------------------------------------- classify() with a scripted Agent

/** An Agent that reads the batch file and answers group / exception / keyword lines deterministically. */
function scriptedAgent({ exceptionEvery = 7, mutate = null } = {}) {
  return (batch, n) => {
    const lines = [];
    for (const g of batch.groups || []) {
      const confirmed = [];
      g.members.forEach((ref, i) => {
        if (i % exceptionEvery === exceptionEvery - 1) {
          lines.push({ type: 'exception', group_ref: g.group_ref, ref, reason_code: 'different_node', classification: 'matched', skill_node_id: NODE_B.id, industry_zone: 'discovery', catalog_topic_id: NODE_B.topics[0].id });
        } else confirmed.push(ref);
      });
      lines.push(groupLine(g.group_ref, confirmed, { topic_ref: 'topic:31', reason: 'group fits Website Topic' }));
    }
    const grouped = new Set((batch.groups || []).flatMap((g) => g.members));
    for (const k of batch.keywords) if (!grouped.has(k.ref)) lines.push(kwLine(k.ref));
    return ndjson(mutate ? mutate(lines, n, batch) : lines);
  };
}

function foundationWith(agent, { store = memStore(), conversations = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-v6-'));
  const requests = [];
  const f = new Foundation({
    call: async () => ({}), store: () => store,
    workspaceDir: () => { fs.mkdirSync(root, { recursive: true }); return root; },
    runTask: async (r) => {
      requests.push(r);
      const file = (r.workspaceFiles || []).find((x) => /\.json$/.test(x.path));
      return { conversationId: `c${requests.length}`, text: agent(JSON.parse(file.content), requests.length, r) };
    },
    ...(conversations ? { getConversation: ({ conversationId }) => conversations.get(conversationId) || null, listConversations: () => [] } : {}),
  });
  return { f, requests, root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const TOPIC = new Map(FX.keywords.map((k) => [k.ref, k.topic]));
const row = (ref) => ({ ref, phrase: `kw ${ref}`, type: 'normal', ...(TOPIC.get(ref) ? { topic: { ref: TOPIC.get(ref), name: 'T' } } : {}) });
const classifyArgs = (ids, extra = {}) => ({
  siteId: 2, dataLanguage: 'vi', provider: 'mock', providerKind: 'acp', batchNo: 1, expectedIds: ids, directions: [],
  topics: [{ ref: 'topic:31', name: 'Balo mầm non' }], strategy: { version: 1, body: {} }, siteContext: {}, promptVersion: V6,
  groups: FX.groups, tagIds: FX.tag_ids, skillCatalog: FX.catalog, persist: false, items: ids.map(row), ...extra,
});

test('1168 real-run Keywords: group-aware batches + Group Expander keep every id exactly once, one request per batch', async () => {
  const { f, requests, cleanup } = foundationWith(scriptedAgent());
  try {
    const rows = FX.keywords.map((k) => row(k.ref));
    const done = new Set();
    const all = [];
    let batchNo = 0;
    let groupSplits = 0;
    for (;;) {
      const b = nextGroupAwareBatch(rows, { groups: FX.groups, evaluatedRefs: done, size: 50 });
      if (!b.items.length) break;
      groupSplits += b.split_groups.length;
      batchNo += 1;
      const ids = b.items.map((r) => r.ref);
      const res = await f.classify(classifyArgs(ids, { batchNo }));
      assert.equal(res.items.length, ids.length, `batch ${batchNo}`);
      for (const it of res.items) { all.push(it); done.add(it.ref); }
    }
    assert.equal(groupSplits, 0, 'cap 25 < batch 50: no Candidate Group is split across batches');
    assert.equal(requests.length, batchNo, 'no correction needed: one Provider request per batch');
    const refs = all.map((x) => x.ref);
    assert.equal(refs.length, 1168);
    assert.equal(new Set(refs).size, 1168, 'no duplicate record');
    assert.deepEqual([...refs].sort(), FX.keywords.map((k) => k.ref).sort(), 'no lost and no foreign id');
    const bySource = {};
    for (const x of all) bySource[x.mapping_source] = (bySource[x.mapping_source] || 0) + 1;
    const grouped = FX.groups.reduce((n, g) => n + g.members.length, 0);
    assert.equal(bySource.single, 1168 - grouped);
    assert.equal(bySource.group + bySource.exception, grouped);
    assert.ok(bySource.exception > 0);
    for (const x of all) {
      if (x.mapping_source === 'single') continue;
      assert.match(x.group_ref, /^cg:\d{4}$/);
      const own = x.mapping_source === 'exception' ? NODE_B : NODE_A;
      assert.equal(x.skill_mapping.skill_node_id, own.id);
      assert.equal(x.skill_mapping.catalog_topic_id, own.topics[0].id, 'Catalog Topic carried to the per-Keyword record');
      if (TOPIC.get(x.ref)) assert.equal(x.topic_ref, null, 'a member with a current Website Topic never gets the group Topic');
      else if (x.mapping_source === 'group') assert.equal(x.topic_ref, 'topic:31');
    }
    // What the Agent saw: groups with candidates block, members restricted to the batch, group_ref on rows.
    const first = JSON.parse(requests[0].workspaceFiles[0].content);
    assert.ok(first.groups.length > 0);
    for (const g of first.groups) for (const r of g.members) assert.ok(first.expected_keyword_ids.includes(r));
    assert.match(requests[0].prompt, /expected_group_refs: \["cg:/);
  } finally { cleanup(); }
});

test('partial output → correction asks again only the rejected members, with the exact Expander reason; result complete', async () => {
  const g = FX.groups.find((x) => x.members.length >= 4);
  const h = FX.groups.find((x) => x !== g && x.members.length >= 2);
  const ids = [...g.members, ...h.members, FX.keywords.find((k) => !FX.groups.some((x) => x.members.includes(k.ref))).ref];
  const { f, requests, cleanup } = foundationWith(scriptedAgent({
    exceptionEvery: 1000,
    mutate: (lines, n) => {
      if (n !== 1) return lines;
      return lines.map((l) => {
        if (l.type === 'group' && l.group_ref === g.ref) return { ...l, confirmed: l.confirmed.slice(1) }; // first member dropped
        if (l.type === 'group' && l.group_ref === h.ref) return { ...l, confirmed: [...l.confirmed, g.members[0]] }; // foreign id
        return l;
      });
    },
  }));
  try {
    const res = await f.classify(classifyArgs(ids));
    assert.equal(res.items.length, ids.length);
    assert.equal(new Set(res.items.map((x) => x.ref)).size, ids.length);
    assert.equal(requests.length, 2, 'one correction request');
    const p = requests[1].prompt;
    assert.match(p, new RegExp(`${g.members[0]}: group_member_missing`));
    assert.match(p, new RegExp(`${h.members[0]}: group_foreign_ref`));
    const second = JSON.parse(requests[1].workspaceFiles[0].content);
    const asked = second.expected_keyword_ids;
    assert.deepEqual([...asked].sort(), [g.members[0], ...h.members].sort(), 'confirmed members of the valid group are not asked again');
    assert.deepEqual(second.groups.map((x) => x.group_ref), [h.ref], 'the lone pending member of g is a single Keyword now');
    assert.equal(res.groupAudit.group_member_missing, 1);
    assert.ok(res.groupAudit.foreign_ref >= 1);
  } finally { cleanup(); }
});

test('resume: a saved v6 answer is replayed through the same Expander without calling the Provider', async () => {
  const g = FX.groups[0];
  const ids = [...g.members];
  const answer = scriptedAgent()({ groups: [{ group_ref: g.ref, members: g.members }], keywords: ids.map((r) => ({ ref: r })) });
  const store = memStore();
  const conversations = new Map([['saved-1', { id: 'saved-1', messages: [
    { role: 'user', text: `Native Manager Agent task: foundation.survey.\nsurvey_pipeline: kfopt3 · prompt_version: ${V6}` },
    { role: 'assistant', text: answer },
  ] }]]);
  const { f, requests, cleanup } = foundationWith(() => { throw new Error('Provider must not be called'); }, { store, conversations });
  try {
    f.saveCheckpoint(2, { lastBatch: 1, lastConversationId: 'saved-1' });
    const res = await f.classify(classifyArgs(ids, { persist: true }));
    assert.equal(requests.length, 0);
    assert.equal(res.recovered, true);
    assert.deepEqual(res.items.map((x) => x.ref), ids);
    assert.ok(res.items.every((x) => x.group_ref === g.ref));
  } finally { cleanup(); }
});

test('seeded partial batch (resume after crash): accepted records are kept, only the rest is asked', async () => {
  const g = FX.groups.find((x) => x.members.length >= 3);
  const ids = [...g.members];
  const { f, requests, cleanup } = foundationWith(scriptedAgent({ exceptionEvery: 1000 }));
  try {
    const first = await f.classify(classifyArgs(ids));
    const seed = first.items.slice(0, ids.length - 2);
    const res = await f.classify(classifyArgs(ids, { seedItems: seed }));
    assert.equal(res.items.length, ids.length);
    const asked = JSON.parse(requests[1].workspaceFiles[0].content);
    assert.deepEqual(asked.expected_keyword_ids, ids.slice(-2));
    assert.deepEqual(asked.groups[0].members, ids.slice(-2), 'the group is re-asked with its pending members only');
  } finally { cleanup(); }
});

test('quota notice stops a v6 batch at once (B-KF-20 unchanged), nothing accepted from the notice', async () => {
  const ids = [...FX.groups[0].members];
  const { f, requests, cleanup } = foundationWith(() => '\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 13h8m34s.\n');
  try {
    await assert.rejects(f.classify(classifyArgs(ids)), (err) => err.kind === 'provider_quota_exhausted' && err.partialItems.length === 0);
    assert.equal(requests.length, 1);
  } finally { cleanup(); }
});

test('Catalog Topic of another Node is a per-record correction, never moved; v5.2 output with the same field is not affected', async () => {
  const g = FX.groups[0];
  const ids = [...g.members];
  const { f, requests, cleanup } = foundationWith(scriptedAgent({
    exceptionEvery: 1000,
    mutate: (lines, n) => (n === 1 ? lines.map((l) => (l.type === 'group' ? { ...l, catalog_topic_id: NODE_B.topics[0].id } : l)) : lines),
  }));
  try {
    const res = await f.classify(classifyArgs(ids));
    assert.equal(requests.length, 2);
    assert.match(requests[1].prompt, /catalog_topic_not_in_node — catalog_topic_id must be copied exactly from the topics of the chosen Skill Node/);
    assert.ok(res.items.every((x) => x.skill_mapping.catalog_topic_id === NODE_A.topics[0].id));
  } finally { cleanup(); }
});

test('V5.2 → new V6: Candidate V2 cache is exact by site/run/inventory/policy; resume reuses it', async () => {
  const calls = [];
  const store = memStore();
  const rows = [{ ref: 'keyword:1' }, { ref: 'keyword:2' }, { ref: 'keyword:9' }];
  const v2 = {
    run_ref: 'fnd_a', policy: GA.CANDIDATE_GROUP_POLICY, cap: 25, keywords: 3,
    groups: [{ ...FX.groups[0], ref: 'cg:0001', members: ['keyword:1', 'keyword:2'], size: 2 }],
    singletons: { 'keyword:9': { intent: 'general' } }, group_count: 1, grouped_keywords: 2, singleton_count: 1, decision_units: 2,
  };
  const f = new Foundation({
    store: () => store,
    call: async (workflow, action, method, body) => { calls.push(body); return body.policy ? v2 : { policy: 'kf.grouping.hybrid+intent_guard.v1', groups: [{ ref: 'g1', members: ['keyword:1', 'keyword:2'] }] }; },
  });
  const v1 = await f.loadSurveyGroups(2, 'fnd_a', 'vi', 'kf-survey.v5.2');
  assert.equal(calls[0].policy, undefined, 'v5.2 request is byte-identical to before');
  assert.equal(v1[0].ref, 'g1');
  assert.deepEqual(await f.loadSurveyGroups(2, 'fnd_a', 'vi', 'kf-survey.v5.2'), v1);
  assert.equal(calls.length, 1, 'v1 cached per run');
  const got = await f.loadSurveyGroups(2, 'fnd_a', 'vi', V6, { revision: 'inv-a', rows });
  assert.equal(calls[1].policy, GA.CANDIDATE_GROUP_POLICY, 'cached v1 groups are not reused for v6');
  assert.equal(got[0].ref, 'cg:0001');
  assert.deepEqual(f.checkpoint(2).surveyGroups.singletons, { 'keyword:9': { intent: 'general' } });
  assert.equal(f.checkpoint(2).surveyGroups.site_id, 2);
  assert.equal(f.checkpoint(2).surveyGroups.inventory_revision, 'inv-a');
  await f.loadSurveyGroups(2, 'fnd_a', 'vi', V6, { revision: 'inv-a', rows });
  assert.equal(calls.length, 2, 'v2 cached per run');
  await f.loadSurveyGroups(2, 'fnd_a', 'vi', V6, { revision: 'inv-b', rows });
  assert.equal(calls.length, 3, 'inventory revision drift recomputes Candidate V2');
});

test('V6 fail-closed: website/cache mismatch, Semantic error and wrong policy stop before Provider', async () => {
  const rows = [{ ref: 'keyword:1' }, { ref: 'keyword:2' }];
  const valid = { run_ref: 'fnd_b', policy: GA.CANDIDATE_GROUP_POLICY, cap: 25, keywords: 2,
    groups: [{ ref: 'cg:0001', members: ['keyword:1', 'keyword:2'], size: 2 }], singletons: {},
    group_count: 1, grouped_keywords: 2, singleton_count: 0, decision_units: 1 };
  const store = memStore();
  store.save('site-3', { surveyGroups: { site_id: 2, run_ref: 'fnd_b', inventory_revision: 'inv', policy: GA.CANDIDATE_GROUP_POLICY, groups: [{ ref: 'stale' }] } });
  let calls = 0;
  const good = new Foundation({ store: () => store, call: async () => { calls++; return valid; } });
  assert.equal((await good.loadSurveyGroups(3, 'fnd_b', 'vi', V6, { revision: 'inv', rows }))[0].ref, 'cg:0001');
  assert.equal(calls, 1, 'cache from another website is never reused');

  const broken = new Foundation({ store: () => memStore(), call: async () => { throw new Error('Semantic offline'); } });
  await assert.rejects(broken.loadSurveyGroups(2, 'fnd_b', 'vi', V6, { revision: 'inv', rows }), /không fallback V1\/ID batching/);
  const wrong = new Foundation({ store: () => memStore(), call: async () => ({ ...valid, policy: 'kf.grouping.hybrid+intent_guard.v1' }) });
  await assert.rejects(wrong.loadSurveyGroups(2, 'fnd_b', 'vi', V6, { revision: 'inv', rows }), /Grouping policy mismatch/);
});

test('Owner regression: new V6 run never displays the previous run V1 groups; grouping state is per run', async () => {
  const store = memStore();
  // Live checkpoint shape seen 2026-12-13 (site 2): new V6 run, surveyGroups still from the previous V5.2 run.
  store.save('site-2', { runRef: 'fnd_new', promptPin: V6, surveyPromptVersion: V6, status: 'error',
    surveyGroups: { run_ref: 'fnd_old', policy: 'kf.grouping.hybrid+intent_guard.v1', groups: [{ ref: 'g1' }] },
    grouping: { run_ref: 'fnd_new', policy: GA.CANDIDATE_GROUP_POLICY, status: 'failed', error: 'timeout' } });
  const f = new Foundation({ store: () => store });
  let r = f.runnerState(2);
  assert.equal(r.currentGroupingPolicy, null, 'V1 groups of another run are not current');
  assert.equal(r.currentGrouping.policy, GA.CANDIDATE_GROUP_POLICY);
  assert.equal(r.currentGrouping.status, 'failed');

  store.save('site-2', { ...store.load('site-2'), grouping: null, status: 'interrupted' });
  assert.equal(f.runnerState(2).currentGrouping.status, 'pending', 'V6 without groups yet = prepared before Provider, never V1');

  // Preparing state is visible while the Semantic call is in flight; ready + pinned to the run afterwards.
  const rows = [{ ref: 'keyword:1' }, { ref: 'keyword:2' }];
  const v2 = { run_ref: 'fnd_new', policy: GA.CANDIDATE_GROUP_POLICY, cap: 25, keywords: 2,
    groups: [{ ref: 'cg:0001', members: ['keyword:1', 'keyword:2'], size: 2 }], singletons: {},
    group_count: 1, grouped_keywords: 2, singleton_count: 0, decision_units: 1 };
  let seenDuringCall = null;
  const g = new Foundation({ store: () => store, call: async () => { seenDuringCall = store.load('site-2').grouping; return v2; } });
  g.loops.set(g.key(2), {});
  await g.loadSurveyGroups(2, 'fnd_new', 'vi', V6, { revision: 'inv', rows });
  assert.equal(seenDuringCall.status, 'preparing');
  assert.equal(seenDuringCall.run_ref, 'fnd_new');
  r = g.runnerState(2);
  assert.equal(r.currentGroupingPolicy, GA.CANDIDATE_GROUP_POLICY);
  assert.deepEqual([r.currentGrouping.status, r.currentGrouping.groups], ['ready', 1]);
  assert.equal(store.load('site-2').surveyGroups.run_ref, 'fnd_new');
  assert.equal(store.load('site-2').grouping.status, 'ready');

  const view = fs.readFileSync(path.join(__dirname, '../src/renderer/views/FoundationView.jsx'), 'utf8');
  assert.match(view, /data-fnd="current-grouping"/);
  assert.match(view, /đang chuẩn bị Candidate Groups/);
});

test('New run starts clean: previous run groups, grouping state and batch counter are not inherited', async () => {
  const store = memStore();
  store.save('site-2', { runRef: 'fnd_old', promptPin: 'kf-survey.v5.2', status: 'done', lastBatch: 116, batches: 116,
    surveyGroups: { run_ref: 'fnd_old', policy: 'kf.grouping.hybrid+intent_guard.v1', groups: [{ ref: 'g1' }] } });
  const calls = [];
  const f = new Foundation({
    store: () => store,
    call: async (wf, action) => {
      calls.push(action);
      if (action === 'status') return { state: 'surveying', run_ref: 'fnd_old', strategy_init: { can_start_keyword_audit: true }, coverage: { inventory_total: 1, pending: 1 } };
      if (action === 'tags-status') return { ready: true };
      if (action === 'start') return { run_ref: 'fnd_new', coverage: { inventory_total: 1, pending: 1 } };
      throw Object.assign(new Error('stop after init'), { kind: 'rejected' });
    },
    runTask: async () => { throw new Error('Provider must not be called'); },
  });
  f.loop = async () => {}; // checkpoint initialization only
  await f.run({ siteId: 2, dataLanguage: 'vi', provider: 'p', providerKind: 'acp', restart: true }).catch(() => {});
  const cp = store.load('site-2');
  assert.equal(cp.runRef, 'fnd_new', `run init reached start: ${JSON.stringify(calls)}`);
  assert.equal(cp.surveyGroups, null);
  assert.equal(cp.grouping, null);
  assert.equal(cp.lastBatch, null);
  assert.equal(cp.batches, 0);
});
