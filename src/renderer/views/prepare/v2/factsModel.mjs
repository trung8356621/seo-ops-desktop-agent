/**
 * Business facts, pure part: the draft a person edits, what is sent, the numbers on the overview and the scan of
 * existing articles. SEO-OPS validates and stores; nothing here chooses a value or confirms one.
 */

export const NEW = '';
const CASE = ['value', 'condition', 'site_ids', 'mode'];
let uid = 0;
const row = (f) => ({ uid: `r${++uid}`, id: '', kind: '', value: '', condition: '', site_ids: [], mode: 'default', status: 'pending', ...f });

/** The editable copy of a stored business, or of nothing yet. */
export function draftOf(business) {
  const b = business || {};
  return { key: b.key || NEW, version: b.version || 0, name: b.name || '', site_ids: [...(b.site_ids || [])], note: '', facts: (b.facts || []).map(row) };
}

export const addFact = (d, kind, value = '') => ({ ...d, facts: [...d.facts, row({ kind, value })] });
export const removeFact = (d, id) => ({ ...d, facts: d.facts.filter((f) => f.uid !== id) });

/** A confirmation belongs to exactly what was confirmed: changing the fact takes it back. */
export function setFact(d, id, patch) {
  return { ...d, facts: d.facts.map((f) => {
    if (f.uid !== id) return f;
    const next = { ...f, ...patch };
    if (next.mode === 'locked') Object.assign(next, { condition: '', site_ids: [] });
    const other = CASE.some((k) => JSON.stringify(next[k]) !== JSON.stringify(f[k]));
    return other && patch.status === undefined ? { ...next, status: 'pending', confirmed_by_name: null, confirmed_at: null } : next;
  }) };
}

/** A website that leaves the business also leaves the exceptions that name it. */
export function toggleSite(d, siteId) {
  const on = d.site_ids.includes(siteId);
  const site_ids = on ? d.site_ids.filter((x) => x !== siteId) : [...d.site_ids, siteId].sort((a, b) => a - b);
  const facts = !on ? d.facts : d.facts.flatMap((f) => {
    if (!f.site_ids.includes(siteId)) return [f];
    const rest = f.site_ids.filter((x) => x !== siteId);
    return rest.length ? [{ ...f, site_ids: rest }] : []; // without its website it would hold everywhere
  });
  return { ...d, site_ids, facts };
}

const sent = (f) => ({ id: f.id || '', kind: f.kind, value: f.value.trim(), condition: f.condition.trim(), site_ids: f.site_ids, mode: f.mode, status: f.status });

/** The request body. Lines left empty are not sent. */
export function payloadOf(d) {
  return { key: d.key, expected_version: d.version, name: d.name.trim(), site_ids: d.site_ids, note: d.note.trim(), facts: d.facts.filter((f) => f.value.trim()).map(sent) };
}

export function changed(d, business) {
  const now = payloadOf(d);
  const was = payloadOf(draftOf(business));
  return ['name', 'site_ids', 'facts'].some((k) => JSON.stringify(now[k]) !== JSON.stringify(was[k]));
}

/** The groups a person decides about. Staff numbers, promises and forbidden phrases are nobody's task (Owner, 2026-12-31). */
export const ASKED = ['experience', 'moq', 'sample_time', 'production_time', 'warranty', 'shipping', 'design_support', 'address'];
export const OPTIONAL = ['workforce', 'commitment'];

const ABOUT = {
  experience: 'số năm kinh nghiệm của doanh nghiệp', moq: 'số lượng đặt tối thiểu', sample_time: 'thời gian làm mẫu', production_time: 'thời gian sản xuất', warranty: 'thời hạn bảo hành',
  shipping: 'chính sách giao hàng của doanh nghiệp', design_support: 'chính sách hỗ trợ thiết kế của doanh nghiệp', address: 'địa chỉ của doanh nghiệp',
};
/**
 * Two decisions that are not a value: 'silent' = articles leave the subject out, 'none' = there is no general level.
 * SEO-OPS keeps them as a line of “Không được viết”, so a writer is told and nobody is asked again. The words in brackets
 * keep the check of articles, which looks for the whole line, from finding it in an ordinary sentence.
 */
export const markOf = (kind, what) => (what === 'silent' ? `${ABOUT[kind]} (chủ doanh nghiệp chọn không đề cập)` : `một mức chung về ${ABOUT[kind]} cho mọi sản phẩm (tùy sản phẩm và đơn hàng)`);
/** 'silent' | 'none' | '' as the facts of a business say. */
export const choiceOf = (facts, kind) => ['silent', 'none'].find((w) => facts.some((f) => f.kind === 'forbidden' && f.status === 'confirmed' && f.value === markOf(kind, w))) || '';
export const isMark = (f, kind) => f.kind === 'forbidden' && ['silent', 'none'].some((w) => f.value === markOf(kind, w));

/** What still needs a person: values that wait for a confirmation and groups without any decision. */
export const toConfirm = (facts) => facts.filter((f) => f.status !== 'confirmed').length + ASKED.filter((k) => !facts.some((f) => f.kind === k) && !choiceOf(facts, k)).length;

/** Articles with a warning, or null when nothing was checked yet: that is unknown, not zero. */
export const warned = (check) => (check && check.checked > 0 ? check.red + check.yellow : null);

export const factsReady = (data) => !!data && data.available !== false && data.ready === true;

/** The exception of a fact in words, '' for a value that always holds. */
export function caseText(f, domain) {
  return [
    f.mode === 'locked' ? 'Khóa' : null,
    f.condition ? `Chỉ khi: ${f.condition.replace(/^khi /, '')}` : null,
    f.site_ids.length ? f.site_ids.map(domain).join(', ') : null,
  ].filter(Boolean).join(' · ');
}

/** What one version changed against the one before, per line. */
export function versionDiff(version, before) {
  const name = (f) => `${f.kind}|${f.condition}|${(f.site_ids || []).join(',')}|${f.value}`;
  const old = new Map(((before && before.facts) || []).map((f) => [name(f), f]));
  const now = new Map((version.facts || []).map((f) => [name(f), f]));
  return {
    added: [...now].filter(([k]) => !old.has(k)).map(([, f]) => f),
    removed: [...old].filter(([k]) => !now.has(k)).map(([, f]) => f),
    confirmed: [...now].filter(([k, f]) => old.has(k) && old.get(k).status !== 'confirmed' && f.status === 'confirmed').map(([, f]) => f),
  };
}

/** SEO-OPS puts a code before its message; a person needs only the message. */
export const plainError = (m) => String(m || '').replace(/^[A-Z][A-Z_]{3,}:\s*/, '');

const later = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Checks the articles step by step. SEO-OPS keeps every finished step, so stopping loses nothing. A rate limit waits
 * and goes on; any other error ends it.
 */
export async function runScan(step, input, { onProgress = () => {}, stopped = () => false, sleep = later } = {}) {
  const sum = { done: 0, red: 0, yellow: 0, unread: 0, total: null, finished: false };
  let after = 0;
  let waits = 0;
  while (!stopped()) {
    let r;
    try { r = await step({ ...input, after }); } catch (e) {
      if (!(e && (e.kind === 'rate_limited' || /\b429\b/.test(String(e.message)))) || waits >= 5) throw e;
      waits += 1;
      await sleep(15000);
      continue;
    }
    waits = 0;
    sum.done += r.checked + r.unread;
    for (const k of ['red', 'yellow', 'unread']) sum[k] += r[k];
    sum.total = r.total;
    sum.finished = r.next == null;
    onProgress({ ...sum });
    if (r.next == null) break;
    after = r.next;
  }
  return sum;
}
