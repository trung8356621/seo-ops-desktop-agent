import React from 'react';
import { Card, Donut, LoadState, Segments, Stat, day } from './ui';
import { CLAIMS, assetBars, claimStats, cycleOf, findingsOf, ownerTasks } from './model.mjs';
import { researchRef, useSession } from './PrepareShell';

/**
 * 00 · Tổng quan. What exists, what the agent did, what the Owner does next, which website has a problem.
 * One task area for every decision; statistics open the matching detail and filter.
 */
export function Overview({ ctx }) {
  const { ws, cluster, go } = ctx;
  const ref = researchRef(cluster);
  const sess = useSession(ref);
  if (!cluster) {
    return (
      <>
        <div className="p2-title"><h2>Tổng quan</h2></div>
        <Card testId="no-cluster"><div className="p2-empty">{ws.rows.length ? `${ws.rows.length} website chưa thuộc cụm ngành nào. Gán cụm ở Kiến thức ngành để bắt đầu chuẩn bị.` : 'Kết nối chưa có website nào.'}</div>
          {ws.rows.length > 0 && <button type="button" className="p2-link" onClick={() => go('industry')} data-p2-go="industry">Mở Kiến thức ngành ›</button>}</Card>
      </>
    );
  }
  const findings = sess.data ? findingsOf(sess.data) : null;
  const stats = findings ? claimStats(findings) : null;
  const tasks = ownerTasks(cluster, { findings: stats ? stats.total : null });
  const bars = assetBars(cluster);
  const cyc = cycleOf(cluster);
  const r = cluster.research || {};
  const snap = r.current_snapshot;
  const indAsset = cluster.assets.industry;
  const catRev = cluster.summary && cluster.summary.skill_catalog ? cluster.summary.skill_catalog.revision : null;
  const researchDate = (sess.data && sess.data.result && sess.data.result.research_date) || (snap && snap.research_date) || null;

  return (
    <div className="p2-stack" style={{ display: 'contents' }} data-p2-overview={cluster.key}>
      <div className="p2-title">
        <div>
          <h2>{cluster.name}</h2>
          <div className="p2-sub" data-p2-cycle={cyc.current || 'done'}>
            <span>Kỳ chuẩn bị hiện tại: {cyc.current ? `đang ở ${cyc.currentLabel.toLowerCase()}` : 'đã hoàn tất'} ({cyc.doneCount}/{cyc.steps.length} bước)</span>
          </div>
        </div>
        <button type="button" className="p2-industry-link" onClick={() => go('industry')} data-p2-go="industry">
          Kiến thức ngành{indAsset && indAsset.effective ? (catRev != null ? ` · v${catRev}` : ' · đang dùng') : indAsset && indAsset.load === 'failed' ? ' · không đọc được' : ' · chưa hoàn tất'} ›
        </button>
      </div>

      <Card title={<>Việc cần bạn xem</>} count={tasks.length} testId="owner-tasks">
        {tasks.length === 0 ? <div className="p2-empty" data-p2-tasks-empty="1">Không có việc nào cần bạn quyết định lúc này.</div> : (
          <div className="p2-tasks">
            {tasks.map((t) => (
              <div key={t.id} className="p2-task" data-p2-task={t.id} data-p2-task-step={t.step}>
                <div className={`p2-task-icon${t.step === 'research' ? ' warn' : ''}`}>{t.step === 'research' ? '!' : t.step === 'direction' ? '⇄' : t.step === 'strategy' ? '◎' : '≡'}</div>
                <div className="p2-task-text"><b>{t.title}</b><span>{t.text}</span></div>
                <button type="button" className="p2-btn" onClick={() => go(moduleOf(t.go.module), t.go.screen, t.go.siteId != null ? { siteId: t.go.siteId } : {})} data-p2-task-go={t.id}>{t.action}<span className="p2-arrow">→</span></button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="p2-grid2">
        <Card title="Nghiên cứu thị trường" testId="overview-research" link={researchDate ? { label: day(researchDate), onClick: () => go('market-research'), testId: 'research-date' } : null}>
          {ref && sess.status !== 'ready' && !sess.data && <LoadState state={sess.status === 'error' ? sess : { status: 'loading' }} what="kết quả nghiên cứu" onRetry={sess.reload} testId="overview-session" />}
          {!ref && <div className="p2-empty" data-p2-research-none="1">Cụm chưa có phiên nghiên cứu nào.</div>}
          {stats && stats.total > 0 && (
            <div className="p2-donut-wrap">
              <Donut parts={CLAIMS.map((c) => ({ key: c.key, value: stats.by[c.key], color: c.color }))} total={stats.total} label="phát hiện" />
              <div className="p2-stats">
                {CLAIMS.map((c) => <Stat key={c.key} label={c.label} value={stats.by[c.key]} swatch={c.color} onClick={() => go('market-research', 'list', { claim: c.key })} testId={`claim-${c.key}`} />)}
              </div>
            </div>
          )}
          {stats && stats.total === 0 && <div className="p2-empty">Phiên nghiên cứu chưa có phát hiện.</div>}
          <div className="p2-card-foot">
            <span data-p2-research-state={snap ? 'approved' : 'none'}>{snap ? `Báo cáo đã duyệt v${snap.version ?? ''}${snap.approved_at ? ` · ${day(snap.approved_at)}` : ''}` : 'Chưa có báo cáo được duyệt'}</span>
            <button type="button" className="p2-link" onClick={() => go('market-research', 'history')} data-p2-go="research-history">Xem lịch sử ›</button>
          </div>
        </Card>

        <Card title={`Tình trạng ${bars.total} website`} testId="overview-sites" link={{ label: 'Xem từng website', onClick: () => go('sites'), testId: 'sites' }}>
          <div className="p2-stats">
            <Stat label="Định hướng đã xác nhận" value={bars.direction} display={`${bars.direction}/${bars.total}`} bar={<Segments value={bars.direction} total={bars.total} />} onClick={() => go('website-strategy')} testId="bar-direction" />
            <Stat label="Chiến lược đang dùng" value={bars.strategy} display={`${bars.strategy}/${bars.total}`} bar={<Segments value={bars.strategy} total={bars.total} />} onClick={() => go('sites', 'main', { filter: 'strategy' })} testId="bar-strategy" />
            <Stat label="Kho từ khóa đã áp dụng" value={bars.keywords} display={`${bars.keywords}/${bars.total}`} bar={<Segments value={bars.keywords} total={bars.total} />} onClick={() => go('sites', 'main', { filter: 'keywords' })} testId="bar-keywords" />
          </div>
          {(bars.strategy > 0 || bars.keywords > 0) && bars.direction < bars.total && (
            <div className="p2-card-foot" data-p2-old-assets="1"><span>Chiến lược và kho từ khóa cũ vẫn có hiệu lực khi định hướng mới còn ở bản nháp.</span></div>
          )}
        </Card>
      </div>
      {(ws.errors.industry || ws.errors.research || ws.owner.unavailable > 0) && (
        <div className="p2-note" data-p2-partial="1">Một phần dữ liệu chưa tải được{ws.owner.unavailable ? ` (${ws.owner.unavailable} website)` : ''}. <button type="button" className="p2-link" onClick={ctx.reloadWorkspace} data-p2-retry="workspace-partial">Thử lại</button></div>
      )}
      {ws.unassigned.length > 0 && <div className="p2-note" data-p2-unassigned={ws.unassigned.length}>{ws.unassigned.length} website chưa thuộc cụm ngành. <button type="button" className="p2-link" onClick={() => go('sites')}>Xem</button></div>}
    </div>
  );
}

/** Model step ids → module ids. */
export function moduleOf(m) {
  return { research: 'market-research', direction: 'website-strategy', strategy: 'master-strategy', keywords: 'foundation', industry: 'industry', sites: 'sites' }[m] || m;
}
