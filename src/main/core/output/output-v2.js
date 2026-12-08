'use strict';
/**
 * Native Manager Output Contract V2 (`native-manager.output.v2`, r2) — V0.4 WP2.
 * Specification: D:\AI-Workspace\docs\seo-ops\Native-Manager-Plan-V2-Design (RECOMMENDED_CONTRACT r2) + owner O1–O11.
 *
 * Plan → Work Groups → Items. One group shape, no group kind, no nesting.
 *  - The Agent decides business content (relevance, priority, treatment = registry action, proposed values, enrichment).
 *  - The system owns structure, the action registry, population bindings, the retrieval ledger, coverage numbers,
 *    original data (hydrated by ref), impact counts and index hints. The Agent never supplies authoritative originals.
 *  - Validation never repairs or drops: one correction turn, then the answer is shown as text with its issues.
 *  - Per-answer item cap (100) is technical; logical groups continue across batches by stable `key`.
 */
const { z } = require('zod');

const OUTPUT_SCHEMA = 'native-manager.output.v2';
const REVISION = 2;
const MAX_GROUPS = 20;
const MAX_ITEMS_PER_RESPONSE = 100; // technical batch size per answer; logical groups continue across batches

const ref = (types) => z.string().regex(new RegExp(`^(${types.join('|')}):[0-9]+$`), `typed ref ${types.join('|')}:<id>`);
const anyRef = ref(['site', 'article', 'keyword', 'topic', 'keyword_group', 'task', 'content_plan', 'pool_item']);
const text = (max) => z.string().trim().min(1).max(max);
const urgency = z.number().int().min(1).max(5);
const RELEVANCE = ['irrelevant', 'limited', 'adjacent', 'direct', 'core'];
const QUICK_FIXES = ['faq', 'featured_snippet', 'cta', 'meta'];

/**
 * Action registry (system-owned; the ONLY place operations are defined).
 * route  = what approval does (see core/plans/plan-v2-routes.js).
 * enrich = approval also persists the item's enrichment for retained records (WP8); never for exclude/quarantine.
 * index_check = article recommendations that show the owner index-risk hint.
 * Keyword merge is intentionally absent (owner O11): keywords keep their identity.
 */
const ACTIONS = {
  // ---- Keywords
  'keyword.keep': { item_type: 'keyword', level: 'item', route: 'enrich_only', enrich: true, status: 'new_workflow', label: 'Giữ nguyên (chỉ ghi phân loại)', proposed: z.object({}).strict() },
  'keyword.limit': { item_type: 'keyword', level: 'item', route: 'enrich_only', enrich: true, status: 'new_workflow', label: 'Giữ, hạn chế đầu tư thêm', proposed: z.object({}).strict() },
  'keyword.exclude': { item_type: 'keyword', level: 'item', route: 'keyword_exclusion', enrich: false, status: 'missing_registry', reversible: true, label: 'Loại khỏi tập ứng viên của website (không xoá dữ liệu)',
    proposed: z.object({ duplicate_of: ref(['keyword']).optional() }).strict(), service: 'website-scoped keyword exclusion (O2)' },
  'keyword.assign_topic': { item_type: 'keyword', level: 'item', route: 'topic_membership', enrich: true, status: 'missing_registry', reversible: true, label: 'Chuyển sang chủ đề phù hợp', proposed: z.object({ topic_ref: ref(['topic']) }).strict(), service: 'TopicMoveKeywordService::move (manual + locked; refuses locked memberships/topics; no caller yet)' },
  'keyword.assign_group': { item_type: 'keyword', level: 'item', route: 'keyword_group_membership', enrich: true, status: 'missing_registry', reversible: true, label: 'Chuyển sang nhóm từ khóa phù hợp (nhóm ngữ nghĩa hiện có)', proposed: z.object({ group_ref: ref(['keyword_group']) }).strict(), service: 'KeywordGroupManualService::assignKeyword (source=manual, protected from semantic refresh)' },
  'keyword.new_article': { item_type: 'keyword', level: 'item', route: 'content_plan_explicit', enrich: true, status: 'new_workflow', label: 'Bài mới (Content Plan · đúng từ khoá này)',
    proposed: z.object({ title: text(300), description: text(1000), writing_direction: text(2000).optional(), urgency }).strict(), service: 'ContentPlanService::create + explicit refs (extension)' },
  // ---- Topics
  'topic.keep': { item_type: 'topic', level: 'item', route: 'enrich_only', enrich: true, status: 'new_workflow', label: 'Giữ nguyên (chỉ ghi phân loại)', proposed: z.object({}).strict() },
  'topic.limit': { item_type: 'topic', level: 'item', route: 'enrich_only', enrich: true, status: 'new_workflow', label: 'Giữ, hạn chế mở rộng', proposed: z.object({}).strict() },
  'topic.exclude': { item_type: 'topic', level: 'item', route: 'topic_exclusion', enrich: false, status: 'missing_registry', reversible: true, label: 'Loại chủ đề khỏi MCP (không xoá)', proposed: z.object({}).strict(), service: 'TopicMcpExclusionService::exclude' },
  'topic.merge_into': { item_type: 'topic', level: 'item', route: 'topic_merge', enrich: false, status: 'missing_registry', reversible: false, label: 'Gộp vào chủ đề giữ lại (ghi quyết định; gộp thực hiện thủ công)', proposed: z.object({ into_ref: ref(['topic']) }).strict(), service: 'decision only in V0.4 (TopicMergeService has no production caller; irreversible)' },
  'topic.needs_content': { item_type: 'topic', level: 'item', route: 'content_plan_hint', enrich: true, status: 'new_workflow', label: 'Cần thêm nội dung (gợi ý cho Content Plan · Bài mới)', proposed: z.object({ urgency, note: text(500).optional() }).strict() },
  // ---- Articles (treatments)
  'article.keep': { item_type: 'article', level: 'item', route: 'enrich_only', enrich: true, status: 'new_workflow', label: 'Giữ nguyên', proposed: z.object({}).strict() },
  'article.limit': { item_type: 'article', level: 'item', route: 'enrich_only', enrich: true, status: 'new_workflow', label: 'Giữ, không đầu tư thêm chủ đề tương tự', proposed: z.object({}).strict() },
  'article.quick_fix': { item_type: 'article', level: 'item', route: 'quick_fix', enrich: true, status: 'needs_batch', label: 'Sửa nhanh (FAQ / Featured Snippet / CTA / Meta)',
    proposed: z.object({ fixes: z.array(z.enum(QUICK_FIXES)).min(1).max(4), meta: z.object({ title: text(300).optional(), meta_description: text(400).optional(), focus_keyword: text(200).optional() }).strict().optional() }).strict()
      .refine((p) => !p.meta || p.fixes.includes('meta'), { message: 'meta values require fixes to include "meta"' }),
    service: 'ArticleFaqGeneratorService · ArticleFeaturedSnippetGeneratorService · CtaAutomationService · ArticleEditorSeoMetaService (via ExternalAgentSpecializedFeatureService pattern)' },
  'article.rewrite': { item_type: 'article', level: 'item', route: 'content_plan_explicit', enrich: true, status: 'new_workflow', index_check: true, label: 'Viết lại (giữ chủ đề và hướng nội dung)',
    proposed: z.object({ title: text(300).optional(), primary_keyword: text(200).optional(), description: text(1000), writing_direction: text(2000).optional(), urgency }).strict(), service: 'Content Plan Rewrite + explicit refs (extension)' },
  'article.full_rewrite': { item_type: 'article', level: 'item', route: 'content_plan_explicit', enrich: true, status: 'new_workflow', index_check: true, label: 'Viết lại toàn bộ (nội dung mới, giữ ID bài, không đổi URL)',
    proposed: z.object({ title: text(300), primary_keyword: text(200), description: text(1000), writing_direction: text(2000), urgency }).strict(), service: 'Content Plan Rewrite + explicit refs (extension); URL change = separate decision' },
  'article.quarantine': { item_type: 'article', level: 'item', route: 'quarantine', enrich: false, status: 'missing_registry', reversible: true, index_check: true, label: 'Cách ly (Quarantine) — không xoá/không gỡ WordPress', proposed: z.object({}).strict(), service: 'ContentQuarantineService::quarantine (workflow quarantine.add exists)' },
  // ---- Internal links / workflows
  'internal_link.need_inbound': { item_type: 'article', level: 'item', route: 'link_pool', enrich: false, status: 'existing', label: 'Yêu cầu inbound link (Link Pool)', proposed: z.object({ anchor_hint: text(200) }).strict(), service: 'InternalLinkPoolService::replenish (only articles with 0 inbound)' },
  'link_pool.replenish': { item_type: 'none', level: 'group', route: 'link_pool', status: 'existing', label: 'Bổ sung Link Pool (batch 100)', parameters: z.object({}).strict(), service: 'InternalLinkPoolService::candidates/replenish' },
  'content_plan.start': { item_type: 'none', level: 'group', route: 'content_plan_parameters', status: 'existing', label: 'Mở Content Plan theo tham số (backend chọn ứng viên)',
    parameters: z.object({ count: z.number().int().min(1).max(200), rewrite_percent: z.number().int().min(0).max(100), article_scope: z.enum(['outside_projects', 'inside_projects', 'entire_site']) }).strict(), service: 'ContentPlanService::create' },
};

const enrichment = z.object({
  search_intent: z.enum(['informational', 'commercial', 'transactional', 'navigational']).optional(),
  audience: text(120).optional(),
  industry: text(120).optional(),
  product_category: text(120).optional(),
  semantic_tags: z.array(text(60)).max(8).optional(),
}).strict();

const item = z.object({
  ref: anyRef,
  relevance: z.enum(RELEVANCE).optional(),
  priority: z.number().int().min(1).max(5).optional(),
  proposed: z.record(z.string(), z.unknown()).optional(),
  reason: text(1000),
  evidence: z.array(z.string().max(200)).max(20).optional(),
  confidence: z.enum(['high', 'medium', 'low']).optional(),
  enrichment: enrichment.optional(),
}).strict();

const capability = z.object({ title: text(200), need: text(1000), reason: text(1000), scope: text(500) }).strict();

const group = z.object({
  id: z.string().regex(/^g[0-9]{1,2}$/),
  key: z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/).optional(), // stable identity across batches
  title: text(200),
  problem: text(1500),
  direction: text(1500),
  item_type: z.enum(['keyword', 'topic', 'article', 'none']),
  action: z.string().max(80).nullable(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  population: z.string().max(80), // system binding id from context (e.g. "keywords.all"); never a free description
  evaluated: z.number().int().nonnegative(), // records the Agent says it evaluated for this group
  method: text(300),
  next: z.object({ description: text(300), query: text(300) }).strict().nullable().optional(), // advice only; the system derives next from the ledger
  items: z.array(item).max(MAX_ITEMS_PER_RESPONSE),
  capability_required: capability.optional(),
  depends_on: z.array(z.string()).max(20).optional(),
  priority: z.number().int().min(1).max(5),
}).strict();

const plan = z.object({ title: text(300), objective: text(2000), groups: z.array(group).min(1).max(MAX_GROUPS), open_questions: z.array(text(1000)).max(20).optional() }).strict();

const envelope = z.object({
  schema: z.literal(OUTPUT_SCHEMA),
  kind: z.enum(['analysis', 'decision']),
  scope: z.object({ site: ref(['site']), data_language: z.string().regex(/^[a-z]{2,3}$/) }).strict(),
  summary: text(4000),
  continues: z.object({ batch: z.number().int().min(2).max(100) }).strict().optional(), // continuation batch of an existing plan
  plan: plan.optional(),
  blocks: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
  notes: z.array(text(1000)).max(20).optional(),
}).strict();

const issuesOf = (err) => err.issues.map((i) => ({ level: 'error', path: i.path.join('.') || '(root)', message: i.message }));

/**
 * ctx: { site, dataLanguage,
 *        bindings: { "<binding id>": { label, total, eligible?, item_type } }   — system population bindings
 *        ledger:   { keyword: Set(refs), topic: Set, article: Set }             — refs actually delivered to the Agent this turn
 *      }
 */
function semantic(env, ctx = {}) {
  const out = [];
  const err = (path, message) => out.push({ level: 'error', path, message });
  const warn = (path, message) => out.push({ level: 'warning', path, message });
  if (ctx.site && env.scope.site !== ctx.site) err('scope.site', `scope ${env.scope.site} != conversation ${ctx.site}`);
  if (ctx.dataLanguage && env.scope.data_language !== ctx.dataLanguage) err('scope.data_language', `language ${env.scope.data_language} != ${ctx.dataLanguage}`);
  if (env.kind === 'decision' && !env.plan) err('plan', 'kind "decision" requires plan');
  if (env.kind === 'analysis' && env.plan) err('plan', 'kind "analysis" must not carry a plan; use kind "decision"');
  if (!env.plan) return out;
  const ids = new Set();
  const keys = new Set();
  const excluded = new Set(env.plan.groups.filter((g) => /.exclude$/.test(g.action || '')).flatMap((g) => g.items.map((i) => i.ref)));
  env.plan.groups.forEach((g, gi) => {
    const p = `plan.groups.${gi}`;
    if (ids.has(g.id)) err(`${p}.id`, `duplicate group id ${g.id}`);
    ids.add(g.id);
    if (g.key) { if (keys.has(g.key)) err(`${p}.key`, `duplicate group key ${g.key}`); keys.add(g.key); }
    const a = g.action ? ACTIONS[g.action] : null;
    if (g.action && !a) err(`${p}.action`, `unknown action "${g.action}". Use a registry action, or action null + capability_required only when the system genuinely cannot do it.`);
    if (a && a.item_type !== g.item_type) err(`${p}.item_type`, `action ${g.action} works on ${a.item_type}, not ${g.item_type}`);
    if (!g.action && g.items.some((it) => it.proposed)) err(p, 'items carry proposed values but the group has no action');
    if (a && a.level === 'group') { const r = a.parameters.safeParse(g.parameters || {}); if (!r.success) r.error.issues.forEach((i) => err(`${p}.parameters.${i.path.join('.')}`, i.message)); }
    else if (g.parameters) err(`${p}.parameters`, 'parameters are only allowed for group-level actions');
    // population binding (system-owned)
    const b = ctx.bindings ? ctx.bindings[g.population] : undefined;
    if (ctx.bindings && !b) err(`${p}.population`, `"${g.population}" is not a population binding id supplied in this turn (use one id; composites are not allowed)`);
    if (b && b.item_type && g.item_type !== 'none' && b.item_type !== g.item_type) err(`${p}.population`, `binding ${g.population} counts ${b.item_type}, group items are ${g.item_type}`);
    if (b && g.evaluated > (b.eligible ?? b.total)) err(`${p}.evaluated`, `evaluated ${g.evaluated} > population ${b.eligible ?? b.total}`);
    // retrieval ledger (what the runtime actually delivered)
    if (ctx.ledger && g.item_type !== 'none') {
      const got = ctx.ledger[g.item_type];
      const retrieved = got ? got.size : 0;
      if (g.evaluated > retrieved && !env.continues) err(`${p}.evaluated`, `evaluated ${g.evaluated} > ${retrieved} ${g.item_type} records actually retrieved in this investigation`);
      g.items.forEach((it, ii) => { if (got && !got.has(it.ref)) err(`${p}.items.${ii}.ref`, `${it.ref} was not retrieved in this investigation`); });
    }
    if (g.items.length > g.evaluated && g.item_type !== 'none') err(`${p}.items`, `${g.items.length} items but only ${g.evaluated} evaluated`);
    const total = b ? (b.eligible ?? b.total) : null;
    if (total !== null && g.evaluated < total && /(toàn bộ|tất cả|\ball\b|entire|every)/i.test(`${g.title} ${g.problem}`)) warn(`${p}.title`, 'wording claims the whole population but evaluation is incomplete');
    // items
    const seen = new Set();
    g.items.forEach((it, ii) => {
      const ip = `${p}.items.${ii}`;
      const type = it.ref.split(':')[0];
      if (g.item_type !== 'none' && type !== g.item_type) err(`${ip}.ref`, `${it.ref} is not a ${g.item_type}`);
      if (seen.has(it.ref)) err(`${ip}.ref`, `duplicate item ${it.ref} in group`);
      seen.add(it.ref);
      if (g.item_type !== 'none' && !it.relevance) err(`${ip}.relevance`, 'relevance is required for every record (irrelevant|limited|adjacent|direct|core)');
      if (a && a.level === 'item') {
        if (it.proposed === undefined) { if (!a.proposed.safeParse({}).success) err(`${ip}.proposed`, `action ${g.action} requires proposed`); }
        else { const r = a.proposed.safeParse(it.proposed); if (!r.success) r.error.issues.forEach((i) => err(`${ip}.proposed.${i.path.join('.')}`, i.message)); }
        if (it.proposed && it.proposed.duplicate_of === it.ref) err(`${ip}.proposed.duplicate_of`, 'a keyword cannot duplicate itself');
        if (it.proposed && it.proposed.duplicate_of && ctx.ledger && ctx.ledger.keyword && !ctx.ledger.keyword.has(it.proposed.duplicate_of)) err(`${ip}.proposed.duplicate_of`, `${it.proposed.duplicate_of} was not retrieved in this investigation`);
        if (it.proposed && it.proposed.duplicate_of && excluded.has(it.proposed.duplicate_of)) err(`${ip}.proposed.duplicate_of`, `${it.proposed.duplicate_of} is itself excluded; point to the retained keyword`);
      }
      // relevance vs treatment consistency (warnings: business judgement stays with the Agent)
      if (a && /\.(exclude|quarantine)$/.test(g.action) && ['direct', 'core'].includes(it.relevance) && !(it.proposed && it.proposed.duplicate_of)) warn(`${ip}.relevance`, `${it.relevance} record proposed for ${g.action}`);
      if (a && /\.limit$/.test(g.action) && ['direct', 'core'].includes(it.relevance)) warn(`${ip}.relevance`, `${it.relevance} record proposed for limit`);
      if (it.enrichment && a && a.enrich === false) warn(`${ip}.enrichment`, `enrichment is not applied for ${g.action} (excluded/removed records are not enriched)`);
    });
  });
  env.plan.groups.forEach((g, gi) => (g.depends_on || []).forEach((d) => { if (!ids.has(d) || d === g.id) err(`plan.groups.${gi}.depends_on`, `unknown or self dependency ${d}`); }));
  return out;
}

/**
 * Owner index-risk heuristic (O4) — NOT a verified index state. Uses the current year dynamically.
 * Year = authoritative original publication date only (never created_at). Stored GSC Index Health (O10) is shown
 * as recorded, with its observation date; no inspection is ever requested from here.
 */
function indexHint(article, action, now = new Date()) {
  if (!article) return null;
  const date = article.published_at || null;
  const year = date ? Number(String(date).slice(0, 4)) : null;
  const url = article.url || null;
  const cy = now.getUTCFullYear();
  const relevantAction = !!(ACTIONS[action] && ACTIONS[action].index_check);
  const warn = relevantAction && year !== null && year >= cy - 1;
  const health = article.index_health && article.index_health.status ? { status: article.index_health.status, observed_at: article.index_health.observed_at || null, source: article.index_health.source || null } : null;
  return {
    year, date_source: date ? 'published_at' : null,
    warn, label: year ? String(year) : null,
    google_url: url ? `https://www.google.com/search?q=${encodeURIComponent(`site:${url}`)}` : null,
    url_missing: !url,
    index_health: health,
  };
}

/** L4 hydration: originals, impact counts and index hints come from system data, never from the Agent. */
function hydrate(env, sys = {}, ctx = {}) {
  const issues = [];
  if (!env.plan) return { plan: null, issues };
  const lookup = sys.lookup || (() => null);
  const impact = sys.impact || (() => null);
  const groups = env.plan.groups.map((g, gi) => {
    const b = ctx.bindings ? ctx.bindings[g.population] : null;
    // A request-scoped population (request.records) counts only the named records of this type (B-69).
    const scoped = b && Array.isArray(b.refs) && g.item_type !== 'none' ? b.refs.filter((r) => r.startsWith(`${g.item_type}:`)) : null;
    const read = ctx.ledger && g.item_type !== 'none' ? (ctx.ledger[g.item_type] || new Set()) : null;
    const retrieved = read ? (scoped ? scoped.filter((r) => read.has(r)).length : read.size) : null;
    const total = scoped ? scoped.length : (b ? (b.eligible ?? b.total) : null);
    const coverage = {
      population: b ? b.label : g.population, total, retrieved, evaluated: g.evaluated, recommended: g.items.length, approved: null,
      status: total === null ? 'unknown' : (g.evaluated === 0 ? 'none' : (g.evaluated >= total ? 'complete' : 'incomplete')),
    };
    // Next page comes from the runtime ledger (what was actually read), never from the Agent (V0.4 WP3).
    coverage.next = coverage.status === 'incomplete' && ctx.next && g.item_type !== 'none' ? (ctx.next[g.item_type] || null) : null;
    coverage.text = coverageText(coverage, g.item_type);
    return {
      ...g, coverage,
      items: g.items.map((it, ii) => {
        const original = lookup(it.ref);
        if (!original) issues.push({ level: 'error', path: `plan.groups.${gi}.items.${ii}.ref`, message: `${it.ref} not found (kept, marked unresolved)` });
        const out = { ...it, original: original || null, resolved: !!original, impact: impact(it.ref) };
        if (it.ref.startsWith('article:')) out.index = indexHint(original, g.action, sys.now);
        return out;
      }),
    };
  });
  return { plan: { ...env.plan, groups }, issues };
}

const nf = (n) => (n === null || n === undefined ? '?' : Number(n).toLocaleString('vi-VN'));
const NOUN = { keyword: 'từ khóa', topic: 'chủ đề', article: 'bài', none: 'mục' };
function coverageText(c, type) {
  if (c.status === 'unknown') return `Đã đánh giá ${nf(c.evaluated)} ${NOUN[type]} · tổng chưa xác định`;
  if (c.status === 'none') return `Chưa đánh giá bản ghi nào · phạm vi ${nf(c.total)} ${NOUN[type]}`;
  const r = c.retrieved !== null ? `Đã đọc ${nf(c.retrieved)}/${nf(c.total)} · ` : '';
  return `${r}Đánh giá ${nf(c.evaluated)} · Đề xuất ${nf(c.recommended)} · ${c.status === 'complete' ? 'Đầy đủ' : 'Chưa đầy đủ'}`;
}

/** Merge continuation batches into one plan: groups by key (fallback id), items deduped by ref; conflicting duplicates = error. */
function mergeBatches(envs) {
  const issues = [];
  const base = JSON.parse(JSON.stringify(envs[0]));
  const byKey = new Map(base.plan.groups.map((g) => [g.key || g.id, g]));
  for (const e of envs.slice(1)) {
    for (const g of e.plan.groups) {
      const k = g.key || g.id;
      const tgt = byKey.get(k);
      if (!tgt) { base.plan.groups.push(g); byKey.set(k, g); continue; }
      if (tgt.action !== g.action) { issues.push({ level: 'error', path: `group ${k}`, message: `batch changes action ${tgt.action} → ${g.action}` }); continue; }
      const have = new Map(tgt.items.map((i) => [i.ref, i]));
      for (const it of g.items) {
        const prev = have.get(it.ref);
        if (!prev) { tgt.items.push(it); have.set(it.ref, it); continue; }
        if (JSON.stringify(prev.proposed || {}) !== JSON.stringify(it.proposed || {})) issues.push({ level: 'error', path: `group ${k} ${it.ref}`, message: 'same record proposed differently in two batches' });
      }
      tgt.evaluated += g.evaluated;
      tgt.next = g.next;
    }
  }
  return { envelope: base, issues };
}

const FENCE = /```(?:manager-output)[^\n]*\n([\s\S]*?)```/g;

function validate(textIn, ctx = {}, sys = null) {
  const fences = [...String(textIn).matchAll(FENCE)];
  if (fences.length !== 1) return { ok: false, issues: [{ level: 'error', path: '(fence)', message: `expected exactly one \`\`\`manager-output fence, found ${fences.length}` }] };
  let json;
  try { json = JSON.parse(fences[0][1]); } catch (e) { return { ok: false, issues: [{ level: 'error', path: '(json)', message: `JSON parse error: ${e.message}` }] }; }
  const r = envelope.safeParse(json);
  if (!r.success) return { ok: false, raw: json, issues: issuesOf(r.error) };
  const issues = semantic(r.data, ctx);
  let hydrated = null;
  if (sys) { const h = hydrate(r.data, sys, ctx); hydrated = h.plan; issues.push(...h.issues); }
  return { ok: !issues.some((i) => i.level === 'error'), envelope: r.data, hydrated, issues };
}

/** Compact provider contract text (identical for every provider). bindings = population ids for this turn. */
function providerContract(bindings = {}) {
  const actions = Object.entries(ACTIONS).map(([id, a]) => {
    const shape = a.level === 'item' ? `proposed ${JSON.stringify(z.toJSONSchema(a.proposed, { unrepresentable: 'any' }).properties || {})}` : `parameters ${JSON.stringify(z.toJSONSchema(a.parameters, { unrepresentable: 'any' }).properties || {})}`;
    return `- ${id} (${a.item_type}, ${a.level}): ${a.label}. ${shape}`;
  }).join('\n');
  const bl = Object.entries(bindings).map(([id, b]) => `- ${id}: ${b.label} (${b.item_type || 'none'}, total ${b.eligible ?? b.total})`).join('\n') || '- (none supplied)';
  return [
    'OUTPUT CONTRACT native-manager.output.v2 — prose optional + EXACTLY ONE fenced block ```manager-output with one JSON object:',
    '{"schema":"native-manager.output.v2","kind":"analysis"|"decision","scope":{"site":"site:<id>","data_language":"vi"},"summary":"...","plan":{...} (only kind=decision),"notes":["<data limitation>"]}',
    'plan = {"title","objective","groups":[group,...] (1-20),"open_questions":[...]?}',
    'group = {"id":"g1","key":"<stable-slug>"?,"title","problem","direction","item_type":"keyword|topic|article|none","action":"<registry id>"|null,"parameters":{...}? (group-level actions only),',
    '  "population":"<ONE binding id from POPULATIONS>","evaluated":<records you actually evaluated for this group>,"method":"<how>",',
    '  "items":[item,...] (max 100 per answer),"capability_required":{"title","need","reason","scope"}?,"depends_on":["g1"]?,"priority":1-5}',
    'item = {"ref":"<type>:<id>","relevance":"irrelevant|limited|adjacent|direct|core","priority":1-5?,"proposed":{...per action}? (omit when the action takes no values),"reason","evidence":["<refs>"]?,"confidence":"high|medium|low"?,',
    '  "enrichment":{"search_intent":"informational|commercial|transactional|navigational"?,"audience"?,"industry"?,"product_category"?,"semantic_tags":[...]?}?}',
    'RULES:',
    '1. One group = one shared problem + one treatment (action). No nesting. Different problems or treatments = different groups.',
    '2. Put EVERY evaluated record that belongs to a group in items. Never pick examples. More than 100 records: answer the first 100; the system continues the same group key in the next batch (it knows the next page from what was actually read).',
    '3. Three separate dimensions per record: relevance (strategic fit to THIS business), priority (1 = handle first … 5 = later; owner scale), treatment (= the group action). High relevance does not mean high priority; a core record that is already good is "keep".',
    '4. Relevance: irrelevant = no useful link to the business or its audience; limited = weak link, keep existing value but do not expand; adjacent = not a product, but serves the same audience and can bring traffic/internal links; direct = about a product/service the business sells; core = the main business offer. Do not invent traffic, ranking or conversion numbers.',
    '5. limited ≠ excluded. Keywords are never merged: related keywords are kept and grouped (keyword.assign_group) or moved to the right topic (keyword.assign_topic); a genuinely redundant duplicate may be excluded with duplicate_of pointing to the retained keyword, but sharing search intent or meaning alone is NOT a reason to exclude. Use *.limit to keep without expanding; use *.exclude only for irrelevant/duplicate records. Exclusion removes a record from candidate pools only; it never deletes data.',
    '6. Article treatment: keep (no change) · limit · quick_fix (only small targeted fixes: faq, featured_snippet, cta, meta) · rewrite (same topic/direction) · full_rewrite (new content on the same article ID; keyword/title/direction may change; URL never changes) · quarantine (out of future planning; never deletes or unpublishes WordPress).',
    '7. Do NOT write original/current values, relationship counts, URLs, dates or index status. The system shows them.',
    '8. population must be ONE id from POPULATIONS below (use request.records only for the specific records the user asked about). evaluated = records you actually looked at, never more than were read. The system computes totals, retrieved counts, coverage and the next page.',
    '9. action must be a registry id and item_type must match. If no action fits and the system truly cannot do it, action null + capability_required. Never invent an action.',
    '10. enrichment = classification you already formed for retained records (not for excluded/quarantined ones). It is written back only after the Manager approves. Reads may return approved_assessments (earlier Manager-approved classifications per record): start from them, keep source "manual" values, and change a value only with a stated reason (reassessment).',
    '11. A plain fact question is kind "analysis" with no plan. Nothing is executed by your answer.',
    'POPULATIONS:', bl,
    'ACTION REGISTRY:', actions,
  ].join('\n');
}

module.exports = { OUTPUT_SCHEMA, REVISION, ACTIONS, RELEVANCE, QUICK_FIXES, MAX_ITEMS_PER_RESPONSE, envelope, semantic, hydrate, validate, mergeBatches, indexHint, coverageText, providerContract };
