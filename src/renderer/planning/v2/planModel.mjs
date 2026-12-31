/**
 * Read model of the Planning screens. Pure functions over what SEO-OPS answers; nothing is stored or guessed here.
 * One definition of every count: an article of the plan is in exactly one stage, so the five numbers on the overview add
 * up to the plan and equal the rows the list shows.
 */
import { cleanText, noteText } from '../master-dashboard.mjs';
import { countStages, handoffRows, itemsOf, linkId, workIndex } from '../plan-flow.mjs';

export const KIND = { new: 'Viết mới', rewrite: 'Viết lại' };
export const STAGES = [
  { id: 'missing', label: 'Chưa có Idea', color: '#c3c8d9' },
  { id: 'review', label: 'Chờ duyệt', color: '#d99a1f' },
  { id: 'approved', label: 'Chờ giao', color: '#4459dd' },
  { id: 'handed', label: 'Đã giao', color: '#149a7e' },
];
export const STAGE_TEXT = { missing: 'Chưa có Idea', review: 'Chờ duyệt', approved: 'Chờ giao', handed: 'Đã giao', excluded: 'Đã loại', quarantined: 'Cách ly', failed: 'Lỗi chuyển' };
export const STAGE_TONE = { missing: '', review: 'warn', approved: 'info', handed: 'ok', excluded: '', quarantined: '', failed: 'err' };
/** Why an article cannot be handed over even with an approved Idea. */
export const HOLD = {
  decision: 'Trùng chủ đề giữa các website, chờ quyết định', held: 'Tạm giữ vì trùng chủ đề với website khác', unplaced: 'Chưa có nhân viên còn năng lực',
  keyword_open_task: 'Từ khóa đã có bài đang làm trên website này', article_open_task: 'Bài này đang được làm ở một mục khác',
};
export const LINK_REJECT = { target_not_available: 'trang đích không còn xuất bản trên website này', self_link: 'bài không tự liên kết tới chính nó', duplicate_target_url: 'trang đích bị trùng', too_many_links: 'tối đa 5 liên kết mỗi bài' };
export const MAX_LINKS = 5;

export const PHASE = {
  none: ['Chưa có kế hoạch', 'none'], analyzing: ['Đang phân tích', ''], review: ['Chờ bạn duyệt', ''], deploying: ['Đang triển khai', 'ok'],
  completed: ['Đã kết thúc kỳ', 'none'], cancelled: ['Đã hủy', 'none'], superseded: ['Đã được thay thế', 'none'], legacy: ['Phiên cũ', 'none'],
};
export const WITH_WORK_PLAN = ['review', 'deploying'];

export const shiftMonth = (month, by) => {
  const [y, m] = String(month).split('-').map(Number);
  const at = y * 12 + (m - 1) + by;
  return Math.floor(at / 12) + '-' + String((at % 12) + 1).padStart(2, '0');
};
export function monthsOf(session) {
  if (!session || !session.period_start) return [];
  const out = [];
  for (let m = session.period_start; m <= (session.period_end || session.period_start) && out.length < 24; m = shiftMonth(m, 1)) out.push(m);
  return out;
}
/** "2027-01" → "01/2027", several months → "01/2027 – 03/2027". */
export function periodText(session) {
  const f = (m) => { const [y, mm] = String(m || '').split('-'); return mm ? mm + '/' + y : '—'; };
  if (!session) return '—';
  return session.period_end && session.period_end !== session.period_start ? f(session.period_start) + ' – ' + f(session.period_end) : f(session.period_start);
}

/** Why nothing of this plan can be changed, in the words shown to the Manager. Empty: the plan is open. */
export function readOnlyWhy(board) {
  if (!board || !board.session) return '';
  const e = board.session.eligibility;
  if (e && e.eligible === false) return 'Kế hoạch này chỉ để xem: được tạo khi Prepare chưa hoàn tất.';
  return { completed: 'Kế hoạch đã kết thúc kỳ, chỉ xem.', cancelled: 'Kế hoạch đã hủy, chỉ xem.', superseded: 'Kế hoạch đã được thay thế, chỉ xem.' }[board.phase] || '';
}
export const prepareBlocked = (board) => !!(board && board.prepare && board.prepare.ready === false);

const live = (i) => i.stage !== 'excluded' && i.stage !== 'quarantined';
/** Articles per stage of a list; a failed transfer still waits for the hand-over. The four stages add up to `total`. */
export function stageCounts(items) {
  const c = countStages(items);
  return { missing: c.missing, review: c.review, approved: c.approved + c.failed, handed: c.handed, total: c.active, out: c.excluded + c.quarantined };
}

/** One row per website that has articles, most work first. */
export function siteRows(plans, sites) {
  return (sites || []).map((s) => ({ siteId: Number(s.id), domain: s.domain, ...stageCounts(itemsOf(plans, s.id)) })).sort((a, b) => b.total - a.total || a.domain.localeCompare(b.domain));
}

export const originalOf = (it) => { const o = it.original || {}; return it.kind === 'rewrite' ? o.title || 'Bài ' + (it.object_id || it.ref) : o.phrase || o.title || it.ref; };
export const titleOf = (it) => (it.stage === 'missing' ? originalOf(it) : (it.proposal || {}).title || originalOf(it));
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

/** Every article of the plan with the employee and what keeps it from being handed over. */
export function articleRows(plans, workPlan) {
  const work = workIndex(workPlan);
  const open = new Set(((workPlan && workPlan.exceptions) || []).filter((e) => e.severity === 'blocking' && (e.items || []).length && !e.decision).map((e) => e.key));
  const names = new Map(((workPlan && workPlan.writers) || []).map((w) => [Number(w.id), w.name]));
  return itemsOf(plans).map((it) => {
    const w = work.get(it.site_id + ':' + it.ref) || null;
    // An article handed over belongs to the employee of its Content Project, no longer to the draft.
    const own = it.handed_to || null;
    const staff = own ? Number(own.staff_id) : w ? Number(w.staff_id || w.writer_id || 0) : 0;
    const waits = ['missing', 'review', 'approved', 'failed'].includes(it.stage);
    const hold = !w || !waits ? '' : w.status !== 'planned' ? w.status : (w.exception_keys || []).some((k) => open.has(k)) ? 'decision' : HOLD[w.refusal] ? w.refusal : '';
    return { ...it, title: titleOf(it), work: w, staff, staffName: (own && own.staff_name) || names.get(staff) || '', hold };
  });
}

/** What a row says under its title: the keyword, or else the topic, when the title does not already say it. */
export function rowNote(it) {
  const said = fold(it.title);
  return [(it.proposal || {}).primary_keyword, it.stage === 'missing' ? '' : originalOf(it), it.cluster].find((t) => t && !said.includes(fold(t))) || '';
}
/** What waits for the Manager comes first, what is handed over last. */
const ORDER = { review: 0, failed: 1, approved: 1, missing: 2, handed: 3 };

export const NO_FILTER = { q: '', site: 0, stage: '', staff: 0, kind: '', type: '', hold: '' };
export function filterArticles(rows, f) {
  const q = fold(f.q).trim();
  return rows.filter((i) => (f.stage ? (f.stage === 'approved' ? ['approved', 'failed'].includes(i.stage) : i.stage === f.stage) : live(i))
    && (!f.site || Number(i.site_id) === Number(f.site)) && (!f.staff || i.staff === Number(f.staff)) && (!f.kind || i.kind === f.kind)
    && (!f.type || (i.content_type || 'unknown') === f.type) && (!f.hold || (f.hold === 'any' ? !!i.hold : i.hold === f.hold))
    && (!q || fold([i.title, originalOf(i), (i.proposal || {}).primary_keyword, i.cluster].join(' ')).includes(q)))
    .sort((a, b) => (ORDER[a.stage] ?? 4) - (ORDER[b.stage] ?? 4));
}
export const canPick = (i) => ['missing', 'review', 'approved', 'excluded'].includes(i.stage);

export const openDecisions = (workPlan) => ((workPlan && workPlan.exceptions) || []).filter((e) => e.decision_required && !e.decision);
/** What the staff draft of the month can hand over right now. */
export function handoffState(workPlan, siteId = 0) {
  const rows = handoffRows(workPlan, siteId);
  return { rows, ready: rows.reduce((a, r) => a + r.ready, 0), planned: rows.reduce((a, r) => a + r.planned, 0), staff: rows.filter((r) => r.ready > 0).length };
}

const n = (v) => Number(v || 0).toLocaleString('vi-VN');
/**
 * What waits for the Manager, in the order to do it. The first one is the next step of the screen, the others stay listed.
 * { key, title, text, label, go: [tab, screen, params] }
 */
export function todoList({ board, plans, workPlan }) {
  if (!board || !board.session || !plans || !WITH_WORK_PLAN.includes(board.phase)) return [];
  const c = stageCounts(itemsOf(plans));
  const out = [];
  if (board.phase === 'review') out.push({ key: 'approve', title: 'Kế hoạch chờ bạn duyệt', text: n((board.summary || {}).target) + ' bài cho ' + n((board.summary || {}).scope_sites || board.site_count) + ' website. Duyệt chỉ chốt số bài, chưa giao cho nhân viên.', label: 'Xem và duyệt', go: ['plan', 'allocation'] });
  const d = openDecisions(workPlan).length;
  if (d) out.push({ key: 'decide', title: n(d) + ' chủ đề trùng giữa các website', text: 'Chọn website phụ trách thì các bài này mới giao được.', label: 'Xem và quyết định', go: ['handoff', 'decide'] });
  if (c.review) out.push({ key: 'review', title: n(c.review) + ' Idea chờ bạn duyệt', text: 'Đọc và duyệt trong danh sách bài.', label: 'Duyệt Idea', go: ['items', 'main', { stage: 'review' }] });
  const h = handoffState(workPlan);
  if (board.phase === 'deploying' && h.ready) out.push({ key: 'handoff', title: n(h.ready) + ' bài sẵn sàng giao', text: 'Cho ' + n(h.staff) + ' nhân viên, theo bảng phân công tháng này.', label: 'Giao bài', go: ['handoff', 'main'] });
  if (c.missing) out.push({ key: 'missing', title: n(c.missing) + ' bài chưa có Idea', text: 'Agent viết Idea theo từng website, bạn duyệt sau.', label: 'Tạo Idea', go: ['items', 'main', { stage: 'missing' }] });
  const held = articleRows(plans, workPlan).filter((i) => ['approved', 'failed'].includes(i.stage) && i.hold && i.hold !== 'decision').length;
  if (held) out.push({ key: 'held', title: n(held) + ' bài đã duyệt nhưng chưa giao được', text: 'Lý do ghi ở từng bài.', label: 'Xem các bài', go: ['items', 'main', { stage: 'approved', hold: 'any' }] });
  return out;
}

/** Why the list is shorter than the target, and what was counted from outside it. Empty: they agree. */
export function targetNotes(board, plans) {
  if (!board || !board.session || !plans) return [];
  const target = Number((board.summary || {}).target || 0);
  const c = stageCounts(itemsOf(plans));
  const outside = board.progress ? Math.max(0, Number(board.progress.assigned || 0) - c.handed) : 0;
  const gap = target - c.total - outside;
  const out = [];
  if (gap > 0) out.push('Mục tiêu ' + n(target) + ' bài, danh sách hiện có ' + n(c.total + outside) + ' bài, còn thiếu ' + n(gap) + '.');
  if (outside > 0) out.push(n(outside) + ' bài giao từ kế hoạch lẻ cũng tính vào mục tiêu.');
  if (c.out > 0) out.push(n(c.out) + ' bài đã loại khỏi kế hoạch.');
  return out;
}

/** Agent text cleaned line by line, so its paragraphs and lists stay what they are. */
const byLine = (text, fn) => String(text || '').split('\n').map((l) => (l.trim() ? fn(l) : '')).join('\n').trim();
export const cleanNote = (text, domainOf) => byLine(text, (l) => cleanText(l, domainOf));
export const agentNote = (text, domainOf, adjusted) => byLine(text, (l) => noteText(l, domainOf, adjusted));

/** The first month that no approved plan covers, for a new plan; the plan's own month when it replaces one. */
export function startMonths(board) {
  const now = String((board && board.today) || '').slice(0, 7);
  return now ? Array.from({ length: Number((board && board.months_ahead) || 0) + 1 }, (_, i) => shiftMonth(now, i)) : [];
}
export const plansCovering = (board, from, to) => ((board && board.open_sessions) || []).filter((s) => s.phase === 'deploying' && s.period_start <= to && s.period_end >= from);
export function defaultMonth(board) {
  const all = startMonths(board);
  // Late in the month there is no time left to write for it; it can still be chosen.
  const list = Number(String((board && board.today) || '').slice(8, 10)) > 20 ? all.slice(1) : all;
  return list.find((m) => !plansCovering(board, m, m).length) || list[0] || all[0] || '';
}

/** Two sessions in the order they were made, so a difference always reads "after minus before". */
export const olderFirst = (rows, refs) => refs.map((r) => (rows || []).find((x) => x.session_ref === r)).filter(Boolean)
  .sort((a, b) => String(a.period_start).localeCompare(String(b.period_start)) || String(a.created_at).localeCompare(String(b.created_at)));

export const linksOf = (it) => (it.embed_links || []).filter((l) => linkId(l)).map((l) => ({ article_id: linkId(l), anchor: l.anchor || l.anchor_hint || '', title: l.target_title || l.target_url, url: l.target_url }));
export { countStages, itemsOf };
