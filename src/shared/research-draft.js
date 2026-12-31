'use strict';

/**
 * Is an open Market Research session waiting for an approval, or a revision somebody is still editing?
 *
 * Opening a revision copies the approved report. Until a finding or a summary differs there is nothing to approve:
 * it is `editing`, never counted as work for the Owner, and never closed by the app. SEO-OPS says so with
 * `has_changes` / `changed_findings` (overview and session). An older server does not send them: its session still
 * tells through the draft revision, which only moves when the text of the report changes.
 */

const inReview = (o) => !!o && o.status === 'review';

/** { changed, findings, summary, kept } of a session in review; null for any other session. `findings` null = unknown. */
function draftOf(session) {
  const s = session && session.session;
  if (!inReview(s) || !session.result) return null;
  const d = session.draft || {};
  const known = typeof d.has_changes === 'boolean';
  const t = session.comparison && session.comparison.base && session.comparison.totals;
  return {
    revision: s.trigger === 'revision',
    changed: known ? d.has_changes : s.trigger !== 'revision' || Number(d.draft_revision || 0) > 0,
    findings: known ? (d.changed_findings ?? null) : t ? Number(t.added || 0) + Number(t.removed || 0) + Number(t.changed || 0) : null,
    summary: !!d.summary_changed,
    kept: { decisions: 0, upheld: 0, evidence: 0, ...(d.kept || {}) },
  };
}

/** 'running' | 'editing' | 'waiting' for `open_session` of a cluster; null without one. */
const openState = (open) => (!open ? null : !inReview(open) ? 'running' : open.has_changes === false ? 'editing' : 'waiting');

/** An older server's overview names a revision without saying whether it changed: its session has to be read. */
const needsSession = (open) => inReview(open) && open.trigger === 'revision' && typeof open.has_changes !== 'boolean';

const withDraft = (open, session) => { const d = draftOf(session); return d ? { ...open, has_changes: d.changed, changed_findings: d.findings } : open; };

module.exports = { draftOf, openState, needsSession, withDraft };
