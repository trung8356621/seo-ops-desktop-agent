import React, { useRef, useState } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { LoadState, day, fmt } from './ui';
import { CAPABILITY_LABEL, claimStats, findingsOf, openState, sessionState } from './model.mjs';
import { Back, Head, Notice, useKeepScroll } from './industryUi';
import { EditingNotice, Elapsed, Failure, RESEARCH_READS, agentBlock, anchorOf, useEvidenceReview, useRun } from './researchUi';
import { SECTIONS, runReason } from './researchModel.mjs';

/** Nghiên cứu mới (phạm vi → chạy → tiến độ → kết quả chờ duyệt) and Lịch sử. The run itself lives in the main process. */

export function NewResearch({ ctx, ref, sess, open }) {
  const { cluster } = ctx;
  const ov = useResource(`mr:ov:${cluster.key}:${ctx.provider || ''}`, () => unwrap(api.marketResearch.overview(null, { providerId: ctx.provider || null, clusterKey: cluster.key })));
  const session = sess.data;
  const st = sessionState(session);
  const run = useRun(ref);
  const o = ov.data;
  const openSession = (o && o.cluster && o.cluster.open_session) || null;
  // A run that already sent its report: just now (the result is being read), or before the Owner asked for changes (old steps).
  const watched = useRef(false);
  if (run && run.running) watched.current = true;
  const sent = !!run && run.state === 'submitted';
  const phase = !o ? null : !openSession ? 'form' : openSession.status === 'review' ? 'done' : 'run';
  return (
    <div className="ik-sheet" data-rs-screen="new" data-rs-phase={phase || ''}>
      <Back onClick={() => open('main', { ref: undefined })} />
      <Head title={phase === 'run' ? (run && run.running ? 'Đang nghiên cứu' : 'Phiên nghiên cứu chưa xong') : phase === 'done' && !st.editing ? 'Kết quả nghiên cứu' : 'Nghiên cứu mới'} testId="new"
        text={phase === 'form' || !phase ? 'Agent nghiên cứu cho cả nhóm website, viết phát hiện kèm nguồn và gửi báo cáo để bạn duyệt. Báo cáo đang dùng không đổi cho đến khi bạn duyệt bản mới.' : null}
        meta={[cluster.name, `${fmt(cluster.sites.length)} website`]} />
      <LoadState state={o ? null : ov.status === 'error' ? ov : { status: 'loading' }} what="phạm vi nghiên cứu" onRetry={ov.reload} testId="new" />
      {phase === 'form' && <Form ctx={ctx} o={o} />}
      {phase === 'run' && sent && watched.current && <LoadState state={{ status: 'loading' }} what="kết quả nghiên cứu" testId="result" />}
      {phase === 'run' && !(sent && watched.current) && <Progress ctx={ctx} o={o} ref_={openSession.session_ref} run={openSession.session_ref === ref && !sent ? run : null} note={session && session.session && session.session.review_note} />}
      {phase === 'done' && <Result session={session} st={st} open={open} />}
    </div>
  );
}

const researchOptions = (ctx, o, extra = {}) => { const d = o.discovery || {}; return { web: true, skill: true, skillId: (d.skills && d.skills.selected && d.skills.selected.id) || null, market: 'VN', providerId: ctx.provider || null, industryName: ctx.cluster.name, ...extra }; };
const providerName = (ctx) => (ctx.provider ? ((ctx.providers.find((p) => p.id === ctx.provider) || {}).label || ctx.provider) : null);
/** Why the Agent cannot run now: provider choice first, then what the app says about this provider for research. */
function runBlock(ctx, o) {
  const issue = agentBlock(ctx);
  const dp = o.discovery && o.discovery.provider;
  return issue ? issue.text : dp && dp.id === ctx.provider && dp.supported === false ? dp.message : null;
}

function Form({ ctx, o }) {
  const { cluster } = ctx;
  const act = useAction();
  const store = useStore();
  const [notes, setNotes] = useState('');
  const disc = o.discovery || {};
  const datasets = disc.datasets || [];
  const [out, setOut] = useState(() => new Set(datasets.filter((d) => !d.selected).map((d) => d.id)));
  const chosen = datasets.filter((d) => d.eligible !== false && !out.has(d.id));
  const snap = o.cluster && o.cluster.current_snapshot;
  const why = runBlock(ctx, o);
  const max = disc.budget && disc.budget.maxDurationMs ? Math.round(disc.budget.maxDurationMs / 60000) : null;
  const start = () => act.run('start', async () => {
    await unwrap(api.marketResearch.start(o.anchor_site_id ?? anchorOf(cluster), researchOptions(ctx, o, { notes, datasetIds: chosen.map((d) => d.id), refresh: !!snap })));
    store.invalidate(...RESEARCH_READS);
  });
  return (
    <div className="ik-form" data-p2-action="new">
      <section className="rs-scope">
        <h3>Agent sẽ tìm hiểu gì</h3>
        <ul>{SECTIONS.map((s) => <li key={s.id}>{s.label}</li>)}</ul>
        <h3>Dựa trên</h3>
        <ul className="rs-lines">
          <li><b>{fmt(cluster.sites.length)} website</b><span>{cluster.sites.map((s) => s.domain).join(', ')}</span></li>
          <li><b>Kiến thức ngành và Search Console</b><span>Đọc sẵn từ SEO-OPS, chỉ đọc</span></li>
          <li><b>Trang web công khai</b><span>Thị trường Việt Nam, không dùng tìm kiếm trả phí</span></li>
          <li><b>{snap ? `Báo cáo đang dùng ngày ${day(snap.research_date || snap.approved_at)}` : 'Lần nghiên cứu đầu tiên'}</b><span>{snap ? 'Báo cáo mới được so sánh với bản này khi duyệt' : 'Chưa có báo cáo trước để so sánh'}</span></li>
        </ul>
      </section>
      <div>
        <label htmlFor="rs-notes">Trọng tâm hoặc câu hỏi <span>không bắt buộc</span></label>
        <textarea id="rs-notes" className="p2-textarea" rows={5} maxLength={2000} value={notes} disabled={!!act.busy} onChange={(e) => setNotes(e.target.value)} placeholder="Ví dụ: xem kỹ nhu cầu túi giữ nhiệt cho nhà hàng" data-p2-note="research" />
        <fieldset className="rs-data" disabled={!!act.busy}>
          <legend>Dữ liệu SEO đã nhập{datasets.length ? ` (chọn ${chosen.length}/${datasets.length})` : ''}</legend>
          {!datasets.length && <p className="ik-quiet">Chưa có. Có thể nhập ở Nguồn dữ liệu trước khi chạy.</p>}
          {datasets.map((d) => <label key={d.id} className="ik-check"><input type="checkbox" disabled={d.eligible === false} checked={d.eligible !== false && !out.has(d.id)} onChange={(e) => { const n = new Set(out); if (e.target.checked) n.delete(d.id); else n.add(d.id); setOut(n); }} data-rs-dataset={d.id} /><span>{d.vendor_name}, {d.dataset_label}<em>{d.domain}{d.collected_at ? `, ${day(d.collected_at)}` : ''}{d.eligible === false && d.reason ? `. ${d.reason}` : ''}</em></span></label>)}
        </fieldset>
      </div>
      <div className="ik-form-foot">
        <button type="button" className="p2-btn" onClick={start} disabled={!!why || !!act.busy} data-p2-primary="research-start">{act.busy ? 'Đang bắt đầu…' : 'Bắt đầu nghiên cứu'}</button>
        <span className={why || act.error ? 'p2-inline-err' : 'ik-quiet'} role={why || act.error ? 'alert' : undefined} data-rs-form-note={why ? 'blocked' : act.error ? 'error' : 'info'}>{act.error || why || `${providerName(ctx)} thực hiện${max ? `, tối đa ${max} phút` : ''}. Chi phí theo tài khoản AI đang chọn.`}</span>
      </div>
    </div>
  );
}

const MARK = { done: '✓', skipped: '–', failed: '!', cancelled: '–' };

function Progress({ ctx, o, ref_, run, note }) {
  const act = useAction();
  const store = useStore();
  const [ask, setAsk] = useState(false);
  const why = runBlock(ctx, o);
  const refresh = () => store.invalidate(...RESEARCH_READS);
  const datasetIds = ((o.discovery && o.discovery.datasets) || []).filter((d) => d.selected).map((d) => d.id);
  const resume = () => act.run('resume', async () => { await unwrap(api.marketResearch.resume(ref_, o.anchor_site_id ?? anchorOf(ctx.cluster), researchOptions(ctx, o, { datasetIds }))); store.invalidate(`mr:run:${ref_}`); });
  const stop = () => act.run('stop', async () => { await unwrap(api.marketResearch.stop(ref_)); }, 'Đã gửi yêu cầu dừng.');
  const cancel = () => act.run('cancel', async () => { await unwrap(api.marketResearch.cancel(ref_, null)); refresh(); });
  const live = !!(run && run.running);
  return (
    <div data-rs-run={live ? 'running' : (run && run.state) || 'waiting'}>
      {live ? <Notice testId="run" title={run.now ? run.now.label : 'Đang chuẩn bị'} text={<>Đã chạy <Elapsed since={run.startedAt} />. Bạn có thể xem phần khác; giữ ứng dụng mở cho đến khi xong.</>}><button type="button" className="p2-btn ghost" onClick={stop} disabled={!!act.busy} data-p2-secondary="research-stop">{act.busy === 'stop' ? 'Đang dừng…' : 'Dừng'}</button></Notice>
        : <Notice tone={run && run.error ? 'err' : 'warn'} testId="run-idle" title={run && run.error ? 'Lượt nghiên cứu chưa hoàn tất' : run && run.state === 'cancelled' ? 'Đã dừng nghiên cứu' : 'Phiên đang chờ Agent'} text={why || (run && runReason(run.error)) || 'Phiên vẫn được giữ. Chạy tiếp để Agent hoàn thành báo cáo.'} detail={run && run.error && !run.steps.some((s) => s.detail) ? run.error : null}><button type="button" className="p2-btn" onClick={resume} disabled={!!why || !!act.busy} data-p2-primary="research-resume">{act.busy === 'resume' ? 'Đang bắt đầu…' : 'Chạy tiếp'}</button></Notice>}
      <Failure act={act} testId="run-act" />
      {note && <p className="ik-quiet">Yêu cầu chỉnh sửa của bạn: {note}</p>}
      {run && <ol className="rs-steps">{run.steps.map((s) => <li key={s.id} className={s.state} data-rs-step={s.id} data-rs-step-state={s.state}><i>{MARK[s.state] || ''}</i><span>{s.label}{s.note && <em data-rs-step-note={s.id}>{s.note}</em>}</span></li>)}</ol>}
      {run && run.steps.some((s) => s.detail) && <details className="p2-advanced"><summary>Chi tiết kỹ thuật</summary><ul className="rs-tech">{run.steps.filter((s) => s.detail).map((s) => <li key={s.id}>{s.label}: {s.detail}</li>)}</ul></details>}
      {!live && <div className="rs-cancel">{ask ? <><span>Hủy phiên này? Không thể chạy tiếp phiên đã hủy.</span><button type="button" className="p2-link" onClick={cancel} disabled={!!act.busy} data-rs-act="cancel-yes">Hủy phiên</button><button type="button" className="p2-link" onClick={() => setAsk(false)}>Giữ lại</button></> : <button type="button" className="p2-link" onClick={() => setAsk(true)} data-rs-act="cancel">Hủy phiên này</button>}</div>}
    </div>
  );
}

/** An open revision holds the place of the next research: finish or close it first. */
function Editing({ session, st, open }) {
  const ev = useEvidenceReview(st.ref, session);
  return <><EditingNotice session={session} st={st} ev={ev} open={open} /><p className="ik-quiet">Mỗi nhóm website chỉ có một bản nháp. Muốn chạy nghiên cứu mới, hãy hoàn tất hoặc đóng bản sửa này trước.</p></>;
}

function Result({ session, st, open }) {
  const findings = findingsOf(session);
  const s = claimStats(findings);
  if (!session || !st.reviewable) return <LoadState state={{ status: 'loading' }} what="kết quả" testId="result" />;
  if (st.editing) return <Editing session={session} st={st} open={open} />;
  const missing = (session.result && session.result.capabilities_missing) || [];
  return (
    <>
      <Notice tone="warn" testId="done" title={`Agent đã gửi báo cáo ${fmt(s.total)} phát hiện`} text={`${fmt(s.by.verified_fact)} dữ kiện, ${fmt(s.by.inference)} nhận định, ${fmt(s.by.assumption)} giả định, ${fmt(s.by.missing_evidence)} mục thiếu bằng chứng. Cần bạn duyệt trước khi website sử dụng.`}><button type="button" className="p2-btn" onClick={() => open('approve')} data-p2-primary="research-approve">Xem và duyệt</button></Notice>
      <p className="ik-quiet">Muốn chạy nghiên cứu khác, hãy duyệt hoặc từ chối báo cáo này trước.{missing.length ? ` Lần này chưa có nguồn: ${missing.map((k) => CAPABILITY_LABEL[k] || k).join(', ')}.` : ''}</p>
    </>
  );
}

// ───────────── Lịch sử ─────────────

const TONE = { approved: 'ok', review: 'warn', rejected: 'bad' };
const TRIGGER = { start: 'Nghiên cứu mới', refresh: 'Làm mới báo cáo', revision: 'Chỉnh sửa báo cáo đã duyệt' };

export function ResearchHistory({ ctx, open, legacy }) {
  const { cluster } = ctx;
  const anchor = anchorOf(cluster);
  const host = useKeepScroll(`${cluster.key}:rs-history`);
  const h = useResource(anchor != null ? `mr:history:${cluster.key}` : null, () => unwrap(api.marketResearch.history(anchor)));
  const rows = (h.data && h.data.sessions) || [];
  const now = cluster.research && cluster.research.open_session;
  const editing = (r) => !!now && now.session_ref === r.session_ref && openState(now) === 'editing';
  const snap = h.data && h.data.current_snapshot;
  return (
    <>
      <div className="ik-sheet" ref={host} data-rs-screen="history">
        <Back onClick={() => ctx.go('market-research')} />
        <Head title="Lịch sử nghiên cứu" testId="history" meta={[cluster.name]} text={snap ? `Báo cáo đang dùng: nghiên cứu ngày ${day(snap.research_date)}, duyệt ngày ${day(snap.approved_at)}. Chọn một lần để xem lại.` : 'Chọn một lần để xem lại báo cáo.'} />
        <LoadState state={h.data ? null : h.status === 'error' ? h : { status: 'loading' }} what="lịch sử nghiên cứu" onRetry={h.reload} testId="history" />
        {h.data && !rows.length && <div className="ik-empty"><b>Chưa có lần nghiên cứu nào</b></div>}
        {rows.length > 0 && (
          <div className="rs-history" data-p2-table="history">
            <div className="ik-row ik-row-head rs-hist"><span>Bắt đầu</span><span>Loại</span><span>Kết quả</span><span>Quyết định</span></div>
            {rows.map((r) => <button key={r.session_ref} type="button" className="ik-row rs-hist" onClick={() => open('main', { ref: r.session_ref })} data-p2-tr={r.session_ref}><span className="ik-name">{day(r.created_at) || '—'}</span><span>{TRIGGER[r.trigger] || 'Nghiên cứu'}</span><span className={`ik-state ${editing(r) ? 'none' : TONE[r.status] || 'none'}`}>{editing(r) ? 'Đang chỉnh sửa' : sessionState({ session: { status: r.status } }).label}</span><span className="ik-quiet">{r.decided_at ? day(r.decided_at) : '—'}</span></button>)}
          </div>
        )}
      </div>
      {legacy}
    </>
  );
}
