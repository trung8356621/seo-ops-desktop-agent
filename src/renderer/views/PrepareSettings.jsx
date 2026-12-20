import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { IndustryView } from './IndustryView';
import { WebsiteStrategyView } from './WebsiteStrategyView';
import { MasterStrategyView } from './MasterStrategyView';
import { FoundationView } from './FoundationView';
import { MarketResearchView } from './MarketResearchView';
import { ASSET_GROUPS, MODULES, assetLines, directionAsset, industryAsset, keywordAsset, researchAsset, strategyAsset } from './prepare/assetModel.mjs';
import './prepare/workspace.css';

/**
 * Prepare modules, in three groups (not a linear checklist):
 *   Nền tảng — Industry Context; Quyết định định kỳ — Market Research, Website Direction;
 *   Tài sản chiến lược tích lũy — Master Strategy, Keyword Foundation.
 * Each module shows what is in effect and what waits for the Owner (assetModel.mjs, the same definitions as the
 * Overview). A missing prerequisite only restricts the action that needs it; existing assets stay visible.
 */

const MODULE_IDS = ['industry', 'market-research', 'website-strategy', 'master-strategy', 'foundation'];

// Scope of each module: Industry Context and Market Research are cluster decisions (no website picker);
// Website Direction, Master Strategy and Keyword Foundation pick the website inside the section.
export const STEP_SCOPE = Object.freeze({ industry: 'cluster', 'market-research': 'cluster', 'website-strategy': 'site', 'master-strategy': 'site', foundation: 'site' });

function SectionScope({ step, sites, siteId, onSelectSite, cluster, resourceCount }) {
  if (STEP_SCOPE[step] === 'cluster') {
    return (
      <div className="row small muted prepare-scope" data-prepare-scope="cluster">
        Phạm vi: {cluster ? `cụm "${cluster.name}" · ${cluster.sites} website` : `toàn bộ ${resourceCount} website theo cụm ngành`}. Dùng chung, không phụ thuộc website đang chọn.
      </div>
    );
  }
  return (
    <div className="row small prepare-scope" data-prepare-scope="site">
      <label>Website
        <select value={siteId ?? ''} onChange={(e) => onSelectSite && e.target.value && onSelectSite(Number(e.target.value))} data-prepare-site-select={step}>
          {siteId == null && <option value="">Chọn website</option>}
          {(sites || []).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </label>
      <span className="muted">Riêng cho từng website.</span>
    </div>
  );
}

/** A restricted action with its reason, next to where the action would be (never a page-wide banner). */
export function Restricted({ block, onGo }) {
  if (!block) return null;
  return (
    <div className="prepare-restricted" data-prepare-restricted={block.action}>
      <b>{block.action}</b>: {block.reason}.{block.missing && block.missing.length ? ` Còn thiếu: ${block.missing.join(', ')}.` : ''}
      {block.go && onGo && <> <button type="button" className="link" onClick={() => onGo(block.go)} data-prepare-restricted-go={block.go}>Mở {MODULES[block.go] ? MODULES[block.go].label : block.go}</button></>}
    </div>
  );
}

/** Top of a per-website module: what is in effect, what waits, which action is restricted. */
function AssetSummary({ asset, module, siteLabel, onGo, children = null, renderPending = null, blockedInline = false, onRetry = null }) {
  if (!asset) return <div className="card muted small" data-prepare-asset-loading={module}>Đang đọc {MODULES[module].label} của {siteLabel}…</div>;
  if (asset.load === 'failed') {
    return (
      <div className="card small row wrap" data-prepare-asset-error={module}>
        <span>Không đọc được trạng thái {MODULES[module].label} của {siteLabel}: {asset.loadError}. Đây là lỗi tải, không phải là khóa.</span>
        {onRetry && <button type="button" className="mini" onClick={onRetry} data-prepare-retry={module}>Thử lại</button>}
      </div>
    );
  }
  return (
    <div className="card stack mr-gap8 prepare-asset-card" data-prepare-asset={module} data-prepare-asset-effective={asset.effective ? '1' : '0'}>
      <div className="row wrap small"><b>Đang dùng</b><span data-prepare-asset-line="effective">{asset.effective ? asset.effective.label : `Chưa có ${MODULES[module].label} đang dùng cho ${siteLabel}.`}</span></div>
      {(asset.pending || asset.review) && (
        <div className="row wrap small"><b>Cần xem</b>
          <span className="stack mr-gap4" data-prepare-asset-line="pending">
            {(asset.pending || []).map((p) => <span key={p.kind + p.label} className="row wrap" data-prepare-pending={p.kind}>{p.label}{renderPending ? renderPending(p) : null}</span>)}
            {asset.review && <span data-prepare-pending="review-suggested">{asset.review.label}</span>}
          </span>
        </div>
      )}
      {children}
      {!blockedInline && <Restricted block={asset.blocked} onGo={onGo} />}
    </div>
  );
}

export function PrepareSettings({ activeStep, onStepChange, siteId, dataLanguage, provider, providers, siteLabel, life, resourceCount, onLifecycleChanged, onGo, sites = [], onSelectSite = null }) {
  const [summary, setSummary] = useState(null);
  const [researchOv, setResearchOv] = useState(null);
  const [siteStatus, setSiteStatus] = useState({ siteId: null, status: null, error: null });
  const [reviewFocus, setReviewFocus] = useState(0);
  // Inline retry after a failed read (e.g. HTTP 429 from the SEO-OPS rate limit): re-runs the reads below.
  const [reloadTick, setReloadTick] = useState(0);
  const retry = useCallback(() => setReloadTick((n) => n + 1), []);

  // Cluster summary (Industry Context + every website's Direction), read once per lifecycle change.
  useEffect(() => {
    let cancelled = false;
    unwrap(api.industry.summary()).then((s) => { if (!cancelled) setSummary(s || { available: false }); })
      .catch((e) => { if (!cancelled) setSummary({ available: false, error: { message: e.message } }); });
    return () => { cancelled = true; };
  }, [life.phase, reloadTick]);

  // Market Research of the cluster; the open Market Research view reports its own reads through onResearchChanged.
  useEffect(() => {
    let cancelled = false;
    if (activeStep === 'market-research') return undefined;
    unwrap(api.marketResearch.overview(null)).then((o) => { if (!cancelled) setResearchOv(o); })
      .catch((e) => { if (!cancelled) setResearchOv({ error: e.message }); });
    return () => { cancelled = true; };
  }, [life.phase, activeStep, reloadTick]);
  const onResearchChanged = useCallback((o) => setResearchOv(o), []);

  // The selected website's Strategy / Keyword state (same read as the module details).
  useEffect(() => {
    let cancelled = false;
    if (!siteId) { setSiteStatus({ siteId: null, status: null, error: null }); return undefined; }
    setSiteStatus((cur) => (cur.siteId === siteId && !cur.error ? cur : { siteId, status: null, error: null }));
    unwrap(api.foundation.status(siteId)).then((st) => { if (!cancelled) setSiteStatus({ siteId, status: st, error: null }); })
      .catch((e) => { if (!cancelled) setSiteStatus({ siteId, status: null, error: e.message }); });
    return () => { cancelled = true; };
  }, [siteId, life.phase, life.loading, reloadTick]);

  useEffect(() => {
    if (!MODULE_IDS.includes(activeStep)) onStepChange('industry');
  }, [activeStep, onStepChange]);

  const childGo = (target) => {
    if (MODULE_IDS.includes(target)) onStepChange(target);
    else onGo(target);
  };

  const sumSites = Array.isArray(summary && summary.sites) ? summary.sites : [];
  const cd = (summary && summary.cluster_direction) || {};
  const dirPending = Array.isArray(cd.pending_sites) ? cd.pending_sites : sumSites.filter((s) => s.direction_status !== 'confirmed' || s.criteria_status !== 'confirmed');
  const dirCounts = { total: Number(cd.total_sites ?? sumSites.length), confirmed: Number(cd.confirmed_count ?? Math.max(0, sumSites.length - dirPending.length)), pending: dirPending };
  const cluster = researchOv && researchOv.cluster ? { name: researchOv.cluster.name, sites: (researchOv.cluster.sites || []).length } : (summary && summary.available !== false ? { name: summary.name || summary.key, sites: sumSites.length } : null);
  const st = siteStatus.siteId === siteId ? siteStatus : { status: null, error: null };
  const siteFailed = st.error ? { load: 'failed', loadError: st.error } : null;
  const assets = {
    industry: summary ? industryAsset(summary, sumSites.length) : null,
    'market-research': researchOv ? (researchOv.error ? { load: 'failed', loadError: researchOv.error } : researchAsset(researchOv.cluster, researchOv.notices)) : null,
    'website-strategy': summary && siteId ? (summary.available === false && summary.error ? { load: 'failed', loadError: summary.error.message } : directionAsset(sumSites.find((s) => Number(s.site_id) === Number(siteId)) || null)) : null,
    'master-strategy': siteFailed || (st.status ? strategyAsset(st.status, dirCounts) : null),
    foundation: siteFailed || (st.status ? keywordAsset(st.status, life && life.phase !== 'unknown' && !life.loading ? life : null) : null),
  };
  const strategyOpen = life.phase === 'unknown' || life.access?.['master-strategy'] !== false || !!(assets['master-strategy'] && assets['master-strategy'].effective);
  const foundationOpen = life.phase === 'unknown' || !!life.foundationUnlocked;

  return (
    <div className="prepare-settings stack" data-prepare-settings="1">
      <nav className="prepare-nav" data-prepare-nav="groups">
        {ASSET_GROUPS.map((g) => (
          <div key={g.id} className="prepare-nav-group" data-prepare-group={g.id}>
            <span className="muted" title={g.hint}>{g.label}</span>
            <div className="prepare-nav-items">
              {g.modules.map((id) => {
                const l = assetLines(assets[id]);
                const forSite = STEP_SCOPE[id] === 'site';
                return (
                  <button key={id} type="button" className={`prepare-nav-item${activeStep === id ? ' active' : ''}`} onClick={() => onStepChange(id)} data-prepare-step={id} data-prepare-step-tone={l.tone}>
                    <b>{MODULES[id].label}</b>
                    <small className="muted">{forSite ? (siteLabel && siteId ? siteLabel : 'Chọn website') : 'Cả cụm'}</small>
                    <small className={`pw-asset-${l.tone}`}><span className="pw-asset-main">{(forSite && !siteId) ? '—' : l.main}</span></small>
                    {l.sub && !(forSite && !siteId) && <small className="muted">{l.sub}</small>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
      {(() => {
        const failed = MODULE_IDS.filter((id) => assets[id] && assets[id].load === 'failed');
        if (!failed.length) return null;
        return (
          <div className="banner warn small row wrap" data-prepare-load-failed={failed.join(',')}>
            <span>Không đọc được: {failed.map((id) => `${MODULES[id].label} (${assets[id].loadError || 'lỗi'})`).join(' · ')}. Dữ liệu và trạng thái không thay đổi; có thể do giới hạn số lượt gọi, chờ vài giây rồi thử lại.</span>
            <button type="button" className="mini" onClick={retry} data-prepare-retry="all">Thử lại</button>
          </div>
        );
      })()}

      <div className="prepare-step-detail" data-prepare-step-detail={activeStep}>
        <SectionScope step={activeStep} sites={sites} siteId={siteId} onSelectSite={onSelectSite} cluster={cluster} resourceCount={resourceCount} />
        {activeStep === 'industry' && <IndustryView siteId={null} dataLanguage="all" provider={provider} providers={providers} siteLabel="Phạm vi cụm" resourceCount={resourceCount} onGo={childGo} onLifecycleChanged={onLifecycleChanged} />}
        {activeStep === 'market-research' && <MarketResearchView siteId={null} siteLabel={siteLabel} provider={provider} providers={providers} onGo={childGo} onChanged={onResearchChanged} />}
        {activeStep === 'website-strategy' && <WebsiteStrategyView dataLanguage="all" provider={provider} onGo={childGo} focusSiteId={siteId} onSelectSite={onSelectSite} />}
        {(activeStep === 'master-strategy' || activeStep === 'foundation') && !siteId && <div className="card muted" data-prepare-needs-site="1">Chọn website ở ô "Website" phía trên để xem phân hệ này.</div>}
        {(activeStep === 'master-strategy' || activeStep === 'foundation') && siteId && (
          <AssetSummary
            asset={assets[activeStep]} module={activeStep} siteLabel={siteLabel} onGo={childGo} onRetry={retry}
            blockedInline={activeStep === 'foundation' && !!(assets.foundation && assets.foundation.blocked && (assets.foundation.pending || []).some((p) => p.kind === 'review'))}
            renderPending={activeStep === 'foundation' ? (p) => (p.kind !== 'review' ? null : (assets.foundation.blocked || !foundationOpen
              // Blocked: the exact prerequisite next to the count (existing proposals stay listed, nothing is hidden).
              ? <span className="prepare-restricted" data-prepare-kf-review-blocked="1">duyệt {assets.foundation.blocked ? assets.foundation.blocked.reason : 'cần Master Strategy đã xác nhận cho website này'}{assets.foundation.blocked && assets.foundation.blocked.go ? <> · <button type="button" className="link" onClick={() => childGo(assets.foundation.blocked.go)} data-prepare-kf-review-go={assets.foundation.blocked.go}>Mở {MODULES[assets.foundation.blocked.go].label}</button></> : null}</span>
              : <button type="button" className="mini" onClick={() => setReviewFocus((n) => n + 1)} data-prepare-kf-review-open="1">Mở hàng chờ duyệt</button>)) : null}
          >
            {activeStep === 'foundation' && assets.foundation && assets.foundation.inventory && assets.foundation.inventory.total != null && (
              <div className="row wrap small muted" data-prepare-keyword-inventory="1">Kho keyword: {assets.foundation.inventory.total} đã thu thập · {assets.foundation.inventory.evaluated ?? 0} đã đánh giá · {assets.foundation.inventory.proposed} đề xuất · {assets.foundation.inventory.applied} đã áp dụng</div>
            )}
          </AssetSummary>
        )}
        {STEP_SCOPE[activeStep] === 'site' && siteId && life.loading && activeStep !== 'website-strategy' && (
          <div className="card muted" data-prepare-life-loading={activeStep}>Đang tải trạng thái của {siteLabel}…</div>
        )}
        {activeStep === 'master-strategy' && siteId && !life.loading && strategyOpen && <MasterStrategyView siteId={siteId} dataLanguage={dataLanguage} provider={provider} providers={providers} siteLabel={siteLabel} onGo={childGo} onLifecycleChanged={onLifecycleChanged} />}
        {activeStep === 'foundation' && siteId && !life.loading && foundationOpen && <FoundationView siteId={siteId} dataLanguage={dataLanguage} provider={provider} providers={providers} siteLabel={siteLabel} onGo={childGo} onUnlocked={onLifecycleChanged} focusReview={reviewFocus} />}
        {/* Not open for this website: the summary above already shows the existing data and the restricted action. */}
        {activeStep === 'master-strategy' && siteId && !life.loading && !strategyOpen && <div data-prepare-locked="master-strategy" hidden />}
        {activeStep === 'foundation' && siteId && !life.loading && !foundationOpen && <div data-prepare-locked="foundation" hidden />}
      </div>
    </div>
  );
}
