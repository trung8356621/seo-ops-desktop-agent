import React, { useMemo, useState } from 'react';
import { num } from './shared';
import { PlanFlow, useIdeaJobs } from './PlanFlow';
import { mixText, websiteRows } from './plan-flow.mjs';

/**
 * Kế hoạch theo website: one row per website of the overview plan, opened in place. Each website shows only its own
 * items (by the item's site_id), whatever website is selected elsewhere in the app.
 */
export function WebsitePlans({ transport, plans, error, reload, sites, workPlan, provider, language, readOnly, locked, onIdeasChanged, assignNote }) {
  const [open, setOpen] = useState(null);
  const refreshAll = async () => { await reload(); onIdeasChanged && onIdeasChanged(); };
  const { jobs, refresh } = useIdeaJobs(transport, refreshAll);
  const rows = useMemo(() => websiteRows(plans, sites, workPlan), [plans, sites, workPlan]);
  if (!plans) return <section className="card stack" data-section="websites"><h3>Kế hoạch theo website</h3>{error ? <div className="banner warn row between"><span>{error}</span><button onClick={reload}>Thử lại</button></div> : <div className="muted">Đang tải kế hoạch từng website…</div>}</section>;
  return (
    <section className="card stack" data-section="websites">
      <h3>Kế hoạch theo website ({rows.length})</h3>
      <div className="muted small">Mở một website để xem cụm chủ đề, tạo và duyệt Content Ideas của riêng website đó.</div>
      {error && <div className="banner warn row between"><span>{error}</span><button onClick={reload}>Thử lại</button></div>}
      {rows.map((r) => {
        const isOpen = open === r.siteId;
        const running = jobs.some((j) => j.status === 'running' && Number(j.siteId) === Number(r.siteId));
        const s = r.stages;
        return (
          <div key={r.siteId} className="pl-child stack" data-website={r.siteId}>
            <button className="pf-site" aria-expanded={isOpen} data-act="website-open" onClick={() => setOpen(isOpen ? null : r.siteId)}>
              <b>{isOpen ? '▾' : '▸'} {r.domain}</b>
              <span>{num(r.new)} viết mới · {num(r.rewrite)} viết lại</span>
              <span className="muted small">{r.mix && r.stages.active > 0 ? mixText(r.mix) + ' · ' : ''}{num(r.clusters)} cụm chủ đề{workPlan ? ' · P1 ' + r.p1 + ' · P2 ' + r.p2 + ' · P3 ' + r.p3 : ''}</span>
              <span className={'pill ' + (running || s.review ? 'pill-partial' : s.active && s.approved + s.handed === s.active ? 'pill-ok' : '')} data-field="website-ideas">
                {running ? 'Agent đang tạo Ideas' : s.ideas === 0 ? 'Chưa có Idea' : (s.approved + s.handed) + '/' + s.active + ' Idea đã duyệt' + (s.review ? ' · ' + s.review + ' chờ duyệt' : '')}
              </span>
            </button>
            {isOpen && (
              <PlanFlow transport={transport} plans={plans} siteId={r.siteId} sites={sites} provider={provider} language={language} workPlan={workPlan}
                readOnly={readOnly} locked={locked} jobs={jobs} refreshJobs={refresh} reload={refreshAll}
                handoff={({ counts }) => (
                  <>
                    <div className="pl-facts">
                      <div><span className="muted small">Idea đã duyệt</span><b>{counts.approved}</b></div>
                      <div><span className="muted small">Chờ duyệt</span><b>{counts.review}</b></div>
                      <div><span className="muted small">Chưa có Idea</span><b>{counts.missing}</b></div>
                      <div><span className="muted small">Đã giao</span><b>{counts.handed}</b></div>
                    </div>
                    <div className="muted">{assignNote}</div>
                  </>
                )} />
            )}
          </div>
        );
      })}
    </section>
  );
}
