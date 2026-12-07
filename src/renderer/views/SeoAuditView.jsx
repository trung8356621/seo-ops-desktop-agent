import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';

const nextMonth = () => { const d = new Date(); d.setMonth(d.getMonth() + 1); return d.toISOString().slice(0, 7); };
const writerList = (w) => (Array.isArray(w) ? w : (w && Array.isArray(w.writers) ? w.writers : []));

/** SEO Audit menu: Manual Plan = shared Draft → existing Publish (Agent Plan items publish from their own Plan Draft). */
export function SeoAuditView({ siteId, dataLanguage, provider }) {
  const [month, setMonth] = useState(nextMonth());
  const [overview, setOverview] = useState(null);
  const [filters, setFilters] = useState({ review: '', type: '' });
  const [drafts, setDrafts] = useState({ rows: [], counts: {} });
  const [sel, setSel] = useState({});
  const [writerIds, setWriterIds] = useState([]);
  const [matchLinks, setMatchLinks] = useState(false);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = useCallback(async () => {
    const f = { ...(siteId ? { site_id: siteId } : {}), ...(filters.review ? { review: filters.review } : {}), ...(filters.type ? { type: filters.type } : {}) };
    const [o, d] = await Promise.all([unwrap(api.seoAudit.overview(siteId, month)), unwrap(api.seoAudit.drafts(f))]);
    setOverview(o); setDrafts(d); setSel({});
  }, [siteId, month, filters]);
  useEffect(() => { load().catch((e) => setMsg(e.message)); }, [load]);
  const ids = Object.keys(sel).filter((k) => sel[k]).map(Number);
  const run = async (label, fn, after) => { setBusy(label); setMsg(null); try { const r = await fn(); await load(); if (after) setMsg(after(r)); } catch (e) { setMsg(e.message); } finally { setBusy(null); } };
  const writers = overview && overview.writer_capacity && overview.writer_capacity.status === 'ok' ? writerList(overview.writer_capacity) : [];
  const sp = overview && overview.site_planning;
  return (
    <div className="stack" data-view="seo-audit">
      <div className="row between">
        <h3>SEO Audit · Manual Plan</h3>
        <label>Tháng <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} data-audit="month" /></label>
      </div>
      {msg && <div className="banner small" data-audit="msg">{msg}</div>}
      {overview && (
        <div className="metrics" data-audit="overview">
          <div className="metric"><div className="metric-label">Draft chung</div><div className="metric-value">{overview.draft.counts.all}</div><div className="metric-note">{overview.draft.counts.reviewed} đã duyệt · {overview.draft.counts.unreviewed} chưa</div></div>
          <div className="metric"><div className="metric-label">Kế hoạch website</div><div className="metric-value">{sp && sp.status === 'ok' ? (sp.rows || []).length : '—'}</div><div className="metric-note">{sp && sp.status !== 'ok' ? `không khả dụng (${sp.reason})` : `tháng ${overview.month}`}</div></div>
          <div className="metric"><div className="metric-label">Writer khả dụng</div><div className="metric-value">{writers.filter((w) => w.assignable).length}</div><div className="metric-note">/{writers.length}</div></div>
        </div>
      )}
      <div className="row wrap">
        <select value={filters.review} onChange={(e) => setFilters({ ...filters, review: e.target.value })} data-audit="filter-review"><option value="">Mọi trạng thái duyệt</option><option value="unreviewed">Chưa duyệt</option><option value="reviewed">Đã duyệt</option></select>
        <select value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })} data-audit="filter-type"><option value="">Mọi loại</option><option value="rewrite">Rewrite</option><option value="create">Bài mới</option></select>
        <button disabled={!!busy || !ids.length} onClick={() => run('review', () => unwrap(api.seoAudit.review(ids, true)), (r) => `Đã đánh dấu duyệt ${r.changed} mục.`)} data-act="review">Duyệt</button>
        <button disabled={!!busy || !ids.length} onClick={() => run('unreview', () => unwrap(api.seoAudit.review(ids, false)), (r) => `Bỏ duyệt ${r.changed} mục.`)} data-act="unreview">Bỏ duyệt</button>
        <button disabled={!!busy || !ids.length} onClick={() => run('remove', () => unwrap(api.seoAudit.remove(ids, null)), (r) => `Đã gỡ ${r.removed ?? r.changed ?? ids.length} mục khỏi Draft.`)} data-act="remove">Gỡ khỏi Draft</button>
      </div>
      <div className="table-wrap">
        <table className="rt-table" data-audit="drafts">
          <thead><tr><th style={{ width: 28 }} /><th>Tiêu đề</th><th>Từ khóa</th><th>Website</th><th>Loại</th><th>Nguồn</th><th>Duyệt</th><th>Link chèn</th></tr></thead>
          <tbody>{drafts.rows.map((r) => (
            <tr key={r.id} data-draft={r.id}>
              <td><input type="checkbox" checked={!!sel[r.id]} onChange={() => setSel((s) => ({ ...s, [r.id]: !s[r.id] }))} data-check={r.id} /></td>
              <td><Cell value={r.title} onSave={(v) => run('edit', () => unwrap(api.seoAudit.edit(r.id, { title: v })))} field="title" /></td>
              <td><Cell value={r.keyword} onSave={(v) => run('edit', () => unwrap(api.seoAudit.edit(r.id, { keyword: v })))} field="keyword" /></td>
              <td className="small">{r.domain}</td>
              <td className="small">{r.plan_label || r.type}</td>
              <td className="small"><span className="pill" data-source={r.planning_source}>{r.planning_source === 'agent_plan' ? 'Agent Plan' : 'Manual'}</span> <span className="muted">{r.source_label}</span></td>
              <td className="small">{r.planning_reviewed ? '✓' : '—'}</td>
              <td className="small">{(r.embed_links || []).length || '—'}</td>
            </tr>
          ))}{drafts.rows.length === 0 && <tr><td colSpan={8} className="empty">Draft chung trống trong phạm vi của bạn.</td></tr>}</tbody>
        </table>
      </div>
      <div className="card stack" data-audit="publish-box">
        <b>Publish (luồng Content Project hiện có)</b>
        <div className="row wrap">
          <select multiple value={writerIds.map(String)} onChange={(e) => setWriterIds([...e.target.selectedOptions].map((o) => Number(o.value)))} data-audit="writers" style={{ minWidth: 220, minHeight: 60 }}>
            {writers.map((w) => <option key={w.id} value={w.id} disabled={!w.assignable}>{w.name} · còn {w.remaining}</option>)}
          </select>
          <label className="small"><input type="checkbox" checked={matchLinks} onChange={(e) => setMatchLinks(e.target.checked)} disabled={!siteId || !provider} data-audit="match-links" /> Khớp Internal Link (Agent) trước khi Publish</label>
          <button className="primary" disabled={!!busy || !ids.length || !writerIds.length} onClick={() => run('publish', () => unwrap(api.seoAudit.publish({ taskIds: ids, writerIds, month, matchLinks, provider, siteId, dataLanguage })), (r) => `Publish: ${r.result && r.result.message ? r.result.message : 'xong'}${r.matching ? ` · khớp ${r.matching.matched} link` : ''}.`)} data-act="publish">Publish mục đã chọn ({ids.length})</button>
        </div>
      </div>
    </div>
  );
}

function Cell({ value, onSave, field }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(value || '');
  useEffect(() => setV(value || ''), [value]);
  const done = () => { setEdit(false); if (v !== (value || '')) onSave(v); };
  return edit
    ? <input autoFocus value={v} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') { setV(value || ''); setEdit(false); } }} data-editing={field} style={{ width: '100%' }} />
    : <span onDoubleClick={() => setEdit(true)} title="Nhấp đúp để sửa" data-field={field}>{value || <span className="muted">—</span>}</span>;
}
