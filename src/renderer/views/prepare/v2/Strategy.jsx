import React, { useEffect, useMemo } from 'react';
import { LoadState } from './ui';
import { setView, toTop, useView } from './industryUi';
import './industry.css';
import './research.css';
import './strategy.css';
import { WEBSITE_STRATEGY_CRITERIA } from '../../../../shared/website-strategy.js';
import { buildMasterStrategyExport, masterStrategyToMarkdown } from '../../../../shared/master-strategy-presentation.js';
import { StrategyOverview } from './StrategyOverview';
import { StrategySwap } from './StrategySwap';
import { SWAP_VIEW, replaySwaps, swapRequest } from './swapModel.mjs';
import { LIST_VIEW, StrategyTopics } from './StrategyTopics';
import { StrategyEdit, StrategyReview, StrategySite } from './StrategySite';
import { StrategyExpand, StrategyFirst } from './StrategyFirst';
import { inUse, topicKey } from './strategyModel.mjs';
import { agentIssue, svc, useFirstTopics, useGoalProposals, useRedraft, useSiteAction, useSiteContext, useSiteReads, useStrategyCluster, useSwapCheck, useSwapSave, useVersion } from './strategyData';
import { useExpansion } from './Expansion';
import { api, unwrap } from './data';

/**
 * Chiến lược chủ đề of the whole cluster: Tổng quan → one screen → Quay lại.
 *   main (overview) · list (topics of all websites) · site (one website: strategy, ratio, versions) · compare (approve a
 *   draft) · edit (write a draft) · initial (first topics) · expand (more topics) · swap (topics that exchange websites).
 * This file reads, writes and moves between screens; the screens only show what they are given.
 */

const MODULE = 'master-strategy';
const labels = Object.fromEntries(WEBSITE_STRATEGY_CRITERIA.map((c) => [c.id, c.label]));

export function StrategyModule({ ctx }) {
  const { nav, cluster, go } = ctx;
  const model = useStrategyCluster(ctx);
  const act = useSiteAction();
  const scope = cluster ? cluster.key : 'all';
  const id = (screen) => `${scope}:st-${screen}`;
  // Exchanges not approved yet stay while other screens are open.
  const [swapView] = useView(id('swap'), SWAP_VIEW);
  // Links from the rest of the app name a website: "main" with one opens that website, as it always did.
  const siteId = nav.params.siteId != null ? Number(nav.params.siteId) : null;
  const screen = nav.screen === 'main' ? (siteId != null ? 'site' : 'main') : nav.screen === 'compare' && nav.params.history ? 'site' : nav.screen;
  const row = siteId != null ? model.rows.find((r) => r.siteId === siteId) : model.rows.find((r) => r.siteId === Number(ctx.siteId)) || model.rows[0];

  const closeDraft = (r) => act.run('close', r.siteId, () => svc.closeDraft(r.siteId, r.draft.version), `Đã đóng bản nháp v${r.draft.version} của ${r.domain}. Bản đang dùng không đổi.`);
  const home = (flash = null) => go(MODULE, 'main', flash ? { flash } : {});
  // Quay lại goes to the screen the user came from. Opening the screen one came from is going back, so the way back
  // never grows into a chain of screens.
  const prev = nav.params.prev || null;
  const back = () => (prev ? go(MODULE, prev.screen, prev.params) : home());
  const visit = (to, params = {}) => {
    if (prev && prev.screen === to && (prev.params.siteId ?? null) === (params.siteId ?? null)) { back(); return; }
    const { flash, ...here } = nav.params;
    if (params.siteId != null) toTop(id(`${to}:${params.siteId}`));
    go(MODULE, to, { ...params, prev: { screen: nav.screen, params: here } });
  };
  const openList = (v = {}) => { setView(id('list'), { ...LIST_VIEW, ...v, siteId: v.siteId || '', page: v.sel ? null : 1 }); visit('list'); };
  const openSite = (r, to = 'site') => visit(to, { siteId: r.siteId });
  const domainOf = (x) => (model.rows.find((r) => r.siteId === Number(x)) || {}).domain || 'chiến lược website';
  const label = !prev || (prev.screen === 'main' && prev.params.siteId == null) ? 'Tổng quan' : { list: 'danh sách chủ đề', compare: 'so sánh', edit: 'bản nháp', swap: 'hoán đổi chủ đề', initial: 'chủ đề đầu tiên', expand: 'mở rộng chủ đề' }[prev.screen] || domainOf(prev.params.siteId);
  // A message belongs to the screen it was shown on.
  useEffect(() => { act.setError(null); act.setNotice(null); }, [screen, siteId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!model.rows.length) return <div className="ik-sheet" data-st-screen="empty"><div className="ik-empty"><b>Chưa có website nào</b><span>Thêm website vào nhóm ở Kiến thức ngành trước, sau đó quay lại đây.</span></div></div>;
  if (screen === 'main') return <StrategyOverview ctx={ctx} model={model} viewId={id('main')} flash={nav.params.flash} open={openList} openSite={openSite} onRetry={model.retry} act={act} onCloseDraft={closeDraft} onSwap={() => visit('swap')} swaps={swapView.swaps.length} />;
  if (screen === 'swap') return <Swap key={scope} {...{ ctx, model, act, back, label, closeDraft, openSite, home }} viewId={id('swap')} />;
  if (screen === 'list') {
    return <StrategyTopics ctx={ctx} model={model} viewId={id('list')} act={act} backLabel={label} onBack={back} openSite={openSite}
      onSave={(t, d) => act.run('topic', t.siteId, () => svc.topic(t.siteId, 'update', { ...d, id: t.d.id }))}
      onToggle={(t) => act.run('topic', t.siteId, () => svc.topic(t.siteId, t.kind === 'active' ? 'pause' : 'resume', { id: t.d.id }))}
      onAdd={async (site, d) => { const r = await act.run('topic', site, () => svc.topic(site, 'add', d)); const t = r && inUse(r.active || r).find((x) => x.name === d.name.trim()); return r ? { uid: t ? `${site}/active/${topicKey(t)}` : null } : null; }} />;
  }
  if (!row) return <div className="ik-sheet"><div className="ik-empty"><b>Website này không thuộc nhóm đang xem</b><span>Chọn nhóm website khác ở góc phải trên.</span><div className="ik-actions rs-start"><button type="button" className="p2-btn" onClick={() => home()}>Về tổng quan</button></div></div></div>;
  if (row.load) return <LoadState state={row.load === 'error' ? { status: 'error', message: row.message, kind: row.kind } : { status: 'loading' }} what={`chiến lược của ${row.domain}`} onRetry={() => model.retry(row.siteId)} testId="strategy" />;
  return <SiteScreen key={`${row.siteId}:${screen}`} {...{ ctx, model, row, screen, act, id, openList, openSite, home, back, label, closeDraft }} />;
}

/** Topics that exchange websites: the list is played over what was read, checked by SEO-OPS and approved in one save. */
function Swap({ ctx, model, act, back, label, closeDraft, openSite, home, viewId }) {
  const [view, set] = useView(viewId, SWAP_VIEW);
  const plan = useMemo(() => replaySwaps(model.rows, view.swaps), [model.rows, view.swaps]);
  const request = useMemo(() => swapRequest(plan), [plan]);
  const check = useSwapCheck(request);
  const save = useSwapSave();
  const approve = async () => {
    const r = await save.run(request);
    if (!r) return;
    set({ swaps: [], scroll: 0 });
    const domain = (id) => (model.rows.find((x) => x.siteId === Number(id)) || {}).domain;
    home(r.unchanged ? 'Không có chủ đề nào đổi website nên không tạo phiên bản mới.' : `Đã hoán đổi ${r.moves.length} chủ đề. ${Object.entries(r.strategies).map(([id, s]) => `${domain(id)} đang dùng bản v${s.version}`).join(', ')}.`);
  };
  return <StrategySwap rows={model.rows} catalog={model.catalog} plan={plan} check={check} view={view} set={set} viewId={viewId} directionsOk={model.directionsOk}
    act={{ retry: model.retry, close: closeDraft, review: (r) => openSite(r, 'compare') }} error={save.error || act.error} notice={act.notice} busy={!!save.busy || !!act.busy}
    onBack={back} backLabel={label} onApprove={approve} onDirection={() => ctx.go('website-strategy')} />;
}

/** The screens of one website. Its two reads are the ones the overview already made. */
function SiteScreen({ ctx, model, row, screen, act, id, openList, openSite, home, back, label, closeDraft }) {
  const { go, nav } = ctx;
  const { st, strat, fresh } = useSiteReads(row.siteId);
  const dir = model.dirs.get(row.siteId);
  const viewId = id(`${screen}:${row.siteId}`);
  const exporter = (rev, topics = null) => async () => {
    const site = await svc.siteContext(row.siteId).catch(() => null);
    const status = st.data;
    const catalog = (status && ((status.strategy_init && status.strategy_init.skill_catalog) || (status.industry_init && status.industry_init.skill_catalog))) || null;
    const value = buildMasterStrategyExport({ siteId: row.siteId, siteLabel: row.domain, siteContext: site, status, active: topics ? null : rev, draft: topics ? { directions: topics } : row.draft, directions: topics || (rev.body && rev.body.directions) || [], catalog });
    return { value, markdown: masterStrategyToMarkdown(value), name: `chien-luoc-${row.domain}${rev ? `-v${rev.version}` : ''}.json` };
  };
  const common = { ctx, row, catalog: model.catalog, viewId, onBack: back, backLabel: label };
  const files = { onCopy: svc.copy, onDownload: svc.download };
  if (screen === 'compare') {
    return <StrategyReview {...common} act={act} fresh={fresh} reads={[st, strat]} directionsOk={model.directionsOk} openSite={openSite} go={go}
      onCloseDraft={async (r) => { if (await closeDraft(r)) home(`Đã đóng bản nháp v${r.draft.version} của ${r.domain}. Bản đang dùng không đổi.`); }}
      onApprove={async (version) => { if (await act.run('activate', row.siteId, () => svc.activate(row.siteId, version))) home(`${row.domain} đang dùng bản v${version}.`); }} />;
  }
  if (screen === 'edit') return <Edit common={common} act={act} fresh={fresh} openSite={openSite} />;
  if (screen === 'initial') return <First common={common} status={st.data} fresh={fresh} reads={[st, strat]} home={home} exporter={exporter} files={files} />;
  if (screen === 'expand') return <Expand common={common} status={st.data} st={st} onAddManual={() => { openList({ siteId: row.siteId, mode: 'add' }); }} />;
  return <StrategySite {...common} {...files} act={act} dir={dir ? { ...dir, labels } : null} issue={agentIssue(ctx)} useVersion={useVersion} useSite={useSiteContext} go={go} openSite={openSite} flash={nav.params.flash} onCloseDraft={closeDraft}
    onExport={exporter(row.active)} onTopic={(d) => openList({ siteId: row.siteId, kind: d.status === 'paused' ? 'paused' : 'active', sel: `${row.siteId}/${d.status === 'paused' ? 'paused' : 'active'}/${topicKey(d)}` })}
    onRatio={(v) => act.run('ratio', row.siteId, () => svc.ratio(row.siteId, v), v == null ? 'Đã bỏ tỷ lệ bài mới.' : `Đã lưu tỷ lệ ${v}% bài mới.`)} />;
}

function Edit({ common, act, fresh, openSite }) {
  const { ctx, row } = common;
  const redraft = useRedraft(ctx, row.siteId);
  return <StrategyEdit {...common} act={act} fresh={fresh} redraft={redraft} useSite={useSiteContext}
    onSave={async (body, note) => { const r = await act.run('save', row.siteId, () => svc.saveDraft(row.siteId, body, note)); if (r && r.unchanged && !r.draft) act.setNotice('Không có thay đổi nào nên không tạo bản nháp.'); else if (r) openSite(row, 'compare'); return r; }} />;
}

const stopTopics = (siteId) => unwrap(api.foundation.orientationsCancel(siteId)).catch(() => {});

function First({ common, status, fresh, reads, home, exporter, files }) {
  const { ctx, row } = common;
  const x = useFirstTopics(ctx, row.siteId, status);
  if (!status) return <LoadState state={reads[0].status === 'error' ? reads[0] : { status: 'loading' }} what={`trạng thái của ${row.domain}`} onRetry={reads[0].reload} testId="strategy" />;
  return <StrategyFirst {...common} {...files} x={x} fresh={fresh} reads={reads} onStop={() => stopTopics(row.siteId)} onExport={(topics) => exporter(null, topics)()}
    onApprove={async (payload, n) => { if (await x.approve(payload)) home(`${row.domain} đang dùng ${n} chủ đề vừa duyệt.`); }} />;
}

function Expand({ common, status, st, onAddManual }) {
  const { ctx, row } = common;
  const x = useExpansion(ctx, status, row.siteId);
  const goal = useGoalProposals(ctx, row.siteId);
  if (!status) return <LoadState state={st.status === 'error' ? st : { status: 'loading' }} what={`trạng thái của ${row.domain}`} onRetry={st.reload} testId="strategy" />;
  return <StrategyExpand {...common} x={x} goal={goal} onStop={() => stopTopics(row.siteId)} onAddManual={onAddManual} />;
}
