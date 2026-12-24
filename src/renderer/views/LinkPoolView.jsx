import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';

const STATUS = { waiting: 'Đang chờ', matched: 'Đã khớp (chưa đạt)', fulfilled: 'Đã đạt (link có trong bài)', released: 'Đã trả về' };

/** Internal Link Pool: 100 = batch size, not capacity. Replenishment is an Agent proposal saved only on Manager confirm. */
export function LinkPoolView({ siteId, dataLanguage, provider }) {
  const [data, setData] = useState({ counts: { waiting: 0, matched: 0, fulfilled: 0 }, items: [] });
  const [status, setStatus] = useState('');
  const [proposal, setProposal] = useState(null);
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = useCallback(async () => setData(await unwrap(api.linkPool.list(siteId, status || null))), [siteId, status]);
  useEffect(() => { setProposal(null); load().catch((e) => setMsg(e.message)); }, [load]);
  if (!siteId) return <div className="empty">Chọn một website để xem Internal Link Pool.</div>;
  const run = async (label, fn) => { setBusy(label); setMsg(null); try { await fn(); } catch (e) { setMsg(e.message); } finally { setBusy(null); } };
  const propose = () => run('propose', async () => {
    const r = await unwrap(api.linkPool.propose({ siteId, dataLanguage, provider }));
    if (r.status !== 'ok') { setMsg(r.reason || r.status); return; }
    setProposal(r);
    setPick(Object.fromEntries(r.entries.map((e) => [e.article_id, true])));
  });
  const confirm = () => run('confirm', async () => {
    const entries = proposal.entries.filter((e) => pick[e.article_id]).map(({ article_id, reason, anchor_hint }) => ({ article_id, reason, anchor_hint }));
    const r = await unwrap(api.linkPool.confirm(siteId, dataLanguage, entries));
    setMsg(`Đã thêm ${r.added} bài vào Pool${r.skipped ? `, bỏ qua ${r.skipped} (đã có)` : ''}. Pool đang chờ: ${r.pool.waiting}.`);
    setProposal(null);
    await load();
  });
  const verify = () => run('verify', async () => {
    const r = await unwrap(api.linkPool.verify(siteId));
    setMsg(`Kiểm tra: đạt ${r.fulfilled || 0}, trả về ${r.released || 0}, còn chờ sinh bài ${r.pending || 0}.`);
    await load();
  });
  const c = data.counts;
  return (
    <div className="stack" data-view="link-pool">
      <h3>Internal Link Pool · site:{siteId}</h3>
      <div className="metrics" data-pool="counts">
        <div className="metric" data-metric="waiting"><div className="metric-label">Đang chờ</div><div className="metric-value">{c.waiting}</div></div>
        <div className="metric" data-metric="matched"><div className="metric-label">Đã khớp</div><div className="metric-value">{c.matched}</div><div className="metric-note">khớp ≠ đạt</div></div>
        <div className="metric" data-metric="fulfilled"><div className="metric-label">Đã đạt</div><div className="metric-value">{c.fulfilled}</div></div>
      </div>
      <div className="muted small">Mỗi lần bổ sung tối đa 100 bài (kích thước lô, không phải giới hạn Pool). Agent chỉ đề xuất từ dữ liệu link map của backend; không lưu gì cho đến khi bạn xác nhận.</div>
      {msg && <div className="banner small" data-pool="msg">{msg}</div>}
      <div className="row wrap">
        <button className="primary" disabled={!!busy || !provider} title={!provider ? 'Chọn Agent Provider ở thanh trên' : undefined} onClick={propose} data-act="propose">{busy === 'propose' ? 'Agent đang đề xuất…' : 'Đề xuất bổ sung (Agent, ≤100)'}</button>
        <button disabled={!!busy} onClick={verify} data-act="verify">Kiểm tra liên kết đã đạt</button>
        <select value={status} onChange={(e) => setStatus(e.target.value)} data-pool="status"><option value="">Tất cả (trừ đã bỏ)</option>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      {proposal && (
        <div className="card stack" data-pool="proposal">
          <b>Đề xuất của Agent: {proposal.entries.length} bài (đã quét {proposal.scanned})</b>
          {proposal.entries.length === 0 ? <div className="muted small">Agent không đề xuất bài nào.</div> : (
            <div className="table-wrap"><table className="rt-table"><thead><tr><th /><th>Bài đích</th><th>Lý do</th><th>Anchor gợi ý</th></tr></thead>
              <tbody>{proposal.entries.map((e) => (
                <tr key={e.article_id} data-proposal-entry={e.article_id}><td><input type="checkbox" checked={!!pick[e.article_id]} onChange={() => setPick((p) => ({ ...p, [e.article_id]: !p[e.article_id] }))} /></td>
                  <td><div>{e.title}</div><div className="muted small">{e.url}</div></td><td className="small">{e.reason}</td><td className="small">{e.anchor_hint}</td></tr>
              ))}</tbody></table></div>
          )}
          <div className="row"><button className="primary" disabled={!!busy || !Object.values(pick).some(Boolean)} title={!Object.values(pick).some(Boolean) ? 'Chọn ít nhất một bài' : undefined} onClick={confirm} data-act="confirm-replenish">Xác nhận thêm vào Pool</button><button onClick={() => setProposal(null)} data-act="discard-proposal">Bỏ đề xuất</button></div>
        </div>
      )}
      <div className="table-wrap">
        <table className="rt-table" data-pool="items">
          <thead><tr><th>Bài đích</th><th>Trạng thái</th><th>Anchor</th><th>Khớp với</th><th>Lô</th></tr></thead>
          <tbody>{data.items.map((r) => (
            <tr key={r.id} data-req={r.id} data-status={r.status}>
              <td><div>{r.target_title || r.target_ref}</div><div className="muted small">{r.target_url}</div></td>
              <td><span className={`pill pill-pool-${r.status}`}>{STATUS[r.status] || r.status}</span></td>
              <td className="small">{r.anchor_hint}</td>
              <td className="small">{r.matched_task_id ? `task:${r.matched_task_id}` : r.matched_item ? `idea #${r.matched_item}` : '—'}</td>
              <td className="small muted">{r.batch_ref}</td>
            </tr>
          ))}{data.items.length === 0 && <tr><td colSpan={5} className="empty">Pool trống.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
