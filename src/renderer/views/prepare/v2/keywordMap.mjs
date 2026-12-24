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

/** Skill Node → Catalog Topic with keywords: the depth behind the coverage ratio. value null = nothing is known. */
export function catalogGrid(index, known) {
  return index.nodes.map((n) => ({ id: n.id, name: n.name, keywords: known ? n.keywords : null, cells: n.catalogs.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name, value: known ? c.keywords : null })) }));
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

/** Topics that share Canonical Tags with this one, strongest first: Σ over shared Tags of min(keywords here, there). */
export function relatedTopics(index, topicId, limit = 8) {
  const me = index.topicById.get(String(topicId));
  if (!me) return [];
  const out = [];
  for (const t of index.topics) {
    if (t.id === me.id) continue;
    const shared = [];
    let weight = 0;
    for (const [id, n] of me.tags) { const m = t.tags.get(id); if (m) { weight += Math.min(n, m); shared.push((index.tagById.get(id) || {}).name || id); } }
    if (shared.length) out.push({ id: t.id, name: t.name, weight, shared });
  }
  return out.sort((x, y) => y.weight - x.weight || byName(x, y)).slice(0, limit);
}

// ───────────────────────────── Topical Map (the web's Structure / Network / Treemap) ─────────────────────────────

/** Share as the web writes it: ≥ 10 whole, ≥ 1 one decimal, below that never rounded to a false 0%. */
export function sharePct(v) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Math.max(0, Math.min(100, Number(v)));
  const r = n >= 10 ? Math.round(n) : n >= 0.1 || n === 0 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100;
  return `${r.toLocaleString('vi-VN')}%`;
}

export const UNTAGGED = 'untagged';

/**
 * Topics of the map. With `topical_map` (backend read of the web's own map): share, DNA, user Topic Tags. Without it
 * (older backend) basis is 'keywords': sized by keywords, grouped by the Skill Node holding most of them, and the
 * screen says so. A share is never derived here.
 */
export function topicalMap(structure, index) {
  const m = structure && structure.topical_map;
  if (m && Array.isArray(m.topics)) {
    const topics = m.topics.map((t) => {
      const id = String(t.id);
      const own = index.topicById.get(id);
      const tags = (t.tags || []).map((x) => ({ id: String(x.id), name: x.name }));
      return { id, name: t.name || id, value: Number(t.mcp) || 0, label: sharePct(t.mcp), groups: tags, articles: t.article_count == null ? null : Number(t.article_count), coverage: t.coverage || null, dna: Array.isArray(t.dna) ? t.dna.filter(Boolean) : null, keywords: own ? own.keywords : index.available ? 0 : null };
    });
    const groups = (m.tag_facets || []).map((g) => ({ id: String(g.id), name: g.name, count: Number(g.topic_count) || 0 }));
    const none = topics.filter((t) => !t.groups.length).length;
    if (none) groups.push({ id: UNTAGGED, name: 'Chưa gắn tag', count: none });
    return { basis: 'share', groupLabel: 'Tag', topics, groups, total: m.topic_count == null ? topics.length : Number(m.topic_count) };
  }
  const topics = index.topics.map((t) => ({ id: t.id, name: t.name, value: t.keywords, label: t.keywords.toLocaleString('vi-VN'), groups: t.nodeId ? [{ id: t.nodeId, name: index.nodeById.get(t.nodeId).name }] : [], articles: null, coverage: null, dna: null, keywords: t.keywords }));
  return { basis: 'keywords', topics, ...nodeGroups(topics, index), total: topics.length };
}

/** Tags group the map once at least half of the Topics have one; else one "Chưa gắn tag" group would hold them all. */
export const defaultGrouping = (map) => (map.basis === 'share' && map.topics.filter((t) => t.groups.length).length * 2 >= map.topics.length ? 'tag' : 'node');

/** The same Topics and shares, grouped by the Skill Node that holds most of a Topic's keywords. */
export function groupByNode(map, index) {
  const topics = map.topics.map((t) => {
    const own = index.topicById.get(t.id);
    return { ...t, groups: own && own.nodeId ? [{ id: own.nodeId, name: index.nodeById.get(own.nodeId).name }] : [] };
  });
  return { ...map, topics, ...nodeGroups(topics, index) };
}

function nodeGroups(topics, index) {
  const count = new Map();
  for (const t of topics) bump(count, t.groups.length ? t.groups[0].id : UNTAGGED);
  const groups = index.nodes.filter((n) => count.has(n.id)).map((n) => ({ id: n.id, name: n.name, count: count.get(n.id) }));
  if (count.has(UNTAGGED)) groups.push({ id: UNTAGGED, name: 'Chưa có nhóm kỹ năng', count: count.get(UNTAGGED) });
  return { groupLabel: 'Nhóm kỹ năng', groups };
}

/** Tags are OR (web rule), "Chưa gắn tag" is one of them; range [min, max) on the value; none chosen = all. */
export function filterTopics(topics, { groups = [], min = 0, max = null } = {}) {
  const on = new Set(groups);
  return topics.filter((t) => t.value >= min && (max == null || t.value < max)
    && (!on.size || (t.groups.length ? t.groups.some((g) => on.has(g.id)) : on.has(UNTAGGED))));
}

const cut = (text, chars) => (text.length > chars ? `${text.slice(0, Math.max(1, chars - 1)).trim()}…` : text);
const CH = 0.56; // average glyph width / font size

/**
 * Structure: Website → Tag → Topic, Topics on top with vertical names, as on the web. A Topic with several Tags sits
 * under one (the first chosen in the filter, else its first), so no Topic is drawn twice. Every Topic keeps a column
 * wide enough for its name and every Tag enough room for its own: names never overlap, whatever the number of Topics.
 */
export function structureLayout(topics, groups, { site = '', chosen = [], width = 1100 } = {}) {
  const col = 19; const gap = 22; const font = 12; const chars = 34;
  const order = new Map(groups.map((g, i) => [g.id, i]));
  const byGroup = new Map();
  for (const t of topics) {
    const g = (chosen.length && t.groups.find((x) => chosen.includes(x.id))) || t.groups[0] || { id: UNTAGGED };
    if (!byGroup.has(g.id)) byGroup.set(g.id, []);
    byGroup.get(g.id).push(t);
  }
  const names = new Map(groups.map((g) => [g.id, g.name]));
  const list = [...byGroup.entries()].sort((a, b) => (order.get(a[0]) ?? 1e6) - (order.get(b[0]) ?? 1e6));
  const texts = topics.map((t) => `${cut(t.name, chars)} · ${t.label}`);
  const labelH = Math.max(60, Math.max(0, ...texts.map((x) => x.length)) * font * CH + 14);
  const boxes = list.map(([id, ts]) => {
    const name = names.get(id) || id;
    const lines = wrap(`${name} · ${ts.length}`, Math.max(12, Math.floor((ts.length * col) / (font * CH))));
    const text = Math.max(...lines.map((l) => l.length)) * font * CH + 8;
    return { id, name, lines, topics: ts.slice().sort((a, b) => b.value - a.value || byName(a, b)), w: Math.max(ts.length * col, text) };
  });
  const need = boxes.reduce((a, b) => a + b.w, 0) + gap * Math.max(0, boxes.length - 1) + 32;
  const spread = need < width && boxes.length ? (width - need) / boxes.length : 0; // use the whole frame
  const w = Math.max(width, need);
  const yTopic = labelH + 8; const yGroup = yTopic + 120; const yRoot = yGroup + 150;
  const root = { x: w / 2, y: yRoot, name: site };
  let x = 16 + spread / 2;
  const nodes = []; const heads = [];
  for (const b of boxes) {
    const cx = x + b.w / 2;
    heads.push({ id: b.id, name: b.name, lines: b.lines, count: b.topics.length, x: cx, y: yGroup });
    const step = Math.min(col * 1.6, b.topics.length > 1 ? Math.max(col, (b.w + spread * 0.6) / b.topics.length) : col);
    b.topics.forEach((t, i) => nodes.push({ id: t.id, topic: t, group: b.id, x: cx + (i - (b.topics.length - 1) / 2) * step, y: yTopic, text: `${cut(t.name, chars)} · ${t.label}` }));
    x += b.w + gap + spread;
  }
  return { w, h: yRoot + 44, font, root, groups: heads, topics: nodes };
}

function wrap(text, chars) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const at = lines.length - 1;
    if (lines[at] && lines[at].length + 1 + word.length > chars) lines.push(word);
    else lines[at] = lines[at] ? `${lines[at]} ${word}` : word;
  }
  return lines;
}

/** Points around the centre with names running outwards; the ring grows with the number of names, so none overlap. */
function ring(items, { font = 12, min = 170, dot }) {
  const n = items.length;
  const r = Math.max(min, (n * font * 1.45) / (2 * Math.PI));
  return { r, nodes: items.map((it, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, n);
    const flip = Math.cos(a) < -1e-9;
    const size = dot(it);
    return { ...it, x: Math.cos(a) * r, y: Math.sin(a) * r, r: size, angle: (a * 180) / Math.PI + (flip ? 180 : 0), anchor: flip ? 'end' : 'start', dx: (size + 6) * (flip ? -1 : 1) };
  }) };
}

export const shareRadius = (v, max) => 3 + 11 * Math.sqrt(Math.max(0, v) / Math.max(1e-9, max));

/** Network, whole website: Website → Topic, size = value. DNA appears for one chosen Topic (focusLayout). */
export function networkLayout(topics, { site = '' } = {}) {
  const max = Math.max(0, ...topics.map((t) => t.value));
  const sorted = topics.slice().sort((a, b) => b.value - a.value || byName(a, b));
  const { r, nodes } = ring(sorted.map((t) => ({ id: t.id, topic: t, text: `${cut(t.name, 34)} · ${t.label}` })), { dot: (it) => shareRadius(it.topic.value, max) });
  const reach = r + Math.max(10, ...nodes.map((n) => n.text.length)) * 12 * CH + 40;
  return { x: -reach, y: -reach, w: reach * 2, h: reach * 2, font: 12, center: { name: site, r: 14 }, nodes };
}

/** Network of one Topic: Topic → its DNA phrases. */
export function focusLayout(topic) {
  const { r, nodes } = ring((topic.dna || []).map((p, i) => ({ id: `dna:${i}`, text: cut(p, 40) })), { font: 13, min: 130, dot: () => 4 });
  const reach = r + 200;
  return { x: -reach * 1.25, y: -reach, w: reach * 2.5, h: reach * 2, font: 13, center: { name: topic.name, r: 22 }, nodes };
}

/** Treemap: area = value. A Topic at 0 keeps a sliver so it can still be found; its label always tells the real value. */
export function treemapLayout(topics, { w = 1100, h = 560 } = {}) {
  const sum = topics.reduce((a, t) => a + t.value, 0);
  const floor = (sum || topics.length) * 0.0006;
  const by = new Map(topics.map((t) => [t.id, t]));
  const max = Math.max(0, ...topics.map((t) => t.value));
  return { w, h, cells: squarify(topics.map((t) => ({ id: t.id, value: Math.max(floor, t.value) })), 0, 0, w, h).map((c) => {
    const t = by.get(c.id);
    const size = Math.max(11, Math.min(20, Math.sqrt(c.w * c.h) / 9));
    const room = Math.floor((c.w - 12) / (size * CH));
    const lines = c.w > 44 && c.h > 26 ? fit(t.name, room, Math.floor((c.h - 8) / (size * 1.25)) - 1) : [];
    return { ...c, topic: t, size, lines, tone: max ? Math.sqrt(t.value / max) : 0 };
  }) };
}

/** Name in at most `max` lines of `chars`; nothing when it would only be a fragment. */
function fit(name, chars, max) {
  if (chars < 5 || max < 1) return [];
  const lines = wrap(name, chars);
  const out = lines.slice(0, max).map((l) => cut(l, chars));
  if (lines.length > max) out[max - 1] = cut(`${out[max - 1]}…`, chars);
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

/**
 * The five steps of the keyword work: done | on | todo | unknown, each with what is really known.
 * Each step tells its own state, so a slow queue read never greys out a finished Apply; only the first open step is "on". Keywords the survey kept unchanged need no Apply, so "applied" is never compared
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
    const state = s.unknown ? 'unknown' : s.done ? 'done' : open ? 'todo' : 'on';
    if (state === 'on') open = true;
    return { id: s.id, label: s.label, text: s.text, state };
  });
}
