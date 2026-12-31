import React, { useCallback, useEffect, useState } from 'react';
import { LoadState } from '../../views/prepare/v2/ui';
import { Back, Head } from '../../views/prepare/v2/industryUi';
import { dayLabel, errText, num } from '../shared';
import { PHASE, olderFirst, periodText } from './planModel.mjs';
import { Btn, DataTable, Link } from './parts';

/** Lịch sử: every plan, newest first; a click opens it. Detail: two plans side by side, always the older one first. */
export function HistoryModule({ ctx }) {
  const { transport, act, nav } = ctx;
  const [s, setS] = useState({ status: 'loading' });
  const [picked, setPicked] = useState([]);
  const [result, setResult] = useState(null);
  const load = useCallback(() => { setS({ status: 'loading' }); transport.historySessions().then((r) => setS({ status: 'ready', data: r.sessions || [] }), (e) => setS({ status: 'error', message: errText(e), kind: e && e.kind })); }, [transport]);
  useEffect(load, [load]);
  if (nav.screen === 'compare' && result) return <CompareScreen ctx={ctx} {...result} />;
  const rows = s.data || [];
  const compare = async () => {
    const [a, b] = olderFirst(rows, picked);
    const r = await act.run('compare', () => transport.compare(a.session_ref, b.session_ref));
    if (r) { setResult({ a, b, r }); ctx.go('history', 'compare'); }
  };
  const exportIt = async (ref) => { const r = await act.run('export', () => transport.sessionExport(ref)); if (r && r.saved) act.setNotice('Đã lưu báo cáo vào ' + r.path + '.'); };
  const toggle = (ref) => setPicked((p) => (p.includes(ref) ? p.filter((x) => x !== ref) : [...p, ref].slice(-2)));
  const phase = (r) => (r.eligibility && r.eligibility.eligible === false ? 'Chỉ để xem' : r.status === 'cancelled' ? PHASE.cancelled[0] : r.status === 'superseded' ? PHASE.superseded[0] : (PHASE[r.phase] || PHASE.legacy)[0]);
  return (
    <section className="ik-sheet" data-pn-sheet="history">
      <Head testId="history" title="Lịch sử kế hoạch" text="Bấm một kế hoạch để mở lại. Chọn hai kế hoạch để so sánh kết quả."
        actions={<Btn ghost act="compare" disabled={picked.length !== 2 || !!act.busy} onClick={compare}>{act.busy === 'compare' ? 'Đang so sánh…' : 'So sánh' + (picked.length ? ' ' + picked.length + '/2' : '')}</Btn>} />
      {s.status !== 'ready' ? <LoadState state={s} what="lịch sử kế hoạch" onRetry={load} testId="history" /> : (
        <DataTable testId="history" rows={rows} rowKey={(r) => r.session_ref} empty="Chưa có kế hoạch nào." onRow={(r) => { if (r.phase === 'legacy') return; ctx.go('plan'); ctx.open(r.session_ref); }}
          columns={[
            { key: 'pick', cls: 'pick', label: '', render: (r) => <input type="checkbox" aria-label={'So sánh ' + r.title} checked={picked.includes(r.session_ref)} onChange={() => toggle(r.session_ref)} /> },
            { key: 'title', label: 'Kế hoạch', render: (r) => <><b>Tháng {periodText(r)}</b><span>Lập ngày {dayLabel(r.created_at)}, phiên bản {num(r.revision)}</span></> },
            { key: 'state', label: 'Trạng thái', render: phase }, { key: 'target', label: 'Mục tiêu', num: true, render: (r) => num(r.target) }, { key: 'mix', label: 'Mới / viết lại', num: true, render: (r) => num(r.new) + ' / ' + num(r.rewrite) },
            { key: 'assigned', label: 'Đã giao', num: true, render: (r) => num(r.assigned) }, { key: 'completed', label: 'Hoàn thành', num: true, render: (r) => num(r.completed) },
            { key: 'act', label: '', render: (r) => <Link act="session-export" disabled={!!act.busy} onClick={() => exportIt(r.session_ref)}>Xuất báo cáo</Link> },
          ]} />
      )}
    </section>
  );
}

function CompareScreen({ ctx, a, b, r }) {
  const k = r.kpi || {};
  const diff = (x, y, digits = 0, unit = '') => { if (x == null || y == null) return '—'; const d = Number(y) - Number(x); return (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d).toLocaleString('vi-VN', { maximumFractionDigits: digits }) + unit; };
  const win = (w) => (w ? dayLabel(w.start) + ' – ' + dayLabel(w.end) : 'Không lưu số liệu');
  const rate = (p) => (p ? p.completion_rate : null);
  const prod = r.production || {};
  const lines = [
    ['Số liệu Google của kỳ', win(k.left_window), win(k.right_window), ''],
    ['Clicks', num(k.left_clicks), num(k.right_clicks), diff(k.left_clicks, k.right_clicks)],
    ['Lượt hiển thị', num(k.left_impressions), num(k.right_impressions), diff(k.left_impressions, k.right_impressions)],
    ['Tỷ lệ nhấp', k.left_ctr == null ? '—' : num(k.left_ctr) + '%', k.right_ctr == null ? '—' : num(k.right_ctr) + '%', diff(k.left_ctr, k.right_ctr, 2, ' điểm')],
    ['Vị trí trung bình (nhỏ hơn là tốt hơn)', num(k.left_position), num(k.right_position), diff(k.left_position, k.right_position, 2)],
    ['Bài đã hoàn thành', rate(prod.left) == null ? '—' : num(rate(prod.left)) + '%', rate(prod.right) == null ? '—' : num(rate(prod.right)) + '%', diff(rate(prod.left), rate(prod.right), 1, ' điểm')],
  ].map(([label, x, y, d]) => ({ label, x, y, d }));
  const weight = (id) => (r.weight_delta || []).find((x) => Number(x.site_id) === Number(id)) || {};
  const pair = (x, y, unit = '') => (x == null && y == null ? '—' : num(x) + (x == null ? '' : unit) + ' → ' + num(y) + (y == null ? '' : unit));
  const names = ['Tháng ' + periodText(a), 'Tháng ' + periodText(b)];
  if (names[0] === names[1]) { names[0] += ' (' + dayLabel(a.created_at) + ')'; names[1] += ' (' + dayLabel(b.created_at) + ')'; }
  return (
    <section className="ik-sheet ik-detail" data-pn-sheet="compare">
      <Back label="Lịch sử" onClick={ctx.back} />
      <Head testId="compare" title={names.join(' và ')} text="Số liệu Google lưu lúc lập từng kế hoạch. Chênh lệch là kế hoạch sau trừ kế hoạch trước, chưa chắc do kế hoạch tạo ra." />
      <DataTable testId="compare" rows={lines} rowKey={(x) => x.label} columns={[{ key: 'label', label: 'Chỉ số' }, { key: 'x', label: names[0], num: true }, { key: 'y', label: names[1], num: true }, { key: 'd', label: 'Chênh lệch', num: true }]} />
      <div className="ik-part"><h3>Theo website</h3>
        <DataTable testId="compare-sites" rows={r.site_metrics || []} rowKey={(x) => x.site_id} empty="Không có số liệu theo website."
          columns={[{ key: 's', label: 'Website', render: (x) => <b>{ctx.siteName(x.site_id)}</b> }, { key: 'c', label: 'Clicks', num: true, render: (x) => pair(x.left_clicks, x.right_clicks) }, { key: 'i', label: 'Lượt hiển thị', num: true, render: (x) => pair(x.left_impressions, x.right_impressions) }, { key: 'p', label: 'Vị trí', num: true, render: (x) => pair(x.left_position, x.right_position) }, { key: 'w', label: 'Tỷ trọng', num: true, render: (x) => pair(weight(x.site_id).left_weight, weight(x.site_id).right_weight, '%') }]} /></div>
    </section>
  );
}
