/**
 * Prepare Owner workspace model (pure; no React, no IPC).
 *
 * Turns the read-only aggregate from `prep:workspace` into clusters, a per-website readiness matrix and Owner
 * totals, and classifies Market Research findings by scope. State rules reuse the lifecycle the gates already use
 * (the caller passes deriveLifecycle), so the matrix can never show a step as PASS that a gate would block.
 */

import { strategyAsset, keywordAsset, directionAsset, researchAsset, industryAsset } from './assetModel.mjs';
import sharedDraft from '../../../shared/research-draft.js';

const { openState } = sharedDraft;

export const STEP_IDS = ['industry', 'market-research', 'website-strategy', 'master-strategy', 'foundation'];
export const STEP_LABELS = {
  industry: 'Industry Context',
  'market-research': 'Market Research',
  'website-strategy': 'Website Direction',
  'master-strategy': 'Master Strategy',
  foundation: 'Keyword Foundation',
};
export const STEP_NUMBERS = { industry: '1', 'market-research': '1.5', 'website-strategy': '2', 'master-strategy': '3', foundation: '4' };
/** Where a step's result lives: shared by the cluster or owned by one website. */
export const STEP_SCOPE = { industry: 'cluster', 'market-research': 'cluster', 'website-strategy': 'site', 'master-strategy': 'site', foundation: 'site' };

export const STATE_LABELS = {
  pass: 'PASS', review: 'CHỜ DUYỆT', running: 'ĐANG CHẠY', pending: 'PENDING', loading: 'ĐANG TẢI', advisory: 'KHUYẾN NGHỊ', blocked: 'BLOCKED',
  needs_update: 'CẦN CẬP NHẬT', unavailable: 'KHÔNG ĐỌC ĐƯỢC', unassigned: 'CHƯA GÁN CỤM',
};

export const SCOPE_LABELS = {
  shared: 'Thị trường chung',
  cluster: 'Toàn cụm',
  multi: 'Nhiều website',
  site: 'Một website',
};

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Finding scope from the research's own `site_ids` metadata. */
export function findingScope(finding, clusterSiteIds) {
  const ids = [...new Set(((finding && finding.site_ids) || []).map(Number))];
  if (!ids.length) return 'shared';
  const cluster = new Set((clusterSiteIds || []).map(Number));
  if (cluster.size && ids.length >= cluster.size && [...cluster].every((id) => ids.includes(id))) return 'cluster';
  return ids.length === 1 ? 'site' : 'multi';
}

function researchCell(rc, gateMode) {
  if (!rc) return { state: gateMode === 'enforce' ? 'pending' : 'advisory', detail: 'Chưa có nghiên cứu cho cụm' };
  if (rc.open_session) {
    const st = rc.open_session.status;
    const prev = rc.current_snapshot ? ` · đang dùng v${rc.current_snapshot.version}` : '';
    if (openState(rc.open_session) === 'editing') return { state: 'pass', detail: `Bản sửa đang mở, chưa có thay đổi${prev}` };
    if (st === 'review') return { state: rc.current_snapshot ? 'pass' : 'review', detail: `Kết quả chờ Owner duyệt${prev}`, review: true };
    return { state: rc.current_snapshot ? 'pass' : 'running', detail: `${st === 'researching' ? 'Agent đang nghiên cứu' : 'Chờ agent'}${prev}` };
  }
  if (rc.current_snapshot) return { state: 'pass', detail: `Snapshot v${rc.current_snapshot.version} đã duyệt` };
  return { state: gateMode === 'enforce' ? 'pending' : 'advisory', detail: 'Chưa có snapshot đã duyệt' };
}

function directionCell(dir) {
  if (!dir) return { state: 'pending', detail: 'Chưa có định hướng' };
  const criteriaOk = (Array.isArray(dir.criteria) && dir.criteria.length >= 5) || dir.criteria_status === 'confirmed';
  const dirOk = !!dir.direction || dir.direction_status === 'confirmed';
  if (dirOk && criteriaOk) return { state: 'pass', detail: 'Đã xác nhận định hướng và 5 tiêu chí' };
  if (dirOk) return { state: 'pending', detail: 'Đã xác nhận câu định hướng, thiếu tiêu chí' };
  if (dir.direction_draft) return { state: 'pending', detail: 'Có bản nháp, chưa xác nhận' };
  return { state: 'pending', detail: 'Chưa có định hướng' };
}

/**
 * @param raw     result of prep:workspace
 * @param derive  deriveLifecycle(status) from src/renderer/lifecycle.js
 */
export function buildWorkspace(raw, derive) {
  const gateMode = (raw && raw.research && raw.research.gate_mode) || 'advisory';
  const researchBy = new Map(((raw && raw.research && raw.research.clusters) || []).map((c) => [c.industry_context_key, c]));
  const industries = (raw && raw.industries) || [];
  const industryKeys = new Set(industries.map((i) => i.key));

  const directionBy = new Map(industries.map((ind) => {
    const cd = ind.summary && ind.summary.cluster_direction;
    return [ind.key, cd ? { total: cd.total, confirmed: cd.confirmed } : null];
  }));
  const clusterDirection = (key) => (key ? directionBy.get(key) || null : null);

  const rowFor = (site) => {
    const life = site.status ? derive(site.status) : null;
    const assigned = !!(site.industry_key && industryKeys.has(site.industry_key)) && site.binding !== 'unbound';
    const rc = site.industry_key ? researchBy.get(site.industry_key) : null;
    const st = site.status || {};
    const cells = {};
    // Not read yet is neither "not in a cluster" nor "nothing there".
    const unread = (load, message) => (load === 'loading' ? { state: 'loading', detail: 'Đang tải' } : { state: 'unavailable', detail: message || 'Không đọc được' });
    const clusterUnknown = site.binding === 'unknown';
    const noCluster = clusterUnknown ? unread(site.binding_load, 'Không đọc được danh sách cụm') : { state: 'unassigned', detail: 'Cần gán cụm trước' };
    // 1 · Industry Context (shared by the cluster)
    if (clusterUnknown) cells.industry = noCluster;
    else if (!assigned) cells.industry = { state: 'unassigned', detail: site.binding === 'bound_missing_core' ? 'Cụm đã gán nhưng Industry Context chưa có Core hiệu lực' : 'Website chưa thuộc cụm ngành nào' };
    else if (site.binding === 'bound_missing_core') cells.industry = { state: 'needs_update', detail: 'Industry Context chưa có Core hiệu lực' };
    else if (site.binding === 'bound_unconfirmed') cells.industry = { state: 'pending', detail: 'Đã gán cụm, chưa xác nhận website' };
    else if (life && life.phase !== 'unknown') cells.industry = life.industryReady ? { state: 'pass', detail: 'Industry Context đã sẵn sàng' } : { state: 'pending', detail: 'Industry Context chưa hoàn tất' };
    else cells.industry = { state: 'pass', detail: 'Đã thuộc cụm (trạng thái website chưa đọc được)' };
    // 1.5 · Market Research (cluster-wide, advisory unless the backend enforces it)
    cells['market-research'] = !assigned ? noCluster : raw.research_load ? unread(raw.research_load, 'Không đọc được trạng thái nghiên cứu') : researchCell(rc, gateMode);
    // 2 · Direction (per website)
    cells['website-strategy'] = !assigned ? noCluster : site.direction_load ? unread(site.direction_load, 'Không đọc được định hướng') : directionCell(site.direction);
    const dirReady = cells['website-strategy'].state === 'pass';
    // 3 · Master Strategy and 4 · Keyword Foundation (per website, lifecycle source)
    if (site.status_load === 'loading') {
      cells['master-strategy'] = unread('loading');
      cells.foundation = unread('loading');
    } else if (site.error || !life || life.phase === 'unknown') {
      const why = site.error ? site.error.message : 'Backend chưa trả trạng thái';
      cells['master-strategy'] = { state: 'unavailable', detail: why };
      cells.foundation = { state: 'unavailable', detail: why };
    } else {
      const ver = num(st.strategy_init && st.strategy_init.confirmed_version);
      if (life.strategyReady && dirReady) cells['master-strategy'] = { state: 'pass', detail: ver ? `Strategy v${ver} hiệu lực` : 'Strategy đã xác nhận' };
      else if (life.strategyReady) cells['master-strategy'] = { state: 'needs_update', detail: `${ver ? `Strategy v${ver} có hiệu lực, ` : ''}cần hoàn tất Định hướng toàn cụm trước khi Generate bản mới` };
      else if (life.access && life.access['master-strategy'] === false) cells['master-strategy'] = { state: 'blocked', detail: 'Cần Industry Context và Định hướng toàn cụm' };
      else cells['master-strategy'] = { state: 'pending', detail: 'Chưa có Strategy đã xác nhận' };
      const cov = st.coverage || {};
      const kw = cov.inventory_total != null ? `${cov.evaluated ?? 0}/${cov.inventory_total} keyword đã đánh giá` : null;
      if (life.growthReady) cells.foundation = { state: 'pass', detail: `Website Ready${st.applied != null ? ` · ${st.applied} đã Apply` : ''}` };
      else if (life.foundationUnlocked) cells.foundation = { state: 'pending', detail: kw || 'Đang chuẩn bị nền từ khóa' };
      else cells.foundation = { state: 'blocked', detail: 'Cần Master Strategy đã xác nhận' };
    }
    // Review suggestions never change a cell's state (new research or a new direction invalidates nothing).
    const dl = site.direction && site.direction.direction_lifecycle;
    if (dl && dl.review === 'review_suggested') cells['website-strategy'] = { ...cells['website-strategy'], review: 'review_suggested', detail: `${cells['website-strategy'].detail} · có Market Research mới hơn, nên xem lại` };
    const topics = st.strategy && st.strategy.topics_summary;
    if (topics && topics.proposed_pending > 0 && cells['master-strategy']) cells['master-strategy'] = { ...cells['master-strategy'], review: 'proposal_pending', detail: `${cells['master-strategy'].detail} · ${topics.proposed_pending} chủ đề mới được đề xuất` };
    const passCount = STEP_IDS.filter((id) => cells[id].state === 'pass').length;
    // Owner-facing state: the same asset definitions the module details use (assetModel.mjs).
    const notRead = site.error ? { load: 'failed', loadError: site.error.message } : site.status_load ? { load: site.status_load } : null;
    const directionLoad = clusterUnknown ? site.binding_load : site.direction_load;
    const assets = {
      'website-strategy': directionLoad ? { load: directionLoad } : assigned ? directionAsset(site.direction) : null,
      'master-strategy': notRead || strategyAsset(site.status, clusterDirection(site.industry_key)),
      foundation: notRead || keywordAsset(site.status, life && life.phase !== 'unknown' ? life : null),
    };
    return {
      site_id: site.site_id,
      domain: site.domain || site.label || `website ${site.site_id}`,
      industry_key: assigned ? site.industry_key : null,
      binding: site.binding,
      status: site.status || null,
      life,
      cells,
      passCount,
      assets,
      growth: !!(life && life.growthReady),
      ready: !!(life && life.growthReady && dirReady),
      keywords: { total: num(st.coverage && st.coverage.inventory_total), evaluated: num(st.coverage && st.coverage.evaluated), applied: num(st.applied) },
      strategyVersion: num(st.strategy_init && st.strategy_init.confirmed_version),
      direction: site.direction || null,
      error: site.error || null,
    };
  };

  const rows = ((raw && raw.sites) || []).map(rowFor);
  const clusters = industries.map((ind) => {
    const sites = rows.filter((r) => r.industry_key === ind.key);
    const research = researchBy.get(ind.key) || null;
    const perStep = Object.fromEntries(STEP_IDS.map((id) => [id, { pass: sites.filter((r) => r.cells[id].state === 'pass').length, total: sites.length }]));
    const cellsTotal = sites.length * STEP_IDS.length;
    const passCells = sites.reduce((a, r) => a + r.passCount, 0);
    return {
      key: ind.key,
      name: ind.name || ind.key,
      summary: ind.summary || { available: false },
      research,
      // Why the research state is unknown ('loading' | 'failed'); null once it was read.
      researchLoad: (raw && raw.research_load) || null,
      researchCell: researchCell(research, gateMode),
      assets: { industry: industryAsset(ind.summary || { available: false }, sites.length), 'market-research': researchAsset(research) },
      sites,
      perStep,
      readiness: cellsTotal ? Math.round((passCells / cellsTotal) * 100) : 0,
      readySites: sites.filter((r) => r.ready).length,
      // Sites listed by the backend for this cluster but not accessible to this connection.
      hiddenSiteIds: (ind.site_ids || []).filter((id) => !rows.some((r) => r.site_id === Number(id))),
    };
  }).filter((c) => c.sites.length || c.hiddenSiteIds.length);
  const unassigned = rows.filter((r) => !r.industry_key && r.binding !== 'unknown');
  const reviewQueue = clusters.filter((c) => c.research && openState(c.research.open_session) === 'waiting');
  return {
    gateMode,
    // false when the research read failed: "no approved report" cannot be told apart from "not loaded".
    researchAvailable: !!(raw && raw.research),
    clusters,
    unassigned,
    rows,
    owner: {
      sites: rows.length,
      clusters: clusters.length,
      unassigned: unassigned.length,
      readySites: rows.filter((r) => r.ready).length,
      researchApproved: clusters.filter((c) => c.research && c.research.current_snapshot).length,
      researchReview: reviewQueue.length,
      directionConfirmed: rows.filter((r) => r.cells['website-strategy'].state === 'pass').length,
      strategyConfirmed: rows.filter((r) => r.cells['master-strategy'].state === 'pass').length,
      // Same definitions as the module details: effective = approved version in effect; pending = draft / proposals.
      strategyEffective: rows.filter((r) => r.assets['master-strategy'] && r.assets['master-strategy'].effective).length,
      strategyPending: rows.filter((r) => r.assets['master-strategy'] && (r.assets['master-strategy'].pending || []).some((p) => p.kind === 'draft' || p.kind === 'proposal')).length,
      directionEffective: rows.filter((r) => r.assets['website-strategy'] && r.assets['website-strategy'].effective).length,
      directionPending: rows.filter((r) => r.assets['website-strategy'] && r.assets['website-strategy'].pending).length,
      keywordEffective: rows.filter((r) => r.assets.foundation && r.assets.foundation.effective).length,
      keywordsProposed: rows.reduce((a, r) => a + ((r.assets.foundation && r.assets.foundation.inventory && r.assets.foundation.inventory.proposed) || 0), 0),
      growthSites: rows.filter((r) => r.growth).length,
      researchLatestClosed: clusters.filter((c) => c.research && !c.research.current_snapshot && c.research.latest_session && c.research.latest_session.status !== 'approved').length,
      keywordsTotal: rows.reduce((a, r) => a + (r.keywords.total || 0), 0),
      keywordsApplied: rows.reduce((a, r) => a + (r.keywords.applied || 0), 0),
      unavailable: rows.filter((r) => r.error).length,
    },
    errors: (raw && raw.errors) || {},
    generatedAt: raw && raw.generated_at,
  };
}

/**
 * The next thing for the Owner to look at, cluster first. Built on the asset model: a draft or proposal waiting for
 * the Owner comes before creating anything new; nothing that is already in effect is presented as missing.
 */
export function nextAction(ws) {
  for (const c of ws.clusters) {
    if (c.research && openState(c.research.open_session) === 'waiting') return { kind: 'review-research', cluster: c, label: `Duyệt Market Research cụm ${c.name}`, step: 'market-research', siteId: c.sites[0] && c.sites[0].site_id };
  }
  for (const c of ws.clusters) {
    const drafts = c.sites.filter((r) => r.assets && r.assets['website-strategy'] && r.assets['website-strategy'].pending);
    if (drafts.length) return { kind: 'direction', cluster: c, label: `Xem và xác nhận Website Direction (${drafts.length} website có bản nháp)`, step: 'website-strategy', siteId: drafts[0].site_id };
    for (const id of ['master-strategy', 'foundation']) {
      const row = c.sites.find((r) => r.assets && r.assets[id] && (r.assets[id].pending || []).some((p) => ['draft', 'proposal', 'review'].includes(p.kind)) && !(id === 'foundation' && r.assets[id].blocked));
      if (row) return { kind: 'step', cluster: c, label: `${STEP_LABELS[id]} · ${row.domain}: ${r0(row.assets[id].pending)}`, step: id, siteId: row.site_id };
    }
  }
  if (ws.unassigned.length) return { kind: 'assign', label: `Gán cụm ngành cho ${ws.unassigned.length} website`, step: 'industry', siteId: null };
  return null;
}
const r0 = (list) => ((list || []).find((p) => p.kind !== 'survey') || list[0]).label.toLowerCase();

/** Findings grouped for the cluster view (scope buckets) and per website. */
export function classifyFindings(result, clusterSiteIds) {
  const out = [];
  for (const [section, sec] of Object.entries((result && result.sections) || {})) {
    for (const f of sec.findings || []) out.push({ section, sectionLabel: sec.label || section, finding: f, scope: findingScope(f, clusterSiteIds), siteIds: [...new Set((f.site_ids || []).map(Number))] });
  }
  return out;
}

export function scopeCounts(items) {
  const counts = { shared: 0, cluster: 0, multi: 0, site: 0 };
  for (const x of items) counts[x.scope] += 1;
  return counts;
}

/** Findings that concern one website: its own, multi-site and cluster-wide ones (shared market ones are separate). */
export function findingsForSite(items, siteId) {
  const id = Number(siteId);
  return items.filter((x) => x.siteIds.includes(id));
}

/** Per-website internal sources (GSC, website) recognised by domain in title/URL. */
export function sourcesForSite(sources, domain) {
  const d = String(domain || '').toLowerCase();
  if (!d) return [];
  return (sources || []).filter((s) => s.source_type !== 'web' && `${s.title || ''} ${s.url || ''}`.toLowerCase().includes(d));
}

/** Comparable GSC rows (from the research input) with each website's share of the cluster. */
export function compareSites(metrics) {
  const sites = ((metrics && metrics.sites) || []).filter((s) => s.available && s.total_12m);
  const totalClicks = sites.reduce((a, s) => a + (s.total_12m.clicks || 0), 0);
  const totalImpr = sites.reduce((a, s) => a + (s.total_12m.impressions || 0), 0);
  return {
    totalClicks,
    totalImpressions: totalImpr,
    rows: sites.map((s) => ({
      site_id: s.site_id,
      domain: s.domain,
      clicks: s.total_12m.clicks,
      impressions: s.total_12m.impressions,
      ctr: s.total_12m.ctr,
      position: s.total_12m.position,
      clickShare: totalClicks ? s.total_12m.clicks / totalClicks : null,
      impressionShare: totalImpr ? s.total_12m.impressions / totalImpr : null,
      change28: s.last_28 && s.last_28.change ? s.last_28.change.clicks_pct ?? null : null,
      change90: s.last_90 && s.last_90.change ? s.last_90.change.clicks_pct ?? null : null,
      distinctQueries: s.queries ? s.queries.distinct : null,
      days: s.days_with_data,
    })).sort((a, b) => (b.clicks || 0) - (a.clicks || 0)),
    unavailable: ((metrics && metrics.sites) || []).filter((s) => !s.available).map((s) => s.domain || `website ${s.site_id}`),
  };
}
