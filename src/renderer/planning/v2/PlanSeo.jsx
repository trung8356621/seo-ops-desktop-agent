import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { LoadState } from '../../views/prepare/v2/ui';
import { Back, Head, Notice } from '../../views/prepare/v2/industryUi';
import { blankEligible, fmtDay, siteBadge, siteTotals, summarizeSeoIntelligence } from '../seo-intelligence.mjs';
import { TREND, pct, siteTrends } from '../master-dashboard.mjs';
import { MonthlyChart, fmtTime, monthLabel, num } from '../shared';
import { Btn, DataTable, Link, Meter, Strip } from './parts';

const MAX_FAILS = 8;

/** Hiệu quả SEO: how the websites do on Google. Detail: the connection and the 12 months of data behind these numbers. */
export function SeoModule({ ctx }) {
  const { gsc, siteName } = ctx;
  useEffect(() => { gsc.need(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sync = useSync(ctx);
  const intel = useMemo(() => summarizeSeoIntelligence(gsc.data || {}, siteName), [gsc.data, siteName]);
  if (!gsc.data) return <LoadState state={gsc.status === 'idle' ? { status: 'loading' } : gsc} what="số liệu Google" onRetry={gsc.load} testId="gsc" />;
  return ctx.nav.screen === 'sync' ? <SyncScreen ctx={ctx} sync={sync} intel={intel} /> : <Main ctx={ctx} sync={sync} intel={intel} />;
}

/** One background run on the server. A failed poll never means the run failed: the server keeps going. */
function useSync({ transport, gsc, act }) {
  const [run, setRun] = useState(null);
  const [poll, setPoll] = useState({ fails: 0, stopped: false, nonce: 0 });
  useEffect(() => { let on = true; transport.gscRunStatus().then((r) => on && r && r.run_ref && setRun(r), () => {}); return () => { on = false; }; }, [transport]);
  const current = run || (gsc.data && gsc.data.active_run) || null;
  const ref = current && current.run_ref;
  const active = !!(current && current.active);
  useEffect(() => {
    if (!ref || !active || poll.stopped) return undefined;
    let stop = false; let timer; let fails = 0;
    const tick = async () => {
      try {
        const r = await transport.gscRunStatus(ref);
        if (stop) return;
        fails = 0; setRun(r); setPoll((p) => (p.fails ? { ...p, fails: 0 } : p));
        if (r && r.active) { timer = setTimeout(tick, 2000); return; }
        await gsc.load();
        if (r && r.status === 'ok') act.setNotice('Đã đồng bộ đủ 12 tháng.');
      } catch { if (stop) return; fails += 1; setPoll((p) => ({ ...p, fails, stopped: fails >= MAX_FAILS })); if (fails < MAX_FAILS) timer = setTimeout(tick, Math.min(30000, 2000 * 2 ** Math.min(fails, 4))); }
    };
    timer = setTimeout(tick, 500);
    return () => { stop = true; clearTimeout(timer); };
  }, [transport, ref, active, poll.stopped, poll.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const c = (gsc.data && gsc.data.connection) || {};
  const sites = (gsc.data && (gsc.data.all_sites || gsc.data.sites)) || [];
  const failed = !!((current && (current.retryable || ['partial', 'error', 'stale'].includes(current.status))) || (gsc.data && (gsc.data.retry_available === true || (gsc.data.retry_available === undefined && sites.some((s) => s.last_sync_status === 'error')))));
  const start = useCallback(async (retry) => {
    // The server returns the run already in progress instead of starting a second one.
    const r = await act.run('gsc-sync', () => (retry ? transport.gscRetryFailed() : transport.gscSyncAll()));
    if (r) { setRun(r); setPoll((p) => ({ fails: 0, stopped: false, nonce: p.nonce + 1 })); act.setNotice(r.message || 'Đang đồng bộ trên máy chủ.'); }
  }, [transport]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = c.needs_connect ? 'Chưa kết nối Google Search Console.' : c.needs_mapping ? 'Còn website chưa chọn trang trong Google Search Console.' : active && !poll.fails ? 'Đang đồng bộ.' : '';
  return { current, active, lost: poll.fails > 0, failed, start, locked, connection: c, again: () => setPoll((p) => ({ fails: 0, stopped: false, nonce: p.nonce + 1 })) };
}

function Spark({ points }) {
  if (points.length < 2) return '—';
  const max = Math.max(1, ...points.map((p) => p.clicks));
  const xy = points.map((p, i) => [3 + (i * 104) / (points.length - 1), 25 - (p.clicks / max) * 21]);
  return <svg className="pn-spark" viewBox="0 0 110 28" role="img" aria-label={points.map((p) => monthLabel(p.month) + ': ' + num(p.clicks)).join(', ')}><title>{points.map((p) => monthLabel(p.month) + ': ' + num(p.clicks) + ' clicks').join('\n')}</title><polyline points={xy.map((p) => p.join(',')).join(' ')} /><circle cx={xy.at(-1)[0]} cy={xy.at(-1)[1]} r="2.5" /></svg>;
}

function Main({ ctx, sync, intel }) {
  const { gsc, siteName, go } = ctx;
  const [metric, setMetric] = useState('clicks');
  const g = gsc.data;
  const t = useMemo(() => siteTrends(g, intel.rows.map((s) => s.site_id)), [g, intel]);
  const down = t.rows.filter((r) => r.status === 'down').length;
  const rows = intel.rows.map((s) => ({ ...(t.rows.find((x) => Number(x.siteId) === Number(s.site_id)) || { status: 'none', points: [] }), site: s }));
  const color = (v, small) => (v == null ? '—' : <span className={small ? '' : v <= -10 ? 'pn-down' : v >= 10 ? 'pn-up' : ''}>{pct(v)}</span>);
  const short = intel.eligibleSites - intel.syncedSites;
  return (
    <section className="ik-sheet" data-pn-sheet="seo">
      <Head testId="seo" title="Hiệu quả SEO" meta={['12 tháng: ' + fmtDay((g.window || {}).start) + ' – ' + fmtDay((g.window || {}).end), 'Cập nhật ' + fmtTime(g.last_data_update_at)]}
        actions={<><Link act="open-sync" onClick={() => go('seo', 'sync')}>Kết nối và dữ liệu</Link><Btn ghost act="gsc-sync-all" disabled={!!ctx.act.busy || !!sync.locked} title={sync.locked} onClick={() => sync.start(false)}>{sync.active ? 'Đang đồng bộ…' : 'Đồng bộ dữ liệu'}</Btn></>} />
      {(sync.connection.needs_connect || sync.connection.needs_mapping) && <Notice tone="warn" testId="connect" title={sync.locked} text="Số liệu dưới đây có thể thiếu."><Btn act="go-sync" onClick={() => go('seo', 'sync')}>Kết nối</Btn></Notice>}
      {!sync.connection.needs_connect && !sync.connection.needs_mapping && !sync.active && short > 0 && <Notice tone="warn" testId="short" title={num(short) + ' website chưa đủ 12 tháng dữ liệu'} text="Số liệu tăng giảm của các website này có thể thiếu."><Link onClick={() => go('seo', 'sync')}>Xem</Link></Notice>}
      <Strip testId="seo" items={[
        { id: 'clicks', value: intel.hasMetrics ? intel.clicks : null, label: 'Clicks 12 tháng' }, { id: 'impressions', value: intel.hasMetrics ? intel.impressions : null, label: 'Lượt hiển thị 12 tháng' },
        { id: 'recent', value: t.known ? t.cluster.now : null, label: 'Clicks 3 tháng gần nhất', sub: t.known ? pct(t.cluster.clicks) + ' so với 3 tháng trước' : null }, { id: 'down', value: t.known ? down : null, label: 'Website đang giảm' },
      ]} />
      <div className="ik-part pn-first">
        <div className="rs-title"><h3>Toàn cụm theo tháng</h3><div className="pn-pick" role="group" aria-label="Chỉ số">{[['clicks', 'Clicks'], ['impressions', 'Lượt hiển thị']].map(([k, l]) => <button key={k} type="button" className={metric === k ? 'on' : ''} aria-pressed={metric === k} onClick={() => setMetric(k)} data-act={'chart-' + k}>{l}</button>)}</div></div>
        <div className="pn-chart"><MonthlyChart rows={intel.monthly} metric={metric} failed={intel.monthlyFailed} /></div>
      </div>
      <div className="ik-part"><h3>Theo website</h3>
        <DataTable testId="site-performance" rows={rows} rowKey={(r) => r.site.site_id}
          columns={[
            { key: 's', label: 'Website', render: (r) => <b>{siteName(r.site.site_id)}</b> }, { key: 'c', label: 'Clicks', num: true, render: (r) => { const s = siteTotals(r.site); return s.available ? num(s.clicks) : '—'; } }, { key: 'i', label: 'Lượt hiển thị', num: true, render: (r) => { const s = siteTotals(r.site); return s.available ? num(s.impressions) : '—'; } },
            { key: 'ctr', label: 'Tỷ lệ nhấp', num: true, render: (r) => (r.ctr == null ? '—' : num(r.ctr) + '%') }, { key: 'p', label: 'Vị trí', num: true, render: (r) => num(r.position) },
            { key: 'sp', label: 'Diễn biến', render: (r) => <Spark points={r.points} /> }, { key: 'd', label: 'Clicks 3 tháng', num: true, render: (r) => color(r.clicks, r.status === 'small') },
            { key: 't', label: 'Xu hướng', render: (r) => (r.site.blank ? 'Website mới' : r.status === 'small' ? 'Ít số liệu' : TREND[r.status][0]) },
          ]} />
        {t.known > 0 && <p className="ik-quiet">So {monthLabel(t.last[0])} – {monthLabel(t.last.at(-1))} với {monthLabel(t.before[0])} – {monthLabel(t.before.at(-1))}. Thay đổi dưới 10% là ổn định.</p>}
      </div>
    </section>
  );
}

function SyncScreen({ ctx, sync, intel }) {
  const { act, transport, gsc, siteName } = ctx;
  const [map, setMap] = useState(null);
  const [choice, setChoice] = useState({});
  const [blank, setBlank] = useState(null); // { id, reason }
  const c = sync.connection;
  const read = async () => {
    const p = await act.run('gsc-check', () => transport.gscMappingPreview());
    if (!p) return null;
    setMap(p);
    setChoice(Object.fromEntries((p.sites || []).map((r) => [r.site_id, r.status === 'mapped' ? r.current_property : r.status === 'suggested' ? r.suggested_property : '']).filter(([, x]) => x)));
    await gsc.load();
    return p;
  };
  useEffect(() => { if (c.needs_mapping && !c.needs_connect) read(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const openWeb = (path) => act.run('gsc-open', () => transport.openGscPage(path || '/seo/settings/api'), 'Đã mở trang kết nối trên trình duyệt. Làm xong thì bấm Kiểm tra lại.');
  const confirm = async () => { const r = await act.run('gsc-map', () => transport.gscMappingConfirm(Object.entries(choice).filter(([, p]) => p).map(([id, p]) => ({ site_id: Number(id), property_url: p })))); if (r) { await read(); act.setNotice(r.message || 'Đã lưu kết nối của các website.'); } };
  const p = (sync.current && sync.current.progress) || null;
  const todo = map ? (map.sites || []).filter((r) => r.status !== 'mapped') : [];
  const tech = [sync.current && sync.current.technical_error, ...((p && p.sites) || []).filter((r) => r.technical_error).map((r) => siteName(r.site_id) + ': ' + r.technical_error)].filter(Boolean);
  return (
    <section className="ik-sheet ik-detail" data-pn-sheet="sync">
      <Back label="Hiệu quả SEO" onClick={ctx.back} />
      <Head testId="sync" title="Kết nối và dữ liệu Google" meta={[num(intel.syncedSites) + '/' + num(intel.eligibleSites) + ' website đủ 12 tháng', 'Cập nhật ' + fmtTime(gsc.data.last_data_update_at)]}
        actions={<><Link act="gsc-recheck" disabled={!!act.busy} onClick={read}>{act.busy === 'gsc-check' ? 'Đang kiểm tra…' : 'Kiểm tra lại kết nối'}</Link>{sync.failed && !sync.active && <Btn ghost act="gsc-retry-failed" disabled={!!act.busy || !!sync.locked} title={sync.locked} onClick={() => sync.start(true)}>Lấy lại phần thiếu</Btn>}<Btn act="gsc-sync-all" disabled={!!act.busy || !!sync.locked} title={sync.locked} onClick={() => sync.start(false)}>Đồng bộ 12 tháng</Btn></>} />
      {c.needs_connect && <Notice tone="warn" testId="needs-connect" title="Chưa kết nối Google Search Console" text="Đăng nhập Google trên trang cài đặt SEO-OPS."><Btn act="gsc-connect" disabled={!!act.busy} onClick={() => openWeb(c.connect_path)}>Kết nối Google</Btn></Notice>}
      {todo.length > 0 && (
        <div className="ik-part pn-first" data-panel="gsc-mapping"><h3>Chọn trang Google cho từng website</h3>
          <DataTable testId="mapping" rows={todo} rowKey={(r) => r.site_id} columns={[{ key: 's', label: 'Website', render: (r) => <b>{r.domain || siteName(r.site_id)}</b> }, { key: 'p', label: 'Trang trong Search Console', render: (r) => ((r.candidates || []).length ? <select className="p2-select" aria-label={'Trang của ' + siteName(r.site_id)} value={choice[r.site_id] || ''} onChange={(e) => setChoice({ ...choice, [r.site_id]: e.target.value })}><option value="">Chọn trang</option>{r.candidates.map((x) => <option key={x} value={x}>{x}</option>)}</select> : r.status_label) }]} />
          <div className="pn-foot"><span className="pn-grow" /><Link act="gsc-configure-web" onClick={() => openWeb(map.configure_path || c.configure_path)}>Mở trang cài đặt trên web</Link><Btn act="gsc-mapping-confirm" disabled={!!act.busy || !Object.values(choice).some(Boolean)} onClick={confirm}>Lưu kết nối</Btn></div></div>
      )}
      {sync.lost && <Notice tone="warn" testId="poll-lost" title="Tạm mất kết nối khi theo dõi tiến độ" text="Lần đồng bộ trên máy chủ vẫn chạy và dữ liệu đã lấy được giữ."><Link act="gsc-recheck-progress" onClick={sync.again}>Xem lại</Link></Notice>}
      {p && (sync.active || ['partial', 'error', 'stale'].includes(sync.current.status)) && (
        <div className="ik-part pn-first" data-panel="gsc-progress"><h3>{sync.active ? 'Đang đồng bộ' : 'Lần đồng bộ gần nhất chưa đủ'}</h3><Meter value={p.months_done} total={p.months_total} />
          <p>{num(p.months_done)}/{num(p.months_total)} tháng dữ liệu, {num(p.success_sites)} website xong, {num(p.error_sites)} website lỗi{sync.active && p.current_site_id ? '. Đang lấy ' + siteName(p.current_site_id) : ''}.</p>
          {tech.length > 0 && <details className="ik-area"><summary>Chi tiết kỹ thuật</summary>{tech.map((x, i) => <p key={i} className="ik-quiet">{x}</p>)}</details>}</div>
      )}
      <div className="ik-part"><h3>Dữ liệu từng website</h3>
        <DataTable testId="coverage" rows={intel.rows} rowKey={(s) => s.site_id}
          columns={[
            { key: 's', label: 'Website', render: (s) => <b>{siteName(s.site_id)}</b> }, { key: 'a', label: 'Ngày có số liệu', num: true, render: (s) => num(s.coverage && s.coverage.present_days) }, { key: 'b', label: 'Ngày không phát sinh', num: true, render: (s) => num(s.coverage && s.coverage.synced_empty_days) },
            { key: 'c', label: 'Ngày chưa lấy', num: true, render: (s) => num(s.coverage && s.coverage.missing_days) }, { key: 'd', label: 'Trạng thái', render: (s) => (s.blank ? 'Website mới, chưa tính' : siteBadge(s).label) },
            { key: 'e', label: '', render: (s) => (!blankEligible(s) ? null : blank && blank.id === s.site_id
              ? <span className="pn-ask"><input aria-label="Lý do" placeholder="Lý do, ví dụ: website mới mở" value={blank.reason} data-field="blank-reason" onChange={(e) => setBlank({ ...blank, reason: e.target.value })} /><Link act="gsc-blank" disabled={!!act.busy || !blank.reason.trim()} onClick={async () => { if (await act.run('blank', async () => { await transport.gscBlank(s.site_id, blank.reason); return true; }, 'Đã đánh dấu website mới.')) { setBlank(null); await gsc.load(); } }}>Lưu</Link><Link onClick={() => setBlank(null)}>Bỏ qua</Link></span>
              : <Link act="gsc-blank-open" onClick={() => setBlank({ id: s.site_id, reason: '' })}>Đánh dấu website mới</Link>) },
          ]} />
        {intel.qualityWarning && <details className="ik-area"><summary>Ghi chú về độ đầy đủ của số liệu</summary><p className="ik-quiet">{intel.qualityWarning}</p></details>}
      </div>
    </section>
  );
}
