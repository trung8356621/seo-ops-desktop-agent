import React, { useMemo, useState } from 'react';
import { Chart } from '../output/Chart';
import { fmtDay } from './seo-intelligence.mjs';
import { countStages, itemsOf } from './plan-flow.mjs';
import { TREND, actionList, adjustments, allocationRows, capacityNow, consistency, handedOver, horizon, insights, noteText, pct, siteDetail, siteTrends } from './master-dashboard.mjs';
import { Bar, MonthlyChart, monthLabel, num, siteLabel } from './shared';

const goTo = (section) => {
  const el = document.querySelector('[data-section="' + section + '"]');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
};
const span = (months) => (months.length ? monthLabel(months[0]) + ' – ' + monthLabel(months.at(-1)) : '');
/** Server times of a session are UTC without a zone. */
const localDay = (value, timeZone) => {
  const d = value ? new Date(String(value).replace(' ', 'T') + (/(Z|[+-]\d\d:?\d\d)$/.test(value) ? '' : 'Z')) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('vi-VN', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
};

/**
 * Manager dashboard of the plan that waits for approval: what needs a decision, where the websites stand, the Agent's
 * main points, the allocation and the way to the Ideas. Everything is derived from data the tab already loaded.
 */
export function PlanDashboard({ board, sites, gsc, plans, workPlan, ineligible, exportButton, adjustButton, editBar, weights, setWeight }) {
  const domainOf = useMemo(() => (id) => ((sites || []).some((s) => Number(s.id) === Number(id)) ? siteLabel(sites, id) : null), [sites]);
  const rows = useMemo(() => allocationRows(board, plans, workPlan), [board, plans, workPlan]);
  const trends = useMemo(() => siteTrends(gsc, (board.allocation_rows || []).map((r) => r.site_id)), [gsc, board]);
  const adj = useMemo(() => adjustments(board.session), [board]);
  const ctx = { board, rows, trends, plans, workPlan, domainOf: (id) => domainOf(id) || 'Website ' + id };
  const analysed = adj.analysis ? localDay(adj.analysis.created_at, board.timezone) : null;
  const shared = { ...ctx, sites, adj, analysed };
  return (
    <>
      <Summary {...shared} ineligible={ineligible} exportButton={exportButton} />
      <Status {...shared} loading={gsc == null} />
      <Insights {...shared} />
      <Strategy {...shared} />
      <Allocation {...shared} adjustButton={adjustButton} editBar={editBar} weights={weights} setWeight={setWeight} />
      <ChildPlans {...shared} readOnly={ineligible} />
    </>
  );
}

const LEVEL = { danger: ['Gấp', 'pill-danger'], warn: ['Cần xem', 'pill-partial'], info: ['Việc tiếp theo', ''] };

function Summary({ board, rows, trends, plans, workPlan, domainOf, ineligible, exportButton }) {
  const s = board.summary || {};
  const cap = capacityNow(board);
  const t = workPlan && workPlan.totals;
  const sum = (k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  const typed = rows.length > 0 && rows.every((r) => r.articles != null);
  const handed = handedOver(workPlan, plans);
  const actions = ineligible ? [] : actionList({ board, rows, trends, plans, workPlan, domainOf });
  const checks = consistency({ board, rows, trends, plans, workPlan, domainOf });
  const bad = checks.filter((c) => c.ok === false);
  return (
    <section className="card stack" data-section="summary">
      <div className="row between">
        <h3>{board.session.title}</h3>
        <span className="row">
          <span className={'pill ' + (ineligible ? 'pill-danger' : 'pill-partial')}>{ineligible ? 'Chưa đủ điều kiện triển khai' : 'Chờ Owner duyệt'} · phiên bản {board.session.revision}</span>
          {exportButton}
        </span>
      </div>
      <div className="pl-facts">
        <div data-field="target"><span className="muted small">Tổng bài · {board.session.period_start === board.session.period_end ? monthLabel(board.session.period_start) : monthLabel(board.session.period_start) + ' – ' + monthLabel(board.session.period_end)}</span><b>{num(s.target)}</b><span className="muted small">{num(s.scope_sites)} website</span></div>
        <div><span className="muted small">Viết mới / Viết lại</span><b>{num(s.new)} / {num(s.rewrite)}</b></div>
        {typed && <div data-field="content-mix"><span className="muted small">Bài viết / Sản phẩm</span><b>{num(sum('articles'))} / {num(sum('products'))}</b>{sum('other') > 0 && <span className="muted small">{num(sum('other'))} loại khác</span>}{handed.outside > 0 && <span className="muted small">Chưa gồm {num(handed.outside)} bài đã giao</span>}</div>}
        <div data-field="capacity"><span className="muted small">{cap.live ? 'Năng lực còn lại' : 'Năng lực lúc phân tích'}</span><b className={cap.value != null && cap.value < s.target - handed.total ? 'danger-text' : ''}>{num(cap.value)}</b>{cap.live && cap.value != null && <span className="muted small">Đã dùng {num(cap.used)}/{num(cap.total)} suất tháng {monthLabel((board.capacity || {}).month)}</span>}</div>
        {t && <div data-field="placed"><span className="muted small">Xếp được cho nhân viên</span><b className={t.planned + handed.total < s.target ? 'danger-text' : ''}>{num(t.planned + handed.total)} / {num(s.target)}</b><span className="muted small">{num(t.writers_used)} nhân viên{handed.total > 0 ? ' · gồm ' + num(handed.total) + ' bài đã giao' : ''}</span></div>}
      </div>
      {actions.length > 0 && (
        <div className="stack" data-panel="actions">
          <h4>Cần hành động</h4>
          <ul className="md-actions">
            {actions.map((a) => (
              <li key={a.key} data-action={a.key}>
                <span className={'pill ' + LEVEL[a.level][1]}>{LEVEL[a.level][0]}</span>
                <span><b>{a.text}</b><span className="muted small">{a.hint}</span></span>
                <button className="link" onClick={() => goTo(a.go)}>Xem</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <details data-panel="consistency">
        <summary>Đối chiếu số liệu: {checks.filter((c) => c.ok).length}/{checks.length} mục khớp{bad.length ? ' · ' + bad.length + ' mục cần lưu ý' : ''}</summary>
        <table className="dt">
          <tbody>{checks.map((c) => <tr key={c.key} data-check={c.key}><td><span className={'pill ' + (c.ok ? 'pill-ok' : c.ok === false ? 'pill-partial' : '')}>{c.ok ? 'Khớp' : c.ok === false ? 'Lưu ý' : 'Chưa rõ'}</span></td><td>{c.label}</td><td className="small">{c.detail}</td></tr>)}</tbody>
        </table>
      </details>
    </section>
  );
}

function Spark({ points, label }) {
  if (points.length < 2) return <span className="muted">—</span>;
  const max = Math.max(1, ...points.map((p) => p.clicks));
  const x = (i) => 3 + (i * 104) / (points.length - 1);
  const y = (v) => 25 - (v / max) * 21;
  return (
    <svg className="md-spark" viewBox="0 0 110 28" role="img" aria-label={label}>
      <title>{points.map((p) => monthLabel(p.month) + ': ' + num(p.clicks)).join('\n')}</title>
      <polyline points={points.map((p, i) => x(i) + ',' + y(p.clicks)).join(' ')} />
      <circle cx={x(points.length - 1)} cy={y(points.at(-1).clicks)} r="2.5" />
    </svg>
  );
}

const deltaClass = (v) => 'num ' + (v == null ? '' : v <= -10 ? 'md-down' : v >= 10 ? 'md-up' : '');

/** Change of clicks around a zero line. A website with too few clicks has no bar: its percentage says nothing. */
function ChangeBars({ rows, domainOf }) {
  const shown = rows.filter((r) => r.clicks != null && r.status !== 'small').sort((a, b) => a.clicks - b.clicks);
  const max = Math.max(10, ...shown.map((r) => Math.abs(r.clicks)));
  const small = rows.filter((r) => r.status === 'small');
  return (
    <div className="md-change">
      {shown.map((r) => (
        <div key={r.siteId} className="md-change-row" title={domainOf(r.siteId) + ': ' + num(r.then) + ' → ' + num(r.now) + ' clicks'}>
          <span className="hbar-label">{domainOf(r.siteId)}</span>
          <span className="md-change-track"><i className={r.clicks < 0 ? 'down' : 'up'} style={{ width: (Math.abs(r.clicks) / max) * 50 + '%' }} /></span>
          <span className={deltaClass(r.clicks)}>{pct(r.clicks)}</span>
        </div>
      ))}
      {small.length > 0 && <div className="muted small">Không vẽ {small.map((r) => domainOf(r.siteId)).join(', ')} vì dưới 50 clicks trong 3 tháng.</div>}
    </div>
  );
}

function Status({ board, trends, domainOf, loading }) {
  const has = trends.known > 0;
  const c = trends.cluster;
  const last = trends.months.at(-1);
  return (
    <section className="card stack" data-section="assessment">
      <div className="row between">
        <h3>Hiện trạng website</h3>
        {has && <span className="muted small">Website Performance {fmtDay(trends.window.start)} – {fmtDay(trends.window.end)}</span>}
      </div>
      {loading && <div className="muted" data-state="loading">Đang tải số liệu tăng giảm…</div>}
      {!loading && !has && <div className="banner warn small">Chưa có số liệu theo tháng để tính tăng giảm. Bảng dưới dùng tổng 12 tháng lúc phân tích.</div>}
      {has && (
        <div className="si-charts">
          <div className="stack">
            <b>Clicks toàn cụm theo tháng</b>
            <MonthlyChart rows={trends.monthly} metric="clicks" />
            <div className="small">3 tháng gần nhất: <b>{num(c.now)}</b> clicks, 3 tháng trước đó: {num(c.then)} <span className={deltaClass(c.clicks)}>({pct(c.clicks)})</span></div>
          </div>
          <div className="stack">
            <b>Thay đổi clicks, 3 tháng gần nhất so với 3 tháng trước</b>
            <ChangeBars rows={trends.rows} domainOf={domainOf} />
          </div>
        </div>
      )}
      <div className="table-wrap">
        <table className="dt" data-table="site-status">
          <thead><tr><th>Website</th><th className="num">Clicks 12 tháng</th>{has && <><th className="num">CTR</th><th className="num">Vị trí</th><th>Diễn biến clicks</th><th className="num">Clicks 3 tháng</th><th className="num">Hiển thị 3 tháng</th><th className="num">Clicks tháng {last ? last.slice(5) : ''}</th></>}<th>Xu hướng</th></tr></thead>
          <tbody>
            {(board.allocation_rows || []).map((r) => {
              const t = trends.rows.find((x) => Number(x.siteId) === Number(r.site_id)) || { status: 'none', points: [] };
              const [label, cls, mark] = r.blank ? ['Website mới', '', '•'] : TREND[t.status];
              return (
                <tr key={r.site_id} data-trend={t.status}>
                  <td>{domainOf(r.site_id)}</td>
                  <td className="num">{r.blank ? '—' : num(t.total ?? r.clicks)}</td>
                  {has && <><td className="num">{t.ctr == null ? '—' : num(t.ctr) + '%'}</td><td className="num">{num(t.position)}</td><td><Spark points={t.points} label={'Clicks theo tháng của ' + domainOf(r.site_id)} /></td><td className={deltaClass(t.status === 'small' ? null : t.clicks)}>{pct(t.clicks)}</td><td className={deltaClass(t.status === 'small' ? null : t.impressions)}>{pct(t.impressions)}</td><td className={deltaClass(t.status === 'small' ? null : t.month)}>{pct(t.month)}</td></>}
                  <td><span className={'pill ' + cls}>{mark} {label}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {has && <div className="muted small">3 tháng: {span(trends.last)} so với {span(trends.before)}. Cột tháng {last.slice(5)} so với tháng trước đó. Chỉ tính tháng đủ ngày. Thay đổi dưới 10% là ổn định.</div>}
    </section>
  );
}

const QUADRANTS = [['weaknesses', 'Điểm yếu', 'md-weak'], ['risks', 'Rủi ro', 'md-risk'], ['opportunities', 'Cơ hội', 'md-chance'], ['strengths', 'Điểm mạnh', 'md-strong']];

function Insights({ board, domainOf, adj, analysed }) {
  const [open, setOpen] = useState({});
  const a = board.assessment || {};
  const limits = (((board.summary || {}).data_readiness || {}).limits) || [];
  const cards = QUADRANTS.map(([key, title, cls]) => ({ key, title, cls, ...insights((a[key] || []).concat(key === 'risks' ? limits : []), domainOf) })).filter((c) => c.all.length);
  if (!cards.length) return null;
  const note = noteText(board.agent_summary, domainOf, adj.changes.length > 0);
  return (
    <section className="card stack" data-section="insights">
      <div className="row between">
        <h3>Nhận định của Agent</h3>
        <span className="muted small">{analysed ? 'Phân tích ngày ' + analysed + '. ' : ''}Tỷ lệ % trong nhận định là số lúc phân tích.</span>
      </div>
      <div className="si-grid">
        {cards.map((c) => (
          <div key={c.key} className={'md-insight ' + c.cls} data-insight={c.key}>
            <b>{c.title}</b>
            <ul>{open[c.key] ? c.all.map((r, i) => <li key={i}>{r.full}</li>) : c.top.map((r, i) => <li key={i}>{r.short}</li>)}</ul>
            <button className="link" aria-expanded={!!open[c.key]} data-act="insight-more" onClick={() => setOpen({ ...open, [c.key]: !open[c.key] })}>{open[c.key] ? 'Thu gọn' : 'Xem chi tiết (' + c.all.length + ')'}</button>
          </div>
        ))}
      </div>
      {note && <details data-field="agent-summary"><summary>Tóm tắt của Agent lúc phân tích</summary><p>{note}</p></details>}
    </section>
  );
}

function Strategy({ board, domainOf, adj }) {
  const st = board.strategy || {};
  const s = board.summary || {};
  const now = num(s.target) + ' bài trong kỳ: ' + num(s.new) + ' viết mới, ' + num(s.rewrite) + ' viết lại';
  const cols = [['short_term', 'Ngắn hạn'], ['medium_term', 'Trung hạn'], ['long_term', 'Dài hạn']].map(([k, title]) => ({ k, title, h: horizon(st[k], domainOf, now) })).filter((c) => c.h);
  const old = adj.changes.length > 0;
  const notes = [['Phân vai', st.cluster], ['Ngắn hạn', st.short_term], ['Trung hạn', st.medium_term], ['Dài hạn', st.long_term], ['Lý do', st.reasoning]].map(([k, t]) => [k, noteText(t, domainOf, old)]).filter(([, t]) => t);
  if (!cols.length && !notes.length) return null;
  return (
    <section className="card stack" data-section="strategy">
      <h3>Chiến lược</h3>
      <div className="md-horizons">
        {cols.map(({ k, title, h }) => (
          <div key={k} className="md-horizon" data-horizon={k}>
            <span className="muted small">{title}</span>
            <b>{h.goal}</b>
            {h.actions.length > 0 && <ul>{h.actions.map((x, i) => <li key={i}>{x}</li>)}</ul>}
          </div>
        ))}
      </div>
      {notes.length > 0 && <details data-panel="strategy-notes"><summary>Chiến lược đầy đủ của Agent lúc phân tích</summary>{notes.map(([k, t]) => <p key={k}><b>{k}:</b> {t}</p>)}</details>}
    </section>
  );
}

function Allocation({ board, rows, domainOf, adj, adjustButton, editBar, weights, setWeight }) {
  const [open, setOpen] = useState(null);
  const typed = rows.some((r) => r.articles != null);
  const placed = rows.some((r) => r.unplaced != null);
  const other = rows.some((r) => r.other > 0);
  const cols = 6 + (typed ? 2 : 0) + (other ? 1 : 0) + (placed ? 1 : 0);
  const sum = (k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  const sorted = [...rows].sort((a, b) => b.total - a.total);
  const series = (names) => names.map(([k, name]) => ({ name, data: sorted.map((r) => ({ x: domainOf(r.site_id), y: Number(r[k] || 0) })) }));
  return (
    <section className="card stack" data-section="allocation">
      <div className="row between"><h3>Phân bổ website</h3>{adjustButton}</div>
      <div className="md-split">
        <div className="stack"><b>Viết mới và viết lại</b><Chart block={{ chart: 'stacked_bar', unit: 'bài', series: series([['new', 'Viết mới'], ['rewrite', 'Viết lại']]) }} /></div>
        {typed && <div className="stack"><b>Bài viết và sản phẩm</b><Chart block={{ chart: 'stacked_bar', unit: 'bài', series: series([['articles', 'Bài viết'], ['products', 'Sản phẩm (Case Study)'], ...(other ? [['other', 'Loại khác']] : [])]) }} /></div>}
      </div>
      <div className="table-wrap">
        <table className="dt" data-table="allocation">
          <thead><tr><th>Website</th><th className="num">Tỷ trọng</th><th className="num">Tổng bài</th><th className="num">Viết mới</th><th className="num">Viết lại</th>{typed && <><th className="num">Bài viết</th><th className="num">Sản phẩm</th></>}{other && <th className="num">Loại khác</th>}{placed && <th className="num">Chưa xếp lịch</th>}<th></th></tr></thead>
          <tbody>
            {sorted.map((r) => {
              const isOpen = open === r.site_id;
              return (
                <React.Fragment key={r.site_id}>
                  <tr data-site={r.site_id}>
                    <td>{domainOf(r.site_id)}</td>
                    <td className="num">{weights
                      ? <input type="number" min="0" max="100" step="1" value={weights[r.site_id] ?? 0} onChange={(e) => setWeight(r.site_id, Number(e.target.value))} data-field="weight" aria-label={'Tỷ trọng ' + domainOf(r.site_id)} style={{ width: 70 }} />
                      : (r.weight == null ? '—' : num(r.weight) + '%')}</td>
                    <td className="num"><b>{num(r.total)}</b></td>
                    <td className="num">{num(r.new)}</td>
                    <td className="num">{num(r.rewrite)}</td>
                    {typed && <><td className="num">{num(r.articles)}</td><td className="num">{num(r.products)}</td></>}
                    {other && <td className="num">{num(r.other)}</td>}
                    {placed && <td className={'num ' + (r.unplaced > 0 ? 'md-down' : '')}>{num(r.unplaced)}</td>}
                    <td><button className="link" aria-expanded={isOpen} data-act="site-detail" onClick={() => setOpen(isOpen ? null : r.site_id)}>{isOpen ? 'Thu gọn' : 'Chi tiết'}</button></td>
                  </tr>
                  {isOpen && <tr data-panel="site-detail"><td colSpan={cols}><SiteDetail row={r} domainOf={domainOf} adj={adj} /></td></tr>}
                </React.Fragment>
              );
            })}
            <tr className="md-total"><td>Tổng</td><td className="num">{num(sum('weight'))}%</td><td className="num">{num(sum('total'))}</td><td className="num">{num(sum('new'))}</td><td className="num">{num(sum('rewrite'))}</td>{typed && <><td className="num">{num(sum('articles'))}</td><td className="num">{num(sum('products'))}</td></>}{other && <td className="num">{num(sum('other'))}</td>}{placed && <td className="num">{num(sum('unplaced'))}</td>}<td></td></tr>
          </tbody>
        </table>
      </div>
      {editBar}
      <div className="muted small">Tỷ trọng là phần số bài, không phải phần traffic.</div>
      {adj.changes.length > 0 && (
        <details data-panel="adjustments">
          <summary>Đã điều chỉnh {adj.changes.length} lần sau phân tích của Agent</summary>
          <ul className="small">{adj.changes.map((h) => <li key={h.revision}>Phiên bản {h.revision} ({localDay(h.created_at, board.timezone)}): {h.change_reason}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

function SiteDetail({ row, domainOf, adj }) {
  const d = siteDetail(row, domainOf, adj.changes.length > 0);
  return (
    <div className="md-site">
      <div><b>Vai trò và việc chính</b>{d.role.length ? <ul>{d.role.map((x, i) => <li key={i}>{x}</li>)}</ul> : <div className="muted">Chưa có.</div>}</div>
      <div>
        <b>Căn cứ của Agent</b>
        {d.reason.length > 0 && <ul>{d.reason.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        {d.hidden > 0 && <div className="muted small" data-field="outdated">Lý do cho tỷ trọng cũ không còn áp dụng vì phân bổ đã điều chỉnh. Tỷ trọng hiện tại: {num(row.weight)}%. Bản gốc nằm trong báo cáo xuất.</div>}
        {d.reason.length === 0 && d.hidden === 0 && <div className="muted">Chưa có.</div>}
      </div>
    </div>
  );
}

/** From the scope to the hand-over. The work itself is done per website, right below. */
function ChildPlans({ board, plans, readOnly }) {
  const groups = ['new', 'rewrite'].map((g) => ({ g, list: ((board.child_plans || {})[g]) || [] })).filter((x) => x.list.length);
  const c = plans ? countStages(itemsOf(plans)) : null;
  const short = groups.flatMap((x) => x.list).reduce((a, p) => a + Number(p.shortage || 0), 0);
  const decided = c ? c.approved + c.handed : 0;
  const steps = c && [
    ['scope', '1 · Phạm vi', c.active, 'bài đã chọn'],
    ['ideas', '2 · Tạo Content Ideas', c.ideas, 'có Idea'],
    ['approve', '3 · Duyệt', decided, 'đã duyệt'],
    ['handoff', '4 · Bàn giao', c.handed, 'đã giao'],
  ];
  const current = !c ? null : c.missing ? 'ideas' : c.review ? 'approve' : 'handoff';
  return (
    <section className="card stack" data-section="child-plans">
      <div className="row between">
        <h3>Kế hoạch con</h3>
        {c && !readOnly && current !== 'handoff' && <button data-act="go-websites" onClick={() => goTo('websites')}>{current === 'ideas' ? 'Chọn website để tạo Ideas' : 'Chọn website để duyệt Ideas'}</button>}
      </div>
      {groups.length === 0 ? <div className="muted">Chưa có kế hoạch con.</div> : !c ? <div className="muted">Đang tải danh sách bài…</div> : (
        <>
          <div className="md-flow">
            {steps.map(([key, label, value, unit]) => (
              <div key={key} className={current === key ? 'on' : ''} data-flow-step={key}>
                <span className="small">{label}</span><b>{num(value)}{key === 'scope' ? '' : ' / ' + num(c.active)}</b><span className="muted small">{unit}</span>
                {key !== 'scope' && <Bar value={value} total={c.active} />}
              </div>
            ))}
          </div>
          <div className="muted small">{groups.map(({ g, list }) => (g === 'new' ? 'Viết mới' : 'Viết lại') + ': ' + num(list.reduce((a, p) => a + p.target, 0)) + ' bài').join(' · ')}</div>
        </>
      )}
      {short > 0 && <div className="banner warn small">Thiếu {num(short)} mục vì chưa đủ keyword hoặc bài phù hợp. Bổ sung ở Prepare hoặc Kho Idea.</div>}
    </section>
  );
}
