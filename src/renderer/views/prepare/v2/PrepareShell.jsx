import React, { useEffect, useMemo, useRef } from 'react';
import { api, unwrap, StoreProvider, useResource, useResources, useStore } from './data';
import { deriveLifecycle } from '../../../lifecycle';
import { buildWorkspace } from '../workspaceModel.mjs';
import prepareSources from '../../../../shared/prepare-sources.js';
import { LoadState, SourceStrip } from './ui';
import { Overview } from './Overview';
import { IndustryModule } from './Industry';
import { industryRuns } from './industryUi';
import { ResearchModule } from './Research';
import { DirectionModule } from './Direction';
import { StrategyModule } from './Strategy';
import { KeywordsModule } from './Keywords';
import { SitesModule } from './Sites';
import './prepare-v2.css';

const { composeWorkspace, clusterList } = prepareSources;

/**
 * Prepare V2 shell: header (Tổng quan · Phân hệ · scope), grouped module bar, router and the shared reads.
 *
 * Routing keeps the App's own Prepare state (tab overview|settings, step = module id) so links from other screens
 * (Planning, Dashboard) still land on the right module; the sub-screen and its parameters are local.
 * All screens read the same workspace (composeWorkspace → buildWorkspace) and the same research session, so Overview,
 * module screens and website detail can never disagree.
 *
 * The workspace has four sources, each its own store entry with its own loading, error and retry:
 *   ws:industry (clusters) · ind:summary:<cluster> · ws:research · fnd:status:<website>
 * The last three are the entries the module screens use too, so a screen never repeats a read. A slow or failed
 * source marks only what depends on it; header, module bar and the other modules stay usable.
 */

export const MODULE_GROUPS = [
  { id: 'foundation', label: 'Nền tảng', modules: [{ id: 'industry', label: 'Kiến thức ngành' }] },
  { id: 'recurring', label: 'Quyết định định kỳ', modules: [{ id: 'market-research', label: 'Nghiên cứu thị trường' }, { id: 'website-strategy', label: 'Định hướng website' }] },
  { id: 'assets', label: 'Tài sản chiến lược', modules: [{ id: 'master-strategy', label: 'Chiến lược chủ đề' }, { id: 'foundation', label: 'Kho từ khóa' }] },
  { id: 'cluster', label: 'Cụm website', modules: [{ id: 'sites', label: 'Tình trạng từng website' }] },
];
export const MODULE_IDS = MODULE_GROUPS.flatMap((g) => g.modules.map((m) => m.id));

/** The research session shown for a cluster: the open one, else the latest closed one (never "no research"). */
export function researchRef(cluster) {
  const r = cluster && cluster.research;
  if (!r) return null;
  return (r.open_session && r.open_session.session_ref) || (r.latest_session && r.latest_session.session_ref) || null;
}

export function useSession(ref) {
  return useResource(ref ? `mr:session:${ref}` : null, () => unwrap(api.marketResearch.session(ref)));
}

/** The workspace and the state of each of its sources: { status, data, message, kind, label, reload }. */
function useWorkspace(sites, siteId) {
  const store = useStore();
  const siteList = useMemo(() => sites.map((s) => ({ id: Number(s.id), label: s.label })), [sites]);
  const overview = useResource('ws:industry', () => unwrap(api.industry.overview()));
  const research = useResource('ws:research', () => unwrap(api.marketResearch.clusters()));
  const keys = clusterList(overview, research).map((c) => c.key);
  const sums = useResources(keys.map((key) => ({ key: `ind:summary:${key}`, load: () => unwrap(api.industry.summary(key)) })));
  // The website on screen first; the others follow in the lane.
  const order = useMemo(() => siteList.slice().sort((a, b) => (b.id === Number(siteId)) - (a.id === Number(siteId))), [siteList]); // eslint-disable-line react-hooks/exhaustive-deps
  const stats = useResources(order.map((s) => ({ key: `fnd:status:${s.id}`, load: () => unwrap(api.foundation.status(s.id)) })));
  const ws = useMemo(() => buildWorkspace(composeWorkspace({
    sites: siteList,
    overview,
    research,
    summaries: Object.fromEntries(Object.entries(sums).map(([k, e]) => [k.slice('ind:summary:'.length), e])),
    statuses: Object.fromEntries(Object.entries(stats).map(([k, e]) => [k.slice('fnd:status:'.length), e])),
  }), deriveLifecycle), [siteList, overview, research, sums, stats]);
  const group = (entries) => {
    const all = Object.entries(entries);
    const failed = all.filter(([, e]) => e && e.status === 'error');
    const pending = all.filter(([, e]) => !e || (e.status === 'loading' && e.data == null));
    const first = failed.length ? failed[0][1] : null;
    return {
      status: pending.length ? 'loading' : failed.length ? 'error' : 'ready', data: all.some(([, e]) => e && e.data != null) ? true : null,
      total: all.length, done: all.length - pending.length - failed.length, failed: failed.length, message: first && first.message, kind: first && first.kind,
      reload: () => failed.forEach(([k]) => store.load(k, null, true)),
    };
  };
  const list = [
    { id: 'clusters', label: 'danh sách cụm website', ...overview },
    { id: 'knowledge', label: 'kiến thức ngành và định hướng', ...group(sums) },
    { id: 'research', label: 'trạng thái nghiên cứu thị trường', ...research },
    { id: 'sites', label: 'trạng thái website', ...group(stats) },
  ];
  return { ws, sources: { list, ...Object.fromEntries(list.map((x) => [x.id, x])) } };
}

function Inner(props) {
  const { tab, onTabChange, step, onStepChange, sites, siteId, onSelectSite } = props;
  const store = useStore();
  const { ws, sources } = useWorkspace(sites || [], siteId);
  const [navState, setNav] = React.useState({ module: null, screen: 'main', params: {} });
  const [clusterKey, setClusterKey] = React.useState(null);

  // Done-events of the app refresh the reads they change; nothing polls.
  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'marketResearch.progress' && ev.step === null) store.invalidate('mr:', 'ws:research', 'ind:summary:');
    else if (ev.type === 'industry.directions_saved') store.invalidate('ind:');
    else if (ev.type === 'industry.progress' && ev.phase === 'done') store.invalidate('ws:industry', 'ind:', 'fnd:status:');
  }), [store]);

  // An analysis of Kiến thức ngành that ends while another module is open still refreshes what it changed.
  useEffect(() => industryRuns.subscribe((run) => { if (run && run.endedAt) store.invalidate('ws:industry', 'ind:'); }), [store]);

  const clusters = ws.clusters;
  const cluster = clusters.find((c) => c.key === clusterKey) || clusters.slice().sort((a, b) => b.sites.length - a.sites.length)[0] || null;
  const module = tab === 'overview' ? 'overview' : (MODULE_IDS.includes(step) ? step : 'industry');
  // A sub-screen belongs to the module it was opened in; a module opened from elsewhere starts on its main screen.
  const nav = navState.module === module ? navState : { module, screen: 'main', params: {} };

  const go = (target, screen = 'main', params = {}) => {
    if (params.siteId != null && onSelectSite) onSelectSite(Number(params.siteId));
    if (target === 'overview') { onTabChange('overview'); setNav({ module: 'overview', screen: 'main', params: {} }); return; }
    if (MODULE_IDS.includes(target)) { onStepChange(target); onTabChange('settings'); setNav({ module: target, screen, params }); return; }
    if (props.onGo) props.onGo(target);
  };
  // Deep links from other screens of the app (and the E2E): window.dispatchEvent(new CustomEvent('prepare:go',
  // { detail: { module, screen, params } })). Same path as a click; nothing is read or written by itself.
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const onGo = (e) => { const d = (e && e.detail) || {}; if (d.module) goRef.current(d.module, d.screen || 'main', d.params || {}); };
    window.addEventListener('prepare:go', onGo);
    return () => window.removeEventListener('prepare:go', onGo);
  }, []);
  const ctx = {
    ...props,
    ws, sources, cluster, clusters, nav, go,
    siteId,
    selectSite: (id) => onSelectSite && onSelectSite(Number(id)),
  };

  // The one source a cluster module cannot open without. The other modules work per website and always open.
  const need = (id) => { const x = sources[id]; return x.data == null && x.status !== 'ready' ? x : null; };
  const blocking = module === 'market-research' && !nav.params.ref ? need('research') || (!cluster ? need('clusters') : null)
    : ['industry', 'website-strategy', 'market-research'].includes(module) && !cluster ? need('clusters') : null;

  // Module ids from the V2 bar map to the App's Prepare steps; `sites` is V2 only.
  const pendingDot = (id) => {
    if (!cluster) return false;
    if (id === 'market-research') return !!(cluster.research && cluster.research.open_session && cluster.research.open_session.status === 'review');
    if (id === 'website-strategy') return cluster.sites.some((r) => r.assets['website-strategy'] && r.assets['website-strategy'].pending);
    return false;
  };

  return (
    <div className="p2" data-view="prepare" data-prepare-v2="1">
      <div className="p2-header">
        <h1>Prepare</h1>
        <div className="p2-tabs" role="tablist">
          <button type="button" className={`p2-tab${tab === 'overview' ? ' on' : ''}`} onClick={() => go('overview')} data-prepare-tab="overview">Tổng quan</button>
          <button type="button" className={`p2-tab${tab !== 'overview' ? ' on' : ''}`} onClick={() => { onTabChange('settings'); setNav({ module: null, screen: 'main', params: {} }); }} data-prepare-tab="settings">Phân hệ</button>
        </div>
        <div className="p2-scope" data-p2-scope={cluster ? cluster.key : ''}>
          {clusters.length > 1 ? (
            <select className="p2-select" style={{ minWidth: 0, fontSize: 13.5, padding: '4px 10px' }} value={cluster ? cluster.key : ''} onChange={(e) => setClusterKey(e.target.value)} data-p2-cluster-select="1">
              {clusters.map((c) => <option key={c.key} value={c.key}>{c.name} · {c.sites.length} website</option>)}
            </select>
          ) : cluster ? `Toàn cụm · ${cluster.sites.length} website` : `${ws.rows.length} website`}
        </div>
      </div>
      {tab !== 'overview' && (
        <nav className="p2-modbar" data-p2-modbar="1">
          {MODULE_GROUPS.map((g) => (
            <div key={g.id} className="p2-modgroup" data-p2-group={g.id}>
              <span>{g.label}</span>
              {g.modules.map((m) => (
                <button key={m.id} type="button" className={`p2-mod${module === m.id ? ' on' : ''}`} onClick={() => go(m.id)} data-prepare-step={m.id}>
                  {m.label}{pendingDot(m.id) && <i className="p2-dot" title="Có việc cần bạn xem" />}
                </button>
              ))}
            </div>
          ))}
        </nav>
      )}
      <div className="p2-body" data-p2-module={module} data-p2-screen={nav.screen}>
        <SourceStrip sources={sources.list.filter((x) => x !== blocking)} />
        {blocking && <LoadState state={blocking} what={blocking.label} onRetry={blocking.reload} testId={`source-${blocking.id}`} />}
        {!blocking && module === 'industry' && <IndustryModule ctx={ctx} />}
        {!blocking && module === 'market-research' && <ResearchModule ctx={ctx} />}
        {!blocking && module === 'website-strategy' && <DirectionModule ctx={ctx} />}
        {module === 'overview' && <Overview ctx={ctx} />}
        {module === 'master-strategy' && <StrategyModule ctx={ctx} />}
        {module === 'foundation' && <KeywordsModule ctx={ctx} />}
        {module === 'sites' && <SitesModule ctx={ctx} />}
      </div>
    </div>
  );
}

export function PrepareShell(props) {
  return <StoreProvider onSiteChanged={props.onLifecycleChanged}><Inner {...props} /></StoreProvider>;
}
