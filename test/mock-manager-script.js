'use strict';
/*
 * Scripted "manager" replies for the dev-only Mock ACP agent. NOT an AI: deterministic stand-in used to exercise
 * the Typed Output → Plan/Template pipeline end to end. It only uses numbers given to it in <manager_context>
 * (`current_data`, real values read by the Desktop from the backend) and marks missing values as gaps.
 */

function parseContext(text) {
  const m = text.match(/<manager_context>\s*([\s\S]*?)\s*<\/manager_context>/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

const fence = (obj) => '```manager-output\n' + JSON.stringify(obj) + '\n```';
const out = (blocks) => fence({ schema: 'native-manager.output.v1', blocks });

function val(ctx, id) {
  const v = ctx.current_data && ctx.current_data.values ? ctx.current_data.values[id] : undefined;
  if (!v) return { value: null, status: 'unavailable' };
  if (v.status) return { value: null, status: v.status === 'not_synced' ? 'not_synced' : 'unavailable' };
  return { value: v.value !== undefined ? v.value : null, points: v.points, status: 'ok' };
}
const item = (ctx, id, label, extra = {}) => { const v = val(ctx, id); return { label, value: v.value, status: v.status, source: { kind: 'binding', ref: id }, ...extra }; };
const pct = (a, b) => (typeof a === 'number' && typeof b === 'number' && b > 0 ? Math.round((a / b) * 1000) / 10 : null);

function siteRef(ctx) { return ctx.manager_scope.current; }
function siteNum(ctx) { return Number(siteRef(ctx).split(':')[1]); }

function report(ctx) {
  const total = val(ctx, 'articles.total').value;
  const pub = val(ctx, 'articles.published').value;
  const without = val(ctx, 'articles.without_internal_links');
  const dist = val(ctx, 'articles.status_distribution').points || [];
  const cov = val(ctx, 'topics.coverage_distribution').points || [];
  const analysis = [
    `Website ${siteRef(ctx)} (ngôn ngữ dữ liệu ${ctx.manager_scope.data_language}) có ${total ?? 'không rõ'} bài viết, ${pct(pub, total) ?? '—'}% đã đăng.`,
    without.status === 'ok' ? `${without.value} bài chưa có internal link (${pct(without.value, total)}% tổng số) — ưu tiên bổ sung liên kết nội bộ.` : 'Số bài chưa có internal link không khả dụng trên backend này (capability gap), nên chưa đánh giá được.',
    cov.length ? `Độ phủ chủ đề: ${cov.map((p) => `${p.label} ${p.value}`).join(', ')}; các chủ đề phủ yếu nên được bổ sung bài.` : '',
  ].filter(Boolean).join(' ');
  return 'Báo cáo tổng quan bài viết dựa trên dữ liệu SEO-OPS hiện tại.\n\n' + out([{
    type: 'report', title: `Tổng quan bài viết · ${siteRef(ctx)}`, summary: analysis,
    sections: [
      { title: 'Chỉ số', blocks: [{ type: 'metric', items: [
        item(ctx, 'articles.total', 'Tổng bài viết'), item(ctx, 'articles.published', 'Đã đăng'), item(ctx, 'articles.draft', 'Nháp'),
        item(ctx, 'articles.without_internal_links', 'Chưa có internal link'),
        { label: 'Tỷ lệ đã đăng', value: pct(pub, total), format: 'percent', source: { kind: 'computed', ref: 'articles.published/articles.total' } },
      ] }] },
      { title: 'Độ phủ chủ đề', blocks: [{ type: 'table', columns: [{ key: 'level', label: 'Mức phủ' }, { key: 'topics', label: 'Số chủ đề', format: 'number' }], rows: cov.map((p) => ({ level: p.label, topics: p.value })), total: cov.length, complete: true, source: { kind: 'binding', ref: 'topics.coverage_distribution' } }] },
      { title: 'Trạng thái bài viết', blocks: [{ type: 'chart', chart: 'bar', series: [{ name: 'Bài viết', data: dist.map((p) => ({ x: p.label, y: p.value })) }], source: { kind: 'binding', ref: 'articles.status_distribution' } }] },
      { title: 'Phân tích', blocks: [{ type: 'text', text: analysis, style: 'paragraph' }] },
    ],
  }]);
}

function templateChange(ctx) {
  const tpl = (ctx.templates || []).find((t) => t.id === 'article-report');
  const has = (ctx.data_bindings || []).find((b) => b.id === 'articles.without_internal_links');
  if (!has) return out([{ type: 'text', tone: 'warning', text: 'Không có binding cho "bài chưa có internal link": đây là capability gap, không thể thêm chỉ số này.' }]);
  return 'Đề xuất sửa Article Report (cần bạn xem trước và duyệt):\n\n' + out([{
    type: 'plan', plan: {
      schema: 'native-manager.plan.v1', title: 'Thêm chỉ số internal link vào Article Report', goal: 'Theo dõi số bài chưa có internal link và tỷ lệ phần trăm trên tổng số bài.', product: ctx.product,
      scope: { resource_type: 'site', resource_ids: [siteRef(ctx)], data_language: ctx.manager_scope.data_language },
      analysis: `Template article-report đang ở v${tpl ? tpl.version : '?'}; binding articles.without_internal_links ${has.availability === 'available' ? 'có sẵn' : 'chưa khả dụng'} nên thêm 2 trường vào khối summary.`,
      steps: [{
        id: 'tpl', title: 'Thêm 2 trường vào khối Tóm tắt', module: 'core.templates', operation: 'template.update', target: { type: 'template', id: 'template:article-report' },
        payload: { ops: [
          { op: 'add_field', block_id: 'summary', field: { id: 'no_internal_links', label: 'Chưa có internal link', binding: 'articles.without_internal_links' } },
          { op: 'add_field', block_id: 'summary', field: { id: 'no_internal_links_rate', label: '% chưa có internal link', compute: { op: 'percent', args: ['no_internal_links', 'total'] }, format: 'percent' } },
        ] },
        depends_on: [], rationale: 'Chỉ số có trong data_bindings; tỷ lệ là compute percent trên trường total sẵn có.', risk: 'low',
      }],
      assumptions: ['Mẫu số là tổng bài viết của website theo ngôn ngữ dữ liệu đang chọn.'], open_questions: [],
    },
  }]);
}

function keywordPlan(ctx, n) {
  return { schema: 'native-manager.plan.v1', title: 'Kế hoạch Keyword', goal: 'Gom từ khóa rời vào chủ đề và tạo chủ đề cho nhóm phủ yếu.', product: ctx.product,
    scope: { resource_type: 'site', resource_ids: [siteRef(ctx)], data_language: ctx.manager_scope.data_language },
    analysis: 'Các chủ đề phủ yếu thiếu từ khóa hỗ trợ.',
    steps: [
      { id: 'k1', title: 'Tạo chủ đề mới', module: 'seo.topics', operation: 'topic.create', target: { type: 'site', id: siteRef(ctx) }, payload: { name: 'Chủ đề bổ sung', language: ctx.manager_scope.data_language, keyword_refs: [`keyword:${n}01`, `keyword:${n}02`] }, depends_on: [], rationale: 'Topic coverage weak', evidence: ['topics.coverage.weak'], risk: 'low' },
      { id: 'k2', title: 'Gán từ khóa vào chủ đề', module: 'seo.keywords', operation: 'keyword.assign_topic', target: { type: 'keyword', id: `keyword:${n}03` }, payload: { topic_ref: 'topic:12' }, depends_on: ['k1'], risk: 'low' },
    ] };
}
function linkPlan(ctx, n) {
  return { schema: 'native-manager.plan.v1', title: 'Kế hoạch Internal Link', goal: 'Bổ sung internal link cho bài chưa có liên kết.', product: ctx.product,
    scope: { resource_type: 'site', resource_ids: [siteRef(ctx)], data_language: ctx.manager_scope.data_language },
    steps: [
      { id: 'l1', title: 'Thêm link từ bài 4 sang bài 1', module: 'seo.internal_links', operation: 'internal_link.add', target: { type: 'article', id: `article:${n}004` }, payload: { to_article_ref: `article:${n}001`, anchor_text: 'từ khóa 1', placement: 'body' }, depends_on: [], evidence: ['articles.without_internal_links'], risk: 'low' },
      { id: 'l2', title: 'Thêm link từ bài 8 sang bài 2', module: 'seo.internal_links', operation: 'internal_link.add', target: { type: 'article', id: `article:${n}008` }, payload: { to_article_ref: `article:${n}002`, anchor_text: 'từ khóa 2', placement: 'related' }, depends_on: [], risk: 'low' },
    ] };
}
function articlePlan(ctx, n) {
  return { schema: 'native-manager.plan.v1', title: 'Kế hoạch Article', goal: 'Cải thiện meta và làm mới bài điểm SEO thấp.', product: ctx.product,
    scope: { resource_type: 'site', resource_ids: [siteRef(ctx)], data_language: ctx.manager_scope.data_language },
    steps: [
      { id: 'a1', title: 'Cập nhật meta bài 3', module: 'seo.articles', operation: 'article.update_meta', target: { type: 'article', id: `article:${n}003` }, payload: { fields: { meta_description: 'Mô tả mới ngắn gọn, có từ khóa chính.' } }, depends_on: [], risk: 'low' },
      { id: 'a2', title: 'Làm mới nội dung bài 5', module: 'seo.articles', operation: 'article.refresh_content', target: { type: 'article', id: `article:${n}005` }, payload: { instructions: 'Bổ sung phần FAQ và cập nhật số liệu 2026.' }, depends_on: [], risk: 'medium' },
    ] };
}

function crossPlan(ctx, n) {
  const k = keywordPlan(ctx, n).steps;
  const l = linkPlan(ctx, n).steps;
  const a = articlePlan(ctx, n).steps;
  return { schema: 'native-manager.plan.v1', title: 'Kế hoạch cải thiện SEO liên module', goal: 'Cải thiện độ phủ chủ đề, liên kết nội bộ và chất lượng bài, rồi lên Content Project cho phần còn thiếu.', product: ctx.product,
    scope: { resource_type: 'site', resource_ids: [siteRef(ctx)], data_language: ctx.manager_scope.data_language },
    analysis: `Dựa trên dữ liệu hiện tại: ${val(ctx, 'articles.without_internal_links').value ?? 'không rõ'} bài chưa có internal link, ${val(ctx, 'topics.coverage.weak').value ?? 'không rõ'} chủ đề phủ yếu.`,
    steps: [
      k[0], { ...k[1], depends_on: ['k1'] },
      { ...a[0], depends_on: ['k2'] },
      { ...l[0], depends_on: ['a1'] },
      { id: 'cp', title: 'Tạo Content Project cho chủ đề còn thiếu', module: 'seo.content_projects', operation: 'content_project.create', target: { type: 'site', id: siteRef(ctx) }, payload: { month: '2027-01', language: ctx.manager_scope.data_language, items: [{ title: 'Bài mới cho chủ đề bổ sung', topic_ref: 'topic:12' }] }, depends_on: ['k1', 'l1'], rationale: 'Bước cuối, ngoài rollback.', risk: 'medium' },
    ] };
}

/** Returns the scripted reply for a manager turn, or null when the prompt is not a manager turn. */
function managerReply(text) {
  const ctx = parseContext(text);
  if (!ctx) return null;
  const before = text.split('Native Manager Workspace context')[0];
  const q = (before.split('User question:')[1] || before).toLowerCase();
  const n = siteNum(ctx);
  if (/internal link.*(template|article report|vào)|thêm số bài/.test(q)) return templateChange(ctx);
  if (/riêng|separate/.test(q)) return 'Ba kế hoạch riêng theo module:\n\n' + out([{ type: 'plan', plan: keywordPlan(ctx, n) }, { type: 'plan', plan: linkPlan(ctx, n) }, { type: 'plan', plan: articlePlan(ctx, n) }]);
  if (/kế hoạch|plan/.test(q)) return 'Kế hoạch đề xuất (xem trước, chưa thực thi):\n\n' + out([{ type: 'plan', plan: crossPlan(ctx, n) }]);
  if (/báo cáo|report/.test(q)) return report(ctx);
  if (/<script|html/.test(q)) return out([{ type: 'html', html: '<script>alert(1)</script>' }, { type: 'metric', items: [] }]);
  return null;
}

module.exports = { managerReply, parseContext };
