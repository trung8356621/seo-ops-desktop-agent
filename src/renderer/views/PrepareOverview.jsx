import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { KnowledgeStructureChart } from './industry/IndustryReport';
import { AXIS_LABEL, axisTone, groupSteps, prepareSteps, reviewItems } from './prepare/lifecycleModel.mjs';
import './prepare/workspace.css';

const n = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);

function StatusPill({ ready, pending = false, advisory = false }) {
  return <span className={`pill ${ready ? 'pill-ok' : (pending ? 'pill-partial' : '')}`}>{ready ? 'PASS' : advisory ? 'KHUYẾN NGHỊ' : (pending ? 'PENDING' : 'BLOCKED')}</span>;
}

function Kpi({ label, value, hint, tone = '' }) {
  return (
    <div className={`prepare-kpi ${tone}`}>
      <span className="muted small">{label}</span>
      <strong>{value ?? '—'}</strong>
      {hint && <span className="muted small">{hint}</span>}
    </div>
  );
}

function DistributionBars({ roles }) {
  const rows = [
    ['Focus', n(roles?.focus_only)],
    ['Anchor', n(roles?.anchor_only)],
    ['Focus + Anchor', n(roles?.focus_and_anchor)],
  ].filter(([, value]) => value != null);
  const total = rows.reduce((sum, [, value]) => sum + value, 0);
  if (!rows.length) return <div className="muted small">Chưa có phân bố Keyword.</div>;
  return (
    <div className="prepare-bars" data-prepare-keyword-distribution="1">
      {rows.map(([label, value]) => (
        <div key={label} className="prepare-bar-row">
          <span>{label}</span>
          <div><i style={{ width: `${total ? Math.max(2, (value / total) * 100) : 0}%` }} /></div>
          <b>{value}</b>
        </div>
      ))}
    </div>
  );
}

/** Four separate axes for one step: approval, effect, data freshness, review (never folded into one PASS flag). */
function AxisChips({ step }) {
  const chips = [
    ['approval', step.approval],
    ['effect', step.effect],
    ['freshness', step.freshness],
    ['review', step.review],
  ].filter(([axis, v]) => v && AXIS_LABEL[axis][v]);
  return (
    <span className="prepare-axes" data-prepare-axes={step.id}>
      {chips.map(([axis, v]) => <span key={axis} className={`pill prepare-axis ${axisTone(v) ? `pill-${axisTone(v)}` : ''}`} data-prepare-axis={axis} data-prepare-axis-value={v}>{AXIS_LABEL[axis][v]}</span>)}
    </span>
  );
}

function PrepareGroups({ steps, onOpenStep }) {
  return (
    <div className="prepare-groups" aria-label="Tiến độ Prepare" data-prepare-groups="1">
      {groupSteps(steps).map((g) => (
        <div key={g.id} className="card stack prepare-group" data-prepare-group={g.id}>
          <div><b>{g.label}</b> <span className="muted small">{g.hint}</span></div>
          {g.steps.map((step) => (
            <button key={step.id} type="button" className={`prepare-group-step ${step.ready ? 'done' : (step.open ? 'current' : 'blocked')}`} onClick={() => onOpenStep(step.id)} data-prepare-step={step.id}>
              <span className="prepare-step-no">{step.number}</span>
              <span className="stack"><b>{step.label}</b>{step.detail && <small className="muted">{step.detail}</small>}</span>
              <AxisChips step={step} />
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

export function PrepareOverview({ siteId, life, onOpenStep, onGo }) {
  const [data, setData] = useState({ loading: true, industry: null, overview: null, status: null, metrics: null, strategy: null, review: null, research: null });
  const generation = useRef(0);
  const load = useCallback(async () => {
    const gen = ++generation.current;
    setData((cur) => ({ ...cur, loading: true, error: null }));
    const [industry, overview, status, metrics, strategy, research] = await Promise.all([
      unwrap(api.industry.summary()).catch(() => null),
      siteId ? unwrap(api.foundation.overview(siteId)).catch(() => null) : Promise.resolve(null),
      siteId ? unwrap(api.foundation.status(siteId)).catch(() => null) : Promise.resolve(null),
      siteId ? unwrap(api.foundation.metrics(siteId)).catch(() => null) : Promise.resolve(null),
      siteId ? unwrap(api.foundation.strategy(siteId)).catch(() => null) : Promise.resolve(null),
      siteId ? unwrap(api.marketResearch.overview(siteId)).catch(() => null) : Promise.resolve(null),
    ]);
    const review = siteId && status?.run_ref
      ? await unwrap(api.foundation.review(siteId, status.run_ref, { category: 'all', queueOnly: true, page: 1 })).catch(() => null)
      : null;
    if (gen !== generation.current) return;
    setData({ loading: false, industry, overview, status, metrics, strategy, review, research, error: null });
  }, [siteId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => api.onEvent((event) => {
    if ((event.type === 'foundation.progress' && event.siteId === siteId) || event.type === 'industry.progress' || (event.type === 'marketResearch.progress' && event.step === null)) load();
  }), [siteId, load]);

  const sites = Array.isArray(data.industry?.sites) ? data.industry.sites : [];
  const selectedSite = sites.find((row) => Number(row.site_id) === Number(siteId)) || null;
  const clusterDirection = data.industry?.cluster_direction || {};
  const pendingDirectionSites = Array.isArray(data.status?.strategy_init?.cluster_direction_pending_sites)
    ? data.status.strategy_init.cluster_direction_pending_sites
    : Array.isArray(clusterDirection.pending_sites) ? clusterDirection.pending_sites : sites.filter((row) => row.direction_status !== 'confirmed' || row.criteria_status !== 'confirmed');
  const directionReady = data.industry ? clusterDirection.ready === true || (sites.length > 0 && pendingDirectionSites.length === 0) : null;
  const directionTotal = n(clusterDirection.total_sites) ?? sites.length;
  const directionConfirmed = n(clusterDirection.confirmed_count) ?? Math.max(0, directionTotal - pendingDirectionSites.length);
  const blockedReason = data.status?.strategy_init?.blocked_reason || null;
  const steps = prepareSteps({ life, status: data.status, site: selectedSite, research: data.research, directionReady });
  const reviews = reviewItems(steps);
  const coverage = data.status?.coverage || {};
  const roles = data.overview?.inventory_roles || data.overview?.role_breakdown || {};
  const nodes = Array.isArray(data.industry?.skill_catalog?.nodes) ? data.industry.skill_catalog.nodes : [];
  const coverageNodes = Array.isArray(data.metrics?.node_coverage?.nodes) ? data.metrics.node_coverage.nodes.filter((row) => row.applicable !== false) : [];
  const activeStrategy = data.strategy?.active?.body || null;
  const directions = Array.isArray(activeStrategy?.directions) ? activeStrategy.directions : [];
  const queueRows = data.review?.queues ? Object.values(data.review.queues) : [];
  const pendingOwner = queueRows.length ? queueRows.reduce((sum, queue) => sum + (n(queue?.pending_owner) || 0), 0) : null;
  const totalKeywords = n(data.overview?.inventory_total) ?? n(roles?.total);
  const applied = n(coverage?.by_state?.applied) ?? n(data.status?.apply_report?.applied);
  const completed = !!(life.growthReady && directionReady);
  const nextStep = steps.find((step) => !step.ready && !step.advisory) || steps.find((step) => !step.ready);
  const numericCoverages = coverageNodes.map((node) => n(node.coverage)).filter((value) => value != null);
  const averageCoverage = numericCoverages.length
    ? Math.round(numericCoverages.reduce((sum, value) => sum + (value <= 1 ? value * 100 : value), 0) / numericCoverages.length)
    : null;

  const guidance = useMemo(() => {
    if (completed) return { title: 'Prepare đã hoàn thành', body: 'Website Ready. Có thể tiếp tục sang Plan & Produce.', action: 'Mở Plans', go: () => onGo('plans') };
    if (pendingOwner > 0 && life.foundationUnlocked) return { title: `${pendingOwner} quyết định cần Owner`, body: 'Mở Manager Review, xử lý phần thực sự cần quyết định rồi Apply và Verify.', action: 'Mở Keyword Foundation', go: () => onOpenStep('foundation') };
    return { title: `Tiếp tục: ${nextStep?.label || 'Prepare'}`, body: life.banner?.body || 'Hoàn tất bước đang chờ để tiếp tục workflow.', action: 'Mở bước cần làm', go: () => onOpenStep(nextStep?.id || 'industry') };
  }, [completed, pendingOwner, life, nextStep, onGo, onOpenStep]);

  return (
    <div className="prepare-overview stack" data-prepare-overview="1">
      <PrepareGroups steps={steps} onOpenStep={onOpenStep} />
      {!data.loading && reviews.length > 0 && (
        <div className="banner small stack" data-prepare-reviews={reviews.length}>
          <b>Cần Owner xem lại (không chặn các bước khác)</b>
          {reviews.map((step) => <div key={step.id} className="row between wrap"><span>{step.label}: {[AXIS_LABEL.review[step.review], AXIS_LABEL.freshness[step.freshness]].filter(Boolean).join(' · ')}{(step.depends_on_gaps || []).length ? ` · dựa vào ${step.depends_on_gaps.length} khoảng trống bằng chứng` : ''}</span><button type="button" onClick={() => onOpenStep(step.id)}>Mở</button></div>)}
        </div>
      )}

      {data.loading && <div className="card skeleton">Đang tổng hợp kết quả Prepare…</div>}
      {!data.loading && !directionReady && directionTotal > 0 && <div className="banner warn small" data-prepare-direction-pending="1"><b>Định hướng toàn cụm: {directionConfirmed}/{directionTotal} website đã xác nhận.</b><div>Master Strategy mới đang bị chặn ({blockedReason || 'cluster_website_direction_required'}). Còn cần xác nhận: {pendingDirectionSites.map((site) => `${site.domain || site.site_id} (${site.direction_status || 'pending'} / ${site.criteria_status || 'pending'})`).join(', ')}.</div></div>}
      {!data.loading && <div className="prepare-dashboard">
        <section className="stack">
          <div className="card stack">
            <div className="row between wrap"><div><h2 className="prepare-section-title">Tổng quan kết quả Prepare</h2><span className="muted small">Dữ liệu thực từ Industry Context, Master Strategy và Keyword Foundation.</span></div><StatusPill ready={completed} pending={!completed} /></div>
            <div className="prepare-kpis">
              <Kpi label="Tổng Keyword" value={totalKeywords} hint={coverage.inventory_total != null ? `${coverage.evaluated || 0}/${coverage.inventory_total} đã đánh giá` : null} tone="green" />
              <Kpi label="Đã Apply" value={applied} hint="Kết quả chính thức" tone="blue" />
              <Kpi label="Skill Node" value={data.industry?.skill_catalog?.node_count ?? nodes.length} hint="Industry Catalog" tone="purple" />
              <Kpi label="Chờ Owner" value={pendingOwner} hint={pendingOwner == null ? 'Review queue chưa khả dụng' : 'Không gồm quyết định tự động'} tone={pendingOwner ? 'amber' : 'green'} />
              <Kpi label="Coverage" value={averageCoverage == null ? '—' : `${averageCoverage}%`} hint={data.metrics?.node_coverage?.available === false ? 'Chưa đủ dữ liệu chính thức' : 'Trung bình Skill Mapping chính thức'} tone="violet" />
            </div>
          </div>

          <div className="prepare-grid-two">
            <div className="card stack"><b>Phân tích ngành</b><span className="muted small">Catalog Topic và Idea theo Skill Node đang dùng.</span><KnowledgeStructureChart nodes={nodes} /></div>
            <div className="card stack"><b>Phân bố Keyword</b><span className="muted small">Theo vai trò Focus/Anchor từ inventory hiện tại.</span><DistributionBars roles={roles} /></div>
          </div>

          <div className="prepare-grid-two">
            <div className="card stack">
              <b>Skill Mapping & Coverage</b>
              {coverageNodes.length ? <div className="prepare-skill-list">{coverageNodes.map((node) => <div key={node.node_id}><span title={node.name || node.node_id}>{node.name || node.node_id}</span><b>{node.coverage == null ? '—' : `${Math.round(Number(node.coverage) * (Number(node.coverage) <= 1 ? 100 : 1))}%`}</b></div>)}</div> : <div className="muted small">Chưa có Skill Mapping chính thức; Survey Preview vẫn nằm trong Keyword Foundation.</div>}
            </div>
            <div className="card stack">
              <b>Năng lực nội dung sẵn sàng</b>
              {directions.length ? <div className="prepare-tags">{directions.map((item) => <span key={item.id || item.name}>{item.name || item.title || item.id}</span>)}</div> : <div className="muted small">Chưa có Master Strategy hiệu lực để tổng hợp năng lực nội dung.</div>}
              <button type="button" onClick={() => onGo('skills')}>Xem Skills & Knowledge</button>
            </div>
          </div>
        </section>

        <aside className="stack">
          <div className={`card stack prepare-ready ${completed ? 'complete' : ''}`}>
            <b>Trạng thái Prepare</b><strong>{completed ? 'HOÀN THÀNH' : 'ĐANG THỰC HIỆN'}</strong>
            <div className="prepare-progress"><i style={{ width: `${Math.round((steps.filter((step) => step.ready).length / steps.length) * 100)}%` }} /></div>
            {completed && !directionReady && <div className="muted small">Website Ready và dữ liệu đã Apply được giữ nguyên; cần hoàn tất Direction toàn cụm trước khi Generate Master Strategy mới.</div>}
            {steps.map((step) => <div className="row between small" key={step.id}><span>{step.ready ? '✓' : step.open ? '◔' : '🔒'} {step.label}{step.id === 'website-strategy' && directionTotal > 0 ? ` (${directionConfirmed}/${directionTotal})` : ''}</span>{step.legacy ? <span className="pill pill-partial">CẦN CẬP NHẬT</span> : <span>{AXIS_LABEL.approval[step.approval]}{step.review && AXIS_LABEL.review[step.review] ? ` · ${AXIS_LABEL.review[step.review]}` : ''}</span>}</div>)}
          </div>
          <div className="card stack"><b>Tóm tắt định hướng & chiến lược</b><div><b>Website:</b> {selectedSite?.domain || data.overview?.site_ref || '—'}</div><div><b>Định hướng:</b> {selectedSite?.direction || 'Chưa xác nhận'}</div><div><b>Strategy:</b> {data.strategy?.active ? `v${data.strategy.active.version || data.strategy.active.revision || 'hiệu lực'}` : 'Chưa có bản hiệu lực'}</div><div><b>Chủ đề chiến lược:</b> {directions.length || 0}</div></div>
          <div className="card stack prepare-next"><b>{guidance.title}</b><span className="muted small">{guidance.body}</span><button className="primary" type="button" onClick={guidance.go}>{guidance.action} →</button></div>
          <div className="card stack"><b>Báo cáo & hướng dẫn</b><span className="muted small">Dùng các báo cáo hiện có; không tạo KPI hoặc biểu đồ giả.</span><button type="button" onClick={() => onGo('reports')}>Mở Reports</button></div>
        </aside>
      </div>}
    </div>
  );
}
