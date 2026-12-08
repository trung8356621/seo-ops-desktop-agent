import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';

/**
 * V0.6 WP3 / WP8 — Remediation scope of one website: what Quarantine removed from growth, and the internal links
 * whose anchor uses a quarantined keyword (the article itself stays in growth; only the link goes to this backlog).
 * Quick Fix changes exactly one <a> element (anchor text or URL) with version + content-hash checks and a revision;
 * WordPress sync is a separate, explicit Manager action with its own status and retry. Nothing is deleted here.
 */
const REASON = { quarantined: 'Bài bị cách ly', focus_keyword_quarantined: 'Từ khóa chính bị cách ly' };
const QSTATE = {
  applied_pending_sync: ['Đã sửa trong SEO-OPS · chưa đồng bộ WordPress', 'pill-partial'], sync_queued: ['Đang đồng bộ WordPress', 'pill-partial'],
  synced: ['Đã đồng bộ WordPress', 'pill-ok'], sync_failed: ['Đồng bộ lỗi', 'pill-error'],
};
const BLOCKER = { active_editor_session: 'đang có người mở bài trong trình soạn thảo', open_content_project_task: 'bài đang nằm trong một Content Project chưa xong', scheduled_publish: 'bài đang có lịch đăng' };

export function RemediationView({ siteId, dataLanguage }) {
  const [scope, setScope] = useState(null);
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);
  const [linksPage, setLinksPage] = useState(1);
  const [fix, setFix] = useState(null); // link row being fixed
  const [msg, setMsg] = useState(null);
  const load = useCallback(async () => {
    const [s, r] = await Promise.all([unwrap(api.foundation.scope(siteId, dataLanguage)), unwrap(api.foundation.remediation(siteId, dataLanguage, page, linksPage))]);
    setScope(s); setData(r);
  }, [siteId, dataLanguage, page, linksPage]);
  useEffect(() => { load().catch((e) => setMsg(e.message)); }, [load]);
  if (!data) return <div className="stack">{msg ? <div className="banner danger small">{msg}</div> : <div className="muted">Đang tải…</div>}</div>;
  const art = data.articles;
  const links = data.anchor_links;
  const pages = (x) => Math.max(1, Math.ceil((x.total || 0) / (x.per_page || 50)));
  return (
    <div className="stack" data-view="remediation">
      {msg && <div className="banner small">{msg}</div>}
      {scope && (
        <div className="card row wrap small" data-rem="scope">
          <span>Tăng trưởng: <b>{scope.growth.keywords}</b> từ khóa · <b>{scope.growth.articles}</b> bài</span>
          <span>Quản trị (toàn bộ): {scope.admin.keywords} từ khóa · {scope.admin.articles} bài</span>
          <span>Cách ly: {scope.quarantine.keywords} từ khóa · {scope.quarantine.articles_quarantined} bài · {scope.quarantine.articles_focus_keyword_quarantined} bài có từ khóa chính bị cách ly</span>
          <span>Liên kết cần xử lý: <b>{scope.quarantine.anchor_links_backlog}</b></span>
        </div>
      )}
      <div className="muted small">Mở khóa Agent tăng trưởng không đòi hỏi xử lý xong danh sách này. Bài chỉ dùng từ khóa bị cách ly làm anchor vẫn ở phạm vi tăng trưởng.</div>

      <div className="card stack" data-rem="articles">
        <b>Bài ngoài phạm vi tăng trưởng ({art.total})</b>
        <table className="rt-table">
          <thead><tr><th>Bài viết</th><th>Lý do</th><th>Trạng thái</th></tr></thead>
          <tbody>{art.items.map((a) => (
            <tr key={a.ref} data-rem-article={a.ref}>
              <td>{a.title || <span className="muted">(không còn tồn tại)</span>}</td>
              <td className="small">{(a.reasons || []).map((r) => <span key={r} className="tag">{REASON[r] || r}</span>)}</td>
              <td className="small">{a.status}</td>
            </tr>
          ))}{art.items.length === 0 && <tr><td colSpan={3} className="empty">Không có bài nào bị loại khỏi tăng trưởng.</td></tr>}</tbody>
        </table>
        {pages(art) > 1 && <div className="row"><button disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button><span className="small">{page}/{pages(art)}</span><button disabled={page >= pages(art)} onClick={() => setPage(page + 1)}>›</button></div>}
      </div>

      <div className="card stack" data-rem="links">
        <b>Liên kết dùng từ khóa bị cách ly làm anchor ({links.total})</b>
        <table className="rt-table">
          <thead><tr><th>Bài chứa liên kết</th><th>Anchor</th><th>Đích</th><th /></tr></thead>
          <tbody>{links.items.map((l) => (
            <React.Fragment key={l.link_id}>
              <tr data-rem-link={l.link_id}>
                <td>{l.source_title}{l.source_in_growth ? <div className="muted small">vẫn trong phạm vi tăng trưởng</div> : null}</td>
                <td className="small"><b>{l.anchor}</b>{l.keyword ? <div className="muted">từ khóa: {l.keyword}</div> : null}</td>
                <td className="small">{l.target_title || l.target_url || '—'}</td>
                <td><button onClick={() => setFix(fix && fix.link_id === l.link_id ? null : l)} data-act="quick-fix">{fix && fix.link_id === l.link_id ? 'Đóng' : 'Sửa liên kết'}</button></td>
              </tr>
              {fix && fix.link_id === l.link_id && <tr><td colSpan={4}><QuickFixLink siteId={siteId} link={l} onDone={() => load().catch(() => {})} /></td></tr>}
            </React.Fragment>
          ))}{links.items.length === 0 && <tr><td colSpan={4} className="empty">Không có liên kết cần xử lý.</td></tr>}</tbody>
        </table>
        {pages(links) > 1 && <div className="row"><button disabled={linksPage <= 1} onClick={() => setLinksPage(linksPage - 1)}>‹</button><span className="small">{linksPage}/{pages(links)}</span><button disabled={linksPage >= pages(links)} onClick={() => setLinksPage(linksPage + 1)}>›</button></div>}
      </div>
    </div>
  );
}

// Article bodies may store text as HTML entities (&#xF4;): show the context as readable text.
const plain = (s) => { try { return new DOMParser().parseFromString(String(s || ''), 'text/html').documentElement.textContent || ''; } catch { return String(s || ''); } };

function QuickFixLink({ siteId, link, onDone }) {
  const [pv, setPv] = useState(null);
  const [anchor, setAnchor] = useState('');
  const [url, setUrl] = useState('');
  const [occ, setOcc] = useState(null);
  const [run, setRun] = useState(null); // { run_ref, state, tracking }
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const preview = useCallback(async (runRef = null) => {
    const p = await unwrap(api.foundation.linkPreview(siteId, link.link_id, runRef));
    if (p.article) setPv(p); // after an apply the rebuilt link may resolve to tracking only: keep the last preview
    if (p.tracking && p.tracking.run_ref) setRun((r) => ({ ...(r || {}), run_ref: p.tracking.run_ref, state: p.tracking.state, tracking: p.tracking }));
    return p;
  }, [siteId, link.link_id]);
  useEffect(() => { preview().catch((e) => setMsg(e.message)); }, [preview]);
  const apply = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await unwrap(api.foundation.linkApply(siteId, { linkId: link.link_id, newAnchor: anchor.trim() || undefined, newUrl: url.trim() || undefined, expectedVersion: pv.article.document_version, expectedBodyHash: pv.article.body_hash, occurrence: pv.occurrences.length > 1 ? occ : undefined }));
      setRun(r); setMsg('Đã sửa đúng một liên kết trong SEO-OPS (có revision). WordPress chưa được đồng bộ.');
      await preview(r.run_ref).catch(() => {});
      onDone();
    } catch (e) {
      setMsg(e.kind === 'conflict' ? `${e.message} — bài đã thay đổi; xem lại bản xem trước mới.` : e.message);
      await preview().catch(() => {});
    } finally { setBusy(false); }
  };
  const sync = async () => {
    setBusy(true); setMsg(null);
    try { const r = await unwrap(api.foundation.linkSync(siteId, run.run_ref)); setRun(r); setMsg(r.state === 'sync_failed' ? 'Đồng bộ WordPress lỗi — có thể thử lại.' : null); } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  if (!pv) return <div className="small muted">{msg || 'Đang đọc bài…'}</div>;
  const blocked = (pv.blockers || []).length > 0;
  const [sl, sc] = run ? QSTATE[run.state] || [run.state, ''] : [null, null];
  return (
    <div className="stack quick-fix" data-qf={link.link_id}>
      <div className="small">Bài: <b>{pv.article.title}</b> · phiên bản {pv.article.document_version} · chỉ sửa một thẻ liên kết (không đổi phần còn lại của bài).</div>
      {pv.occurrences.length === 0 && <div className="banner warn small">Không tìm thấy liên kết khớp chính xác (anchor + URL đích) trong nội dung hiện tại — không sửa được tự động.</div>}
      {pv.occurrences.length > 1 && (
        <div className="small">Có {pv.occurrences.length} chỗ khớp — chọn đúng một:
          {pv.occurrences.map((o) => <label key={o.index} className="row small"><input type="radio" name={`occ${link.link_id}`} checked={occ === o.index} onChange={() => setOcc(o.index)} /> …{plain(o.context)}…</label>)}
        </div>
      )}
      {pv.occurrences.length === 1 && <div className="small muted">…{plain(pv.occurrences[0].context)}…</div>}
      {blocked && <div className="banner warn small">Tạm không sửa được: {pv.blockers.map((b) => BLOCKER[b] || b).join(', ')}.</div>}
      {(!run || run.state === 'synced') && pv.occurrences.length > 0 && (
        <div className="row wrap">
          <label className="small">Anchor mới<input value={anchor} placeholder={pv.link.anchor} onChange={(e) => setAnchor(e.target.value)} data-qf="anchor" /></label>
          <label className="small">URL đích mới (tùy chọn)<input value={url} placeholder={pv.link.target_url || ''} onChange={(e) => setUrl(e.target.value)} data-qf="url" /></label>
          <button className="primary" disabled={busy || blocked || (!anchor.trim() && !url.trim()) || (pv.occurrences.length > 1 && occ === null)} onClick={apply} data-act="qf-apply">Áp dụng Quick Fix</button>
        </div>
      )}
      {run && (
        <div className="row wrap" data-qf="tracking">
          <span className={`pill ${sc}`}>{sl}</span>
          {['applied_pending_sync', 'sync_failed'].includes(run.state) && <button disabled={busy} onClick={sync} data-act="qf-sync" title="Gửi thay đổi lên WordPress thật của website này">{run.state === 'sync_failed' ? 'Thử đồng bộ lại' : 'Đồng bộ lên WordPress'}</button>}
          {run.state === 'sync_queued' && <button disabled={busy} onClick={() => preview(run.run_ref).catch((e) => setMsg(e.message))} data-act="qf-refresh">Cập nhật trạng thái</button>}
        </div>
      )}
      {msg && <div className="banner small">{msg}</div>}
    </div>
  );
}
