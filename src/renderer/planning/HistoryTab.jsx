import React, { useCallback, useEffect, useState } from 'react';
import { ExportButton, StatusLine, dayLabel, monthLabel, num, siteLabel, useAction } from './shared';

const STATUS = { draft: 'Nháp', approved: 'Đã duyệt', superseded: 'Đã thay thế', cancelled: 'Đã hủy' };
const PHASE = { analyzing: 'Đang phân tích', review: 'Chờ duyệt', deploying: 'Đang triển khai', completed: 'Đã kết thúc kỳ', legacy: 'Phiên cũ' };

function delta(a, b, digits = 0) {
  if (a == null || b == null) return '—';
  const d = Number(b) - Number(a);
  return (d > 0 ? '+' : '') + d.toFixed(digits);
}

/** Lịch sử: sessions newest first, reopen one, compare two. Numbers only from stored snapshots. */
export function HistoryTab({ transport, sites, onOpenSession }) {
  const [rows, setRows] = useState(null);
  const [progress, setProgress] = useState(null);
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [result, setResult] = useState(null);
  const [opened, setOpened] = useState(null);
  const { busy, error, notice, run } = useAction();

  const load = useCallback(async () => {
    const r = await transport.historySessions();
    setRows(r.sessions || []);
    setProgress(r.progress || null);
  }, [transport]);
  useEffect(() => { load().catch(() => setRows([])); }, [load]);

  const pick = (ref) => {
    if (left === ref) { setLeft(''); return; }
    if (right === ref) { setRight(''); return; }
    if (!left) setLeft(ref); else setRight(ref);
    setResult(null);
  };
  const title = (ref) => ((rows || []).find((r) => r.session_ref === ref) || {}).title || '—';
  const k = (result && result.kpi) || {};

  return (
    <div className="stack" data-panel="history">
      <StatusLine error={error} notice={notice} busy={busy} />
      <section className="card stack">
        <div className="row between">
          <h3>Các phiên kế hoạch</h3>
          {progress && <span className="muted small">Toàn Owner: hoàn thành {num(progress.completed)}/{num(progress.assigned_or_done)} bài đã giao</span>}
        </div>
        {rows == null ? <div className="muted" data-state="loading">Đang tải…</div> : rows.length === 0 ? <div className="muted" data-state="empty">Chưa có phiên kế hoạch.</div> : (
          <div className="table-wrap">
            <table className="dt">
              <thead><tr><th /><th>Phiên</th><th>Ngày tạo</th><th>Thời gian thực hiện</th><th>Website</th><th>Sản lượng</th><th>Viết mới / Viết lại</th><th>Tiến độ</th><th>Trạng thái</th><th>Phiên bản</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.session_ref}>
                    <td><input type="checkbox" aria-label="Chọn để so sánh" checked={left === r.session_ref || right === r.session_ref} onChange={() => pick(r.session_ref)} disabled={!!left && !!right && left !== r.session_ref && right !== r.session_ref} /></td>
                    <td>{r.title}</td>
                    <td>{dayLabel(r.created_at)}</td>
                    <td>{monthLabel(r.period_start)} – {monthLabel(r.period_end)}</td>
                    <td className="num">{r.site_count}</td>
                    <td className="num">{num(r.target)}</td>
                    <td className="num">{num(r.new)} / {num(r.rewrite)}</td>
                    <td className="num">{r.progress_percent == null ? '—' : r.progress_percent + '%'}</td>
                    <td>{STATUS[r.status] || r.status}{r.phase && PHASE[r.phase] && r.phase !== 'legacy' ? ' · ' + PHASE[r.phase] : ''}{r.eligibility && r.eligibility.eligible === false && <span className="pill pill-danger small" data-field="session-ineligible" title={r.eligibility.note || ''}> {r.eligibility.label || 'Chưa đủ điều kiện triển khai'}</span>}</td>
                    <td className="num">{r.revision}</td>
                    <td><button className="link" onClick={() => setOpened(opened && opened.session_ref === r.session_ref ? null : r)}>{opened && opened.session_ref === r.session_ref ? 'Đóng' : 'Xem'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="row">
          <span className="muted small">{left || right ? 'So sánh: ' + title(left) + ' ↔ ' + title(right) : 'Chọn hai phiên để so sánh.'}</span>
          <button data-act="compare" disabled={!left || !right || !!busy} title={!left || !right ? 'Chọn đủ hai phiên' : ''} onClick={() => run('compare', async () => { const r = await transport.compare(left, right); setResult(r); return r; })}>So sánh</button>
        </div>
      </section>

      {opened && (
        <section className="card stack" data-panel="history-session">
          <h3>{opened.title}</h3>
          <div className="muted small">Cửa sổ dữ liệu phân tích GSC: {opened.gsc_window ? dayLabel(opened.gsc_window.start) + ' – ' + dayLabel(opened.gsc_window.end) : 'không có snapshot'} · Thời gian thực hiện: {monthLabel(opened.period_start)} – {monthLabel(opened.period_end)}</div>
          {!opened.has_snapshot && <div className="banner">Phiên này không có snapshot GSC. Không hiển thị số liệu thay thế.</div>}
          <div>Sản lượng {num(opened.target)} bài · đã giao {num(opened.assigned)} · hoàn thành {num(opened.completed)}</div>
          {opened.eligibility && opened.eligibility.eligible === false && <div className="banner warn small" data-state="session-ineligible">{opened.eligibility.label}. {opened.eligibility.note}</div>}
          <div className="row">
            {onOpenSession && opened.phase !== 'legacy' && <button onClick={() => onOpenSession(opened.session_ref)}>Mở trong Kế hoạch tổng quan</button>}
            <ExportButton transport={transport} sessionRef={opened.session_ref} />
          </div>
        </section>
      )}

      {result && (
        <section className="card stack" data-panel="compare">
          <h3>So sánh hai phiên</h3>
          <div className="muted small">Số liệu lấy từ snapshot GSC lưu lúc lập từng phiên. Thay đổi giữa hai phiên không chứng minh quan hệ nhân quả với kế hoạch.</div>
          <table className="dt">
            <thead><tr><th>Chỉ số</th><th>{title(left)}</th><th>{title(right)}</th><th>Chênh lệch</th></tr></thead>
            <tbody>
              <tr><td>Cửa sổ dữ liệu</td><td>{k.left_window ? dayLabel(k.left_window.start) + ' – ' + dayLabel(k.left_window.end) : 'Không có snapshot'}</td><td>{k.right_window ? dayLabel(k.right_window.start) + ' – ' + dayLabel(k.right_window.end) : 'Không có snapshot'}</td><td /></tr>
              <tr><td>Clicks</td><td className="num">{num(k.left_clicks)}</td><td className="num">{num(k.right_clicks)}</td><td className="num">{delta(k.left_clicks, k.right_clicks)}</td></tr>
              <tr><td>Impressions</td><td className="num">{num(k.left_impressions)}</td><td className="num">{num(k.right_impressions)}</td><td className="num">{delta(k.left_impressions, k.right_impressions)}</td></tr>
              <tr><td>CTR</td><td className="num">{k.left_ctr == null ? '—' : k.left_ctr + '%'}</td><td className="num">{k.right_ctr == null ? '—' : k.right_ctr + '%'}</td><td className="num">{delta(k.left_ctr, k.right_ctr, 2)}</td></tr>
              <tr><td>Vị trí trung bình</td><td className="num">{k.left_position ?? '—'}</td><td className="num">{k.right_position ?? '—'}</td><td className="num">{delta(k.left_position, k.right_position, 2)}</td></tr>
              <tr><td>Hoàn thành sản xuất</td><td className="num">{result.production && result.production.left ? result.production.left.completion_rate + '%' : '—'}</td><td className="num">{result.production && result.production.right ? result.production.right.completion_rate + '%' : '—'}</td><td /></tr>
            </tbody>
          </table>
          <h3>Theo website</h3>
          <table className="dt">
            <thead><tr><th>Website</th><th>Clicks</th><th>Impressions</th><th>Vị trí</th><th>Tỷ trọng</th><th>Ghi chú</th></tr></thead>
            <tbody>
              {(result.site_metrics || []).map((row) => {
                const w = (result.weight_delta || []).find((x) => Number(x.site_id) === Number(row.site_id)) || {};
                return (
                  <tr key={row.site_id}>
                    <td>{siteLabel(sites, row.site_id)}</td>
                    <td className="num">{num(row.left_clicks)} → {num(row.right_clicks)}</td>
                    <td className="num">{num(row.left_impressions)} → {num(row.right_impressions)}</td>
                    <td className="num">{row.left_position ?? '—'} → {row.right_position ?? '—'}</td>
                    <td className="num">{w.left_weight ?? '—'} → {w.right_weight ?? '—'}</td>
                    <td className="small">{row.note || ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
