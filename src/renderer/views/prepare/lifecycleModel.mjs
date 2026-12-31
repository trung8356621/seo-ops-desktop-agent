/**
 * Prepare decision lifecycle read model (pure; no React, no IPC).
 *
 * Prepare is not a linear PASS/PENDING checklist. Steps are grouped by what they are:
 *   - foundation          : Industry Context (set up once, changes rarely)
 *   - research_direction  : Market Research (recurring) and Website Direction (durable positioning + period priorities)
 *   - strategic_assets    : Master Strategy topic registry and Keyword Foundation (accumulate; never regenerated)
 * Each step carries four separate axes instead of one flag:
 *   approval  — not_started · draft · awaiting_review · in_progress · approved
 *   effect    — in_effect · none
 *   freshness — fresh · aging · expired · stale · null (not time-bound)
 *   review    — none · review_suggested · proposal_pending · kept · current · awaiting_review
 * New research never turns an approved, in-effect decision into "not ready": it only adds a review suggestion.
 */

import sharedDraft from '../../../shared/research-draft.js';

const { openState } = sharedDraft;

export const GROUPS = [
  { id: 'foundation', label: 'Nền tảng', hint: 'Thiết lập một lần, ít thay đổi.' },
  { id: 'research_direction', label: 'Nghiên cứu định kỳ & định hướng', hint: 'Nghiên cứu mới đề xuất thay đổi; định hướng chỉ đổi khi Owner xác nhận.' },
  { id: 'strategic_assets', label: 'Tài sản chiến lược tích lũy', hint: 'Chủ đề và Keyword Foundation được giữ và bổ sung, không tạo lại.' },
];

export const AXIS_LABEL = {
  approval: { not_started: 'Chưa bắt đầu', draft: 'Bản nháp', awaiting_review: 'Chờ duyệt', in_progress: 'Đang chạy', approved: 'Đã duyệt', unknown: 'Không rõ' },
  effect: { in_effect: 'Đang hiệu lực', none: 'Chưa có hiệu lực' },
  freshness: { fresh: 'Dữ liệu mới', aging: 'Sắp hết hạn', expired: 'Đã hết hạn', stale: 'Bối cảnh đã đổi' },
  review: { needs_update: 'Cần cập nhật', review_suggested: 'Nên xem lại', proposal_pending: 'Có đề xuất mới', awaiting_review: 'Chờ Owner duyệt', kept: 'Đã giữ', current: 'Đúng bản hiện hành', none: null },
};

const tone = { needs_update: 'warn', approved: 'ok', in_effect: 'ok', fresh: 'ok', current: 'ok', kept: 'ok', aging: 'warn', expired: 'warn', stale: 'warn', review_suggested: 'warn', proposal_pending: 'info', awaiting_review: 'info', draft: 'info', in_progress: 'info' };
export const axisTone = (value) => tone[value] || '';

function researchFreshness(research) {
  const cluster = research && research.cluster;
  const snap = cluster && cluster.current_snapshot;
  if (!snap) return null;
  const kinds = new Set(((research && research.notices) || []).filter((n) => !n.status || n.status === 'open').map((n) => n.kind));
  if (kinds.has('industry_context_changed')) return 'stale';
  if (kinds.has('snapshot_expired')) return 'expired';
  if (kinds.has('snapshot_expiring')) return 'aging';
  if (snap.expires_at) {
    const left = Date.parse(snap.expires_at) - Date.now();
    if (Number.isFinite(left)) return left < 0 ? 'expired' : (left < 30 * 86400000 ? 'aging' : 'fresh');
  }
  return 'fresh';
}

/**
 * @param {{ life: object, status: object|null, site: object|null, research: object|null, directionReady: boolean|null }} input
 *   status = foundation.status(site), site = industry.summary().sites[i] for the selected website,
 *   research = marketResearch.overview(site)
 */
export function prepareSteps({ life = {}, status = null, site = null, research = null, directionReady = null } = {}) {
  const si = (status && status.strategy_init) || {};
  const strategy = (status && status.strategy) || {};
  const topics = strategy.topics_summary || null;
  const proposal = si.proposed_additions || null;
  const cluster = research && research.cluster;
  const snap = cluster && cluster.current_snapshot;
  const open = cluster && cluster.open_session;
  const dirLc = (site && site.direction_lifecycle) || null;
  const dirConfirmed = !!(site && site.direction_confirmed_at);
  const strategyConfirmed = si.state === 'confirmed' && Number(si.confirmed_version) > 0;
  const steps = [
    {
      id: 'industry', group: 'foundation', number: '1', label: 'Industry Context', open: true,
      approval: life.industryReady ? 'approved' : 'not_started', effect: life.industryReady ? 'in_effect' : 'none', freshness: null, review: 'none',
    },
    {
      id: 'market-research', group: 'research_direction', number: '1.5', label: 'Market Research', open: true,
      approval: snap ? 'approved' : (open ? (openState(open) === 'waiting' ? 'awaiting_review' : 'in_progress') : 'not_started'),
      effect: snap ? 'in_effect' : 'none', freshness: researchFreshness(research),
      review: openState(open) === 'waiting' ? 'awaiting_review' : 'none',
      detail: snap ? `v${snap.version ?? '?'}${snap.research_date ? ` · ${snap.research_date}` : ''}` : null,
      advisory: !research || research.gate_mode !== 'enforce',
    },
    {
      id: 'website-strategy', group: 'research_direction', number: '2', label: 'Định hướng website', open: true,
      approval: directionReady ? 'approved' : (dirConfirmed ? 'approved' : (site && site.direction_draft ? 'draft' : 'not_started')),
      effect: dirConfirmed ? 'in_effect' : 'none', freshness: null,
      review: (dirLc && dirLc.review && dirLc.review.state) || 'none',
      detail: dirLc && dirLc.active ? `phiên bản ${dirLc.active.version}` : null,
      depends_on_gaps: (dirLc && dirLc.active && dirLc.active.depends_on_gaps) || [],
    },
    {
      id: 'master-strategy', group: 'strategic_assets', number: '3', label: 'Master Strategy', open: life.phase === 'unknown' || !!(life.access && life.access['master-strategy']),
      approval: strategyConfirmed ? 'approved' : (si.state === 'awaiting_confirm' ? 'awaiting_review' : 'not_started'),
      effect: strategy.active_version != null ? 'in_effect' : 'none', freshness: null,
      // A strategy confirmed before the cluster-wide Website Direction contract stays inspectable, never PASS.
      legacy: !!(life.strategyReady && directionReady === false),
      review: life.strategyReady && directionReady === false ? 'needs_update' : (proposal && (proposal.new || []).length ? 'proposal_pending' : 'none'),
      detail: topics ? `${topics.total} chủ đề${topics.paused ? ` · ${topics.paused} tạm dừng` : ''}` : null,
    },
    {
      id: 'foundation', group: 'strategic_assets', number: '4', label: 'Keyword Foundation', open: life.phase === 'unknown' || !!life.foundationUnlocked,
      approval: life.growthReady ? 'approved' : (status && status.run_ref ? 'in_progress' : 'not_started'),
      effect: life.growthReady ? 'in_effect' : 'none', freshness: null, review: 'none',
    },
  ];
  // "ready" kept for callers that still need one flag (progress bar, next step): approved and in effect.
  return steps.map((s) => ({ ...s, ready: s.approval === 'approved' && s.effect === 'in_effect' && !s.legacy }));
}

export function groupSteps(steps) {
  return GROUPS.map((g) => ({ ...g, steps: steps.filter((s) => s.group === g.id) }));
}

/** Steps with something for the Owner to look at, without blocking anything (review suggestions, warnings). */
export function reviewItems(steps) {
  return steps.filter((s) => ['needs_update', 'review_suggested', 'proposal_pending', 'awaiting_review'].includes(s.review) || ['expired', 'stale', 'aging'].includes(s.freshness));
}
