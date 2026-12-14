/** Setup Wizard steps for Industry Context (internal Step 0). */

export const WIZARD_STEPS = [
  {
    id: 'group',
    title: 'Phân nhóm website',
    blurb: 'Gom các website cùng ngành vào một nhóm để dùng chung Industry Context — không cần cấu hình lại từng site.',
  },
  {
    id: 'core',
    title: 'Core — Hiểu ngành nghề',
    blurb: 'Agent xây bản đồ kiến thức ngành: sản phẩm, khách hàng, nhu cầu và ranh giới nội dung bền vững.',
  },
  {
    id: 'discovery',
    title: 'Discovery — Khám phá nhu cầu',
    blurb: 'Các chủ đề / từ khóa gần Core giúp phát hiện nhu cầu tìm kiếm có cầu nối rõ với ngành.',
  },
  {
    id: 'breakout',
    title: 'Breakout — Mở rộng Traffic',
    blurb: 'Góc mở rộng xa hơn để kéo traffic, vẫn giữ khả năng cầu nối về Core.',
  },
  {
    id: 'match',
    title: 'Match — Nhận diện ngữ nghĩa',
    blurb: 'Bảng thực thể, alias và ambiguity để nhận diện đúng ngữ nghĩa ngành khi nghiên cứu từ khóa.',
  },
  {
    id: 'done',
    title: 'Sẵn sàng Master Strategy',
    blurb: 'Industry Context đã sẵn sàng. Tiếp tục thiết lập chiến lược cho từng website.',
  },
];

export const BRANCH_STEP_IDS = ['core', 'discovery', 'breakout', 'match'];

export function stepIndex(id) {
  return WIZARD_STEPS.findIndex((s) => s.id === id);
}

export function nextStepId(id) {
  const i = stepIndex(id);
  if (i < 0 || i >= WIZARD_STEPS.length - 1) return 'done';
  return WIZARD_STEPS[i + 1].id;
}

export function branchHasActive(workspace, type) {
  return !!(workspace?.branches?.[type]?.active_id);
}

export function branchHasDraft(workspace, type) {
  const revs = workspace?.branches?.[type]?.revisions || [];
  return revs.some((r) => !r.is_active);
}

export function branchHasAny(workspace, type) {
  return (workspace?.branches?.[type]?.revisions || []).length > 0;
}

export function allBranchesActive(workspace) {
  return BRANCH_STEP_IDS.every((t) => branchHasActive(workspace, t));
}

/** Group ready = confirmed proposal or existing industry membership / pending init. */
export function groupReady({ proposal, pendingInit, workspace, workspaceKey }) {
  if (workspace?.key || workspaceKey) return true;
  if (pendingInit?.key) return true;
  if (proposal?.status === 'confirmed') return true;
  return false;
}

/**
 * Suggested step from current data (does not override user back-navigation).
 */
export function deriveWizardStep({ proposal, pendingInit, workspace, workspaceKey }) {
  if (allBranchesActive(workspace)) return 'done';
  if (!groupReady({ proposal, pendingInit, workspace, workspaceKey })) return 'group';
  if (!branchHasActive(workspace, 'core')) return 'core';
  if (!branchHasActive(workspace, 'discovery')) return 'discovery';
  if (!branchHasActive(workspace, 'breakout')) return 'breakout';
  if (!branchHasActive(workspace, 'match')) return 'match';
  return 'done';
}

/** Branch UI mode for wizard primary actions. */
export function branchActionMode(workspace, type, { runnerLive, activeBranch } = {}) {
  if (runnerLive && (activeBranch === type || (type !== 'core' && ['discovery', 'breakout', 'match'].includes(activeBranch)))) {
    return 'running';
  }
  if (branchHasActive(workspace, type)) return 'active';
  if (branchHasDraft(workspace, type)) return 'review';
  if (branchHasAny(workspace, type)) return 'review';
  return 'missing';
}

export function resolveSiteLabel(overview, siteId) {
  const pools = [
    ...(overview?.primary_domain?.sites || []),
    ...(overview?.industries || []).flatMap((ind) => ind.sites || []),
    ...(overview?.unbound_sites || []),
    ...(overview?.bound_unconfirmed_sites || []),
    ...(overview?.bound_missing_core_sites || []),
    ...(overview?.step0_ready_sites || []),
  ];
  const meta = pools.find((s) => Number(s.site_id) === Number(siteId));
  if (!meta) return { domain: `Website #${siteId}`, main: false };
  return {
    domain: meta.domain || `Website #${siteId}`,
    main: !!(meta.is_primary_domain || meta.role === 'main'),
  };
}

export function memberSitesFromWorkspace(workspace, overview, pendingInit) {
  const ids = workspace?.membership_site_ids
    || pendingInit?.site_ids
    || [];
  if (ids.length) {
    return ids.map((id) => {
      const info = resolveSiteLabel(overview, id);
      return { site_id: id, ...info };
    });
  }
  const ind = (overview?.industries || []).find((x) => x.key === workspace?.key);
  return (ind?.sites || []).map((s) => ({
    site_id: s.site_id,
    domain: s.domain || `Website #${s.site_id}`,
    main: !!s.is_primary_domain,
  }));
}

/** Group Step 0 readiness from overview membership — do not infer success from Catalog alone. */
export function groupStep0Summary(members, overview, workspaceKey, siteStep0, siteId) {
  const readyIds = new Set();
  const key = workspaceKey || null;
  const consider = (s) => {
    if (!s || s.site_id == null) return;
    const sKey = s.industry_context_key || s.step0?.industry_context_key || s.key || null;
    if (key && sKey && sKey !== key) return;
    if (s.step0?.step0_ready || s.step0_ready) readyIds.add(Number(s.site_id));
  };
  for (const s of overview?.step0_ready_sites || []) consider(s);
  for (const ind of overview?.industries || []) {
    if (key && ind.key !== key) continue;
    for (const s of ind.sites || []) consider(s);
  }
  const memberIds = (members || []).map((m) => Number(m.site_id)).filter((id) => id > 0);
  const readyCount = memberIds.filter((id) => readyIds.has(id)).length;
  const groupComplete = memberIds.length > 0 && readyCount === memberIds.length;
  const selectedReady = siteId
    ? !!(siteStep0?.step0_ready) || readyIds.has(Number(siteId))
    : groupComplete;
  return {
    groupComplete,
    readyCount,
    memberCount: memberIds.length,
    selectedReady,
    readyIds: [...readyIds],
  };
}
