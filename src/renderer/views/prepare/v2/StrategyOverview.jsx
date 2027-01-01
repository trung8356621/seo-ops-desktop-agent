import React, { useMemo, useRef, useState } from 'react';
import { day, fmt } from './ui';
import { Head, Notice, useKeepScroll, useView } from './industryUi';
import { Btn, Link, State, count, plainText } from './StrategyParts';
import { SITE_FILTERS, clusterStats, siteTask, topicMatrix } from './strategyModel.mjs';
import { useScreenContext } from '../../../command/screenContext.mjs';
import { siteTableScreen } from '../../../command/screens.mjs';

/** Tổng quan: what the whole cluster works on, who covers what, what waits, what to do next. */

export const MAIN_VIEW = { siteId: '', sites: '', shared: false, more: false, empty: false, scroll: 0 };
const ROWS = 12;
const STEPS = 4;
const tint = (n) => Math.min(STEPS, n);

export function Domain({ name }) {
  const at = name.lastIndexOf('.');
  return at > 0 ? <>{name.slice(0, at)}<wbr />{name.slice(at)}</> : name;
}

const Delta = ({ n }) => (n ? <sup className="st-delta" data-st-delta={n}>{n > 0 ? `+${n}` : `−${-n}`}</sup> : null);

/**
 * Groups × websites. Colour repeats the number written in the cell; a website that was not read shows "?" and never 0.
 * Without open it only shows (a plan that is not saved has no list to open); a group with delta says what the plan changes.
 */
export function Matrix({ m, rows, view, set, open = null }) {
  const [tip, setTip] = useState(null);
  const box = useRef(null);
  const groups = view.shared ? m.groups.filter((g) => g.sites > 1 && m.named && !['none', 'unnamed'].includes(g.key)) : m.groups;
  const visible = view.more ? groups : groups.filter((g, i) => i < ROWS || g.changed);
  const hidden = groups.filter((g, i) => i >= ROWS && !g.changed).length;
  const show = (g, r) => (e) => {
    const b = box.current.getBoundingClientRect(); const c = e.currentTarget.getBoundingClientRect();
    setTip({ g, r, top: c.bottom - b.top + 4, left: Math.min(Math.max(0, c.left - b.left - 40), Math.max(0, b.width - 330)) });
  };
  const hide = () => setTip(null);
  return (
    <div className={`st-matrix${open ? '' : ' plan'}`} ref={box} onMouseLeave={hide} data-st-matrix={groups.length}>
      <table>
        <thead><tr><th scope="col">Nhóm kiến thức</th>{rows.map((r) => <th key={r.siteId} scope="col">{open ? <button type="button" onClick={() => open({ siteId: r.siteId })} title={`Xem chủ đề của ${r.domain}`} data-st-col={r.siteId}><Domain name={r.domain} /></button> : <Domain name={r.domain} />}</th>)}<th scope="col">Website</th></tr></thead>
        <tbody>
          {visible.map((g) => (
            <tr key={g.key} data-st-row={g.key}>
              <th scope="row">{open ? <button type="button" onClick={() => open({ group: g.key })} data-st-group-row={g.key}>{g.label}</button> : g.label}</th>
              {rows.map((r) => {
                const n = g.cells[r.siteId];
                const delta = (g.delta && g.delta[r.siteId]) || 0;
                if (n == null) return <td key={r.siteId} className="off" title={r.state === 'error' ? 'Chưa đọc được website này' : 'Đang tải'} data-st-cell={`${g.key}:${r.siteId}`} data-value="">{r.state === 'error' ? '?' : '…'}</td>;
                if (!n) return <td key={r.siteId} className="off" data-st-cell={`${g.key}:${r.siteId}`} data-value="0"><span aria-label="Không có chủ đề">·</span><Delta n={delta} /></td>;
                return <td key={r.siteId}><button type="button" className={`t${tint(n)}`} onClick={open ? () => open({ group: g.key, siteId: r.siteId }) : undefined} onMouseEnter={show(g, r)} onFocus={show(g, r)} onBlur={hide} aria-label={`${g.label}, ${r.domain}: ${n} chủ đề`} data-st-cell={`${g.key}:${r.siteId}`} data-value={n}>{n}<Delta n={delta} /></button></td>;
              })}
              <td className="sum">{g.sites}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {tip && <div className="ik-tip" role="tooltip" style={{ top: tip.top, left: tip.left }}><b>{tip.r.domain}</b><span>{tip.g.label}</span>{tip.g.names[tip.r.siteId].slice(0, 5).map((n) => <span key={n}>• {n}</span>)}{tip.g.names[tip.r.siteId].length > 5 && <span>và {tip.g.names[tip.r.siteId].length - 5} chủ đề khác</span>}</div>}
      {(view.more ? groups.length > ROWS : hidden > 0) && <Link onClick={() => set({ more: !view.more })} act="matrix-more">{view.more ? 'Thu gọn' : `Xem thêm ${hidden} nhóm`}</Link>}
    </div>
  );
}

/** When no topic is linked to a group, the only honest picture is how many topics each website has. */
function SiteBars({ rows, open }) {
  const max = Math.max(1, ...rows.map((r) => r.topics.length));
  return (
    <div className="ik-chart st-bars" data-st-bars={rows.length}>
      {rows.map((r) => <div key={r.siteId} className="ik-chart-row"><button type="button" className="ik-chart-name" onClick={() => open({ siteId: r.siteId })}>{r.domain}</button>{r.load ? <span className="ik-quiet">{r.state === 'error' ? 'Chưa đọc được' : 'Đang tải'}</span> : <button type="button" className="ik-bar" onClick={() => open({ siteId: r.siteId })} aria-label={`${r.domain}: ${r.topics.length} chủ đề`}><i style={{ width: `${(r.topics.length / max) * 100}%` }} /><b>{r.topics.length}</b></button>}</div>)}
    </div>
  );
}

function Groups({ rows, catalog, view, set, open, ctx }) {
  const m = useMemo(() => topicMatrix(rows, catalog), [rows, catalog]);
  const reading = rows.some((r) => r.load === 'loading');
  const any = rows.some((r) => r.topics.length);
  if (!any) return <section className="ik-part" data-st-part="matrix"><h3>Phân bổ chủ đề theo nhóm kiến thức</h3><p className="ik-quiet">{reading ? 'Đang tải chủ đề của các website…' : 'Chưa có chủ đề nào đang dùng. Bảng phân bổ hiện ở đây khi có chiến lược được duyệt.'}</p></section>;
  if (!m.usable) return (
    <section className="ik-part" data-st-part="bars"><h3>Số chủ đề đang dùng của từng website</h3>
      <p className="ik-quiet">Chưa vẽ được bảng nhóm kiến thức: các chủ đề chưa gắn nhóm, hoặc danh mục nhóm chưa đọc được.</p><SiteBars rows={rows} open={open} /></section>
  );
  return (
    <section className="ik-part" data-st-part="matrix">
      <div className="ik-part-head"><div><h3>Phân bổ chủ đề đang dùng theo nhóm kiến thức</h3><p className="ik-quiet st-note">{m.catalogSize ? `${m.named}/${m.catalogSize} nhóm đã có chủ đề. ` : ''}Một chủ đề có thể thuộc nhiều nhóm và được đếm ở từng nhóm.</p></div>
        {m.shared > 0 && rows.length > 1 && <label className="st-check"><input type="checkbox" checked={view.shared} onChange={(e) => set({ shared: e.target.checked })} data-st-filter="shared" /> Chỉ nhóm có từ 2 website ({m.shared})</label>}</div>
      <Matrix m={m} rows={rows} view={view} set={set} open={open} />
      <div className="st-legend"><span>Số chủ đề:</span>{[1, 2, 3, 4].map((n) => <span key={n}><i className={`t${n}`} />{n === 4 ? '4 trở lên' : n}</span>)}<span>· không có</span>{rows.some((r) => r.state === 'error') && <span>? chưa đọc được</span>}
        <span className="st-legend-note">Cùng nhóm chỉ cho biết các website viết về mảng gần nhau, không có nghĩa là bài bị trùng.</span></div>
      {m.empty.length > 0 && !view.shared && !view.siteId && <div className="st-empty-groups"><Link onClick={() => set({ empty: !view.empty })} act="empty-groups">{view.empty ? 'Ẩn' : 'Xem'} {m.empty.length} nhóm kiến thức chưa có website nào phụ trách</Link>{view.empty && <p data-st-empty-groups={m.empty.length}>{m.empty.map((g) => g.label).join(', ')}. <Link onClick={() => ctx.go('industry')} act="open-industry">Mở Kiến thức ngành</Link></p>}</div>}
    </section>
  );
}

function SiteTable({ rows, all, view, set, openSite, open, onRetry, host, act, onCloseDraft }) {
  const f = SITE_FILTERS[view.sites];
  const list = f ? rows.filter(f.test) : rows;
  useScreenContext('prepare:sites', siteTableScreen(list));
  return (
    <section className="ik-part" ref={host} data-st-part="sites">
      <div className="ik-part-head"><h3>{f ? `${list.length} website ${f.label}` : `${count(rows.length, 'website')}`}</h3>{f && <Link onClick={() => set({ sites: '' })} act="sites-all">Xem tất cả {all.length} website</Link>}</div>
      <table className="st-table" data-st-sites={list.length}>
        <thead><tr><th>Website</th><th>Định hướng đã duyệt</th><th className="num">Chủ đề</th><th>Phiên bản</th><th>Bản nháp và đề xuất</th><th /></tr></thead>
        <tbody>
          {list.map((r) => {
            const t = siteTask(r);
            return (
              <tr key={r.siteId} data-st-site={r.siteId} data-st-site-state={r.state}>
                <td><button type="button" className="st-name" onClick={() => openSite(r, 'site')} disabled={!!r.load} data-st-open={r.siteId}><Domain name={r.domain} /></button></td>
                <td className="dir"><span className="rs-text" title={r.direction ? plainText(r.direction) : undefined}>{r.direction ? plainText(r.direction) : <em>{r.directionKnown ? 'Chưa duyệt' : 'Chưa đọc được'}</em>}</span></td>
                <td className="num">{r.active ? <button type="button" className="p2-link" onClick={() => open({ siteId: r.siteId })} data-st-count={r.siteId}>{r.topics.length}</button> : '–'}</td>
                <td>{r.active ? <>v{r.active.version}{r.active.approved_at && <em>{day(r.active.approved_at)}</em>}</> : '–'}</td>
                <td><State tone={t.tone || ''} id={r.state}>{t.text}</State>{r.state === 'review' && r.proposals.length > 0 && <em>và {r.proposals.length} chủ đề Agent đề xuất thêm</em>}{r.closable && r.state !== 'draft_same' && <em>Bản nháp v{r.draft.version} không có thay đổi. <Link disabled={!!act.busy} onClick={() => onCloseDraft(r)} act={`close-${r.siteId}`}>Đóng bản nháp</Link></em>}{r.state === 'error' && <em>{r.kind === 'rate_limited' ? 'Máy chủ đang giới hạn lượt gọi.' : r.message}</em>}{r.stale && <em>Lần đọc mới nhất bị lỗi, đang hiện dữ liệu trước đó.</em>}{!r.load && r.statusLoad === 'error' && <em>Chưa đọc được đề xuất của Agent.</em>}</td>
                <td className="act">{r.state === 'error' || r.stale || r.statusLoad === 'error' ? <Btn ghost small onClick={() => onRetry(r.siteId)} data-p2-retry={`strategy-${r.siteId}`}>Tải lại</Btn> : r.closable && r.state === 'draft_same' ? <Btn small ghost disabled={!!act.busy} onClick={() => onCloseDraft(r)} act={`close-${r.siteId}`}>Đóng bản nháp</Btn> : t.label && <Btn small ghost={!t.primary} onClick={() => openSite(r, t.screen)} data-st-go={t.screen}>{t.label}</Btn>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!list.length && <p className="ik-quiet" data-st-empty="sites">Không có website nào ở nhóm này.</p>}
    </section>
  );
}

export function StrategyOverview({ ctx, model, viewId, flash = null, open, openSite, onRetry, act, onCloseDraft, onSwap = null, swaps = 0 }) {
  const [view, set] = useView(viewId, MAIN_VIEW);
  const host = useKeepScroll(viewId);
  const table = useRef(null);
  const { rows: all, catalog, next, topics } = model;
  const rows = useMemo(() => (view.siteId ? all.filter((r) => r.siteId === Number(view.siteId)) : all), [all, view.siteId]);
  const s = clusterStats(rows);
  const shared = useMemo(() => topicMatrix(rows, catalog).shared, [rows, catalog]);
  const only = view.siteId ? { siteId: Number(view.siteId) } : {};
  const list = (v = {}) => open({ ...only, ...v });
  const sites = (id) => { set({ sites: id }); if (table.current) table.current.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  const wait = s.unread === rows.length && rows.length > 0;
  const n = (v) => (wait ? '…' : fmt(v));
  const partial = !wait && s.unread > 0 ? ` trong ${rows.length - s.unread}/${rows.length} website đã đọc` : '';
  const strip = [
    { id: 'sites', value: s.active, shown: wait ? '…' : `${s.active}/${rows.length}`, label: 'Website có chiến lược', go: () => sites('active') },
    { id: 'topics', value: s.topics, label: 'Chủ đề đang dùng', go: s.topics ? () => list() : null },
    { id: 'shared', value: shared, label: 'Nhóm có từ 2 website', go: shared ? () => { set({ shared: true }); host.current.querySelector('[data-st-part="matrix"]').scrollIntoView({ block: 'start', behavior: 'smooth' }); } : null },
    { id: 'proposals', value: s.proposals, label: 'Đề xuất bổ sung', go: s.proposals ? () => list({ kind: 'proposal' }) : null },
    { id: 'waiting', value: s.waiting, label: 'Website chờ duyệt', go: s.waiting ? () => sites('waiting') : null },
  ];
  return (
    <div className="ik-sheet" ref={host} data-st-screen="overview">
      <Head title="Chiến lược chủ đề" testId="strategy" text="Quyết định mỗi website viết về mảng nào, cho ai và nhằm mục tiêu gì. Kho từ khóa và kế hoạch nội dung chỉ dùng chủ đề đã duyệt ở đây."
        actions={all.length > 1 && <>{onSwap && all.filter((r) => r.topics.length).length > 1 && <Btn small ghost onClick={onSwap} act="open-swap">{swaps ? `Tiếp tục hoán đổi (${swaps} lượt chưa duyệt)` : 'Hoán đổi chủ đề'}</Btn>}<select className="p2-select st-site" value={view.siteId} aria-label="Website" onChange={(e) => set({ siteId: e.target.value, sites: '', shared: false })} data-st-filter="site"><option value="">Tất cả {all.length} website</option>{all.map((r) => <option key={r.siteId} value={r.siteId}>{r.domain}</option>)}</select></>} />
      {(flash || act.notice) && <Notice tone="ok" testId="flash" title={act.notice || flash} />}{act.error && <Notice tone="err" testId="site-act" title="Chưa đóng được bản nháp" text={act.error} />}
      {next && !view.siteId && <Notice tone={next.id === 'done' ? 'ok' : 'warn'} testId="next" title={next.title} text={next.text}>
        {next.id === 'review' && next.count > 1 && <Link onClick={() => sites('waiting')} act="next-list">Xem cả {next.count} website</Link>}
        <Btn ghost={next.id === 'done'} onClick={() => (next.module ? ctx.go(next.module) : openSite({ siteId: next.siteId }, next.screen))} data-p2-primary={`strategy-next-${next.id}`}>{next.label}</Btn></Notice>}
      {model.directionsOk === false && !view.siteId && !(next && next.id === 'direction') && <Notice testId="direction" title="Định hướng của nhóm website chưa được xác nhận hết" text="Chiến lược đang dùng vẫn có hiệu lực. Bản nháp chỉ duyệt được sau khi định hướng được xác nhận."><Link onClick={() => ctx.go('website-strategy')} act="open-direction">Mở định hướng website</Link></Notice>}
      <div className="ik-strip" data-st-strip="1">{strip.map((x) => <button key={x.id} type="button" onClick={x.go || undefined} disabled={wait || !x.go} data-st-stat={x.id} data-value={wait ? '' : x.value}><strong>{x.shown || n(x.value)}</strong><span>{x.label}</span></button>)}</div>
      <div className="ik-extra">
        {partial && <span data-st-partial={s.unread}>Số liệu mới tính{partial}.</span>}
        {s.failed > 0 && <Link onClick={() => sites('error')} act="failed">{s.failed} website chưa đọc được</Link>}
        {s.paused > 0 && <Link onClick={() => list({ kind: 'paused' })} act="paused">{s.paused} chủ đề tạm dừng</Link>}
        {s.none > 0 && <Link onClick={() => sites('none')} act="none">{s.none} website chưa có chiến lược</Link>}
      </div>
      <Groups rows={rows} catalog={catalog} view={view} set={set} open={list} ctx={ctx} />
      <SiteTable rows={rows} all={rows} view={view} set={set} openSite={openSite} open={open} onRetry={onRetry} host={table} act={act} onCloseDraft={onCloseDraft} />
      {!topics.length && !wait && <p className="ik-quiet">Chưa có chủ đề nào trong nhóm website này.</p>}
    </div>
  );
}
