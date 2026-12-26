/**
 * Read model of one plan detail, shared by Planning (child plans of the overview) and Kế hoạch lẻ. Pure functions:
 * the website of an item is always the item's own `site_id`, never a selector on screen.
 */
export const STAGE_LABEL = {
  missing: 'Chưa có Idea', review: 'Chờ duyệt', approved: 'Đã duyệt', excluded: 'Đã loại', quarantined: 'Cách ly', handed: 'Đã bàn giao', failed: 'Lỗi chuyển',
};
export const STAGE_PILL = { missing: '', review: 'pill-partial', approved: 'pill-ok', excluded: '', quarantined: '', handed: 'pill-ok', failed: 'pill-danger' };

export function stageOf(item) {
  if (item.task_id || item.state === 'transferred') return 'handed';
  if (item.state === 'idea') return item.approved_at ? 'approved' : 'review';
  if (item.state === 'candidate') return 'missing';
  return STAGE_LABEL[item.state] ? item.state : 'missing';
}

/** Items of the given plans on one website (null = every website of the plan), in plan order. */
export function itemsOf(plans, siteId = null) {
  return (plans || []).flatMap((p) => (p.items || [])
    .filter((it) => siteId == null || Number(it.site_id) === Number(siteId))
    .map((it) => ({ ...it, planRef: p.plan_ref, key: p.plan_ref + '|' + it.ref, stage: stageOf(it) })));
}

export function countStages(items) {
  const out = { missing: 0, review: 0, approved: 0, excluded: 0, quarantined: 0, handed: 0, failed: 0, total: items.length };
  for (const it of items) out[it.stage] += 1;
  out.active = out.total - out.excluded - out.quarantined;
  out.ideas = out.review + out.approved + out.handed + out.failed;
  return out;
}

const active = (it) => it.stage !== 'excluded' && it.stage !== 'quarantined';
const workKey = (it) => it.site_id + ':' + it.ref;
/** `${site}:${ref}` → row of the staff plan (priority, reviewer, dates). */
export const workIndex = (workPlan) => new Map(((workPlan && workPlan.items) || []).map((r) => [r.site_id + ':' + r.ref, r]));

/** The same topic written with or without Vietnamese marks is one cluster. */
const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();

/** Topic clusters with the number of new and rewritten articles and the priority of the staff plan. */
export function clusterRows(items, work = new Map()) {
  const map = new Map();
  for (const it of items.filter(active)) {
    const label = it.cluster || 'Khác';
    const id = it.site_id + '|' + fold(label);
    const row = map.get(id) || { key: id, site_id: it.site_id, label, source: it.cluster_source, new: 0, rewrite: 0, p1: 0, ideas: 0, total: 0 };
    if (row.source === 'phrase_head' && it.cluster_source === 'keyword_foundation_topic') Object.assign(row, { label, source: it.cluster_source });
    row[it.kind === 'rewrite' ? 'rewrite' : 'new'] += 1;
    row.total += 1;
    const w = work.get(workKey(it));
    if (w && w.priority === 'P1') row.p1 += 1;
    if (['review', 'approved', 'handed'].includes(it.stage)) row.ideas += 1;
    map.set(id, row);
  }
  return [...map.values()].sort((a, b) => b.p1 - a.p1 || b.total - a.total || a.label.localeCompare(b.label, 'vi'));
}

/** What an item is, next to its work type (Viết mới / Viết lại): a page by its post type, a new item as the Agent proposed. A product page is the Case Study of this business. */
export const TYPE_LABEL = { article: 'Bài viết', product: 'Sản phẩm (Case Study)', category: 'Danh mục', unknown: 'Chưa rõ loại' };
const MAIN_TYPES = ['article', 'product'];

/** Content mix of the live items: the two main types always, the others when there are any. Null: an older server does not say. */
export function contentMix(items) {
  const live = items.filter(active);
  if (live.some((it) => !it.content_type)) return null;
  return Object.keys(TYPE_LABEL).map((type) => {
    const own = live.filter((it) => (TYPE_LABEL[it.content_type] ? it.content_type : 'unknown') === type);
    const rewrite = own.filter((it) => it.kind === 'rewrite').length;
    return { type, label: TYPE_LABEL[type], new: own.length - rewrite, rewrite, total: own.length };
  }).filter((r) => r.total > 0 || MAIN_TYPES.includes(r.type));
}
export const mixText = (mix) => (mix || []).map((r) => r.total + ' ' + (r.type === 'product' ? 'sản phẩm' : r.label.toLowerCase())).join(' · ');

export const linkId = (l) => Number(l.target_article_id || String(l.target_ref || '').replace('article:', '')) || 0;

/** Internal links the Ideas already hold: how many articles link out, how many links, to which pages. */
export function linkResult(items) {
  const targets = new Map();
  let links = 0;
  let articles = 0;
  for (const it of items.filter(active)) {
    const own = it.embed_links || [];
    links += own.length;
    if (own.length) articles += 1;
    for (const l of own) {
      const key = linkId(l) || l.target_url;
      const row = targets.get(key) || { key, title: l.target_title || l.target_url, url: l.target_url, articles: 0 };
      row.articles += 1;
      targets.set(key, row);
    }
  }
  return { links, articles, targets };
}

/** Pages to support, with what the Ideas gave them; a page chosen outside the suggestions is listed too. */
export function linkRows(need, result) {
  const rows = ((need && need.targets) || []).map((t) => ({ key: t.article_id, title: t.title, url: t.url, inbound: t.inbound_sources, why: t.why || [], assigned: (result.targets.get(t.article_id) || {}).articles || 0 }));
  const known = new Set(rows.map((r) => r.key));
  for (const t of result.targets.values()) if (!known.has(t.key)) rows.push({ key: t.key, title: t.title, url: t.url, inbound: null, why: [], assigned: t.articles });
  return rows.sort((a, b) => b.assigned - a.assigned);
}

/** One row per connected website, in the order the server lists them, also when the plan has nothing for it. */
export function websiteRows(plans, sites, workPlan = null) {
  const work = workIndex(workPlan);
  return (sites || []).map((s) => {
    const items = itemsOf(plans, s.id);
    const live = items.filter(active);
    const p = (k) => live.filter((it) => { const w = work.get(workKey(it)); return w && w.priority === k; }).length;
    return {
      siteId: s.id, domain: s.domain, items, new: live.filter((i) => i.kind !== 'rewrite').length, rewrite: live.filter((i) => i.kind === 'rewrite').length,
      mix: contentMix(items), clusters: clusterRows(items, work).length, p1: p('P1'), p2: p('P2'), p3: p('P3'), stages: countStages(items),
    };
  });
}

/** What the Agent still has to write, per plan: [{ planRef, refs }]. */
export function missingTargets(items) {
  const map = new Map();
  for (const it of items) if (it.stage === 'missing') map.set(it.planRef, [...(map.get(it.planRef) || []), it.ref]);
  return [...map].map(([planRef, refs]) => ({ planRef, refs }));
}

/** Selected keys → one call per plan, at most `size` items each. */
export function chunkByPlan(items, size = 100) {
  const map = new Map();
  for (const it of items) map.set(it.planRef, [...(map.get(it.planRef) || []), it.ref]);
  return [...map].flatMap(([planRef, refs]) => Array.from({ length: Math.ceil(refs.length / size) }, (_, n) => ({ planRef, refs: refs.slice(n * size, (n + 1) * size) })));
}

/** Single plan: it can be handed over when the Owner has decided every Idea and at least one is approved. */
export function handoffGate(items) {
  const c = countStages(items);
  if (c.missing) return { ok: false, why: `Còn ${c.missing} bài chưa có Idea. Tạo Idea hoặc loại các bài này.` };
  if (c.review) return { ok: false, why: `Còn ${c.review} Idea chờ duyệt.` };
  if (!c.approved) return { ok: false, why: c.handed ? 'Đã bàn giao hết Idea đã duyệt.' : 'Chưa có Idea nào được duyệt.' };
  return { ok: true, why: '' };
}

/** Overview plan: articles of the month that would be assigned without an Idea the Owner approved. */
export function undecidedInMonth(workPlan, plans) {
  const stage = new Map(itemsOf(plans).map((it) => [workKey(it), it.stage]));
  return ((workPlan && workPlan.items) || []).filter((r) => r.status === 'planned' && !['approved', 'handed'].includes(stage.get(r.site_id + ':' + r.ref)));
}

/** Part of a month: per employee, how many articles are still planned and how many can be handed over now. */
export function handoffRows(workPlan, siteId = 0) {
  const names = new Map(((workPlan && workPlan.writers) || []).map((w) => [Number(w.id), w.name]));
  // An undecided duplicate topic waits for the Owner, exactly as the backend counts it.
  const open = new Set(((workPlan && workPlan.exceptions) || []).filter((e) => e.severity === 'blocking' && (e.items || []).length && !e.decision).map((e) => e.key));
  const rows = new Map();
  for (const it of (workPlan && workPlan.items) || []) {
    const id = Number(it.staff_id || it.writer_id || 0);
    if (it.status !== 'planned' || !id || (siteId && Number(it.site_id) !== siteId)) continue;
    const row = rows.get(id) || { id, name: names.get(id) || 'Nhân viên ' + id, sites: [], planned: 0, ready: 0 };
    row.planned += 1;
    if (!it.refusal && !(it.exception_keys || []).some((k) => open.has(k))) row.ready += 1;
    if (!row.sites.includes(Number(it.site_id))) row.sites.push(Number(it.site_id));
    rows.set(id, row);
  }
  return [...rows.values()].sort((a, b) => b.ready - a.ready || a.name.localeCompare(b.name, 'vi'));
}

/** Articles that cannot be handed over yet, counted per reason. */
export function reasonCounts(notReady) {
  const map = new Map();
  for (const r of notReady || []) map.set(r.message, (map.get(r.message) || 0) + 1);
  return [...map].map(([message, count]) => ({ message, count })).sort((a, b) => b.count - a.count);
}

/** Refs of the child plans on a session board. */
export const childRefs = (board) => ['new', 'rewrite'].flatMap((g) => ((board && board.child_plans && board.child_plans[g]) || []).map((p) => p.plan_ref));
