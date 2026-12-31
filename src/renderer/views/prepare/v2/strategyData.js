import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap, useAction, useResource, useResources, useStore } from './data';
import { directionRows } from '../../industry/groupDirectionRows';
import { providerProblem } from '../../../providerChoice.mjs';
import { clusterDirectionsConfirmed, topicFlow, initialConditions } from './model.mjs';
import { allTopics, groupCatalog, nextTask, siteRows } from './strategyModel.mjs';
import { strategyService as svc } from './strategyService';
import { useTopicRun } from './Expansion';

/** Data and actions of Chiến lược chủ đề. The screens only show what these return. */

const byId = (entries, prefix) => Object.fromEntries(Object.entries(entries).map(([k, e]) => [k.slice(prefix.length), e]));

/** The strategies of all websites of the cluster: one read per website, each on its own, reused by every screen. */
export function useStrategyCluster(ctx) {
  const store = useStore();
  const { cluster, ws } = ctx;
  const sites = cluster ? cluster.sites : ws.rows;
  const strategies = useResources(sites.map((s) => ({ key: `fnd:strategy:${s.site_id}`, load: () => svc.strategy(s.site_id) })));
  const statuses = useResources(sites.map((s) => ({ key: `fnd:status:${s.site_id}`, load: () => svc.status(s.site_id) })));
  const sum = useResource(cluster ? `ind:summary:${cluster.key}` : null, () => unwrap(api.industry.summary(cluster.key)));
  const base = useMemo(() => {
    const st = byId(statuses, 'fnd:status:');
    const dirs = sum.data && Array.isArray(sum.data.sites) ? directionRows(sum.data.sites) : [];
    const rows = siteRows({ sites, strategies: byId(strategies, 'fnd:strategy:'), statuses: st, directions: Object.fromEntries(dirs.map((d) => [d.site_id, d])) });
    const catalog = groupCatalog(Object.values(st).map((e) => e && e.data));
    return { rows, catalog, dirs: new Map(dirs.map((d) => [d.site_id, d])), topics: allTopics(rows, catalog) };
  }, [sites, strategies, statuses, sum.data]);
  // null = not known yet; an action that needs it stays closed until it is.
  const directionsOk = cluster ? clusterDirectionsConfirmed(cluster) : ctx.sources.clusters.data == null ? null : true;
  const next = useMemo(() => nextTask(base.rows, directionsOk), [base, directionsOk]);
  const retry = useCallback((siteId) => { for (const k of [`fnd:strategy:${siteId}`, `fnd:status:${siteId}`]) if ((store.entry(k) || {}).status === 'error') store.load(k, null, true); }, [store]);
  return { ...base, next, directionsOk, retry };
}

/** The website of a screen with the state of its two reads: an approval needs both to be the latest. */
export function useSiteReads(siteId) {
  const st = useResource(siteId != null ? `fnd:status:${siteId}` : null, () => svc.status(siteId));
  const strat = useResource(siteId != null ? `fnd:strategy:${siteId}` : null, () => svc.strategy(siteId));
  return { st, strat, fresh: st.status === 'ready' && strat.status === 'ready' };
}

/** A change on one website: runs it, then reads that website again. The other websites are not read again. */
export function useSiteAction() {
  const act = useAction();
  const store = useStore();
  const run = (name, siteId, fn, ok) => act.run(name, async () => { const r = await fn(); store.invalidateSite(siteId); return r ?? true; }, ok);
  return { ...act, run };
}

/** SEO-OPS checks the exchanges as they are listed now: refusals, directions, keywords. Nothing is written. */
export function useSwapCheck(request) {
  const store = useStore();
  const key = request ? JSON.stringify(request) : '';
  const [state, setState] = useState({ key: '' });
  const [round, setRound] = useState(0);
  // Asked again after the websites are read again: a refusal is usually about something that changed on SEO-OPS.
  const retry = useCallback(async () => {
    setState({ key: '' });
    await Promise.all((key ? JSON.parse(key).versions : []).map((v) => store.load(`fnd:strategy:${v.site_id}`, null, true)));
    setRound((n) => n + 1);
  }, [key, store]);
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    // Several exchanges in a row ask once, for the last list.
    const t = setTimeout(() => svc.swapCheck(JSON.parse(key)).then(
      (data) => { if (live) setState({ key, status: 'ready', data }); },
      (e) => { if (live) setState({ key, status: 'error', message: String((e && e.message) || e) }); },
    ), 250);
    return () => { live = false; clearTimeout(t); };
  }, [key, round]);
  // An answer about another list is never used for this one.
  return useMemo(() => ({ ...(key && state.key === key ? state : { status: key ? 'loading' : 'idle' }), retry }), [key, state, retry]);
}

/** One save for all websites. Whatever the answer, every website of the request is read again. */
export function useSwapSave() {
  const act = useAction();
  const store = useStore();
  const run = (request) => act.run('swap', async () => { try { return await svc.swap(request); } finally { for (const v of request.versions) store.invalidateSite(v.site_id); } });
  return { ...act, run };
}

const immutable = (siteId, version) => `stv:${siteId}:${version}`;
export const useVersion = (siteId, version) => useResource(version ? immutable(siteId, version) : null, () => svc.version(siteId, version));
export const useSiteContext = (siteId, on = true) => useResource(on ? `fnd:overview:${siteId}` : null, () => svc.siteContext(siteId));

/** Why the Agent cannot be asked now (no provider chosen, not connected…), or null. */
export const agentIssue = (ctx) => providerProblem({ provider: ctx.provider, providers: ctx.providers });
const kindOf = (ctx) => { const p = (ctx.providers || []).find((x) => x.id === ctx.provider); return (p && (p.kind || p.providerKind)) || 'acp'; };

/** A task of the Agent whose state lives outside the screen: found again on return, stopped only when asked. */
export function useAgentTask(siteId, kind, onDone) {
  const [state, setState] = useState(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    let live = true;
    let was = false;
    const take = (s) => { const now = !!(s && s.status === 'running'); setState(s || null); if (was && !now && done.current) done.current(s); was = now; };
    setState(null);
    svc.task(siteId, kind).then((s) => { if (live) take(s); }).catch(() => {});
    const off = svc.onTask(siteId, kind, take);
    return () => { live = false; if (typeof off === 'function') off(); };
  }, [siteId, kind]);
  return state;
}

export function useRedraft(ctx, siteId) {
  const store = useStore();
  const act = useAction();
  const task = useAgentTask(siteId, 'redraft', () => store.invalidateSite(siteId));
  const running = act.busy === 'redraft' || !!(task && task.status === 'running');
  return {
    running, issue: agentIssue(ctx), note: (task && task.note) || '',
    error: running ? null : (task && task.status === 'failed' && task.error) || act.error, done: !running && !!task && task.status === 'done',
    start: (note) => act.run('redraft', async () => { await svc.redraft({ siteId, dataLanguage: ctx.dataLanguage, provider: ctx.provider, note }); store.invalidateSite(siteId); }),
    stop: () => svc.cancelTask(siteId, 'redraft').catch(() => {}),
  };
}

/** Topics for a goal the user wrote. Nothing is saved until one is added. */
export function useGoalProposals(ctx, siteId) {
  const store = useStore();
  const act = useAction();
  const [handled, setHandled] = useState({});
  const task = useAgentTask(siteId, 'directions');
  const running = act.busy === 'goal' || !!(task && task.status === 'running');
  const result = (!running && task && task.status === 'done' && task.result) || null;
  useEffect(() => { setHandled({}); }, [task && task.startedAt]);
  return {
    running, handled, goal: (task && task.goal) || '', busy: act.busy, error: running ? null : (task && task.status === 'failed' && task.error) || act.error,
    proposals: result ? result.proposals || [] : null,
    start: (goal) => act.run('goal', () => svc.proposeForGoal({ siteId, dataLanguage: ctx.dataLanguage, provider: ctx.provider, goal })),
    stop: () => svc.cancelTask(siteId, 'directions').catch(() => {}),
    skip: (i) => setHandled((h) => ({ ...h, [i]: 'Đã bỏ qua' })),
    add: async (i, p) => { const r = await act.run(`add-${i}`, async () => { await svc.addProposal(siteId, p, { provider: ctx.provider, conversationId: result.conversationId }); store.invalidateSite(siteId); return true; }); if (r) setHandled((h) => ({ ...h, [i]: 'Đã thêm vào chiến lược' })); },
  };
}

/** The first topics of a website: conditions, the Agent's run and the saved draft. */
export function useFirstTopics(ctx, siteId, status) {
  const act = useSiteAction();
  const store = useStore();
  const run = useTopicRun(siteId, () => store.invalidateSite(siteId));
  const si = (status && status.strategy_init) || {};
  const cond = initialConditions(status, ctx.cluster);
  const saved = ((si.draft && si.draft.directions) || []).filter((d) => d && d.name);
  const flow = topicFlow({ mode: 'initial', ready: cond.canStart, proposals: saved.length, applied: si.state === 'confirmed', run });
  const req = { siteId, dataLanguage: ctx.dataLanguage, provider: ctx.provider, providerKind: kindOf(ctx) };
  const conversation = run && (run.lastConversationId || run.conversationId);
  return {
    act, cond, flow, saved, si, issue: agentIssue(ctx), confirmed: si.state === 'confirmed',
    canRecover: flow.failed && !!(conversation || (run && run.pendingPersist)),
    proposeAll: () => act.run('propose', siteId, () => svc.proposeFirst(req), 'Agent đã đề xuất xong. Chủ đề chỉ được dùng sau khi bạn duyệt.'),
    // One topic comes back to the screen; it is kept only when the draft is saved.
    proposeOne: (current) => act.run('one', siteId, () => svc.proposeFirst({ ...req, extra: true, current })),
    replaceOne: (i, current) => act.run(`replace-${i}`, siteId, () => svc.proposeFirst({ ...req, replaceIndex: i, current })),
    recover: () => act.run('recover', siteId, () => svc.recoverFirst({ ...req, conversationId: conversation || null }), 'Đã lấy lại kết quả của lượt trước. Chưa duyệt.'),
    save: (payload) => act.run('save', siteId, () => svc.saveFirst(siteId, payload), 'Đã lưu bản nháp.'),
    approve: (payload) => act.run('approve', siteId, () => svc.approveFirst(siteId, payload)),
  };
}

export { svc };
