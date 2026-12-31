'use strict';

/**
 * SEO-OPS tool catalog. An entry is NOT proof of an integration:
 * - implementation 'implemented': real SEO-OPS functionality reachable from Desktop today
 *   (External Agent MCP `seo.data_read`, read-only; see addons AgentCapabilityCatalog /
 *   SeoAccessCapabilityCatalog / SeoAccessGscComposer);
 * - implementation 'planned': declared in SEO-OPS but not executable yet (write contracts with
 *   `execution: 'not_enabled'` in adapters/seo-ops/contracts.js), or a future application feature;
 * - kind 'import' (implemented): manual CSV/JSON report import per vendor (seo-data/). Snapshot data with the
 *   collection date as `as_of`; it satisfies compatible read-only requirements, never live-only ones;
 * - implementation 'suggested': an external product the user could integrate later. Desktop has no
 *   connector for it and shows no connect button.
 *
 * Vendor capability lists are conservative summaries of each product's public positioning; check
 * the vendor's current documentation and pricing before integrating. No credentials are stored here.
 */

const { importTools, VENDORS } = require('../seo-data/profiles');

const SEO_OPS = { vendor: 'SEO-OPS', kind: 'native', implementation: 'implemented', cost: 'included', requires_auth: true, category: 'seo-ops', configure: { action: 'open_settings', label: 'Cấu hình kết nối SEO-OPS' } };
const native = (id, name, description, provides, extra = {}) => ({ ...SEO_OPS, id, name, description, provides, ...extra, source: 'data_read' });

const NATIVE_TOOLS = [
  native('seo-ops.site-context', 'SEO-OPS Bối cảnh website', 'Thông tin website, doanh nghiệp và ngành của website được quản lý (site.knowledge, industry.core).',
    [{ capability: 'site.context' }], { resources: ['site'] }),
  native('seo-ops.article-inventory', 'SEO-OPS Danh mục bài viết', 'Danh mục bài viết được quản lý và tín hiệu SEO đã lưu (articles.inventory).',
    [{ capability: 'content.inventory', limitations: ['Dữ liệu CMS đã lưu; không tải hay render trang thật.', 'Không phải tra cứu chi tiết một bài.'] }], { resources: ['articles'] }),
  native('seo-ops.seo-audit', 'SEO-OPS SEO Audit (điểm đã lưu)', 'Nhóm bài viết có điểm SEO thấp và lý do audit đã lưu (seo_audit.worst_articles).',
    [{ capability: 'content.quality_signals', limitations: ['Dựa trên điểm audit đã lưu, không phải crawl trực tiếp.'] }], { resources: ['articles'] }),
  native('seo-ops.internal-links', 'SEO-OPS Liên kết nội bộ', 'Liên kết nội bộ giữa các bài viết được quản lý (links.internal).',
    [{ capability: 'internal_links.analysis', limitations: ['Chỉ liên kết giữa các bài được quản lý; không có đồ thị crawl toàn site.'] }], { resources: ['internal_links'] }),
  native('seo-ops.external-links', 'SEO-OPS Liên kết ra ngoài', 'Liên kết ra ngoài của bài viết và trạng thái HTTP lần gần nhất (links.external).',
    [{ capability: 'links.outbound', limitations: ['Không phải chỉ mục backlink.'] }], { resources: ['external_links'] }),
  native('seo-ops.keywords', 'SEO-OPS Kho từ khóa', 'Từ khóa được quản lý và độ phủ chủ đề (keywords.inventory, keywords.landscape).',
    [{ capability: 'keyword.inventory', limitations: ['Không có lượng tìm kiếm, độ khó hay CPC.'] }], { resources: ['keyword_inventory', 'keywords'] }),
  native('seo-ops.topics', 'SEO-OPS Chủ đề & cluster', 'Quan hệ từ khóa – chủ đề đã lưu (keywords.relationship).',
    [{ capability: 'keyword.mapping', limitations: ['Cluster đã lưu; không có dữ liệu SERP overlap.'] }], { resources: ['topics'] }),
  native('seo-ops.content-projects', 'SEO-OPS Content Project', 'Trạng thái kế hoạch nội dung và bản nháp (content_projects.read).',
    [{ capability: 'content.plan' }], { resources: ['content_projects'] }),
  // GSC performance stored by SEO Planning (sync from the Owner's Search Console connection). Desktop reads the
  // Planning V2 `gsc-status` read model (Manager session): backend connection, property mapping, permission,
  // coverage and site-level totals. That is a real read capability for site-level performance; query / page
  // level rows are NOT readable by the agent (no `gsc` resource in `seo.data_read`): proposed contract in docs.
  {
    ...SEO_OPS,
    id: 'seo-ops.gsc-sync',
    name: 'Google Search Console (qua SEO-OPS)',
    description: 'Kết nối Search Console của SEO-OPS: trạng thái kết nối backend, property đã ánh xạ, quyền và số liệu hiệu suất cấp website mà SEO Planning đã đồng bộ.',
    configure: null,
    source: 'gsc_status',
    provides: [
      { capability: 'search.performance', data: { mode: 'historical', granularity: ['monthly'] }, operations: ['period_comparison'], quality: 'partial', limitations: ['Chỉ số tổng hợp cấp website (clicks, impressions, CTR, vị trí) trong cửa sổ 12 tháng; chưa có chi tiết theo truy vấn / trang cho agent.', 'Google chưa chốt số liệu vài ngày gần nhất.'] },
    ],
    limitations: ['Agent hội thoại chưa đọc trực tiếp được: cần tài nguyên gsc trong seo.data_read.', 'Không có URL Inspection, Indexing API, Sitemaps API, Core Web Vitals hay GA4.'],
  },
  {
    id: 'seo-ops.plan-writes', name: 'SEO-OPS Bước kế hoạch ghi (chưa bật thực thi)', vendor: 'SEO-OPS', kind: 'native', implementation: 'planned', cost: 'included', requires_auth: true, category: 'seo-ops',
    description: 'Hợp đồng ghi của Plan Preview (cập nhật meta, thêm liên kết nội bộ, tạo chủ đề, Content Project). Có thể soạn và duyệt kế hoạch, nhưng thực thi chưa được bật.',
    provides: [
      { capability: 'content.write', access: ['read', 'write'] },
      { capability: 'internal_links.manage', access: ['read', 'write'] },
      { capability: 'keyword.mapping', access: ['read', 'write'] },
    ],
    limitations: ['execution: not_enabled trong milestone hiện tại.'],
  },
  {
    id: 'seo-ops.native-crawler', name: 'SEO-OPS Crawler (dự kiến)', vendor: 'SEO-OPS', kind: 'native', implementation: 'planned', cost: 'included', category: 'seo-ops',
    description: 'Chức năng tương lai của ứng dụng: crawl website được quản lý. Chưa có trong SEO-OPS.',
    provides: ['website.crawl', 'website.http', 'website.html', 'website.robots', 'website.sitemap', 'website.canonical'].map((capability) => ({ capability, data: { mode: 'live' } })),
  },
  // Read-only web research run by Desktop itself (research-tools/): the agent calls it through Desktop's MCP
  // server, mapped to these capabilities with Core appTools. Connection = Desktop's real retrieval self-test.
  {
    id: 'desktop.web-search', name: 'Tìm kiếm web (SEO-OPS Desktop)', vendor: 'SEO-OPS Desktop', kind: 'native', implementation: 'implemented', cost: 'free', requires_auth: false, category: 'research',
    description: 'Desktop tìm kiếm web cho agent (chỉ đọc, không cần key): URL, tiêu đề, đoạn trích, thời điểm lấy; mỗi kết quả có mã nguồn WEB-n để trích dẫn.',
    source: 'web_research', configure: null,
    provides: [{ capability: 'web.search', data: { mode: 'live' }, quality: 'partial', limitations: ['Kết quả tìm kiếm tự nhiên (không phải ảnh chụp SERP đầy đủ, không có volume hay vị trí Google).', 'Tối đa 6 lượt tìm mỗi lần chạy.'] }],
    limitations: ['Dịch vụ tìm kiếm yêu cầu xác minh chống bot thì báo không khả dụng; Desktop không vượt qua bước đó.'],
  },
  {
    id: 'desktop.web-fetch', name: 'Đọc trang web (SEO-OPS Desktop)', vendor: 'SEO-OPS Desktop', kind: 'native', implementation: 'implemented', cost: 'free', requires_auth: false, category: 'research',
    description: 'Desktop tải một trang web công khai cho agent (chỉ GET, tôn trọng robots.txt, không cookie, chặn địa chỉ nội bộ) và trả tiêu đề, ngày đăng, nội dung chữ kèm mã nguồn WEB-n.',
    source: 'web_research', configure: null,
    provides: [{ capability: 'web.fetch', data: { mode: 'live' }, quality: 'partial', limitations: ['Không chạy JavaScript; trang dựng bằng JS có thể thiếu nội dung.', 'Tối đa 8 trang mỗi lần chạy.'] }],
  },
  {
    id: 'seo-ops.user-evidence', name: 'Dữ liệu người dùng dán vào hội thoại', vendor: 'SEO-OPS Desktop', kind: 'manual', implementation: 'implemented', cost: 'free', category: 'manual',
    description: 'Người dùng dán HTML, header HTTP, robots.txt, sitemap hoặc kết quả kiểm tra vào hội thoại để Agent phân tích. Agent chỉ phân tích bằng chứng được cung cấp.',
    provides: ['website.html', 'website.http', 'website.robots', 'website.sitemap', 'website.canonical', 'structured_data.validate'].map((capability) => ({ capability, data: { mode: 'snapshot' }, quality: 'partial', limitations: ['Chỉ bằng chứng người dùng cung cấp; không phải kiểm tra trực tiếp.'] })),
  },
];

const ext = (id, name, vendor, homepage, cost, category, description, caps, extra = {}) => ({
  id, name, vendor, homepage, cost, category, description, kind: extra.kind || 'service', implementation: 'suggested', requires_auth: extra.requires_auth !== false,
  provides: caps.map((c) => (typeof c === 'string' ? { capability: c } : c)), limitations: extra.limitations || [],
});

const SUGGESTED_TOOLS = [
  ext('google.search-console-api', 'Google Search Console API', 'Google', 'https://developers.google.com/webmaster-tools', 'free', 'google',
    'Truy cập trực tiếp Search Console: Search Analytics theo ngày, URL Inspection, sitemaps.',
    [{ capability: 'search.performance', data: { mode: 'live', granularity: ['daily'] }, operations: ['query_analysis', 'page_analysis', 'period_comparison'] }, { capability: 'index.inspect', data: { mode: 'live' }, operations: ['inspect_url'] }, { capability: 'sitemap.manage', access: ['read', 'write'], data: { mode: 'live' } }],
    { limitations: ['Cần OAuth với quyền trên property; URL Inspection có hạn mức theo ngày.'] }),
  ext('google.indexing-api', 'Google Indexing API', 'Google', 'https://developers.google.com/search/apis/indexing-api/v3/quickstart', 'free', 'google',
    'Thông báo URL thêm / xóa; chỉ dành cho trang JobPosting và BroadcastEvent.', [{ capability: 'index.notify', access: ['read', 'write'], data: { mode: 'live' } }]),
  ext('google.analytics-4', 'Google Analytics 4 (Data API)', 'Google', 'https://developers.google.com/analytics/devguides/reporting/data/v1', 'free', 'google',
    'Lưu lượng, tương tác, chuyển đổi và trang đích.', ['analytics.traffic', 'analytics.engagement', 'analytics.conversions', 'analytics.landing_pages'].map((capability) => ({ capability, data: { mode: 'historical' } }))),
  ext('google.pagespeed-insights', 'Google PageSpeed Insights API', 'Google', 'https://developers.google.com/speed/docs/insights/v5/get-started', 'free', 'google',
    'Đo Lighthouse (lab) cho một URL; kèm tóm tắt dữ liệu thực tế CrUX khi có.',
    [{ capability: 'performance.audit', data: { mode: 'live' } }, { capability: 'performance.field_data', data: { mode: 'historical' }, quality: 'partial', limitations: ['Chỉ tóm tắt 28 ngày; không có lịch sử.'] }]),
  ext('google.crux', 'Chrome UX Report API (CrUX)', 'Google', 'https://developer.chrome.com/docs/crux/api', 'free', 'google',
    'Core Web Vitals thực tế theo URL / origin, có CrUX History.', [{ capability: 'performance.field_data', data: { mode: 'historical' } }]),
  ext('google.trends', 'Google Trends', 'Google', 'https://trends.google.com/', 'free', 'google',
    'Mức quan tâm tìm kiếm theo thời gian, tính mùa vụ.', [{ capability: 'search.trends', data: { mode: 'historical' } }],
    { requires_auth: false, limitations: ['Giá trị tương đối (0–100), không phải lượng tìm kiếm.'] }),
  ext('google.keyword-planner', 'Google Keyword Planner', 'Google', 'https://ads.google.com/home/tools/keyword-planner/', 'free', 'google',
    'Lượng tìm kiếm trung bình hằng tháng và mức cạnh tranh quảng cáo theo từ khóa, khu vực.', ['keyword.volume', 'keyword.research'].map((capability) => ({ capability, data: { mode: 'historical' }, quality: 'partial' })),
    { limitations: ['Cần tài khoản Google Ads. Tài khoản không chạy quảng cáo thường chỉ thấy khoảng lượng tìm kiếm, không thấy số chính xác.'] }),
  ext('screaming-frog', 'Screaming Frog SEO Spider', 'Screaming Frog', 'https://www.screamingfrog.co.uk/seo-spider/', 'paid', 'crawler',
    'Crawler chạy trên máy: HTTP, HTML, render JS, robots, sitemap, canonical, dữ liệu có cấu trúc.',
    ['website.crawl', 'website.http', 'website.html', 'website.render', 'website.robots', 'website.sitemap', 'website.canonical', 'structured_data.validate'].map((capability) => ({ capability, data: { mode: 'live' } })),
    { kind: 'cli', requires_auth: false, limitations: ['Bản miễn phí giới hạn số URL; tính năng nâng cao cần license.'] }),
  ext('sitebulb', 'Sitebulb', 'Sitebulb', 'https://sitebulb.com/', 'paid', 'crawler',
    'Crawler và audit kỹ thuật trên máy hoặc cloud.',
    ['website.crawl', 'website.http', 'website.html', 'website.render', 'website.robots', 'website.sitemap', 'website.canonical', 'structured_data.validate'].map((capability) => ({ capability, data: { mode: 'live' } })),
    { kind: 'cli', requires_auth: false }),
  ext('ahrefs', 'Ahrefs', 'Ahrefs', 'https://ahrefs.com/api', 'paid', 'market',
    'Backlink, nghiên cứu từ khóa, đối thủ, SERP.', ['backlink.analysis', 'keyword.research', 'keyword.volume', 'keyword.difficulty', 'competitor.discovery', 'serp.analysis']),
  ext('semrush', 'Semrush', 'Semrush', 'https://developer.semrush.com/api/', 'paid', 'market',
    'Từ khóa, đối thủ, backlink, SERP.', ['keyword.research', 'keyword.volume', 'keyword.difficulty', 'competitor.discovery', 'backlink.analysis', 'serp.analysis']),
  ext('moz', 'Moz Pro', 'Moz', 'https://moz.com/products/pro', 'paid', 'market',
    'Từ khóa, đối thủ, backlink và chỉ số thẩm quyền tên miền (Domain Authority).', ['keyword.research', 'keyword.volume', 'keyword.difficulty', 'competitor.discovery', 'backlink.analysis']),
  ext('dataforseo', 'DataForSEO', 'DataForSEO', 'https://dataforseo.com/apis', 'paid', 'market',
    'API trả theo lượt: SERP, từ khóa, backlink, đối thủ.', [{ capability: 'serp.analysis', data: { mode: 'live' } }, 'keyword.research', 'keyword.volume', 'keyword.difficulty', 'backlink.analysis', 'competitor.discovery']),
  ext('serpapi', 'SerpApi', 'SerpApi', 'https://serpapi.com/', 'paid', 'market',
    'Kết quả tìm kiếm trực tiếp (SERP) và Google Trends qua API.', [{ capability: 'serp.analysis', data: { mode: 'live' } }, { capability: 'search.trends', data: { mode: 'historical' } }]),
  ext('majestic', 'Majestic', 'Majestic', 'https://majestic.com/', 'paid', 'market',
    'Chỉ mục backlink và chỉ số tin cậy liên kết.', ['backlink.analysis']),
];

// Manual report import, one tool per vendor export profile (seo-data/profiles.js). Snapshot data only.
const IMPORT_TOOLS = importTools();

// Paid products whose exports can be imported: link the catalog entry to its import tool (host-only field).
const IMPORT_FOR = new Map(VENDORS.filter((v) => v.catalog_tool).map((v) => [v.catalog_tool, `import.${v.id}`]));
for (const t of SUGGESTED_TOOLS) if (IMPORT_FOR.has(t.id)) t.import_tool = IMPORT_FOR.get(t.id);

const SEO_TOOLS = [...NATIVE_TOOLS, ...IMPORT_TOOLS, ...SUGGESTED_TOOLS];

/** Host selection preferences: SEO-OPS native first; free Google products before paid vendors (cost is also ranked by the Core). */
const SEO_TOOL_PREFERENCES = {
  // Live sources before imported snapshots: an import is chosen only when no live source is usable.
  order: [...NATIVE_TOOLS.map((t) => t.id), 'google.search-console-api', 'google.analytics-4', 'google.pagespeed-insights', 'google.crux', ...IMPORT_TOOLS.map((t) => t.id)],
};

/** Native tools whose connection Desktop can verify, and how (read-only `seo.data_read` resource). */
const NATIVE_PROBES = Object.fromEntries(NATIVE_TOOLS.filter((t) => t.source === 'data_read').map((t) => [t.id, t.resources[0]]));

/** Desktop research tools whose connection is a real retrieval self-test (research-tools/web-research.js). */
const WEB_TOOLS = NATIVE_TOOLS.filter((t) => t.source === 'web_research').map((t) => t.id);

/** Strip host-only fields before registering in Core. */
function toCoreTool(t) {
  const { source: _s, resources: _r, existing_data: _e, import_tool: _i, ...rest } = t;
  return rest;
}

module.exports = { SEO_TOOLS, NATIVE_TOOLS, IMPORT_TOOLS, SUGGESTED_TOOLS, SEO_TOOL_PREFERENCES, NATIVE_PROBES, WEB_TOOLS, toCoreTool };
