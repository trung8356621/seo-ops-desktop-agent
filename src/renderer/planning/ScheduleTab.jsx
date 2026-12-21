import React, { useCallback, useEffect, useState } from 'react';
import { Bar, StatusLine, monthLabel, num, useAction } from './shared';

function shiftMonth(m, delta) {
  const [y, mm] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mm - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

const WRITER_STATUS = { available: ['Còn năng lực', 'pill-ok'], full: ['Đã đủ', 'pill-partial'], excluded: ['Không tính', ''] };

/**
 * Lịch triển khai: the backend decides capacity and distribution. No writer checkboxes.
 * Future months are a projection only; assignment happens for the current month.
 */
export function ScheduleTab({ transport, monthDefault, onOpenProjects }) {
  const [month, setMonth] = useState(monthDefault || new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const { busy, error, notice, run } = useAction();

  const load = useCallback(async () => {
    setLoadError('');
    try { setData(await transport.schedule(month)); } catch (e) { setData(null); setLoadError((e && e.message) || 'Không đọc được lịch triển khai.'); }
  }, [transport, month]);
  useEffect(() => { load(); }, [load]);

  const canTopUp = data && data.is_current && data.session_ref && data.planned > 0 && data.usage_available !== false;

  return (
    <div className="stack" data-panel="schedule">
      <StatusLine error={error} notice={notice} busy={busy} />
      <section className="card stack">
        <div className="row between">
          <div className="row">
            <button data-act="month-prev" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Tháng trước">‹</button>
            <h3 data-field="schedule-month">Tháng {monthLabel(month)}</h3>
            <button data-act="month-next" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Tháng sau">›</button>
          </div>
          {data && <span className={'pill ' + (data.is_future ? '' : data.is_current ? 'pill-ok' : '')}>{data.is_future ? 'Dự kiến' : data.is_current ? 'Tháng hiện tại' : 'Đã qua'}</span>}
        </div>
        {loadError && <div className="banner danger">{loadError} <button onClick={load}>Thử lại</button></div>}
        {!data && !loadError && <div className="muted" data-state="loading">Đang tải…</div>}
        {data && data.usage_available === false && <div className="banner danger">{data.usage_error || 'Chưa xác định được năng lực nhân sự. Không giao bài.'}</div>}
        {data && (
          <>
            <div className="pl-facts">
              <div><span className="muted small">Tổng năng lực</span><b>{num(data.capacity)}</b></div>
              <div><span className="muted small">Đã giao</span><b>{num(data.assigned)}</b></div>
              <div><span className="muted small">Kế hoạch tổng quan cần thêm</span><b>{num(data.planned)}</b></div>
              <div><span className="muted small">Còn lại</span><b>{num(data.remaining)}</b></div>
              <div><span className="muted small">Nhân sự khả dụng</span><b>{data.writers_available}</b></div>
            </div>
            {data.capacity > 0 && <Bar value={data.assigned} total={data.capacity} />}
            {data.unplaced > 0 && <div className="banner warn">{data.unplaced} bài vượt năng lực còn lại của tháng.</div>}
            {data.is_future && <div className="muted small">Tháng tương lai chỉ là lịch dự kiến. Bài được giao khi đến tháng.</div>}
          </>
        )}
      </section>

      {data && (
        <section className="card stack">
          <h3>Nhân sự</h3>
          <div className="table-wrap">
            <table className="dt">
              <thead><tr><th>Nhân sự</th><th>Hạn mức</th><th>Đã giao</th><th>Dự kiến giao</th><th>Còn lại</th><th>Content Projects</th><th>Trạng thái</th></tr></thead>
              <tbody>
                {data.writers.map((w) => {
                  const [label, cls] = WRITER_STATUS[w.status] || WRITER_STATUS.excluded;
                  return (
                    <tr key={w.id}>
                      <td>{w.name || 'Nhân sự chưa đặt tên'}</td>
                      <td className="num">{num(w.capacity)}</td>
                      <td className="num">{w.assigned == null ? '—' : num(w.assigned)}</td>
                      <td className="num">{num(w.planned)}</td>
                      <td className="num">{w.remaining == null ? '—' : num(w.remaining)}</td>
                      <td className="small">{w.projects.length === 0 ? '—' : w.projects.map((p) => p.name + ' (' + p.tasks + ')').join(', ')}</td>
                      <td><span className={'pill ' + cls}>{label}</span></td>
                    </tr>
                  );
                })}
                {data.writers.length === 0 && <tr><td colSpan={7} className="muted">Chưa có nhân sự.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="muted small">Mỗi Content Project tối đa {data.pack_limit} bài. Hệ thống chia theo năng lực còn lại, không trùng mục, không tạo project rỗng, không tạo Shared Draft.</div>
          <div className="row">
            {canTopUp && <button className="primary" data-act="schedule-deploy" disabled={!!busy} onClick={() => run('topup', async () => { const r = await transport.scheduleDeploy(data.session_ref, month); await load(); return r; }, (r) => 'Đã giao thêm ' + ((r && r.assigned) || 0) + ' bài cho tháng này.')}>Giao phần còn lại tháng này</button>}
            {data.writers.some((w) => w.projects.length > 0) && onOpenProjects && <button onClick={() => onOpenProjects(data.writers.flatMap((w) => w.projects.map((p) => p.id)))}>Mở Content Project</button>}
          </div>
        </section>
      )}
    </div>
  );
}
