'use strict';

/**
 * Persist valid Agent survey JSON results in the local SQLite/JsonStore before Server sync.
 * Survives app restart / power loss. Sync retries never re-call the Provider.
 */

const crypto = require('node:crypto');

/** Keys must match JsonStore/SQLite record key charset: [A-Za-z0-9_.-] */
function safeRun(runRef) {
  return String(runRef || 'unknown').replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 80);
}

function batchKey(runRef, batchNo) {
  return `result.${safeRun(runRef)}.b${batchNo}`;
}

function syncQueueKey(runRef) {
  return `syncq.${safeRun(runRef)}`;
}

class FoundationResultStore {
  /** @param {{ load: Function, save: Function, remove?: Function, ids: Function }} store */
  constructor(store) {
    this.store = store;
  }

  saveBatch({
    runRef, batchNo, siteId, expectedIds, items, provider, model, thinking,
    catalogRevision, strategyVersion, classificationPolicy, conversationId, startLine, endLine,
  }) {
    const expected = [...new Set((expectedIds || []).map(String))];
    const got = new Set((items || []).map((it) => String(it.ref)));
    const missing = expected.filter((id) => !got.has(id));
    const extra = [...got].filter((id) => !expected.includes(id));
    if (missing.length || extra.length) {
      const err = new Error(
        `Batch #${batchNo} coverage mismatch — missing=${missing.length} extra=${extra.length}. Không được cắt Keyword để tránh output lớn.`,
      );
      err.kind = 'unsupported';
      err.missing = missing;
      err.extra = extra;
      throw err;
    }
    const idempotencyKey = crypto
      .createHash('sha256')
      .update(`${runRef}|${batchNo}|${expected.slice().sort().join(',')}`)
      .digest('hex')
      .slice(0, 32);
    const row = {
      schema: 'foundation.survey_result.v1',
      run_ref: runRef,
      site_id: siteId,
      batch_no: batchNo,
      expected_ids: expected,
      items,
      provider: provider || null,
      model: model || null,
      thinking: thinking || null,
      catalog_revision: catalogRevision ?? null,
      strategy_version: strategyVersion ?? null,
      classification_policy: classificationPolicy || null,
      conversation_id: conversationId || null,
      start_line: startLine ?? null,
      end_line: endLine ?? null,
      idempotency_key: idempotencyKey,
      sync_status: 'pending',
      sync_attempts: 0,
      sync_error: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    this.store.save(batchKey(runRef, batchNo), row);
    const q = this.store.load(syncQueueKey(runRef)) || { run_ref: runRef, pending: [], synced: [] };
    if (!q.pending.includes(batchNo) && !q.synced.includes(batchNo)) q.pending.push(batchNo);
    q.pending = [...new Set(q.pending)].sort((a, b) => a - b);
    this.store.save(syncQueueKey(runRef), q);
    return row;
  }

  getBatch(runRef, batchNo) {
    return this.store.load(batchKey(runRef, batchNo));
  }

  listPending(runRef) {
    const q = this.store.load(syncQueueKey(runRef)) || { pending: [] };
    return (q.pending || [])
      .map((n) => this.getBatch(runRef, n))
      .filter((r) => r && r.sync_status === 'pending');
  }

  listSynced(runRef) {
    const q = this.store.load(syncQueueKey(runRef)) || { synced: [] };
    return q.synced || [];
  }

  nextBatchNo(runRef, floor = 0) {
    const q = this.store.load(syncQueueKey(runRef)) || { pending: [], synced: [] };
    const known = [...(q.pending || []), ...(q.synced || [])].map(Number).filter(Number.isFinite);
    return Math.max(Number(floor) || 0, 0, ...known) + 1;
  }

  markSynced(runRef, batchNo, serverCoverage = null) {
    const row = this.getBatch(runRef, batchNo);
    if (!row) return null;
    row.sync_status = 'synced';
    row.synced_at = new Date().toISOString();
    row.updated_at = row.synced_at;
    row.sync_error = null;
    row.server_coverage = serverCoverage;
    this.store.save(batchKey(runRef, batchNo), row);
    const q = this.store.load(syncQueueKey(runRef)) || { run_ref: runRef, pending: [], synced: [] };
    q.pending = (q.pending || []).filter((n) => n !== batchNo);
    if (!q.synced.includes(batchNo)) q.synced.push(batchNo);
    q.synced.sort((a, b) => a - b);
    this.store.save(syncQueueKey(runRef), q);
    return row;
  }

  markSyncError(runRef, batchNo, err) {
    const row = this.getBatch(runRef, batchNo);
    if (!row) return null;
    row.sync_status = 'pending';
    row.sync_attempts = (row.sync_attempts || 0) + 1;
    row.sync_error = String(err && err.message ? err.message : err).slice(0, 500);
    row.updated_at = new Date().toISOString();
    this.store.save(batchKey(runRef, batchNo), row);
    return row;
  }

  /** Recover pending local results after restart — never drops valid JSON. */
  recover(runRef) {
    const pending = this.listPending(runRef);
    const synced = this.listSynced(runRef);
    return {
      pending_count: pending.length,
      synced_count: synced.length,
      pending_items: pending.reduce((n, row) => n + (Array.isArray(row.items) ? row.items.length : 0), 0),
      synced_items: synced.reduce((n, batchNo) => {
        const row = this.getBatch(runRef, batchNo);
        return n + (row && Array.isArray(row.items) ? row.items.length : 0);
      }, 0),
      pending_batches: pending.map((p) => p.batch_no),
      evaluated_local: pending.reduce((n, p) => n + (p.items ? p.items.length : 0), 0)
        + synced.reduce((n, batchNo) => {
          const row = this.getBatch(runRef, batchNo);
          return n + (row && row.items ? row.items.length : 0);
        }, 0),
    };
  }

  evaluatedRefs(runRef) {
    const q = this.store.load(syncQueueKey(runRef)) || { pending: [], synced: [] };
    const refs = new Set();
    for (const batchNo of [...(q.pending || []), ...(q.synced || [])]) {
      const row = this.getBatch(runRef, batchNo);
      if (!row || !Array.isArray(row.items)) continue;
      for (const it of row.items) if (it && it.ref) refs.add(String(it.ref));
    }
    return refs;
  }
}

module.exports = {
  FoundationResultStore,
  batchKey,
  syncQueueKey,
};
