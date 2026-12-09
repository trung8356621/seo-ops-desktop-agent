import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from './api';
import { TemplateView } from './views/TemplateView';
import { AgentView } from './views/AgentView';
import { TemplatesView } from './views/TemplatesView';
import { PlansView } from './views/PlansView';
import { SettingsView } from './views/SettingsView';
import { ContentPlansView } from './views/ContentPlansView';
import { SeoAuditView } from './views/SeoAuditView';
import { QuarantineView } from './views/QuarantineView';
import { LinkPoolView } from './views/LinkPoolView';
import { SkillsView } from './views/SkillsView';
import { FoundationView } from './views/FoundationView';
import { MasterStrategyView } from './views/MasterStrategyView';
import { IndustryView } from './views/IndustryView';

// V0.6 WP7 navigation. "Content Plans" is gone as a menu (its services live on under Content Projects).
const NAV = [
  ['overview', 'Overview', '◧'],
  ['industry', 'Industry Context', '◎'],
  ['master-strategy', 'Master Strategy', '◈'],
  ['foundation', 'Keyword Foundation', '▦'],
  ['quarantine', 'Quarantine', '⊘'],
  ['agent', 'Agent', '✦'],
  ['plans', 'Plans', '☰'],
  ['content-projects', 'Content Projects', '✎'],
  ['seo-audit', 'SEO Audit', '◎'],
  ['skills', 'Skills & Knowledge', '❖'],
  ['settings', 'Settings', '⛭'],
];
// Secondary areas kept reachable (reports and read views, templates, link pool) under "Khác".
const MORE = [
  ['reports', 'Reports', '▤'],
  ['operations', 'Operations', '⚙'],
  ['members', 'Members', '◉'],
  ['templates', 'Templates', '⧉'],
  ['link-pool', 'Link Pool', '⇄'],
];
const ALL_VIEWS = [...NAV, ...MORE];
// Growth areas locked until the website's Keyword Foundation is verified (WP1). Overview, read stats, Settings,
// connection management, Master Strategy, Keyword Foundation and Quarantine stay open.
const LOCKED_VIEWS = ['agent', 'plans', 'content-projects', 'seo-audit', 'skills', 'link-pool', 'templates'];
// Industry Context stays reachable before Initialization (Step 0).
const LEGACY_VIEW = { 'content-plans': 'content-projects' };

/** Native Manager Workspace shell: Dashboard-first, scope bar (website + data language), product-neutral areas. */
export default function App() {
  const [view, setView] = useState('overview');
  const [settings, setSettings] = useState(null);
  const [session, setSession] = useState({ connected: false });
  const [connectError, setConnectError] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [providers, setProviders] = useState([]);
  const [provider, setProvider] = useState('');
  const [siteId, setSiteId] = useState(null); // null = all websites in scope
  const [dataLanguage, setDataLanguage] = useState('');
  const [templates, setTemplates] = useState([]);
  const [report, setReport] = useState('article-report');
  const [editTemplate, setEditTemplate] = useState(null);
  const [openPlan, setOpenPlan] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const refreshProviders = useCallback(async () => {
    const list = await unwrap(api.listProviders());
    setProviders(list);
    setProvider((cur) => (cur && list.some((p) => p.id === cur && p.usable) ? cur : (list.find((p) => p.usable && p.kind === 'acp') || list.find((p) => p.usable) || {}).id || ''));
  }, []);

  const pendingLanguage = useRef(null);
  const restored = useRef(false);
  const retryTimer = useRef(null);
  const connect = useCallback(async (attempt = 0) => {
    clearTimeout(retryTimer.current);
    setConnectError(null);
    setConnecting(true);
    try {
      await unwrap(api.connect());
      const s = await unwrap(api.manager.session());
      setSession(s);
      setTemplates(await unwrap(api.templates.list()));
      // V0.5 WP1: restore the last website / data language / provider / view (local SQLite state).
      if (!restored.current && api.ui) {
        restored.current = true;
        const ui = await unwrap(api.ui.get()).catch(() => ({}));
        const ids = (s.resources || []).map((r) => r.id);
        if (ui.siteId && ids.includes(ui.siteId)) { pendingLanguage.current = ui.dataLanguage || null; setSiteId(ui.siteId); }
        if (ui.provider) setProvider((cur) => cur || ui.provider);
        const v = LEGACY_VIEW[ui.view] || ui.view;
        if (v && ALL_VIEWS.some(([k]) => k === v) && v !== 'settings') setView(v);
      }
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setSession({ connected: false });
      if (err.kind === 'auth_required') {
        // The saved key is still encrypted on this machine, but the server no longer accepts it (replaced / revoked).
        setConnectError('SEO-OPS từ chối connection key đã lưu (key đã bị thay thế hoặc thu hồi trên server). Nhập key mới trong Settings — hội thoại và Plan cục bộ được giữ nguyên.');
        setView('settings');
      } else if (['offline', 'timeout', 'provider_error'].includes(err.kind) && attempt < 5) {
        const wait = Math.min(30000, 2000 * 2 ** attempt);
        setConnectError(`${err.message} — key vẫn được lưu; tự thử kết nối lại sau ${Math.round(wait / 1000)} giây (lần ${attempt + 1}/5).`);
        retryTimer.current = setTimeout(() => connect(attempt + 1), wait);
      } else {
        setConnectError(err.message);
      }
    } finally { setConnecting(false); }
  }, []);

  useEffect(() => {
    unwrap(api.getSettings()).then((s) => { setSettings(s); if (!s.keyConfigured) setView('settings'); });
    refreshProviders().catch(() => {});
    return api.onEvent((ev) => { if (ev.type === 'provider.status') refreshProviders().catch(() => {}); });
  }, [refreshProviders]);
  useEffect(() => { if (settings && settings.keyConfigured && !session.connected) connect(0); }, [settings]); // eslint-disable-line

  // Persist the selection so a restart (npm start, update) reopens the same website / language / area.
  useEffect(() => {
    if (!session.connected || !restored.current || !api.ui) return;
    api.ui.set({ siteId: siteId || null, dataLanguage: dataLanguage || null, provider: provider || null, view }).catch(() => {});
  }, [session.connected, siteId, dataLanguage, provider, view]);

  const resources = session.resources || [];
  const site = useMemo(() => resources.find((r) => r.id === siteId) || null, [resources, siteId]);
  useEffect(() => {
    if (!site) return;
    const wanted = pendingLanguage.current;
    pendingLanguage.current = null;
    const known = wanted && (wanted === 'all' || site.languages.some((l) => l.code === wanted));
    setDataLanguage(known ? wanted : (site.primaryLanguage || (site.languages[0] && site.languages[0].code) || 'all'));
  }, [siteId]); // eslint-disable-line
  /** Sync the picker to a plan/conversation scope (website, then its data language). */
  const syncScope = useCallback(({ siteId: id, dataLanguage: lang }) => {
    if (!id || !resources.some((r) => r.id === id)) return;
    if (id === siteId) { if (lang && lang !== dataLanguage) setDataLanguage(lang); return; }
    pendingLanguage.current = lang || null;
    setSiteId(id);
  }, [resources, siteId, dataLanguage]);
  // Site-scoped areas need one website: default to the first one in scope.
  const needsSite = ['reports', 'agent', 'content-projects', 'link-pool', 'foundation', 'master-strategy'].includes(view);
  useEffect(() => { if (needsSite && !siteId && resources[0]) setSiteId(resources[0].id); }, [needsSite, resources]); // eslint-disable-line
  const scope = useMemo(() => ({ siteId, dataLanguage: dataLanguage || (site && site.primaryLanguage) || 'all' }), [siteId, dataLanguage, site]);
  const siteLabel = site ? `${site.label} · ${dataLanguage === 'all' ? 'tất cả ngôn ngữ' : dataLanguage}` : 'Toàn bộ website';

  // V0.6 WP1: growth lock of the scoped website (backend-verified Initialization). Failed reads never lock.
  const lockSiteId = siteId || (resources[0] && resources[0].id) || null;
  const [fnd, setFnd] = useState(null);
  const loadFnd = useCallback(async () => {
    if (!session.connected || !lockSiteId || !api.foundation) { setFnd(null); return; }
    try {
      const s = await unwrap(api.foundation.status(lockSiteId));
      setFnd({ siteId: lockSiteId, locked: s.gate !== false && !s.unlocked && s.state !== 'unavailable', state: s.state, coverage: s.coverage });
    } catch { setFnd(null); }
  }, [session.connected, lockSiteId]);
  useEffect(() => { loadFnd(); }, [loadFnd, refreshKey]);
  useEffect(() => api.onEvent((ev) => { if (ev.type === 'foundation.progress' && ev.siteId === lockSiteId && ['done', 'error', 'paused'].includes(ev.checkpoint && ev.checkpoint.status)) loadFnd(); }), [lockSiteId, loadFnd]);
  const locked = !!(fnd && fnd.locked && fnd.siteId === lockSiteId);
  const [moreOpen, setMoreOpen] = useState(false);
  const startFoundation = async () => {
    if (!siteId && lockSiteId) setSiteId(lockSiteId);
    setView('foundation');
    if (provider && fnd && fnd.state === 'not_started') {
      await unwrap(api.foundation.run({ siteId: lockSiteId, dataLanguage: scope.dataLanguage, provider })).catch(() => {});
    }
  };

  const goPlan = (id) => { setOpenPlan(id); setView('plans'); };
  // V0.5 WP10: Plan dialogue — return to the originating conversation (website, language, provider) with a draft.
  const [dialog, setDialog] = useState(null);
  const askAgent = (req) => {
    if (req.siteId) syncScope({ siteId: req.siteId, dataLanguage: req.dataLanguage });
    const usable = req.provider && providers.some((p) => p.id === req.provider && p.usable);
    if (usable) setProvider(req.provider);
    setDialog({ ...req, provider: usable ? req.provider : null, at: Date.now() });
    setView('agent');
  };
  const goEdit = (id) => { setEditTemplate(id); setView('templates'); };
  const reportTemplates = templates.filter((t) => t.kind === 'report');
  const p = session.principal;

  return (
    <div className="shell">
      <nav className="rail">
        <div className="logo">NM<small>SEO-OPS</small></div>
        {NAV.map(([k, label, icon]) => (
          <button key={k} className={`nav ${view === k ? 'on' : ''}`} onClick={() => setView(k)} disabled={!session.connected && !['settings'].includes(k)} data-nav={k} title={locked && LOCKED_VIEWS.includes(k) ? 'Khóa cho đến khi hoàn tất Keyword Foundation' : undefined}>
            <span className="ico">{icon}</span><span>{label}</span>{locked && LOCKED_VIEWS.includes(k) && <span className="nav-lock">🔒</span>}
          </button>
        ))}
        <button className={`nav nav-more ${MORE.some(([k]) => k === view) ? 'on' : ''}`} onClick={() => setMoreOpen((o) => !o)} disabled={!session.connected} data-nav="more"><span className="ico">⋯</span><span>Khác</span></button>
        {(moreOpen || MORE.some(([k]) => k === view)) && MORE.map(([k, label, icon]) => (
          <button key={k} className={`nav nav-sub ${view === k ? 'on' : ''}`} onClick={() => setView(k)} disabled={!session.connected} data-nav={k}>
            <span className="ico">{icon}</span><span>{label}</span>{locked && LOCKED_VIEWS.includes(k) && <span className="nav-lock">🔒</span>}
          </button>
        ))}
      </nav>
      <div className="workspace">
        <header className="topbar">
          <div className="scope">
            <label>Website
              <select value={siteId ?? ''} onChange={(e) => setSiteId(e.target.value ? Number(e.target.value) : null)} disabled={!session.connected} data-scope="site">
                {!needsSite && <option value="">Toàn bộ website ({resources.length})</option>}
                {resources.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </label>
            <label>Ngôn ngữ dữ liệu
              <select value={site ? dataLanguage : ''} onChange={(e) => setDataLanguage(e.target.value)} disabled={!site} data-scope="language">
                {!site && <option value="">ngôn ngữ chính mỗi site</option>}
                {site && site.languages.map((l) => <option key={l.code} value={l.code}>{l.label}{l.code === site.primaryLanguage ? ' · chính' : ''}</option>)}
                {site && <option value="all">Tất cả ngôn ngữ</option>}
              </select>
            </label>
          </div>
          <div className="who">
            {session.connected ? (
              <>
                <span className={`pill ${p && p.verifiedBy === 'backend' ? 'pill-ok' : 'pill-partial'}`} title={p && p.verifiedBy === 'backend' ? 'Quyền Manager do backend xác thực' : 'Backend chưa có API xác thực Manager'}>
                  {p && p.verifiedBy === 'backend' ? `${p.name || 'Manager'} · ${p.seoRole || p.role}` : 'Manager: chưa xác thực bởi backend'}
                </span>
                <span className="pill">{session.connection.name} · {session.connection.siteMode === 'exclude' ? `loại trừ ${session.connection.excludedSiteIds.length} site` : session.connection.siteId ? `chỉ site #${session.connection.siteId}` : 'mọi site'}</span>
              </>
            ) : <span className="pill pill-error">{connecting ? 'Đang kết nối…' : 'Chưa kết nối'}</span>}
          </div>
        </header>
        {connectError && <div className="banner danger" data-error="connect">{connectError} <button onClick={() => connect(0)}>Thử lại</button></div>}
        {session.connected && session.managerApi === false && view !== 'settings' && (
          <div className="banner warn small">Backend SEO-OPS này chưa có Native Manager API: Manager-only access, Operations, Members và một số chỉ số hiển thị “không khả dụng” (capability gap). Không dùng số liệu giả.</div>
        )}
        {session.connected && locked && view !== 'settings' && (
          <div className="banner warn lock-banner" data-lock="foundation">
            <b>Website chưa hoàn tất Keyword Foundation.</b> Agent tăng trưởng, Plans, Content Projects, SEO Audit và Skills đang khóa cho website này cho đến khi Manager duyệt kế hoạch khởi tạo và kiểm tra đạt. Overview, số liệu, Settings và kết nối vẫn dùng bình thường; quy trình Web của nhân viên không bị ảnh hưởng.
            {view !== 'foundation' && <button className="primary" onClick={startFoundation} data-act="start-foundation">{fnd && fnd.state === 'not_started' ? 'Bắt đầu khởi tạo' : 'Mở Keyword Foundation'}</button>}
          </div>
        )}
        <main className="content">
          {session.connected && locked && LOCKED_VIEWS.includes(view) ? (
            <div className="card stack locked-view" data-locked-view={view}>
              <h3>Khu vực này đang khóa</h3>
              <div className="small">Hoàn tất Keyword Foundation{fnd && fnd.coverage ? ` (đã đánh giá ${fnd.coverage.evaluated || 0}/${fnd.coverage.inventory_total ?? '—'} từ khóa)` : ''} để mở.</div>
              <div className="row"><button className="primary" onClick={startFoundation} data-act="start-foundation-inline">Đi tới Keyword Foundation</button></div>
            </div>
          ) : <>
          {view === 'overview' && session.connected && (
            <div className="stack">
              {siteId ? <TemplateView templateId="site-overview" scope={scope} onEdit={goEdit} refreshKey={refreshKey} /> : <TemplateView templateId="account-overview" scope={scope} onEdit={goEdit} refreshKey={refreshKey} />}
              {!siteId && resources.length > 0 && <div className="muted small">Chọn một website ở thanh trên để drill-down theo website và ngôn ngữ dữ liệu.</div>}
            </div>
          )}
          {view === 'reports' && session.connected && siteId && (
            <div className="stack">
              <div className="tabs">{reportTemplates.map((t) => <button key={t.id} className={report === t.id ? 'on' : ''} onClick={() => setReport(t.id)}>{t.title}{t.layer === 'organization' ? ` · v${t.version}` : ''}</button>)}</div>
              <TemplateView templateId={report} scope={scope} onEdit={goEdit} refreshKey={refreshKey} />
            </div>
          )}
          {view === 'operations' && session.connected && <TemplateView templateId="operations" scope={{ siteId: null }} onEdit={goEdit} refreshKey={refreshKey} />}
          {view === 'members' && session.connected && <TemplateView templateId="members" scope={{ siteId: null }} onEdit={goEdit} refreshKey={refreshKey} />}
          {view === 'agent' && session.connected && siteId && (
            <AgentView seo={session} siteId={siteId} dataLanguage={scope.dataLanguage} providers={providers} provider={provider} setProvider={setProvider} onOpenPlan={goPlan} siteLabel={siteLabel} openRequest={dialog} />
          )}
          {view === 'templates' && session.connected && <TemplatesView scope={siteId ? scope : { siteId: resources[0] && resources[0].id, dataLanguage: resources[0] && resources[0].primaryLanguage }} initialId={editTemplate} onOpenPlan={goPlan} />}
          {view === 'plans' && session.connected && <PlansView initialId={openPlan} onScope={syncScope} onAskAgent={askAgent} scope={siteId ? scope : { siteId: resources[0] && resources[0].id, dataLanguage: resources[0] && resources[0].primaryLanguage }} />}
          {view === 'content-projects' && session.connected && siteId && <ContentPlansView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} siteLabel={siteLabel} onGo={(v) => setView(v)} />}
          {view === 'industry' && session.connected && <IndustryView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} siteLabel={siteLabel} onGo={(v) => setView(v)} />}
          {view === 'foundation' && session.connected && siteId && <FoundationView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} siteLabel={siteLabel} onGo={(v) => setView(v)} onUnlocked={loadFnd} />}
          {view === 'master-strategy' && session.connected && siteId && <MasterStrategyView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} siteLabel={siteLabel} />}
          {view === 'seo-audit' && session.connected && <SeoAuditView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} />}
          {view === 'link-pool' && session.connected && siteId && <LinkPoolView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} />}
          {view === 'quarantine' && session.connected && <QuarantineView siteId={siteId} dataLanguage={scope.dataLanguage} />}
          {view === 'skills' && session.connected && <SkillsView siteId={siteId || (resources[0] && resources[0].id)} dataLanguage={scope.dataLanguage} provider={provider} />}
          {view === 'settings' && (
            <SettingsView settings={settings} session={session} providers={providers} connecting={connecting}
              onSaved={async (s) => { setSettings(s); await connect(0); await refreshProviders(); }} onRefreshProviders={refreshProviders} onReconnect={() => connect(0)} />
          )}
          </>}
        </main>
      </div>
    </div>
  );
}
