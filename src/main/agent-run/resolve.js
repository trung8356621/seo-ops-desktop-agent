'use strict';

/**
 * Which website a sentence means: a name, "website thứ ba" (the last website list of the Run, or the one on screen) or
 * "nó" (the website the Run is about, or the one selected on screen). Done by code, never by a model. When two places
 * point to different websites, or a name is only half said, the answer is a question: nothing is guessed.
 * Numbers, ordinals and names are read by shared/voice-text.js, the same way for typed and spoken orders.
 */

const { words, fold: plain, quantities, matchEntity, terms, eachSite } = require('../../shared/voice-text');

const SITE_LIST = /^(web)?sites?$/;
const SITE_WORDS = ['website', 'web', 'site', 'trang'];
const NUMBER_WORDS = ['thứ', 'số', 'một', 'mốt', 'hai', 'ba', 'bốn', 'tư', 'năm', 'lăm', 'nhăm', 'sáu', 'bảy', 'bẩy', 'tám', 'chín', 'mười', 'mươi', 'chục', 'băm'];
const THIS = ['này', 'đó', 'ấy'];
/** "website vừa rồi": the one talked about, wherever the screen is by now. */
const JUST_NOW = [['vừa', 'rồi'], ['vừa', 'nãy'], ['vừa', 'xong'], ['lúc', 'nãy'], ['khi', 'nãy'], ['ban', 'nãy'], ['hồi', 'nãy']];
const justNow = (w, i) => JUST_NOW.some(([a, b]) => w[i] === a && w[i + 1] === b);

const fold = (text) => plain(words(text).join(' '));
/** "thứ nhất" and "đầu tiên" are the first one, which the number rules do not know as a number. */
const tokens = (text) => words(words(text).join(' ').replace(/(^| )thứ nhất(?= |$)/g, '$1thứ 1').replace(/(^| )(website|web|site) đầu tiên(?= |$)/g, '$1$2 thứ 1'));
const isSiteOrdinal = (w, i) => SITE_WORDS.includes(w[i]) && (['thứ', 'số'].includes(w[i + 1]) || (!eachSite(w, i) && quantities(w.slice(i, i + 4).join(' ')).ordinals.length > 0));

/** Ordinals said of a website ("Idea thứ ba của website thứ hai" → 2), after any "à không". */
function siteOrdinals(text) {
  const w = tokens(text);
  const near = [];
  w.forEach((_x, i) => { if (isSiteOrdinal(w, i)) near.push(quantities(`${w[i]} ${w.slice(i + (w[i + 1] === 'số' ? 2 : 1), i + 6).join(' ')}`).ordinals[0] || null); });
  if (!near.length) return { ordinals: [], excluded: [], unread: false };
  // The repair is written with commas ("thứ hai, à không, thứ ba"), so the whole sentence is read as it was given.
  const q = quantities(String(text || '').normalize('NFC').replace(/thứ nhất/giu, 'thứ 1').replace(/đầu tiên/giu, 'thứ 1'));
  const own = q.ordinals.filter((n) => near.includes(n));
  const excluded = q.excluded.filter((n) => near.includes(n));
  const ordinals = own.length || excluded.length ? own : [...q.ordinals, ...near.filter((n) => n && !q.ordinals.length)];
  return { ordinals: [...new Set(ordinals)], excluded, unread: near.includes(null) && !ordinals.length };
}

const TITLE_OF = [['bai', 'viet'], ['bai'], ['chu', 'de'], ['tu', 'khoa'], ['idea'], ['y', 'tuong'], ['topic'], ['san', 'pham']];
const TITLE_ENDS = new Set(['cua', 'o', 'tren', 'ben', 'tai', 'sang', 'len', 'cho', 'vao', 'trong', 'thi', 'ma', 'va', 'roi', 'la', 'co', 'nao', 'nay', 'do', 'thu', 'so', 'website', 'web', 'site', 'trang']);
/**
 * The sentence without titles: our products are called what our websites are called ("Đăng bài Balo quà tặng cuối năm" is not
 * about baloquatang.net). Words in quotes, or after "bài", "chủ đề", "từ khóa", are a title, unless a website is written the
 * way websites are written there (in one word), or the name is all that was said and no other website was.
 */
function withoutTitles(text, sites) {
  const key = (s) => plain(s).replace(/[^a-z0-9]/g, '');
  const stems = sites.map((s) => key(s.domain.replace(/^www\./, '').replace(/\.[a-z.]{2,8}$/i, '')));
  const written = new Set([...stems, ...sites.map((s) => key(s.domain))]);
  const hidden = ' , ';
  const raw = String(text || '').normalize('NFC').replace(/["“«]([^"“”«»]+)["”»]/gu, (m, inner) => (inner.split(/\s+/).some((x) => written.has(key(x))) ? m : hidden)).split(/\s+/).filter(Boolean);
  const clear = raw.some((x) => written.has(key(x)));
  const out = [];
  for (let i = 0; i < raw.length;) {
    const noun = TITLE_OF.find((n) => n.every((y, k) => key(raw[i + k] || '') === y));
    if (!noun) { out.push(raw[i]); i += 1; continue; }
    out.push(...raw.slice(i, i + noun.length));
    i += noun.length;
    if (/[,.;:!?]$/.test(raw[i - 1])) continue;
    const span = [];
    while (i < raw.length && !TITLE_ENDS.has(key(raw[i]))) { span.push(raw[i]); i += 1; if (/[,.;:!?]$/.test(span.at(-1))) break; }
    const whole = key(span.join(''));
    const isName = !clear && (stems.includes(whole) || (span.length > 1 && whole.length >= 4 && stems.some((s) => s.includes(whole))));
    if (isName) out.push(...span); else out.push(...span.map((x) => (written.has(key(x)) ? x : hidden.trim())));
  }
  return out.join(' ');
}

/** Our goods, in words that are also parts of our domains. Alone they are goods ("khách muốn đặt balo"), not a half-said website. */
const GOODS = new Set(['balo', 'ba', 'lo', 'tui', 'xach', 'vai', 'canvas', 'khong', 'det', 'qua', 'tang']);
const POINTS_AT = new Set([...SITE_WORDS, 'cua', 'ben', 'mo']);
/** The sentence without goods, unless a word before them points at a website: "website balo", "Prepare của canvas". */
function withoutGoods(text) {
  const w = words(text);
  const goods = w.map((x) => GOODS.has(plain(x)));
  return w.map((x, i) => { let b = i; while (b > 0 && goods[b]) b -= 1; return goods[i] && !POINTS_AT.has(plain(w[b])) ? ',' : x; }).join(' ');
}
const WHICH_SITE = new RegExp(`(?:^| )(?:${SITE_WORDS.join('|')}) nào(?: |$)`);

/** Websites said by name. Two websites with the same name and different endings are not told apart by the name alone. */
function byName(sentence, sites) {
  const text = withoutTitles(sentence, sites);
  const list = sites.map((s) => ({ id: s.site_id, name: s.domain }));
  const bare = matchEntity(withoutGoods(text), list);
  // "Viết về balo quà tặng thì nên đưa cho website nào?" asks for a website; it does not name one.
  const { exact } = WHICH_SITE.test(words(text).join(' ')) ? bare : matchEntity(text, list);
  const candidates = exact.length ? [] : bare.candidates;
  const said = fold(text);
  const full = exact.filter((x) => said.includes(plain(x.name).replace(/^www\./, '')));
  const stem = (x) => plain(x.name).replace(/^www\./, '').split('.')[0];
  const twins = exact.filter((x) => !full.includes(x) && exact.some((y) => y !== x && stem(y) === stem(x) && !full.includes(y)));
  const kept = exact.filter((x) => full.includes(x) || !full.some((y) => stem(y) === stem(x)));
  return { exact: kept, unclear: twins.length ? twins : candidates };
}

const atOrdinal = (list, n) => { const x = list && (list.items || []).find((i) => i.ordinal === n); return x && x.site_id ? x.site_id : null; };

/**
 * @param {{ text: string, sites: {site_id, domain}[], lists?: object[], focus?: object, screen?: object }} from
 * @returns {{ references: {by, site_id, label, source, ordinal?, excluded?}[], question: string|null, among?: number[] }}
 */
function resolveSites({ text, sites, lists = [], focus = null, screen = null }) {
  const name = (id) => { const s = sites.find((x) => x.site_id === id); return s ? s.domain : 'một website ngoài phạm vi'; };
  const references = [];
  const ask = (question) => ({ references, question });
  const names = byName(text, sites);
  for (const x of names.exact) references.push({ by: 'name', site_id: x.id, label: x.name, source: 'text' });
  if (names.unclear.length) {
    const list = names.unclear.map((x) => x.name);
    return ask(list.length === 1 ? `Có phải bạn muốn nói ${list[0]}? Bạn trả lời bằng tên đầy đủ của website nhé.` : `Bạn muốn nói website nào: ${list.join(', ')}?`);
  }

  const said = siteOrdinals(text);
  // One website read on its own is not a list to count in: "website thứ ba" still means the last list of several.
  const siteLists = [...lists].reverse().filter((l) => SITE_LIST.test(l.kind || ''));
  const last = siteLists.find((l) => (l.items || []).length > 1) || siteLists[0] || null;
  const shown = screen && screen.visible_list && SITE_LIST.test(screen.visible_list.kind || '') ? screen.visible_list : null;
  const pick = (a, b, what, where) => {
    if (a && b && a !== b) return { question: `${what} có thể là ${name(a)} (${where[0]}) hoặc ${name(b)} (${where[1]}). Bạn muốn nói website nào?` };
    return { site_id: a || b, source: a && b ? 'both' : a ? where[2] : 'screen' };
  };
  if (said.unread) return ask('Tôi chưa rõ bạn nói website thứ mấy. Bạn cho biết tên website nhé.');
  for (const [list, excluded] of [[said.ordinals, false], [said.excluded, true]]) {
    for (const n of list) {
      const r = pick(atOrdinal(last, n), atOrdinal(shown, n), `Website thứ ${n}`, ['trong kết quả gần nhất', 'trong danh sách trên màn hình', 'list']);
      if (r.question) return ask(r.question);
      if (!r.site_id) return ask(last || shown ? `Danh sách website đang có không có website thứ ${n}. Bạn cho biết tên website nhé.` : 'Chưa có danh sách website nào để đếm thứ tự. Bạn cho biết tên website nhé.');
      references.push({ by: 'ordinal', ordinal: n, site_id: r.site_id, label: name(r.site_id), source: r.source, ...(excluded ? { excluded: true } : {}) });
    }
  }

  const w = words(text);
  // "kiểm tra abc.com, nó ...": the sentence itself says which one. With nothing to point to it may be an article or a
  // plan, so the planner decides.
  // The last answer was about several other websites: which of them "đó" is, its words tell and code cannot.
  const among = (focus && focus.among) || [];
  const that = w.some((x, i) => x === 'nó' || (SITE_WORDS.includes(x) && (THIS.slice(1).includes(w[i + 1]) || justNow(w, i + 1))));
  if (!references.length && among.length && that) return { references, question: null, among };
  if (!references.length && w.some((x, i) => SITE_WORDS.includes(x) && justNow(w, i + 1))) {
    const id = focus && (focus.site_id || focus.last_site_id);
    if (!id) return ask('Trong cuộc trao đổi này chưa nói riêng về website nào. Bạn cho biết tên website nhé.');
    references.push({ by: 'pronoun', site_id: id, label: name(id), source: 'focus' });
  } else if (!references.length && w.some((x, i) => x === 'nó' || (SITE_WORDS.includes(x) && THIS.includes(w[i + 1])))) {
    const r = pick(focus && focus.site_id, screen && screen.selected_site_id, 'Website bạn nhắc tới', ['ở yêu cầu trước', 'đang chọn trên màn hình', 'focus']);
    if (r.question) return ask(r.question);
    if (r.site_id) references.push({ by: 'pronoun', site_id: r.site_id, label: name(r.site_id), source: r.source });
  }
  return { references, question: null };
}

/** The website is written in `text`, and not as the end of a longer name (hopphat.com in mayhopphat.com). */
function mentions(text, domain) {
  const t = String(text).toLowerCase(); const d = domain.toLowerCase();
  for (let i = t.indexOf(d); i >= 0; i = t.indexOf(d, i + 1)) if (!/[a-z0-9-]/.test(t[i - 1] || ' ') && !/[a-z0-9-]/.test(t[i + d.length] || ' ')) return true;
  return false;
}

/**
 * What the conversation is about after the last answer. "Bản thử lúc đầu thiếu ở đâu?" → "Ở b.com": from there on "website
 * đó" is b.com, whatever website the steps before it read. Several websites in the answer and not the old one: `among`.
 */
function focusAfter(run) {
  const { among: _old, ...focus } = run.focus;
  const named = run.scope.sites.filter((s) => mentions(run.answer || run.question || '', s.domain)).map((s) => s.site_id);
  const held = focus.site_id || focus.last_site_id;
  if (!named.length || named.includes(held) || (held && run.references.some((r) => r.site_id === held))) return focus;
  return named.length === 1 ? { ...focus, site_id: named[0], last_site_id: named[0], item: null } : { ...focus, site_id: null, last_site_id: null, among: named };
}

/** What people call the rows of a list → the kinds of rows it may be. */
const ITEMS = [
  { said: ['bài', 'viết'], kinds: ['article', 'task', 'audit_draft'], name: 'bài' }, { said: ['bài'], kinds: ['article', 'task', 'audit_draft'], name: 'bài' },
  { said: ['idea'], kinds: ['idea'], name: 'Idea' }, { said: ['ý', 'tưởng'], kinds: ['idea'], name: 'Idea' },
  { said: ['chủ', 'đề'], kinds: ['topic'], name: 'chủ đề' }, { said: ['topic'], kinds: ['topic'], name: 'chủ đề' },
  { said: ['từ', 'khóa'], kinds: ['keyword'], name: 'từ khóa' }, { said: ['từ', 'khoá'], kinds: ['keyword'], name: 'từ khóa' },
];
/** The same words typed without accents; "bai" gets its accent back before this. */
const PLAIN_ITEMS = ITEMS.map((x) => ({ ...x, said: x.said.map(plain) }));

/**
 * Which row of a list a sentence means: "bài thứ 5", "Idea thứ hai" (the last list of that kind in the conversation, or the
 * one on screen) or "chủ đề này" (the row open on screen, or the one just talked about). Same rule as for websites: two
 * places that disagree make a question. With nothing to point to, the words are left to the planner, except an ordinal.
 */
function resolveItems({ text, lists = [], focus = null, screen = null }) {
  const w = tokens(text);
  const references = [];
  const ask = (question) => ({ references: [], question });
  const shown = (screen && screen.visible_list) || null;
  const same = (a, b) => a.id === b.id || (fold(a.label) === fold(b.label) && a.site_id === b.site_id);
  const add = (r) => { if (!references.some((x) => x.item.kind === r.item.kind && x.item.id === r.item.id)) references.push(r); };
  for (let i = 0; i < w.length; i += 1) {
    const noun = [...ITEMS, ...PLAIN_ITEMS].find((x) => x.said.every((y, k) => w[i + k] === y));
    if (!noun) continue;
    const at = i + noun.said.length;
    const row = (list, n) => { const x = list && noun.kinds.includes(list.kind) ? list.items.find((y) => y.ordinal === n) : null; return x ? { ...x, kind: list.kind } : null; };
    const push = (x, by, source, n) => add({ by, site_id: x.site_id || null, label: x.label, source, ...(n ? { ordinal: n } : {}), item: { kind: x.kind, id: x.id } });
    const choose = (a, b, what) => (a && b && !same(a, b) ? `${what} có thể là "${a.label}" (trong cuộc trao đổi này) hoặc "${b.label}" (trên màn hình). Bạn muốn nói mục nào?` : null);
    if (['thứ', 'số'].includes(w[at])) {
      const n = quantities(`website ${w.slice(w[at] === 'số' ? at + 1 : at, at + 5).join(' ')}`).ordinals[0];
      if (!n) continue;
      const list = [...lists].reverse().find((l) => noun.kinds.includes(l.kind)) || null;
      const a = row(list, n); const b = row(shown, n);
      const doubt = choose(a, b, `${noun.name[0].toUpperCase()}${noun.name.slice(1)} thứ ${n}`);
      if (doubt) return ask(doubt);
      if (!a && !b) return ask(list || (shown && noun.kinds.includes(shown.kind)) ? `Danh sách ${noun.name} đang có không có dòng thứ ${n}. Bạn cho biết tên giúp tôi.` : `Chưa có danh sách ${noun.name} nào để đếm thứ tự. Bạn cho biết tên giúp tôi.`);
      push(a || b, 'ordinal', a && b ? 'both' : a ? 'list' : 'screen', n);
    } else if (THIS.includes(w[at]) || THIS.map(plain).includes(w[at]) || justNow(w, at)) {
      const ids = shown && noun.kinds.includes(shown.kind) ? [screen.open_item || (screen.selected_ids.length === 1 ? screen.selected_ids[0] : null)].filter(Boolean) : [];
      const open = ids.length ? shown.items.find((x) => x.id === ids[0]) : null;
      const b = open && !justNow(w, at) ? { ...open, kind: shown.kind } : null;
      const talked = focus && focus.item && noun.kinds.includes(focus.item.kind) ? focus.item : null;
      const doubt = choose(talked, b, `"${w.slice(i, at + 1).join(' ')}"`);
      if (doubt) return ask(doubt);
      if (talked || b) push(b || talked, 'pronoun', talked && b ? 'both' : talked ? 'focus' : 'screen');
    }
  }
  return { references, question: null };
}

/** Menu words as they are said ("kho ai đia") replaced by their names, one tight group of words at a time. */
function menuWords(w) {
  const out = [];
  for (let i = 0; i < w.length;) {
    let n = 1;
    while (n <= 4 && !terms(w.slice(i, i + n).join(' ')).length) n += 1;
    const found = n <= 4 ? terms(w.slice(i, i + n).join(' ')) : [];
    if (found.length && !terms(w.slice(i + 1, i + n).join(' ')).includes(found[0])) { out.push(...words(found[0])); i += n; } else { out.push(w[i]); i += 1; }
  }
  return out;
}

/** The sentence without its website mentions, folded: what is left must be the order itself. */
function withoutSites(text, sites) {
  const w = tokens(text);
  const names = new Set(sites.flatMap((s) => { const d = plain(s.domain).replace(/^www\./, ''); return [d, d.replace(/\.[a-z.]{2,8}$/, '')]; }).map((x) => x.replace(/[^a-z0-9]/g, '')));
  const out = [];
  for (let i = 0; i < w.length;) {
    let n = 8;
    while (n && !names.has(plain(w.slice(i, i + n).join('')).replace(/[^a-z0-9]/g, ''))) n -= 1;
    if (n) { i += n; continue; }
    if (w[i] === 'nó') { i += 1; continue; }
    if (SITE_WORDS.includes(w[i]) && THIS.includes(w[i + 1])) { i += 2; continue; }
    if (SITE_WORDS.includes(w[i]) && justNow(w, i + 1)) { i += 3; continue; }
    if (isSiteOrdinal(w, i)) { i += 1; while (NUMBER_WORDS.includes(w[i]) || /^\d+$/.test(w[i] || '')) i += 1; continue; }
    out.push(w[i]);
    i += 1;
  }
  return plain(menuWords(out).join(' '));
}

module.exports = { fold, focusAfter, mentions, resolveItems, resolveSites, withoutSites };
