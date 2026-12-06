'use strict';

/**
 * Value formatting for the Native Agent Output Layer (product-independent).
 * Every value becomes readable text: objects never render as "[object Object]".
 */

const LABEL_KEYS = ['label', 'title', 'name', 'phrase', 'keyword', 'text', 'value', 'url'];
const REF_KEYS = ['ref', 'entity_ref', 'article_ref', 'topic_ref', 'keyword_ref', 'site_ref', 'id'];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Short human label for an object: a label-like field, else its ref, else compact key=value pairs. */
function objectLabel(obj, depth = 0) {
  for (const k of LABEL_KEYS) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
    if (typeof v === 'number') return String(v);
    if (isPlainObject(v) && depth < 2) return objectLabel(v, depth + 1);
  }
  for (const k of REF_KEYS) {
    const v = obj[k];
    if (typeof v === 'string' || typeof v === 'number') return String(v);
  }
  const parts = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined || v === '') continue;
    if (isPlainObject(v) || Array.isArray(v)) {
      if (depth >= 1) continue;
      parts.push(`${k}: ${formatValue(v, { depth: depth + 1 })}`);
    } else {
      parts.push(`${k}: ${formatScalar(v)}`);
    }
    if (parts.length >= 4) break;
  }
  return parts.join(', ');
}

function formatScalar(v, { yes = 'yes', no = 'no', empty = '—' } = {}) {
  if (v === null || v === undefined || v === '') return empty;
  if (typeof v === 'boolean') return v ? yes : no;
  if (typeof v === 'number') return Number.isFinite(v) ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)) : empty;
  return String(v);
}

/** Readable text for any value (scalars, arrays, objects). `opts.maxItems` caps array output. */
function formatValue(v, opts = {}) {
  const { depth = 0, maxItems = 6 } = opts;
  if (Array.isArray(v)) {
    if (v.length === 0) return opts.empty || '—';
    const shown = v.slice(0, maxItems).map((x) => (isPlainObject(x) ? objectLabel(x, depth + 1) : formatValue(x, { ...opts, depth: depth + 1 })));
    return shown.join(', ') + (v.length > maxItems ? ` (+${v.length - maxItems})` : '');
  }
  if (isPlainObject(v)) return objectLabel(v, depth) || opts.empty || '—';
  return formatScalar(v, opts);
}

/** Text safe inside a Markdown table cell. */
function cell(v, opts) {
  return formatValue(v, opts).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

/** "some_key_name" -> "Some key name" (fallback column label). */
function humanizeKey(key) {
  const s = String(key).replace(/[_\-.]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

module.exports = { isPlainObject, objectLabel, formatScalar, formatValue, cell, humanizeKey, LABEL_KEYS, REF_KEYS };
