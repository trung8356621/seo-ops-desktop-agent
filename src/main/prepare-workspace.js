'use strict';

/**
 * Prepare Owner workspace (read only).
 *
 * One aggregated view over every website the connection can access, grouped by industry cluster and independent of
 * the global website selector. It only composes reads the Desktop already makes elsewhere:
 *   - industry.overview()      → clusters (industries) with their websites, plus unbound / incomplete bindings
 *   - industry.summary(key)    → shared Industry Context state and per-site Direction / criteria
 *   - marketResearch.clusters() → Step 1.5 state per cluster (snapshot, open session, gate)
 *   - foundation.status(site)  → per-site Strategy / Keyword Foundation lifecycle (same source as the lifecycle gate)
 * Nothing is written and nothing is cached beyond the adapters' own caches. Every read fails on its own: a failed
 * cell is reported as unavailable and never turned into a lock or a PASS.
 *
 * Production runs php-fpm with few workers, so per-site reads use a small concurrency limit.
 */

const { composeWorkspace, clusterList, compactStatus, compactSummary, compactResearchCluster } = require('../shared/prepare-sources');

const errInfo = (e) => ({ kind: (e && (e.kind || e.code)) || 'error', message: String((e && e.message) || e).slice(0, 300) });

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

class PrepareWorkspace {
  /** Adapters may be given as values or as functions (resolved per call: the manager connects after start-up). */
  constructor({ industry = null, foundation = null, marketResearch = null, concurrency = 2, now = () => Date.now() } = {}) {
    this.deps = { industry, foundation, marketResearch };
    this.concurrency = concurrency;
    this.now = now;
  }

  dep(name) { const d = this.deps[name]; return typeof d === 'function' ? d() : d; }
  get industry() { return this.dep('industry'); }
  get foundation() { return this.dep('foundation'); }
  get marketResearch() { return this.dep('marketResearch'); }

  /**
   * @param {{ sites: Array<{ id: number, label?: string }> }} opts  the websites the connection can access
   */
  async workspace({ sites = [], fresh = false, onSite = null } = {}) {
    const accessible = sites.map((s) => ({ id: Number(s.id), label: s.label || null })).filter((s) => Number.isInteger(s.id));
    const read = async (fn) => { try { return { status: 'ready', data: await fn() }; } catch (e) { return { status: 'error', data: null, ...errInfo(e) }; } };
    const [overview, research] = await Promise.all([
      read(() => (this.industry ? this.industry.overview() : {})),
      read(() => { if (!this.marketResearch) throw Object.assign(new Error('Market Research không khả dụng.'), { kind: 'unsupported' }); return this.marketResearch.clusters(); }),
    ]);

    // Shared Industry Context per cluster (one summary read per cluster).
    const summaries = {};
    await mapLimit(clusterList(overview, research), this.concurrency, async (ind) => {
      summaries[ind.key] = await read(() => { if (!this.industry) throw Object.assign(new Error('Industry Context không khả dụng.'), { kind: 'unsupported' }); return this.industry.summary(ind.key); });
    });

    // Per-site lifecycle (Strategy, Keyword Foundation).
    const statuses = {};
    await mapLimit(accessible, this.concurrency, async (s) => {
      const e = await read(() => { if (!this.foundation) throw Object.assign(new Error('Keyword Foundation không khả dụng.'), { kind: 'unsupported' }); return this.foundation.status(s.id, { fresh }); });
      statuses[s.id] = e;
      // Progress for the Overview: each website's state as soon as it arrives (loading is never shown as a lock).
      if (onSite) { try { onSite({ site_id: s.id, label: s.label, ...(e.status === 'ready' ? { status: compactStatus(e.data) } : { error: { kind: e.kind, message: e.message } }) }); } catch { /* progress only */ } }
    });
    return composeWorkspace({ sites: accessible, overview, summaries, research, statuses, now: this.now() });
  }
}

module.exports = { PrepareWorkspace, compactStatus, compactSummary, compactResearchCluster, mapLimit };
