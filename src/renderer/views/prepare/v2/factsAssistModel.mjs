/**
 * Assisted business facts, pure part: what a person does with the proposals (choose, edit, add a condition, skip) and
 * the record that follows from it. A proposal becomes a fact only by the person's tick; the values an agent or a rule
 * found are never ticked here.
 */
import proposal from '../../../../shared/facts-proposal.js';
import { addFact, draftOf, payloadOf, setFact } from './factsModel.mjs';

const { FIGURE, against, figure, fold } = proposal;

/** The proposals as they stand against the record of today (it may have changed since the analysis). */
export const live = (p, business) => (p ? { ...p, items: against(p.items, business, p.decided || {}).items } : null);

/** The line a person works on. One option only: its value is filled in, not ticked. Several: nothing is filled in. */
export const rowOf = (item) => ({ id: item.id, of: item.id, value: item.options.length === 1 && item.change !== 'different' ? item.options[0].value : '', condition: item.condition, site_ids: [], on: false, skipped: false });

export const rowsOf = (items, kept = {}) => items.flatMap((x) => [kept[x.id] || rowOf(x), ...Object.values(kept).filter((r) => r.of === x.id && r.id !== x.id)]);

export const pick = (row, option) => ({ ...row, value: option.value, on: true, skipped: false });

/** Another value of the same kind that holds in another case: it needs a condition or a website of its own. */
export const split = (item, option, kept) => { let n = 2; while (kept[`${item.id}#${n}`]) n += 1; return { id: `${item.id}#${n}`, of: item.id, value: option.value, condition: '', site_ids: [], on: true, skipped: false, extra: true }; };

/** What one click may tick together: one value that holds in general, and no look-alike address next to it. A special case is ticked one by one. */
export const plain = (item) => item.state === 'confirm' && !item.condition && !(item.near || []).length;

export const chosen = (rows) => rows.filter((r) => r.on && !r.skipped && r.value.trim());

/** Why the ticked lines cannot be saved yet, or null. SEO-OPS checks again. */
export function problem(rows, items, kinds, name) {
  const on = chosen(rows);
  const seen = new Set();
  for (const r of on) {
    const kind = (items.find((x) => x.id === r.of) || {}).kind;
    const def = kinds.find((k) => k.key === kind) || {};
    if (FIGURE.includes(kind) && !figure(kind, r.value)) return `${def.label}: cần ghi số và đơn vị.`;
    if (r.extra && !r.condition.trim() && !r.site_ids.length) return `${def.label}: ghi điều kiện hoặc chọn website cho giá trị ${r.value}.`;
    const k = `${kind}|${fold(r.condition)}|${r.site_ids.join()}${def.many ? `|${fold(r.value)}` : ''}`;
    if (seen.has(k)) return `${def.label}: có hai giá trị cho cùng một trường hợp. Ghi điều kiện để phân biệt.`;
    seen.add(k);
  }
  return on.length && !String(name || '').trim() ? 'Nhập tên doanh nghiệp.' : null;
}

/** The body of facts-save: the record as it is, plus or changed by the ticked lines, which a person confirms by saving. */
export function saveBody({ business, rows, items, kinds, name, siteIds, note = '' }) {
  let d = business ? draftOf(business) : { ...draftOf(null), name, site_ids: [...siteIds] };
  for (const r of chosen(rows)) {
    const { kind } = items.find((x) => x.id === r.of);
    const many = !!(kinds.find((k) => k.key === kind) || {}).many;
    const same = many ? null : d.facts.find((f) => f.kind === kind && fold(f.condition) === fold(r.condition) && JSON.stringify(f.site_ids) === JSON.stringify(r.site_ids));
    const patch = { value: r.value.trim(), condition: r.condition.trim(), site_ids: r.site_ids, ...(r.condition.trim() || r.site_ids.length ? { mode: 'default' } : {}), status: 'confirmed' };
    if (same) { d = setFact(d, same.uid, patch); continue; }
    d = addFact(d, kind, r.value.trim());
    d = setFact(d, d.facts[d.facts.length - 1].uid, patch);
  }
  return payloadOf({ ...d, note });
}

/** Proposals a person dealt with: ticked or skipped. The others keep waiting. */
export const handled = (rows) => [...new Set(rows.filter((r) => r.skipped || (r.on && r.value.trim())).map((r) => r.of))];

export function counts(p) {
  return { choose: p.items.filter((x) => x.state === 'choose').length, confirm: p.items.filter((x) => x.state === 'confirm').length, missing: p.missing.length + p.unread.length, same: p.same };
}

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
