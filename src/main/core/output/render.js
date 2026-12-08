'use strict';

/**
 * Native Agent Output Layer (product-independent). Turns structured data from a product backend
 * (typed payload `agent.typed-data.v1` and/or evidence sources) into presentation blocks:
 * heading, text, facts, table, warning, references. The backend decides no wording; the product passes
 * labels (column/type/state names in the user's language) through `labels`.
 *
 * Blocks are plain JSON (persistable). `toMarkdown(blocks)` gives text for history and native providers.
 */

const { isPlainObject, formatValue, humanizeKey, objectLabel } = require('./format');

const DEFAULT_TEXT = Object.freeze({
  shown: (shown, total) => `Showing ${shown} of ${total}.`,
  incomplete: 'The list is incomplete: more records exist than were returned.',
  moreAvailable: (next) => `Ask for the next page (offset ${next}) to see more.`,
  noRecords: 'No records.',
  topicGroupsNotPrepared: 'this website has no Topic Groups yet (prepare them in Plans → Topic Groups).',
  references: 'References',
  states: {
    empty: 'No matching records were found.',
    not_synced: 'This data has not been synced or checked yet, so it is unknown (not zero).',
    missing_data: 'Required data is missing.',
    unsupported: 'This request is not supported as a read.',
    unavailable: 'The data source is unavailable right now.',
    scope_required: 'Please choose a site first.',
    forbidden: 'This account cannot view the selected site.',
  },
});

const SKIP_KEY = /(^|_)(href|url|urls|links|ui_href|schema|type_schema|generated_at)$/i;
const META_KEYS = new Set(['schema', 'type_schema', 'site_ref', 'generated_at', 'product_id', 'source', 'capability', 'state', 'read_mode', 'skill_ids']);
const PREFERRED_FIRST = ['title', 'name', 'label', 'phrase', 'keyword', 'representative_keyword', 'topic', 'article'];
const MAX_COLUMNS = 8;
const MAX_REFS = 50;

function textOf(labels, key, ...args) {
  const t = { ...DEFAULT_TEXT, ...(labels && labels.text) };
  const v = t[key];
  return typeof v === 'function' ? v(...args) : v;
}

function columnLabel(labels, key) {
  return (labels && labels.columns && labels.columns[key]) || humanizeKey(key);
}

function isRefKey(key) {
  return key === 'ref' || /_ref$/.test(key);
}

/** Columns for a list of records: label-like first, refs last, links/schemas skipped, at most MAX_COLUMNS. */
function chooseColumns(items, labels) {
  const seen = new Map();
  for (const item of items.slice(0, 50)) {
    if (!isPlainObject(item)) continue;
    for (const [k, v] of Object.entries(item)) {
      if (SKIP_KEY.test(k) || META_KEYS.has(k)) continue;
      if (k === 'id' && Object.keys(item).some(isRefKey)) continue;
      const filled = !(v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0));
      seen.set(k, (seen.get(k) || 0) + (filled ? 1 : 0));
    }
  }
  const keys = [...seen.keys()].filter((k) => seen.get(k) > 0 || PREFERRED_FIRST.includes(k));
  const rank = (k) => {
    const i = PREFERRED_FIRST.indexOf(k);
    if (i >= 0) return i;
    if (isRefKey(k)) return 1000;
    return 100;
  };
  const sorted = keys.map((k, i) => ({ k, i })).sort((a, b) => rank(a.k) - rank(b.k) || a.i - b.i).map((x) => x.k);
  const refs = sorted.filter(isRefKey).slice(0, 1);
  const others = sorted.filter((k) => !isRefKey(k)).slice(0, MAX_COLUMNS - refs.length);
  return [...others, ...refs].map((key) => ({ key, label: columnLabel(labels, key) }));
}

function collectRefs(items, into) {
  for (const item of items) {
    if (!isPlainObject(item) || into.size >= MAX_REFS) continue;
    for (const [k, v] of Object.entries(item)) {
      if (isRefKey(k) && (typeof v === 'string' || typeof v === 'number') && String(v).includes(':')) {
        if (!into.has(String(v))) into.set(String(v), objectLabel(item));
      }
    }
  }
}

/** Facts (label/value pairs) from a summary object; nested objects one level deep; links skipped. */
function factsFrom(summary, labels, prefix = '') {
  const out = [];
  if (!isPlainObject(summary)) return out;
  for (const [k, v] of Object.entries(summary)) {
    if (SKIP_KEY.test(k) || META_KEYS.has(k)) continue;
    const label = prefix ? `${prefix} · ${columnLabel(labels, k)}` : columnLabel(labels, k);
    if (isPlainObject(v)) {
      if (prefix) { out.push({ label, value: formatValue(v, labels && labels.format) }); continue; }
      out.push(...factsFrom(v, labels, label));
    } else if (Array.isArray(v) && v.some(isPlainObject)) {
      continue; // lists are tables, not facts
    } else {
      out.push({ label, value: formatValue(v, labels && labels.format) });
    }
  }
  return out;
}

function tableBlock(title, items, { total, truncated, pagination } = {}, labels, refs) {
  const rows = items.filter(isPlainObject);
  const columns = chooseColumns(rows, labels);
  collectRefs(rows, refs);
  const shown = rows.length;
  const tot = Number.isFinite(total) ? total : shown;
  const complete = pagination && typeof pagination.complete === 'boolean' ? pagination.complete : !(truncated || tot > shown);
  return {
    type: 'table',
    title: title || '',
    columns,
    rows: rows.map((r) => columns.map((c) => formatValue(r[c.key], labels && labels.format))),
    shown,
    total: tot,
    complete,
    next_offset: pagination && Number.isFinite(pagination.next_offset) ? pagination.next_offset : null,
  };
}

function paginationNotes(block, labels) {
  const out = [];
  if (block.total > block.shown || !block.complete) out.push({ type: 'text', text: textOf(labels, 'shown', block.shown, block.total) });
  if (!block.complete) {
    out.push({ type: 'warning', text: textOf(labels, 'incomplete') });
    if (block.next_offset !== null) out.push({ type: 'text', text: textOf(labels, 'moreAvailable', block.next_offset) });
  }
  return out;
}

function stringList(v) {
  if (!Array.isArray(v)) return [];
  return v.map((x) => (typeof x === 'string' ? x : isPlainObject(x) ? (x.text || x.message || objectLabel(x)) : formatValue(x))).filter(Boolean);
}

/**
 * Blocks for a typed payload (`agent.typed-data.v1`).
 * @returns {{blocks: object[], refs: {ref: string, label: string}[]}}
 */
function renderTypedData(data, labels = {}) {
  const blocks = [];
  const refs = new Map();
  if (!isPlainObject(data)) return { blocks, refs: [] };
  const title = (labels.capabilities && labels.capabilities[data.capability]) || data.title || '';
  if (title) blocks.push({ type: 'heading', text: title });
  const state = data.state || 'ok';
  if (state !== 'ok') {
    const states = { ...DEFAULT_TEXT.states, ...(labels.text && labels.text.states) };
    blocks.push({ type: state === 'empty' ? 'text' : 'warning', text: states[state] || state });
  }
  for (const reason of stringList(data.explanations || data.reasons)) blocks.push({ type: 'text', text: reason });
  const facts = factsFrom(data.summary, labels);
  if (facts.length) blocks.push({ type: 'facts', items: facts });
  for (const ds of Array.isArray(data.datasets) ? data.datasets : []) {
    const items = Array.isArray(ds.items) ? ds.items : [];
    const dsTitle = (labels.types && labels.types[ds.type]) || humanizeKey(ds.type || '');
    if (items.length === 0) {
      if (state === 'ok') blocks.push({ type: 'text', text: `${dsTitle}: ${textOf(labels, 'noRecords')}` });
      continue;
    }
    const table = tableBlock(dsTitle, items, { total: ds.total, truncated: ds.truncated, pagination: ds.pagination }, labels, refs);
    blocks.push(table, ...paginationNotes(table, labels));
  }
  for (const note of stringList(data.notes)) blocks.push({ type: 'text', text: note });
  for (const w of stringList(data.warnings)) blocks.push({ type: 'warning', text: w });
  return { blocks, refs: [...refs].map(([ref, label]) => ({ ref, label })) };
}

/**
 * Blocks for evidence sources (`[{name, status, data}]`): each source's summary becomes facts and each list
 * of records becomes a table, with its own total/pagination when the source gives one.
 */
function renderEvidence(evidence, labels = {}) {
  const blocks = [];
  const refs = new Map();
  const sources = evidence && Array.isArray(evidence.sources) ? evidence.sources : [];
  for (const src of sources) {
    if (!src || !isPlainObject(src.data)) continue;
    const d = src.data;
    const head = (labels.sources && labels.sources[src.name]) || humanizeKey(src.name || '');
    if (src.name === 'topic_groups' && (!Array.isArray(d.groups) || d.groups.length === 0)) {
      // No matching group is not "no records": say whether the site has groups at all (readiness), or skip.
      if (d.groups_loaded === 0) blocks.push({ type: 'text', text: `${head}: ${textOf(labels, 'topicGroupsNotPrepared')}` });
      continue;
    }
    if (head) blocks.push({ type: 'heading', text: head });
    const scalars = {};
    for (const [k, v] of Object.entries(d)) {
      if (k === 'summary' || k === 'pagination' || META_KEYS.has(k) || SKIP_KEY.test(k)) continue;
      if (!isPlainObject(v) && !Array.isArray(v)) scalars[k] = v;
    }
    const facts = [...factsFrom(d.summary, labels), ...factsFrom(scalars, labels)];
    if (facts.length) blocks.push({ type: 'facts', items: facts });
    for (const [k, v] of Object.entries(d)) {
      if (Array.isArray(v) && v.length === 0 && !SKIP_KEY.test(k) && !META_KEYS.has(k)) {
        // An empty record list is a finding (none in this scope), never a silent gap.
        blocks.push({ type: 'text', text: `${columnLabel(labels, k)}: ${textOf(labels, 'noRecords')}` });
        continue;
      }
      if (!Array.isArray(v) || !v.some(isPlainObject)) continue;
      const pag = isPlainObject(d.pagination) ? d.pagination : null;
      const total = pag && Number.isFinite(pag.total) ? pag.total : v.length;
      const table = tableBlock(columnLabel(labels, k), v, { total, pagination: pag }, labels, refs);
      blocks.push(table, ...paginationNotes(table, labels));
    }
    if (src.status && src.status !== 'ok') blocks.push({ type: 'warning', text: `${head}: ${src.status}` });
  }
  for (const w of stringList(evidence && evidence.warnings)) blocks.push({ type: 'warning', text: w });
  return { blocks, refs: [...refs].map(([ref, label]) => ({ ref, label })) };
}

module.exports = { renderTypedData, renderEvidence, chooseColumns, factsFrom, DEFAULT_TEXT };
