'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  exportInventorySnapshot, readJsonlRange, buildRefLineIndex, linesForRefs,
  CLASSIFICATION_POLICY, DEFAULT_EXPORT_CHUNK,
} = require('../src/main/adapters/seo-ops/foundation-snapshot');
const { FoundationResultStore } = require('../src/main/adapters/seo-ops/foundation-result-store');
const { Foundation, BATCH_SIZE, ALLOWED_BATCH_SIZES, surveyBatchState } = require('../src/main/adapters/seo-ops/foundation');
const { JsonStore } = require('../src/main/core/store/json-store');

function memStore() {
  const m = new Map();
  return {
    load: (k) => (m.has(k) ? m.get(k) : null),
    save: (k, v) => { m.set(k, v); },
    remove: (k) => { m.delete(k); },
    ids: () => [...m.keys()],
  };
}

test('kfopt2: export 1153 keywords chunked without duplicates', async () => {
  const total = 1153;
  const all = Array.from({ length: total }, (_, i) => ({ ref: `keyword:${i + 1}`, phrase: `kw ${i + 1}` }));
  let pages = 0;
  const call = async (action, method, data) => {
    assert.equal(action, 'inventory-export');
    assert.equal(method, 'GET', 'inventory-export must use GET (PHP route is read-only)');
    pages += 1;
    const after = data.after_id != null ? Number(data.after_id) : 0;
    const limit = data.limit || DEFAULT_EXPORT_CHUNK;
    const page = all.filter((k) => Number(k.ref.split(':')[1]) > after).slice(0, limit);
    const last = page.length ? Number(page[page.length - 1].ref.split(':')[1]) : null;
    return {
      items: page, inventory_total: total, next_after_id: page.length < limit ? null : last,
      done: page.length < limit, export_chunk: limit,
    };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-snap-'));
  const snap = await exportInventorySnapshot({
    call, siteId: 2, runRef: 'fnd_test_export', dataDir: dir, exportChunk: 500,
  });
  assert.equal(snap.exported_count, 1153);
  assert.equal(snap.inventory_total, 1153);
  assert.ok(snap.inventory_identity_hash);
  assert.ok(pages >= 3);
  const lines = fs.readFileSync(snap.inventoryPath, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1153);
  const refs = lines.map((l) => JSON.parse(l).ref);
  assert.equal(new Set(refs).size, 1153);
  const reused = await exportInventorySnapshot({
    call, siteId: 2, runRef: 'fnd_test_export', dataDir: dir, exportChunk: 500,
  });
  assert.equal(reused.reused, true);
});

test('kfopt2: snapshot range read is exact for batch lines', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-range-'));
  const file = path.join(dir, 'keyword-inventory.jsonl');
  const rows = Array.from({ length: 120 }, (_, i) => ({ ref: `keyword:${i + 1}`, phrase: `p${i + 1}` }));
  fs.writeFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const slice = readJsonlRange(file, 51, 100);
  assert.equal(slice.length, 50);
  assert.equal(slice[0].ref, 'keyword:51');
  assert.equal(slice[49].ref, 'keyword:100');
  const idx = buildRefLineIndex(file);
  const { startLine, endLine } = linesForRefs(idx, ['keyword:51', 'keyword:100']);
  assert.deepEqual({ startLine, endLine }, { startLine: 51, endLine: 100 });
});

test('kfopt2: local result persist + sync retry without Provider', async () => {
  const store = memStore();
  const rs = new FoundationResultStore(store);
  const items = Array.from({ length: 50 }, (_, i) => ({ ref: `keyword:${i + 1}`, decision: 'keep' }));
  rs.saveBatch({
    runRef: 'fnd_x', batchNo: 1, siteId: 2, expectedIds: items.map((x) => x.ref), items,
    provider: 'mock', classificationPolicy: CLASSIFICATION_POLICY,
  });
  assert.equal(rs.listPending('fnd_x').length, 1);
  // Simulate app restart — new store handle, same map
  const rs2 = new FoundationResultStore(store);
  const recovered = rs2.recover('fnd_x');
  assert.equal(recovered.pending_count, 1);
  assert.equal(recovered.evaluated_local, 50);
  rs2.markSynced('fnd_x', 1, { evaluated: 50 });
  assert.equal(rs2.listPending('fnd_x').length, 0);
  assert.deepEqual(rs2.listSynced('fnd_x'), [1]);
});

test('kfopt2: completed counter comes from current-run results while interrupted batch identity is reused', () => {
  const store = memStore();
  const rs = new FoundationResultStore(store);
  for (const batchNo of [2, 3, 5, 6, 7, 8]) {
    const items = [{ ref: `keyword:${batchNo}`, decision: 'keep' }];
    rs.saveBatch({ runRef: 'fnd_counter', batchNo, siteId: 2, expectedIds: items.map((x) => x.ref), items });
    rs.markSynced('fnd_counter', batchNo);
  }
  const resumed = surveyBatchState(rs, 'fnd_counter', { batches: 21, lastBatch: 22 });
  assert.deepEqual(resumed, { completedBatches: 6, batchNo: 22 }, 'stale completed=21 is ignored; unfinished #22 is reused');

  const item22 = [{ ref: 'keyword:22', decision: 'keep' }];
  rs.saveBatch({ runRef: 'fnd_counter', batchNo: 22, siteId: 2, expectedIds: ['keyword:22'], items: item22 });
  const afterPersist = surveyBatchState(rs, 'fnd_counter', { batches: 6, lastBatch: 22 });
  assert.deepEqual(afterPersist, { completedBatches: 7, batchNo: 23 });
  assert.deepEqual(rs.listSynced('fnd_counter'), [2, 3, 5, 6, 7, 8], 'persisted/synced identities are unchanged');
});

test('kfopt2: partial batch survives restart, contributes evaluated refs, but is not completed or syncable', () => {
  const store = memStore();
  const first = new FoundationResultStore(store);
  const expectedIds = Array.from({ length: 50 }, (_, i) => `keyword:${i + 1}`);
  const items = expectedIds.slice(0, 16).map((ref) => ({ ref, decision: 'keep' }));
  first.savePartial({ runRef: 'fnd_partial', batchNo: 23, siteId: 2, expectedIds, items });

  const restarted = new FoundationResultStore(store);
  assert.equal(restarted.recover('fnd_partial').evaluated_local, 16);
  assert.equal(restarted.recover('fnd_partial').partial_items, 16);
  assert.deepEqual(restarted.listPending('fnd_partial'), []);
  assert.equal(restarted.evaluatedRefs('fnd_partial').size, 16);
  assert.equal(restarted.incompleteBatch('fnd_partial').batch_no, 23);
  assert.deepEqual(surveyBatchState(restarted, 'fnd_partial', { batches: 6, lastBatch: 23 }), { completedBatches: 0, batchNo: 23 });

  restarted.savePartial({ runRef: 'fnd_partial', batchNo: 23, siteId: 2, expectedIds, items: [items[0], { ref: 'keyword:17', decision: 'keep' }] });
  assert.equal(restarted.recover('fnd_partial').evaluated_local, 17, 'duplicate ref is merged, not counted twice');
});

test('kfopt2: exact coverage rejects truncated agent output', () => {
  const store = memStore();
  const rs = new FoundationResultStore(store);
  assert.throws(() => rs.saveBatch({
    runRef: 'fnd_y', batchNo: 2, siteId: 2,
    expectedIds: ['keyword:1', 'keyword:2', 'keyword:3'],
    items: [{ ref: 'keyword:1', decision: 'keep' }, { ref: 'keyword:2', decision: 'keep' }],
  }), /coverage mismatch/);
});

test('kfopt2: batch sizes 50/100/200 configurable; default 50', () => {
  assert.deepEqual(ALLOWED_BATCH_SIZES, [50, 100, 200]);
  const f = new Foundation({ call: async () => ({}), runTask: async () => ({}), store: () => memStore() });
  assert.equal(f.resolveBatchSize(100), 100);
  assert.equal(f.resolveBatchSize(200), 200);
  assert.equal(f.resolveBatchSize(75), BATCH_SIZE);
  assert.equal(f.resolveBatchSize(null), BATCH_SIZE);
});

test('kfopt2: power-loss recovery syncs local JSON without Provider re-run', async () => {
  const keywords = 50;
  const all = Array.from({ length: keywords }, (_, i) => ({ ref: `keyword:${i + 1}`, phrase: `balo ${i + 1}` }));
  const ledger = new Map();
  let providerCalls = 0;
  let proposeCalls = 0;
  let batchSeq = 0;
  const call = async (wf, action, method, data) => {
    if (action === 'status' || action === 'start') {
      const done = [...ledger.values()].filter((v) => v === 'evaluated' || v === 'proposed').length;
      return {
        state: 'surveying', run_ref: 'fnd_pow', coverage: { inventory_total: keywords, evaluated: done, pending: keywords - done },
        strategy_init: { can_start_keyword_audit: true, confirmed_version: 1, state: 'confirmed', skill_catalog: { available: true } },
        industry_init: { step0_ready: true, catalog_ready: true }, methodology_version: 'foundation.v06.twostage',
      };
    }
    if (action === 'overview') return { inventory_total: keywords, topics: [], site_context: { company: 'x' }, methodology_version: 'foundation.v06.twostage' };
    if (action === 'site-context') return { company: 'x', seo_targets: { items: [] } };
    if (action === 'strategy') return { active: { version: 1, body: { business_profile: 'x', directions: [{ id: 'd1', name: 'A', status: 'active' }], focus: '', content_scope: '', restrictions: '', core_topics: [] } }, draft: null };
    if (action === 'inventory-export') {
      const after = data.after_id != null ? Number(data.after_id) : 0;
      const page = all.filter((k) => Number(k.ref.split(':')[1]) > after).slice(0, data.limit || 500);
      const last = page.length ? Number(page[page.length - 1].ref.split(':')[1]) : null;
      return { items: page, inventory_total: keywords, next_after_id: page.length < (data.limit || 500) ? null : last, done: page.length < (data.limit || 500) };
    }
    if (action === 'batch') {
      const items = all.filter((k) => !ledger.has(k.ref) || ledger.get(k.ref) === 'retrieved').slice(0, data.size);
      if (items.length) batchSeq += 1;
      for (const k of items) ledger.set(k.ref, 'retrieved');
      return { items, batch_no: items.length ? batchSeq : null, coverage: { inventory_total: keywords, evaluated: [...ledger.values()].filter((v) => v !== 'retrieved').length, pending: keywords - [...ledger.values()].filter((v) => v !== 'retrieved').length }, done: items.length === 0 };
    }
    if (action === 'propose') {
      proposeCalls += 1;
      for (const it of data.items) {
        if (!ledger.has(it.ref) && data.meta && data.meta.auto_retrieve) ledger.set(it.ref, 'retrieved');
        ledger.set(it.ref, 'evaluated');
      }
      const done = [...ledger.values()].filter((v) => v === 'evaluated').length;
      return { counts: {}, coverage: { inventory_total: keywords, evaluated: done, pending: keywords - done } };
    }
    if (action === 'synthesize') return { foundation_summary: 'ok' };
    if (action === 'strategy-save') return { draft: { version: 2, body: data.body || {} } };
    throw new Error(action);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-pow-'));
  const store = new JsonStore(dir);
  // Seed a pending local result as if Provider finished before sync / power loss.
  const rs = new FoundationResultStore(store);
  const items = all.map((k) => ({ ref: k.ref, decision: 'keep', reason: 'r', directions: [] }));
  // Pretend batch handout already happened as batch 1
  batchSeq = 1;
  for (const k of all) ledger.set(k.ref, 'retrieved');
  rs.saveBatch({
    runRef: 'fnd_pow', batchNo: 1, siteId: 9, expectedIds: items.map((i) => i.ref), items,
    provider: 'mock', classificationPolicy: CLASSIFICATION_POLICY,
  });
  store.save('site-9', {
    status: 'interrupted', runRef: 'fnd_pow', phase: 'survey', kind: 'foundation.survey',
    classification_policy: CLASSIFICATION_POLICY, survey_pipeline: 'kfopt2',
  });
  const f = new Foundation({
    call, runTask: async () => { providerCalls += 1; throw new Error('Provider must not run'); },
    store: () => store,
    dataDir: () => path.join(dir, 'data'),
  });
  await f.run({ siteId: 9, dataLanguage: 'vi', provider: 'mock', providerKind: 'api' });
  const wait = async (fn, ms = 8000) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error('timeout');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  await wait(() => f.runnerState(9).status === 'done' || f.runnerState(9).status === 'error');
  assert.equal(providerCalls, 0, 'retry sync must not call Provider');
  assert.ok(proposeCalls >= 1);
  assert.equal([...ledger.values()].filter((v) => v === 'evaluated').length, 50);
  assert.equal(f.runnerState(9).status, 'done');
});

test('kfopt2: preparation failure keeps prior coverage (no 0/0 wipe)', async () => {
  const prior = { inventory_total: 880, retrieved: 800, evaluated: 750, pending: 130, percent: 85 };
  const call = async (_wf, action) => {
    if (action === 'status' || action === 'start') {
      return {
        state: 'surveying', run_ref: 'fnd_keep', coverage: prior,
        strategy_init: { can_start_keyword_audit: true, confirmed_version: 1, state: 'confirmed' },
        industry_init: { step0_ready: true, catalog_ready: true }, methodology_version: 'foundation.v06.twostage',
      };
    }
    if (action === 'overview') return { inventory_total: 880, topics: [], site_context: { company: 'x' }, methodology_version: 'foundation.v06.twostage' };
    if (action === 'site-context') return { company: 'x' };
    if (action === 'strategy') return { active: { version: 1, body: { business_profile: 'x', directions: [{ id: 'd1', name: 'A', status: 'active' }], focus: '', content_scope: '', restrictions: '', core_topics: [] } }, draft: null };
    if (action === 'inventory-export') {
      const err = new Error('Use GET.');
      err.kind = 'rejected';
      err.status = 405;
      throw err;
    }
    throw new Error(action);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-cov-'));
  const store = new JsonStore(dir);
  store.save('site-2', {
    status: 'interrupted', runRef: 'fnd_keep', phase: 'survey', kind: 'foundation.survey',
    classification_policy: CLASSIFICATION_POLICY, survey_pipeline: 'kfopt2',
    coverage: prior, batches: 15, provider: 'openai-codex', providerKind: 'acp',
  });
  const f = new Foundation({
    call, runTask: async () => { throw new Error('Provider must not run'); },
    store: () => store,
    dataDir: () => path.join(dir, 'data'),
  });
  await f.run({ siteId: 2, dataLanguage: 'vi', provider: 'openai-codex', providerKind: 'acp' });
  const wait = async (fn, ms = 5000) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error('timeout');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  await wait(() => f.runnerState(2).status === 'error');
  const cp = f.checkpoint(2);
  assert.equal(cp.status, 'error');
  assert.match(cp.error || '', /Use GET/);
  assert.equal(cp.coverage.evaluated, 750);
  assert.equal(cp.coverage.retrieved, 800);
  assert.equal(cp.provider, 'openai-codex');
  assert.equal(cp.runRef, 'fnd_keep');
});
