/**
 * Keyword explorer model (pure; no React, no IPC). Everything is a projection of ONE existing read,
 * foundation.review-structure: Skill Node → Catalog Topic → Canonical Tag → Keyword, each keyword with its Website
 * Topic. Nothing here creates a Topic, a Tag or a relation.
 *
 * Words used on the screens:
 *   Topic          Website Topic (seo_topics), what the old web calls "Chủ đề"
 *   Catalog Topic  topic of the industry Skill Catalog, inside a Skill Node; the unit of coverage
 *   Tag            Canonical Tag of a keyword
 */

export const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const byName = (a, b) => a.name.localeCompare(b.name, 'vi');
const bump = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by);

/** Where a keyword sits in the Skill Map; one place per keyword. */
export const PLACE = {
  mapped: 'Đã vào chủ đề catalog',
  unspecified: 'Có nhóm, chưa rõ chủ đề catalog',
  other: 'Không khớp nhóm kỹ năng',
  unclassified: 'Chưa phân loại được',
  doubt: 'Nghi vấn chưa xử lý',
};

/**
 * official once something is applied, else the survey preview, else nothing to read.
 * @returns {'official'|'preview'|null}
 */
export function structureMode(k, runRef) {
  if (k && k.applied > 0) return 'official';
  return runRef && k && k.surveyed > 0 ? 'preview' : null;
}

/**
 * One row per keyword, plus Topic / Tag / Skill Node tables. The backend lists at most 400 keywords per block, so a
 * large website can have fewer rows than keywords: `total` is the exact count, `listed` what the rows hold.
 */
export function keywordIndex(structure) {
  const s = structure && structure.available ? structure : null;
  const rows = new Map();
  const nodes = new Map();
  const catalogs = new Map();
  const tags = new Map();
  let cut = 0;
  const row = (it) => {
    let r = rows.get(it.ref);
    if (!r) {
      r = { ref: it.ref, phrase: it.phrase || it.ref, topicId: it.topic ? String(it.topic.id) : null, topicName: it.topic ? it.topic.name : null, nodes: new Set(), catalogs: new Set(), tags: new Set(), place: null, state: it.state || null };
      rows.set(it.ref, r);
    }
    return r;
  };
  const each = (block, fn) => {
    if (!block) return;
    if (block.truncated) cut += 1;
    for (const it of block.items || []) if (it && it.ref) fn(row(it));
  };
  const tagOf = (t) => {
    const id = String(t.tag_id);
    if (!tags.has(id)) tags.set(id, { id, name: t.label || id, catalogs: new Set(), keywords: 0, partial: false });
    const e = tags.get(id);
    e.keywords = Math.max(e.keywords, Number(t.keywords) || 0);
    if (t.truncated) e.partial = true;
    return e;
  };
  for (const n of (s && s.nodes) || []) {
    const nid = String(n.node_id);
    const topics = [];
    nodes.set(nid, { id: nid, name: n.name || nid, keywords: Number(n.keywords) || 0, coverage: n.coverage || null, catalogs: topics });
    for (const ct of n.catalog_topics || []) {
      const cid = String(ct.catalog_topic_id);
      const c = { id: cid, name: ct.name || cid, nodeId: nid, active: (ct.status || 'active') === 'active', keywords: Number(ct.keywords) || 0 };
      catalogs.set(cid, c);
      topics.push(c);
      const put = (r) => { r.nodes.add(nid); r.catalogs.add(cid); r.place = 'mapped'; };
      each(ct.direct, put);
      for (const t of ct.tags || []) {
        const e = tagOf(t);
        e.catalogs.add(cid);
        each(t, (r) => { put(r); r.tags.add(e.id); });
      }
    }
    each(n.catalog_topic_unspecified || n.without_tag, (r) => { r.nodes.add(nid); r.place = r.place || 'unspecified'; });
  }
  const b = (s && s.buckets) || {};
  for (const t of b.tags_without_catalog_topic || []) { const e = tagOf(t); each(t, (r) => r.tags.add(e.id)); }
  each(b.other, (r) => { r.place = r.place || 'other'; });
  each(b.unclassified, (r) => { r.place = r.place || 'unclassified'; });
  each(b.doubt_open, (r) => { r.place = r.place || 'doubt'; });

  const list = [...rows.values()].map((r) => ({ ...r, place: r.place || 'unclassified', key: fold(r.phrase), nodes: [...r.nodes], catalogs: [...r.catalogs], tags: [...r.tags] }));
  // Exact keyword counts of the Topics come from the backend; a row list may be cut.
  const topics = new Map();
  let noTopic = 0;
  for (const t of (s && s.website_topics) || []) {
    if (t.id == null) { noTopic = Number(t.keywords) || 0; continue; }
    topics.set(String(t.id), { id: String(t.id), name: t.name || String(t.id), keywords: Number(t.keywords) || 0, listed: 0, nodes: new Map(), catalogs: new Map(), tags: new Map() });
  }
  for (const r of list) {
    if (r.topicId == null) continue;
    if (!topics.has(r.topicId)) topics.set(r.topicId, { id: r.topicId, name: r.topicName || r.topicId, keywords: 0, listed: 0, nodes: new Map(), catalogs: new Map(), tags: new Map() });
    const t = topics.get(r.topicId);
    t.listed += 1;
    for (const x of r.nodes) bump(t.nodes, x);
    for (const x of r.catalogs) bump(t.catalogs, x);
    for (const x of r.tags) bump(t.tags, x);
  }
  for (const t of topics.values()) {
    t.keywords = Math.max(t.keywords, t.listed);
    const main = [...t.nodes.entries()].sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0]))[0];
    t.nodeId = main ? main[0] : null;
  }
  const tagTopics = new Map();
  for (const t of topics.values()) for (const id of t.tags.keys()) bump(tagTopics, id);
  for (const t of tags.values()) { t.topics = tagTopics.get(t.id) || 0; t.catalogs = [...t.catalogs]; }
  const dq = (s && s.data_quality) || {};
  const total = dq.keywords_considered != null ? Number(dq.keywords_considered) : list.length;
  return {
    available: !!s, reason: structure && !structure.available ? structure.reason || null : null, mode: structure ? structure.mode : null,
    rows: list, total, listed: list.length, complete: cut === 0 && list.length >= total, noTopic,
    topics: [...topics.values()].sort((a, c) => c.keywords - a.keywords || byName(a, c)),
    tags: [...tags.values()].sort((a, c) => c.keywords - a.keywords || byName(a, c)),
    nodes: [...nodes.values()],
    topicById: topics, tagById: tags, nodeById: nodes, catalogById: catalogs,
  };
}

/** Rows matching every given filter. topic 'none' = keywords without a Website Topic. */
export function filterKeywords(rows, { search = '', topic = '', node = '', catalog = '', tag = '', place = '' } = {}) {
  const q = fold(search).trim();
  return rows.filter((r) => (!q || r.key.includes(q))
    && (!topic || (topic === 'none' ? r.topicId == null : r.topicId === String(topic)))
    && (!node || r.nodes.includes(String(node)))
    && (!catalog || r.catalogs.includes(String(catalog)))
    && (!tag || r.tags.includes(String(tag)))
    && (!place || r.place === place));
}

/** Exact size of a filter that is a single Topic / Tag / Catalog Topic / Node, from the backend counters; else null. */
export function exactCount(index, filter) {
  const on = Object.entries(filter || {}).filter(([, v]) => v);
  if (!on.length) return index.total;
  if (on.length > 1) return null;
  const [k, v] = on[0];
  const src = { topic: index.topicById, tag: index.tagById, catalog: index.catalogById, node: index.nodeById }[k];
  if (k === 'topic' && v === 'none') return index.noTopic;
  const e = src && src.get(String(v));
  return e ? e.keywords : null;
}

/**
 * Relations between Topics: two Topics are linked when both hold keywords with the same Canonical Tag (basis 'tag')
 * or in the same Catalog Topic (basis 'catalog'). weight = Σ over the shared items of min(keywords in A, in B).
 * keep = strongest links kept per Topic (0 = all); a link stays when it is among the strongest of either end.
 */
export function topicGraph(index, { basis = 'tag', keep = 3, limit = 80 } = {}) {
  const field = basis === 'catalog' ? 'catalogs' : 'tags';
  const names = basis === 'catalog' ? index.catalogById : index.tagById;
  const shown = index.topics.slice(0, limit > 0 ? limit : undefined);
  const all = [];
  for (let i = 0; i < shown.length; i += 1) {
    for (let j = i + 1; j < shown.length; j += 1) {
      const a = shown[i]; const b = shown[j];
      const shared = [];
      for (const [id, n] of a[field]) { const m = b[field].get(id); if (m) shared.push({ id, name: (names.get(id) || {}).name || id, a: n, b: m, weight: Math.min(n, m) }); }
      if (shared.length) all.push({ id: `${a.id}|${b.id}`, a: a.id, b: b.id, weight: shared.reduce((x, y) => x + y.weight, 0), shared: shared.sort((x, y) => y.weight - x.weight) });
    }
  }
  all.sort((x, y) => y.weight - x.weight || x.id.localeCompare(y.id));
  const degree = new Map();
  for (const e of all) { bump(degree, e.a); bump(degree, e.b); }
  let edges = all;
  if (keep > 0) {
    const used = new Map();
    edges = all.filter((e) => {
      const ok = (used.get(e.a) || 0) < keep || (used.get(e.b) || 0) < keep;
      if (ok) { bump(used, e.a); bump(used, e.b); }
      return ok;
    });
  }
  return { nodes: shown.map((t) => ({ id: t.id, name: t.name, keywords: t.keywords, nodeId: t.nodeId, links: degree.get(t.id) || 0 })), edges, totalEdges: all.length, hidden: index.topics.length - shown.length, basis };
}

export const topicRadius = (keywords, max) => 5 + 21 * Math.sqrt(Math.max(0, keywords) / Math.max(1, max));

/** Deterministic force layout (same data, same picture), fitted to w × h. Topics without a link go in rows below. */
export function layoutGraph(graph, { w = 1000, h = 620 } = {}) {
  const max = Math.max(1, ...graph.nodes.map((n) => n.keywords));
  const linked = new Set(graph.edges.flatMap((e) => [e.a, e.b]));
  const main = graph.nodes.filter((n) => linked.has(n.id));
  const alone = graph.nodes.filter((n) => !linked.has(n.id));
  const pos = new Map();
  const p = main.map((n, i) => { const a = i * Math.PI * (3 - Math.sqrt(5)); const r = 34 * Math.sqrt(i + 0.5); return { id: n.id, x: Math.cos(a) * r * 1.5, y: Math.sin(a) * r, r: topicRadius(n.keywords, max) }; });
  const at = new Map(p.map((x) => [x.id, x]));
  const wmax = Math.max(1, ...graph.edges.map((e) => e.weight));
  const STEPS = 260;
  for (let s = 0; s < STEPS; s += 1) {
    const heat = 1 - s / STEPS;
    const f = p.map(() => [0, 0]);
    for (let i = 0; i < p.length; i += 1) {
      for (let j = i + 1; j < p.length; j += 1) {
        const dx = p[i].x - p[j].x || 0.01; const dy = p[i].y - p[j].y || 0.01;
        const d2 = dx * dx + dy * dy; const d = Math.sqrt(d2);
        const gap = p[i].r + p[j].r + 26;
        const push = 5200 / (d2 + 60) + (d < gap ? (gap - d) * 0.5 : 0);
        f[i][0] += (dx / d) * push; f[i][1] += (dy / d) * push; f[j][0] -= (dx / d) * push; f[j][1] -= (dy / d) * push;
      }
    }
    const ix = new Map(p.map((x, i) => [x.id, i]));
    for (const e of graph.edges) {
      const i = ix.get(e.a); const j = ix.get(e.b); const a = at.get(e.a); const b = at.get(e.b);
      const dx = b.x - a.x; const dy = b.y - a.y; const d = Math.hypot(dx, dy) || 0.01;
      const pull = (d - 90) * (0.012 + 0.05 * Math.sqrt(e.weight / wmax));
      f[i][0] += (dx / d) * pull; f[i][1] += (dy / d) * pull; f[j][0] -= (dx / d) * pull; f[j][1] -= (dy / d) * pull;
    }
    p.forEach((q, i) => { q.x += Math.max(-30, Math.min(30, f[i][0] - q.x * 0.012)) * (0.15 + 0.85 * heat); q.y += Math.max(-30, Math.min(30, f[i][1] - q.y * 0.03)) * (0.15 + 0.85 * heat); });
  }
  const perRow = Math.max(1, Math.floor((w - 60) / 150));
  const band = alone.length ? Math.ceil(alone.length / perRow) * 44 + 24 : 0;
  if (p.length) {
    const x0 = Math.min(...p.map((q) => q.x - q.r)); const x1 = Math.max(...p.map((q) => q.x + q.r));
    const y0 = Math.min(...p.map((q) => q.y - q.r)); const y1 = Math.max(...p.map((q) => q.y + q.r));
    const mx = 70; const my = 34;
    const kx = (w - 2 * mx) / Math.max(1, x1 - x0); const ky = (h - band - 2 * my) / Math.max(1, y1 - y0);
    for (const q of p) pos.set(q.id, { x: mx + (q.x - x0) * kx, y: my + (q.y - y0) * ky, r: q.r });
  }
  alone.forEach((n, i) => pos.set(n.id, { x: 90 + (i % perRow) * 150, y: h - band + 30 + Math.floor(i / perRow) * 44, r: topicRadius(n.keywords, max), alone: true }));
  return { pos, w, h };
}

/** Names that fit without covering a dot or another name; larger Topics first. always = shown even when crowded. */
export function placeLabels(nodes, pos, { zoom = 1, always = new Set(), maxChars = 24 } = {}) {
  const size = 12 / zoom;
  const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const dots = nodes.map((n) => { const q = pos.get(n.id); return { id: n.id, box: [q.x - q.r, q.y - q.r, q.x + q.r, q.y + q.r] }; });
  const taken = [];
  const out = new Map();
  const order = nodes.slice().sort((a, b) => always.has(b.id) - always.has(a.id) || b.keywords - a.keywords);
  for (const n of order) {
    const q = pos.get(n.id);
    const text = n.name.length > maxChars ? `${n.name.slice(0, maxChars - 1).trim()}…` : n.name;
    const half = (text.length * size * 0.54) / 2;
    const y = q.y + q.r + size * 1.05;
    const box = [q.x - half, y - size * 0.85, q.x + half, y + size * 0.25];
    if (!always.has(n.id) && (taken.some((t) => hit(box, t)) || dots.some((d) => d.id !== n.id && hit(box, d.box)))) continue;
    taken.push(box);
    out.set(n.id, { text, x: q.x, y, size });
  }
  return out;
}

/** Squarified treemap: items [{ id, value }] → rectangles filling (x, y, w, h). */
export function squarify(items, x, y, w, h) {
  const list = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const sum = list.reduce((a, i) => a + i.value, 0);
  const out = [];
  if (!sum || w <= 0 || h <= 0) return out;
  const scale = (w * h) / sum;
  let rest = list.map((i) => ({ ...i, area: i.value * scale }));
  let box = { x, y, w, h };
  const worst = (row, side) => { const s = row.reduce((a, r) => a + r.area, 0); return Math.max(...row.map((r) => Math.max((side * side * r.area) / (s * s), (s * s) / (side * side * r.area)))); };
  while (rest.length) {
    const side = Math.min(box.w, box.h);
    let n = 1;
    while (n < rest.length && worst(rest.slice(0, n + 1), side) <= worst(rest.slice(0, n), side)) n += 1;
    const row = rest.slice(0, n); rest = rest.slice(n);
    const s = row.reduce((a, r) => a + r.area, 0);
    const wide = box.w >= box.h;
    const depth = side > 0 ? s / side : 0;
    let at = wide ? box.y : box.x;
    for (const r of row) {
      const len = depth > 0 ? r.area / depth : 0;
      out.push({ id: r.id, value: r.value, ...(wide ? { x: box.x, y: at, w: depth, h: len } : { x: at, y: box.y, w: len, h: depth }) });
      at += len;
    }
    box = wide ? { x: box.x + depth, y: box.y, w: box.w - depth, h: box.h } : { x: box.x, y: box.y + depth, w: box.w, h: box.h - depth };
  }
  return out;
}

/** Topics grouped by the Skill Node that holds most of their keywords, sized by keywords. */
export function topicTreemap(index, { w = 1000, h = 560, head = 20 } = {}) {
  const groups = new Map();
  for (const t of index.topics) {
    if (!(t.keywords > 0)) continue;
    const id = t.nodeId || 'none';
    if (!groups.has(id)) groups.set(id, { id, name: t.nodeId ? index.nodeById.get(t.nodeId).name : 'Chưa có nhóm kỹ năng', topics: [], value: 0 });
    const g = groups.get(id);
    g.topics.push(t); g.value += t.keywords;
  }
  return squarify([...groups.values()], 0, 0, w, h).map((r) => {
    const g = groups.get(r.id);
    return { ...r, name: g.name, cells: squarify(g.topics.map((t) => ({ id: t.id, value: t.keywords })), r.x + 2, r.y + head, r.w - 4, r.h - head - 2) };
  });
}

/**
 * The five steps of the keyword work: done | on | todo | unknown, each with what is really known.
 * Only the first open step is "on". Keywords the survey kept unchanged need no Apply, so "applied" is never compared
 * with the whole inventory here.
 */
export function keywordSteps({ k, q = null, ownerPending = null, byState = {}, queueFailed = false }) {
  const n = (v) => Number(v || 0).toLocaleString('vi-VN');
  const surveyed = k.surveyed || 0;
  const surveyDone = k.total > 0 && surveyed >= k.total;
  const agent = q ? q.agentPending || 0 : null;
  const waiting = ownerPending;
  const auto = q ? (q.autoApproved || 0) + (q.caseStudyAuto || 0) + (q.inherited || 0) : null;
  const same = Number(byState.evaluated) || 0;
  const steps = [
    { id: 'survey', label: 'Khảo sát', done: surveyDone, text: k.total == null ? 'Chưa khảo sát' : k.total === 0 ? 'Chưa có từ khóa' : surveyed === 0 ? `Chưa khảo sát · ${n(k.total)} từ khóa` : `${n(surveyed)}/${n(k.total)} từ khóa` },
    { id: 'classify', label: 'Phân loại', done: surveyDone && agent === 0, unknown: surveyDone && agent == null, text: surveyed === 0 ? 'Chờ khảo sát' : agent == null ? (queueFailed ? 'Không tải được' : 'Đang tải…') : agent > 0 ? `Agent còn ${n(agent)} từ khóa` : surveyDone ? 'Agent đã xong' : 'Theo tiến độ khảo sát' },
    { id: 'review', label: 'Duyệt ngoại lệ', done: surveyDone && waiting === 0, unknown: surveyed > 0 && waiting == null, text: surveyed === 0 ? 'Chờ phân loại' : waiting == null ? (queueFailed ? 'Không tải được' : 'Đang tải…') : waiting > 0 ? `${n(waiting)} mục cần bạn` : auto ? `0 cần bạn · ${n(auto)} tự duyệt` : '0 cần bạn' },
    { id: 'apply', label: 'Áp dụng', done: k.applied > 0 && !k.approved, text: k.approved > 0 ? `${n(k.approved)} mục chờ áp dụng` : k.applied > 0 ? `${n(k.applied)} thay đổi${same ? ` · ${n(same)} giữ nguyên` : ''}` : 'Chưa áp dụng' },
    { id: 'verify', label: 'Xác minh', done: k.verified, text: k.verified ? `Đạt · ${String(k.verifiedAt).slice(8, 10)}/${String(k.verifiedAt).slice(5, 7)}/${String(k.verifiedAt).slice(0, 4)}` : 'Chưa xác minh' },
  ];
  let open = false;
  return steps.map((s) => {
    const state = s.unknown ? 'unknown' : s.done && !open ? 'done' : open ? 'todo' : 'on';
    if (state !== 'done') open = true;
    return { id: s.id, label: s.label, text: s.text, state };
  });
}
