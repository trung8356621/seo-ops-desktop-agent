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
import { SkillEcosystemView } from './views/skill-ecosystem/SkillEcosystemView';
import { FoundationView } from './views/FoundationView';
import { MasterStrategyView } from './views/MasterStrategyView';
import { IndustryView } from './views/IndustryView';
import { WebsiteStrategyView } from './views/WebsiteStrategyView';
import { PrepareView } from './views/PrepareView';
import { PlanningView } from './views/PlanningView';
import { deriveLifecycle, lockReason, viewAllowed } from './lifecycle';
import { decorateProviders, modelText, nextProvider, providerProblem } from './providerChoice.mjs';
import { CommandDock } from './command/CommandDock';
import { useScreenContext } from './command/screenContext.mjs';
import { appScreen } from './command/screens.mjs';

// Main navigation. "Kế hoạch lẻ" (key content-projects) manages the plans outside the Owner-wide session and the native
// writing queue; Content Projects themselves (staff, review) stay on the Web.
const NAV = [
  ['overview', 'Overview', '◧'],
  ['prepare', 'Prepare', '◉'],
  ['quarantine', 'Quarantine', '⊘'],
  ['agent', 'Agent', '✦'],
  ['planning', 'Planning', '▦'],
  ['content-projects', 'Kế hoạch lẻ', '✎'],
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
const LEGACY_PRIMARY = [
  ['plans', 'Plans', '☰'],
  ['seo-audit', 'SEO Audit', '◎'],
];
const LEGACY_FALLBACK = [
  ['plans', 'Plans V2 (legacy)', '☰'],
  ['seo-audit', 'SEO Audit (legacy)', '◎'],
];
const ALL_VIEWS = [...NAV, ...MORE, ...LEGACY_PRIMARY];
const PREPARE_STEP_BY_VIEW = {
  industry: 'industry',
  'market-research': 'market-research',
  'website-strategy': 'website-strategy',
  'master-strategy': 'master-strategy',
  foundation: 'foundation',
};
const LEGACY_VIEW = { 'content-plans': 'content-projects', industry: 'prepare', 'website-strategy': 'prepare', 'master-strategy': 'prepare', foundation: 'prepare' };

/** Native Manager Workspace shell: Dashboard-first, scope bar (website + data language), product-neutral areas. */
export default function App() {
  const [view, setView] = useState('overview');
  const [prepareTab, setPrepareTab] = useState('overview');
  const [prepareStep, setPrepareStep] = useState('industry');
  const [settings, setSettings] = useState(null);
  const [session, setSession] = useState({ connected: false });
  const [connectError, setConnectError] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [providers, setProviders] = useState([]);
  const [provider, setProvider] = useState(''); // in use for new runs; a started run keeps its own
  const providerPicked = useRef(false); // the Owner chose in the header: the default no longer applies until the next start
  const [siteId, setSiteId] = useState(null); // null = all websites in scope
  const [dataLanguage, setDataLanguage] = useState('');
  const [planTab, setPlanTab] = useState('plans'); // part of Kế hoạch lẻ to open; the menu always opens the plans
  const [writeTarget, setWriteTarget] = useState(null); // the articles just handed over in Planning
  useEffect(() => { if (view !== 'content-projects') { setPlanTab('plans'); setWriteTarget(null); } }, [view]);
  const sitePrefRef = useRef({ siteId: null, dataLanguage: '' }); // preserved across Industry global
  const [templates, setTemplates] = useState([]);
  const [report, setReport] = useState('article-report');
  const [editTemplate, setEditTemplate] = useState(null);
  const [openPlan, setOpenPlan] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [legacyNav, setLegacyNav] = useState('primary');

  const refreshProviders = useCallback(async () => {
    const [raw, saved] = await Promise.all([unwrap(api.listProviders()), unwrap(api.providerAuth.preferences()).catch(() => null)]);
    const list = decorateProviders(raw, saved);
    setProviders(list);
    // Keep the current Provider when still listed (even if temporarily unusable) so a live Keyword Foundation
    // / Agent turn is never auto-switched to another Provider.
    // Nothing in use yet: the default saved in Settings is selected, once it can run. Never another Provider.
    setProvider((cur) => nextProvider({ current: cur, picked: providerPicked.current, providers: list }));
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
      // V0.5 WP1: restore the last website / data language / view (local SQLite state).
      if (!restored.current && api.ui) {
        restored.current = true;
        const ui = await unwrap(api.ui.get()).catch(() => ({}));
        const ids = (s.resources || []).map((r) => r.id);
        if (ui.siteId && ids.includes(ui.siteId)) { pendingLanguage.current = ui.dataLanguage || null; setSiteId(ui.siteId); }
        const legacyPrepareStep = PREPARE_STEP_BY_VIEW[ui.view];
        if (legacyPrepareStep) { setPrepareTab('settings'); setPrepareStep(legacyPrepareStep); }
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
    return api.onEvent((ev) => { if (ev.type === 'provider.status' || ev.type === 'provider.quota') refreshProviders().catch(() => {}); });
  }, [refreshProviders]);
  // Quota holds lift by themselves at reset_at (Main checks the clock); refresh the list then — no Provider call.
  useEffect(() => {
    const next = providers.flatMap((p) => (p.quota || []).map((q) => Date.parse(q.reset_at))).filter(Number.isFinite).sort((a, b) => a - b)[0];
    if (!next) return undefined;
    const t = setTimeout(() => refreshProviders().catch(() => {}), Math.min(Math.max(1000, next - Date.now() + 1000), 2147000000));
    return () => clearTimeout(t);
  }, [providers, refreshProviders]);
  useEffect(() => { if (settings && settings.keyConfigured && !session.connected) connect(0); }, [settings]); // eslint-disable-line

  // Persist website / language / view. The Provider is not kept here: at start the default of Settings applies.
  useEffect(() => {
    if (!session.connected || !restored.current || !api.ui) return;
    api.ui.set({ siteId: siteId || null, dataLanguage: dataLanguage || null, provider: null, view }).catch(() => {});
  }, [session.connected, siteId, dataLanguage, view]);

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
  // Site-scoped areas need one website. Industry Context & Website Strategy are Global Workspaces (hide domain/lang selectors).
  const isIndustryGlobal = view === 'industry' || view === 'website-strategy';
  const needsSite = ['reports', 'agent', 'content-projects', 'link-pool', 'prepare', 'foundation', 'master-strategy', 'quarantine'].includes(view);
  useEffect(() => {
    if (isIndustryGlobal) {
      sitePrefRef.current = { siteId, dataLanguage };
      return;
    }
    if (needsSite && !siteId) {
      const pref = sitePrefRef.current.siteId;
      const restored = pref && resources.some((r) => r.id === pref) ? pref : (resources[0] && resources[0].id);
      if (restored) {
        setSiteId(restored);
        if (sitePrefRef.current.dataLanguage) setDataLanguage(sitePrefRef.current.dataLanguage);
      }
    }
  }, [needsSite, isIndustryGlobal, resources, siteId, dataLanguage]);
  const scope = useMemo(() => ({ siteId, dataLanguage: dataLanguage || (site && site.primaryLanguage) || 'all' }), [siteId, dataLanguage, site]);
  const siteLabel = site ? `${site.label} · ${dataLanguage === 'all' ? 'tất cả ngôn ngữ' : dataLanguage}` : 'Toàn bộ website';

  // Per-website Initialization lifecycle (Step 0 → 1 → 2 → Growth). Failed reads never invent a lock.
  // Industry menu itself is global — lifecycle banners use preferred/restored site when available.
  const lifeSiteId = isIndustryGlobal ? (sitePrefRef.current.siteId || siteId || null) : (siteId || null);
  // Lifecycle status is tagged with the website it was loaded for: after a website switch the previous website's
  // locks are never shown, and a slower response for an older website cannot overwrite the current one.
  const [lifeEntry, setLifeEntry] = useState({ siteId: null, status: null });
  const lifeSeq = useRef(0);
  const lifeStatus = lifeEntry.siteId === lifeSiteId ? lifeEntry.status : null;
  const loadLife = useCallback(async () => {
    const seq = ++lifeSeq.current;
    if (!session.connected || !lifeSiteId || !api.foundation) { setLifeEntry({ siteId: null, status: null }); return; }
    let status = null;
    try { status = await unwrap(api.foundation.status(lifeSiteId)); } catch { status = null; }
    if (seq === lifeSeq.current) setLifeEntry({ siteId: lifeSiteId, status });
  }, [session.connected, lifeSiteId]);
  useEffect(() => { loadLife(); }, [loadLife, refreshKey, siteId]);
  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'foundation.progress' && ev.siteId === lifeSiteId && ['done', 'error', 'paused'].includes(ev.checkpoint && ev.checkpoint.status)) loadLife();
    if (ev.type === 'industry.progress' && ['done'].includes(ev.phase) && lifeSiteId) loadLife();
  }), [lifeSiteId, loadLife]);
  const lifeLoading = !!(session.connected && lifeSiteId && lifeEntry.siteId !== lifeSiteId);
  const life = useMemo(() => ({ ...deriveLifecycle(lifeStatus), loading: lifeLoading }), [lifeStatus, lifeLoading]);
  useEffect(() => {
    if (!session.connected || !api.planning) {
      setLegacyNav('primary');
      return undefined;
    }
    let cancelled = false;
    unwrap(api.planning.bootstrap(null)).then((boot) => {
      if (cancelled) return;
      const legacy = (boot && boot.legacy) || {};
      const hide = !legacy.restore_legacy_nav && legacy.hide_desktop_plans && legacy.hide_desktop_seo_audit;
      setLegacyNav(hide ? 'fallback' : 'primary');
    }).catch((err) => {
      if (cancelled) return;
      console.error('planning.legacy_nav.bootstrap_failed', err && err.message ? err.message : err);
      setLegacyNav('primary');
    });
    return () => { cancelled = true; };
  }, [session.connected, refreshKey]);
  const primaryNav = legacyNav === 'fallback' ? NAV : [...NAV.slice(0, 5), ...LEGACY_PRIMARY, ...NAV.slice(5)];
  const moreNav = legacyNav === 'fallback' ? [...MORE, ...LEGACY_FALLBACK] : MORE;
  const goLifecycle = useCallback((target) => {
    const prepareTarget = PREPARE_STEP_BY_VIEW[target];
    if (prepareTarget) {
      setPrepareStep(prepareTarget);
      setPrepareTab('settings');
      setView('prepare');
    }
    if (target && target !== 'industry') {
      const pref = sitePrefRef.current.siteId;
      const next = siteId || (pref && resources.some((r) => r.id === pref) ? pref : null) || (resources[0] && resources[0].id) || null;
      if (next && next !== siteId) setSiteId(next);
      if (!dataLanguage && sitePrefRef.current.dataLanguage) setDataLanguage(sitePrefRef.current.dataLanguage);
    }
    if (!prepareTarget) setView(target || 'prepare');
  }, [siteId, dataLanguage, resources]);
  // Deep-link / restore must not bypass lifecycle gates.
  useEffect(() => {
    if (!session.connected || !lifeSiteId || !lifeStatus) return;
    if (!viewAllowed(life, view)) {
      const fallback = life.cta && life.cta.view ? life.cta.view : 'industry';
      if (fallback !== view) setView(fallback);
    }
  }, [session.connected, lifeSiteId, lifeStatus, life, view]);
  const [moreOpen, setMoreOpen] = useState(false);
  const onGoPrepare = (step, targetSite) => { goLifecycle(PREPARE_STEP_BY_VIEW[step] ? step : 'prepare'); if (targetSite) setSiteId(targetSite); };
  const siteName = (id) => (resources.find((r) => r.id === id) || {}).label || null;
  const navTitle = (k) => (lifeSiteId ? lockReason(life, k, siteName(lifeSiteId)) || undefined : undefined);
  // A locked menu says why and offers the step that opens it; it never jumps to another screen by itself.
  const [lockNotice, setLockNotice] = useState(null);
  useEffect(() => { setLockNotice(null); }, [view, lifeSiteId, life.phase]);
  const openNav = (k, label) => {
    if (!lifeSiteId || viewAllowed(life, k)) { setLockNotice(null); setView(k); return; }
    setLockNotice({ view: k, label });
    loadLife(); // the reason shown must be the current one
  };
  const goPlan = (id) => { setOpenPlan(id); setView('plans'); };
  // V0.5 WP10: Plan dialogue — return to the originating conversation (website, language, provider) with a draft.
  const [dialog, setDialog] = useState(null);
  const inUse = providers.find((x) => x.id === provider) || null;
  const providerIssue = providerProblem({ provider, providers });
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
  const viewTitle = (k) => (ALL_VIEWS.find(([v]) => v === k) || [k, 'Màn hình này'])[1];
  useScreenContext('app', appScreen({ view, title: viewTitle(view), siteId, sites: resources, dataLanguage: scope.dataLanguage }));

  return (
    <div className="shell">
      <nav className="rail">
        <div className="logo">NM<small>SEO-OPS</small></div>
        {primaryNav.map(([k, label, icon]) => {
          const blocked = !!(lifeSiteId && !viewAllowed(life, k));
          return (
            <button key={k} className={`nav ${view === k ? 'on' : ''}`} onClick={() => openNav(k, label)} disabled={!session.connected && !['settings', 'skills'].includes(k)} data-nav={k} title={!session.connected && !['settings', 'skills'].includes(k) ? 'Chưa kết nối SEO-OPS' : navTitle(k)}>
              <span className="ico">{icon}</span><span>{label}</span>{blocked && <span className="nav-lock">🔒</span>}
            </button>
          );
        })}
        <button className={`nav nav-more ${moreNav.some(([k]) => k === view) ? 'on' : ''}`} onClick={() => setMoreOpen((o) => !o)} disabled={!session.connected} data-nav="more"><span className="ico">⋯</span><span>Khác</span></button>
        {(moreOpen || moreNav.some(([k]) => k === view)) && moreNav.map(([k, label, icon]) => {
          const blocked = !!(lifeSiteId && !viewAllowed(life, k));
          return (
            <button key={k} className={`nav nav-sub ${view === k ? 'on' : ''}`} onClick={() => openNav(k, label)} disabled={!session.connected} data-nav={k} title={!session.connected ? 'Chưa kết nối SEO-OPS' : navTitle(k)}>
              <span className="ico">{icon}</span><span>{label}</span>{blocked && <span className="nav-lock">🔒</span>}
            </button>
          );
        })}
      </nav>
      <div className="workspace">
        <header className="topbar">
          <div className="scope">
            {isIndustryGlobal ? (
              <div className="muted small" data-scope="industry-global">
                {view === 'website-strategy' ? 'Định hướng website' : 'Industry Context'} · Global Workspace · {resources.length} website trong phạm vi Manager (không phụ thuộc Domain Selector)
              </div>
            ) : (
              <>
                {/* Prepare and Planning cover the whole cluster and pick a website inside the part that needs one, so the
                    global selector can never narrow or mislabel what they show. Every other module keeps it. */}
                {!['prepare', 'planning', 'content-projects'].includes(view) && (
                  <label>Website
                    <select value={siteId ?? ''} onChange={(e) => setSiteId(e.target.value ? Number(e.target.value) : null)} disabled={!session.connected} data-scope="site">
                      {!needsSite && <option value="">Toàn bộ website ({resources.length})</option>}
                      {resources.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                    </select>
                  </label>
                )}
                {!['planning', 'content-projects'].includes(view) && <label>Ngôn ngữ dữ liệu
                  <select value={site ? dataLanguage : ''} onChange={(e) => setDataLanguage(e.target.value)} disabled={!site} data-scope="language">
                    {!site && <option value="">ngôn ngữ chính mỗi site</option>}
                    {site && site.languages.map((l) => <option key={l.code} value={l.code}>{l.label}{l.code === site.primaryLanguage ? ' · chính' : ''}</option>)}
                    {site && <option value="all">Tất cả ngôn ngữ</option>}
                  </select>
                </label>}
              </>
            )}
            <label>Agent Provider đang sử dụng
              <select
                value={provider}
                onChange={(e) => {
                  const next = e.target.value;
                  providerPicked.current = true;
                  setProvider(next);
                }}
                disabled={!session.connected || providers.length === 0}
                data-scope="provider"
                title="Ưu tiên Provider toàn cục — pin khi bắt đầu run/turn mới; không đổi run đang chạy"
              >
                <option value="">Chọn Agent Provider</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.usable || (!!p.quotaBlocked && p.id !== provider)}>
                    {p.label}{p.isDefault ? ' (mặc định)' : ''} · {p.status}{p.quotaBlocked ? ` · hết quota${p.quotaBlocked.scope === 'model' ? ` (${p.quotaBlocked.modelName || p.quotaBlocked.model})` : ''} đến ${new Date(p.quotaBlocked.reset_at).toLocaleString()}${p.quotaBlocked.reset_estimated ? ' (ước tính)' : ''}` : ''}
                  </option>
                ))}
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
        {session.connected && providers.length > 0 && (providerIssue
          ? <div className="banner warn small" role="status" data-provider-problem={providerIssue.code}>{providerIssue.text}{!provider || providerIssue.code === 'provider_not_usable' ? ' Đến khi đó, các nút chạy Agent không dùng được.' : ''}{view !== 'settings' && <> <button className="link" onClick={() => setView('settings')} data-act="provider-settings">Mở Settings</button></>}</div>
          : <div className="provider-use muted small" data-provider-use={provider}>Đang sử dụng: <b>{inUse ? inUse.label : provider}</b> · Model: <b data-provider-model>{modelText(inUse)}</b>{inUse && inUse.isDefault ? ' · Mặc định khi mở app' : ''} · áp dụng cho lượt mới</div>)}
        {connectError && <div className="banner danger" data-error="connect">{connectError} <button onClick={() => connect(0)}>Thử lại</button></div>}
        {session.connected && session.managerApi === false && view !== 'settings' && (
          <div className="banner warn small">Backend SEO-OPS này chưa có Native Manager API: Manager-only access, Operations, Members và một số chỉ số hiển thị “không khả dụng” (capability gap). Không dùng số liệu giả.</div>
        )}
        {lockNotice && !viewAllowed(life, lockNotice.view) && (
          <div className="banner warn lock-banner" role="status" data-lock-notice={lockNotice.view}>
            <b>{lockNotice.label} đang khóa.</b> {lockReason(life, lockNotice.view, siteName(lifeSiteId))}
            {life.cta && <button className="primary" onClick={() => { setLockNotice(null); goLifecycle(life.cta.view); }} data-act="lock-notice-go">{life.cta.label}</button>}
          </div>
        )}
        {/* Prepare explains prerequisites next to the restricted action, never as a page-wide lock banner. */}
        {session.connected && lifeSiteId && life.banner && view !== 'settings' && view !== 'prepare' && !isIndustryGlobal && (
          <div className={`banner ${life.banner.tone || 'warn'} lock-banner`} data-lock={life.phase}>
            <b>{life.banner.title}</b> {life.banner.body}
            {life.cta && view !== life.cta.view && (
              <button className="primary" onClick={() => goLifecycle(life.cta.view)} data-act="lifecycle-cta">{life.cta.label}</button>
            )}
          </div>
        )}
        {session.connected && isIndustryGlobal && (
          <div className="banner small" data-lock="industry-global">
            {view === 'website-strategy'
              ? 'Định hướng website là Global Workspace theo nhóm Industry — phân hóa vai trò và tỷ trọng cho toàn nhóm. Sang Master Strategy sẽ khôi phục Domain Selector.'
              : 'Industry Context là Global Workspace — Generate / Catalog / hoàn tất nhóm không phụ thuộc website đang chọn ở module khác. Sang Định hướng website hoặc Master Strategy sẽ tiếp tục luồng.'}
          </div>
        )}
        <main className="content">
          {session.connected && lifeSiteId && !viewAllowed(life, view) ? (
            <div className="card stack locked-view" data-locked-view={view} data-phase={life.phase}>
              <h3>Khu vực này đang khóa</h3>
              <div className="small">{life.banner ? life.banner.body : 'Hoàn tất bước khởi tạo trước.'}</div>
              <div className="row">
                {life.cta && <button className="primary" onClick={() => goLifecycle(life.cta.view)} data-act="lifecycle-cta-inline">{life.cta.label}</button>}
              </div>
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
          {view === 'planning' && session.connected && <PlanningView siteId={null} resources={resources} dataLanguage={null} provider={provider} providers={providers} setProvider={setProvider} onOpenProjects={(projectIds, month) => { setPlanTab('write'); setWriteTarget({ projectIds, month }); setView('content-projects'); }} onGoPrepare={onGoPrepare} />}
          {view === 'content-projects' && session.connected && resources.length > 0 && <ContentPlansView initialTab={planTab} initialTarget={writeTarget} siteId={siteId} resources={resources} provider={provider} onGo={goLifecycle} onGoPrepare={onGoPrepare} />}
          {view === 'prepare' && session.connected && <PrepareView key={session.connection.id}
            tab={prepareTab} onTabChange={setPrepareTab} step={prepareStep} onStepChange={setPrepareStep}
            siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} providers={providers}
            siteLabel={siteLabel} life={life} resourceCount={resources.length} onLifecycleChanged={loadLife}
            onGo={goLifecycle} sites={resources} onSelectSite={setSiteId}
          />}
          {view === 'industry' && session.connected && <IndustryView siteId={null} dataLanguage="all" provider={provider} providers={providers} siteLabel="Phạm vi Manager (global)" resourceCount={resources.length} onGo={(v) => goLifecycle(v)} onLifecycleChanged={loadLife} />}
          {view === 'website-strategy' && session.connected && <WebsiteStrategyView dataLanguage="all" provider={provider} onGo={(v) => goLifecycle(v)} />}
          {view === 'foundation' && session.connected && siteId && <FoundationView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} providers={providers} siteLabel={siteLabel} onGo={(v) => goLifecycle(v)} onUnlocked={loadLife} />}
          {view === 'master-strategy' && session.connected && siteId && <MasterStrategyView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} providers={providers} siteLabel={siteLabel} onGo={(v) => goLifecycle(v)} onLifecycleChanged={loadLife} />}
          {view === 'seo-audit' && session.connected && <SeoAuditView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} />}
          {view === 'link-pool' && session.connected && siteId && <LinkPoolView siteId={siteId} dataLanguage={scope.dataLanguage} provider={provider} />}
          {view === 'quarantine' && session.connected && <QuarantineView siteId={siteId} dataLanguage={scope.dataLanguage} />}
          {view === 'skills' && (
            <SkillEcosystemView
              siteId={siteId || (resources[0] && resources[0].id) || null}
              connected={session.connected}
              onOpenSettings={() => setView('settings')}
              systemSkills={session.connected ? <SkillsView siteId={siteId || (resources[0] && resources[0].id)} dataLanguage={scope.dataLanguage} provider={provider} /> : null}
            />
          )}
          {view === 'settings' && (
            <SettingsView settings={settings} session={session} providers={providers} provider={provider} connecting={connecting}
              onDefaultProvider={() => { if (!provider) providerPicked.current = false; return refreshProviders(); }}
              onSaved={async (s) => { setSettings(s); await connect(0); await refreshProviders(); }} onRefreshProviders={refreshProviders} onReconnect={() => connect(0)} />
          )}
          </>}
        </main>
      </div>
      <CommandDock provider={provider} app={{ view, siteId, sites: resources, connected: session.connected, connection: session.connected ? session.connection.id : null, life, title: viewTitle, setView, setSite: setSiteId }} />
    </div>
  );
}
