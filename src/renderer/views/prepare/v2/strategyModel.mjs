/**
 * Chiến lược chủ đề for the whole cluster (pure; no React, no Electron). Every number here is counted from what SEO-OPS
 * returned: the version in effect, the draft, the Agent's proposals and the knowledge groups each topic is linked to.
 * The three are never added together, and nothing is inferred from topic names (no roles, no SEO conflicts).
 */
import sharedExpansion from '../../../../shared/strategy-expansion.js';

const { expansionGate } = sharedExpansion;

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => String(v ?? '').trim();
const nameKey = (v) => text(v).replace(/\s+/g, ' ').toLowerCase();
export const topicKey = (d) => (d && (d.id || nameKey(d.name))) || '';
export const topicsOf = (rev) => list(rev && rev.body && rev.body.directions).filter((d) => d && d.name);
export const inUse = (rev) => topicsOf(rev).filter((d) => (d.status || 'active') === 'active');
export const paused = (rev) => topicsOf(rev).filter((d) => d.status === 'paused');

const OBJECTIVE = { geo: 'GEO', traffic: 'Lượt truy cập', conversion: 'Chuyển đổi', other: 'Khác' };
export const objectiveLabel = (v) => OBJECTIVE[text(v).toLowerCase()] || text(v) || null;
export const OBJECTIVES = ['GEO', 'Traffic', 'Conversion', 'Other'];
export const ORIGIN = { initialization: 'Bộ chủ đề đầu tiên', generated: 'Agent đề xuất', manual: 'Người dùng thêm' };
export const VERSION_STATUS = { active: ['Đang dùng', 'ok'], draft: ['Bản nháp', 'warn'], superseded: ['Bản cũ', ''], withdrawn: ['Đã rút', ''] };

/** A draft of the earlier keyword-survey method is history: it is never offered for approval. */
export function isLegacyDraft(draft) {
  if (!draft) return false;
  if (draft.legacy === true || draft.methodology_current === false) return true;
  return ['agent_initialization', 'agent_post_survey_rc2', 'reopen_review'].includes(draft.provenance && draft.provenance.source);
}

// ───────────── Compare ─────────────

export const TOPIC_FIELDS = [
  ['name', 'Tên chủ đề'], ['goal', 'Mục tiêu'], ['objective', 'Loại mục tiêu'], ['audience', 'Khách hàng'], ['content_scope', 'Phạm vi nội dung'],
  ['limits', 'Giới hạn'], ['focus', 'Trọng tâm'], ['reason', 'Căn cứ'], ['keywords_hint', 'Từ khóa gợi ý'], ['content_ideas', 'Ví dụ bài viết'],
  ['skill_node_ids', 'Nhóm kiến thức'], ['supports_product', 'Hỗ trợ sản phẩm'], ['depends_on_gaps', 'Khoảng trống bằng chứng'],
];
export const TEXT_FIELDS = [
  ['audiences', 'Khách hàng ưu tiên'], ['goals', 'Mục tiêu SEO'], ['focus', 'Trọng tâm nội dung'], ['content_scope', 'Phạm vi nội dung'],
  ['restrictions', 'Giới hạn, không làm'],
];
// foundation_summary (a note of the run that wrote the version) is not content: it is shown apart and never asks for approval.
const GROUPS = [['skill_node_ids', 'Nhóm kiến thức của chiến lược'], ['skill_node_reasons', 'Lý do chọn nhóm kiến thức']];
const LISTS = [['core_topics', 'Chủ đề cốt lõi'], ['support_topics', 'Chủ đề hỗ trợ']];
const OFFICIAL = [['business_profile', 'Hồ sơ doanh nghiệp'], ['industry', 'Ngành'], ['products_services', 'Sản phẩm, dịch vụ']];

const shown = (field, v, groupName) => {
  if (field === 'supports_product') return v === true ? 'Có' : v === false ? 'Không' : '';
  if (field === 'objective') return objectiveLabel(v) || '';
  if (field === 'skill_node_reasons') return list(v).map((r) => `${groupName(r.node_id) || 'Nhóm chưa rõ tên'}: ${text(r.reason)}`).join('\n\n');
  if (field === 'skill_node_ids') return list(v).map((id) => groupName(id) || 'Nhóm chưa rõ tên').join(', ');
  return Array.isArray(v) ? v.map(text).filter(Boolean).join('; ') : text(v);
};
const plain = (v, field) => {
  if (field === 'skill_node_reasons') return list(v).map((r) => `${text(r.node_id)}:${text(r.reason)}`).sort();
  if (!Array.isArray(v)) return text(v);
  return field === 'skill_node_ids' ? v.map(text).sort() : v.map(text); // the order of groups means nothing
};
const same = (a, b, field) => JSON.stringify(plain(a, field)) === JSON.stringify(plain(b, field));
const blank = (v) => v == null || (Array.isArray(v) ? !v.length : text(v) === '');

/** Fields of one topic (or of the strategy text) that differ, as readable old → new. */
function fieldChanges(fields, a, b, groupName) {
  return fields.filter(([f]) => !(blank(a[f]) && blank(b[f])) && !same(a[f], b[f], f))
    .map(([f, label]) => ({ field: f, label, from: shown(f, a[f], groupName), to: shown(f, b[f], groupName) }));
}

/**
 * Draft against the version in effect. SEO-OPS never deletes a topic: one that a draft leaves out is kept as paused,
 * so "loại" is a topic in effect that would stop being used.
 */
export function compareStrategy(active, draft, groupName = () => null) {
  const am = new Map(topicsOf(active).map((d) => [topicKey(d), d]));
  const dm = new Map(topicsOf(draft).map((d) => [topicKey(d), d]));
  const rows = [];
  for (const [key, a] of am) {
    const b = dm.get(key);
    const was = (a.status || 'active') === 'active';
    if (!b) { rows.push({ key, topic: a, kind: was ? 'removed' : 'same', fields: [] }); continue; }
    const now = (b.status || 'active') === 'active';
    const fields = fieldChanges(TOPIC_FIELDS, a, b, groupName);
    const kind = was && !now ? 'removed' : !was && now ? 'resumed' : fields.length ? 'changed' : 'same';
    rows.push({ key, topic: b, kind, fields, was: a });
  }
  for (const [key, b] of dm) if (!am.has(key)) rows.push({ key, topic: b, kind: 'added', fields: [] });
  const ab = (active && active.body) || {};
  const db = (draft && draft.body) || {};
  const texts = active && draft ? fieldChanges([...TEXT_FIELDS, ...LISTS, ...GROUPS, ...OFFICIAL], ab, db, groupName) : [];
  const ratio = active && draft && (active.new_article_ratio ?? null) !== (draft.new_article_ratio ?? null)
    ? [{ field: 'ratio', label: 'Tỷ lệ bài mới', from: ratioText(active.new_article_ratio), to: ratioText(draft.new_article_ratio) }] : [];
  const count = { same: 0, added: 0, changed: 0, removed: 0, resumed: 0 };
  for (const r of rows) count[r.kind] += 1;
  const general = [...texts, ...ratio];
  return { rows, general, count, changes: rows.length - count.same + general.length };
}
export const CHANGE = { added: ['Thêm', 'info'], changed: ['Sửa', 'warn'], removed: ['Loại', 'err'], resumed: ['Dùng lại', 'info'], same: ['Giữ nguyên', ''] };
export const ratioText = (v) => (v == null ? 'Chưa đặt' : `${v}% bài mới, ${100 - v}% bài cũ`);

/** "thêm 1, sửa 2 chủ đề": only what changed. */
export function changeText(diff) {
  const c = diff.count;
  const parts = [[c.added, 'thêm'], [c.changed, 'sửa'], [c.removed, 'loại'], [c.resumed, 'dùng lại']].filter(([n]) => n).map(([n, l]) => `${l} ${n}`);
  return [parts.length ? `${parts.join(', ')} chủ đề` : null, diff.general.length ? `đổi ${diff.general.length} mục nội dung chung` : null].filter(Boolean).join('; ');
}

// ───────────── Websites ─────────────

/** Knowledge groups of the cluster, from the first websites that returned the catalog. */
export function groupCatalog(statuses) {
  const out = new Map();
  for (const s of statuses) {
    const c = s && ((s.strategy_init && s.strategy_init.skill_catalog) || (s.industry_init && s.industry_init.skill_catalog));
    for (const n of list(c && c.active && c.active.nodes)) if (n && n.id && !out.has(String(n.id))) out.set(String(n.id), text(n.name) || null);
  }
  return out;
}

const loadOf = (e) => (!e || (e.status === 'loading' && e.data == null) ? 'loading' : e.data == null ? 'error' : null);

/**
 * One row per website; a website that failed to load says so and changes nothing for the others.
 * @param sites [{ site_id, domain }] · strategies / statuses: site_id → store entry · directions: site_id → directionRows row
 */
export function siteRows({ sites, strategies, statuses, directions = {} }) {
  const catalog = groupCatalog(Object.values(statuses).map((e) => e && e.data));
  const name = (id) => catalog.get(String(id)) || null;
  return sites.map((s) => {
    const id = Number(s.site_id);
    const e = strategies[id];
    const st = statuses[id];
    const dir = directions[id] || null;
    const load = loadOf(e);
    const status = (st && st.data) || null;
    const si = (status && status.strategy_init) || {};
    const active = (e && e.data && e.data.active) || null;
    const raw = (e && e.data && e.data.draft) || null;
    const legacy = !!raw && (isLegacyDraft(raw) || !!(status && status.strategy && status.strategy.draft_legacy));
    const draft = raw && (!active || raw.version !== active.version) ? raw : null;
    // SEO-OPS says a draft is empty also when topics were added after it was made: it must not read as "removes them".
    const closable = !!(active && draft && draft.has_changes === false);
    const diff = active && draft && !legacy ? compareStrategy(active, closable ? active : draft, name) : null;
    const proposals = list(si.proposed_additions && si.proposed_additions.new).filter((d) => d && d.name);
    const first = !active && si.state !== 'confirmed' ? list(si.draft && si.draft.directions).filter((d) => d && d.name && d.selected !== false) : [];
    const row = {
      siteId: id, domain: s.domain, load, message: e && e.message, kind: e && e.kind,
      stale: !load && e.status === 'error' ? e.message || 'Lỗi tải' : null,
      rereading: !load && e.status === 'loading',
      statusLoad: loadOf(st), status, active, draft, legacy, diff, closable, history: list(e && e.data && e.data.history),
      topics: inUse(active), pausedTopics: paused(active), proposals, first,
      direction: dir ? text(dir.confirmed_direction) : null, directionKnown: !!dir,
      gate: status ? expansionGate(status) : null,
    };
    row.state = siteState(row);
    return row;
  });
}

function siteState(r) {
  if (r.load) return r.load;
  if (!r.active) return r.first.length ? 'first_review' : r.draft && !r.legacy ? 'review' : 'none';
  if (r.diff && r.diff.changes) return 'review';
  if (r.proposals.length) return 'proposals';
  return r.draft && !r.legacy ? 'draft_same' : 'ok';
}
export const waiting = (r) => r.state === 'review' || r.state === 'first_review';

/** What the draft column says and the one action of the row. */
export function siteTask(r) {
  const v = r.draft ? r.draft.version : null;
  switch (r.state) {
    case 'loading': return { text: 'Đang tải', tone: 'none' };
    case 'error': return { text: 'Chưa đọc được', tone: 'bad' };
    case 'first_review': return { text: `${r.first.length} chủ đề đầu tiên chờ duyệt`, tone: '', label: 'Xem và duyệt', screen: 'initial', primary: true };
    case 'none': return { text: r.legacy ? 'Chỉ có bản nháp theo cách làm cũ' : 'Chưa có chiến lược', tone: 'none', label: 'Tạo chủ đề đầu tiên', screen: 'initial', primary: true };
    case 'review': return { text: `Bản nháp v${v} chờ duyệt${r.diff ? `: ${changeText(r.diff)}` : ''}`, tone: '', label: 'Xem và duyệt', screen: 'compare', primary: true };
    case 'proposals': return { text: `${r.proposals.length} chủ đề Agent đề xuất thêm`, tone: '', label: 'Xem đề xuất', screen: 'expand', primary: true };
    case 'draft_same': return { text: `Bản nháp v${v} không có thay đổi`, tone: 'none', label: 'Xem chiến lược', screen: 'site' };
    default: return { text: r.legacy ? 'Có bản nháp theo cách làm cũ' : 'Không có bản nháp', tone: 'none', label: 'Xem chiến lược', screen: 'site' };
  }
}

export const SITE_FILTERS = {
  active: { label: 'có chiến lược đang dùng', test: (r) => !!r.active },
  waiting: { label: 'chờ duyệt', test: waiting },
  none: { label: 'chưa có chiến lược', test: (r) => !r.load && !r.active },
  error: { label: 'chưa đọc được', test: (r) => r.state === 'error' },
};

/** Numbers of the overview. unread > 0: they cover only the websites that were read. */
export function clusterStats(rows) {
  const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
  return {
    sites: rows.length,
    unread: rows.filter((r) => r.load).length,
    failed: rows.filter((r) => r.state === 'error').length,
    active: rows.filter((r) => r.active).length,
    topics: sum((r) => r.topics.length),
    paused: sum((r) => r.pausedTopics.length),
    proposals: sum((r) => r.proposals.length),
    waiting: rows.filter(waiting).length,
    none: rows.filter(SITE_FILTERS.none.test).length,
  };
}

/** The one thing to do next, in the order the work is done: approve, decide proposals, create what is missing. */
export function nextTask(rows, directionsOk) {
  const of = (state) => rows.filter((r) => r.state === state);
  const pick = (id, found, title, body, label, screen) => ({ id, title, text: body, label, screen, siteId: found[0].siteId, count: found.length, sites: found.map((r) => r.domain) });
  const review = rows.filter(waiting);
  if (review.length) return pick('review', review, `${review.length} website chờ bạn duyệt chiến lược`, `Bắt đầu với ${review[0].domain}: ${siteTask(review[0]).text.toLowerCase()}.`, 'Xem và duyệt', siteTask(review[0]).screen);
  const more = of('proposals');
  if (more.length) return pick('proposals', more, `${more.reduce((n, r) => n + r.proposals.length, 0)} chủ đề Agent đề xuất thêm chờ bạn quyết định`, `Của ${more.map((r) => r.domain).join(', ')}.`, 'Xem đề xuất', 'expand');
  const none = of('none');
  if (none.length && directionsOk === false) return { id: 'direction', title: `${none.length} website chưa có chiến lược`, text: 'Cần xác nhận định hướng của cả nhóm website trước khi tạo chủ đề.', label: 'Mở định hướng website', module: 'website-strategy', count: none.length, sites: none.map((r) => r.domain) };
  if (none.length) return pick('none', none, `${none.length} website chưa có chiến lược`, `Bắt đầu với ${none[0].domain}. Agent đề xuất chủ đề, bạn xem rồi mới duyệt.`, 'Tạo chủ đề đầu tiên', 'initial');
  if (!rows.length || rows.some((r) => r.load)) return null;
  return { id: 'done', title: 'Không có việc nào đang chờ', text: 'Tất cả website đang dùng bản đã duyệt. Bước tiếp theo là kho từ khóa.', label: 'Mở kho từ khóa', module: 'foundation', count: 0, sites: [] };
}

// ───────────── Knowledge groups × websites ─────────────

export const NO_GROUP = 'none';
export const UNNAMED = 'unnamed';

/** Group keys of a topic: its groups by name; groups whose name is not in the catalog are one row, never a raw id. */
export function groupKeys(d, catalog) {
  const ids = [...new Set(list(d.skill_node_ids).map(String).filter(Boolean))];
  if (!ids.length) return [NO_GROUP];
  return [...new Set(ids.map((id) => (catalog.get(id) ? id : UNNAMED)))];
}
export const groupLabel = (key, catalog) => (key === NO_GROUP ? 'Chưa gắn nhóm kiến thức' : key === UNNAMED ? 'Nhóm không còn trong kiến thức ngành' : catalog.get(key) || 'Nhóm chưa rõ tên');

/**
 * Topics in effect per knowledge group and website. A topic linked to several groups is counted in each of them, so the
 * cells add up to more than the topics. A website that was not read has null cells, never 0.
 */
export function topicMatrix(rows, catalog) {
  const map = new Map();
  const at = (key) => { if (!map.has(key)) map.set(key, { key, label: groupLabel(key, catalog), cells: {}, names: {} }); return map.get(key); };
  for (const r of rows) for (const d of r.topics) for (const key of groupKeys(d, catalog)) {
    const g = at(key);
    g.cells[r.siteId] = (g.cells[r.siteId] || 0) + 1;
    (g.names[r.siteId] = g.names[r.siteId] || []).push(d.name);
  }
  const special = (g) => (g.key === NO_GROUP || g.key === UNNAMED ? 1 : 0);
  const groups = [...map.values()].map((g) => ({ ...g, total: Object.values(g.cells).reduce((a, b) => a + b, 0), sites: Object.keys(g.cells).length }))
    .sort((a, b) => special(a) - special(b) || b.sites - a.sites || b.total - a.total || a.label.localeCompare(b.label, 'vi'));
  for (const g of groups) for (const r of rows) if (g.cells[r.siteId] == null) g.cells[r.siteId] = r.load ? null : 0;
  const named = groups.filter((g) => !special(g));
  return {
    groups,
    named: named.length,
    catalogSize: catalog.size,
    shared: named.filter((g) => g.sites > 1).length,
    empty: [...catalog.entries()].filter(([id]) => !map.has(id)).map(([id, n]) => ({ key: id, label: n || 'Nhóm chưa rõ tên' })),
    // Without one named group the table would be a single row: the topics per website are shown instead.
    usable: named.length > 0,
  };
}

// ───────────── Topics of all websites ─────────────

export const TOPIC_STATES = { active: ['Đang dùng', 'ok'], paused: ['Tạm dừng', ''], proposal: ['Đề xuất, chưa dùng', 'warn'] };

export function allTopics(rows, catalog) {
  const item = (r, d, kind) => ({ uid: `${r.siteId}/${kind}/${topicKey(d)}`, siteId: r.siteId, domain: r.domain, kind, d, groups: groupKeys(d, catalog).filter((k) => k !== NO_GROUP).map((key) => ({ key, label: groupLabel(key, catalog) })), keys: groupKeys(d, catalog) });
  return rows.flatMap((r) => [...r.topics.map((d) => item(r, d, 'active')), ...r.pausedTopics.map((d) => item(r, d, 'paused')), ...r.proposals.map((d) => item(r, d, 'proposal'))]);
}

export function filterTopics(items, { kind = 'active', siteId = '', group = '', objective = '', q = '' } = {}) {
  const needle = text(q).toLowerCase();
  return items.filter((t) => (!kind || t.kind === kind) && (!siteId || t.siteId === Number(siteId)) && (!group || t.keys.includes(group)) && (!objective || text(t.d.objective).toLowerCase() === objective.toLowerCase())
    && (!needle || [t.d.name, t.d.goal, t.d.audience, t.d.content_scope, t.domain, ...t.groups.map((g) => g.label), ...list(t.d.keywords_hint)].join('\n').toLowerCase().includes(needle)));
}

/** Other websites with topics in effect in one of the groups of this topic. A fact for the reader, not a conflict. */
export function alsoIn(item, items) {
  const out = new Map();
  for (const t of items) {
    if (t.kind !== 'active' || t.siteId === item.siteId || !t.groups.some((g) => item.keys.includes(g.key))) continue;
    out.set(t.siteId, { siteId: t.siteId, domain: t.domain, count: ((out.get(t.siteId) || {}).count || 0) + 1 });
  }
  return [...out.values()].sort((a, b) => b.count - a.count);
}

// ───────────── Editing ─────────────

export const emptyTopic = () => ({ name: '', goal: '', objective: '', audience: '', content_scope: '', limits: '', focus: '', keywords_hint: [], supports_product: false, status: 'active' });
export const toList = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]+/)).map(text).filter(Boolean);
export const listText = (v) => (Array.isArray(v) ? v.join(', ') : v || '');

/** Company facts come from the website configuration when it was read, else from the version being edited. */
export function officialFields(site, body = {}) {
  const sc = site || {};
  const id = sc.identity || {};
  const company = sc.company || id.company_short_identity || id.brand || id.site_title || null;
  const about = sc.short_description || id.short_description || (sc.writing_context && sc.writing_context.business_summary) || null;
  return {
    business_profile: [company, about].filter(Boolean).join('. ').trim() || body.business_profile || '',
    industry: sc.industry || id.industry_context_key || id.website_type_label || body.industry || '',
    products_services: sc.products_services || body.products_services || '',
  };
}

/** Editable copy of a version. */
export function draftForm(rev) {
  const b = (rev && rev.body) || {};
  return {
    ...Object.fromEntries(TEXT_FIELDS.map(([k]) => [k, b[k] || ''])),
    core_topics: listText(b.core_topics), support_topics: listText(b.support_topics),
    directions: topicsOf(rev).map((d) => ({ ...d })),
  };
}

/** The body sent to SEO-OPS: everything the form does not show is carried over from the version it started from. */
export function draftBody(form, base, site = null) {
  const b = (base && base.body) || {};
  return {
    ...officialFields(site, b),
    ...Object.fromEntries(TEXT_FIELDS.map(([k]) => [k, form[k]])),
    foundation_summary: b.foundation_summary || '',
    core_topics: toList(form.core_topics), support_topics: toList(form.support_topics),
    directions: form.directions.filter((d) => text(d.name)),
    skill_node_ids: b.skill_node_ids || [],
    skill_node_reasons: b.skill_node_reasons || [],
  };
}

/** First topics: what is saved or approved, with the groups of the chosen topics. */
export function firstTopicsPayload(topics, draft) {
  const ids = [...new Set(topics.filter((d) => d.selected !== false).flatMap((d) => list(d.skill_node_ids).map(String)))];
  return { directions: topics, skill_node_ids: ids, skill_node_reasons: (draft && draft.skill_node_reasons) || [] };
}
