'use strict';

const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } = require('electron');
const { SettingsStore } = require('./store/settings-store');
const { validateSettingsPatch } = require('./store/settings-validation');
const { ConversationStore } = require('./store/conversation-store');
const { SessionService } = require('./session-service');
const { buildProviders } = require('./providers');
const webSession = require('./seoops/web-session');
const { createSeoOpsAdapter } = require('./adapters/seo-ops');
const { ManagerService } = require('./manager-service');
const { resolvePhysicalDir } = require('./runtime/redirected-path');

const RENDERER_INDEX = path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html');
let win = null;
let service = null;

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

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  const userData = app.getPath('userData');
  // B-43: native runtimes see the physical folder when %APPDATA% is redirected (MSIX); hand them that path.
  const profile = resolvePhysicalDir(userData);
  if (profile.redirected) console.log(`[desktop-agent] AppData is redirected; runtime profile: ${profile.physical}`);
  const settingsStore = new SettingsStore(userData, safeStorage);
  const baseUrl = () => settingsStore.get().baseUrl;
  // Web sign-in only opens SEO-OPS pages; the Agent itself uses the MCP connection key.
  const isSignedIn = async () => {
    const res = await webSession.sessionFetch(new URL('/seo', baseUrl()).toString(), { redirect: 'manual' });
    return res.status === 200;
  };
  const adapter = createSeoOpsAdapter();
  const manager = new ManagerService({ adapter, rootDir: path.join(userData, 'manager'), profileId: () => (service && service.seo ? service.seo.profileId : null) });
  service = new SessionService({
    adapter,
    manager,
    settingsStore,
    conversations: new ConversationStore(path.join(userData, 'history')),
    providers: buildProviders({ settings: () => settingsStore.get(), runtimeDir: path.join(profile.physical, 'runtime') }),
    workspaceRoot: path.join(profile.physical, 'workspaces'),
    emit: (event) => { if (win && !win.isDestroyed()) win.webContents.send('agent:event', event); },
  });

  handle('settings:get', () => settingsStore.publicView());
  handle('settings:save', (patch) => {
    const valid = validateSettingsPatch(patch); // throws per-field errors; never echoes the key
    if (valid.key) settingsStore.setKey(valid.key);
    const { key: _omit, ...rest } = valid;
    settingsStore.update(rest);
    return settingsStore.publicView();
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
  handle('seoops:connect', () => service.connectSeoOps());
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
  handle('seoops:state', () => service.seoView());
  handle('providers:list', () => service.listProviders());
  handle('providers:start', (provider) => service.runtime(str(provider, 64)).then((c) => c.info));
  handle('conv:list', (siteId, dataLanguage, provider) => service.listConversations(int(siteId), str(dataLanguage, 16), str(provider, 64)));
  handle('conv:create', (siteId, dataLanguage, provider) => service.createConversation(int(siteId), str(dataLanguage, 16), str(provider, 64)));
  handle('conv:get', (siteId, dataLanguage, provider, id) => service.getConversation(int(siteId), str(dataLanguage, 16), str(provider, 64), str(id, 64)));
  handle('conv:delete', (siteId, dataLanguage, provider, id) => service.deleteConversation(int(siteId), str(dataLanguage, 16), str(provider, 64), str(id, 64)));
  handle('chat:send', (req) => service.send({
    siteId: int(req && req.siteId), dataLanguage: str(req && req.dataLanguage, 16), provider: str(req && req.provider, 64), conversationId: str(req && req.conversationId, 64), text: str(req && req.text, 8000),
  }));
  handle('chat:cancel', (conversationId) => service.cancel(str(conversationId, 64)));
  handle('perm:resolve', (provider, requestKey, allow) => service.resolvePermission(str(provider, 64), str(requestKey, 64), allow === true));
  handle('seoapi:login', async () => {
    const signedIn = await webSession.login({
      baseUrl: baseUrl(),
      parent: win,
      isSignedIn: () => isSignedIn().catch(() => false),
    });
    return { signedIn };
  });
  handle('seoapi:logout', async () => { await webSession.logout(baseUrl()); return { signedIn: false }; });
  handle('open:seoops', (relPath) => {
    const base = new URL(settingsStore.get().baseUrl);
    const target = new URL(str(relPath, 500), base);
    if (target.origin !== base.origin) throw new Error('only SEO-OPS pages can be opened');
    return shell.openExternal(target.toString());
  });

  createWindow();
});

app.on('window-all-closed', () => {
  if (service) service.shutdown();
  app.quit();
});
