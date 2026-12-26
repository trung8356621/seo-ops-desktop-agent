import React, { useEffect, useMemo, useState } from 'react';
import { siteLabel, monthLabel, num, errText } from './shared';
import { handoffRows, reasonCounts } from './plan-flow.mjs';

/**
 * Hands over a part of the month from Kế hoạch tổng quan: chosen employees (all their websites, or one website), only
 * articles whose Idea is approved. The backend decides what is ready; the confirm button sends the hash of the preview,
 * so exactly the listed articles are handed over and a repeated click creates nothing. The rest stays in the plan.
 */
export function HandoffPanel({ transport, sessionRef, workPlan, parts, sites, busy, run, onHanded }) {
  const [staff, setStaff] = useState([]);
  const [siteId, setSiteId] = useState(0);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null); // shown here: the page banner is out of sight while working in this section
  const rows = useMemo(() => handoffRows(workPlan, siteId), [workPlan, siteId]);
  const month = workPlan && workPlan.month;
  // A new draft (other month, new approvals, a finished part) makes the old preview meaningless.
  useEffect(() => { setPreview(null); }, [workPlan]);

  if (!workPlan || !transport.sessionHandoffPreview) return null;
  const chosen = staff.filter((id) => rows.some((r) => r.id === id));
  const selection = { month, staff_ids: chosen, ...(siteId ? { site_ids: [siteId] } : {}) };
  const toggle = (id) => { setPreview(null); setStaff(staff.includes(id) ? staff.filter((v) => v !== id) : [...staff, id]); };
  const siteIds = [...new Set((workPlan.items || []).map((i) => Number(i.site_id)))];

  return (
    <section className="card stack" data-section="handoff">
      <h3>Giao từng phần · tháng {monthLabel(month)}</h3>
      <div className="muted small">Chọn nhân viên để giao trước các bài đã duyệt Idea. Bài chưa giao vẫn ở kế hoạch tháng, giao tiếp ở lần sau.</div>
      <label className="row small">Website
        <select value={siteId} data-field="handoff-site" onChange={(e) => { setPreview(null); setSiteId(Number(e.target.value)); }}>
          <option value={0}>Tất cả</option>
          {siteIds.map((id) => <option key={id} value={id}>{siteLabel(sites, id)}</option>)}
        </select>
      </label>
      <div className="table-wrap">
        <table className="dt">
          <thead><tr><th>Nhân viên</th><th>Website</th><th className="num">Giao được ngay</th><th className="num">Còn trong kế hoạch</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-staff={r.id}>
                <td><label className="row"><input type="checkbox" checked={chosen.includes(r.id)} disabled={!!busy || r.ready === 0} onChange={() => toggle(r.id)} />{r.name}</label></td>
                <td className="small">{r.sites.map((s) => siteLabel(sites, s)).join(', ')}</td>
                <td className="num">{num(r.ready)}</td>
                <td className="num">{num(r.planned)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="muted">Không còn bài chờ giao trong lựa chọn này.</td></tr>}
          </tbody>
        </table>
      </div>
      {result && <div className={'banner ' + (result.ok ? 'ok' : 'warn')} role="status" data-field="handoff-result">{result.text}</div>}
      {!preview && (
        <div className="row">
          <button data-act="handoff-preview" disabled={!!busy || chosen.length === 0} onClick={() => run('handoff-preview', async () => { setResult(null); const p = await transport.sessionHandoffPreview(sessionRef, selection); setPreview(p); return p; })}>Xem trước phần giao</button>
        </div>
      )}
      {preview && (
        <div className="stack" data-state="handoff-confirm">
          <b>Sẽ giao {num(preview.items.length)} bài · còn lại {num(preview.remaining)} bài trong kế hoạch tháng</b>
          <ul className="small">{preview.by_staff.map((s) => <li key={s.staff_id}>{s.staff_name}: {num(s.new)} viết mới · {num(s.rewrite)} tối ưu</li>)}</ul>
          <details data-section="handoff-items">
            <summary>Danh sách bài sẽ giao</summary>
            <ul className="small">{preview.items.map((i) => <li key={i.key}>{siteLabel(sites, i.site_id)} · {i.keyword || i.title} · {i.staff_name}</li>)}</ul>
          </details>
          {preview.not_ready.length > 0 && (
            <div className="small" data-field="handoff-not-ready">Chưa giao được {num(preview.not_ready.length)} bài:
              <ul>{reasonCounts(preview.not_ready).map((g) => <li key={g.message}>{g.message}: {num(g.count)}</li>)}</ul>
            </div>
          )}
          {preview.blockers.map((b) => <div key={b.key} className="banner warn">{b.message}</div>)}
          <div className="row">
            <button className="primary" data-act="handoff-confirm" disabled={!!busy || preview.items.length === 0 || preview.blockers.length > 0}
              onClick={() => run('handoff', async () => {
                try {
                  const r = await transport.sessionHandoff(sessionRef, selection, preview.hash);
                  setStaff([]);
                  setResult({ ok: true, text: 'Đã giao ' + r.assigned + ' bài.' });
                  return r;
                } catch (e) {
                  setResult({ ok: false, text: errText(e).replace(/^[A-Z_]+: /, '') });
                  throw e;
                } finally {
                  // Also after an error: the answer may have been lost, or the plan changed. Read the real state again.
                  setPreview(null);
                  await onHanded().catch(() => {}); // the page reloads after every action anyway
                }
              }, 'Đã giao ' + preview.items.length + ' bài.')}>Giao {num(preview.items.length)} bài</button>
            <button className="link" disabled={!!busy} onClick={() => setPreview(null)}>Hủy</button>
          </div>
        </div>
      )}
      {(parts || []).length > 0 && (
        <details data-section="handoff-parts">
          <summary>Các phần đã giao ({parts.length})</summary>
          <ul className="small">{parts.map((p, n) => <li key={p.at + n}>{new Date(p.at).toLocaleString('vi-VN')}: {num(p.assigned)} bài · {(p.by_staff || []).map((s) => s.staff_name).join(', ')}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
