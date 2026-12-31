/**
 * Topics that exchange websites (pure; no React, no Electron). Nothing here is saved: the exchanges are a list in the
 * order they were made, and the picture on the screen is always the versions in effect with that list played over them.
 * SEO-OPS plays the same list again when it saves and refuses all of it when one version is no longer the one shown.
 */
import { NO_GROUP, UNNAMED, groupKeys, groupLabel, topicMatrix, topicsOf } from './strategyModel.mjs';

export const MAX_SWAPS = 50;
export const SWAP_VIEW = { swaps: [], more: false, scroll: 0 };
const nameKey = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Why the topics of a website cannot be exchanged now, or null. act: what the person can do about it here. */
export function swapBlock(r) {
  if (r.load === 'error') return { id: 'error', text: 'Chưa đọc được chiến lược của website này.', act: 'retry' };
  if (r.load) return { id: 'loading', text: 'Đang tải.' };
  if (r.stale) return { id: 'stale', text: 'Lần đọc mới nhất bị lỗi, đang hiện dữ liệu trước đó.', act: 'retry' };
  if (!r.active) return { id: 'none', text: 'Chưa có chiến lược đang dùng.' };
  if (r.draft && !r.legacy && r.closable) return { id: 'draft', text: `Bản nháp v${r.draft.version} không có thay đổi. Đóng bản nháp để hoán đổi được.`, act: 'close' };
  if (r.draft && !r.legacy) return { id: 'draft', text: `Bản nháp v${r.draft.version} chưa duyệt. Duyệt trước, nếu không bản nháp sẽ đưa chủ đề cũ trở lại.`, act: 'review' };
  if (!r.topics.length) return { id: 'empty', text: 'Không có chủ đề nào đang dùng.' };
  return null;
}

/** Two topics of one website may not have the same name; paused topics count too. */
function sameName(row, topics, arriving, leavingId) {
  const all = [...topics, ...topicsOf(row.active).filter((d) => d.status === 'paused')];
  return all.some((d) => d.id !== leavingId && nameKey(d.name) === nameKey(arriving.name));
}

/** Checks one exchange against the picture on the screen (plan = replaySwaps). Returns { swap } or { error }. */
export function makeSwap(plan, a, b) {
  const x = plan.rows.find((r) => r.siteId === a.siteId);
  const y = plan.rows.find((r) => r.siteId === b.siteId);
  if (!x || !y) return { error: 'Không tìm thấy website của chủ đề.' };
  if (x === y) return { error: 'Hai chủ đề đang ở cùng một website. Thả lên chủ đề của website khác để hoán đổi.' };
  const block = [x, y].map((r) => [r, swapBlock(r)]).find(([, why]) => why);
  if (block) return { error: `Chưa hoán đổi được với ${block[0].domain}. ${block[1].text}` };
  const p = x.topics.find((d) => d.id === a.id);
  const q = y.topics.find((d) => d.id === b.id);
  if (!p || !q || !p.id || !q.id) return { error: 'Không tìm thấy một trong hai chủ đề trong bản đang dùng.' };
  for (const [row, inn, out] of [[y, p, q], [x, q, p]]) if (sameName(row, row.topics, inn, out.id)) return { error: `${row.domain} đã có chủ đề tên “${inn.name}”. Đổi tên một trong hai chủ đề trước.` };
  if (plan.swaps.length >= MAX_SWAPS) return { error: `Mỗi lần duyệt được tối đa ${MAX_SWAPS} lượt. Duyệt các lượt này trước.` };
  return { swap: { site_a: x.siteId, topic_a: p.id, name_a: p.name, site_b: y.siteId, topic_b: q.id, name_b: q.name } };
}

/**
 * The websites as they would be after the exchanges. The two topics take each other's place, so no website gains or loses
 * one. An exchange that no longer fits what SEO-OPS returned (somebody changed a topic, a draft appeared) is skipped and
 * says why; it has to be undone before anything can be approved.
 */
export function replaySwaps(rows, swaps) {
  const next = new Map(rows.map((r) => [r.siteId, { ...r, topics: [...r.topics] }]));
  const played = swaps.map((s, i) => {
    const x = next.get(s.site_a);
    const y = next.get(s.site_b);
    const later = swaps.slice(i + 1).findIndex((t) => [t.topic_a, t.topic_b].some((id) => id === s.topic_a || id === s.topic_b));
    const row = { ...s, n: i + 1, domain_a: x ? x.domain : '', domain_b: y ? y.domain : '', usedBy: later < 0 ? null : i + 2 + later, broken: null };
    if (!x || !y) return { ...row, broken: 'Website không còn trong nhóm đang xem.' };
    const why = [x, y].map((r) => [r, swapBlock(r)]).find(([, w]) => w);
    if (why) return { ...row, broken: `${why[0].domain}: ${why[1].text}` };
    const p = x.topics.findIndex((d) => d.id === s.topic_a);
    const q = y.topics.findIndex((d) => d.id === s.topic_b);
    if (p < 0 || q < 0) return { ...row, broken: `“${p < 0 ? s.name_a : s.name_b}” không còn trong các chủ đề đang dùng của ${p < 0 ? x.domain : y.domain}.` };
    [x.topics[p], y.topics[q]] = [y.topics[q], x.topics[p]];
    return row;
  });
  const home = new Map();
  for (const r of rows) for (const d of r.topics) if (d.id) home.set(d.id, r);
  const moves = [];
  for (const r of next.values()) for (const d of r.topics) { const from = d.id && home.get(d.id); if (from && from.siteId !== r.siteId) moves.push({ id: d.id, name: d.name, d, from: from.siteId, to: r.siteId, fromDomain: from.domain, toDomain: r.domain }); }
  return { rows: [...next.values()], swaps: played, moves, moved: new Map(moves.map((m) => [m.id, m])), broken: played.filter((s) => s.broken).length };
}

/** What the check and the save send: the list in order and the version of every website shown here. */
export function swapRequest(plan) {
  if (!plan.moves.length || plan.broken) return null;
  const ids = [...new Set(plan.swaps.flatMap((s) => [s.site_a, s.site_b]))].sort((a, b) => a - b);
  return {
    swaps: plan.swaps.map(({ site_a, topic_a, site_b, topic_b }) => ({ site_a, topic_a, site_b, topic_b })), // eslint-disable-line camelcase
    versions: ids.map((id) => ({ site_id: id, version: plan.rows.find((r) => r.siteId === id).active.version })),
  };
}

/** The matrix after the exchanges, rows in the order of the one in effect, each cell with its difference. */
export function swapMatrix(rows, planned, catalog) {
  const base = topicMatrix(rows, catalog);
  const after = topicMatrix(planned, catalog);
  const at = new Map(base.groups.map((g, i) => [g.key, i]));
  const groups = after.groups.map((g) => {
    const was = base.groups[at.get(g.key)];
    const delta = Object.fromEntries(Object.keys(g.cells).map((id) => [id, g.cells[id] == null || !was ? 0 : g.cells[id] - (was.cells[id] || 0)]));
    return { ...g, delta, changed: Object.values(delta).some((n) => n !== 0) };
  }).sort((a, b) => at.get(a.key) - at.get(b.key));
  return { ...after, groups, base };
}

/** Knowledge groups a topic brings to its new website or leaves uncovered at the old one. */
export function groupNotes(move, m, catalog) {
  const row = new Map(m.groups.map((g) => [g.key, g]));
  const keys = groupKeys(move.d, catalog).filter((k) => k !== NO_GROUP && k !== UNNAMED);
  const names = (list) => list.map((k) => groupLabel(k, catalog)).join(', ');
  const cell = (k, id) => (row.get(k) ? row.get(k).cells[id] : 0);
  const was = (k, id) => cell(k, id) - (row.get(k) ? row.get(k).delta[id] : 0);
  const fresh = keys.filter((k) => was(k, move.to) === 0);
  const lost = keys.filter((k) => cell(k, move.from) === 0);
  return [
    ...(fresh.length ? [{ code: 'group_new', message: `Nhóm mới với ${move.toDomain}: ${names(fresh)}.` }] : []),
    ...(lost.length ? [{ code: 'group_lost', message: `${move.fromDomain} không còn chủ đề nào thuộc nhóm ${names(lost)}.` }] : []),
  ];
}

/** Each topic that ends on another website is explained once, under the last exchange that used it. */
export function notesBySwap(plan, m, catalog, checked = []) {
  const out = plan.swaps.map(() => []);
  const server = new Map(checked.map((x) => [x.topic_id, x.warnings || []]));
  for (const move of plan.moves) {
    const last = plan.swaps.findLastIndex((s) => !s.broken && (s.topic_a === move.id || s.topic_b === move.id));
    const notes = [...(server.get(move.id) || []), ...groupNotes(move, m, catalog)];
    if (last >= 0 && notes.length) out[last].push({ id: move.id, name: move.name, notes });
  }
  return out;
}
/** Information, not a reason to stop: shown without the warning colour. */
export const QUIET_NOTES = ['keywords_stay', 'group_new', 'group_lost'];
