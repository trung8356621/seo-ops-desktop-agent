import React, { useEffect, useMemo, useRef } from 'react';
import { api, unwrap, StoreProvider, useResource, useStore } from './data';
import { deriveLifecycle } from '../../../lifecycle';
import { buildWorkspace } from '../workspaceModel.mjs';
import { LoadState } from './ui';
import { Overview } from './Overview';
import { IndustryModule } from './Industry';
import { ResearchModule } from './Research';
import { DirectionModule } from './Direction';
import { StrategyModule } from './Strategy';
import { KeywordsModule } from './Keywords';
import { SitesModule } from './Sites';
import './prepare-v2.css';

/**
 * Prepare V2 shell: header (Tổng quan · Phân hệ · scope), grouped module bar, router and the shared reads.
 *
 * Routing keeps the App's own Prepare state (tab overview|settings, step = module id) so links from other screens
 * (Planning, Dashboard) still land on the right module; the sub-screen and its parameters are local.
 * All screens read the same workspace aggregate (prep:workspace → buildWorkspace) and the same research session, so
 * Overview, module screens and website detail can never disagree.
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

function Inner(props) {
  const { tab, onTabChange, step, onStepChange, sites, siteId, onSelectSite } = props;
  const store = useStore();
  const siteKey = (sites || []).map((s) => s.id).join(',');
  const wsRes = useResource(`ws:${siteKey}`, () => unwrap(api.prepare.workspace((sites || []).map((s) => ({ id: s.id, label: s.label })), {})));
  const ws = useMemo(() => (wsRes.data ? buildWorkspace(wsRes.data, deriveLifecycle) : null), [wsRes.data]);
  const [navState, setNav] = React.useState({ module: null, screen: 'main', params: {} });
  const [clusterKey, setClusterKey] = React.useState(null);

  // Done-events of the app refresh the reads they change; nothing polls.
  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'marketResearch.progress' && ev.step === null) store.invalidate('ws:', 'mr:');
    else if (ev.type === 'industry.directions_saved') store.invalidate('ws:', 'ind:');
    else if (ev.type === 'industry.progress' && ev.phase === 'done') store.invalidate('ws:', 'ind:');
  }), [store]);

  const clusters = ws ? ws.clusters : [];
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
    ws, wsRes, cluster, clusters, nav, go,
    siteId,
    selectSite: (id) => onSelectSite && onSelectSite(Number(id)),
    refresh: () => store.invalidate('ws:', 'mr:', 'ind:', 'fnd:'),
    reloadWorkspace: () => wsRes.reload(),
  };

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
          ) : cluster ? `Toàn cụm · ${cluster.sites.length} website` : ws ? `${ws.rows.length} website` : ''}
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
        {!ws && <LoadState state={wsRes.status === 'error' ? wsRes : { status: 'loading' }} what="trạng thái Prepare" onRetry={wsRes.reload} testId="workspace" />}
        {ws && wsRes.status === 'error' && <LoadState state={wsRes} what="trạng thái mới nhất" onRetry={wsRes.reload} testId="workspace-refresh" />}
        {ws && module === 'overview' && <Overview ctx={ctx} />}
        {ws && module === 'industry' && <IndustryModule ctx={ctx} />}
        {ws && module === 'market-research' && <ResearchModule ctx={ctx} />}
        {ws && module === 'website-strategy' && <DirectionModule ctx={ctx} />}
        {ws && module === 'master-strategy' && <StrategyModule ctx={ctx} />}
        {ws && module === 'foundation' && <KeywordsModule ctx={ctx} />}
        {ws && module === 'sites' && <SitesModule ctx={ctx} />}
      </div>
    </div>
  );
}

export function PrepareShell(props) {
  return <StoreProvider><Inner {...props} /></StoreProvider>;
}
