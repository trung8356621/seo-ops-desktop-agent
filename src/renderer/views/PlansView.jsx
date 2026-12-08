import React, { useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { TypedBlocks } from '../output/TypedBlocks';
import { PlanV2Detail } from './PlanV2View';
import { TopicGroupReadiness } from './TopicGroupReadiness';

const V2_STATUS = { draft: 'Chờ duyệt', partially_decided: 'Duyệt một phần', decided: 'Đã quyết định', rejected: 'Từ chối' };
const isV2 = (pid) => typeof pid === 'string' && pid.startsWith('plan2_');

const STATUS_LABEL = { draft: 'Nháp', validated: 'Hợp lệ', invalid: 'Không hợp lệ', approved: 'Đã duyệt', rejected: 'Từ chối', executed: 'Đã áp dụng', partially_executed: 'Áp dụng một phần', approved_not_executed: 'Đã duyệt · chưa thực thi' };

/** Plans area: list, preview (steps, dependencies, contracts, template diff), edit, validate, approve. */
/** Website scope of a plan ({siteId, dataLanguage}) from its `scope` (`resource_ids: ["site:5"]`), or null. */
export function planScope(plan) {
  const ids = plan && plan.scope && Array.isArray(plan.scope.resource_ids) ? plan.scope.resource_ids : [];
  const m = ids.length === 1 ? String(ids[0]).match(/:(\d+)$/) : null;
  return m ? { siteId: Number(m[1]), dataLanguage: plan.scope.data_language || null } : null;
}

export function PlansView({ initialId, scope, onScope }) {
  const [list, setList] = useState([]);
  const [id, setId] = useState(initialId || null);
  const [rec, setRec] = useState(null);
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState(null);
  const [preview, setPreview] = useState({});

  const loadList = async () => {
    const [v1, v2] = await Promise.all([unwrap(api.plans.list()), api.plansV2 ? unwrap(api.plansV2.list()).catch(() => []) : []]);
    const all = [...v2, ...v1.map((p) => ({ ...p, format: 'v1' }))];
    all.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    setList(all);
  };
  const load = async (pid) => {
    if (isV2(pid)) { setRec(null); return; }
    const r = await unwrap(api.plans.get(pid));
    setRec(r); setEdit(null); setMsg(null); setPreview({});
    // The website picker follows the opened plan, so every view shows the plan's website and data language.
    const ps = planScope(r && r.plan);
    if (ps && onScope) onScope(ps);
  };
  useEffect(() => { loadList().catch((e) => setMsg(e.message)); }, []);
  useEffect(() => { if (initialId) setId(initialId); }, [initialId]);
  useEffect(() => { if (id) load(id).catch((e) => setMsg(e.message)); }, [id]);

  const act = async (fn, okMsg) => {
    setMsg(null);
    try { await fn(); await load(id); await loadList(); if (okMsg) setMsg(okMsg); } catch (e) { setMsg(e.message); }
  };
  const contractOf = (s) => (rec.contracts || []).find((c) => c.module === s.module && c.operation === s.operation);
  const templatePreview = async (tp) => {
    const ps = planScope(rec && rec.plan);
    const p = await unwrap(api.templates.preview(tp.draft.definition, ps ? { siteId: ps.siteId, dataLanguage: ps.dataLanguage || scope.dataLanguage } : scope));
    setPreview((x) => ({ ...x, [tp.step]: p }));
  };

  return (
    <div className="plans">
      <aside className="tpl-list">
        <div className="row between"><b>Plans</b><button onClick={loadList}>↻</button></div>
        <TopicGroupReadiness scope={scope} />
        <ul>{list.map((p) => (
          <li key={p.id} className={p.id === id ? 'active' : ''} onClick={() => (p.id === id ? load(p.id).catch((e) => setMsg(e.message)) : setId(p.id))}>
            <div>{p.title}</div>
            {p.format === 'v2'
              ? <div className="muted small"><span className="pill pill-plan-approved">V2</span> <span className={`pill pill-plan-${p.status}`}>{V2_STATUS[p.status] || p.status}</span> {p.groups} nhóm · {p.items} bản ghi</div>
              : <div className="muted small"><span className="pill pill-unavailable" title="Plan định dạng cũ (plan.v1) — chỉ xem, không áp dụng theo luồng V2">Cũ · chỉ đọc</span> <span className={`pill pill-plan-${p.status}`}>{STATUS_LABEL[p.status] || p.status}</span> {p.steps} bước · {(p.modules || []).join(', ')}</div>}
          </li>
        ))}{list.length === 0 && <li className="muted small">Chưa có Plan. Yêu cầu Agent lập kế hoạch hoặc sửa template.</li>}</ul>
      </aside>
      <section className="tpl-main">
        {isV2(id) && <PlanV2Detail id={id} scope={scope} onChanged={() => loadList().catch(() => {})} />}
        {!isV2(id) && !rec && <div className="empty">Chọn một Plan để xem trước.</div>}
        {!isV2(id) && rec && (
          <>
            <div className="tv-head">
              <div>
                <h2>{rec.plan.title}</h2>
                <div className="muted small"><span className={`pill pill-plan-${rec.status}`}>{STATUS_LABEL[rec.status] || rec.status}</span> · revision {rec.revision} · hash <code>{rec.hash}</code> · nguồn {rec.origin.kind}</div>
              </div>
              <div className="row">
                <button onClick={() => setEdit(edit ? null : JSON.stringify(rec.plan, null, 2))}>{edit ? 'Hủy sửa' : 'Sửa'}</button>
                <button onClick={() => act(() => unwrap(api.plans.validate(id)))}>Kiểm tra</button>
                <button className="primary" disabled={rec.status !== 'validated'} onClick={() => act(() => unwrap(api.plans.approve(id, rec.hash)), 'Đã duyệt revision hiện tại.')}>Duyệt</button>
                <button disabled={rec.status !== 'approved'} onClick={() => act(() => unwrap(api.plans.execute(id)))}>Thực thi (chỉ cấu hình)</button>
                <button className="danger-ghost" disabled={['rejected', 'executed'].includes(rec.status)} onClick={() => act(() => unwrap(api.plans.reject(id, 'Manager từ chối')))}>Từ chối</button>
              </div>
            </div>
            {msg && <div className="banner info">{msg}</div>}
            <div className="banner neutral small">Milestone này chỉ có Plan Preview cho nghiệp vụ SEO-OPS: duyệt Plan ghi nhận quyết định nhưng không thay đổi dữ liệu nghiệp vụ. Chỉ bước cấu hình template được áp dụng.</div>
            {edit !== null && (
              <div className="editor">
                <textarea className="code" value={edit} onChange={(e) => setEdit(e.target.value)} spellCheck="false" />
                <button className="primary" onClick={() => act(async () => { await unwrap(api.plans.update(id, JSON.parse(edit))); }, 'Đã lưu revision mới (về trạng thái Nháp; cần kiểm tra và duyệt lại).')}>Lưu revision</button>
              </div>
            )}
            <div className="card">
              <p><b>Mục tiêu:</b> {rec.plan.goal}</p>
              <p className="muted small">Phạm vi: {rec.plan.scope.resource_type} {rec.plan.scope.resource_ids.join(', ')}{rec.plan.scope.data_language ? ` · ngôn ngữ dữ liệu ${rec.plan.scope.data_language}` : ''}</p>
              {rec.plan.analysis && <details open><summary>Phân tích của Agent</summary><p className="pre">{rec.plan.analysis}</p></details>}
            </div>
            {rec.validation && (
              <div className="card">
                <b>Kết quả kiểm tra</b> <span className="muted small">{new Date(rec.validation.at).toLocaleString('vi-VN')}{rec.validation.remote ? ` · backend: ${rec.validation.remote.available ? 'có' : 'chưa có (' + (rec.validation.remote.reason || '') + ')'}` : ''}</span>
                {rec.validation.issues.length === 0 && <div className="ok-line">✓ Hợp lệ theo contract</div>}
                {rec.validation.issues.map((x, i) => <div key={i} className="banner danger small">✗ {x.step ? <code>{x.step}</code> : null} {x.message}</div>)}
                {rec.validation.warnings.map((x, i) => <div key={i} className="banner warn small">⚠ {x.step ? <code>{x.step}</code> : null} {x.message}</div>)}
              </div>
            )}
            <table className="dt steps">
              <thead><tr><th>#</th><th>Bước</th><th>Module / Operation</th><th>Target</th><th>Phụ thuộc</th><th>Rollback</th><th>Thực thi</th></tr></thead>
              <tbody>{rec.plan.steps.map((s, i) => {
                const c = contractOf(s);
                const res = rec.execution && rec.execution.results.find((r) => r.step === s.id);
                return (
                  <tr key={s.id}>
                    <td>{i + 1}<div className="muted small">{s.id}</div></td>
                    <td><b>{s.title}</b>{s.rationale && <div className="muted small">{s.rationale}</div>}{s.expected_effect && <div className="small">→ {s.expected_effect}</div>}{s.evidence && s.evidence.length ? <div className="small muted">Bằng chứng: {s.evidence.join(', ')}</div> : null}
                      <details><summary className="small">payload</summary><pre className="pre small">{JSON.stringify(s.payload, null, 2)}</pre></details></td>
                    <td><code>{s.module}</code><br /><code>{s.operation}</code>{c ? <div className="muted small">{c.label}</div> : <div className="banner danger small">không có contract</div>}</td>
                    <td><code>{s.target.id}</code></td>
                    <td>{s.depends_on.length ? s.depends_on.join(', ') : '—'}</td>
                    <td>{c ? (c.rollback === 'none' ? <span className="pill pill-error">không rollback</span> : 'có') : '—'}{c && c.terminal ? <div className="small muted">bước cuối</div> : null}</td>
                    <td>{c ? (c.execution === 'enabled' ? 'cấu hình' : <span className="muted">chưa bật</span>) : '—'}{res && <div className="small"><span className={`pill pill-${res.status === 'applied' ? 'ok' : 'unavailable'}`}>{res.status}</span></div>}</td>
                  </tr>
                );
              })}</tbody>
            </table>
            {(rec.templatePreview || []).map((tp) => (
              <div className="card" key={tp.step}>
                <div className="row between"><b>Template <code>{tp.templateId}</code> (bước {tp.step})</b><button onClick={() => templatePreview(tp)} disabled={!tp.draft.ok}>Xem trước với dữ liệu thật</button></div>
                {tp.draft.issues.map((x, i) => <div key={i} className="banner danger small">✗ {x}</div>)}
                <TypedBlocks blocks={[{ type: 'diff', title: `Diff so với v${tp.draft.baseVersion}`, changes: tp.draft.diff }]} />
                {preview[tp.step] && preview[tp.step].ok && <TypedBlocks blocks={preview[tp.step].blocks} layout="grid" />}
              </div>
            ))}
            {(rec.plan.assumptions || []).length > 0 && <div className="card"><b>Giả định</b><ul>{rec.plan.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
            {(rec.plan.open_questions || []).length > 0 && <div className="card"><b>Câu hỏi mở</b><ul>{rec.plan.open_questions.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
            <TypedBlocks blocks={[{ type: 'timeline', title: 'Lịch sử Plan', events: rec.history.map((h) => ({ at: h.at, title: `${h.event} · r${h.revision}`, detail: [h.by, h.reason, h.issues ? `${h.issues} lỗi` : null, h.applied !== undefined ? `${h.applied}/${h.total} áp dụng` : null].filter(Boolean).join(' · '), status: /fail|reject/.test(h.event) ? 'failed' : 'ok' })) }]} />
          </>
        )}
      </section>
    </div>
  );
}
