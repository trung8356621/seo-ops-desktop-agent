'use strict';

/** Serializes Output Layer blocks to Markdown (history, export, native provider context). */

const { cell } = require('./format');

function tableMarkdown(b) {
  if (!b.columns || b.columns.length === 0) return '';
  const head = `| ${b.columns.map((c) => cell(c.label)).join(' | ')} |`;
  const sep = `| ${b.columns.map(() => '---').join(' | ')} |`;
  const rows = (b.rows || []).map((r) => `| ${r.map((v) => cell(v)).join(' | ')} |`);
  return [b.title ? `**${b.title}**` : '', head, sep, ...rows].filter(Boolean).join('\n');
}

function blockMarkdown(b) {
  switch (b && b.type) {
    case 'heading': return `**${b.text}**`;
    case 'text': return String(b.text || '');
    case 'warning': return `⚠ ${b.text}`;
    case 'facts': return (b.items || []).map((f) => `- ${f.label}: ${f.value}`).join('\n');
    case 'table': return tableMarkdown(b);
    case 'references': return (b.items || []).map((r) => `- ${r.label ? `${r.label} ` : ''}(${r.ref})`).join('\n');
    default: return '';
  }
}

function toMarkdown(blocks) {
  return (Array.isArray(blocks) ? blocks : []).map(blockMarkdown).filter((s) => s.trim() !== '').join('\n\n');
}

module.exports = { toMarkdown, blockMarkdown };
