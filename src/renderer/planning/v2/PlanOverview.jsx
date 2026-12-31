import React, { useEffect, useMemo, useState } from 'react';
import { Readable } from '../../RichText';
import { Back, Head, Notice } from '../../views/prepare/v2/industryUi';
import { actionList, allocationRows, horizon, insights, adjustments, siteDetail, siteTrends, pct, cleanText } from '../master-dashboard.mjs';
import { clusterRows, contentMix, linkResult, linkRows, workIndex } from '../plan-flow.mjs';
import { dayLabel, errText, monthLabel, num } from '../shared';
import { KIND, PHASE, STAGES, agentNote, defaultMonth, itemsOf, periodText, plansCovering, shiftMonth, siteRows, stageCounts, startMonths, targetNotes } from './planModel.mjs';
import { analysisRuns } from './runs.mjs';
import { Btn, DataTable, Empty, Link, Meter, StageBars, Strip } from './parts';

/** Tổng quan: where the plan stands and the one step it waits for. Details: a website, the shares, the Agent's view, a new plan. */
export function PlanModule({ ctx }) {
  const { nav, board } = ctx;
  if (nav.screen === 'create' && !ctx.blocked) return <CreateScreen ctx={ctx} />;
  if (board.session && board.phase !== 'analyzing') {
    if (nav.screen === 'site') return <SiteScreen ctx={ctx} siteId={Number(nav.params.siteId)} />;
    if (nav.screen === 'allocation') return <AllocationScreen ctx={ctx} />;
    if (nav.screen === 'agent') return <AgentScreen ctx={ctx} />;
  }
  return <Main ctx={ctx} />;
}

const State = ({ phase }) => <b className={'ik-state ' + (PHASE[phase] || PHASE.legacy)[1]} data-field="phase">{(PHASE[phase] || PHASE.legacy)[0]}</b>;

function Gate({ ctx }) {
  const p = ctx.board.prepare || {};
  const cta = p.cta || {};
  const missing = (p.steps || []).filter((s) => s.required && !s.ready);
  return (
    <Notice tone="warn" testId="prepare" title={p.title || 'Chưa sẵn sàng lập kế hoạch'} text={num(p.ready_site_count) + '/' + num(p.site_count) + ' website đã hoàn tất Prepare.' + (missing.length ? ' Còn thiếu: ' + missing.map((s) => s.label + ' (' + (s.blocked_domains || []).join(', ') + ')').join('; ') + '.' : '')}>
      <Link act="prepare-recheck" onClick={ctx.reload}>Kiểm tra lại</Link>
      {ctx.onGoPrepare && <Btn act="go-prepare" onClick={() => ctx.onGoPrepare(cta.step || 'prepare', cta.site_id || null)}>{cta.label || 'Mở Prepare'}</Btn>}
    </Notice>
  );
}

function Main({ ctx }) {
  const { board, session, plans, workPlan, todo, go, blocked, readOnly, sites } = ctx;
  if (!session) return <NoPlan ctx={ctx} />;
  if (board.phase === 'analyzing') return <Analyzing ctx={ctx} />;
  const c = plans ? stageCounts(itemsOf(plans)) : null;
  const rows = plans ? siteRows(plans, sites) : [];
  const notes = targetNotes(board, plans);
  const next = todo[0];
  const p = board.progress || {};
  const allDone = c && c.total > 0 && c.handed === c.total;
  const list = (stage) => () => go('items', 'main', { stage });
  return (
    <section className="ik-sheet" data-pn-sheet="overview">
      <Head testId="plan" title={'Kế hoạch tháng ' + periodText(session)}
        meta={[<State phase={board.phase} />, num((board.summary || {}).scope_sites || board.site_count) + ' website', 'Viết mới ' + num(session.new_percent) + '%, viết lại ' + num(session.rewrite_percent) + '%', session.approved_at ? 'Duyệt ngày ' + dayLabel(session.approved_at) : null]}
        actions={<>
          <Link act="open-agent" onClick={() => go('plan', 'agent')}>Nhận định của Agent</Link>
          <Link act="open-allocation" onClick={() => go('plan', 'allocation')}>Phân bổ website</Link>
          <Btn ghost act="open-create" disabled={blocked || board.phase === 'review'} title={blocked ? 'Prepare chưa hoàn tất' : board.phase === 'review' ? 'Duyệt hoặc hủy kế hoạch này trước' : ''} onClick={() => go('plan', 'create')}>Kế hoạch mới</Btn>
        </>} />
      {blocked && <Gate ctx={ctx} />}
      {readOnly && <Notice testId="read-only" title={readOnly}>{ctx.openRef && <Link act="current-plan" onClick={() => ctx.open('')}>Về kế hoạch hiện tại</Link>}</Notice>}
      {!blocked && next && <Notice tone="warn" testId={'next-' + next.key} title={next.title} text={next.text}><Btn act={'next-' + next.key} onClick={() => go(...next.go)}>{next.label}</Btn></Notice>}
      {!blocked && !readOnly && !next && allDone && (
        <Notice tone="ok" testId="all-handed" title={'Đã giao hết ' + num(c.handed) + ' bài'} text={num(p.completed) + ' bài đã hoàn thành.'}>
          {ctx.onOpenProjects && (p.projects || []).length > 0 && <Btn act="open-writing" onClick={() => ctx.onOpenProjects(p.projects.map((x) => x.id), ctx.month)}>Mở phần viết bài</Btn>}
        </Notice>
      )}
      {ctx.workError && !readOnly && <Notice tone="err" testId="work-error" title="Chưa đọc được bảng phân công" text={ctx.workError}><Link onClick={ctx.reload}>Thử lại</Link></Notice>}
      {!c ? <p className="p2-empty">Chưa đọc được danh sách bài.</p> : (
        <>
          <Strip testId="stages" items={[{ id: 'total', value: c.total, label: 'Bài trong kế hoạch', onClick: list('') }, ...STAGES.map((s) => ({ ...s, value: c[s.id], onClick: c[s.id] ? list(s.id) : null }))]} />
          {notes.length > 0 && <div className="ik-extra" data-field="target-notes">{notes.map((t) => <span key={t}>{t}</span>)}</div>}
          <div className="ik-cols rs-cols">
            <div>
              <h3>Tiến độ theo website</h3>
              {c.total ? <StageBars rows={rows} onOpen={(siteId) => go('plan', 'site', { siteId })} /> : <p className="ik-quiet">Kế hoạch chưa có bài nào.</p>}
            </div>
            <div className="ik-side">
              {!blocked && todo.length > 1 && (
                <div className="ik-used" data-pn-todo={todo.length - 1}>
                  <h3>Việc tiếp theo</h3>
                  {todo.slice(1).map((t) => <button key={t.key} type="button" onClick={() => go(...t.go)} data-act={'todo-' + t.key}><b>{t.title}</b><em className="p2-chev">›</em><span>{t.text}</span></button>)}
                </div>
              )}
              <Capacity ctx={ctx} />
              {board.progress && (
                <div className="pn-fact"><h3>Sau khi giao</h3><p>{num(p.completed)}/{num(p.assigned)} bài đã hoàn thành{p.publishing && p.publishing.available ? ', ' + num(p.publishing.published) + ' bài đã đăng website' : ''}.</p>
                  {(p.dropped || []).length > 0 && <p className="ik-quiet">{num(p.dropped.length)} bài bị hủy hoặc xóa trong dự án, vẫn tính là đã giao.</p>}</div>
              )}
              {workPlan && <Standalone ctx={ctx} />}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function Capacity({ ctx }) {
  const cap = ctx.board.capacity || {};
  if (cap.usage_available === false) return <div className="pn-fact"><h3>Nhân sự</h3><p className="pn-bad">{cap.usage_error || 'Chưa xác định được năng lực đã dùng.'}</p></div>;
  return (
    <div className="pn-fact" data-field="capacity">
      <div className="rs-title"><h3>Nhân sự tháng {monthLabel(cap.month)}</h3><Link act="open-staff" onClick={() => ctx.go('staff')}>Xem</Link></div>
      <Meter value={cap.used} total={cap.total} />
      <p>{num(cap.writers)} nhân viên nhận tối đa {num(cap.total)} bài, đã giao {num(cap.used)}, còn {num(cap.remaining)}.</p>
    </div>
  );
}

/** Single plans run beside the month plan and use the same staff; only a clash is worth a line here. */
function Standalone({ ctx }) {
  const s = ctx.board.standalone;
  if (!s || !s.total || (!s.duplicate_count && !((s.capacity || {}).over > 0))) return null;
  return (
    <details className="pn-fact" data-field="standalone">
      <summary>{s.duplicate_count > 0 ? num(s.duplicate_count) + ' bài ở Kế hoạch lẻ trùng với kế hoạch này' : 'Kế hoạch lẻ vượt năng lực ' + num(s.capacity.over) + ' bài'}</summary>
      <ul>{(s.duplicates || []).map((d, i) => <li key={i}>{ctx.siteName(d.site_id)}: “{d.standalone}” trùng với “{d.overview}”</li>)}</ul>
    </details>
  );
}

function NoPlan({ ctx }) {
  if (ctx.blocked) return <section className="ik-sheet"><Head testId="plan" title="Chưa có kế hoạch" text="Kế hoạch tháng chỉ lập được khi mọi website đã hoàn tất Prepare." /><Gate ctx={ctx} /><Trials ctx={ctx} /></section>;
  return <CreateScreen ctx={ctx} first />;
}

function Trials({ ctx }) {
  const list = ctx.board.trial_sessions || [];
  if (!list.length) return null;
  return <details className="ik-area"><summary>Kế hoạch thử đã lưu ({list.length})</summary><ul className="ik-links">{list.map((t) => <li key={t.session_ref}><button type="button" onClick={() => ctx.open(t.session_ref)}>{t.title}<em>{dayLabel(t.created_at)}</em></button></li>)}</ul></details>;
}

/** A plan for a month: the first one, one ahead, or one that replaces the approved plan of that month. */
function CreateScreen({ ctx, first = false }) {
  const { board, transport, act, provider } = ctx;
  const months = startMonths(board);
  const [month, setMonth] = useState(() => defaultMonth(board));
  const [duration, setDuration] = useState((board.defaults || {}).duration_months || 1);
  const [cap, setCap] = useState({});
  useEffect(() => {
    let on = true;
    setCap({});
    transport.schedule(month).then((data) => on && setCap({ data }), (e) => on && setCap({ error: errText(e) }));
    return () => { on = false; };
  }, [transport, month]);
  const percent = (board.defaults || {}).new_percent;
  const end = shiftMonth(month, duration - 1);
  const replaced = plansCovering(board, month, end);
  const d = cap.data;
  const known = d && d.usage_available !== false && d.remaining != null;
  const expected = known ? Math.max(0, d.remaining) + (duration - 1) * Number(d.capacity || 0) : null;
  const why = !provider ? 'Chọn Agent Provider ở thanh trên cùng trước.' : cap.error || (!d ? 'Đang đọc năng lực của tháng…' : !known ? d.usage_error || 'Chưa xác định được năng lực nhân sự.' : '');
  const create = async () => {
    const b = await act.run('start', () => transport.sessionStart({ start_month: month, duration_months: duration, new_percent: percent }));
    if (!b) return;
    ctx.go('plan');
    ctx.open(b.session ? b.session.session_ref : '');
    act.setNotice(b.reused ? 'Đang có kế hoạch chưa duyệt, đã mở lại kế hoạch đó.' : 'Đã tạo kế hoạch. Hệ thống đang chuẩn bị dữ liệu cho Agent.');
  };
  return (
    <section className={'ik-sheet' + (first ? '' : ' ik-detail')} data-pn-sheet="create">
      {!first && <Back onClick={ctx.back} />}
      <Head testId="create" title={first ? 'Lập kế hoạch tháng' : 'Kế hoạch mới'} text="Agent đọc kết quả Prepare và số liệu Google của mọi website, rồi đề xuất số bài và chủ đề. Bạn duyệt trước khi giao cho nhân viên." />
      <div className="ik-form">
        <div>
          <label htmlFor="pn-month">Bắt đầu từ tháng</label>
          <select id="pn-month" className="p2-select" value={month} onChange={(e) => setMonth(e.target.value)} data-field="start-month">{months.map((m, i) => <option key={m} value={m}>{monthLabel(m)}{i === 0 ? ' (tháng này)' : ''}</option>)}</select>
        </div>
        <fieldset>
          <legend>Thời hạn</legend>
          <div className="pn-pick" role="group">{(board.durations || [1, 3, 6, 12]).map((x) => <button key={x} type="button" className={duration === x ? 'on' : ''} aria-pressed={duration === x} data-duration={x} onClick={() => setDuration(x)}>{x} tháng</button>)}</div>
        </fieldset>
        <div>
          <label>Số bài dự kiến</label>
          <p className="pn-big" data-field="expected">{expected == null ? '—' : num(expected) + ' bài'}</p>
          <p className="ik-quiet">{known ? 'Tháng ' + monthLabel(month) + ' đã giao ' + num(d.assigned) + '/' + num(d.capacity) + ' suất.' + (duration > 1 ? ' Các tháng sau tính theo năng lực tối đa.' : '') : why}</p>
        </div>
        <div>
          <label>Viết mới và viết lại</label>
          <p className="pn-big">{num(percent)}% và {num(100 - Number(percent || 0))}%</p>
          <Link act="open-rules" onClick={() => ctx.go('staff', 'rules')}>Đổi quy tắc chung</Link>
        </div>
        <div className="ik-form-foot">
          <Btn act="session-start" disabled={!!act.busy || !!why} title={why} onClick={create}>{act.busy === 'start' ? 'Đang tạo…' : 'Tạo kế hoạch'}</Btn>
          <span className="ik-quiet">{why || (replaced.length ? replaced.map((s) => s.title).join(', ') + ' vẫn chạy cho đến khi bạn duyệt kế hoạch mới, sau đó được thay thế. Bài đã giao giữ nguyên, bài chưa giao không tự chuyển sang.' : 'Chưa có gì được giao ở bước này.')}</span>
        </div>
      </div>
      {first && <Trials ctx={ctx} />}
    </section>
  );
}

function CancelPlan({ ctx }) {
  const [ask, setAsk] = useState(false);
  const { act, transport, session } = ctx;
  if (!ask) return <Link act="session-cancel" disabled={!!act.busy} onClick={() => setAsk(true)}>Hủy kế hoạch</Link>;
  const cancel = async () => { const r = await act.run('cancel', async () => { await transport.sessionCancel(session.session_ref); return true; }); if (r) { ctx.go('plan'); ctx.open(''); act.setNotice('Đã hủy kế hoạch.'); } };
  return <span className="pn-ask" data-state="cancel-confirm">Hủy kế hoạch này? <Link act="session-cancel-confirm" disabled={!!act.busy} onClick={cancel}>Hủy kế hoạch</Link><Link onClick={() => setAsk(false)}>Giữ lại</Link></span>;
}

const STEP_STATE = { done: 'done', attention: 'done', running: 'current', waiting: 'current', failed: 'failed', blocked: 'failed' };

function Analyzing({ ctx }) {
  const { board, session, analysis, provider, act, transport, blocked } = ctx;
  const wf = board.workflow || {};
  const steps = wf.steps || [];
  const done = steps.filter((s) => STEP_STATE[s.status] === 'done').length;
  const running = !!(analysis.run && analysis.run.running);
  const error = analysis.run && !running ? analysis.run.error || 'SEO-OPS chưa ghi nhận kết quả phân tích.' : '';
  const retry = async () => { const b = await act.run('retry', () => transport.sessionRetry(session.session_ref)); if (b) await ctx.apply(b); };
  return (
    <section className="ik-sheet" data-pn-sheet="analyzing">
      <Head testId="plan" title={'Kế hoạch tháng ' + periodText(session)} meta={[<State phase="analyzing" />, done + '/' + steps.length + ' bước']} text="Bạn có thể xem phần khác trong lúc chờ. Kế hoạch tự hiện ra khi phân tích xong." actions={<CancelPlan ctx={ctx} />} />
      {blocked && <Gate ctx={ctx} />}
      {!blocked && running && <Notice testId="agent-running" title={'Agent đang phân tích ' + num(board.site_count) + ' website'} text="Giữ ứng dụng mở cho đến khi xong." />}
      {!blocked && wf.needs_agent && !provider && <Notice tone="warn" testId="no-provider" title="Chưa chọn Agent Provider" text="Chọn ở thanh trên cùng, Agent sẽ chạy ngay." />}
      {!blocked && wf.needs_agent && error && <Notice tone="err" testId="agent-error" title="Agent chưa trả kết quả dùng được" text={error + ' Các bước trước được giữ nguyên.'}><Btn act="agent-retry" disabled={!provider} onClick={analysis.start}>Chạy lại Agent</Btn></Notice>}
      {!blocked && wf.failed && <Notice tone="err" testId="step-failed" title="Một bước bị lỗi" text="Kết quả các bước trước được giữ nguyên."><Btn act="step-retry" disabled={!!act.busy} onClick={retry}>Chạy lại từ bước lỗi</Btn></Notice>}
      {analysis.pollError && <Notice tone="warn" testId="poll-error" title="Chưa đọc được tiến độ" text={analysis.pollError + ' Ứng dụng tự thử lại.'} />}
      <ol className="pn-steps">{steps.map((s, i) => {
        const st = s.key === 'analysis' && running ? 'current' : STEP_STATE[s.status] || 'todo';
        return <li key={s.key} className={st} data-step={s.key} data-step-state={st}><i>{st === 'done' ? '✓' : st === 'failed' ? '!' : i + 1}</i><div><b>{s.label}</b>{s.message && <span>{s.message}</span>}</div></li>;
      })}</ol>
    </section>
  );
}

const missingKind = (p, kind) => (p ? itemsOf([p]).filter((i) => i.kind === kind).length : 0);

/** The shares of the plan. While it waits for approval they can be changed here, and the plan is approved here. */
function AllocationScreen({ ctx }) {
  const { board, plans, workPlan, session, act, transport, readOnly, locked, gsc, siteName } = ctx;
  useEffect(() => { gsc.need(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => allocationRows(board, plans, workPlan).sort((a, b) => b.total - a.total), [board, plans, workPlan]);
  const trends = useMemo(() => siteTrends(gsc.data, rows.map((r) => r.site_id)), [gsc.data, rows]);
  const [draft, setDraft] = useState(null);
  const [again, setAgain] = useState(false);
  const review = board.phase === 'review';
  const off = !!act.busy || !!readOnly || !!locked;
  const sum = (k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  const total = draft ? Object.values(draft.weights).reduce((a, v) => a + Number(v || 0), 0) : 0;
  const bad = draft && Math.abs(total - 100) > 0.05;
  const written = itemsOf(plans).filter((i) => ['review', 'approved'].includes(i.stage)).length;
  const drop = written ? num(written) + ' Idea đã viết sẽ không chuyển sang phiên bản mới.' : '';
  const products = (id, kind) => itemsOf(plans, id).filter((i) => i.kind === kind && i.content_type === 'product' && !['excluded', 'quarantined'].includes(i.stage)).length;
  const warns = review ? actionList({ board, rows, trends, plans, workPlan, domainOf: siteName }).filter((a) => ['unplaced', 'capacity', 'time', 'declining', 'growing-low'].includes(a.key)) : [];
  const run = async (name, fn, done) => { const b = await act.run(name, fn); if (b) { setDraft(null); setAgain(false); await ctx.apply(b); act.setNotice(done); } return b; };
  const save = () => {
    const typed = Object.fromEntries(['new', 'rewrite'].map((k) => [k, Object.fromEntries(Object.entries(draft.products[k]).filter(([, v]) => v !== '').map(([id, v]) => [id, Number(v)]))]));
    const reason = draft.reason.trim() || 'Manager điều chỉnh phân bổ';
    return run('adjust', () => transport.sessionAdjust(session.session_ref, { weights: draft.weights, reason, ...(Object.values(typed).some((m) => Object.keys(m).length) ? { products: typed, mix_reason: reason } : {}) }), 'Đã lưu phiên bản mới. Danh sách bài đã được chọn lại theo phân bổ này.');
  };
  const approve = async () => { const b = await act.run('approve', () => transport.sessionApprovePlan(session.session_ref)); if (b) { ctx.go('plan'); await ctx.apply(b); act.setNotice('Đã duyệt kế hoạch. Chưa có bài nào được giao.'); } };
  const input = (value, set, label, field) => <input type="number" min="0" className="pn-num" aria-label={label} data-field={field} value={value.v} placeholder={value.hint} onChange={(e) => set(e.target.value)} />;
  const prod = (r, k) => input({ v: draft.products[k][r.site_id] ?? '', hint: String(products(r.site_id, k)) }, (v) => setDraft((d) => ({ ...d, products: { ...d.products, [k]: { ...d.products[k], [r.site_id]: v } } })), 'Số sản phẩm ' + KIND[k].toLowerCase() + ' ' + siteName(r.site_id), 'products-' + k);
  const trend = (r) => { const t = trends.rows.find((x) => Number(x.siteId) === Number(r.site_id)); return !t || t.clicks == null ? '—' : t.status === 'small' ? 'ít số liệu' : <span className={t.clicks <= -10 ? 'pn-down' : t.clicks >= 10 ? 'pn-up' : ''}>{pct(t.clicks)}</span>; };
  const columns = [
    { key: 'site', label: 'Website', render: (r) => <b>{siteName(r.site_id)}</b> },
    { key: 'weight', label: 'Tỷ trọng', num: true, render: (r) => (draft ? input({ v: draft.weights[r.site_id] }, (v) => setDraft((d) => ({ ...d, weights: { ...d.weights, [r.site_id]: v === '' ? '' : Number(v) } })), 'Tỷ trọng ' + siteName(r.site_id), 'weight') : r.weight == null ? '—' : num(r.weight) + '%') },
    { key: 'total', label: 'Tổng bài', num: true, render: (r) => <b>{num(r.total)}</b> },
    { key: 'new', label: 'Viết mới', num: true, render: (r) => num(r.new) },
    { key: 'rewrite', label: 'Viết lại', num: true, render: (r) => num(r.rewrite) },
    ...(draft ? [{ key: 'pn', label: 'Sản phẩm viết mới', num: true, render: (r) => prod(r, 'new') }, { key: 'pr', label: 'Sản phẩm viết lại', num: true, render: (r) => prod(r, 'rewrite') }]
      : [{ key: 'articles', label: 'Bài viết', num: true, render: (r) => num(r.articles) }, { key: 'products', label: 'Sản phẩm', num: true, render: (r) => num(r.products) }]),
    { key: 'trend', label: 'Clicks 3 tháng', num: true, render: trend },
  ];
  return (
    <section className="ik-sheet ik-detail" data-pn-sheet="allocation">
      <Back onClick={ctx.back} />
      <Head testId="allocation" title="Phân bổ website" meta={['Tháng ' + periodText(session), 'Phiên bản ' + num(session.revision), num(sum('total')) + ' bài']}
        actions={review && !draft && !readOnly ? <><Link act="adjust" disabled={off} onClick={() => setDraft({ weights: Object.fromEntries(rows.map((r) => [r.site_id, r.weight ?? 0])), products: { new: {}, rewrite: {} }, reason: '' })}>Điều chỉnh</Link><Btn act="session-approve-plan" disabled={off} title={locked} onClick={approve}>Duyệt kế hoạch</Btn></> : null} />
      <DataTable testId="allocation" rows={rows} rowKey={(r) => r.site_id} columns={columns} foot={draft ? null : ['Tổng', num(sum('weight')) + '%', num(sum('total')), num(sum('new')), num(sum('rewrite')), num(sum('articles')), num(sum('products')), '']} />
      {draft && (
        <div className="pn-foot" data-form="adjust">
          <label className="pn-grow">Lý do điều chỉnh<input value={draft.reason} data-field="reason" onChange={(e) => setDraft({ ...draft, reason: e.target.value })} /></label>
          <span className={bad ? 'pn-bad' : 'ik-quiet'} data-field="weight-sum">Tổng tỷ trọng {num(total)}%{bad ? ', cần đúng 100%' : ''}</span>
          <Link onClick={() => setDraft(null)}>Bỏ qua</Link>
          <Btn act="adjust-save" disabled={off || bad} onClick={save}>Lưu phân bổ</Btn>
          <p className="ik-quiet">Tỷ trọng 0 nghĩa là không lập kế hoạch cho website đó. Ô sản phẩm để trống thì giữ cơ cấu hiện tại. {drop}</p>
        </div>
      )}
      {gsc.status === 'error' && <p className="ik-quiet">Chưa đọc được số liệu Google: {gsc.message}</p>}
      {warns.length > 0 && <div className="ik-part"><h3>Cần lưu ý</h3><ul className="pn-list">{warns.map((w) => <li key={w.key} data-warn={w.key}><b>{w.text}</b><span>{w.hint}</span></li>)}</ul></div>}
      {review && board.agent_summary && <div className="ik-part"><h3>Tóm tắt của Agent</h3><Readable text={agentNote(board.agent_summary, siteName, adjustments(session).changes.length > 0)} /></div>}
      {review && !readOnly && (
        <div className="pn-more">
          {again ? <span className="pn-ask" data-state="reanalyze-confirm">Agent phân tích lại và tạo phiên bản mới. {drop} <Link act="reanalyze-confirm" disabled={off} onClick={async () => { const b = await run('reanalyze', async () => { const x = await transport.sessionReanalyze(session.session_ref); analysisRuns.clear(session.session_ref); return x; }, 'Agent đang phân tích lại.'); if (b) ctx.go('plan'); }}>Phân tích lại</Link><Link onClick={() => setAgain(false)}>Bỏ qua</Link></span>
            : <Link act="reanalyze" disabled={off || !!draft} onClick={() => setAgain(true)}>Yêu cầu Agent phân tích lại</Link>}
          <CancelPlan ctx={ctx} />
        </div>
      )}
    </section>
  );
}

const QUADRANTS = [['weaknesses', 'Điểm yếu', '#d6455d'], ['risks', 'Rủi ro', '#d99a1f'], ['opportunities', 'Cơ hội', '#4459dd'], ['strengths', 'Điểm mạnh', '#149a7e']];

function AgentScreen({ ctx }) {
  const { board, session, siteName, act, transport } = ctx;
  const [open, setOpen] = useState('');
  const a = board.assessment || {};
  const st = board.strategy || {};
  const adj = adjustments(session);
  const old = adj.changes.length > 0;
  const cards = QUADRANTS.map(([key, title, color]) => ({ key, title, color, ...insights(a[key] || [], siteName) })).filter((c) => c.all.length);
  const s = board.summary || {};
  const goal = num(s.target) + ' bài: ' + num(s.new) + ' viết mới, ' + num(s.rewrite) + ' viết lại';
  const terms = [['short_term', 'Ngắn hạn'], ['medium_term', 'Trung hạn'], ['long_term', 'Dài hạn']].map(([k, title]) => ({ k, title, h: horizon(st[k], siteName, goal) })).filter((x) => x.h);
  const full = [['Phân vai giữa các website', st.cluster], ['Lý do', st.reasoning]].map(([k, t]) => [k, agentNote(t, siteName, old)]).filter(([, t]) => t);
  const summary = agentNote(board.agent_summary, siteName, old);
  const exportIt = async () => { const r = await act.run('export', () => transport.sessionExport(session.session_ref)); if (r && r.saved) act.setNotice('Đã lưu báo cáo vào ' + r.path + '.'); };
  return (
    <section className="ik-sheet ik-detail" data-pn-sheet="agent">
      <Back onClick={ctx.back} />
      <Head testId="agent" title="Nhận định của Agent" meta={[adj.analysis ? 'Phân tích ngày ' + dayLabel(adj.analysis.created_at) : null, old ? 'Phân bổ đã điều chỉnh ' + adj.changes.length + ' lần sau đó' : null]} actions={<Link act="session-export" disabled={!!act.busy} onClick={exportIt}>{act.busy === 'export' ? 'Đang xuất…' : 'Xuất báo cáo'}</Link>} />
      {!summary && !cards.length && !terms.length && <Empty title="Chưa có nhận định" text="Kế hoạch này không lưu kết quả phân tích của Agent." />}
      {summary && <div className="pn-read" data-field="agent-summary"><Readable text={summary} /></div>}
      {cards.length > 0 && (
        <div className="pn-quad">
          {cards.map((c) => (
            <div key={c.key} data-insight={c.key}>
              <h3><i className="rs-mark" style={{ background: c.color }} />{c.title}</h3>
              {open === c.key ? <Readable text={c.all.map((r) => '- ' + r.full).join('\n')} /> : <ul className="pn-list plain">{(c.top.length ? c.top.map((r) => r.short) : c.all.slice(0, 3).map((r) => r.full)).map((t, i) => <li key={i}>{t}</li>)}</ul>}
              {(c.all.length > c.top.length || c.top.some((r) => r.full.length > r.short.length + 5)) && <Link act="insight-more" onClick={() => setOpen(open === c.key ? '' : c.key)}>{open === c.key ? 'Thu gọn' : 'Đọc đủ (' + c.all.length + ')'}</Link>}
            </div>
          ))}
        </div>
      )}
      {terms.length > 0 && <div className="ik-part"><h3>Hướng đi</h3><div className="pn-terms">{terms.map(({ k, title, h }) => <div key={k} data-horizon={k}><span>{title}</span><b>{h.goal}</b>{h.actions.length > 0 && <ul className="pn-list plain">{h.actions.map((x, i) => <li key={i}>{x}</li>)}</ul>}</div>)}</div></div>}
      {full.map(([k, t]) => <div key={k} className="ik-part pn-read"><h3>{k}</h3><Readable text={t} /></div>)}
    </section>
  );
}

/** One website: how far its articles are, its topics, its role, and the pages that need links. */
function SiteScreen({ ctx, siteId }) {
  const { plans, board, session, workPlan, siteName, transport, go } = ctx;
  const items = useMemo(() => itemsOf(plans, siteId), [plans, siteId]);
  const c = stageCounts(items);
  const row = (board.allocation_rows || []).find((r) => Number(r.site_id) === siteId) || {};
  const topics = useMemo(() => clusterRows(items, workIndex(workPlan)), [items, workPlan]);
  const [all, setAll] = useState(false);
  const [links, setLinks] = useState({});
  const refs = (plans || []).map((p) => p.plan_ref).join(',');
  useEffect(() => {
    let on = true;
    setLinks({});
    transport.linkNeeds(siteId, refs ? refs.split(',') : []).then((data) => on && setLinks({ data }), (e) => on && setLinks({ error: errText(e) }));
    return () => { on = false; };
  }, [transport, siteId, refs]);
  const d = siteDetail(row, siteName, adjustments(session).changes.length > 0);
  const mix = contentMix(items);
  const result = useMemo(() => linkResult(items), [items]);
  const pages = links.data ? linkRows(links.data, result).slice(0, 5) : [];
  const need = links.data && links.data.need;
  const list = (p) => () => go('items', 'main', { site: siteId, ...p });
  const shown = all ? topics : topics.slice(0, 12);
  return (
    <section className="ik-sheet ik-detail" data-pn-sheet="site" data-site={siteId}>
      <Back onClick={ctx.back} />
      <Head testId="site" title={siteName(siteId)} meta={['Tháng ' + periodText(session), row.weight != null ? 'Tỷ trọng ' + num(row.weight) + '%' : null, mix ? mix.filter((m) => m.total).map((m) => num(m.total) + ' ' + (m.type === 'product' ? 'sản phẩm' : m.label.toLowerCase())).join(', ') : null]} actions={<Btn ghost act="site-items" onClick={list({})}>Xem các bài</Btn>} />
      <Strip testId="site-stages" items={[{ id: 'total', value: c.total, label: 'Bài trong kế hoạch', onClick: list({}) }, ...STAGES.map((s) => ({ ...s, value: c[s.id], onClick: c[s.id] ? list({ stage: s.id }) : null }))]} />
      <div className="ik-cols">
        <div>
          <h3>Chủ đề ({num(topics.length)})</h3>
          <DataTable testId="topics" rows={shown} rowKey={(t) => t.key} empty="Kế hoạch này không có bài nào cho website." onRow={(t) => go('items', 'main', { site: siteId, q: t.label })}
            columns={[{ key: 'label', label: 'Chủ đề' }, { key: 'new', label: 'Viết mới', num: true }, { key: 'rewrite', label: 'Viết lại', num: true }, { key: 'ideas', label: 'Đã có Idea', num: true, render: (t) => t.ideas + '/' + t.total }]} />
          {topics.length > 12 && <Link act="topics-all" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : 'Xem đủ ' + topics.length + ' chủ đề'}</Link>}
        </div>
        <div className="ik-side">
          <div className="pn-fact"><h3>Vai trò và việc chính</h3>{d.role.length ? <ul className="pn-list plain">{d.role.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="ik-quiet">Agent chưa ghi.</p>}</div>
          {d.reason.length > 0 && <details className="pn-fact"><summary>Căn cứ của Agent ({d.reason.length})</summary><ul className="pn-list plain">{d.reason.map((x, i) => <li key={i}>{x}</li>)}</ul></details>}
          <div className="pn-fact" data-field="links">
            <h3>Liên kết nội bộ</h3>
            {links.error ? <p className="pn-bad">Chưa đọc được: {links.error}</p> : !links.data ? <p className="ik-quiet">Đang tính…</p> : (
              <>
                <p>{need ? num(need.without_links) + '/' + num(need.pages) + ' trang chưa có bài nào liên kết tới. ' : ''}{num(result.articles)} Idea đã gắn {num(result.links)} liên kết.</p>
                {pages.length > 0 && <ul className="ik-links pn-plain">{pages.map((r) => <li key={r.key} title={cleanText(r.why.join('; '))}>{r.title}<em>{r.assigned ? r.assigned + ' bài' : 'chưa gắn'}</em></li>)}</ul>}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
