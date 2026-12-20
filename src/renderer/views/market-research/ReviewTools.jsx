import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../../api';

/**
 * Market Research review tools (Desktop-only, advisory):
 *   - per finding: Copy Prompt, evidence JSON, counterargument + confirm (→ persistent audit queue), audit history;
 *   - the audit queue with edit/remove and one "Audit again (N)" button;
 *   - External Context (JSON / Markdown / pasted text / Drive file) for the Research tab;
 *   - missing-evidence findings whose tool/data is unavailable are blocked for AI re-audit until evidence exists.
 * Audits never change the backend research and never approve anything.
 */

export const VERDICT = { upheld: ['Giữ nguyên', 'se-ok'], revised: ['Sửa kết luận', 'se-warn'], withdrawn: ['Rút phát hiện', 'se-err'], needs_evidence: ['Cần thêm bằng chứng', 'se-warn'] };
const CLAIM_SHORT = { verified_fact: 'Dữ kiện', inference: 'Nhận định', assumption: 'Giả định', missing_evidence: 'Thiếu bằng chứng' };
const when = (v) => (v ? String(v).slice(0, 16).replace('T', ' ') : '—');

/** Audit state of one session, refreshed on `marketResearch.audit` events. */
export function useAudit(sessionRef) {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(null);
  const reload = useCallback(async () => {
    if (!sessionRef) return;
    try { setState(await unwrap(api.marketResearch.auditState(sessionRef))); } catch (e) { setError(e.message); }
  }, [sessionRef]);
  useEffect(() => { setState(null); reload(); }, [reload]);
  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'marketResearch.tools' && ev.sessionRef === sessionRef) { reload(); return; }
    if (ev.type !== 'marketResearch.audit' || ev.sessionRef !== sessionRef) return;
    reload();
    // One message at a time, matching the runtime state: a finished run replaces the "running" notice.
    if (ev.status === 'completed') { setError(null); setNotice(`Audit lại xong: ${ev.detail}. Kết quả là tư vấn, chưa thay đổi nghiên cứu.`); }
    if (ev.status === 'failed') { setNotice(null); setError(`Audit lại lỗi: ${ev.detail}. Hàng đợi phản biện vẫn giữ nguyên.`); }
    if (ev.status === 'cancelled') { setError(null); setNotice('Đã dừng audit lại. Hàng đợi phản biện vẫn giữ nguyên.'); }
  }), [sessionRef, reload]);
  const act = async (name, fn, ok = null) => {
    setBusy(name); setError(null); setNotice(null);
    try { const r = await fn(); if (ok) setNotice(typeof ok === 'function' ? ok(r) : ok); return r; } catch (e) { setError(e.message); return null; } finally { setBusy(null); }
  };
  const latest = useMemo(() => {
    const m = new Map();
    for (const a of (state && state.audits) || []) if (!a.superseded_by) m.set(a.finding, a);
    return m;
  }, [state]);
  const history = useMemo(() => {
    const m = new Map();
    for (const a of (state && state.audits) || []) { if (!m.has(a.finding)) m.set(a.finding, []); m.get(a.finding).push(a); }
    for (const list of m.values()) list.sort((x, y) => (x.at < y.at ? 1 : -1));
    return m;
  }, [state]);
  /** finding → audits (latest) that flagged it as a dependent */
  const affected = useMemo(() => {
    const m = new Map();
    for (const a of latest.values()) for (const d of a.dependents || []) { if (!m.has(d.finding)) m.set(d.finding, []); m.get(d.finding).push({ by: a.finding, verdict: a.verdict, via: d.via }); }
    return m;
  }, [latest]);
  const queued = useMemo(() => new Map(((state && state.queue) || []).map((q) => [q.finding, q])), [state]);
  return { sessionRef, state, setState, reload, error, notice, busy, act, latest, history, affected, queued, running: !!(state && state.running) };
}

/** Context documents of the cluster (for selection in counterarguments and the queue). */
export function useContexts(siteId) {
  const [ctx, setCtx] = useState(null);
  const reload = useCallback(async () => {
    if (!siteId) return;
    try { setCtx(await unwrap(api.marketResearch.contextOverview(siteId))); } catch (e) { setCtx({ error: e.message, contexts: [], reused: [] }); }
  }, [siteId]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => api.onEvent((ev) => { if (ev.type === 'marketResearch.context') reload(); }), [reload]);
  const options = useMemo(() => [
    ...((ctx && ctx.contexts) || []).filter((d) => d.active).map((d) => ({ id: d.id, label: `${d.prefix} · ${d.title}`, date: d.dates.collected_at, valid: d.valid })),
    ...((ctx && ctx.reused) || []).filter((d) => d.status === 'active').map((d) => ({ id: d.id, label: `EXT · ${d.label}`, date: d.collected_at, valid: true })),
  ], [ctx]);
  return { ctx, reload, options };
}

function ContextPicker({ options, value, onChange, disabled }) {
  if (!options.length) return null;
  return (
    <div className="row wrap small" data-mr-ctx-picker="1">
      <span className="muted">Kèm bối cảnh ngoài:</span>
      {options.map((o) => <label key={o.id} className="row mr-check"><input type="checkbox" disabled={disabled} checked={value.includes(o.id)} onChange={() => onChange(value.includes(o.id) ? value.filter((x) => x !== o.id) : [...value, o.id])} data-mr-ctx-pick={o.id} />{o.label} <span className="muted">({o.date})</span></label>)}
    </div>
  );
}

/** Actions and audit history under one finding. */
export function FindingTools({ fkey, review, contexts }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [ctxIds, setCtxIds] = useState([]);
  const [msg, setMsg] = useState(null);
  const q = review.queued.get(fkey);
  const hist = review.history.get(fkey) || [];
  const aff = review.affected.get(fkey) || [];
  const ref = review.sessionRef;
  const block = (review.blocked || {})[fkey] || null;
  const suff = block ? null : (review.sufficiency || {})[fkey] || null;
  const [linkOpen, setLinkOpen] = useState(false);
  const linked = ((review.state && review.state.evidence_links) || {})[fkey] || [];
  const [linkIds, setLinkIds] = useState(linked);
  const saveLink = async () => { const r = await review.act('link', () => unwrap(api.marketResearch.linkEvidence(ref, fkey, linkIds)), linkIds.length ? 'Đã gắn bối cảnh làm bằng chứng (chưa xác minh) cho phát hiện.' : 'Đã bỏ bằng chứng gắn.'); if (r) { review.setState(r); setLinkOpen(false); } };
  const ta = review.toolActions || {};
  const copy = async () => {
    setMsg(null);
    try { const r = await unwrap(api.marketResearch.copyFindingPrompt(ref, fkey, { contextIds: q ? q.context_ids : ctxIds, objection: (q && q.objection) || text || null })); setMsg(`Đã chép prompt (${r.chars.toLocaleString('vi-VN')} ký tự, ${r.evidence} bằng chứng)${r.too_large ? ' — prompt lớn, nên dùng gói JSON' : ''}.`); } catch (e) { setMsg(e.message); }
  };
  // Split-button menu: fixed position under the arrow, so the section's overflow never clips it.
  const [menu, setMenu] = useState(null); // null | { top, left }
  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [menu]);
  const toggleMenu = (e) => { if (menu) { setMenu(null); return; } const r = e.currentTarget.parentElement.getBoundingClientRect(); setMenu({ top: Math.round(r.bottom + 2), left: Math.round(r.left) }); };
  const packet = async () => {
    setMenu(null);
    setMsg(null);
    try { const r = await unwrap(api.marketResearch.saveEvidencePacket(ref, [fkey], { contextIds: q ? q.context_ids : ctxIds })); if (!r.canceled) setMsg(`Đã lưu ${r.file}`); } catch (e) { setMsg(e.message); }
  };
  const confirm = async () => {
    const r = await review.act('queue', () => unwrap(api.marketResearch.queueObjection(ref, { finding: fkey, objection: text, contextIds: ctxIds })), 'Đã đưa phản biện vào hàng đợi audit.');
    if (r) { review.setState(r); setText(''); setOpen(false); }
  };
  return (
    <div className="mr-ftools" data-mr-ftools={fkey}>
      <div className="row wrap small">
        <span className="mr-split" data-mr-split="prompt" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(null); }}>
          <button type="button" className="mini" onClick={copy} data-mr-act="copy-prompt">Sao chép prompt</button>
          <button type="button" className="mini mr-split-caret" aria-haspopup="menu" aria-expanded={!!menu} aria-label="Tùy chọn khác" title="Tùy chọn khác" onClick={toggleMenu} data-mr-act="prompt-menu">▾</button>
          {menu && <span className="mr-split-menu" role="menu" style={{ top: menu.top, left: menu.left }}><button type="button" role="menuitem" onClick={packet} data-mr-act="evidence-json">Tải file bằng chứng (.json)</button></span>}
        </span>
        {!q && <button type="button" className="mini" disabled={review.running || !!block} title={block ? 'Chưa có dữ liệu cần thiết; audit lại bằng AI sẽ không có thêm bằng chứng.' : undefined} onClick={() => setOpen((o) => !o)} data-mr-act="counter-open">{open ? 'Đóng phản biện' : 'Phản biện'}</button>}
        {q && <span className="se-badge se-warn" data-mr-queued={fkey}>{block ? 'Trong hàng đợi · chờ bằng chứng' : `Trong hàng đợi audit${q.status === 'processing' ? ' · đang xử lý' : ''}`}</span>}
        {aff.length > 0 && <span className="se-badge se-err" data-mr-affected={fkey} title={aff.map((a) => `${a.by}: ${VERDICT[a.verdict]?.[0] || a.verdict}`).join('\n')}>Bị ảnh hưởng bởi phản biện {aff.map((a) => a.by).join(', ')}</span>}
        {msg && <span className="muted" data-mr-ftools-msg="1">{msg}</span>}
      </div>
      {block && (
        <div className="banner warn small mr-blocked" data-mr-blocked={fkey} data-mr-blocked-cap={block.capability}>
          <div><b>Đang chờ bằng chứng · {block.label}.</b> {block.message}{q ? ' Phản biện đã xác nhận vẫn giữ trong hàng đợi.' : ''}</div>
          <div className="row wrap">
            {block.capability !== 'trend_tool' && block.capability !== 'imported_research' && <button type="button" className="mini" onClick={() => ta.configure && ta.configure()} data-mr-blocked-act="configure">Cấu hình API Connection ↗</button>}
            {block.capability === 'serp_snapshot' && <button type="button" className="mini" onClick={() => ta.quickAudit && ta.quickAudit()} data-mr-blocked-act="quick-audit">Quick Audit SERP (agent)</button>}
            {block.import_types.length > 0 && <button type="button" className="mini" onClick={() => ta.importData && ta.importData()} title={`Loại dữ liệu: ${block.import_types.join(', ')}; gắn vào phiên khi chạy lại`} data-mr-blocked-act="import">Nhập dữ liệu</button>}
            {contexts.options.length > 0 && <button type="button" className="mini" onClick={() => { setLinkIds(linked); setLinkOpen((o) => !o); }} data-mr-blocked-act="link">Gắn bối cảnh ngoài làm bằng chứng</button>}
          </div>
        </div>
      )}
      {linkOpen && (
        <div className="stack mr-gap8" data-mr-link={fkey}>
          <ContextPicker options={contexts.options} value={linkIds} onChange={setLinkIds} />
          <div className="row"><button type="button" className="primary" disabled={review.busy === 'link'} onClick={saveLink} data-mr-act="link-save">Lưu bằng chứng gắn</button><span className="muted small">Bằng chứng do Owner cung cấp, chưa xác minh; chỉ mở audit cho phát hiện này.</span></div>
        </div>
      )}
      {suff && <div className="small mr-audit-open" data-mr-sufficiency={suff.level}>{suff.note}</div>}
      {!block && linked.length > 0 && <div className="muted small" data-mr-linked={fkey}>Bằng chứng gắn (chưa xác minh): {linked.length} tài liệu bối cảnh. <button type="button" className="linklike" onClick={() => { setLinkIds(linked); setLinkOpen((o) => !o); }}>Sửa</button></div>}
      {open && !q && !block && (
        <div className="stack mr-gap8 mr-counter" data-mr-counter={fkey}>
          <textarea rows={3} value={text} maxLength={12000} placeholder="Phản biện của Owner: điều gì sai/thiếu, bằng chứng nào mâu thuẫn, kết luận nên là gì…" onChange={(e) => setText(e.target.value)} data-mr-counter-text="1" />
          <ContextPicker options={contexts.options} value={ctxIds} onChange={setCtxIds} />
          <div className="row"><button type="button" className="primary" disabled={text.trim().length < 10 || review.busy === 'queue'} onClick={confirm} data-mr-act="counter-confirm">Xác nhận phản biện</button><span className="muted small">Chưa chạy AI: phản biện vào hàng đợi, bấm "Audit lại" khi sẵn sàng.</span></div>
        </div>
      )}
      {hist.length > 0 && <AuditHistory list={hist} block={block} review={review} />}
    </div>
  );
}

const CONF = { high: 'cao', medium: 'trung bình', low: 'thấp' };
/** Evidence the audit added beyond the finding's original refs (report, context, SERP, other sources). */
const newEvidence = (a) => (a.evidence || []).filter((e) => !(a.original.evidence_refs || []).includes(e.ref));

/**
 * Compact audit result: latest conclusion, claim type and confidence, key new evidence, unresolved requirements,
 * provider and status. Original conclusion, full counterargument, reasoning, citations and revisions stay complete
 * in collapsed sections (nothing stored is shortened).
 */
function AuditHistory({ list, block = null, review = null }) {
  const [a, ...older] = list;
  const canApply = !!(review && review.canApply) && !a.applied && ['revised', 'withdrawn', 'upheld'].includes(a.verdict);
  const apply = async () => {
    const r = await review.act('apply', () => unwrap(api.marketResearch.applyAudit(review.sessionRef, a.id)), (x) => (x && x.applied ? `Đã cập nhật phát hiện trong bản nháp (bản ${x.applied.revision}${x.applied.status === 'withdrawn' ? ', đã rút khỏi báo cáo' : ''}).` : 'Đã áp dụng.'));
    await review.reload();
    if (r && review.onApplied) review.onApplied(r);
  };
  if (a.applied) {
    // Applied: the finding itself now shows the current version; the audit collapses to one line + full detail.
    return (
      <details className="mr-audit mr-audit-applied small" data-mr-audit={a.finding} data-mr-verdict={a.verdict} data-mr-applied={a.applied_revision || 1}>
        <summary><span className="se-badge se-ok">Đã áp dụng · bản {a.applied_revision || '?'}</span> <span className="muted">{VERDICT[a.verdict]?.[0] || a.verdict} · {a.provider_label || a.provider} · {when(a.applied_at || a.at)}</span></summary>
        <div className="mr-prewrap">Phản biện: {a.objection}</div>
        <div className="muted mr-prewrap">{a.reasoning || ''}</div>
      </details>
    );
  }
  const rev = a.revised;
  const latest = rev && rev.statement ? rev.statement : a.original.statement;
  const claim = rev ? rev.claim_type : a.original.claim_type;
  const conf = rev ? rev.confidence : a.original.confidence;
  const fresh = newEvidence(a);
  const unresolved = [
    ...(block ? [`${block.label}${block.what ? `: ${block.what}` : ''}`] : []),
    ...(a.verdict === 'needs_evidence' && !block ? ['Agent cần thêm bằng chứng trước khi kết luận.'] : []),
    ...(a.untraced_numbers && a.untraced_numbers.length ? [`Số chưa truy được nguồn: ${a.untraced_numbers.join(', ')}`] : []),
    ...(a.report && a.report.status === 'unverified' && fresh.some((e) => e.unverified) ? [`${a.report.ref} là báo cáo Owner dán vào, chưa xác minh.`] : []),
  ];
  const long = String(latest || '').length > 280;
  return (
    <div className="mr-audit mr-audit-compact" data-mr-audit={a.finding} data-mr-verdict={a.verdict}>
      <div className="row wrap small mr-audit-head">
        <b>Audit lại</b>
        <span className={`se-badge ${VERDICT[a.verdict]?.[1] || ''}`}>{VERDICT[a.verdict]?.[0] || a.verdict}</span>
        <span className="se-badge" data-mr-audit-claim={claim}>{CLAIM_SHORT[claim] || claim}{conf ? ` · tin cậy ${CONF[conf] || conf}` : ''}</span>
        <span className="se-badge se-warn" data-mr-advisory="1" title="Kết quả lưu trên Desktop; chỉ cập nhật bản nháp khi Owner bấm Áp dụng. Không tự duyệt.">Tư vấn · chưa áp dụng</span>
        {canApply && <button type="button" className="mini primary" disabled={review.busy === 'apply'} onClick={apply} title="Cập nhật phát hiện hiện tại của bản nháp (giữ ID và lịch sử). SEO-OPS từ chối nếu bằng chứng chưa đủ hoặc phát hiện đã đổi." data-mr-act="apply-audit">Áp dụng vào bản nháp</button>}
        <span className="muted" data-mr-audit-by={a.provider}>{a.provider_label || a.provider}{a.model ? ` / ${a.model}` : ''} · {when(a.at)}</span>
      </div>
      {a.apply_error && <div className="banner warn small" data-mr-apply-error={a.apply_error.code}>Không áp dụng được: {a.apply_error.message}</div>}
      <div className={`mr-audit-latest${long ? ' clamp' : ''}`} data-mr-audit-latest="1" title={long ? latest : undefined}>{latest}</div>
      {fresh.length > 0 && <div className="row wrap small" data-mr-audit-new-evidence={fresh.length}><span className="muted">Bằng chứng mới:</span>{fresh.slice(0, 4).map((e) => <span key={e.ref} className={`mr-ref${e.unverified ? ' mr-ref-unverified' : ''}`} title={[e.title, e.url, e.date, e.excerpt].filter(Boolean).join('\n')}>{e.ref}{e.title ? ` · ${String(e.title).slice(0, 40)}` : ''}</span>)}{fresh.length > 4 && <span className="muted">+{fresh.length - 4}</span>}</div>}
      {unresolved.length > 0 && <div className="small mr-audit-open" data-mr-audit-unresolved={unresolved.length}><span className="muted">Chưa giải quyết:</span> {unresolved.join(' · ')}</div>}
      {a.dependents && a.dependents.length > 0 && <div className="small muted" data-mr-audit-dependents={a.dependents.length}>Phát hiện phụ thuộc cần xem lại: {a.dependents.map((d) => `${d.finding}${d.via === 'agent' ? ' (agent đề xuất)' : ''}`).join(', ')}</div>}
      <div className="mr-audit-more small">
        {long && <details data-mr-audit-full="latest"><summary>Kết luận sau audit (đầy đủ)</summary><div data-mr-audit-revised="1">{latest}</div></details>}
        {!long && <span hidden data-mr-audit-revised="1">{rev ? rev.statement : ''}</span>}
        <details data-mr-audit-full="original"><summary>Kết luận gốc</summary><div data-mr-audit-original="1">{a.original.statement} <span className="muted">({CLAIM_SHORT[a.original.claim_type] || a.original.claim_type}{a.original.confidence ? ` · tin cậy ${CONF[a.original.confidence] || a.original.confidence}` : ''})</span></div></details>
        <details data-mr-audit-full="objection"><summary>Phản biện đầy đủ{a.report ? ` (${a.report.ref} bản ${a.report.rev})` : ''}</summary><div className="mr-prewrap" data-mr-audit-objection="1">{a.objection}</div></details>
        <details data-mr-audit-full="reasoning"><summary>Lý do</summary><div className="mr-prewrap">{a.reasoning || '—'}</div></details>
        <details data-mr-audit-full="citations"><summary>Trích dẫn ({a.evidence.length})</summary>
          <div data-mr-audit-evidence={a.evidence.length}>{a.evidence.length ? a.evidence.map((e) => <div key={e.ref} className="mr-cite"><b>{e.ref}</b>{e.unverified ? <span className="se-badge se-warn">chưa xác minh</span> : null} {e.title || ''}{e.date ? <span className="muted"> · {when(e.date)}</span> : null}{e.url ? <div className="mr-url">{e.url}</div> : null}{e.excerpt ? <div className="muted">{e.excerpt}</div> : null}</div>) : '—'}
            {a.context && a.context.length > 0 && <div className="muted">Bối cảnh đã kèm: {[...new Set(a.context.map((c) => c.doc_name))].join(', ')}</div>}</div>
        </details>
        {older.length > 0 && <details data-mr-audit-older={older.length}><summary>Lịch sử ({older.length} lần trước)</summary>{older.map((o) => <div key={o.id} className="mr-audit-old"><span className="muted">{when(o.at)} · {o.provider_label || o.provider}</span> · {VERDICT[o.verdict]?.[0] || o.verdict}<div>Phản biện: <span className="mr-prewrap">{o.objection}</span></div><div>Kết luận: {o.revised ? o.revised.statement : 'giữ nguyên'}</div>{o.reasoning ? <div className="muted mr-prewrap">{o.reasoning}</div> : null}</div>)}</details>}
      </div>
    </div>
  );
}

/** Persistent counterargument queue with one "Audit again (N)" button. */
export function AuditQueue({ review, contexts, provider = '', providers = [], auditProviders = [] }) {
  const s = review.state;
  const [edit, setEdit] = useState(null); // {id, text, ctx}
  if (!s) return null;
  const n = s.queue.length;
  const ref = review.sessionRef;
  const last = s.batches && s.batches[0];
  if (!n && !s.audits.length && !review.error && !review.notice) return null;
  const save = async () => { const r = await review.act('edit', () => unwrap(api.marketResearch.updateQueued(ref, edit.id, { objection: edit.text, contextIds: edit.ctx })), 'Đã sửa phản biện.'); if (r) { review.setState(r); setEdit(null); } };
  const remove = async (id) => { const r = await review.act('remove', () => unwrap(api.marketResearch.removeQueued(ref, id)), 'Đã bỏ khỏi hàng đợi.'); if (r) review.setState(r); };
  // The audit runs on the global Agent Provider (and the model selected for it); nothing else is substituted.
  const sel = provider ? (providers.find((p) => p.id === provider) || { id: provider, label: provider }) : null;
  const supported = !sel || !auditProviders.length || auditProviders.some((p) => p.id === sel.id);
  const blocked = !sel ? 'Chưa chọn Agent Provider: chọn ở thanh trên cùng.' : !supported ? `${sel.label} chưa hỗ trợ audit lại Market Research (hỗ trợ: ${auditProviders.map((p) => p.label).join(', ')}).` : null;
  // Findings waiting for a tool's data are kept in the queue but not sent to the AI (no new evidence to audit with).
  const waiting = s.queue.filter((q) => (review.blocked || {})[q.finding]);
  const runnable = n - waiting.length;
  const run = async () => { const r = await review.act('run', () => unwrap(api.marketResearch.auditAgain(ref, { providerId: sel ? sel.id : null }))); if (r) review.reload(); };
  const rp = review.running && s.running && s.running.provider;
  return (
    <div className="card mr-queue" data-mr-queue={n}>
      <div className="row between wrap">
        <b>Hàng đợi phản biện ({n})</b>
        <span className="row">
          {review.running ? <><span className="se-badge se-warn" data-mr-audit-running="1" data-mr-audit-provider={rp ? rp.id : ''}>Đang audit lại {s.running.items} phát hiện · {rp ? `${rp.label}${rp.model ? ` / ${rp.model}` : ' / model mặc định'}` : ''}…</span><button type="button" onClick={() => review.act('stop', () => unwrap(api.marketResearch.stopAudit(ref)))} data-mr-act="audit-stop">Dừng</button></>
            : <><span className="muted small" data-mr-audit-with={sel ? sel.id : ''}>{sel ? `Chạy bằng ${sel.label} (model theo cài đặt provider)` : ''}</span><button type="button" className="primary" disabled={!runnable || !!blocked || review.busy === 'run'} title={blocked || (!runnable && n ? 'Các phát hiện trong hàng đợi đang chờ bằng chứng' : undefined)} onClick={run} data-mr-act="audit-again" data-mr-audit-runnable={runnable}>Audit lại ({runnable})</button></>}
        </span>
      </div>
      {!review.running && n > 0 && blocked && <div className="banner warn small" data-mr-audit-blocked="1">{blocked}</div>}
      {waiting.length > 0 && <div className="banner warn small" data-mr-queue-waiting={waiting.length}>{waiting.length} phát hiện đang chờ bằng chứng ({[...new Set(waiting.map((q) => review.blocked[q.finding].label))].join(', ')}): giữ trong hàng đợi, không gửi cho AI cho đến khi có dữ liệu phù hợp.</div>}
      <div className="muted small">Chỉ các phát hiện trong hàng đợi được xem lại, bằng bằng chứng gốc của phiên và bối cảnh đã chọn. Kết quả lưu thành lịch sử trên Desktop; không sửa nghiên cứu trên SEO-OPS, không tự duyệt.</div>
      {review.error && <div className="banner err small" data-mr-audit-error="1">{review.error}</div>}
      {review.notice && <div className="banner ok small" data-mr-audit-notice="1">{review.notice}</div>}
      {s.queue.map((q) => (
        <div key={q.id} className="mr-qitem" data-mr-qitem={q.finding}>
          <div className="row between wrap small"><b>{q.finding}{(review.blocked || {})[q.finding] ? <span className="se-badge se-warn" data-mr-qitem-waiting={q.finding}> chờ {review.blocked[q.finding].short}</span> : null}</b><span className="muted">{when(q.updated_at)}{q.context_ids && q.context_ids.length ? ` · ${q.context_ids.length} bối cảnh` : ''}</span></div>
          {edit && edit.id === q.id ? (
            <div className="stack mr-gap8">
              <textarea rows={3} value={edit.text} maxLength={12000} onChange={(e) => setEdit({ ...edit, text: e.target.value })} data-mr-qedit-text="1" />
              <ContextPicker options={contexts.options} value={edit.ctx} onChange={(ctx) => setEdit({ ...edit, ctx })} />
              <div className="row"><button type="button" className="primary" disabled={edit.text.trim().length < 10 || review.busy === 'edit'} onClick={save} data-mr-act="queue-save">Lưu</button><button type="button" onClick={() => setEdit(null)}>Hủy</button></div>
            </div>
          ) : (
            <div className="row between wrap small"><span>{q.objection}</span>
              <span className="row">{!review.running && <><button type="button" className="mini" onClick={() => setEdit({ id: q.id, text: q.objection, ctx: q.context_ids || [] })} data-mr-act="queue-edit">Sửa</button><button type="button" className="mini" onClick={() => remove(q.id)} data-mr-act="queue-remove">Bỏ</button></>}</span></div>
          )}
          {q.last_error && <div className="muted small se-err-text">Lần trước: {q.last_error}</div>}
        </div>
      ))}
      {last && <div className="muted small" data-mr-batch={last.status}>Lần audit gần nhất: {when(last.started_at)} · {last.status === 'completed' ? `xong ${(last.audited || []).length} phát hiện` : last.status === 'running' ? 'đang chạy' : `lỗi: ${(last.error && last.error.message) || last.status}`} · <span data-mr-batch-provider={last.provider.id}>{last.provider.label || last.provider.id}{last.provider.model ? ` / ${last.provider.model}` : ' / model mặc định'}</span> · không dùng công cụ{last.budget ? ` · ${last.budget.turns} lượt` : ''}</div>}
      {s.audits.length > 0 && <div className="small" data-mr-audits={s.audits.length}>Đã audit {new Set(s.audits.map((a) => a.finding)).size} phát hiện ({s.audits.length} bản ghi): {[...review.latest.values()].map((a) => <span key={a.id} className={`se-badge ${VERDICT[a.verdict]?.[1] || ''}`}>{a.finding}: {VERDICT[a.verdict]?.[0]}</span>)}</div>}
    </div>
  );
}

/** Research tab: external context documents for the cluster (JSON, Markdown, pasted text, Drive file). */
export function ExternalContext({ siteId, clusterSites, contexts }) {
  const { ctx, reload } = contexts;
  const [mode, setMode] = useState(null); // 'paste' | 'file' | 'drive'
  const [form, setForm] = useState({ kind: 'markdown', title: '', content: '', collectedAt: '', note: '', scope: [], driveUrl: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(null);
  if (!ctx) return <div className="muted small">Đang đọc bối cảnh ngoài…</div>;
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const driveId = (u) => ((/\/d\/([A-Za-z0-9_-]{10,})/.exec(u) || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(u) || [])[1] || null);
  const body = (extra = {}) => ({ title: form.title || null, collectedAt: form.collectedAt || null, note: form.note || null, scopeSiteIds: form.scope, ...extra });
  const done = (r) => {
    if (!r) return;
    if (r.canceled) { setMsg(null); return; }
    const d = r.context;
    setMsg(r.duplicate ? `Đã có sẵn: ${d.prefix} ${d.title} (cùng nội dung).` : `Đã nhập ${d.prefix} ${d.title}: ${d.report.items} mục, thu thập ${d.dates.collected_at}${d.valid ? '' : ` · ${d.report.errors.length} lỗi kiểm tra`}${d.report.warnings.length ? ` · ${d.report.warnings.length} lưu ý` : ''}.`);
    setMode(null); setForm((f) => ({ ...f, content: '', title: '', note: '', driveUrl: '' })); reload();
  };
  const run = async (fn) => { setBusy(true); setErr(null); setMsg(null); try { done(await fn()); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const importText = () => run(() => unwrap(api.marketResearch.importContextText(siteId, body({ kind: form.kind, content: form.content, source: { type: 'paste', name: form.title || null } }))));
  const importFile = (drive) => run(() => unwrap(api.marketResearch.importContextFile(siteId, body({ source: drive ? { type: 'drive', drive_url: form.driveUrl || null, drive_file_id: driveId(form.driveUrl) } : { type: 'file' } }))));
  const remove = (id) => run(async () => { await unwrap(api.marketResearch.removeContext(id)); reload(); return { canceled: true }; });
  const docs = ctx.contexts || [];
  return (
    <div className="card stack mr-ctx" data-mr-external-context={docs.filter((d) => d.active).length}>
      <div className="row between wrap"><b>Bối cảnh ngoài (External Context)</b>
        <span className="row">{[['file', 'Nhập file'], ['paste', 'Dán văn bản'], ['drive', 'File Google Drive']].map(([k, l]) => <button key={k} type="button" className={mode === k ? 'chip' : ''} onClick={() => setMode(mode === k ? null : k)} data-mr-ctx-mode={k}>{l}</button>)}</span>
      </div>
      <div className="muted small">JSON, Markdown hoặc văn bản từ nghiên cứu khác (ví dụ Pilot 01/02). Giữ nguồn gốc, ngày và phạm vi; mỗi mục trích dẫn được dạng CTXk-n. Dùng cho phản biện và audit lại có chọn lọc; không gửi lên SEO-OPS, không thay nghiên cứu đã có.</div>
      {ctx.error && <div className="banner warn small">{ctx.error}</div>}
      {mode && (
        <div className="stack mr-gap8" data-mr-ctx-form={mode}>
          {mode === 'drive' && <div className={`banner small ${ctx.drive && ctx.drive.direct ? 'ok' : 'warn'}`} data-mr-drive-access={ctx.drive && ctx.drive.direct ? 'direct' : 'local_fallback'}>{ctx.drive && ctx.drive.direct ? 'Đọc trực tiếp từ thư mục Drive đã ủy quyền.' : `Không đọc trực tiếp được: ${(ctx.drive && ctx.drive.message) || 'Drive chưa kết nối.'} Tải file về máy rồi chọn file bên dưới; link Drive được lưu làm nguồn gốc.`}</div>}
          {mode === 'drive' && <label className="field">Link hoặc ID file Drive (nguồn gốc)<input value={form.driveUrl} placeholder="https://drive.google.com/file/d/…/view" onChange={(e) => set('driveUrl', e.target.value.slice(0, 500))} data-mr-ctx-drive-url="1" /></label>}
          {mode === 'paste' && <div className="row"><label className="field mr-narrow">Định dạng<select value={form.kind} onChange={(e) => set('kind', e.target.value)} data-mr-ctx-kind="1"><option value="markdown">Markdown</option><option value="text">Văn bản</option><option value="json">JSON</option></select></label><label className="field mr-grow">Tiêu đề<input value={form.title} onChange={(e) => set('title', e.target.value.slice(0, 200))} data-mr-ctx-title="1" /></label></div>}
          {mode === 'paste' && <textarea rows={6} value={form.content} placeholder="Dán nội dung bối cảnh…" onChange={(e) => set('content', e.target.value)} data-mr-ctx-content="1" />}
          <div className="row wrap">
            <label className="field mr-narrow">Ngày thu thập<input type="date" value={form.collectedAt} onChange={(e) => set('collectedAt', e.target.value)} data-mr-ctx-date="1" /></label>
            <div className="small"><span className="muted">Phạm vi:</span> <label className="row mr-check"><input type="checkbox" checked={!form.scope.length} onChange={() => set('scope', [])} />Toàn cụm</label>{(clusterSites || []).map((s) => <label key={s.site_id} className="row mr-check"><input type="checkbox" checked={form.scope.includes(Number(s.site_id))} onChange={() => set('scope', form.scope.includes(Number(s.site_id)) ? form.scope.filter((x) => x !== Number(s.site_id)) : [...form.scope, Number(s.site_id)])} />{s.domain}</label>)}</div>
          </div>
          <label className="field">Ghi chú<input value={form.note} onChange={(e) => set('note', e.target.value.slice(0, 1000))} /></label>
          <div className="row">{mode === 'paste' ? <button type="button" className="primary" disabled={busy || !form.content.trim()} onClick={importText} data-mr-act="ctx-import-text">Nhập bối cảnh</button> : <button type="button" className="primary" disabled={busy} onClick={() => importFile(mode === 'drive')} data-mr-act="ctx-import-file">Chọn file và nhập</button>}<span className="muted small">Ngày để trống: lấy từ nội dung (generated_at, ngày thu thập…).</span></div>
        </div>
      )}
      {err && <div className="banner err small" data-mr-ctx-error="1">{err}</div>}
      {msg && <div className="banner ok small" data-mr-ctx-notice="1">{msg}</div>}
      {docs.length > 0 && <table className="dt small" data-mr-ctx-table="1"><thead><tr><th>Ref</th><th>Bối cảnh</th><th>Nguồn gốc</th><th>Ngày</th><th>Phạm vi</th><th>Kiểm tra</th><th /></tr></thead><tbody>
        {docs.map((d) => <React.Fragment key={d.id}><tr data-mr-ctx={d.prefix} data-mr-ctx-status={d.status} data-mr-ctx-valid={d.valid ? '1' : '0'} className={d.active ? '' : 'muted'}>
          <td>{d.prefix}</td>
          <td>{d.title}<div className="muted">{d.schema} · {d.report.items} mục</div></td>
          <td>{d.source.type === 'drive' ? <>Drive{d.source.access === 'local_fallback' ? ' (bản tải về)' : ''}<div className="muted">{d.source.drive_file_id || d.source.drive_url || '—'}</div></> : d.source.type === 'paste' ? 'Dán' : d.source.file || d.source.name}<div className="muted">{(d.source.size_bytes / 1024).toFixed(1)} KB · sha {d.content_hash.slice(0, 10)}</div></td>
          <td>thu thập {d.dates.collected_at}{d.dates.generated_at ? <div className="muted">tạo {when(d.dates.generated_at)}</div> : null}<div className="muted">nhập {when(d.dates.imported_at)}</div></td>
          <td>{d.scope.level === 'cluster' ? 'Toàn cụm' : d.scope.site_ids.map((id) => ((clusterSites || []).find((s) => Number(s.site_id) === id) || {}).domain || id).join(', ')}</td>
          <td>{d.valid ? <span className="se-badge se-ok">hợp lệ</span> : <span className="se-badge se-err">{d.report.errors.length} lỗi</span>}{d.report.warnings.length > 0 && <span className="se-badge se-warn" title={d.report.warnings.join('\n')}>{d.report.warnings.length} lưu ý</span>}</td>
          <td>{d.active ? <span className="row"><button type="button" className="mini" onClick={() => setOpen(open === d.id ? null : d.id)} data-mr-act="ctx-details">Chi tiết</button><button type="button" className="mini" disabled={busy} onClick={() => remove(d.id)} data-mr-act="ctx-remove">Gỡ</button></span> : `đã gỡ ${when(d.removed_at)}`}</td>
        </tr>{open === d.id && <tr><td colSpan={7}><ContextDetail id={d.id} doc={d} /></td></tr>}</React.Fragment>)}
      </tbody></table>}
      {(ctx.reused || []).length > 0 && <div className="small muted" data-mr-ctx-reused={ctx.reused.length}>Dùng lại từ Skills &amp; Knowledge → Dữ liệu: {ctx.reused.map((r) => `${r.label} (${r.rows} nguồn, thu thập ${r.collected_at})`).join(' · ')}</div>}
    </div>
  );
}

function ContextDetail({ id, doc }) {
  const [d, setD] = useState(null);
  useEffect(() => { unwrap(api.marketResearch.context(id)).then(setD).catch(() => setD({ items: [] })); }, [id]);
  return (
    <div className="stack small" data-mr-ctx-detail={doc.prefix}>
      {doc.report.errors.length > 0 && <div className="banner err small">{doc.report.errors.slice(0, 8).join(' · ')}</div>}
      {doc.report.warnings.length > 0 && <div className="banner warn small">{doc.report.warnings.join(' · ')}</div>}
      {doc.report.baseline && <div className="muted">Nền trước đó: {doc.report.baseline}</div>}
      {!d ? <span className="muted">Đang đọc…</span> : <div className="mr-ctx-items">{d.items.slice(0, 60).map((it) => <div key={it.ref}><span className="mr-ref">{it.ref}</span> <b>{it.type}</b> {it.label} <span className="muted">{it.date || ''}</span> — {it.text.slice(0, 240)}{it.url ? <span className="muted"> · {it.url}</span> : null}</div>)}{d.items.length > 60 && <div className="muted">… {d.items.length - 60} mục nữa</div>}</div>}
    </div>
  );
}
