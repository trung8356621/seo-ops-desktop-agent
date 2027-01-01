'use strict';

/**
 * What of SEO-OPS and of the order may leave this machine for a model. One place for every provider: planners get a turn
 * that went through a Shield, and what a planner answers comes back through the same Shield.
 *
 *  1. Fields: only the fields a tool declares (privacy-fields.js), only rows of the websites of the Run.
 *  2. People: staff become NS-01, other people NG-01. The codes stay the same for the whole conversation (kept in the
 *     Run on this machine) and are turned back into names here, never by the model.
 *  3. Contacts and secrets (e-mail, phone, password, token, key, card, identity number) are taken out of every text.
 *  4. The finished text is checked once more right before it is sent. Anything left: nothing is sent.
 */

const { fieldsOf } = require('./privacy-fields');

const HIDDEN = { email: '[đã ẩn email]', phone: '[đã ẩn số điện thoại]', secret: '[đã ẩn mật khẩu hoặc khóa]', number: '[đã ẩn số giấy tờ hoặc tài khoản]', address: '[đã ẩn địa chỉ]' };
const { HIDDEN_LABEL } = require('../../shared/agent-run-contract');
const AGAIN = 'conversation.result.read';
const PLACEHOLDER = /\[đã ẩn [^\]]{1,40}\]/u;

const PRIVACY_RULES = [
  'Tên người đã được thay bằng mã: NS-01 là nhân sự, NG-01 là người khác. Cùng một mã luôn là cùng một người trong cả cuộc trao đổi. Cần nhắc tới ai thì viết nguyên mã đó, ứng dụng tự hiện tên thật cho người dùng. Không đoán tên, không giải thích về mã.',
  'Chỗ ghi "[đã ẩn ...]" là thông tin không được gửi cho bạn. Không đoán, không hỏi lại giá trị, không đưa vào Idea hay vào đầu vào của công cụ. Người dùng hỏi đúng thông tin đó thì nói là phần này không gửi cho AI, xem trực tiếp trên SEO-OPS.',
];

// ---- texts ------------------------------------------------------------------------------------------------------------

const fold = (s) => [...s].map((c) => (c === 'đ' || c === 'Đ' ? 'd' : c.normalize('NFD').replace(/\p{M}/gu, '') || c)[0]).join('').toLowerCase();
const words = (s) => String(s).normalize('NFC').trim().split(/\s+/).filter(Boolean);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EDGE_L = '(?<![\\p{L}\\p{N}_])';
const EDGE_R = '(?![\\p{L}\\p{N}_])';

const SURNAMES = new Set('nguyễn trần lê phạm huỳnh hoàng phan vũ võ đặng bùi đỗ hồ ngô dương lý đinh đoàn trịnh trương lương mai tô cao tạ châu lâm phùng quách tăng thái hà kiều đào vương triệu la lưu'.split(' '));
const PLAIN_SURNAMES = new Set('nguyễn trần phạm huỳnh phan đặng bùi ngô đinh đoàn trịnh trương phùng quách lê'.split(' ')); // not everyday words of their own
const MIDDLES = new Set('văn thị đức hữu ngọc thanh minh quang xuân hoài thu kim bảo gia đình công quốc anh hồng thùy thúy phương mỹ tuấn trọng khánh như tấn thành duy nhật diễm tuyết bích cẩm'.split(' '));
const NOT_PEOPLE = new Set('quốc rịa nà tấm em chị giáo bầu bé rể dâu hai ba tư năm sáu bảy tám chín mười đẹp'.split(' '));
const FORM_OF_ADDRESS = /(^|[.!?:;,(\n]\s*|[\p{L}\p{N}]\s+)([Aa]nh|[Cc]hị|[Cc]ô|[Cc]hú|[Bb]ác|[Ôô]ng|[Bb]à)\s+(\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+){0,3})(?![\p{L}\p{N}-])/gu;
/** Words that stand before the name of a person in an order or a note. */
const LEADS = '(?:anh|chị|em|bạn|cô|chú|bác|ông|bà|nhân viên|biên tập viên|biên tập|người viết|cộng tác viên|ctv|giao(?: bài)? cho|giao|của|với|cho|bởi|do)';
const ORDER_LEADS = '(?:anh|chị|bạn|nhân viên|biên tập viên|người viết|ctv|giao(?: bài)? cho)';

/** After a capitalised word that opens a sentence: it is someone, not "Lan can" or "Mai" (tomorrow). */
const DOES = /^\s*(?:,|(?:đang|đã|sẽ|chưa|còn|có|được|viết|làm|nhận|nghỉ|phụ trách|và|với|tháng|tuần|hôm|thì|là|ơi|bao nhiêu|mấy)(?!\p{L}))/iu;

const digits = (s) => String(s).replace(/\D/g, '');
const luhn = (d) => [...d].reverse().reduce((a, c, i) => { let n = Number(c); if (i % 2) { n *= 2; if (n > 9) n -= 9; } return a + n; }, 0) % 10 === 0;
const dateLike = (s) => /\d{1,2}[-./]\d{1,2}[-./]\d{4}|\d{4}[-./]\d{1,2}[-./]\d{1,2}/.test(s);

/** [kind, pattern, accept?(match, groups) → replacement or null to leave it] in the order they are applied. */
const SECRETS = [
  ['secret', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g],
  ['secret', /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, (m, g) => `${g[0]}${HIDDEN.secret}@`],
  ['secret', /([?&](?:access_token|token|key|api_key|apikey|signature|sig|code|password|secret|auth)=)[^&\s"'<>)]+/gi, (m, g) => `${g[0]}${HIDDEN.secret}`],
  ['secret', /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, (m, g) => `${g[0]} ${HIDDEN.secret}`],
  ['secret', /(?<![\p{L}\p{N}])((?:mật khẩu|mat khau|password|passwd|pwd|token|api[ _-]?key|khóa api|secret|client[ _-]?secret|mã otp|otp|mã pin|cvv)(?: [\p{L}\p{N}]{1,20}){0,3}\s*(?:là|is|[:=])\s*|(?:pass|mk)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/giu, (m, g) => (/^(?:gì|sao|cái|một|bao|nào|the|what|a|\[đã)$/iu.test(g[1]) || g[1].startsWith('[đã') ? null : `${g[0]}${HIDDEN.secret}`)],
  ['secret', /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{12,}|\bgh[pousr]_[A-Za-z0-9]{16,}|\bgithub_pat_[A-Za-z0-9_]{16,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\b(?:AKIA|ASIA)[A-Z0-9]{12,}|\bAIza[A-Za-z0-9_-]{20,}|\bya29\.[A-Za-z0-9._-]+|\bGOCSPX-[A-Za-z0-9_-]{10,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g],
  ['secret', /(?<![A-Za-z0-9_/-])[A-Za-z0-9_-]{28,}(?![A-Za-z0-9_/-])/g, (m) => (/[a-z]/.test(m) && /[A-Z]/.test(m) && /\d/.test(m) ? HIDDEN.secret : null)],
  ['email', /[\p{L}\p{N}._%+-]+\s?(?:@|\(at\)|\[at\])\s?[\p{L}\p{N}-]+(?:\s?(?:\.|\(dot\)|\[dot\])\s?[\p{L}\p{N}-]+)+/giu],
  ['number', /(?<![\p{L}\p{N}])((?:cccd|cmnd|căn cước(?: công dân)?|chứng minh(?: nhân dân| thư)?|hộ chiếu|stk|số tài khoản|tài khoản(?: ngân hàng)?|số thẻ)[^\d\n]{0,30})([A-Z]?\d[\d .-]{6,24}\d)/giu, (m, g) => `${g[0]}${HIDDEN.number}`],
  ['number', /(?<![\d.,/-])\d(?:[ -]?\d){12,18}(?![\d.,/-])/g, (m) => (luhn(m.replace(/\D/g, '')) && !dateLike(m) ? HIDDEN.number : null)],
  ['phone', /(?<![\p{L}\p{N}.,/-])(?:\+?84|0084|0)[\s.()-]{0,2}\d(?:[\s.()-]{0,2}\d){7,9}(?![\p{L}\p{N}])/gu, (m) => { const n = m.replace(/\D/g, '').replace(/^(?:0084|84)/, '0').length; return dateLike(m) || /^0\.\d+$/.test(m) || n < 9 || n > 11 ? null : HIDDEN.phone; }],
  ['phone', /(?<![\p{L}\p{N}.,/-])\+\d{1,3}(?:[\s.()-]{0,2}\d){7,12}(?![\p{L}\p{N}])/gu],
  ['phone', /(?<![\p{L}\p{N}.,/-])1[89]00[\s.-]?\d{2}[\s.-]?\d{2}(?![\p{L}\p{N}])/gu],
  ['number', /(?<![\p{L}\p{N}.,/-])0\d{11}(?![\p{L}\p{N}.,/-])/gu], // an identity card on its own
  ['address', /(?<![\p{L}\p{N}])((?:địa chỉ(?: nhà| giao hàng| nhận hàng| liên hệ)?|đ\/c)\s*:\s*)([^;\n"]{6,160})/giu, (m, g) => (g[1].startsWith('[đã') ? null : `${g[0]}${HIDDEN.address}`)],
];

/** Contacts and secrets out of one text; `seen(kind, what)` is told once per removal. */
function withoutPrivate(text, seen = () => {}) {
  let out = text;
  for (const [kind, re, accept] of SECRETS) {
    out = out.replace(re, (m, ...rest) => {
      const at = rest.findIndex((x) => typeof x === 'number');
      const to = accept ? accept(m, rest.slice(0, at)) : HIDDEN[kind];
      if (to === null || to === m) return m;
      seen(kind, m);
      return to;
    });
  }
  return out;
}

// ---- people -----------------------------------------------------------------------------------------------------------

/** Fields whose whole value is the name of a person, whatever it looks like. */
const PERSON_KEY = /^(?:staff|assignee|assigned_to|writer|writer_name|user_name|display_name|full_name|author|editor|reviewer|approver|owner_name|actor_name|(?:approved|created|updated|reviewed|confirmed|assigned|requested)_by(?:_name)?|customer|customer_name|contact_name)$/;
/** Lists whose rows are people: `name` and `label` of a row are its name. */
const PEOPLE_LIST = /^(?:writers|staff|people|members|users|assignees)$/;
const CODE = /(?<![\p{L}\p{N}])(NS|NG)-0*(\d{1,4})(?!\p{N})/giu;

class Shield {
  /**
   * @param {{ people?: {code, name, kind}[], roster?: string[], sites?: number[] }} o people: the codes this conversation
   *   already has; roster: the staff of the account, so a name typed by the person is known before anything was read.
   */
  constructor({ people = [], roster = [], sites = null } = {}) {
    this.people = people.map((p) => ({ ...p }));
    this.sites = sites;
    this.counts = {};
    this.droppedFields = new Set();
    this.gone = new Set(); // digits of phones, accounts and cards taken out: they may not come back in pieces either
    this.names = new Map(this.people.map((p) => [this.key(p.name), p]));
    this.roster = [...new Set(roster.map((n) => words(n).join(' ')).filter((n) => n.length > 1))];
    this.build();
  }

  key(name) { return words(name).join(' ').toLowerCase(); }

  seen(kind, what = '') {
    this.counts[kind] = (this.counts[kind] || 0) + 1;
    const d = ['phone', 'number'].includes(kind) ? digits(what).replace(/^(?:0084|84|0)/, '') : '';
    if (d.length >= 8) this.gone.add(d);
  }

  /** The code of one person, given at the first time the name is met. */
  code(name, kind = 'staff') {
    const clean = words(name).join(' ');
    let p = this.names.get(this.key(clean));
    if (!p) {
      const prefix = kind === 'staff' ? 'NS' : 'NG';
      const n = this.people.filter((x) => x.code.startsWith(prefix)).reduce((a, x) => Math.max(a, Number(x.code.slice(3))), 0) + 1;
      p = { code: `${prefix}-${String(n).padStart(2, '0')}`, name: clean, kind };
      this.people.push(p);
      this.names.set(this.key(clean), p);
      this.build();
    }
    this.seen(p.kind);
    return p.code;
  }

  /** A short form that several people share stands for each of them: "NS-03 hoặc NS-04". */
  anyOf(names) { return names.map((n) => this.code(n)).join(' hoặc '); }

  /** Patterns for the known names, longest first. */
  build() {
    const all = [...new Map([...this.roster.map((name) => [this.key(name), { name, kind: 'staff' }]), ...this.people.map((p) => [this.key(p.name), p])]).values()];
    this.whole = all.filter((p) => words(p.name).length > 1).sort((a, b) => b.name.length - a.name.length)
      .map((p) => ({ ...p, re: new RegExp(`${EDGE_L}${words(fold(p.name)).map(esc).join('\\s+')}${EDGE_R}`, 'gu') }));
    // Short forms people really use: the last two words, or the given name alone. Shared by several people: all of them, so nobody is chosen and the model still sees who it can be.
    const staff = all.filter((p) => p.kind === 'staff');
    const short = new Map();
    for (const p of staff) {
      const w = words(p.name);
      for (const s of [...(w.length > 2 ? [w.slice(-2).join(' ')] : []), w.at(-1)]) { const k = s.toLowerCase(); short.set(k, [...new Set([...(short.get(k) || []), p.name])]); }
    }
    this.short = [...short.entries()].filter(([k]) => /\p{L}{2}/u.test(k)).map(([k, names]) => ({ key: k, size: k.split(' ').length, names }));
  }

  /** Every known or recognisable name of a person in a text becomes its code. `order`: the words of the person itself. */
  withoutNames(text, { order = false } = {}) {
    let t = text.normalize('NFC');
    // A text that already looks like a code is kept apart, so turning codes back can never change it.
    t = t.replace(CODE, (m) => this.code(m, 'person'));
    const cut = (re, folded, accept) => {
      const source = folded ? fold(t) : t;
      if (folded && source.length !== t.length) return; // letters outside the Vietnamese alphabet: only the exact rules below
      let out = ''; let from = 0;
      for (const m of source.matchAll(re)) {
        const real = t.slice(m.index, m.index + m[0].length);
        const to = accept(real, m, m.index);
        if (to) { out += t.slice(from, m.index) + to; from = m.index + m[0].length; }
      }
      t = out + t.slice(from);
    };
    for (const p of this.whole) cut(p.re, true, (real) => (this.key(real) === this.key(p.name) || fold(real) === real.toLowerCase() ? this.code(p.name, p.kind) : null));
    const isName = (w) => /^\p{Lu}/u.test(w);
    for (const s of this.short.filter((x) => x.size === 2)) {
      cut(new RegExp(`${EDGE_L}${s.key.split(' ').map(esc).join('\\s+')}${EDGE_R}`, 'giu'), false, (real) => (words(real).every(isName) ? this.anyOf(s.names) : null));
    }
    for (const s of this.short.filter((x) => x.size === 1)) {
      const alone = (real, at) => isName(real) && !/^\s+\p{Lu}/u.test(t.slice(at + real.length));
      cut(new RegExp(`(?<=${EDGE_L}${LEADS}\\s+)${esc(s.key)}${EDGE_R}`, 'giu'), false, (real, m, at) => (alone(real, at) ? this.anyOf(s.names) : null));
      if (!order) continue;
      // In an order the person often types the given name alone, also without a capital after "giao cho", "chị"...
      cut(new RegExp(`(?<=${EDGE_L}${ORDER_LEADS}\\s+)${esc(s.key)}${EDGE_R}`, 'giu'), false, () => this.anyOf(s.names));
      cut(new RegExp(`${EDGE_L}${esc(s.key)}${EDGE_R}`, 'giu'), false, (real, m, at) => (alone(real, at) && !/\p{Lu}\p{L}*\s+$/u.test(t.slice(0, at)) && (!/(?:^|[.!?\n]\s*)$/u.test(t.slice(0, at)) || DOES.test(t.slice(at + real.length))) ? this.anyOf(s.names) : null));
    }
    // People nobody listed: a family name with a usual middle name, or a form of address before a capitalised name.
    t = t.replace(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}]*(?:\s+\p{Lu}[\p{L}]*){2,4}(?![\p{L}\p{N}])/gu, (m) => {
      const w = m.split(/\s+/);
      for (let i = 0; i + 2 < w.length; i += 1) {
        const [a, b] = [w[i].toLowerCase(), w[i + 1].toLowerCase()];
        if (!(PLAIN_SURNAMES.has(a) ? MIDDLES.has(b) : SURNAMES.has(a) && (b === 'văn' || b === 'thị'))) continue;
        const end = Math.min(w.length, i + 4);
        return [...w.slice(0, i), this.code(w.slice(i, end).join(' '), 'person'), ...w.slice(end)].join(' ');
      }
      return m;
    });
    t = t.replace(/(?<![\p{L}\p{N}])(nguyễn|trần|lê|phạm|huỳnh|phan|đặng|bùi|ngô|đinh|đoàn|trịnh|trương|hoàng|vũ|võ|đỗ|hồ|dương|lý)\s+(?:văn|thị)\s+\p{L}+(?![\p{L}\p{N}])/giu, (m) => this.code(m, 'person'));
    t = t.replace(/(?<![\p{L}\p{N}])(?:nguyen|tran|pham|huynh|dang|bui|ngo|trinh|truong|hoang)\s+(?:van|thi)\s+[a-z]+(?![\p{L}\p{N}])/giu, (m) => this.code(m, 'person'));
    t = t.replace(FORM_OF_ADDRESS, (m, before, called, name) => {
      const title = /^\p{Lu}/u.test(called) && /[\p{L}\p{N}]\s+$/u.test(before); // "Balo Cho Bà Bầu": a heading, not a form of address
      return title || NOT_PEOPLE.has(name.split(/\s+/)[0].toLowerCase()) ? m : `${before}${called} ${this.code(name, 'person')}`;
    });
    return t;
  }

  text(v, options) { return this.withoutNames(withoutPrivate(v, (k, what) => this.seen(k, what)), options); }

  /** Any value: texts cleaned, names coded. Keys of a map may be names too. */
  out(v, key = '', options = {}) {
    if (typeof v === 'string') return v && PERSON_KEY.test(key) ? this.code(v) : this.text(v, options);
    if (Array.isArray(v)) return v.map((x) => (PEOPLE_LIST.test(key) ? this.person(x, options) : this.out(x, key, options)));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [/^[a-z0-9_.:-]+$/i.test(k) ? k : this.text(k), this.out(x, k, options)]));
    return v;
  }

  person(x, options) {
    if (typeof x === 'string') return this.code(x);
    if (!x || typeof x !== 'object') return x;
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, ['name', 'label'].includes(k) && typeof v === 'string' && v ? this.code(v) : this.out(v, k, options)]));
  }

  /** One row of a list. A person goes out under the code only: no tool asks for the number of a person. */
  item(i, kind) {
    const label = String(i.label ?? '');
    if (kind !== 'writer') return { ...i, label: this.text(label) };
    const code = this.code(label);
    return { ...i, id: code, label: code };
  }

  /** What one step returned: declared fields only, rows of the websites of this Run only, then cleaned. */
  observation(o) {
    if (!o) return o;
    if (o.tool === AGAIN && o.data) {
      // A result of an earlier turn, read again: the fields of the tool it came from.
      const inner = this.observation({ tool: o.data.tool, summary: '', error: null, list: null, data: o.data.data });
      return { ...this.observation({ ...o, data: null }), data: { read_at: o.data.read_at, tool: o.data.tool, data: inner.data } };
    }
    const keep = fieldsOf(o.tool);
    const list = o.list ? { ...o.list, items: o.list.items.map((i) => this.item(i, o.list.kind)) } : o.list;
    return { ...o, summary: this.text(String(o.summary || '')), error: this.out(o.error), list, data: o.data == null ? o.data : keep ? this.out(this.pick(o.data, keep)) : null, ...(o.data != null && !keep ? { summary: `${this.text(String(o.summary || ''))} (Dữ liệu chi tiết của bước này chưa được khai báo để gửi cho AI.)` } : {}) };
  }

  pick(v, keep, path = '') {
    if (Array.isArray(v)) {
      const rows = v.filter((x) => !(x && typeof x === 'object' && this.sites && x.site_id != null && !this.sites.includes(Number(x.site_id))));
      for (let i = rows.length; i < v.length; i += 1) this.seen('row');
      return rows.map((x) => this.pick(x, keep, path));
    }
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).filter(([k]) => {
      const ok = keep.keys.has(k) || keep.maps.has(path);
      if (!ok) { this.droppedFields.add(k); this.seen('field'); }
      return ok;
    }).map(([k, x]) => [k, this.pick(x, keep, k)]));
  }

  /** A Run as a planner may see it. */
  run(run) {
    const { goal, scope, lists, focus, references, heard, ...rest } = run;
    const people = (l) => (l ? { ...l, items: (l.items || []).map((i) => this.item(i, l.kind)) } : l);
    delete rest.people; delete rest.sends; delete rest.previous; delete rest.server; delete rest.actor;
    return {
      ...rest, goal: this.text(goal, { order: true }), heard: this.out(heard, '', { order: true }), lists: (lists || []).map(people), focus: focus && focus.item ? { ...this.out({ ...focus, item: null }), item: this.item(focus.item, focus.item.kind) } : this.out(focus), references: (references || []).map((r) => (r.item && r.item.kind === 'writer' ? { ...r, item: this.item({ ...r.item, label: r.label }, 'writer'), label: this.code(String(r.label ?? '')) } : this.out(r))),
      scope: { ...scope, sites: scope.sites, params: this.out(scope.params), screen: scope.screen ? { ...this.out({ ...scope.screen, visible_list: null }), visible_list: scope.screen.visible_list ? people(scope.screen.visible_list) : null } : scope.screen },
    };
  }

  history(list) {
    return (list || []).map((h) => ({ ...this.out({ ...h, goal: null }), goal: this.text(String(h.goal || ''), { order: true }) }));
  }

  /** Codes of a model turned back into names, in a text or anywhere in the input of a tool. */
  back(v) {
    if (typeof v === 'string') return v.replace(CODE, (m, prefix, n) => { const p = this.people.find((x) => x.code.startsWith(prefix.toUpperCase()) && Number(x.code.slice(3)) === Number(n)); return p ? p.name : m; });
    if (Array.isArray(v)) return v.map((x) => this.back(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.back(x)]));
    return v;
  }

  /** Kinds of private data still in a text that is about to be sent. Empty is the only answer that lets it go. */
  left(text) {
    const kinds = new Set();
    withoutPrivate(text, (k) => kinds.add(k));
    const joined = this.gone.size ? text.replace(/(?<=\d)[\s,.()[\]"'-]+(?=\d)/g, '') : '';
    if ([...this.gone].some((d) => joined.includes(d))) kinds.add('number');
    const f = fold(text.normalize('NFC'));
    for (const p of this.whole) for (const m of f.matchAll(p.re)) { const real = text.normalize('NFC').slice(m.index, m.index + m[0].length); if (this.key(real) === this.key(p.name) || fold(real) === real.toLowerCase()) kinds.add(p.kind); }
    return [...kinds];
  }
}

const hiddenLabels = (kinds) => kinds.map((k) => HIDDEN_LABEL[k] || k).join(', ');
const refuse = (kind, text) => Object.assign(new Error(text), { kind, plain: text });
const hasPlaceholder = (v) => PLACEHOLDER.test(JSON.stringify(v ?? null));

/**
 * A planner that calls a model, behind the Shield. `turn.privacy` comes from the service: { roster() → names,
 * keep(people), send({ context, text, hidden, dropped }) } — `send` keeps the exact text and, when the person asked for
 * it, waits until they let it go.
 */
function guarded(planner, label = planner.id) {
  return {
    id: planner.id,
    async next(turn) {
      const { privacy } = turn;
      if (!privacy) throw refuse('privacy_unready', 'Phần che dữ liệu chưa sẵn sàng nên chưa gửi gì cho AI.');
      let roster;
      try { roster = await privacy.roster(); } catch (err) {
        if (err && err.kind === 'cancelled') throw err;
        throw refuse('privacy_unready', `Chưa đọc được danh sách nhân sự để che tên, nên chưa gửi gì cho ${label}. Thử lại sau.`);
      }
      const shield = new Shield({ people: turn.run.people || [], roster, sites: turn.run.scope.sites.map((s) => s.site_id) });
      const told = { counts: {}, fields: new Set() };
      const send = async ({ context = null, text }) => {
        privacy.keep(shield.people);
        const left = shield.left([context, text].filter(Boolean).join('\n'));
        if (left.length) throw refuse('privacy_blocked', `Nội dung sắp gửi còn có ${hiddenLabels(left)} nên tôi dừng lại, chưa gửi gì cho ${label}.`);
        // Only what is new since the text before: the counts belong to this text.
        const hidden = Object.fromEntries(Object.entries(shield.counts).map(([k, n]) => [k, n - (told.counts[k] || 0)]).filter(([, n]) => n > 0));
        const dropped = [...shield.droppedFields].filter((f) => !told.fields.has(f));
        told.counts = { ...shield.counts }; dropped.forEach((f) => told.fields.add(f));
        await privacy.send({ provider: planner.id, context, text, hidden, dropped });
      };
      const back = (input) => shield.back(input);
      const clean = {
        ...turn, privacy: undefined, run: shield.run(turn.run), observations: turn.observations.map((o) => shield.observation(o)), history: shield.history(turn.history), send,
        act: async (tool, input) => {
          if (hasPlaceholder(input)) return { step: null, tool, state: 'refused', summary: 'Đầu vào có chỗ "[đã ẩn ...]". Bỏ phần đó rồi gọi lại.', error: { kind: 'invalid_input', message: 'Đầu vào có chỗ đã ẩn.' }, list: null, data: null };
          return shield.observation(await turn.act(tool, back(input)));
        },
      };
      try {
        const next = await planner.next(clean);
        if (!next) return next;
        if (next.type === 'call' && hasPlaceholder(next.input)) return { ...next, input: { ...next.input, _hidden: true } }; // no tool accepts it: the step is refused and the model is told
        return next.type === 'call' ? { ...next, input: back(next.input) } : { ...next, text: back(next.text) };
      } finally { privacy.keep(shield.people); }
    },
  };
}

module.exports = { HIDDEN, HIDDEN_LABEL, PRIVACY_RULES, Shield, guarded, hiddenLabels, withoutPrivate };
