'use strict';

/**
 * Agent Run records on this machine: `agent-runs` (the record) and `agent-run-results` (what a tool returned, kept apart
 * so a record stays small). Same record stores as the rest of the Desktop: SQLite, or JSON files when SQLite is missing.
 *
 * A record is written only over the version it was read from. `recordStore.save` replaces whatever is there, so the
 * compare and the write share one transaction. The JSON fallback has none and needs none: both calls are synchronous and
 * one window per profile is the only writer.
 */

const RUN_NS = 'agent-runs';
const RESULT_NS = 'agent-run-results';

class RunStore {
  constructor({ runs, results, tx = null, now = () => new Date() }) {
    this.runs = runs;
    this.results = results;
    this.tx = tx || ((fn) => fn());
    this.now = now;
  }

  load(runId) { return this.runs.load(runId); }

  all() { return this.runs.ids().map((id) => this.runs.load(id)).filter(Boolean); }

  /** Writes `run` when the stored version is still the one it was read from; `run` then carries the new version. */
  save(run) {
    const next = { ...run, row_version: run.row_version + 1, updated_at: this.now().toISOString() };
    this.tx(() => {
      const stored = this.runs.load(run.run_id);
      if ((stored ? stored.row_version : 0) !== run.row_version) {
        throw Object.assign(new Error('Yêu cầu này vừa được cập nhật ở nơi khác. Mở lại rồi thử lần nữa.'), { kind: 'conflict', code: 'row_version' });
      }
      this.runs.save(run.run_id, next);
    });
    run.row_version = next.row_version;
    run.updated_at = next.updated_at;
    return run;
  }

  saveResult(runId, stepId, value) { this.results.save(`${runId}.${stepId}`, value); }

  result(runId, stepId) { return this.results.load(`${runId}.${stepId}`); }
}

/** One RunStore per connection profile (the profile is known only once SEO-OPS is connected). */
function runStores({ product, storeFactory, tx = null, now }) {
  const cache = new Map();
  return (profile) => {
    if (!cache.has(profile)) cache.set(profile, new RunStore({ runs: storeFactory(product, profile, RUN_NS), results: storeFactory(product, profile, RESULT_NS), tx, now }));
    return cache.get(profile);
  };
}

module.exports = { RunStore, runStores, RUN_NS, RESULT_NS };
