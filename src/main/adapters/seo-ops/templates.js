'use strict';

/** SEO-OPS System Default templates (configuration; editable as Organization revisions). */

const T = (def) => ({ schema: 'native-manager.template.v1', product: 'seo-ops', ...def });

const DEFAULT_TEMPLATES = [
  T({
    id: 'account-overview',
    kind: 'dashboard',
    area: 'overview',
    scope: 'account',
    title: 'Tổng quan toàn bộ website',
    description: 'Mọi website trong phạm vi Manager (đã trừ website bị loại trừ), theo ngôn ngữ chính của từng website.',
    blocks: [
      { id: 'totals', type: 'metric', title: 'Tổng quan', fields: [
        { id: 'sites', label: 'Website', binding: 'account.sites' },
        { id: 'articles', label: 'Bài viết', binding: 'account.articles.total' },
        { id: 'published', label: 'Đã đăng', binding: 'account.articles.published' },
        { id: 'draft', label: 'Chưa đăng (ngoài website)', binding: 'account.articles.draft' },
        { id: 'keywords', label: 'Từ khóa', binding: 'account.keywords.total' },
        { id: 'topics', label: 'Chủ đề', binding: 'account.topics.total' },
        { id: 'published_rate', label: 'Tỷ lệ đã đăng', compute: { op: 'percent', args: ['published', 'articles'] }, format: 'percent' },
      ] },
      { id: 'by_site', type: 'chart', title: 'Bài viết theo website', chart: 'horizontal_bar', binding: 'account.articles_by_site', series_name: 'Bài viết' },
      { id: 'sites', type: 'table', title: 'Website', binding: 'account.sites_overview', columns: [
        { key: 'domain', label: 'Website' }, { key: 'primary_language', label: 'Ngôn ngữ chính' }, { key: 'articles', label: 'Bài viết', format: 'number' },
        { key: 'published', label: 'Đã đăng', format: 'number' }, { key: 'draft', label: 'Nháp', format: 'number' }, { key: 'keywords', label: 'Từ khóa', format: 'number' }, { key: 'topics', label: 'Chủ đề', format: 'number' },
      ] },
    ],
  }),
  T({
    id: 'site-overview',
    kind: 'dashboard',
    area: 'overview',
    scope: 'resource',
    title: 'Tổng quan website',
    description: 'Một website theo ngôn ngữ dữ liệu đang chọn.',
    blocks: [
      { id: 'content', type: 'metric', title: 'Nội dung', fields: [
        { id: 'articles', label: 'Bài viết', binding: 'articles.total' },
        { id: 'published', label: 'Đã đăng', binding: 'articles.published' },
        { id: 'draft', label: 'Chưa đăng (ngoài website)', binding: 'articles.draft' },
        { id: 'keywords', label: 'Từ khóa', binding: 'keywords.total' },
        { id: 'topics', label: 'Chủ đề', binding: 'topics.total' },
        { id: 'projects', label: 'Content Project', binding: 'content_projects.total' },
      ] },
      { id: 'status', type: 'chart', title: 'Trạng thái bài viết', chart: 'donut', binding: 'articles.status_distribution', series_name: 'Bài viết' },
      { id: 'coverage', type: 'chart', title: 'Độ phủ chủ đề', chart: 'bar', binding: 'topics.coverage_distribution', series_name: 'Chủ đề' },
    ],
  }),
  T({
    id: 'article-report',
    kind: 'report',
    area: 'reports',
    scope: 'resource',
    title: 'Article Report',
    description: 'Báo cáo bài viết của website theo ngôn ngữ dữ liệu.',
    blocks: [
      { id: 'summary', type: 'metric', title: 'Tóm tắt bài viết', fields: [
        { id: 'total', label: 'Tổng bài viết', binding: 'articles.total' },
        { id: 'published', label: 'Đã đăng', binding: 'articles.published' },
        { id: 'draft', label: 'Chưa đăng (ngoài website)', binding: 'articles.draft' },
        { id: 'published_rate', label: 'Tỷ lệ đã đăng', compute: { op: 'percent', args: ['published', 'total'] }, format: 'percent' },
      ] },
      { id: 'status', type: 'chart', title: 'Trạng thái', chart: 'pie', binding: 'articles.status_distribution', series_name: 'Bài viết' },
      { id: 'articles', type: 'table', title: 'Bài viết lâu chưa cập nhật', binding: 'articles.recent', limit: 25, columns: [
        { key: 'title', label: 'Bài viết' }, { key: 'status', label: 'Trạng thái' }, { key: 'seo_score', label: 'Điểm SEO', format: 'number' },
        { key: 'internal_link_count', label: 'Internal link', format: 'number' }, { key: 'updated_at', label: 'Cập nhật', format: 'date' },
      ] },
    ],
  }),
  T({
    id: 'keyword-report',
    kind: 'report',
    area: 'reports',
    scope: 'resource',
    title: 'Keyword & Topic Report',
    description: 'Từ khóa và độ phủ chủ đề theo ngôn ngữ dữ liệu.',
    blocks: [
      { id: 'summary', type: 'metric', title: 'Từ khóa & chủ đề', fields: [
        { id: 'keywords', label: 'Từ khóa', binding: 'keywords.total' },
        { id: 'topics', label: 'Chủ đề', binding: 'topics.total' },
        { id: 'strong', label: 'Phủ mạnh', binding: 'topics.coverage.strong' },
        { id: 'medium', label: 'Phủ trung bình', binding: 'topics.coverage.medium' },
        { id: 'weak', label: 'Phủ yếu', binding: 'topics.coverage.weak' },
        { id: 'weak_rate', label: 'Tỷ lệ chủ đề phủ yếu', compute: { op: 'percent', args: ['weak', 'topics'] }, format: 'percent' },
      ] },
      { id: 'coverage', type: 'chart', title: 'Độ phủ chủ đề', chart: 'bar', binding: 'topics.coverage_distribution', series_name: 'Chủ đề' },
    ],
  }),
  T({
    id: 'operations',
    kind: 'dashboard',
    area: 'operations',
    scope: 'account',
    title: 'Vận hành hệ thống',
    description: 'Queue, job lỗi và lịch cron. Lịch "đã cấu hình" khác "đang chạy"; trạng thái không xác định được hiển thị là unknown.',
    blocks: [
      { id: 'queue', type: 'metric', title: 'Queue', fields: [
        { id: 'pending', label: 'Job đang chờ', binding: 'operations.queue.pending' },
        { id: 'failed', label: 'Job lỗi 24 giờ', binding: 'operations.queue.failed_24h' },
      ] },
      { id: 'by_queue', type: 'chart', title: 'Job chờ theo queue', chart: 'bar', binding: 'operations.queue.by_queue', series_name: 'Job' },
      { id: 'schedule', type: 'table', title: 'Cron / Scheduler', binding: 'operations.schedule', columns: [
        { key: 'command', label: 'Lệnh' }, { key: 'expression', label: 'Lịch' }, { key: 'next_due_at', label: 'Lần chạy kế tiếp', format: 'date' }, { key: 'last_run_at', label: 'Lần chạy gần nhất', format: 'date' }, { key: 'state', label: 'Trạng thái' },
      ] },
      { id: 'failed_jobs', type: 'table', title: 'Job lỗi gần nhất', binding: 'operations.failed_jobs', columns: [
        { key: 'failed_at', label: 'Thời điểm', format: 'date' }, { key: 'queue', label: 'Queue' }, { key: 'job', label: 'Job' }, { key: 'error', label: 'Lỗi' },
      ] },
    ],
  }),
  T({
    id: 'members',
    kind: 'dashboard',
    area: 'members',
    scope: 'account',
    title: 'Thành viên',
    description: 'Online = có session web hoạt động trong 15 phút gần nhất (định nghĩa dựa trên dữ liệu session hiện có).',
    blocks: [
      { id: 'counts', type: 'metric', title: 'Thành viên', fields: [
        { id: 'total', label: 'Tổng thành viên', binding: 'members.total' },
        { id: 'online', label: 'Đang online', binding: 'members.online' },
      ] },
      { id: 'list', type: 'table', title: 'Hoạt động gần nhất', binding: 'members.list', columns: [
        { key: 'name', label: 'Tên' }, { key: 'role', label: 'Vai trò' }, { key: 'online', label: 'Online' }, { key: 'last_activity_at', label: 'Hoạt động gần nhất', format: 'date' }, { key: 'last_activity', label: 'Hoạt động' },
      ] },
    ],
  }),
];

module.exports = { DEFAULT_TEMPLATES };
