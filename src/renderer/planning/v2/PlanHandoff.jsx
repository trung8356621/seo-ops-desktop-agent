import React, { useEffect, useMemo, useState } from 'react';
import { Readable } from '../../RichText';
import { Back, Head, Notice } from '../../views/prepare/v2/industryUi';
import { REJECT_LABEL, SOURCE_LABEL, basisLabel, decisionLabel } from '../WorkPlanPanel';
import { reasonCounts } from '../plan-flow.mjs';
import { fmtTime, monthLabel, num } from '../shared';
import { KIND, cleanNote, handoffState, openDecisions } from './planModel.mjs';
import { NoList } from './PlanItems';
import { Btn, DataTable, Link, Pager } from './parts';

/** Giao bài: who gets what this month. Details: the duplicate topics to decide, and the part about to be handed over. */
export function HandoffModule({ ctx }) {
  const [part, setPart] = useState(null); // { selection, preview }
  const [staff, setStaff] = useState([]);
  const { nav, session, board, plans } = ctx;
  if (!session || board.phase === 'analyzing' || !plans) return <NoList ctx={ctx} />;
  if (nav.screen === 'decide') return <DecideScreen ctx={ctx} />;
  if (nav.screen === 'preview' && part) return <PreviewScreen ctx={ctx} part={part} onDone={() => { setPart(null); setStaff([]); ctx.setPicked([]); }} />;
  return <Main ctx={ctx} staff={staff} setStaff={setStaff} onPreview={(p) => { setPart(p); ctx.go('handoff', 'preview'); }} />;
}

function Main({ ctx, staff, setStaff, onPreview }) {
  const { board, session, workPlan, workError, months, month, setMonth, readOnly, locked, act, transport, picked, setPicked, siteName, go, onOpenProjects } = ctx;
  const { rows, ready } = useMemo(() => handoffState(workPlan), [workPlan]);
  const names = new Map(((workPlan && workPlan.writers) || []).map((w) => [Number(w.id), w]));
  const open = openDecisions(workPlan);
  // Something that stops the whole month (for example settings changed after planning), not one topic.
  const blockers = ((workPlan && workPlan.exceptions) || []).filter((e) => e.severity === 'blocking' && !(e.items || []).length);
  const can = board.phase === 'deploying' && !readOnly && !locked;
  const usable = rows.filter((r) => r.ready > 0).map((r) => r.id);
  const chosen = staff.filter((id) => usable.includes(id));
  const all = usable.length > 0 && chosen.length === usable.length;
  const count = picked.length || rows.filter((r) => chosen.includes(r.id)).reduce((a, r) => a + r.ready, 0);
  const preview = async () => {
    const selection = picked.length ? { month, item_keys: picked } : { month, staff_ids: chosen };
    const p = await act.run('preview', () => transport.sessionHandoffPreview(session.session_ref, selection));
    if (p) onPreview({ selection, preview: p });
  };
  const p = board.progress || {};
  const projects = (p.projects || []).filter((x) => months.length < 2 || x.month === month);
  const parts = ((board.handoffs || {})[month]) || [];
  return (
    <section className="ik-sheet" data-pn-sheet="handoff">
      <Head testId="handoff" title={'Giao bài tháng ' + monthLabel(month)} meta={[num(ready) + ' bài giao được ngay', workPlan && workPlan.workdays ? 'Còn ' + num(workPlan.workdays.count) + ' ngày làm việc trong tháng' : null]}
        actions={<>{months.length > 1 && <select className="p2-select" aria-label="Tháng" value={month} onChange={(e) => { setStaff([]); setMonth(e.target.value); }} data-field="month">{months.map((m) => <option key={m} value={m}>Tháng {monthLabel(m)}</option>)}</select>}
          {workPlan && (workPlan.exceptions || []).some((e) => e.decidable) && !(open.length && !readOnly) && <Link act="open-decide" onClick={() => go('handoff', 'decide')}>Chủ đề trùng</Link>}</>} />
      {(readOnly || locked) && <Notice testId="locked" tone={locked ? 'warn' : ''} title={readOnly || locked} />}
      {!readOnly && board.phase === 'review' && <Notice tone="warn" testId="not-approved" title="Duyệt kế hoạch trước khi giao bài" text="Bảng dưới đây là bản nháp."><Btn act="go-approve" onClick={() => go('plan', 'allocation')}>Xem và duyệt</Btn></Notice>}
      {workError && !readOnly && <Notice tone="err" testId="work-error" title="Chưa đọc được bảng phân công" text={workError}><Link onClick={ctx.reload}>Thử lại</Link></Notice>}
      {blockers.map((b) => <Notice key={b.key} tone="err" testId="blocker" title={b.message} text={b.recommendation || null} />)}
      {open.length > 0 && !readOnly && <Notice tone="warn" testId="decide" title={num(open.length) + ' chủ đề trùng giữa các website'} text="Các bài này chờ bạn chọn website phụ trách. Bài khác vẫn giao được."><Btn act="go-decide" onClick={() => go('handoff', 'decide')}>Xem và quyết định</Btn></Notice>}
      {picked.length > 0 && can && <Notice testId="picked" title={num(picked.length) + ' bài đã chọn trong Bài và Idea'} text="Chỉ giao đúng các bài này."><Link act="clear-picked" onClick={() => setPicked([])}>Chọn theo nhân viên</Link></Notice>}
      {workPlan && !readOnly && (
        <div className="ik-part pn-first">
          <div className="rs-title"><h3>Chờ giao</h3>
            {can && (rows.length > 0 || picked.length > 0) && (
              <div className="pn-ask">
                {ready === 0 && !picked.length ? <><span className="ik-quiet">Chưa có bài nào đủ điều kiện.</span><Link act="go-items" onClick={() => go('items', 'main', { stage: 'review' })}>Xem Idea chờ duyệt</Link></> : !count && <span className="ik-quiet">Chọn nhân viên cần giao</span>}
                <Btn act="handoff-preview" disabled={!!act.busy || !count} onClick={preview}>{act.busy === 'preview' ? 'Đang đọc…' : count ? 'Xem trước ' + num(count) + ' bài' : 'Xem trước'}</Btn>
              </div>
            )}
          </div>
          {picked.length === 0 && (
            <DataTable testId="handoff-staff" rows={rows} rowKey={(r) => r.id} empty="Không còn bài nào chờ giao trong tháng này." rowProps={(r) => ({ 'data-staff': r.id })}
              columns={[
                { key: 'pick', cls: 'pick', label: can ? <input type="checkbox" aria-label="Chọn tất cả nhân viên" checked={all} disabled={!usable.length || !!act.busy} onChange={() => setStaff(all ? [] : usable)} data-act="pick-staff-all" /> : '', render: (r) => (can ? <input type="checkbox" aria-label={'Chọn ' + r.name} checked={chosen.includes(r.id)} disabled={!r.ready || !!act.busy} title={r.ready ? '' : 'Chưa có bài nào giao được'} onChange={() => setStaff(chosen.includes(r.id) ? staff.filter((x) => x !== r.id) : [...chosen, r.id])} /> : null) },
                { key: 'name', label: 'Nhân viên', render: (r) => <b>{r.name}</b> },
                { key: 'sites', label: 'Website', render: (r) => r.sites.map(siteName).join(', ') },
                { key: 'ready', label: 'Giao được ngay', num: true, render: (r) => <b>{num(r.ready)}</b> },
                { key: 'planned', label: 'Còn trong kế hoạch', num: true, render: (r) => num(r.planned) },
                { key: 'cap', label: 'Còn nhận được', num: true, render: (r) => num((names.get(r.id) || {}).capacity_remaining) },
              ]} />
          )}
        </div>
      )}
      {board.phase !== 'review' && (
        <div className="ik-part">
          <div className="rs-title"><h3>Đã giao ({num(p.assigned)} bài)</h3>{projects.length > 1 && onOpenProjects && <Link act="open-writing" onClick={() => onOpenProjects(projects.map((x) => x.id), month)}>Mở tất cả ở phần viết bài</Link>}</div>
          <DataTable testId="projects" rows={projects} rowKey={(x) => x.id} empty="Chưa giao bài nào." onRow={onOpenProjects ? (x) => onOpenProjects([x.id], x.month) : null}
            columns={[{ key: 'name', label: 'Dự án', render: (x) => <b>{x.name}</b> }, { key: 'writer', label: 'Nhân viên', render: (x) => x.writer || '—' }, { key: 'tasks', label: 'Số bài', num: true, render: (x) => num(x.tasks) }, { key: 'state', label: 'Trạng thái', render: (x) => (x.archived ? 'Đã hoàn tất' : 'Đang làm') }]} />
          {parts.length > 0 && <details className="ik-area"><summary>Các lần đã giao ({parts.length})</summary><ul className="pn-list plain">{parts.map((x, i) => <li key={i}>{fmtTime(x.at)}: {num(x.assigned)} bài cho {(x.by_staff || []).map((s) => s.staff_name).join(', ')}</li>)}</ul></details>}
          {(p.dropped || []).length > 0 && <details className="ik-area"><summary>Bài đã giao rồi bị hủy hoặc xóa ({p.dropped.length})</summary><ul className="pn-list plain">{p.dropped.map((d) => <li key={d.task_id}>{siteName(d.site_id)}: {d.title}</li>)}</ul></details>}
        </div>
      )}
    </section>
  );
}

/**
 * The part about to be handed over. The confirm button sends the hash of this preview: exactly these articles are handed
 * over, a second click creates nothing, and any change made in between refuses the whole part.
 */
function PreviewScreen({ ctx, part, onDone }) {
  const { act, transport, session, siteName, workPlan } = ctx;
  const { preview: v, selection } = part;
  const [page, setPage] = useState(1);
  const size = 15;
  const names = new Map(((workPlan && workPlan.writers) || []).map((w) => [Number(w.id), w]));
  const confirm = async () => {
    const r = await act.run('handoff', async () => {
      // Also after an error the real state is read again: the answer may have been lost, or the plan changed.
      try { return await transport.sessionHandoff(session.session_ref, selection, v.hash); } finally { await ctx.reload(); }
    });
    const error = r ? null : true;
    onDone();
    if (error) return; // the error stays on screen; the old preview is no longer valid
    ctx.go('handoff');
    act.setNotice((r.replayed ? 'Phần này đã được giao trước đó: ' : 'Đã giao ') + num(r.assigned) + ' bài cho ' + num((r.by_staff || []).length) + ' nhân viên.');
  };
  return (
    <section className="ik-sheet ik-detail" data-pn-sheet="preview">
      <Back label="Giao bài" onClick={ctx.back} />
      <Head testId="preview" title={'Giao ' + num(v.items.length) + ' bài tháng ' + monthLabel(v.month)} meta={[num(v.by_staff.length) + ' nhân viên', 'Còn lại ' + num(v.remaining) + ' bài chưa giao']} text="Tạo dự án và nhiệm vụ cho nhân viên. Không tự viết bài, không đăng website."
        actions={<Btn act="handoff-confirm" disabled={!!act.busy || v.blockers.length > 0 || !v.items.length} onClick={confirm}>{act.busy === 'handoff' ? 'Đang giao…' : 'Giao ' + num(v.items.length) + ' bài'}</Btn>} />
      {v.blockers.map((b) => <Notice key={b.key} tone="err" testId="blocker" title={b.message} />)}
      <div className="ik-cols">
        <div>
          <h3>Danh sách bài</h3>
          <DataTable testId="preview-items" rows={v.items.slice((page - 1) * size, page * size)} rowKey={(i) => i.key} empty="Không có bài nào giao được trong phần này."
            columns={[{ key: 'title', label: 'Bài', render: (i) => i.title || i.keyword }, { key: 'site', label: 'Website', render: (i) => siteName(i.site_id) }, { key: 'kind', cls: 'keep', label: 'Loại', render: (i) => KIND[i.kind] || i.kind }, { key: 'staff', cls: 'keep', label: 'Nhân viên', render: (i) => i.staff_name }]} />
          <Pager page={page} pages={Math.max(1, Math.ceil(v.items.length / size))} total={v.items.length} onPage={setPage} />
        </div>
        <div className="ik-side">
          <div><h3>Theo nhân viên</h3>
            <DataTable testId="preview-staff" rows={v.by_staff} rowKey={(s) => s.staff_id} columns={[{ key: 'name', label: 'Nhân viên', render: (s) => s.staff_name }, { key: 'n', label: 'Giao', num: true, render: (s) => <b>{num(s.new + s.rewrite)}</b> }, { key: 'left', label: 'Còn nhận được', num: true, render: (s) => { const c = (names.get(Number(s.staff_id)) || {}).capacity_remaining; return c == null ? '—' : num(c - s.new - s.rewrite); } }]} /></div>
          {v.not_ready.length > 0 && <div className="pn-fact" data-field="handoff-not-ready"><h3>Chưa giao được {num(v.not_ready.length)} bài</h3><ul className="pn-list plain">{reasonCounts(v.not_ready).map((g) => <li key={g.message}>{g.message}: {num(g.count)} bài</li>)}</ul></div>}
        </div>
      </div>
    </section>
  );
}

function DecideScreen({ ctx }) {
  const { workPlan, act, transport, session, month, sites, siteName, provider, readOnly, locked } = ctx;
  const [choices, setChoices] = useState({});
  const [result, setResult] = useState(null);
  useEffect(() => { setChoices({}); }, [workPlan]);
  const list = (workPlan && workPlan.exceptions) || [];
  const open = list.filter((e) => e.decision_required);
  const settled = list.filter((e) => !e.decision_required && e.decidable && e.decision);
  const warnings = list.filter((e) => !e.decision_required && !e.decidable && (e.items || []).length);
  const assessable = list.filter((e) => e.type === 'cross_site_duplicate' && e.basis !== 'evidence' && e.decision_source !== 'owner');
  const byKey = new Map(((workPlan && workPlan.items) || []).map((i) => [i.key, i]));
  const clean = (t) => cleanNote(t, siteName);
  const off = !!act.busy || !!readOnly || !!locked;
  const n = Object.values(choices).filter(Boolean).length;
  const save = async () => { const p = await act.run('decide', () => transport.sessionWorkPlanDecide(session.session_ref, month, Object.fromEntries(Object.entries(choices).filter(([, v]) => v)))); if (p) { ctx.patch({ workPlan: p }); act.setNotice('Đã lưu ' + num(n) + ' quyết định.'); } };
  const assess = async () => {
    const r = await act.run('assess', () => transport.sessionWorkPlanAssess({ provider, sessionRef: session.session_ref, month }));
    if (!r) return;
    if (r.skipped) { act.setNotice('Không còn chủ đề nào cần Agent đánh giá.'); return; }
    ctx.patch({ workPlan: r.plan });
    setResult(r.assessment || {});
    act.setNotice('Agent đã đánh giá: ' + num((r.assessment || {}).accepted) + ' chủ đề có căn cứ, ' + num((r.assessment || {}).insufficient) + ' thiếu căn cứ.');
  };
  const choose = (e) => (
    <select className="p2-select" aria-label="Quyết định" disabled={off} value={choices[e.key] || ''} onChange={(ev) => setChoices({ ...choices, [e.key]: ev.target.value })} data-field="decision">
      <option value="">{e.decision ? 'Giữ quyết định hiện tại' : 'Chọn cách xử lý…'}</option>
      {(e.options || []).map((o) => <option key={o} value={o}>{decisionLabel(o, sites)}</option>)}
    </select>
  );
  const row = (e) => (
    <li key={e.key} data-exception={e.type} data-key={e.key}>
      <div>
        <b>{clean(e.message)}</b>
        {(e.items || []).map((k) => { const r = byKey.get(k); return <span key={k}>{r ? siteName(r.site_id) + ': ' + (r.title || r.keyword) + (k === e.recommended_keep ? ' (nên giữ)' : '') : k}</span>; })}
        {e.decision && <span>Đang chọn: {e.decision === 'recommended' && e.recommended_keep ? 'giữ ở ' + siteName(String(e.recommended_keep).split(':')[0]) : decisionLabel(e.decision, sites)}. {SOURCE_LABEL[e.decision_source] || ''}</span>}
        {!e.decision && (e.agent_assessment || {}).decision === 'insufficient' && <span data-field="agent-insufficient">Agent chưa đủ căn cứ để chọn: {clean(e.agent_assessment.reason)}</span>}
        {(e.recommendation || e.agent_assessment) && <details><summary>Căn cứ</summary><Readable text={clean(e.recommendation)} />{e.agent_assessment && e.agent_assessment.reason && <Readable text={'Agent: ' + clean(e.agent_assessment.reason)} />}{e.agent_assessment && Array.isArray(e.agent_assessment.basis) && <ul>{e.agent_assessment.basis.map((b) => <li key={b.ref}>{basisLabel(b.ref)}: {clean(b.note)}</li>)}</ul>}</details>}
      </div>
      {choose(e)}
    </li>
  );
  return (
    <section className="ik-sheet ik-detail" data-pn-sheet="decide">
      <Back label="Giao bài" onClick={ctx.back} />
      <Head testId="decide" title="Chủ đề trùng giữa các website" meta={[num(open.filter((e) => !e.decision).length) + ' chủ đề chờ quyết định']} text="Hai website cùng viết một chủ đề sẽ tự cạnh tranh nhau. Chọn website phụ trách, bài còn lại được tạm giữ."
        actions={<>{assessable.length > 0 && <Link act="agent-assess" disabled={off || !provider} title={provider ? '' : 'Chọn Agent Provider ở thanh trên cùng'} onClick={assess}>{act.busy === 'assess' ? 'Agent đang đánh giá…' : 'Nhờ Agent đánh giá ' + num(assessable.length) + ' chủ đề'}</Link>}<Btn act="save-decisions" disabled={off || !n} onClick={save}>{n ? 'Lưu ' + num(n) + ' quyết định' : 'Lưu'}</Btn></>} />
      {result && (result.rejected || []).length > 0 && <Notice tone="warn" testId="assess-rejected" title={num(result.rejected.length) + ' đánh giá của Agent không dùng được'} text={[...new Set(result.rejected.map((r) => REJECT_LABEL(r.reason)))].join('; ')} />}
      {open.length ? <ul className="pn-decide">{open.map(row)}</ul> : <p className="p2-empty">Không còn chủ đề nào chờ quyết định.</p>}
      {settled.length > 0 && <details className="ik-area" open={!open.length}><summary>Đã có quyết định ({settled.length})</summary><ul className="pn-decide">{settled.map(row)}</ul></details>}
      {warnings.length > 0 && <details className="ik-area"><summary>Chủ đề gần giống nhau, chỉ để biết ({warnings.length})</summary><ul className="pn-list plain">{warnings.map((w) => <li key={w.key}>{clean(w.message)}</li>)}</ul></details>}
    </section>
  );
}
