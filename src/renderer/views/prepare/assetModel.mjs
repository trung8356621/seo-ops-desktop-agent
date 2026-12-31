/**
 * Prepare asset model (pure; no React, no IPC).
 *
 * One definition of "what is in effect" for the five Prepare modules, used by the Overview, the module navigation and
 * every module detail, so the three can never disagree (the 2026-12-20 audit found Overview 0/6 effective Strategy
 * while congtybalo.com showed an effective v1: Overview had required a confirmed Website Direction as well).
 *
 * Each module answers separately:
 *   effective — the approved version in effect (kept when prerequisites or research change), or null;
 *   pending   — a draft, proposals or work waiting for the Owner, or null;
 *   review    — an advisory suggestion to look again (never invalidates anything), or null;
 *   freshness — data age where it matters (research), or null;
 *   blocked   — which new-generation action is unavailable and why (existing assets stay visible), or null.
 * A loading or failed read is reported as `load` ('loading' | 'failed'), never as a business state.
 */

import sharedDraft from '../../../shared/research-draft.js';
import sharedStrategy from '../../../shared/website-strategy.js';

const { openState } = sharedDraft;
const { normalizeCriteria } = sharedStrategy;

export const MODULES = {
  industry: { label: 'Industry Context', scope: 'cluster', hint: 'Kiến thức ngành và kinh doanh dùng chung cho cả cụm.' },
  'market-research': { label: 'Market Research', scope: 'cluster', hint: 'Nghiên cứu thị trường của cụm, làm mới định kỳ.' },
  'website-strategy': { label: 'Website Direction', scope: 'site', hint: 'Định vị lâu dài và ưu tiên từng giai đoạn của website.' },
  'master-strategy': { label: 'Master Strategy', scope: 'site', hint: 'Chủ đề chiến lược đã duyệt, tích lũy và giữ nguyên ID.' },
  foundation: { label: 'Keyword Foundation', scope: 'site', hint: 'Kho keyword và phân loại tích lũy của website.' },
};

export const ASSET_GROUPS = [
  { id: 'foundation', label: 'Nền tảng', hint: 'Kiến thức dùng chung, ít thay đổi.', modules: ['industry'] },
  { id: 'recurring', label: 'Quyết định định kỳ', hint: 'Nghiên cứu mới chỉ gợi ý xem lại, không làm mất hiệu lực quyết định đã có.', modules: ['market-research', 'website-strategy'] },
  { id: 'assets', label: 'Tài sản chiến lược tích lũy', hint: 'Chủ đề và keyword đã duyệt được giữ và bổ sung, không tạo lại.', modules: ['master-strategy', 'foundation'] },
];

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString('vi-VN'));
const day = (v) => (v ? String(v).slice(0, 10) : null);

const BLOCKED = {
  website_direction_required: 'cần Website Direction đã xác nhận cho mọi website trong cụm',
  cluster_website_direction_required: 'cần Website Direction đã xác nhận cho mọi website trong cụm',
  industry_context_required: 'cần Industry Context đã hoàn tất cho cụm',
};

/** Why generating a new Master Strategy is unavailable, with the cluster count when known. */
export function strategyGenerateBlock(si, direction) {
  if (!si || si.can_start_orientations !== false) return null;
  const reason = BLOCKED[si.blocked_reason] || (si.blocked_reason ? `điều kiện chưa đủ (${si.blocked_reason})` : 'điều kiện chưa đủ');
  const pending = Array.isArray(si.cluster_direction_pending_sites) ? si.cluster_direction_pending_sites : (direction && direction.pending) || [];
  const total = direction && direction.total != null ? direction.total : null;
  const confirmed = direction && direction.confirmed != null ? direction.confirmed : null;
  const count = total != null && confirmed != null ? ` (${confirmed}/${total} đã xác nhận)` : '';
  return {
    action: 'Tạo Master Strategy mới',
    reason: `${reason}${String(si.blocked_reason || '').includes('direction') ? count : ''}`,
    missing: pending.map((p) => p.domain || `website ${p.site_id}`),
    go: String(si.blocked_reason || '').includes('direction') ? 'website-strategy' : (si.blocked_reason === 'industry_context_required' ? 'industry' : null),
  };
}

/**
 * Master Strategy of one website.
 * @param status foundation.status(site) (full or the workspace's compact form)
 */
export function strategyAsset(status, direction = null) {
  if (!status) return null;
  const s = status.strategy || {};
  const si = status.strategy_init || {};
  const activeV = num(s.active_version) ?? (si.state === 'confirmed' ? num(si.confirmed_version) : null);
  const draftV = num(s.draft_version);
  const topics = s.topics_summary || null;
  const addNew = si.proposed_additions && si.proposed_additions.new;
  const proposals = num(topics && topics.proposed_pending) || (Array.isArray(addNew) ? addNew.length : num(addNew)) || 0;
  const effective = activeV != null ? {
    version: activeV,
    legacy: !!s.active_legacy,
    label: `v${activeV} đang dùng${topics && num(topics.total) != null ? ` · ${topics.total} chủ đề${num(topics.paused) ? ` (${topics.paused} tạm dừng)` : ''}` : ''}`,
    since: day(si.confirmed_at),
  } : null;
  const pending = [];
  // draft_has_changes false: only technical notes differ, so the Manager has nothing to look at.
  if (draftV != null && draftV !== activeV && s.draft_has_changes !== false) pending.push(s.draft_legacy ? { kind: 'legacy_draft', label: `Bản nháp cũ v${draftV} (phương pháp trước, chỉ để tham khảo)` } : { kind: 'draft', label: `Bản nháp v${draftV} chờ xem xét` });
  if (proposals > 0) pending.push({ kind: 'proposal', label: `${proposals} chủ đề mới được đề xuất` });
  const block = strategyGenerateBlock(si, direction);
  return {
    module: 'master-strategy',
    effective,
    pending: pending.length ? pending : null,
    review: null,
    freshness: null,
    // Only creating a new strategy needs the cluster Direction; the effective one and its topics stay usable.
    blocked: block,
    next: pending.some((p) => p.kind === 'draft') ? 'Xem bản nháp' : proposals ? 'Xem đề xuất chủ đề' : effective ? 'Xem chiến lược' : (block ? null : 'Tạo Master Strategy'),
  };
}

/** Keyword Foundation of one website: the applied asset apart from the survey / review work. */
export function keywordAsset(status, life = null) {
  if (!status) return null;
  const cov = status.coverage || {};
  const by = cov.by_state || {};
  const total = num(cov.inventory_total);
  const evaluated = num(cov.evaluated);
  const applied = num(status.applied) ?? num(by.applied) ?? 0;
  // Open proposals only: `coverage.proposed` is cumulative (approved / applied included) and auto-approved rows are
  // state `approved`, so neither may be shown as waiting. When the backend reports reasons, `decisions_pending` is
  // the authority for "the Owner has something to decide".
  const reasons = Array.isArray(status.reasons) ? status.reasons : null;
  const proposed = reasons && !reasons.includes('decisions_pending') ? 0 : (num(by.proposed) ?? 0);
  const growth = !!(life ? life.growthReady : (status.gate === false || status.unlocked));
  const unlocked = life ? !!life.foundationUnlocked : !!(status.strategy_init && (status.strategy_init.state === 'confirmed' || status.strategy_init.can_start_keyword_audit));
  const effective = applied > 0 || growth ? {
    label: `${fmt(applied)} keyword đã áp dụng${growth ? ' · đã mở tăng trưởng' : ''}`,
    applied,
    growth,
  } : null;
  const pending = [];
  if (proposed > 0) pending.push({ kind: 'review', label: `${fmt(proposed)} keyword đề xuất chờ duyệt` });
  if (total != null && evaluated != null && evaluated < total) pending.push({ kind: 'survey', label: `Khảo sát ${fmt(evaluated)}/${fmt(total)} keyword` });
  else if (total != null && !effective && !proposed) pending.push({ kind: 'survey', label: `${fmt(total)} keyword đã khảo sát` });
  return {
    module: 'foundation',
    effective,
    pending: pending.length ? pending : null,
    review: null,
    freshness: null,
    inventory: { total, evaluated, proposed, applied },
    blocked: unlocked ? null : {
      action: 'Khảo sát, duyệt và áp dụng keyword mới',
      reason: 'cần Master Strategy đã xác nhận cho website này',
      missing: [],
      go: 'master-strategy',
    },
    next: proposed > 0 && unlocked ? 'Duyệt keyword đề xuất' : effective ? 'Xem kho keyword' : (unlocked ? 'Khảo sát keyword' : null),
  };
}

/** Website Direction of one website (industry.summary().sites[i] or the workspace's compact copy). */
export function directionAsset(site) {
  if (!site) return null;
  const lc = site.direction_lifecycle || null;
  const version = num(lc && (lc.version ?? (lc.active && lc.active.version)));
  const confirmed = !!(site.direction_confirmed_at || version);
  const reviewState = lc ? (typeof lc.review === 'string' ? lc.review : lc.review && lc.review.state) : null;
  const draftDiffers = !!(site.direction_draft && site.direction_draft !== site.direction);
  const drafted = normalizeCriteria(site.criteria_draft);
  // Weights decide how a plan is split, so new weights are a change of the direction even when its text stays.
  const criteriaDraft = site.criteria_status === 'draft' || (confirmed && !!drafted && JSON.stringify(drafted) !== JSON.stringify(normalizeCriteria(site.criteria)));
  const effective = confirmed ? { version, label: `Đã xác nhận${version ? ` · v${version}` : ''}${site.direction_confirmed_at ? ` · ${day(site.direction_confirmed_at)}` : ''}`, text: site.direction || null } : null;
  const pending = [];
  if (draftDiffers || (!confirmed && site.direction_draft)) pending.push({ kind: 'draft', label: confirmed ? 'Có đề xuất thay đổi chưa xác nhận' : 'Bản nháp chưa xác nhận' });
  else if (criteriaDraft) pending.push({ kind: 'draft', label: confirmed && site.criteria_status !== 'draft' ? 'Có đề xuất đổi tiêu chí, tỷ trọng chưa xác nhận' : 'Tỷ trọng 5 tiêu chí chưa xác nhận' });
  return {
    module: 'website-strategy',
    effective,
    pending: pending.length ? pending : null,
    review: reviewState === 'review_suggested' ? { label: 'Có Market Research mới hơn: có thể xem lại (không bắt buộc)' } : null,
    freshness: null,
    blocked: null,
    next: pending.length ? (confirmed ? 'Xem đề xuất thay đổi' : 'Xem và xác nhận') : effective ? 'Xem định hướng' : 'Tạo đề xuất định hướng',
  };
}

function researchFreshness(snap, notices) {
  if (!snap) return null;
  const kinds = new Set((notices || []).filter((n) => !n.status || n.status === 'open').map((n) => n.kind));
  if (kinds.has('industry_context_changed')) return { tone: 'warn', label: 'Industry Context đã đổi sau nghiên cứu' };
  if (kinds.has('snapshot_expired')) return { tone: 'warn', label: 'Đã quá hạn làm mới (vẫn dùng được)' };
  if (kinds.has('snapshot_expiring')) return { tone: 'warn', label: 'Sắp đến hạn làm mới' };
  if (snap.expires_at) {
    const left = Date.parse(snap.expires_at) - Date.now();
    if (Number.isFinite(left)) return left < 0 ? { tone: 'warn', label: 'Đã quá hạn làm mới (vẫn dùng được)' } : left < 30 * 86400000 ? { tone: 'warn', label: 'Sắp đến hạn làm mới' } : { tone: 'ok', label: `Dữ liệu ${snap.research_date || ''}`.trim() };
  }
  return snap.research_date ? { tone: 'ok', label: `Nghiên cứu ngày ${snap.research_date}` } : null;
}

const CLOSED = { rejected: 'bị từ chối', cancelled: 'đã hủy', approved: 'đã duyệt' };

/** Market Research of one cluster (overview().cluster, or the workspace's compact cluster). */
export function researchAsset(cluster, notices = null) {
  if (!cluster) return null;
  const snap = cluster.current_snapshot || null;
  const open = cluster.open_session || null;
  const latest = !open ? (cluster.latest_session || null) : null;
  const pending = [];
  if (openState(open) === 'editing') pending.push({ kind: 'editing', label: 'Bản sửa đang mở, chưa có thay đổi' });
  else if (open) pending.push(open.status === 'review' ? { kind: 'review', label: 'Kết quả mới chờ Owner duyệt' } : { kind: 'running', label: open.status === 'researching' ? 'Agent đang nghiên cứu' : 'Phiên đang chờ agent' });
  const findings = latest && latest.findings != null ? Number(latest.findings) : null;
  const lastNote = latest && latest.status && latest.status !== 'approved' ? {
    status: latest.status,
    label: `Phiên gần nhất ${CLOSED[latest.status] || latest.status}${latest.decided_at ? ` ${day(latest.decided_at)}` : ''}${findings != null ? ` · ${findings} phát hiện vẫn xem được` : ' · kết quả vẫn xem được'}`,
  } : null;
  return {
    module: 'market-research',
    effective: snap ? { version: num(snap.version), label: `Snapshot v${snap.version ?? '?'} đã duyệt${snap.research_date ? ` · ${snap.research_date}` : ''}` } : null,
    pending: pending.length ? pending : null,
    latest: lastNote,
    review: null,
    freshness: researchFreshness(snap, notices),
    blocked: null,
    next: openState(open) === 'waiting' ? 'Duyệt kết quả' : lastNote ? 'Xem phát hiện' : snap ? 'Xem nghiên cứu' : 'Bắt đầu nghiên cứu',
  };
}

/** Industry Context of one cluster (industry.summary() or the workspace's compact summary). */
export function industryAsset(summary, siteCount = null) {
  if (!summary) return null;
  if (summary.load === 'loading') return { module: 'industry', effective: null, pending: null, review: null, freshness: null, blocked: null, load: 'loading' };
  if (summary.available === false) return { module: 'industry', effective: null, pending: null, review: null, freshness: null, blocked: null, load: 'failed', loadError: (summary.error && summary.error.message) || summary.reason || null };
  const cat = summary.skill_catalog || {};
  const active = cat.status === 'active' || cat.semantic_ready || (cat.active && cat.active.status === 'active');
  const branches = Object.values(summary.branches || {});
  const stale = branches.filter((b) => b && b.stale).length;
  const n = siteCount != null ? siteCount : (summary.sites || []).length;
  return {
    module: 'industry',
    effective: active ? { label: `Đang dùng chung cho ${n} website${cat.revision ?? cat.catalog_revision ? ` · bản ${cat.revision ?? cat.catalog_revision}` : ''}`, since: day(cat.activated_at) } : null,
    pending: active ? null : [{ kind: 'setup', label: 'Chưa hoàn tất kiến thức ngành' }],
    review: stale ? { label: `${stale} nhánh kiến thức nên cập nhật` } : null,
    freshness: null,
    blocked: null,
    next: active ? 'Xem kiến thức ngành' : 'Hoàn tất Industry Context',
  };
}

/** One-line summary for navigation and matrix cells (effective first, then the first pending item). */
export function assetLines(a) {
  if (!a || a.load === 'loading') return { main: 'Đang tải…', sub: null, tone: 'loading' };
  if (a.load === 'failed') return { main: 'Không đọc được', sub: a.loadError || null, tone: 'error' };
  const main = a.effective ? a.effective.label : (a.pending && a.pending[0] ? a.pending[0].label : 'Chưa có');
  const rest = a.effective ? (a.pending || []) : (a.pending || []).slice(1);
  const sub = [...rest.map((p) => p.label), a.latest ? a.latest.label : null, a.review ? a.review.label : null, a.freshness && a.freshness.tone === 'warn' ? a.freshness.label : null].filter(Boolean).join(' · ') || null;
  return { main, sub, tone: a.effective ? 'effective' : (a.pending ? 'pending' : 'none') };
}
