// Pure model of what the Market Research screen shows (shared by the view and the tests).
/**
 * What the Market Research screen must say. Keeps "could not read" apart from "nothing there":
 *   loading · error (read failed: research is NOT assumed missing) · unbound · open (session in progress/review) ·
 *   approved (current snapshot) · closed (latest session rejected / cancelled, findings kept) · empty (never researched).
 */
export function researchPresence({ loading = false, error = null, overview = null } = {}) {
  if (error) return { state: 'error', message: String((error && error.message) || error) };
  if (loading || !overview) return { state: 'loading' };
  const c = overview.cluster;
  if (!c) return { state: overview.unbound ? 'unbound' : 'no_cluster' };
  if (c.open_session) return { state: 'open', session_ref: c.open_session.session_ref, status: c.open_session.status };
  if (c.current_snapshot) return { state: 'approved', snapshot_ref: c.current_snapshot.snapshot_ref, version: c.current_snapshot.version, latest: c.latest_session || null };
  if (c.latest_session) return { state: 'closed', session_ref: c.latest_session.session_ref, status: c.latest_session.status, latest: c.latest_session };
  if (overview.latest_unknown) return { state: 'error', message: 'Không đọc được lịch sử nghiên cứu của cụm.' };
  return { state: 'empty' };
}

