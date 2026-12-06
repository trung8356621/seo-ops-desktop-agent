'use strict';

/**
 * Output Layer entry point. `renderRoute(route, labels)` presents the structured data a backend route carries
 * (typed payload first, then evidence sources) without any model call and without backend-written prose.
 */

const { renderTypedData, renderEvidence } = require('./render');
const { toMarkdown } = require('./markdown');
const { formatValue } = require('./format');

function renderRoute(route, labels = {}) {
  const context = (route && route.context) || {};
  const response = context.direct_response || null;
  const typed = response && response.data && typeof response.data === 'object' ? response.data : null;
  const parts = [];
  if (typed) parts.push(renderTypedData(typed, labels));
  if (!typed || !(typed.datasets || []).length) {
    const ev = renderEvidence(context.evidence, labels);
    if (ev.blocks.length) parts.push(ev);
  }
  const blocks = parts.flatMap((p) => p.blocks);
  for (const lim of Array.isArray(context.limitations) ? context.limitations : []) {
    const text = typeof lim === 'string' ? lim : formatValue(lim);
    if (text) blocks.push({ type: 'warning', text });
  }
  const refs = parts.flatMap((p) => p.refs);
  return { blocks, refs, markdown: toMarkdown(blocks), hasData: blocks.some((b) => b.type === 'table' || b.type === 'facts') };
}

module.exports = { renderRoute, renderTypedData, renderEvidence, toMarkdown };
