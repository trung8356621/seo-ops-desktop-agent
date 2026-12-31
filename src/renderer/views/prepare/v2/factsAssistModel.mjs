/**
 * Assisted business facts, pure part. What was found is shown per group of facts; a person sets the standard of a group
 * once: one value, several that hold together, “no general level” or “leave it out”. Everything not chosen simply stays
 * unused. Nothing found is ever chosen here, and nothing becomes a fact before the one confirmation at the end.
 */
import proposal from '../../../../shared/facts-proposal.js';
import { ASKED, changed, choiceOf, draftOf, isMark, markOf, payloadOf } from './factsModel.mjs';

const { FIGURE, LEGAL, against, figure, fold, keyOf, readable } = proposal;

/** one = a single value | level = a general value, special cases allowed | list = several offers together | place = each address on its own */
export const TYPE = { experience: 'one', moq: 'level', sample_time: 'level', production_time: 'level', warranty: 'level', shipping: 'list', design_support: 'list', address: 'place' };

/** What an address is for. It is told to a writer as the condition of the address. */
export const ROLES = [['', 'Không ghi vai trò'], ['xưởng sản xuất', 'Xưởng sản xuất'], ['văn phòng', 'Văn phòng'], ['showroom', 'Showroom'], ['đăng ký kinh doanh', 'Đăng ký kinh doanh']];
const ROLE = /^khi nêu địa chỉ (xưởng sản xuất|văn phòng|showroom|đăng ký kinh doanh)(?:; (.*))?$/u;
const roleOf = (condition) => { const m = ROLE.exec(condition); return m ? { role: m[1], condition: m[2] || '' } : { role: '', condition }; };
const conditionOf = (l) => [l.role ? `khi nêu địa chỉ ${l.role}` : '', l.condition.trim()].filter(Boolean).join('; ');

const line = (l) => ({ id: '', value: '', condition: '', site_ids: [], some: false, role: '', on: false, isCase: false, ...l });
const uniqBy = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()];

function merged(kind, items) {
  const out = new Map();
  for (const o of items.flatMap((x) => x.options)) {
    const old = out.get(o.key);
    out.set(o.key, old ? { ...old, refs: [...new Set([...old.refs, ...o.refs])], site_ids: [...new Set([...old.site_ids, ...o.site_ids])].sort((a, b) => a - b), places: Math.max(old.places, o.places), aside: old.aside && o.aside ? old.aside : null } : o);
  }
  return [...out.values()];
}

/** What was found, per group: general values, the ones set aside with a reason, and the special cases. */
export function groupsOf(p, business) {
  const items = p.items.filter((x) => ASKED.includes(x.kind)).map((x) => ({ ...x, condition: readable(x.condition), note: readable(x.note) }));
  const open = new Set(business ? against(p.items, business, p.decided || {}).items.filter((x) => x.options.some((o) => !o.aside)).map((x) => x.id) : []);
  return ASKED.map((kind) => {
    const type = TYPE[kind];
    const mine = items.filter((x) => x.kind === kind);
    const general = type === 'one' ? merged(kind, mine) : type === 'place' ? [] : mine.filter((x) => !x.condition).flatMap((x) => x.options);
    const special = type === 'one' ? [] : type === 'place' ? mine : mine.filter((x) => x.condition);
    const values = general.filter((o) => !o.aside);
    return {
      kind, type, values, aside: general.filter((o) => o.aside),
      // A case with contradicting values has no value of its own until a person picks one.
      cases: special.map((x) => ({ ...line({ id: x.id, value: x.options.length === 1 ? x.options[0].value : '', ...(type === 'place' ? (x.condition === LEGAL ? roleOf(LEGAL) : {}) : { condition: x.condition }) }), hint: type === 'place' && x.condition !== LEGAL ? x.condition : '', options: x.options, conditionFound: x.conditionFound, near: x.near || [], note: x.note })),
      notes: [...new Set(mine.filter((x) => !x.condition && x.note && type !== 'place').map((x) => x.note))],
      count: type === 'place' ? mine.length : new Set([...values, ...special.flatMap((x) => x.options.filter((o) => !o.aside))].map((o) => o.key)).size,
      dropped: p.dropped.filter((d) => d.kind === kind),
      unread: (p.unread.find((u) => u.kind === kind) || {}).sentences || 0,
      fresh: mine.some((x) => open.has(x.id)),
    };
  });
}

const general = (l) => !conditionOf(l) && !l.site_ids.length && !l.some;

/** The decision of a group as the record has it. mode: '' = undecided | value | none | silent */
export function stateOf(kind, business) {
  const all = business ? business.facts.filter((f) => f.kind === kind && f.status === 'confirmed') : [];
  const mark = business ? choiceOf(business.facts, kind) : '';
  const st = { mode: mark, value: '', own: false, lines: [] };
  for (const f of all) {
    const base = { site_ids: [...f.site_ids], some: f.site_ids.length > 0, on: true };
    if (TYPE[kind] === 'place') st.lines.push(line({ ...base, id: `f:${f.id}`, value: f.value, ...roleOf(f.condition) }));
    else if (TYPE[kind] === 'list') f.value.split('; ').forEach((v, i) => st.lines.push(line({ ...base, id: `f:${f.id}:${i}`, value: v, condition: f.condition, isCase: !!f.condition || base.some })));
    else if (!f.condition && !f.site_ids.length) Object.assign(st, { mode: 'value', value: f.value });
    else st.lines.push(line({ ...base, id: `f:${f.id}`, value: f.value, condition: f.condition }));
  }
  return st;
}

/** The lines to show: what was found, with what a person did to it, then the lines only the person or the record has. */
export function linesOf(g, st) {
  const found = [...(g.type === 'list' ? [...g.values, ...g.aside].map((o) => ({ ...line({ id: `${g.kind}||#${o.key}`, value: o.value }), options: [o], general: true })) : []), ...g.cases];
  const used = new Set();
  const out = found.map((d) => {
    const s = st.lines.find((l) => !used.has(l.id) && (l.id === d.id || (l.id.startsWith('f:') && l.value && d.options.some((o) => keyOf(g.kind, o.value) === keyOf(g.kind, l.value)) && fold(conditionOf(l)) === fold(conditionOf(d)))));
    if (s) used.add(s.id);
    return s ? { ...d, ...s } : d;
  });
  return [...out, ...st.lines.filter((l) => !used.has(l.id)).map((l) => ({ ...l, extra: true, general: g.type === 'list' && !l.isCase }))];
}

/** Changes one line. Ticking it takes back a decision it contradicts. */
export function putLine(st, l, patch) {
  const { id, value, condition, site_ids, some, role, on, isCase } = { ...l, ...patch };
  const next = line({ id, value, condition, site_ids, some, role, on, isCase });
  const lines = st.lines.some((x) => x.id === id) ? st.lines.map((x) => (x.id === id ? next : x)) : [...st.lines, next];
  const takesBack = on && (st.mode === 'silent' || (st.mode === 'none' && l.general && general(next)));
  return { ...st, mode: takesBack ? '' : st.mode, lines };
}
export const dropLine = (st, id) => ({ ...st, lines: st.lines.filter((l) => l.id !== id) });
/** A line of the person's own: a special case, or an offer that holds in general. */
export function newLine(st, isCase = true) { let n = 1; while (st.lines.some((l) => l.id === `new:${n}`)) n += 1; return { ...st, mode: st.mode === 'silent' || (st.mode === 'none' && !isCase) ? '' : st.mode, lines: [...st.lines, line({ id: `new:${n}`, on: true, isCase })] }; }
/** “No general level” leaves the special cases, “leave it out” leaves nothing; the lines stay to come back to. */
export const setValue = (st, value, own = false) => ({ ...st, mode: 'value', value, own });
export const setMode = (st, mode, type) => ({ ...st, mode, lines: mode === 'none' && type === 'list' ? st.lines.map((l) => (general(l) ? { ...l, on: false } : l)) : st.lines });

/** The facts that follow from the decision of a group. */
export function factsOf(kind, st) {
  const fact = (value, condition = '', site_ids = [], k = kind) => ({ kind: k, value: value.trim(), condition, site_ids });
  if (st.mode === 'silent') return [fact(markOf(kind, 'silent'), '', [], 'forbidden')];
  const lines = st.lines.filter((l) => l.on && l.value.trim());
  const out = st.mode === 'none' ? [fact(markOf(kind, 'none'), '', [], 'forbidden')] : st.mode === 'value' && st.value.trim() ? [fact(st.value)] : [];
  if (TYPE[kind] !== 'list') return [...out, ...lines.map((l) => fact(l.value, conditionOf(l), l.site_ids))];
  // Offers that hold in the same case are one fact: SEO-OPS keeps one line per case.
  const cases = new Map();
  for (const l of lines) { const k = `${fold(conditionOf(l))}|${l.site_ids.join()}`; cases.set(k, [...(cases.get(k) || []), l]); }
  return [...out, ...[...cases.values()].map((ls) => fact(uniqBy(ls, (l) => fold(l.value)).map((l) => l.value.trim()).join('; '), conditionOf(ls[0]), ls[0].site_ids))];
}

/** Whether the group has its answer: a general value, offers, addresses, no general level, or left out. */
export const decided = (kind, st) => st.mode === 'silent' || st.mode === 'none' || (['one', 'level'].includes(TYPE[kind]) ? st.mode === 'value' && !!st.value.trim() : factsOf(kind, st).length > 0);

/** The standard of a group in a few words, for the list of groups. */
export function standard(kind, st) {
  if (st.mode === 'silent') return { text: 'Không đề cập khi viết bài', more: 0 };
  const facts = factsOf(kind, st).filter((f) => f.kind === kind);
  if (TYPE[kind] === 'place') return { text: facts.map((f) => { const { role } = roleOf(f.condition); return `${f.value}${role ? ` (${role})` : ''}`; }).join(' · '), more: 0 };
  const main = facts.filter((f) => !f.condition && !f.site_ids.length);
  return { text: st.mode === 'none' ? 'Không có mức chung' : main.map((f) => f.value).join('; '), more: facts.length - main.length };
}

/** touched: the person worked on the group in this sitting */
export function statusOf(g, st, { touched, business }) {
  const was = stateOf(g.kind, business);
  const done = decided(g.kind, st);
  const same = JSON.stringify(factsOf(g.kind, st)) === JSON.stringify(factsOf(g.kind, was));
  if (done && business && same) return !touched && g.fresh ? ['warn', 'Có giá trị mới'] : ['ok', 'Đang dùng'];
  if (done) return ['ok', st.mode === 'silent' ? 'Không đề cập' : 'Đã chọn'];
  if (factsOf(g.kind, st).length) return ['warn', 'Chưa chọn mức chung'];
  return g.count ? ['warn', 'Chưa chọn'] : ['', 'Chưa tìm thấy'];
}

/** Why the choices cannot be confirmed yet, or null. SEO-OPS checks again. */
export function problem(states, kinds, name) {
  for (const [kind, st] of Object.entries(states)) {
    if (st.mode === 'silent') continue;
    const say = (t) => ({ kind, text: `${(kinds.find((k) => k.key === kind) || {}).label}: ${t}` });
    if (st.mode === 'value' && !st.value.trim()) return say('nhập giá trị chuẩn hoặc chọn một giá trị.');
    const lines = st.lines.filter((l) => l.on);
    if (lines.some((l) => !l.value.trim())) return say('có dòng đã chọn nhưng chưa có giá trị.');
    if (FIGURE.includes(kind) && [...(st.mode === 'value' ? [st.value] : []), ...lines.map((l) => l.value)].some((v) => !figure(kind, v))) return say('cần ghi số và đơn vị.');
    if (lines.some((l) => l.some && !l.site_ids.length)) return say('chọn ít nhất một website cho dòng áp dụng theo website.');
    if (['one', 'level'].includes(TYPE[kind]) && lines.some(general)) return say('trường hợp riêng cần có điều kiện hoặc website.');
    const seen = new Set();
    for (const f of factsOf(kind, st)) {
      if (f.value.length > 300) return say('các ưu đãi đã chọn dài quá 300 ký tự, hãy chọn ít hơn hoặc viết gọn lại.');
      if (f.condition.length > 200) return say('điều kiện dài quá 200 ký tự.');
      const k = `${f.kind}|${fold(f.condition)}|${f.site_ids.join()}${TYPE[kind] === 'place' ? `|${fold(f.value)}` : ''}`;
      if (seen.has(k)) return say(TYPE[kind] === 'place' ? 'có hai dòng giống nhau.' : 'có hai giá trị cho cùng một trường hợp.');
      seen.add(k);
    }
  }
  return String(name || '').trim() ? null : { kind: '', text: 'Nhập tên doanh nghiệp.' };
}

const caseOf = (f) => `${f.kind}|${fold(f.condition)}|${f.site_ids.join()}${f.kind === 'address' || f.kind === 'forbidden' ? `|${fold(f.value)}` : ''}`;

/** The body of facts-save. Groups the person did not touch, and kinds nobody asks about, stay exactly as they are. */
export function saveBody({ business, states, name, siteIds, note = '' }) {
  const d = business ? draftOf(business) : { ...draftOf(null), name, site_ids: [...siteIds] };
  let facts = d.facts;
  for (const [kind, st] of Object.entries(states)) {
    const want = factsOf(kind, st);
    const cases = new Set(want.map(caseOf));
    const old = facts.filter((f) => f.kind === kind || isMark(f, kind));
    const rest = facts.filter((f) => !old.includes(f));
    // Not confirmed yet and about another case: not part of this decision.
    const wait = st.mode === 'silent' ? [] : old.filter((f) => f.status !== 'confirmed' && !cases.has(caseOf(f)));
    const next = want.map((w) => {
      const was = old.find((f) => caseOf(f) === caseOf(w));
      const same = was && was.value === w.value && was.condition === w.condition;
      return { ...(was || { id: '', mode: 'default' }), ...w, status: 'confirmed', ...(same && was.status === 'confirmed' ? {} : { confirmed_by_name: null, confirmed_at: null }) };
    });
    const mine = [...next, ...wait];
    const at = facts.findIndex((f) => old.includes(f));
    const one = mine.filter((f) => f.kind === kind).length > 1;
    const set = mine.map((f) => (one && f.kind === kind ? { ...f, mode: 'default' } : f));
    facts = at < 0 ? [...rest, ...set] : [...facts.slice(0, at), ...set, ...facts.slice(at).filter((f) => !old.includes(f))];
  }
  return payloadOf({ ...d, note, facts });
}

/** What the last screen shows: read from the very body that would be sent, not from the choices. */
export function previewOf(body, business) {
  const on = body.facts.filter((f) => f.status === 'confirmed');
  const pick = (w) => ASKED.filter((k) => choiceOf(on, k) === w);
  return {
    use: on.filter((f) => f.kind !== 'forbidden'), silent: pick('silent'), none: pick('none'),
    never: on.filter((f) => f.kind === 'forbidden' && !ASKED.some((k) => isMark(f, k))),
    open: ASKED.filter((k) => !on.some((f) => f.kind === k) && !choiceOf(on, k)),
    changed: changed({ ...body, version: 0 }, business),
  };
}

/** The proposals the decisions are about: not called new by the next analysis. */
export const handled = (p, states) => p.items.filter((x) => states[x.kind]).map((x) => x.id);

/** Groups that wait for a person: with something found and no record, or with values the record does not know. */
export const waitingGroups = (p, business) => groupsOf(p, business).filter((g) => (business ? g.fresh : g.count > 0)).length;

const TIE = { phone: 'số điện thoại', email: 'email', address: 'địa chỉ', name: 'tên' };
/** Websites for the setup: first the largest group tied by evidence, with its reasons; ticked only when two kinds of match agree. */
export function websiteChoices(web, taken = {}) {
  const tie = new Map(web.groups.flatMap((g, i) => g.sites.map((s) => [s.site_id, { ...s, group: i }])));
  const rows = web.sites.map((s) => {
    const t = tie.get(s.site_id);
    return { ...s, taken: taken[s.site_id] || null, group: t ? t.group : null, strong: !!(t && t.strong), why: t ? `Trùng ${t.reasons.map((r) => TIE[r.type] || r.type).join(', ')}` : '', detail: t ? t.reasons.map((r) => `${TIE[r.type] || r.type}: ${r.value}`).join('\n') : '' };
  }).sort((a, b) => (a.group ?? 99) - (b.group ?? 99) || a.site_id - b.site_id);
  const free = rows.filter((r) => !r.taken && r.strong);
  const first = free.length ? free[0].group : null;
  return { rows, suggested: free.filter((r) => r.group === first).map((r) => r.site_id) };
}

/** The running analysis, outside React: leaving the screen does not lose it. */
export function createFactsRun({ api, unwrap, now = () => Date.now() }) {
  let run = null; // { slot, status: running|done|error|cancelled, text, error, startedAt }
  const subs = new Set();
  let listening = false;
  const set = (patch) => { run = patch && { ...run, ...patch }; subs.forEach((f) => f(run)); };
  return {
    current: () => run,
    subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    clear: () => { if (run && run.status !== 'running') set(null); },
    cancel: async () => { if (run && run.status === 'running') { set({ stopping: true }); await unwrap(api.industry.cancelFactsAnalysis()).catch(() => null); } },
    start: async (req) => {
      if (run && run.status === 'running') return null;
      if (!listening && api.onEvent) { listening = true; api.onEvent((ev) => { if (ev.type === 'facts.progress' && run && run.status === 'running') set({ text: ev.message }); }); }
      run = null;
      set({ slot: req.slot, status: 'running', text: 'Đang chuẩn bị', startedAt: now(), error: null });
      try { const r = await unwrap(api.industry.analyzeFacts(req)); set({ status: 'done' }); return r; } catch (e) {
        set(run.stopping || (e && e.kind === 'cancelled') ? { status: 'cancelled' } : { status: 'error', error: String((e && e.message) || e) });
        return null;
      }
    },
  };
}
