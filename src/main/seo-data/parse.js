'use strict';

/**
 * File decoding and tabular parsing for SEO report imports. Pure functions, no I/O.
 *
 * - CSV/TSV: RFC 4180 quoting, delimiter sniffing (`,` `;` tab `|`), UTF-8 (with/without BOM) and UTF-16 LE/BE
 *   (Ahrefs exports UTF-16 TSV), `sep=;` Excel hint line.
 * - JSON: arrays of objects, `{ data|items|rows|results: [...] }`, DataForSEO task envelopes
 *   (`tasks[].result[].items[]`), SerpApi (`organic_results[]`). Nested objects are flattened to dot paths.
 * - Report files only: browser cookie jars, HAR captures and session/credential dumps are refused.
 */

const MAX_ROWS = 100000;
const MAX_COLUMNS = 200;

function decode(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return { text: b.slice(2).toString('utf16le'), encoding: 'utf-16le' };
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
    const swapped = Buffer.from(b.slice(2));
    for (let i = 0; i + 1 < swapped.length; i += 2) { const t = swapped[i]; swapped[i] = swapped[i + 1]; swapped[i + 1] = t; }
    return { text: swapped.toString('utf16le'), encoding: 'utf-16be' };
  }
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: b.slice(3).toString('utf8'), encoding: 'utf-8-bom' };
  // UTF-16 without BOM: every other byte is zero in ASCII-heavy text.
  if (b.length >= 8) {
    let zeros = 0;
    for (let i = 1; i < Math.min(b.length, 400); i += 2) if (b[i] === 0) zeros++;
    if (zeros > Math.min(b.length, 400) / 2 * 0.6) return { text: b.toString('utf16le'), encoding: 'utf-16le' };
  }
  return { text: b.toString('utf8'), encoding: 'utf-8' };
}

/** Refuse browser state / credential captures before any parsing. Returns a reason or null. */
function refusedContent(text, fileName = '') {
  const head = String(text).slice(0, 4000);
  if (/^#\s*(Netscape )?HTTP Cookie File/im.test(head)) return 'cookie_jar';
  if (/\.(har|cookies?|sqlite|db|ldb|key|pem|pfx|p12)$/i.test(fileName)) return 'unsupported_file';
  if (/^\s*\{\s*"log"\s*:\s*\{[\s\S]{0,400}"(entries|creator|pages)"/.test(head)) return 'har_capture';
  if (/"(cookies|localStorage|sessionStorage)"\s*:\s*\[/.test(head) && /"(domain|httpOnly|secure)"\s*:/.test(head)) return 'browser_state';
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(head)) return 'credential';
  return null;
}

function sniffDelimiter(lines) {
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestScore = -1;
  for (const d of candidates) {
    const counts = lines.slice(0, 10).filter((l) => l.trim()).map((l) => splitLine(l, d).length);
    if (!counts.length) continue;
    const first = counts[0];
    if (first < 2) continue;
    const consistent = counts.filter((c) => c === first).length;
    const score = consistent * 10 + first;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

function splitLine(line, d) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === d) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Full RFC 4180 parser (quoted newlines allowed). */
function parseCsv(text, delimiter) {
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
      continue;
    }
    if (ch === '"' && cur === '') { q = true; continue; }
    if (ch === delimiter) { row.push(cur); cur = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') {
      row.push(cur); cur = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      if (rows.length > MAX_ROWS + 1) break;
      continue;
    }
    cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); if (row.length > 1 || row[0] !== '') rows.push(row); }
  return rows;
}

function cleanHeader(h, i) {
  const v = String(h == null ? '' : h).replace(/^\uFEFF/, '').trim();
  return v || `column_${i + 1}`;
}

function uniqueHeaders(list) {
  const seen = new Map();
  return list.map((h) => {
    const n = (seen.get(h) || 0) + 1;
    seen.set(h, n);
    return n === 1 ? h : `${h} (${n})`;
  });
}

function tabular(text) {
  let body = String(text);
  let hint = null;
  const firstNl = body.indexOf('\n');
  const first = (firstNl >= 0 ? body.slice(0, firstNl) : body).trim();
  const sep = /^sep=(.)$/i.exec(first);
  if (sep) { hint = sep[1]; body = firstNl >= 0 ? body.slice(firstNl + 1) : ''; }
  const lines = body.split(/\r?\n/, 12);
  const delimiter = hint || sniffDelimiter(lines);
  const grid = parseCsv(body, delimiter);
  if (!grid.length) return { format: 'csv', delimiter, columns: [], rows: [], truncated: false };
  const columns = uniqueHeaders(grid[0].slice(0, MAX_COLUMNS).map(cleanHeader));
  const data = grid.slice(1, MAX_ROWS + 1).map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i] == null ? '' : String(r[i]).trim()])));
  return { format: delimiter === '\t' ? 'tsv' : 'csv', delimiter, columns, rows: data, truncated: grid.length - 1 > MAX_ROWS };
}

function flatten(obj, prefix = '', out = {}, depth = 0) {
  if (obj == null || typeof obj !== 'object' || depth > 4) { out[prefix || 'value'] = obj; return out; }
  if (Array.isArray(obj)) {
    out[prefix || 'value'] = obj.every((x) => x == null || typeof x !== 'object') ? obj.join(', ') : `[${obj.length}]`;
    return out;
  }
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out, depth + 1);
    else if (Array.isArray(v)) out[key] = v.every((x) => x == null || typeof x !== 'object') ? v.join(', ') : `[${v.length}]`;
    else out[key] = v;
  }
  return out;
}

/** Find the record list inside a vendor JSON envelope. Returns { records, envelope, context }. */
function locateRecords(doc) {
  if (Array.isArray(doc)) {
    // DataForSEO "tasks" array or plain list.
    if (doc.length && doc[0] && Array.isArray(doc[0].result)) return locateRecords({ tasks: doc });
    return { records: doc, envelope: 'array', context: {} };
  }
  if (!doc || typeof doc !== 'object') return { records: [], envelope: 'scalar', context: {} };
  if (Array.isArray(doc.tasks)) {
    const records = [];
    const context = {};
    for (const t of doc.tasks) {
      for (const r of (t && t.result) || []) {
        if (r && r.keyword && !context.keyword) context.keyword = r.keyword;
        if (r && r.target && !context.target) context.target = r.target;
        if (r && r.datetime && !context.collected_at) context.collected_at = r.datetime;
        const items = r && Array.isArray(r.items) ? r.items : null;
        if (items) for (const it of items) records.push(r.keyword && it && typeof it === 'object' && !('keyword' in it) ? { keyword: r.keyword, ...it } : it);
        else if (r && typeof r === 'object') records.push(r);
      }
    }
    return { records, envelope: 'dataforseo', context };
  }
  if (Array.isArray(doc.organic_results)) {
    const q = doc.search_parameters && doc.search_parameters.q;
    const at = doc.search_metadata && (doc.search_metadata.processed_at || doc.search_metadata.created_at);
    return { records: doc.organic_results.map((r) => ({ keyword: q || '', ...r })), envelope: 'serpapi', context: { keyword: q || null, collected_at: at || null } };
  }
  for (const k of ['data', 'items', 'rows', 'results', 'records', 'keywords', 'backlinks', 'refdomains', 'pages', 'organic', 'positions']) {
    if (Array.isArray(doc[k])) return { records: doc[k], envelope: k, context: {} };
    if (doc[k] && typeof doc[k] === 'object') {
      const inner = locateRecords(doc[k]);
      if (inner.records.length) return inner;
    }
  }
  return { records: [doc], envelope: 'object', context: {} };
}

function parseJson(text) {
  let doc;
  try { doc = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (err) {
    // JSON Lines
    const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
    try { doc = lines.map((l) => JSON.parse(l)); } catch { throw Object.assign(new Error('File JSON không hợp lệ.'), { code: 'INVALID_JSON' }); }
  }
  const { records, envelope, context } = locateRecords(doc);
  const objects = records.filter((r) => r && typeof r === 'object').slice(0, MAX_ROWS).map((r) => flatten(r));
  const cols = [];
  const seen = new Set();
  for (const o of objects.slice(0, 500)) for (const k of Object.keys(o)) if (!seen.has(k) && cols.length < MAX_COLUMNS) { seen.add(k); cols.push(k); }
  const rows = objects.map((o) => Object.fromEntries(cols.map((c) => [c, o[c] == null ? '' : String(o[c]).trim()])));
  return { format: 'json', envelope, context, columns: cols, rows, truncated: records.length > MAX_ROWS };
}

/** Parse a report file. `name` decides JSON vs delimited text; content sniffing is the fallback. */
function parseFile(buffer, name = '') {
  const { text, encoding } = decode(buffer);
  const refused = refusedContent(text, name);
  if (refused) throw Object.assign(new Error('Chỉ nhập file báo cáo dữ liệu SEO. File này giống cookie, phiên đăng nhập hoặc thông tin xác thực nên bị từ chối.'), { code: 'REFUSED_CONTENT', reason: refused });
  const trimmed = text.trimStart();
  const isJson = /\.(json|jsonl|ndjson)$/i.test(name) || ((trimmed.startsWith('{') || trimmed.startsWith('[')) && !/\.(csv|tsv|txt)$/i.test(name));
  const parsed = isJson ? parseJson(text) : tabular(text);
  return { ...parsed, encoding };
}

module.exports = { parseFile, decode, parseCsv, tabular, parseJson, flatten, refusedContent, MAX_ROWS };
