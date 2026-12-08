'use strict';

/**
 * SEO-OPS data binding catalog. Each binding maps to an existing read-only backend source:
 * - `data_read`: External Agent MCP `seo.data_read` (SEO Access composers) — available on current backends;
 * - `manager`: Native Manager API (`/api/v1/external-agent/manager/*`) — new in this milestone; until a
 *   backend offers it the binding is `requires_backend` and renders as unavailable (capability gap).
 * No binding computes business numbers on the Desktop from partial pages.
 */

const ARTICLE_COLUMNS = [
  { key: 'title', label: 'Bài viết' },
  { key: 'status', label: 'Trạng thái' },
  { key: 'language', label: 'Ngôn ngữ' },
  { key: 'focus_keyword', label: 'Từ khóa chính' },
  { key: 'seo_score', label: 'Điểm SEO' },
  { key: 'internal_link_count', label: 'Internal link' },
  { key: 'external_link_count', label: 'External link' },
  { key: 'updated_at', label: 'Cập nhật' },
  { key: 'article_ref', label: 'Ref' },
];

const SITE_COLUMNS = [
  { key: 'domain', label: 'Website' },
  { key: 'primary_language', label: 'Ngôn ngữ chính' },
  { key: 'languages', label: 'Ngôn ngữ' },
  { key: 'articles', label: 'Bài viết' },
  { key: 'published', label: 'Đã đăng' },
  { key: 'draft', label: 'Nháp' },
  { key: 'keywords', label: 'Từ khóa' },
  { key: 'topics', label: 'Chủ đề' },
  { key: 'site_ref', label: 'Ref' },
];

const BINDINGS = [
  // Per website + data language (seo.data_read)
  { id: 'articles.total', label: 'Tổng bài viết', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'articles', path: ['summary', 'total'] } },
  { id: 'articles.published', label: 'Bài đã đăng', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'articles', path: ['summary', 'status_counts', 'published'] } },
  { id: 'articles.draft', label: 'Chưa đăng (không tính vào website)', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'articles', path: ['summary', 'unpublished_excluded'] } },
  { id: 'articles.status_distribution', label: 'Phân bố trạng thái bài viết', kind: 'distribution', scope: 'resource', source: { via: 'data_read', resource: 'articles', path: ['summary', 'status_counts'] } },
  { id: 'articles.recent', label: 'Bài viết (cập nhật cũ nhất trước)', kind: 'records', scope: 'resource', columns: ARTICLE_COLUMNS, source: { via: 'data_read', resource: 'articles', list: 'articles', args: { limit: 25 } } },
  { id: 'keywords.total', label: 'Tổng từ khóa', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'keyword_inventory', path: ['summary', 'keyword_total'] } },
  { id: 'topics.total', label: 'Tổng chủ đề', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'keywords', path: ['summary', 'topic_count'] } },
  { id: 'topics.coverage.strong', label: 'Chủ đề phủ mạnh', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'keywords', path: ['summary', 'coverage_counts', 'strong'] } },
  { id: 'topics.coverage.medium', label: 'Chủ đề phủ trung bình', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'keywords', path: ['summary', 'coverage_counts', 'medium'] } },
  { id: 'topics.coverage.weak', label: 'Chủ đề phủ yếu', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'keywords', path: ['summary', 'coverage_counts', 'weak'] } },
  { id: 'topics.coverage_distribution', label: 'Phân bố độ phủ chủ đề', kind: 'distribution', scope: 'resource', source: { via: 'data_read', resource: 'keywords', path: ['summary', 'coverage_counts'], keys: ['strong', 'medium', 'weak'] } },
  { id: 'content_projects.total', label: 'Content Project', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'content_projects', path: ['summary', 'total'] } },
  { id: 'content_projects.items', label: 'Mục trong Content Project', kind: 'scalar', scope: 'resource', source: { via: 'data_read', resource: 'content_projects', path: ['summary', 'item_total'] } },

  // Per website, Manager API (exact aggregates the read API does not expose)
  { id: 'articles.without_internal_links', label: 'Bài chưa có internal link', kind: 'scalar', scope: 'resource', source: { via: 'manager', path: 'metrics', key: 'articles.without_internal_links' } },
  { id: 'articles.with_internal_links', label: 'Bài đã có internal link', kind: 'scalar', scope: 'resource', source: { via: 'manager', path: 'metrics', key: 'articles.with_internal_links' } },
  { id: 'articles.internal_link_unknown', label: 'Bài chưa đo internal link', kind: 'scalar', scope: 'resource', source: { via: 'manager', path: 'metrics', key: 'articles.internal_link_unknown' } },
  { id: 'keywords.unassigned', label: 'Từ khóa chưa có chủ đề', kind: 'scalar', scope: 'resource', source: { via: 'manager', path: 'metrics', key: 'keywords.unassigned' } },

  // Account-wide (all websites in the effective scope)
  { id: 'account.sites', label: 'Số website trong phạm vi', kind: 'scalar', scope: 'account', source: { via: 'account', key: 'sites' } },
  { id: 'account.articles.total', label: 'Tổng bài viết (mọi website)', kind: 'scalar', scope: 'account', source: { via: 'account', key: 'articles' } },
  { id: 'account.articles.published', label: 'Bài đã đăng (mọi website)', kind: 'scalar', scope: 'account', source: { via: 'account', key: 'published' } },
  { id: 'account.articles.draft', label: 'Bài nháp (mọi website)', kind: 'scalar', scope: 'account', source: { via: 'account', key: 'draft' } },
  { id: 'account.keywords.total', label: 'Tổng từ khóa (mọi website)', kind: 'scalar', scope: 'account', source: { via: 'account', key: 'keywords' } },
  { id: 'account.topics.total', label: 'Tổng chủ đề (mọi website)', kind: 'scalar', scope: 'account', source: { via: 'account', key: 'topics' } },
  { id: 'account.sites_overview', label: 'Tổng quan từng website', kind: 'records', scope: 'account', columns: SITE_COLUMNS, source: { via: 'account', key: 'rows' } },
  { id: 'account.articles_by_site', label: 'Bài viết theo website', kind: 'distribution', scope: 'account', source: { via: 'account', key: 'articles_by_site' } },

  // Operations + Members (Manager API)
  { id: 'operations.queue.pending', label: 'Job đang chờ', kind: 'scalar', scope: 'account', source: { via: 'manager', path: 'operations', key: 'queue.pending' } },
  { id: 'operations.queue.failed_24h', label: 'Job lỗi 24 giờ', kind: 'scalar', scope: 'account', source: { via: 'manager', path: 'operations', key: 'queue.failed_24h' } },
  { id: 'operations.queue.by_queue', label: 'Job chờ theo queue', kind: 'distribution', scope: 'account', source: { via: 'manager', path: 'operations', key: 'queue.by_queue' } },
  { id: 'operations.failed_jobs', label: 'Job lỗi gần nhất', kind: 'records', scope: 'account', columns: [{ key: 'failed_at', label: 'Thời điểm' }, { key: 'queue', label: 'Queue' }, { key: 'job', label: 'Job' }, { key: 'error', label: 'Lỗi' }], source: { via: 'manager', path: 'operations', key: 'failed_jobs' } },
  { id: 'operations.schedule', label: 'Lịch cron đã cấu hình', kind: 'records', scope: 'account', columns: [{ key: 'command', label: 'Lệnh' }, { key: 'expression', label: 'Lịch' }, { key: 'next_due_at', label: 'Lần chạy kế tiếp' }, { key: 'last_run_at', label: 'Lần chạy gần nhất' }, { key: 'state', label: 'Trạng thái' }], source: { via: 'manager', path: 'operations', key: 'schedule' } },
  { id: 'operations.events', label: 'Sự kiện vận hành', kind: 'records', scope: 'account', source: { via: 'manager', path: 'operations', key: 'events' } },
  { id: 'members.online', label: 'Thành viên online (15 phút)', kind: 'scalar', scope: 'account', source: { via: 'manager', path: 'members', key: 'online' } },
  { id: 'members.total', label: 'Tổng thành viên', kind: 'scalar', scope: 'account', source: { via: 'manager', path: 'members', key: 'total' } },
  { id: 'members.list', label: 'Thành viên', kind: 'records', scope: 'account', columns: [{ key: 'name', label: 'Tên' }, { key: 'role', label: 'Vai trò' }, { key: 'status', label: 'Trạng thái' }, { key: 'online', label: 'Online' }, { key: 'last_activity_at', label: 'Hoạt động gần nhất' }, { key: 'last_activity', label: 'Hoạt động' }], source: { via: 'manager', path: 'members', key: 'members' } },
];

module.exports = { BINDINGS, ARTICLE_COLUMNS, SITE_COLUMNS };
