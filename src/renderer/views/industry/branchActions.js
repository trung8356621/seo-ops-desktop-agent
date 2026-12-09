import { CORE_GROUP_LABELS } from './KnowledgeExplorer';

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

async function copyText(text, onOk, onErr) {
  try {
    await navigator.clipboard.writeText(String(text ?? ''));
    if (onOk) onOk();
  } catch (e) {
    if (onErr) onErr(e.message || String(e));
  }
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
};
