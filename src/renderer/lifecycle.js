'use strict';

/**
 * Single Initialization lifecycle source for Native Manager navigation / CTA / view guards.
 * Per-website. Industry Context itself is a global workspace and stays reachable always.
 *
 * Phases: industry → strategy → foundation → growth
 */
export function deriveLifecycle(status) {
  if (!status || status.state === 'unavailable') {
    return {
      phase: 'unknown',
      industryReady: false,
      strategyReady: false,
      foundationUnlocked: false,
      growthReady: false,
      access: defaultAccess(true),
      banner: null,
      cta: null,
    };
  }

  // Step 0 Ready = knowledge + semantic Catalog + site confirm (not legacy ready without Catalog).
  const industryReady = !!(status.industry_init && (
    status.industry_init.step0_ready
    || status.industry_init.can_start_strategy
    || (status.industry_init.ready && status.industry_init.catalog_ready)
  ));
  const strategyReady = !!(status.strategy_init && (
    status.strategy_init.state === 'confirmed'
    || status.strategy_init.can_start_keyword_audit
  ));
  const growthReady = status.gate === false || !!status.unlocked;
  // A website that already passed Verify keeps its Keyword Foundation, whatever a later strategy draft says.
  const foundationUnlocked = strategyReady || growthReady;
  const canStartStrategy = !!(status.strategy_init?.can_start_orientations ?? status.industry_init?.can_start_strategy);
  const clusterDirectionReady = !!(status.strategy_init?.cluster_direction_ready ?? status.industry_init?.cluster_direction_ready ?? canStartStrategy);

  let phase = 'industry';
  if (growthReady) phase = 'growth';
  else if (strategyReady) phase = 'foundation';
  else if (industryReady) phase = 'strategy';

  const access = {
    overview: true,
    prepare: true,
    settings: true,
    industry: true,
    'website-strategy': true,
    operations: true,
    members: true,
    reports: true,
    'master-strategy': canStartStrategy || strategyReady || growthReady,
    foundation: foundationUnlocked,
    quarantine: foundationUnlocked,
    agent: growthReady,
    plans: growthReady,
    'content-projects': growthReady,
    'seo-audit': growthReady,
    // Skills & Knowledge is independent from the website workflow (see defaultAccess).
    skills: true,
    'link-pool': growthReady,
    templates: growthReady,
    planning: true,
  };

  let banner = null;
  let cta = null;
  if (phase === 'industry') {
    banner = {
      tone: 'warn',
      title: 'Industry Context chưa hoàn tất',
      body: 'Website này chưa có Industry Context được Manager xác nhận. Master Strategy, Keyword Foundation, Quarantine và Growth đang khóa. Overview, Settings và Industry Context vẫn dùng được.',
    };
    cta = { view: 'industry', label: 'Mở Industry Context' };
  } else if (industryReady && !clusterDirectionReady && !growthReady) {
    banner = {
      tone: 'warn',
      title: 'Website Direction của cụm chưa xác nhận',
      body: 'Chiến lược đang dùng vẫn giữ nguyên. Chỉ việc tạo Master Strategy mới cần định hướng và 5 tiêu chí đã xác nhận cho mọi website trong cụm.',
    };
    cta = { view: 'website-strategy', label: 'Mở Website Direction' };
  } else if (phase === 'strategy') {
    banner = {
      tone: 'warn',
      title: 'Master Strategy chưa xác nhận',
      body: 'Industry Context đã sẵn sàng. Xác nhận 5 Directions trước khi mở Keyword Foundation. Growth modules vẫn khóa.',
    };
    cta = { view: 'master-strategy', label: 'Mở Master Strategy' };
  } else if (phase === 'foundation') {
    banner = {
      tone: 'warn',
      title: 'Website chưa hoàn tất Keyword Foundation',
      body: 'Agent tăng trưởng, Plans, Kế hoạch lẻ, SEO Audit, Link Pool và Templates đang khóa cho đến khi Manager duyệt Keyword Audit và kiểm tra đạt.',
    };
    cta = { view: 'foundation', label: 'Mở Keyword Foundation' };
  }

  return {
    phase,
    industryReady,
    strategyReady,
    foundationUnlocked,
    growthReady,
    clusterDirectionReady,
    canStartStrategy,
    access,
    banner,
    cta,
    state: status.state,
    coverage: status.coverage || null,
    industry: status.industry_init || null,
    strategy: status.strategy_init || null,
  };
}

function defaultAccess(open) {
  return {
    overview: true,
    prepare: true,
    settings: true,
    industry: true,
    'website-strategy': true,
    operations: true,
    members: true,
    reports: true,
    'master-strategy': open,
    foundation: open,
    quarantine: open,
    agent: open,
    plans: open,
    'content-projects': open,
    'seo-audit': open,
    // Skills & Knowledge (skills, tools, imported data) is not part of the website workflow: never gated.
    skills: true,
    'link-pool': open,
    templates: open,
    planning: open,
  };
}

export function viewAllowed(life, view) {
  if (!life || !life.access) return true;
  if (life.access[view] === undefined) return true;
  return !!life.access[view];
}

export function lockedViews(life) {
  if (!life || !life.access) return [];
  return Object.entries(life.access).filter(([, ok]) => !ok).map(([k]) => k);
}

/**
 * Why a menu is locked, in the Owner's words; null when it is open. Three different causes are never mixed:
 * a Prepare step of this website that is not finished (here), no connection, and a missing permission (the backend
 * answers permission_denied on the action itself).
 */
export function lockReason(life, view, siteLabel = null) {
  if (viewAllowed(life, view)) return null;
  const site = siteLabel ? `Website ${siteLabel}` : 'Website đang chọn';
  if (life.phase === 'industry') return `${site} chưa hoàn tất Kiến thức ngành trong Prepare.`;
  if (life.phase === 'strategy') return `${site} chưa xác nhận Chiến lược chủ đề trong Prepare.`;
  return `${site} chưa áp dụng và xác minh Kho từ khóa trong Prepare.`;
}
