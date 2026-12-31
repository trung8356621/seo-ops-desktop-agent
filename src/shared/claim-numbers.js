'use strict';

/**
 * Numbers in Market Research findings, checked by code. Pure; no value of any report is known here.
 *
 *  1. Arithmetic: CTR, cluster totals, a website's share, growth and value ranges are recomputed from the GSC data of
 *     the session (same website, window and unit). A wrong result with one certain right value carries a `fix`.
 *  2. Report-wide consistency: two findings that state different values for the same supplier (or website), the same
 *     attribute and the same product contradict each other, whichever batch the Agent read them in.
 *
 * A figure is compared only with the stored value of the same website, query, metric and window. A figure of a query is
 * never judged by, or replaced with, a total of its website: a mismatch there is a question for the Agent (no `fix`).
 *
 * Conservative on purpose: a number whose website, window or supplier is not clear from the sentence is left alone.
 * Another finding is never a source: it can show a contradiction, it cannot prove a value.
 */

const NUM = '\\d+(?:[.,]\\d+)*';
const DASH = '[–—-]';
const END = '(?![\\p{L}\\d])';
const METRIC = { nhấp: 'clicks', click: 'clicks', clicks: 'clicks', 'hiển thị': 'impressions' };

function parseNumber(raw) {
  const s = String(raw);
  const v = /^\d{1,3}([.,]\d{3})+$/.test(s) ? Number(s.replace(/[.,]/g, '')) : Number(s.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}
const isGrouped = (raw) => /^\d{1,3}([.,]\d{3})+$/.test(raw);
const decimalsOf = (raw) => (isGrouped(raw) ? 0 : (/[.,](\d+)$/.exec(raw) || ['', ''])[1].length);

/** A value in the notation of the number it replaces. */
function formatLike(value, raw) {
  if (Number.isInteger(value) && !decimalsOf(raw)) {
    const sep = (/[.,]/.exec(raw) || ['.'])[0];
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  }
  return value.toFixed(Math.max(1, decimalsOf(raw))).replace('.', (/[.,]/.exec(raw) || [','])[0]);
}
/** Same value at the precision written (rounded or cut off). */
const same = (raw, expected) => Math.abs(parseNumber(raw) - expected) < 10 ** -decimalsOf(raw) - 1e-9 || parseNumber(raw) === expected;
const vn = (n, d = null) => (d == null ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : n.toFixed(d).replace('.', ','));

function all(re, text) { return [...text.matchAll(new RegExp(re, 'giud'))]; }

// ---------------------------------------------------------------------------------------------------------------
// Reading a sentence
// ---------------------------------------------------------------------------------------------------------------

/** Query names of the session data, longest first. */
function queryNames(sites) {
  const names = new Set();
  for (const s of sites) for (const rows of Object.values((s.gsc && s.gsc.queries && s.gsc.queries.lists) || {})) for (const q of rows || []) if (q && q.query) names.add(String(q.query).normalize('NFC').toLowerCase());
  return [...names].sort((a, b) => b.length - a.length);
}

function reader(statement, sites) {
  const text = String(statement || '').normalize('NFC');
  const groups = [];
  const stack = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') stack.push(i);
    else if (text[i] === ')' && stack.length) groups.push([stack.pop(), i]);
  }
  const groupOf = (i) => groups.filter(([a, b]) => a < i && i < b).sort((x, y) => y[0] - x[0])[0] || null;
  /** Start of the sentence (or list item) a position is in; a dot inside a domain or a number is no end. */
  const startOf = (i) => { const re = /[.;\n](?=\s|- )/g; let at = 0; let m; while ((m = re.exec(text)) && m.index < i) if (!groupOf(m.index)) at = m.index + 1; return at; };
  /** Text of a range without bracketed parts. */
  const flat = (a, b) => { let s = ''; for (let i = a; i < b; i += 1) { const g = groups.find(([x]) => x === i); if (g) { i = Math.min(g[1], b); s += ' '; } else s += text[i]; } return s; };

  const named = [];
  for (const s of sites) {
    if (s.domain) for (const m of all(s.domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), text)) named.push({ site: s.site_id, start: m.index, end: m.index + m[0].length });
  }
  for (const m of all('(?:site|website)\\s(\\d+)(?![\\d.,]*\\d|\\s*(?:site|website|domain))', text)) if (sites.some((s) => s.site_id === Number(m[1]))) named.push({ site: Number(m[1]), start: m.index, end: m.index + m[0].length });
  named.sort((a, b) => a.start - b.start);
  // Queries of the session data named in the text; of two that overlap the longer one is meant.
  const queries = [];
  const lower = text.toLowerCase();
  for (const q of queryNames(sites)) {
    if (!lower.includes(q)) continue;
    for (const m of all(`(?<![\\p{L}\\d])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${END}`, text)) if (!queries.some((x) => m.index < x.end && x.start < m.index + m[0].length)) queries.push({ query: q, start: m.index, end: m.index + m[0].length });
  }
  queries.sort((a, b) => a.start - b.start);
  return { text, groupOf, startOf, flat, named, queries };
}

/** Words that may stand between a website and its own figure. Anything else means the figure is about something else. */
const FILLER = new RegExp(`chiếm|đạt|có|còn|giữ|ghi nhận|mang lại|tổng|số|lượt|nhấp|clicks?|hiển thị|ctr|tỷ lệ|tỷ trọng|cao nhất|thấp nhất|cụm|hiện|đang|theo|dữ liệu|gsc|search console|giai đoạn|trong|gần nhất|tháng|ngày|tới|đến|từ|và|với|là|khoảng|hơn|gần|giảm|tăng|mạnh|nhẹ|thêm|trung bình|toàn|website|so|trước|[^\\p{L}]`, 'giu');
const onlyFiller = (s) => s.replace(FILLER, '') === '';
/** The same between a query and its figure: also the movement, the position and the website it is measured on. */
const QUERY_FILLER = /xuống|lên|tụt|sụt|kỳ|vị trí|pos|imp(?:ressions?)?|trên|tại|ở|site|domain|chỉ/giu;
const onlyQueryFiller = (s, names) => onlyFiller(names.reduce((t, n) => (n ? t.split(n).join(' ') : t), s).replace(QUERY_FILLER, ' '));
/** Words after a figure that say it belongs to something smaller than the website. */
const NARROWER = /truy vấn|từ khóa|nhóm|cụm từ|trang|url|bài|danh mục|chủ đề|mục/iu;

function metricMentions(r) {
  const out = [];
  const add = (kind, m, extra = {}) => out.push({ kind, raw: m[1], value: parseNumber(m[1]), start: m.indices[1][0], end: m.indices[1][1], ...extra });
  let last = null;
  for (const m of all(`(${NUM})\\s*%\\s*(tổng\\s+)?(?:số\\s+)?(?:lượt\\s+)?(nhấp|clicks?|hiển thị)${END}`, r.text)) {
    const before = r.text.slice(Math.max(0, m.index - 28), m.index);
    const sign = /(giảm|sụt|mất|−|-)[^\d;.()]{0,20}$/iu.test(before) ? -1 : /(tăng|\+)[^\d;.()]{0,20}$/iu.test(before) ? 1 : 0;
    let kind = m[2] || /chiếm[^\d;.()]{0,20}$/iu.test(before) ? 'share' : sign ? 'change' : null;
    let s = sign;
    if (!kind && last && /^[^.;]{0,30}$/u.test(r.text.slice(last.end, m.index)) && /(và|,)\s*$/u.test(before)) { kind = last.kind; s = last.sign; }
    if (!kind) continue;
    last = { kind, sign: s, end: m.index + m[0].length };
    add(kind, m, { metric: METRIC[m[3].toLowerCase()], sign: s });
  }
  for (const m of all(`(${NUM})\\s*(?:lượt\\s+)?(?:nhấp|clicks?)${END}`, r.text)) add('count', m, { metric: 'clicks' });
  for (const m of all(`(${NUM})\\s*(?:lượt\\s+)?(?:hiển thị|imp(?:ressions?)?)${END}`, r.text)) add('count', m, { metric: 'impressions' });
  for (const m of [...all(`CTR[^\\d%;,.()]{0,30}(${NUM})\\s*%`, r.text), ...all(`(${NUM})\\s*%\\s*CTR${END}`, r.text)]) if (!out.some((x) => x.kind === 'ctr' && x.start === m.indices[1][0])) add('ctr', m);
  for (const m of all(`(?:pos|vị trí(?:\\strung bình)?)(?:\\s\\d+\\s(?:ngày|tháng))?\\s(${NUM})(?!\\s(?:ngày|tháng)|\\s?${DASH}\\s?\\d|\\d|[.,]\\d)`, r.text)) add('position', m);
  // "từ 900 xuống 40 (hiển thị)": the first value is the previous window, the second the current one.
  for (const m of all(`từ\\s(${NUM})\\s*(?:lượt\\s+)?(?:hiển thị|nhấp|imp)?\\s*(?:xuống|lên|còn)(?:\\scòn)?(?:\\schỉ)?\\s(?<to>${NUM})(?!\\s*%|\\d|[.,]\\d)`, r.text)) {
    const to = out.find((x) => x.kind === 'count' && x.start === m.indices.groups.to[0]);
    if (to) to.moved = true;
    else out.push({ kind: 'count', metric: null, moved: true, raw: m.groups.to, value: parseNumber(m.groups.to), start: m.indices.groups.to[0], end: m.indices.groups.to[1] });
    add('count', m, { metric: to ? to.metric : null, previous: true });
  }
  // "giảm 1.200 hiển thị" is a difference, not a level.
  for (const m of out) if (m.kind === 'count' && !m.moved && !m.previous && /(?:giảm|tăng|thêm|mất|sụt|hụt)(?:\s(?:mạnh|nhẹ|thêm|khoảng|gần|hơn|tới|đến))*\s$/iu.test(r.text.slice(Math.max(0, m.start - 30), m.start))) m.delta = true;
  // "chiếm 91% tổng lượt nhấp (42.238)": the figure in brackets is the website's own count.
  for (const m of all(`%\\s*(?:tổng\\s+)?(?:số\\s+)?(?:lượt\\s+)?(?<metric>nhấp|clicks?|hiển thị)\\s*\\((?<n>${NUM})\\)`, r.text)) out.push({ kind: 'count', metric: METRIC[m.groups.metric.toLowerCase()], raw: m.groups.n, value: parseNumber(m.groups.n), start: m.indices.groups.n[0], end: m.indices.groups.n[1], outside: m.index });
  return out;
}

const LIST_GAP = /^\s*(?:,|\/|và|,\s*và)\s*$/iu;
/** The run of queries listed one after another that ends with the i-th named query. */
function listBefore(r, i) {
  const out = [r.queries[i]];
  for (let k = i - 1; k >= 0 && LIST_GAP.test(r.text.slice(r.queries[k].end, r.queries[k + 1].start)); k -= 1) out.unshift(r.queries[k]);
  return out;
}
/** The query a figure belongs to: named before it with nothing else in between, or right behind it ("40 hiển thị ở truy vấn x"). */
function queryOf(m, r) {
  const names = r.named.map((n) => r.text.slice(n.start, n.end)).sort((a, b) => b.length - a.length);
  const i = r.queries.findLastIndex((q) => q.end <= m.start);
  const before = r.queries[i];
  if (before && /tổng|cộng/iu.test(r.text.slice(before.end, m.start)) && listBefore(r, i).length > 1) return null; // a sum, see sumOf
  const gap = before ? r.flat(before.end, m.start) : '';
  // Inside brackets ";" may part the figures of one query; with a website after it, it opens the next item.
  const parted = /\n/.test(gap) || (gap.includes(';') && r.named.some((n) => n.start > before.end && n.end <= m.start && r.text.slice(before.end, n.start).includes(';')));
  if (before && !parted && r.startOf(before.start) === r.startOf(m.start) && onlyQueryFiller(r.text.slice(before.end, m.start), names)) {
    const g = r.groupOf(before.start);
    if (!g || m.start < g[1]) return { q: before, to: r.queries[i + 1] ? r.queries[i + 1].start : r.text.length };
  }
  const after = r.queries.find((q) => q.start >= m.end);
  if (after && /^[^.;,()\d]{0,60}(?:truy vấn|từ khóa)[^.;,()\d]{0,20}$/iu.test(r.text.slice(m.end, after.start))) return { q: after, to: after.end };
  return null;
}
/** Websites a query figure may be measured on: named with the figure, else the last one before it in the sentence. */
function sitesOfQuery({ q, to }, r) {
  const g = r.groupOf(q.start);
  const from = r.startOf(q.start);
  let end = g ? Math.min(to, g[1]) : to;
  for (let k = q.end; k < end; k += 1) if (/[;\n]/.test(r.text[k]) && r.groupOf(k) === g) { end = k; break; }
  const close = r.named.filter((n) => n.start >= q.end && n.end <= end);
  // "a trên site 1; trên site 2 (b ...)": a website that opens the next list is not this query's.
  const own = close.filter((n) => !(r.text.slice(n.end).match(/^\s*[(:,]/) && !r.groupOf(n.start)));
  if (own.length) return [...new Set(own.map((n) => n.site))];
  const prev = r.named.filter((n) => n.end <= q.start && n.start >= from && (!r.groupOf(n.start) || r.groupOf(n.start) === g)).at(-1);
  return prev ? [prev.site] : [];
}

/** What a figure is about: { site } · { cluster: n } · { query, site } · null when the sentence does not say. */
function subjectOf(m, r, sites) {
  const hit = m.outside == null ? queryOf(m, r) : null;
  if (hit) { const on = sitesOfQuery(hit, r); return { query: hit.q.query, site: on.length === 1 ? on[0] : null, sites: on, stored: true }; }
  // Behind a query, but not clearly its figure: it is not the website's either.
  const box = r.groupOf(m.start);
  if (box && r.queries.some((q) => q.start > box[0] && q.end <= m.start)) return null;
  if (m.kind === 'position' || (m.kind === 'count' && (m.delta || m.metric == null))) return null;
  const tail = /^[^.;,()]{0,60}/u.exec(r.text.slice(m.end))[0];
  if (m.kind === 'count' && NARROWER.test(tail)) return null;
  const at = m.outside ?? m.start;
  const g = m.outside != null ? null : r.groupOf(m.start);
  const before = (pos, from) => r.named.filter((n) => n.end <= pos && n.start >= from && !r.groupOf(n.start)).at(-1);
  if (g) {
    const inside = r.named.filter((n) => n.start > g[0] && n.end < g[1]);
    const prev = r.named.filter((n) => n.end <= g[0]).at(-1);
    if (!inside.length && prev && !r.text.slice(prev.end, g[0]).trim()) return onlyFiller(r.text.slice(g[0] + 1, m.start)) ? { site: prev.site } : null;
    const label = (/([^,;:()]+)$/u.exec(r.text.slice(r.startOf(g[0]), g[0])) || ['', ''])[1].replace(/^\s*(?:và|như|gồm|là)\s+/iu, '').trim().toLowerCase();
    const s = inside.find((n) => n.start >= m.end) || inside.at(-1) || before(g[0], r.startOf(g[0]));
    return label ? { query: label, site: s ? s.site : null } : null;
  }
  const from = r.startOf(at);
  const prev = before(at, from);
  if (prev) return onlyFiller(r.flat(prev.end, at)) ? { site: prev.site } : null;
  const lead = r.flat(from, at);
  const n = /(\d+)\s+(?:website|site|domain)/iu.exec(lead);
  if (/cụm/iu.test(lead) && (/tổng/iu.test(lead.slice(-60)) || m.kind !== 'count') && (!n || Number(n[1]) === sites.length)) return { cluster: sites.length };
  return null;
}

const WINDOW = [[/28\s*ngày/giu, 'last_28'], [/90\s*ngày/giu, 'last_90'], [/12\s*tháng/giu, 'total_12m']];
function windowsIn(s) { return WINDOW.flatMap(([re, k]) => [...s.matchAll(re)].map((m) => ({ k, at: m.index }))).sort((a, b) => a.at - b.at); }
function windowOf(m, r) {
  const at = m.outside ?? m.start;
  const g = m.outside != null ? null : r.groupOf(m.start);
  if (g) { const w = windowsIn(r.text.slice(g[0], g[1])); if (w.length) return (w.filter((x) => x.at < m.start - g[0]).at(-1) || w[0]).k; }
  const next = /^[^.;,()]{0,30}?trong (28|90) ngày/iu.exec(r.text.slice(m.end, m.end + 50));
  if (next) return `last_${next[1]}`;
  const near = windowsIn(r.flat(r.startOf(at), at)).at(-1);
  if (near) return near.k;
  const any = [...new Set(windowsIn(r.text).map((x) => x.k))];
  return any.length === 1 ? any[0] : null;
}

// ---------------------------------------------------------------------------------------------------------------
// GSC data of the session
// ---------------------------------------------------------------------------------------------------------------

function gscTable(sites) {
  const list = [...(sites instanceof Map ? sites.values() : sites || [])].map((s) => ({ site_id: Number(s.site_id), domain: s.domain || null, gsc: s.gsc || null }));
  const perf = (s) => (s && s.gsc && s.gsc.available !== false && s.gsc.performance) || null;
  const byId = new Map(list.map((s) => [s.site_id, s]));
  const row = (id, win) => { const p = perf(byId.get(id)); return !p ? null : win === 'total_12m' ? p.total_12m || null : (p.windows && p.windows[win] && p.windows[win].current) || null; };
  const change = (id, win, metric) => { const p = perf(byId.get(id)); const c = p && p.windows && p.windows[win] && p.windows[win].change; const v = c && c[`${metric}_pct`]; return v == null ? null : Number(v); };
  /** Sum over the whole cluster; null when one website has no data (a partial sum is no total). */
  const total = (win, metric) => { let n = 0; for (const s of list) { const x = row(s.site_id, win); if (!x || x[metric] == null) return null; n += Number(x[metric]); } return list.length ? n : null; };
  const query = (id, name) => { const l = byId.get(id) && byId.get(id).gsc && byId.get(id).gsc.queries && byId.get(id).gsc.queries.lists; for (const rows of Object.values(l || {})) { const hit = (rows || []).find((q) => q && String(q.query || '').toLowerCase() === name); if (hit) return hit; } return null; };
  /** Values stored for one query: window → value. A website lists a query once per view, always with the same numbers. */
  const stored = (id, name, kind, metric) => {
    const q = query(id, name);
    if (!q) return null;
    const n = (v) => (v == null ? null : Number(v));
    const rate = (c, i) => (n(i) ? (n(c) / n(i)) * 100 : null);
    const v = kind === 'position' ? { last_90: n(q.position) }
      : kind === 'ctr' ? { last_90: q.ctr != null && !q.impressions ? n(q.ctr) * 100 : rate(q.clicks, q.impressions), last_28: rate(q.clicks_28d, q.impressions_28d), prev_28: rate(q.clicks_prev_28d, q.impressions_prev_28d) }
        : { last_90: n(q[metric]), last_28: n(q[`${metric}_28d`]), prev_28: n(q[`${metric}_prev_28d`]) };
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x != null));
  };
  /** Is the value one of a query of this website? Then a sentence that does not name the query cannot be put right by code. */
  const ofQuery = (id, raw, metric) => Object.values((byId.get(id) && byId.get(id).gsc && byId.get(id).gsc.queries && byId.get(id).gsc.queries.lists) || {}).some((rows) => (rows || []).some((q) => q && [q[metric], q[`${metric}_28d`], q[`${metric}_prev_28d`]].some((x) => x != null && Number(x) === parseNumber(raw))));
  return { list, row, change, total, query, stored, ofQuery, has: (id) => !!perf(byId.get(id)) };
}

const WIN_LABEL = { prev_28: '28 ngày kỳ trước', last_28: '28 ngày', last_90: '90 ngày', total_12m: '12 tháng' };
const M_LABEL = { clicks: 'lượt nhấp', impressions: 'lượt hiển thị' };

/**
 * A figure of a named query against the stored values of that query on that website, for the same metric and window.
 * { ok } = it is the stored value · { issue } = it is not (never with a `fix`) · {} = nothing stored to compare with.
 */
function queryIssue(m, t, siteName) {
  const { query, sites } = m.on;
  const metrics = m.kind !== 'count' ? [null] : m.metric ? [m.metric] : ['impressions', 'clicks'];
  // The stored position is the 90-day average whatever window the sentence is about.
  const wins = m.kind === 'position' ? ['last_90'] : m.previous ? ['prev_28'] : m.moved ? ['last_28'] : m.win === 'last_28' ? ['last_28', 'prev_28'] : m.win === 'last_90' ? ['last_90'] : ['last_90', 'last_28', 'prev_28'];
  const known = [];
  for (const id of sites) for (const metric of metrics) {
    const v = t.stored(id, query, m.kind, metric);
    for (const [w, x] of Object.entries(v || {})) known.push({ id, metric, w, x });
  }
  const inWindow = known.filter((k) => wins.includes(k.w));
  if (!inWindow.length) return {};
  if (inWindow.some((k) => same(m.raw, k.x))) return { ok: true };
  const label = m.kind === 'position' ? 'vị trí trung bình' : m.kind === 'ctr' ? 'CTR' : m.metric ? M_LABEL[m.metric] : 'lượt';
  const show = (k) => `${WIN_LABEL[k.w]}${sites.length > 1 ? ` ${siteName(k.id)}` : ''}${m.metric || !k.metric ? '' : ` ${M_LABEL[k.metric]}`}: ${Number.isInteger(k.x) && m.kind === 'count' ? vn(k.x) : k.x.toFixed(m.kind === 'ctr' ? 2 : 1).replace('.', ',')}`;
  const unit = m.kind === 'ctr' ? '%' : '';
  return { issue: { code: 'number_wrong', level: 'query', claimed: `${m.raw}${unit}`, expected: null, message: `${label} ${m.raw}${unit} của truy vấn "${query}" trên ${sites.map(siteName).join(', ')} không khớp dữ liệu gốc (${known.map(show).join('; ')})` } };
}

/** Arithmetic of one statement. `fix` = the one right value, known from the raw data. */
function checkArithmetic(statement, sites) {
  const t = gscTable(sites);
  const r = reader(statement, t.list);
  const ms = metricMentions(r).map((m) => ({ ...m, on: subjectOf(m, r, t.list), win: windowOf(m, r) }));
  const issues = [];
  const checked = [];
  const report = (m, expected, formula, certain) => issues.push({ code: 'number_wrong', claimed: `${m.raw}${m.kind === 'count' ? '' : '%'}`, expected: `${formatLike(expected, m.raw)}${m.kind === 'count' ? '' : '%'}`, formula,
    ...(certain ? { fix: { start: m.start, end: m.end, text: formatLike(expected, m.raw) } } : {}) });
  const siteName = (id) => (t.list.find((s) => s.site_id === id) || {}).domain || `site ${id}`;
  const wins = (m) => (m.win ? [m.win] : ['total_12m', 'last_90', 'last_28']);

  // Without session data the counts written in the sentence itself still have to add up (nothing is certain then).
  // "hơn 15.000 hiển thị ở nhóm a, b, c": the Agent's own sum over the queries it lists.
  for (const m of ms) {
    if (m.kind !== 'count' || !m.metric || (m.on && m.on.stored)) continue;
    const list = [];
    for (const q of r.queries) { if (q.start < m.end) continue; const gap = r.text.slice(list.length ? list.at(-1).end : m.end, q.start); if (list.length ? !LIST_GAP.test(gap) : !/^[^.;()\d]{0,60}$/u.test(gap)) break; list.push(q); }
    // "a, b và c có tổng 15.329 hiển thị"
    const i = r.queries.findLastIndex((q) => q.end <= m.start);
    if (!list.length && i >= 0 && /^[^.;()\d]{0,30}(?:tổng|cộng)[^.;()\d]{0,20}$/iu.test(r.text.slice(r.queries[i].end, m.start))) list.push(...listBefore(r, i));
    const at = r.named.filter((n) => n.end <= m.start && n.start >= r.startOf(m.start) && !r.groupOf(n.start)).at(-1);
    if (list.length < 2 || !at) continue;
    const v = list.map((q) => (t.stored(at.site, q.query, 'count', m.metric) || {}).last_90);
    if (v.some((x) => x == null)) continue;
    const sum = v.reduce((a, b) => a + b, 0);
    if (same(m.raw, sum) || (/(?:hơn|trên|gần|khoảng)\s$/iu.test(r.text.slice(0, m.start)) && Math.abs(sum - m.value) <= sum * 0.05)) { m.on = { site: at.site, stored: true, sum: true }; checked.push({ raw: m.raw, level: 'sum', kind: 'count' }); }
  }

  // "các truy vấn với CTR 0%: a, b, c": said of every query listed behind it, so each one has to have no click.
  for (const m of all(`(CTR|không có|không tạo ra)[^\\d.;,()]{0,20}?(?:(0(?:[.,]0+)?)\\s*%|(?:lượt\\s)?(?:nhấp|clicks?)${END})`, r.text)) {
    if (/^ctr/iu.test(m[1]) !== (m[2] != null) || /gần|hoặc|tới|đến|dưới|khoảng|thấp|hầu/iu.test(r.text.slice(Math.max(0, m.index - 12), m.index + m[0].length))) continue;
    const at = m.index;
    if (r.groupOf(at) || queryOf({ start: at, end: at + m[0].length }, r)) continue;
    const stop = /[.](?=\s|$)/g; stop.lastIndex = at + m[0].length;
    let end = r.text.length;
    for (let x; (x = stop.exec(r.text));) if (!r.groupOf(x.index)) { end = x.index; break; }
    const hits = [];
    r.queries.forEach((q, i) => {
      if (q.start < at || q.end > end) return;
      for (const id of sitesOfQuery({ q, to: r.queries[i + 1] ? r.queries[i + 1].start : end }, r)) { const x = t.query(id, q.query); if (x && Number(x.clicks) > 0) hits.push(`"${q.query}" có ${vn(Number(x.clicks))} nhấp trên ${siteName(id)}`); }
    });
    if (hits.length) issues.push({ code: 'number_wrong', level: 'query', claimed: m[0], expected: null, message: `"${m[0]}" không đúng cho cả nhóm: ${hits.slice(0, 5).join('; ')}` });
  }

  const own = (metric) => { const by = new Map(); for (const m of ms) if (m.kind === 'count' && m.metric === metric && m.on && m.on.site != null && !m.on.query) by.set(m.on.site, m.value); return by.size === t.list.length && by.size > 1 ? by : null; };

  // "từ A xuống B" with B above A is wrong whatever the source says.
  for (const m of all(`(giảm|sụt|tụt|tăng)?[^.;()\\d]{0,30}từ\\s(${NUM})\\s*%?[^.;()\\d]{0,20}(xuống|lên)(?:\\s(?:còn|chỉ|tới|đến))*\\s(${NUM})`, r.text)) {
    const [a, b] = [parseNumber(m[2]), parseNumber(m[4])];
    if (a != null && b != null && (m[3].toLowerCase() === 'xuống' ? b >= a : b <= a) && !/vị trí|pos|hạng/iu.test(m[0])) issues.push({ code: 'number_direction', claimed: `từ ${m[2]} ${m[3]} ${m[4]}`, message: `"từ ${m[2]} ${m[3]} ${m[4]}" tự mâu thuẫn về chiều tăng giảm` });
  }
  for (const m of ms) {
    if (!m.on) continue;
    const { site, cluster, query } = m.on;
    if (m.on.sum) continue;
    if (m.on.stored) {
      const seen = queryIssue(m, t, siteName);
      if (seen.issue) issues.push(seen.issue);
      if (seen.ok) checked.push({ raw: m.raw, level: 'query', query, kind: m.kind });
      if (seen.issue || seen.ok) continue;
      if (m.kind !== 'ctr') continue; // no stored value for this website and window: nothing to compare with
    }
    if (m.kind === 'count' && cluster) {
      const raw = wins(m).map((w) => t.total(w, m.metric)).filter((v) => v != null);
      const listed = own(m.metric);
      if (raw.length) { if (!raw.some((v) => same(m.raw, v))) report(m, raw[0], `tổng ${M_LABEL[m.metric]} của ${t.list.length} website${m.win ? ` (${WIN_LABEL[m.win]})` : ''}`, raw.length === 1); else checked.push({ raw: m.raw, level: 'cluster', kind: m.kind }); }
      else if (listed) { const sum = [...listed.values()].reduce((a, b) => a + b, 0); if (!same(m.raw, sum)) report(m, sum, `cộng ${t.list.length} website nêu trong câu`, false); }
    } else if (m.kind === 'count' && site != null && !query && t.has(site)) {
      const raw = wins(m).map((w) => t.row(site, w)).filter((x) => x && x[m.metric] != null).map((x) => Number(x[m.metric]));
      if (m.win && raw.length && !raw.some((v) => same(m.raw, v))) report(m, raw[0], `${M_LABEL[m.metric]} ${WIN_LABEL[m.win]} của ${siteName(site)}`, !t.ofQuery(site, m.raw, m.metric));
      else if (m.win && raw.length) checked.push({ raw: m.raw, level: 'site', kind: m.kind });
    } else if (m.kind === 'share' && site != null && !query) {
      const opts = wins(m).map((w) => { const a = t.row(site, w); const b = t.total(w, m.metric); return a && b ? { v: (Number(a[m.metric]) / b) * 100, f: `${vn(Number(a[m.metric]))} / ${vn(b)}` } : null; }).filter(Boolean);
      const listed = own(m.metric);
      if (opts.length) { if (!opts.some((o) => same(m.raw, o.v))) report(m, opts[0].v, opts[0].f, opts.length === 1); }
      else if (listed && listed.has(site)) { const sum = [...listed.values()].reduce((a, b) => a + b, 0); const v = (listed.get(site) / sum) * 100; if (!same(m.raw, v)) report(m, v, `${vn(listed.get(site))} / ${vn(sum)}`, false); }
    } else if (m.kind === 'change' && site != null && !query && m.win && m.win !== 'total_12m') {
      const v = t.change(site, m.win, m.metric);
      if (v != null && (!same(m.raw, Math.abs(v)) || Math.sign(v) !== m.sign)) report(m, Math.abs(v), `${M_LABEL[m.metric]} ${WIN_LABEL[m.win]} của ${siteName(site)} so với kỳ trước: ${v > 0 ? 'tăng' : 'giảm'} ${vn(Math.abs(v), 1)}%`, Math.sign(v) === m.sign);
    } else if (m.kind === 'ctr') {
      const g = r.groupOf(m.start);
      const mate = (metric) => { const x = ms.filter((y) => y.kind === 'count' && y.metric === metric && y.on && y.on.site === site && y.on.query === query && (query ? r.groupOf(y.start) === g || (g && r.groupOf(y.start) && r.groupOf(y.start)[0] === g[0]) : true)); return x.length === 1 ? x[0] : null; };
      const c = mate('clicks');
      const i = mate('impressions');
      const row = query && site != null ? t.query(site, query) : null;
      if (!query && site != null && t.has(site)) {
        const opts = wins(m).map((w) => t.row(site, w)).filter((x) => x && x.impressions).map((x) => ({ v: (x.clicks / x.impressions) * 100, f: `${vn(x.clicks)} / ${vn(x.impressions)}`, x }));
        const exact = c && i ? opts.filter((o) => o.x.clicks === c.value && o.x.impressions === i.value) : [];
        const use = exact.length ? exact : opts;
        if (use.length && !use.some((o) => same(m.raw, o.v))) report(m, use[0].v, use[0].f, use.length === 1);
      } else if (c && i && i.value) {
        const v = (c.value / i.value) * 100;
        if (!same(m.raw, v)) report(m, v, `${c.raw} / ${i.raw}`, false);
      } else if (row && i && Number(row.impressions) === i.value) {
        const v = (row.clicks / row.impressions) * 100;
        if (!same(m.raw, v)) report(m, v, `${row.clicks} / ${row.impressions}`, true);
      } else if (i && i.value) {
        const k = (m.value * i.value) / 100;
        if (![Math.floor(k), Math.ceil(k)].some((n) => same(m.raw, (n / i.value) * 100))) issues.push({ code: 'ctr_denominator', claimed: `CTR ${m.raw}%`, formula: `${i.raw} hiển thị`, message: `CTR ${m.raw}% không thể tính từ ${i.raw} hiển thị: hai số khác kỳ hoặc khác phạm vi` });
      }
    }
  }
  const pos = all(`(?:pos|vị trí)\\s(${NUM})(?!\\s?${DASH}\\s?\\d)`, r.text).map((m) => ({ raw: m[1], v: parseNumber(m[1]) }));
  // "vị trí 4–20" with an example outside it.
  const range = new RegExp(`(?:vị trí|pos)(?:(?!trang)[^\\d;()]){0,20}(${NUM})\\s?${DASH}\\s?(${NUM})`, 'iu').exec(r.text);
  const off = range ? pos.filter((x) => x.v < parseNumber(range[1]) || x.v > parseNumber(range[2])) : [];
  if (off.length) issues.push({ code: 'outside_range', claimed: `${range[1]}–${range[2]}`, message: `ví dụ ở vị trí ${off.map((x) => x.raw).join('; ')} nằm ngoài khoảng ${range[1]}–${range[2]} đang nêu` });
  // An average position is no results page: "trang 2–6" is only checkable as ten results a page.
  const page = new RegExp(`trang\\s(\\d{1,2})\\s?${DASH}\\s?(\\d{1,2})${END}`, 'iu').exec(r.text);
  const far = page ? pos.filter((x) => x.v <= (Number(page[1]) - 1) * 10 || x.v > Number(page[2]) * 10) : [];
  if (far.length) issues.push({ code: 'outside_range', claimed: `trang ${page[1]}–${page[2]}`, message: `vị trí trung bình ${far.map((x) => x.raw).join('; ')} không thuộc trang ${page[1]}–${page[2]}; vị trí trung bình cũng không phải một trang cố định` });
  return { issues, mentions: ms, checked, unchecked: ms.filter((m) => m.on && m.on.site != null && !t.has(m.on.site)).map((m) => m.on.site) };
}

/** Puts the certain values into the text (last position first). Returns null when there is nothing certain to fix. */
function fixNumbers(statement, issues) {
  let text = String(statement || '').normalize('NFC');
  const fixes = issues.filter((x) => x.fix && x.level !== 'query').sort((a, b) => b.fix.start - a.fix.start);
  for (const x of fixes) text = text.slice(0, x.fix.start) + x.fix.text + text.slice(x.fix.end);
  return fixes.length ? text : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Commercial figures of suppliers
// ---------------------------------------------------------------------------------------------------------------

const RANGE = `(${NUM})(?:\\s?${DASH}\\s?(${NUM}))?`;
const UNIT = '(?:cái|chiếc|túi|balo|ba lô|sản phẩm|sp)';
const ATTRS = [
  ['moq', `(?:MOQ|tối thiểu|số lượng từ)[^\\d;.()]{0,25}${RANGE}(?![\\d.,]*\\s*(?:đ|%|ngày|m²))`],
  ['moq', `từ\\s${RANGE}\\s*${UNIT}${END}`],
  ['capacity', `(?<=công suất[^;()]{0,160})(?<![\\d.,])${RANGE}(?=\\s*${UNIT}${END})`],
  ['capacity', `${RANGE}(?=\\s*${UNIT}[^\\d;.,()]{0,40}(?:/|mỗi\\s)tháng)`],
  ['lead_time', `sản xuất[^\\d;.()]{0,20}${RANGE}\\s*ngày`],
  ['sample_time', `mẫu[^\\d;.,()]{0,12}${RANGE}\\s*ngày`],
  ['area', `${RANGE}\\s*m²`],
];
const ATTR_LABEL = { moq: 'MOQ', capacity: 'công suất', lead_time: 'thời gian sản xuất', sample_time: 'thời gian làm mẫu', area: 'diện tích xưởng', clicks: 'lượt nhấp', impressions: 'lượt hiển thị', ctr: 'CTR' };

/** Supplier names of the report: whatever stands before a bracketed domain; names sharing a domain are one supplier. */
function supplierNames(statements) {
  const id = new Map();
  for (const s of statements) {
    for (const m of all('([^,:;()]{2,80})\\s\\(((?:[a-z0-9-]+\\.)+[a-z]{2,})', String(s || '').normalize('NFC'))) {
      const names = m[1].split(/\s\/\s/).map((x) => x.replace(/^.*\s(?:và|gồm|như|là|với)\s/iu, '').replace(/^(?:và|gồm|như)\s/iu, '').trim()).filter((x) => x && x.split(/\s+/).length <= 5 && /\p{Lu}/u.test(x));
      for (const n of names) if (!id.has(n.toLowerCase())) id.set(n.toLowerCase(), m[2]);
    }
  }
  return [...id].map(([name, domain]) => ({ name, domain })).sort((a, b) => b.name.length - a.name.length);
}

const HEAD = '(?:túi|balo|ba lô|cặp|bao bì|vali|hộp)';
const STOP = /^(?:in|từ|và|cho|của|với|theo|tại|ở|có|là|đến|tới|moq|nhận|đặt|may|chuyên|dụng|số|giá|mỗi|tháng|vải|riêng|loại|dòng|phổ|biến|thì|được|do|để|khi|trên|trong|chưa|đã|đang|này|khác)$/iu;
/** Products a text names, each as its distinguishing words ("túi vải không dệt giữ nhiệt 3 lớp" → 3 dệt giữ không lớp nhiệt). */
function products(s) {
  const out = [];
  for (const m of all(`(?<![\\p{L}])${HEAD}(?=((?:\\s[\\p{L}\\d]+){1,7}))`, s)) {
    const words = [];
    for (const w of m[1].trim().split(/\s+/)) { if (new RegExp(`^${HEAD}$`, 'iu').test(w)) break; if (STOP.test(w)) { if (/^vải$/iu.test(w)) continue; break; } words.push(w.toLowerCase()); }
    if (words.length) out.push(words.sort().join(' '));
  }
  return [...new Set(out)];
}
/** Number of layers and the like is a detail of the same product. */
const core = (p) => p.split(' ').filter((w) => !/^\d+$|^lớp$/.test(w)).join(' ');

function supplierFacts(statement, names) {
  const text = String(statement || '').normalize('NFC');
  const r = reader(text, []);
  const low = text.toLowerCase();
  const seen = new Array(text.length).fill(false);
  const at = [];
  for (const n of names) for (let i = low.indexOf(n.name); i >= 0; i = low.indexOf(n.name, i + 1)) {
    if (seen[i] || /[\p{L}\d]/u.test(low[i + n.name.length] || '')) continue;
    seen.fill(true, i, i + n.name.length);
    at.push({ domain: n.domain, name: text.slice(i, i + n.name.length), start: i, end: i + n.name.length });
  }
  at.sort((a, b) => a.start - b.start);
  const out = [];
  const taken = new Set();
  const date = (/(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/.exec(text) || [])[1] || null;
  for (const [attr, re] of ATTRS) for (const m of all(re, text)) {
    const start = m.indices[1][0];
    const end = (m.indices[2] || m.indices[1])[1];
    if (taken.has(start)) continue;
    const lo = parseNumber(m[1]);
    const hi = m[2] ? parseNumber(m[2]) : lo;
    if (lo == null || hi == null) continue;
    taken.add(start);
    const g = r.groupOf(start);
    const tail = text.slice(end, end + 110);
    // "… 200 cái (A, B)" / "… ở A và B": the names right behind the figure own it; otherwise the last name before it.
    const behind = /^[^\d.;()]{0,60}\(([^()\d]*(?:\d+[^()\d]*)*)\)/u.exec(tail);
    const list = behind ? at.filter((a) => a.start >= end + tail.indexOf('(') && a.end <= end + behind[0].length) : [];
    const on = /^[^\d.;,()]{0,40}?\s(?:ở|của|tại)\s/u.exec(tail);
    let who = list;
    if (!who.length && on) { const first = at.find((a) => a.start === end + on[0].length); if (first) { who = [first]; const second = at.find((a) => a.start > first.end && /^\s*(?:và|,)\s*$/u.test(text.slice(first.end, a.start))); if (second) who.push(second); } }
    if (!who.length) { const from = r.startOf(start); const prev = at.filter((a) => a.end <= start && a.start >= from).at(-1); if (prev) who = [prev]; }
    if (!who.length) continue;
    const clause = g ? text.slice(g[0], g[1]) : text.slice(Math.max(r.startOf(start), who[0].start < start ? who[0].end : 0), Math.min(text.length, end + 60));
    // Capacity names its product right behind the figure; the other terms name it in the same clause before the figure.
    const near = attr === 'area' ? [] : attr === 'capacity' ? products(/^[^,;.()/]*/u.exec(text.slice(end, end + 60))[0]).slice(0, 1) : products((/([^,;()]*)$/u.exec(text.slice(g ? g[0] : r.startOf(start), start)) || ['', ''])[1]);
    const use = near.length ? near : who[0].start < start && products(clause).length ? products(clause) : products(text);
    for (const domain of new Set(who.map((w) => w.domain))) out.push({ entity: domain, name: who.find((w) => w.domain === domain).name, attr, lo, hi, raw: m[2] ? `${m[1]}–${m[2]}` : m[1], products: attr === 'area' ? [] : use.map(core), date });
  }
  return out;
}

const overlap = (a, b) => a.lo <= b.hi * 1.02 && b.lo <= a.hi * 1.02;
const sameProduct = (a, b) => (!a.products.length && !b.products.length) || a.products.some((p) => b.products.includes(p));

/** Contradictions between findings: `facts` = [{ finding, entity, attr, lo, hi, raw, products, date }]. */
function contradictions(facts) {
  const out = [];
  for (let i = 0; i < facts.length; i += 1) for (let j = i + 1; j < facts.length; j += 1) {
    const [a, b] = [facts[i], facts[j]];
    if (a.finding === b.finding || a.entity !== b.entity || a.attr !== b.attr || overlap(a, b)) continue;
    if (a.date && b.date && a.date !== b.date && a.dated && b.dated) continue; // two moments, both true
    if (!sameProduct(a, b)) continue;
    // Another finding agrees with this one on another figure for the same product: a supplier may state several.
    if (facts.some((f) => f.finding === a.finding && f.entity === a.entity && f.attr === a.attr && sameProduct(f, b) && overlap(f, b))) continue;
    if (facts.some((f) => f.finding === b.finding && f.entity === b.entity && f.attr === b.attr && sameProduct(f, a) && overlap(f, a))) continue;
    out.push([a, b]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Whole report
// ---------------------------------------------------------------------------------------------------------------

/** "200" says nothing about which figure is meant; "3,62" or "166.001" does. */
const distinctive = (raw) => raw.replace(/\D/g, '').replace(/^0+|0+$/g, '').length >= 3;
const describe = (x) => x.message || (x.code === 'number_wrong' ? `ghi ${x.claimed}, tính từ dữ liệu ra ${x.expected} (${x.formula})` : x.code);

/**
 * finding key → issues, for the current text of every active finding.
 * `sourced(key, raw)` = the figure is in the stored evidence of that finding (never in another finding).
 * A contradiction is put on the side without a source; with none or both sourced, on the side fewer findings support.
 */
function reviewNumbers(findings, { sites = [], sourced = () => false, rejected = new Map() } = {}) {
  const out = new Map();
  const add = (k, x) => { if (!out.has(k)) out.set(k, []); if (!out.get(k).some((y) => describe(y) === describe(x))) out.get(k).push(x); };
  const active = [...findings].filter(([, f]) => f && f.claim_type !== 'missing_evidence' && !f.withdrawn);
  const list = [...(sites instanceof Map ? sites.values() : sites)];
  const names = supplierNames(active.map(([, f]) => f.statement));
  const facts = [];
  for (const [key, f] of active) {
    const a = checkArithmetic(f.statement, list);
    for (const x of a.issues) add(key, x);
    for (const x of costShares(f.statement)) add(key, x);
    for (const m of a.mentions) if (m.on && m.on.site != null && !m.on.query && m.win && (m.kind === 'count' || m.kind === 'ctr') && a.unchecked.includes(m.on.site)) facts.push({ finding: key, entity: `site ${m.on.site}`, name: `site ${m.on.site}`, attr: m.kind === 'ctr' ? 'ctr' : m.metric, lo: m.value, hi: m.value, raw: m.raw, products: [m.win], date: null });
    for (const x of supplierFacts(f.statement, names)) facts.push({ finding: key, ...x, dated: /cập nhật ngày|tính đến ngày|vào ngày/iu.test(f.statement) });
    for (const [raw, by] of rejected) if (by !== key && distinctive(raw) && new RegExp(`(?<![\\d.,])${raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[–—-]/g, DASH)}(?![\\d]|[.,]\\d)`, 'u').test(String(f.statement).normalize('NFC')) && !sourced(key, raw)) add(key, { code: 'number_rejected', claimed: raw, message: `số ${raw} đã bị bỏ ở ${by} vì không có trong bằng chứng, câu này vẫn giữ` });
  }
  const pairs = contradictions(facts);
  const support = (x) => new Set(facts.filter((f) => f.entity === x.entity && f.attr === x.attr && sameProduct(f, x) && overlap(f, x)).map((f) => f.finding)).size;
  for (const [a, b] of pairs) {
    const [sa, sb] = [sourced(a.finding, a.raw), sourced(b.finding, b.raw)];
    const [na, nb] = [support(a), support(b)];
    const put = (x, y) => add(x.finding, { code: 'number_conflict', claimed: x.raw, other: y.finding, message: `${ATTR_LABEL[x.attr] || x.attr} của ${x.name}: câu này nêu ${x.raw}, ${y.finding} nêu ${y.raw} cho cùng sản phẩm` });
    const both = sa === sb && na === nb;
    if (both || (sa !== sb ? sb : nb > na)) put(a, b);
    if (both || (sa !== sb ? sa : na > nb)) put(b, a);
  }
  return out;
}

/** Findings that have to be read together: two that contradict each other never go to different batches. */
function linked(issues) {
  const groups = [];
  for (const [key, list] of issues) for (const x of list) if (x.other) {
    const hit = groups.filter((g) => g.has(key) || g.has(x.other));
    const g = new Set([key, x.other, ...hit.flatMap((h) => [...h])]);
    for (const h of hit) groups.splice(groups.indexOf(h), 1);
    groups.push(g);
  }
  return groups;
}

/** Rows of the queries a text names: website → rows, each once. A query tied to a website brings the row of that one only. */
function namedRows(text, sites, only = null) {
  const t = gscTable(sites);
  const r = reader(text, t.list);
  const on = new Map(); // query → websites, null = the text names none
  r.queries.forEach((q, i) => {
    const at = sitesOfQuery({ q, to: r.queries[i + 1] ? r.queries[i + 1].start : r.text.length }, r).filter((id) => t.query(id, q.query));
    on.set(q.query, !at.length || on.get(q.query) === null ? null : new Set([...(on.get(q.query) || []), ...at]));
  });
  const out = new Map();
  for (const s of t.list) {
    if (only && !only.has(s.site_id)) continue;
    const rows = [...on].filter(([, ids]) => !ids || ids.has(s.site_id)).map(([q]) => t.query(s.site_id, q)).filter(Boolean);
    if (rows.length) out.set(s.site_id, rows);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// One-time cost spread over a quantity: a share of that cost, never the price of a piece
// ---------------------------------------------------------------------------------------------------------------

const PIECE = '(?:cái|chiếc|túi|balo|ba lô|sản phẩm|sp|bộ|đơn vị|áo|mũ|nón)';
const SCALE = { tỷ: 1e9, triệu: 1e6, nghìn: 1e3, ngàn: 1e3, k: 1e3 };
const MONEY = `(?<![\\d.,])(${NUM})(?:\\s?(?:${DASH}|đến|tới)\\s?(${NUM}))?`;
/** Amounts of money in a text: { lo, hi, piece, start, end }. `piece` = stated per piece. */
function amounts(text) {
  return all(`${MONEY}\\s?(?:(tỷ|triệu|nghìn|ngàn|k)\\s?)?(?:(?:đồng|vnđ|vnd|đ)${END})?(\\s?(?:/|mỗi|một|trên)\\s?${PIECE}${END})?`, text)
    .filter((m) => m[3] || /(?:đồng|vnđ|vnd|đ)(?![\p{L}\d])/iu.test(m[0]))
    .map((m) => { const k = SCALE[(m[3] || '').toLowerCase()] || 1; const lo = parseNumber(m[1]) * k; return { lo, hi: m[2] ? parseNumber(m[2]) * k : lo, piece: !!m[4], start: m.index, end: m.index + m[0].length }; });
}
const near = (a, b) => Math.abs(a - b) <= Math.abs(b) * 0.02;
const SHARE = /phân bổ|chia đều|chia theo số lượng/iu;
const NOT_PRICE = /(?:không phải|chưa phải|không là)[^.;]{0,40}giá|chưa (?:có|gồm|bao gồm)[^.;]{0,30}giá/iu;
const sentenceAt = (text, i) => { let at = 0; for (const s of text.split(/(?<=[.;!?])\s+/u)) { const p = text.indexOf(s, at); if (i < p + s.length) return s; at = p + s.length; } return text; };
/**
 * Per-piece amounts that are only a one-time cost (pattern, sample, tooling) divided by a quantity, written without
 * saying so. Shown by arithmetic alone: amount × quantity = a cost the text or its findings state as not per piece.
 */
function costShares(statement, context = []) {
  const text = String(statement || '').normalize('NFC');
  const texts = [text, ...context.map((x) => String(x || '').normalize('NFC'))];
  const once = texts.flatMap((x) => amounts(x).filter((a) => !a.piece));
  const known = [];
  for (const x of texts) for (const a of amounts(x)) {
    if (!a.piece) continue;
    const q = new RegExp(`^[^.;\\d]{0,40}?(${NUM})\\s?${PIECE}${END}`, 'iu').exec(x.slice(a.end));
    const n = q && parseNumber(q[1]);
    if (n > 1 && once.some((o) => near(a.lo * n, o.lo) && near(a.hi * n, o.hi))) known.push(a);
  }
  return amounts(text).filter((a) => a.piece && known.some((k) => k.lo === a.lo && k.hi === a.hi) && !(SHARE.test(sentenceAt(text, a.start)) && NOT_PRICE.test(text)))
    .map((a) => { const raw = text.slice(a.start, a.end).trim(); return { code: 'cost_share_as_price', claimed: raw, message: `"${raw}" chỉ là chi phí một lần chia cho số lượng: ghi rõ ngay trong câu là chi phí phân bổ, phép tính minh họa, không phải giá thành phẩm` }; });
}

module.exports = { costShares, namedRows, parseNumber, checkArithmetic, fixNumbers, supplierNames, supplierFacts, contradictions, reviewNumbers, linked, describe };
