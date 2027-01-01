import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatusLine, dayLabel, errText, fmtTime, siteLabel, useAction } from './shared';
import { PrepareGateCard } from './MasterPlanTab';
import { PlanFlow, useIdeaJobs, usePlans } from './PlanFlow';
import { countStages, handoffGate, itemsOf } from './plan-flow.mjs';
import { useScreenContext } from '../command/screenContext.mjs';
import { ideasScreen } from '../command/screens.mjs';

const KIND = { new: 'Viết mới', rewrite: 'Viết lại' };
const STATUS = { candidates: ['Chưa có Idea', ''], ideas: ['Đang duyệt Ideas', 'pill-partial'], publishing: ['Đang chuyển', 'pill-partial'], completed: ['Đã bàn giao', 'pill-ok'], cancelled: ['Đã hủy', ''] };
const GROUPS = [['open', 'Đang làm', ['candidates', 'ideas', 'publishing']], ['completed', 'Đã bàn giao', ['completed']], ['cancelled', 'Đã hủy', ['cancelled']]];
const nextMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
const canCancel = (p) => ['candidates', 'ideas'].includes(p.status) && !(p.items || []).some((it) => it.task_id);

/**
 * Cluster readiness for this tab: read once on open, again on "Kiểm tra lại" and after the backend refuses a write.
 * Plan writes stay off until it says ready; loading and unreadable count as not ready.
 */
function usePrepareGate(transport) {
  const [state, setState] = useState({ status: 'loading', prepare: null, error: null });
  const reload = useCallback(async () => {
    try {
      const prepare = await transport.prepareReadiness();
      setState({ status: prepare && prepare.ready === true ? 'ready' : 'blocked', prepare: prepare || {}, error: null });
      return prepare;
    } catch (e) {
      setState({ status: 'error', prepare: null, error: e });
      return null;
    }
  }, [transport]);
  useEffect(() => { reload(); }, [reload]);
  const locked = state.status !== 'ready';
  const why = { loading: 'Đang kiểm tra Prepare', error: 'Chưa đọc được trạng thái Prepare', blocked: 'Hoàn tất Prepare toàn cụm trước' }[state.status] || '';
  return { ...state, locked, why, reload };
}

/** Websites of a plan, from its items; a plan without items falls back to the website it was created for. */
const planSites = (p) => { const ids = [...new Set((p.items || []).map((it) => Number(it.site_id)))]; return ids.length ? ids : [Number(p.site_id)]; };

/**
 * Kế hoạch lẻ: plans outside the Owner-wide session, of every website. The detail is the same PlanFlow as Planning.
 * Creating or changing a plan needs Prepare of the whole cluster; existing plans stay readable without it.
 */
export function StandalonePlansTab({ ideasTarget = null, transport, sites, provider, language, onOpenProjects, onGoPrepare, renderCreate }) {
  const [plans, setPlans] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [group, setGroup] = useState('open');
  const [site, setSite] = useState(null);
  const [selected, setSelected] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [creating, setCreating] = useState(false);
  const { busy, error, notice, run: runAction } = useAction();
  const gate = usePrepareGate(transport);
  const run = (name, fn, ok) => runAction(name, async () => {
    try { return await fn(); } catch (e) { if (e && e.kind === 'foundation_required') await gate.reload(); throw e; }
  }, ok);

  const loadPlans = useCallback(async () => {
    try {
      const r = await transport.plansScoped('standalone', null);
      setPlans(r.plans || []);
      setLoadError('');
    } catch (e) { setLoadError(errText(e)); }
  }, [transport]);
  useEffect(() => { loadPlans(); }, [loadPlans]);
  useEffect(() => { if (ideasTarget) setSelected(''); }, [ideasTarget]); // Kho Idea is on the list screen, not inside a plan

  const inSite = (p) => site == null || planSites(p).includes(site);
  const count = (statuses) => (plans || []).filter((p) => statuses.includes(p.status) && inSite(p)).length;
  const shown = (plans || []).filter((p) => GROUPS.find(([k]) => k === group)[2].includes(p.status) && inSite(p));
  const pickable = shown.filter(canCancel);
  const chosen = pickable.filter((p) => picked.has(p.plan_ref));
  const all = pickable.length > 0 && chosen.length === pickable.length;
  const open = async (ref) => { setCreating(false); await loadPlans(); setGroup('open'); setSite(null); setSelected(ref); };
  const cancelPlans = () => run('cancel', async () => {
    let n = 0;
    try { for (const p of chosen) { await transport.planCancel(p.plan_ref); n += 1; } } finally { setConfirmCancel(false); setPicked(new Set()); await loadPlans(); }
    return n;
  }, (n) => 'Đã hủy ' + n + ' kế hoạch. Vẫn xem được ở mục Đã hủy.');

  if (selected) {
    return (
      <div className="stack" data-panel="standalone">
        <div><button className="link" data-act="plans-back" onClick={() => { setSelected(''); loadPlans(); }}>‹ Tất cả kế hoạch lẻ</button></div>
        <PlanDetail key={selected} planRef={selected} {...{ transport, sites, provider, language, gate, run, busy, error, notice, onOpenProjects }} />
      </div>
    );
  }

  return (
    <div className="stack" data-panel="standalone">
      <StatusLine error={error} notice={notice} busy={busy} />
      <div data-panel="standalone-gate" data-gate={gate.status}>
        {gate.status === 'loading' && <div className="muted small">Đang kiểm tra Prepare của cụm…</div>}
        {gate.status === 'error' && (
          <div className="banner warn row between">
            <span>Chưa đọc được trạng thái Prepare nên chưa tạo hay sửa được kế hoạch. {errText(gate.error)}</span>
            <button className="link" data-act="prepare-recheck" disabled={!!busy} onClick={() => runAction('gate', gate.reload)}>Kiểm tra lại</button>
          </div>
        )}
        {gate.status === 'blocked' && <PrepareGateCard prepare={gate.prepare} onGoPrepare={onGoPrepare} onReload={() => runAction('gate', gate.reload)} busy={busy} note="Chưa tạo, duyệt hay chuyển được kế hoạch viết mới và viết lại. Kế hoạch đã có vẫn xem được." />}
      </div>
      <section className="card stack">
        <div className="row between">
          <div>
            <h3>Kế hoạch lẻ</h3>
            <div className="muted small">Kế hoạch riêng cho từng website, ngoài kế hoạch tổng của tháng. Bài đã bàn giao nằm trong Content Project trên web.</div>
          </div>
          <button className="primary" data-act="new-plan" disabled={!!busy || gate.locked} title={gate.why} onClick={() => setCreating(!creating)}>{creating ? 'Đóng' : 'Tạo kế hoạch'}</button>
        </div>
        {creating && !gate.locked && renderCreate({ onCreated: open })}
        <div className="row wrap">
          {GROUPS.map(([k, label, statuses]) => <button key={k} className={'chip' + (group === k ? ' on' : '')} data-group={k} onClick={() => { setGroup(k); setPicked(new Set()); setConfirmCancel(false); }}>{label} ({count(statuses)})</button>)}
          <label className="small">Website <select value={site ?? ''} data-field="plan-site" onChange={(e) => setSite(e.target.value ? Number(e.target.value) : null)}><option value="">Tất cả</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.domain}</option>)}</select></label>
        </div>
        {group === 'open' && pickable.length > 0 && (
          <div className="row">
            {!confirmCancel
              ? <button data-act="plans-cancel" disabled={!!busy || !chosen.length} title={chosen.length ? '' : 'Chọn kế hoạch cần hủy'} onClick={() => setConfirmCancel(true)}>Hủy kế hoạch đã chọn{chosen.length ? ' (' + chosen.length + ')' : ''}</button>
              : <span className="row banner warn"><span>Hủy {chosen.length} kế hoạch? Từ khóa và bài đang giữ chỗ được trả lại, không khôi phục được kế hoạch.</span><button className="primary" data-act="plans-cancel-confirm" disabled={!!busy} onClick={cancelPlans}>Hủy kế hoạch</button><button className="link" onClick={() => setConfirmCancel(false)}>Giữ lại</button></span>}
          </div>
        )}
        {loadError && <div className="banner danger row between"><span>{loadError}</span><button onClick={loadPlans}>Thử lại</button></div>}
        {plans == null ? (!loadError && <div className="muted" data-state="loading">Đang tải…</div>) : shown.length === 0 ? (
          <div className="muted" data-state="empty">{group === 'open' ? 'Chưa có kế hoạch lẻ đang làm. Bấm Tạo kế hoạch để bắt đầu.' : 'Không có kế hoạch nào.'}</div>
        ) : (
          <div className="table-wrap">
            <table className="dt" data-table="plans">
              <thead><tr><th>{group === 'open' && <input type="checkbox" aria-label="Chọn tất cả kế hoạch" data-act="plans-select-all" checked={all} disabled={!pickable.length} onChange={() => setPicked(all ? new Set() : new Set(pickable.map((p) => p.plan_ref)))} />}</th><th className="num">STT</th><th>Kế hoạch</th><th>Website</th><th className="num">Viết mới</th><th className="num">Viết lại</th><th className="num">Idea đã duyệt</th><th>Trạng thái</th><th>Ngày tạo</th><th /></tr></thead>
              <tbody>
                {shown.map((p, i) => {
                  const c = countStages(itemsOf([p]));
                  const [label, cls] = STATUS[p.status] || [p.status, ''];
                  return (
                    <tr key={p.plan_ref} data-plan={p.plan_ref}>
                      <td>{group === 'open' && <input type="checkbox" aria-label={'Chọn kế hoạch ' + (i + 1)} checked={picked.has(p.plan_ref)} disabled={!canCancel(p)} title={canCancel(p) ? '' : 'Kế hoạch đã có bài được chuyển, không hủy được'} onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(p.plan_ref)) n.delete(p.plan_ref); else n.add(p.plan_ref); return n; })} />}</td>
                      <td className="num">{i + 1}</td>
                      <td>{p.title || 'Kế hoạch chưa đặt tên'}</td>
                      <td className="small">{planSites(p).map((id) => siteLabel(sites, id)).join(', ')}</td>
                      <td className="num">{(p.items || []).filter((it) => it.kind === 'new').length}</td>
                      <td className="num">{(p.items || []).filter((it) => it.kind !== 'new').length}</td>
                      <td className="num">{c.approved + c.handed}/{c.active}</td>
                      <td><span className={'pill ' + cls}>{label}</span></td>
                      <td>{dayLabel(p.created_at)}</td>
                      <td><button className="link" data-act="plan-open" onClick={() => setSelected(p.plan_ref)}>{['completed', 'cancelled'].includes(p.status) ? 'Xem lại' : 'Mở'}</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <IdeaWarehouse target={ideasTarget} gate={gate} transport={transport} sites={sites} busy={busy} run={run} language={language} onCreated={open} />
    </div>
  );
}

/** One single plan. A cancelled or finished plan keeps every article and its history, read only. */
function PlanDetail({ planRef, transport, sites, provider, language, gate, run, busy, error, notice, onOpenProjects }) {
  const detail = usePlans(transport, [planRef]);
  const plan = detail.plans && detail.plans[0];
  const [info, setInfo] = useState(null);
  const loadInfo = useCallback(() => transport.planInfo(planRef).then(setInfo).catch(() => setInfo({ failed: true })), [transport, planRef]);
  useEffect(() => { loadInfo(); }, [loadInfo]);
  const reload = async () => { await Promise.all([detail.reload(), loadInfo()]); };
  const { jobs, refresh } = useIdeaJobs(transport, reload);
  const ids = useMemo(() => (plan ? planSites(plan) : []), [plan]);
  const [site, setSite] = useState(null);
  const [confirm, setConfirm] = useState(false);
  if (!plan) return detail.error ? <div className="banner danger row between"><span>{detail.error}</span><button onClick={detail.reload}>Thử lại</button></div> : <div className="muted" data-state="loading">Đang tải kế hoạch…</div>;

  const siteId = site ?? ids[0];
  const legacy = plan.plan_kind === 'legacy'; // one website, handed over with month + staff; the others follow the month's remaining capacity
  const readOnly = plan.status === 'cancelled' ? 'Kế hoạch đã hủy' + (plan.cancelled_at ? ' lúc ' + fmtTime(plan.cancelled_at) : '') + '. Chỉ xem lại bài và lịch sử.'
    : plan.status === 'completed' ? 'Kế hoạch đã bàn giao' + (plan.completed_at ? ' lúc ' + fmtTime(plan.completed_at) : '') + '. Chỉ xem lại.'
      : plan.status === 'publishing' ? 'Kế hoạch đang được chuyển sang Content Project. Xem ở bước Bàn giao.' : '';
  const [label, cls] = STATUS[plan.status] || [plan.status, ''];
  return (
    <section className="card stack" data-panel="standalone-detail" data-plan-detail={planRef} data-plan-status={plan.status}>
      <div className="row between">
        <h3>{plan.title || 'Kế hoạch chưa đặt tên'} <span className={'pill ' + cls}>{label}</span></h3>
        {canCancel(plan) && (!confirm
          ? <button data-act="cancel-plan" disabled={!!busy} onClick={() => setConfirm(true)}>Hủy kế hoạch</button>
          : <span className="row"><span className="small">Hủy kế hoạch này? Không khôi phục được.</span><button className="primary" data-act="cancel-plan-confirm" disabled={!!busy} onClick={() => { setConfirm(false); run('cancel', async () => { await transport.planCancel(planRef); await reload(); }, 'Đã hủy kế hoạch. Bài và lịch sử vẫn xem được.'); }}>Hủy kế hoạch</button><button className="link" onClick={() => setConfirm(false)}>Giữ lại</button></span>)}
      </div>
      <StatusLine error={error} notice={notice} busy={busy} />
      {ids.length > 1 ? (
        <div className="si-toggle" role="group" aria-label="Website trong kế hoạch">{ids.map((id) => <button key={id} className={id === siteId ? 'on' : ''} onClick={() => setSite(id)}>{siteLabel(sites, id)}</button>)}</div>
      ) : <div className="muted small" data-field="plan-website">Website: {siteLabel(sites, siteId)}</div>}
      <PlanFlow key={siteId} transport={transport} plans={detail.plans} siteId={siteId} sites={sites} provider={provider} language={language} readOnly={readOnly} locked={gate.why}
        jobs={jobs} refreshJobs={refresh} reload={reload}
        extraActions={legacy ? (x) => <LegacyActions {...x} transport={transport} /> : null}
        handoff={() => (legacy
          ? <LegacyHandoff {...{ plan, info, transport, siteId, gate, run, busy, reload, onOpenProjects }} />
          : <StandaloneHandoff {...{ plan, transport, gate, run, busy, reload, onOpenProjects }} />)} />
      <PlanHistory plan={plan} info={info} />
    </section>
  );
}

/** Quarantine exists only for a plan of one website. */
function LegacyActions({ selected, bulk, off, transport }) {
  const list = selected.filter((i) => ['missing', 'review', 'approved'].includes(i.stage));
  return (
    <>
      <button data-act="bulk-quarantine" disabled={off || !list.length} title={list.length ? 'Không đề xuất lại bài này cho đến khi khôi phục ở Cách ly' : 'Chọn bài cần cách ly'} onClick={() => bulk('quarantine', list, (p) => transport.planQuarantine(p.planRef, p.refs, null), 'Đã cách ly ' + list.length + ' bài.')}>Cách ly{list.length ? ' (' + list.length + ')' : ''}</button>
    </>
  );
}

function StandaloneHandoff({ plan, transport, gate, run, busy, reload, onOpenProjects }) {
  const [projects, setProjects] = useState([]);
  const items = itemsOf([plan]);
  const ready = handoffGate(items);
  const n = countStages(items).approved;
  return (
    <>
      <div className="muted small">{n} Idea đã duyệt được chuyển sang Content Project tháng này. Kế hoạch lẻ chỉ dùng năng lực nhân sự còn lại sau kế hoạch tổng.</div>
      <div className="row">
        <button className="primary" data-act="standalone-deploy" disabled={!!busy || gate.locked || !ready.ok} title={gate.why || ready.why} onClick={() => run('deploy', async () => {
          const r = await transport.standaloneDeploy(plan.plan_ref);
          setProjects(r.project_ids || []);
          await reload();
          return r;
        }, (r) => 'Đã chuyển ' + (r.assigned || 0) + ' bài sang Content Project' + (r.skipped_for_capacity ? '; ' + r.skipped_for_capacity + ' bài chờ vì năng lực tháng này đã dành cho kế hoạch tổng.' : '.'))}>Chuyển sang Content Project</button>
        {projects.length > 0 && onOpenProjects && <button onClick={() => onOpenProjects(projects)}>Mở phần viết bài</button>}
        {!ready.ok && <span className="muted small" data-field="handoff-why">{ready.why}</span>}
      </div>
    </>
  );
}

function LegacyHandoff({ plan, info, transport, siteId, gate, run, busy, reload, onOpenProjects }) {
  const [month, setMonth] = useState(nextMonth());
  const [writers, setWriters] = useState([]);
  const [ids, setIds] = useState([]);
  const items = itemsOf([plan]);
  const ready = handoffGate(items);
  const n = countStages(items).approved;
  const publish = info && info.plan && info.plan.publish;
  const editable = ['candidates', 'ideas'].includes(plan.status);
  useEffect(() => { if (editable) transport.planDefaults(siteId).then((d) => { if (d && Array.isArray(d.writerIds)) setIds(d.writerIds); }).catch(() => {}); }, [siteId, editable]);
  useEffect(() => { if (editable) transport.planWriters(month).then((w) => setWriters(Array.isArray(w.writers) ? w.writers : (w.writers && w.writers.writers) || [])).catch(() => setWriters([])); }, [month, editable]);
  if (plan.status === 'cancelled') return <div className="muted">Kế hoạch bị hủy trước khi bàn giao.</div>;
  if (plan.status === 'completed') return <div className="stack"><div className="banner ok">Đã chuyển {countStages(items).handed} bài sang Content Project.</div>{onOpenProjects && <div><button onClick={() => (publish ? onOpenProjects(publish.execution_project_ids, publish.month) : onOpenProjects())}>Mở phần viết bài</button></div>}</div>;
  if (plan.status === 'publishing') {
    return (
      <div className="stack" data-panel="publishing">
        <div>Đã chuyển {publish ? publish.moved : '—'} bài, còn {publish ? publish.pending : '—'}.{publish && publish.last_error ? ' Lỗi gần nhất: ' + publish.last_error : ''}</div>
        <div><button data-act="resume-publish" disabled={!!busy || gate.locked || !publish} title={gate.why} onClick={() => run('resume', async () => { await transport.planPublish(plan.plan_ref, publish.month, publish.writer_ids); await reload(); }, 'Đã chuyển tiếp phần còn lại, không tạo trùng.')}>Chuyển tiếp phần còn lại</button></div>
      </div>
    );
  }
  const people = writers.map((w) => ({ id: Number(w.id ?? w.user_id), name: w.name || w.label || 'Nhân viên ' + (w.id ?? w.user_id), remaining: w.remaining }));
  const why = gate.why || ready.why || (ids.length ? '' : 'Chọn ít nhất một nhân viên');
  return (
    <div className="stack">
      <div className="muted small">{n} Idea đã duyệt được chuyển thành bài trong Content Project của tháng, chia cho nhân viên đã chọn. Sau khi chuyển không hủy kế hoạch được.</div>
      <label>Tháng <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} data-field="handoff-month" /></label>
      <div className="row wrap" data-field="handoff-staff">
        <span className="small">Nhân viên:</span>
        {people.map((w) => <label key={w.id} className="chip"><input type="checkbox" checked={ids.includes(w.id)} onChange={(e) => setIds(e.target.checked ? ids.concat([w.id]) : ids.filter((x) => x !== w.id))} />{w.name}{w.remaining != null ? ' · còn ' + w.remaining : ''}</label>)}
        {people.length === 0 && <span className="muted small">Không có nhân viên còn năng lực trong tháng này.</span>}
      </div>
      <div className="row">
        <button className="primary" data-act="handoff" disabled={!!busy || !!why} title={why} onClick={() => run('handoff', async () => { const r = await transport.planPublish(plan.plan_ref, month, ids); await reload(); return r; }, (r) => 'Đã chuyển ' + r.publish.moved + ' bài' + (r.publish.waiting_capacity ? ', ' + r.publish.waiting_capacity + ' bài chờ năng lực' : '') + (r.publish.pending ? ', còn ' + r.publish.pending + ' bài' : '') + '.')}>Chuyển sang Content Project{n ? ' (' + n + ' bài)' : ''}</button>
        {why && <span className="muted small" data-field="handoff-why">{why}</span>}
      </div>
    </div>
  );
}

/** What happened to the plan, and the same articles in earlier plans. */
function PlanHistory({ plan, info }) {
  const history = (info && info.history) || {};
  const names = new Map((plan.items || []).map((it) => [it.ref, (it.proposal && it.proposal.title) || (it.original && (it.original.title || it.original.phrase)) || it.ref]));
  const rows = Object.entries(history).flatMap(([ref, list]) => list.map((h) => ({ ref, ...h })));
  const events = [['Tạo kế hoạch', plan.created_at], ['Bàn giao xong', plan.completed_at], ['Hủy kế hoạch', plan.cancelled_at]].filter(([, at]) => at);
  return (
    <details data-panel="plan-history" open={['cancelled', 'completed'].includes(plan.status)}>
      <summary>Lịch sử kế hoạch</summary>
      <ul className="small">{events.map(([label, at]) => <li key={label}>{label}: {fmtTime(at)}</li>)}</ul>
      {info && info.failed && <div className="muted small">Không đọc được lịch sử các bài ở kế hoạch khác.</div>}
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="dt"><thead><tr><th>Bài</th><th>Từng ở kế hoạch</th><th>Đề xuất khi đó</th><th>Lúc</th></tr></thead>
            <tbody>{rows.slice(0, 200).map((h, i) => <tr key={i}><td>{names.get(h.ref) || h.ref}</td><td className="small">{h.plan_ref} · {(STATUS[h.plan_status] || [h.plan_status])[0]}</td><td className="small">{h.title || '—'}</td><td className="small">{fmtTime(h.at)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {info && !info.failed && rows.length === 0 && <div className="muted small">Các bài này chưa từng nằm trong kế hoạch khác.</div>}
    </details>
  );
}

/** Kho Idea: seeds collected by hand. Chosen seeds become a new single plan and continue in the same three steps. */
function IdeaWarehouse({ target, gate, transport, sites, busy, run, language, onCreated }) {
  const [site, setSite] = useState('');
  const [ideas, setIdeas] = useState(null);
  const [kw, setKw] = useState('');
  const [hits, setHits] = useState([]);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState([]);
  const [title, setTitle] = useState('');
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef(null);
  const reading = useRef('');
  reading.current = site;
  // Opened by an order or another screen: this store, its website and its filter.
  useEffect(() => {
    if (!target) return;
    setOpen(true);
    setQ(target.q);
    setPicked([]); // never keep a tick on a row the filter hides
    if (target.siteId) setSite(String(target.siteId));
    if (box.current) box.current.scrollIntoView({ block: 'start' });
  }, [target]);
  useEffect(() => { if (!site && sites[0]) setSite(String(sites[0].id)); }, [sites, site]);
  const loadIdeas = useCallback(async () => { if (!site) return null; const r = await transport.ideas(Number(site)); if (reading.current === site) setIdeas(r); return r; }, [transport, site]);
  useEffect(() => { setIdeas(null); setPicked([]); setHits([]); loadIdeas().catch(() => { if (reading.current === site) setIdeas({ available: false }); }); }, [loadIdeas]);
  // Saved or taken back through the command dock. Ticks are row numbers, so they go when rows go.
  useEffect(() => {
    const on = (e) => { if (String(e.detail.siteId) !== String(site)) return; if (e.detail.removed) setPicked([]); loadIdeas().catch(() => {}); };
    window.addEventListener('ideas:changed', on);
    return () => window.removeEventListener('ideas:changed', on);
  }, [loadIdeas, site]);
  const rows = (ideas && ideas.items) || [];
  const chosen = () => picked.map((i) => rows[i]).filter(Boolean);
  const words = q.trim().toLowerCase();
  const found = rows.map((idea, at) => ({ idea, at })).filter((r) => !words || [r.idea.seed_text, ...(r.idea.dna || [])].join(' ').toLowerCase().includes(words));
  const shown = found.slice(0, 60);
  useScreenContext('content-projects:ideas', ideasScreen({ open, site, sites, q: q.trim(), rows: shown, total: found.length, picked: chosen(), typed: text.trim() || title.trim() }));
  const why = gate.why || (picked.length === 0 ? 'Chọn Idea' : !title.trim() ? 'Nhập tên kế hoạch' : '');

  return (
    <details className="card" data-panel="idea-warehouse" ref={box} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Kho Idea · ghi lại ý tưởng và tạo kế hoạch từ ý tưởng đã chọn</summary>
      <div className="stack">
        <div className="si-toggle" role="group" aria-label="Website của Kho Idea">
          {sites.map((s) => <button key={s.id} className={String(s.id) === String(site) ? 'on' : ''} onClick={() => setSite(String(s.id))}>{s.domain}</button>)}
        </div>
        <div className="row">
          <input placeholder="Tìm keyword" value={kw} onChange={(e) => setKw(e.target.value)} />
          <button disabled={!site || !!busy} onClick={() => run('kw', async () => { const r = await transport.keywordSearch(Number(site), kw); setHits(r.items || []); return r; })}>Tìm keyword</button>
          <input placeholder="Ý tưởng tự ghi" value={text} onChange={(e) => setText(e.target.value)} />
          <button disabled={!site || !text.trim() || !!busy} title={text.trim() ? '' : 'Nhập ý tưởng'} onClick={() => run('idea', async () => { await transport.addIdeas(Number(site), [{ seed_text: text.trim() }]); setText(''); await loadIdeas(); }, 'Đã thêm Idea.')}>Thêm Idea</button>
        </div>
        {hits.length > 0 && <div className="row wrap">{hits.slice(0, 30).map((k) => <button key={k.object_id} className="chip" disabled={!!busy} title="Thêm vào Kho Idea" onClick={() => run('intake', async () => { await transport.ideasIntake(Number(site), [{ keyword_id: k.object_id, phrase: k.phrase }]); await loadIdeas(); }, 'Đã thêm keyword vào Kho Idea.')}>+ {k.phrase}</button>)}</div>}
        {!ideas ? <div className="muted">Đang tải…</div> : ideas.available === false ? <div className="muted">Kho Idea chưa sẵn sàng.</div> : (
          <div className="stack">
            {rows.length === 0 && <div className="muted">Kho Idea của website này trống.</div>}
            {rows.length > 0 && <div className="row"><input type="search" className="inline" placeholder="Lọc ý tưởng" aria-label="Lọc ý tưởng" value={q} data-field="ideas-filter" onChange={(e) => { setQ(e.target.value); setPicked([]); }} />{(words || found.length > shown.length) && <span className="muted small">Đang hiện {shown.length} trên {rows.length} ý tưởng</span>}</div>}
            {rows.length > 0 && found.length === 0 && <div className="muted">Không có ý tưởng nào khớp bộ lọc.</div>}
            {shown.length > 0 && <label><input type="checkbox" checked={picked.length === shown.length} onChange={(e) => setPicked(e.target.checked ? shown.map((r) => r.at) : [])} /> Chọn tất cả</label>}
            {shown.map(({ idea, at: idx }) => (
              <label key={idx}>
                <input type="checkbox" checked={picked.includes(idx)} onChange={(e) => setPicked(e.target.checked ? picked.concat([idx]) : picked.filter((x) => x !== idx))} />
                {idx + 1}. {idea.seed_text}{(idea.dna || []).length ? <span className="muted small"> · {(idea.dna || []).join(', ')}</span> : null}
              </label>
            ))}
          </div>
        )}
        <div className="row">
          <input placeholder="Tên kế hoạch" value={title} onChange={(e) => setTitle(e.target.value)} data-field="standalone-title" />
          <button className="primary" data-act="standalone-create" disabled={!!busy || gate.locked || !!why} title={why} onClick={() => run('create', async () => {
            const p = await transport.createPlan({ standalone: true, plan_group: 'new', title: title.trim(), site_ids: [Number(site)], data_language: language(Number(site)) });
            try { await transport.ideasGenerate({ plan_ref: p.plan_ref, target_site_id: Number(site), site_id: Number(site), ideas: chosen(), write: true }); } catch (e) { await transport.planCancel(p.plan_ref).catch(() => {}); throw e; }
            setPicked([]); setTitle('');
            await onCreated(p.plan_ref);
            return p;
          }, 'Đã tạo kế hoạch từ Kho Idea.')}>Tạo kế hoạch{picked.length ? ' từ ' + picked.length + ' Idea' : ''}</button>
        </div>
      </div>
    </details>
  );
}
