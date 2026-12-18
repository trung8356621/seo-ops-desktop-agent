import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../../api';
import { LEVEL, REQ_STATE, MODE, lbl } from './labels';
import { freshnessText } from './DataImport';

/**
 * Skill detail → "Thực thi & chạy thử": what the skill does for the selected website, with which data, and a
 * deterministic demonstration run (no AI, no writes, no paid API). Renders any analyzer output generically
 * (metrics / tables / findings), so new capabilities and analyzers need no UI change.
 */

const STATUS = { pending: 'Chờ', running: 'Đang chạy', done: 'Xong', skipped: 'Bỏ qua', failed: 'Lỗi', cancelled: 'Đã hủy' };
const RUN_STATUS = { running: 'Đang chạy', completed: 'Hoàn tất', partial: 'Hoàn tất một phần', failed: 'Thất bại', cancelled: 'Đã hủy' };
const stTone = (s) => (s === 'done' ? 'ok' : s === 'failed' ? 'err' : s === 'running' ? 'info' : 'muted');
const reqTone = (s) => (s === 'available' ? 'ok' : s === 'partial' ? 'warn' : 'muted');

function B({ t = 'muted', children, title }) { return <span className={`se-badge se-${t}`} title={title}>{children}</span>; }

export function ExecutionPanel({ skillId, siteId, onImport }) {
  const [plan, setPlan] = useState(null);
  const [run, setRun] = useState(null);
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setErr(null);
    const [p, h] = await Promise.all([unwrap(api.skillRun.plan(skillId, siteId || null)), unwrap(api.skillRun.history(skillId))]);
    setPlan(p); setHistory(h);
  }, [skillId, siteId]);
  useEffect(() => { load().catch((e) => setErr(e.message)); }, [load]);
  useEffect(() => api.onEvent((ev) => {
    if (ev.type !== 'skillRun.progress' || !ev.run || ev.run.skill_id !== skillId) return;
    setRun((r) => (!r || r.id === ev.run.id ? ev.run : r));
    if (ev.run.status !== 'running') unwrap(api.skillRun.history(skillId)).then(setHistory).catch(() => {});
  }), [skillId]);
  const start = async () => {
    setBusy(true); setErr(null);
    try { setRun(await unwrap(api.skillRun.start(skillId, siteId || null))); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  if (err && !plan) return <div className="banner danger small">{err}</div>;
  if (!plan) return <div className="skeleton">Đang lập kế hoạch thực thi…</div>;
  const running = run && run.status === 'running';
  return (
    <div className="stack se-exec" data-se="execution">
      {err && <div className="banner danger small">{err}</div>}
      <section className="se-exec-block">
        <h4>Mục đích</h4>
        <div className="small">{plan.purpose.description}</div>
        {plan.purpose.principles.length > 0 && <ul className="compact-list small">{plan.purpose.principles.map((p) => <li key={p}>{p}</li>)}</ul>}
        <div className="muted small">Website: {plan.site ? (plan.site.domain || `#${plan.site.site_id}`) : 'chưa chọn'} · {plan.guarantees.join(' ')}</div>
      </section>

      <section className="se-exec-block" data-se="exec-tools">
        <h4>Công cụ & nguồn dữ liệu</h4>
        <StepTable title="Bắt buộc" steps={plan.tools.required} onImport={onImport} />
        <StepTable title="Tùy chọn / khuyến nghị" steps={plan.tools.optional} onImport={onImport} />
      </section>

      <div className="se-exec-cols">
        <section className="se-exec-block" data-se="exec-caps">
          <h4>Chức năng</h4>
          <div className="small"><b>Đang có ({plan.capabilities.available.length})</b></div>
          <ul className="compact-list small">{plan.capabilities.available.map((c) => <li key={c.capability}>{c.name}{c.partial ? ' (một phần)' : ''} <span className="muted">— {c.source || '—'}</span></li>)}</ul>
          <div className="small"><b>Còn thiếu ({plan.capabilities.missing.length})</b></div>
          <ul className="compact-list small">{plan.capabilities.missing.map((c) => <li key={c.capability || c.name}>{c.name} <span className="muted">({lbl(LEVEL, c.level)} · {lbl(REQ_STATE, c.state)})</span></li>)}</ul>
        </section>
        <section className="se-exec-block" data-se="exec-io">
          <h4>Đầu vào dự kiến</h4>
          <ul className="compact-list small">{plan.inputs.map((i) => <li key={i.label}><b>{i.label}:</b> {i.value}</li>)}</ul>
          <h4>Đầu ra dự kiến</h4>
          <ul className="compact-list small">{plan.outputs.map((o) => <li key={o}>{o}</li>)}</ul>
        </section>
      </div>

      <section className="se-exec-block" data-se="exec-run">
        <div className="row between">
          <h4>Chạy thử</h4>
          <div className="row">
            {running && <button onClick={() => api.skillRun.cancel(run.id)} data-act="run-cancel">Hủy</button>}
            <button className="primary" onClick={start} disabled={busy || running || !plan.runnable} data-act="run-start" title={plan.runnable ? '' : 'Chưa có bước nào có nguồn dữ liệu'}>{running ? 'Đang chạy…' : `Chạy thử (${plan.runnable} bước)`}</button>
          </div>
        </div>
        {!plan.runnable && <div className="muted small">Chưa có nguồn dữ liệu cho bước nào. Nhập file báo cáo (tab Dữ liệu nhập) hoặc kết nối công cụ để chạy thử.</div>}
        {run && <RunView run={run} />}
      </section>

      <section className="se-exec-block" data-se="exec-history">
        <h4>Lịch sử chạy</h4>
        {history.length === 0 ? <div className="muted small">Chưa có lần chạy nào.</div> : (
          <ul className="compact-list small">{history.map((h) => (
            <li key={h.id}>
              <button className="link" onClick={() => setRun(h)}>{new Date(h.started_at).toLocaleString('vi-VN')}</button> · {RUN_STATUS[h.status] || h.status}
              {h.summary ? ` · ${h.summary.analyzed} bước phân tích, ${h.summary.warnings} phát hiện cần xử lý` : ''} · v{h.version}{h.site && h.site.domain ? ` · ${h.site.domain}` : ''}
            </li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}

function StepTable({ title, steps, onImport }) {
  if (!steps.length) return null;
  return (
    <>
      <div className="small"><b>{title}</b></div>
      <table className="se-table small">
        <thead><tr><th>Chức năng</th><th>Trạng thái</th><th>Nguồn được chọn</th><th>Phương án dự phòng</th><th>Bộ phân tích</th></tr></thead>
        <tbody>
          {steps.map((s) => (
            <tr key={s.requirement_id} data-exec-step={s.capability}>
              <td>{s.name}</td>
              <td><B t={reqTone(s.state)}>{lbl(REQ_STATE, s.state)}</B></td>
              <td>
                {s.source ? (
                  <>
                    <b>{s.source.name}</b> <B t={s.source.mode === 'snapshot' ? 'info' : 'ok'}>{MODE[s.source.mode] || s.source.mode}</B>
                    {(s.source.datasets || []).map((d) => <div key={d.id} className="muted">{d.file_name} · thu thập {d.collected_at} · {d.rows} dòng · {freshnessText(d.freshness)}</div>)}
                    {s.source.gsc && <div className="muted">{s.source.gsc.property || 'property'} · {s.source.gsc.present_days} ngày dữ liệu</div>}
                  </>
                ) : <span className="muted">—</span>}
                {s.note && <div className="muted">{s.note}</div>}
              </td>
              <td>
                {s.fallbacks.length ? <ul className="compact-list">{s.fallbacks.slice(0, 4).map((f) => <li key={f.id}>{f.name} <span className="muted">({lbl(REQ_STATE, f.state)})</span>{onImport && /^import\./.test(f.id) && f.state === 'missing' ? <> <button className="link" onClick={() => onImport(f.id.replace(/^import\./, ''))}>Nhập</button></> : null}</li>)}</ul> : <span className="muted">—</span>}
                <div className="muted">Cuối cùng: chỉ dùng kiến thức của kỹ năng.</div>
              </td>
              <td>{s.analyzer ? s.analyzer.label : <span className="muted">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function RunView({ run }) {
  return (
    <div className="stack" data-se="run" data-run-status={run.status}>
      <div className="small">
        <B t={run.status === 'completed' ? 'ok' : run.status === 'running' ? 'info' : 'warn'}>{RUN_STATUS[run.status] || run.status}</B>
        {' '}Bắt đầu {new Date(run.started_at).toLocaleTimeString('vi-VN')}{run.finished_at ? ` · xong ${new Date(run.finished_at).toLocaleTimeString('vi-VN')}` : ''} · Lệnh gọi AI: {run.ai_calls} · Ghi dữ liệu: {run.writes}
      </div>
      <ol className="se-run-steps">
        {run.steps.map((s) => (
          <li key={s.id} data-run-step={s.id} data-status={s.status}>
            <div className="row"><B t={stTone(s.status)}>{STATUS[s.status] || s.status}</B> <b>{s.label}</b>{s.analyzer ? <span className="muted small"> · {s.analyzer}</span> : null}</div>
            {s.note && s.status === 'skipped' && <div className="muted small">{s.note}</div>}
            {s.error && <div className="banner danger small">{s.error}</div>}
            {s.output && <Output out={s.output} />}
            {s.evidence && <Evidence ev={s.evidence} knowledge={s.knowledge} />}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Output({ out }) {
  return (
    <div className="se-out">
      {out.metrics && out.metrics.length > 0 && <div className="se-kpis">{out.metrics.map((m) => <div key={m.label} className="se-kpi"><b>{String(m.value)}</b><span>{m.label}</span></div>)}</div>}
      {(out.findings || []).map((f, i) => <div key={i} className={`se-finding se-${f.tone}`}>{f.step ? <b>{f.step}: </b> : null}{f.text}</div>)}
      {(out.tables || []).map((t) => (
        <details key={t.title} className="small" open={false}>
          <summary>{t.title} ({t.rows.length})</summary>
          <table className="se-table small"><thead><tr>{t.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{t.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c == null ? '—' : String(c)}</td>)}</tr>)}</tbody></table>
        </details>
      ))}
    </div>
  );
}

function Evidence({ ev, knowledge = [] }) {
  return (
    <div className="se-evidence small" data-se="evidence">
      <b>Bằng chứng:</b> {ev.source} · {ev.mode_label} · {ev.rows_used} dòng đã dùng
      {(ev.datasets || []).map((d) => <div key={d.id}>↳ {d.vendor}: {d.file_name} · {d.dataset_label} · thu thập {d.collected_at} · nhập {new Date(d.imported_at).toLocaleDateString('vi-VN')} · {freshnessText(d.freshness)}</div>)}
      {ev.property && <div>↳ Property: {ev.property}{ev.window ? ` · cửa sổ ${ev.window.start} → ${ev.window.end}` : ''} · đọc lúc {new Date(ev.read_at).toLocaleTimeString('vi-VN')}</div>}
      {ev.resource && <div>↳ seo.data_read · tài nguyên {ev.resource} · chỉ đọc</div>}
      {knowledge.length > 0 && <div>↳ Căn cứ kiến thức: {knowledge.map((k) => k.title).join('; ')}</div>}
    </div>
  );
}
