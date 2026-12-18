'use strict';

/**
 * Recommended community skill sources shown in Desktop. This is an SEO-OPS product choice and stays
 * out of Native Agent Core. Nothing here is imported automatically and no provider quota is used
 * until the user selects skills and confirms porting.
 */
const RECOMMENDED_SOURCES = [
  {
    id: 'claude-seo',
    title: 'Claude SEO (cộng đồng)',
    repository: 'AgriciDaniel/claude-seo',
    url: 'https://github.com/AgriciDaniel/claude-seo',
    license: 'MIT',
    author: 'AgriciDaniel',
    description: 'Bộ kỹ năng SEO cộng đồng: audit kỹ thuật, nội dung, Google APIs, cluster, kế hoạch SEO và nhiều kỹ năng khác.',
    suggested_skills: ['seo-plan', 'seo-technical', 'seo-content', 'seo-google', 'seo-cluster'],
  },
];

module.exports = { RECOMMENDED_SOURCES };
