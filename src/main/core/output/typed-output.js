'use strict';

/**
 * Typed Output Contract (product-independent) — `native-manager.output.v1`.
 *
 * Every response the Desktop shows (Agent conversation, dashboard, report, plan preview) is a list of typed
 * blocks. The Desktop only does: Receive -> Validate -> Resolve Type -> Render. Agents never send HTML,
 * JavaScript or component code: every field below is plain data, and the renderer decides the markup.
 *
 * Types: text, metric, table, chart, comparison, report, timeline, diff, plan.
 * The Read Runtime Output Layer blocks (heading, facts, warning, references; table with array rows) are accepted
 * and normalized into these types, so there is one contract, not two.
 *
 * Unknown type -> `{type:'unsupported'}`; invalid payload -> `{type:'invalid', issues}`. Neither throws.
 */

const { z } = require('zod');

const OUTPUT_SCHEMA = 'native-manager.output.v1';
const PLAN_SCHEMA = 'native-manager.plan.v1';
const BLOCK_VERSION = 1;
const MAX_BLOCKS = 60;

const str = (max = 2000) => z.string().max(max);
const label = str(200);
const scalar = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]);
const tone = z.enum(['normal', 'info', 'success', 'warning', 'danger']);
const format = z.enum(['number', 'percent', 'ratio', 'text', 'date', 'duration_ms', 'bytes']);
const status = z.enum(['ok', 'unavailable', 'not_synced', 'partial', 'error']);

/** Where the numbers came from: a backend binding (exact), the product route, or the agent's own statement. */
const source = z.object({
  kind: z.enum(['binding', 'product', 'agent', 'computed']),
  ref: str(300).optional(),
  note: str(500).optional(),
}).strict();

const common = {
  version: z.literal(BLOCK_VERSION).optional(),
  id: str(80).optional(),
  title: str(300).optional(),
  template_id: str(80).optional(),
  template_version: z.union([z.number().int(), z.string().max(40)]).optional(),
  source: source.optional(),
};

const textBlock = z.object({
  ...common,
  type: z.literal('text'),
  text: str(20000),
  tone: tone.optional(),
  style: z.enum(['paragraph', 'heading', 'markdown']).optional(),
}).strict();

const metricItem = z.object({
  id: str(80).optional(),
  label,
  value: z.union([z.number(), z.string().max(200), z.null()]),
  unit: str(30).optional(),
  format: format.optional(),
  status: status.optional(),
  note: str(500).optional(),
  delta: z.number().optional(),
  source: source.optional(),
}).strict();

const metricBlock = z.object({
  ...common,
  type: z.literal('metric'),
  items: z.array(metricItem).min(1).max(40),
}).strict();

const column = z.object({ key: str(80), label, format: format.optional() }).strict();

const tableBlock = z.object({
  ...common,
  type: z.literal('table'),
  columns: z.array(column).min(1).max(20),
  rows: z.array(z.union([z.array(scalar).max(20), z.record(z.string(), scalar)])).max(500),
  total: z.number().int().nonnegative().nullable().optional(),
  shown: z.number().int().nonnegative().optional(),
  complete: z.boolean().optional(),
  next_offset: z.number().int().nonnegative().nullable().optional(),
  status: status.optional(),
  note: str(500).optional(),
}).strict();

const point = z.object({ x: str(200), y: z.number().nullable() }).strict();
const chartBlock = z.object({
  ...common,
  type: z.literal('chart'),
  chart: z.enum(['bar', 'horizontal_bar', 'line', 'pie', 'donut', 'stacked_bar']),
  series: z.array(z.object({ name: label, data: z.array(point).max(200) }).strict()).min(1).max(8),
  x_label: label.optional(),
  y_label: label.optional(),
  unit: str(30).optional(),
  status: status.optional(),
  note: str(500).optional(),
}).strict();

const comparisonBlock = z.object({
  ...common,
  type: z.literal('comparison'),
  before_label: label.optional(),
  after_label: label.optional(),
  items: z.array(z.object({
    label,
    before: z.union([z.number(), z.string().max(200), z.null()]),
    after: z.union([z.number(), z.string().max(200), z.null()]),
    unit: str(30).optional(),
    format: format.optional(),
  }).strict()).min(1).max(60),
}).strict();

const timelineBlock = z.object({
  ...common,
  type: z.literal('timeline'),
  events: z.array(z.object({
    at: str(60),
    title: str(300),
    detail: str(2000).optional(),
    status: z.enum(['ok', 'running', 'pending', 'failed', 'unknown']).optional(),
  }).strict()).max(200),
}).strict();

const diffBlock = z.object({
  ...common,
  type: z.literal('diff'),
  subject: str(300).optional(),
  changes: z.array(z.object({
    op: z.enum(['add', 'remove', 'change']),
    path: str(300),
    before: z.unknown().optional(),
    after: z.unknown().optional(),
  }).strict()).max(300),
}).strict();

/** Typed resource identifier: `<type>:<id>` (e.g. `article:6537`, `site:5`, `template:article-report`). */
const typedRef = z.string().regex(/^[a-z][a-z0-9_.-]{0,40}:[A-Za-z0-9_.:-]{1,120}$/, 'typed resource id "<type>:<id>"');

const planStep = z.object({
  id: z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/),
  title: str(300),
  module: z.string().regex(/^[a-z][a-z0-9_.-]{0,60}$/),
  operation: z.string().regex(/^[a-z][a-z0-9_.-]{0,80}$/),
  target: z.object({ type: z.string().regex(/^[a-z][a-z0-9_.-]{0,40}$/), id: typedRef }).strict(),
  payload: z.record(z.string(), z.unknown()).default({}),
  depends_on: z.array(z.string().max(40)).max(40).default([]),
  rationale: str(2000).optional(),
  evidence: z.array(str(200)).max(40).optional(),
  expected_effect: str(1000).optional(),
  risk: z.enum(['low', 'medium', 'high']).optional(),
}).strict();

const planBody = z.object({
  schema: z.literal(PLAN_SCHEMA).optional(),
  plan_id: str(80).optional(),
  title: str(300),
  goal: str(2000),
  product: z.string().regex(/^[a-z][a-z0-9_.-]{0,40}$/),
  scope: z.object({
    resource_type: z.string().regex(/^[a-z][a-z0-9_.-]{0,40}$/),
    resource_ids: z.array(typedRef).min(1).max(50),
    data_language: str(16).optional(),
  }).strict(),
  steps: z.array(planStep).min(1).max(60),
  assumptions: z.array(str(1000)).max(30).optional(),
  open_questions: z.array(str(1000)).max(30).optional(),
  analysis: str(8000).optional(),
}).strict();

const planBlock = z.object({ ...common, type: z.literal('plan'), plan: planBody }).strict();

// A report groups other blocks into sections (one level; no nested reports or plans inside a report).
const sectionChild = z.discriminatedUnion('type', [textBlock, metricBlock, tableBlock, chartBlock, comparisonBlock, timelineBlock, diffBlock]);
const reportBlock = z.object({
  ...common,
  type: z.literal('report'),
  summary: str(8000).optional(),
  sections: z.array(z.object({ title: str(300).optional(), blocks: z.array(sectionChild).max(30) }).strict()).min(1).max(30),
}).strict();

const SCHEMAS = Object.freeze({
  text: textBlock,
  metric: metricBlock,
  table: tableBlock,
  chart: chartBlock,
  comparison: comparisonBlock,
  report: reportBlock,
  timeline: timelineBlock,
  diff: diffBlock,
  plan: planBlock,
});

const OUTPUT_TYPES = Object.freeze(Object.keys(SCHEMAS));

function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

/** Read Runtime Output Layer blocks -> typed blocks (same contract, no second standard). */
function normalizeLegacy(block) {
  if (!isObj(block)) return block;
  switch (block.type) {
    case 'heading': return { type: 'text', style: 'heading', text: String(block.text ?? '') };
    case 'warning': return { type: 'text', tone: 'warning', text: String(block.text ?? '') };
    case 'facts': return {
      type: 'metric',
      ...(block.title ? { title: block.title } : {}),
      items: (Array.isArray(block.items) ? block.items : []).slice(0, 40).map((f) => ({ label: String(f.label ?? ''), value: typeof f.value === 'number' ? f.value : String(f.value ?? ''), format: typeof f.value === 'number' ? 'number' : 'text' })),
    };
    case 'references': return {
      type: 'table',
      title: block.title || 'References',
      columns: [{ key: 'label', label: 'Label' }, { key: 'ref', label: 'Ref' }],
      rows: (Array.isArray(block.items) ? block.items : []).map((r) => ({ label: String(r.label ?? ''), ref: String(r.ref ?? '') })),
    };
    case 'table': {
      if (block.next_offset === undefined || block.next_offset === null) {
        const { next_offset: _n, ...rest } = block;
        return rest;
      }
      return block;
    }
    default: return block;
  }
}

function issuesOf(error) {
  return (error && Array.isArray(error.issues) ? error.issues : []).slice(0, 8).map((i) => `${(i.path || []).join('.') || '(block)'}: ${i.message}`);
}

/**
 * Validates one block. Never throws: returns the parsed block, or a safe `unsupported` / `invalid` block that
 * keeps the original type and the reasons (shown as text by the renderer; never executed).
 */
function validateBlock(raw) {
  const block = normalizeLegacy(raw);
  if (!isObj(block) || typeof block.type !== 'string') {
    return { type: 'invalid', original_type: null, issues: ['block must be an object with a string "type"'] };
  }
  const schema = SCHEMAS[block.type];
  if (!schema) return { type: 'unsupported', original_type: block.type.slice(0, 60), issues: [`unknown output type "${block.type.slice(0, 60)}"`] };
  const parsed = schema.safeParse(block);
  if (!parsed.success) return { type: 'invalid', original_type: block.type, issues: issuesOf(parsed.error), title: typeof block.title === 'string' ? block.title.slice(0, 300) : undefined };
  return { version: BLOCK_VERSION, ...parsed.data };
}

/**
 * Validates a whole response (`{schema, blocks}` or a bare block list).
 * @returns {{schema: string, blocks: object[], valid: number, rejected: number}}
 */
function validateResponse(input) {
  let blocks = [];
  if (Array.isArray(input)) blocks = input;
  else if (isObj(input) && Array.isArray(input.blocks)) blocks = input.blocks;
  else if (isObj(input) && typeof input.type === 'string') blocks = [input];
  const out = blocks.slice(0, MAX_BLOCKS).map(validateBlock);
  if (blocks.length > MAX_BLOCKS) out.push({ type: 'text', tone: 'warning', text: `${blocks.length - MAX_BLOCKS} more blocks were omitted (limit ${MAX_BLOCKS}).`, version: BLOCK_VERSION });
  const rejected = out.filter((b) => b.type === 'invalid' || b.type === 'unsupported').length;
  return { schema: OUTPUT_SCHEMA, blocks: out, valid: out.length - rejected, rejected };
}

/** Plan body validation only (used by the Plan lifecycle). */
function validatePlanBody(plan) {
  const parsed = planBody.safeParse(plan);
  return parsed.success ? { ok: true, plan: parsed.data, issues: [] } : { ok: false, plan: null, issues: issuesOf(parsed.error) };
}

/** Compact contract description given to native agents (data only; they never write markup). */
function contractForAgents() {
  return {
    schema: OUTPUT_SCHEMA,
    fence: 'manager-output',
    rules: [
      'Emit typed blocks as JSON inside one fenced block: ```manager-output {"schema":"native-manager.output.v1","blocks":[...]} ```.',
      'Never emit HTML, JavaScript, CSS or component code. Only the block types below.',
      'Numbers must come from the product data you were given or read with a tool; set source.kind="product" with source.ref (capability or resource) for them, or "agent" for your own estimates.',
      'If data for a requested field does not exist, say so in a text block (tone "warning") and do not invent a value.',
      'A change request is always a plan block (never claim a change was applied).',
    ],
    types: {
      text: '{type:"text", text, tone?:normal|info|success|warning|danger, style?:paragraph|heading|markdown}',
      metric: '{type:"metric", title?, items:[{label, value:number|string|null, unit?, format?:number|percent|ratio|text, status?:ok|unavailable|not_synced, source?}]}',
      table: '{type:"table", title?, columns:[{key,label,format?}], rows:[{<key>:value}], total?, complete?}',
      chart: '{type:"chart", title?, chart:bar|horizontal_bar|line|pie|donut|stacked_bar, series:[{name, data:[{x:string, y:number|null}]}], unit?}',
      comparison: '{type:"comparison", title?, before_label?, after_label?, items:[{label, before, after, unit?}]}',
      report: '{type:"report", title, summary?, sections:[{title?, blocks:[text|metric|table|chart|comparison|timeline|diff]}]}',
      timeline: '{type:"timeline", title?, events:[{at, title, detail?, status?:ok|running|pending|failed|unknown}]}',
      diff: '{type:"diff", title?, subject?, changes:[{op:add|remove|change, path, before?, after?}]}',
      plan: `{type:"plan", plan:{schema:"${PLAN_SCHEMA}", title, goal, product, scope:{resource_type, resource_ids:["<type>:<id>"], data_language?}, analysis?, steps:[{id, title, module, operation, target:{type, id:"<type>:<id>"}, payload:{}, depends_on:[step ids], rationale?, evidence?:[refs], expected_effect?, risk?:low|medium|high}], assumptions?, open_questions?}}`,
    },
  };
}

module.exports = {
  OUTPUT_SCHEMA,
  PLAN_SCHEMA,
  BLOCK_VERSION,
  OUTPUT_TYPES,
  SCHEMAS,
  validateBlock,
  validateResponse,
  validatePlanBody,
  normalizeLegacy,
  contractForAgents,
  typedRef,
};
