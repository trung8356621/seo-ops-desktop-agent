'use strict';

/**
 * From what an agent proposes to what a person is asked, pure. The agent only reads and points: each value must stand in
 * the evidence it names, every other value the evidence has is put next to it, and nothing here picks the right one.
 * SEO-OPS validates again when the person saves (BusinessFacts::validated).
 */

const fold = (t) => String(t == null ? '' : t).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').replace(/^[\s.,;:]+|[\s.,;:]+$/g, '');
const N = '(\\d{1,3}(?:[.,]\\d{3})+|\\d+)';
const num = (s) => Number(String(s).replace(/[.,]/g, ''));
const UNITS = {
  experience: [['năm', 1]], workforce: [['(?:nhân sự|nhân viên|nhân công|công nhân|lao động|thợ|người)', 1]], moq: [['', 1]],
  sample_time: [['ngày', 1], ['tuần', 7], ['tháng', 30]], production_time: [['ngày', 1], ['tuần', 7], ['tháng', 30]], warranty: [['tháng', 1], ['năm', 12]],
};
/** Kinds that need a figure → how a sentence speaks about them. */
const CUES = {
  experience: /kinh nghiệm|trong nghề|trong ngành|hoạt động|thâm niên|tuổi nghề|gắn bó|đồng hành|phát triển|thập (?:kỷ|kỉ|niên)|years? of/iu,
  workforce: /nhân sự|nhân viên|nhân công|công nhân|lao động|thợ|đội ngũ|quy mô/iu,
  moq: /tối thiểu|ít nhất|\bmoq\b|nhận[^.;]{0,60}từ|đặt[^.;]{0,40}từ|chỉ từ|số lượng/iu,
  sample_time: /mẫu|sample|demo/iu,
  production_time: /sản xuất|may|gia công|hoàn thành|hoàn thiện|giao hàng|đơn hàng|thời gian/iu,
  warranty: /bảo hành/iu,
};
const FIGURE = Object.keys(CUES);
const PRICE = /giá|chiết khấu|giảm|ưu đãi|miễn phí|freeship/iu;
const MINIMUM = /tối thiểu|ít nhất|\bmoq\b/iu;
const LEGAL = 'khi nêu địa chỉ đăng ký kinh doanh';

/** The figure of a value as "lo-hi" in the unit of its kind; null without one. Same reading as BusinessFacts::measure. */
function figure(kind, text) {
  const t = String(text || '');
  if (kind === 'warranty' && /trọn đời|vĩnh viễn/iu.test(t)) return '9999-9999';
  const tens = kind === 'experience' && /(một|hai|ba|\d) thập (?:kỷ|kỉ|niên)/iu.exec(t);
  if (tens) { const n = 10 * ({ một: 1, hai: 2, ba: 3 }[tens[1].toLowerCase()] || Number(tens[1])); return `${n}-${n}`; }
  for (const [word, times] of UNITS[kind] || []) {
    const m = new RegExp(`${N}(?:\\s*(?:[-–—~]|đến|tới)\\s*${N})?\\s*\\+?\\s*(?:làm việc\\s*)?${word}`, 'iu').exec(t);
    if (m) { const a = num(m[1]) * times; const b = m[2] ? num(m[2]) * times : a; return `${Math.min(a, b)}-${Math.max(a, b)}`; }
  }
  return null;
}

/** House number and the first two words of the street: "46/1 Đường Số 3" and "46/1, đường số 3" are one place. */
function house(text) {
  const m = /(?:số\s*)?(\d+[a-z]?(?:\/\d+[a-z]?)*)[\s,]+(?:đường\s+|đ\.\s*)?([\p{L}\d]+\s+[\p{L}\d]+)/u.exec(fold(text));
  return m ? [m[1], m[2]] : null;
}

/** What makes two values of a kind the same value. */
function keyOf(kind, value) {
  if (kind === 'address') { const h = house(value); return h ? h.join('|') : fold(value); }
  return figure(kind, value) || fold(value);
}

const words = (t) => new Set(fold(t).split(/[^\p{L}\d]+/u).filter((w) => w.length > 1 || /\d/.test(w)));
const share = (a, b) => { const A = words(a); const B = words(b); if (!A.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n += 1; return n / A.size; };
const digits = (t) => (String(t).match(/\d+(?:[.,]\d{3})*/g) || []).map((x) => String(num(x)));

const RANK = { official: 0, registry: 1, page: 2, draft: 3, article: 4 };
const uniq = (a) => [...new Set(a)];

/** Sentences of a page that say something the record has a field for; short, each once. */
const TOPIC = /\d+\s*\+?\s*năm|kinh nghiệm|thập (?:kỷ|niên)|thành lập|công nhân|nhân sự|thợ|tối thiểu|ít nhất|\bmoq\b|số lượng|\d\s*(?:sản phẩm|cái|chiếc|túi|balo|bộ)|làm mẫu|may mẫu|lên mẫu|\d\s*(?:ngày|tuần|tháng)|bảo hành|vận chuyển|giao hàng|freeship|miễn phí|thiết kế|địa chỉ|trụ sở|xưởng sản xuất|nhà xưởng|văn phòng|cam kết|đổi trả|hoàn tiền/iu;
/** Of those, the ones with something to confirm: a figure, or a promise that can be kept or broken. */
const SAYS = /\d\s*\+?\s*(?:năm|tháng|ngày|giờ|h\b|tuần|sản phẩm|cái|chiếc|túi|balo|bộ|công nhân|người|nhân|thợ|%|xưởng|nhà xưởng)|năm\s+\d{4}|thập (?:kỷ|niên)|\d+(?:\/\d+)*,?\s*đường|địa chỉ[^:]{0,20}:|miễn phí|freeship|hoàn tiền|đổi trả|đổi mới|trọn đời|toàn quốc/iu;
const NAMED = { nbsp: ' ', amp: '&', quot: '"', lt: '<', gt: '>', ndash: '–', mdash: '—', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', hellip: '…', bull: '•' };
const MARK = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303' };
/** Some pages still carry “&agrave;” and the like after the markup is gone. */
const decode = (t) => t.replace(/&([a-z])(grave|acute|circ|tilde);/gi, (_, c, m) => (c + MARK[m.toLowerCase()]).normalize('NFC')).replace(/&([a-z]+);/gi, (all, n) => NAMED[n.toLowerCase()] ?? all);

function relevantLines(text, { max = 14 } = {}) {
  const seen = new Set();
  const out = [];
  for (const line of decode(String(text || '')).split('\n')) {
    for (const s of line.length > 400 ? line.split(/(?<=[^\s.]{2}[.!?])\s+(?=[\p{Lu}\d])/u) : [line]) {
      const t = s.replace(/\s+/g, ' ').trim().slice(0, 400);
      const k = fold(t);
      const says = SAYS.test(t);
      // A question or a heading only names the subject.
      if (t.length < 12 || !TOPIC.test(t) || seen.has(k) || (!says && (t.length < 40 || t.endsWith('?')))) continue;
      seen.add(k);
      out.push({ t, says, i: out.length });
    }
  }
  return out.sort((a, b) => b.says - a.says || a.i - b.i).slice(0, Math.max(0, max)).sort((a, b) => a.i - b.i).map((x) => x.t);
}

/** One numbered list out of everything that was read; the same sentence found twice is one entry. */
function numbered(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = `${r.kind || ''}|${r.value || ''}|${fold(r.text)}`;
    const old = by.get(k);
    if (old) { old.site_ids = uniq([...old.site_ids, ...r.site_ids]); continue; }
    by.set(k, { kind: null, value: null, article_id: null, url: null, places: 1, ...r, site_ids: [...r.site_ids] });
  }
  return [...by.values()].map((e, i) => ({ ref: `E${i + 1}`, ...e }));
}

/** What the agent gets of an entry. How often a value occurs is left out on purpose: it is no reason to believe it. */
const forAgent = (e) => ({ ref: e.ref, from: e.source, title: e.title, site_ids: e.site_ids, ...(e.kind ? { kind: e.kind } : {}), ...(e.value ? { value: e.value } : {}), text: e.text });

/** Why a sentence cannot carry this value, or null when it can. */
function refuses(kind, value, e) {
  if (e.source === 'registry') return 'đăng ký doanh nghiệp chỉ cho biết tên và địa chỉ đăng ký';
  if (e.kind && e.kind !== kind) return 'bằng chứng nói về việc khác';
  const text = `${e.value || ''} ${e.text}`;
  if (!FIGURE.includes(kind)) return share(value, text) >= 0.6 && digits(value).every((d) => digits(text).includes(d)) ? null : 'nội dung không có trong bằng chứng';
  const f = figure(kind, value);
  const same = e.value ? figure(kind, e.value) === f : digits(value).every((d) => digits(text).includes(d)) || (kind === 'experience' && figure(kind, text) === f);
  if (!same) return 'con số không có trong bằng chứng';
  // Only the part of the sentence with this number counts: “tối thiểu 100 túi, giảm giá từ 500 túi”.
  if (kind === 'moq' && !e.value && !text.split(/[,;]\s|\.\s/u).some((c) => digits(value).every((d) => digits(c).includes(d)) && (MINIMUM.test(c) || (CUES.moq.test(c) && !PRICE.test(c))))) return 'đây là mốc giá, không phải số lượng tối thiểu';
  if (!e.kind && !CUES[kind].test(text)) return 'câu dẫn không nói về dữ kiện này';
  return null;
}

/**
 * @param parsed the agent's JSON
 * @param {{ evidence: object[], kinds: object[], siteIds: number[] }} o
 * @returns {{ names: object[], name: string, items: object[], missing: string[], unread: object[], dropped: object[] }}
 *   item: { id, kind, condition, conditionFound, site_ids, note, state: 'confirm' | 'choose', options: [{ key, value, writings, refs, site_ids, places, aside }], near }
 */
const MAX_ROWS = 500;
function review(parsed, { evidence, kinds, siteIds }) {
  const by = new Map(evidence.map((e) => [e.ref, e]));
  const p = parsed && typeof parsed === 'object' ? parsed : {};
  const str = (v, n) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  const refsOf = (v) => uniq((Array.isArray(v) ? v : []).map((x) => str(x, 12))).filter((r) => by.has(r));
  const aside = new Map((Array.isArray(p.not_company) ? p.not_company : []).filter((x) => x && by.has(str(x.ref, 12))).map((x) => [str(x.ref, 12), str(x.why, 200) || 'Agent cho rằng câu này không nói về doanh nghiệp']));
  const dropped = [];
  const accepted = [];
  const rows = Array.isArray(p.facts) ? p.facts : [];
  // Never cut in silence: six websites gave 168 rows in the first real run.
  if (rows.length > MAX_ROWS) dropped.push({ kind: '', value: `${rows.length - MAX_ROWS} đề xuất cuối`, why: `AI trả quá nhiều dòng, chỉ xét ${MAX_ROWS} dòng đầu` });
  for (const row of rows.slice(0, MAX_ROWS)) {
    const kind = str(row && row.kind, 40);
    const def = kinds.find((k) => k.key === kind);
    const value = str(row && row.value, 300);
    if (!def || kind === 'forbidden' || !value) { if (value) dropped.push({ kind, value, why: 'không phải loại dữ kiện Agent được đề xuất' }); continue; }
    if (FIGURE.includes(kind)) {
      const f = figure(kind, value);
      if (!f) { dropped.push({ kind, value, why: 'không có con số kèm đơn vị' }); continue; }
      if (kind === 'experience' && Number(f.split('-')[1]) >= 100) { dropped.push({ kind, value, why: 'năm thành lập không phải số năm kinh nghiệm' }); continue; }
    }
    const cited = refsOf(row.refs);
    const why = cited.map((r) => refuses(kind, value, by.get(r)));
    const refs = cited.filter((r, i) => !why[i]);
    if (!refs.length) { dropped.push({ kind, value, why: why[0] || 'không dẫn được bằng chứng' }); continue; }
    const condition = str(row.condition, 200);
    const text = refs.map((r) => by.get(r).text).join(' ');
    accepted.push({ kind, value, condition, conditionFound: !condition || share(condition, text) >= 0.5, refs, note: str(row.note, 300) });
  }

  const option = (kind, value, refs) => ({ key: keyOf(kind, value), value, refs });
  const merge = (kind, list) => {
    const out = new Map();
    for (const o of list) {
      const old = out.get(o.key);
      if (!old) { out.set(o.key, { ...o, writings: [o.value], refs: [...o.refs] }); continue; }
      old.refs = uniq([...old.refs, ...o.refs]);
      if (!old.writings.some((w) => fold(w) === fold(o.value))) old.writings.push(o.value);
    }
    return [...out.values()].map((o) => {
      const from = o.refs.map((r) => by.get(r));
      const why = o.refs.every((r) => aside.has(r)) ? aside.get(o.refs[0]) : null;
      // One counted value may have several sentences here: its places are counted once.
      const counts = new Map(from.map((e) => [e.source === 'article' ? `a:${e.value}` : e.ref, e.places || 1]));
      return { ...o, site_ids: uniq(from.flatMap((e) => e.site_ids)).sort((a, b) => a - b), places: [...counts.values()].reduce((a, b) => a + b, 0), rank: Math.min(...from.map((e) => RANK[e.source] ?? 9)), aside: why };
    }).sort((a, b) => !!a.aside - !!b.aside || a.rank - b.rank || b.places - a.places);
  };
  const items = [];
  const push = (kind, options, more = {}) => {
    const many = !!kinds.find((k) => k.key === kind).many;
    const condition = more.condition || '';
    items.push({ id: [kind, fold(condition), many ? options[0].key : ''].join('|'), kind, condition, conditionFound: true, site_ids: [], note: '', near: [], ...more, state: options.length > 1 ? 'choose' : 'confirm', options });
  };
  const unread = [];
  const missing = [];
  for (const { key: kind, many } of kinds) {
    if (kind === 'forbidden') continue;
    const tagged = evidence.filter((e) => e.kind === kind && e.value && e.source !== 'registry');
    const mine = accepted.filter((a) => a.kind === kind);
    const before = items.length;
    if (FIGURE.includes(kind) || kind === 'address') {
      const cond = kind === 'address' ? [] : mine.filter((a) => a.condition);
      const claimed = new Set(cond.flatMap((a) => a.refs));
      const own = [...mine.filter((a) => !cond.includes(a)), ...tagged.filter((e) => figure(kind, e.value) || kind === 'address').map((e) => ({ value: e.value, refs: [e.ref] }))];
      const all = merge(kind, own.map((a) => option(kind, a.value, a.refs))).filter((o) => !o.refs.every((r) => claimed.has(r)));
      if (kind === 'address') {
        // Two houses are two places, not two opinions: each is confirmed on its own, with a hint when they look alike.
        for (const o of all) {
          const street = (house(o.value) || [])[1];
          const a = mine.find((x) => keyOf(kind, x.value) === o.key);
          push(kind, [o], { condition: a ? a.condition : '', conditionFound: a ? a.conditionFound : true, note: a ? a.note : '', near: street ? all.filter((x) => x !== o && (house(x.value) || [])[1] === street).map((x) => x.value) : [] });
        }
      } else if (all.length) push(kind, all, { note: (mine.find((a) => !a.condition && a.note) || {}).note || '' });
      const cases = new Map();
      for (const a of cond) cases.set(fold(a.condition), [...(cases.get(fold(a.condition)) || []), a]);
      for (const list of cases.values()) push(kind, merge(kind, list.map((a) => option(kind, a.value, a.refs))), { condition: list[0].condition, conditionFound: list.every((a) => a.conditionFound), note: list[0].note });
    } else if (many) for (const o of merge(kind, mine.map((a) => option(kind, a.value, a.refs)))) { const a = mine.find((x) => keyOf(kind, x.value) === o.key); push(kind, [o], { condition: a.condition, conditionFound: a.conditionFound, note: a.note }); }
    else {
      const cases = new Map();
      for (const a of mine) cases.set(fold(a.condition), [...(cases.get(fold(a.condition)) || []), a]);
      for (const list of cases.values()) push(kind, merge(kind, list.map((a) => option(kind, a.value, a.refs))), { condition: list[0].condition, conditionFound: list.every((a) => a.conditionFound), note: list[0].note });
    }
    if (kind === 'address') for (const e of evidence.filter((x) => x.source === 'registry' && x.kind === 'address')) push(kind, merge(kind, [{ key: `legal:${keyOf(kind, e.value)}`, value: e.value, refs: [e.ref] }]), { condition: LEGAL, note: 'Địa chỉ trên đăng ký doanh nghiệp. Không phải bằng chứng cho địa chỉ nhà xưởng.' });
    if (items.length === before) { if (tagged.length) unread.push({ kind, sentences: tagged.length }); else missing.push(kind); }
  }

  const names = new Map();
  for (const e of evidence.filter((x) => x.kind === 'name')) names.set(fold(e.text), { value: e.text, refs: [...((names.get(fold(e.text)) || {}).refs || []), e.ref] });
  const said = str(p.name && p.name.value, 160);
  const nameRefs = refsOf(p.name && p.name.refs).filter((r) => share(said, by.get(r).text) >= 0.8);
  if (said && nameRefs.length && !names.has(fold(said))) names.set(fold(said), { value: said, refs: nameRefs });
  return { names: [...names.values()], name: said && nameRefs.length ? said : '', items: items.filter((x) => x.options.length && x.site_ids.every((id) => siteIds.includes(id))), missing, unread, dropped };
}

/** A decision remembered for an option: not asked again while the evidence says the same. */
const signature = (item, o) => `${item.kind}|${fold(item.condition)}|${o.key}`;

/**
 * Only what differs from the confirmed record. Values already decided about are counted, not asked again.
 * item gets change: 'new' | 'different' and, when different, current: the fact in use.
 */
function against(items, business, decided = {}) {
  if (!business) return { items: items.map((x) => ({ ...x, change: 'new' })), same: 0, known: 0 };
  const out = [];
  let same = 0;
  let known = 0;
  const like = (kind, a, b) => (keyOf(kind, a) === keyOf(kind, b) || (!FIGURE.includes(kind) && kind !== 'address' && (share(a, b) >= 0.6 || share(b, a) >= 0.6)));
  for (const item of items) {
    const facts = business.facts.filter((f) => f.kind === item.kind);
    const current = facts.find((f) => f.site_ids.length === 0 && fold(f.condition) === fold(item.condition)) || null;
    const many = item.kind === 'address' || item.kind === 'commitment';
    const inUse = (o) => facts.some((f) => like(item.kind, o.value, f.value));
    const open = item.options.filter((o) => !inUse(o));
    const fresh = open.filter((o) => !decided[signature(item, o)]);
    known += open.length - fresh.length;
    if (!fresh.length) { if (item.options.some(inUse)) same += 1; continue; }
    if (many || !current) out.push({ ...item, change: 'new', options: fresh, state: fresh.length > 1 ? 'choose' : 'confirm' });
    else out.push({ ...item, change: 'different', current, options: fresh, state: 'choose' });
  }
  return { items: out, same, known };
}

module.exports = { FIGURE, LEGAL, figure, house, keyOf, fold, relevantLines, numbered, forAgent, refuses, review, against, signature };
