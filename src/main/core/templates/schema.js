'use strict';

/**
 * Editable Output Template (`native-manager.template.v1`) — configuration only.
 *
 * A template says WHICH typed blocks a dashboard/report shows and WHERE their data comes from (bindings from
 * the product adapter's catalog). It cannot run code: computed fields use a fixed set of declarative
 * operations, bindings must exist in the adapter catalog, and a template cannot touch permissions or write
 * contracts (those fields do not exist in the schema; unknown keys are rejected).
 */

const { z } = require('zod');

const TEMPLATE_SCHEMA = 'native-manager.template.v1';
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,60}$/, 'lowercase id');
const bindingId = z.string().regex(/^[a-z][a-z0-9_.]{0,80}$/, 'binding id');
const label = z.string().min(1).max(200);
const format = z.enum(['number', 'percent', 'ratio', 'text', 'date', 'duration_ms', 'bytes']);

/** Declarative computation: no expressions, no code. Args are field ids of the same block or binding ids. */
const compute = z.object({
  op: z.enum(['ratio', 'percent', 'difference', 'sum']),
  args: z.array(z.string().max(80)).min(1).max(8),
}).strict();

const metricField = z.object({
  id,
  label,
  binding: bindingId.optional(),
  compute: compute.optional(),
  format: format.optional(),
  unit: z.string().max(30).optional(),
  hidden: z.boolean().optional(),
}).strict().refine((f) => !!f.binding !== !!f.compute, { message: 'a field needs exactly one of binding or compute' });

const column = z.object({ key: z.string().max(80), label, format: format.optional() }).strict();

const base = { id, title: z.string().max(300).optional(), description: z.string().max(1000).optional() };

const metricSpec = z.object({ ...base, type: z.literal('metric'), fields: z.array(metricField).min(1).max(30) }).strict();
const tableSpec = z.object({ ...base, type: z.literal('table'), binding: bindingId, columns: z.array(column).min(1).max(20), limit: z.number().int().min(1).max(500).optional() }).strict();
const chartSpec = z.object({
  ...base,
  type: z.literal('chart'),
  chart: z.enum(['bar', 'horizontal_bar', 'line', 'pie', 'donut', 'stacked_bar']),
  // Either a distribution binding (one series of labelled points) or explicit points from scalar bindings.
  binding: bindingId.optional(),
  points: z.array(z.object({ label, binding: bindingId }).strict()).max(40).optional(),
  series_name: z.string().max(200).optional(),
  unit: z.string().max(30).optional(),
}).strict().refine((c) => !!c.binding !== !!(c.points && c.points.length), { message: 'a chart needs exactly one of binding or points' });
const textSpec = z.object({ ...base, type: z.literal('text'), text: z.string().max(4000), tone: z.enum(['normal', 'info', 'success', 'warning', 'danger']).optional() }).strict();
const timelineSpec = z.object({ ...base, type: z.literal('timeline'), binding: bindingId }).strict();

const blockSpec = z.union([metricSpec, tableSpec, chartSpec, textSpec, timelineSpec]);

const templateDefinition = z.object({
  schema: z.literal(TEMPLATE_SCHEMA).optional(),
  id,
  product: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
  kind: z.enum(['dashboard', 'report']),
  area: z.enum(['overview', 'reports', 'operations', 'members']).optional(),
  title: label,
  description: z.string().max(2000).optional(),
  scope: z.enum(['resource', 'account']),
  blocks: z.array(blockSpec).min(1).max(30),
}).strict();

function issuesOf(error) {
  return (error && Array.isArray(error.issues) ? error.issues : []).slice(0, 12).map((i) => `${(i.path || []).join('.') || '(template)'}: ${i.message}`);
}

/**
 * Validates a definition against the schema AND the adapter's binding catalog.
 * @returns {{ok: boolean, definition: object|null, issues: string[], warnings: string[]}}
 */
function validateTemplate(definition, bindingCatalog = []) {
  const parsed = templateDefinition.safeParse(definition);
  if (!parsed.success) return { ok: false, definition: null, issues: issuesOf(parsed.error), warnings: [] };
  const def = parsed.data;
  const issues = [];
  const warnings = [];
  const catalog = new Map(bindingCatalog.map((b) => [b.id, b]));
  const blockIds = new Set();
  const needBinding = (bid, where, kinds) => {
    const b = catalog.get(bid);
    if (!b) { issues.push(`${where}: binding "${bid}" is not in the ${def.product} data catalog`); return; }
    if (kinds && !kinds.includes(b.kind)) issues.push(`${where}: binding "${bid}" is ${b.kind}, expected ${kinds.join(' or ')}`);
    if (b.scope === 'account' && def.scope === 'resource') issues.push(`${where}: binding "${bid}" is account-wide; this template is per resource`);
    if (b.availability && b.availability !== 'available') warnings.push(`${where}: binding "${bid}" is not available from the backend yet (${b.availability}); it will render as unavailable`);
  };
  def.blocks.forEach((block, bi) => {
    const where = `blocks.${bi}(${block.id})`;
    if (blockIds.has(block.id)) issues.push(`${where}: duplicate block id`);
    blockIds.add(block.id);
    if (block.type === 'metric') {
      const fieldIds = new Set();
      block.fields.forEach((f, fi) => {
        const fw = `${where}.fields.${fi}(${f.id})`;
        if (fieldIds.has(f.id)) issues.push(`${fw}: duplicate field id`);
        if (f.binding) needBinding(f.binding, fw, ['scalar']);
        if (f.compute) {
          for (const arg of f.compute.args) {
            if (!fieldIds.has(arg) && !catalog.has(arg)) issues.push(`${fw}: compute argument "${arg}" is neither an earlier field of this block nor a binding`);
            else if (catalog.has(arg)) needBinding(arg, fw, ['scalar']);
          }
          if (['ratio', 'percent', 'difference'].includes(f.compute.op) && f.compute.args.length !== 2) issues.push(`${fw}: ${f.compute.op} needs exactly 2 arguments`);
        }
        fieldIds.add(f.id);
      });
    } else if (block.type === 'table') {
      needBinding(block.binding, where, ['records']);
      const b = catalog.get(block.binding);
      if (b && Array.isArray(b.columns)) {
        const known = new Set(b.columns.map((c) => c.key));
        for (const c of block.columns) if (!known.has(c.key)) issues.push(`${where}: column "${c.key}" is not provided by binding "${block.binding}" (available: ${[...known].join(', ')})`);
      }
    } else if (block.type === 'chart') {
      if (block.binding) needBinding(block.binding, where, ['distribution', 'records']);
      for (const [pi, p] of (block.points || []).entries()) needBinding(p.binding, `${where}.points.${pi}`, ['scalar']);
    } else if (block.type === 'timeline') {
      needBinding(block.binding, where, ['records']);
    }
  });
  return { ok: issues.length === 0, definition: issues.length ? null : { schema: TEMPLATE_SCHEMA, ...def }, issues, warnings };
}

module.exports = { TEMPLATE_SCHEMA, templateDefinition, validateTemplate };
