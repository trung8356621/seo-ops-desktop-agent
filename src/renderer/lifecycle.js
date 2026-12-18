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
  const foundationUnlocked = strategyReady;
  const canStartStrategy = !!(status.strategy_init?.can_start_orientations ?? status.industry_init?.can_start_strategy);
  const clusterDirectionReady = !!(status.strategy_init?.cluster_direction_ready ?? status.industry_init?.cluster_direction_ready ?? canStartStrategy);

  let phase = 'industry';
  if (industryReady && !strategyReady) phase = 'strategy';
  else if (strategyReady && !growthReady) phase = 'foundation';
  else if (growthReady) phase = 'growth';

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
      title: 'Bước 0 · Industry Context chưa hoàn tất',
      body: 'Website này chưa có Industry Context được Manager xác nhận. Master Strategy, Keyword Foundation, Quarantine và Growth đang khóa. Overview, Settings và Industry Context vẫn dùng được.',
    };
    cta = { view: 'industry', label: 'Mở Industry Context' };
  } else if (industryReady && !clusterDirectionReady && !growthReady) {
    banner = {
      tone: 'warn',
      title: 'Bước 2 · Định hướng website toàn cụm chưa hoàn tất',
      body: 'Xác nhận định hướng và đủ 5 tiêu chí cho mọi website trong cụm trước khi Generate Master Strategy mới.',
    };
    cta = { view: 'website-strategy', label: 'Mở Định hướng website' };
  } else if (phase === 'strategy') {
    banner = {
      tone: 'warn',
      title: 'Bước 1 · Master Strategy / định hướng chưa xác nhận',
      body: 'Industry Context đã sẵn sàng. Xác nhận 5 Directions trước khi mở Keyword Foundation. Growth modules vẫn khóa.',
    };
    cta = { view: 'master-strategy', label: 'Mở Master Strategy' };
  } else if (phase === 'foundation') {
    banner = {
      tone: 'warn',
      title: 'Website chưa hoàn tất Keyword Foundation',
      body: 'Agent tăng trưởng, Plans, Content Projects, SEO Audit và Skills đang khóa cho đến khi Manager duyệt Keyword Audit và kiểm tra đạt.',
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
