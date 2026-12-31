import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { LoadState } from '../../views/prepare/v2/ui';
import { Notice } from '../../views/prepare/v2/industryUi';
import { useAction } from '../../views/prepare/v2/data';
import { useIdeaJobs } from '../PlanFlow';
import { childRefs } from '../plan-flow.mjs';
import { errText, siteLabel } from '../shared';
import { PHASE, WITH_WORK_PLAN, monthsOf, periodText, prepareBlocked, readOnlyWhy, todoList } from './planModel.mjs';
import { analysisRuns } from './runs.mjs';
import { ActionState, Link } from './parts';
import { PlanModule } from './PlanOverview';
import { ItemsModule } from './PlanItems';
import { HandoffModule } from './PlanHandoff';
import { StaffModule } from './PlanStaff';
import { SeoModule } from './PlanSeo';
import { HistoryModule } from './PlanHistory';
import '../../views/prepare/v2/prepare-v2.css';
import '../../views/prepare/v2/industry.css';
import '../../views/prepare/v2/research.css';
import { useScreenContext } from '../../command/screenContext.mjs';
import { planningScreen } from '../../command/screens.mjs';
import './planning-v2.css';

/**
 * Planning in the Native Manager, built like Prepare: one row of tabs, each tab is one overview, and an overview opens at
 * most one detail screen with "Quay lại". The plan, its articles and the staff draft are read together, so no tab can
 * show an older state than another. SEO-OPS owns every state; this only shows it and sends what the Manager decides.
 */
const TABS = [['plan', 'Tổng quan', PlanModule], ['items', 'Bài và Idea', ItemsModule], ['handoff', 'Giao bài', HandoffModule], ['staff', 'Nhân sự', StaffModule], ['seo', 'Hiệu quả SEO', SeoModule], ['history', 'Lịch sử', HistoryModule]];
const ADVANCE_MS = 3500;

/** Reads of one plan: board → its articles and staff draft. `reload` keeps what is on screen meanwhile. */
function usePlan(transport, openRef, month) {
  const [state, setState] = useState({ status: 'loading', board: null, plans: null, workPlan: null, workError: '', message: '' });
  const seq = useRef(0);
  const apply = useCallback(async (board) => {
    const mine = ++seq.current;
    const ref = board.session && board.session.session_ref;
    const [p, w] = await Promise.allSettled([
      Promise.all(ref ? childRefs(board).map((r) => transport.planShow(r)) : []),
      ref && WITH_WORK_PLAN.includes(board.phase) ? transport.sessionWorkPlan(ref, month || undefined) : Promise.resolve(null),
    ]);
    if (mine !== seq.current) return board;
    // Articles that could not be read are "not read", never an empty plan.
    setState({ status: p.status === 'fulfilled' ? 'ready' : 'error', board, plans: p.status === 'fulfilled' ? p.value : null, workPlan: w.status === 'fulfilled' ? w.value : null, workError: w.status === 'fulfilled' ? '' : errText(w.reason), message: p.status === 'fulfilled' ? '' : errText(p.reason), kind: p.status === 'fulfilled' ? null : p.reason && p.reason.kind });
    return board;
  }, [transport, month]);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const board = await transport.sessionBoard(openRef || undefined);
      return mine === seq.current ? await apply(board) : board; // a newer read is on its way
    } catch (e) {
      if (mine === seq.current) setState((s) => ({ ...s, status: 'error', message: errText(e), kind: e && e.kind }));
      return null;
    }
  }, [transport, openRef, apply]);
  useEffect(() => { reload(); }, [reload]);
  const patch = useCallback((p) => setState((s) => ({ ...s, ...p })), []);
  return { ...state, apply, reload, patch };
}

/** Moves a plan that is being analysed: the server runs its own short steps, the Agent step runs here once. */
function useAnalysis({ plan, transport, provider, dataLanguage, blocked, onDone }) {
  useSyncExternalStore(analysisRuns.subscribe, analysisRuns.version);
  const board = plan.board;
  const ref = board && board.phase === 'analyzing' && board.session ? board.session.session_ref : null;
  const wf = (board && board.workflow) || {};
  const run = ref ? analysisRuns.get(ref) : null;
  const [pollError, setPollError] = useState('');
  const [tries, setTries] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;
  const idle = !ref || blocked || wf.needs_agent || wf.failed || wf.blocked || (run && run.running);
  useEffect(() => {
    if (idle) return undefined;
    let stop = false;
    const t = setTimeout(async () => {
      try {
        const next = await transport.sessionAdvance(ref);
        if (stop) return;
        setPollError('');
        if (next.phase === 'analyzing') plan.patch({ board: next }); else { await plan.apply(next); done.current(next); }
      } catch (e) { if (!stop) { setPollError(errText(e)); setTries((n) => n + 1); } }
    }, ADVANCE_MS);
    return () => { stop = true; clearTimeout(t); };
  }, [idle, ref, board, tries, transport]); // eslint-disable-line react-hooks/exhaustive-deps
  const start = useCallback(async () => {
    const out = await analysisRuns.run(ref, async () => {
      const r = await transport.sessionAnalyze({ provider, sessionRef: ref, dataLanguage });
      const board = r && r.board ? await plan.apply(r.board) : await plan.reload();
      return { board };
    });
    if (!out) await plan.reload(); else if (out.board) done.current(out.board);
  }, [ref, transport, provider, dataLanguage, plan.apply, plan.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const due = !!ref && !blocked && !!wf.needs_agent && !!provider && !run;
  useEffect(() => { if (due) start(); }, [due]); // eslint-disable-line react-hooks/exhaustive-deps
  return { run, pollError, start };
}

/** What Google reported (heavy): read when a screen needs it, then kept until something changes it. */
function useGsc(transport, month) {
  const [state, setState] = useState({ status: 'idle', data: null, message: '' });
  const busy = useRef(false);
  const load = useCallback(async () => {
    busy.current = true;
    setState((s) => ({ ...s, status: s.data ? 'ready' : 'loading' }));
    try { const o = await transport.overview(null, month); setState({ status: 'ready', data: o.gsc || {}, message: '' }); } catch (e) { setState((s) => ({ ...s, status: 'error', message: errText(e), kind: e && e.kind })); } finally { busy.current = false; }
  }, [transport, month]);
  const need = useCallback(() => { if (!busy.current) load(); }, [load]);
  return { ...state, load, need };
}

export function PlanningShell({ transport, language, provider, providers, dataLanguage, onOpenProjects, onGoPrepare }) {
  const [nav, setNav] = useState({ tab: 'plan', screen: 'main', params: {} });
  const [openRef, setOpenRef] = useState('');
  const [month, setMonth] = useState('');
  const [picked, setPicked] = useState([]); // articles chosen in Bài và Idea for the hand-over
  const [boot, setBoot] = useState({ status: 'loading' });
  const plan = usePlan(transport, openRef, month);
  const { board, plans, workPlan } = plan;
  const act = useAction();
  const gsc = useGsc(transport, (board && board.capacity && board.capacity.month) || new Date().toISOString().slice(0, 7));

  const loadSites = useCallback(async () => {
    setBoot({ status: 'loading' });
    try { setBoot({ status: 'ready', data: await transport.bootstrap(null) }); } catch (e) { setBoot({ status: 'error', message: errText(e), kind: e && e.kind }); }
  }, [transport]);
  useEffect(() => { loadSites(); }, [loadSites]);

  const go = useCallback((tab, screen = 'main', params = {}) => { act.setError(null); act.setNotice(null); setNav({ tab, screen, params }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const open = useCallback((ref) => { setPicked([]); setMonth(''); plan.patch({ status: 'loading', board: null, plans: null, workPlan: null, message: '' }); setOpenRef(ref || ''); if ((ref || '') === openRef) plan.reload(); }, [openRef, plan.patch, plan.reload]);

  // Same deep link as Prepare, for other screens and the E2E.
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const onGo = (e) => { const d = (e && e.detail) || {}; if (TABS.some(([k]) => k === d.tab)) goRef.current(d.tab, d.screen || 'main', d.params || {}); };
    window.addEventListener('planning:go', onGo);
    return () => window.removeEventListener('planning:go', onGo);
  }, []);

  const blocked = prepareBlocked(board);
  const readOnly = readOnlyWhy(board);
  const analysis = useAnalysis({ plan, transport, provider, dataLanguage, blocked: blocked || !!readOnly, onDone: (b) => { if (b.phase === 'review') act.setNotice('Agent đã phân tích xong. Xem kế hoạch rồi duyệt.'); } });
  const { jobs, refresh: refreshJobs } = useIdeaJobs(transport, plan.reload);
  const sites = (boot.data && boot.data.sites) || [];
  const session = board && board.session;
  const months = useMemo(() => monthsOf(session), [session]);
  const todo = useMemo(() => (readOnly ? [] : todoList({ board, plans, workPlan })), [readOnly, board, plans, workPlan]);

  const ctx = {
    transport, language, provider, providers, onOpenProjects, onGoPrepare, sites, siteName: (id) => siteLabel(sites, id),
    ...plan, session, months, month: (workPlan && workPlan.month) || month || months[0] || '', setMonth: (m) => { setPicked([]); setMonth(m); },
    readOnly, blocked, locked: !readOnly && blocked ? 'Prepare chưa hoàn tất ở mọi website nên chưa tạo, duyệt hay giao được.' : '',
    todo, analysis, jobs, refreshJobs, gsc, act, nav, go, back: () => go(nav.tab), open, openRef, picked, setPicked,
  };
  useScreenContext('planning', planningScreen({ nav, session, month: ctx.month, sites }));
  const Module = (TABS.find(([k]) => k === nav.tab) || TABS[0])[2];
  const openPlans = (board && board.open_sessions) || [];
  const listed = !session || openPlans.some((s) => s.session_ref === session.session_ref);
  const off = boot.data && boot.data.feature && boot.data.feature.enabled === false;
  // Nhân sự, Hiệu quả SEO and Lịch sử do not need the plan; only their own reads can stop them.
  const needsPlan = ['plan', 'items', 'handoff'].includes(nav.tab);
  const wait = boot.status !== 'ready' ? { ...boot, reload: loadSites, what: 'danh sách website' } : needsPlan && !board ? { ...plan, reload: plan.reload, what: 'kế hoạch' } : null;

  return (
    <div className="p2 pn" data-view="planning" data-planning="v2" data-phase={(board && board.phase) || ''}>
      <div className="p2-header">
        <h1>Planning</h1>
        <div className="p2-tabs" role="tablist">
          {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={nav.tab === k} className={'p2-tab' + (nav.tab === k ? ' on' : '')} onClick={() => go(k)} data-tab={k}>{label}</button>)}
        </div>
        <div className="p2-scope">
          {openPlans.length > 1 || !listed ? (
            <select className="p2-select" aria-label="Kế hoạch" value={(session && session.session_ref) || ''} onChange={(e) => open(e.target.value)} data-field="open-plan">
              {!listed && <option value={session.session_ref}>Tháng {periodText(session)} · {(PHASE[board.phase] || PHASE.legacy)[0]}</option>}
              {openPlans.map((s) => <option key={s.session_ref} value={s.session_ref}>Tháng {periodText(s)} · {(PHASE[s.phase] || PHASE.legacy)[0]}</option>)}
            </select>
          ) : sites.length ? 'Toàn cụm · ' + sites.length + ' website' : ''}
        </div>
      </div>
      <div className="p2-body" data-pn-tab={nav.tab} data-pn-screen={nav.screen}>
        {off ? <Notice tone="warn" testId="disabled" title="Planning đang tắt trên máy chủ" text="Bật lại trong cấu hình SEO-OPS để dùng." /> : wait ? <LoadState state={wait} what={wait.what} onRetry={wait.reload} testId="plan" /> : (
          <>
            {needsPlan && plan.status === 'error' && <Notice tone="err" testId="stale" title="Chưa đọc được dữ liệu mới nhất" text={plan.message}><Link onClick={plan.reload} act="reload">Thử lại</Link></Notice>}
            <ActionState act={act} />
            <Module key={nav.tab + ':' + ((session && session.session_ref) || '')} ctx={ctx} />
          </>
        )}
      </div>
    </div>
  );
}
