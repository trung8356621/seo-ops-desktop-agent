/** What each screen says about itself (ScreenContext v1). Pure: no reads, no business numbers. */

const PLANNING = { plan: 'Tổng quan', items: 'Bài và Idea', handoff: 'Giao bài', staff: 'Nhân sự', seo: 'Hiệu quả SEO', history: 'Lịch sử' };
const PREPARE = { overview: 'Tổng quan', industry: 'Kiến thức ngành', 'market-research': 'Nghiên cứu thị trường', 'website-strategy': 'Định hướng website', 'master-strategy': 'Chiến lược chủ đề', foundation: 'Kho từ khóa', sites: 'Tình trạng từng website' };
const num = (v) => (Number(v) > 0 ? Number(v) : null);
const idsOf = (sites) => (sites && sites.length ? sites.map((s) => Number(s.site_id ?? s.id)) : null);
const page = (rows, at, of) => rows.map((r, i) => ({ ordinal: at + i + 1, ...of(r) }));

/** Menus whose website is not the one of the top bar: they choose it inside the screen. */
export const OWN_WEBSITE = ['prepare', 'planning', 'content-projects'];

export function appScreen({ view, title, siteId, sites, dataLanguage }) {
  const own = OWN_WEBSITE.includes(view);
  return { view, title, site_ids: idsOf(sites) || [], selected_site_id: own ? null : siteId || null, data_language: view === 'planning' || view === 'content-projects' ? null : dataLanguage || null };
}

export function prepareScreen({ module, nav, cluster, siteId }) {
  // The keyword store opens on the whole cluster; its tools (survey, topics, tags…) work on one website.
  const one = (module === 'foundation' && !['main', 'lookup'].includes(nav.screen)) || (['website-strategy', 'sites'].includes(module) && nav.screen !== 'main');
  return { view: 'prepare', module, screen: nav.screen, title: `Prepare · ${PREPARE[module] || module}`, params: nav.params, site_ids: idsOf(cluster && cluster.sites), selected_site_id: num(nav.params.siteId) || (one ? siteId || null : null) };
}

const topicId = (t) => String(t.d.id || t.uid);
/** A table of websites in Prepare, in the order it is shown: "website thứ ba" is its third row. rows: { site_id|siteId, domain }. */
export const siteTableScreen = (rows) => ({
  view: 'prepare', visible_list: { list_id: 'prepare:sites', kind: 'site', total: rows.length, page: 1, items: page(rows, 0, (r) => ({ id: String(r.site_id ?? r.siteId), label: r.domain, site_id: Number(r.site_id ?? r.siteId) })) },
});

/** Chủ đề của các website: the page on screen and the topic open beside it. at: rows before this page. */
export const topicsScreen = ({ rows, at, total, page: n, sel }) => ({
  view: 'prepare', selected_site_id: sel ? num(sel.siteId) : null, open_item: sel ? topicId(sel) : null,
  visible_list: { list_id: 'prepare:topics', kind: 'topic', total, page: n, items: page(rows, at, (t) => ({ id: topicId(t), label: t.d.name, site_id: Number(t.siteId) })) },
});

/** Tra cứu từ khóa: the page on screen. d: the answer shown, open: "website:keyword" or null. */
export const keywordsScreen = ({ d, open }) => (d ? {
  view: 'prepare', open_item: open || null,
  visible_list: { list_id: 'prepare:keywords', kind: 'keyword', total: d.total, page: d.page, items: page(d.items, (d.page - 1) * d.per_page, (k) => ({ id: `${k.site_id}:${k.keyword_id}`, label: k.phrase, site_id: Number(k.site_id) })) },
} : null);

export function planningScreen({ nav, session, month, sites }) {
  const ofPlan = ['plan', 'items', 'handoff'].includes(nav.tab);
  return { view: 'planning', tab: nav.tab, screen: nav.screen, title: `Planning · ${PLANNING[nav.tab] || nav.tab}`, params: nav.params, site_ids: idsOf(sites), selected_site_id: num(nav.params.siteId), session_ref: ofPlan && session ? session.session_ref : null, month: ofPlan ? month || null : null };
}

/** Bài và Idea: the page on screen, in its order; ids are the row keys (website:article). */
export function planItemsScreen({ session, plans, v, shown, picked, edit, size }) {
  if (!session || !plans) return null;
  const pages = Math.max(1, Math.ceil(shown.length / size));
  const at = Math.min(v.page, pages);
  return {
    view: 'planning', filters: { q: v.q, site: v.site, stage: v.stage, staff: v.staff, kind: v.kind, type: v.type, hold: v.hold }, selected_site_id: num(v.site),
    visible_list: { list_id: 'planning:items', kind: 'article', total: shown.length, page: at, items: page(shown.slice((at - 1) * size, at * size), (at - 1) * size, (r) => ({ id: r.key, label: r.title, site_id: Number(r.site_id) })) },
    selected_ids: [...picked], open_item: v.open || null, unsaved_edit: !!(edit && v.open),
  };
}

export const ideaId = (idea) => idea.cluster_ref || `idea:${idea.seed_text}`;

/** Kho Idea in Kế hoạch lẻ. rows: [{ idea, at }], at = place in the whole store, the number shown on the row. */
export function ideasScreen({ open, site, sites, q, rows, total, picked, typed }) {
  if (!open) return null;
  return {
    view: 'content-projects', tab: 'plans', screen: 'ideas', title: 'Kho Idea', site_ids: idsOf(sites), selected_site_id: num(site), filters: { q },
    visible_list: { list_id: `ideas:${site}`, kind: 'idea', total, page: 1, items: rows.map((r) => ({ ordinal: r.at + 1, id: ideaId(r.idea), label: r.idea.seed_text, site_id: num(site) })) },
    selected_ids: picked.map(ideaId), unsaved_edit: !!typed,
  };
}

export function auditScreen({ filters, month, drafts, selected }) {
  return {
    view: 'seo-audit', screen: 'drafts', title: 'SEO Audit · Danh sách nháp', month: month || null, selected_site_id: num(filters.domain), filters,
    visible_list: drafts ? { list_id: 'seo-audit:drafts', kind: 'audit_draft', total: drafts.total, page: drafts.page, items: (drafts.rows || []).map((r, i) => ({ ordinal: Number(r.stt) || i + 1, id: String(r.id), label: r.title, site_id: num(r.site_id) })) } : null,
    selected_ids: selected.map(String),
  };
}
