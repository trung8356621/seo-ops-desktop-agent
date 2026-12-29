/**
 * Read model of the "Kế hoạch tổng quan" dashboard. Pure functions over data the screen already has: the session board,
 * the GSC bundle of the overview, the child plans and the draft staff plan. No Agent call, no stored copy.
 *
 * Numbers always come from the current plan. The Agent's texts are shortened for reading only: internal references and
 * statements about an allocation that was changed later are left out here and stay complete in "Xuất báo cáo".
 */
import { contentMix, countStages, itemsOf } from './plan-flow.mjs';
import { performanceUsable } from './seo-intelligence.mjs';

const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const n = (v) => nf.format(Number(v || 0));

// ------------------------------------------------------------------ texts of the Agent

const TOKEN = '(?:mrs_[a-z0-9]+|[a-z0-9]+(?:_[a-z0-9]+)+(?:\\/[a-z0-9_]+)*)';
const EVIDENCE = '\\b(?:verified_fact|inference|assumption)\\b(?:\\s*[—–/-]\\s*' + TOKEN + ')*';
const RE_EVIDENCE_PARENS = new RegExp('\\s*\\([^()]*(?:' + EVIDENCE + '|mrs_[a-z0-9]+)[^()]*\\)', 'gi');
const RE_EVIDENCE_BASIS = new RegExp('(dựa trên\\s+)' + EVIDENCE, 'gi');
const RE_EVIDENCE = new RegExp('(?:theo\\s+)?' + EVIDENCE, 'gi');
const RE_REF = /\b(?:mrs|fnd|ps|cp|dir|ctx|prun)_[a-z0-9]{6,}\b|\b(?:wd|ms|kf|mr|gsc|inv):[\w:.-]+/gi;

/** Agent text without internal references; "site 3" becomes the domain. */
export function cleanText(text, domainOf = () => null) {
  const name = (id) => domainOf(Number(id)) || 'website ' + id;
  return String(text || '')
    .replace(RE_EVIDENCE_PARENS, '')
    .replace(RE_EVIDENCE_BASIS, '$1Market Research')
    .replace(RE_EVIDENCE, '')
    .replace(RE_REF, '')
    .replace(/\s*\([^()]*\w+=\w+[^()]*\)/g, '')
    .replace(/\s*\(site \d+\)/gi, '')
    .replace(/\bcác site \d+\s*[–-]\s*\d+/gi, 'các website')
    .replace(/\b(?:các )?site (\d+(?:\s*,\s*\d+)*(?:\s*(?:,|và)\s*\d+)?)(?![\d.,]*\d|%)/gi, (_, list) => {
      return list.match(/\d+/g).map(name).join(', ');
    })
    .replace(/(^|[^e] )directions?\b/g, '$1định hướng')
    .replace(/\binventory\b/g, 'kho bài')
    .replace(/\bdeclining\b/g, 'đang giảm')
    .replace(/\bcannibalization\b/g, 'tự cạnh tranh')
    .replace(/\bMR\b/g, 'Market Research')
    .replace(/\bsites?\b/g, 'website')
    .replace(/\bSites?\b/g, 'Website')
    .replace(/\btháng (\d{4})-(\d{2})\b/g, 'tháng $2/$1')
    .replace(/\s+([,;:.])/g, '$1')
    .replace(/([.;])\s*[,:]\s*(\p{Ll})/gu, (_, end, c) => end + ' ' + (end === '.' ? c.toUpperCase() : c))
    .replace(/([:;,])(?:\s*[:;,])+/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Split outside parentheses. */
function splitTop(text, sep) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of String(text || '')) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  return [...out, cur].map((s) => s.trim()).filter(Boolean);
}
const sentences = (text) => String(text || '').split(/(?<=[.!?])\s+(?=\p{Lu})/u).filter(Boolean);
const upper = (s) => (/^[\w-]+\.(com|net|vn|org)/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1));
const bare = (s) => s.replace(/\s*\([^()]*\)/g, '').replace(/[.;,:\s]+$/, '');

const METRIC_DUMP = /:?\s*(?:duy trì |đạt )?[\d.,]*\d clicks\/[\d.,]*\d impressions(?: 12 tháng)?(?:, CTR [\d.,]*\d%)?(?:, vị trí(?: trung bình)? [\d.,]*\d)?/gi;
const ONLY_METRICS = /^(12 tháng|metrics hiện tại)|CTR hiện tại|có vị trí [\d,]+$/i;
/** Four or more domains in a row say less than their number. */
const shortLists = (s) => s.replace(/[\w-]+\.(?:com|net|vn|org)(?:(?:, | và )[\w-]+\.(?:com|net|vn|org)){3,}/g, (list) => list.split(/, | và /).length + ' website');
const ALLOCATION = /trọng số|\bweight\b|tỷ trọng|số bài mới\/viết lại/i;

/** One short line of an Agent statement, or null when it only repeats metrics the table shows with current numbers. */
export function headline(text, max = 120) {
  const clauses = sentences(text).flatMap((s) => splitTop(s, ';')).filter((c) => !ONLY_METRICS.test(c.replace(/\.$/, '')));
  if (!clauses.length) return null;
  const subject = (clauses[0].match(/^[\w-]+\.(?:com|net|vn|org)/) || [''])[0];
  let line = '';
  for (const c of clauses) {
    const s = shortLists(bare(c.replace(METRIC_DUMP, '')));
    if (!s || s === subject) continue;
    if (/^[\w-]+\.(?:com|net|vn|org)$/.test(s)) continue;
    line = subject && !s.startsWith(subject) ? subject + ' ' + s.replace(/^[,\s]*(?:website này|website|site)\s+/i, '').replace(/^[,\s]+/, '') : s;
    break;
  }
  if (!line) return null;
  if (line.length > max) {
    const head = splitTop(line, ':')[0];
    if (head.length >= 25 && head.length <= max) line = head;
    else {
      const cut = line.slice(0, max);
      const at = Math.max(cut.lastIndexOf(', '), cut.lastIndexOf(': '));
      line = at >= 50 ? cut.slice(0, at) : cut.slice(0, cut.lastIndexOf(' ')) + '…';
    }
  }
  return upper(line.replace(/^(?:Rủi ro|Tín hiệu)\s+/, '')); // the card already carries that word
}

/** Strengths, weaknesses, opportunities, risks: short lines first, the whole cleaned text on demand. */
export function insights(items, domainOf, limit = 3) {
  const rows = (items || []).map((t) => {
    const full = cleanText(t, domainOf);
    return { full, short: headline(full) };
  }).filter((r) => r.full);
  const main = rows.filter((r) => r.short);
  return { top: main.slice(0, limit), all: rows, more: rows.length - Math.min(limit, main.length) };
}

/** Text of a horizon → goal and main actions. A goal that states article counts is replaced by the current plan. */
export function horizon(text, domainOf, currentGoal = '') {
  const parts = splitTop(shortLists(cleanText(text, domainOf)), ';');
  if (!parts.length) return null;
  const [head, ...rest] = splitTop(parts[0], ':');
  const goal = currentGoal && /\d+\s*bài/.test(head) ? currentGoal : upper(bare(head));
  const actions = [rest.join(': '), ...parts.slice(1)].map(bare).filter(Boolean);
  return { goal, actions: actions.map((a) => upper(a.length > 170 ? a.slice(0, a.lastIndexOf(' ', 170)) + '…' : a)).slice(0, 4) };
}

/** Revisions made after the Agent's analysis: its statements about shares then describe an older version. */
export function adjustments(session) {
  const history = (session && session.history) || [];
  const at = history.map((h) => /^Agent phân tích/.test(h.change_reason || '')).lastIndexOf(true);
  return { analysis: at < 0 ? null : history[at], changes: at < 0 ? [] : history.slice(at + 1) };
}

/** Role and reason of one website, without metrics (the table has them) and without a share that no longer applies. */
export function siteDetail(row, domainOf, adjusted) {
  const clauses = (t) => sentences(cleanText(t, domainOf)).flatMap((s) => splitTop(s, ';')).map((s) => s.replace(METRIC_DUMP, '').replace(/[.;,:\s]+$/, '').trim()).filter(Boolean);
  const reasons = clauses(row.reason).filter((c) => !ONLY_METRICS.test(c));
  const kept = adjusted ? reasons.filter((c) => !ALLOCATION.test(c)) : reasons;
  return { role: clauses(row.direction).map(upper), reason: kept.map(upper), hidden: reasons.length - kept.length };
}

/** Cleaned full text of a long note, without the outdated allocation sentences. */
export function noteText(text, domainOf, adjusted) {
  return sentences(cleanText(text, domainOf)).filter((s) => !adjusted || !ALLOCATION.test(s)).join(' ');
}

// ------------------------------------------------------------------ numbers

export const TREND = {
  up: ['Tăng', 'pill-ok', '▲'], down: ['Giảm', 'pill-danger', '▼'], flat: ['Ổn định', '', '■'], small: ['Nền nhỏ', '', '•'], none: ['Chưa đủ dữ liệu', '', '•'],
};
const STEP = 10; // a change below 10 % is not called a trend
const SMALL = 50; // clicks in three months: below this a percentage says nothing

const change = (now, before) => (before > 0 ? ((now - before) / before) * 100 : null);

function fullMonths(window) {
  const start = String((window && window.start) || '');
  const end = String((window && window.end) || '');
  if (!/^\d{4}-\d{2}-\d{2}/.test(start) || !/^\d{4}-\d{2}-\d{2}/.test(end)) return [];
  const out = [];
  let [y, m] = start.split('-').map(Number);
  if (start.slice(8, 10) !== '01') m += 1;
  const last = new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)), 0)).getUTCDate();
  const stop = Number(end.slice(8, 10)) === last ? end.slice(0, 7) : null;
  for (;;) {
    if (m > 12) { m -= 12; y += 1; }
    const key = y + '-' + String(m).padStart(2, '0');
    if (key > end.slice(0, 7) || (key === end.slice(0, 7) && key !== stop)) break;
    out.push(key);
    m += 1;
  }
  return out;
}

/**
 * Up/down of every website from Website Performance by month: the last three full months against the three before, and
 * the last full month against the previous one. Months Google returned nothing for count as 0 once the days were read.
 */
export function siteTrends(gsc, siteIds) {
  const months = fullMonths(gsc && gsc.window);
  const all = (gsc && (gsc.all_sites || gsc.sites)) || [];
  const last = months.slice(-3);
  const before = months.slice(-6, -3);
  const rows = siteIds.map((id) => {
    const site = all.find((s) => Number(s.site_id) === Number(id));
    const p = site && site.performance;
    const read = p && p.monthly && performanceUsable(p);
    if (!read || before.length < 3) return { siteId: id, status: 'none', blank: !!(site && site.blank), points: [] };
    const of = (m, k) => Number((p.monthly[m] || {})[k] || 0);
    const sum = (ms, k) => ms.reduce((a, m) => a + of(m, k), 0);
    const [now, then] = [sum(last, 'clicks'), sum(before, 'clicks')];
    const clicks = change(now, then);
    const impressions = change(sum(last, 'impressions'), sum(before, 'impressions'));
    const [m1, m0] = [months.at(-1), months.at(-2)];
    const status = Math.max(now, then) < SMALL ? 'small'
      : clicks <= -STEP || (clicks < STEP && impressions <= -STEP) ? 'down'
        : clicks >= STEP || then === 0 ? 'up' : 'flat';
    return {
      siteId: id, status, blank: false, total: p.clicks, totalImpressions: p.impressions, ctr: p.ctr, position: p.position,
      now, then, clicks, impressions, month: change(of(m1, 'clicks'), of(m0, 'clicks')),
      points: months.map((m) => ({ month: m, clicks: of(m, 'clicks') })),
    };
  });
  const known = rows.filter((r) => r.status !== 'none');
  const add = (k) => known.reduce((a, r) => a + Number(r[k] || 0), 0);
  return {
    rows, last, before, months, window: (gsc && gsc.window) || null, known: known.length,
    monthly: months.map((m, i) => ({ month: m, clicks: known.reduce((a, r) => a + r.points[i].clicks, 0) })),
    cluster: { total: add('total'), now: add('now'), then: add('then'), clicks: change(add('now'), add('then')) },
  };
}

/** One row per website: share, counts, content types and how many the staff plan could place. */
export function allocationRows(board, plans, workPlan) {
  const rows = board.allocation_rows || [];
  const target = rows.reduce((a, r) => a + Number(r.total || 0), 0);
  const placed = new Map(((workPlan && workPlan.sites) || []).map((s) => [Number(s.site_id), s]));
  return rows.map((r) => {
    const mix = plans ? contentMix(itemsOf(plans, r.site_id)) : null;
    const type = (k) => (mix ? (mix.find((x) => x.type === k) || { total: 0 }).total : null);
    const work = placed.get(Number(r.site_id));
    return {
      ...r, share: target > 0 ? (r.total / target) * 100 : null, articles: type('article'), products: type('product'),
      other: mix ? mix.filter((x) => !['article', 'product'].includes(x.type)).reduce((a, x) => a + x.total, 0) : null,
      unplaced: work ? Number(work.unplaced || 0) : null,
    };
  });
}

/** Free capacity now. The figure stored at analysis time is used only when the plan covers other months too. */
export function capacityNow(board) {
  const cap = board.capacity || {};
  const s = board.session || {};
  const thisMonth = cap.month && s.period_start === cap.month && s.period_end === cap.month;
  if (!thisMonth) return { value: (board.summary || {}).capacity_available ?? null, live: false };
  if (cap.usage_available === false || cap.remaining == null) return { value: null, live: true };
  return { value: Math.max(0, cap.remaining - Number(cap.reserved_for_sessions || 0)), live: true, used: cap.used, total: cap.total };
}

/** Articles of the month already handed over; `outside` = those handed over through standalone plans that count towards it. */
export function handedOver(workPlan, plans) {
  const a = ((workPlan && workPlan.mix) || {}).assigned || {};
  const total = Number(a.new || 0) + Number(a.rewrite || 0);
  return { total, outside: Math.max(0, total - (plans ? countStages(itemsOf(plans)).handed : 0)) };
}

const signed = (v) => (v > 0 ? '+' : '−') + n(Math.abs(Math.round(v))) + '%';
export const pct = (v) => (v == null ? '—' : Math.round(v) === 0 ? '0%' : signed(v));

/** What the Manager has to act on, most urgent first. Computed from the plan, never written by the Agent. */
export function actionList({ board, rows, trends, plans, workPlan, domainOf }) {
  const out = [];
  const left = Number((board.summary || {}).target || 0) - handedOver(workPlan, plans).total;
  const cap = capacityNow(board);
  const t = (workPlan && workPlan.totals) || null;
  const open = (workPlan && workPlan.owner_review && workPlan.owner_review.blocking_open) || 0;
  if (t && t.unplaced > 0) {
    const where = rows.filter((r) => r.unplaced > 0).map((r) => domainOf(r.site_id) + ' ' + r.unplaced).join(', ');
    out.push({ key: 'unplaced', level: 'danger', text: 'Xếp được ' + n(t.planned) + '/' + n(t.planned + t.unplaced) + ' bài, ' + n(t.unplaced) + ' bài chưa có suất', hint: (cap.value != null && cap.live ? 'Nhân sự còn ' + n(cap.value) + ' suất trong tháng. ' : '') + (((workPlan.mix || {}).shortage || {}).rewrite === t.unplaced ? 'Cả ' + n(t.unplaced) + ' bài đều là viết lại' : 'Chưa xếp') + ': ' + where + '. Chốt lại số lượng hoặc bổ sung năng lực.', go: 'work-plan' });
  } else if (cap.live && cap.value != null && left > cap.value) {
    out.push({ key: 'capacity', level: 'danger', text: 'Kế hoạch vượt năng lực ' + n(left - cap.value) + ' bài', hint: 'Cần ' + n(left) + ' bài, nhân sự còn ' + n(cap.value) + ' suất trong tháng.', go: 'allocation' });
  }
  if (open > 0) out.push({ key: 'exceptions', level: 'danger', text: n(open) + ' ngoại lệ cần Owner quyết định', hint: 'Các chủ đề trùng giữa website chưa có căn cứ để chọn.', go: 'work-plan' });
  const days = workPlan && workPlan.workdays && workPlan.workdays.count;
  if (t && days > 0 && t.writers_used > 0 && t.planned / t.writers_used / days > 2) {
    out.push({ key: 'time', level: 'danger', text: 'Còn ' + days + ' ngày làm việc cho ' + n(t.planned) + ' bài', hint: 'Khoảng ' + n(t.planned / t.writers_used) + ' bài mỗi nhân viên, tức ' + n(t.planned / t.writers_used / days) + ' bài cần duyệt mỗi ngày.', go: 'work-plan' });
  }
  const down = trends.rows.filter((r) => r.status === 'down').sort((a, b) => (b.then - b.now) - (a.then - a.now));
  if (down.length) {
    const rewrite = rows.filter((r) => down.some((d) => Number(d.siteId) === Number(r.site_id))).reduce((a, r) => a + r.rewrite, 0);
    out.push({ key: 'declining', level: 'warn', text: down.length + ' website đang giảm, nặng nhất là ' + domainOf(down[0].siteId) + ' (' + pct(down[0].clicks) + ' clicks)', hint: 'Kế hoạch có ' + n(rewrite) + ' bài viết lại cho nhóm này. Nên làm trước bài mới.', go: 'assessment' });
  }
  const weights = rows.filter((r) => r.weight != null);
  const low = weights.length > 1 ? Math.min(...weights.map((r) => r.weight)) : null;
  const under = weights.find((r) => r.weight === low && trends.rows.some((x) => Number(x.siteId) === Number(r.site_id) && x.status === 'up'));
  if (under) {
    const x = trends.rows.find((r) => Number(r.siteId) === Number(under.site_id));
    out.push({ key: 'growing-low', level: 'warn', text: domainOf(under.site_id) + ' đang tăng ' + n(Math.round(x.clicks)) + '% nhưng có tỷ trọng thấp nhất (' + n(under.weight) + '%)', hint: 'Kiểm tra lại nếu muốn giữ đà tăng.', go: 'allocation' });
  }
  if (plans) {
    const c = countStages(itemsOf(plans));
    if (c.review) out.push({ key: 'ideas-review', level: 'warn', text: n(c.review) + ' Content Ideas chờ duyệt', hint: 'Mở từng website để duyệt.', go: 'websites' });
    if (c.missing) out.push({ key: 'ideas-missing', level: 'info', text: n(c.missing) + '/' + n(c.active) + ' bài chưa có Content Idea', hint: 'Bước tiếp theo: mở từng website và tạo Ideas.', go: 'websites' });
  }
  return out;
}

/** Do the numbers on this screen agree with each other? `ok: null` = cannot be checked yet. */
export function consistency({ board, rows, trends, plans, workPlan, domainOf }) {
  const s = board.summary || {};
  const sum = (k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  const items = plans ? itemsOf(plans) : null;
  const c = items && countStages(items);
  const handed = handedOver(workPlan, plans);
  const left = s.target - handed.total;
  const out = [];
  const add = (key, label, ok, detail) => out.push({ key, label, ok, detail });
  add('total', 'Tổng quan và phân bổ website', sum('total') === s.target && sum('new') === s.new && sum('rewrite') === s.rewrite, n(sum('total')) + ' / ' + n(s.target) + ' bài');
  add('plans', 'Phân bổ và danh sách bài thật', c ? c.active + handed.outside === s.target : null, c ? n(c.active) + ' mục' + (handed.outside ? ' + ' + n(handed.outside) + ' bài đã giao ngoài danh sách' : '') + ' / ' + n(s.target) + ' bài' : 'Chưa tải xong danh sách bài');
  const off = rows.filter((r) => r.weight != null && r.share != null && Math.abs(r.weight - r.share) > 1);
  const weight = rows.reduce((a, r) => a + Number(r.weight || 0), 0);
  add('weights', 'Tỷ trọng và số bài từng website', Math.abs(weight - 100) <= 0.05 && off.length === 0, off.length ? off.map((r) => domainOf(r.site_id) + ': đặt ' + n(r.weight) + '%, thực tế ' + n(r.share) + '%').join('; ') : 'Tổng tỷ trọng ' + n(weight) + '%');
  const ratio = s.target > 0 ? (s.new / s.target) * 100 : null;
  const wanted = (board.session || {}).new_percent;
  add('ratio', 'Tỷ lệ viết mới', ratio == null || wanted == null ? null : Math.abs(ratio - wanted) <= 1, 'Đặt ' + n(wanted) + '%, thực tế ' + n(ratio) + '%');
  const cap = capacityNow(board);
  const stored = s.capacity_available;
  add('capacity', 'Năng lực nhân sự', cap.value == null ? null : cap.value >= left, 'Cần ' + n(left) + ', còn ' + (cap.value == null ? 'chưa rõ' : n(cap.value)) + (cap.live && cap.value != null && stored != null && stored !== cap.value ? '. Lúc phân tích là ' + n(stored) + ', màn hình dùng số hiện tại' : ''));
  const t = workPlan && workPlan.totals;
  add('placed', 'Bài xếp được cho nhân viên', t ? t.planned + handed.total === s.target : null, t ? n(t.planned + handed.total) + ' / ' + n(s.target) + ' bài' + (handed.total ? ', gồm ' + n(handed.total) + ' bài đã giao' : '') : 'Chưa có bảng phân công nháp');
  const adj = adjustments(board.session);
  if (adj.analysis) add('agent', 'Báo cáo Agent và bản hiện tại', adj.changes.length === 0, adj.changes.length ? 'Kế hoạch đã điều chỉnh ' + adj.changes.length + ' lần sau phân tích. Câu về tỷ trọng cũ được ẩn, bản gốc nằm trong báo cáo xuất.' : 'Cùng một phiên bản');
  const a = board.assessment || {};
  if (board.assessment && trends.known > 0) {
    const said = (id) => ((a.growing_site_ids || []).map(Number).includes(Number(id)) ? 'up' : (a.declining_site_ids || []).map(Number).includes(Number(id)) ? 'down' : null);
    const differ = trends.rows.filter((r) => ['up', 'down'].includes(r.status) && said(r.siteId) !== r.status);
    add('trend', 'Xu hướng website', differ.length === 0, differ.length ? differ.map((r) => domainOf(r.siteId) + ': số liệu hiện tại ' + TREND[r.status][0].toLowerCase() + ', Agent ' + (said(r.siteId) ? 'xếp ' + TREND[said(r.siteId)][0].toLowerCase() : 'chưa xếp loại')).join('; ') : 'Khớp với nhận định của Agent');
  }
  return out;
}
