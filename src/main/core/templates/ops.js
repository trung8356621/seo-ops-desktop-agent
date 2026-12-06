'use strict';

/**
 * Template edit operations and structural diff (product-independent).
 * Agents and the editor propose revisions either as a full definition or as these ops; ops are data,
 * applied to a copy and then validated like any definition.
 */

function clone(v) { return JSON.parse(JSON.stringify(v)); }

function findBlock(def, blockId) {
  const i = def.blocks.findIndex((b) => b.id === blockId);
  if (i < 0) throw opError(`block "${blockId}" not found`);
  return { block: def.blocks[i], index: i };
}

function opError(msg) { const e = new Error(msg); e.kind = 'invalid_template_op'; return e; }

const OPS = {
  add_block: (def, { block, position }) => {
    if (!block || typeof block !== 'object') throw opError('add_block needs block');
    const pos = Number.isInteger(position) ? Math.max(0, Math.min(position, def.blocks.length)) : def.blocks.length;
    def.blocks.splice(pos, 0, clone(block));
  },
  remove_block: (def, { block_id }) => { const { index } = findBlock(def, block_id); def.blocks.splice(index, 1); },
  move_block: (def, { block_id, position }) => {
    const { block, index } = findBlock(def, block_id);
    def.blocks.splice(index, 1);
    def.blocks.splice(Math.max(0, Math.min(Number(position) || 0, def.blocks.length)), 0, block);
  },
  set_block_title: (def, { block_id, title }) => { findBlock(def, block_id).block.title = String(title || ''); },
  add_field: (def, { block_id, field, position }) => {
    const { block } = findBlock(def, block_id);
    if (block.type !== 'metric') throw opError(`add_field needs a metric block, "${block_id}" is ${block.type}`);
    const pos = Number.isInteger(position) ? Math.max(0, Math.min(position, block.fields.length)) : block.fields.length;
    block.fields.splice(pos, 0, clone(field));
  },
  remove_field: (def, { block_id, field_id }) => {
    const { block } = findBlock(def, block_id);
    const i = (block.fields || []).findIndex((f) => f.id === field_id);
    if (i < 0) throw opError(`field "${field_id}" not found in "${block_id}"`);
    block.fields.splice(i, 1);
  },
  update_field: (def, { block_id, field_id, changes }) => {
    const { block } = findBlock(def, block_id);
    const f = (block.fields || []).find((x) => x.id === field_id);
    if (!f) throw opError(`field "${field_id}" not found in "${block_id}"`);
    Object.assign(f, clone(changes || {}));
    for (const k of Object.keys(f)) if (f[k] === null) delete f[k];
  },
  set_columns: (def, { block_id, columns }) => {
    const { block } = findBlock(def, block_id);
    if (block.type !== 'table') throw opError(`set_columns needs a table block, "${block_id}" is ${block.type}`);
    block.columns = clone(columns);
  },
  set_chart_type: (def, { block_id, chart }) => {
    const { block } = findBlock(def, block_id);
    if (block.type !== 'chart') throw opError(`set_chart_type needs a chart block, "${block_id}" is ${block.type}`);
    block.chart = chart;
  },
  set_binding: (def, { block_id, binding }) => {
    const { block } = findBlock(def, block_id);
    if (!['table', 'chart', 'timeline'].includes(block.type)) throw opError('set_binding applies to table, chart or timeline blocks');
    block.binding = binding;
  },
  set_title: (def, { title }) => { def.title = String(title || def.title); },
};

const OP_NAMES = Object.freeze(Object.keys(OPS));

function applyOps(definition, ops) {
  const def = clone(definition);
  for (const [i, op] of (Array.isArray(ops) ? ops : []).entries()) {
    const fn = op && OPS[op.op];
    if (!fn) throw opError(`ops.${i}: unknown op "${op && op.op}" (allowed: ${OP_NAMES.join(', ')})`);
    try { fn(def, op); } catch (err) { throw opError(`ops.${i} (${op.op}): ${err.message}`); }
  }
  return def;
}

/** Structural diff as typed `diff` changes (paths keyed by block/field id, not array index). */
function diffTemplates(before, after) {
  const changes = [];
  const keyed = (def) => {
    const map = new Map();
    const walk = (obj, path) => {
      if (Array.isArray(obj)) {
        obj.forEach((v, i) => walk(v, `${path}[${v && typeof v === 'object' && v.id ? v.id : (v && v.key ? v.key : i)}]`));
      } else if (obj && typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj)) walk(v, path ? `${path}.${k}` : k);
      } else {
        map.set(path, obj);
      }
    };
    walk(def || {}, '');
    return map;
  };
  const a = keyed(before);
  const b = keyed(after);
  for (const [p, v] of b) {
    if (!a.has(p)) changes.push({ op: 'add', path: p, after: v });
    else if (a.get(p) !== v) changes.push({ op: 'change', path: p, before: a.get(p), after: v });
  }
  for (const [p, v] of a) if (!b.has(p)) changes.push({ op: 'remove', path: p, before: v });
  return changes.filter((c) => c.path !== 'schema');
}

module.exports = { applyOps, diffTemplates, OP_NAMES };
