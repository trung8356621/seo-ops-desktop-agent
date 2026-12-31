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
const { VIEWS, navigationTarget } = require('../../../shared/agent-run-contract');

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

// ---------------------------------------------------------------------------------------------------------------------
// Business tools the Agent may call. Same table, but callable: `handler` reads through ctx.call the same SEO-OPS actions the
// buttons use and returns a compact answer. A model sees id, title, description and inputDoc only, never an address of the
// backend or of the app. Words of scope, risk and effects: src/shared/agent-run-contract.js.
// A read that failed is an error or a row marked `unreadable`, never an empty answer.

const T = (id, tool) => ({ id, mode: 'sync', views: [], ...tool, inputDoc: describe(tool.input) });

const siteId = z.number().int().positive().describe('Mã website trong phạm vi của yêu cầu');
const siteIds = z.array(siteId).min(1).max(100).optional().describe('Bỏ trống: mọi website trong phạm vi của yêu cầu');
const monthOf = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe('Tháng, dạng YYYY-MM');

const LAYERS = ['industry_context', 'market_research', 'website_direction', 'master_strategy', 'keyword_foundation', 'business_facts'];
const VIEW_NAMES = {
  overview: 'Tổng quan', prepare: 'Prepare', quarantine: 'Quarantine', agent: 'Agent', planning: 'Planning', 'content-projects': 'Kế hoạch lẻ', skills: 'Skills & Knowledge', settings: 'Cài đặt', reports: 'Báo cáo',
  operations: 'Vận hành', members: 'Thành viên', templates: 'Templates', 'link-pool': 'Link Pool', plans: 'Plans', 'seo-audit': 'SEO Audit',
};
/** Reasons of the Prepare gate that say "could not be read", not "is missing". */
const GATE_UNREAD = ['prepare_status_unavailable', 'market_research_unavailable'];

const unreadable = (what) => Object.assign(new Error(`Chưa đọc được ${what}. Đây không phải là không có dữ liệu.`), { kind: 'unreadable' });
/** The array an answer must have; an answer without it was not read. */
const rowsOf = (body, key, what) => { if (!body || !Array.isArray(body[key])) throw unreadable(what); return body[key]; };
const arr = (v) => (Array.isArray(v) ? v : []);
const cut = (v, max) => (typeof v === 'string' ? v.slice(0, max) : v ?? null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const domainOf = (ctx, id) => { const s = ctx.run.scope.sites.find((x) => x.site_id === Number(id)); return s ? s.domain : null; };
const siteList = (sites) => ({ kind: 'site', items: sites.map((s, i) => ({ ordinal: i + 1, id: String(s.site_id), label: s.domain || `Website ${i + 1}`, site_id: s.site_id })) });
const named = (sites) => sites.map((s) => s.domain).join(', ');

/** Where to repair an issue; `open` is a ready input for opening that screen. */
const fixOf = (fix, id) => (!fix ? null : typeof fix === 'string' ? { label: cut(fix, 300), open: null } : { label: cut(fix.label, 300), open: VIEWS.includes(fix.view) ? { view: fix.view, ...(fix.step ? { module: fix.step } : {}), ...(fix.screen ? { screen: fix.screen } : {}), site_ids: [id] } : null });

/** Rows of the websites asked for, in the order asked; a website the answer left out is unreadable, not fine. */
function perSite(rows, ctx, missing) {
  return ctx.siteIds.map((id) => rows.find((r) => Number(r.site_id) === id) || { site_id: id, ...missing }).map((r, i) => ({ ...r, site_id: Number(r.site_id), order: i + 1, domain: r.domain || domainOf(ctx, r.site_id) }));
}

const BUSINESS_TOOLS = [
  T('ui.open', {
    title: 'Mở màn hình',
    description: 'Mở một màn hình của ứng dụng cho người dùng xem, có thể kèm website và phần cần mở. Không đổi dữ liệu.',
    input: z.object({
      view: z.enum(VIEWS).describe(`Màn hình: ${Object.entries(VIEW_NAMES).map(([k, v]) => `${k} = ${v}`).join('; ')}. Kho Idea là content-projects với tab "plans" và screen "ideas"`),
      module: z.string().max(60).optional().describe('Phần của Prepare: overview, industry, market-research, website-strategy, master-strategy, foundation, sites'),
      tab: z.string().max(60).optional().describe('Tab của Planning (plan, items, handoff, staff, seo, history) hoặc Kế hoạch lẻ (plans, write)'),
      screen: z.string().max(60).optional(),
      params: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean()])).optional(),
      site_ids: siteIds.describe('Website cần mở'),
      highlight_ids: z.array(z.string().max(120)).max(200).optional(),
      reason: z.string().max(300).optional().describe('Một câu ngắn: mở để xem gì'),
    }).strict(),
    scope: 'none', risk: 'control', effects: [],
    async handler(input) {
      const target = navigationTarget(input);
      return { data: { target }, summary: `Mở ${VIEW_NAMES[target.view]}.`, navigate: target };
    },
  }),

  T('prepare.audit', {
    title: 'Kiểm tra Prepare',
    description: 'Đối chiếu các phần Prepare đã duyệt của từng website: phần nào thiếu, phần nào mâu thuẫn, nên sửa gì. Chỉ đọc.',
    input: z.object({ site_ids: siteIds }).strict(),
    scope: 'sites', risk: 'read', effects: [],
    async handler(_input, ctx) {
      const r = await ctx.call('planning', 'prepare-audit', 'POST', { site_ids: ctx.siteIds });
      const sites = perSite(rowsOf(r, 'sites', 'kết quả kiểm tra Prepare'), ctx, { state: 'unreadable', layers: {}, issues: [] }).map((s) => ({
        order: s.order, site_id: s.site_id, domain: s.domain, state: ['ready', 'incomplete'].includes(s.state) ? s.state : 'unreadable',
        layers: Object.fromEntries(Object.entries(s.layers || {}).map(([k, l]) => [k, { status: l && l.status, ref: (l && l.ref) || null, approved_at: (l && l.approved_at) || null }])),
        issues: arr(s.issues).slice(0, 30).map((x) => ({ layer: x.layer, code: x.code, severity: x.severity, message: cut(x.message, 400), fix: fixOf(x.fix, s.site_id) })),
        issue_count: arr(s.issues).length,
      }));
      const of = (state) => sites.filter((s) => s.state === state);
      const parts = [`${of('ready').length}/${sites.length} website đủ Prepare`];
      if (of('incomplete').length) parts.push(`còn thiếu hoặc cần sửa: ${named(of('incomplete'))}`);
      if (of('unreadable').length) parts.push(`chưa đọc được (không tính là thiếu): ${named(of('unreadable'))}`);
      return {
        data: { checked_at: r.checked_at || null, sites }, summary: `${parts.join('; ')}.`, list: siteList(sites),
        evidence: sites.flatMap((s) => Object.values(s.layers).map((l) => l.ref).filter(Boolean)).slice(0, 200),
        versions: Object.fromEntries(sites.map((s) => [s.site_id, Object.fromEntries(Object.entries(s.layers).map(([k, l]) => [k, l.ref]))])),
      };
    },
  }),

  T('prepare.readiness.read', {
    title: 'Xem điều kiện Prepare',
    description: 'Từng website đã đủ điều kiện Prepare để lập kế hoạch chưa, còn chặn ở bước nào. Chỉ đọc.',
    input: z.object({ site_ids: siteIds }).strict(),
    scope: 'sites', risk: 'read', effects: [],
    async handler(_input, ctx) {
      const r = await ctx.call('planning', 'prepare-readiness', 'GET', {});
      const blocking = arr(r && r.blocking);
      const sites = perSite(rowsOf(r, 'sites', 'điều kiện Prepare'), ctx, { ready: null }).map((s) => {
        const why = blocking.filter((b) => Number(b.site_id) === s.site_id);
        const state = s.ready === true ? 'ready' : s.ready === null || why.some((b) => GATE_UNREAD.includes(b.reason)) ? 'unreadable' : 'incomplete';
        return { order: s.order, site_id: s.site_id, domain: s.domain, state, issues: why.map((b) => ({ step: b.step, message: cut(b.message, 300) })) };
      });
      const ready = sites.filter((s) => s.state === 'ready').length;
      const unread = sites.filter((s) => s.state === 'unreadable');
      return {
        data: { checked_at: r.checked_at || null, whole_group_ready: r.ready === true, sites },
        summary: `${ready}/${sites.length} website đủ điều kiện Prepare.${unread.length ? ` Chưa đọc được: ${named(unread)}.` : ''}`, list: siteList(sites),
      };
    },
  }),

  T('prepare.impact', {
    title: 'Xem ảnh hưởng khi đổi Prepare',
    description: 'Nếu một phần Prepare của một website thay đổi thì kế hoạch, bài và việc nào bị ảnh hưởng. Chỉ đọc, không sửa kế hoạch.',
    input: z.object({
      site_id: siteId,
      layer: z.enum(LAYERS).describe('Phần Prepare thay đổi'),
      change: z.object({
        kind: z.enum(['draft', 'topic', 'keyword', 'version']), topic_ids: z.array(z.union([z.number().int(), z.string().max(120)])).max(200).optional(),
        keyword_ids: z.array(z.union([z.number().int(), z.string().max(120)])).max(500).optional(), version: z.union([z.number().int(), z.string().max(120)]).optional(),
      }).strict(),
    }).strict(),
    scope: 'site', risk: 'read', effects: [],
    async handler(input, ctx) {
      const r = await ctx.call('planning', 'prepare-impact', 'POST', input);
      const what = 'ảnh hưởng của thay đổi';
      const all = Object.fromEntries(['sessions', 'plans', 'items', 'tasks'].map((k) => [k, rowsOf(r, k, what)]));
      const readErrors = arr(r.read_errors);
      const count = (rows, c) => rows.filter((x) => x.certainty === c).length;
      const rows = Object.values(all).flat();
      const words = [`${count(rows, 'certain')} mục chắc chắn bị ảnh hưởng`, `${count(rows, 'possible')} mục có thể`, `${count(rows, 'unknown')} mục chưa rõ`];
      return {
        data: {
          ...Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.slice(0, 60)])), totals: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.length])),
          blocks_handoff: r.blocks_handoff || null, suggestions: arr(r.suggestions).slice(0, 20), read_errors: readErrors.slice(0, 20),
        },
        summary: `${words.join(', ')}.${r.blocks_handoff && r.blocks_handoff.will_block ? ' Thay đổi này sẽ chặn việc giao bài.' : ''}${readErrors.length ? ' Có phần chưa đọc được nên kết quả chưa đầy đủ.' : ''}`,
      };
    },
  }),

  T('planning.simulate', {
    title: 'Lập thử kế hoạch tháng',
    description: 'Tính thử kế hoạch của một tháng: mỗi website được bao nhiêu bài, thiếu bao nhiêu, trùng nhau ở đâu. Không tạo kế hoạch, không giữ từ khóa, không giao việc.',
    input: z.object({
      month: monthOf, articles_per_writer: z.number().int().min(1).max(600).optional().describe('Số bài mỗi người trong tháng, chỉ dùng cho lần tính này'),
      site_ids: siteIds, site_weights: z.array(z.object({ site_id: siteId, weight: z.number().min(0).max(100) }).strict()).max(100).optional().describe('Tỷ trọng thử của từng website, cộng lại bằng 100'),
    }).strict(),
    scope: 'sites', risk: 'read', effects: [], remember: ['articles_per_writer'],
    async handler(input, ctx) {
      const r = await ctx.call('planning', 'plan-simulate', 'POST', {
        month: input.month, site_ids: ctx.siteIds, ...(input.articles_per_writer ? { articles_per_writer: input.articles_per_writer } : {}),
        ...(input.site_weights ? { site_weights: Object.fromEntries(input.site_weights.map((x) => [x.site_id, x.weight])) } : {}),
      });
      const rows = rowsOf(r, 'sites', 'kết quả lập thử');
      if (r.simulated !== true) throw Object.assign(new Error('SEO-OPS không xác nhận đây là bản lập thử nên kết quả không được dùng.'), { kind: 'unreadable' });
      const sites = perSite(rows, ctx, { status: 'unreadable' }).map((s) => {
        const unread = !['ok', 'short', 'no_share'].includes(s.status);
        const n = (v) => (unread ? null : num(v)); // no numbers for a website that could not be read
        return {
          order: s.order, site_id: s.site_id, domain: s.domain, status: unread ? 'unreadable' : s.status, weight: n(s.weight), target: n(s.target), planned: n(s.planned), available: n(s.available), shortage: n(s.shortage),
          reasons: arr(s.reasons).slice(0, 10), read_errors: arr(s.read_errors).slice(0, 10), prepare: s.prepare || null, basis_ref: s.basis_ref || null, samples: arr(s.samples).slice(0, 5),
        };
      });
      const unread = sites.filter((s) => s.status === 'unreadable');
      const total = (k) => sites.reduce((a, s) => a + (s[k] || 0), 0);
      const c = r.capacity || {};
      const parts = [`Lập thử tháng ${input.month.slice(5)}/${input.month.slice(0, 4)}: dự kiến ${total('planned')} bài trên ${sites.length - unread.length} website`, `thiếu ${total('shortage')} bài`];
      const twice = num(r.duplicate_count) ?? arr(r.duplicates).length;
      if (twice) parts.push(`${twice} chỗ trùng giữa các website`);
      if (unread.length) parts.push(`chưa đọc được: ${named(unread)}`);
      return {
        data: {
          version: r.version || null, simulated: true, month: input.month, prepare: r.prepare || null, capacity: { articles_per_writer: num(c.articles_per_writer), source: c.source || null, total: num(c.total), writers: arr(c.writers).slice(0, 60) },
          mix: r.mix || null, weights: r.weights || null, sites, duplicates: arr(r.duplicates).slice(0, 30), duplicate_count: twice, unplaced: r.unplaced ?? null, notes: arr(r.notes).slice(0, 20),
        },
        summary: `${parts.join('; ')}. Chưa ghi gì.`, list: siteList(sites), evidence: sites.map((s) => s.basis_ref).filter(Boolean),
        versions: Object.fromEntries(sites.map((s) => [s.site_id, s.basis_ref])),
      };
    },
  }),

  T('planning.ideas.read', {
    title: 'Xem Kho Idea',
    description: 'Các Idea đang có trong Kho Idea, theo website. Chỉ đọc.',
    input: z.object({ site_ids: siteIds }).strict(),
    scope: 'sites', risk: 'read', effects: [],
    async handler(_input, ctx) {
      const r = await ctx.call('planning', 'ideas', 'GET', ctx.siteIds.length === 1 ? { site_id: ctx.siteIds[0] } : {});
      if (!r || r.available === false) throw unreadable('Kho Idea');
      const items = rowsOf(r, 'items', 'Kho Idea').filter((x) => ctx.siteIds.includes(Number(x.site_id)));
      const shown = items.slice(0, 60).map((x, i) => ({ ordinal: i + 1, id: x.cluster_ref || `idea:${x.seed_text}`, site_id: Number(x.site_id), domain: domainOf(ctx, x.site_id), text: cut(x.seed_text, 200), source: x.source_type || null }));
      const bySite = ctx.siteIds.map((id) => ({ site_id: id, domain: domainOf(ctx, id), count: items.filter((x) => Number(x.site_id) === id).length }));
      return {
        data: { total: items.length, by_site: bySite, items: shown, complete: shown.length === items.length },
        summary: `Kho Idea có ${items.length} Idea trên ${bySite.filter((s) => s.count).length} website.${shown.length < items.length ? ` Danh sách bên dưới là ${shown.length} Idea đầu.` : ''}`,
        list: { kind: 'idea', items: shown.map((x) => ({ ordinal: x.ordinal, id: x.id, label: x.text, site_id: x.site_id })) },
      };
    },
  }),

  T('planning.capacity.read', {
    title: 'Xem năng lực viết bài',
    description: 'Mỗi người viết được bao nhiêu bài trong tháng, đã giao bao nhiêu, còn bao nhiêu. Chỉ đọc, không đổi cài đặt.',
    input: z.object({ month: monthOf }).strict(),
    scope: 'none', risk: 'read', effects: [],
    async handler(input, ctx) {
      const r = await ctx.call('planning', 'settings', 'GET', { month: input.month });
      const c = r && r.capacity;
      const writers = rowsOf(c, 'writers', 'năng lực của nhân sự').map((w) => ({ id: w.id, name: w.name, capacity: num(w.capacity), used: num(w.used), remaining: num(w.remaining) }));
      const known = c.usage_available === true;
      return {
        data: { month: c.month || input.month, usage_available: known, total: num(c.team_capacity), used: known ? num(c.team_used) : null, remaining: known ? num(c.team_remaining) : null, writers },
        summary: known ? `Tháng ${input.month.slice(5)}/${input.month.slice(0, 4)}: ${writers.length} người, sức viết ${c.team_capacity} bài, đã giao ${c.team_used}, còn ${c.team_remaining}.`
          : `Sức viết của ${writers.length} người là ${c.team_capacity} bài. Chưa đọc được số bài đã giao nên chưa biết còn bao nhiêu.`,
        list: { kind: 'writer', items: writers.map((w, i) => ({ ordinal: i + 1, id: String(w.id), label: w.name, site_id: null })) },
      };
    },
  }),

  T('planning.session.read', {
    title: 'Xem kế hoạch tháng đang có',
    description: 'Kế hoạch tháng đang mở: kỳ nào, đang ở bước nào, mỗi website bao nhiêu bài, còn kế hoạch nào khác đang mở. Chỉ đọc.',
    input: z.object({ session_ref: z.string().regex(/^[\w:.-]{1,80}$/).optional().describe('Bỏ trống: kế hoạch đang mở') }).strict(),
    scope: 'cluster', risk: 'read', effects: [],
    async handler(input, ctx) {
      const r = await ctx.call('planning', 'session-board', 'GET', input.session_ref ? { session_ref: input.session_ref } : {});
      if (!r || typeof r.phase !== 'string') throw unreadable('kế hoạch tháng');
      const open = arr(r.open_sessions).map((s) => ({ session_ref: s.session_ref, title: cut(s.title, 200), phase: s.phase, period: [s.period_start, s.period_end] }));
      const prepare = r.prepare ? { ready: r.prepare.ready === true, message: cut(r.prepare.message, 300) } : null;
      if (!r.session) return { data: { phase: r.phase, session: null, open_sessions: open, prepare }, summary: 'Chưa có kế hoạch tháng nào đang mở.' };
      const s = r.session;
      const sites = arr(r.allocation_rows).filter((x) => ctx.siteIds.includes(Number(x.site_id))).map((x, i) => ({ order: i + 1, site_id: Number(x.site_id), domain: domainOf(ctx, x.site_id), weight: num(x.weight), planned: num(x.total), new: num(x.new), rewrite: num(x.rewrite), reason: cut(x.reason, 300) }));
      const sum = r.summary || {};
      return {
        data: {
          phase: r.phase, session: { session_ref: s.session_ref, title: cut(s.title, 200), status: s.status, period: [s.period_start, s.period_end], revision: s.revision, approved_at: s.approved_at || null },
          target: num(sum.target), new: num(sum.new), rewrite: num(sum.rewrite), steps: arr(r.workflow && r.workflow.steps).map((x) => ({ label: x.label, status: x.status, message: cut(x.message, 300) })), sites, open_sessions: open, prepare,
        },
        summary: `Kế hoạch "${cut(s.title, 120)}", kỳ ${s.period_start} đến ${s.period_end}: ${num(sum.target) ?? 'chưa rõ số'} bài, ${s.approved_at ? 'đã duyệt' : 'chưa duyệt'}.${open.length > 1 ? ` Có ${open.length} kế hoạch đang mở.` : ''}`,
        list: siteList(sites), evidence: [s.session_ref], versions: { session: `${s.session_ref}:r${s.revision}` },
      };
    },
  }),

  T('seo_audit.drafts.read', {
    title: 'Xem bài SEO Audit đề xuất',
    description: 'Các bài SEO Audit đang đề xuất viết lại, cải thiện hoặc viết mới, đã xem hay chưa. Chỉ đọc.',
    input: z.object({
      site_id: siteId.optional().describe('Bỏ trống: mọi website trong phạm vi của yêu cầu'), review: z.enum(['all', 'reviewed', 'unreviewed']).optional(), type: z.enum(['rewrite', 'improve', 'create']).optional(), page: z.number().int().min(1).max(1000).optional(),
    }).strict(),
    scope: 'sites', risk: 'read', effects: [],
    async handler(input, ctx) {
      const r = await ctx.call('seo-audit', 'drafts', 'GET', { per_page: 50, ...input, ...(ctx.siteIds.length === 1 ? { site_id: ctx.siteIds[0] } : {}) });
      const rows = rowsOf(r, 'rows', 'danh sách SEO Audit').filter((x) => ctx.siteIds.includes(Number(x.site_id)));
      const outside = Object.keys(r.sites || {}).some((id) => !ctx.siteIds.includes(Number(id)));
      const total = ctx.siteIds.length === 1 || !outside ? num(r.total) : null; // a total that counts other websites is not this answer
      const items = rows.map((x, i) => ({ ordinal: Number(x.stt) || i + 1, id: String(x.id ?? x.task_id), site_id: Number(x.site_id), domain: x.domain || domainOf(ctx, x.site_id), title: cut(x.title, 200), keyword: cut(x.keyword, 200), type: x.type || null, reviewed: !!x.planning_reviewed }));
      return {
        data: { total, page: num(r.page), last_page: num(r.last_page), counts: total === null ? null : r.counts || null, items },
        summary: total === null ? `Đang hiện ${items.length} bài SEO Audit đề xuất của các website trong yêu cầu.` : `SEO Audit đang đề xuất ${total} bài${total > items.length ? `, đang hiện ${items.length} bài (trang ${r.page}/${r.last_page})` : ''}.`,
        list: { kind: 'audit_draft', items: items.map((x) => ({ ordinal: x.ordinal, id: x.id, label: x.title, site_id: x.site_id })) },
      };
    },
  }),

  T('writing.queue.read', {
    title: 'Xem bài đã giao để viết',
    description: 'Các bài đã giao của một website trong một tháng: bài nào chưa viết, đang chờ xem, đã duyệt. Chỉ đọc.',
    input: z.object({ site_id: siteId, month: monthOf }).strict(),
    scope: 'site', risk: 'read', effects: [],
    async handler(input, ctx) {
      const limit = 500;
      const r = await ctx.call('generation', 'queue', 'GET', { site_id: input.site_id, limit, month: input.month });
      const all = rowsOf(r, 'items', 'danh sách bài đã giao');
      const items = all.slice(0, 60).map((x, i) => ({ ordinal: i + 1, id: `task:${x.task_id}`, article_id: x.article_id || null, title: cut(x.title, 200), keyword: cut(x.keyword, 200), type: x.type, state: x.state, staff: (x.staff && x.staff.name) || null, review_status: x.review_status || null }));
      const more = all.length >= limit;
      return {
        data: { site_id: input.site_id, month: r.month || input.month, total: all.length, complete: !more, counts: r.counts || {}, items },
        summary: `${domainOf(ctx, input.site_id)} có ${more ? 'ít nhất ' : ''}${all.length} bài đã giao trong tháng ${input.month.slice(5)}/${input.month.slice(0, 4)}.`,
        list: { kind: 'task', items: items.map((x) => ({ ordinal: x.ordinal, id: x.id, label: x.title || x.keyword, site_id: input.site_id })) },
      };
    },
  }),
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

module.exports = { WRITE_CONTRACTS, BUSINESS_TOOLS, validateSeoPlan };
