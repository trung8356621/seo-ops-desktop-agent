import React, { useCallback, useEffect, useState } from 'react';
import { Readable } from '../../RichText';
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

      <AiRunPanel skillId={skillId} siteId={siteId} />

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

// ---------------------------------------------------------------------------------------------
// Real AI run (Native Agent Core): with the skill vs. control run without it
// ---------------------------------------------------------------------------------------------

const AI_STEP = { context: 'Chuẩn bị context', session: 'Mở phiên bảo mật', select: 'Lượt 1 · agent chọn chức năng', read: 'Host đọc dữ liệu (chỉ đọc)', analyze: 'Lượt 2 · agent phân tích', done: 'Xong' };
const OUTCOME = { completed: 'Hoàn tất', cancelled: 'Đã hủy', permission_denied: 'Bị từ chối quyền', quota_exhausted: 'Hết hạn mức', budget_exceeded: 'Vượt ngân sách', provider_disconnected: 'Provider mất kết nối', timeout: 'Hết thời gian', security_violation: 'Vi phạm bảo mật', error: 'Lỗi' };
const CITE = { verified: ['ok', 'Khớp dữ liệu'], mismatch: ['err', 'Sai giá trị'], unknown_ref: ['err', 'Không có mã này'], unknown_field: ['warn', 'Không có cột này'] };
const FIND = { verified: ['ok', 'Đã kiểm chứng'], partial: ['warn', 'Kiểm chứng một phần'], unverified: ['err', 'Không kiểm chứng được'], no_evidence: ['err', 'Không có bằng chứng'] };

export function AiRunPanel({ skillId, siteId }) {
  const [history, setHistory] = useState([]);
  const [run, setRun] = useState(null);
  const [cmp, setCmp] = useState(null);
  const [err, setErr] = useState(null);
  const reload = useCallback(async () => {
    const [h, c] = await Promise.all([unwrap(api.skillRun.aiHistory(skillId)), unwrap(api.skillRun.compareAi(skillId))]);
    setHistory(h); setCmp(c);
  }, [skillId]);
  useEffect(() => { reload().catch(() => {}); }, [reload]);
  useEffect(() => api.onEvent((ev) => {
    if (ev.type !== 'skillRun.ai' || !ev.run || ev.run.skill_id !== skillId) return;
    setRun(ev.run);
    if (ev.run.step === 'done') reload().catch(() => {});
  }), [skillId, reload]);
  const start = async (withSkill) => {
    setErr(null);
    try { setRun(await unwrap(api.skillRun.startAi(skillId, siteId || null, { withSkill }))); } catch (e) { setErr(e.message); }
  };
  const running = run && run.step !== 'done';
  return (
    <section className="se-exec-block" data-se="ai-run">
      <div className="row between">
        <h4>Chạy bằng AI (thật)</h4>
        <div className="row">
          {running && <button onClick={() => api.skillRun.cancelAi(run.id)} data-act="ai-cancel">Hủy</button>}
          <button className="primary" disabled={running || !siteId} onClick={() => start(true)} data-act="ai-start-skill">Chạy với kỹ năng</button>
          <button disabled={running || !siteId} onClick={() => start(false)} data-act="ai-start-control">Chạy đối chứng (không kỹ năng)</button>
        </div>
      </div>
      <div className="muted small">Gọi model thật qua Native Agent Core (hồ sơ bảo mật không công cụ, 2 lượt, có ngân sách). Agent chỉ thấy dữ liệu ứng dụng đọc hộ (chỉ đọc); mọi trích dẫn được ứng dụng kiểm chứng lại với dữ liệu gốc. Tốn hạn mức của provider.</div>
      {err && <div className="banner danger small">{err}</div>}
      {run && <AiRunView run={run} />}
      {cmp && cmp.with_skill && cmp.without_skill && <AiCompare cmp={cmp} />}
      {history.length > 0 && (
        <ul className="compact-list small" data-se="ai-history">{history.map((h) => (
          <li key={h.id}><button className="link" onClick={() => setRun(h)}>{new Date(h.started_at).toLocaleString('vi-VN')}</button> · {h.mode === 'with_skill' ? 'Có kỹ năng' : 'Đối chứng'} · {h.model || 'model mặc định'} · {(h.outcomes || []).map((o) => OUTCOME[o.status] || o.status).join(' → ') || h.status}{h.verification ? ` · ${h.verification.totals.verified}/${h.verification.totals.citations} trích dẫn khớp` : ''}</li>
        ))}</ul>
      )}
    </section>
  );
}

export function AiRunView({ run }) {
  const v = run.verification;
  return (
    <div className="se-ai" data-se="ai-view" data-ai-status={run.status} data-ai-mode={run.mode}>
      <dl className="se-kv small">
        <dt>Chế độ</dt><dd>{run.mode === 'with_skill' ? `Có kỹ năng ${run.skill_name} v${run.skill_version}` : 'Đối chứng: không có kiến thức kỹ năng'}</dd>
        {run.skill_origin && <><dt>Nguồn kỹ năng</dt><dd data-ai-origin={run.skill_origin.kind}><B t={run.skill_origin.kind === 'fixture' ? 'warn' : 'info'}>{run.skill_origin.label}</B> {run.skill_origin.detail}</dd></>}
        <dt>Provider / model</dt><dd>{run.provider} · {run.model || 'model mặc định'}{run.session ? ` · hồ sơ ${run.session.profile}${run.session.verified ? ' (đã kiểm chứng)' : ''}` : ''}</dd>
        <dt>Mã lượt chạy</dt><dd><code>{run.id}</code> (externalRunId)</dd>
        <dt>Tiến độ</dt><dd>{AI_STEP[run.step] || run.step}{run.outcomes && run.outcomes.length ? ` · kết quả provider: ${run.outcomes.map((o) => OUTCOME[o.status] || o.status).join(' → ')}` : ''}</dd>
        {run.budget && <><dt>Ngân sách</dt><dd>{run.budget.turns}/{run.budget.limits && run.budget.limits.maxTurns} lượt · {run.budget.toolCalls} lệnh công cụ{run.budget.tokens ? ` · ${(run.budget.tokens.total ?? run.budget.tokens).toLocaleString('vi-VN')} token${run.budget.tokens.input != null ? ` (vào ${run.budget.tokens.input.toLocaleString('vi-VN')}, ra ${run.budget.tokens.output.toLocaleString('vi-VN')})` : ''}` : ' · provider không báo token'} · {Math.round((run.budget.elapsedMs || 0) / 1000)} giây{run.budget.exceeded ? ` · vượt ${run.budget.exceeded.limit}` : ''}</dd></>}
      </dl>
      {run.error && <div className="banner danger small" data-se="ai-error">{run.error.message}{run.error.outcome ? ` (${OUTCOME[run.error.outcome.status] || run.error.outcome.status})` : ''}</div>}
      {run.context && (
        <details className="small" data-se="ai-context"><summary>Context gửi cho agent ({run.context.knowledge ? `${run.context.knowledge.sections.length} mục kiến thức, ~${run.context.knowledge.tokens} token` : 'không có kiến thức kỹ năng'} · {run.context.catalog.length} chức năng trong danh mục)</summary>
          {run.context.knowledge && <ul className="compact-list">{run.context.knowledge.sections.map((s) => <li key={s.section_id}>{s.title} <span className="muted">[{s.type} · {s.origin} · ~{s.tokens} token]</span></li>)}</ul>}
          {run.context.prompts.map((p, i) => <details key={i}><summary>Prompt lượt {i + 1} ({p.length} ký tự)</summary><pre className="se-pre">{p}</pre></details>)}
        </details>
      )}
      {run.selection && (
        <div className="small" data-se="ai-selection"><b>Agent chọn chức năng:</b> {run.selection.requested.join(', ') || '—'}
          <ul className="compact-list">{run.tool_calls.map((t) => <li key={t.capability} data-ai-call={t.capability} data-available={String(t.available)}><B t={t.available ? 'ok' : 'muted'}>{t.available ? t.packet : 'Thiếu'}</B> {t.capability}{t.available ? ` ← ${t.source} · ${t.mode === 'snapshot' ? 'ảnh chụp' : 'backend'} · gửi ${t.rows_sent}/${t.rows_total} dòng` : ' — không có nguồn'}{run.selection.why && run.selection.why[t.capability] ? <span className="muted"> · {run.selection.why[t.capability]}</span> : null}</li>)}</ul>
        </div>
      )}
      {v && (
        <div data-se="ai-findings">
          <div className="se-kpis">
            <div className="se-kpi"><b>{v.totals.findings}</b><span>phát hiện</span></div>
            <div className="se-kpi"><b>{v.totals.verified}/{v.totals.citations}</b><span>trích dẫn khớp dữ liệu</span></div>
            <div className="se-kpi"><b>{v.totals.untraced_numbers}</b><span>số liệu không truy được</span></div>
            <div className="se-kpi"><b>{v.missing_data.covered.length}/{v.missing_data.expected.length}</b><span>dữ liệu thiếu được báo</span></div>
          </div>
          {run.result && run.result.summary && <div className="small"><Readable text={run.result.summary} /></div>}
          {v.findings.map((f) => (
            <div key={f.index} className="se-finding" data-ai-finding={f.status}>
              <div><B t={FIND[f.status][0]}>{FIND[f.status][1]}</B> <b>{f.title}</b>{f.priority ? <span className="muted"> · ưu tiên {f.priority}</span> : null}</div>
              {f.action && <div className="small"><Readable text={`Hành động: ${f.action}`} /></div>}
              {f.rationale && <div className="muted small"><Readable text={f.rationale} /></div>}
              <ul className="compact-list small">{f.citations.map((c, i) => <li key={i}><B t={(CITE[c.status] || ['muted'])[0]}>{(CITE[c.status] || [c.status])[1]}</B> {c.ref} · {c.field} = {String(c.value)}{c.status === 'mismatch' ? ` (dữ liệu: ${c.actual})` : ''}</li>)}</ul>
              {f.untraced.length > 0 && <div className="se-limit small">Số liệu không có trong dữ liệu: {f.untraced.join(', ')}</div>}
            </div>
          ))}
          <div className="small"><b>Dữ liệu còn thiếu (agent báo):</b> {v.missing_data.reported.join(', ') || '—'}{v.missing_data.not_reported.length ? <span className="se-limit"> · chưa báo: {v.missing_data.not_reported.join(', ')}</span> : null}</div>
        </div>
      )}
    </div>
  );
}

function AiCompare({ cmp }) {
  const a = cmp.with_skill;
  const b = cmp.without_skill;
  const rows = [
    ['Kiến thức kỹ năng (token)', a.knowledge_tokens, b.knowledge_tokens],
    ['Chức năng agent chọn', a.requested.join(', '), b.requested.join(', ')],
    ['Phát hiện', a.findings, b.findings],
    ['Trích dẫn khớp / tổng', `${a.verified}/${a.citations}`, `${b.verified}/${b.citations}`],
    ['Phát hiện không có bằng chứng', a.findings_without_evidence, b.findings_without_evidence],
    ['Số liệu không truy được', a.untraced_numbers, b.untraced_numbers],
    ['Nguồn dữ liệu được trích', a.packets_cited, b.packets_cited],
    ['Dữ liệu thiếu được báo', a.missing_reported, b.missing_reported],
    ['Token (provider báo)', a.tokens != null ? a.tokens.toLocaleString('vi-VN') : '—', b.tokens != null ? b.tokens.toLocaleString('vi-VN') : '—'],
    ['Thời gian (giây)', a.duration_ms != null ? Math.round(a.duration_ms / 1000) : '—', b.duration_ms != null ? Math.round(b.duration_ms / 1000) : '—'],
  ];
  return (
    <div data-se="ai-compare">
      <div className="small"><b>So sánh có / không kỹ năng</b> · cùng model: {cmp.same_model ? 'có' : 'không'} · cùng danh mục dữ liệu: {cmp.same_catalog ? 'có' : 'không'}</div>
      <table className="se-table small"><thead><tr><th></th><th>Có kỹ năng</th><th>Không kỹ năng</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r[0]}><td>{r[0]}</td><td>{String(r[1])}</td><td>{String(r[2])}</td></tr>)}</tbody></table>
    </div>
  );
}
