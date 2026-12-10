'use strict';

/**
 * Keyword Foundation Opt V2 — inventory snapshot (JSONL) + stable manifest for one run.
 * DB export chunk is independent of reasoning batch size.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_EXPORT_CHUNK = 500;
const INVENTORY_FILE = 'keyword-inventory.jsonl';
const MANIFEST_FILE = 'keyword-inventory.manifest.json';
const SURVEY_PIPELINE = 'kfopt2';
const CLASSIFICATION_POLICY = 'skillmap.nullable.v2';

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function snapshotDir(root, siteId, runRef) {
  const safeRun = String(runRef || 'unknown').replace(/[^\w.-]+/g, '_').slice(0, 80);
  return ensureDir(path.join(root, 'snapshots', `site-${siteId}`, safeRun));
}

function hashLine(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function inventoryIdentityHash(refs) {
  const h = crypto.createHash('sha256');
  for (const ref of refs) h.update(String(ref));
  h.update(`\n${refs.length}`);
  return h.digest('hex');
}

/**
 * Export full authorized inventory via chunked inventory-export calls into one JSONL file.
 * @param {{ call: Function, siteId: number, runRef: string, dataDir: string,
 *           exportChunk?: number, onProgress?: Function, language?: string|null }} opts
 */
async function exportInventorySnapshot(opts) {
  const {
    call, siteId, runRef, dataDir,
    exportChunk = DEFAULT_EXPORT_CHUNK,
    onProgress = null,
    accountOwnerId = null,
    strategyRevision = null,
    catalogRevision = null,
    methodologyVersion = null,
  } = opts;
  const dir = snapshotDir(dataDir, siteId, runRef);
  const inventoryPath = path.join(dir, INVENTORY_FILE);
  const manifestPath = path.join(dir, MANIFEST_FILE);
  const tmpPath = `${inventoryPath}.partial`;

  // Resume partial export if present and manifest incomplete.
  let afterId = null;
  let written = 0;
  const refs = [];
  if (fs.existsSync(manifestPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (prev && prev.complete && prev.run_ref === runRef && fs.existsSync(inventoryPath)) {
        return { ...prev, inventoryPath, manifestPath, reused: true, dir };
      }
      afterId = prev && prev.next_after_id != null ? prev.next_after_id : null;
      written = prev && prev.exported_count ? prev.exported_count : 0;
    } catch { /* rebuild */ }
  }
  if (written === 0 || !fs.existsSync(tmpPath)) {
    fs.writeFileSync(tmpPath, '', 'utf8');
    written = 0;
    afterId = null;
    refs.length = 0;
  } else if (fs.existsSync(tmpPath)) {
    // Rebuild refs from partial file for hash continuity.
    const lines = fs.readFileSync(tmpPath, 'utf8').split('\n').filter(Boolean);
    written = lines.length;
    for (const line of lines) {
      try {
        const row = JSON.parse(line);
        if (row && row.ref) refs.push(row.ref);
      } catch { /* skip bad line */ }
    }
  }

  let inventoryTotal = null;
  let done = false;
  while (!done) {
    // Backend route foundation.inventory-export is GET-only (read-only snapshot). POST → 405 "Use GET."
    const page = await call('inventory-export', 'GET', {
      site_id: siteId,
      run_ref: runRef,
      limit: exportChunk,
      after_id: afterId,
    });
    inventoryTotal = page.inventory_total != null ? page.inventory_total : inventoryTotal;
    const items = Array.isArray(page.items) ? page.items : [];
    if (!items.length) {
      done = true;
      break;
    }
    const chunk = items.map((it) => `${JSON.stringify(it)}\n`).join('');
    fs.appendFileSync(tmpPath, chunk, 'utf8');
    for (const it of items) {
      if (it && it.ref) refs.push(it.ref);
    }
    written += items.length;
    afterId = page.next_after_id != null ? page.next_after_id : (items[items.length - 1] && Number(String(items[items.length - 1].ref).replace(/^keyword:/, '')));
    done = page.done === true;
    const manifestPartial = {
      schema: 'foundation.inventory_snapshot.v1',
      survey_pipeline: SURVEY_PIPELINE,
      classification_policy: CLASSIFICATION_POLICY,
      owner_account_id: accountOwnerId,
      site_id: siteId,
      run_ref: runRef,
      inventory_total: inventoryTotal,
      exported_count: written,
      next_after_id: done ? null : afterId,
      complete: false,
      strategy_revision: strategyRevision,
      skill_catalog_revision: catalogRevision,
      methodology_version: methodologyVersion,
      updated_at: new Date().toISOString(),
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifestPartial, null, 2), 'utf8');
    if (onProgress) onProgress(manifestPartial);
  }

  // Atomic replace + final hash.
  fs.renameSync(tmpPath, inventoryPath);
  const identity = inventoryIdentityHash(refs);
  // Content hash of file for integrity.
  const fileHash = crypto.createHash('sha256').update(fs.readFileSync(inventoryPath)).digest('hex');
  if (inventoryTotal != null && written !== inventoryTotal) {
    throw Object.assign(
      new Error(`Inventory snapshot count mismatch: exported=${written} total=${inventoryTotal}`),
      { kind: 'unsupported' },
    );
  }
  const uniq = new Set(refs);
  if (uniq.size !== refs.length) {
    throw Object.assign(new Error(`Inventory snapshot has duplicate refs (${refs.length - uniq.size})`), { kind: 'unsupported' });
  }
  const manifest = {
    schema: 'foundation.inventory_snapshot.v1',
    survey_pipeline: SURVEY_PIPELINE,
    classification_policy: CLASSIFICATION_POLICY,
    owner_account_id: accountOwnerId,
    site_id: siteId,
    run_ref: runRef,
    inventory_total: inventoryTotal != null ? inventoryTotal : written,
    exported_count: written,
    inventory_identity_hash: identity,
    inventory_file_hash: fileHash,
    inventory_file: INVENTORY_FILE,
    next_after_id: null,
    complete: true,
    strategy_revision: strategyRevision,
    skill_catalog_revision: catalogRevision,
    methodology_version: methodologyVersion,
    export_chunk: exportChunk,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return { ...manifest, inventoryPath, manifestPath, reused: false, dir };
}

/** 1-indexed inclusive line range from JSONL. */
function readJsonlRange(filePath, startLine, endLine) {
  const start = Math.max(1, Number(startLine) || 1);
  const end = Math.max(start, Number(endLine) || start);
  const out = [];
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(64 * 1024);
    let carry = '';
    let lineNo = 0;
    let bytes = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, bytes);
      if (n <= 0) break;
      bytes += n;
      carry += buf.slice(0, n).toString('utf8');
      let idx;
      while ((idx = carry.indexOf('\n')) >= 0) {
        const raw = carry.slice(0, idx);
        carry = carry.slice(idx + 1);
        lineNo += 1;
        if (lineNo < start) continue;
        if (lineNo > end) return out;
        if (raw.trim()) out.push(JSON.parse(raw));
      }
      if (lineNo > end) break;
    }
    if (carry.trim() && lineNo + 1 >= start && lineNo + 1 <= end) {
      out.push(JSON.parse(carry));
    }
  } finally {
    fs.closeSync(fd);
  }
  return out;
}

/** Build bounded batch file content for providers without range-read. */
function buildBoundedBatchPayload({ keywords, expectedIds, startLine, endLine, batchNo }) {
  return {
    batch_no: batchNo,
    start_line: startLine,
    end_line: endLine,
    expected_keyword_ids: expectedIds,
    keyword_count: keywords.length,
    keywords,
  };
}

function loadManifest(dir) {
  const p = path.join(dir, MANIFEST_FILE);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** @returns {Map<string, number>} ref → 1-based line number */
function buildRefLineIndex(inventoryPath) {
  const map = new Map();
  const raw = fs.readFileSync(inventoryPath, 'utf8');
  let lineNo = 0;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    lineNo += 1;
    try {
      const row = JSON.parse(line);
      if (row && row.ref) map.set(String(row.ref), lineNo);
    } catch { /* skip */ }
  }
  return map;
}

/** Resolve min/max line span covering expected refs (contiguous batch preferred). */
function linesForRefs(refIndex, refs) {
  const lines = refs.map((r) => refIndex.get(String(r))).filter((n) => Number.isFinite(n));
  if (!lines.length) return { startLine: null, endLine: null };
  return { startLine: Math.min(...lines), endLine: Math.max(...lines) };
}

module.exports = {
  DEFAULT_EXPORT_CHUNK,
  INVENTORY_FILE,
  MANIFEST_FILE,
  SURVEY_PIPELINE,
  CLASSIFICATION_POLICY,
  snapshotDir,
  exportInventorySnapshot,
  readJsonlRange,
  buildBoundedBatchPayload,
  loadManifest,
  buildRefLineIndex,
  linesForRefs,
  hashLine,
  inventoryIdentityHash,
};
