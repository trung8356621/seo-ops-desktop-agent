'use strict';

/** Short label for chart rim — full name stays in data/tooltip. */
function shortLabel(name, maxLen = 14) {
  const raw = String(name || '').trim().replace(/\s+/g, ' ');
  if (!raw) return '—';
  if (raw.length <= maxLen) return raw;
  const cut = raw.slice(0, Math.max(1, maxLen - 1)).trim();
  return `${cut}…`;
}

/** Stable HSL color from id/name — consistent across remounts, not industry-hardcoded. */
function nodeColor(idOrName, index = 0) {
  const s = String(idOrName || `node-${index}`);
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = ((h << 5) - h) + s.charCodeAt(i);
  const hue = Math.abs(h) % 360;
  return {
    fill: `hsl(${hue} 58% 46%)`,
    soft: `hsl(${hue} 58% 46% / 0.18)`,
    stroke: `hsl(${hue} 58% 38%)`,
  };
}

/** Aggregate catalog tree counts without mutating catalog JSON. */
function catalogTreeCounts(nodes) {
  const list = Array.isArray(nodes) ? nodes : [];
  let topics = 0;
  let ideas = 0;
  list.forEach((n) => {
    const ts = Array.isArray(n?.topics) ? n.topics : [];
    topics += ts.length;
    ts.forEach((t) => {
      ideas += Array.isArray(t?.ideas) ? t.ideas.length : 0;
    });
  });
  return { nodes: list.length, topics, ideas };
}

/** Build radar axes for Industry knowledge map (structure only — no fake coverage). */
function knowledgeAxesFromNodes(nodes) {
  return (Array.isArray(nodes) ? nodes : []).map((n, i) => {
    const fullName = n?.name || n?.id || `node-${i + 1}`;
    const id = n?.id || `node-${i + 1}`;
    const color = nodeColor(id, i);
    return {
      id,
      label: fullName,
      shortLabel: shortLabel(fullName),
      fullName,
      value: null,
      color: color.fill,
      colorSoft: color.soft,
      colorStroke: color.stroke,
      note: 'Cấu trúc kiến thức ngành — chưa phải Coverage website',
      node: n,
    };
  });
}

module.exports = {
  shortLabel,
  nodeColor,
  catalogTreeCounts,
  knowledgeAxesFromNodes,
};
