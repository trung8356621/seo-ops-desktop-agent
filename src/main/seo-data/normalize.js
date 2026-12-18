'use strict';

const crypto = require('node:crypto');
const { DATASET_TYPES, VENDORS, VENDOR_BY_ID } = require('./profiles');

/**
 * Schema detection, column mapping, validation, normalization and duplicate detection.
 * Pure functions: the service owns files and storage.
 */

const SENSITIVE_HEADER = /(cookie|session|token|passw|secret|api[\s_.-]?key|apikey|authori[sz]ation|bearer|credential|csrf|xsrf|refresh[\s_.-]?token|access[\s_.-]?token|login|private[\s_.-]?key)/i;
const SENSITIVE_VALUE = /(^bearer\s+\S{12,}$)|(^eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*$)|(^sk-[A-Za-z0-9_-]{20,}$)|(^AIza[0-9A-Za-z_-]{30,}$)|(^ya29\.[\w.-]{20,}$)|(^gh[pousr]_[A-Za-z0-9]{30,}$)/i;

function norm(h) {
  return String(h || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/[_.\-/]+/g, ' ')
    .replace(/[()[\]{}:,;"'#*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Columns that look like credentials or browser state are dropped before anything is read. */
function sensitiveColumns(columns) {
  return columns.filter((c) => SENSITIVE_HEADER.test(c));
}

function matchColumn(columns, synonyms, taken) {
  const normed = columns.map((c) => [c, norm(c)]);
  const syn = synonyms.map(norm);
  for (const s of syn) {
    const hit = normed.find(([c, n]) => !taken.has(c) && n === s);
    if (hit) return { column: hit[0], exact: true };
  }
  // Suffix match for flattened JSON paths ("keyword data keyword info search volume" ends with "search volume").
  for (const s of syn) {
    if (s.length < 3) continue;
    const hit = normed.find(([c, n]) => !taken.has(c) && (n.endsWith(` ${s}`) || n.startsWith(`${s} `)));
    if (hit) return { column: hit[0], exact: false };
  }
  return null;
}

/** Proposed mapping canonical field → source column for one dataset type. */
function proposeMapping(columns, type) {
  const def = DATASET_TYPES[type];
  const taken = new Set();
  const mapping = {};
  let score = 0;
  // Required fields first so a generic header ("url") goes to the field that needs it most.
  const order = [...def.required, ...Object.keys(def.fields).filter((f) => !def.required.includes(f))];
  for (const field of order) {
    const m = matchColumn(columns, def.fields[field].synonyms, taken);
    if (!m) continue;
    mapping[field] = m.column;
    taken.add(m.column);
    score += (def.required.includes(field) ? 3 : 1) * (m.exact ? 1 : 0.7);
  }
  const missingRequired = def.required.filter((f) => !mapping[f]);
  const anyOfOk = (def.anyOf || []).every((group) => group.some((f) => mapping[f]));
  const coverage = Object.keys(mapping).length / Object.keys(def.fields).length;
  return { type, mapping, score: missingRequired.length || !anyOfOk ? score * 0.2 : score + coverage, missing_required: missingRequired, any_of_ok: anyOfOk };
}

function vendorScore(columns, vendor, envelope) {
  const set = new Set(columns.map(norm));
  let hits = 0;
  for (const s of vendor.signatures) if (set.has(norm(s)) || [...set].some((c) => c.endsWith(` ${norm(s)}`))) hits++;
  if (envelope && (vendor.envelopes || []).includes(envelope)) hits += 5;
  return hits;
}

/**
 * Detection result: candidate (vendor, dataset type) pairs ranked by score, each with a proposed mapping.
 * File names count a little ("ahrefs", "semrush", "Positions", "backlinks").
 */
function detect({ columns, envelope = null, fileName = '' }) {
  const fn = String(fileName).toLowerCase();
  const vendorRank = VENDORS.filter((v) => v.id !== 'generic').map((v) => {
    let s = vendorScore(columns, v, envelope);
    if (fn.includes(v.id.replace('-', '')) || fn.includes(v.id) || fn.includes(v.name.toLowerCase().split(' ')[0])) s += 3;
    return { vendor: v.id, score: s };
  }).sort((a, b) => b.score - a.score);
  const typeHints = { backlinks: /backlink/, referring_domains: /ref.?domain|referring/, organic_positions: /position|organic.?keyword|ranking/, keywords: /keyword|kw/, competitors: /competitor/, serp: /serp/, search_performance: /performance|queries|gsc|search.?console/, crawl: /crawl|internal_all|internal-all|frog|sitebulb/ };
  const types = Object.keys(DATASET_TYPES).map((t) => {
    const p = proposeMapping(columns, t);
    if (typeHints[t] && typeHints[t].test(fn)) p.score += 1.5;
    return p;
  }).sort((a, b) => b.score - a.score);
  const bestVendor = vendorRank[0] && vendorRank[0].score >= 2 ? vendorRank[0].vendor : 'generic';
  const candidates = [];
  for (const t of types.slice(0, 4)) {
    const vendor = VENDOR_BY_ID.get(bestVendor).types.includes(t.type) ? bestVendor : 'generic';
    candidates.push({ vendor, dataset_type: t.type, score: Math.round(t.score * 100) / 100, mapping: t.mapping, missing_required: t.missing_required, usable: !t.missing_required.length && t.any_of_ok });
  }
  return { vendor_scores: vendorRank.slice(0, 4), candidates, best: candidates.find((c) => c.usable) || candidates[0] || null };
}

// ----- value parsing ----------------------------------------------------------------------------

const EMPTY = /^(|-|—|–|n\/a|na|null|none|undefined|\?)$/i;

function parseNumber(raw, { int = false } = {}) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (EMPTY.test(s)) return null;
  s = s.replace(/^[<>≈~]=?\s*/, '').replace(/[$€£¥₫đ]|usd|vnd/gi, '').replace(/\s+/g, '');
  const pct = s.endsWith('%');
  if (pct) s = s.slice(0, -1);
  let mult = 1;
  const suf = /([kmb])$/i.exec(s);
  if (suf) { mult = { k: 1e3, m: 1e6, b: 1e9 }[suf[1].toLowerCase()]; s = s.slice(0, -1); }
  // Ranges "1k-10k": take the lower bound.
  if (/^\d[\d.,]*-\d[\d.,]*$/.test(s)) s = s.split('-')[0];
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) && (int || /,\d+$/.test(s))) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  const v = n * mult;
  return int ? Math.round(v) : Math.round(v * 10000) / 10000;
}

function parsePercent(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (EMPTY.test(s)) return null;
  const n = parseNumber(s);
  if (n === undefined || n === null) return n;
  return s.includes('%') ? n : (n <= 1 ? Math.round(n * 10000) / 100 : n);
}

function parseBool(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  if (EMPTY.test(s)) return null;
  if (['true', 'yes', 'y', '1', 'nofollow', 'x', 'có', 'lost'].includes(s)) return true;
  if (['false', 'no', 'n', '0', 'dofollow', 'follow', 'không', 'live', 'active'].includes(s)) return false;
  return undefined;
}

/** Returns { value: 'YYYY-MM-DD' | null, ambiguous } or undefined when unparseable. */
function parseDate(raw) {
  if (raw == null) return { value: null };
  const s = String(raw).trim();
  if (EMPTY.test(s)) return { value: null };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    const a = +m[1]; const b = +m[2];
    if (a > 12) return ok(+m[3], b, a);
    if (b > 12) return ok(+m[3], a, b);
    return { ...ok(+m[3], b, a), ambiguous: true };
  }
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return { value: new Date(t).toISOString().slice(0, 10) };
  return undefined;
  function ok(y, mo, d) {
    if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
    return { value: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
  }
}

function parseUrl(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (EMPTY.test(s)) return null;
  if (!/^https?:\/\//i.test(s) && /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol)) return undefined;
    u.username = ''; u.password = '';
    // Never keep query strings that carry session parameters.
    for (const k of [...u.searchParams.keys()]) if (SENSITIVE_HEADER.test(k) || /^(sid|phpsessid|jsessionid|gclid|fbclid)$/i.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch { return undefined; }
}

function parseDomain(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  if (EMPTY.test(s)) return null;
  const u = parseUrl(s);
  if (!u) return undefined;
  return new URL(u).hostname.replace(/^www\./, '');
}

function parseValue(type, raw) {
  switch (type) {
    case 'int': return parseNumber(raw, { int: true });
    case 'num': return parseNumber(raw);
    case 'percent': return parsePercent(raw);
    case 'bool': return parseBool(raw);
    case 'url': return parseUrl(raw);
    case 'domain': return parseDomain(raw);
    case 'date': { const d = parseDate(raw); return d === undefined ? undefined : d.value; }
    default: {
      if (raw == null) return null;
      const s = String(raw).replace(/\s+/g, ' ').trim();
      return EMPTY.test(s) ? null : s.slice(0, 500);
    }
  }
}

function rowKey(def, row) {
  return def.key.map((k) => (row[k] == null ? '' : String(row[k]).toLowerCase())).join('\u0001');
}

/**
 * Validate and normalize rows with a mapping. Returns normalized rows (canonical fields only), row errors,
 * warnings, in-file duplicates and the capabilities the mapped fields can satisfy.
 */
function normalizeRows({ rows, mapping, datasetType, context = {} }) {
  const def = DATASET_TYPES[datasetType];
  if (!def) throw Object.assign(new Error('Loại dữ liệu không hợp lệ.'), { code: 'INVALID_TYPE' });
  const fields = Object.keys(mapping).filter((f) => def.fields[f] && mapping[f]);
  const missing = def.required.filter((f) => !fields.includes(f) && !(f === 'keyword' && context.keyword));
  if (missing.length) throw Object.assign(new Error(`Thiếu cột bắt buộc: ${missing.join(', ')}.`), { code: 'MISSING_REQUIRED', fields: missing });
  for (const group of def.anyOf || []) if (!group.some((f) => fields.includes(f))) throw Object.assign(new Error(`Cần ít nhất một trong các cột: ${group.join(', ')}.`), { code: 'MISSING_REQUIRED', fields: group });
  const out = [];
  const errors = [];
  const seen = new Map();
  let duplicates = 0;
  let redacted = 0;
  let ambiguousDates = 0;
  const invalidByField = {};
  rows.forEach((raw, i) => {
    const row = {};
    const rowErrors = [];
    for (const f of fields) {
      const cell = raw[mapping[f]];
      if (cell != null && SENSITIVE_VALUE.test(String(cell).trim())) { redacted++; row[f] = null; continue; }
      if (def.fields[f].type === 'date') { const d = parseDate(cell); if (d && d.ambiguous) ambiguousDates++; }
      const v = parseValue(def.fields[f].type, cell);
      if (v === undefined) {
        invalidByField[f] = (invalidByField[f] || 0) + 1;
        if (def.required.includes(f)) rowErrors.push(`${f}: giá trị không hợp lệ "${String(cell).slice(0, 40)}"`);
        row[f] = null;
      } else row[f] = v;
    }
    if (!fields.includes('keyword') && def.fields.keyword && context.keyword) row.keyword = String(context.keyword).slice(0, 500);
    for (const f of def.required) if (row[f] == null && !rowErrors.length) rowErrors.push(`${f}: trống`);
    if (def.fields.dofollow && row.dofollow != null && row.nofollow == null) row.nofollow = !row.dofollow;
    delete row.dofollow;
    if (rowErrors.length) { if (errors.length < 200) errors.push({ row: i + 2, errors: rowErrors }); return; }
    const k = rowKey(def, row);
    if (seen.has(k)) { duplicates++; return; }
    seen.set(k, true);
    out.push(row);
  });
  const warnings = [];
  for (const [f, n] of Object.entries(invalidByField)) if (!def.required.includes(f)) warnings.push(`Cột ${f}: ${n} giá trị không đọc được đã để trống.`);
  if (redacted) warnings.push(`${redacted} ô trông giống token/khóa truy cập đã bị xóa khỏi dữ liệu.`);
  if (ambiguousDates) warnings.push(`${ambiguousDates} ngày có dạng dd/mm hoặc mm/dd không rõ ràng; đã hiểu là ngày/tháng/năm.`);
  if (duplicates) warnings.push(`${duplicates} dòng trùng khóa (${def.key.join(' + ')}) trong file đã được bỏ.`);
  const capabilities = Object.entries(def.capabilities)
    .filter(([, need]) => need.every((f) => fields.includes(f) || (f === 'keyword' && context.keyword)))
    .map(([cap]) => cap);
  return { rows: out, errors, error_rows: rows.length - out.length - duplicates, duplicates, warnings, capabilities, fields };
}

/** Overlap of row keys between a new import and an existing dataset. */
function overlap(datasetType, rowsA, rowsB) {
  const def = DATASET_TYPES[datasetType];
  const a = new Set(rowsA.map((r) => rowKey(def, r)));
  let n = 0;
  for (const r of rowsB) if (a.has(rowKey(def, r))) n++;
  return n;
}

/** Best guess of the collection date: explicit context, file name, latest date column, else null. */
function guessCollectedAt({ fileName = '', context = {}, rows = [], mapping = {} }) {
  if (context.collected_at) { const d = parseDate(String(context.collected_at).slice(0, 10)); if (d && d.value) return { value: d.value, source: 'file_metadata' }; }
  const m = /(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})/.exec(fileName);
  if (m) { const d = parseDate(`${m[1]}-${m[2]}-${m[3]}`); if (d && d.value) return { value: d.value, source: 'file_name' }; }
  for (const f of ['date', 'last_seen']) {
    if (!mapping[f]) continue;
    let max = null;
    for (const r of rows.slice(0, 20000)) { const d = parseDate(r[mapping[f]]); if (d && d.value && (!max || d.value > max)) max = d.value; }
    if (max) return { value: max, source: 'data_column' };
  }
  return { value: null, source: null };
}

/** Domain the report is about: explicit context, most common host in URL columns, file name. */
function guessDomain({ fileName = '', context = {}, rows = [], mapping = {}, datasetType }) {
  if (context.target) { const d = parseDomain(context.target); if (d) return d; }
  const field = { backlinks: 'target_url', organic_positions: 'url', crawl: 'url', search_performance: 'page' }[datasetType];
  if (field && mapping[field]) {
    const count = new Map();
    for (const r of rows.slice(0, 5000)) { const d = parseDomain(r[mapping[field]]); if (d) count.set(d, (count.get(d) || 0) + 1); }
    const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top) return top[0];
  }
  const m = /([a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,})/i.exec(fileName.replace(/\.(csv|tsv|json|txt|jsonl)$/i, ''));
  return m ? m[1].toLowerCase().replace(/^www\./, '') : null;
}

function hashBuffer(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

module.exports = { norm, detect, proposeMapping, normalizeRows, parseNumber, parsePercent, parseBool, parseDate, parseUrl, parseDomain, sensitiveColumns, overlap, guessCollectedAt, guessDomain, hashBuffer, rowKey };
