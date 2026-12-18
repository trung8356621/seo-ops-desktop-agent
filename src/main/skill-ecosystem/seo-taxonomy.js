'use strict';

/**
 * SEO-OPS capability vocabulary for the Native Agent Core skill ecosystem.
 *
 * A capability is a functional need ("inspect the index status of one URL"), never a product.
 * Products and SEO-OPS services that provide these capabilities live in seo-tool-catalog.js.
 *
 * `detect` hints map upstream skill evidence to these tags deterministically (no AI):
 * - requirement_ids: discovery requirement ids (Core static detectors), `*` suffix allowed;
 * - files: upstream script file names;
 * - terms: whole-word phrases found in requirement evidence, limitations or knowledge;
 * - host_capabilities: SEO-OPS Agent capability ids (AgentCapabilityCatalog) used by v1 ports.
 *
 * Keep terms specific: they also tag knowledge sections with the evidence they need.
 */

const C = (id, display_name, category, description, extra = {}) => ({ id, display_name, category, description, provenance: { source: 'seo-ops-desktop' }, ...extra });

const SEO_CAPABILITIES = [
  // --- Search Console ---------------------------------------------------------------------------
  C('search.performance', 'Hiệu suất tìm kiếm (GSC)', 'search_console',
    'Clicks, impressions, CTR and position by query and page for a period, with period comparison.', {
      operations: ['query_analysis', 'page_analysis', 'period_comparison'], data: { mode: 'historical', granularity: ['daily', 'monthly'], max_age_days: 45 },
      aliases: ['gsc.search_performance', 'search_console.performance'],
      related: ['content.decay', 'content.cannibalization'],
      detect: { files: ['gsc_query.py'], terms: ['search console performance', 'search analytics', 'gsc performance', 'search performance', 'gsc data'], host_capabilities: ['gsc.performance'] },
    }),
  C('index.inspect', 'Kiểm tra URL (URL Inspection)', 'search_console',
    'Index status, Google-selected canonical, crawl and rich result verdict of one URL as Google sees it now.', {
      operations: ['inspect_url'], data: { mode: 'live' }, aliases: ['url.inspection'],
      detect: { files: ['gsc_inspect.py'], requirement_ids: ['external_api:searchconsole.googleapis.com'], terms: ['url inspection', 'inspect url', 'indexation status', 'index status', 'indexation verdict'] },
    }),
  C('index.coverage', 'Độ phủ chỉ mục', 'search_console',
    'Site-wide page indexing counts and reasons (indexed / not indexed).', {
      data: { mode: 'historical' }, detect: { terms: ['index coverage', 'page indexing report', 'indexed pages', 'indexed page counts'] },
    }),
  C('sitemap.manage', 'Quản lý sitemap (Search Console)', 'search_console',
    'List and submit sitemaps for a Search Console property.', {
      access: ['read', 'write'], data: { mode: 'live' }, detect: { terms: ['sitemaps api'] },
    }),
  C('index.notify', 'Thông báo lập chỉ mục (Indexing API)', 'search_console',
    'Notify Google about added or removed URLs (Indexing API; limited to eligible page types).', {
      access: ['read', 'write'], data: { mode: 'live' },
      detect: { files: ['indexing_notify.py'], requirement_ids: ['external_api:indexing.googleapis.com'], terms: ['indexing api'] },
    }),

  // --- Website & technical SEO ------------------------------------------------------------------
  C('website.http', 'Phân tích HTTP', 'technical',
    'Status codes, redirects, response and security headers, TLS of live URLs.', {
      data: { mode: 'live' },
      detect: { files: ['fetch_page.py', 'transport_check.py'], requirement_ids: ['network:network.fetch'], terms: ['http headers', 'security headers', 'redirect chain', 'redirect chains', 'status codes', 'tls certificate', 'tls certificates', 'http fetcher'] },
    }),
  C('website.html', 'Kiểm tra HTML', 'technical',
    'Raw HTML of a page: title, meta, headings, links, images, hreflang.', {
      data: { mode: 'live' },
      detect: { files: ['parse_html.py', 'page_checks.py'], terms: ['raw html', 'live html', 'heading hierarchy', 'meta robots', 'html fetcher'] },
    }),
  C('website.crawl', 'Crawl website', 'technical',
    'Discover and fetch the pages of a whole site to build a crawl graph.', {
      data: { mode: 'live' }, related: ['website.http', 'website.html'],
      detect: { terms: ['crawl', 'crawler', 'crawling', 'site crawl', 'full-site crawl', 'live crawl'] },
    }),
  C('website.render', 'Render JavaScript', 'technical',
    'Render pages in a headless browser and compare raw and rendered DOM.', {
      data: { mode: 'live' },
      detect: { files: ['render_page.py', 'browser_proxy.py'], requirement_ids: ['browser:browser.automation'], terms: ['javascript rendering', 'headless browser', 'playwright', 'rendered dom', 'page rendering', 'browser rendering'] },
    }),
  C('website.screenshot', 'Chụp màn hình trang', 'technical',
    'Capture desktop or mobile screenshots of a page.', {
      data: { mode: 'live' }, detect: { requirement_ids: ['browser:browser.screenshot'], terms: ['screenshot', 'screenshots'] },
    }),
  C('website.robots', 'Phân tích robots.txt', 'technical', 'Fetch and evaluate robots.txt rules.', {
    data: { mode: 'live' }, detect: { terms: ['robots.txt'] },
  }),
  C('website.sitemap', 'Phân tích sitemap', 'technical', 'Discover and validate XML sitemaps of a site.', {
    data: { mode: 'live' }, detect: { files: ['sitemap_discovery.py'], terms: ['xml sitemap', 'xml sitemaps', 'sitemap validation'] },
  }),
  C('website.canonical', 'Phân tích canonical', 'technical', 'Canonical tags and duplicate URL signals of pages.', {
    data: { mode: 'live' }, detect: { terms: ['canonical tag', 'canonical tags', 'canonicalization'] },
  }),
  C('structured_data.validate', 'Dữ liệu có cấu trúc', 'technical', 'Extract and validate JSON-LD / schema markup.', {
    data: { mode: 'live' }, detect: { terms: ['structured data', 'schema markup', 'json-ld', 'rich result', 'rich results'] },
  }),
  C('performance.audit', 'Đo hiệu năng (lab)', 'technical',
    'Lighthouse / PageSpeed lab measurements of a URL (Core Web Vitals in lab conditions).', {
      data: { mode: 'live' }, related: ['performance.field_data'],
      detect: { files: ['pagespeed_check.py', 'lighthouse_agentic.py'], terms: ['pagespeed', 'pagespeed insights', 'lighthouse', 'lab data'] },
    }),
  C('performance.field_data', 'Core Web Vitals thực tế (CrUX)', 'technical',
    'Real-user Core Web Vitals (Chrome UX Report field data), including history.', {
      data: { mode: 'historical' }, related: ['performance.audit'],
      detect: { files: ['crux_history.py'], requirement_ids: ['external_api:chromeuxreport.googleapis.com'], terms: ['crux', 'chrome ux report', 'field data', 'core web vitals'] },
    }),
  C('website.ai_readiness', 'Sẵn sàng cho AI agent', 'technical',
    'Agent-facing signals of a site (llms.txt, AI crawler rules, agent UX checks).', {
      data: { mode: 'live' }, detect: { files: ['agentic_check.py', 'agent_ux_check.py', 'agentic_fix.py', 'ucp_check.py'], terms: ['llms.txt'] },
    }),
  C('security.url_safety', 'An toàn URL', 'technical', 'Malware / phishing reputation of URLs (Safe Browsing, Web Risk).', {
    data: { mode: 'live' }, detect: { files: ['url_safety.py'], requirement_ids: ['external_api:webrisk.googleapis.com'], terms: ['safe browsing', 'web risk'] },
  }),

  // --- Content ----------------------------------------------------------------------------------
  C('site.context', 'Bối cảnh website & ngành', 'content', 'Site identity, business and industry context of a managed website.', {
    detect: { host_capabilities: ['site.knowledge', 'industry.core'] },
  }),
  C('content.inventory', 'Danh mục bài viết', 'content', 'Inventory of managed articles with stored SEO signals.', {
    detect: { host_capabilities: ['articles.inventory'], terms: ['article inventory', 'content inventory'] },
  }),
  C('content.read', 'Chi tiết bài viết', 'content', 'Full body and metadata of one article.', {
    detect: { terms: ['article body', 'full article body', 'article detail'] },
  }),
  C('content.quality_signals', 'Tín hiệu chất lượng nội dung', 'content', 'Stored SEO audit scores and reasons per article.', {
    detect: { host_capabilities: ['seo_audit.worst_articles'], terms: ['seo score', 'audit scores'] },
  }),
  C('keyword.inventory', 'Kho từ khóa', 'content', 'Managed keywords and their coverage.', {
    detect: { host_capabilities: ['keywords.inventory', 'keywords.landscape'] },
  }),
  C('keyword.mapping', 'Ánh xạ từ khóa – chủ đề', 'content', 'Keyword-to-topic (cluster) relationships.', {
    access: ['read', 'write'], detect: { host_capabilities: ['keywords.relationship', 'topic.create'], terms: ['keyword mapping', 'topic cluster', 'topic clusters'] },
  }),
  C('internal_links.analysis', 'Liên kết nội bộ', 'content', 'Internal link inventory and relationships between articles.', {
    detect: { host_capabilities: ['links.internal'], terms: ['internal link', 'internal links', 'internal linking'] },
  }),
  C('internal_links.manage', 'Thêm / sửa liên kết nội bộ', 'content', 'Add, remove or fix internal links.', {
    access: ['read', 'write'], detect: { host_capabilities: ['internal_link.add'] },
  }),
  C('links.outbound', 'Liên kết ra ngoài', 'content', 'Outbound links of managed articles and their last known status.', {
    detect: { host_capabilities: ['links.external'], terms: ['outbound links', 'external links'] },
  }),
  C('content.decay', 'Nội dung suy giảm', 'content', 'Pages whose search performance declines over time.', {
    detect: { terms: ['content decay', 'decaying pages'] },
  }),
  C('content.cannibalization', 'Ăn thịt từ khóa', 'content', 'Several pages competing for the same queries.', {
    detect: { terms: ['cannibalization', 'cannibalisation'] },
  }),
  C('content.plan', 'Kế hoạch nội dung', 'content', 'Content projects, planned items and draft workflow state.', {
    detect: { host_capabilities: ['content_projects.read'] },
  }),
  C('content.write', 'Tạo / cập nhật nội dung', 'content', 'Create articles or update content and metadata.', {
    access: ['read', 'write'], detect: { host_capabilities: ['article.update_meta', 'article.refresh_content', 'content_project.create'] },
  }),
  C('content.text_cleanup', 'Làm sạch văn bản', 'content', 'Deterministic text cleanup (invisible characters, phrase tables).', {
    detect: { files: ['content_humanize.py'] },
  }),

  // --- Market & competitor research -------------------------------------------------------------
  C('serp.analysis', 'Phân tích SERP', 'market', 'Live search result pages: ranking URLs, SERP features, People Also Ask, overlap.', {
    data: { mode: 'live' },
    detect: { files: ['serp_overlap.py'], requirement_ids: ['network:web.search', 'external_api:customsearch.googleapis.com'], terms: ['serp', 'serps', 'serp features', 'people also ask', 'serp overlap', 'live web search'] },
  }),
  C('web.search', 'Tìm kiếm web', 'market', 'Run a web search for a topic and market; returns ranked result URLs, titles and snippets with retrieval time.', {
    data: { mode: 'live' }, related: ['web.fetch', 'competitor.discovery'],
    detect: { terms: ['web search', 'search the web', 'websearch'] },
  }),
  C('web.fetch', 'Đọc trang web', 'market', 'Download one public web page (robots.txt respected) and read its title, dates and text as cited evidence.', {
    data: { mode: 'live' }, related: ['web.search'],
    detect: { terms: ['webfetch', 'web fetch', 'fetch the page'] },
  }),
  C('competitor.discovery', 'Tìm đối thủ', 'market', 'Identify competing domains and pages for a topic or keyword set.', {
    detect: { terms: ['competitor analysis', 'competitor discovery', 'competitor domains', 'competitor domain overlap'] },
  }),
  C('keyword.research', 'Nghiên cứu từ khóa', 'market', 'Discover new keyword ideas from external data.', {
    detect: { files: ['keyword_discover.py'], terms: ['keyword research', 'keyword discovery'] },
  }),
  C('keyword.volume', 'Lượng tìm kiếm', 'market', 'Search volume and CPC of keywords.', {
    detect: { files: ['keyword_planner.py'], terms: ['search volume', 'keyword volume', 'keyword planner', 'cpc'] },
  }),
  C('keyword.difficulty', 'Độ khó từ khóa', 'market', 'Keyword difficulty estimates.', {
    detect: { terms: ['keyword difficulty'] },
  }),
  C('backlink.analysis', 'Phân tích backlink', 'market', 'Inbound links, referring domains and authority metrics.', {
    detect: { terms: ['backlink', 'backlinks', 'backlink profile', 'backlink profiles', 'referring domains', 'domain authority', 'backlink index', 'backlink indexes'] },
  }),
  C('search.trends', 'Xu hướng tìm kiếm', 'market', 'Relative search interest over time and seasonality.', {
    detect: { terms: ['google trends', 'search trends', 'seasonality'] },
  }),
  C('ai.visibility', 'Hiện diện trên AI search', 'market', 'Brand citations in AI Overviews, AI Mode and AI assistants.', {
    detect: { terms: ['ai overviews', 'ai citation', 'ai citations', 'ai mode', 'citation monitoring'] },
  }),
  C('entity.analysis', 'Phân tích thực thể', 'market', 'Entity extraction, salience and Knowledge Graph presence.', {
    detect: { files: ['nlp_analyze.py'], requirement_ids: ['external_api:language.googleapis.com', 'external_api:kgsearch.googleapis.com'], terms: ['entity salience', 'knowledge graph'] },
  }),
  C('video.search', 'Tìm kiếm video', 'market', 'Video search results and metadata (YouTube).', {
    detect: { files: ['youtube_search.py'], terms: ['youtube data api'] },
  }),
  C('search.algorithm_updates', 'Lịch cập nhật thuật toán', 'market', 'Dated ledger of confirmed search algorithm updates.', {
    detect: { files: ['seo_updates.py'], terms: ['core update', 'algorithm update', 'google updates ledger'] },
  }),

  // --- Analytics ----------------------------------------------------------------------------------
  C('analytics.traffic', 'Lưu lượng truy cập', 'analytics', 'Sessions and users by channel and page (web analytics).', {
    data: { mode: 'historical' },
    detect: { files: ['ga4_report.py'], requirement_ids: ['external_api:analyticsdata.googleapis.com'], terms: ['ga4', 'google analytics', 'organic sessions', 'ga4 data api'] },
  }),
  C('analytics.engagement', 'Mức độ tương tác', 'analytics', 'Engagement rate, engaged time and bounce signals.', {
    data: { mode: 'historical' }, detect: { terms: ['engagement rate', 'engagement metrics', 'bounce rate'] },
  }),
  C('analytics.conversions', 'Chuyển đổi', 'analytics', 'Conversions and revenue attributed to organic search.', {
    data: { mode: 'historical' }, detect: { terms: ['conversion rate', 'conversion rates', 'organic revenue'] },
  }),
  C('analytics.landing_pages', 'Hiệu quả trang đích', 'analytics', 'Landing-page level traffic and engagement.', {
    data: { mode: 'historical' }, detect: { terms: ['landing page performance', 'landing pages'] },
  }),

  // --- Reporting -------------------------------------------------------------------------------
  C('report.export', 'Xuất báo cáo file', 'reporting', 'Export reports as PDF, XLSX or HTML files.', {
    detect: { files: ['google_report.py'], terms: ['pdf report', 'xlsx'] },
  }),
];

const CATEGORY_LABELS = {
  search_console: 'Search Console',
  technical: 'Website & kỹ thuật',
  content: 'Nội dung',
  market: 'Thị trường & đối thủ',
  analytics: 'Analytics',
  reporting: 'Báo cáo',
  proposed: 'Đề xuất (chưa xác minh)',
  general: 'Khác',
};

module.exports = { SEO_CAPABILITIES, CATEGORY_LABELS };
