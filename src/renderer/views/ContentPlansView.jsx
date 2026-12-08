import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';
import { ContentExecutionPanel } from './ContentExecutionPanel';

const STEPS = [['candidates', '1 · Chọn ứng viên'], ['ideas', '2 · Content Ideas'], ['publishing', '3 · Publish'], ['completed', '4 · Hoàn tất']];
const SCOPES = [['outside_projects', 'Ngoài Content Projects'], ['inside_projects', 'Trong Content Projects (đang chạy + lưu trữ)'], ['entire_site', 'Toàn website']];
const STATE_LABEL = { candidate: 'Ứng viên', idea: 'Idea', excluded: 'Đã loại', quarantined: 'Cách ly', transferred: 'Đã chuyển', failed: 'Lỗi chuyển' };
const nextMonth = () => { const d = new Date(); d.setMonth(d.getMonth() + 1); return d.toISOString().slice(0, 7); };

/**
 * V0.6 WP7 — Content Projects: the Content Plan services (handoff from approved Plans, Ideas, Publish into Content
 * Projects) and the native writing queue. The separate "Content Plans" menu is gone; the new/rewrite ratio now
 * comes from the Master Strategy (not configured = manual creation waits for it, nothing is assumed).
 */
export function ContentPlansView({ siteId, dataLanguage, provider, siteLabel, onGo }) {
  const [plans, setPlans] = useState([]);
  const [planRef, setPlanRef] = useState(null);
  const [msg, setMsg] = useState(null);
  // undefined = loading; 'legacy' = backend without Master Strategy (old slider kept); null = not configured.
  const [ratio, setRatio] = useState(undefined);
  useEffect(() => {
    let alive = true;
    setRatio(undefined);
    unwrap(api.foundation.strategy(siteId))
      .then((d) => { if (alive) setRatio(d && d.active && d.active.new_article_ratio !== null && d.active.new_article_ratio !== undefined ? d.active.new_article_ratio : null); })
      .catch((e) => { if (alive) setRatio(e.kind === 'capability_required' ? 'legacy' : null); });
    return () => { alive = false; };
  }, [siteId]);
  const loadPlans = useCallback(async () => setPlans((await unwrap(api.contentPlans.list(siteId))).plans || []), [siteId]);
  useEffect(() => { setPlanRef(null); loadPlans().catch((e) => setMsg(e.message)); }, [siteId, loadPlans]);

  return (
    <div className="plans content-plans" data-view="content-plans">
      <aside className="tpl-list">
        <div className="row between"><b>Content Projects · kế hoạch</b><button onClick={() => setPlanRef(null)} data-act="new-plan">+ Mới</button></div>
        <ul>{plans.map((p) => (
          <li key={p.plan_ref} className={p.plan_ref === planRef ? 'active' : ''} onClick={() => setPlanRef(p.plan_ref)} data-plan={p.plan_ref}>
            <div>{p.title || p.plan_ref}</div>
            <div className="muted small"><span className={`pill pill-plan-${p.status}`}>B{p.step} · {p.status}</span> <span className="tag" data-plan-mode={p.mode}>{p.mode === 'explicit' ? 'Từ Agent' : 'Thủ công'}</span> {p.requested_count} mục · Rewrite {p.rewrite_percent}%</div>
          </li>
        ))}{plans.length === 0 && <li className="muted small">Chưa có Content Plan cho website này.</li>}</ul>
      </aside>
      <section className="tpl-main">
        {msg && <div className="banner danger small">{msg}</div>}
        {!planRef ? (
          <div className="stack" data-cp="landing">
            <AgentFirst plans={plans} onOpen={setPlanRef} onGo={onGo} />
            <ContentExecutionPanel siteId={siteId} dataLanguage={dataLanguage} provider={provider} />
            <details className="card manual-plan" data-cp="manual">
              <summary>Tạo thủ công theo số lượng (tỷ lệ theo Master Strategy)</summary>
              <StepCandidates siteId={siteId} dataLanguage={dataLanguage} siteLabel={siteLabel} strategyRatio={ratio} onGo={onGo} onCreated={async (ref) => { await loadPlans(); setPlanRef(ref); }} />
            </details>
          </div>
        )
          : <PlanDetail key={planRef} planRef={planRef} siteId={siteId} dataLanguage={dataLanguage} provider={provider} onChanged={loadPlans} />}
      </section>
    </div>
  );
}

/**
 * Agent-first entry (owner correction item 9): the Agent proposes in a conversation, the Manager approves a group
 * in Plans, and the approved records arrive here directly at Step 2 (Content Ideas). Manual creation stays below.
 */
function AgentFirst({ plans, onOpen, onGo }) {
  const fromAgent = plans.filter((p) => p.mode === 'explicit' && ['ideas', 'candidates'].includes(p.status));
  return (
    <div className="card stack" data-cp="agent-first">
      <h3>Content Plan theo đề xuất của Agent</h3>
      <ol className="small agent-first-steps">
        <li>Hỏi Agent, ví dụ: “Đề xuất các bài nên viết lại và chủ đề nên viết mới cho website này”.</li>
        <li>Duyệt nhóm đề xuất trong <b>Plans</b> — khi duyệt, các bản ghi được đưa thẳng vào Content Plan ở Bước 2 (Content Ideas), không cần chọn lại ứng viên.</li>
        <li>Rà Content Ideas, rồi Publish như quy trình hiện có.</li>
      </ol>
      <div className="row">
        {onGo && <button className="primary" onClick={() => onGo('agent')} data-act="ask-agent">Hỏi Agent đề xuất</button>}
        {onGo && <button onClick={() => onGo('plans')} data-act="open-plans">Duyệt đề xuất trong Plans</button>}
      </div>
      {fromAgent.length > 0 && (
        <div className="small" data-cp="agent-plans">Đang chờ rà Content Ideas: {fromAgent.map((p) => <button key={p.plan_ref} className="link" onClick={() => onOpen(p.plan_ref)}>{p.title || p.plan_ref} ({p.requested_count})</button>)}</div>
      )}
    </div>
  );
}

/** Rewrite/New split of a request — identical to ContentPlanCandidateService::allocation (round half up). */
export function splitCount(count, percent) {
  const rewrite = Math.round((count * percent) / 100);
  return { rewrite, new: count - rewrite };
}

function StepCandidates({ siteId, dataLanguage, siteLabel, onCreated, strategyRatio, onGo }) {
  const [count, setCount] = useState(20);
  const [legacyPercent, setPercent] = useState(50);
  const legacy = strategyRatio === 'legacy';
  // Rewrite share = 100 − new-article ratio of the active Master Strategy (WP7).
  const percent = legacy ? legacyPercent : typeof strategyRatio === 'number' ? 100 - strategyRatio : null;
  const [scope, setScope] = useState('outside_projects');
  const [stats, setStats] = useState(null);
  const [busy, setBusy] = useState(false);
  const [shortage, setShortage] = useState(null);
  const [err, setErr] = useState(null);
  const [savedNote, setSavedNote] = useState(null);
  // V0.5 WP11: website defaults (settings) prefill the manual fallback; the 20 at 80% = 16/4 split is unchanged.
  useEffect(() => {
    let alive = true;
    unwrap(api.contentPlans.defaults(siteId)).then((d) => { if (alive && d) { setCount(d.count); if (legacy) setPercent(d.rewritePercent); setScope(d.scope); } }).catch(() => {});
    return () => { alive = false; };
  }, [siteId]);
  const saveDefaults = async () => {
    const cur = await unwrap(api.contentPlans.defaults(siteId)).catch(() => null);
    await unwrap(api.contentPlans.saveDefaults(siteId, { count, rewritePercent: percent ?? (cur && cur.rewritePercent) ?? 0, scope, writerIds: (cur && cur.writerIds) || [] }));
    setSavedNote(`Đã lưu mặc định cho website: ${count} bài${percent !== null ? `, viết lại ${percent}% (${splitCount(count, percent).rewrite}/${splitCount(count, percent).new})` : ''}.`);
  };
  useEffect(() => {
    let alive = true;
    if (percent === null) { setStats(null); return () => {}; }
    const t = setTimeout(() => {
      unwrap(api.contentPlans.stats({ siteId, dataLanguage, scope, count, rewritePercent: percent })).then((s) => { if (alive) { setStats(s); setErr(null); } }).catch((e) => alive && setErr(e.message));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [siteId, dataLanguage, scope, count, percent]);
  const a = stats && stats.allocation;
  // Counts follow the slider immediately (same rounding as the backend allocation); the backend preview is only
  // used once it describes exactly this count + ratio, and Create is refused while it is stale (item 10).
  const want = percent === null ? { rewrite: 0, new: 0 } : splitCount(count, percent);
  const fresh = !!(a && a.requested === count && a.rewrite_percent === percent && stats.stats && stats.stats.article_scope === scope);
  const ord = stats && stats.stats && stats.stats.ordering;
  const create = async (acceptShortage = false) => {
    setBusy(true); setErr(null);
    try {
      const res = await unwrap(api.contentPlans.create({ siteId, dataLanguage, scope, count, rewritePercent: percent, acceptShortage, expectedRewrite: want.rewrite, expectedNew: want.new }));
      if (res.shortage) { setShortage(res.allocation); return; }
      setShortage(null);
      onCreated(res.plan.plan_ref);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack" data-step="candidates">
      <Stepper current="candidates" />
      <h3>Bước 1 · Chọn ứng viên · {siteLabel}</h3>
      {err && <div className="banner danger small" data-error="cp">{err}</div>}
      <div className="card stack">
        <label className="field">Số lượng <input type="number" min={1} max={200} value={count} onChange={(e) => setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} data-cp="count" /></label>
        <div className="field">
          {percent === null ? (
            <div className="banner warn small" data-cp="ratio-missing">
              {strategyRatio === undefined ? 'Đang đọc tỷ lệ từ Master Strategy…' : 'Tỷ lệ bài mới / bài cũ chưa được cấu hình trong Master Strategy — không tự giả định.'}
              {strategyRatio === null && onGo && <button onClick={() => onGo('master-strategy')} data-act="go-ratio">Cấu hình trong Master Strategy</button>}
            </div>
          ) : <>
          <div className="row between small"><span>Rewrite (bài cũ) {percent}%</span><span>Bài mới {100 - percent}%</span>{!legacy && <span className="muted">theo Master Strategy</span>}</div>
          {legacy && <input type="range" min={0} max={100} step={5} value={percent} onChange={(e) => setPercent(Number(e.target.value))} data-cp="ratio" style={{ width: '100%' }} />}
          <div className="row between small muted"><span data-cp="rewrite-wanted">{want.rewrite} bài rewrite</span><span data-cp="new-wanted">{want.new} bài mới</span></div>
          </>}
          {percent !== null && !fresh && <div className="muted small" data-cp="preview-stale">Đang cập nhật số ứng viên cho {count} mục · {percent}% rewrite…</div>}
          {ord && <div className="muted small" data-cp="ordering">Thứ tự ứng viên: rewrite {ord.rewrite_with_seo_score > 0 ? `SEO Score thấp trước (${ord.rewrite_with_seo_score} bài có điểm), rồi bài lâu chưa cập nhật` : 'bài lâu chưa cập nhật trước — chưa có SEO Score nào trong phạm vi này'} · bài mới {ord.new_with_search_volume > 0 ? 'search volume cao trước' : 'theo thứ tự từ khóa — chưa có search volume'}.</div>}
        </div>
        <div className="field">Phạm vi bài viết
          <div className="tabs" data-cp="scope">{SCOPES.map(([k, l]) => <button key={k} className={scope === k ? 'on' : ''} onClick={() => setScope(k)} data-scope-mode={k}>{l}</button>)}</div>
        </div>
      </div>
      {stats && (
        <div className="metrics" data-cp="stats">
          <Metric label="Bài đủ điều kiện" value={stats.stats.rewrite.eligible} note={`${stats.stats.rewrite.in_scope} trong phạm vi`} id="rewrite-eligible" />
          <Metric label="Đang cách ly" value={stats.stats.rewrite.quarantined} id="rewrite-quarantined" />
          <Metric label="Đang được kế hoạch khác giữ" value={stats.stats.rewrite.reserved} id="rewrite-reserved" />
          <Metric label="Đang trong công việc" value={stats.stats.rewrite.in_planning_work} id="rewrite-open" />
          {stats.stats.rewrite.wordpress_pages_excluded != null && <Metric label="Trang WordPress (không vào lô rewrite)" value={stats.stats.rewrite.wordpress_pages_excluded} note="Trang hệ thống WooCommerce, giới thiệu, chính sách — xem riêng" id="rewrite-pages" />}
          <Metric label="Từ khóa đủ điều kiện (bài mới)" value={stats.stats.new.eligible} id="new-eligible" />
        </div>
      )}
      {a && !a.satisfiable && !shortage && <div className="banner warn small" data-cp="shortage-hint">Thiếu ứng viên: rewrite thiếu {a.shortage.rewrite}, bài mới thiếu {a.shortage.new}. Tỷ lệ không tự đổi.</div>}
      {shortage && (
        <div className="banner warn" data-cp="shortage">Không đủ ứng viên cho tỷ lệ đã chọn — rewrite có {shortage.rewrite_available}/{shortage.rewrite_wanted}, bài mới có {shortage.new_available}/{shortage.new_wanted}. Tỷ lệ yêu cầu được giữ nguyên.
          <div className="row"><button onClick={() => create(true)} disabled={busy} data-act="accept-shortage">Tạo với số hiện có</button><button onClick={() => setShortage(null)}>Đổi lựa chọn</button></div>
        </div>
      )}
      <div className="row"><button className="primary" onClick={() => create(false)} disabled={busy || percent === null} data-act="create-plan">{busy ? 'Đang giữ chỗ…' : 'Tạo kế hoạch & giữ ứng viên'}</button><button onClick={saveDefaults} disabled={busy} data-act="save-defaults">Lưu làm mặc định cho website</button></div>
      {savedNote && <div className="banner info small">{savedNote}</div>}
    </div>
  );
}

function Metric({ label, value, note, id }) {
  return <div className="metric" data-metric={id}><div className="metric-label">{label}</div><div className="metric-value">{value ?? '—'}</div>{note && <div className="metric-note">{note}</div>}</div>;
}

function Stepper({ current }) {
  const idx = STEPS.findIndex(([k]) => k === current);
  return <div className="tabs" data-stepper={current}>{STEPS.map(([k, l], i) => <button key={k} className={i === idx ? 'on' : ''} disabled={i !== idx}>{l}</button>)}</div>;
}

function PlanDetail({ planRef, siteId, dataLanguage, provider, onChanged }) {
  const [plan, setPlan] = useState(null);
  const [history, setHistory] = useState({});
  const [sel, setSel] = useState({});
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [month, setMonth] = useState(nextMonth());
  const [writers, setWriters] = useState([]);
  const [writerIds, setWriterIds] = useState([]);
  useEffect(() => { unwrap(api.contentPlans.defaults(siteId)).then((d) => { if (d && Array.isArray(d.writerIds) && d.writerIds.length) setWriterIds(d.writerIds); }).catch(() => {}); }, [siteId]);
  const saveWriters = async () => {
    const cur = (await unwrap(api.contentPlans.defaults(siteId)).catch(() => null)) || {};
    await unwrap(api.contentPlans.saveDefaults(siteId, { count: cur.count || 20, rewritePercent: cur.rewritePercent ?? 50, scope: cur.scope || 'outside_projects', writerIds }));
    setMsg('Đã lưu writer mặc định cho website này.');
  };
  const load = useCallback(async () => { const r = await unwrap(api.contentPlans.get(planRef)); setPlan(r.plan); setHistory(r.history || {}); }, [planRef]);
  useEffect(() => { load().catch((e) => setMsg(e.message)); }, [load]);
  // V0.5 WP8: remediation content goes to the current month's Content Project (normal plans keep next month).
  useEffect(() => { if (plan && plan.origin && plan.origin.remediation) { const d = new Date(); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); } }, [plan && plan.plan_ref]);
  useEffect(() => { unwrap(api.contentPlans.writers(month)).then((w) => setWriters(Array.isArray(w.writers) ? w.writers : (w.writers && w.writers.writers) || [])).catch(() => setWriters([])); }, [month]);
  const selected = useMemo(() => Object.keys(sel).filter((k) => sel[k]), [sel]);
  if (!plan) return <div className="empty">Đang tải…</div>;
  const step = plan.status === 'candidates' ? 'candidates' : plan.status === 'ideas' ? 'ideas' : plan.status === 'publishing' ? 'publishing' : plan.status;
  const editable = ['candidates', 'ideas'].includes(plan.status);

  const run = async (label, fn, after) => {
    setBusy(label); setMsg(null);
    try { const r = await fn(); await load(); onChanged && onChanged(); if (after) setMsg(after(r)); } catch (e) { setMsg(e.message); } finally { setBusy(null); }
  };
  const toggle = (ref) => setSel((s) => ({ ...s, [ref]: !s[ref] }));
  const saveInstructions = async (list) => { for (const ref of list) if (notes[ref] !== undefined) await unwrap(api.contentPlans.edit(planRef, ref, { instruction: notes[ref] })); };

  return (
    <div className="stack" data-plan-detail={planRef} data-plan-status={plan.status}>
      <Stepper current={step === 'cancelled' ? 'candidates' : step} />
      <div className="row between">
        <h3>{plan.title || plan.plan_ref} <span className="muted small">· {plan.site_ref} · {plan.data_language} · {SCOPES.find(([k]) => k === plan.article_scope)?.[1]}</span></h3>
        {plan.can_cancel && <button onClick={() => run('cancel', () => unwrap(api.contentPlans.cancel(planRef)), () => 'Đã hủy kế hoạch; giữ chỗ tạm đã được giải phóng, cách ly vẫn giữ.')} disabled={!!busy} data-act="cancel-plan">Hủy kế hoạch</button>}
      </div>
      {plan.status === 'cancelled' && <div className="banner small">Kế hoạch đã hủy {plan.cancelled_at}. Mục cách ly vẫn được giữ.</div>}
      {msg && <div className="banner small" data-cp="msg">{msg}</div>}
      {plan.skill_versions && plan.skill_versions.length > 0 && <div className="muted small" data-cp="skills">Skill: {plan.skill_versions.map((s) => `${s.skill} v${s.version}`).join(', ')}</div>}

      {editable && (
        <div className="row wrap" data-cp="toolbar">
          {plan.status === 'candidates' && <button className="primary" disabled={!!busy || !provider} onClick={() => run('ideas', () => unwrap(api.contentPlans.ideas({ planRef, provider, siteId, dataLanguage })), (r) => `Agent đã tạo ${r.updated} Idea${r.errors && r.errors.length ? `, ${r.errors.length} lỗi` : ''}.`)} data-act="generate-ideas">{busy === 'ideas' ? 'Agent đang tạo Idea…' : 'Tạo Content Ideas (Agent)'}</button>}
          <button disabled={!!busy || !selected.length || !provider} onClick={() => run('regen', async () => { await saveInstructions(selected); const r = await unwrap(api.contentPlans.ideas({ planRef, provider, siteId, dataLanguage, refs: selected })); setSel({}); setNotes({}); return r; }, (r) => `Đã tạo lại ${r.updated} mục đã chọn.`)} data-act="bulk-regen">Regen mục đã chọn ({selected.length})</button>
          <button disabled={!!busy || !selected.length} onClick={() => run('exclude', async () => { const r = await unwrap(api.contentPlans.exclude(planRef, selected, true)); setSel({}); return r; }, (r) => `Đã loại ${r.changed} mục (vẫn giữ chỗ đến khi hoàn tất).`)} data-act="bulk-exclude">Loại</button>
          <button disabled={!!busy || !selected.length} onClick={() => run('include', async () => { const r = await unwrap(api.contentPlans.exclude(planRef, selected, false)); setSel({}); return r; }, (r) => `Đã đưa lại ${r.changed} mục.`)} data-act="bulk-include">Bỏ loại</button>
          <button disabled={!!busy || !selected.length} onClick={() => run('quarantine', async () => { const reason = selected.map((r) => notes[r]).find(Boolean) || null; const r = await unwrap(api.contentPlans.quarantine(planRef, selected, reason)); setSel({}); return r; }, (r) => `Đã cách ly ${r.quarantined} mục (lâu dài, xem ở Quarantine).`)} data-act="bulk-quarantine">Cách ly</button>
          {plan.status === 'ideas' && <button disabled={!!busy || !provider} onClick={() => run('links', () => unwrap(api.contentPlans.matchLinks({ planRef, provider, siteId, dataLanguage })), (r) => (r.skipped === 'pool_empty' ? 'Link Pool không có mục đang chờ.' : `Agent khớp ${r.matched} liên kết${r.rejected && r.rejected.length ? `, ${r.rejected.length} bị từ chối` : ''}.`))} data-act="match-links">Khớp Internal Link (Agent)</button>}
          {!provider && <span className="muted small">Chọn native provider ở Agent để chạy tác vụ Agent.</span>}
        </div>
      )}

      {['ideas', 'candidates', 'publishing', 'completed', 'cancelled'].includes(plan.status) && (
        <div className="table-wrap">
          <table className="rt-table cp-compare" data-cp="items">
            <thead><tr><th style={{ width: 28 }} /><th>Bản gốc</th><th>Đề xuất</th><th style={{ width: 90 }}>Trạng thái</th></tr></thead>
            <tbody>{plan.items.map((it) => (
              <ItemRow key={it.ref} it={it} checked={!!sel[it.ref]} onToggle={() => toggle(it.ref)} editable={editable && !['quarantined', 'transferred'].includes(it.state)}
                note={notes[it.ref] ?? it.instruction ?? ''} setNote={(v) => setNotes((n) => ({ ...n, [it.ref]: v }))} history={history[it.ref]}
                onEdit={async (field, value) => { try { await unwrap(api.contentPlans.edit(planRef, it.ref, { [field]: value })); await load(); } catch (e) { setMsg(e.message); } }} />
            ))}</tbody>
          </table>
        </div>
      )}

      {plan.status === 'ideas' && (
        <div className="card stack" data-cp="publish-box">
          <b>Bước 3 · Publish</b>
          <div className="muted small">Ideas (trừ mục đã loại/cách ly) đi vào Draft riêng của kế hoạch này, rồi Publish bằng luồng Content Project hiện có. Sau khi bắt đầu, không thể hủy.</div>
          <div className="row wrap">
            <label>Tháng <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} data-cp="month" /></label>
            <label>Writer
              <select multiple value={writerIds.map(String)} onChange={(e) => setWriterIds([...e.target.selectedOptions].map((o) => Number(o.value)))} data-cp="writers" style={{ minWidth: 220, minHeight: 60 }}>
                {writers.map((w) => <option key={w.id ?? w.user_id} value={w.id ?? w.user_id}>{w.name || w.label || `#${w.id ?? w.user_id}`}{w.remaining != null ? ` · còn ${w.remaining}` : ''}</option>)}
              </select>
            </label>
            <button className="primary" disabled={!!busy || !writerIds.length} onClick={() => run('publish', () => unwrap(api.contentPlans.publish(planRef, month, writerIds)), (r) => `Publish: chuyển ${r.publish.moved}, chờ capacity ${r.publish.waiting_capacity}, còn ${r.publish.pending}.`)} data-act="publish">Publish</button>
            <button disabled={!writerIds.length} onClick={saveWriters} data-act="save-writers">Lưu writer mặc định</button>
          </div>
        </div>
      )}
      {plan.status === 'publishing' && (
        <div className="card stack" data-cp="publishing">
          <b>Bước 3 · Đang Publish (hệ thống quản lý)</b>
          <div className="small">Đã chuyển {plan.publish && plan.publish.moved}, còn {plan.publish && plan.publish.pending}. {plan.publish && plan.publish.last_error ? `Lỗi kỹ thuật gần nhất: ${plan.publish.last_error}` : ''}</div>
          <div className="row"><button disabled={!!busy} onClick={() => run('resume', () => unwrap(api.contentPlans.publish(planRef, plan.publish.month, plan.publish.writer_ids)), () => 'Đã chạy lại phần còn lại (an toàn, không tạo trùng).')} data-act="resume-publish">Tiếp tục Publish</button></div>
        </div>
      )}
      {plan.status === 'completed' && (
        <div className="banner ok small" data-cp="completed">Bước 4 · Hoàn tất {plan.completed_at}: giữ chỗ đã giải phóng; mục cách ly vẫn giữ; bài đã chuyển nằm trong Content Project nên không trở lại thành ứng viên.</div>
      )}
    </div>
  );
}

function ItemRow({ it, checked, onToggle, editable, note, setNote, history, onEdit }) {
  const o = it.original || {};
  const p = it.proposal || {};
  return (
    <tr data-item={it.ref} data-state={it.state}>
      <td><input type="checkbox" checked={checked} onChange={onToggle} disabled={!editable} data-check={it.ref} /></td>
      <td>
        {checked ? (
          <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Yêu cầu thêm cho mục này (dùng khi Regen, hoặc lý do cách ly)…" rows={4} style={{ width: '100%' }} data-instruction={it.ref} />
        ) : (
          <div className="small" data-original={it.ref}>
            <div><b>{it.kind === 'rewrite' ? (o.title || it.ref) : (o.phrase || it.ref)}</b> <span className="muted">{it.ref}</span></div>
            {o.url && <div className="muted">{o.url}</div>}
            {o.focus_keyword && <div>Từ khóa: {o.focus_keyword}</div>}
            {o.seo_score != null && <div>SEO Score: {o.seo_score}</div>}
            {o.search_volume != null && <div>Volume: {o.search_volume}</div>}
            {it.instruction && <div className="muted">Yêu cầu thêm: {it.instruction}</div>}
            {history && history.length > 0 && <div className="muted">Lịch sử: {history.slice(0, 2).map((h) => `${h.plan_ref} (${h.state})`).join(', ')}</div>}
          </div>
        )}
      </td>
      <td className="small" data-proposal={it.ref}>
        {it.proposal ? (
          <>
            <Editable label="Tiêu đề" value={p.title} disabled={!editable} onSave={(v) => onEdit('title', v)} field="title" />
            <Editable label="Từ khóa chính" value={p.primary_keyword} disabled={!editable} onSave={(v) => onEdit('primary_keyword', v)} field="primary_keyword" />
            <Editable label="Hướng viết" value={p.description} disabled={!editable} onSave={(v) => onEdit('description', v)} multiline field="description" />
            {p.reason && <div className="muted">Lý do: {p.reason}</div>}
            <div>Mức gấp: {'●'.repeat(it.urgency || 0)}{'○'.repeat(5 - (it.urgency || 0))}</div>
            {it.embed_links && it.embed_links.length > 0 && <div data-embed={it.ref}>Liên kết chèn: {it.embed_links.map((l) => <span key={l.target_url} className="tag" title={l.target_url}>{l.anchor || l.target_url}</span>)}</div>}
          </>
        ) : <span className="muted">Chưa có Idea</span>}
      </td>
      <td><span className={`pill pill-cp-${it.state}`}>{STATE_LABEL[it.state] || it.state}</span>{it.regen_count > 0 && <div className="muted small">regen ×{it.regen_count}</div>}</td>
    </tr>
  );
}

function Editable({ label, value, onSave, disabled, multiline, field }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value || '');
  useEffect(() => setV(value || ''), [value]);
  const done = () => { setEditing(false); if ((v || '') !== (value || '')) onSave(v); };
  if (editing) {
    return multiline
      ? <textarea autoFocus value={v} onChange={(e) => setV(e.target.value)} onBlur={done} rows={3} style={{ width: '100%' }} data-editing={field} />
      : <input autoFocus value={v} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') { setV(value || ''); setEditing(false); } }} style={{ width: '100%' }} data-editing={field} />;
  }
  return <div onDoubleClick={() => !disabled && setEditing(true)} title={disabled ? '' : 'Nhấp đúp để sửa'} data-field={field}><span className="muted">{label}:</span> {value || <span className="muted">—</span>}</div>;
}
