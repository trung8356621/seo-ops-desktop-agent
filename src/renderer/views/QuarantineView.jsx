import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { RemediationView } from './RemediationView';

/** Shared persistent Quarantine (website + article/keyword): one store for Web dismiss and Desktop Plan quarantine. */
export function QuarantineView({ siteId, dataLanguage }) {
  const [type, setType] = useState('article');
  const [data, setData] = useState({ items: [], total: 0, page: 1, per_page: 50 });
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState({});
  const [msg, setMsg] = useState(null);
  const load = useCallback(async () => { if (type === 'remediation') return; setData(await unwrap(api.quarantine.list(siteId, type, page))); setSel({}); }, [siteId, type, page]);
  useEffect(() => { load().catch((e) => setMsg(e.message)); }, [load]);
  const chosen = data.items.filter((it) => sel[it.ref]);
  const restore = async (items) => {
    setMsg(null);
    try {
      const bySite = {};
      for (const it of items) (bySite[it.site_id] = bySite[it.site_id] || []).push(it.object_id);
      let n = 0;
      for (const [sid, ids] of Object.entries(bySite)) n += (await unwrap(api.quarantine.restore(Number(sid), type, ids))).restored;
      setMsg(`Đã khôi phục ${n} mục; chúng có thể trở lại thành ứng viên.`);
      await load();
    } catch (e) { setMsg(e.message); }
  };
  const pages = Math.max(1, Math.ceil(data.total / (data.per_page || 50)));
  return (
    <div className="stack" data-view="quarantine">
      <div className="row between">
        <h3>Quarantine · {siteId ? `site:${siteId}` : 'mọi website trong phạm vi'}</h3>
        <div className="tabs">{[['article', 'Bài viết'], ['keyword', 'Từ khóa'], ...(siteId ? [['remediation', 'Khắc phục (Remediation)']] : [])].map(([k, l]) => <button key={k} className={type === k ? 'on' : ''} onClick={() => { setType(k); setPage(1); }} data-qtype={k}>{l}</button>)}</div>
      </div>
      {type === 'remediation' && siteId ? <RemediationView siteId={siteId} dataLanguage={dataLanguage} /> : <>
      <div className="muted small">Cách ly là lâu dài và dùng chung giữa Web (Bỏ qua gợi ý) và Desktop (Cách ly trong Content Plan). Mục bị cách ly không được đề xuất lại cho đến khi khôi phục. Từ khóa bị cách ly và bài có từ khóa chính bị cách ly nằm ngoài phạm vi tăng trưởng của Agent.</div>
      {msg && <div className="banner small" data-q="msg">{msg}</div>}
      <div className="row"><button disabled={!chosen.length} title={!chosen.length ? 'Chọn ít nhất một mục' : undefined} onClick={() => restore(chosen)} data-act="restore-selected">Khôi phục ({chosen.length})</button><span className="muted small">{data.total} mục</span></div>
      <div className="table-wrap">
        <table className="rt-table" data-q="items">
          <thead><tr><th style={{ width: 28 }} /><th>Đối tượng</th><th>Website</th><th>Lý do</th><th>Nguồn</th><th>Thời gian</th><th /></tr></thead>
          <tbody>{data.items.map((it) => (
            <tr key={it.ref} data-qitem={it.ref}>
              <td><input type="checkbox" checked={!!sel[it.ref]} onChange={() => setSel((s) => ({ ...s, [it.ref]: !s[it.ref] }))} /></td>
              <td><div>{it.title || <span className="muted">(không còn tồn tại)</span>}</div><div className="muted small">{it.ref}{it.url ? ` · ${it.url}` : ''}</div></td>
              <td className="small">{it.domain || it.site_ref}</td>
              <td className="small">{it.reason || <span className="muted">—</span>}</td>
              <td className="small"><span className="pill">{it.source}</span></td>
              <td className="small muted">{it.created_at ? it.created_at.slice(0, 10) : ''}</td>
              <td className="row">
                {it.wp_admin_url && <button onClick={() => unwrap(api.quarantine.openWp(it.site_id, it.ref)).catch((e) => setMsg(e.message))} data-act="open-wp" title="Mở trong WordPress admin (chỉ xem/sửa ở WordPress; SEO-OPS không xóa bài)">WP admin</button>}
                <button onClick={() => restore([it])} data-act="restore">Khôi phục</button>
              </td>
            </tr>
          ))}{data.items.length === 0 && <tr><td colSpan={7} className="empty">Không có mục cách ly.</td></tr>}</tbody>
        </table>
      </div>
      {pages > 1 && <div className="row"><button disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button><span className="small">{page}/{pages}</span><button disabled={page >= pages} onClick={() => setPage(page + 1)}>›</button></div>}
      </>}
    </div>
  );
}
