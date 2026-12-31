import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { useScreenContext } from '../command/screenContext.mjs';
import { auditScreen } from '../command/screens.mjs';

/**
 * SEO Audit menu — parity with the Web SEO Audit (Project Planner) Draft table and Publish modal.
 * Manual Plan = shared Draft → existing Smart Publish (per-domain monthly limit, writer capacity, Split handler).
 * Agent Plan items are listed with their own provenance; Plan lifecycle stays in Content Plans.
 * All figures come from the backend (same services as the Web); the Desktop only renders them.
 */

const PER_PAGE_OPTIONS = [25, 50, 100, 200];
const TYPE_TABS = [['all', 'Tất cả'], ['rewrite', 'Rewrite'], ['improve', 'Improve'], ['create', 'Create']];
const REVIEW_TABS = [['all', 'Tất cả', 'all'], ['unreviewed', 'Chưa duyệt', 'unreviewed'], ['reviewed', 'Đã duyệt', 'reviewed']];
const PROVENANCE = { manual_plan: 'Manual Plan', agent_plan: 'Agent Plan' };
const monthLabel = (ym) => (ym && /^\d{4}-\d{2}$/.test(ym) ? `${ym.slice(5)}/${ym.slice(0, 4)}` : 'Chọn tháng');
const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('vi-VN'));

export function SeoAuditView({ dataLanguage, provider }) {
  const [overview, setOverview] = useState(null);
  const [filters, setFilters] = useState({ domain: 'all', review: 'all', type: 'all', source: '' });
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(50);
  const [drafts, setDrafts] = useState(null);
  const [sel, setSel] = useState({});
  const [month, setMonth] = useState('');
  const [limit, setLimit] = useState('');
  const [limitInfo, setLimitInfo] = useState(null);
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);

  const loadOverview = useCallback(async () => {
    const o = await unwrap(api.seoAudit.overview(null, null));
    setOverview(o);
    setMonth((m) => m || o.publish_month || '');
  }, []);
  const loadDrafts = useCallback(async () => {
    const f = { page, per_page: perPage, ...(filters.domain !== 'all' ? { domain: filters.domain } : {}), ...(filters.review !== 'all' ? { review: filters.review } : {}), ...(filters.type !== 'all' ? { type: filters.type } : {}), ...(filters.source ? { source: filters.source } : {}) };
    const d = await unwrap(api.seoAudit.drafts(f));
    setDrafts(d);
    if (d.page !== page) setPage(d.page);
  }, [page, perPage, filters]);
  useEffect(() => { loadOverview().catch((e) => setMsg(e.message)); }, [loadOverview]);
  useEffect(() => { setSel({}); loadDrafts().catch((e) => setMsg(e.message)); }, [loadDrafts]);

  // Sticky-bar figures (formula + "Còn thiếu") follow the Web: they depend on Tháng Publish and Giới hạn/tháng.
  useEffect(() => {
    if (!month) { setLimitInfo(null); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      unwrap(api.seoAudit.publishPreview({ month, limit: limit === '' ? null : Number(limit) }))
        .then((p) => { if (live) setLimitInfo(p); })
        .catch((e) => { if (live) setMsg(e.message); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [month, limit]);

  const setFilter = (k, v) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); };
  const ids = Object.keys(sel).filter((k) => sel[k]).map(Number);
  const rows = (drafts && drafts.rows) || [];
  useScreenContext('seo-audit', auditScreen({ filters, month, drafts, selected: ids }));
  const allOnPage = rows.length > 0 && rows.every((r) => sel[r.id]);
  const run = async (label, fn, after) => {
    setBusy(label); setMsg(null);
    try { const r = await fn(); await Promise.all([loadDrafts(), loadOverview()]); setSel({}); if (after) setMsg(after(r)); } catch (e) { setMsg(e.message); } finally { setBusy(null); }
  };
  const autoLimit = limitInfo && limitInfo.auto_limit;
  // Partial removal: the backend archives the removable items and lists the ones it skipped with a reason.
  const removedMessage = (r) => {
    const removed = r && r.removed != null ? r.removed : (r && r.result && r.result.metadata && r.result.metadata.affected_count) || 0;
    const skipped = (r && Array.isArray(r.skipped) ? r.skipped : []);
    const head = `Đã gỡ ${removed} mục khỏi Draft (bài viết gốc được giữ nguyên).`;
    if (!skipped.length) return head;
    const reasons = [...new Set(skipped.map((x) => x.reason))].join(' ');
    return `${head} Bỏ qua ${skipped.length} mục (#${skipped.slice(0, 8).map((x) => x.task_id).join(', #')}${skipped.length > 8 ? ', …' : ''}): ${reasons}`;
  };
  const effectiveLimit = limitInfo ? limitInfo.limit : 0;
  const canPublish = !!month && effectiveLimit > 0;
  const sites = (drafts && drafts.sites) || {};
  const counts = (drafts && drafts.counts) || { all: 0, reviewed: 0, unreviewed: 0 };
  const sp = overview && overview.site_planning;
  const wc = overview && overview.writer_capacity;
  const writersAll = wc && wc.status === 'ok' && Array.isArray(wc.writers) ? wc.writers : [];

  return (
    <div className="stack audit" data-view="seo-audit">
      <div className="audit-sticky" data-audit="sticky">
        <div className="audit-sticky__main">
          <h3 className="audit-title">Danh sách nháp<span className="muted"> · {fmt(overview ? overview.draft.counts.all : null)}</span></h3>
          <div className="audit-sticky__actions">
            <label className="audit-field">Tên miền
              <select value={filters.domain} onChange={(e) => setFilter('domain', e.target.value)} data-audit="filter-domain">
                <option value="all">Tất cả tên miền</option>
                {Object.entries(sites).map(([id, d]) => <option key={id} value={id}>{d}</option>)}
              </select>
            </label>
            <label className="audit-field">Giới hạn/tháng
              <input type="number" min="1" step="1" value={limit === '' ? (autoLimit && autoLimit.valid ? autoLimit.limit : '') : limit} onChange={(e) => setLimit(e.target.value === '' ? '' : String(Math.max(1, Number(e.target.value))))} data-audit="limit" style={{ width: 72 }} />
            </label>
            <label className="audit-field">Tháng Publish
              <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} data-audit="month" style={{ width: 140 }} />
            </label>
            <button className="primary" disabled={!canPublish || !!busy} title={canPublish ? '' : 'Vui lòng chọn Tháng Publish trước khi Publish'} onClick={() => setDialog(true)} data-act="open-publish">Publish</button>
          </div>
        </div>
        <div className="audit-sticky__sub small">
          <span className={autoLimit && !autoLimit.valid && limit === '' ? 'warn-text' : ''} data-audit="formula">
            {limitInfo ? (limitInfo.is_custom ? `Hạn mức tùy chỉnh (gốc: ${autoLimit.formula_text})` : autoLimit.formula_text) : (month ? 'Đang tính hạn mức…' : 'Chọn Tháng Publish để tính hạn mức')}
          </span>
          {limitInfo && limitInfo.total_missing !== null && <b data-audit="missing">Còn thiếu: <span className="brand-text">{fmt(limitInfo.total_missing)}</span> bài</b>}
        </div>
      </div>

      {msg && <div className="banner neutral small" data-audit="msg">{msg}</div>}

      {overview && (
        <div className="metrics audit-metrics" data-audit="overview">
          <div className="metric"><div className="metric-label">Draft chung</div><div className="metric-value">{fmt(overview.draft.counts.all)}</div><div className="metric-note">{fmt(overview.draft.counts.reviewed)} đã duyệt · {fmt(overview.draft.counts.unreviewed)} chưa</div></div>
          <div className="metric"><div className="metric-label">Kế hoạch website</div><div className="metric-value">{sp && sp.status === 'ok' ? (sp.rows || []).length : '—'}</div><div className="metric-note">{sp && sp.status !== 'ok' ? `không khả dụng (${sp.reason})` : `tháng ${monthLabel(overview.month)}`}</div></div>
          <div className="metric"><div className="metric-label">Writer khả dụng</div><div className="metric-value">{writersAll.filter((w) => w.assignable).length}<small>/{writersAll.length}</small></div><div className="metric-note">capacity tháng {monthLabel(overview.month)}</div></div>
          <div className="metric"><div className="metric-label">Nguồn</div><div className="metric-value">{fmt(drafts ? drafts.source_counts.manual_plan : null)}<small> Manual</small></div><div className="metric-note">{fmt(drafts ? drafts.source_counts.agent_plan : null)} Agent Plan{drafts && drafts.unassigned ? ` · ${drafts.unassigned} chưa có tên miền (sửa trên Web)` : ''}</div></div>
        </div>
      )}

      <div className="audit-filters" data-audit="filters">
        <div className="seg" data-audit="filter-review">
          {REVIEW_TABS.map(([k, label, c]) => <button key={k} className={filters.review === k ? 'on' : ''} onClick={() => setFilter('review', k)} data-review-tab={k}>{label} <span className="seg-count">{fmt(counts[c])}</span></button>)}
        </div>
        <div className="seg" data-audit="filter-type">
          <span className="seg-label">Loại</span>
          {TYPE_TABS.map(([k, label]) => <button key={k} className={filters.type === k ? 'on' : ''} onClick={() => setFilter('type', k)} data-type-tab={k}>{label}</button>)}
        </div>
        <label className="audit-field">Nguồn
          <select value={filters.source} onChange={(e) => setFilter('source', e.target.value)} data-audit="filter-source">
            <option value="">Tất cả nguồn</option><option value="manual_plan">Manual Plan</option><option value="agent_plan">Agent Plan</option>
          </select>
        </label>
        {ids.length > 0 && (
          <div className="audit-bulk" data-audit="bulk">
            <span className="small"><b>{ids.length}</b> đã chọn</span>
            <button disabled={!!busy} onClick={() => run('review', () => unwrap(api.seoAudit.review(ids, true)), (r) => `Đã đánh dấu duyệt ${r.changed} mục.`)} data-act="review">Đánh dấu đã duyệt</button>
            <button disabled={!!busy} onClick={() => run('unreview', () => unwrap(api.seoAudit.review(ids, false)), (r) => `Bỏ duyệt ${r.changed} mục.`)} data-act="unreview">Bỏ duyệt</button>
            <button className="danger-ghost" disabled={!!busy} onClick={() => { if (window.confirm(`Gỡ ${ids.length} mục khỏi Draft? Bài SEO Audit sẽ được cách ly theo tên miền.`)) run('remove', () => unwrap(api.seoAudit.remove(ids, null)), removedMessage); }} data-act="remove">Gỡ khỏi Draft</button>
          </div>
        )}
      </div>

      <div className="audit-table-wrap">
        <table className="audit-table" data-audit="drafts">
          <thead>
            <tr>
              <th className="c-check"><input type="checkbox" checked={allOnPage} onChange={() => setSel(allOnPage ? {} : Object.fromEntries(rows.map((r) => [r.id, true])))} data-check="page" aria-label="Chọn trang này" /></th>
              <th className="c-stt">STT</th><th>Bài viết</th><th className="c-domain">Tên miền</th><th>Từ khóa</th><th className="c-post">Loại bài</th><th className="c-plan">Kế hoạch</th><th className="c-src">Nguồn</th><th className="c-review">Duyệt</th><th className="c-links">Link chèn</th><th className="c-added">Thêm lúc</th><th className="c-act" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-draft={r.id} className={sel[r.id] ? 'is-selected' : ''}>
                <td className="c-check"><input type="checkbox" checked={!!sel[r.id]} onChange={() => setSel((s) => ({ ...s, [r.id]: !s[r.id] }))} data-check={r.id} /></td>
                <td className="c-stt muted">{r.stt}</td>
                <td>
                  <div className="audit-article"><Cell value={r.title} onSave={(v) => run('edit', () => unwrap(api.seoAudit.edit(r.id, { title: v })))} field="title" />{(r.type !== 'create' || (r.seo_score_label && r.seo_score_label !== '—')) && <span className="muted small"> · SEO {r.seo_score_label}</span>}</div>
                  {(r.planning_description || r.description || r.rewrite_reason) && <div className="audit-desc">{r.planning_description || r.rewrite_reason || r.description}</div>}
                </td>
                <td className="c-domain small">{r.domain || '—'}</td>
                <td><Cell value={r.keyword} onSave={(v) => run('edit', () => unwrap(api.seoAudit.edit(r.id, { keyword: v })))} field="keyword" /></td>
                <td className="c-post small">{r.post_type_label || '—'}</td>
                <td className="c-plan"><span className={`pill plan-${r.type}`}>{r.plan_label || r.type}</span></td>
                <td className="c-src small"><span className={`pill src-${r.planning_source}`} data-source={r.planning_source}>{PROVENANCE[r.planning_source] || 'Manual Plan'}</span>{r.source_label && r.source_label !== 'Manual' && <div className="muted" data-source-detail="1">{r.source_label}</div>}</td>
                <td className="c-review small">{r.planning_reviewed ? <span className="ok-text">Đã duyệt</span> : <span className="muted">Chưa duyệt</span>}</td>
                <td className="c-links small" title={(r.embed_links || []).map((l) => l.url || l.target_url || '').filter(Boolean).join('\n')}>{(r.embed_links || []).length || '—'}</td>
                <td className="c-added small muted" title={r.added_at || ''}>{r.added_label || '—'}</td>
                <td className="c-act">
                  <button className="link small" disabled={!!busy || (!r.site_id && !r.planning_reviewed)} onClick={() => run('review', () => unwrap(api.seoAudit.review([r.id], !r.planning_reviewed)))} data-row-act="toggle-review">{r.planning_reviewed ? 'Bỏ duyệt' : 'Duyệt'}</button>
                </td>
              </tr>
            ))}
            {drafts && rows.length === 0 && <tr><td colSpan={12} className="empty">Không có mục Draft phù hợp bộ lọc trong phạm vi của bạn.</td></tr>}
            {!drafts && <tr><td colSpan={12} className="empty">Đang tải…</td></tr>}
          </tbody>
        </table>
      </div>
      {drafts && <Pager page={drafts.page} lastPage={drafts.last_page} total={drafts.total} perPage={drafts.per_page} onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />}

      {dialog && <PublishDialog month={month} limit={limit === '' ? null : Number(limit)} provider={provider} dataLanguage={dataLanguage} onClose={() => setDialog(false)} onDone={(text) => { setDialog(false); setMsg(text); Promise.all([loadDrafts(), loadOverview()]).catch(() => {}); }} />}
    </div>
  );
}

function Pager({ page, lastPage, total, perPage, onPage, onPerPage }) {
  const from = total ? (page - 1) * perPage + 1 : 0;
  const to = Math.min(total, page * perPage);
  const pages = [];
  for (let p = Math.max(1, page - 2); p <= Math.min(lastPage, page + 2); p++) pages.push(p);
  return (
    <div className="audit-pager" data-audit="pager">
      <span className="small muted" data-audit="range">Hiển thị {fmt(from)}–{fmt(to)} / {fmt(total)}</span>
      <div className="row">
        <button disabled={page <= 1} onClick={() => onPage(1)} data-page="first">«</button>
        <button disabled={page <= 1} onClick={() => onPage(page - 1)} data-page="prev">‹</button>
        {pages.map((p) => <button key={p} className={p === page ? 'on' : ''} onClick={() => onPage(p)} data-page={p}>{p}</button>)}
        <button disabled={page >= lastPage} onClick={() => onPage(page + 1)} data-page="next">›</button>
        <button disabled={page >= lastPage} onClick={() => onPage(lastPage)} data-page="last">»</button>
        <select value={perPage} onChange={(e) => onPerPage(Number(e.target.value))} data-audit="per-page" style={{ width: 92 }}>
          {PER_PAGE_OPTIONS.map((n) => <option key={n} value={n}>{n} / trang</option>)}
        </select>
      </div>
    </div>
  );
}

/** Web "Tạo dự án thực thi" modal: per-domain allocation, writer workload/capacity, summary, Create Project. */
function PublishDialog({ month, limit, provider, dataLanguage, onClose, onDone }) {
  const [state, setState] = useState(null);
  const [included, setIncluded] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [matchLinks, setMatchLinks] = useState(false);
  const reqId = useRef(0);

  const load = useCallback(async (writerIds) => {
    const id = ++reqId.current;
    setLoading(true);
    try {
      const s = await unwrap(api.seoAudit.publishPreview({ month, limit, writerIds }));
      if (id !== reqId.current) return;
      setState(s);
      setIncluded(s.included_writer_ids);
    } catch (e) { if (id === reqId.current) setError(e.message); } finally { if (id === reqId.current) setLoading(false); }
  }, [month, limit]);
  useEffect(() => { load(null); }, [load]);

  const toggle = (writerId, on) => {
    const next = (state.writers || []).map((w) => w.id).filter((wid) => (wid === writerId ? on : (included || []).includes(wid)));
    setIncluded(next);
    load(next);
  };
  const sp = state && state.smart_publish;
  const writers = (state && state.writers) || [];
  const inc = writers.filter((w) => w.included);
  const exc = writers.filter((w) => !w.included);
  const totalRemaining = inc.reduce((s, w) => s + Math.max(0, w.remaining), 0);
  const canCreate = !!state && state.can_create && !loading && !submitting;

  const submit = async () => {
    setSubmitting(true); setError(null);
    try {
      const r = await unwrap(api.seoAudit.publish({ month, limit, writerIds: included, previewHash: state.preview_hash, matchLinks, provider, dataLanguage }));
      const md = (r.result && r.result.metadata) || {};
      const moved = md.moved_count ?? md.assigned_items ?? 0;
      const projects = md.project_count ?? (md.execution_project_ids || []).length;
      onDone(`Đã phân công bài: ${moved} bài vào ${Math.max(1, projects || 0)} dự án${md.unallocated_count ? ` · ${md.unallocated_count} chưa phân bổ (hết capacity)` : ''}${r.matching ? ` · khớp ${r.matching.matched} Internal Link` : ''}.`);
    } catch (e) {
      setError(e.message);
      if (e.kind === 'conflict') load(included);
    } finally { setSubmitting(false); }
  };

  return (
    <div className="audit-overlay" onClick={() => !submitting && onClose()} data-audit="publish-dialog" role="dialog" aria-modal="true" aria-labelledby="audit-publish-title">
      <div className="audit-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="audit-dialog__header">
          <h3 id="audit-publish-title">Tạo dự án thực thi</h3>
          <div className="small muted" data-split="eligible">{state ? `${fmt(state.reviewed_count)} bài đã duyệt sẵn sàng` : 'Đang tải…'}</div>
          {error && <div className="banner danger small" data-split="error" role="alert"><b>Không tạo được dự án thực thi</b><div>{error}</div></div>}
        </div>
        <div className="audit-dialog__scroll">
          <div className="audit-field-block">
            <div className="small muted">Target month</div>
            <div className="audit-readonly" data-split="target-month">{monthLabel(month)}</div>
          </div>
          <div className="audit-dialog__grid">
            <fieldset className="audit-pane" data-split-pane="items">
              <legend>Số bài</legend>
              {sp ? (
                <>
                  <table className="audit-alloc" data-smart-publish-preview="1">
                    <thead><tr><th>Domain</th><th className="num">Đã phân phối</th><th className="num">Giới hạn</th><th className="num">Sẽ Publish</th><th className="num">Draft còn lại</th></tr></thead>
                    <tbody>{sp.rows.map((r) => <tr key={r.site_id} data-alloc-site={r.site_id}><td>{r.domain}</td><td className="num">{fmt(r.existing)}</td><td className="num">{fmt(r.limit)}</td><td className="num strong">{fmt(r.publish_count)}</td><td className="num">{fmt(r.kept_in_draft)}</td></tr>)}</tbody>
                    <tfoot><tr><td>Tổng ({(sp.receiving_domains || []).length} domain nhận bài)</td><td className="num">—</td><td className="num">—</td><td className="num strong" data-smart-publish-count="1">{fmt(sp.total_publish)}</td><td className="num">{fmt(sp.total_kept)}</td></tr></tfoot>
                  </table>
                  {!sp.can_publish && <p className="warn-text small">Tất cả site trong tháng {sp.month_label} đã đạt hạn mức hoặc chưa có Draft đã duyệt phù hợp.</p>}
                </>
              ) : <p className="small muted">{state && state.blocked_reason ? state.blocked_reason : 'Đang tính phân bổ...'}</p>}
            </fieldset>
            <fieldset className="audit-pane" data-split-pane="writers">
              <legend><span>Người phụ trách — {monthLabel(month)}</span><span className="small muted" data-split="total-remaining">Tổng còn thiếu: {fmt(totalRemaining)} bài</span></legend>
              {loading && <div className="small muted" data-split="loading">Đang tính phân bổ...</div>}
              <div className={loading ? 'is-loading' : ''}>
                {inc.map((w) => (
                  <div className="audit-writer" key={w.id} data-split-writer={w.id} data-included="1">
                    <div>
                      <div className="audit-writer__name">{w.name}</div>
                      <div className="audit-writer__stats small">
                        <span>{fmt(w.current)} hiện có</span><span>Capacity: {fmt(w.capacity)}</span>
                        {w.capacity_zero ? <span className="warn-text">Capacity 0</span> : w.capacity_full ? <span className="warn-text">Hết capacity</span> : (
                          <>
                            <span>Remaining: {fmt(Math.max(0, w.remaining))}</span>
                            <span className="brand-text strong" data-split="new">+{fmt(w.new_allocation)} mới{w.project_count > 1 ? ` · ${w.project_count} dự án` : ''}</span>
                            <span data-split="result">Result: {fmt(w.resulting)} / {fmt(w.capacity)}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <button className="link" title="Loại khỏi phân công" aria-label="Loại khỏi phân công" disabled={submitting} onClick={() => toggle(w.id, false)} data-split-exclude={w.id}>✕</button>
                  </div>
                ))}
                {writers.length === 0 && state && <p className="small muted">Không có người phụ trách khả dụng.</p>}
                {writers.length > 0 && inc.length === 0 && <p className="small warn-text">Giữ ít nhất một người phụ trách.</p>}
                {exc.length > 0 && (
                  <div className="audit-excluded" data-split="excluded">
                    <div className="small muted">Đã loại</div>
                    {exc.map((w) => (
                      <div className="audit-writer is-excluded" key={w.id} data-split-writer={w.id} data-included="0">
                        <div><div className="audit-writer__name">{w.name}</div><div className="audit-writer__stats small"><span>{fmt(w.current)} hiện có</span><span>Capacity: {fmt(w.capacity)}</span>{w.capacity_zero && <span className="warn-text">Capacity 0</span>}</div></div>
                        <button disabled={w.capacity_zero || submitting} onClick={() => toggle(w.id, true)} data-split-add-back={w.id}>Thêm lại</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </fieldset>
          </div>
          {state && state.selected > 0 && (
            <div className="audit-summary" data-split="summary">
              <div className="strong small">Tóm tắt Publish</div>
              <div className="small">Target month: {monthLabel(month)} · Chọn: {fmt(state.selected)} · Domains: {fmt(state.domain_count)} · Writers: {fmt(inc.length)}</div>
              {state.domain_rows.length > 0 && (
                <>
                  <div className="small muted">Phân bổ theo tên miền</div>
                  <ul className="audit-domain-list">{state.domain_rows.map((d) => <li key={d.site_id}><span>{d.domain}</span><span>{fmt(d.count)} <span className="muted">({Number(d.percent).toFixed(1)}%)</span></span></li>)}</ul>
                </>
              )}
              {state.domain_warning && (
                <div className="banner warn small" data-split="domain-warning" role="status">
                  <b>⚠ Phân bổ nội dung đang lệch</b>
                  <div>{state.domain_warning.domain} có {state.domain_warning.count}/{state.domain_warning.total} bài ({Number(state.domain_warning.percent).toFixed(1)}%), khoảng {Number(state.domain_warning.articles_per_day).toFixed(1)} bài/ngày trong {monthLabel(month)}.</div>
                  <div>Hãy kiểm tra lại trước khi tạo dự án. Vẫn có thể tiếp tục.</div>
                </div>
              )}
            </div>
          )}
          <label className="small audit-links-opt" title={provider ? '' : 'Chọn Native Agent provider để khớp Internal Link'}>
            <input type="checkbox" checked={matchLinks} disabled={!provider || submitting} onChange={(e) => setMatchLinks(e.target.checked)} data-audit="match-links" style={{ width: 'auto' }} /> Khớp Internal Link (Agent) cho các bài sẽ Publish trước khi tạo dự án (bỏ qua bài Improve)
          </label>
        </div>
        <div className="audit-dialog__footer">
          <button disabled={submitting} onClick={onClose} data-split="cancel">Đóng</button>
          <button className="primary" disabled={!canCreate} onClick={submit} data-split="submit">{submitting ? 'Đang tạo...' : 'Tạo dự án'}</button>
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
    ? <input autoFocus value={v} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') { setV(value || ''); setEdit(false); } }} data-editing={field} className="audit-inline" />
    : <span onDoubleClick={() => setEdit(true)} title="Nhấp đúp để sửa" data-field={field} className="audit-editable">{value || <span className="muted">—</span>}</span>;
}

