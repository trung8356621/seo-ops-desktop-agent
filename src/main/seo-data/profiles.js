'use strict';

/**
 * Dataset types and vendor export profiles for manual SEO data import.
 *
 * - A dataset type is vendor-neutral: canonical fields, which of them are required, the row key used for
 *   duplicate detection, the SEO capabilities (seo-taxonomy.js) each field set can satisfy, and how long an
 *   imported snapshot stays fresh.
 * - A vendor profile lists the dataset types a vendor exports and header names typical of its exports, used
 *   only to *suggest* the vendor and the column mapping. The user can always override both.
 * - Imported data is a snapshot taken on the collection date. It never stands in for a live check
 *   (URL Inspection, live HTTP, live SERP): the import tools declare `data.mode: 'snapshot'`, and Native Agent
 *   Core refuses snapshot data for requirements that need live data.
 *
 * Register more types or vendors by adding entries here; the UI and the skill tool registry are generated
 * from these lists.
 */

const F = (type, synonyms, extra = {}) => ({ type, synonyms, ...extra });

const DATASET_TYPES = {
  keywords: {
    label: 'Nghiên cứu từ khóa',
    description: 'Danh sách từ khóa kèm lượng tìm kiếm, độ khó, CPC, ý định.',
    key: ['keyword'],
    required: ['keyword'],
    fields: {
      keyword: F('text', ['keyword', 'keywords', 'search term', 'term', 'keyword data keyword', 'từ khóa', 'tu khoa']),
      volume: F('int', ['volume', 'search volume', 'avg monthly searches', 'avg. monthly searches', 'monthly volume', 'keyword info search volume', 'global volume', 'sv', 'lượng tìm kiếm']),
      difficulty: F('num', ['kd', 'keyword difficulty', 'difficulty', 'kd %', 'keyword properties keyword difficulty', 'competition index', 'độ khó']),
      cpc: F('num', ['cpc', 'cpc (usd)', 'cpc usd', 'keyword info cpc', 'top of page bid (high range)']),
      intent: F('text', ['intent', 'intents', 'search intent', 'keyword intents', 'search intent info main intent']),
      parent_topic: F('text', ['parent topic', 'parent keyword']),
      serp_features: F('text', ['serp features', 'serp features by keyword', 'serp item types']),
      country: F('text', ['country', 'database', 'location', 'location code']),
    },
    capabilities: { 'keyword.research': ['keyword'], 'keyword.volume': ['volume'], 'keyword.difficulty': ['difficulty'] },
    max_age_days: 90,
  },
  organic_positions: {
    label: 'Thứ hạng từ khóa (organic)',
    description: 'Từ khóa website đang xếp hạng: vị trí, URL, lượng tìm kiếm, traffic ước tính.',
    key: ['keyword', 'url'],
    required: ['keyword', 'position'],
    fields: {
      keyword: F('text', ['keyword', 'keywords', 'query', 'keyword data keyword', 'từ khóa']),
      position: F('int', ['position', 'current position', 'pos', 'rank', 'rank absolute', 'ranked serp element serp item rank absolute', 'rank group', 'vị trí']),
      previous_position: F('int', ['previous position', 'previous pos', 'prev position']),
      url: F('url', ['url', 'current url', 'landing page', 'ranking url', 'ranked serp element serp item url', 'page']),
      volume: F('int', ['volume', 'search volume', 'keyword data keyword info search volume', 'keyword info search volume']),
      traffic: F('num', ['traffic', 'current organic traffic', 'organic traffic', 'etv', 'ranked serp element serp item etv']),
      difficulty: F('num', ['kd', 'keyword difficulty', 'difficulty']),
      cpc: F('num', ['cpc', 'keyword info cpc']),
    },
    capabilities: { 'keyword.research': ['keyword', 'position'], 'keyword.volume': ['volume'], 'keyword.difficulty': ['difficulty'] },
    max_age_days: 45,
  },
  backlinks: {
    label: 'Backlink',
    description: 'Từng liên kết trỏ về website: trang nguồn, trang đích, anchor, nofollow, ngày thấy.',
    key: ['source_url', 'target_url'],
    required: ['source_url', 'target_url'],
    fields: {
      source_url: F('url', ['referring page url', 'source url', 'sourceurl', 'url from', 'referring page', 'source', 'from url', 'backlink url']),
      target_url: F('url', ['target url', 'targeturl', 'url to', 'target', 'to url', 'link url']),
      anchor: F('text', ['anchor', 'anchor text', 'anchortext', 'link anchor']),
      domain_rating: F('num', ['domain rating', 'dr', 'domain ascore', 'page ascore', 'source trust flow', 'sourcetrustflow', 'domain from rank', 'trust flow']),
      nofollow: F('bool', ['nofollow', 'is nofollow', 'flagnofollow', 'rel nofollow']),
      dofollow: F('bool', ['dofollow', 'is dofollow']),
      first_seen: F('date', ['first seen', 'firstseen', 'first indexed date', 'firstindexeddate', 'first found']),
      last_seen: F('date', ['last seen', 'lastseen', 'last seen date', 'lastseendate', 'last visited', 'last check']),
      lost: F('bool', ['lost', 'is lost', 'lost status', 'link lost']),
    },
    capabilities: { 'backlink.analysis': ['source_url', 'target_url'] },
    max_age_days: 60,
  },
  referring_domains: {
    label: 'Tên miền giới thiệu (referring domains)',
    description: 'Tên miền có liên kết về website, kèm điểm uy tín và số backlink.',
    key: ['domain'],
    required: ['domain'],
    fields: {
      domain: F('domain', ['domain', 'referring domain', 'root domain', 'domain from', 'source domain', 'refdomain']),
      domain_rating: F('num', ['domain rating', 'dr', 'domain ascore', 'authority score', 'trustflow', 'trust flow', 'rank']),
      backlinks: F('int', ['backlinks', 'links to target', 'extbacklinks', 'ext backlinks', 'backlinks num']),
      dofollow_backlinks: F('int', ['dofollow backlinks', 'dofollow links', 'links to target dofollow']),
      first_seen: F('date', ['first seen', 'first seen date', 'first found']),
    },
    capabilities: { 'backlink.analysis': ['domain'] },
    max_age_days: 60,
  },
  competitors: {
    label: 'Đối thủ organic',
    description: 'Tên miền cạnh tranh và mức trùng từ khóa.',
    key: ['domain'],
    required: ['domain'],
    fields: {
      domain: F('domain', ['domain', 'competitor', 'competitor domain', 'target']),
      common_keywords: F('int', ['common keywords', 'common keyword', 'keywords common', 'intersections', 'se keywords common']),
      overlap: F('num', ['competitor relevance', 'competition level', 'share', 'keyword overlap', 'overlap', 'avg position']),
      organic_keywords: F('int', ['organic keywords', 'keywords', 'se keywords']),
      organic_traffic: F('num', ['organic traffic', 'traffic', 'etv']),
    },
    capabilities: { 'competitor.discovery': ['domain'] },
    max_age_days: 90,
  },
  serp: {
    label: 'Kết quả SERP',
    description: 'Kết quả tìm kiếm của từ khóa: vị trí, URL, tiêu đề, loại kết quả.',
    key: ['keyword', 'position'],
    required: ['keyword', 'position', 'url'],
    fields: {
      keyword: F('text', ['keyword', 'query', 'search query', 'q']),
      position: F('int', ['position', 'rank absolute', 'rank', 'rank group', 'pos']),
      url: F('url', ['url', 'link', 'result url']),
      title: F('text', ['title', 'result title']),
      feature: F('text', ['type', 'result type', 'serp feature', 'feature']),
    },
    capabilities: { 'serp.analysis': ['keyword', 'position', 'url'] },
    max_age_days: 30,
  },
  search_performance: {
    label: 'Hiệu suất tìm kiếm (file Search Console)',
    description: 'Clicks, impressions, CTR, vị trí theo truy vấn / trang / ngày.',
    key: ['query', 'page', 'date'],
    required: ['clicks', 'impressions'],
    anyOf: [['query', 'page', 'date']],
    fields: {
      query: F('text', ['query', 'top queries', 'queries', 'search query', 'truy vấn hàng đầu', 'truy vấn']),
      page: F('url', ['page', 'top pages', 'pages', 'landing page', 'trang hàng đầu', 'trang']),
      date: F('date', ['date', 'day', 'ngày']),
      clicks: F('int', ['clicks', 'url clicks', 'lượt nhấp']),
      impressions: F('int', ['impressions', 'lượt hiển thị']),
      ctr: F('percent', ['ctr', 'url ctr', 'site ctr']),
      position: F('num', ['position', 'average position', 'avg position', 'vị trí']),
      country: F('text', ['country', 'quốc gia']),
      device: F('text', ['device', 'thiết bị']),
    },
    capabilities: { 'search.performance': ['clicks', 'impressions'], 'content.cannibalization': ['query', 'page'] },
    max_age_days: 45,
  },
  // External research evidence collected by hand or by another tool (pages read, prices, competitor notes).
  // Desktop-only: Market Research cites each row as a dated manual source (EXT-n); it is not a backend dataset.
  web_sources: {
    label: 'Bằng chứng nghiên cứu ngoài (URL)',
    description: 'Trang web đã đọc: URL, tiêu đề, đoạn trích, ngày đăng, ngày lấy, thị trường, chủ đề.',
    key: ['url'],
    required: ['url'],
    fields: {
      url: F('url', ['url', 'link', 'source url', 'page url', 'address', 'nguồn', 'đường dẫn']),
      title: F('text', ['title', 'page title', 'tiêu đề', 'tieu de']),
      excerpt: F('text', ['excerpt', 'snippet', 'quote', 'note', 'notes', 'summary', 'trích dẫn', 'đoạn trích', 'ghi chú']),
      published_at: F('date', ['published', 'published at', 'published date', 'date published', 'ngày đăng']),
      retrieved_at: F('date', ['retrieved', 'retrieved at', 'accessed', 'access date', 'ngày lấy', 'ngày truy cập']),
      source_name: F('text', ['source', 'publisher', 'site', 'website', 'domain', 'nguồn tin']),
      market: F('text', ['market', 'country', 'thị trường']),
      topic: F('text', ['topic', 'section', 'category', 'chủ đề', 'nhóm']),
    },
    capabilities: { 'web.fetch': ['url', 'excerpt'] },
    max_age_days: 180,
  },
  crawl: {
    label: 'Kết quả crawl website',
    description: 'Trang đã crawl: mã trạng thái, khả năng index, title, canonical, độ sâu.',
    key: ['url'],
    required: ['url'],
    fields: {
      url: F('url', ['address', 'url', 'page url', 'full url']),
      status_code: F('int', ['status code', 'http status code', 'status', 'response code']),
      indexability: F('text', ['indexability', 'indexable', 'indexability status']),
      title: F('text', ['title 1', 'title', 'page title']),
      meta_description: F('text', ['meta description 1', 'meta description']),
      h1: F('text', ['h1-1', 'h1 1', 'h1', 'first h1']),
      canonical: F('url', ['canonical link element 1', 'canonical url', 'canonical']),
      word_count: F('int', ['word count', 'words']),
      depth: F('int', ['crawl depth', 'depth', 'level']),
      inlinks: F('int', ['inlinks', 'unique inlinks', 'no. incoming internal links', 'incoming internal links']),
      response_time: F('num', ['response time', 'load time']),
    },
    capabilities: { 'website.crawl': ['url'], 'website.http': ['status_code'], 'website.canonical': ['canonical'] },
    max_age_days: 30,
  },
};

/**
 * Vendor export profiles. `catalog_tool` links to the paid product entry in seo-tool-catalog.js.
 * `signatures` are normalized header names that are characteristic of the vendor's exports.
 */
const VENDORS = [
  { id: 'ahrefs', name: 'Ahrefs', catalog_tool: 'ahrefs', types: ['keywords', 'organic_positions', 'backlinks', 'referring_domains', 'competitors'],
    signatures: ['kd', 'current position', 'current url', 'parent topic', 'referring page url', 'referring page title', 'domain rating', 'url rating', 'ur', 'dr', 'traffic potential', 'global volume', 'dofollow ref domains', 'linked domains', 'current organic traffic'] },
  { id: 'semrush', name: 'Semrush', catalog_tool: 'semrush', types: ['keywords', 'organic_positions', 'backlinks', 'referring_domains', 'competitors'],
    signatures: ['search volume', 'keyword difficulty', 'previous position', 'traffic (%)', 'traffic %', 'number of results', 'trends', 'serp features by keyword', 'source url', 'target url', 'page ascore', 'source title', 'domain ascore', 'common keywords', 'competitor relevance', 'competition level', 'keyword intents', 'timestamp'] },
  { id: 'dataforseo', name: 'DataForSEO', catalog_tool: 'dataforseo', types: ['keywords', 'organic_positions', 'serp', 'backlinks', 'referring_domains', 'competitors'],
    signatures: ['keyword info search volume', 'keyword properties keyword difficulty', 'search intent info main intent', 'url from', 'url to', 'domain from rank', 'rank absolute', 'rank group', 'se type', 'etv', 'intersections', 'se keywords common', 'ranked serp element serp item url', 'keyword data keyword'],
    envelopes: ['dataforseo'] },
  { id: 'serpapi', name: 'SerpApi', catalog_tool: 'serpapi', types: ['serp'], signatures: ['displayed link', 'snippet', 'link', 'redirect link'], envelopes: ['serpapi'] },
  { id: 'majestic', name: 'Majestic', catalog_tool: 'majestic', types: ['backlinks', 'referring_domains'],
    signatures: ['sourceurl', 'targeturl', 'anchortext', 'sourcetrustflow', 'sourcecitationflow', 'flagnofollow', 'firstindexeddate', 'lastseendate', 'trustflow', 'citationflow', 'extbacklinks'] },
  { id: 'screaming-frog', name: 'Screaming Frog', catalog_tool: 'screaming-frog', types: ['crawl'],
    signatures: ['address', 'status code', 'indexability', 'indexability status', 'title 1', 'meta description 1', 'h1-1', 'canonical link element 1', 'crawl depth', 'unique inlinks'] },
  { id: 'sitebulb', name: 'Sitebulb', catalog_tool: 'sitebulb', types: ['crawl'],
    signatures: ['http status code', 'indexable', 'no. incoming internal links', 'canonical url', 'depth'] },
  { id: 'gsc-export', name: 'Google Search Console (file xuất)', catalog_tool: 'google.search-console-api', types: ['search_performance'],
    signatures: ['top queries', 'top pages', 'clicks', 'impressions', 'ctr', 'truy vấn hàng đầu', 'lượt nhấp', 'lượt hiển thị'] },
  { id: 'web-evidence', name: 'Bằng chứng nghiên cứu ngoài', catalog_tool: null, types: ['web_sources'],
    signatures: ['excerpt', 'snippet', 'quote', 'published', 'retrieved', 'accessed', 'ngày đăng', 'trích dẫn', 'đoạn trích'] },
  { id: 'generic', name: 'Dữ liệu SEO chung (CSV/JSON khác)', catalog_tool: null, types: Object.keys(DATASET_TYPES), signatures: [] },
];

const VENDOR_BY_ID = new Map(VENDORS.map((v) => [v.id, v]));

/** Capabilities a vendor's imports can provide, from its dataset types. */
function vendorCapabilities(vendor) {
  const caps = new Set();
  for (const t of vendor.types) for (const c of Object.keys(DATASET_TYPES[t].capabilities)) caps.add(c);
  return [...caps];
}

const importToolId = (vendorId) => `import.${vendorId}`;

/** Tool registry entries (Native Agent Core tool schema) for every vendor import. */
function importTools() {
  return VENDORS.map((v) => ({
    id: importToolId(v.id),
    name: v.id === 'generic' ? 'Nhập file dữ liệu SEO (CSV/JSON)' : v.id === 'web-evidence' ? 'Nhập bằng chứng nghiên cứu ngoài (CSV/JSON)' : `Nhập file xuất ${v.name}`,
    vendor: 'SEO-OPS Desktop',
    kind: 'import',
    implementation: 'implemented',
    cost: 'free',
    requires_auth: false,
    category: 'import',
    description: v.id === 'web-evidence'
      ? 'Nhập danh sách trang đã đọc (URL, tiêu đề, đoạn trích, ngày đăng, ngày lấy) khi chưa có công cụ web trực tiếp. Market Research trích dẫn từng dòng như nguồn có ngày.'
      : v.id === 'generic'
      ? 'Nhập báo cáo CSV/JSON từ bất kỳ công cụ nào; chọn loại dữ liệu và ánh xạ cột thủ công.'
      : `Nhập file báo cáo xuất từ ${v.name} (${v.types.map((t) => DATASET_TYPES[t].label).join(', ')}). Không cần API trả phí.`,
    provides: vendorCapabilities(v).map((capability) => ({
      capability,
      access: ['read'],
      data: { mode: 'snapshot' },
      quality: 'partial',
      limitations: ['Ảnh chụp dữ liệu tại ngày thu thập; không phải API trực tiếp.'],
    })),
    limitations: ['Dữ liệu nhập là ảnh chụp lịch sử: không thay được kiểm tra trực tiếp (URL Inspection, HTTP, SERP trực tiếp).'],
    configure: { action: 'open_import', label: 'Nhập dữ liệu' },
    tags: ['import', v.id],
  }));
}

module.exports = { DATASET_TYPES, VENDORS, VENDOR_BY_ID, vendorCapabilities, importToolId, importTools };
