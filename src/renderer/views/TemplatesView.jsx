import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';
import { TypedBlocks } from '../output/TypedBlocks';

const FORMATS = ['', 'number', 'percent', 'ratio', 'text', 'date'];
const CHARTS = ['bar', 'horizontal_bar', 'line', 'pie', 'donut', 'stacked_bar'];
const OPS = ['percent', 'ratio', 'difference', 'sum'];
const clone = (v) => JSON.parse(JSON.stringify(v));

/** Templates area: view, create, edit (fields, columns, chart type, order, bindings), preview, diff, history. */
export function TemplatesView({ scope, initialId, onOpenPlan }) {
  const [list, setList] = useState([]);
  const [id, setId] = useState(initialId || null);
  const [info, setInfo] = useState(null);
  const [def, setDef] = useState(null);
  const [tab, setTab] = useState('edit');
  const [preview, setPreview] = useState(null);
  const [draft, setDraft] = useState(null);
  const [plan, setPlan] = useState(null);
  const [msg, setMsg] = useState(null);
  const [json, setJson] = useState('');
  const [newId, setNewId] = useState('');

  const loadList = async () => setList(await unwrap(api.templates.list()));
  const load = async (tid) => {
    const data = await unwrap(api.templates.get(tid));
    setInfo(data);
    setDef(clone(data.active.definition));
    setJson(JSON.stringify(data.active.definition, null, 2));
    setPreview(null); setDraft(null); setPlan(null); setMsg(null);
  };
  useEffect(() => { loadList().catch((e) => setMsg(e.message)); }, []);
  useEffect(() => { if (initialId) setId(initialId); }, [initialId]);
  useEffect(() => { if (id) load(id).catch((e) => setMsg(e.message)); }, [id]);

  const catalog = info ? info.catalog : [];
  const byKind = (kinds) => catalog.filter((b) => kinds.includes(b.kind) && (def && def.scope === 'account' ? true : b.scope === 'resource'));
  const update = (fn) => setDef((d) => { const n = clone(d); fn(n); return n; });

  const runDraft = async (definition = def) => {
    const d = await unwrap(api.templates.draft(id, { definition }));
    setDraft(d);
    return d;
  };
  const runPreview = async (definition = def) => {
    setMsg(null);
    const p = await unwrap(api.templates.preview(definition, scope));
    setPreview(p);
    await runDraft(definition);
    setTab('preview');
  };
  const propose = async (change) => {
    setMsg(null);
    try {
      const rec = await unwrap(api.templates.propose(id, change));
      setPlan(rec);
      setTab('approve');
    } catch (e) { setMsg(e.message); }
  };
  const approveAndApply = async () => {
    try {
      await unwrap(api.plans.approve(plan.id, plan.hash));
      const done = await unwrap(api.plans.execute(plan.id));
      setPlan(done);
      setMsg(done.status === 'executed' ? 'Đã áp dụng. Dashboard, báo cáo và Agent dùng phiên bản mới từ lượt tiếp theo.' : `Kết quả: ${done.status}`);
      await load(id); await loadList();
      setTab('history');
    } catch (e) { setMsg(e.message); }
  };
  const applyJson = () => { try { setDef(JSON.parse(json)); setMsg('Đã nạp JSON vào trình soạn.'); setTab('edit'); } catch (e) { setMsg(`JSON lỗi: ${e.message}`); } };

  const newTemplate = () => {
    const base = info && info.active ? info.active.definition : null;
    const tid = newId.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{1,60}$/.test(tid)) { setMsg('ID template mới: chữ thường, số, gạch ngang (vd. custom-report).'); return; }
    if (list.some((t) => t.id === tid)) { setMsg('ID đã tồn tại.'); return; }
    setNewId('');
    const fresh = { schema: 'native-manager.template.v1', id: tid, product: base ? base.product : 'seo-ops', kind: 'report', area: 'reports', scope: 'resource', title: 'Báo cáo mới', blocks: [{ id: 'summary', type: 'metric', title: 'Tóm tắt', fields: [{ id: 'total', label: 'Tổng bài viết', binding: 'articles.total' }] }] };
    setId(tid);
    setInfo({ active: { id: tid, version: null, layer: 'new', definition: fresh }, history: [], catalog: info ? info.catalog : [], ops: [] });
    setDef(fresh); setJson(JSON.stringify(fresh, null, 2)); setTab('edit');
  };

  return (
    <div className="templates">
      <aside className="tpl-list">
        <b>Templates</b>
        <div className="row"><input placeholder="id-template-moi" value={newId} onChange={(e) => setNewId(e.target.value)} /><button onClick={newTemplate} disabled={!info} title={!info ? 'Chưa đọc được danh sách template' : undefined}>+ Mới</button></div>
        <ul>{list.map((t) => (
          <li key={t.id} className={t.id === id ? 'active' : ''} onClick={() => setId(t.id)}>
            <div>{t.title}</div>
            <div className="muted small"><code>{t.id}</code> · {t.kind} · v{t.version}{t.layer === 'organization' ? ' · đã chỉnh' : ''}</div>
          </li>
        ))}</ul>
      </aside>
      <section className="tpl-main">
        {!def && <div className="empty">Chọn một template.</div>}
        {def && (
          <>
            <div className="tv-head">
              <div>
                <h2>{def.title}</h2>
                <div className="muted small"><code>{def.id}</code> · {def.kind} · phạm vi {def.scope === 'account' ? 'toàn bộ website' : 'một website'} · đang dùng v{info.active.version ?? '—'} ({info.active.layer})</div>
              </div>
              <div className="row">
                <button onClick={() => runPreview()}>Xem trước</button>
                <button className="primary" onClick={() => propose({ definition: def, note: `Cập nhật ${def.title}` })}>Gửi duyệt (tạo Plan)</button>
              </div>
            </div>
            <nav className="tabs">{[['edit', 'Soạn'], ['json', 'JSON'], ['preview', 'Xem trước & Diff'], ['approve', 'Duyệt'], ['history', `Lịch sử (${info.history.length})`]].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</nav>
            {msg && <div className="banner info">{msg}</div>}

            {tab === 'edit' && (
              <div className="editor">
                <div className="grid2">
                  <label className="field">Tiêu đề<input value={def.title} onChange={(e) => update((d) => { d.title = e.target.value; })} /></label>
                  <label className="field">Loại<select value={def.kind} onChange={(e) => update((d) => { d.kind = e.target.value; })}><option value="report">report</option><option value="dashboard">dashboard</option></select></label>
                </div>
                {def.blocks.map((b, bi) => (
                  <div className="block-editor" key={b.id + bi}>
                    <div className="row between">
                      <div className="row"><span className="pill">{b.type}</span><input className="inline" value={b.title || ''} placeholder="Tiêu đề khối" onChange={(e) => update((d) => { d.blocks[bi].title = e.target.value; })} /></div>
                      <div className="row">
                        <button title="Lên" disabled={bi === 0} onClick={() => update((d) => { const [x] = d.blocks.splice(bi, 1); d.blocks.splice(bi - 1, 0, x); })}>↑</button>
                        <button title="Xuống" disabled={bi === def.blocks.length - 1} onClick={() => update((d) => { const [x] = d.blocks.splice(bi, 1); d.blocks.splice(bi + 1, 0, x); })}>↓</button>
                        <button className="danger-ghost" onClick={() => update((d) => { d.blocks.splice(bi, 1); })}>Xóa khối</button>
                      </div>
                    </div>
                    {b.type === 'metric' && (
                      <table className="fields">
                        <thead><tr><th>ID</th><th>Nhãn</th><th>Nguồn</th><th>Định dạng</th><th /></tr></thead>
                        <tbody>{b.fields.map((f, fi) => (
                          <tr key={fi}>
                            <td><input value={f.id} onChange={(e) => update((d) => { d.blocks[bi].fields[fi].id = e.target.value; })} /></td>
                            <td><input value={f.label} onChange={(e) => update((d) => { d.blocks[bi].fields[fi].label = e.target.value; })} /></td>
                            <td>
                              {f.compute ? (
                                <div className="row">
                                  <select value={f.compute.op} onChange={(e) => update((d) => { d.blocks[bi].fields[fi].compute.op = e.target.value; })}>{OPS.map((o) => <option key={o}>{o}</option>)}</select>
                                  <input value={f.compute.args.join(',')} title="ID field hoặc binding, cách nhau dấu phẩy" onChange={(e) => update((d) => { d.blocks[bi].fields[fi].compute.args = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); })} />
                                </div>
                              ) : (
                                <select value={f.binding} onChange={(e) => update((d) => { d.blocks[bi].fields[fi].binding = e.target.value; })}>
                                  {byKind(['scalar']).map((c) => <option key={c.id} value={c.id}>{c.label} ({c.id}){c.availability !== 'available' ? ' · cần backend' : ''}</option>)}
                                </select>
                              )}
                            </td>
                            <td><select value={f.format || ''} onChange={(e) => update((d) => { if (e.target.value) d.blocks[bi].fields[fi].format = e.target.value; else delete d.blocks[bi].fields[fi].format; })}>{FORMATS.map((x) => <option key={x} value={x}>{x || 'tự động'}</option>)}</select></td>
                            <td><button className="danger-ghost" onClick={() => update((d) => { d.blocks[bi].fields.splice(fi, 1); })}>×</button></td>
                          </tr>
                        ))}</tbody>
                        <tfoot><tr><td colSpan="5">
                          <button onClick={() => update((d) => { const c = byKind(['scalar'])[0]; d.blocks[bi].fields.push({ id: `field_${d.blocks[bi].fields.length + 1}`, label: c ? c.label : 'Field', binding: c ? c.id : '' }); })}>+ Field dữ liệu</button>{' '}
                          <button onClick={() => update((d) => { const f = d.blocks[bi].fields; d.blocks[bi].fields.push({ id: `calc_${f.length + 1}`, label: 'Tỷ lệ', compute: { op: 'percent', args: f.slice(0, 2).map((x) => x.id) }, format: 'percent' }); })}>+ Field tính toán</button>
                        </td></tr></tfoot>
                      </table>
                    )}
                    {b.type === 'table' && (
                      <div>
                        <label className="field">Nguồn dữ liệu<select value={b.binding} onChange={(e) => update((d) => { d.blocks[bi].binding = e.target.value; d.blocks[bi].columns = ((catalog.find((c) => c.id === e.target.value) || {}).columns || []).slice(0, 5); })}>{byKind(['records']).map((c) => <option key={c.id} value={c.id}>{c.label} ({c.id})</option>)}</select></label>
                        <div className="columns">{((catalog.find((c) => c.id === b.binding) || {}).columns || []).map((col) => {
                          const on = b.columns.some((x) => x.key === col.key);
                          return <label key={col.key} className="check"><input type="checkbox" checked={on} onChange={() => update((d) => { const cols = d.blocks[bi].columns; if (on) d.blocks[bi].columns = cols.filter((x) => x.key !== col.key); else cols.push({ key: col.key, label: col.label }); })} />{col.label}</label>;
                        })}</div>
                      </div>
                    )}
                    {b.type === 'chart' && (
                      <div className="grid2">
                        <label className="field">Loại biểu đồ<select value={b.chart} onChange={(e) => update((d) => { d.blocks[bi].chart = e.target.value; })}>{CHARTS.map((c) => <option key={c}>{c}</option>)}</select></label>
                        {b.binding !== undefined && <label className="field">Nguồn<select value={b.binding} onChange={(e) => update((d) => { d.blocks[bi].binding = e.target.value; })}>{byKind(['distribution']).map((c) => <option key={c.id} value={c.id}>{c.label} ({c.id})</option>)}</select></label>}
                      </div>
                    )}
                    {b.type === 'text' && <textarea value={b.text} onChange={(e) => update((d) => { d.blocks[bi].text = e.target.value; })} />}
                  </div>
                ))}
                <div className="row">
                  <button onClick={() => update((d) => { d.blocks.push({ id: `metrics_${d.blocks.length + 1}`, type: 'metric', title: 'Chỉ số', fields: [{ id: 'f1', label: (byKind(['scalar'])[0] || {}).label || 'Field', binding: (byKind(['scalar'])[0] || {}).id }] }); })}>+ Khối chỉ số</button>
                  <button onClick={() => update((d) => { const c = byKind(['distribution'])[0]; d.blocks.push({ id: `chart_${d.blocks.length + 1}`, type: 'chart', title: 'Biểu đồ', chart: 'bar', binding: c && c.id }); })}>+ Biểu đồ</button>
                  <button onClick={() => update((d) => { const c = byKind(['records'])[0]; d.blocks.push({ id: `table_${d.blocks.length + 1}`, type: 'table', title: 'Bảng', binding: c && c.id, columns: ((c && c.columns) || []).slice(0, 4) }); })}>+ Bảng</button>
                  <button onClick={() => update((d) => { d.blocks.push({ id: `note_${d.blocks.length + 1}`, type: 'text', text: 'Ghi chú' }); })}>+ Ghi chú</button>
                </div>
              </div>
            )}

            {tab === 'json' && (
              <div className="editor">
                <textarea className="code" value={json} onChange={(e) => setJson(e.target.value)} spellCheck="false" />
                <div className="row"><button onClick={applyJson}>Nạp vào trình soạn</button><button onClick={() => setJson(JSON.stringify(def, null, 2))}>Lấy từ trình soạn</button></div>
                <p className="muted small">Template chỉ là cấu hình: không chạy code, không cấp quyền, không chứa Write Contract. Binding phải có trong catalog dữ liệu.</p>
              </div>
            )}

            {tab === 'preview' && (
              <div>
                {!preview && <button onClick={() => runPreview()}>Tạo bản xem trước</button>}
                {draft && (draft.issues.length > 0 || draft.warnings.length > 0) && (
                  <div className={`banner ${draft.issues.length ? 'danger' : 'warn'}`}>
                    {draft.issues.map((x, i) => <div key={`i${i}`}>✗ {x}</div>)}
                    {draft.warnings.map((x, i) => <div key={`w${i}`}>⚠ {x}</div>)}
                  </div>
                )}
                {draft && <TypedBlocks blocks={[{ type: 'diff', title: `Diff so với v${draft.baseVersion ?? '—'}`, changes: draft.diff }]} />}
                {preview && preview.ok && <><h3 className="section-title">Xem trước (dữ liệu thật của phạm vi đang chọn)</h3><TypedBlocks blocks={preview.blocks} layout="grid" /></>}
              </div>
            )}

            {tab === 'approve' && (
              <div>
                {!plan && <p className="muted">Bấm “Gửi duyệt (tạo Plan)” để tạo Plan thay đổi template.</p>}
                {plan && (
                  <div className="card">
                    <div className="row between"><b>{plan.plan.title}</b><span className={`pill pill-plan-${plan.status}`}>{plan.status}</span></div>
                    <div className="muted small">Plan <code>{plan.id}</code> · revision {plan.revision} · hash <code>{plan.hash}</code></div>
                    {plan.validation && plan.validation.issues.map((x, i) => <div key={i} className="banner danger small">✗ {x.message}</div>)}
                    {plan.validation && plan.validation.warnings.map((x, i) => <div key={i} className="banner warn small">⚠ {x.message}</div>)}
                    <div className="row">
                      <button className="primary" disabled={plan.status !== 'validated'} onClick={approveAndApply}>Duyệt & áp dụng</button>
                      <button onClick={() => onOpenPlan(plan.id)}>Mở trong Plans</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'history' && (
              <table className="dt">
                <thead><tr><th>Phiên bản</th><th>Thời điểm</th><th>Tác giả</th><th>Ghi chú</th><th>Nguồn</th><th /></tr></thead>
                <tbody>{info.history.slice().reverse().map((h) => (
                  <tr key={h.version} className={h.active ? 'active-row' : ''}>
                    <td>v{h.version}{h.active ? ' · đang dùng' : ''}</td><td>{h.at ? new Date(h.at).toLocaleString('vi-VN') : '—'}</td><td>{h.author}</td><td>{h.note}</td><td>{h.origin}{h.kind === 'rollback' ? ' (rollback)' : ''}</td>
                    <td className="row">
                      <button onClick={async () => { const d = await unwrap(api.templates.version(id, h.version)); await runPreview(d); }}>Xem</button>
                      {!h.active && <button onClick={() => propose({ operation: 'template.rollback', toVersion: h.version, note: `Khôi phục ${def.title} về v${h.version}` })}>Khôi phục</button>}
                    </td>
                  </tr>
                ))}</tbody>
                <tfoot><tr><td colSpan="6"><button onClick={() => propose({ operation: 'template.reset', note: `Reset ${def.title} về System Default` })} disabled={info.active.version === 0}>Reset về System Default</button></td></tr></tfoot>
              </table>
            )}
          </>
        )}
      </section>
    </div>
  );
}
