'use strict';
// What a spoken (or typed) Vietnamese order says, read by fixed rules and never by a model: numbers, month, negation,
// which website, a confirmation. Used on every transcript, whatever recognised it, and to score recognisers.
// Two rules hold everywhere: a negation is never repaired or dropped, and what is unclear is returned as unclear.

const { CONSTRAINTS } = require('./agent-run-contract');

/**
 * Words of a sentence. Many people type without accents ("chua giao cho ai"): then the few words these rules depend on
 * get theirs back, by their neighbours. Doubt goes the safe way: one prohibition too many, never one too few.
 */
const words = (text) => { const w = split(text); return w.length && w.every((x) => x === fold(x)) ? accented(w) : w; };
const PLAIN_WORDS = { khong: 'không', chua: 'chưa', dung: 'đừng', cam: 'cấm', khoi: 'khỏi', duyet: 'duyệt', gui: 'gửi', luu: 'lưu', thang: 'tháng', thu: 'thứ', tru: 'trừ', bo: 'bỏ', go: 'gỡ', nao: 'nào', bai: 'bài', cau: 'cấu', cai: 'cài', nhat: 'nhất', dau: 'đầu', tien: 'tiên', huy: 'hủy', xac: 'xác', nhan: 'nhận', chi: 'chỉ', lap: 'lập', chay: 'chạy', truoc: 'trước', thoi: 'thôi', mot: 'một', bon: 'bốn', bay: 'bảy', tam: 'tám', chin: 'chín', tram: 'trăm', chuc: 'chục', nguoi: 'người', ma: 'mà', gi: 'gì', them: 'thêm', nua: 'nữa', moi: 'mỗi' };
const UNITS = new Set(['mot', 'hai', 'ba', 'bon', 'tu', 'nam', 'sau', 'bay', 'tam', 'chin']);
function accented(w) {
  return w.map((x, i) => {
    const before = w[i - 1]; const after = w[i + 1];
    if (x === 'dung' && (after === 'lai' || w.length === 1)) return 'dừng';
    if (x === 'lai') return 'lại';
    if (x === 'dang' && (NOT_PLAIN.has(before) || NOT_PLAIN.has(w[i - 2]) || after === 'bai' || after === 'len')) return 'đăng';
    if (x === 'thu' && (before === 'lap' || before === 'chay')) return 'thử';
    if (x === 'muoi') return UNITS.has(before) ? 'mươi' : 'mười';
    if (x === 'lam' && before === 'muoi') return 'lăm';
    if (x === 'lam' && after === 'gi') return 'làm';
    if (x === 'thuc' && after === 'hien') return 'thực';
    if (x === 'hien' && before === 'thuc') return 'hiện';
    if (before === 'thang' && ['toi', 'nay'].includes(x)) return { toi: 'tới', nay: 'này' }[x];
    if (x === 'nam') return 'năm';
    // "thang sau", "bai sau" mean next; only "sau muoi", "sau bai" and "sau website" are the number.
    if (x === 'sau') return before !== 'thang' && ['muoi', 'bai', 'website', 'web', 'nguoi', 'idea'].includes(after) ? 'sáu' : 'sau';
    return PLAIN_WORDS[x] || x;
  });
}
const NOT_PLAIN = new Set(['khong', 'chua', 'dung', 'cam', 'khoan', 'khoi']);
const split = (text) => String(text || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}./%-]+/gu, ' ').replace(/(^|\s)[./-]+|[./-]+(?=\s|$)/g, ' ').trim().split(/\s+/).filter(Boolean);
const fold = (text) => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const compact = (text) => fold(text).replace(/[^a-z0-9]/g, '');

// ---- numbers ----
const DIGIT = { một: 1, mốt: 1, hai: 2, ba: 3, bốn: 4, tư: 4, năm: 5, lăm: 5, nhăm: 5, sáu: 6, bảy: 7, bẩy: 7, tám: 8, chín: 9 };
const TENS = new Set(['mươi', 'chục']);
const YEAR_AFTER = new Set(['nay', 'sau', 'trước', 'ngoái', 'tới', 'này']);

/** Reads one number starting at i: {value, next} or null. "Năm" is 5 unless it is the word for year. */
function numberAt(w, i) {
  if (/^\d+$/.test(w[i] || '')) return { value: Number(w[i]), next: i + 1 };
  if (w[i] === 'năm' && (YEAR_AFTER.has(w[i + 1]) || /^20\d\d$/.test(w[i + 1] || ''))) return null;
  if (w[i] === 'ba' && w[i + 1] === 'lô') return null; // balo, not three
  let value = 0; let at = i;
  if (DIGIT[w[at]] && w[at + 1] === 'trăm') { value = DIGIT[w[at]] * 100; at += 2; if (w[at] === 'linh' || w[at] === 'lẻ') at += 1; }
  const hundred = value > 0;
  if (w[at] === 'băm') { value += 30; at += 1; if (DIGIT[w[at]]) { value += DIGIT[w[at]]; at += 1; } return { value, next: at }; }
  if (w[at] === 'mười') { value += 10; at += 1; if (DIGIT[w[at]] && w[at] !== 'mốt' && !(w[at] === 'năm')) { value += DIGIT[w[at]]; at += 1; } return { value, next: at }; }
  if (!DIGIT[w[at]] || ['mốt', 'lăm', 'nhăm'].includes(w[at])) return hundred ? { value, next: at } : null;
  const first = DIGIT[w[at]];
  if (TENS.has(w[at + 1])) { value += first * 10; at += 2; if (DIGIT[w[at]] && w[at] !== 'năm') { value += DIGIT[w[at]]; at += 1; } return { value, next: at }; }
  // "hai mốt", "ba lăm", "hai bảy": tens said without "mươi". Not "ba năm" (three years) and not two separate counts.
  if (DIGIT[w[at + 1]] && w[at + 1] !== 'năm' && !(w[at + 1] === 'ba' && w[at + 2] === 'lô')) return { value: value + first * 10 + DIGIT[w[at + 1]], next: at + 2 };
  return { value: value + first, next: at + 1 };
}

const ONES = ['', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
/** 30 → "ba mươi". Numbers are read back in both forms, because 13/30 and 15/50 sound alike. */
function numberWords(n) {
  const v = Number(n);
  if (!Number.isInteger(v) || v < 0 || v > 999) return String(n);
  if (v === 0) return 'không';
  if (v >= 100) { const r = v % 100; return `${ONES[Math.floor(v / 100)]} trăm${r ? ` ${r < 10 ? 'linh ' : ''}${numberWords(r)}` : ''}`; }
  if (v < 10) return ONES[v];
  const t = Math.floor(v / 10); const o = v % 10;
  const tail = o === 5 ? 'lăm' : o === 1 && t > 1 ? 'mốt' : ONES[o];
  return `${t === 1 ? 'mười' : `${ONES[t]} mươi`}${tail ? ` ${tail}` : ''}`;
}
const readBack = (n) => `${n}, ${numberWords(n)}`;

const REPAIR = /(?:^|\s)(?:à|ờ|ý)\s+(?:không|nhầm|tôi\s+là)(?=\s|$|[,.])/iu;

/**
 * month {month, year|null}, ordinals ("website thứ ba", "website hai"), excluded ordinals ("trừ website thứ hai") and
 * the remaining numbers. After "à không" only what follows counts; the earlier value is kept as `superseded`.
 */
function quantities(text) {
  const raw = String(text || '').normalize('NFC');
  const cut = REPAIR.exec(raw);
  const said = cut ? raw.slice(cut.index + cut[0].length) : raw;
  const out = scan(said);
  if (cut) {
    const before = scan(raw.slice(0, cut.index));
    out.superseded = before.numbers;
    if (!out.numbers.length) { out.numbers = before.numbers; out.superseded = []; }
    out.month = out.month || before.month;
    if (!out.ordinals.length) { out.ordinals = before.ordinals; out.excluded = before.excluded; }
  }
  return out;
}

/** "mỗi website 2 Idea", "cả hai website ba bài": w[i] is each website, so the number after it counts something else. */
const eachSite = (w, i) => ['mỗi', 'từng', 'mọi', 'moi', 'tung'].includes(w[i - 1]) || ['cả', 'ca'].includes(w[i - 2]);

function scan(text) {
  const w = words(text);
  const out = { month: null, numbers: [], ordinals: [], excluded: [], superseded: [] };
  let except = false;
  for (let i = 0; i < w.length;) {
    if (w[i] === 'trừ') { except = !['số', 'phần', 'đi'].includes(w[i + 1]); i += 1; continue; } // "trừ số đã giao" leaves out no website
    if (w[i] === 'tháng') {
      const slash = /^(\d{1,2})[/-](20\d\d)$/.exec(w[i + 1] || '');
      // The month is one word or "mười (một|hai)": "tháng hai năm hai bảy" is month 2 of 2027, not 25.
      const m = slash ? { value: Number(slash[1]), next: i + 2 } : monthAt(w, i + 1);
      if (m && m.value >= 1 && m.value <= 12) {
        let year = slash ? Number(slash[2]) : null; let next = m.next;
        if (!year && w[next] === 'năm') { const y = numberAt(w, next + 1); if (y && (y.value >= 2000 || (y.value >= 20 && y.value < 100))) { year = y.value >= 2000 ? y.value : 2000 + y.value; next = y.next; } }
        out.month = { month: m.value, year }; i = next; continue;
      }
    }
    if (w[i] === 'thứ' || ((w[i] === 'website' || w[i] === 'web' || w[i] === 'trang') && w[i + 1] !== 'thứ' && !eachSite(w, i))) {
      const n = w[i] === 'thứ' && w[i + 1] === 'nhất' ? { value: 1, next: i + 2 } : numberAt(w, i + 1);
      if (n) { (except ? out.excluded : out.ordinals).push(n.value); i = n.next; continue; }
    }
    if (w[i] === 'đầu' && w[i + 1] === 'tiên') { (except ? out.excluded : out.ordinals).push(1); i += 2; continue; }
    const n = numberAt(w, i);
    if (n) { out.numbers.push(n.value); i = n.next; continue; }
    i += 1;
  }
  return out;
}

function monthAt(w, i) {
  if (/^\d{1,2}$/.test(w[i] || '')) return { value: Number(w[i]), next: i + 1 };
  if (w[i] === 'giêng') return { value: 1, next: i + 1 };
  if (w[i] === 'chạp') return { value: 12, next: i + 1 };
  if (w[i] === 'mười') return w[i + 1] === 'một' || w[i + 1] === 'hai' ? { value: 10 + DIGIT[w[i + 1]], next: i + 2 } : { value: 10, next: i + 1 };
  return DIGIT[w[i]] ? { value: DIGIT[w[i]], next: i + 1 } : null;
}

// ---- negation → prohibitions ----
const NOT = new Set(['đừng', 'chưa', 'không', 'khoan', 'chớ', 'khỏi', 'cấm']);
const VERBS = [['no_assign', /^giao$/], ['no_approve', /^duyệt$/], ['no_publish', /^(?:đăng|publish)$/], ['no_settings_change', /^(?:cấu|cài)$/], ['simulate_only', /^(?:lưu|ghi)$/]];

/**
 * Prohibitions a sentence sets, read before any model sees it. `unclear` = double negation ("không phải là không giao"):
 * ask. `lift` = the Manager asks to remove one; removing is never done here, it needs its own confirmation.
 */
function prohibitions(text) {
  const w = words(text);
  const set = new Set(); const lift = new Set(); let unclear = false;
  for (let i = 0; i < w.length; i += 1) {
    const verb = VERBS.find(([, re]) => re.test(w[i]))?.[0] || (w[i] === 'gửi' && w.slice(i, i + 5).some((x) => x === 'wordpress' || x === 'wp') ? 'no_publish' : null);
    if (!verb) continue;
    const from = Math.max(0, i - 3);
    const nots = []; for (let k = from; k < i; k += 1) if (NOT.has(w[k])) nots.push(k);
    if (!nots.length) continue;
    const at = nots[nots.length - 1];
    if (w[at] === 'cấm' && w.slice(Math.max(0, at - 3), at).some((x) => x === 'bỏ' || x === 'gỡ' || x === 'hết')) { lift.add(verb); continue; }
    // "các bài chưa giao" describes articles, it orders nothing.
    if (w[at] === 'chưa' && w.slice(Math.max(0, at - 2), at).some((x) => ['bài', 'idea', 'nào', 'website'].includes(x))) continue;
    // A negation of the negation, up to three words before it.
    if (w.slice(Math.max(0, at - 3), at).some((x) => NOT.has(x))) { unclear = true; continue; }
    set.add(verb);
  }
  const line = ` ${w.join(' ')} `;
  if (/ (?:chỉ xem|chỉ lập thử|lập thử|chạy thử|xem thôi|xem trước thôi) /.test(line)) set.add('simulate_only');
  // "chưa thực hiện gì thêm", "đừng làm gì cả": nothing at all is to be written.
  if (/ (?:chưa|không|đừng|khoan|chớ|khỏi) (?:được |cần |phải )?(?:thực hiện|làm|ghi|đổi|sửa) (?:thêm )?gì /.test(line)) set.add('simulate_only');
  return { constraints: [...set].filter((c) => c in CONSTRAINTS), lift: [...lift], unclear };
}

// ---- which website or person ----
const SPOKEN = [[/\b(?:gi|gờ|ji) ét (?:xi|si|xê|sê)\b/gu, 'GSC'], [/pờ ri pe|pri pe/gu, 'Prepare'], [/kho ai đia/gu, 'Kho Idea'], [/ai đia/gu, 'Idea'], [/plan ninh|pờ lan ninh/gu, 'Planning']];
/** Menu words as they are said. Fixed and short; a new one is added only after a Manager confirmed it. */
function terms(text) {
  let s = ` ${words(text).join(' ')} `; const found = [];
  for (const [re, name] of SPOKEN) if (s.search(new RegExp(re.source.replace(/\\b/g, ''), 'u')) >= 0) { found.push(name); s = s.replace(new RegExp(re.source.replace(/\\b/g, ''), 'gu'), ' '); }
  return found;
}

/**
 * The named thing among `list` [{id, name}]: exact = said in full (spaces and accents do not matter). Anything less is
 * only a candidate, one or many, and has to be asked; the first of several is never taken.
 */
function matchEntity(text, list) {
  const w = words(text); const grams = [];
  for (let i = 0; i < w.length; i += 1) for (let n = 1; n <= 8 && i + n <= w.length; n += 1) grams.push({ key: compact(w.slice(i, i + n).join('')), i, n });
  const rows = (list || []).map((x) => ({ item: x, stem: compact(String(x.name || '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\.[a-z.]{2,8}$/i, '')), full: compact(x.name) }));
  const exact = rows.map((r) => ({ ...r, hit: grams.filter((g) => g.key === r.stem || g.key === r.full).sort((a, b) => b.n - a.n)[0] })).filter((r) => r.hit);
  // "congtybalo" said inside a longer full name is that longer name.
  const kept = exact.filter((r) => !exact.some((o) => o !== r && o.stem.length > r.stem.length && o.hit.i <= r.hit.i && o.hit.i + o.hit.n >= r.hit.i + r.hit.n));
  if (kept.length) return { exact: kept.map((r) => r.item), candidates: [] };
  const best = Math.max(0, ...grams.filter((g) => g.key.length >= 4 && !COMMON.has(g.key) && rows.some((r) => r.stem.includes(g.key))).map((g) => g.key.length));
  const keys = grams.filter((g) => g.key.length === best).map((g) => g.key);
  return { exact: [], candidates: best ? rows.filter((r) => keys.some((k) => r.stem.includes(k))).map((r) => r.item) : [] };
}
const COMMON = new Set(['cong', 'congty', 'website', 'khong', 'xuong', 'giao']);

// ---- confirmation of a waiting order ----
const WITHDRAW = / (?:mà thôi|thôi khỏi|thôi bỏ|à thôi|hủy|huỷ|khoan|đừng|không|chưa) /;
/**
 * Compares a sentence with the one order that waits: {verb, number, expires_at, changed}. Only 'ok' confirms.
 * Not connected to any write in AG-02: Voice may not approve, hand over or publish yet.
 */
function confirmation(text, pending, now = Date.now()) {
  if (!pending) return 'none_waiting';
  const line = ` ${words(text).join(' ')} `;
  if (WITHDRAW.test(line)) return 'withdrawn';
  if (!/ xác nhận /.test(line) || !line.includes(` ${pending.verb} `)) return 'too_vague';
  const { numbers, superseded } = quantities(text);
  if (!numbers.length) return 'too_vague';
  if (numbers.length !== 1 || superseded.length || numbers[0] !== Number(pending.number)) return 'mismatch';
  if (pending.changed) return 'changed';
  if (Number(pending.expires_at) <= now) return 'expired';
  return 'ok';
}

/** "Dừng", also with a prohibition after it: "dừng lại, chưa thực hiện gì thêm", "dừng, khoan giao". Another order after it is no stop. */
const STOP = /^(?:(?:thôi|ok|rồi|à|ừ) )?(?:dừng|ngừng|stop)(?: lại| ngay| đi| hết| luôn| nhé| đã)*(?:(?: và)? (?:chưa|không|đừng|khoan|chớ|khỏi)(?: được| cần| phải| có)? (?:thực hiện|làm|chạy|ghi|đổi|sửa|giao|duyệt|đăng|gửi|lưu)(?: (?:thêm|gì|nữa|cả|hết|nhé|tiếp|việc|bài|nào|ai|cho|đâu|lên|wordpress))*)*$/;
const isStop = (text) => STOP.test(words(text).join(' '));

/** Nothing but a yes: "ok", "đồng ý, lưu hết đi". A number, a website or a "but" makes it an order of its own. */
const YES = new Set(['ok', 'oke', 'okay', 'okie', 'được', 'đồng', 'xác', 'chốt', 'lưu', 'ừ', 'vâng', 'dạ', 'đúng', 'yes'].map(fold));
const YES_TOO = new Set([...YES, 'ý', 'nhận', 'rồi', 'làm', 'đi', 'luôn', 'hết', 'nhé', 'nha', 'em', 'anh', 'giúp', 'mình', 'tôi', 'tất', 'cả', 'idea', 'này', 'đó', 'các', 'cho', 'vào', 'kho', 'thế', 'vậy', 'cứ', 'lại'].map(fold));
const isYes = (text) => { const w = split(text).map(fold); return w.length > 0 && w.every((x) => YES_TOO.has(x)) && w.some((x) => YES.has(x)); };

/** Articles for each writer: "mỗi người 30 bài", "30 bài một người". null when it is not said or said twice differently. */
function perWriter(text) {
  const w = words(text); const WHO = ['người', 'bạn', 'writer', 'nhân'];
  const found = new Set();
  w.forEach((x, i) => {
    if (x !== 'bài') return;
    let n = null;
    for (let k = Math.max(0, i - 4); k < i && !n; k += 1) { const r = numberAt(w, k); if (r && r.next === i) n = { value: r.value, at: k }; }
    if (!n) return;
    const before = w.slice(Math.max(0, n.at - 4), n.at); const after = w.slice(i + 1, i + 4);
    if (before.some((y, k) => y === 'mỗi' && WHO.includes(before[k + 1])) || (['mỗi', 'một', '/'].includes(after[0]) && WHO.includes(after[1]))) found.add(n.value);
  });
  return found.size === 1 ? [...found][0] : null;
}

/** "tháng này", "tháng sau", "tháng trước" as months from now: 0, 1, -1; null when none is said. */
function monthShift(text) {
  const m = / tháng (này|nay|sau|tới|trước) /.exec(` ${words(text).join(' ')} `);
  return m ? { này: 0, nay: 0, sau: 1, tới: 1, trước: -1 }[m[1]] : null;
}

/** Everything the rules read in one sentence. `raw` is always kept next to it. */
function understand(text, { sites = [] } = {}) {
  const q = quantities(text); const p = prohibitions(text); const site = matchEntity(text, sites);
  return { raw: String(text || ''), stop: isStop(text), ...q, ...p, terms: terms(text), sites: site.exact, site_candidates: site.candidates };
}

module.exports = { words, fold, eachSite, quantities, perWriter, monthShift, numberWords, readBack, prohibitions, terms, matchEntity, confirmation, isStop, isYes, understand };
