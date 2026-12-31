/**
 * Short title of a research finding. Reports carry no title field yet, so the title is cut out of the finding's own
 * statement by fixed rules: every word comes from the statement, in its order, nothing is written or generated. A
 * title sent with the finding always wins. Pure.
 */

import readable from '../../../../shared/readable-text.js';

const MAX = 88;
const MIN = 18;
const GOOD = 50;
const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const upper = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
/** Text in brackets explains; it never names the subject. */
const noBrackets = (t) => { let depth = 0; let out = ''; for (const c of t) { if (c === '(') depth += 1; else if (c === ')') depth = Math.max(0, depth - 1); else if (!depth) out += c; } return clean(out).replace(/\s+([,.;:])/g, '$1'); };

/** "Theo báo cáo A, …", "Trong 90 ngày, …": where it comes from or when, before what is said. */
const LEAD = /^(theo|trong|trên|từ|qua|dựa trên|kết hợp|căn cứ|trước khi|sau khi|để|nhằm|với)\s/i;
/** "Dữ liệu A cho thấy B": B is the finding. */
const SHOWS = /\s(?:cho thấy|ghi nhận)(?: rằng)?:?\s+/i;
/** "Ở nhóm X, …", "Ở dòng X: …": X is the subject itself. */
const TOPIC = /^ở\s+(?=(?:nhóm|dòng|ngách|phân khúc|mảng|thị trường)\s)/i;
/** "Giả định để Owner xác nhận: …": the claim type, shown beside the title already. */
const LABEL = /^(?:giả định|nhận định|lưu ý)[^:]{0,90}:\s*/i;
/** A title never ends on a word that only leads to the next one. */
const DANGLING = /(?:[\s,;:.–-]+(?:so|và|hoặc|của|cho|với|tại|trên|theo|đang|được|là|mà|có|các|những|từ|về|ở|để|vì))+$/i;

const WEAK = /\s(?=(?:nhưng|trong đó|đồng thời|do|vì|khi|nếu|để|nhằm|bao gồm|gồm|thông qua|so với|tại|trên|theo|với|cho|của|và|hoặc|từ)\s)/gi;
const lastEnd = (t, re) => { let best = -1; for (const m of t.matchAll(re)) { if (m.index > MAX) break; if (m.index >= MIN) best = m.index; } return best; };

function shorten(text) {
  const t = clean(text);
  if (t.length <= MAX) return t.replace(/[.;:,]+$/, '');
  // The first full stop or colon that leaves enough to read; else the last comma, else the last joining word.
  const stop = [...t.matchAll(/[.;:](?=\s)/g)].map((m) => m.index).find((i) => i >= 34 && i <= MAX);
  const comma = lastEnd(t, /,(?=\s)/g);
  const at = stop || (comma >= GOOD ? comma : Math.max(comma, lastEnd(t, WEAK)));
  // Too little left to know the subject: a longer piece that says it was cut.
  if (!stop && at < GOOD) return `${t.slice(0, t.lastIndexOf(' ', MAX)).replace(/[\s.;:,–-]+$/, '')}…`;
  const cut = t.slice(0, at);
  return cut.replace(DANGLING, '').replace(/[\s.;:,]+$/, '');
}

export function titleOf(statement) {
  let t = noBrackets(clean(readable.plainText(statement))).replace(LABEL, '');
  if (TOPIC.test(t)) {
    const rest = t.replace(TOPIC, '');
    const colon = rest.search(/:\s/);
    const comma = rest.search(/,\s/);
    const i = colon > 0 && (comma < 0 || colon < comma) ? colon : lastEnd(rest.slice(0, colon > 0 ? colon : undefined), /,(?=\s)/g);
    if (i > 0 && i <= MAX) return upper(rest.slice(0, i));
    t = rest;
  }
  const first = t.split(/[.;](?=\s)/)[0];
  const shows = SHOWS.exec(first);
  if (shows && first.length - shows.index - shows[0].length >= MIN) t = t.slice(shows.index + shows[0].length);
  for (const far of [150, 40]) {
    if (!LEAD.test(t)) break;
    const i = t.search(/[,:]\s/);
    if (i < 0 || i > far || t.length - i < MIN) break;
    t = clean(t.slice(i + 1));
  }
  return upper(shorten(t));
}

/** The title a finding carries, or the one read out of its statement. */
export const findingTitle = (f) => clean(readable.plainText(f && f.title)) || titleOf(f && f.statement) || (f && f.key) || '';
