/** What the writing screen shows about a job: how far it is, how long the rest takes, whether it can go on. */
const SAVED = ['ready_for_review', 'drafted'];
const OPEN = ['queued', 'writing', 'cancelled', 'failed'];

export function jobSummary(job) {
  const items = (job && job.items) || [];
  const count = (states) => items.filter((i) => states.includes(i.state)).length;
  const running = !!job && job.state === 'running';
  const timed = items.filter((i) => SAVED.includes(i.state) && i.metrics && i.metrics.totalMs);
  const average = timed.length ? timed.reduce((s, i) => s + i.metrics.totalMs, 0) / timed.length : null;
  const left = count(running ? ['queued', 'writing'] : OPEN);
  return {
    total: items.length, saved: count(SAVED), skipped: count(['skipped']), failed: count(['failed']), left, running,
    percent: items.length ? Math.round((count([...SAVED, 'skipped']) / items.length) * 100) : 0,
    current: items.find((i) => i.state === 'writing') || (running ? items.find((i) => i.step) : null) || null,
    minutesLeft: running && average !== null && left ? Math.max(1, Math.round((average * left) / 60000)) : null,
    canResume: !!job && !running && left > 0,
  };
}

/** Selected items as the job wants them: per website, in the order of the list. */
export function bySite(rows, selected, language) {
  const out = new Map();
  for (const r of rows) {
    if (!selected.has(r.task_id)) continue;
    if (!out.has(r.site_id)) out.set(r.site_id, { siteId: r.site_id, dataLanguage: language(r.site_id), taskIds: [] });
    out.get(r.site_id).taskIds.push(r.task_id);
  }
  return [...out.values()];
}

export const canWrite = (i) => i.state === 'awaiting' || (i.state === 'failed' && i.eligibility === 'eligible');

export function duration(minutes) {
  return minutes < 60 ? `${minutes} phút` : `${Math.floor(minutes / 60)} giờ ${minutes % 60 ? `${minutes % 60} phút` : ''}`.trim();
}

/** Image state of a product row, apart from the state of its article. null = not a product, or not written yet. */
export function imageState(row) {
  if (row.content_type !== 'product' || !row.article_id || !row.images) return null;
  return row.images.state;
}

/** New products whose article is still open and has no complete image set. Rewrites and products with own photos are left out. */
export const wantsImages = (row) => row.type === 'create' && row.state === 'ready_for_review' && row.review_status !== 'approved' && ['none', 'featured_only', 'sheet_rejected'].includes(imageState(row));

/** Articles the Agent wrote that can still be checked, corrected and illustrated here. */
export const canReview = (row) => !!row.article_id && row.content_type !== 'product' && row.state === 'ready_for_review' && row.review_status !== 'approved';

/** Articles without a plan for their images yet. */
export const wantsPictures = (row) => canReview(row) && row.content_type === 'article' && !!row.article_images && ['none', 'planned'].includes(row.article_images.state);

export function imageJobSummary(job) {
  const items = (job && job.items) || [];
  const count = (s) => items.filter((i) => i.state === s).length;
  const running = !!job && job.state === 'running';
  const left = items.length - count('done') - count('manual');
  return { total: items.length, done: count('done'), manual: count('manual'), failed: count('failed'), left, running, canResume: !!job && !running && left > 0, current: items.find((i) => i.state === 'working') || null };
}
