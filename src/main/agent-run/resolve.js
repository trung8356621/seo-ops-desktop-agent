'use strict';

/**
 * Which website a sentence means: a name, "website thứ ba" (the last website list of the Run, or the one on screen) or
 * "nó" (the website the Run is about, or the one selected on screen). Done by code, never by a model. When two places
 * point to different websites, or a name is only half said, the answer is a question: nothing is guessed.
 * Numbers, ordinals and names are read by shared/voice-text.js, the same way for typed and spoken orders.
 */

const { words, fold: plain, quantities, matchEntity, terms } = require('../../shared/voice-text');

const SITE_LIST = /^(web)?sites?$/;
const SITE_WORDS = ['website', 'web', 'site', 'trang'];
const NUMBER_WORDS = ['thứ', 'số', 'một', 'mốt', 'hai', 'ba', 'bốn', 'tư', 'năm', 'lăm', 'nhăm', 'sáu', 'bảy', 'bẩy', 'tám', 'chín', 'mười', 'mươi', 'chục', 'băm'];
const THIS = ['này', 'đó', 'ấy'];

const fold = (text) => plain(words(text).join(' '));
/** "thứ nhất" and "đầu tiên" are the first one, which the number rules do not know as a number. */
const tokens = (text) => words(words(text).join(' ').replace(/(^| )thứ nhất(?= |$)/g, '$1thứ 1').replace(/(^| )(website|web|site) đầu tiên(?= |$)/g, '$1$2 thứ 1'));
const isSiteOrdinal = (w, i) => SITE_WORDS.includes(w[i]) && (['thứ', 'số'].includes(w[i + 1]) || quantities(w.slice(i, i + 4).join(' ')).ordinals.length > 0);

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

/** Websites said by name. Two websites with the same name and different endings are not told apart by the name alone. */
function byName(text, sites) {
  const { exact, candidates } = matchEntity(text, sites.map((s) => ({ id: s.site_id, name: s.domain })));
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
 * @returns {{ references: {by, site_id, label, source, ordinal?, excluded?}[], question: string|null }}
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
  const last = [...lists].reverse().find((l) => SITE_LIST.test(l.kind || '')) || null;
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
  if (!references.length && w.some((x, i) => x === 'nó' || (SITE_WORDS.includes(x) && THIS.includes(w[i + 1])))) {
    const r = pick(focus && focus.site_id, screen && screen.selected_site_id, 'Website bạn nhắc tới', ['ở yêu cầu trước', 'đang chọn trên màn hình', 'focus']);
    if (r.question) return ask(r.question);
    if (r.site_id) references.push({ by: 'pronoun', site_id: r.site_id, label: name(r.site_id), source: r.source });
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
    if (isSiteOrdinal(w, i)) { i += 1; while (NUMBER_WORDS.includes(w[i]) || /^\d+$/.test(w[i] || '')) i += 1; continue; }
    out.push(w[i]);
    i += 1;
  }
  return plain(menuWords(out).join(' '));
}

module.exports = { fold, resolveSites, withoutSites };
