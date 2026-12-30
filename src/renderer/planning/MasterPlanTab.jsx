import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WorkPlanPanel } from './WorkPlanPanel';
import { HandoffPanel } from './HandoffPanel';
import { WebsitePlans } from './WebsitePlans';
import { usePlans } from './PlanFlow';
import { childRefs, itemsOf, undecidedInMonth } from './plan-flow.mjs';
import { PlanDashboard } from './MasterDashboard';
import { StandaloneCompare } from './StandaloneCompare';
import { Bar, ExportButton, StatusLine, StepPill, dayLabel, fmtTime, monthLabel, num, siteLabel, useAction } from './shared';

const ADVANCE_MS = 3500;

/**
 * Kế hoạch tổng quan. One Owner-wide session, four states:
 * A none → create card · B analyzing → stepper · C review → result + approve · D deploying → progress.
 * The backend owns every state; this tab only polls short requests and runs the Agent step in Desktop.
 */
export function MasterPlanTab({ transport, sites, provider, providers, setProvider, dataLanguage, onOpenProjects, onChanged, sessionRef: openRef = null, onOpenSession, onGoPrepare, language, gsc = null }) {
  const [board, setBoard] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const { busy, error, notice, run, setError, setNotice } = useAction();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const b = await transport.sessionBoard(openRef || undefined);
      setBoard(b);
      return b;
    } catch (e) {
      setLoadError((e && e.message) || 'Không đọc được kế hoạch tổng quan.');
      return null;
    }
  }, [transport, openRef]);

  useEffect(() => { load(); }, [load]);

  const phase = board ? board.phase : null;
  const sessionRef = board && board.session ? board.session.session_ref : null;

  if (!board && loadError) {
    return <div className="card stack" data-state="error"><div className="banner danger">{loadError}</div><button onClick={load}>Thử lại</button></div>;
  }
  if (!board) return <div className="card" data-state="loading">Đang tải kế hoạch tổng quan…</div>;

  // The backend decides readiness; this tab only renders it. A blocked Prepare means no session, no Agent.
  const prepare = board.prepare || null;
  const prepareBlocked = !!(prepare && prepare.ready === false);
  const eligibility = (board.session && board.session.eligibility) || null;
  const ineligible = !!(eligibility && eligibility.eligible === false);
  const locked = prepareBlocked || ineligible;
  const common = { transport, board, setBoard, sites, busy, run, setError, setNotice, reload: load, onChanged, locked, prepareBlocked, ineligible, language, gsc };
  return (
    <div className="stack" data-panel="master" data-phase={phase}>
      <StatusLine error={error} notice={notice} busy={busy} />
      {openRef && board.session && (
        <div className="row between" data-panel="opened-session">
          <span className="muted small">Đang xem phiên {board.session.title}{ineligible ? ' · phiên thử nghiệm' : ''}.</span>
          {onOpenSession && <button className="link" onClick={() => onOpenSession(null)}>Về kế hoạch hiện tại</button>}
        </div>
      )}
      {ineligible && <SessionIneligible eligibility={eligibility} />}
      {prepareBlocked && <PrepareGateCard prepare={prepare} onGoPrepare={onGoPrepare} onReload={load} busy={busy} compact={phase !== 'none'} />}
      {phase === 'none' && !prepareBlocked && <CreateCard {...common} provider={provider} providers={providers} setProvider={setProvider} />}
      {phase === 'none' && <TrialSessions list={board.trial_sessions} onOpenSession={onOpenSession} transport={transport} />}
      {phase === 'analyzing' && <AnalyzingView key={sessionRef} {...common} provider={provider} providers={providers} setProvider={setProvider} dataLanguage={dataLanguage} />}
      {phase === 'review' && <ReviewView key={sessionRef + ':' + board.session.revision} {...common} provider={provider} />}
      {(phase === 'deploying' || phase === 'completed') && <DeployingView {...common} onOpenProjects={onOpenProjects} provider={provider} />}
      {phase !== 'analyzing' && <StandaloneCompare data={board.standalone} sites={sites} />}
    </div>
  );
}

const GATE_STATE = (step) => (step.ready === true ? ['PASS', 'pill-ok'] : step.required ? ['BLOCKED', 'pill-danger'] : ['CHƯA TRIỂN KHAI', '']);

/** "Chưa sẵn sàng lập kế hoạch": what is missing, which websites, and where to fix it. Data from the backend gate. */
export function PrepareGateCard({ prepare, onGoPrepare, onReload, busy, compact, note }) {
  const steps = prepare.steps || [];
  const cta = prepare.cta || {};
  const sitesBlocked = (prepare.sites || []).filter((s) => !s.ready);
  const reasonText = (prepare.blocking || []).reduce((acc, b) => { (acc[b.site_id] = acc[b.site_id] || []).push(b.message); return acc; }, {});
  return (
    <section className="card stack" data-state="prepare-required" data-ready={String(!!prepare.ready)}>
      <div className="row between">
        <h3>{prepare.title || 'Chưa sẵn sàng lập kế hoạch'}</h3>
        <span className="pill pill-danger" data-field="prepare-count">{prepare.ready_site_count}/{prepare.site_count} website hoàn tất Prepare</span>
      </div>
      <div>{prepare.message}</div>
      <div className="muted small">{note || (compact
        ? 'Phiên không chạy tiếp, không chạy Agent, không duyệt hay giao bài cho đến khi Prepare hoàn tất. Dữ liệu đã có được giữ nguyên.'
        : 'Kế hoạch tổng quan chỉ được tạo khi toàn bộ website đủ điều kiện Prepare. Hệ thống không tạo phiên, không chạy Agent.')}</div>
      <table className="dt" data-panel="prepare-steps">
        <thead><tr><th>Bước</th><th>Trạng thái</th><th>Website đạt</th><th>Website còn thiếu</th></tr></thead>
        <tbody>
          {steps.map((st) => {
            const [label, cls] = GATE_STATE(st);
            return (
              <tr key={st.key} data-step={st.key}>
                <td>{st.label}{st.note ? <div className="muted small">{st.note}</div> : null}</td>
                <td><span className={'pill ' + cls}>{label}</span></td>
                <td className="num">{st.total != null ? st.ready_count + '/' + st.total : '—'}</td>
                <td className="small">{(st.blocked_domains || []).join(', ') || '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {sitesBlocked.length > 0 && (
        <details data-panel="prepare-sites">
          <summary>Website bị ảnh hưởng ({sitesBlocked.length}): {(prepare.affected_domains || []).join(', ')}</summary>
          <ul className="small">{sitesBlocked.map((s) => <li key={s.site_id}><b>{s.domain || 'Website ' + s.site_id}</b>: {(reasonText[s.site_id] || []).join(' · ') || (s.missing || []).join(', ')}</li>)}</ul>
        </details>
      )}
      <div className="row">
        {onGoPrepare
          ? <button className="primary" data-act="go-prepare" onClick={() => onGoPrepare(cta.step || 'prepare', cta.site_id || null)}>{cta.label || 'Hoàn tất Prepare'}{prepare.next_step ? ' · ' + prepare.next_step.label : ''}</button>
          : <span className="muted small">Mở mục Prepare để hoàn tất: {prepare.next_step ? prepare.next_step.label : 'các bước còn thiếu'}.</span>}
        <button className="link" disabled={!!busy} data-act="prepare-recheck" onClick={onReload}>Kiểm tra lại</button>
      </div>
    </section>
  );
}

function SessionIneligible({ eligibility }) {
  return (
    <div className="banner danger stack" data-state="session-ineligible">
      <b>{eligibility.label || 'Chưa đủ điều kiện triển khai'}</b>
      <span>{eligibility.note || 'Phiên được tạo khi Prepare chưa hoàn tất. Chỉ xem và xuất báo cáo.'}</span>
    </div>
  );
}

/** Trial sessions stay readable/exportable but never count as the active plan. */
function TrialSessions({ list, onOpenSession, transport }) {
  if (!list || list.length === 0) return null;
  return (
    <section className="card stack" data-panel="trial-sessions">
      <b>Phiên thử nghiệm đã lưu</b>
      <span className="muted small">Các phiên tạo khi Prepare chưa hoàn tất. Không chặn việc tạo phiên mới; chỉ xem và xuất báo cáo.</span>
      {list.map((t) => (
        <div key={t.session_ref} className="row between">
          <span>{t.title} · {dayLabel(t.created_at)} · <span className="pill pill-danger small">{t.label}</span></span>
          <span className="row">
            {onOpenSession && <button className="link" onClick={() => onOpenSession(t.session_ref)}>Mở lại</button>}
            <ExportButton transport={transport} sessionRef={t.session_ref} />
          </span>
        </div>
      ))}
    </section>
  );
}

function ProviderPick({ provider, providers, setProvider }) {
  const usable = (providers || []).filter((p) => p.usable !== false);
  if (provider) return <span className="muted small">Agent Provider: <b>{(usable.find((p) => p.id === provider) || {}).label || provider}</b></span>;
  return (
    <div className="banner warn row" data-state="no-provider">
      <span>Chưa chọn Agent Provider. Kế hoạch tổng quan cần Agent để phân tích; hệ thống không tự chuyển sang provider trả phí.</span>
      {usable.length > 0 && setProvider ? (
        <span className="row">
          {usable.slice(0, 6).map((p) => <button key={p.id} data-act="pick-provider" onClick={() => setProvider(p.id)}>{p.label || p.id}</button>)}
        </span>
      ) : <span className="muted small">Mở Settings để bật một Agent Provider.</span>}
    </div>
  );
}

/** State A — one balanced card. Start date is today in the Owner timezone; nothing else to type. */
function CreateCard({ transport, board, setBoard, busy, run, provider, providers, setProvider, onChanged }) {
  const [duration, setDuration] = useState((board.defaults && board.defaults.duration_months) || 1);
  const [newPercent, setNewPercent] = useState((board.defaults && board.defaults.new_percent) ?? 80);
  const cap = board.capacity || {};
  const capacityKnown = cap.usage_available !== false && cap.remaining != null;
  // Month 1 uses what is still free, with what older plans hold: approving the new plan replaces them (the server plans the
  // same way). Later months are a projection from full capacity.
  const expected = capacityKnown ? Math.max(0, Number(cap.remaining || 0)) + (duration - 1) * Number(cap.total || 0) : null;
  const expectedNew = expected == null ? null : Math.round((expected * newPercent) / 100);
  const blockedReason = !provider ? 'Chọn Agent Provider trước.'
    : !capacityKnown ? (cap.usage_error || 'Chưa xác định được năng lực nhân sự.')
      : board.site_count === 0 ? 'Owner chưa có website.'
        : '';

  return (
    <section className="card stack pl-create" data-state="create">
      <div className="row between">
        <h3>Tạo kế hoạch tổng quan</h3>
        <span className="muted small">Agent phân tích toàn bộ website, Owner chỉ duyệt.</span>
      </div>
      <div className="pl-facts">
        <div><span className="muted small">Phạm vi</span><b>Toàn bộ website của Owner</b></div>
        <div><span className="muted small">Ngày bắt đầu</span><b data-field="start-date">{dayLabel(board.today)}</b><span className="muted small">Hôm nay ({board.timezone})</span></div>
        <div><span className="muted small">Website</span><b>{board.site_count}</b></div>
        <div><span className="muted small">Nhân sự khả dụng</span><b>{cap.writers ?? '—'}</b></div>
        <div><span className="muted small">Năng lực tháng {monthLabel(cap.month)}</span><b>{num(cap.total)}</b><span className="muted small">Đã dùng {num(cap.used)} · còn {num(cap.remaining)}</span></div>
        <div><span className="muted small">Khả dụng cho kế hoạch</span><b>{capacityKnown ? num(Math.max(0, cap.remaining)) : '—'}</b>{cap.reserved_for_sessions > 0 && <span className="muted small">{cap.reserved_for_sessions} bài kế hoạch cũ đang giữ, được nhả khi duyệt kế hoạch mới</span>}</div>
      </div>
      <div className="stack">
        <span className="muted small">Thời hạn kế hoạch (độc lập với 12 tháng dữ liệu GSC dùng để phân tích)</span>
        <div className="si-toggle" role="group" aria-label="Thời hạn" data-field="duration">
          {(board.durations || [1, 3, 6, 12]).map((d) => <button key={d} className={duration === d ? 'on' : ''} data-duration={d} onClick={() => setDuration(d)}>{d} tháng</button>)}
        </div>
      </div>
      <div className="stack">
        <div className="row between">
          <span>Viết mới <b>{newPercent}%</b></span>
          <span>Viết lại <b>{100 - newPercent}%</b></span>
        </div>
        <input type="range" min="0" max="100" step="5" value={newPercent} onChange={(e) => setNewPercent(Number(e.target.value))} data-field="new-rewrite-ratio" aria-label="Tỷ lệ viết mới và viết lại" />
        <div className="muted small" data-field="expected">
          {expected == null ? 'Chưa ước tính được số bài vì chưa xác định năng lực.'
            : 'Dự kiến khoảng ' + num(expected) + ' bài: ' + num(expectedNew) + ' viết mới · ' + num(expected - expectedNew) + ' viết lại' + (duration > 1 ? ' (các tháng sau là dự kiến).' : '.')}
        </div>
      </div>
      <ProviderPick provider={provider} providers={providers} setProvider={setProvider} />
      <div className="row">
        <button className="primary" data-act="session-start" disabled={!!busy || !!blockedReason} title={blockedReason || 'Tạo phiên và để Agent phân tích'} onClick={() => run('start', async () => {
          const b = await transport.sessionStart({ duration_months: duration, new_percent: newPercent });
          setBoard(b);
          onChanged && onChanged();
          return b;
        }, (b) => (b && b.reused ? 'Đang có kế hoạch tổng quan, mở lại phiên hiện có.' : 'Đã tạo phiên. Hệ thống đang chuẩn bị dữ liệu.'))}>Tạo kế hoạch bằng Agent</button>
        {blockedReason && <span className="muted small" data-reason="session-start">{blockedReason}</span>}
      </div>
    </section>
  );
}

/** State B — the backend runs short steps; Desktop polls and runs the Agent step once. */
function AnalyzingView({ transport, board, setBoard, busy, run, setError, provider, providers, setProvider, dataLanguage, onChanged, locked }) {
  const ref = board.session.session_ref;
  const wf = board.workflow || {};
  const [agent, setAgent] = useState({ running: false, error: '' });
  const [pollError, setPollError] = useState('');
  const agentTried = useRef(false);

  // Poll the backend while it still has its own steps to run. Each call is short; the backend locks per session.
  useEffect(() => {
    if (locked || wf.needs_agent || wf.failed || wf.blocked || wf.complete) return undefined;
    let stop = false;
    const timer = setTimeout(async () => {
      try {
        const next = await transport.sessionAdvance(ref);
        if (!stop) { setBoard(next); setPollError(''); }
      } catch (e) {
        if (!stop) setPollError((e && e.message) || 'Không đọc được tiến độ.');
      }
    }, ADVANCE_MS);
    return () => { stop = true; clearTimeout(timer); };
  }, [transport, ref, board, locked, wf.needs_agent, wf.failed, wf.blocked, wf.complete, setBoard]);

  const runAgent = useCallback(async () => {
    if (!provider) return;
    setAgent({ running: true, error: '' });
    try {
      const out = await transport.sessionAnalyze({ provider, sessionRef: ref, dataLanguage });
      setAgent({ running: false, error: '' });
      if (out && out.board) setBoard(out.board);
      onChanged && onChanged();
    } catch (e) {
      setAgent({ running: false, error: (e && e.message) || 'Agent chưa trả kết quả hợp lệ.' });
      try { setBoard(await transport.sessionBoard(ref)); } catch (ignored) { /* keep current board */ }
    }
  }, [transport, provider, ref, dataLanguage, setBoard, onChanged]);

  // The Agent step starts by itself once, when the backend reaches it and a provider is chosen.
  useEffect(() => {
    if (!locked && wf.needs_agent && provider && !agent.running && !agentTried.current) {
      agentTried.current = true;
      runAgent();
    }
  }, [locked, wf.needs_agent, provider, agent.running, runAgent]);

  const steps = wf.steps || [];
  const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'attention').length;
  const current = steps.find((s) => !['done', 'attention'].includes(s.status));

  return (
    <section className="card stack" data-state="analyzing">
      <div className="row between">
        <div>
          <h3>{board.session.title}</h3>
          <div className="muted small">Bắt đầu {dayLabel(board.session.start_date)} · {board.session.duration_months} tháng · Viết mới {board.session.new_percent}% · Viết lại {board.session.rewrite_percent}%</div>
        </div>
        <span className="row"><span className="pill pill-partial">Đang phân tích {doneCount}/{steps.length}</span><ExportButton transport={transport} sessionRef={ref} /></span>
      </div>
      <Bar value={doneCount} total={steps.length} />
      <div className="muted small">{wf.agent_requirement} Có thể rời tab; quay lại sẽ tiếp tục từ bước đang dở.</div>
      <ol className="pl-steps" data-panel="stepper">
        {steps.map((s, i) => (
          <li key={s.key} className={'pl-step pl-step-' + s.status} data-step={s.key}>
            <div className="row between">
              <span><b>{i + 1}.</b> {s.label}{s.agent ? ' · Agent' : ''}</span>
              <StepPill status={s.key === 'analysis' && agent.running ? 'running' : s.status} />
            </div>
            {s.message && <div className="muted small">{s.message}</div>}
            {s.updated_at && <div className="muted small">Cập nhật {fmtTime(s.updated_at)}</div>}
          </li>
        ))}
      </ol>
      {current && <div className="muted small" data-field="current-step">Đang ở bước: {current.label}{wf.updated_at ? ' · máy chủ cập nhật ' + fmtTime(wf.updated_at) : ''}</div>}
      {pollError && <div className="banner warn">Tạm thời không đọc được tiến độ ({pollError}). Phiên trên máy chủ không bị hủy; Desktop tự thử lại.</div>}
      {locked && <div className="banner warn small" data-state="analysis-paused">Phân tích tạm dừng: không chạy Agent khi Prepare chưa hoàn tất hoặc phiên chưa đủ điều kiện.</div>}
      {!locked && wf.needs_agent && !provider && <ProviderPick provider={provider} providers={providers} setProvider={setProvider} />}
      {!locked && wf.needs_agent && provider && agent.running && <div className="banner" data-state="agent-running">Agent đang phân tích {board.site_count} website. Giữ Desktop mở cho đến khi bước này xong.</div>}
      {!locked && wf.needs_agent && provider && !agent.running && agent.error && (
        <div className="banner danger stack" data-state="agent-error">
          <span>Agent chưa trả kết quả hợp lệ: {agent.error}</span>
          <span className="muted small">Các bước đã xong được giữ nguyên. Chạy lại chỉ thực hiện bước Agent.</span>
          <span><button data-act="agent-retry" disabled={!!busy} onClick={() => runAgent()}>Chạy lại bước Agent</button></span>
        </div>
      )}
      {!locked && wf.failed && (
        <div className="banner danger row" data-state="step-failed">
          <span>Một bước bị lỗi. Kết quả các bước trước được giữ; thử lại chỉ chạy từ bước lỗi.</span>
          <button data-act="step-retry" disabled={!!busy} onClick={() => run('retry', async () => { const b = await transport.sessionRetry(ref); setBoard(b); return b; }, 'Đang thử lại từ bước lỗi.')}>Thử lại từ bước lỗi</button>
        </div>
      )}
      {!wf.needs_agent && !agent.running && (
        <div className="row"><button className="link" disabled={!!busy} onClick={async () => { try { setBoard(await transport.sessionBoard(ref)); } catch (e) { setError((e && e.message) || 'Không đọc được tiến độ.'); } }}>Kiểm tra lại tiến độ</button></div>
      )}
    </section>
  );
}

/** State C — Agent result, allocation, child plans. The Owner approves; nothing is assigned before that. */
function ReviewView({ transport, board, setBoard, sites, busy, run, onChanged, locked, prepareBlocked, ineligible, provider, language, gsc }) {
  const ref = board.session.session_ref;
  const rows = board.allocation_rows || [];
  const [editing, setEditing] = useState(false);
  const [weights, setWeights] = useState(() => Object.fromEntries(rows.map((r) => [r.site_id, r.weight ?? 0])));
  const [confirmRe, setConfirmRe] = useState(false);
  const sum = useMemo(() => Object.values(weights).reduce((a, b) => a + Number(b || 0), 0), [weights]);
  const [workPlan, setWorkPlan] = useState(null);
  const [ideasRev, setIdeasRev] = useState(0);
  const detail = usePlans(transport, childRefs(board));
  // Adjusting or analysing again builds new child plans: Ideas already written belong to the plans being replaced.
  const written = itemsOf(detail.plans).filter((it) => ['review', 'approved'].includes(it.stage)).length;
  const dropIdeas = written > 0 ? ' ' + written + ' Content Ideas đã tạo thuộc phiên bản này sẽ không chuyển sang phiên bản mới.' : '';

  return (
    <div className="stack" data-state="review">
      <PlanDashboard board={board} sites={sites} gsc={gsc} plans={detail.plans} workPlan={workPlan} ineligible={ineligible}
        exportButton={<ExportButton transport={transport} sessionRef={ref} />}
        weights={editing ? weights : null} setWeight={(id, v) => setWeights({ ...weights, [id]: v })}
        adjustButton={!editing && !locked && <button data-act="adjust" disabled={!!busy} onClick={() => setEditing(true)}>Điều chỉnh</button>}
        editBar={editing && (
          <div className="row">
            <span className={Math.abs(sum - 100) > 0.05 ? 'danger-text' : 'muted small'} data-field="weight-sum">Tổng tỷ trọng: {Math.round(sum * 100) / 100}%{Math.abs(sum - 100) > 0.05 ? ' — cần đúng 100%' : ''}</span>
            <button className="primary" disabled={!!busy || Math.abs(sum - 100) > 0.05} data-act="adjust-save" onClick={() => run('adjust', async () => {
              const b = await transport.sessionAdjust(ref, { weights, reason: 'Owner điều chỉnh tỷ trọng' });
              setBoard(b);
              setEditing(false);
              return b;
            }, 'Đã lưu phiên bản mới và tạo lại kế hoạch con theo phân bổ mới.')}>Lưu điều chỉnh</button>
            <button className="link" onClick={() => setEditing(false)}>Hủy</button>
            {dropIdeas && <span className="danger-text small" data-field="drop-ideas">{dropIdeas.trim()}</span>}
          </div>
        )} />

      <WebsitePlans transport={transport} plans={detail.plans} error={detail.error} reload={detail.reload} sites={sites} workPlan={workPlan} provider={provider} language={language}
        readOnly={ineligible ? 'Phiên này chỉ để xem: được tạo khi Prepare chưa hoàn tất.' : ''} locked={prepareBlocked ? 'Prepare hiện chưa hoàn tất nên chưa tạo hay duyệt Ideas được.' : ''}
        onIdeasChanged={() => setIdeasRev((n) => n + 1)}
        assignNote="Bài được giao theo tháng cho cả cụm website: duyệt Kế hoạch tổng thể trước, sau đó bấm Giao bài tháng. Chỉ giao được khi mọi bài trong tháng đã có Idea được duyệt." />

      {!ineligible && <WorkPlanPanel transport={transport} sessionRef={ref} sites={sites} locked={locked} provider={provider} onLoaded={setWorkPlan} refreshKey={ideasRev} />}

      <section className="card stack" data-section="approve">
        {locked ? (
          <div className="banner warn stack" data-state="approve-locked">
            <b>Không thể duyệt, điều chỉnh hay triển khai phiên này.</b>
            <span>{ineligible
              ? 'Phiên được tạo khi Prepare chưa hoàn tất nên kết quả Agent không dùng để triển khai. Dữ liệu được giữ nguyên để xem và xuất báo cáo. Tạo phiên mới sau khi hoàn tất Prepare.'
              : 'Prepare hiện chưa hoàn tất. Hoàn tất Prepare rồi kiểm tra lại; hệ thống kiểm tra lại điều kiện trước mỗi thao tác.'}</span>
          </div>
        ) : (
        <div className="row">
          <button className="primary" data-act="session-approve-plan" disabled={!!busy || editing} onClick={() => run('approve', async () => {
            const b = await transport.sessionApprovePlan(ref);
            setBoard(b);
            onChanged && onChanged();
            return b;
          }, 'Đã duyệt kế hoạch tổng thể. Chưa giao việc cho nhân viên: xử lý ngoại lệ rồi bấm "Giao bài tháng" khi sẵn sàng.')}>Duyệt kế hoạch tổng thể (chưa giao việc)</button>
          {!confirmRe
            ? <button disabled={!!busy || editing} data-act="reanalyze" onClick={() => setConfirmRe(true)}>Yêu cầu Agent phân tích lại</button>
            : (
              <span className="row banner warn">
                <span>Agent sẽ phân tích lại và tạo phiên bản mới. Phiên bản hiện tại vẫn còn trong lịch sử.{dropIdeas}</span>
                <button data-act="reanalyze-confirm" disabled={!!busy} onClick={() => run('reanalyze', async () => { const b = await transport.sessionReanalyze(ref); setBoard(b); setConfirmRe(false); return b; }, 'Đã yêu cầu phân tích lại.')}>Xác nhận</button>
                <button className="link" onClick={() => setConfirmRe(false)}>Hủy</button>
              </span>
            )}
        </div>
        )}
        <div className="muted small">Duyệt chỉ chốt kế hoạch tổng thể. Giao bài cho nhân viên là bước riêng theo từng tháng, đi theo bảng phân công nháp. Không tự viết, không tự đăng, không tự archive.</div>
      </section>
    </div>
  );
}

/** State D — production progress, kept apart from publishing and SEO effect. */
function DeployingView({ transport, board, setBoard, sites, busy, run, onOpenProjects, locked, ineligible, provider, language }) {
  const p = board.progress || {};
  const ref = board.session.session_ref;
  // The month of the plan on screen: a plan can be made and handed over ahead of the current month.
  const currentMonth = (board.capacity && board.capacity.month) || (board.today ? board.today.slice(0, 7) : null);
  const deployed = currentMonth && board.deployments && board.deployments[currentMonth];
  const [workPlan, setWorkPlan] = useState(undefined);
  const [confirmAssign, setConfirmAssign] = useState(false);
  const [ideasRev, setIdeasRev] = useState(0);
  const detail = usePlans(transport, childRefs(board));
  const exceptionsDone = !!(workPlan && workPlan.owner_review && workPlan.owner_review.ready_to_assign);
  // Step 3 hands over approved Ideas only: an article of the month without one keeps the button closed.
  const undecided = workPlan && detail.plans ? undecidedInMonth(workPlan, detail.plans) : [];
  const ready = exceptionsDone && !!detail.plans && undecided.length === 0;
  const waitWhy = !workPlan || !detail.plans ? 'Đang đọc kế hoạch' : !exceptionsDone ? 'Còn ngoại lệ chưa quyết định ở bảng phân công nháp.' : undecided.length ? 'Còn ' + undecided.length + ' bài trong tháng chưa có Idea được duyệt. Mở từng website bên dưới để tạo và duyệt.' : '';
  const planned = (workPlan && workPlan.totals && workPlan.totals.planned) || 0;
  const writersUsed = (workPlan && workPlan.totals && workPlan.totals.writers_used) || 0;
  return (
    <div className="stack" data-state="deploying">
      <section className="card stack">
        <div className="row between">
          <h3>{board.session.title}</h3>
          <span className="row"><span className={'pill ' + (board.phase === 'completed' ? 'pill-ok' : 'pill-partial')}>{board.phase === 'completed' ? 'Đã kết thúc kỳ' : 'Đang triển khai'}</span><ExportButton transport={transport} sessionRef={ref} /></span>
        </div>
        <div className="pl-facts">
          <div><span className="muted small">Mục tiêu</span><b>{num(p.target)}</b></div>
          <div><span className="muted small">Đã giao</span><b>{num(p.assigned)}</b></div>
          <div><span className="muted small">Hoàn thành</span><b>{num(p.completed)}</b></div>
          <div><span className="muted small">Còn lại</span><b>{num(p.remaining)}</b></div>
          <div><span className="muted small">Tiến độ</span><b>{p.percent == null ? '—' : p.percent + '%'}</b><span className="muted small">Bài thuộc Content Project đã archive hoàn thành / mục tiêu</span></div>
        </div>
        <Bar value={p.completed} total={p.target} />
        {board.phase === 'deploying' && (!deployed || deployed.unfilled > 0) && !locked && (
          <div className="row">
            {!confirmAssign ? (
              <button className="primary" disabled={!!busy || !ready || planned === 0} data-act="deploy-month" title={waitWhy} onClick={() => setConfirmAssign(true)}>{deployed ? 'Giao phần còn lại tháng ' : 'Giao bài tháng '}{monthLabel(currentMonth)}</button>
            ) : (
              <span className="row banner warn" data-state="assign-confirm">
                <span>Giao {planned} bài cho {writersUsed} nhân viên theo bảng phân công nháp. Thao tác này tạo Content Project thật cho nhân viên.</span>
                <button className="primary" data-act="deploy-month-confirm" disabled={!!busy} onClick={() => run('deploy', async () => { if (deployed) { const r = await transport.scheduleDeploy(ref, currentMonth); setBoard(await transport.sessionBoard(ref)); setConfirmAssign(false); return r; } const b = await transport.sessionDeploy(ref, (workPlan && workPlan.approval && workPlan.approval.hash) || ''); setBoard(b); setConfirmAssign(false); return b; }, 'Đã giao bài tháng này theo bảng phân công nháp.')}>Xác nhận giao bài</button>
                <button className="link" onClick={() => setConfirmAssign(false)}>Hủy</button>
              </span>
            )}
            {workPlan !== undefined && !ready && <span className="muted small" data-field="deploy-wait">{waitWhy}</span>}
          </div>
        )}
        {deployed && <div className="muted small">Tháng {monthLabel(currentMonth)}: đã giao {deployed.assigned} bài{deployed.unfilled > 0 ? ' · còn ' + deployed.unfilled + ' bài chưa đủ mục hoặc năng lực' : ''}.</div>}
      </section>

      {board.phase === 'deploying' && !locked && <WorkPlanPanel transport={transport} sessionRef={ref} sites={sites} locked={locked} onLoaded={setWorkPlan} provider={provider} refreshKey={ideasRev} />}

      {board.phase === 'deploying' && !locked && <HandoffPanel transport={transport} sessionRef={ref} workPlan={workPlan} parts={(board.handoffs || {})[(workPlan && workPlan.month) || currentMonth]} sites={sites} busy={busy} run={run}
        onHanded={async () => { setIdeasRev((n) => n + 1); detail.reload(); setBoard(await transport.sessionBoard(ref)); }} />}

      <WebsitePlans transport={transport} plans={detail.plans} error={detail.error} reload={detail.reload} sites={sites} workPlan={workPlan || null} provider={provider} language={language}
        readOnly={board.phase === 'completed' ? 'Kế hoạch đã kết thúc kỳ, chỉ xem.' : ineligible ? 'Phiên này chỉ để xem.' : ''} locked={locked && !ineligible ? 'Prepare hiện chưa hoàn tất nên chưa tạo hay duyệt Ideas được.' : ''}
        onIdeasChanged={() => setIdeasRev((n) => n + 1)}
        assignNote="Bài đã duyệt Idea giao được từng phần theo nhân viên ở mục Giao từng phần. Nút Giao bài tháng ở đầu trang giao tất cả khi mọi bài trong tháng đã có Idea được duyệt." />

      <section className="card stack" data-section="by-plan">
        <h3>Tiến độ kế hoạch con</h3>
        {(p.by_plan || []).map((c) => (
          <div key={c.plan_ref} className="stack">
            <div className="row between"><span>{c.group === 'rewrite' ? 'Viết lại' : 'Viết mới'} · {c.title}</span><span className="muted small">{c.completed}/{c.target} hoàn thành · {c.assigned} đã giao</span></div>
            <Bar value={c.completed} total={c.target} />
          </div>
        ))}
        {(p.by_plan || []).length === 0 && <div className="muted">Chưa có kế hoạch con.</div>}
      </section>

      <section className="card stack" data-section="projects">
        <h3>Content Project liên quan</h3>
        {(p.projects || []).length === 0 ? <div className="muted">Chưa có Content Project nào.</div> : (
          <table className="dt">
            <thead><tr><th>Project</th><th>Nhân sự</th><th>Tháng</th><th>Số bài</th><th>Trạng thái</th></tr></thead>
            <tbody>{p.projects.map((pr) => <tr key={pr.id}><td>{pr.name}</td><td>{pr.writer || '—'}</td><td>{monthLabel(pr.month)}</td><td className="num">{pr.tasks}</td><td>{pr.archived ? 'Đã archive' : pr.status}</td></tr>)}</tbody>
          </table>
        )}
        {(p.projects || []).length > 0 && onOpenProjects && <div><button onClick={() => onOpenProjects(p.projects.map((x) => x.id), currentMonth)}>Mở phần viết bài</button></div>}
      </section>

      <section className="card stack" data-section="by-site">
        <h3>Theo website</h3>
        <table className="dt">
          <thead><tr><th>Website</th><th>Mục tiêu</th><th>Đã giao</th><th>Hoàn thành</th><th>Clicks lúc lập kế hoạch</th></tr></thead>
          <tbody>{(p.by_site || []).map((s) => <tr key={s.site_id}><td>{siteLabel(sites, s.site_id)}</td><td className="num">{s.target}</td><td className="num">{s.assigned}</td><td className="num">{s.completed}</td><td className="num">{s.baseline && s.baseline.available ? num(s.baseline.clicks) : '—'}</td></tr>)}</tbody>
        </table>
        <div className="si-grid">
          <div className="muted small"><b>Xuất bản:</b> {p.publishing && p.publishing.available ? num(p.publishing.published) + ' bài đã xuất bản' : 'Chưa có dữ liệu xuất bản.'}</div>
          <div className="muted small"><b>Hiệu quả SEO:</b> {(p.seo_effect && p.seo_effect.note) || 'So sánh ở tab Lịch sử.'}</div>
        </div>
      </section>
    </div>
  );
}
