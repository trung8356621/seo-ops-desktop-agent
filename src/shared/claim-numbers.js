'use strict';

/**
 * Numbers in Market Research findings, checked by code. Pure; no value of any report is known here.
 *
 *  1. Arithmetic: CTR, cluster totals, a website's share, growth and value ranges are recomputed from the GSC data of
 *     the session (same website, window and unit). A wrong result with one certain right value carries a `fix`.
 *  2. Report-wide consistency: two findings that state different values for the same supplier (or website), the same
 *     attribute and the same product contradict each other, whichever batch the Agent read them in.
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
  const startOf = (i) => { const re = /[.;\n](?=\s)/g; let at = 0; let m; while ((m = re.exec(text)) && m.index < i) if (!groupOf(m.index)) at = m.index + 1; return at; };
  /** Text of a range without bracketed parts. */
  const flat = (a, b) => { let s = ''; for (let i = a; i < b; i += 1) { const g = groups.find(([x]) => x === i); if (g) { i = Math.min(g[1], b); s += ' '; } else s += text[i]; } return s; };

  const named = [];
  for (const s of sites) {
    if (s.domain) for (const m of all(s.domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), text)) named.push({ site: s.site_id, start: m.index, end: m.index + m[0].length });
  }
  for (const m of all('(?:site|website)\\s(\\d+)(?![\\d.,]*\\d|\\s*(?:site|website|domain))', text)) if (sites.some((s) => s.site_id === Number(m[1]))) named.push({ site: Number(m[1]), start: m.index, end: m.index + m[0].length });
  named.sort((a, b) => a.start - b.start);
  return { text, groupOf, startOf, flat, named };
}

/** Words that may stand between a website and its own figure. Anything else means the figure is about something else. */
const FILLER = new RegExp(`chiếm|đạt|có|còn|giữ|ghi nhận|mang lại|tổng|số|lượt|nhấp|clicks?|hiển thị|ctr|tỷ lệ|tỷ trọng|cao nhất|thấp nhất|cụm|hiện|đang|theo|dữ liệu|gsc|search console|giai đoạn|trong|gần nhất|tháng|ngày|tới|đến|từ|và|với|là|khoảng|hơn|gần|giảm|tăng|mạnh|nhẹ|thêm|trung bình|toàn|website|so|trước|[^\\p{L}]`, 'giu');
const onlyFiller = (s) => s.replace(FILLER, '') === '';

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
  // "chiếm 91% tổng lượt nhấp (42.238)": the figure in brackets is the website's own count.
  for (const m of all(`%\\s*(?:tổng\\s+)?(?:số\\s+)?(?:lượt\\s+)?(?<metric>nhấp|clicks?|hiển thị)\\s*\\((?<n>${NUM})\\)`, r.text)) out.push({ kind: 'count', metric: METRIC[m.groups.metric.toLowerCase()], raw: m.groups.n, value: parseNumber(m.groups.n), start: m.indices.groups.n[0], end: m.indices.groups.n[1], outside: m.index });
  return out;
}

/** What a figure is about: { site } · { cluster: n } · { query, site } · null when the sentence does not say. */
function subjectOf(m, r, sites) {
  const at = m.outside ?? m.start;
  const g = m.outside != null ? null : r.groupOf(m.start);
  const before = (pos, from) => r.named.filter((n) => n.end <= pos && n.start >= from && !r.groupOf(n.start)).at(-1);
  if (g) {
    const inside = r.named.filter((n) => n.start > g[0] && n.end < g[1]);
    const prev = r.named.filter((n) => n.end <= g[0]).at(-1);
    if (!inside.length && prev && !r.text.slice(prev.end, g[0]).trim()) return { site: prev.site };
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
  return { list, row, change, total, query, has: (id) => !!perf(byId.get(id)) };
}

const WIN_LABEL = { last_28: '28 ngày', last_90: '90 ngày', total_12m: '12 tháng' };
const M_LABEL = { clicks: 'lượt nhấp', impressions: 'lượt hiển thị' };

/** Arithmetic of one statement. `fix` = the one right value, known from the raw data. */
function checkArithmetic(statement, sites) {
  const t = gscTable(sites);
  const r = reader(statement, t.list);
  const ms = metricMentions(r).map((m) => ({ ...m, on: subjectOf(m, r, t.list), win: windowOf(m, r) }));
  const issues = [];
  const report = (m, expected, formula, certain) => issues.push({ code: 'number_wrong', claimed: `${m.raw}${m.kind === 'count' ? '' : '%'}`, expected: `${formatLike(expected, m.raw)}${m.kind === 'count' ? '' : '%'}`, formula,
    ...(certain ? { fix: { start: m.start, end: m.end, text: formatLike(expected, m.raw) } } : {}) });
  const siteName = (id) => (t.list.find((s) => s.site_id === id) || {}).domain || `site ${id}`;
  const wins = (m) => (m.win ? [m.win] : ['total_12m', 'last_90', 'last_28']);

  // Without session data the counts written in the sentence itself still have to add up (nothing is certain then).
  const own = (metric) => { const by = new Map(); for (const m of ms) if (m.kind === 'count' && m.metric === metric && m.on && m.on.site != null && !m.on.query) by.set(m.on.site, m.value); return by.size === t.list.length && by.size > 1 ? by : null; };

  for (const m of ms) {
    if (!m.on) continue;
    const { site, cluster, query } = m.on;
    if (m.kind === 'count' && cluster) {
      const raw = wins(m).map((w) => t.total(w, m.metric)).filter((v) => v != null);
      const listed = own(m.metric);
      if (raw.length) { if (!raw.some((v) => same(m.raw, v))) report(m, raw[0], `tổng ${M_LABEL[m.metric]} của ${t.list.length} website${m.win ? ` (${WIN_LABEL[m.win]})` : ''}`, raw.length === 1); }
      else if (listed) { const sum = [...listed.values()].reduce((a, b) => a + b, 0); if (!same(m.raw, sum)) report(m, sum, `cộng ${t.list.length} website nêu trong câu`, false); }
    } else if (m.kind === 'count' && site != null && !query && t.has(site)) {
      const raw = wins(m).map((w) => t.row(site, w)).filter((x) => x && x[m.metric] != null).map((x) => Number(x[m.metric]));
      if (m.win && raw.length && !raw.some((v) => same(m.raw, v))) report(m, raw[0], `${M_LABEL[m.metric]} ${WIN_LABEL[m.win]} của ${siteName(site)}`, true);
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
  return { issues, mentions: ms, unchecked: ms.filter((m) => m.on && m.on.site != null && !t.has(m.on.site)).map((m) => m.on.site) };
}

/** Puts the certain values into the text (last position first). Returns null when there is nothing certain to fix. */
function fixNumbers(statement, issues) {
  let text = String(statement || '').normalize('NFC');
  const fixes = issues.filter((x) => x.fix).sort((a, b) => b.fix.start - a.fix.start);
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

module.exports = { parseNumber, checkArithmetic, fixNumbers, supplierNames, supplierFacts, contradictions, reviewNumbers, linked, describe };
