'use strict';

/**
 * KF Architecture Revision P4 — group-aware batching of the Keyword Audit snapshot (QĐ-5).
 *
 * Semantic Grouping of the whole inventory happens on the backend (Semantic Engine, no Provider) before any batch is
 * cut. This module only orders and cuts: every Keyword keeps its own ref, every member is still evaluated
 * individually, and a group is never represented by one keyword. Pure functions, no I/O.
 *
 * groups: [{ ref, intent, members: ['keyword:1', …], representative: 'keyword:1' }]
 */

/** ref → { ref, intent, size, representative, position } for members of multi-keyword groups. */
function groupIndex(groups) {
  const index = new Map();
  for (const g of Array.isArray(groups) ? groups : []) {
    const members = Array.isArray(g && g.members) ? g.members.map(String) : [];
    if (members.length < 2) continue;
    members.forEach((ref, position) => {
      if (index.has(ref)) return; // a keyword belongs to one group; the first assignment wins (backend guarantees it)
      index.set(ref, { ref: String(g.ref), intent: g.intent || null, size: members.length, representative: String(g.representative || members[0]), position });
    });
  }
  return index;
}

/**
 * Stable group-aware order: the snapshot order (keyword id) decides where a group starts (its first member);
 * the rest of the group follows contiguously. Singletons keep their place. Nothing is dropped or duplicated.
 */
function groupAwareOrder(rows, groups) {
  const index = groupIndex(groups);
  const members = new Map();
  for (const row of rows) {
    const g = index.get(String(row.ref));
    if (!g) continue;
    if (!members.has(g.ref)) members.set(g.ref, []);
    members.get(g.ref).push(row);
  }
  const out = [];
  const placed = new Set();
  for (const row of rows) {
    const ref = String(row.ref);
    if (placed.has(ref)) continue;
    const g = index.get(ref);
    if (!g) { out.push(row); placed.add(ref); continue; }
    for (const m of members.get(g.ref)) {
      const mref = String(m.ref);
      if (!placed.has(mref)) { out.push(m); placed.add(mref); }
    }
  }
  return out;
}

/**
 * Next batch: whole groups while they fit in `size`. A group larger than `size` (or one that would start an empty
 * batch) is split in snapshot order and the split is reported, never hidden.
 *
 * @returns {{ items: object[], split_groups: string[] }}
 */
function nextGroupAwareBatch(rows, { groups = [], evaluatedRefs = new Set(), size = 50 } = {}) {
  const index = groupIndex(groups);
  const pending = groupAwareOrder(rows, groups).filter((row) => row && row.ref && !evaluatedRefs.has(String(row.ref)));
  const items = [];
  const split = new Set();
  let i = 0;
  while (i < pending.length && items.length < size) {
    const g = index.get(String(pending[i].ref));
    if (!g) { items.push(pending[i]); i += 1; continue; }
    let j = i;
    while (j < pending.length && (index.get(String(pending[j].ref)) || {}).ref === g.ref) j += 1;
    const unit = pending.slice(i, j);
    if (items.length + unit.length <= size) { items.push(...unit); i = j; continue; }
    if (items.length > 0) break; // keep the group whole in the next batch
    items.push(...unit.slice(0, size)); // group larger than a batch: split, reported
    split.add(g.ref);
    i += size;
  }
  return { items, split_groups: [...split] };
}

/** Context fields for one Keyword of a group (membership only — the Agent still decides each Keyword). */
function groupContextFor(ref, groups) {
  const g = groupIndex(groups).get(String(ref));
  return g ? { ref: g.ref, size: g.size, intent: g.intent, representative: g.representative } : null;
}

/** Decision units of a batch (groups count once) — a measured number, not a token or latency claim. */
function decisionUnits(items, groups) {
  const index = groupIndex(groups);
  const seen = new Set();
  let units = 0;
  for (const row of items) {
    const g = index.get(String(row.ref));
    if (!g) { units += 1; continue; }
    if (!seen.has(g.ref)) { seen.add(g.ref); units += 1; }
  }
  return units;
}

module.exports = { groupIndex, groupAwareOrder, nextGroupAwareBatch, groupContextFor, decisionUnits };
