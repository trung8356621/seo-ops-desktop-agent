import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';

/**
 * Plans UI V2 (V0.4 WP5): Plan → Work Groups → Items. Group cards with problem / direction / coverage / action,
 * item rows with the system original (left) and the Agent's proposal (right), independent relevance / priority /
 * treatment chips, impact, index warning (publication year + Google site: link + stored Index Health), selection,
 * partial approval per group, 50-row pagination. Nothing runs without an explicit Manager action.
 */

const PAGE = 50;
const GROUP_STATUS = {
  pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Từ chối', applying: 'Đang áp dụng', applied: 'Đã áp dụng',
  partially_applied: 'Áp dụng một phần', failed: 'Lỗi', handed_off: 'Đã chuyển', decision_recorded: 'Đã ghi quyết định',
};
const GROUP_PILL = { pending: 'partial', approved: 'plan-approved', rejected: 'error', applying: 'partial', applied: 'ok', partially_applied: 'partial', failed: 'error', handed_off: 'plan-approved', decision_recorded: 'ok' };
const REJECT_REASON = {
  wordpress_page_not_in_rewrite_batches: 'Trang WordPress (trang hệ thống hoặc giới thiệu), không đưa vào lô viết lại',
  quarantined_or_excluded: 'Đang cách ly', reserved_by_active_content_plan: 'Đang được Content Plan khác giữ',
  not_published_in_website_or_language: 'Không còn đăng trên website hoặc khác ngôn ngữ', in_open_content_project_work: 'Đang trong Content Project',
  already_has_focus_article: 'Từ khóa đã có bài chính', hidden_from_seo: 'Từ khóa bị ẩn khỏi SEO', not_in_website_keyword_inventory: 'Không có trong kho từ khóa website',
};
const RELEVANCE = { irrelevant: ['Không liên quan', 'error'], limited: ['Hạn chế', 'partial'], adjacent: ['Lân cận', 'plan-approved'], direct: ['Trực tiếp', 'ok'], core: ['Cốt lõi', 'ok'] };
const ACTION_LABEL = {
  'keyword.keep': 'Giữ', 'keyword.limit': 'Giữ, hạn chế', 'keyword.exclude': 'Loại khỏi website', 'keyword.assign_topic': 'Chuyển chủ đề', 'keyword.assign_group': 'Chuyển nhóm từ khóa', 'keyword.new_article': 'Bài mới',
  'topic.keep': 'Giữ', 'topic.limit': 'Giữ, hạn chế', 'topic.exclude': 'Loại khỏi MCP', 'topic.merge_into': 'Gộp chủ đề (ghi quyết định)', 'topic.needs_content': 'Cần thêm nội dung',
  'article.keep': 'Giữ', 'article.limit': 'Giữ, không mở rộng', 'article.quick_fix': 'Sửa nhanh', 'article.rewrite': 'Viết lại', 'article.full_rewrite': 'Viết lại toàn bộ', 'article.quarantine': 'Cách ly',
  'internal_link.need_inbound': 'Cần inbound link', 'link_pool.replenish': 'Bổ sung Link Pool', 'content_plan.start': 'Mở Content Plan',
};
const RESULT_STATE = { applied: 'ok', unchanged: 'ok', recorded: 'ok', rejected: 'error', failed: 'error', queued: 'partial', running: 'partial', succeeded: 'ok', noop: 'ok', blocked: 'error', cancelled: 'unavailable' };

const fmtDate = (v) => (v ? String(v).slice(0, 10) : '—');
const textOf = (v) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function OriginalCell({ item }) {
  const o = item.original;
  if (!o) return <span className="muted small">Không tìm thấy trong website (giữ nguyên, đánh dấu chưa xác định)</span>;
  const t = item.ref.split(':')[0];
  return (
    <div className="pv2-orig">
      {t === 'keyword' && <><b>{o.phrase}</b>
        <div className="muted small">{[o.search_volume != null ? `SV ${o.search_volume}` : null, o.topic ? `Chủ đề: ${o.topic.name}${o.topic.membership_locked ? ' 🔒' : ''}` : 'Chưa có chủ đề', o.keyword_group ? `Nhóm: ${o.keyword_group.name}` : null, o.focus_article_ref ? `Bài trọng tâm ${o.focus_article_ref}` : null, o.excluded_in_website ? 'Đang bị loại khỏi website' : null].filter(Boolean).join(' · ')}</div></>}
      {t === 'topic' && <><b>{o.name}</b><div className="muted small">{o.keyword_count} từ khóa · {o.article_count} bài{o.locked ? ' · 🔒' : ''}{o.mcp_excluded ? ' · đang loại khỏi MCP' : ''}</div></>}
      {t === 'article' && <><b>{o.title}</b>
        <div className="muted small">{[o.focus_keyword ? `Từ khóa: ${o.focus_keyword}` : null, o.seo_score != null ? `SEO ${o.seo_score}` : null, o.inbound_sources != null ? `${o.inbound_sources} inbound` : null, `${o.outbound_internal || 0} outbound`, o.quarantined ? 'Đang cách ly' : null].filter(Boolean).join(' · ')}</div>
        {o.url && <div className="small pv2-url" title={o.url}>{o.url}</div>}</>}
      {t === 'keyword_group' && <><b>{o.name}</b><div className="muted small">{o.size} từ khóa</div></>}
    </div>
  );
}

function ProposedCell({ item, action }) {
  const p = item.proposed || {};
  const keys = Object.keys(p);
  return (
    <div className="pv2-prop">
      <span className="tag">{ACTION_LABEL[action] || action || 'Cần năng lực hệ thống'}</span>
      {keys.length > 0 && <dl className="pv2-kv">{keys.map((k) => <React.Fragment key={k}><dt>{k}</dt><dd>{textOf(p[k])}</dd></React.Fragment>)}</dl>}
      {item.reason && <div className="small">{item.reason}</div>}
      {item.enrichment && <div className="muted small">Phân loại: {Object.entries(item.enrichment).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(', ') : v}`).join(' · ')}</div>}
    </div>
  );
}

function IndexChip({ index }) {
  if (!index) return null;
  const h = index.index_health;
  return (
    <span className="pv2-index">
      {index.warn && <span className="pill pill-partial" title="Bài xuất bản gần đây — kiểm tra index trước khi viết lại/cách ly. Đây là gợi ý, không phải trạng thái index đã xác minh.">⚠ {index.label}</span>}
      {!index.warn && index.label && <span className="pill pill-unavailable">{index.label}</span>}
      {!index.label && <span className="muted small">chưa có ngày xuất bản</span>}
      {h && <span className={`pill pill-${h.status === 'indexed' ? 'ok' : 'partial'}`} title={`GSC Index Health đã lưu · quan sát ${fmtDate(h.observed_at)}`}>GSC: {h.status} · {fmtDate(h.observed_at)}</span>}
      {index.google_url && <button className="link small" onClick={() => api.plansV2.openGoogleSite(index.google_url)}>site: ↗</button>}
      {index.url_missing && <span className="muted small" title="Bài chưa có URL WordPress chính thức trong dữ liệu; không tạo link site:.">chưa có URL chính thức</span>}
    </span>
  );
}

function ImpactCell({ impact }) {
  if (!impact) return <span className="muted small">—</span>;
  const total = (impact.direct_count || 0) + (impact.indirect_count || 0);
  if (total === 0) return <span className="muted small">Không có quan hệ</span>;
  return (
    <details className="pv2-impact">
      <summary className="small">Trực tiếp {impact.direct_count} · Gián tiếp {impact.indirect_count}</summary>
      {['direct', 'indirect'].map((lvl) => (impact[lvl] || []).map((r, i) => (
        <div key={`${lvl}${i}`} className="small"><b>{lvl === 'direct' ? 'TT' : 'GT'}</b> {r.label}: {r.count}{r.refs && r.refs.length ? <span className="muted"> ({r.refs.slice(0, 6).join(', ')}{r.refs.length > 6 ? '…' : ''})</span> : null}</div>
      )))}
    </details>
  );
}

function GroupCard({ plan, g, st, onAct, busy }) {
  const [open, setOpen] = useState(g.items.length <= 10);
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState(new Set(st.selected || []));
  useEffect(() => setSel(new Set(st.selected || [])), [st.selected && st.selected.join('|')]);
  const pages = Math.max(1, Math.ceil(g.items.length / PAGE));
  const rows = g.items.slice(page * PAGE, page * PAGE + PAGE);
  const pending = st.status === 'pending' || st.status === 'failed';
  const toggle = (ref) => { const n = new Set(sel); n.has(ref) ? n.delete(ref) : n.add(ref); setSel(n); };
  const all = (on) => setSel(new Set(on ? g.items.map((i) => i.ref) : []));
  const result = st.result || {};
  const resultBy = new Map(((result.apply && result.apply.results) || []).map((r) => [r.ref, r]));
  const outcome = result.outcome || null;
  const isCP = result.route === 'content_plan_explicit' || result.route === 'content_plan_parameters';
  const isQF = result.route === 'quick_fix';

  return (
    <div className="card pv2-group">
      <div className="row between">
        <div>
          <h3 className="pv2-title">{g.title} <span className={`pill pill-${GROUP_PILL[st.status] || 'partial'}`}>{GROUP_STATUS[st.status] || st.status}</span></h3>
          <div className="small"><b>Vấn đề:</b> {g.problem}</div>
          <div className="small"><b>Hướng xử lý:</b> {g.direction}</div>
          <div className="muted small">
            <span className="tag">{ACTION_LABEL[g.action] || (g.action ? g.action : 'Cần năng lực hệ thống')}</span> {g.items.length} bản ghi · {g.coverage ? g.coverage.text : ''}{g.priority ? ` · Ưu tiên P${g.priority}` : ''}
          </div>
          {g.capability_required && <div className="banner warn small">Cần năng lực hệ thống: {g.capability_required.title} — {g.capability_required.reason}</div>}
          {g.coverage && g.coverage.status === 'incomplete' && <div className="banner neutral small">Phạm vi chưa đầy đủ: mới đánh giá {g.coverage.evaluated}/{g.coverage.total}. {g.coverage.next ? 'Có thể tiếp tục từ trang kế tiếp.' : ''}</div>}
        </div>
        <div className="pv2-actions">
          {g.coverage && g.coverage.next && plan.origin && plan.origin.conversationId && <button disabled={busy} onClick={() => onAct('continue', g)}>Tiếp tục 100 bản ghi</button>}
          {pending && <button className="primary" disabled={busy || (g.item_type !== 'none' && sel.size === 0)} onClick={() => onAct('approve', g, [...sel])}>Duyệt {g.item_type !== 'none' ? `${sel.size}/${g.items.length}` : 'nhóm'}</button>}
          {st.status === 'pending' && <button className="danger-ghost" disabled={busy} onClick={() => onAct('reject', g)}>Từ chối</button>}
          {st.status === 'approved' && isCP && <button className="primary" disabled={busy} onClick={() => onAct('handoff', g)}>Tạo Content Plan ({st.selected.length})</button>}
          {st.status === 'approved' && isQF && <button className="primary" disabled={busy} onClick={() => onAct('quickfix', g)}>Bắt đầu Sửa nhanh ({st.selected.length})</button>}
          {outcome && outcome.quickFixRun && <button disabled={busy} onClick={() => onAct('qfstatus', g, outcome.quickFixRun.run_ref)}>Tiến độ Sửa nhanh</button>}
        </div>
      </div>
      {outcome && (
        <div className="banner info small">
          {outcome.ref ? <>Đã chuyển: <code>{outcome.ref}</code> · </> : null}nhận {(outcome.accepted || []).length} · từ chối {(outcome.rejected || []).length}
          {(outcome.rejected || []).length > 0 && <ul>{outcome.rejected.slice(0, 20).map((r, i) => <li key={i}><code>{r.ref}</code> — {REJECT_REASON[r.reason] || r.reason}</li>)}</ul>}
          {outcome.error && <div>Lỗi: {outcome.error.code} {outcome.error.message}</div>}
        </div>
      )}
      {result.apply && <div className="muted small">Kết quả áp dụng: {result.apply.applied} thành công · {result.apply.failed} lỗi/từ chối</div>}
      {g.items.length > 0 && (
        <>
          <div className="row between">
            <button className="link small" onClick={() => setOpen(!open)}>{open ? 'Thu gọn' : `Xem ${g.items.length} bản ghi`}</button>
            {open && pending && <span className="small"><button className="link" onClick={() => all(true)}>Chọn tất cả</button> · <button className="link" onClick={() => all(false)}>Bỏ chọn</button></span>}
          </div>
          {open && (
            <>
              <table className="rt-table cp-compare pv2-table">
                <thead><tr><th />{/* select */}<th>Hiện tại (hệ thống)</th><th>Đề xuất</th><th>Đánh giá</th><th>Ảnh hưởng</th><th>Index</th></tr></thead>
                <tbody>{rows.map((it) => {
                  const r = resultBy.get(it.ref);
                  const rel = RELEVANCE[it.relevance];
                  return (
                    <tr key={it.ref} className={it.resolved ? '' : 'pv2-unresolved'}>
                      <td>{pending ? <input type="checkbox" checked={sel.has(it.ref)} onChange={() => toggle(it.ref)} /> : (r ? <span className={`pill pill-${RESULT_STATE[r.state] || 'partial'}`} title={r.reason || ''}>{r.state}</span> : null)}<div className="muted small"><code>{it.ref}</code></div></td>
                      <td><OriginalCell item={it} /></td>
                      <td><ProposedCell item={it} action={g.action} /></td>
                      <td>{rel ? <span className={`pill pill-${rel[1]}`}>{rel[0]}</span> : null}{it.priority ? <div><span className="tag">P{it.priority}</span></div> : null}{it.confidence ? <div className="muted small">{it.confidence}</div> : null}</td>
                      <td><ImpactCell impact={it.impact} /></td>
                      <td>{it.index ? <IndexChip index={it.index} /> : <span className="muted small">—</span>}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
              {pages > 1 && (
                <div className="audit-pager"><span className="muted small">Trang {page + 1}/{pages} · {g.items.length} bản ghi (50/trang)</span>
                  <span>{Array.from({ length: pages }, (_, i) => <button key={i} className={i === page ? 'on' : ''} onClick={() => setPage(i)}>{i + 1}</button>)}</span></div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function PlanV2Detail({ id, scope, provider, onChanged }) {
  const [rec, setRec] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [qf, setQf] = useState(null);
  const load = async (refresh = false) => setRec(await unwrap(api.plansV2.get(id, refresh)));
  useEffect(() => { setRec(null); setQf(null); load().catch((e) => setMsg(e.message)); }, [id]);

  const view = rec && rec.view;
  const counts = useMemo(() => (view ? { groups: view.groups.length, items: view.groups.reduce((n, g) => n + g.items.length, 0) } : null), [view]);

  const onAct = async (kind, g, arg) => {
    setBusy(true); setMsg(null);
    try {
      if (kind === 'approve') {
        const r = await unwrap(api.plansV2.approve(id, g.id, arg, rec.hash)); setRec(r);
        const rej = (r.rejected || []).length;
        setMsg(r.contentPlan
          ? `Đã duyệt nhóm "${g.title}" và đưa ${(r.contentPlan.items || []).length} bản ghi vào Content Plan ${r.contentPlan.plan_ref} (Bước 2 · Content Ideas)${rej ? ` — ${rej} bản ghi không còn đủ điều kiện, không thay thế` : ''}. Mở Content Plans để tiếp tục.`
          : r.handoffError ? `Đã duyệt nhóm "${g.title}" nhưng chưa tạo được Content Plan: ${r.handoffError}. Bấm "Tạo Content Plan" để thử lại.` : `Đã duyệt nhóm "${g.title}".`);
      }
      if (kind === 'reject') { setRec(await unwrap(api.plansV2.reject(id, g.id, 'Manager từ chối'))); }
      if (kind === 'handoff') { const r = await unwrap(api.plansV2.handoff(id, g.id)); setRec(r); setMsg(r.contentPlan ? `Đã tạo Content Plan ${r.contentPlan.plan_ref} — mở màn hình Content Plan để tiếp tục Bước 2–4.` : 'Không tạo được Content Plan (xem lý do từ chối).'); }
      if (kind === 'quickfix') { const r = await unwrap(api.plansV2.quickFixStart(id, g.id)); setRec(r); setQf(r.quickFixRun); setMsg('Đã bắt đầu Sửa nhanh (chạy nền, từng bài).'); }
      if (kind === 'qfstatus') setQf(await unwrap(api.plansV2.quickFixStatus(arg)));
      if (kind === 'continue') {
        const origin = rec.origin || {};
        setMsg('Đang yêu cầu Agent tiếp tục nhóm trong hội thoại gốc…');
        await unwrap(api.plansV2.continueGroup({ siteId: Number(String(rec.ctx.site).split(':')[1]), dataLanguage: rec.ctx.dataLanguage, provider: origin.provider || provider, conversationId: origin.conversationId, planId: id, groupId: g.id }));
        await load(true);
        setMsg('Đã gộp lô tiếp theo vào Plan.');
      }
      if (onChanged) onChanged();
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };

  if (!rec) return <div className="empty">{msg || 'Đang tải Plan…'}</div>;
  return (
    <>
      <div className="tv-head">
        <div>
          <h2>{rec.plan.title}</h2>
          <div className="muted small"><span className="pill pill-plan-approved">Plan V2</span> · {rec.status} · revision {rec.revision} · {rec.batches} lô · {counts.groups} nhóm · {counts.items} bản ghi · {rec.ctx.site} · {rec.ctx.dataLanguage}{rec.origin.provider ? ` · ${rec.origin.provider}` : ''}</div>
        </div>
        <div className="row"><button disabled={busy} onClick={() => load(true).catch((e) => setMsg(e.message))}>Làm mới dữ liệu hệ thống</button></div>
      </div>
      {msg && <div className="banner info">{msg}</div>}
      {rec.hydrationError && <div className="banner warn small">Chưa đọc được dữ liệu gốc từ SEO-OPS: {rec.hydrationError}</div>}
      <div className="card">
        <p><b>Mục tiêu:</b> {rec.plan.objective}</p>
        {rec.summary && <p className="small">{rec.summary}</p>}
        {(rec.notes || []).length > 0 && <ul className="small muted">{rec.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        {(rec.validation.warnings || []).length > 0 && <details><summary className="small">{rec.validation.warnings.length} cảnh báo kiểm tra</summary>{rec.validation.warnings.map((w, i) => <div key={i} className="banner warn small">⚠ {w.path}: {w.message}</div>)}</details>}
        {rec.validation.attempts && rec.validation.attempts.length > 1 && <div className="muted small">Agent đã sửa định dạng {rec.validation.attempts.length - 1} lần trước khi Plan hợp lệ.</div>}
      </div>
      {qf && (
        <div className="card">
          <b>Sửa nhanh <code>{qf.run.run_ref}</code></b> <span className={`pill pill-${qf.run.status === 'completed' ? 'ok' : qf.run.status === 'completed_with_errors' ? 'partial' : 'partial'}`}>{qf.run.status}</span>
          <span className="muted small"> {Object.entries(qf.counts || {}).map(([k, v]) => `${k} ${v}`).join(' · ')}</span>
          <div className="row"><button onClick={() => onAct('qfstatus', null, qf.run.run_ref)}>↻</button>
            {(qf.counts || {}).failed > 0 && <button onClick={async () => setQf(await unwrap(api.plansV2.quickFixRetry(qf.run.run_ref)))}>Chạy lại mục lỗi</button>}
            {['queued', 'running'].includes(qf.run.status) && <button className="danger-ghost" onClick={async () => setQf(await unwrap(api.plansV2.quickFixCancel(qf.run.run_ref)))}>Dừng</button>}</div>
          <table className="rt-table"><thead><tr><th>Bài</th><th>Thao tác</th><th>Trạng thái</th><th>Chi tiết</th></tr></thead>
            <tbody>{qf.items.map((i, k) => <tr key={k}><td><code>{i.ref}</code></td><td>{i.operation}</td><td><span className={`pill pill-${RESULT_STATE[i.state] || 'partial'}`}>{i.state}</span></td><td className="small">{i.error_code || (i.result && i.result.reason) || ''}</td></tr>)}</tbody></table>
        </div>
      )}
      {view.groups.map((g) => <GroupCard key={g.id} plan={rec} g={g} st={rec.groups[g.id] || { status: 'pending', selected: [] }} onAct={onAct} busy={busy} />)}
      {(rec.plan.open_questions || []).length > 0 && <div className="card"><b>Câu hỏi mở</b><ul>{rec.plan.open_questions.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
      <details className="card"><summary><b>Lịch sử Plan</b></summary><ul className="small">{rec.history.map((h, i) => <li key={i}>{String(h.at).replace('T', ' ').slice(0, 19)} · {h.event}{h.group ? ` · ${h.group}` : ''}{h.status ? ` · ${h.status}` : ''}{h.items !== undefined ? ` · ${h.items} bản ghi` : ''}</li>)}</ul></details>
    </>
  );
}
