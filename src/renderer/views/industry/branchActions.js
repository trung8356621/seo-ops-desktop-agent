import { CORE_GROUP_LABELS } from './KnowledgeExplorer';
import { copyTextViaAgent } from '../../../shared/clipboard-write.js';

const CORE_GROUPS = [
  'identity', 'industry_taxonomy', 'business', 'audiences', 'offerings', 'customer_needs',
  'demand_drivers', 'purchase_behavior', 'seasonality', 'market_context', 'trend_sensitivity',
  'content_universe', 'search_behavior', 'content_boundaries',
];

function fullJson(value) {
  return JSON.stringify(value ?? null, null, 2);
}

function valueToMarkdown(v, indent = 0) {
  const pad = '  '.repeat(indent);
  if (v == null || v === '') return `${pad}-`;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return `${pad}${String(v)}`;
  if (Array.isArray(v)) {
    if (v.length === 0) return `${pad}(trống)`;
    return v.map((item) => {
      if (item != null && typeof item === 'object') {
        return `${pad}- \n${valueToMarkdown(item, indent + 1)}`;
      }
      return `${pad}- ${String(item)}`;
    }).join('\n');
  }
  if (typeof v === 'object') {
    const entries = Object.entries(v);
    if (entries.length === 0) return `${pad}(trống)`;
    return entries.map(([k, val]) => {
      if (val != null && typeof val === 'object') {
        return `${pad}- **${k}**:\n${valueToMarkdown(val, indent + 1)}`;
      }
      return `${pad}- **${k}**: ${val == null || val === '' ? '—' : String(val)}`;
    }).join('\n');
  }
  return `${pad}${String(v)}`;
}

function coreToMarkdown(ctx, meta = {}) {
  const lines = [
    `# Industry Context · Core`,
    ``,
    `- Key: \`${meta.key || '—'}\``,
    `- Name: ${meta.name || '—'}`,
    `- Revision: #${meta.revisionId || '—'} (${meta.isActive ? 'active' : 'draft'})`,
    `- Schema: ${ctx?.schema_version || '—'}`,
    ``,
  ];
  for (const g of CORE_GROUPS) {
    lines.push(`## ${CORE_GROUP_LABELS[g] || g}`);
    lines.push(`\`(${g})\``);
    lines.push(valueToMarkdown(ctx?.[g]));
    lines.push('');
  }
  return lines.join('\n');
}

function discoveryBreakoutToMarkdown(type, ctx, meta = {}) {
  const title = type === 'discovery' ? 'Discovery' : 'Breakout';
  const items = Array.isArray(ctx?.items) ? ctx.items : [];
  const lines = [
    `# Industry Context · ${title}`,
    ``,
    `- Key: \`${meta.key || '—'}\``,
    `- Revision: #${meta.revisionId || '—'} (${meta.isActive ? 'active' : 'draft'})`,
    `- Source Core: #${meta.sourceCoreId || '—'}`,
    ``,
  ];
  items.forEach((item, i) => {
    lines.push(`## ${i + 1}. ${item.topic || item.id || 'Item'}`);
    lines.push(valueToMarkdown(item));
    lines.push('');
  });
  return lines.join('\n');
}

function matchToMarkdown(ctx, matchResearch, meta = {}) {
  const lines = [
    `# Industry Context · Match & Research`,
    ``,
    `- Key: \`${meta.key || '—'}\``,
    `- Revision: #${meta.revisionId || '—'} (${meta.isActive ? 'active' : 'draft'})`,
    `- Source Core: #${meta.sourceCoreId || '—'}`,
    ``,
  ];
  const groups = (matchResearch && matchResearch.groups) || {};
  const secondary = (matchResearch && matchResearch.secondary) || {};
  for (const [g, rows] of Object.entries({ ...groups, ...secondary })) {
    lines.push(`## ${g}`);
    (rows || []).forEach((row) => {
      lines.push(`- **${row.canonical || '—'}**`);
      if ((row.aliases || []).length) lines.push(`  - Alias: ${(row.aliases || []).join(', ')}`);
      if (row.match_mode) lines.push(`  - Match mode: ${row.match_mode}`);
      if ((row.do_not_confuse_with || []).length) lines.push(`  - Không nhầm với: ${(row.do_not_confuse_with || []).join(', ')}`);
    });
    lines.push('');
  }
  lines.push('## Raw context');
  lines.push('```json');
  lines.push(fullJson(ctx));
  lines.push('```');
  return lines.join('\n');
}

/**
 * Copy via Electron main-process clipboard (preload IPC).
 * Do not use navigator.clipboard — Desktop denies clipboard permission to the renderer.
 * Payload is not truncated; large Markdown/JSON is supported.
 */
async function copyText(text, onOk, onErr) {
  const write = typeof window !== 'undefined'
    && window.agent
    && window.agent.clipboard
    && typeof window.agent.clipboard.writeText === 'function'
    ? window.agent.clipboard.writeText
    : null;
  await copyTextViaAgent(write, text, onOk, onErr);
}

function exportJsonFile(filename, value) {
  const blob = new Blob([fullJson(value)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Markdown review export for Industry Skill Catalog (draft or active). */
function skillCatalogToMarkdown(catalog, meta = {}) {
  const nodes = Array.isArray(catalog?.nodes) ? catalog.nodes : [];
  const lines = [
    `# Skill Map ngành${meta.name ? ` — ${meta.name}` : ''}`,
    '',
    `- key: ${meta.key || catalog?.industry_context_key || '—'}`,
    `- revision: ${catalog?.catalog_revision ?? meta.revisionId ?? '—'}`,
    `- status: ${catalog?.status || '—'}`,
    `- synthesis_mode: ${catalog?.synthesis_mode || '—'}`,
    `- nodes: ${nodes.length}`,
    '',
  ];
  nodes.forEach((n, i) => {
    lines.push(`## ${i + 1}. ${n.name || n.id}`);
    if (n.description) lines.push(String(n.description));
    lines.push(`- id: ${n.id || '—'}`);
    lines.push(`- status: ${n.status || '—'}`);
    const topics = Array.isArray(n.topics) ? n.topics : [];
    topics.forEach((t) => {
      lines.push(`### ${t.name || t.id}`);
      if (t.description) lines.push(String(t.description));
      const ideas = Array.isArray(t.ideas) ? t.ideas : [];
      ideas.forEach((idea) => {
        lines.push(`- ${idea.name || idea.id}${idea.description ? `: ${idea.description}` : ''}`);
      });
    });
    lines.push('');
  });
  lines.push('```json');
  lines.push(fullJson(catalog));
  lines.push('```');
  return lines.join('\n');
}

function selectedRevision(branch) {
  const revs = (branch && branch.revisions) || [];
  const activeId = branch && branch.active_id;
  return revs.find((r) => r.id === activeId) || revs[0] || null;
}

export const selectedRevisionHelpers = {
  selectedRevision,
  fullJson,
  copyText,
  exportJsonFile,
  coreToMarkdown,
  discoveryBreakoutToMarkdown,
  matchToMarkdown,
  skillCatalogToMarkdown,
};
