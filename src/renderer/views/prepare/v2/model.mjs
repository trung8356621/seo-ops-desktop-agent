/**
 * Prepare V2 model (pure; no React, no IPC).
 *
 * Every screen of Prepare V2 reads its numbers through these functions, over the same payloads the Desktop already
 * loads (prep:workspace aggregate built by buildWorkspace, mr:session, fnd:status / review / metrics, industry
 * summary / workspace). Nothing here is a second source of state: Overview, module screens and website detail call
 * the same functions on the same objects, so they cannot disagree.
 *
 * Rules kept here (Owner decisions 2026-12):
 *   - Current preparation cycle progress is separate from assets in effect from earlier cycles.
 *   - "Thiếu bằng chứng" counts distinct finding ids per capability for the session on screen; never requests,
 *     audits or revisions, and never lowered because an API connection became active.
 *   - Red (missing evidence) findings never go downstream; one approval covers the exact report version.
 *   - Auto-approved keyword proposals are never Owner work.
 *   - Unknown / not surveyed is null, never 0 or 0%.
 *   - Topic expansion needs the initial strategy confirmed AND Keyword Foundation applied and verified.
 */

import sharedExpansion from '../../../../shared/strategy-expansion.js';
import sharedEvidence from '../../../../shared/evidence-review.js';
import sharedQuality from '../../../../shared/claim-quality.js';
import sharedDecisions from '../../../../shared/review-decisions.js';
import sharedProviders from '../../../../shared/research-providers.js';
import { providerProblem } from '../../../providerChoice.mjs';

const { expansionGate } = sharedExpansion;
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// ───────────────────────────── Market Research ─────────────────────────────

export const CLAIMS = Object.freeze([
  { key: 'verified_fact', label: 'Dữ kiện đã kiểm chứng', short: 'Dữ kiện', tone: 'fact', color: '#149a7e', downstream: 'yes', use: 'Dữ kiện' },
  { key: 'inference', label: 'Nhận định', short: 'Nhận định', tone: 'inf', color: '#4459dd', downstream: 'yes', use: 'Kèm căn cứ' },
  { key: 'assumption', label: 'Giả định', short: 'Giả định', tone: 'asm', color: '#d99a1b', downstream: 'conditional', use: 'Giữ nhãn giả định' },
  { key: 'missing_evidence', label: 'Thiếu bằng chứng', short: 'Thiếu bằng chứng', tone: 'miss', color: '#d6455d', downstream: 'no', use: 'Lưu riêng để theo dõi' },
]);
export const CLAIM_BY = Object.freeze(Object.fromEntries(CLAIMS.map((c) => [c.key, c])));

/** Capabilities in the Sources table, in order; labels as the Owner reads them. */
export const CAPABILITY_ROWS = Object.freeze([
  { key: 'serp_snapshot', label: 'Kết quả Google', short: 'SERP' },
  { key: 'trend_tool', label: 'Xu hướng tìm kiếm', short: 'Xu hướng tìm kiếm' },
  { key: 'keyword_volume_tool', label: 'Lượng tìm kiếm theo từ khóa', short: 'Volume từ khóa' },
  { key: 'competitor_traffic_tool', label: 'Lưu lượng đối thủ', short: 'Traffic đối thủ' },
  { key: 'gsc', label: 'Search Console', short: 'GSC' },
  { key: 'imported_research', label: 'Dữ liệu nội bộ / nhập', short: 'Dữ liệu nội bộ' },
  { key: 'web_search', label: 'Tìm kiếm web', short: 'Tìm kiếm web' },
  { key: 'web_fetch', label: 'Đọc trang web', short: 'Đọc trang web' },
]);
export const CAPABILITY_LABEL = Object.freeze(Object.fromEntries(CAPABILITY_ROWS.map((c) => [c.key, c.short])));

const capList = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x)).filter(Boolean);

/**
 * Every finding of a session's current draft (or of the approved snapshot), flattened.
 * uid = "section/key" (the id the backend gaps use); id = the stable finding id when the backend sends one.
 */
export function findingsOf(session) {
  const r = session && session.result;
  if (!r || !r.sections) return [];
  const out = [];
  for (const [section, sec] of Object.entries(r.sections)) {
    for (const f of (sec && sec.findings) || []) {
      if (!f || f.withdrawn) continue;
      const key = f.key != null ? String(f.key) : String(f.id);
      out.push({
        uid: `${section}/${key}`,
        id: f.id != null ? f.id : null,
        key,
        section,
        statement: f.statement || '',
        claim: CLAIM_BY[f.claim_type] ? f.claim_type : 'assumption',
        revision: num(f.revision) || 1,
        revisedAt: f.revised_at || null,
        confidence: f.confidence || null,
        basis: f.evidence_basis || null,
        missing: f.missing || null,
        capabilities: capList(f.missing && f.missing.capability),
        refs: Array.isArray(f.evidence_refs) ? f.evidence_refs : [],
        siteIds: Array.isArray(f.site_ids) ? f.site_ids.map(Number) : [],
        raw: f,
      });
    }
  }
  return out;
}

/** Counts per claim type, recomputed from the findings themselves (so an applied re-audit updates them). */
export function claimStats(findings) {
  const by = Object.fromEntries(CLAIMS.map((c) => [c.key, 0]));
  for (const f of findings) by[f.claim] = (by[f.claim] || 0) + 1;
  return { total: findings.length, by };
}

/**
 * Findings still missing evidence, by capability: Map capability → Set(uid).
 * Source: the backend gaps of the session (kind missing_evidence, one or several capabilities) plus each red
 * finding's own `missing.capability`. Only findings that are red in the version on screen count; a gap whose finding
 * is not in the result (old backend) still counts once. Connection state is not an input.
 */
export function missingByCapability(session) {
  if (!session || !session.result) return null;
  const findings = findingsOf(session);
  const byUid = new Map(findings.map((f) => [f.uid, f]));
  const out = new Map();
  const add = (cap, uid) => { if (!out.has(cap)) out.set(cap, new Set()); out.get(cap).add(uid); };
  for (const g of session.gaps || []) {
    if (!g || g.kind !== 'missing_evidence' || !g.id) continue;
    const uid = String(g.id);
    const f = byUid.get(uid);
    if (f && f.claim !== 'missing_evidence') continue;
    for (const cap of capList(g.capability || g.capabilities)) add(cap, uid);
  }
  for (const f of findings) if (f.claim === 'missing_evidence') for (const cap of f.capabilities) add(cap, f.uid);
  return out;
}

/** Display value of a capability counter: null = not run / not loaded ("—"), else a distinct finding count. */
export function missingCount(map, capability) {
  if (!map) return null;
  return map.has(capability) ? map.get(capability).size : 0;
}

/** Capabilities that are an API connection; the others need none (web tools of the agent, imported files). */
const NO_CONNECTION = new Set(['web_search', 'web_fetch', 'imported_research']);

/**
 * Connection of a capability: verified | connected | none (read, and there is none) | loading | unknown (could not be
 * read) | not_needed. "none" is only said after a successful read of the connections.
 */
function connectionOf(key, tool, tools, toolsState) {
  if (NO_CONNECTION.has(key)) return 'not_needed';
  if (tool && (tool.connections || []).some((x) => x.active)) return tool.tool_verified ? 'verified' : 'connected';
  if (!tools) return toolsState === 'error' ? 'unknown' : 'loading';
  return tools.tools_error || !tool ? 'unknown' : 'none';
}

/** Findings of a capability by what happened to them (evidence re-audit), from the shared lifecycle rule. */
function workOf(key, review) {
  if (!review) return null;
  const rows = review.rows.filter((r) => r.needs.includes(key) || r.capabilities.includes(key));
  const n = (...states) => rows.filter((r) => states.includes(r.state)).length;
  return { pending: n('pending', 'stale', 'failed'), evaluated: n('proposed', 'unchanged', 'updated'), skipped: n('skipped'), waiting: n('untouched', 'awaiting_evidence') };
}

/**
 * The capability rows to show: every row with a count, a connection or stored evidence, red ones first, then the
 * fixed order. Four separate facts, none derived from another:
 *   connection  see connectionOf            stored  evidence kept for this session (local state + imports), null = not read
 *   missing     findings still without enough evidence (session only: no connection, evidence or Skip lowers it)
 *   work        what was done with the evidence (workOf), null = not read
 * @param opts { toolsState: status of the tools read, review: researchReview() }
 */
export function sourceRows(session, tools = null, { toolsState = null, review = null } = {}) {
  const map = missingByCapability(session);
  const items = new Map(((tools && tools.items) || []).map((t) => [t.key, t]));
  const rows = CAPABILITY_ROWS.map((c, i) => {
    const t = items.get(c.key) || null;
    const connection = connectionOf(c.key, t, tools, toolsState);
    const local = c.key === 'serp_snapshot' || c.key === 'trend_tool';
    const kept = local ? (review ? (review.by_capability[c.key] || { stored: 0, new: 0, expired: 0 }) : null) : null;
    const imports = t && t.coverage ? num(t.coverage.imports) || 0 : null;
    const stored = local ? (kept ? kept.stored + (imports || 0) : null) : imports;
    return { ...c, order: i, missing: missingCount(map, c.key), tool: t, connection, connected: connection === 'connected' || connection === 'verified', verified: connection === 'verified',
      stored, fresh: kept ? kept.new : 0, expired: kept ? kept.expired : 0, tracked: local || c.key === 'imported_research' || (stored || 0) > 0, work: workOf(c.key, review) };
  });
  const relevant = rows.filter((r) => r.missing > 0 || r.connected || r.stored > 0 || (r.tool && r.tool.required) || ['serp_snapshot', 'trend_tool', 'keyword_volume_tool', 'competitor_traffic_tool', 'imported_research'].includes(r.key));
  return relevant.sort((a, b) => ((b.missing || 0) > 0) - ((a.missing || 0) > 0) || a.order - b.order);
}

/** Findings filtered for the list screens. */
export function filterFindings(findings, { claim = null, capability = null, siteId = null } = {}, session = null) {
  let list = findings;
  if (claim) list = list.filter((f) => f.claim === claim);
  if (capability) {
    const map = missingByCapability(session);
    const set = map && map.get(capability);
    list = list.filter((f) => (set ? set.has(f.uid) : f.capabilities.includes(capability)));
  }
  if (siteId != null) list = list.filter((f) => !f.siteIds.length || f.siteIds.includes(Number(siteId)));
  return list;
}

/** What one approval passes to Website Direction / Master Strategy / Planning: red findings never. */
export function downstreamFindings(findings) {
  return findings.filter((f) => f.claim !== 'missing_evidence');
}

/** Rows of the "Phạm vi sau khi duyệt" table (2e). */
export function approvalScope(findings) {
  const st = claimStats(findings);
  return {
    total: st.total,
    downstream: downstreamFindings(findings).length,
    excluded: st.by.missing_evidence,
    rows: CLAIMS.map((c) => ({ key: c.key, label: c.label, count: st.by[c.key], downstream: c.downstream, use: c.use })),
  };
}

/** Research session status as the Owner reads it. */
export function sessionState(session) {
  const s = (session && session.session) || {};
  const a = (session && session.actions) || {};
  const map = {
    review: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối', cancelled: 'Đã hủy',
    researching: 'Agent đang nghiên cứu', queued: 'Chờ agent', changes_requested: 'Đang chỉnh sửa',
  };
  return {
    ref: s.session_ref || null,
    status: s.status || null,
    label: map[s.status] || s.status || null,
    reviewable: s.status === 'review',
    canApprove: !!a.can_approve,
    canReopen: s.status === 'rejected' && !!a.can_reopen,
    singleVersion: a.approval_mode === 'single_version',
    draftHash: a.draft_hash || null,
    draftRevision: session && session.draft ? num(session.draft.draft_revision) : null,
    researchDate: (session && session.result && session.result.research_date) || null,
    approvedSnapshot: s.status === 'approved' && session.snapshot ? session.snapshot : null,
  };
}

/**
 * Quick Audit / re-audit availability for one finding. A red finding is locked for AI re-audit until evidence for its
 * capability is on hand (a connection that has not produced evidence does not unlock it); a finding audited without
 * new evidence since the last audit is not offered again.
 */
export function reauditState(finding, { blocked = {}, lastAuditEvidence = null, evidenceNow = null } = {}) {
  if (!finding) return { allowed: false, reason: null };
  const b = blocked[finding.uid] || null;
  if (finding.claim === 'missing_evidence' && b && b.blocked !== false) return { allowed: false, reason: `Cần bằng chứng ${CAPABILITY_LABEL[b.capability] || b.capability || ''} trước khi phản biện lại`.trim() };
  if (lastAuditEvidence != null && evidenceNow != null && lastAuditEvidence === evidenceNow) return { allowed: false, reason: 'Chưa có bằng chứng mới kể từ lần phản biện trước' };
  return { allowed: true, reason: null };
}

// ───────────────────────────── Cycle and Owner work ─────────────────────────────

export const CYCLE_STEPS = Object.freeze([
  { id: 'research', label: 'Nghiên cứu thị trường', module: 'research' },
  { id: 'direction', label: 'Định hướng website', module: 'direction' },
  { id: 'strategy', label: 'Chiến lược chủ đề', module: 'strategy' },
  { id: 'keywords', label: 'Kho từ khóa', module: 'keywords' },
]);

const dirConfirmed = (row) => !!(row.assets['website-strategy'] && row.assets['website-strategy'].effective && !row.assets['website-strategy'].pending);
const dirDraft = (row) => !!(row.assets['website-strategy'] && row.assets['website-strategy'].pending);
const strategyEffective = (row) => !!(row.assets['master-strategy'] && row.assets['master-strategy'].effective);
const keywordsApplied = (row) => !!(row.assets.foundation && row.assets.foundation.effective);

/** 'loading' | 'failed' when any of these rows' asset was not read (loading wins); null when all were. */
const loadOf = (rows, id) => {
  const loads = rows.map((r) => r.assets[id] && r.assets[id].load).filter(Boolean);
  return loads.includes('loading') ? 'loading' : loads.length ? 'failed' : null;
};

/**
 * Current preparation cycle of a cluster (buildWorkspace cluster). A step counts as done only when every earlier step
 * is done: an effective strategy or applied keywords from an earlier cycle never advance the new cycle.
 * `open` is the first step not known to be done; `load` says the source that decides it is still loading or failed,
 * so `current` is unknown.
 */
export function cycleOf(cluster) {
  const sites = (cluster && cluster.sites) || [];
  const n = sites.length;
  const research = cluster && cluster.research;
  const researchDone = !!(research && research.current_snapshot);
  const dirOk = sites.filter(dirConfirmed).length;
  const directionDone = researchDone && n > 0 && dirOk === n;
  const stratOk = sites.filter(strategyEffective).length;
  const strategyDone = directionDone && stratOk === n;
  const kwOk = sites.filter((r) => keywordsApplied(r) && r.growth).length;
  const keywordsDone = strategyDone && kwOk === n;
  const steps = [
    { id: 'research', done: researchDone, count: researchDone ? 1 : 0, total: 1 },
    { id: 'direction', done: directionDone, count: researchDone ? dirOk : 0, total: n },
    { id: 'strategy', done: strategyDone, count: directionDone ? stratOk : 0, total: n },
    { id: 'keywords', done: keywordsDone, count: strategyDone ? kwOk : 0, total: n },
  ].map((s) => ({ ...s, label: CYCLE_STEPS.find((x) => x.id === s.id).label }));
  const firstOpen = steps.find((s) => !s.done) || null;
  // One website read as not done settles the step; otherwise the unread ones decide it.
  const unreadStep = (id, ok) => { const a = loadOf(sites, id); return a && ok + sites.filter((r) => r.assets[id] && r.assets[id].load).length >= n ? a : null; };
  const load = !firstOpen ? null
    : firstOpen.id === 'research' ? (cluster && cluster.researchLoad) || null
      : firstOpen.id === 'direction' ? unreadStep('website-strategy', dirOk)
        : firstOpen.id === 'strategy' ? unreadStep('master-strategy', stratOk) : unreadStep('foundation', kwOk);
  const current = load ? null : firstOpen;
  return { steps, current: current ? current.id : null, currentLabel: current ? current.label : null, open: firstOpen ? firstOpen.id : null, load, doneCount: steps.filter((s) => s.done).length };
}

/** Assets in effect (any cycle), as the overview bars show them. */
export function assetBars(cluster) {
  const sites = (cluster && cluster.sites) || [];
  return {
    total: sites.length,
    direction: sites.filter(dirConfirmed).length,
    strategy: sites.filter(strategyEffective).length,
    keywords: sites.filter(keywordsApplied).length,
    directionDrafts: sites.filter(dirDraft).length,
    // Websites whose state is not known yet: { loading, failed } per bar, so a partial count is never read as final.
    unread: Object.fromEntries([['direction', 'website-strategy'], ['strategy', 'master-strategy'], ['keywords', 'foundation']].map(([k, id]) => {
      const loads = sites.map((r) => r.assets[id] && r.assets[id].load);
      return [k, { loading: loads.filter((x) => x === 'loading').length, failed: loads.filter((x) => x === 'failed').length }];
    })),
  };
}

const researchLabel = (r) => {
  if (!r) return null;
  if (r.open_session) return r.open_session.status;
  if (r.latest_session) return r.latest_session.status;
  return null;
};

/**
 * Work that needs the Owner, for one cluster, in cycle order. Later steps only appear once the cycle reaches them,
 * so an old strategy or keyword set never asks for a decision that the current cycle has not prepared yet.
 * A source that is loading or failed produces no task (see tasksLoad), never a "start from nothing" one.
 * Each task: { id, step, title, text, action, go: { module, screen, params } }.
 */
export function ownerTasks(cluster, extra = {}) {
  const tasks = [];
  if (!cluster) return tasks;
  const r = cluster.research || null;
  const cyc = cycleOf(cluster);
  const reached = (id) => CYCLE_STEPS.findIndex((s) => s.id === id) <= CYCLE_STEPS.findIndex((s) => s.id === (cyc.open || 'keywords'));
  const findings = extra.findings != null ? extra.findings : (r && r.latest_session ? num(r.latest_session.findings) : null);
  const st = researchLabel(r);
  if (cluster.researchLoad) { /* research state unknown */ } else if (r && r.open_session && r.open_session.status === 'review') {
    tasks.push({ id: 'research-review', step: 'research', title: 'Duyệt nghiên cứu thị trường', text: `${findings != null ? `${findings} phát hiện` : 'Kết quả mới'} chờ bạn duyệt một lần cho cả báo cáo.`, action: 'Xem kết quả', go: { module: 'research', screen: 'main' } });
  } else if (!r || (!r.current_snapshot && !r.open_session && !r.latest_session)) {
    tasks.push({ id: 'research-start', step: 'research', title: 'Chạy nghiên cứu thị trường', text: 'Cụm chưa có báo cáo nghiên cứu. Định hướng website cần báo cáo đã duyệt.', action: 'Nghiên cứu mới', go: { module: 'research', screen: 'new' } });
  } else if (!r.current_snapshot && !r.open_session && st === 'rejected') {
    tasks.push({ id: 'research-rejected', step: 'research', title: 'Xem lại nghiên cứu thị trường', text: `Phiên${r.latest_session.decided_at ? ` ngày ${fmtDay(r.latest_session.decided_at)}` : ''} đã bị từ chối. Bạn có thể đọc ${findings != null ? `${findings} phát hiện` : 'các phát hiện'} đã lưu trước khi quyết định.`, action: 'Xem kết quả', go: { module: 'research', screen: 'main' } });
  }
  const drafts = cluster.sites.filter(dirDraft);
  if (drafts.length) tasks.push({ id: 'direction-drafts', step: 'direction', title: `So sánh định hướng của ${drafts.length} website`, text: cluster.research && cluster.research.current_snapshot ? 'Các bản nháp cần xác nhận một lần cho cả cụm.' : 'Bản nháp chờ xác nhận chung. Xác nhận cần báo cáo nghiên cứu đã duyệt.', action: 'So sánh bản nháp', go: { module: 'direction', screen: 'main' } });
  const review = cluster.sites.filter((row) => row.assets['website-strategy'] && row.assets['website-strategy'].review);
  if (review.length && reached('direction')) tasks.push({ id: 'direction-review', step: 'direction', title: `Xem lại định hướng của ${review.length} website`, text: 'Có nghiên cứu mới hơn. Bạn có thể giữ bản đang dùng hoặc cập nhật.', action: 'Xem định hướng', go: { module: 'direction', screen: 'main' } });
  if (cyc.open !== 'research' && cyc.open !== 'direction') {
    for (const row of cluster.sites) {
      const a = row.assets['master-strategy'];
      if (a && a.load) continue;
      const p = a && (a.pending || []).find((x) => x.kind === 'draft' || x.kind === 'proposal');
      if (p) tasks.push({ id: `strategy-${row.site_id}`, step: 'strategy', title: `Chiến lược · ${row.domain}`, text: p.label, action: 'Xem chiến lược', go: { module: 'strategy', screen: p.kind === 'proposal' ? 'expand' : 'compare', siteId: row.site_id } });
      else if (!strategyEffective(row)) tasks.push({ id: `strategy-new-${row.site_id}`, step: 'strategy', title: `Tạo chiến lược · ${row.domain}`, text: 'Định hướng đã xác nhận. Agent có thể đề xuất bộ chủ đề ban đầu.', action: 'Tạo nền ban đầu', go: { module: 'strategy', screen: 'initial', siteId: row.site_id } });
    }
  }
  if (cyc.open === 'keywords') {
    for (const row of cluster.sites) {
      const t = keywordOwnerTask(row);
      if (t) tasks.push(t);
    }
  }
  return tasks;
}

/** Whether the task list can still grow: 'loading' | 'failed' while a source it needs has no data; null when final. */
export function tasksLoad(cluster) {
  if (!cluster) return null;
  const loads = [cluster.researchLoad, loadOf(cluster.sites, 'website-strategy'), loadOf(cluster.sites, 'master-strategy')].filter(Boolean);
  return loads.includes('loading') ? 'loading' : loads.length ? 'failed' : null;
}

export function fmtDay(v) {
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v).slice(0, 10);
}

const UNREAD = { loading: { label: 'Đang tải…', tone: '', load: 'loading' }, failed: { label: 'Không đọc được', tone: 'err', load: 'failed' } };

/** Per website: assets in effect and the current-cycle progress (Sites table 6 and website detail 6a). */
export function siteState(row, cluster) {
  const cyc = cluster ? cycleOf(cluster) : null;
  const dir = row.assets['website-strategy'];
  const strat = row.assets['master-strategy'];
  const kw = row.assets.foundation;
  const k = kfFromStatus(row.status);
  const missing = [];
  if (cluster && !cluster.researchLoad && !(cluster.research && cluster.research.current_snapshot)) missing.push('Nghiên cứu thị trường chưa được duyệt');
  if (dir && dir.load) { /* unknown */ } else if (dir && !dir.effective) missing.push('Định hướng chưa xác nhận');
  else if (dir && dir.pending) missing.push('Định hướng có bản nháp chưa xác nhận');
  if (!(strat && strat.load) && (!strat || !strat.effective)) missing.push('Chưa có chiến lược được duyệt');
  return {
    site_id: row.site_id,
    domain: row.domain,
    error: row.error ? row.error.message : null,
    // A source still loading or failed: the row says so instead of listing what is missing.
    load: ['loading', 'failed'].find((x) => [dir, strat, kw].some((a) => a && a.load === x)) || null,
    direction: dir && dir.load ? { effective: false, ...UNREAD[dir.load] } : dir ? { effective: !!dir.effective, label: dir.effective ? (dir.pending ? 'Đang dùng · có bản nháp' : 'Đã xác nhận') : dir.pending ? 'Bản nháp' : 'Chưa có', tone: dir.effective && !dir.pending ? 'ok' : dir.pending ? 'warn' : '' } : { effective: false, label: 'Chưa gán cụm', tone: '' },
    strategy: strat && strat.load ? UNREAD[strat.load] : strat && strat.effective ? { label: `Đang dùng v${strat.effective.version}`, tone: 'ok', version: strat.effective.version, pending: (strat.pending || []).map((p) => p.label) } : strat && strat.pending ? { label: 'Nháp tham khảo', tone: 'warn' } : { label: 'Chưa có', tone: '' },
    keywords: kw && kw.load ? UNREAD[kw.load] : k.applied > 0 ? { label: `${k.applied.toLocaleString('vi-VN')} đã áp dụng`, tone: 'ok', ...k } : k.unappliedProposals > 0 ? { label: `${k.unappliedProposals.toLocaleString('vi-VN')} đề xuất chưa áp dụng`, tone: 'warn', ...k } : { label: 'Chưa có', tone: '', ...k },
    ownerWork: k.ownerPending > 0 || (k.ownerPending == null && k.ownerSignal) ? 1 : 0,
    missing,
    cycle: cyc,
    // Assets in effect only (6a "Tài sản đang dùng"); drafts and proposals are listed apart, never as in effect.
    inEffect: {
      direction: dir && dir.effective ? 'Đã xác nhận' : null,
      strategy: strat && strat.effective ? `Đang dùng v${strat.effective.version}` : null,
      keywords: k.applied > 0 ? `${k.applied.toLocaleString('vi-VN')} từ khóa đã áp dụng${k.verified ? ' · đã xác minh' : ' · chưa xác minh'}` : null,
    },
    drafts: [
      dir && dir.pending ? { module: 'website-strategy', label: 'Định hướng', value: 'Bản nháp chờ xác nhận cả cụm' } : null,
      strat && !strat.load && strat.pending && strat.pending.length ? { module: 'master-strategy', label: 'Chiến lược chủ đề', value: strat.pending.map((p) => p.label).join(' · ') } : null,
      k.unappliedProposals > 0 ? { module: 'foundation', label: 'Kho từ khóa', value: `${k.unappliedProposals.toLocaleString('vi-VN')} đề xuất chưa áp dụng` } : null,
    ].filter(Boolean),
  };
}

// ───────────────────────────── Keyword Foundation ─────────────────────────────

/**
 * "Cần Owner quyết định" of one website for the Overview, from the workspace row (one aggregate per website, the
 * keyword list is never loaded here):
 *   loading  the website state has not arrived yet          error  it could not be read
 *   ready    the backend aggregate (0 is a real zero)        unknown  older backend without the aggregate
 */
export function ownerPendingOfRow(row) {
  if (!row) return { state: 'loading', total: null, signal: false };
  const status = row.status || (row.raw && row.raw.status) || null;
  if (!status) return row.error ? { state: 'error', total: null, signal: false, message: row.error.message || null } : { state: 'loading', total: null, signal: false };
  const k = kfFromStatus(status);
  if (k.ownerPending != null) return { state: 'ready', total: k.ownerPending, signal: k.ownerPending > 0 };
  return { state: 'unknown', total: null, signal: k.ownerSignal };
}

/** Overview task for the Keyword Foundation Owner queue of one website, or null when there is nothing to show. */
export function keywordOwnerTask(row) {
  const o = ownerPendingOfRow(row);
  const base = { id: `keywords-${row.site_id}`, step: 'keywords', title: `Kho từ khóa · ${row.domain}`, go: { module: 'keywords', screen: 'queue', siteId: row.site_id } };
  if (o.state === 'ready') return o.total > 0 ? { ...base, text: `${o.total.toLocaleString('vi-VN')} từ khóa cần bạn quyết định.`, count: o.total, action: 'Xem hàng chờ' } : null;
  if (o.state === 'error') return { ...base, text: 'Không đọc được số từ khóa cần bạn quyết định.', count: null, action: 'Mở kho từ khóa', go: { ...base.go, screen: 'main' } };
  if (o.state === 'loading') return { ...base, text: 'Đang tải…', count: null, action: 'Mở kho từ khóa', go: { ...base.go, screen: 'main' } };
  // Older backend: the same set as a yes/no only; the number is read in the queue itself.
  return o.signal ? { ...base, text: 'Có từ khóa cần bạn quyết định.', count: null, action: 'Xem hàng chờ' } : null;
}

/**
 * Keyword counts from foundation.status (full or compact). Owner pending is the backend aggregate `owner_pending`
 * (open proposals = the review queue = what blocks Verify); null when the backend does not report it, never a count
 * with another definition (by_state.proposed or bucket sums). `ownerSignal` is the backend's own yes/no of the same
 * set (reason decisions_pending, only reported while the gate is on). Auto-approved proposals are never pending.
 */
export function kfFromStatus(status) {
  const s = status || {};
  const cov = s.coverage || {};
  const by = cov.by_state || {};
  const reasons = Array.isArray(s.reasons) ? s.reasons : null;
  const ownerPending = num(s.owner_pending);
  const ownerSignal = !!(reasons && reasons.includes('decisions_pending'));
  return {
    total: num(cov.inventory_total),
    surveyed: num(cov.evaluated),
    // Proposals of the run not applied yet (state proposed or approved). Not "Tổng đề xuất" (kfCounts.proposals).
    unappliedProposals: (num(by.proposed) || 0) + (num(by.approved) || 0),
    approved: num(by.approved) || 0,
    applied: num(s.applied) ?? num(by.applied) ?? 0,
    ownerPending,
    ownerSignal,
    // Business completion (Verify marker), not the gate permission `unlocked` (true whenever the gate is off).
    verified: !!s.verified_at,
    verifiedAt: s.verified_at || null,
    reasons: reasons || [],
  };
}

const REASONS = {
  multiple_nodes: 'Thuộc nhiều nhóm chủ đề',
  unclear_meaning: 'Nghĩa chưa rõ',
  brand_unconfirmed: 'Thương hiệu chưa xác nhận',
  different_node: 'Khác nhóm kỹ năng của cụm',
  different_catalog_topic: 'Khác chủ đề catalog của cụm',
  different_tags: 'Khác thẻ của cụm',
  not_in_scope: 'Ngoài phạm vi website',
  quarantine: 'Đề xuất cách ly',
  semantic_unresolved: 'Agent đã đối chiếu nhưng chưa xác định được nghĩa',
  doubt: 'Nghi vấn cần bạn xử lý',
  topic: 'Đề xuất chuyển chủ đề',
  new_topic: 'Cần chủ đề mới',
  case_study: 'Case Study',
};
const PRIMARY_CATEGORIES = ['doubt', 'quarantine', 'topic', 'new_topic', 'case_study'];

/** Owner-readable reason of a queue item; internal codes (`all`, unknown agent codes) are never shown. */
function reasonOf(it) {
  const p = it.proposal || {};
  const doubt = (it.agent_proposal && it.agent_proposal.doubt) || p.doubt || null;
  const cats = Array.isArray(it.categories) ? it.categories : [];
  const key = (doubt && doubt.reason) || p.exception_reason || p.reason_code || PRIMARY_CATEGORIES.find((c) => cats.includes(c))
    || (p.category && p.category !== 'all' ? p.category : null) || (doubt ? 'doubt' : 'topic');
  return { key, label: REASONS[key] || (doubt ? REASONS.doubt : 'Cần bạn xem lại') };
}

/**
 * The Owner queue, grouped by the reason the agent gives. `items` must be the WHOLE queue (all pages, see
 * foundation.reviewQueue): pagination is presentation only, grouping covers every eligible item. Only open
 * proposals are here (the same set that blocks Verify); auto-approved proposals are state `approved` without an
 * open doubt and never appear. Each ledger row is counted once.
 */
export function ownerGroups(items) {
  const seen = new Set();
  const open = [];
  for (const it of items || []) {
    const id = it.ledger_id ?? it.ref;
    if (id != null && seen.has(id)) continue;
    if (id != null) seen.add(id);
    const p = it.proposal || {};
    const doubtOpen = !!((it.skill && it.skill.doubt_open) || (it.agent_proposal && it.agent_proposal.doubt && !it.agent_proposal.doubt.resolution) || (p.doubt && !p.doubt.resolution));
    if (it.state === 'proposed' || doubtOpen) open.push(it);
  }
  const groups = new Map();
  for (const it of open) {
    const p = it.proposal || {};
    const reason = reasonOf(it);
    const topicRef = (it.agent_proposal && it.agent_proposal.topic_ref) || p.topic_ref || (it.topic && it.topic.ref) || '';
    const group = p.group_ref || `${reason.key}:${topicRef}`;
    if (!groups.has(group)) groups.set(group, { key: group, reason: reason.key, label: reason.label, topic: (it.agent_proposal && it.agent_proposal.topic_name) || p.topic_name || (it.topic && it.topic.name) || null, items: [], quarantine: false });
    const g = groups.get(group);
    g.items.push(it);
    if (reason.key === 'quarantine' || it.decision === 'quarantine' || p.category === 'quarantine') g.quarantine = true;
  }
  const list = [...groups.values()].sort((a, b) => b.items.length - a.items.length);
  const byReason = new Map();
  for (const g of list) byReason.set(g.label, (byReason.get(g.label) || 0) + g.items.length);
  return { total: open.length, groups: list, byReason: [...byReason.entries()].map(([label, count]) => ({ label, count })) };
}

/**
 * State of the Owner queue read (foundation.reviewQueue, every page) as the screens may use it.
 *   idle     no survey run: nothing to read, nothing pending (total 0)
 *   loading  first read or a reload in flight: no number is shown (the previous one may be stale)
 *   error    the read failed: show the error and Retry, no number
 *   ready    read to the end: total is THE "Cần bạn quyết định" count; complete=false when the safety cap cut it
 * Actions that depend on the queue (group decisions, Apply, Verify) are enabled only when `usable`.
 */
export function ownerQueueState(res) {
  const status = res ? res.status : 'loading';
  if (status === 'idle') return { state: 'idle', total: 0, complete: true, usable: false };
  if (status === 'ready' && res.data) {
    const d = res.data;
    const total = num(d.total) ?? (Array.isArray(d.items) ? d.items.length : null);
    const complete = !d.truncated && total != null;
    return { state: 'ready', total, complete, usable: complete };
  }
  if (status === 'error') return { state: 'error', total: null, complete: false, usable: false };
  return { state: 'loading', total: null, complete: false, usable: false };
}

/** Auto Allow preview (foundation.auto-allow-preview) as shown above the queue; null = nothing to offer. */
export function autoAllowPlan(preview) {
  const p = preview && typeof preview === 'object' ? preview : null;
  if (!p || p.applied !== false) return null;
  const auto = num(p.auto_allowed) || 0;
  const kept = num(p.inherited_approved) || 0;
  const refused = num(p.inherited_rejected) || 0;
  const corrected = num(p.corrected) || 0;
  const labels = p.reason_labels || {};
  const rows = (o) => Object.entries(o || {}).map(([key, count]) => ({ key, count: num(count) || 0, label: labels[key] || key })).sort((a, b) => b.count - a.count);
  return {
    handled: auto + corrected + kept + refused + (num(p.parked) || 0),
    auto, corrected, kept, refused,
    exceptions: num(p.exceptions) || 0,
    reasons: rows(p.by_reason),
    // Still with the Agent: neither allowed nor the Owner's to decide.
    agent: num(p.agent_review) || 0,
    agentReasons: rows(p.agent_by_reason),
    parked: num(p.parked) || 0,
  };
}

/** Display text of the Owner-pending counter for a queue state (never a stale or fallback number). */
export function ownerPendingText(oq, fmt = (n) => String(n)) {
  if (oq.state === 'ready') return fmt(oq.total);
  if (oq.state === 'idle') return '0';
  if (oq.state === 'error') return 'Không tải được';
  return 'Đang tải…';
}

/**
 * Keyword Foundation counters with ONE definition each (FlaUI P1, 2026-12-21). Sources:
 *   status = foundation.status(site), queues = review().queues (exclusive buckets doubt > quarantine > topic, so a
 *   ledger row counts once), ownerQueue = foundation.reviewQueue() (every page).
 *   keywords       Tổng keyword       inventory of the website (coverage.inventory_total)
 *   surveyed       Đã khảo sát        evaluated by the agent in this run
 *   proposals      Tổng đề xuất       ledger rows with a quarantine / topic / doubt proposal (Case Study is separate)
 *   autoApproved   Agent tự duyệt     approved by the agent (decision_source auto), never Owner work
 *   ownerPending   Cần bạn quyết định open proposals = the queue = what blocks Verify (null until read)
 *   ownerApproved  Bạn đã duyệt
 *   applied        Đã áp dụng         keywords written by Apply
 *   verified       Đã xác minh        applied keywords covered by the last successful Verify (null = not verified)
 */
export function kfCounts(status, queues, ownerQueue = null) {
  const k = kfFromStatus(status);
  const q = queues && typeof queues === 'object' ? queues : null;
  const b = (name, field) => num(q && q[name] && q[name][field]) || 0;
  // Only the fully read queue gives this number; no fallback to a status signal with another definition.
  const ownerPending = ownerQueue && num(ownerQueue.total) != null ? num(ownerQueue.total) : null;
  return {
    keywords: k.total,
    surveyed: k.surveyed,
    proposals: q ? b('topic', 'total') + b('quarantine', 'total') + b('doubt', 'total') : null,
    autoApproved: q ? b('topic', 'auto_approved') + b('quarantine', 'auto_approved') : null,
    inherited: q ? b('topic', 'inherited') + b('quarantine', 'inherited') : null,
    caseStudyAuto: q ? b('case_study', 'auto_approved') : null,
    ownerPending,
    agentPending: q ? b('topic', 'pending_agent') + b('quarantine', 'pending_agent') + b('doubt', 'pending_agent') : null,
    parked: q ? b('parked', 'total') : null, // read twice, not settled: unused, nobody has to act
    ownerApproved: q ? b('topic', 'owner_approved') + b('quarantine', 'owner_approved') + b('doubt', 'owner_approved') : null,
    quarantine: q ? b('quarantine', 'total') : null,
    readyToApply: k.approved,
    applied: k.applied,
    verified: k.verified ? k.applied : null,
    verifiedAt: k.verifiedAt,
  };
}

/**
 * Skill Nodes of the website from fnd:metrics().node_coverage.nodes, each in exactly one state:
 *   actual        a real number exists (Catalog Topics with ≥ 1 valid applied keyword / active Catalog Topics)
 *   unavailable   in the strategy, but no number; `gap` says why (GAP_LABEL)
 *   out_of_scope  not chosen in the Master Strategy; it may still hold keywords, and has no coverage
 * Lowest coverage first, then unavailable, then out of scope. Only "actual" carries a ratio.
 */
export const GAP_LABEL = { not_surveyed: 'Chưa khảo sát', no_keyword: 'Chưa có từ khóa', missing_data: 'Thiếu dữ liệu tính độ phủ' };

/**
 * Why a node of the strategy has no coverage: nobody looked yet, the survey found no keyword for it, or the calculation
 * lacks an input. A node with a real 0 also says "Chưa có từ khóa".
 * @param k kfFromStatus(status); null = progress of the website not known
 */
function coverageGap(n, k) {
  if (k && !k.surveyed && !k.applied) return { gap: 'not_surveyed', why: 'Website chưa khảo sát từ khóa.' };
  if (k && !k.applied) return { gap: 'missing_data', why: 'Từ khóa đã khảo sát nhưng chưa áp dụng.' };
  if (!num(n.denominator)) return { gap: 'missing_data', why: 'Nhóm chưa có chủ đề catalog đang dùng để chia.' };
  if (num(n.keywords) === 0) return { gap: 'no_keyword', why: 'Đã khảo sát, chưa có từ khóa nào thuộc nhóm này.' };
  return { gap: 'missing_data', why: 'Có từ khóa nhưng hệ thống chưa tính được độ phủ của nhóm.' };
}

/** Why the whole website has no Skill Map numbers. */
export function coverageMissing(status, metrics) {
  const k = kfFromStatus(status);
  if (!k.surveyed && !k.applied) return { title: 'Chưa khảo sát', text: 'Skill Map có số sau khi khảo sát và áp dụng từ khóa của website.' };
  if (!k.applied) return { title: 'Chưa áp dụng từ khóa', text: 'Đã khảo sát từ khóa. Độ phủ có số sau khi áp dụng.' };
  const nc = metrics && metrics.node_coverage;
  const reason = (metrics && metrics.available === false && metrics.reason) || (nc && nc.reason) || '';
  return { title: GAP_LABEL.missing_data, text: reason === 'catalog_missing' ? 'Ngành chưa có Skill Catalog đang dùng.' : reason === 'industry_or_owner_missing' ? 'Website chưa gắn với kiến thức ngành.' : 'Cần chiến lược có nhóm kỹ năng và từ khóa đã gắn chủ đề.' };
}

export function coverageRows(metrics, k = null) {
  const nc = metrics && metrics.node_coverage;
  if (!metrics || metrics.available === false || !nc || nc.available === false) return { available: false, nodes: [] };
  const nodes = (nc.nodes || []).map((n) => {
    const actual = n.status === 'ok' && num(n.coverage) != null && num(n.denominator) > 0 && (!k || k.applied > 0);
    const gap = n.status === 'out_of_scope' ? { gap: null, why: 'Nhóm này không thuộc chiến lược của website nên không tính độ phủ.' }
      : actual ? { gap: num(n.keywords) === 0 ? 'no_keyword' : null, why: null } : coverageGap(n, k);
    return { ...gap, id: String(n.node_id), name: n.name || String(n.node_id), state: actual ? 'actual' : n.status === 'out_of_scope' ? 'out_of_scope' : 'unavailable', numerator: actual ? num(n.numerator) : null, denominator: actual ? num(n.denominator) : null, ratio: actual ? num(n.coverage) : null, keywords: num(n.keywords) };
  });
  const order = { actual: 0, unavailable: 1, out_of_scope: 2 };
  nodes.sort((a, b) => order[a.state] - order[b.state] || (a.ratio ?? 0) - (b.ratio ?? 0));
  return { available: true, nodes };
}

/**
 * Coverage and progress of one website, never mixed (Owner audit 2026-12-24): finishing Apply and Verify does not make
 * coverage 100%.
 *   actual       Catalog Topics covered inside the strategy; null until keywords are applied ("Chưa áp dụng")
 *   strategic    Skill Nodes chosen in the Master Strategy / Skill Nodes of the industry
 *   unavailable  strategic nodes without a number
 *   progress     applied / verified keywords over the inventory: work done, not coverage
 *   quality      how the number was built: keywords that reach a Catalog Topic, topics still without a keyword
 */
export function coverageSummary(status, metrics) {
  const k = kfFromStatus(status);
  const cov = coverageRows(metrics, k);
  const ok = cov.nodes.filter((r) => r.state === 'actual');
  const inScope = cov.nodes.filter((r) => r.state !== 'out_of_scope');
  const metric = (id, label, unit, n, d, pendingLabel = GAP_LABEL.missing_data) => ({ id, label, unit, numerator: n, denominator: d, ratio: n != null && d != null && d > 0 ? n / d : null, pendingLabel });
  const known = ok.length > 0 && k.applied > 0;
  const actual = metric('actual', 'Độ phủ thực tế', 'chủ đề', known ? ok.reduce((a, r) => a + r.numerator, 0) : null, known ? ok.reduce((a, r) => a + r.denominator, 0) : null, k.applied > 0 ? GAP_LABEL.missing_data : k.surveyed ? 'Chưa áp dụng từ khóa' : 'Chưa khảo sát');
  const dq = (metrics && metrics.data_quality) || {};
  actual.note = actual.ratio == null ? null
    : !k.verified ? 'Số tạm tính từ từ khóa đã áp dụng; chưa xác minh.'
      : actual.numerator === actual.denominator ? 'Mỗi chủ đề đã có ít nhất 1 từ khóa. Đây là độ phủ từ khóa, không phải số bài đã viết.' : null;
  return {
    available: cov.available,
    nodes: cov.nodes,
    actual,
    strategic: { chosen: cov.available ? inScope.length : null, total: cov.nodes.length || null },
    unavailable: cov.available ? inScope.length - ok.length : null,
    // Nodes per reason; out of scope is a choice, not a gap.
    gaps: Object.keys(GAP_LABEL).map((id) => ({ id, label: GAP_LABEL[id], count: inScope.filter((r) => r.gap === id).length })).filter((g) => g.count > 0),
    outside: cov.nodes.length - inScope.length,
    progress: [
      metric('applied', 'Từ khóa đã áp dụng', 'từ khóa', k.total ? k.applied : null, k.total || null, 'Chưa khảo sát'),
      metric('verified', 'Từ khóa đã xác minh', 'từ khóa', k.verified && k.total ? k.applied : null, k.verified ? k.total || null : null, k.total ? 'Chưa xác minh' : 'Chưa khảo sát'),
    ],
    quality: { considered: num(dq.keywords_considered), reaching: num(dq.keywords_reaching_catalog_topic), unspecified: num(dq.keywords_catalog_topic_unspecified), topicsWithoutKeyword: num(dq.active_catalog_topics_without_keyword) },
  };
}

/** From here on new keywords mostly repeat topics that are covered: the strategy needs new topics. */
export const EXPAND_FROM = 0.9;

/** Hint to widen the strategy with the existing expansion flow. Coverage itself is not touched. */
export function expansionHint(sum, status) {
  const a = sum && sum.actual;
  if (!a || a.ratio == null || a.ratio < EXPAND_FROM) return null;
  const waiting = (((status && status.strategy_init) || {}).proposed_additions || {}).new || [];
  const gate = expansionGate(status);
  const full = a.numerator === a.denominator;
  return {
    full,
    title: full ? `Skill Map đã phủ 100% (${a.numerator}/${a.denominator} chủ đề)` : `Skill Map gần phủ hết: ${Math.min(99, pct(a.ratio))}% (${a.numerator}/${a.denominator} chủ đề)`,
    text: [
      waiting.length ? `Đang có ${waiting.length} đề xuất mở rộng chờ bạn quyết định.` : 'Từ khóa mới sẽ chủ yếu lặp lại chủ đề đã có. Nên thêm chủ đề mới vào chiến lược.',
      sum.outside ? `${sum.outside} nhóm kỹ năng còn ngoài chiến lược.` : '',
      gate.allowed ? '' : `Cần trước khi mở rộng: ${gate.missing.join('; ').toLowerCase()}.`,
    ].filter(Boolean).join(' '),
    label: waiting.length ? 'Xem đề xuất mở rộng' : 'Đề xuất mở rộng Skill Map',
  };
}

/**
 * What the Actual Skill Map draws first (Owner 2026-12-24): groups not fully covered, and groups with new expansion
 * topics. Fully covered groups are only hidden; `sum`, its numerator and its denominator are never touched.
 * @returns {{ nodes: object[], covered: number, topics: {name: string, kind: string, state: 'pending'|'added', groups: string[]}[] }}
 */
export function actualFocus(sum, status, body, showCovered = false) {
  const nodes = (sum && sum.nodes) || [];
  const name = new Map(nodes.map((r) => [r.id, r.name]));
  const pending = ((((status && status.strategy_init) || {}).proposed_additions || {}).new || []).map((d) => ({ d, state: 'pending' }));
  const added = ((body && body.directions) || []).filter((d) => d && d.status !== 'paused' && /^(Đào sâu Topic|Mở rộng nhóm kiến thức)/.test(d.focus || '')).map((d) => ({ d, state: 'added' }));
  const news = [...pending, ...added];
  const touched = new Set(news.flatMap(({ d }) => d.skill_node_ids || []));
  const full = (r) => r.state === 'actual' && r.numerator >= r.denominator;
  return {
    nodes: showCovered ? nodes : nodes.filter((r) => touched.has(r.id) || (r.state !== 'out_of_scope' && !full(r))),
    covered: nodes.filter((r) => full(r) && !touched.has(r.id)).length,
    topics: news.map(({ d, state }) => ({ name: d.name, kind: d.focus || '', state, groups: (d.skill_node_ids || []).map((id) => name.get(id)).filter(Boolean) })),
  };
}

export const pct = (ratio) => (ratio == null ? null : Math.round((ratio > 1 ? ratio : ratio * 100)));

// ───────────────────────────── Master Strategy ─────────────────────────────

/** Phase B (expansion) gate: one rule shared with Electron main (src/shared/strategy-expansion.js). */
export { expansionGate };

/**
 * Where the topic work of a website stands, for creating the first topics and for adding more: four steps, the current
 * one, and never "done" for something that did not happen.
 * @param run checkpoint of the Agent's proposal run (foundation.runner / foundation.progress), any kind
 */
export function topicFlow({ mode, ready, proposals, applied, run }) {
  const mine = run && run.kind === 'foundation.orientations' ? run : null;
  const running = !!(mine && (mine.live || mine.status === 'running'));
  const failed = !running && !proposals && !!(mine && mine.status === 'interrupted' && mine.phase !== 'cancelled' && mine.error);
  const at = applied ? 4 : running ? 1 : proposals ? 2 : ready ? 1 : 0;
  const labels = ['Điều kiện', 'Agent đề xuất', 'Bạn xem và quyết định', mode === 'expand' ? 'Thêm vào chiến lược' : 'Chiến lược đang dùng'];
  return {
    running, failed,
    error: failed ? mine.error : null,
    startedAt: running ? mine.startedAt || null : null,
    phase: running ? TOPIC_PHASE[mine.phase] || 'Đang chuẩn bị' : null,
    steps: labels.map((label, i) => ({ id: i, label, state: i < at ? 'done' : i === at ? (failed && i === 1 ? 'failed' : 'on') : 'todo' })),
  };
}
const TOPIC_PHASE = { preparing: 'Kiểm tra điều kiện', loading_context: 'Đọc dữ liệu website và ngành', connecting_provider: 'Kết nối Agent', agent_running: 'Agent đang phân tích', validating: 'Kiểm tra kết quả', persisting: 'Lưu đề xuất', review: 'Hoàn tất' };

/** Phase A (initial strategy) conditions from foundation.status().strategy_init. */
/** All websites of the cluster have a confirmed direction without a pending draft (same rows as the Overview); null = unknown. */
export function clusterDirectionsConfirmed(cluster) {
  const rows = cluster && Array.isArray(cluster.sites) ? cluster.sites : null;
  if (!rows || !rows.length || loadOf(rows, 'website-strategy')) return null;
  return rows.every((r) => r.assets && r.assets['website-strategy'] && r.assets['website-strategy'].effective && !r.assets['website-strategy'].pending);
}

export function initialConditions(status, cluster = null) {
  const s = status || {};
  const si = s.strategy_init || {};
  const research = cluster && cluster.research;
  const conds = [
    { id: 'research', label: 'Nghiên cứu thị trường đã duyệt', ok: research ? !!research.current_snapshot : null },
    { id: 'direction', label: 'Định hướng cả cụm đã xác nhận', ok: si.cluster_direction_ready === true ? true : si.cluster_direction_ready === false ? false : clusterDirectionsConfirmed(cluster) },
    { id: 'industry', label: 'Kiến thức ngành đã sẵn sàng', ok: s.industry_init ? !!(s.industry_init.step0_ready || s.industry_init.can_start_strategy) : null },
  ];
  return { conds, canStart: si.can_start_orientations === true, blockedReason: si.blocked_reason || null };
}

/** Topic changes between the version in effect and a draft, by topic id (then name). */
export function compareTopics(active, draft) {
  const a = (active && active.body && active.body.directions) || [];
  const d = (draft && draft.body && draft.body.directions) || [];
  const keyOf = (x) => x.id || String(x.name || '').toLowerCase();
  const am = new Map(a.map((x) => [keyOf(x), x]));
  const dm = new Map(d.map((x) => [keyOf(x), x]));
  const rows = [];
  for (const [k, x] of am) {
    const y = dm.get(k);
    if (!y) rows.push({ key: k, name: x.name, from: x.goal || x.objective || '', to: null, change: 'removed' });
    else {
      const changed = ['name', 'goal', 'objective', 'audience', 'content_scope', 'status'].some((f) => String(x[f] ?? '') !== String(y[f] ?? ''));
      rows.push({ key: k, name: y.name || x.name, from: x.goal || x.objective || '', to: y.goal || y.objective || '', change: changed ? 'changed' : 'same' });
    }
  }
  for (const [k, y] of dm) if (!am.has(k)) rows.push({ key: k, name: y.name, from: null, to: y.goal || y.objective || '', change: 'added' });
  return rows;
}

// ───────────────────────────── Industry Context ─────────────────────────────

/** Content counts (summary.branches.*.stats); a missing stat is left out, never 0. */
export function industryCounts(summary) {
  const b = (summary && summary.branches) || {};
  const st = (k) => (b[k] && b[k].stats) || {};
  return [
    { id: 'audiences', label: 'Nhóm khách hàng', value: num(st('core').audiences) },
    { id: 'product_families', label: 'Dòng sản phẩm', value: num(st('core').product_families) },
    { id: 'discovery', label: 'Chủ đề khám phá', value: num(st('discovery').items) },
    { id: 'breakout', label: 'Hướng mở rộng', value: num(st('breakout').items) },
    { id: 'taxonomy', label: 'Nhóm phân loại', value: num(st('match').taxonomy) },
  ].filter((x) => x.value != null);
}

/** Active and draft revisions of a branch from industry.workspace(). */
export function branchRevisions(workspace, type) {
  const br = workspace && workspace.branches && workspace.branches[type];
  const revs = (br && br.revisions) || [];
  const isActive = (r) => r.is_active === true || (r.is_active == null && r.status === 'active');
  const active = revs.find(isActive) || null;
  const draft = revs.filter((r) => !isActive(r) && (!active || String(r.updated_at || '') >= String(active.updated_at || ''))).sort((x, y) => String(y.updated_at || '').localeCompare(String(x.updated_at || '')))[0] || null;
  return { active, draft, all: revs };
}

export function productFamilies(ctx) {
  return ((ctx && ctx.offerings && ctx.offerings.product_families) || []).map((p, i) => ({ id: p.id || `pf_${i}`, name: p.name || p.label || `Dòng ${i + 1}`, importance: p.importance || null, audiences: Array.isArray(p.audiences) ? p.audiences : [], raw: p }));
}

const labelOf = (x) => (x == null ? '' : typeof x === 'string' ? x : x.name || x.label || x.title || x.canonical || x.id || JSON.stringify(x));

/**
 * Differences between two Industry Context revisions, item by item for the lists the Owner knows
 * (customer groups, product lines); anything else is summarised per field. Unchanged items are counted, not listed.
 */
export function industryDiff(activeCtx, draftCtx) {
  if (!draftCtx) return { changes: [], same: 0 };
  const lists = [
    { path: ['audiences'], label: 'Nhóm khách hàng' },
    { path: ['offerings', 'product_families'], label: 'Dòng sản phẩm' },
  ];
  const get = (o, p) => p.reduce((a, k) => (a && a[k] != null ? a[k] : null), o);
  const changes = [];
  let same = 0;
  for (const l of lists) {
    const a = (get(activeCtx, l.path) || []).map(labelOf);
    const d = (get(draftCtx, l.path) || []).map(labelOf);
    const as = new Set(a.map((x) => x.toLowerCase()));
    const ds = new Set(d.map((x) => x.toLowerCase()));
    for (const x of d) if (!as.has(x.toLowerCase())) changes.push({ kind: 'added', area: l.label, text: x });
    for (const x of a) if (!ds.has(x.toLowerCase())) changes.push({ kind: 'removed', area: l.label, text: x });
    same += d.filter((x) => as.has(x.toLowerCase())).length;
  }
  const keys = new Set([...Object.keys(activeCtx || {}), ...Object.keys(draftCtx || {})]);
  for (const k of keys) {
    if (k === 'audiences' || k === 'offerings') continue;
    if (JSON.stringify((activeCtx || {})[k] ?? null) !== JSON.stringify((draftCtx || {})[k] ?? null)) changes.push({ kind: 'changed', area: k, text: 'Nội dung thay đổi' });
  }
  return { changes, same };
}

// ───────────────────────────── Website Direction ─────────────────────────────

/** Change kind of one website in the cluster confirmation preview. */
/**
 * Website Direction cluster confirmation (Owner rule, FlaUI P1 2026-12-21): a new Direction is confirmed only on a
 * research report the Owner approved, in advisory mode too (backend: MarketResearchReadiness::directionGate). Red
 * findings of an approved report do not block. Gate `off` = research not used. Unknown research state blocks too:
 * the button must reflect what the backend will accept.
 * @param cluster workspace cluster (research = compact research cluster, null when absent)
 * @param opts {gateMode, researchAvailable, total, valid}
 */
export function directionConfirmGate(cluster, { gateMode = 'advisory', researchAvailable = true, total = 0, valid = 0 } = {}) {
  const r = cluster && cluster.research;
  let research;
  if (gateMode === 'off') research = true;
  else if (!researchAvailable) research = null;
  else research = !!(r && r.current_snapshot);
  const unmet = [];
  if (research === false) unmet.push(r && r.open_session && r.open_session.status === 'review' ? 'Báo cáo nghiên cứu thị trường đang chờ bạn duyệt' : 'Nghiên cứu thị trường chưa có báo cáo được duyệt');
  if (research === null) unmet.push('Chưa đọc được trạng thái nghiên cứu thị trường');
  if (valid < total) unmet.push(`${total - valid} website chưa đủ thông tin`);
  return { canConfirm: research === true && total > 0 && valid === total, research, unmet };
}

/**
 * Same rule for the legacy cluster editor, from industry.directionContext(): `market_research` is the compact
 * cluster research (available ⇔ an approved snapshot), `market_research_gate` the backend mode (older backends omit
 * it: advisory). Returns null when the research state is unknown (the backend still enforces).
 */
export function directionResearchBlock(context) {
  if (!context || !context.market_research) return null;
  if ((context.market_research_gate || 'advisory') === 'off') return null;
  const m = context.market_research;
  if (m.available === true) return null;
  return ['not_approved', 'not_started'].includes(m.reason) ? 'Nghiên cứu thị trường chưa có báo cáo được duyệt.' : null;
}

export function directionChange(row) {
  if (!row.confirmed_direction) return 'Xác nhận lần đầu';
  if (String(row.direction || '').trim() !== String(row.confirmed_direction || '').trim()) return 'Thay định hướng (phiên bản mới)';
  if (row.confirmed) return 'Giữ nguyên';
  return 'Xác nhận lại tỷ trọng';
}

// ───────────────────────────── Quick Audit run (agent) ─────────────────────────────

export const QA_PHASES = [
  { id: 'preparing', label: 'Đang chuẩn bị' },
  { id: 'researching', label: 'Agent đang nghiên cứu' },
  { id: 'collecting', label: 'Đang thu thập bằng chứng' },
];
const QA_STATUS = {
  completed: { label: 'Hoàn thành', tone: 'ok' },
  partial: { label: 'Hoàn thành một phần', tone: 'warn' },
  failed: { label: 'Thất bại', tone: 'err' },
  cancelled: { label: 'Đã hủy', tone: 'warn' },
};
const QA_CAUSE = {
  security_violation: 'Lớp bảo mật của Agent Provider đã dừng lượt chạy khi agent gọi công cụ; kết quả của agent bị loại bỏ.',
  invalid_output: 'Agent trả kết quả sai định dạng, kể cả sau một lượt sửa.',
  budget_exceeded: 'Agent không trả lời trong giới hạn thời gian hoặc số bước của lượt chạy.',
  timeout: 'Agent không trả lời trong thời gian cho phép.',
  quota_exceeded: 'SEO-OPS đã chạm giới hạn lượt tìm kiếm.',
  quota_exhausted: 'Đã hết lượt tìm kiếm.',
  provider_disconnected: 'Agent Provider bị ngắt kết nối.',
  offline: 'Agent Provider không khởi động được.',
  provider_required: 'Chưa chọn Agent Provider.',
  interrupted: 'Lượt chạy bị gián đoạn trước khi xong (Desktop đã đóng hoặc khởi động lại).',
  cancelled: 'Bạn đã dừng lượt chạy.',
};

/**
 * What the Quick Audit screen shows for the agent run: the run in progress (phase) or the last run's outcome, from
 * toolReadiness().quick_audit.agent (main-process state, so it survives leaving and reopening the screen).
 */
export function quickAuditView(ag) {
  if (!ag) return null;
  if (ag.running) {
    const phase = QA_PHASES.find((p) => p.id === ag.running.phase) || QA_PHASES[0];
    const b = ag.running.budget || {};
    return { state: 'running', phase: phase.id, label: phase.label, tone: '', provider: ag.running.provider || null, startedAt: ag.running.started_at || null, used: num(b.used) || 0, max: num(b.max_requests), reused: num(b.reused) || 0, calls: num(ag.running.calls) || 0 };
  }
  const r = ag.last;
  if (!r) return null;
  // A record still marked running with no run in this Desktop: the app closed mid-run. Never shown as running.
  const status = r.status === 'running' ? 'failed' : (QA_STATUS[r.status] ? r.status : 'failed');
  const err = r.status === 'running' ? { kind: 'interrupted', message: '' } : r.error || null;
  const b = r.budget || {};
  const calls = Array.isArray(r.calls) ? r.calls : [];
  const res = r.result || null;
  const improved = res ? res.findings.filter((f) => (f.observations || []).length > 0).map((f) => ({ finding: f.finding, observations: f.observations, gaps: f.remaining_gaps || [] })) : [];
  const covered = new Set(improved.map((f) => f.finding));
  const stillMissing = Array.isArray(r.still_missing) ? r.still_missing : (r.findings || []).filter((f) => !covered.has(f) && !(r.unlocked || []).includes(f));
  return {
    state: status, ...QA_STATUS[status], id: r.id, provider: r.provider || null, startedAt: r.started_at || null, endedAt: r.ended_at || null,
    queries: calls.filter((c) => c.result === 'searched' || c.result === 'reused').length,
    newEvidence: calls.filter((c) => c.result === 'searched').length,
    reused: num(b.reused) || 0, used: num(b.used) || 0, max: num(b.max_requests), refused: num(b.refused) || 0, failedCalls: num(b.failed) || 0,
    evidenceKept: (r.refs || []).length, summary: res && res.notes ? res.notes : null, improved, stillMissing,
    error: err ? { kind: err.kind || 'error', message: err.message || '', cause: QA_CAUSE[err.kind] || 'Lỗi không xác định.' } : null,
    issues: r.issues || [], calls, quotaStop: r.quota_stop || null,
    canRetry: status !== 'completed',
  };
}

// ───────────────────── Quick Audit → re-audit lifecycle ─────────────────────

const { evidenceReview, reviewFindingsOf } = sharedEvidence;

/**
 * Where each finding with stored evidence stands, from the session on screen and the local audit state: the same
 * shared rule Electron main enforces (no Quick Audit while new evidence awaits a re-audit).
 */
export function researchReview(session, auditState, now = Date.now()) {
  if (!session || !session.result || !auditState) return null;
  return evidenceReview({ findings: reviewFindingsOf(session), state: sharedDecisions.withDecisions(session, auditState), now });
}

/**
 * Who handles each finding of the report on screen (shared/claim-quality.js, the same rule the main process
 * enforces). null until the local audit state is read: a count is never guessed.
 */
export function reportQuality(session, auditState, review = null) {
  if (!session || !session.result || !auditState) return null;
  const rv = review || researchReview(session, auditState);
  const q = sharedQuality.qualityReview({ result: session.result, state: sharedDecisions.withDecisions(session, auditState), proposals: rv ? rv.rows.filter((r) => r.state === 'proposed').map((r) => r.finding) : [] });
  const map = missingByCapability(session) || new Map();
  return { ...q, summary: sharedQuality.summaryNeeds(session.result, q.rows), missingBy: [...map].map(([key, set]) => ({ key, label: CAPABILITY_LABEL[key] || key, count: set.size })).filter((r) => r.count > 0).sort((a, b) => b.count - a.count) };
}

/** Decisions made on this computer that SEO-OPS does not have yet (0 on an older server). */
export const decisionsToUpload = (session, auditState) => sharedDecisions.uploadable(session, auditState).length;

/** Figures of each finding that its cited sources do not carry: finding => numbers (server check, a warning only). */
export const numberWarnings = (session) => new Map(((session && session.number_warnings) || []).map((w) => [w.finding, w.numbers || []]));

/** The draft as shown: a summary that still has to be rewritten (also after a withdrawal only Desktop knows) is hidden. */
export function withCurrentSummaries(session, auditState) {
  const q = session && session.session && session.session.status === 'review' ? reportQuality(session, auditState) : null;
  if (!q || !q.summary || !q.summary.needed) return session;
  const out = new Set(q.summary.sections);
  const r = session.result;
  return { ...session, result: { ...r, summary: null, summary_state: { ...r.summary_state, overall: 'stale', stale: [...out] },
    sections: Object.fromEntries(Object.entries(r.sections).map(([k, v]) => [k, out.has(k) ? { ...v, summary: null } : v])) } };
}

export const QUALITY_BUCKET = Object.freeze({
  auto: { label: 'Agent đã đọc và xử lý', tone: 'ok' },
  decided: { label: 'Bạn đã quyết định', tone: 'ok' },
  agent_todo: { label: 'Có kết luận, chờ Agent đọc lại', tone: 'info' },
  exception: { label: 'Ngoại lệ cần bạn quyết định', tone: 'warn' },
  missing: { label: 'Thiếu bằng chứng', tone: 'err' },
});
/**
 * Every finding the Agent has not read yet, split like the overview below it: findings with a conclusion and evidence
 * gaps (read too, but never counted as "to be corrected"). The parts always add up to `total`.
 */
export function unreadSplit(quality) {
  const rows = ((quality && quality.rows) || []).filter((r) => r.queued);
  const missing = rows.filter((r) => r.bucket === 'missing').length;
  const concluded = rows.length - missing;
  return { total: rows.length, concluded, missing, text: missing && concluded ? `${concluded} có kết luận và ${missing} thiếu bằng chứng` : missing ? 'đều là mục thiếu bằng chứng' : '' };
}

const RUNNING_TEXT = { objection: 'Agent đang audit lại các phản biện', evidence: 'Agent đang đánh giá lại theo bằng chứng mới', quality: 'Agent đang tự rà soát' };
const hasProvider = (id) => Object.prototype.hasOwnProperty.call(sharedProviders.RESEARCH_PROVIDERS, id);

/**
 * Why the Agent cannot start reading the report now, in words the Owner can act on; null = it can start.
 * Only explains: the main process and the Core security profile decide again when the run starts.
 */
export function agentRunBlock({ provider = null, providers = [], state = null } = {}) {
  if (state && state.running) return { code: 'agent_running', text: `${RUNNING_TEXT[state.running.kind] || 'Một lượt Agent đang chạy'} cho báo cáo này. Chờ xong hoặc dừng lượt đó.` };
  if (state && state.serp_running) return { code: 'quick_audit_running', text: 'Quick Audit đang chạy cho báo cáo này. Chờ xong hoặc dừng trong Nguồn & công cụ.' };
  const name = (p) => sharedProviders.RESEARCH_PROVIDERS[p.id].label;
  const able = providers.filter((p) => hasProvider(p.id) && !sharedProviders.RESEARCH_PROVIDERS[p.id].mock);
  const ready = able.filter((p) => p.usable && !p.quotaBlocked);
  const off = able.filter((p) => !p.usable && p.optIn);
  const how = ready.length ? `Chọn ${ready.map(name).join(' hoặc ')} ở thanh trên cùng.` : off.length ? `Bật ${off.map(name).join(' hoặc ')} trong Settings trước.` : 'Kiểm tra Agent Provider trong Settings.';
  const problem = providerProblem({ provider, providers });
  if (!provider && problem.code === 'default_not_usable') return problem;
  if (!provider) return { code: 'provider_required', text: `Chưa chọn Agent Provider. ${how}${ready.length && off.length ? ` ${off.map(name).join(', ')} chưa bật trong Settings.` : ''} Đặt mặc định trong Settings để app tự chọn khi mở.` };
  const p = providers.find((x) => x.id === provider);
  if (!hasProvider(provider)) return { code: 'provider_unsupported', text: `${(p && p.label) || provider} không rà soát được báo cáo. ${how}` };
  return problem;
}
export const qualityReasons = (codes) => (codes || []).map((c) => sharedQuality.EXCEPTION_LABEL[c] || c);
export const qualityFlags = (codes) => sharedQuality.labelsOf(codes);

/** Three separate facts: tool verified (Sources), new evidence to evaluate (pending), conclusion updated (updated). */
export const REVIEW_STATE = Object.freeze({
  untouched: { label: 'Chưa xử lý', tone: '' },
  awaiting_evidence: { label: 'Chờ bằng chứng', tone: '' },
  pending: { label: 'Bằng chứng mới · chờ đánh giá', tone: 'warn' },
  stale: { label: 'Phát hiện đã đổi · cần đánh giá lại', tone: 'warn' },
  failed: { label: 'Đánh giá lại thất bại', tone: 'err' },
  proposed: { label: 'Chờ quyết định', tone: 'info' },
  unchanged: { label: 'Đã đánh giá · không thay đổi', tone: '' },
  skipped: { label: 'Đã bỏ qua trong chu kỳ này', tone: '' },
  updated: { label: 'Đã cập nhật kết luận', tone: 'ok' },
});

export const VERDICT_LABEL = Object.freeze({ revised: 'Sửa kết luận', upheld: 'Giữ nguyên kết luận', withdrawn: 'Rút phát hiện', needs_evidence: 'Cần thêm bằng chứng' });

/** finding uid → lifecycle row. */
export function reviewByFinding(review) {
  return new Map(((review && review.rows) || []).map((r) => [r.finding, r]));
}

/**
 * What the Quick Audit button may offer now (anti-loop), with the reason shown to the Owner.
 * mode: run | retry | reaudit_first | gaps | expired | expand
 */
export function nextSearchView(review) {
  const n = review && review.next_search;
  if (!n) return { mode: 'run', allowed: true, label: 'Chạy Quick Audit', reason: null };
  switch (n.reason) {
    case 'retry': return { mode: 'retry', allowed: true, label: 'Thử lại Quick Audit', reason: 'Lần chạy trước chưa hoàn tất. Bằng chứng còn hạn được dùng lại, không gọi trùng.' };
    case 'evidence_pending': return { mode: 'reaudit_first', allowed: false, label: 'Chạy Quick Audit', reason: `${n.findings.length} phát hiện có bằng chứng mới chưa được đánh giá lại. Đánh giá lại trước; bước này không tốn lượt tìm kiếm.` };
    case 'gaps': return { mode: 'gaps', allowed: true, label: 'Tìm bằng chứng cho phần còn thiếu', reason: `Đánh giá lại xác định ${n.findings.length} phát hiện còn thiếu dữ liệu cụ thể.`, gaps: n.gaps || [] };
    case 'expired': return { mode: 'expired', allowed: true, label: 'Làm mới bằng chứng hết hạn', reason: `${(n.refs || []).length} bằng chứng đã hết hạn.` };
    case 'no_evidence': return { mode: 'run', allowed: true, label: 'Chạy Quick Audit', reason: null };
    default: return { mode: 'expand', allowed: false, expand: true, label: 'Mở rộng mẫu nghiên cứu', reason: 'Bằng chứng hiện có đã được đánh giá, không còn phần thiếu cụ thể. Chỉ tìm thêm khi bạn muốn mở rộng mẫu.' };
  }
}
