'use strict';

/**
 * Legacy (schema 1.0) host capability registry used by the Core porter for the `capability_ids` of
 * instructions. Same declarations as the 2026-12-17 real-provider pilot, derived from the shapes of
 * addons AgentCapabilityCatalog / SeoAccessCapabilityCatalog / SeoAccessGscComposer and the Desktop
 * write contracts (execution not enabled → `unavailable`). The functional vocabulary used for
 * matching is in seo-taxonomy.js; this list only keeps ported instructions linked to real reads.
 */
module.exports = [
  {
    id: 'site.knowledge',
    description: 'Site identity, business context and current site-level facts for one managed website (domain, languages, article/keyword/topic counts).',
    permissions: ['read'],
    limitations: ['One managed website per call; no cross-site comparison.'],
  },
  {
    id: 'articles.inventory',
    description: 'Collection-level inventory of the site\'s managed articles with SEO signals: title, slug, status, language, focus keyword, SEO score, internal and external link counts, updated time. Paged.',
    permissions: ['read'],
    limitations: ['Stored CMS data only; does not fetch or render live pages.', 'No HTML, headings, schema markup, Core Web Vitals or HTTP headers.', 'Not a single-article detail lookup.'],
  },
  {
    id: 'seo_audit.worst_articles',
    description: 'List a group of poor-SEO article candidates (low stored SEO score, audit reasons) for optimization planning.',
    permissions: ['read'],
    limitations: ['Based on stored audit scores, not a live crawl.'],
  },
  {
    id: 'links.internal',
    description: 'Internal link inventory and relationships between managed articles (source, target, anchor text, link type).',
    permissions: ['read'],
    limitations: ['Links between managed articles only; no full-site crawl graph.'],
  },
  {
    id: 'links.external',
    description: 'External and managed cross-site link inventory of the site\'s articles (destination, anchor text, last known HTTP status).',
    permissions: ['read'],
    limitations: ['Outbound links from managed articles only; no backlink index.'],
  },
  {
    id: 'keywords.inventory',
    description: 'Managed keywords in the site-scoped keyword inventory (phrase, language, assigned topic).',
    permissions: ['read'],
    limitations: ['No search volume, keyword difficulty or CPC data.'],
  },
  {
    id: 'keywords.landscape',
    description: 'Keyword landscape and topic coverage (strong / medium / weak) for planning and prioritization.',
    permissions: ['read'],
  },
  {
    id: 'keywords.relationship',
    description: 'Topic (cluster) and keyword relationships used for semantic planning: which keywords belong to which topic, unassigned keywords.',
    permissions: ['read'],
    limitations: ['Uses stored clusters; no SERP overlap data.'],
  },
  {
    id: 'industry.core',
    description: 'Industry and business context of the site for deep planning (audience, offerings, positioning).',
    permissions: ['read'],
  },
  {
    id: 'content_projects.read',
    description: 'Content planning state: content projects, planned items and draft workflow information.',
    permissions: ['read'],
  },
  {
    id: 'gsc.performance',
    description: 'Google Search Console Search Performance already synchronized for the site, by month (YYYY-MM): clicks, impressions, totals and comparison, top queries, top pages, opportunity counts (rising, falling, high-impression low-CTR, near page one, content decay, new content) and possible cannibalization items.',
    permissions: ['read'],
    limitations: [
      'Monthly periods only; no daily data or custom date ranges.',
      'Synchronized data only; cannot force a new sync.',
      'No URL Inspection, Indexing API, sitemaps API, Core Web Vitals, PageSpeed or GA4.',
      'Returns available=false when no property is configured or no data is synchronized.',
    ],
  },
  {
    id: 'article.update_meta',
    description: 'Plan a change to an article\'s title, meta description or focus keyword (plan step; requires approval).',
    permissions: ['write'],
    availability: 'unavailable',
    limitations: ['Plan contracts are drafted and approved but execution is not enabled in this milestone.'],
  },
  {
    id: 'topic.create',
    description: 'Plan creation of a new topic (cluster) with keyword references (plan step; requires approval).',
    permissions: ['write'],
    availability: 'unavailable',
    limitations: ['Execution not enabled in this milestone.'],
  },
  {
    id: 'internal_link.add',
    description: 'Plan adding an internal link between two managed articles (plan step; requires approval).',
    permissions: ['write'],
    availability: 'unavailable',
    limitations: ['Execution not enabled in this milestone.'],
  },
];
