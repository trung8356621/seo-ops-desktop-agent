'use strict';

/**
 * SEO-OPS product descriptor for the shared Native Agent Core (src/main/core).
 * Only names and public tool names live here; skills, handlers and authorization stay on the SEO-OPS backend.
 */
const SEO_OPS_PRODUCT = Object.freeze({
  id: 'seo-ops',
  label: 'SEO-OPS',
  skillDoc: 'seo-analysis/SKILL.md',
  refetchTools: ['seo_intent_route', 'seo_context_prepare', 'seo_data_read'],
  dataToolPattern: /seo[._](intent_route|context_prepare|data_read|dataset_export|dataset_read)/i,
});

module.exports = { SEO_OPS_PRODUCT };
