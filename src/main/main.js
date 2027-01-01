'use strict';

const path = require('node:path');
const { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage, session, shell } = require('electron');
const { SettingsStore } = require('./store/settings-store');
const { validateSettingsPatch } = require('./store/settings-validation');
const { DeepSeekBudget } = require('./acp/deepseek-api');
const { ConversationStore } = require('./store/conversation-store');
const { LocalDb, SqliteConversationStore } = require('./store/local-db');
const { JsonStore } = require('./core/store/json-store');
const { SessionService } = require('./session-service');
const { buildProviders } = require('./providers');
const { registerProviderAuthIpc } = require('./provider-auth/ipc');
const { registerAgentRunIpc } = require('./agent-run/ipc');
const webSession = require('./seoops/web-session');
const { createSeoOpsAdapter } = require('./adapters/seo-ops');
const { KeywordStore } = require('./adapters/seo-ops/keyword-store');
const { ManagerService } = require('./manager-service');
const { AgyImageGenerator } = require('./acp/agy-image');
const { resolveAgyBinary } = require('./runtime/process-manager');
const { resolvePhysicalDir } = require('./runtime/redirected-path');

const RENDERER_INDEX = path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html');
let win = null;
let service = null;
let providerAuth = null;
let sessionCatalogProbe = null;

// Test/dev only: isolated profile directory (used by the Electron smoke test).
if (process.env.DESKTOP_AGENT_USER_DATA) app.setPath('userData', process.env.DESKTOP_AGENT_USER_DATA);

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'Native Manager — SEO-OPS',
    minWidth: 1100,
    minHeight: 700,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The UI process can die on its own (GPU/driver, memory); turns and history live in the main process, so the
  // window is reloaded instead of staying blank. At most 3 reloads a minute to avoid a crash loop.
  const reloads = [];
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error(`[desktop-agent] renderer gone: ${details.reason} (exit ${details.exitCode})`);
    if (details.reason === 'clean-exit' || !win || win.isDestroyed()) return;
    const now = Date.now();
    while (reloads.length && now - reloads[0] > 60000) reloads.shift();
    if (reloads.length >= 3) return;
    reloads.push(now);
    win.loadFile(RENDERER_INDEX);
  });
  win.loadFile(RENDERER_INDEX);
}

function isTrustedSender(event) {
  const url = event.senderFrame && event.senderFrame.url;
  return typeof url === 'string' && url.startsWith('file://') && win && event.sender === win.webContents;
}

/** Allowlisted IPC: each channel validates its arguments; anything else is rejected. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrustedSender(event)) throw new Error('untrusted sender');
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      const error = { kind: err.kind || 'provider_error', message: err.message };
      if (err.fields && typeof err.fields === 'object') error.fields = err.fields;
      return { ok: false, error };
    }
  });
}

const int = (v) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new Error('invalid id'); return n; };
const str = (v, max = 200) => { if (typeof v !== 'string' || v.length > max) throw new Error('invalid string'); return v; };

// One window per profile: a second one would read a running job as interrupted and could write the same article twice.
const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) app.quit();
app.on('second-instance', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  if (!firstInstance) return;
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  const userData = app.getPath('userData');
  // B-43: native runtimes see the physical folder when %APPDATA% is redirected (MSIX); hand them that path.
  const profile = resolvePhysicalDir(userData);
  if (profile.redirected) console.log(`[desktop-agent] AppData is redirected; runtime profile: ${profile.physical}`);
  const settingsStore = new SettingsStore(userData, safeStorage);
  const baseUrl = () => settingsStore.get().baseUrl;
  const deepseekBudget = new DeepSeekBudget({ file: path.join(userData, 'deepseek-spend.json'), budgetUsd: () => settingsStore.get().deepseekBudgetUsd });
  const publicSettings = () => ({ ...settingsStore.publicView(), deepseekSpend: deepseekBudget.view() });
  // Web sign-in only opens SEO-OPS pages; the Agent itself uses the MCP connection key.
  const isSignedIn = async () => {
    const res = await webSession.sessionFetch(new URL('/seo', baseUrl()).toString(), { redirect: 'manual' });
    return res.status === 200;
  };
  const adapter = createSeoOpsAdapter();
  // V0.5 WP1: SQLite local state. Legacy JSON (history/, manager/) is imported idempotently and kept as a backup.
  let localDb = null;
  let storageError = null;
  try {
    localDb = new LocalDb(path.join(userData, 'native-manager.sqlite'));
    const report = localDb.importLegacy({ historyRoot: path.join(userData, 'history'), managerRoot: path.join(userData, 'manager') });
    console.log(`[desktop-agent] local db ready: +${report.conversations} conversations, +${report.records} records, ${report.skipped} sources already migrated${report.errors.length ? `, ${report.errors.length} errors` : ''}`);
  } catch (err) {
    storageError = err.message;
    console.error(`[desktop-agent] SQLite unavailable, using JSON files: ${err.message}`);
    localDb = null;
  }
  const storeFactory = localDb
    ? (product, profile, kind) => localDb.recordStore(`${product}:${profile}:${kind}`)
    : (product, profile, kind) => new JsonStore(path.join(userData, 'manager', product, profile, kind));
  const manager = new ManagerService({ adapter, rootDir: path.join(userData, 'manager'), storeFactory, profileId: () => (service && service.seo ? service.seo.profileId : null) });
  service = new SessionService({
    adapter,
    manager,
    settingsStore,
    conversations: localDb ? new SqliteConversationStore(localDb) : new ConversationStore(path.join(userData, 'history')),
    localDb,
    providers: buildProviders({ settings: () => settingsStore.get(), deepseek: { hasKey: () => settingsStore.hasDeepSeekKey(), getKey: () => settingsStore.getDeepSeekKey(), budget: deepseekBudget }, runtimeDir: path.join(profile.physical, 'runtime'), currentUser: () => (service && service.seo ? service.seo.profileId : null) }),
    workspaceRoot: path.join(profile.physical, 'workspaces'),
    emit: (event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); },
  });

  // Renderer cannot use navigator.clipboard (permission handler denies all). Copy via main-process clipboard only.
  handle('clipboard:writeText', (text) => {
    if (typeof text !== 'string') throw new Error('invalid clipboard text');
    if (text.length > 50_000_000) throw new Error('clipboard text too large');
    clipboard.writeText(text);
    return { length: text.length };
  });
  handle('settings:get', () => publicSettings());
  handle('settings:save', async (patch) => {
    const valid = validateSettingsPatch(patch); // throws per-field errors; never echoes the key
    if (valid.key) settingsStore.setKey(valid.key);
    if (valid.deepseekKey) { settingsStore.setDeepSeekKey(valid.deepseekKey); await service.stopRuntime('deepseek-api'); await service.stopRuntime('deepseek-harness'); }
    const { key: _omit, deepseekKey: _omitDeepSeek, ...rest } = valid;
    settingsStore.update(rest);
    return publicSettings();
  });
  // Personal-test opt-in for a provider blocked by a known security limitation. Consent is asked by a native
  // dialog in the main process (not by the renderer), tied to the exact finding, and can be withdrawn.
  handle('providers:acceptRisk', async (provider) => {
    const id = str(provider, 64);
    const current = (await service.listProviders()).find((p) => p.id === id);
    if (!current || !current.optIn || !current.findingId) throw Object.assign(new Error('Provider này không có lựa chọn bật thủ công.'), { kind: 'unsupported' });
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Bật provider có giới hạn bảo mật',
      message: `Bật ${current.label} cho thử nghiệm cá nhân?`,
      detail: `${String(current.reason || '').replace(/^SECURITY_BLOCKED:\s*/, '')}\n\n`
        + 'Runtime có thể đọc file trên máy ngoài workspace riêng mà không hỏi. Chỉ dùng trên máy không có file bí mật quan trọng ngoài tầm kiểm soát. '
        + 'Desktop vẫn từ chối shell và thao tác ghi, giữ workspace riêng, không cấp thêm quyền. Đây không phải phê duyệt phát hành.',
      buttons: ['Hủy', 'Tôi hiểu rủi ro, bật'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (response !== 1) return { accepted: false };
    const ra = { ...(settingsStore.get().riskAcceptance || {}) };
    ra[id] = { findingId: current.findingId, at: new Date().toISOString() };
    settingsStore.update({ riskAcceptance: ra });
    return { accepted: true };
  });
  handle('providers:revokeRisk', async (provider) => {
    const id = str(provider, 64);
    const ra = { ...(settingsStore.get().riskAcceptance || {}) };
    delete ra[id];
    settingsStore.update({ riskAcceptance: ra });
    await service.stopRuntime(id);
    return { accepted: false };
  });
  // V0.6: a survey loop left "running" by an earlier process is shown as interrupted (resume continues from the server ledger).
  const recovered = new Set();
  handle('seoops:connect', async () => {
    const r = await service.connectSeoOps();
    try {
      const prof = service.seo && service.seo.profileId;
      if (manager.foundation && prof && !recovered.has(prof)) { recovered.add(prof); manager.foundation.recoverInterrupted(); }
    } catch { /* local state only */ }
    return r;
  });
  // V0.5 WP1: UI selection (website, data language, provider, view) survives restarts. No secrets.
  const UI_KEYS = ['siteId', 'dataLanguage', 'provider', 'view'];
  handle('ui:get', () => (localDb ? localDb.getState('ui.selection', {}) : {}));
  // V0.5 WP11: Content Plan defaults per website (manual fallback parameters + publish writers). No secrets.
  const SCOPES = ['outside_projects', 'inside_projects', 'entire_site'];
  handle('cp:defaults:get', (siteId) => (localDb ? (localDb.getState('content.defaults', {})[String(int(siteId))] || null) : null));
  handle('cp:defaults:set', (siteId, d) => {
    if (!localDb) return null;
    const all = localDb.getState('content.defaults', {});
    const count = Math.max(1, Math.min(200, Number(d && d.count) || 20));
    const rewritePercent = Math.max(0, Math.min(100, Number(d && d.rewritePercent) || 0));
    const scope = SCOPES.includes(d && d.scope) ? d.scope : 'outside_projects';
    const writerIds = Array.isArray(d && d.writerIds) ? d.writerIds.slice(0, 50).map(int) : [];
    all[String(int(siteId))] = { count, rewritePercent, scope, writerIds, savedAt: new Date().toISOString() };
    localDb.setState('content.defaults', all);
    return all[String(int(siteId))];
  });
  handle('ui:set', (patch) => {
    if (!localDb) return {};
    const cur = localDb.getState('ui.selection', {});
    const next = { ...cur };
    for (const k of UI_KEYS) {
      if (!patch || !(k in patch)) continue;
      const v = patch[k];
      if (v === null) next[k] = null;
      else if (k === 'siteId') next[k] = int(v);
      else next[k] = str(String(v), 64);
    }
    return localDb.setState('ui.selection', next);
  });
  handle('storage:status', () => ({ engine: localDb ? 'sqlite' : 'json', error: storageError, ...(localDb ? localDb.stats() : {}), lastAdoption: service.lastAdoption || null, keyStorage: settingsStore.hasKey() ? 'os-keystore' : 'none' }));
  // --- Native Manager Workspace ---------------------------------------------------------------------
  const scopeArg = (s) => ({ siteId: s && s.siteId != null ? int(s.siteId) : null, dataLanguage: s && s.dataLanguage ? str(s.dataLanguage, 16) : null });
  const assertScope = (s) => { if (s.siteId) service.assertDataLanguage(s.siteId, s.dataLanguage || service.defaultDataLanguage(s.siteId)); return s; };
  const obj = (v, max = 400000) => { if (!v || typeof v !== 'object' || JSON.stringify(v).length > max) throw new Error('invalid object'); return v; };
  handle('manager:session', () => manager.session());
  handle('manager:dashboard', (templateId, scope) => manager.dashboard(str(templateId, 80), assertScope(scopeArg(scope))));
  handle('templates:list', () => manager.templates());
  handle('templates:get', (id) => manager.template(str(id, 80)));
  handle('templates:version', (id, version) => manager.templateVersion(str(id, 80), Number.isInteger(version) && version >= 0 ? version : int(version)));
  handle('templates:draft', (id, change) => manager.templateDraft(str(id, 80), obj(change)));
  handle('templates:preview', (definition, scope) => manager.templatePreview(obj(definition), assertScope(scopeArg(scope))));
  handle('templates:propose', (id, change) => manager.proposeTemplateChange(str(id, 80), obj(change)));
  handle('plans:list', () => manager.plans());
  handle('plans:get', (id) => manager.plan(str(id, 80)));
  handle('plans:update', (id, body) => manager.updatePlan(str(id, 80), obj(body)));
  handle('plans:validate', (id) => manager.validatePlan(str(id, 80)));
  handle('plans:approve', (id, hash) => manager.approvePlan(str(id, 80), str(hash, 64)));
  handle('plans:reject', (id, reason) => manager.rejectPlan(str(id, 80), str(reason || '', 500)));
  handle('plans:execute', (id) => manager.executePlan(str(id, 80)));
  // --- Plan V2 (V0.4) ------------------------------------------------------------------------------------
  const refList = (v) => { if (v == null) return undefined; if (!Array.isArray(v) || v.length > 5000) throw new Error('invalid refs'); return v.map((x) => str(x, 60)); };
  handle('plans2:list', () => manager.plansV2());
  handle('plans2:get', (id, refresh) => manager.planV2(str(id, 80), { refresh: refresh === true }));
  handle('plans2:select', (id, groupId, refs) => manager.planV2Select(str(id, 80), str(groupId, 60), refList(refs) || []));
  handle('plans2:approve', (id, groupId, refs, hash) => manager.planV2Approve(str(id, 80), str(groupId, 60), { refs: refList(refs), hash: hash ? str(hash, 64) : null }));
  handle('plans2:reject', (id, groupId, reason) => manager.planV2Reject(str(id, 80), str(groupId, 60), str(reason || '', 500)));
  handle('plans2:handoff', (id, groupId) => manager.planV2Handoff(str(id, 80), str(groupId, 60)));
  handle('plans2:quickFixStart', (id, groupId) => manager.planV2StartQuickFix(str(id, 80), str(groupId, 60)));
  handle('plans2:execute', (id, groupId) => manager.planV2Execute(str(id, 80), str(groupId, 60)));
  handle('plans2:executeDirect', (id, groupId, refs) => manager.planV2ExecuteDirect(str(id, 80), str(groupId, 60), refList(refs)));
  handle('plans2:dependencies', (id, ref) => manager.planV2Dependencies(str(id, 80), str(ref, 40)));
  handle('plans2:remediation', (parentId, p) => manager.planV2CreateRemediation(str(parentId, 80), {
    sourceRef: str(p && p.sourceRef, 40), from: str(p && p.from, 300), to: str(p && p.to, 300),
    treatments: (Array.isArray(p && p.treatments) && p.treatments.length <= 1000 ? p.treatments : []).map((t) => ({ ref: str(t.ref, 40), treatment: str(t.treatment, 20), title: t.title ? str(t.title, 500) : '', note: t.note ? str(t.note, 500) : '', score: typeof t.score === 'number' ? t.score : null })),
  }));
  handle('plans2:tracking', (id) => manager.planV2RefreshTracking(str(id, 80)));
  handle('refs:suggest', (req) => manager.referenceSuggest({ siteId: int(req && req.siteId), query: req && req.query ? str(req.query, 80) : '', kind: req && req.kind ? str(req.kind, 16) : null, dataLanguage: req && req.dataLanguage ? str(req.dataLanguage, 16) : 'all' }));
  handle('plans2:knowledge', (id, text) => manager.planKnowledgeFeedback(str(id, 80), str(text, 2000)));
  handle('plans2:addDependency', (id, dep) => manager.planV2AddDependency(str(id, 80), { planId: str(dep && dep.planId, 80), groupId: dep && dep.groupId ? str(dep.groupId, 60) : null, reason: dep && dep.reason ? str(dep.reason, 500) : '', required: !(dep && dep.required === false) }));
  handle('topicGroups:status', (scope) => manager.topicGroupStatus(assertScope(scopeArg(scope))));
  handle('topicGroups:prepare', (scope, refresh) => manager.topicGroupPrepare(assertScope(scopeArg(scope)), refresh === true));
  handle('plans2:quickFixStatus', (runRef) => manager.planV2QuickFixStatus(str(runRef, 60)));
  handle('plans2:quickFixRetry', (runRef) => manager.planV2QuickFixRetry(str(runRef, 60)));
  handle('plans2:quickFixCancel', (runRef) => manager.planV2QuickFixCancel(str(runRef, 60)));
  // --- V0.5 WP9 Native content execution (Content Project items; no WordPress publish) -------------------
  const taskList = (v) => { if (!Array.isArray(v) || v.length > 500) throw new Error('invalid task ids'); return v.map(int); };
  const taskSites = (v) => { if (!Array.isArray(v) || !v.length || v.length > 100) throw new Error('invalid websites'); return v.map((s) => ({ siteId: int(s && s.siteId), dataLanguage: str(s && s.dataLanguage, 8), taskIds: taskList(s && s.taskIds) })); };
  handle('content:queue', (req) => manager.contentQueue({ siteId: int(req && req.siteId), month: req && req.month ? str(req.month, 7) : null, taskIds: req && req.taskIds ? req.taskIds.map(int).slice(0, 500) : null }));
  handle('content:start', (req) => manager.contentStart({ sites: taskSites(req && req.sites), provider: str(req && req.provider, 80), origin: req && req.origin ? { planId: req.origin.planId ? str(req.origin.planId, 80) : null } : null, save: !(req && req.save === false), images: !!(req && req.images === true), regenerate: !!(req && req.regenerate === true), note: req && req.note ? str(req.note, 1000) : null }));
  handle('content:status', () => manager.contentStatus());
  handle('content:cancel', () => manager.contentCancel());
  handle('content:resume', (req) => manager.contentResume({ provider: req && req.provider ? str(req.provider, 80) : null }));
  handle('images:add', (req) => {
    if (!req || !Array.isArray(req.items) || !req.items.length || req.items.length > 100) throw new Error('invalid products');
    return manager.imagesAdd({ items: req.items.map((i) => ({ siteId: int(i && i.siteId), taskId: int(i && i.taskId), title: i.title ? str(i.title, 300) : null, existing: i.existing === true, redo: Array.isArray(i.redo) ? i.redo.slice(0, 4).map((k) => str(k, 16)) : [], description: i.description ? str(i.description, 500) : null, ...(i.kind === 'article' ? { kind: 'article', source: i.source === 'manual' ? 'manual' : 'antigravity', provider: i.provider ? str(i.provider, 80) : null, dataLanguage: i.dataLanguage ? str(i.dataLanguage, 8) : null, replan: i.replan === true } : {}) })) });
  });
  const page = (req) => ({ siteId: int(req && req.siteId), taskId: int(req && req.taskId) });
  handle('articleImages:read', (req) => manager.articleImages(page(req)));
  handle('articleImages:preview', (req) => manager.articleImagePreview({ ...page(req), slot: str(req.slot, 16) }));
  handle('articleImages:decide', (req) => manager.articleImageDecide({ ...page(req), slot: str(req.slot, 16), decision: str(req.decision, 8), comment: req.comment ? str(req.comment, 600) : null }));
  handle('articleImages:manual', (req) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(req && req.mime)) throw new Error('Chỉ nhận ảnh JPG, PNG hoặc WebP.');
    if (typeof req.base64 !== 'string' || req.base64.length > 11200000 || !/^[A-Za-z0-9+/]+=*$/.test(req.base64)) throw new Error('Ảnh tối đa 8 MB.');
    return manager.articleImageManual({ ...page(req), slot: str(req.slot, 16), mime: req.mime, base64: req.base64 });
  });
  handle('audit:read', (req) => manager.auditRead(page(req)));
  handle('audit:start', (req) => manager.auditStart({ ...page(req), kind: req.kind === 'suggest' ? 'suggest' : 'fix', dataLanguage: str(req.dataLanguage, 8), provider: str(req.provider, 80), note: req.note ? str(req.note, 1000) : null }));
  handle('audit:status', (req) => manager.auditStatus(page(req)));
  handle('audit:accept', (req) => { if (!Array.isArray(req && req.indexes) || req.indexes.length > 20) throw new Error('invalid sections'); return manager.auditAccept({ ...page(req), indexes: req.indexes.map((n) => { if (!Number.isInteger(n) || n < 0) throw new Error('invalid section'); return n; }) }); });
  handle('images:status', () => manager.imagesStatus());
  handle('images:stop', () => manager.imagesStop());
  handle('images:resume', () => manager.imagesResume());
  handle('images:usage', () => manager.imagesUsage());
  // --- Content Planning / Quarantine / Link Pool / SEO Audit / Skills (V0.3) ------------------------------
  manager.setTaskRunner((req) => service.runTask(req));
  manager.setImageGenerator(new AgyImageGenerator({ binary: () => resolveAgyBinary(settingsStore.get().agyPath) }));
  manager.setProviderPrefs((providerId) => service.providerPrefs(providerId));
  manager.setProviderValidator((providerId) => service.validateProviderSelection(providerId));
  manager.setProviderQuotaCheck((providerId, model) => service.quotaBlock(providerId, model));
  manager.workspaceDirForTask = (siteId, dataLanguage, provider, scope = null) => service.workspaceDir(siteId, dataLanguage, provider, scope);
  manager.setConversationReader(({ conversationId, siteId = 0, dataLanguage = 'all', provider, findById = false }) => {
    if (!service || !service.seo || !conversationId) return null;
    if (findById && typeof service.conversations.findById === 'function') {
      return service.conversations.findById(service.seo.profileId, conversationId);
    }
    if (!provider) return null;
    return service.conversations.get(service.seo.profileId, siteId == null ? 0 : Number(siteId) || 0, dataLanguage || 'all', provider, conversationId);
  });
  manager.setConversationLister(({ siteId = 0, dataLanguage = 'all', provider }) => {
    if (!service || !service.seo || !provider) return [];
    try {
      return service.conversations.list(service.seo.profileId, siteId == null ? 0 : Number(siteId) || 0, dataLanguage || 'all', provider) || [];
    } catch {
      return [];
    }
  });
  manager.setEmitter((event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); });
  // Cancel Industry Global Task through SessionService when Industry runner requests it.
  manager.cancel = (conversationId) => (service && typeof service.cancel === 'function' ? service.cancel(conversationId) : false);
  const P = () => { if (!manager.planning) throw Object.assign(new Error('Sản phẩm này không có Content Planning.'), { kind: 'unsupported' }); return manager.planning; };
  const S = () => { const s = manager.ctx().skills; if (!s) throw Object.assign(new Error('Sản phẩm này không có Skills.'), { kind: 'unsupported' }); return s; };
  const ref = (v) => str(v, 80);
  const refs = (v) => { if (!Array.isArray(v) || v.length > 400) throw new Error('invalid refs'); return v.map((x) => str(x, 40)); };
  const ids = (v) => { if (!Array.isArray(v) || v.length > 1000) throw new Error('invalid ids'); return v.map(int); };
  const month = (v) => { const m = str(v, 7); if (!/^\d{4}-\d{2}$/.test(m)) throw new Error('invalid month'); return m; };
  const lang = (v) => (v ? str(v, 16) : null);
  const scopeOf = (r) => ({ siteId: int(r && r.siteId), dataLanguage: lang(r && r.dataLanguage) });
  const ARTICLE_SCOPES = ['outside_projects', 'inside_projects', 'entire_site'];
  handle('cp:stats', (r) => P().stats({ ...scopeOf(r), scope: ARTICLE_SCOPES.includes(r && r.scope) ? r.scope : 'outside_projects', count: r && r.count ? int(r.count) : null, rewritePercent: Math.max(0, Math.min(100, Number(r && r.rewritePercent) || 0)) }));
  handle('cp:create', (r) => P().createPlan({ ...scopeOf(r), scope: ARTICLE_SCOPES.includes(r.scope) ? r.scope : 'outside_projects', count: int(r.count), rewritePercent: Math.max(0, Math.min(100, Number(r.rewritePercent) || 0)), acceptShortage: r.acceptShortage === true, title: r.title ? str(r.title, 300) : '', expectedRewrite: Number.isInteger(r.expectedRewrite) ? r.expectedRewrite : null, expectedNew: Number.isInteger(r.expectedNew) ? r.expectedNew : null }));
  handle('cp:list', (siteId) => P().list(siteId ? int(siteId) : null));
  handle('cp:get', (planRef, siteId) => P().get(ref(planRef), siteId ? int(siteId) : null));
  handle('cp:ideasStart', (r) => P().startIdeas({
    ...scopeOf(r), provider: str(r.provider, 64), instruction: r.instruction ? str(r.instruction, 4000) : '',
    targets: (() => { if (!Array.isArray(r.targets) || !r.targets.length || r.targets.length > 10) throw new Error('invalid targets'); return r.targets.map((t) => ({ planRef: ref(t.planRef), refs: t.refs ? refs(t.refs) : null })); })(),
  }));
  handle('cp:ideasStatus', () => P().ideasStatus());
  handle('cp:ideasCancel', (siteId) => P().cancelIdeas(int(siteId)));
  handle('cp:ideas', (r) => P().generateIdeas({ ...scopeOf(r), planRef: ref(r.planRef), provider: str(r.provider, 64), refs: r.refs ? refs(r.refs) : null }));
  handle('cp:edit', (planRef, itemRef, fields, siteId) => P().edit(ref(planRef), str(itemRef, 40), obj(fields, 20000), siteId ? int(siteId) : null));
  handle('cp:exclude', (planRef, list, excluded, siteId, reason) => P().exclude(ref(planRef), refs(list), excluded !== false, siteId ? int(siteId) : null, reason ? { code: str(reason.code, 24), ...(reason.note ? { note: str(reason.note, 500) } : {}) } : null));
  handle('cp:quarantine', (planRef, list, reason) => P().quarantine(ref(planRef), refs(list), reason ? str(reason, 1000) : null));
  handle('cp:cancel', (planRef) => P().cancel(ref(planRef)));
  handle('cp:writers', (m) => P().writers(month(m)));
  handle('cp:linkTargets', (planRef, siteId, itemRef) => P().linkTargets(ref(planRef), int(siteId), [str(itemRef, 40)], 12));
  handle('cp:linkNeeds', (siteId, planRefs) => P().linkNeeds(int(siteId), (Array.isArray(planRefs) ? planRefs : []).slice(0, 20).map(ref)));
  handle('cp:setLinks', (planRef, siteId, itemRef, links) => P().setLinks(ref(planRef), int(siteId), str(itemRef, 40), (Array.isArray(links) ? links : []).slice(0, 10).map((l) => ({ article_id: int(l && l.article_id), anchor: str((l && l.anchor) || '', 200) }))));
  handle('cp:publish', (planRef, m, writerIds) => P().publish(ref(planRef), month(m), ids(writerIds)));
  const PV2 = () => { if (!manager.planningV2) throw Object.assign(new Error('Sản phẩm này không có Planning V2.'), { kind: 'unsupported' }); return manager.planningV2; };
  // Planning Agent runs with the Planning Context tool: Native Agent Core, restricted profile, ONE allow rule
  // (capability planning.context). DESKTOP_AGENT_PLANNING_MOCK_AGENT (tests/E2E only) runs the Desktop mock agent
  // on the `mock-acp` provider: no real AI.
  if (manager.planningV2 && typeof manager.planningV2.setAgentRuntime === 'function') {
    const { planningAgentFactory } = require('./planning/context-tool');
    const plMock = process.env.DESKTOP_AGENT_PLANNING_MOCK_AGENT && /\.js$/.test(process.env.DESKTOP_AGENT_PLANNING_MOCK_AGENT) && require('node:fs').existsSync(process.env.DESKTOP_AGENT_PLANNING_MOCK_AGENT) ? process.env.DESKTOP_AGENT_PLANNING_MOCK_AGENT : null;
    manager.planningV2.setAgentRuntime({
      createAgent: planningAgentFactory({ baseDir: path.join(userData, 'planning', 'agent'), mockAgentPath: plMock }),
      model: async (providerId) => { try { return providerAuth ? ((await providerAuth.preferences()).models || {})[providerId] || null : null; } catch { return null; } },
      mockProvider: !!plMock,
    });
  }
  const siteOrEmpty = (siteId) => (siteId ? { site_id: int(siteId) } : {});
  handle('planning:bootstrap', (siteId) => PV2().call('bootstrap', 'GET', siteOrEmpty(siteId)));
  handle('planning:overview', (siteId, m) => PV2().call('overview', 'GET', { ...siteOrEmpty(siteId), month: m ? month(m) : undefined }));
  handle('planning:sessions', (siteId) => PV2().call('sessions', 'GET', siteOrEmpty(siteId)));
  handle('planning:plans', (siteId) => PV2().call('plans', 'GET', siteOrEmpty(siteId)));
  handle('planning:settings', (m) => PV2().call('settings', 'GET', m ? { month: month(m) } : {}));
  handle('planning:settingsSave', (body) => PV2().call('settings-save', 'POST', obj(body, 20000)));
  handle('planning:ideas', (siteId) => PV2().call('ideas', 'GET', siteOrEmpty(siteId)));
  handle('planning:ideasAdd', (siteId, ideas) => PV2().call('ideas-add', 'POST', { site_id: int(siteId), ideas: Array.isArray(ideas) ? ideas.slice(0, 100) : [] }));
  handle('planning:history', (siteId) => PV2().call('history', 'GET', siteOrEmpty(siteId)));
  handle('planning:gscStatus', (siteId) => PV2().call('gsc-status', 'GET', siteOrEmpty(siteId)));
  handle('planning:gscMappingPreview', () => PV2().call('gsc-mapping-preview', 'GET', { refresh: '1' }));
  handle('planning:gscMappingConfirm', (mappings) => PV2().call('gsc-mapping-confirm', 'POST', {
    mappings: Array.isArray(mappings) ? mappings.slice(0, 20).map((row) => ({
      site_id: int(row && row.site_id),
      property_url: str(String((row && row.property_url) || ''), 255),
    })) : [],
  }));
  handle('planning:gscSync', (siteId) => PV2().call('gsc-sync', 'POST', { site_id: int(siteId) }));
  handle('planning:gscSyncAll', () => PV2().call('gsc-sync-all', 'POST', {}));
  handle('planning:gscRetryFailed', () => PV2().call('gsc-retry-failed', 'POST', {}));
  handle('planning:gscRunStatus', (runRef) => PV2().call('gsc-run-status', 'GET', runRef ? { run_ref: str(String(runRef), 40) } : {}));
  handle('planning:openGscPage', (relPath) => {
    const pathName = str(relPath, 300);
    if (!/^\/seo\/settings\/api(?:\/create|\/google-search-console\/\d+\/edit)?$/.test(pathName)) {
      throw Object.assign(new Error('Chỉ mở được trang cấu hình Google Search Console của SEO-OPS.'), { kind: 'unsupported' });
    }
    const base = new URL(settingsStore.get().baseUrl);
    const target = new URL(pathName, base);
    if (target.origin !== base.origin) throw Object.assign(new Error('Chỉ mở được trang SEO-OPS.'), { kind: 'unsupported' });
    return shell.openExternal(target.toString());
  });
  handle('planning:gscBlank', (siteId, reason) => PV2().call('gsc-blank', 'POST', { site_id: int(siteId), reason: str(reason, 1000) }));
  handle('planning:sessionCreate', (body) => PV2().call('session-create', 'POST', obj(body, 20000)));
  handle('planning:sessionApprove', (sessionRef, reason) => PV2().call('session-approve', 'POST', { session_ref: ref(sessionRef), reason: reason ? str(reason, 1000) : '' }));
  handle('planning:agentManual', () => PV2().call('agent-manual', 'GET', {}));
  handle('planning:planCreate', (body) => PV2().call('plan-create', 'POST', obj(body, 20000)));
  handle('planning:execPreview', (planRef, m, writerIds) => PV2().call('execution-preview', 'POST', { plan_ref: ref(planRef), month: month(m), writer_ids: ids(writerIds) }));
  handle('planning:execConfirm', (planRef, m, writerIds, hash) => PV2().call('execution-confirm', 'POST', { plan_ref: ref(planRef), month: month(m), writer_ids: ids(writerIds), preview_hash: str(hash, 80) }));
  handle('planning:compare', (left, right) => PV2().call('history-compare', 'GET', { left_ref: ref(left), right_ref: ref(right) }));
  handle('planning:addItems', (planRef, items) => PV2().call('plan-add-items', 'POST', { plan_ref: ref(planRef), items: Array.isArray(items) ? items.slice(0, 100) : [] }));
  handle('planning:approveItem', (planRef, itemRef) => PV2().call('plan-approve-item', 'POST', { plan_ref: ref(planRef), item_ref: str(itemRef, 40) }));
  handle('planning:catalog', (m) => PV2().call('catalog', 'GET', m ? { month: month(m) } : {}));
  handle('planning:keywordSearch', (siteId, q) => PV2().call('keyword-search', 'GET', { site_id: int(siteId), q: q ? str(q, 200) : '' }));
  handle('planning:articleSearch', (siteId, q) => PV2().call('article-search', 'GET', { site_id: int(siteId), q: q ? str(q, 200) : '' }));
  handle('planning:sessionShow', (sessionRef) => PV2().call('session-show', 'GET', { session_ref: ref(sessionRef) }));
  handle('planning:sessionRevise', (body) => PV2().call('session-revise', 'POST', obj(body, 40000)));
  handle('planning:planShow', (planRef) => PV2().call('plan-show', 'GET', { plan_ref: ref(planRef) }));
  handle('planning:planCandidates', (planRef, q) => PV2().call('plan-candidates', 'GET', { plan_ref: ref(planRef), q: q ? str(q, 200) : '' }));
  handle('planning:approveBulk', (planRef, itemRefs, siteId) => PV2().call('plan-approve-bulk', 'POST', { plan_ref: ref(planRef), ...siteOrEmpty(siteId), item_refs: refs(itemRefs) }));
  handle('planning:removeItem', (planRef, itemRef) => PV2().call('plan-remove-item', 'POST', { plan_ref: ref(planRef), item_ref: str(itemRef, 40) }));
  handle('planning:saveProposal', (planRef, itemRef, proposal) => PV2().call('plan-save-proposal', 'POST', { plan_ref: ref(planRef), item_ref: str(itemRef, 40), proposal: obj(proposal, 20000) }));
  handle('planning:ideasIntake', (siteId, keywords) => PV2().call('ideas-intake', 'POST', { site_id: int(siteId), keywords: Array.isArray(keywords) ? keywords.slice(0, 100) : [] }));
  handle('planning:ideasGenerate', (body) => PV2().call('ideas-generate', 'POST', obj(body, 40000)));
  handle('planning:ideasHistory', (siteId) => PV2().call('ideas-history', 'GET', siteOrEmpty(siteId)));
  handle('planning:agentContext', (sessionRef) => PV2().call('agent-context', 'GET', sessionRef ? { session_ref: ref(sessionRef) } : {}));
  handle('planning:agentValidate', (proposal) => PV2().call('agent-validate', 'POST', { proposal: obj(proposal, 40000) }));
  handle('planning:agentPersist', (sessionRef, proposal) => PV2().call('agent-persist', 'POST', { session_ref: ref(sessionRef), proposal: obj(proposal, 40000) }));
  handle('planning:agentAnalyze', (req) => PV2().analyzeOverview({ provider: req && req.provider ? str(req.provider, 64) : '', siteId: req && req.siteId ? int(req.siteId) : null, dataLanguage: req && req.dataLanguage ? str(req.dataLanguage, 16) : null, sessionRef: req && req.sessionRef ? ref(req.sessionRef) : null }));
  handle('planning:agentIdeas', (req) => PV2().generateIdeas({ provider: str(req.provider, 64), siteId: req.siteId ? int(req.siteId) : null, dataLanguage: req.dataLanguage ? str(req.dataLanguage, 16) : null, planRef: req.planRef ? ref(req.planRef) : null, ideas: Array.isArray(req.ideas) ? req.ideas.slice(0, 50) : [] }));
  handle('planning:agentCancel', () => PV2().cancel());
  handle('planning:gscRetry', (siteId) => PV2().call('gsc-retry', 'POST', { site_id: int(siteId) }));
  handle('planning:linkAttach', (body) => PV2().call('link-attach', 'POST', obj(body, 20000)));
  handle('planning:execCancel', (projectId) => PV2().call('execution-cancel', 'POST', { project_id: int(projectId) }));
  // Owner-wide automation: short requests only; the backend owns state, the Desktop only polls and runs the Agent step.
  const sref = (v) => (v ? ref(v) : '');
  const pct = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 100) throw new Error('invalid percent'); return n; };
  handle('planning:sessionStart', (body) => PV2().call('session-start', 'POST', { duration_months: int(body && body.duration_months), new_percent: pct(body && body.new_percent), ...(body && body.start_month ? { start_month: month(body.start_month) } : {}) }));
  handle('planning:sessionBoard', (sessionRef) => PV2().call('session-board', 'GET', sessionRef ? { session_ref: ref(sessionRef) } : {}));
  handle('planning:sessionAdvance', (sessionRef) => PV2().call('session-advance', 'POST', { session_ref: sref(sessionRef) }));
  handle('planning:sessionRetry', (sessionRef) => PV2().call('session-retry', 'POST', { session_ref: sref(sessionRef) }));
  handle('planning:sessionAnalyze', (req) => PV2().analyzeSession({ provider: req && req.provider ? str(req.provider, 64) : '', sessionRef: req && req.sessionRef ? ref(req.sessionRef) : '', dataLanguage: req && req.dataLanguage ? str(req.dataLanguage, 16) : null }));
  handle('planning:sessionAdjust', (sessionRef, body) => PV2().call('session-adjust', 'POST', { session_ref: sref(sessionRef), ...obj(body, 20000) }));
  handle('planning:sessionReanalyze', (sessionRef) => PV2().call('session-reanalyze', 'POST', { session_ref: sref(sessionRef), confirm: true }));
  handle('planning:sessionDeploy', (sessionRef, workPlanHash) => PV2().call('session-deploy', 'POST', { session_ref: sref(sessionRef), work_plan_hash: typeof workPlanHash === 'string' ? workPlanHash.slice(0, 128) : '' }));
  // Draft staff plan (read only) + Owner decisions on exceptions + approval without assigning staff.
  handle('planning:sessionApprovePlan', (sessionRef) => PV2().call('session-approve-plan', 'POST', { session_ref: sref(sessionRef) }));
  handle('planning:sessionCancel', (sessionRef) => PV2().call('session-cancel', 'POST', { session_ref: sref(sessionRef) }));
  handle('planning:sessionWorkPlan', (sessionRef, m) => PV2().call('session-work-plan', 'GET', { session_ref: sref(sessionRef), ...(m ? { month: month(m) } : {}) }));
  handle('planning:sessionWorkPlanDecide', (sessionRef, m, decisions) => {
    const clean = {};
    for (const [k, v] of Object.entries(obj(decisions, 20000))) {
      if (!/^dup:[a-f0-9]{12}$/.test(k)) throw new Error('invalid exception key');
      if (v !== null && !['recommended', 'keep_all', 'hold_all'].includes(v) && !/^keep_site:[1-9]\d{0,9}$/.test(String(v))) throw new Error('invalid decision');
      clean[k] = v;
    }
    return PV2().call('session-work-plan-decide', 'POST', { session_ref: sref(sessionRef), ...(m ? { month: month(m) } : {}), decisions: clean });
  });
  // Agent assessment of duplicates without evidence (planning_context tool through Native Agent Core). Assigns nothing.
  handle('planning:sessionWorkPlanAssess', (req) => PV2().assessDuplicates({ provider: req && req.provider ? str(req.provider, 64) : '', sessionRef: req && req.sessionRef ? sref(req.sessionRef) : '', month: req && req.month ? month(req.month) : null }));
  // Part of a month: chosen employees and/or websites. The hash is the one of the preview the Owner confirmed.
  const handoffSelection = (sel) => {
    // Articles picked in the list, by the key of the staff plan: "<site>:<kind>:<id>".
    const keys = (v) => { const list = Array.isArray(v) ? v : []; if (list.length > 1000 || list.some((k) => !/^\d+:[a-z_]+:\d+$/.test(String(k)))) throw new Error('invalid selection'); return list.map(String); };
    const ids = (v) => { const list = Array.isArray(v) ? v : []; if (list.length > 200) throw new Error('invalid selection'); return list.map(int); };
    const out = { month: month(sel && sel.month), staff_ids: ids(sel && sel.staff_ids), site_ids: ids(sel && sel.site_ids), item_keys: keys(sel && sel.item_keys) };
    if (!out.staff_ids.length && !out.site_ids.length && !out.item_keys.length) throw new Error('invalid selection');
    return out;
  };
  handle('planning:sessionHandoffPreview', (sessionRef, sel) => PV2().call('session-handoff-preview', 'POST', { session_ref: ref(sessionRef), ...handoffSelection(sel) }));
  handle('planning:sessionHandoff', (sessionRef, sel, hash) => {
    if (!/^[a-f0-9]{64}$/.test(String(hash))) throw new Error('invalid hash');
    return PV2().call('session-handoff', 'POST', { session_ref: ref(sessionRef), ...handoffSelection(sel), batch_hash: hash });
  });
  handle('planning:schedule', (m) => PV2().call('schedule', 'GET', { month: month(m) }));
  handle('planning:scheduleDeploy', (sessionRef, m) => PV2().call('schedule-deploy', 'POST', { session_ref: sref(sessionRef), month: month(m) }));
  handle('planning:standaloneDeploy', (planRef) => PV2().call('standalone-deploy', 'POST', { plan_ref: ref(planRef) }));
  handle('planning:historySessions', () => PV2().call('history-sessions', 'GET', {}));
  handle('planning:prepareReadiness', () => PV2().call('prepare-readiness', 'GET', {}));
  // Reads behind a POST: the state of Prepare per website, and which running plans were built on another version of a part.
  handle('planning:prepareAudit', () => PV2().call('prepare-audit', 'POST', {}));
  handle('planning:prepareImpact', (siteId, layer) => {
    if (!['industry_context', 'market_research', 'website_direction', 'master_strategy', 'keyword_foundation'].includes(layer)) throw new Error('invalid part');
    return PV2().call('prepare-impact', 'POST', { site_id: int(siteId), layer, change: { kind: 'version' } });
  });
  // Owner review export: read only on the backend; ZIP of UTF-8 Markdown/JSON saved where the Owner chooses.
  handle('planning:sessionExport', async (sessionRef) => {
    const out = await PV2().exportSession(sref(sessionRef));
    const { zip } = require('./core/backup');
    const buffer = zip(out.files.map((f) => ({ name: String(f.name).replace(/[^A-Za-z0-9._-]/g, '_'), data: Buffer.from(String(f.content ?? ''), 'utf8') })));
    const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Lưu báo cáo phiên kế hoạch', defaultPath: out.filename, filters: [{ name: 'ZIP', extensions: ['zip'] }] });
    if (canceled || !filePath) return { saved: false };
    require('node:fs').writeFileSync(filePath, buffer);
    return { saved: true, path: filePath, files: out.files.map((f) => f.name), bytes: buffer.length, missing: (out.manifest && out.manifest.missing) || [] };
  });
  handle('planning:plansScoped', (scope, siteId) => PV2().call('plans', 'GET', { ...siteOrEmpty(siteId), scope: scope === 'child' ? 'child' : 'standalone' }));

  handle('quarantine:list', (siteId, type, page) => P().quarantineList(siteId ? int(siteId) : null, type ? str(type, 16) : null, page ? int(page) : 1));
  handle('quarantine:restore', (siteId, type, list) => P().quarantineRestore(int(siteId), str(type, 16), ids(list)));
  // WordPress admin link of a quarantined article: resolved by the backend list, never a renderer-supplied URL.
  handle('quarantine:openWp', async (siteId, objectRef) => {
    const r = str(objectRef, 40);
    for (let page = 1; page <= 20; page++) {
      const res = await P().quarantineList(int(siteId), 'article', page);
      const hit = (res.items || []).find((i) => i.ref === r);
      if (hit) {
        if (!hit.wp_admin_url || !/^https?:\/\//i.test(hit.wp_admin_url)) throw Object.assign(new Error('Không có liên kết WP Admin cho bài này.'), { kind: 'unsupported' });
        return shell.openExternal(hit.wp_admin_url);
      }
      if (!res.items || res.items.length === 0 || page * (res.per_page || 50) >= (res.total || 0)) break;
    }
    throw Object.assign(new Error('Không tìm thấy mục cách ly.'), { kind: 'unsupported' });
  });
  // Kho từ khóa: numbers and keywords as Planning sees them.
  const KS = () => { const p = P(); return new KeywordStore((...a) => p.call(...a)); };
  handle('kws:overview', () => KS().overview());
  handle('kws:site', (siteId) => KS().site(int(siteId)));
  handle('kws:search', (r) => {
    const x = r || {};
    const text = (v, n) => (v ? str(v, n) : null);
    return KS().search({ siteId: x.siteId ? int(x.siteId) : null, topic: text(x.topic, 80), bucket: text(x.bucket, 16), stage: text(x.stage, 32), reason: text(x.reason, 200), state: text(x.state, 24), q: text(x.q, 200), page: x.page ? int(x.page) : 1, ...(x.perPage ? { perPage: int(x.perPage) } : {}) });
  });
  handle('kws:show', (siteId, keywordId) => KS().show(int(siteId), int(keywordId)));
  handle('kws:block', (siteId, keywordId, note) => KS().block(int(siteId), int(keywordId), note ? str(note, 500) : null));
  handle('kws:reopen', (siteId, keywordId) => KS().reopen(int(siteId), int(keywordId)));
  // --- V0.6 Keyword Foundation / Master Strategy / Growth scope / Quick Fix link -----------------------------
  const F = () => { if (!manager.foundation) throw Object.assign(new Error('Sản phẩm này không có Keyword Foundation.'), { kind: 'unsupported' }); return manager.foundation; };
  const I = () => { if (!manager.industry) throw Object.assign(new Error('Sản phẩm này không có Industry Context Native.'), { kind: 'unsupported' }); return manager.industry; };
  handle('ind:overview', () => I().overview());
  handle('ind:siteSummaries', (siteIds) => I().siteSummaries(Array.isArray(siteIds) ? siteIds.map(int) : null));
  handle('ind:workspace', (key) => I().workspace(str(key, 120)));
  handle('ind:groupProposal', () => I().groupProposal());
  handle('ind:siteStatus', (siteId) => I().siteStatus(int(siteId)));
  handle('ind:payload', (siteId, compact) => I().payload(int(siteId), !!compact));
  handle('ind:saveGroupProposal', (proposal) => I().saveGroupProposal(obj(proposal, 200000)));
  handle('ind:confirmGroupProposal', (proposalId) => I().confirmGroupProposal(int(proposalId)));
  handle('ind:bindSite', (siteId, key) => I().bindSite(int(siteId), str(key, 120)));
  handle('ind:confirmSite', (siteId) => I().confirmSite(int(siteId)).then((r) => { manager.forgetFoundation(int(siteId)); return r; }));
  handle('ind:confirmIndustrySetup', (key) => I().confirmIndustrySetup(str(key, 120)).then((r) => {
    const ids = []
      .concat((r && r.confirmed) || [])
      .concat((r && r.already_ready) || [])
      .map((row) => row && row.site_id)
      .filter((id) => Number(id) > 0);
    ids.forEach((siteId) => { try { manager.forgetFoundation(Number(siteId)); } catch (_) { /* ignore */ } });
    return r;
  }));
  handle('ind:persist', (body) => I().persist(obj(body, 500000)));
  handle('ind:activate', (revisionId) => I().activate(int(revisionId)));
  handle('ind:compilePrompt', (body) => I().compilePrompt(obj(body, 20000)));
  handle('ind:prepareSeed', (body) => I().prepareSeed(obj(body || {}, 20000)));
  handle('ind:runner', () => I().runnerState());
  handle('ind:reconcileRunner', async (key) => {
    const industry = I();
    if (key) {
      try {
        const ws = await industry.workspace(str(key, 120));
        return industry.reconcileRunnerWithWorkspace(ws);
      } catch (_) { /* fall through */ }
    }
    return industry.runnerState();
  });
  handle('ind:hydrate', (r) => I().hydrateOnOpen({
    provider: r && r.provider ? str(r.provider, 64) : null,
    dataLanguage: lang(r && r.dataLanguage),
    key: r && r.key ? str(r.key, 120) : null,
    name: r && r.name ? str(r.name, 255) : null,
  }));
  handle('ind:recoverPersist', (r) => I().recoverPersistFromConversation({
    conversationId: r && r.conversationId ? str(r.conversationId, 80) : null,
    type: str((r && r.type) || 'core', 32),
    key: r && r.key ? str(r.key, 120) : null,
    name: r && r.name ? str(r.name, 255) : null,
    provider: r && r.provider ? str(r.provider, 64) : null,
    dataLanguage: lang(r && r.dataLanguage),
  }));
  handle('ind:proposeAutoGroup', (r) => I().proposeAutoGroup({ dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64) }));
  handle('ind:generateBranch', (r) => I().generateBranch({
    type: str((r && r.type) || 'core', 32),
    name: str(r && r.name, 255),
    key: r && r.key ? str(r.key, 120) : null,
    language: r && r.language ? str(r.language, 16) : 'vi',
    market: r && r.market ? str(r.market, 64) : null,
    notes: r && r.notes ? str(r.notes, 5000) : null,
    provider: str(r && r.provider, 64),
    providerKind: r && r.providerKind ? str(r.providerKind, 32) : null,
    dataLanguage: lang(r && r.dataLanguage),
    persist: r && r.persist !== false,
    activate: false,
  }));
  handle('ind:initializeIndustry', (r) => I().initializeIndustry({
    key: r && r.key ? str(r.key, 120) : null,
    name: str(r && r.name, 255),
    siteIds: Array.isArray(r && r.siteIds) ? r.siteIds.map(int) : [],
    provider: str(r && r.provider, 64),
    providerKind: r && r.providerKind ? str(r.providerKind, 32) : null,
    dataLanguage: lang(r && r.dataLanguage),
    language: r && r.language ? str(r.language, 16) : null,
    market: r && r.market ? str(r.market, 64) : null,
    notes: r && r.notes ? str(r.notes, 5000) : null,
    scopeNotes: r && r.scopeNotes ? str(r.scopeNotes, 2000) : null,
  }));
  handle('ind:generateAuxiliaries', (r) => I().generateAuxiliaries({
    key: str(r && r.key, 120),
    name: r && r.name ? str(r.name, 255) : null,
    provider: str(r && r.provider, 64),
    providerKind: r && r.providerKind ? str(r.providerKind, 32) : null,
    dataLanguage: lang(r && r.dataLanguage),
    language: r && r.language ? str(r.language, 16) : null,
    market: r && r.market ? str(r.market, 64) : null,
    notes: r && r.notes ? str(r.notes, 5000) : null,
    types: Array.isArray(r && r.types) ? r.types.map((t) => str(t, 32)) : null,
  }));
  handle('ind:skillCatalog', (key) => I().skillCatalog(str(key, 120)));
  handle('ind:skillCatalogScaffold', (key) => I().skillCatalogScaffold(str(key, 120)));
  handle('ind:skillCatalogCompilePrompt', (body) => I().skillCatalogCompilePrompt(obj(body || {}, 20000)));
  handle('ind:skillCatalogSave', (body) => I().skillCatalogSave(obj(body || {}, 500000)));
  handle('ind:skillCatalogActivate', (key, catalogRevision) => I().skillCatalogActivate(str(key, 120), int(catalogRevision)));
  handle('ind:summary', (key) => I().summary(key ? str(key, 120) : null));
  handle('ind:directionContext', (key) => I().directionContext(str(key, 120)));
  handle('ind:generateGroupDirections', (r) => I().generateGroupDirections({ key: str(r && r.key, 120), dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64) }));
  handle('ind:previewGroupDirections', (r) => {
    const outDir = str(r && r.outDir, 400);
    if (!outDir.replace(/\\/g, '/').includes('market-research-ab-test')) throw new Error('preview outDir must stay inside market-research-ab-test');
    const executeProvider = r && r.executeProvider === true;
    if (executeProvider && !(r && r.ownerApproved === true)) throw new Error('preview execute requires ownerApproved');
    const expRoot = 'D:/AI-Workspace/seo-ops/prepare-unified-ui-2026-12-16/market-research-ab-test';
    const fs = require('node:fs');
    const context = JSON.parse(fs.readFileSync(`${expRoot}/00-legacy-step2-export/step2-legacy-export-20261216/direction-context.json`, 'utf8'));
    const branch = r && r.branch ? str(r.branch, 8) : 'A';
    let marketResearch = null;
    if (branch === 'B') {
      const { loadMarketResearchPair } = require('./adapters/seo-ops/industry-direction-preview');
      const pair = loadMarketResearchPair(
        `${expRoot}/inputs/pilot-01/market-research-context.json`,
        `${expRoot}/inputs/pilot-02/market-research-context.json`,
      );
      marketResearch = { pilot_01: pair.pilot_01, pilot_02: pair.pilot_02 };
    }
    return I().previewGroupDirections({
      key: str(r && r.key, 120),
      context,
      outDir,
      branch,
      marketResearch,
      executeProvider,
      ownerApproved: r && r.ownerApproved === true,
      provider: r && r.provider ? str(r.provider, 64) : null,
      dataLanguage: lang(r && r.dataLanguage),
      model: r && r.model ? str(r.model, 80) : null,
    });
  });
  const directionItems = (items) => (Array.isArray(items) ? items.map((x) => ({
    site_id: int(x.site_id),
    direction: str(x.direction, 1000),
    ...(Array.isArray(x.criteria) ? {
      criteria: x.criteria.slice(0, 5).map((c) => ({
        id: str(c && c.id, 32),
        direction: str(c && c.direction, 1000),
        weight: int(c && c.weight),
      })),
    } : {}),
    ...(Array.isArray(x.period_priorities) ? { period_priorities: x.period_priorities.slice(0, 10).map((p) => str(p, 300)) } : {}),
    ...(Array.isArray(x.depends_on_gaps) ? { depends_on_gaps: x.depends_on_gaps.slice(0, 20).map((g) => str(g, 130)) } : {}),
    ...(x.change_note ? { change_note: str(x.change_note, 1000) } : {}),
  })) : []);
  handle('ind:saveDirectionDrafts', (key, items) => I().saveDirectionDrafts(str(key, 120), directionItems(items)));
  handle('ind:confirmDirections', (key, items) => I().confirmDirections(str(key, 120), directionItems(items)));
  handle('ind:keepDirections', (key, siteIds) => I().keepDirections(str(key, 120), Array.isArray(siteIds) ? siteIds.slice(0, 50).map((x) => int(x)) : []));
  handle('ind:facts', () => I().facts());
  handle('ind:factsHistory', (key) => I().factsHistory(str(key, 80)));
  handle('ind:factsSeen', (siteIds) => I().factsSeen(ids(siteIds)));
  handle('ind:factsArticles', (q) => I().factsArticles({ siteIds: ids((q && q.siteIds) || []), level: str((q && q.level) || '', 10), kind: str((q && q.kind) || '', 40), month: str((q && q.month) || '', 7), page: int((q && q.page) || 1) }));
  handle('ind:saveFacts', (b) => I().saveFacts({
    key: str((b && b.key) || '', 80), expected_version: Number(b && b.expected_version) || 0, name: str((b && b.name) || '', 200), note: str((b && b.note) || '', 300), site_ids: ids((b && b.site_ids) || []),
    facts: (Array.isArray(b && b.facts) ? b.facts : []).slice(0, 121).map((f) => ({ id: str((f && f.id) || '', 40), kind: str((f && f.kind) || '', 40), value: str((f && f.value) || '', 300), condition: str((f && f.condition) || '', 200), site_ids: ids((f && f.site_ids) || []), mode: f && f.mode === 'locked' ? 'locked' : 'default', status: f && f.status === 'confirmed' ? 'confirmed' : 'pending' })),
  }));
  handle('ind:scanFacts', (b) => I().scanFacts({ site_ids: ids((b && b.site_ids) || []), after: Number(b && b.after) || 0, ...(b && b.month ? { month: str(b.month, 7) } : {}) }));
  // Business facts proposed by an agent run. The proposal stays on this computer; only ind:saveFacts writes to SEO-OPS.
  handle('ind:factsWebsites', () => I().factsWebsites());
  handle('ind:factsProposal', (slot) => ({ proposal: I().factsAgent.proposal(str(slot || '', 80)), run: I().factsAgent.state() }));
  handle('ind:analyzeFacts', (r) => I().factsAgent.analyze({ slot: str((r && r.slot) || '', 80), siteIds: ids((r && r.siteIds) || []), taxCode: str((r && r.taxCode) || '', 20), provider: str((r && r.provider) || '', 64) }));
  // Only a page the shown proposal was read from can be opened.
  handle('ind:openFactsPage', (slot, ref) => {
    const e = ((I().factsAgent.proposal(str(slot || '', 80)) || {}).evidence || []).find((x) => x.ref === str(ref, 12) && x.source === 'page');
    if (!e || !/^https?:\/\//i.test(e.url)) throw new Error('unknown page');
    return shell.openExternal(new URL(e.url).toString());
  });
  handle('ind:cancelFactsAnalysis', () => I().factsAgent.cancel());
  handle('ind:decideFacts', (r) => I().factsAgent.decide({ slot: str((r && r.slot) || '', 80), key: str((r && r.key) || '', 80), version: r && r.version != null ? int(r.version) : null, itemIds: (Array.isArray(r && r.itemIds) ? r.itemIds : []).slice(0, 400).map((x) => str(x, 600)) }));
  handle('ind:directionHistory', (key, siteId) => I().directionHistory(str(key, 120), int(siteId)));
  handle('ind:generateSemanticCatalog', (r) => I().generateSemanticCatalog({
    key: str(r && r.key, 120),
    provider: str(r && r.provider, 64),
    providerKind: r && r.providerKind ? str(r.providerKind, 32) : null,
    dataLanguage: lang(r && r.dataLanguage),
    notes: r && r.notes ? str(r.notes, 5000) : null,
    language: r && r.language ? str(r.language, 16) : 'vi',
  }));
  handle('ind:cancelInit', () => {
    const info = I().cancelInit();
    if (info && info.conversationId) {
      try { manager.cancel(info.conversationId); } catch (_) { /* ignore */ }
    }
    return info;
  });
  const runRefArg = (v) => { const r = str(v, 40); if (!/^fnd_[a-z0-9]{6,32}$/.test(r)) throw new Error('invalid run'); return r; };
  const after = (siteId) => (r) => { manager.forgetFoundation(siteId); return r; };
  handle('fnd:status', (siteId) => F().status(int(siteId), { fresh: true }));
  handle('fnd:runner', (siteId) => F().runner(int(siteId)));
  handle('fnd:topicRunner', (siteId) => F().topicRunner(int(siteId)));
  handle('fnd:run', (r) => {
    const settings = settingsStore.publicView();
    const batchFromSettings = settings && settings.foundationReasoningBatchSize;
    const batchSize = [50, 100, 200].includes(Number(r && r.batchSize))
      ? Number(r.batchSize)
      : ([50, 100, 200].includes(Number(batchFromSettings)) ? Number(batchFromSettings) : 50);
    return F().run({
      siteId: int(r && r.siteId), dataLanguage: lang(r && r.dataLanguage),
      provider: str(r && r.provider, 64), providerKind: str(r && r.providerKind, 32) || null, repin: !!(r && r.repin === true),
      restart: !!(r && r.restart === true), pendingOnly: !!(r && r.pendingOnly === true),
      batchSize,
      acceptClassificationMix: !!(r && r.acceptClassificationMix === true),
    }).then(after(int(r.siteId)));
  });
  handle('fnd:pause', (siteId) => F().pause(int(siteId)));
  // persist:false benchmark of one persisted batch (Owner-run, real Provider). Writes only its report file.
  handle('fnd:benchmark', (siteId, batchNo, provider) => F().benchmark({ siteId: int(siteId), batchNo: int(batchNo), provider: provider ? str(provider, 64) : null }));
  handle('fnd:benchmark-apply', (siteId, reportPath) => F().applyBenchmark({ siteId: int(siteId), reportPath: str(reportPath, 500) }).then(after(int(siteId))));
  handle('fnd:benchmark-cancel', (siteId) => F().cancelBenchmark({ siteId: int(siteId) }));
  handle('fnd:benchmark-status', (siteId) => F().benchmarkStatus({ siteId: int(siteId) }));
  handle('fnd:overview', (siteId) => F().overview(int(siteId)));
  handle('fnd:metrics', (siteId) => F().metrics(int(siteId)));
  handle('fnd:topicProposals', (siteId, runRef) => F().topicProposals(int(siteId), runRefArg(runRef)));
  // KF V5.2 Manager Review tabs. Only Cách ly / Chuyển Topic are decidable; Giữ nguyên is view-only (backend enforces too).
  const CATS = ['all', 'unchanged', 'quarantine', 'topic', 'doubt', 'case_study'];
  const DECIDABLE = ['quarantine', 'topic', 'case_study'];
  const STATES = ['retrieved', 'evaluated', 'proposed', 'approved', 'rejected', 'applied', 'stale', 'failed'];
  handle('fnd:review', (siteId, runRef, f) => F().review(int(siteId), runRefArg(runRef), {
    page: f && f.page ? int(f.page) : 1, per_page: 50,
    ...(f && CATS.includes(f.category) ? { category: f.category } : {}), ...(f && STATES.includes(f.state) ? { state: f.state } : {}), ...(f && f.search ? { search: str(f.search, 120) } : {}),
    ...(f && f.skillNodeId ? { skill_node_id: str(f.skillNodeId, 80) } : {}), ...(f && f.tagId ? { tag_id: int(f.tagId) } : {}),
    ...(f && f.queueOnly ? { queue_only: true } : {}),
    ...(f && ['auto', 'owner', 'pending'].includes(f.decisionSource) ? { decision_source: f.decisionSource } : {}),
    ...(f && ['canonical_tag', 'agent'].includes(f.topicSource) ? { topic_source: f.topicSource } : {}),
    ...(f && ['open', 'resolved'].includes(f.doubtState) ? { doubt_state: f.doubtState } : {}),
  }));
  // Whole Owner queue (all pages) for the Prepare group review; read-only.
  handle('fnd:reviewQueue', (siteId, runRef) => F().reviewQueue(int(siteId), runRefArg(runRef)));
  handle('fnd:autoAllowPreview', (siteId, runRef) => F().autoAllowPreview(int(siteId), runRefArg(runRef)));
  handle('fnd:autoAllow', (siteId, runRef) => F().autoAllow(int(siteId), runRefArg(runRef)).then(after(int(siteId))));
  handle('fnd:semanticReview', (r) => F().semanticReview({ siteId: int(r && r.siteId), runRef: runRefArg(r && r.runRef), dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64) }).then(after(int(r && r.siteId))));
  handle('fnd:decide', (siteId, runRef, sel, approve) => F().decide(int(siteId), runRefArg(runRef), {
    ...(sel && sel.ledgerId ? { ledger_id: int(sel.ledgerId) } : {}),
    ...(sel && Array.isArray(sel.ledgerIds) ? { ledger_ids: ids(sel.ledgerIds) } : {}),
    ...(sel && DECIDABLE.includes(sel.category) ? { category: sel.category } : {}),
  }, approve !== false).then(after(int(siteId))));
  handle('fnd:review-structure', (siteId, runRef, mode) => F().reviewStructure(int(siteId), runRefArg(runRef), mode === 'official' ? 'official' : 'preview'));
  handle('fnd:audit-export', async (siteId, runRef) => {
    const sid = int(siteId); const run = runRefArg(runRef);
    const payload = await F().auditExport(sid, run);
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Chọn thư mục lưu Export Audit', properties: ['openDirectory', 'createDirectory'] });
    if (canceled || !filePaths || !filePaths[0]) return { saved: false };
    const out = filePaths[0];
    const base = `keyword-foundation-audit-site-${sid}-${run}`;
    const jsonPath = path.join(out, `${base}.json`);
    const xlsxPath = path.join(out, `${base}.xlsx`);
    const { workbookBuffer, sections } = require('./adapters/seo-ops/foundation-audit-export');
    require('node:fs').writeFileSync(jsonPath, JSON.stringify(payload, null, 2));
    require('node:fs').writeFileSync(xlsxPath, workbookBuffer(sections(payload)));
    return { saved: true, jsonPath, xlsxPath, keywordResults: payload.keyword_results.length, reviewProposals: payload.review_proposals.length };
  });
  handle('fnd:tag-index', (siteId) => F().tagIndex(int(siteId)));
  const DOUBT_ACTIONS = ['keep', 'assign', 'quarantine', 'reopen', 'case_study'];
  handle('fnd:doubt-resolve', (siteId, runRef, req) => {
    if (!req || !DOUBT_ACTIONS.includes(req.action)) throw new Error('invalid action');
    return F().doubtResolve(int(siteId), runRefArg(runRef), {
      ledgerIds: ids(req.ledgerIds), action: req.action,
      skillNodeId: req.skillNodeId ? str(req.skillNodeId, 80) : null,
      tagIds: Array.isArray(req.tagIds) ? ids(req.tagIds).slice(0, 3) : [],
    }).then(after(int(siteId)));
  });
  handle('fnd:keyword-edit', (siteId, runRef, req) => F().editReviewKeyword(int(siteId), runRefArg(runRef), int(req && req.ledgerId), str(req && req.phrase, 500)).then(after(int(siteId))));
  handle('fnd:apply', (siteId, runRef) => F().apply(int(siteId), runRefArg(runRef)).then(after(int(siteId))));
  handle('fnd:retry', (siteId, runRef) => F().retry(int(siteId), runRefArg(runRef)).then(after(int(siteId))));
  handle('fnd:verify', (siteId, runRef) => F().verify(int(siteId), runRefArg(runRef)).then(after(int(siteId))));
  handle('fnd:scope', (siteId, dl) => F().scope(int(siteId), lang(dl)));
  handle('fnd:remediation', (siteId, dl, page, linksPage) => F().remediation(int(siteId), lang(dl), page ? int(page) : 1, linksPage ? int(linksPage) : 1));
  handle('fnd:strategy', (siteId, version) => F().strategy(int(siteId), version ? int(version) : null));
  const ratioArg = (v) => (v === null || v === undefined || v === '' ? null : Math.max(0, Math.min(100, Math.round(Number(v)))));
  handle('fnd:strategySave', (siteId, req) => F().strategySave(int(siteId), { body: obj(req && req.body, 200000), changeNote: req && req.changeNote ? str(req.changeNote, 500) : '', ...(req && 'newArticleRatio' in req ? { newArticleRatio: ratioArg(req.newArticleRatio) } : {}) }).then(after(int(siteId))));
  handle('fnd:strategyActivate', (siteId, version) => F().strategyActivate(int(siteId), int(version)).then(after(int(siteId))));
  handle('fnd:strategyCloseDraft', (siteId, version) => F().strategyCloseDraft(int(siteId), int(version)).then(after(int(siteId))));
  // Topics that exchange websites: every website named in the exchanges, in one request.
  const swapArg = (req) => {
    const rows = (v, max) => { if (!Array.isArray(v) || !v.length || v.length > max) throw new Error('invalid swap'); return v; };
    return {
      swaps: rows(req && req.swaps, 50).map((s) => ({ site_a: int(s && s.site_a), topic_a: str(s.topic_a, 64), site_b: int(s.site_b), topic_b: str(s.topic_b, 64) })),
      versions: rows(req.versions, 100).map((v) => ({ site_id: int(v && v.site_id), version: int(v.version) })),
    };
  };
  handle('fnd:strategySwapCheck', (req) => F().strategySwap(swapArg(req), { check: true }));
  handle('fnd:strategySwap', (req) => {
    const x = swapArg(req);
    return F().strategySwap(x).finally(() => { for (const v of x.versions) manager.forgetFoundation(v.site_id); });
  });
  handle('fnd:direction', (siteId, op, direction) => {
    if (!['add', 'update', 'pause', 'resume'].includes(op)) throw new Error('invalid op');
    return F().direction(int(siteId), op, obj(direction, 20000), { source: 'manual' }).then(after(int(siteId)));
  });
  handle('fnd:ratio', (siteId, v) => F().ratio(int(siteId), ratioArg(v)).then(after(int(siteId))));
  handle('fnd:proposeDirections', (r) => {
    const req = { siteId: int(r && r.siteId), dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64), goal: r && r.goal ? str(r.goal, 1000) : '' };
    // B-KF-19: running state + result kept in Main (menu change restores them; duplicate start rejected here).
    return F().runTracked('directions', req.siteId, { provider: req.provider, goal: req.goal }, () => F().proposeDirections(req));
  });
  handle('fnd:task-status', (siteId, kind) => F().taskStatus({ siteId: int(siteId), kind: str(kind, 32) }));
  handle('fnd:task-cancel', (siteId, kind) => F().cancelTrackedTask({ siteId: int(siteId), kind: str(kind, 32) }));
  handle('fnd:orientations-cancel', (siteId) => F().cancelOrientations({ siteId: int(siteId) }));
  // B1 Canonical Tags: Generate Tags is tracked in Main ('tags'); status / review / resolve are website-scoped backend calls.
  handle('fnd:tags-generate', (r) => F().generateTags({ siteId: int(r && r.siteId), dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64), mode: (r && r.mode) === 'regenerate_review' ? 'regenerate_review' : 'missing' }));
  handle('fnd:tags-status', (siteId) => F().tagsStatus({ siteId: int(siteId) }));
  handle('fnd:tags-plan', (siteId) => F().tagsPlan({ siteId: int(siteId) }));
  handle('fnd:tags-review', (siteId) => F().tagReview({ siteId: int(siteId) }));
  handle('fnd:tags-review-run', (r) => F().reviewTags({ siteId: int(r && r.siteId), dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64) }));
  handle('fnd:tags-resolve', (r) => F().resolveTag({
    siteId: int(r && r.siteId), tagId: int(r && r.tagId), action: (r && r.action) === 'merge' ? 'merge' : 'keep',
    intoTagId: r && r.intoTagId ? int(r.intoTagId) : null,
  }));
  handle('fnd:proposeOrientations', (r) => F().proposeOrientations({
    siteId: int(r && r.siteId), dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64),
    providerKind: r && r.providerKind ? str(r.providerKind, 32) : null,
    replaceIndex: r && Number.isFinite(r.replaceIndex) ? r.replaceIndex : null,
    current: Array.isArray(r && r.current) ? r.current : null,
    extra: !!(r && r.extra),
    additions: !!(r && r.additions),
  }).then(after(int(r && r.siteId))));
  handle('fnd:hydrateOrientations', (r) => F().hydrateOrientations({
    siteId: int(r && r.siteId), dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64),
  }).then((res) => { manager.forgetFoundation(int(r && r.siteId)); return res; }));
  handle('fnd:recoverOrientations', (r) => F().recoverOrientationFromConversation({
    siteId: int(r && r.siteId), dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64),
    conversationId: r && r.conversationId ? str(r.conversationId, 64) : null,
  }).then(after(int(r && r.siteId))));
  handle('fnd:orientationSave', (siteId, draft) => F().orientationSave(int(siteId), obj(draft, 200000)).then(after(int(siteId))));
  handle('fnd:orientationConfirm', (siteId, draft) => F().orientationConfirm(int(siteId), draft ? obj(draft, 200000) : null).then(after(int(siteId))));
  handle('fnd:orientationDismissAdditions', (siteId, note) => F().orientationDismissAdditions(int(siteId), note ? str(note, 500) : null).then(after(int(siteId))));
  handle('fnd:addDirection', (siteId, proposal, meta) => F().addDirection(int(siteId), obj(proposal, 20000), { provider: meta && meta.provider ? str(meta.provider, 64) : null, conversationId: meta && meta.conversationId ? str(meta.conversationId, 64) : null }).then(after(int(siteId))));
  handle('fnd:redraftStrategy', async (r) => {
    const siteId = int(r && r.siteId);
    const note = r && r.note ? str(r.note, 1000) : '';
    // B-KF-19: tracked in Main like Benchmark; the result itself is the saved draft (reloaded by the view).
    return F().runTracked('redraft', siteId, { provider: str(r && r.provider, 64), note }, async () => {
      const overview = await F().overview(siteId);
      const siteContext = await F().loadSiteContext(siteId, overview);
      let synthesis = null;
      const runRef = r && r.runRef ? str(r.runRef, 40) : null;
      if (runRef && /^fnd_[a-z0-9]{6,32}$/.test(runRef)) {
        try { synthesis = await F().synthesize(siteId, runRef); } catch { /* optional */ }
      }
      return F().draftStrategy({ siteId, dataLanguage: lang(r && r.dataLanguage), provider: str(r && r.provider, 64), overview, siteContext, synthesis, note }).then(after(siteId));
    });
  });
  handle('fnd:linkPreview', (siteId, linkId, runRef) => F().linkPreview(int(siteId), int(linkId), runRef ? str(runRef, 40) : null));
  handle('fnd:linkApply', (siteId, req) => F().linkApply(int(siteId), {
    link_id: int(req && req.linkId),
    ...(req && req.newAnchor !== undefined ? { new_anchor: str(req.newAnchor, 300) } : {}), ...(req && req.newUrl !== undefined ? { new_url: str(req.newUrl, 2000) } : {}),
    expected_version: req && req.expectedVersion != null ? Number(req.expectedVersion) : null, expected_body_hash: str(req && req.expectedBodyHash, 128),
    ...(req && Number.isInteger(req.occurrence) ? { occurrence: req.occurrence } : {}),
  }));
  // WordPress sync of a Quick Fix runs only on an explicit Manager click (never automatically after apply).
  handle('fnd:linkSync', (siteId, runRef) => F().linkSync(int(siteId), { run_ref: str(runRef, 40) }));
  handle('pool:list', (siteId, status) => P().pool(int(siteId), status ? str(status, 16) : null));
  handle('pool:propose', (r) => P().proposeReplenish({ ...scopeOf(r), provider: str(r.provider, 64) }));
  handle('pool:confirm', (siteId, dataLanguage, entries) => {
    if (!Array.isArray(entries) || entries.length > 100) throw new Error('A replenishment batch has at most 100 entries.');
    return P().confirmReplenish(int(siteId), lang(dataLanguage), entries.map((e) => ({ article_id: int(e.article_id), reason: e.reason ? str(e.reason, 1000) : '', anchor_hint: e.anchor_hint ? str(e.anchor_hint, 200) : '' })));
  });
  handle('pool:verify', (siteId) => P().verifyPool(int(siteId)));
  handle('audit:overview', (siteId, m) => P().seoAuditOverview(siteId ? int(siteId) : null, m ? month(m) : null));
  handle('audit:drafts', (filters) => P().seoAuditDrafts(obj(filters || {}, 2000)));
  handle('audit:edit', (taskId, attrs) => P().seoAuditEdit(int(taskId), obj(attrs, 4000)));
  handle('audit:review', (list, reviewed) => P().seoAuditReview(ids(list), reviewed !== false));
  handle('audit:remove', (list, note) => P().seoAuditRemove(ids(list), note ? str(note, 1000) : null));
  const limitArg = (v) => (v === null || v === undefined || v === '' ? null : int(v));
  handle('audit:publishPreview', (r) => P().seoAuditPublishPreview({ month: month(r.month), limit: limitArg(r.limit), writerIds: Array.isArray(r.writerIds) ? ids(r.writerIds) : null }));
  handle('audit:publish', (r) => P().seoAuditPublish({ month: month(r.month), limit: limitArg(r.limit), writerIds: ids(r.writerIds), previewHash: str(r.previewHash, 128), matchLinks: r.matchLinks === true, provider: r.provider ? str(r.provider, 64) : null, dataLanguage: lang(r.dataLanguage), dryRun: r.dryRun === true }));
  handle('skills:list', () => S().list());
  handle('skills:get', (id) => S().get(str(id, 80)));
  handle('skills:create', (body) => S().create(obj(body, 300000)));
  handle('skills:revise', (id, body) => S().revise(str(id, 80), obj(body, 300000)));
  handle('skills:diff', (id, v) => S().diff(str(id, 80), int(v)));
  handle('skills:evaluate', (id, v) => S().evaluate(str(id, 80), int(v)));
  handle('skills:approve', (id, v, h) => S().approve(str(id, 80), int(v), str(h, 64)));
  handle('skills:reject', (id, v, reason) => S().reject(str(id, 80), int(v), reason ? str(reason, 500) : ''));
  handle('skills:rollback', (id, v) => S().rollback(str(id, 80), int(v)));
  const researchReq = (r) => ({ ...scopeOf(r), skillId: str(r.skillId, 80), goal: str(r.goal || '', 2000), provider: str(r.provider, 64), sources: Array.isArray(r.sources) ? r.sources.slice(0, 20).map((s) => ({ kind: ['url', 'file', 'note'].includes(s.kind) ? s.kind : 'note', title: str(s.title || '', 300), ref: str(s.ref || '', 2000), excerpt: str(s.excerpt || '', 4000) })) : [] });
  handle('skills:researchScope', (r) => P().researchScope(researchReq(r)));
  handle('skills:research', (r) => P().researchSkill({ ...researchReq(r), confirmHash: r.confirmHash ? str(r.confirmHash, 64) : null }));
  handle('skills:reviewSource', (id, key, review) => S().reviewSource(str(id, 80), str(key, 400), { status: str((review && review.status) || '', 16), note: review && review.note ? str(review.note, 500) : '', superseded_by: review && review.superseded_by ? str(review.superseded_by, 2000) : null }));
  // Skills & Knowledge ecosystem (community skills: knowledge / requirements / execution, tool catalog, demand,
  // updates). Import, discovery, matching and update checks never call a model. Porting runs only after the
  // user confirms, as a background job through the verified Antigravity skill-porting profile (fail-closed).
  const { SkillEcosystemService } = require('./skill-ecosystem/service');
  const { SeoDataService } = require('./seo-data/service');
  const { SkillRunService } = require('./skill-runtime/service');
  const { MarketResearchService, RESEARCH_PROVIDERS } = require('./market-research/service');
  const { researchAgentFactory } = require('./market-research/agent');
  const { WebResearch } = require('./research-tools/web-research');
  // Read-only web research tools Desktop runs for agents (Market Research). Tests/E2E only: a fixture fetcher
  // module (no network) via DESKTOP_AGENT_FAKE_WEB.
  const fakeWeb = process.env.DESKTOP_AGENT_FAKE_WEB && /\.js$/.test(process.env.DESKTOP_AGENT_FAKE_WEB) && require('node:fs').existsSync(process.env.DESKTOP_AGENT_FAKE_WEB) ? require(process.env.DESKTOP_AGENT_FAKE_WEB).fakeFetch : null;
  const webResearch = new WebResearch(fakeWeb ? { fetcher: fakeWeb } : {});
  if (manager.industry) {
    manager.industry.factsAgent.web = webResearch;
    manager.industry.factsAgent.conversation = (p) => (p.conversationId && service.seo ? service.conversations.get(service.seo.profileId, 0, 'all', p.provider, p.conversationId) : null);
  }
  // Demo (synthetic skills, deterministic mock porter, no AI): DESKTOP_AGENT_SKILL_DEMO=1 only.
  const skillDemo = process.env.DESKTOP_AGENT_SKILL_DEMO === '1';
  const sendEvent = (event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); };
  let skillEco = null;
  // Manual SEO report import (CSV/JSON). Files are chosen in a main-process dialog; the renderer never gets a path.
  const seoData = new SeoDataService({
    rootDir: path.join(userData, 'seo-data'),
    accountKey: () => (skillEco ? skillEco.account().key : 'local'),
    emit: (event) => { if (skillEco) skillEco.ctx(); sendEvent(event); },
    pickPath: async () => {
      const r = await dialog.showOpenDialog(win, { title: 'Chọn file báo cáo SEO (CSV / JSON)', properties: ['openFile'], filters: [{ name: 'Báo cáo SEO', extensions: ['csv', 'tsv', 'txt', 'json', 'jsonl'] }] });
      return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
    },
  });
  skillEco = new SkillEcosystemService({
    seoData,
    webResearch,
    demo: skillDemo,
    rootDir: path.join(userData, 'skill-ecosystem', 'store'),
    getSeo: () => (service ? service.seo : null),
    emit: sendEvent,
    state: localDb ? { get: (k, f) => localDb.getState(k, f), set: (k, v) => localDb.setState(k, v) } : undefined,
    // Read-only GSC status from SEO Planning (Manager session); used only to show that stored data exists.
    readGscStatus: (siteId) => PV2().call('gsc-status', 'GET', { site_id: siteId }),
    createPortingAgent: skillDemo ? () => require('@trung8356621/native-agent-core').skills.createMockPortingAgent() : () => require('@trung8356621/native-agent-core').createAgent({
      appId: 'seo-ops-desktop-skills',
      provider: 'google-antigravity',
      workspace: path.join(userData, 'skill-ecosystem', 'agy', 'workspace'),
      jobsDir: path.join(userData, 'skill-ecosystem', 'agy', 'jobs'),
      permissionPolicy: { allowedTools: [], autoAllowTools: false },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
    }),
  });
  skillEco.startSchedule();
  // Real AI skill runs: Antigravity through the verified Core `skill-porting` profile (no tools, no MCP; Desktop
  // supplies read-only evidence). Model = the AI Providers selection for Antigravity.
  const agyModel = async () => { try { return providerAuth ? ((await providerAuth.preferences()).models || {})['google-antigravity'] || null : null; } catch { return null; } };
  const analysisAgent = (appId, dir) => () => require('@trung8356621/native-agent-core').createAgent({
    appId,
    provider: 'google-antigravity',
    workspace: path.join(userData, dir, 'workspace'),
    jobsDir: path.join(userData, dir, 'jobs'),
    permissionPolicy: { allowedTools: [], autoAllowTools: false },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  });
  skillEco.portingModel = agyModel;
  const skillRuns = new SkillRunService({ skillEco, seoData, rootDir: path.join(userData, 'skill-runs'), emit: sendEvent, createAnalysisAgent: analysisAgent('seo-ops-desktop-skill-runs', path.join('skill-runs', 'agy')), defaultModel: agyModel });
  // Prompt-less model catalog (session/new only, zero-turn budget) for the AI Providers model picker.
  sessionCatalogProbe = async (providerId) => {
    if (providerId !== 'google-antigravity') throw Object.assign(new Error('Chỉ Antigravity có hồ sơ bảo mật đã kiểm chứng để đọc catalog.'), { kind: 'unsupported' });
    const agent = analysisAgent('seo-ops-desktop-model-catalog', path.join('provider-auth', 'catalog'))();
    try {
      const s = await agent.createSession({ providerId, profile: 'skill-porting', background: true, budget: { maxTurns: 0 } });
      const options = s.configOptions || [];
      await s.close().catch(() => {});
      return options;
    } finally { await agent.shutdown().catch(() => {}); }
  };
  const siteArg = (v) => (v === null || v === undefined || v === '' ? null : int(v));
  const skillId = (v) => { const x = str(v, 128); if (!/^[a-z0-9][a-z0-9-]{0,127}$/.test(x)) throw new Error('invalid skill id'); return x; };
  const verArg = (v) => { const x = String(v == null ? '' : v); if (!/^[0-9]{1,6}$/.test(x)) throw new Error('invalid version'); return x; };
  const jobArg = (v) => { const x = str(v, 40); if (!/^job_[a-f0-9]{20}$/.test(x)) throw new Error('invalid job id'); return x; };
  const previewArg = (v) => { const x = str(v, 60); if (!/^preview_[a-f0-9]{8,40}$/.test(x)) throw new Error('invalid preview id'); return x; };
  const skillIds = (v) => { if (!Array.isArray(v) || v.length > 50) throw new Error('invalid skill list'); return v.map(skillId); };
  const toolArg = (v) => { const x = str(v, 80); if (!/^[a-z0-9][a-z0-9._-]{0,79}$/.test(x)) throw new Error('invalid tool id'); return x; };
  handle('skillEco:overview', (siteId) => skillEco.overview(siteArg(siteId)));
  handle('skillEco:detail', (id, siteId, version) => skillEco.detail(skillId(id), siteArg(siteId), version == null ? null : verArg(version)));
  handle('skillEco:knowledge', () => skillEco.knowledgeIndex());
  handle('skillEco:tools', (siteId) => skillEco.toolsView(siteArg(siteId)));
  handle('skillEco:demand', (siteId) => skillEco.demand(siteArg(siteId)));
  handle('skillEco:testTool', (toolId, siteId) => skillEco.testTool(toolArg(toolId), int(siteId)));
  handle('skillEco:recheck', (siteId) => skillEco.recheck(siteArg(siteId)));
  handle('skillEco:discover', (input) => skillEco.startDiscover(str(input, 500)));
  handle('skillEco:port', (snapshotId, ids) => skillEco.startPort({ snapshotId: str(snapshotId, 40), skillIds: skillIds(ids) }));
  handle('skillEco:jobs', () => skillEco.listJobs());
  handle('skillEco:job', (id) => skillEco.getJob(jobArg(id)));
  handle('skillEco:cancel', (id) => skillEco.cancelJob(jobArg(id)));
  handle('skillEco:resume', (id) => skillEco.resumeJob(jobArg(id)));
  handle('skillEco:preview', (id, siteId) => skillEco.preview(previewArg(id), siteArg(siteId)));
  handle('skillEco:activatePreview', (id, ids) => skillEco.activate({ previewId: previewArg(id), skillIds: skillIds(ids) }));
  handle('skillEco:rejectPreview', (id, ids) => skillEco.reject(previewArg(id), skillIds(ids)));
  handle('skillEco:activate', (id, version) => skillEco.activate({ skillId: skillId(id), version: verArg(version) }));
  handle('skillEco:deactivate', (id) => skillEco.deactivate(skillId(id)));
  handle('skillEco:rollback', (id, version) => skillEco.rollback(skillId(id), version == null ? null : verArg(version)));
  handle('skillEco:uninstall', (id) => skillEco.uninstall(skillId(id)));
  handle('skillEco:checkUpdates', () => skillEco.checkUpdates());
  handle('skillEco:prepareUpdate', (id) => skillEco.startPrepareUpdate(skillId(id)));
  handle('skillEco:compare', (id, version, siteId) => skillEco.compare(skillId(id), verArg(version), siteArg(siteId)));
  handle('skillEco:installDemo', () => skillEco.installDemo());
  handle('skillRun:plan', (id, siteId) => skillRuns.plan(skillId(id), siteArg(siteId)));
  handle('skillRun:start', (id, siteId) => skillRuns.start(skillId(id), siteArg(siteId)));
  handle('skillRun:cancel', (runId) => skillRuns.cancel(str(runId, 40)));
  handle('skillRun:history', (id) => skillRuns.history(skillId(id)));
  handle('skillRun:startAi', (id, siteId, o) => skillRuns.startAi(skillId(id), siteArg(siteId), { withSkill: !(o && o.withSkill === false), model: o && o.model ? (/^[A-Za-z0-9._:-]{1,80}$/.test(String(o.model)) ? String(o.model) : (() => { throw new Error('invalid model'); })()) : null }));
  handle('skillRun:cancelAi', (runId) => skillRuns.cancelAi(str(runId, 40)));
  handle('skillRun:aiHistory', (id) => skillRuns.aiHistory(skillId(id)));
  handle('skillRun:compareAi', (id) => skillRuns.compareAi(skillId(id)));
  // Prepare Step 1.5 — Market Research: backend `market-research` workflow + Core research agent (Antigravity,
  // restricted profile with a network-only allow rule). DESKTOP_AGENT_MR_MOCK_AGENT (tests/E2E only) swaps in the
  // Desktop mock research agent on the `mock-acp` provider: no real AI.
  const mrMock = process.env.DESKTOP_AGENT_MR_MOCK_AGENT && /\.js$/.test(process.env.DESKTOP_AGENT_MR_MOCK_AGENT) && require('node:fs').existsSync(process.env.DESKTOP_AGENT_MR_MOCK_AGENT) ? process.env.DESKTOP_AGENT_MR_MOCK_AGENT : null;
  const marketResearch = new MarketResearchService({
    call: (action, method, data) => P().call('market-research', action, method, data),
    skillEco, seoData, rootDir: path.join(userData, 'market-research'), emit: sendEvent,
    providerId: mrMock ? 'mock-acp' : 'google-antigravity',
    createAgent: researchAgentFactory({ baseDir: path.join(userData, 'market-research', 'agent'), mockAgentPath: mrMock, simulateProviders: !!mrMock && process.env.DESKTOP_AGENT_MR_MOCK_PROVIDERS === '1', failProviders: String(process.env.DESKTOP_AGENT_MR_MOCK_FAIL_PROVIDERS || '').split(',').filter(Boolean) }),
    webResearch,
    model: async (providerId) => { try { return providerAuth ? ((await providerAuth.preferences()).models || {})[providerId] || null : null; } catch { return null; } },
  });
  const mrRef = (v) => { const x = str(v, 64); if (!/^[A-Za-z0-9_-]{4,64}$/.test(x)) throw new Error('invalid session ref'); return x; };
  const dsArgMr = (v) => { const x = str(v, 40); if (!/^ds_[a-f0-9]{20}$/.test(x)) throw new Error('invalid dataset id'); return x; };
  const mrOpts = (o) => {
    const v = o && typeof o === 'object' ? o : {};
    const out = { refresh: v.refresh === true, web: v.web !== false, skill: v.skill !== false, requireWeb: v.requireWeb === true };
    if (v.skillId != null) out.skillId = skillId(v.skillId);
    // Validated by the service (selectProvider): a missing or unsupported provider is refused with a clear message.
    out.providerId = v.providerId != null && v.providerId !== '' ? str(v.providerId, 60) : null;
    if (v.model != null && v.model !== '') { if (!/^[A-Za-z0-9._:/-]{1,80}$/.test(String(v.model))) throw new Error('invalid model'); out.model = String(v.model); }
    if (v.market) out.market = str(v.market, 64);
    if (v.industryName) out.industryName = str(v.industryName, 200);
    if (v.notes) out.notes = str(v.notes, 2000);
    if (Array.isArray(v.datasetIds)) out.datasetIds = v.datasetIds.slice(0, 50).map(dsArgMr);
    return out;
  };
  const noteArg = (v) => (v == null || v === '' ? null : str(v, 2000));
  const exportArg = (o) => (o && o.snapshotRef ? { snapshotRef: mrRef(o.snapshotRef) } : { sessionRef: mrRef(o && o.sessionRef) });
  // `providerId` present (even empty) = the renderer passes the global Agent Provider; discovery then describes exactly it.
  // Cluster level: siteId may be null (Prepare shows Market Research for the cluster, not for a picked website).
  handle('mr:overview', (siteId, o) => marketResearch.overview(siteId == null ? null : int(siteId), { ...(o && Object.prototype.hasOwnProperty.call(o, 'providerId') ? { selected: true, providerId: o.providerId ? str(o.providerId, 60) : null } : {}), ...(o && o.clusterKey ? { clusterKey: str(o.clusterKey, 120) } : {}) }));
  handle('mr:discover', (siteId, o) => marketResearch.discover(int(siteId), { skillId: o && o.skillId ? skillId(o.skillId) : null, providerId: o && RESEARCH_PROVIDERS[o.providerId] ? o.providerId : null }));
  handle('mr:start', (siteId, o) => marketResearch.start(int(siteId), mrOpts(o)));
  handle('mr:resume', (ref, siteId, o) => marketResearch.resume(mrRef(ref), int(siteId), mrOpts(o)));
  handle('mr:stop', (ref) => marketResearch.stopLocal(mrRef(ref), 'cancelled'));
  handle('mr:clusters', () => marketResearch.clusters());
  handle('mr:session', (ref) => marketResearch.session(mrRef(ref)));
  handle('mr:runs', (ref) => marketResearch.runs(mrRef(ref)));
  handle('mr:runState', (ref) => marketResearch.runState(mrRef(ref)));
  handle('mr:history', (siteId) => marketResearch.history(int(siteId)));
  handle('mr:snapshot', (ref, format) => marketResearch.snapshot(mrRef(ref), format === 'compact' ? 'compact' : 'full'));
  handle('mr:compare', (target, base) => marketResearch.compare(mrRef(target), base ? mrRef(base) : null));
  handle('mr:acknowledgeGaps', (ref, gapIds, gapsHash, note) => marketResearch.acknowledgeGaps(mrRef(ref), { gapIds: gapIds === 'all' ? 'all' : (Array.isArray(gapIds) ? gapIds.slice(0, 500).map((g) => str(g, 200)) : []), gapsHash: gapsHash ? str(gapsHash, 80) : null, note: noteArg(note) }));
  handle('mr:approve', (ref, ack, note, draftHash) => marketResearch.approve(mrRef(ref), { acknowledgeGaps: Array.isArray(ack) ? ack.slice(0, 500).map((g) => str(g, 200)) : [], note: noteArg(note), draftHash: draftHash ? str(draftHash, 80) : null }));
  handle('mr:findingHistory', (ref, findingId) => marketResearch.findingHistory(mrRef(ref), Number(findingId)));
  handle('mr:openRevision', (snapshotRef, note) => marketResearch.openRevision(mrRef(snapshotRef), noteArg(note)));
  handle('mr:requestChanges', (ref, note) => marketResearch.requestChanges(mrRef(ref), str(note || '', 2000)));
  handle('mr:reject', (ref, note) => marketResearch.reject(mrRef(ref), noteArg(note)));
  handle('mr:reopen', (ref, note) => marketResearch.reopen(mrRef(ref), noteArg(note)));
  handle('mr:cancel', (ref, note) => marketResearch.cancel(mrRef(ref), noteArg(note)));
  handle('mr:exportPreview', (o) => marketResearch.exportPreview(exportArg(o)));
  handle('mr:siteMetrics', (o) => marketResearch.siteMetrics(exportArg(o)));
  // Prepare Owner workspace: every accessible website grouped by cluster, independent of the website selector (read only).
  const { PrepareWorkspace } = require('./prepare-workspace');
  const prepareWorkspace = new PrepareWorkspace({
    industry: () => manager.industry || null,
    foundation: () => manager.foundation || null,
    marketResearch,
  });
  handle('prep:workspace', (o) => {
    const v = obj(o || {}, 20000);
    const sites = (Array.isArray(v.sites) ? v.sites : []).slice(0, 500).map((x) => ({ id: int(x && x.id), label: str((x && x.label) || '', 200) }));
    // Each website's state is sent as it arrives, so the Overview can show progress instead of a premature lock.
    return prepareWorkspace.workspace({ sites, fresh: !!v.fresh, onSite: (row) => sendEvent({ type: 'prepare.workspaceSite', row }) });
  });
  handle('mr:exportDrive', (o) => marketResearch.exportDrive(exportArg(o)));
  handle('mr:saveExport', async (o) => {
    const target = exportArg(o);
    const dir = process.env.DESKTOP_AGENT_MR_EXPORT_DIR || (await (async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Chọn thư mục lưu Market Research', properties: ['openDirectory', 'createDirectory'] });
      return canceled || !filePaths || !filePaths[0] ? null : filePaths[0];
    })());
    if (!dir) return { canceled: true };
    const saved = await marketResearch.saveExport({ ...target, dir });
    // Session exports also carry the Desktop review (counterargument audits + context provenance), when any.
    const extra = target.sessionRef ? mrReview.exportExtras(target.sessionRef) : null;
    if (extra) { require('node:fs').writeFileSync(path.join(saved.folder, extra.name), extra.content); saved.files.push(extra.name); }
    return saved;
  });
  // Market Research review: external context, counterargument queue, "Audit again", prompts and evidence packets.
  // Desktop-only advisory records (userData/market-research); the backend research and its approval are untouched.
  const { MarketResearchReview } = require('./market-research/review');
  // Shared SEO-OPS API Capability & Evidence layer (workflow api-evidence): server evidence, quota, capability tags.
  const { ApiEvidenceClient } = require('./market-research/api-evidence');
  const apiEvidence = new ApiEvidenceClient({ call: (action, method, data) => P().call('api-evidence', action, method, data) });
  const mrReview = new MarketResearchReview({ research: marketResearch, seoData, rootDir: path.join(userData, 'market-research'), emit: sendEvent, apiEvidence });
  const findingArg = (v) => { const x = str(v, 165); if (!/^[a-z_]{2,40}\/[A-Za-z0-9_.-]{1,120}$/.test(x)) throw new Error('invalid finding'); return x; };
  const ctxIdsArg = (v) => (Array.isArray(v) ? v.slice(0, 10).map((x) => { const s = str(x, 40); if (!/^(ctx|ds)_[a-f0-9]{20}$/.test(s)) throw new Error('invalid context id'); return s; }) : []);
  const ctxIdArg = (v) => { const x = str(v, 40); if (!/^ctx_[a-f0-9]{20}$/.test(x)) throw new Error('invalid context id'); return x; };
  const ctxImportArg = (o) => {
    const v = obj(o || {}, 2_500_000);
    const kind = ['json', 'markdown', 'text'].includes(v.kind) ? v.kind : null;
    const src = v.source && typeof v.source === 'object' ? v.source : {};
    return {
      kind,
      title: v.title ? str(v.title, 200) : null,
      note: v.note ? str(v.note, 1000) : '',
      collectedAt: v.collectedAt ? str(v.collectedAt, 40) : null,
      scopeSiteIds: Array.isArray(v.scopeSiteIds) ? v.scopeSiteIds.slice(0, 50).map(int) : null,
      source: { type: ['file', 'paste', 'drive'].includes(src.type) ? src.type : 'paste', name: src.name ? str(src.name, 200) : null, drive_file_id: src.drive_file_id ? str(src.drive_file_id, 120) : null, drive_url: src.drive_url ? str(src.drive_url, 500) : null },
      content: typeof v.content === 'string' ? v.content : null,
    };
  };
  handle('mr:ctxOverview', (siteId) => mrReview.contextOverview(int(siteId)));
  handle('mr:ctxImportText', (siteId, o) => { const a = ctxImportArg(o); if (!a.kind) throw new Error('invalid context kind'); if (!a.content) throw new Error('empty context'); return mrReview.importContext(int(siteId), a); });
  handle('mr:ctxImportFile', async (siteId, o) => {
    const a = ctxImportArg(o);
    const file = process.env.DESKTOP_AGENT_MR_CONTEXT_FILE || (await (async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Chọn file bối cảnh (JSON, Markdown, văn bản)', properties: ['openFile'], filters: [{ name: 'Bối cảnh', extensions: ['json', 'md', 'markdown', 'txt'] }] });
      return canceled || !filePaths || !filePaths[0] ? null : filePaths[0];
    })());
    if (!file) return { canceled: true };
    const fs = require('node:fs');
    if (fs.statSync(file).size > 2 * 1024 * 1024) throw new Error('File bối cảnh quá lớn (tối đa 2 MB).');
    const ext = path.extname(file).toLowerCase();
    const kind = a.kind || (ext === '.json' ? 'json' : ['.md', '.markdown'].includes(ext) ? 'markdown' : 'text');
    return mrReview.importContext(int(siteId), { ...a, kind, content: fs.readFileSync(file, 'utf8'), source: { ...a.source, type: a.source.type === 'drive' ? 'drive' : 'file', name: path.basename(file), path: file } });
  });
  handle('mr:ctxGet', (id) => mrReview.context(ctxIdArg(id)));
  handle('mr:ctxRemove', (id) => mrReview.removeContext(ctxIdArg(id)));
  handle('mr:auditState', (ref, o) => (o && o.sync === true ? mrReview.syncedState(mrRef(ref)) : mrReview.auditState(mrRef(ref))));
  handle('mr:auditQueue', (ref, o) => { const v = obj(o || {}, 40000); return mrReview.queueObjection(mrRef(ref), { finding: findingArg(v.finding), objection: str(v.objection || '', 12000), contextIds: ctxIdsArg(v.contextIds), opinionRef: v.opinionRef ? str(v.opinionRef, 40) : null, version: v.version != null ? int(v.version) : null }); });
  handle('mr:auditUpdate', (ref, id, o) => { const v = obj(o || {}, 40000); return mrReview.updateQueued(mrRef(ref), str(id, 40), { objection: v.objection == null ? null : str(v.objection, 12000), contextIds: v.contextIds == null ? null : ctxIdsArg(v.contextIds), version: v.version != null ? int(v.version) : null }); });
  handle('mr:auditRemove', (ref, id, o) => mrReview.removeQueued(mrRef(ref), str(id, 40), { version: o && o.version != null ? int(o.version) : null }));
  handle('mr:uploadOpinions', (ref, o) => mrReview.uploadOpinions(mrRef(ref), { findings: o && Array.isArray(o.findings) ? o.findings.slice(0, 200).map((f) => str(f, 200)) : null }));
  handle('mr:restoreFinding', (ref, finding, o) => mrReview.restoreFinding(mrRef(ref), findingArg(finding), { reason: o && typeof o.reason === 'string' ? o.reason.slice(0, 4000) : '', seen: o && o.seen != null ? int(o.seen) : null }));
  // The renderer passes the global Agent Provider; review.auditProvider refuses a missing or unsupported one
  // (no fallback to the research provider). The model is the one selected for that provider in Provider settings.
  // Tool readiness bar, SERP Quick Audit (1–3 SerpApi searches on SEO-OPS; never starts research) and evidence links.
  const qaOpts = (o) => { const v = o && typeof o === 'object' ? o : {}; return { queries: (Array.isArray(v.queries) ? v.queries : []).slice(0, 5).map((q) => str(q, 120)), gl: v.gl ? str(v.gl, 2) : null, hl: v.hl ? str(v.hl, 5) : null, device: v.device ? str(v.device, 10) : null, location: v.location ? str(v.location, 120) : null }; };
  handle('mr:tools', (siteId, ref, o) => mrReview.toolReadiness(siteId == null ? null : int(siteId), ref ? mrRef(ref) : null, { providerId: o && o.providerId ? str(o.providerId, 60) : null, refresh: !!(o && o.refresh === true) }));
  handle('mr:quickAuditPlan', (ref, o) => mrReview.quickAuditPlan(mrRef(ref), qaOpts(o)));
  handle('mr:quickAudit', (ref, o) => mrReview.quickAudit(mrRef(ref), qaOpts(o)));
  handle('mr:linkEvidence', (ref, finding, ids) => mrReview.linkEvidence(mrRef(ref), str(finding, 130), (Array.isArray(ids) ? ids : []).slice(0, 10).map((x) => str(x, 40))));
  handle('mr:auditRun', (ref, o) => mrReview.auditAgain(mrRef(ref), { providerId: o && o.providerId != null && o.providerId !== '' ? str(o.providerId, 60) : null, findings: o && Array.isArray(o.findings) ? o.findings.slice(0, 40).map((f) => str(f, 200)) : null }));
  handle('mr:auditStop', (ref) => mrReview.stopAudit(mrRef(ref)));
  handle('mr:auditApply', (ref, id, o) => mrReview.applyAudit(mrRef(ref), str(id, 20), { draft: !!(o && o.draft) }));
  handle('mr:approvedSession', (snapshotRef, siteId) => mrReview.approvedSession(mrRef(snapshotRef), int(siteId)));
  handle('mr:evidenceReaudit', (ref, o) => mrReview.evidenceReaudit(mrRef(ref), { providerId: o && o.providerId != null && o.providerId !== '' ? str(o.providerId, 60) : null, findings: o && Array.isArray(o.findings) ? o.findings.slice(0, 40).map((f) => str(f, 200)) : null }));
  handle('mr:qualityRevise', (ref, o) => mrReview.qualityRevise(mrRef(ref), { providerId: o && o.providerId != null && o.providerId !== '' ? str(o.providerId, 60) : null }));
  handle('mr:qualityResolve', (ref, ids, action) => mrReview.resolveQuality(mrRef(ref), (Array.isArray(ids) ? ids : []).slice(0, 100).map((id) => str(id, 20)), str(action, 10)));
  handle('mr:skipFindings', (ref, findings, o) => mrReview.skipFindings(mrRef(ref), (Array.isArray(findings) ? findings : []).slice(0, 200).map((f) => str(f, 200)), { reason: o && typeof o.reason === 'string' ? o.reason.slice(0, 500) : null,
    seen: o && o.seen && typeof o.seen === 'object' ? Object.fromEntries(Object.entries(o.seen).slice(0, 200).map(([k, v]) => [str(k, 200), Number(v)])) : null }));
  handle('mr:agreeFinding', (ref, finding, o) => mrReview.agreeFinding(mrRef(ref), findingArg(finding), { reason: o && typeof o.reason === 'string' ? o.reason.slice(0, 500) : null, seen: o && o.seen != null ? int(o.seen) : null, auditId: o && o.auditId ? str(o.auditId, 20) : null }));
  handle('mr:rejectFinding', (ref, finding, o) => mrReview.rejectFinding(mrRef(ref), findingArg(finding), { reason: o && typeof o.reason === 'string' ? o.reason.slice(0, 4000) : '', seen: o && o.seen != null ? int(o.seen) : null, draft: !!(o && o.draft) }));
  handle('mr:uploadDecisions', (ref) => mrReview.uploadDecisions(mrRef(ref)));
  handle('mr:reopenFinding', (ref, finding) => mrReview.reopenFinding(mrRef(ref), str(finding, 200)));
  handle('mr:auditApplyMany', (ref, ids) => mrReview.applyAudits(mrRef(ref), (Array.isArray(ids) ? ids : []).slice(0, 40).map((id) => str(id, 20))));
  handle('mr:serpConnectionCheck', (ref) => mrReview.serpConnectionCheck(mrRef(ref)));
  handle('mr:serpAgentAudit', (ref, o) => mrReview.serpAgentAudit(mrRef(ref), { providerId: o && o.providerId != null && o.providerId !== '' ? str(o.providerId, 60) : null, expand: !!(o && o.expand === true) }));
  handle('mr:capabilityDiscovery', (cref, o) => mrReview.capabilityDiscovery(str(cref, 40), { providerId: o && o.providerId != null && o.providerId !== '' ? str(o.providerId, 60) : null }));
  handle('mr:copyFindingPrompt', async (ref, finding, o) => {
    const v = o && typeof o === 'object' ? o : {};
    const r = await mrReview.findingPrompt(mrRef(ref), findingArg(finding), { contextIds: ctxIdsArg(v.contextIds), objection: v.objection ? str(v.objection, 12000) : null });
    clipboard.writeText(r.prompt);
    return { finding: r.finding, chars: r.chars, too_large: r.too_large, evidence: r.evidence, ...(process.env.DESKTOP_AGENT_MR_EXPOSE_PROMPT === '1' ? { prompt: r.prompt } : {}) };
  });
  handle('mr:saveEvidencePacket', async (ref, findings, o) => {
    const v = o && typeof o === 'object' ? o : {};
    const keys = (Array.isArray(findings) ? findings : [findings]).slice(0, 200).map(findingArg);
    const packet = await mrReview.evidencePacket(mrRef(ref), keys, { contextIds: ctxIdsArg(v.contextIds) });
    const name = `evidence-${packet.session_ref}-${keys.length === 1 ? keys[0].replace(/[^\w.-]+/g, '_') : `${keys.length}-findings`}.json`;
    let file = null;
    if (process.env.DESKTOP_AGENT_MR_EXPORT_DIR) file = path.join(process.env.DESKTOP_AGENT_MR_EXPORT_DIR, name);
    else {
      const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Lưu gói bằng chứng JSON', defaultPath: name, filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (canceled || !filePath) return { canceled: true };
      file = filePath;
    }
    require('node:fs').mkdirSync(path.dirname(file), { recursive: true });
    const text = JSON.stringify(packet, null, 2);
    require('node:fs').writeFileSync(file, text);
    return { file, findings: keys.length, bytes: Buffer.byteLength(text) };
  });
  const tokenArg = (v) => { const x = str(v, 40); if (!/^[a-f0-9]{32}$/.test(x)) throw new Error('invalid import token'); return x; };
  const dsArg = (v) => { const x = str(v, 40); if (!/^ds_[a-f0-9]{20}$/.test(x)) throw new Error('invalid dataset id'); return x; };
  const typeArg = (v) => { const x = str(v, 40); if (!/^[a-z_]{2,40}$/.test(x)) throw new Error('invalid dataset type'); return x; };
  const mapArg = (m) => { const o = obj(m || {}, 4000); const out = {}; for (const [k, v] of Object.entries(o)) { if (!/^[a-z_]{1,40}$/.test(k)) continue; if (v != null && v !== '') out[k] = str(v, 300); } return out; };
  handle('seoData:catalog', () => seoData.catalog());
  handle('seoData:pick', () => seoData.pick());
  handle('seoData:propose', (token, type) => seoData.propose(tokenArg(token), typeArg(type)));
  handle('seoData:preview', (token, o) => seoData.preview(tokenArg(token), { datasetType: typeArg(o && o.datasetType), mapping: mapArg(o && o.mapping), siteId: siteArg(o && o.siteId), vendor: o && o.vendor ? str(o.vendor, 40) : null }));
  handle('seoData:commit', (token, o) => seoData.commit(tokenArg(token), {
    vendor: str(o && o.vendor, 40), datasetType: typeArg(o && o.datasetType), mapping: mapArg(o && o.mapping), siteId: siteArg(o && o.siteId),
    domain: o && o.domain ? str(o.domain, 200) : null, collectedAt: str((o && o.collectedAt) || '', 20), subject: o && o.subject === 'competitor' ? 'competitor' : 'own',
    duplicatePolicy: ['keep_both', 'replace', 'skip'].includes(o && o.duplicatePolicy) ? o.duplicatePolicy : 'keep_both', note: o && o.note ? str(o.note, 300) : '',
  }));
  handle('seoData:list', (siteId) => seoData.list({ siteId: siteArg(siteId) }));
  handle('seoData:get', (id, offset) => seoData.get(dsArg(id), { offset: Math.max(0, Number(offset) || 0), limit: 50 }));
  handle('seoData:remove', (id) => seoData.remove(dsArg(id)));
  handle('seoData:history', (siteId) => seoData.history({ siteId: siteArg(siteId) }));
  handle('skillEco:settings', () => skillEco.getSettings());
  handle('skillEco:setSettings', (patch) => skillEco.setSettings(obj(patch, 1000)));
  // Manual Backup ZIP (local data only; settings / keys / provider auth / runtime folders are never included).
  handle('backup:save', async () => {
    // Manager-only: the backend must have verified this connection as Manager-or-above (Manager API principal).
    const sess = manager.session();
    if (!sess.connected || !sess.principal || sess.principal.verifiedBy !== 'backend') throw Object.assign(new Error('Chỉ Manager đã được backend xác thực mới được sao lưu.'), { kind: 'permission_denied' });
    const { buildBackup } = require('./core/backup');
    const { buffer, manifest } = buildBackup({ userData, include: ['manager', 'history'], appVersion: app.getVersion(), extra: localDb ? [{ name: 'native-manager-local-db.json', value: localDb.exportJson() }] : [] });
    const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Lưu bản sao lưu Native Manager', defaultPath: `native-manager-backup-${new Date().toISOString().slice(0, 10)}.zip`, filters: [{ name: 'ZIP', extensions: ['zip'] }] });
    if (canceled || !filePath) return { saved: false };
    require('node:fs').writeFileSync(filePath, buffer);
    return { saved: true, path: filePath, files: manifest.files, bytes: buffer.length };
  });
  handle('seoops:state', () => service.seoView());
  handle('providers:list', () => service.listProviders());
  handle('providers:start', (provider) => service.runtime(str(provider, 64)).then((c) => c.info));
  handle('providers:login', (provider) => service.loginProvider(str(provider, 64)));
  handle('providers:discoverModels', (provider) => service.discoverProviderModels(str(provider, 64)));
  handle('providers:setModelPrefs', (provider, prefs) => service.saveProviderPrefs(str(provider, 64), prefs || {}));
  handle('providers:quotaClear', (provider, model) => service.clearProviderQuota(str(provider, 64), model == null ? undefined : str(model, 128)));
  // AI Providers: GUI sign-in through Native Agent Core (hidden provider CLIs, no terminal window, validated URLs only).
  providerAuth = registerProviderAuthIpc({
    handle, userData, runtimeDir: path.join(profile.physical, 'runtime'), settingsStore, sessions: service, providers: service.providers, shell,
    emit: (event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); },
    quotaHold: (id) => service.quotaBlock(id),
    sessionCatalog: (id) => (sessionCatalogProbe ? sessionCatalogProbe(id) : Promise.reject(new Error('unavailable'))),
  });
  // Orders to the Agent (command dock). Off unless DESKTOP_AGENT_COMMAND_DOCK=1.
  if (service.manager) service.manager.commandDock = process.env.DESKTOP_AGENT_COMMAND_DOCK === '1' && typeof adapter.businessTools === 'function';
  registerAgentRunIpc({
    handle, adapter, storeFactory, tx: localDb ? (fn) => localDb.tx(fn) : null, profileId: () => (service.seo ? service.seo.profileId : null),
    models: {
      runTask: (req) => service.runTask(req), agentDir: path.join(userData, 'agent-run', 'agent'),
      model: async (providerId) => { service.assertQuota(providerId); try { return providerAuth ? ((await providerAuth.preferences()).models || {})[providerId] || null : null; } catch { return null; } },
    },
    emit: (event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); },
  });
  handle('conv:list', (siteId, dataLanguage, provider) => service.listConversations(int(siteId), str(dataLanguage, 16), str(provider, 64)));
  handle('conv:create', (siteId, dataLanguage, provider) => service.createConversation(int(siteId), str(dataLanguage, 16), str(provider, 64)));
  handle('conv:get', (siteId, dataLanguage, provider, id) => service.getConversation(int(siteId), str(dataLanguage, 16), str(provider, 64), str(id, 64)));
  handle('conv:delete', (siteId, dataLanguage, provider, id) => service.deleteConversation(int(siteId), str(dataLanguage, 16), str(provider, 64), str(id, 64)));
  handle('chat:send', (req) => service.send({
    siteId: int(req && req.siteId), dataLanguage: str(req && req.dataLanguage, 16), provider: str(req && req.provider, 64), conversationId: str(req && req.conversationId, 64), text: str(req && req.text, 8000),
    directionId: req && req.directionId ? str(req.directionId, 40) : null, mode: req && req.mode === 'generate' ? 'generate' : null,
  }));
  handle('chat:cancel', (conversationId) => service.cancel(str(conversationId, 64)));
  handle('chat:active', (conversationId) => service.activeTurn(str(conversationId, 64)));
  handle('chat:retry', (req) => service.retry({ siteId: int(req && req.siteId), dataLanguage: str(req && req.dataLanguage, 16), provider: str(req && req.provider, 64), conversationId: str(req && req.conversationId, 64) }));
  handle('plans2:continue', (req) => service.continuePlanV2({
    siteId: int(req && req.siteId), dataLanguage: str(req && req.dataLanguage, 16), provider: str(req && req.provider, 64), conversationId: str(req && req.conversationId, 64),
    planId: str(req && req.planId, 80), groupId: str(req && req.groupId, 60),
  }));
  handle('perm:resolve', (provider, requestKey, answer) => service.resolvePermission(str(provider, 64), str(requestKey, 64), answer && typeof answer === 'object' ? { decision: answer.decision === 'allow' ? 'allow' : 'deny', scope: String(answer.scope || 'once') } : answer === true));
  handle('seoapi:login', async () => {
    const signedIn = await webSession.login({
      baseUrl: baseUrl(),
      parent: win,
      isSignedIn: () => isSignedIn().catch(() => false),
    });
    return { signedIn };
  });
  handle('seoapi:logout', async () => { await webSession.logout(baseUrl()); return { signedIn: false }; });
  // V0.4 Index Risk Warning (O4/O10): only a Google "site:<url>" search can be opened from a Plan V2 item.
  handle('open:googleSite', (url) => {
    const u = new URL(str(url, 2500));
    const q = u.searchParams.get('q') || '';
    if (u.origin !== 'https://www.google.com' || u.pathname !== '/search' || !q.startsWith('site:') || [...u.searchParams.keys()].length !== 1) throw new Error('only Google site: searches can be opened');
    return shell.openExternal(u.toString());
  });
  handle('open:seoops', (relPath) => {
    const base = new URL(settingsStore.get().baseUrl);
    const target = new URL(str(relPath, 500), base);
    if (target.origin !== base.origin) throw new Error('only SEO-OPS pages can be opened');
    return shell.openExternal(target.toString());
  });

  createWindow();
});

app.on('window-all-closed', () => {
  if (providerAuth) providerAuth.shutdown().catch(() => {});
  if (service && service.manager && service.manager.shutdown) service.manager.shutdown();
  if (service) service.shutdown();
  if (service && service.localDb) service.localDb.close();
  app.quit();
});
