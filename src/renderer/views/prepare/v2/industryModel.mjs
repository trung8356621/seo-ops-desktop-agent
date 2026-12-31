/**
 * Kiến thức ngành (pure; no React, no IPC): counts, lists, real relations, the next step and the comparison of versions.
 * Reads industry.summary() and industry.workspace(). Relations come only from ids the data carries:
 *   Core product line → audience ids · catalog group/topic/idea → knowledge_refs · Discovery bridge refs · Breakout bridges.
 * Topics to explore (Discovery) and wider directions (Breakout) feed the catalog; they are never added to its counts.
 */

const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Agent texts can carry citation marks ("[cite: 3]"): not for people. */
export const clean = (s) => String(s ?? '').replace(/\s*\[cite[^\]]*\]/gi, '').replace(/\s+/g, ' ').trim();
/** Search and matching key: no accents, no case. */
export const fold = (s) => clean(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
export const slug = (s) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');

export const PARTS = ['core', 'discovery', 'breakout', 'match', 'catalog'];
export const EXPAND_PARTS = ['discovery', 'breakout', 'match'];
export const PART_LABEL = { core: 'Khách hàng và sản phẩm', discovery: 'Chủ đề khám phá', breakout: 'Hướng mở rộng', match: 'Tên gọi', catalog: 'Nhóm chuyên môn, chủ đề và ý tưởng' };
export const LEVEL = { critical: 'Rất cao', high: 'Cao', medium: 'Trung bình', low: 'Thấp' };
export const AUDIENCE_TYPE = { organization: 'Tổ chức', consumer: 'Cá nhân' };
const LEVEL_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

// ───────────── versions ─────────────

/**
 * In use and proposed version of a part. A proposal is newer than the version in use by id: approving a version touches
 * the update time of the one it replaces, so the time alone would show the previous version as a new proposal.
 */
export function branchRevisions(workspace, type) {
  const br = workspace && workspace.branches && workspace.branches[type];
  const revs = list(br && br.revisions);
  const isActive = (r) => r.is_active === true || (r.is_active == null && r.status === 'active');
  const active = revs.find(isActive) || null;
  const draft = revs.filter((r) => !isActive(r) && (!active || Number(r.id) > Number(active.id))).sort((x, y) => Number(y.id) - Number(x.id))[0] || null;
  return { active, draft, all: revs };
}

const catalogOf = (ws) => obj(ws && ws.skill_catalog);
const semanticDraft = (ws) => {
  const c = catalogOf(ws);
  if (!c.draft) return null;
  if (c.active && Number(c.draft.catalog_revision) <= Number(c.active.catalog_revision)) return null;
  return c.can_activate === false ? null : c.draft;
};

/** The version in use and the proposed one of any part, with one shape: { id, at, stale, context }. */
export function partVersions(ws, part) {
  if (part === 'catalog') {
    const a = catalogOf(ws).active; const d = semanticDraft(ws);
    const wrap = (x) => (x ? { id: Number(x.catalog_revision), at: x.activated_at || x.updated_at || x.created_at || null, stale: false, context: x } : null);
    return { active: wrap(a), draft: wrap(d) };
  }
  const { active, draft } = branchRevisions(ws, part);
  const wrap = (x) => (x ? { id: Number(x.id), at: x.updated_at || null, stale: !!x.stale, expiring: ['expired', 'expiring'].includes(x.expiry_status), context: x.context || null } : null);
  return { active: wrap(active), draft: wrap(draft) };
}

/** Parts with a proposal the Owner has not set aside. kept = { part: id of the last proposal set aside }. */
export function pendingParts(ws, kept = {}) {
  if (!ws) return [];
  return PARTS.map((part) => ({ part, ...partVersions(ws, part) })).filter((p) => p.draft && !(Number(kept[p.part]) >= p.draft.id) && needsDecision(p, ws));
}

/**
 * A proposal that says the same as the version in use has nothing to decide, so it is not announced. Three cases still
 * wait for a person even without a change: the part must be marked as right for the current products, its validity is
 * running out, or a version cannot be read and so cannot be called the same.
 */
export function needsDecision(p, ws = null) {
  if (!p.active || p.active.stale || p.active.expiring || !p.active.context || !p.draft.context) return true;
  if (p.part === 'catalog' && catalogOutdated(ws)) return true;
  return industryDiff(p.active.context, p.draft.context, p.part).changes.length > 0;
}

/** The catalog was built from versions that are no longer in use. */
export function catalogOutdated(ws) {
  const cat = catalogOf(ws).active;
  if (!cat) return false;
  return [['core', 'source_core_revision_id'], ['discovery', 'source_discovery_revision_id'], ['breakout', 'source_breakout_revision_id'], ['match', 'source_match_revision_id']]
    .some(([type, f]) => { const a = branchRevisions(ws, type).active; return num(cat[f]) != null && a && Number(cat[f]) !== Number(a.id); });
}

// ───────────── next step ─────────────

export const STEPS = [
  { id: 'declare', label: 'Khai báo ngành hàng và website' },
  { id: 'core', label: 'Phân tích khách hàng và sản phẩm' },
  { id: 'expand', label: 'Mở rộng chủ đề và chuẩn hóa tên gọi' },
  { id: 'catalog', label: 'Xếp nhóm chuyên môn, chủ đề và ý tưởng' },
  { id: 'apply', label: 'Áp dụng cho website' },
];

/**
 * Where the industry stands and the one thing the Owner does next. Works from the summary alone; proposals need the workspace.
 * next: { action: 'analyze' | 'review' | 'apply', step, parts }, or null when nothing waits.
 */
export function industryFlow(summary, ws = null, kept = {}) {
  const b = obj(summary && summary.branches);
  const active = (t) => !!(b[t] && b[t].active_id != null);
  const cat = obj(summary && summary.skill_catalog);
  const sites = list(summary && summary.sites);
  const ready = sites.filter((s) => s.step0_ready).length;
  const pending = pendingParts(ws, kept);
  const has = (p) => pending.some((x) => x.part === p);
  const missing = EXPAND_PARTS.filter((t) => !active(t));
  const stale = EXPAND_PARTS.filter((t) => active(t) && b[t].stale);
  let next = null;
  if (has('core')) next = { action: 'review', step: 'core', parts: ['core'] };
  else if (!active('core')) next = { action: 'analyze', step: 'core', parts: ['core'] };
  else if (pending.length) next = { action: 'review', step: pending.some((p) => p.part !== 'catalog') ? 'expand' : 'catalog', parts: pending.map((p) => p.part) };
  else if (missing.length || stale.length) next = { action: 'analyze', step: 'expand', parts: EXPAND_PARTS.filter((t) => missing.includes(t) || stale.includes(t)), stale: !missing.length };
  else if (!cat.semantic_ready) next = { action: 'analyze', step: 'catalog', parts: ['catalog'] };
  else if (sites.length && ready < sites.length) next = { action: 'apply', step: 'apply', parts: [] };
  const complete = active('core') && !missing.length && !!cat.semantic_ready;
  const at = next ? STEPS.findIndex((s) => s.id === next.step) : STEPS.length;
  return {
    next, pending, complete, ready, total: sites.length, missing, stale,
    usable: !!(summary && summary.available !== false && active('core')),
    steps: STEPS.map((s, i) => ({ ...s, state: i < at ? 'done' : i === at ? 'current' : 'todo' })),
  };
}

// ───────────── counts ─────────────

export const updatedAt = (s) => (s ? [...Object.values(obj(s.branches)).map((b) => b && b.updated_at), s.skill_catalog && s.skill_catalog.activated_at].filter(Boolean).map((x) => String(x).replace(' ', 'T')).sort().pop() || null : null);

/** Overview numbers. A count the backend does not give is null ("—"), never 0. */
export function industryCounts(summary) {
  const b = obj(summary && summary.branches);
  const st = (k) => obj(b[k] && b[k].stats);
  const cat = obj(summary && summary.skill_catalog);
  const c = (v) => (cat.semantic_ready ? num(v) : null);
  return {
    main: [
      { id: 'audiences', label: 'Nhóm khách hàng', value: num(st('core').audiences) },
      { id: 'products', label: 'Dòng sản phẩm', value: num(st('core').product_families) },
      { id: 'groups', label: 'Nhóm chuyên môn', value: c(cat.node_count) },
      { id: 'topics', label: 'Chủ đề', value: c(cat.topic_count) },
      { id: 'ideas', label: 'Ý tưởng', value: c(cat.idea_count) },
    ],
    extra: [
      { id: 'needs', label: 'nhu cầu khách hàng', value: num(st('core').customer_needs) },
      { id: 'discovery', label: 'chủ đề khám phá', value: num(st('discovery').items) },
      { id: 'breakout', label: 'hướng mở rộng', value: num(st('breakout').items) },
      { id: 'names', label: 'tên gọi có cách viết khác', value: num(st('match').aliases) },
    ].filter((x) => x.value != null),
  };
}

/** Topics and ideas per expertise group, largest first; one shared scale. */
export function groupBars(summary) {
  const cat = obj(summary && summary.skill_catalog);
  const rows = (cat.semantic_ready ? list(cat.nodes) : []).map((n) => ({ id: String(n.id), name: clean(n.name), topics: num(n.topic_count) || 0, ideas: num(n.idea_count) || 0 }));
  rows.sort((x, y) => y.ideas - x.ideas || y.topics - x.topics || x.name.localeCompare(y.name, 'vi'));
  return { rows, max: Math.max(1, ...rows.map((r) => Math.max(r.topics, r.ideas))) };
}

// ───────────── lists and relations ─────────────

const NEEDS = [['jobs_to_be_done', 'Việc cần giải quyết'], ['pain_points', 'Khó khăn'], ['questions', 'Câu hỏi'], ['decision_factors', 'Yếu tố quyết định']];
const TAXONOMY = { products: 'Sản phẩm', product_families: 'Dòng sản phẩm', materials: 'Chất liệu', services: 'Dịch vụ', audiences: 'Khách hàng', use_cases: 'Nhu cầu sử dụng', features: 'Đặc điểm', adjacent_products: 'Sản phẩm liên quan' };
const named = (x, i, p) => ({ ...x, id: String(x.id || `${p}_${i}`), name: clean(x.name || x.label || x.topic || x.canonical || x.term || x.id || `Mục ${i + 1}`) });

/** Everything the detail screens show, from the versions in use. */
export function industryData(ws) {
  const ctx = (t) => { const a = partVersions(ws, t).active; return obj(a && a.context); };
  const core = ctx('core'); const match = ctx('match'); const catalog = ctx('catalog');
  const audiences = list(core.audiences).map((a, i) => named(typeof a === 'string' ? { name: a } : a, i, 'aud'));
  const products = list(core.offerings && core.offerings.product_families).map((p, i) => named(typeof p === 'string' ? { name: p } : p, i, 'pf'));
  const needs = NEEDS.flatMap(([k, label]) => list(core.customer_needs && core.customer_needs[k]).map((n, i) => ({ ...named(typeof n === 'string' ? { name: n } : n, i, k), kind: k, kindLabel: label })));
  const discovery = list(ctx('discovery').items).map((d, i) => named(d, i, 'dis'));
  const breakout = list(ctx('breakout').items).map((d, i) => named(d, i, 'brk'));
  const groups = []; const topics = []; const ideas = [];
  list(catalog.nodes).forEach((n, i) => {
    const g = { ...named(n, i, 'node'), topicCount: 0, ideaCount: 0 };
    groups.push(g);
    list(n.topics).forEach((t, j) => {
      const tp = { ...named(t, j, `${g.id}.t`), key: `${g.id}/${t.id || j}`, groupId: g.id, group: g.name, ideaCount: list(t.ideas).length };
      topics.push(tp); g.topicCount += 1; g.ideaCount += tp.ideaCount;
      list(t.ideas).forEach((x, k) => ideas.push({ ...named(x, k, `${tp.id}.i`), key: `${tp.key}/${x.id || k}`, topicKey: tp.key, topic: tp.name, groupId: g.id, group: g.name }));
    });
  });
  const names = [
    ...list(match.aliases).map((a, i) => ({ ...named(a, i, 'al'), id: `al:${i}`, kind: 'alias', kindLabel: 'Có cách viết khác' })),
    ...list(match.ambiguities).map((a, i) => ({ ...named(a, i, 'am'), id: `am:${i}`, kind: 'ambiguous', kindLabel: 'Dễ nhầm' })),
    ...Object.entries(obj(match.taxonomy)).flatMap(([k, xs]) => list(xs).map((a, i) => ({ ...named(a, i, k), id: `${k}:${i}`, kind: k, kindLabel: TAXONOMY[k] || k }))),
  ];
  const src = new Map();
  const put = (prefix, xs, label) => xs.forEach((x) => src.set(`${prefix}${x.id}`, { name: x.name, label }));
  // Every Core list whose items have an id can be a source ("core:<path>.<id>").
  const index = (v, path) => {
    if (Array.isArray(v)) put(`${path.join('.')}.`, v.filter((x) => x && typeof x === 'object' && x.id).map((x, i) => named(x, i, 'x')), areaOf(path));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) index(x, [...path, k]);
  };
  index(core, []);
  put('discovery:', discovery, PART_LABEL.discovery); put('breakout:', breakout, PART_LABEL.breakout);
  return { audiences, products, needs, discovery, breakout, groups, topics, ideas, names, sources: src };
}

const refKey = (r) => String(typeof r === 'string' ? r : (r && (r.ref || r.id)) || '').replace(/^core:/, '');

/** Sources of a catalog item that exist in the versions in use; one that no longer exists is left out. */
export function sourcesOf(data, item) {
  const seen = new Set();
  return list(item && item.knowledge_refs).map(refKey).filter((k) => k && !seen.has(k) && seen.add(k)).map((k) => ({ key: k, ...data.sources.get(k) })).filter((x) => x.name);
}

/** Items a Discovery / Breakout topic starts from: a Core path, a bare Core id, or the Agent's own words. */
export function bridgesOf(data, item) {
  const refs = [...list(item && item.bridge && item.bridge.refs), ...list(item && item.possible_bridges)];
  return refs.map((r) => {
    const k = refKey(r);
    const hit = data.sources.get(k) || [...data.sources.entries()].filter(([x]) => x.endsWith(`.${k}`)).map(([, v]) => v)[0];
    return hit || (/\s/.test(k) ? { name: clean(k), label: null } : null);
  }).filter(Boolean);
}

export const productsOf = (data, audienceId) => data.products.filter((p) => list(p.audiences).map(String).includes(String(audienceId)));
export const audiencesOf = (data, product) => list(product && product.audiences).map((id) => data.audiences.find((a) => a.id === String(id))).filter(Boolean);
/** Catalog topics that name this Core item as a source, on the topic itself or on one of its ideas. */
export function topicsFrom(data, key) {
  const uses = (x) => list(x.knowledge_refs).some((r) => refKey(r) === key);
  const byIdea = new Set(data.ideas.filter(uses).map((i) => i.topicKey));
  return data.topics.filter((t) => uses(t) || byIdea.has(t.key));
}
export function namesOf(data, name) {
  const hit = data.names.filter((n) => fold(n.name) === fold(name));
  const uniq = (xs) => [...new Set(xs.map(clean).filter(Boolean))];
  return { aliases: uniq(hit.flatMap((n) => list(n.aliases))), notConfuse: uniq(hit.flatMap((n) => list(n.do_not_confuse_with))) };
}
export const byLevel = (field) => (a, b) => (LEVEL_ORDER[a[field]] ?? 9) - (LEVEL_ORDER[b[field]] ?? 9);

/** Search over the given texts, then one page. The page is clamped, so a filter never leaves an empty page. */
export function pageOf(items, { q = '', page = 1, size = 25, text = (x) => [x.name] } = {}) {
  const words = fold(q).split(' ').filter(Boolean);
  const found = words.length ? items.filter((x) => { const t = fold(text(x).filter(Boolean).join(' ')); return words.every((w) => t.includes(w)); }) : items;
  const pages = Math.max(1, Math.ceil(found.length / size));
  const p = Math.min(Math.max(1, page), pages);
  return { rows: found.slice((p - 1) * size, p * size), total: found.length, page: p, pages, from: found.length ? (p - 1) * size + 1 : 0, to: Math.min(found.length, p * size) };
}

// ───────────── comparison ─────────────

const FIELD = {
  name: 'Tên', topic: 'Tên', canonical: 'Tên', term: 'Tên', description: 'Mô tả', type: 'Loại', priority: 'Mức ưu tiên', importance: 'Mức quan trọng', audiences: 'Nhóm khách hàng', decision_roles: 'Người quyết định',
  needs: 'Nhu cầu', pain_points: 'Khó khăn', purchase_triggers: 'Thời điểm mua', content_interests: 'Nội dung quan tâm', keywords: 'Từ khóa', query_examples: 'Câu tìm kiếm', attention_reason: 'Lý do đáng chú ý',
  attention_angle: 'Góc tiếp cận', possible_bridges: 'Liên hệ với ngành', bridge: 'Liên hệ với ngành', aliases: 'Cách gọi khác', do_not_confuse_with: 'Không nhầm với', match_mode: 'Cách đối chiếu', knowledge_refs: 'Nguồn kiến thức',
  group: 'Nhóm chuyên môn', in_topic: 'Chủ đề', months: 'Tháng', opportunities: 'Cơ hội', related_needs: 'Nhu cầu liên quan', level: 'Mức', date_rule: 'Thời gian',
  research_depth: 'Mức tìm hiểu trước khi mua', price_sensitivity: 'Độ nhạy về giá', brand_sensitivity: 'Độ nhạy về thương hiệu', comparison_frequency: 'Tần suất so sánh', offline_influence: 'Ảnh hưởng của kênh trực tiếp', online_purchase_likelihood: 'Khả năng mua trực tuyến',
  typical_order_value: 'Giá trị đơn hàng', sales_cycle: 'Chu kỳ bán hàng', purchase_frequency: 'Tần suất mua', context_name: 'Tên ngành hàng', language: 'Ngôn ngữ', lead_time_days: 'Số ngày chuẩn bị trước',
};
const AREA = {
  identity: 'Nhận diện ngành', 'identity.context_name': 'Tên ngành hàng', 'identity.market': 'Thị trường', 'identity.language': 'Ngôn ngữ', industry_taxonomy: 'Phân loại ngành', 'industry_taxonomy.hierarchy': 'Phân cấp ngành', 'industry_taxonomy.industry_keywords': 'Từ khóa ngành',
  business: 'Mô hình kinh doanh', audiences: 'Nhóm khách hàng', offerings: 'Sản phẩm', 'offerings.product_families': 'Dòng sản phẩm', 'offerings.adjacent_products': 'Sản phẩm liên quan', 'offerings.substitutes': 'Sản phẩm thay thế',
  customer_needs: 'Nhu cầu khách hàng', 'customer_needs.jobs_to_be_done': 'Việc cần giải quyết', 'customer_needs.pain_points': 'Khó khăn của khách hàng', 'customer_needs.questions': 'Câu hỏi của khách hàng', 'customer_needs.decision_factors': 'Yếu tố quyết định',
  demand_drivers: 'Động lực nhu cầu', purchase_behavior: 'Hành vi mua', seasonality: 'Mùa vụ', 'seasonality.events': 'Sự kiện mùa vụ', market_context: 'Bối cảnh thị trường', trend_sensitivity: 'Xu hướng', content_universe: 'Mảng nội dung', search_behavior: 'Hành vi tìm kiếm',
  content_boundaries: 'Giới hạn nội dung', 'market_context.climate_factors': 'Yếu tố khí hậu', 'market_context.cultural_factors': 'Yếu tố văn hóa',
  taxonomy: 'Tên gọi theo danh mục', topic_rules: 'Quy tắc nhận diện chủ đề', aliases: 'Cách gọi khác', ambiguities: 'Tên dễ nhầm', items: 'Chủ đề', groups: 'Nhóm chuyên môn', topics: 'Chủ đề', ideas: 'Ý tưởng',
  ...Object.fromEntries(Object.entries(TAXONOMY).map(([k, v]) => [`taxonomy.${k}`, `Tên gọi: ${v}`])),
};
const HIDDEN = new Set(['schema_version', 'id', 'context_slug', 'provenance', 'status', 'parent_id', 'confidence', 'source_type']);
const areaOf = (path) => { for (let p = path; p.length; p = p.slice(0, -1)) { const l = AREA[p.join('.')]; if (l) return l; } return 'Nội dung khác'; };
const nameOf = (x) => clean(typeof x === 'string' ? x : x.name || x.topic || x.canonical || x.term || x.label || x.title || x.id);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const scalar = (v) => (v == null || v === '' ? null : LEVEL[v] || AUDIENCE_TYPE[v] || clean(v));

function flatCatalog(c) {
  const out = { groups: [], topics: [], ideas: [] };
  list(c && c.nodes).forEach((n) => {
    const { topics, ...g } = n; out.groups.push(g);
    list(topics).forEach((t) => {
      const { ideas, ...tp } = t; out.topics.push({ ...tp, group: { id: n.id, name: n.name } });
      list(ideas).forEach((i) => out.ideas.push({ ...i, in_topic: { id: t.id, name: t.name } }));
    });
  });
  return out;
}

/** Differences of one item, field by field, in the Owner's words. */
function fieldChanges(a, b, label) {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (HIDDEN.has(k) || same(a[k], b[k])) continue;
    const x = a[k]; const y = b[k];
    if (k === 'group' || k === 'in_topic') { // moved to another parent; a renamed parent is reported once, on the parent
      if (obj(x).id !== obj(y).id && fold(nameOf(obj(x))) !== fold(nameOf(obj(y)))) out.push({ label: FIELD[k], before: nameOf(obj(x)), after: nameOf(obj(y)) });
      continue;
    }
    const flat = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? list(v.refs) : null);
    if (flat(x) || flat(y)) {
      const xs = list(flat(x)).map((v) => label(typeof v === 'object' ? nameOf(v) : v)); const ys = list(flat(y)).map((v) => label(typeof v === 'object' ? nameOf(v) : v));
      const added = ys.filter((v) => !xs.includes(v)); const removed = xs.filter((v) => !ys.includes(v));
      if (added.length || removed.length) out.push({ label: FIELD[k] || areaOf([k]), added, removed });
    } else if (scalar(x) !== scalar(y)) out.push({ label: FIELD[k] || areaOf([k]), before: scalar(x), after: scalar(y) });
  }
  return out;
}

/**
 * Differences between two versions of a part, changes only: { changes: [{ kind, area, name, fields }], same }.
 * Items are matched by id, then by name, so a renamed or regenerated item is one change and not an add plus a remove.
 */
export function industryDiff(before, after, part = 'core') {
  if (!after) return { changes: [], same: 0 };
  const [a, b] = part === 'catalog' ? [flatCatalog(before), flatCatalog(after)] : [obj(before), obj(after)];
  const ids = new Map();
  for (const c of [a, b]) for (const x of [...list(c.audiences), ...list(c.offerings && c.offerings.product_families), ...Object.values(obj(c.customer_needs)).flatMap(list)]) if (x && x.id) ids.set(String(x.id), nameOf(x));
  const label = (v) => { const k = refKey(String(v)); return ids.get(k) || ids.get(k.split(/[.:]/).pop()) || clean(k.split(/[.:]/).pop()); };
  const changes = []; let kept = 0;
  const items = (xs, ys, path) => {
    const area = areaOf(path); const left = [...xs];
    const take = (test) => { const i = left.findIndex(test); return i < 0 ? null : left.splice(i, 1)[0]; };
    const pairs = ys.map((y) => [y, take((x) => (y && typeof y === 'object' && y.id ? x && x.id === y.id : same(x, y)))]);
    for (const p of pairs) if (p[1] == null) p[1] = take((x) => fold(nameOf(x)) === fold(nameOf(p[0])));
    for (const [y, x] of pairs) {
      if (x == null) { changes.push({ kind: 'added', area, name: nameOf(y), note: clean(y && y.description) || null, fields: [] }); continue; }
      const f = typeof y === 'object' ? fieldChanges(obj(x), obj(y), label) : [];
      if (f.length) changes.push({ kind: 'changed', area, name: nameOf(y), fields: f }); else kept += 1;
    }
    for (const x of left) changes.push({ kind: 'removed', area, name: nameOf(x), fields: [] });
  };
  const walk = (x, y, path) => {
    if (HIDDEN.has(path[path.length - 1])) return;
    if (Array.isArray(x) || Array.isArray(y)) { items(list(x).filter((v) => v != null), list(y).filter((v) => v != null), path); return; }
    if ((x && typeof x === 'object') || (y && typeof y === 'object')) { for (const k of new Set([...Object.keys(obj(x)), ...Object.keys(obj(y))])) walk(obj(x)[k], obj(y)[k], [...path, k]); return; }
    if (scalar(x) === scalar(y)) return;
    const k = path[path.length - 1];
    changes.push({ kind: 'changed', area: areaOf(path), name: FIELD[k] || areaOf(path), fields: [{ label: null, before: scalar(x), after: scalar(y) }] });
  };
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[k], b[k], [k]);
  return { changes, same: kept };
}

/** Changes grouped by area, in the order they were found: [{ area, added, removed, changed, items }]. */
export function changesByArea(changes) {
  const m = new Map();
  for (const c of changes) {
    if (!m.has(c.area)) m.set(c.area, { area: c.area, added: 0, removed: 0, changed: 0, items: [] });
    const g = m.get(c.area); g[c.kind] += 1; g.items.push(c);
  }
  return [...m.values()];
}

/** Every version the backend returns, newest first. */
export function historyRows(ws) {
  if (!ws) return [];
  const open = (part) => needsDecision({ part, ...partVersions(ws, part) }, ws);
  const rows = Object.keys(obj(ws.branches)).flatMap((part) => {
    const { active, draft, all } = branchRevisions(ws, part);
    return all.map((r) => ({ key: `${part}:${r.id}`, part, id: Number(r.id), at: r.updated_at || null, state: r === active ? 'active' : r === draft ? (open(part) ? 'proposed' : 'same') : 'old', context: r.context || null }));
  });
  const c = partVersions(ws, 'catalog');
  for (const [v, state] of [[c.active, 'active'], [c.draft, c.draft && open('catalog') ? 'proposed' : 'same']]) if (v) rows.push({ key: `catalog:${v.id}`, part: 'catalog', id: v.id, at: v.at, state, context: v.context });
  // By part, newest first: the server's two time columns do not share a time zone, so times are not compared.
  return rows.sort((a, b) => PARTS.indexOf(a.part) - PARTS.indexOf(b.part) || b.id - a.id);
}
