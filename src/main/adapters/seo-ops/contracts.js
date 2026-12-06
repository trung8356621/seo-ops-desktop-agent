'use strict';

/**
 * SEO-OPS write contracts for Plan Preview. Typed target + operation + payload schema per module.
 * `execution: 'not_enabled'` for every business contract in this milestone (read-only business boundary):
 * a plan can be drafted, edited, validated and approved, but no handler runs and no data changes.
 *
 * Content Project rule (kept from earlier decisions): a content_project step is the LAST step of a plan and is
 * outside rollback; once the Article Generator starts, the whole plan is rollback-locked and further changes
 * need a new plan.
 */

const { z } = require('zod');

const ref = (type) => z.string().regex(new RegExp(`^${type}:[0-9]+$`), `${type}:<id>`);
const lang = z.string().regex(/^[a-z]{2,3}(-[A-Za-z]{2})?$/).optional();
const text = (max) => z.string().min(1).max(max);

const C = (module, operation, target_type, label, payload, extra = {}) => ({
  module, operation, target_type, label, payload, execution: 'not_enabled', rollback: 'supported', ...extra,
  payloadDoc: describe(payload),
});

/**
 * Payload description for the native agent and the UI: the full JSON Schema of the zod payload (enum values, nested
 * item shapes, required keys, additionalProperties:false). Type names alone made agents guess field names.
 */
function describe(schema) {
  try {
    const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
    delete json.$schema;
    return json;
  } catch { return null; }
}

const WRITE_CONTRACTS = [
  // Keywords / topics
  C('seo.keywords', 'keyword.add', 'site', 'Thêm từ khóa vào Keyword inventory', z.object({ phrases: z.array(text(200)).min(1).max(200), language: lang, topic_ref: ref('topic').optional() }).strict()),
  C('seo.keywords', 'keyword.assign_topic', 'keyword', 'Gán từ khóa vào chủ đề', z.object({ topic_ref: ref('topic') }).strict()),
  C('seo.keywords', 'keyword.archive', 'keyword', 'Lưu trữ (ẩn) từ khóa', z.object({ reason: text(500) }).strict()),
  C('seo.topics', 'topic.create', 'site', 'Tạo chủ đề (cluster) mới', z.object({ name: text(200), language: lang, keyword_refs: z.array(ref('keyword')).max(500).default([]) }).strict()),
  C('seo.topics', 'topic.merge', 'topic', 'Gộp chủ đề', z.object({ into_topic_ref: ref('topic') }).strict()),
  // Internal links
  C('seo.internal_links', 'internal_link.add', 'article', 'Thêm internal link từ bài nguồn', z.object({ to_article_ref: ref('article'), anchor_text: text(200), placement: z.enum(['intro', 'body', 'conclusion', 'related']).optional() }).strict()),
  C('seo.internal_links', 'internal_link.remove', 'article', 'Gỡ internal link', z.object({ to_article_ref: ref('article').optional(), url: z.string().url().optional() }).strict()
    .refine((p) => !!(p.to_article_ref || p.url), { message: 'to_article_ref or url is required' })),
  C('seo.internal_links', 'internal_link.fix_broken', 'article', 'Sửa link hỏng', z.object({ broken_url: z.string().max(2000), replacement_article_ref: ref('article').optional() }).strict()),
  // Articles
  C('seo.articles', 'article.update_meta', 'article', 'Cập nhật meta (title, meta description, focus keyword)', z.object({ fields: z.object({ title: text(300).optional(), meta_description: text(400).optional(), focus_keyword: text(200).optional() }).strict() }).strict()),
  C('seo.articles', 'article.refresh_content', 'article', 'Làm mới nội dung bài viết (giao người viết / AI writer)', z.object({ instructions: text(4000), target_keyword_refs: z.array(ref('keyword')).max(50).optional() }).strict()),
  C('seo.articles', 'article.unpublish', 'article', 'Gỡ đăng bài viết', z.object({ reason: text(500) }).strict()),
  // Content Project (terminal, outside rollback)
  C('seo.content_projects', 'content_project.create', 'site', 'Tạo Content Project (bước cuối, ngoài rollback)', z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    language: lang,
    items: z.array(z.object({ title: text(300), keyword_ref: ref('keyword').optional(), topic_ref: ref('topic').optional() }).strict()).min(1).max(200),
  }).strict(), { rollback: 'none', terminal: true }),
];

/** Product rules beyond the contracts: Content Project last, no dependents; rollback lock notice. */
function validateSeoPlan(plan, { contracts }) {
  const issues = [];
  const warnings = [];
  const isTerminal = (s) => { const c = contracts.find((x) => x.module === s.module && x.operation === s.operation); return !!(c && c.terminal); };
  const steps = plan.steps;
  const firstTerminal = steps.findIndex(isTerminal);
  if (firstTerminal >= 0) {
    steps.forEach((s, i) => {
      if (i > firstTerminal && !isTerminal(s)) issues.push({ step: s.id, message: 'Content Project must be the last step: no other step may follow it' });
      if (!isTerminal(s) && s.depends_on.some((d) => { const t = steps.find((x) => x.id === d); return t && isTerminal(t); })) issues.push({ step: s.id, message: 'no step may depend on a Content Project step (it is outside rollback)' });
    });
    warnings.push({ step: steps[firstTerminal].id, message: 'Content Project is outside rollback: once the Article Generator starts, the whole plan is rollback-locked and any further change needs a new plan.' });
  }
  for (const s of steps) {
    if (s.target.type === 'site' && !plan.scope.resource_ids.includes(s.target.id)) issues.push({ step: s.id, message: `target ${s.target.id} is not one of the plan's scope websites` });
    if (['article', 'keyword', 'topic'].includes(s.target.type)) warnings.push({ step: s.id, message: `${s.target.id}: website membership is checked by the backend at validation/execution time.` });
  }
  return { issues, warnings: dedupe(warnings) };
}

function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const w of list) {
    const k = w.message.replace(/^(article|keyword|topic):\d+/, '$1');
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(w);
  }
  return out;
}

module.exports = { WRITE_CONTRACTS, validateSeoPlan };
