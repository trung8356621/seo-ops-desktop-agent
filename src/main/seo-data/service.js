'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseFile } = require('./parse');
const { DATASET_TYPES, VENDORS, VENDOR_BY_ID, importToolId, vendorCapabilities } = require('./profiles');
const N = require('./normalize');

/**
 * Manual SEO data import (main process, Electron-free).
 *
 * Flow: pick a file (main-process dialog; the renderer never sees the path) → analyze (parse, refuse
 * credential/browser-state content, drop sensitive columns, detect vendor + dataset type, propose mapping,
 * guess collection date and domain, check duplicates) → preview the mapping → commit (validate, normalize,
 * duplicate policy) → stored per SEO-OPS account and website with import history.
 *
 * Imported datasets are snapshots: the skill tool registry sees them as `import.<vendor>` tools with
 * `data.mode: 'snapshot'` and the collection date as `as_of`.
 */

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const PENDING_TTL_MS = 30 * 60 * 1000;
const DAY = 86400000;
const ID = /^ds_[a-f0-9]{20}$/;

const err = (code, message, extra = {}) => Object.assign(new Error(message), { code, kind: extra.kind || 'unsupported', ...extra });

function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

function freshness(collectedAt, type, now) {
  if (!collectedAt) return { status: 'unknown', age_days: null, max_age_days: DATASET_TYPES[type].max_age_days };
  const age = Math.max(0, Math.floor((now - Date.parse(`${collectedAt}T00:00:00Z`)) / DAY));
  const max = DATASET_TYPES[type].max_age_days;
  return { status: age <= max ? 'fresh' : 'stale', age_days: age, max_age_days: max };
}

class SeoDataService {
  /**
   * @param {object} o
   * @param {string} o.rootDir storage root (one folder per account)
   * @param {() => string} o.accountKey current SEO-OPS account namespace ('local' when signed out)
   * @param {() => Promise<string|null>} [o.pickPath] main-process file dialog
   * @param {(e: object) => void} [o.emit]
   * @param {() => number} [o.now]
   */
  constructor({ rootDir, accountKey, pickPath = null, emit = () => {}, now = () => Date.now() }) {
    this.rootDir = rootDir;
    this.accountKey = accountKey || (() => 'local');
    this.pickPath = pickPath;
    this.emit = emit;
    this.now = now;
    this.pending = new Map();
    this.cache = new Map();
  }

  dir() {
    const key = String(this.accountKey() || 'local').replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'local';
    return path.join(this.rootDir, key);
  }

  index() {
    const file = path.join(this.dir(), 'index.json');
    const c = this.cache.get(file);
    if (c) return c;
    const v = readJson(file, { datasets: [], history: [] });
    v.datasets = Array.isArray(v.datasets) ? v.datasets : [];
    v.history = Array.isArray(v.history) ? v.history : [];
    this.cache.set(file, v);
    return v;
  }

  saveIndex(v) {
    const file = path.join(this.dir(), 'index.json');
    v.history = v.history.slice(-500);
    writeJson(file, v);
    this.cache.set(file, v);
  }

  record(v, entry) { v.history.push({ id: `h_${crypto.randomBytes(6).toString('hex')}`, at: new Date(this.now()).toISOString(), ...entry }); }

  // ---------------------------------------------------------------------------------------------
  // catalog for the UI
  // ---------------------------------------------------------------------------------------------

  catalog() {
    return {
      types: Object.entries(DATASET_TYPES).map(([id, t]) => ({
        id, label: t.label, description: t.description, required: t.required, any_of: t.anyOf || [], key: t.key, max_age_days: t.max_age_days,
        fields: Object.entries(t.fields).map(([f, d]) => ({ id: f, type: d.type, required: t.required.includes(f) })),
        capabilities: Object.entries(t.capabilities).map(([cap, need]) => ({ capability: cap, fields: need })),
      })),
      vendors: VENDORS.map((v) => ({ id: v.id, name: v.name, types: v.types, tool_id: importToolId(v.id), catalog_tool: v.catalog_tool, capabilities: vendorCapabilities(v) })),
      limits: { max_file_mb: MAX_FILE_BYTES / 1024 / 1024, formats: ['CSV', 'TSV', 'JSON', 'JSON Lines'] },
    };
  }

  // ---------------------------------------------------------------------------------------------
  // import flow
  // ---------------------------------------------------------------------------------------------

  async pick() {
    if (!this.pickPath) throw err('UNSUPPORTED', 'Không mở được hộp thoại chọn file.');
    const file = await this.pickPath();
    if (!file) return { cancelled: true };
    return this.analyzePath(file);
  }

  analyzePath(file) {
    const st = fs.statSync(file);
    if (!st.isFile()) throw err('NOT_FILE', 'Không phải file.');
    if (st.size > MAX_FILE_BYTES) throw err('FILE_TOO_LARGE', `File lớn hơn ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    return this.analyze({ buffer: fs.readFileSync(file), name: path.basename(file), mtime: st.mtime.toISOString().slice(0, 10) });
  }

  /** Parse and detect. Keeps the parsed rows in memory under a token for the next steps. */
  analyze({ buffer, name, mtime = null }) {
    if (!buffer || !buffer.length) throw err('EMPTY_FILE', 'File rỗng.');
    if (buffer.length > MAX_FILE_BYTES) throw err('FILE_TOO_LARGE', `File lớn hơn ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    const fileName = String(name || 'import').replace(/[\\/]/g, '_').slice(0, 200);
    let parsed;
    try { parsed = parseFile(buffer, fileName); } catch (e) { throw err(e.code || 'PARSE_FAILED', e.message, { reason: e.reason }); }
    const dropped = N.sensitiveColumns(parsed.columns);
    const columns = parsed.columns.filter((c) => !dropped.includes(c));
    const rows = dropped.length ? parsed.rows.map((r) => { const o = { ...r }; for (const c of dropped) delete o[c]; return o; }) : parsed.rows;
    if (!rows.length || !columns.length) throw err('NO_ROWS', 'Không tìm thấy dòng dữ liệu nào trong file.');
    const detection = N.detect({ columns, envelope: parsed.envelope, fileName });
    const hash = N.hashBuffer(buffer);
    const token = crypto.randomBytes(16).toString('hex');
    this.gc();
    this.pending.set(token, { at: this.now(), fileName, hash, rows, columns, context: parsed.context || {}, format: parsed.format, encoding: parsed.encoding, mtime });
    const best = detection.best;
    const dup = this.index().datasets.filter((d) => d.status === 'active' && d.file_hash === hash);
    const collected = best ? N.guessCollectedAt({ fileName, context: parsed.context || {}, rows, mapping: best.mapping }) : { value: null, source: null };
    return {
      token,
      file: { name: fileName, bytes: buffer.length, format: parsed.format, encoding: parsed.encoding, delimiter: parsed.delimiter || null, envelope: parsed.envelope || null, rows: rows.length, truncated: !!parsed.truncated },
      columns,
      dropped_columns: dropped,
      sample: rows.slice(0, 15),
      detection,
      suggested: best ? {
        vendor: best.vendor,
        dataset_type: best.dataset_type,
        mapping: best.mapping,
        collected_at: collected.value || mtime,
        collected_at_source: collected.value ? collected.source : (mtime ? 'file_modified' : null),
        domain: N.guessDomain({ fileName, context: parsed.context || {}, rows, mapping: best.mapping, datasetType: best.dataset_type }),
      } : null,
      duplicate_file: dup.map((d) => ({ id: d.id, file_name: d.file_name, imported_at: d.imported_at, site_id: d.site_id })),
      context: parsed.context || {},
    };
  }

  take(token) {
    const p = this.pending.get(String(token || ''));
    if (!p) throw err('EXPIRED', 'Phiên nhập đã hết hạn. Chọn lại file.');
    return p;
  }

  gc() { for (const [k, p] of this.pending) if (this.now() - p.at > PENDING_TTL_MS) this.pending.delete(k); }

  /** Re-propose a mapping for another dataset type (user changed the type). */
  propose(token, datasetType) {
    const p = this.take(token);
    if (!DATASET_TYPES[datasetType]) throw err('INVALID_TYPE', 'Loại dữ liệu không hợp lệ.');
    return N.proposeMapping(p.columns, datasetType);
  }

  /** Validate + normalize with the chosen mapping; nothing is stored. */
  preview(token, { datasetType, mapping, siteId = null, vendor = null }) {
    const p = this.take(token);
    const cleanMap = this.cleanMapping(p, datasetType, mapping);
    let r;
    try { r = N.normalizeRows({ rows: p.rows, mapping: cleanMap, datasetType, context: p.context }); } catch (e) { throw err(e.code || 'INVALID', e.message, { fields: e.fields }); }
    const prev = siteId != null ? this.latest({ siteId, vendor, datasetType }) : null;
    let overlapInfo = null;
    if (prev) {
      const prevRows = this.rows(prev.id);
      const n = N.overlap(datasetType, prevRows, r.rows);
      overlapInfo = { dataset_id: prev.id, file_name: prev.file_name, collected_at: prev.collected_at, overlapping_rows: n, new_rows: r.rows.length - n };
    }
    return {
      dataset_type: datasetType,
      mapping: cleanMap,
      valid_rows: r.rows.length,
      error_rows: r.error_rows,
      duplicates_in_file: r.duplicates,
      errors: r.errors.slice(0, 30),
      warnings: r.warnings,
      capabilities: r.capabilities,
      sample: r.rows.slice(0, 15),
      fields: r.fields,
      overlap: overlapInfo,
    };
  }

  cleanMapping(p, datasetType, mapping) {
    const def = DATASET_TYPES[datasetType];
    if (!def) throw err('INVALID_TYPE', 'Loại dữ liệu không hợp lệ.');
    const out = {};
    for (const [f, col] of Object.entries(mapping || {})) {
      if (!def.fields[f] || col == null || col === '') continue;
      if (!p.columns.includes(col)) throw err('INVALID_MAPPING', `Cột "${String(col).slice(0, 60)}" không có trong file.`);
      out[f] = col;
    }
    return out;
  }

  /**
   * Store the dataset. `duplicatePolicy`: 'keep_both' (new snapshot, previous stays as history),
   * 'replace' (previous snapshot of the same vendor/type/site marked replaced), 'skip' (refuse when the same
   * file is already imported).
   */
  commit(token, { vendor, datasetType, mapping, siteId, domain = null, collectedAt, subject = 'own', duplicatePolicy = 'keep_both', note = '' }) {
    const p = this.take(token);
    if (!VENDOR_BY_ID.has(vendor)) throw err('INVALID_VENDOR', 'Nguồn dữ liệu không hợp lệ.');
    if (!VENDOR_BY_ID.get(vendor).types.includes(datasetType)) throw err('INVALID_TYPE', `${VENDOR_BY_ID.get(vendor).name} không xuất loại dữ liệu này.`);
    if (siteId == null || !Number.isInteger(Number(siteId))) throw err('SITE_REQUIRED', 'Chọn website mà dữ liệu thuộc về.');
    const date = N.parseDate(collectedAt);
    if (!date || !date.value) throw err('DATE_REQUIRED', 'Nhập ngày thu thập dữ liệu (ngày xuất báo cáo).');
    if (Date.parse(date.value) > this.now() + DAY) throw err('DATE_FUTURE', 'Ngày thu thập không được ở tương lai.');
    const dom = domain ? N.parseDomain(domain) : null;
    if (domain && !dom) throw err('INVALID_DOMAIN', 'Tên miền không hợp lệ.');
    const cleanMap = this.cleanMapping(p, datasetType, mapping);
    let r;
    try { r = N.normalizeRows({ rows: p.rows, mapping: cleanMap, datasetType, context: p.context }); } catch (e) { throw err(e.code || 'INVALID', e.message, { fields: e.fields }); }
    if (!r.rows.length) throw err('NO_VALID_ROWS', 'Không có dòng hợp lệ sau khi kiểm tra.');
    const v = this.index();
    const sameFile = v.datasets.find((d) => d.status === 'active' && d.file_hash === p.hash && d.site_id === Number(siteId) && d.dataset_type === datasetType);
    if (sameFile && duplicatePolicy === 'skip') {
      this.record(v, { action: 'duplicate_skipped', dataset_id: sameFile.id, file_name: p.fileName, vendor, dataset_type: datasetType, site_id: Number(siteId) });
      this.saveIndex(v);
      this.pending.delete(token);
      return { skipped: true, duplicate_of: sameFile.id };
    }
    const id = `ds_${crypto.randomBytes(10).toString('hex')}`;
    const prev = this.latest({ siteId: Number(siteId), vendor, datasetType });
    const meta = {
      id,
      vendor,
      vendor_name: VENDOR_BY_ID.get(vendor).name,
      tool_id: importToolId(vendor),
      dataset_type: datasetType,
      dataset_label: DATASET_TYPES[datasetType].label,
      site_id: Number(siteId),
      domain: dom,
      subject: subject === 'competitor' ? 'competitor' : 'own',
      collected_at: date.value,
      imported_at: new Date(this.now()).toISOString(),
      file_name: p.fileName,
      file_hash: p.hash,
      format: p.format,
      rows: r.rows.length,
      error_rows: r.error_rows,
      duplicates_in_file: r.duplicates,
      mapping: cleanMap,
      fields: r.fields,
      capabilities: r.capabilities,
      warnings: r.warnings.slice(0, 10),
      note: String(note || '').slice(0, 300),
      mode: 'snapshot',
      status: 'active',
      replaces: null,
    };
    if (prev) {
      meta.previous = prev.id;
      meta.overlap = { dataset_id: prev.id, overlapping_rows: N.overlap(datasetType, this.rows(prev.id), r.rows) };
      if (duplicatePolicy === 'replace') {
        prev.status = 'replaced';
        prev.replaced_by = id;
        meta.replaces = prev.id;
      }
    }
    writeJson(path.join(this.dir(), 'datasets', `${id}.json`), { id, rows: r.rows });
    v.datasets.push(meta);
    this.record(v, { action: 'imported', dataset_id: id, file_name: p.fileName, vendor, dataset_type: datasetType, site_id: meta.site_id, rows: meta.rows, error_rows: meta.error_rows, collected_at: meta.collected_at, replaced: meta.replaces });
    this.saveIndex(v);
    this.pending.delete(token);
    this.emit({ type: 'seoData.changed', reason: 'imported', dataset: id, siteId: meta.site_id });
    return { dataset: this.view(meta) };
  }

  // ---------------------------------------------------------------------------------------------
  // read models
  // ---------------------------------------------------------------------------------------------

  view(d) { return { ...d, freshness: freshness(d.collected_at, d.dataset_type, this.now()) }; }

  list({ siteId = null, includeInactive = false } = {}) {
    return this.index().datasets
      .filter((d) => (includeInactive || d.status === 'active') && (siteId == null || d.site_id === Number(siteId)))
      .sort((a, b) => (a.imported_at < b.imported_at ? 1 : -1))
      .map((d) => this.view(d));
  }

  history({ siteId = null, limit = 100 } = {}) {
    return this.index().history.filter((h) => siteId == null || h.site_id == null || h.site_id === Number(siteId)).slice(-limit).reverse();
  }

  meta(id) {
    if (!ID.test(String(id))) throw err('INVALID_ID', 'Mã dữ liệu không hợp lệ.');
    const d = this.index().datasets.find((x) => x.id === id);
    if (!d) throw err('NOT_FOUND', 'Không tìm thấy bộ dữ liệu.');
    return d;
  }

  rows(id) {
    const d = this.meta(id);
    if (d.status === 'deleted') return [];
    return (readJson(path.join(this.dir(), 'datasets', `${id}.json`), { rows: [] }).rows) || [];
  }

  get(id, { offset = 0, limit = 50 } = {}) {
    const d = this.meta(id);
    const rows = this.rows(id);
    return { dataset: this.view(d), total: rows.length, offset, rows: rows.slice(offset, offset + Math.min(limit, 500)) };
  }

  remove(id) {
    const v = this.index();
    const d = v.datasets.find((x) => x.id === id);
    if (!d) throw err('NOT_FOUND', 'Không tìm thấy bộ dữ liệu.');
    d.status = 'deleted';
    d.deleted_at = new Date(this.now()).toISOString();
    try { fs.rmSync(path.join(this.dir(), 'datasets', `${id}.json`), { force: true }); } catch { /* ignore */ }
    this.record(v, { action: 'deleted', dataset_id: id, file_name: d.file_name, vendor: d.vendor, dataset_type: d.dataset_type, site_id: d.site_id });
    this.saveIndex(v);
    this.emit({ type: 'seoData.changed', reason: 'deleted', dataset: id, siteId: d.site_id });
    return { removed: true };
  }

  /** Latest active dataset for a site (optionally a vendor) and type. */
  latest({ siteId, vendor = null, datasetType }) {
    return this.index().datasets
      .filter((d) => d.status === 'active' && d.site_id === Number(siteId) && d.dataset_type === datasetType && (!vendor || d.vendor === vendor))
      .sort((a, b) => (a.collected_at === b.collected_at ? (a.imported_at < b.imported_at ? 1 : -1) : (a.collected_at < b.collected_at ? 1 : -1)))[0] || null;
  }

  /**
   * Per import tool: which capabilities have data for the site, as of which collection date.
   * `{ [toolId]: { [capability]: { available, as_of, datasets: [id] } } }`
   */
  coverage(siteId) {
    const out = {};
    for (const v of VENDORS) {
      const tool = importToolId(v.id);
      out[tool] = {};
      for (const cap of vendorCapabilities(v)) out[tool][cap] = { available: false, as_of: null, datasets: [] };
    }
    if (siteId == null) return out;
    for (const d of this.list({ siteId })) {
      const tool = out[d.tool_id];
      if (!tool) continue;
      for (const cap of d.capabilities || []) {
        const c = tool[cap] || (tool[cap] = { available: false, as_of: null, datasets: [] });
        c.available = true;
        c.datasets.push(d.id);
        if (!c.as_of || d.collected_at > c.as_of) c.as_of = d.collected_at;
      }
    }
    return out;
  }

  /** Datasets (with rows) that can feed a capability for a site; preferred vendor first, newest first. */
  datasetsFor(siteId, capability, { vendor = null } = {}) {
    return this.list({ siteId })
      .filter((d) => (d.capabilities || []).includes(capability))
      .sort((a, b) => ((b.vendor === vendor) - (a.vendor === vendor)) || (a.collected_at < b.collected_at ? 1 : -1));
  }
}

module.exports = { SeoDataService, freshness, MAX_FILE_BYTES };
