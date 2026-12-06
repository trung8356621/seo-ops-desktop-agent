'use strict';

/**
 * Template engine (product-independent): definition + adapter bindings -> typed output blocks.
 * Values come only from `adapter.readBinding`; a missing source renders as "unavailable" with the reason,
 * never as a made-up number. Computations are the declarative ops of the template schema.
 */

const { validateBlock } = require('../output/typed-output');

function computeOp(op, values) {
  if (values.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return null;
  switch (op) {
    case 'sum': return values.reduce((a, b) => a + b, 0);
    case 'difference': return values[0] - values[1];
    case 'ratio': return values[1] === 0 ? null : values[0] / values[1];
    case 'percent': return values[1] === 0 ? null : (values[0] / values[1]) * 100;
    default: return null;
  }
}

/** Reads each binding once per render. */
function bindingReader(adapter, scope) {
  const cache = new Map();
  return (id) => {
    if (!cache.has(id)) {
      cache.set(id, Promise.resolve()
        .then(() => adapter.readBinding(id, scope))
        .catch((err) => ({ status: 'error', reason: String(err && err.message || err).slice(0, 300) })));
    }
    return cache.get(id);
  };
}

async function renderMetric(spec, read, meta) {
  const values = new Map();
  const items = [];
  const gaps = [];
  for (const f of spec.fields) {
    let item;
    if (f.binding) {
      const r = await read(f.binding);
      const ok = r && r.status === 'ok' && (typeof r.value === 'number' || typeof r.value === 'string');
      values.set(f.id, ok && typeof r.value === 'number' ? r.value : null);
      values.set(f.binding, values.get(f.id));
      if (!ok) gaps.push({ binding: f.binding, status: r ? r.status : 'error', reason: r && r.reason });
      item = {
        id: f.id, label: f.label, value: ok ? r.value : null,
        format: f.format || (ok && typeof r.value === 'number' ? 'number' : 'text'),
        status: ok ? 'ok' : (r && r.status === 'not_synced' ? 'not_synced' : 'unavailable'),
        source: { kind: 'binding', ref: f.binding },
        ...(f.unit ? { unit: f.unit } : {}),
        ...(!ok && r && r.reason ? { note: String(r.reason).slice(0, 500) } : {}),
      };
    } else {
      const args = [];
      for (const a of f.compute.args) {
        if (values.has(a)) args.push(values.get(a));
        else { const r = await read(a); args.push(r && r.status === 'ok' && typeof r.value === 'number' ? r.value : null); }
      }
      const v = computeOp(f.compute.op, args);
      values.set(f.id, v);
      item = {
        id: f.id, label: f.label, value: v,
        format: f.format || (f.compute.op === 'percent' ? 'percent' : f.compute.op === 'ratio' ? 'ratio' : 'number'),
        status: v === null ? 'unavailable' : 'ok',
        source: { kind: 'computed', ref: `${f.compute.op}(${f.compute.args.join(', ')})` },
        ...(f.unit ? { unit: f.unit } : {}),
        ...(v === null ? { note: 'An input value is unavailable, so this value cannot be computed.' } : {}),
      };
    }
    if (!f.hidden) items.push(item);
  }
  return { block: { type: 'metric', id: spec.id, title: spec.title, items, ...meta }, gaps };
}

async function renderTable(spec, read, meta) {
  const r = await read(spec.binding);
  if (!r || r.status !== 'ok') {
    return {
      block: { type: 'table', id: spec.id, title: spec.title, columns: spec.columns, rows: [], status: r && r.status === 'not_synced' ? 'not_synced' : 'unavailable', note: r && r.reason ? String(r.reason).slice(0, 500) : 'Data source unavailable.', source: { kind: 'binding', ref: spec.binding }, ...meta },
      gaps: [{ binding: spec.binding, status: r ? r.status : 'error', reason: r && r.reason }],
    };
  }
  const rows = (Array.isArray(r.rows) ? r.rows : []).slice(0, spec.limit || 100).map((row) => {
    const out = {};
    for (const c of spec.columns) {
      const v = row[c.key];
      out[c.key] = v === undefined ? null : (v !== null && typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : v);
    }
    return out;
  });
  const total = Number.isFinite(r.total) ? r.total : rows.length;
  return {
    block: { type: 'table', id: spec.id, title: spec.title, columns: spec.columns, rows, total, shown: rows.length, complete: r.complete !== undefined ? !!r.complete : total <= rows.length, source: { kind: 'binding', ref: spec.binding }, ...meta },
    gaps: [],
  };
}

async function renderChart(spec, read, meta) {
  let data = [];
  const gaps = [];
  if (spec.binding) {
    const r = await read(spec.binding);
    if (r && r.status === 'ok') data = (r.points || []).map((p) => ({ x: String(p.label ?? p.x ?? ''), y: typeof p.value === 'number' ? p.value : (typeof p.y === 'number' ? p.y : null) }));
    else gaps.push({ binding: spec.binding, status: r ? r.status : 'error', reason: r && r.reason });
  } else {
    for (const p of spec.points) {
      const r = await read(p.binding);
      const ok = r && r.status === 'ok' && typeof r.value === 'number';
      if (!ok) gaps.push({ binding: p.binding, status: r ? r.status : 'error', reason: r && r.reason });
      data.push({ x: p.label, y: ok ? r.value : null });
    }
  }
  const unavailable = data.length === 0 || data.every((d) => d.y === null);
  return {
    block: {
      type: 'chart', id: spec.id, title: spec.title, chart: spec.chart,
      series: [{ name: spec.series_name || spec.title || spec.id, data: data.length ? data : [{ x: '—', y: null }] }],
      ...(spec.unit ? { unit: spec.unit } : {}),
      ...(unavailable ? { status: 'unavailable', note: gaps[0] && gaps[0].reason ? String(gaps[0].reason).slice(0, 500) : 'Data source unavailable.' } : {}),
      source: { kind: 'binding', ref: spec.binding || spec.points.map((p) => p.binding).join(',') },
      ...meta,
    },
    gaps,
  };
}

async function renderTimeline(spec, read, meta) {
  const r = await read(spec.binding);
  if (!r || r.status !== 'ok') {
    return { block: { type: 'text', id: spec.id, title: spec.title, tone: 'warning', text: `${spec.title || spec.id}: ${r && r.reason ? r.reason : 'data source unavailable.'}`, ...meta }, gaps: [{ binding: spec.binding, status: r ? r.status : 'error', reason: r && r.reason }] };
  }
  const events = (r.rows || []).slice(0, 200).map((e) => ({ at: String(e.at || ''), title: String(e.title || ''), ...(e.detail ? { detail: String(e.detail) } : {}), ...(e.status ? { status: e.status } : {}) }));
  return { block: { type: 'timeline', id: spec.id, title: spec.title, events, source: { kind: 'binding', ref: spec.binding }, ...meta }, gaps: [] };
}

/**
 * Renders a validated template definition for one scope.
 * @param {object} definition  validated template definition
 * @param {object} adapter     product adapter (readBinding)
 * @param {object} scope       {resourceId, dataLanguage, ...} (adapter-defined)
 * @param {{version?: number|string}} [opts]
 * @returns {Promise<{blocks: object[], gaps: object[]}>}
 */
async function renderTemplate(definition, adapter, scope, opts = {}) {
  const read = bindingReader(adapter, scope);
  const meta = { template_id: definition.id, ...(opts.version !== undefined ? { template_version: opts.version } : {}) };
  const blocks = [];
  const gaps = [];
  for (const spec of definition.blocks) {
    let res;
    if (spec.type === 'metric') res = await renderMetric(spec, read, meta);
    else if (spec.type === 'table') res = await renderTable(spec, read, meta);
    else if (spec.type === 'chart') res = await renderChart(spec, read, meta);
    else if (spec.type === 'timeline') res = await renderTimeline(spec, read, meta);
    else res = { block: { type: 'text', id: spec.id, title: spec.title, text: spec.text, tone: spec.tone, ...meta }, gaps: [] };
    for (const k of Object.keys(res.block)) if (res.block[k] === undefined) delete res.block[k];
    blocks.push(validateBlock(res.block));
    for (const g of res.gaps) gaps.push({ block: spec.id, ...g });
  }
  return { blocks, gaps };
}

module.exports = { renderTemplate, computeOp };
