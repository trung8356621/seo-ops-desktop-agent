'use strict';

// KF V6 offline end-to-end, Desktop half: the 1168 Keywords of the real site-2 run go through Candidate Groups (as the
// backend builds them) → scripted Group Audit (group / exception / keyword lines, every exception kind) → Group
// Expander → classify() (unchanged V5.2 validation) and produce the exact per-Keyword records that the sync worker
// posts to `propose`. The records are a committed fixture shared with the backend half
// (omnichannel-addons content-projects/tests/Fixtures/kf-v6-e2e-expanded-1168.json, same sha256), which continues
// Ledger → Review → Apply → Verify → Actual Skill Map. No Provider call, temp workspace only.
// Regenerate (only when the contract changes): KF_V6_WRITE_FIXTURE=1 node --test test/foundation-v6-e2e-fixture.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
const { nextGroupAwareBatch } = require('../src/main/adapters/seo-ops/foundation-grouping');

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'kf-v6-candidate-groups-1168.json'), 'utf8'));
const OUT = path.join(__dirname, 'fixtures', 'kf-v6-e2e-expanded-1168.json');
const SHA256 = 'ba873abdec4cfa49a2073070eec3c24f670c3cf7c7136f6b7379073728dfc4c2';
const NODES = FX.catalog.nodes;
const nodeAt = (i) => NODES[i % NODES.length];
const topicOf = (node, k) => (node.topics.length ? node.topics[k % node.topics.length].id : null);
const ndjson = (lines) => '```manager-task\n' + lines.map((l) => JSON.stringify(l)).join('\n') + '\n```';

/** Deterministic Agent: one decision per group, every exception kind, singles of every classification. */
function agent(batch) {
  const lines = [];
  const groupIndex = new Map(FX.groups.map((g, i) => [g.ref, i]));
  for (const g of batch.groups || []) {
    const gi = groupIndex.get(g.group_ref);
    const node = nodeAt(gi);
    const confirmed = [];
    g.members.forEach((ref, i) => {
      const n = Number(ref.split(':')[1]);
      if (n % 23 === 0) {
        lines.push({ type: 'exception', group_ref: g.group_ref, ref, reason_code: 'quarantine', decision: 'quarantine', reason: 'không phù hợp', relevance: 'junk', classification: 'unclassified', evidence_status: 'sufficient', confidence: 0.9 });
      } else if (n % 19 === 0) {
        lines.push({ type: 'exception', group_ref: g.group_ref, ref, reason_code: 'doubt', doubt: true, doubt_reason: 'multiple_nodes', relevance: 'core', classification: 'unclassified', evidence_status: 'insufficient', confidence: 0.4 });
      } else if (i % 7 === 6) {
        const other = nodeAt(gi + 1);
        lines.push({ type: 'exception', group_ref: g.group_ref, ref, reason_code: 'different_node', classification: 'matched', skill_node_id: other.id, industry_zone: 'discovery', catalog_topic_id: topicOf(other, 1) });
      } else if (i % 5 === 4) {
        lines.push({ type: 'exception', group_ref: g.group_ref, ref, reason_code: 'different_catalog_topic', catalog_topic_id: null });
      } else confirmed.push(ref);
    });
    lines.push({
      type: 'group', group_ref: g.group_ref, scope: 'nhóm', relevance: 'core', classification: 'matched', skill_node_id: node.id, industry_zone: 'core',
      catalog_topic_id: gi % 4 === 3 ? null : topicOf(node, gi), evidence_status: 'sufficient', confidence: 0.8, confirmed,
      ...(gi % 5 === 0 ? { topic_ref: 'topic:31', reason: 'cùng phạm vi Website Topic' } : {}),
    });
  }
  const grouped = new Set((batch.groups || []).flatMap((g) => g.members));
  for (const k of batch.keywords) {
    if (grouped.has(k.ref)) continue;
    const n = Number(k.ref.split(':')[1]);
    const node = nodeAt(n);
    const kind = n % 6;
    if (n % 23 === 0) lines.push({ type: 'keyword', ref: k.ref, decision: 'quarantine', reason: 'cắt chữ', quality_tags: ['MALFORMED_TEXT'], relevance: 'junk', classification: 'unclassified', evidence_status: 'sufficient', confidence: 0.9 });
    else if (kind <= 1) lines.push({ type: 'keyword', ref: k.ref, relevance: 'core', classification: 'matched', skill_node_id: node.id, industry_zone: 'core', catalog_topic_id: topicOf(node, n), evidence_status: 'sufficient', confidence: 0.8 });
    else if (kind === 2) lines.push({ type: 'keyword', ref: k.ref, relevance: 'support_expertise', classification: 'matched', skill_node_id: node.id, industry_zone: 'discovery', catalog_topic_id: null, evidence_status: 'sufficient', confidence: 0.7 });
    else if (kind === 3) lines.push({ type: 'keyword', ref: k.ref, relevance: 'peripheral_valuable', classification: 'other', evidence_status: 'sufficient', confidence: 0.6 });
    else lines.push({ type: 'keyword', ref: k.ref, relevance: 'support_traffic', classification: 'unclassified', evidence_status: 'insufficient', confidence: 0.4 });
  }
  return ndjson(lines);
}


test('KF V6 E2E (Desktop half): 1168 Keywords → Candidate Groups → Group Audit → Expander → per-Keyword records (shared fixture)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-v6-e2e-'));
  const store = new Map();
  let requests = 0;
  const f = new Foundation({
    call: async () => ({}),
    store: () => ({ load: (k) => (store.has(k) ? structuredClone(store.get(k)) : null), save: (k, v) => { store.set(k, structuredClone(v)); }, ids: () => [...store.keys()] }),
    workspaceDir: () => { fs.mkdirSync(root, { recursive: true }); return root; },
    runTask: async (r) => { requests += 1; return { conversationId: `c${requests}`, text: agent(JSON.parse(r.workspaceFiles.find((x) => /\.json$/.test(x.path)).content)) }; },
  });
  const topicOfRef = new Map(FX.keywords.map((k) => [k.ref, k.topic]));
  const row = (ref) => ({ ref, phrase: `kw ${ref}`, type: 'normal', ...(topicOfRef.get(ref) ? { topic: { ref: topicOfRef.get(ref), name: 'T' } } : {}) });
  const rows = FX.keywords.map((k) => row(k.ref));
  const items = [];
  const done = new Set();
  let stats = null;
  try {
    for (let batchNo = 1; ; batchNo += 1) {
      const b = nextGroupAwareBatch(rows, { groups: FX.groups, evaluatedRefs: done, size: 50 });
      if (!b.items.length) break;
      const ids = b.items.map((r) => r.ref);
      const res = await f.classify({
        siteId: 2, dataLanguage: 'vi', provider: 'mock', providerKind: 'acp', batchNo, expectedIds: ids, directions: [],
        topics: [{ ref: 'topic:31', name: 'Balo mầm non' }], strategy: { version: 1, body: {} }, siteContext: {}, promptVersion: 'kf-survey.v6',
        groups: FX.groups, tagIds: FX.tag_ids, skillCatalog: FX.catalog, persist: false, items: b.items,
      });
      for (const it of res.items) { items.push(it); done.add(it.ref); }
      stats = stats || {};
      for (const [k, v] of Object.entries(res.groupAudit)) stats[k] = (stats[k] || 0) + v;
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }

  // Integrity at the start of the workflow: every snapshot Keyword exactly once, nothing foreign.
  const refs = items.map((x) => x.ref);
  assert.equal(refs.length, 1168);
  assert.equal(new Set(refs).size, 1168);
  assert.deepEqual([...refs].sort(), FX.keywords.map((k) => k.ref).sort());
  assert.equal(requests, 26, 'one request per batch: Expander accepted every scripted line');
  const by = (pred) => items.filter(pred).length;
  const summary = {
    keywords: items.length,
    group: by((x) => x.mapping_source === 'group'),
    exception: by((x) => x.mapping_source === 'exception'),
    single: by((x) => x.mapping_source === 'single'),
    quarantine: by((x) => x.decision === 'quarantine'),
    doubt: by((x) => x.doubt === true),
    matched_with_catalog_topic: by((x) => x.skill_mapping.classification === 'matched' && x.skill_mapping.catalog_topic_id),
    matched_without_catalog_topic: by((x) => x.skill_mapping.classification === 'matched' && !x.skill_mapping.catalog_topic_id),
    other: by((x) => x.skill_mapping.classification === 'other'),
    topic_proposals: by((x) => x.topic_ref),
    topic_not_propagated: stats.topic_not_propagated,
  };
  for (const x of items) if (x.topic_ref) assert.equal(topicOfRef.get(x.ref), null, 'group Website Topic only for members without a Topic');
  const fixture = { note: 'KF V6 E2E shared fixture — per-Keyword records produced by the Desktop Group Expander from the 1168-Keyword site-2 snapshot (synthetic Agent). Backend half: NativeManagerFoundationWorkflowTest::test_kf_v6_e2e_*.', summary, catalog: FX.catalog, keywords: FX.keywords, items };
  const body = JSON.stringify(fixture);
  const sha = crypto.createHash('sha256').update(body).digest('hex');
  if (process.env.KF_V6_WRITE_FIXTURE === '1') {
    fs.writeFileSync(OUT, body);
    console.log(`fixture written sha256=${sha}`, summary);
    return;
  }
  assert.equal(fs.readFileSync(OUT, 'utf8'), body, 'Expander output drifted from the shared backend fixture: regenerate both halves together');
  assert.equal(sha, SHA256, 'shared fixture identity');
});

test('Manager Review Skill Map shows the V6 direct Catalog Topic mapping and separates "chưa xác định" from "chưa có Keyword"', () => {
  const view = fs.readFileSync(path.join(__dirname, '../src/renderer/views/FoundationView.jsx'), 'utf8');
  assert.match(view, /data-fnd="catalog-topic-direct"/);
  assert.match(view, /Audit gán trực tiếp Catalog Topic \(V6\)/);
  assert.match(view, /n\.catalog_topic_unspecified \|\| n\.without_tag/, 'V5.2 backend (without_tag only) still renders');
  assert.match(view, /Catalog Topic chưa xác định/);
  assert.match(view, /ct\.has_keywords === false/);
  assert.match(view, /chưa có Keyword/);
  assert.ok(!/qua Tag<\/|Keyword tới được Catalog Topic qua Tag/.test(view), 'the official map no longer reads as Tag-only');
});
