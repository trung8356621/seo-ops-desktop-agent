import React, { useState } from 'react';
import { api, unwrap, useResource } from './data';
import { Card, LoadState, day } from './ui';
import { cycleOf, openState } from './model.mjs';
import { FILTERS, NEED, PARTS, PLAN, agentJobs, clusterNumbers, dataNotices, decisions, goOf, headline, impactText, planGo, sharedFreshness, siteRows, unchangedReport } from './overviewModel.mjs';
import { factsReady } from './factsModel.mjs';
import { useKeepScroll, useView } from './industryUi';
import { keywordStoreService } from './keywordStoreService';
import { Begin } from './BusinessFacts';
import './overview.css';

/**
 * 00 · Tổng quan: the screen a Manager runs Prepare from, in the order of the questions: can the cluster be planned,
 * what waits for a decision, where each website stands, what an agent can prepare, which data is old and what it changes
 * for the next plan. Read only: every button opens the screen where the work is done.
 * The rules are in overviewModel.mjs. Filter, cluster and scroll position stay when the person comes back.
 */
export function Overview({ ctx }) {
  const { ws, cluster, go, sources } = ctx;
  if (!cluster) {
    const waiting = sources.clusters.data == null;
    return (
      <>
        <div className="p2-title"><h2>Tổng quan</h2></div>
        {waiting ? <LoadState state={sources.clusters} what={sources.clusters.label} onRetry={sources.clusters.reload} testId="overview-clusters" /> : (
          <Card testId="no-cluster"><div className="p2-empty">{ws.rows.length ? `${ws.rows.length} website chưa thuộc cụm ngành nào. Gán cụm ở Kiến thức ngành để bắt đầu chuẩn bị.` : 'Kết nối chưa có website nào.'}</div>
            {ws.rows.length > 0 && <button type="button" className="p2-link" onClick={() => go('industry')} data-p2-go="industry">Mở Kiến thức ngành ›</button>}</Card>
        )}
      </>
    );
  }
  return <ClusterOverview key={cluster.key} ctx={ctx} />;
}

function ClusterOverview({ ctx }) {
  const { ws, cluster, go, sources } = ctx;
  const audit = useResource('prep:audit', () => unwrap(api.planning.prepareAudit()));
  const facts = useResource('bf:facts', () => unwrap(api.industry.facts()));
  const keywords = useResource('kws:overview', keywordStoreService.overview);
  const [view, setViewState] = useView(`ov:${cluster.key}`, { filter: 'all' });
  const host = useKeepScroll(`ov:${cluster.key}`, true);

  const factsData = factsReady(facts.data) ? facts.data : null;
  const { own, starts, load } = decisions(cluster, factsData);
  const rows = siteRows(cluster, audit, own);
  const jobs = agentJobs({ cluster, rows, starts, facts: factsData, keywords: keywords.data });
  const open = ([module, screen, params]) => go(module, screen || 'main', params || {});
  const cyc = cycleOf(cluster);

  return (
    <div ref={host} className="ov" data-p2-overview={cluster.key}>
      <div className="p2-title">
        <div>
          <h2>{cluster.name}</h2>
          <div className="p2-sub" data-p2-cycle={cyc.load || cyc.current || 'done'}>
            <span>Kỳ chuẩn bị hiện tại: {cyc.load ? (cyc.load === 'loading' ? 'đang tải' : 'chưa đọc đủ dữ liệu') : `${cyc.current ? `đang ở ${cyc.currentLabel.toLowerCase()}` : 'đã hoàn tất'} (${cyc.doneCount}/${cyc.steps.length} bước)`}</span>
          </div>
        </div>
      </div>

      <Status rows={rows} audit={audit} own={own} load={load} jobs={jobs} filter={view.filter} onFilter={(filter) => setViewState({ filter })} />
      <Decisions own={own} load={load} open={open} />
      <Matrix rows={rows} facts={factsData} filter={view.filter} onFilter={(filter) => setViewState({ filter })} open={open} />
      <div className="p2-grid2">
        <AgentWork jobs={jobs} checking={audit.status === 'loading' && !audit.data} open={open} />
        <DataState rows={rows} audit={audit} fresh={sharedFreshness(cluster, sources.clusters.data, sources.research.data)} cluster={cluster} open={open} />
      </div>
      {ws.unassigned.length > 0 && <div className="p2-note" data-p2-unassigned={ws.unassigned.length}>{ws.unassigned.length} website chưa thuộc cụm ngành. <button type="button" className="p2-link" onClick={() => go('sites')}>Xem</button></div>}
    </div>
  );
}

/** 1 · The answer for the whole cluster, and its numbers as filters of the table. A number not known yet is "—". */
function Status({ rows, audit, own, load, jobs, filter, onFilter }) {
  const h = headline(rows, audit);
  const n = clusterNumbers(rows);
  const tile = (id, label, value, on = null) => (
    <button type="button" className={`ov-tile${on && filter === on ? ' on' : ''}`} onClick={() => { if (on) onFilter(filter === on ? 'all' : on); const t = document.querySelector(`[data-p2-card="${on ? 'overview-matrix' : id === 'decisions' ? 'owner-tasks' : 'agent-work'}"]`); if (t) t.scrollIntoView({ block: 'nearest' }); }} data-ov-tile={id} data-value={value == null ? '' : value}>
      <b>{value == null ? '—' : value}</b><span>{label}</span>
    </button>
  );
  return (
    <section className={`p2-card ov-status ${h.tone}`} data-p2-card="overview-status" data-ov-ready={n.ready == null ? '' : n.ready}>
      <div className="ov-head">
        <h3>{h.title}</h3>
        {h.text && <p>{h.text}</p>}
        {audit.status === 'error' && !audit.data && <button type="button" className="p2-link" onClick={audit.reload} data-p2-retry="audit">Thử lại</button>}
      </div>
      <div className="ov-tiles">
        {tile('incomplete', 'website còn thiếu', n.incomplete, 'incomplete')}
        {tile('review', 'website nên cập nhật', n.review, 'review')}
        {tile('unread', 'website chưa đọc được', n.unread, 'unread')}
        {tile('decisions', 'việc cần bạn quyết định', load && !own.length ? null : own.length)}
        {tile('agent', 'việc Agent có thể làm', n.known ? jobs.length : null)}
      </div>
    </section>
  );
}

/** 2 · Only what a person has to decide. */
const ICON = { research: '!', direction: '⇄', strategy: '◎', keywords: '≡', facts: '✓' };
function Decisions({ own, load, open }) {
  return (
    <Card title="Việc cần bạn quyết định" count={load && !own.length ? null : own.length} testId="owner-tasks">
      {own.length === 0 ? (load
        ? <div className="p2-empty" data-p2-tasks-load={load}>{load === 'loading' ? 'Đang tải…' : 'Chưa đọc đủ dữ liệu để biết việc cần bạn quyết định.'}</div>
        : <div className="p2-empty" data-p2-tasks-empty="1">Không có việc nào cần bạn quyết định lúc này.</div>) : (
        <div className="p2-tasks">
          {own.map((t) => (
            <div key={t.id} className="p2-task" data-p2-task={t.id} data-p2-task-step={t.step}>
              <div className={`p2-task-icon${t.step === 'research' ? ' warn' : ''}`}>{ICON[t.step]}</div>
              <div className="p2-task-text"><b>{t.title}</b><span>{t.text}</span></div>
              <button type="button" className="p2-btn" onClick={() => open([moduleOf(t.go.module), t.go.screen, t.go.params || (t.go.siteId != null ? { siteId: t.go.siteId } : {})])} data-p2-task-go={t.id}>{t.action}<span className="p2-arrow">→</span></button>
            </div>
          ))}
          {load && <div className="p2-note" data-p2-tasks-more={load}>{load === 'loading' ? 'Đang tải thêm…' : 'Có thể còn việc khác: chưa đọc đủ dữ liệu.'}</div>}
        </div>
      )}
    </Card>
  );
}

/** 3 · Every website and every part. A state opens the screen where it is worked on. */
function Matrix({ rows, facts, filter, onFilter, open }) {
  const on = FILTERS.find((f) => f.id === filter) || FILTERS[0];
  const shown = rows.filter(on.test);
  const counted = !rows.some((r) => ['loading', 'unknown'].includes(r.plan));
  const businessOf = (id) => ((facts && facts.businesses) || []).find((b) => (b.site_ids || []).map(Number).includes(Number(id))) || null;
  return (
    <Card title="Tình trạng từng website" testId="overview-matrix">
      <div className="ov-filters" role="group" aria-label="Lọc website">
        {FILTERS.map((f) => <button key={f.id} type="button" className={`ov-filter${on.id === f.id ? ' on' : ''}`} aria-pressed={on.id === f.id} onClick={() => onFilter(f.id)} data-ov-filter={f.id}>{f.label}{(f.id === 'all' || counted) && <em>{rows.filter(f.test).length}</em>}</button>)}
      </div>
      {!shown.length ? <div className="p2-empty" data-ov-empty={on.id}>{counted || on.id === 'all' ? `Không có website nào ở mục "${on.label}".` : 'Đang kiểm tra…'} <button type="button" className="p2-link" onClick={() => onFilter('all')}>Xem tất cả</button></div> : (
        <div className="ov-scroll">
          <table className="ov-table" data-p2-table="overview">
            <thead><tr><th>Website</th>{PARTS.map((p) => <th key={p.id}>{p.label}<small>{NEED[p.need]}</small></th>)}<th>Lập kế hoạch</th></tr></thead>
            <tbody>{shown.map((r) => {
              const biz = businessOf(r.site_id);
              return (
                <tr key={r.site_id} data-ov-site={r.site_id} data-plan={r.plan}>
                  <td><button type="button" className="ov-site" onClick={() => open(['sites', 'site', { siteId: r.site_id }])} data-ov-open="site">{r.domain}</button></td>
                  {PARTS.map((p) => <td key={p.id}><State c={r.cells[p.id]} what={`${p.label}, ${r.domain}`} onClick={() => open(goOf(p.id, r, { business: biz && biz.key }))} id={p.id} /></td>)}
                  <td><State c={{ ...PLAN[r.plan], state: r.plan, text: r.lacks.length ? `Còn thiếu: ${r.lacks.join(', ')}` : null }} what={`Lập kế hoạch, ${r.domain}`} onClick={() => open(planGo(r))} id="plan" /></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      <p className="ov-foot">Chỉ các phần ghi Bắt buộc mới quyết định việc lập kế hoạch. Bấm vào trạng thái để mở nơi xử lý.</p>
    </Card>
  );
}
const State = ({ c, what, onClick, id }) => <button type="button" className={`ov-state ${c.tone}`} title={c.text || undefined} aria-label={`${what}: ${c.label}`} onClick={onClick} data-ov-cell={id} data-state={c.state}>{c.label}</button>;

/** 4 · What an agent can prepare. The button opens its screen; the person starts it there. */
function AgentWork({ jobs, checking, open }) {
  return (
    <Card title="Việc Agent có thể làm giúp" testId="agent-work">
      {!jobs.length && <div className="p2-empty">{checking ? 'Đang kiểm tra…' : 'Hiện không có việc nào cần Agent chuẩn bị.'}</div>}
      {jobs.map((j) => (
        <div key={j.id} className="ov-job" data-ov-job={j.id}>
          <b>{j.title}</b><span>{j.text}</span>
          {j.id === 'facts' ? <Begin open={(tab, key) => open(['overview', 'facts', { tab, key }])} /> : <div className="ov-links">{j.sites ? j.sites.map((s) => <button key={s.site_id} type="button" className="p2-link" onClick={() => open([j.go[0], j.go[1], { siteId: s.site_id }])} data-ov-job-site={s.site_id}>{s.domain}{s.count ? ` (${s.count.toLocaleString('vi-VN')} từ)` : ''} ›</button>)
            : <button type="button" className="p2-link" onClick={() => open(j.go)} data-ov-job-go={j.id}>{j.action} ›</button>}</div>}
        </div>
      ))}
      {jobs.length > 0 && <p className="ov-foot">Chưa việc nào tự chạy. Bạn bấm chạy ở màn mở ra, kết quả chờ bạn duyệt.</p>}
    </Card>
  );
}

/** 5 · How old the data is, and what that means for the next plan. */
function DataState({ rows, audit, fresh, cluster, open }) {
  const same = unchangedReport(cluster);
  const r = cluster.research;
  const list = dataNotices(rows);
  const soon = (d) => d && Date.parse(d) - Date.now() < 30 * 86400000;
  const line = (id, label, f, attrs = {}) => <div className="ov-fresh" data-ov-fresh={id} {...attrs}><span>{label}</span><b className={f && soon(f.until) ? 'warn' : ''}>{!f ? 'Chưa đọc được' : f.until ? `Dùng được đến ${day(f.until)}` : f.at ? `Duyệt ngày ${day(f.at)}` : 'Chưa có'}</b></div>;
  const at = audit.data && audit.data.checked_at ? new Date(audit.data.checked_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <Card title="Dữ liệu và kế hoạch tiếp theo" testId="data-state" link={{ label: audit.status === 'loading' ? 'Đang kiểm tra' : 'Kiểm tra lại', onClick: audit.reload, disabled: audit.status === 'loading', testId: 'recheck' }}>
      {audit.status === 'error' && <div className="ov-err" data-ov-audit-error={audit.kind || ''}>{audit.kind === 'rate_limited' ? 'SEO-OPS đang giới hạn số lượt gọi, chưa kiểm tra được.' : audit.data ? 'Chưa kiểm tra lại được. Đang hiện kết quả lần trước.' : 'Chưa kiểm tra được trạng thái Prepare trên SEO-OPS.'}</div>}
      {line('knowledge', 'Kiến thức ngành', fresh.knowledge)}
      {line('research', 'Nghiên cứu thị trường', cluster.researchLoad ? null : fresh.research, { 'data-p2-research-state': cluster.researchLoad || (r && r.current_snapshot ? 'approved' : 'none') })}
      {!cluster.researchLoad && r && openState(r.open_session) === 'editing' && <p className="ov-foot next" data-ov-editing="research">Có bản sửa đang mở, chưa thay đổi gì nên chưa cần duyệt.</p>}
      {same && <div className="ov-notice info" data-ov-notice="research-unchanged"><b>Báo cáo nghiên cứu mới không có phát hiện nào thay đổi</b><span>Báo cáo đang dùng vẫn giữ hiệu lực. Không có gì cần bạn quyết định.</span><button type="button" className="p2-link" onClick={() => open(['market-research'])}>Xem báo cáo ›</button></div>}
      {list.map((n) => <Notice key={n.id} n={n} rows={rows} open={open} />)}
      {audit.data && !list.length && <div className="p2-empty">Không có thay đổi nào ảnh hưởng kế hoạch tiếp theo.</div>}
      {at && <p className="ov-foot">Kiểm tra lúc {at}.</p>}
    </Card>
  );
}

function Notice({ n, rows, open }) {
  const [impact, setImpact] = useState(null);
  const see = async () => {
    setImpact({ busy: true });
    const out = [];
    for (const s of n.sites) out.push(await unwrap(api.planning.prepareImpact(s.site_id, n.part)).then((r) => ({ ...s, text: impactText(r) }), () => ({ ...s, text: 'Chưa xem được.' })));
    setImpact({ rows: out });
  };
  return (
    <div className={`ov-notice ${n.kind}`} data-ov-notice={n.id} data-kind={n.kind}>
      <b>{n.title}</b>
      <span>{n.effect}</span>
      <div className="ov-links">{n.sites.map((s) => { const r = rows.find((x) => x.site_id === s.site_id); return <button key={s.site_id} type="button" className="p2-link" title={s.text} onClick={() => open(n.part ? goOf(n.part, r) : ['sites', 'site', { siteId: s.site_id }])} data-ov-notice-site={s.site_id}>{s.domain} ›</button>; })}</div>
      {n.part && ['review', 'blocking'].includes(n.kind) && n.part !== 'business_facts' && !impact && <button type="button" className="ov-more" onClick={see} data-ov-impact={n.id}>Xem kế hoạch đang chạy có bị ảnh hưởng không</button>}
      {impact && <ul className="ov-impact" data-ov-impact-of={n.id}>{impact.busy ? <li>Đang xem…</li> : impact.rows.map((x) => <li key={x.site_id}><b>{x.domain}</b> {x.text}</li>)}</ul>}
    </div>
  );
}

/** Model step ids → module ids. */
export function moduleOf(m) {
  return { research: 'market-research', direction: 'website-strategy', strategy: 'master-strategy', keywords: 'foundation', industry: 'industry', sites: 'sites' }[m] || m;
}
