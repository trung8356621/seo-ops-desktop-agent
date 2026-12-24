'use strict';

const fs = require('node:fs');
const path = require('node:path');
const core = require('@trung8356621/native-agent-core');
const { catalogView } = require('../provider-session-config');
const { claudeCodeAuthAdapter } = require('./claude-code-adapter');

/**
 * Desktop "AI Providers" settings: provider detection, GUI sign-in and logout through Native Agent Core.
 * No terminal window is ever opened: provider CLIs run hidden under Core's process runner, the browser is
 * opened only with URLs Core validated, and passwords/OTP stay on the provider's own website.
 *
 * Electron-free (testable); main.js passes `openExternal` and `emit`.
 */
const LABELS = Object.freeze({
  'google-antigravity': 'Google Antigravity',
  opencode: 'OpenCode',
  'openai-codex': 'OpenAI Codex (ChatGPT)',
  'anthropic-claude-code': 'Claude Code',
});

/** Simulated providers (DESKTOP_AGENT_AUTH_SIMULATION=1 only): one per UI state under test. Never shown otherwise. */
const SIMULATIONS = Object.freeze([
  { providerId: 'sim-ok', displayName: 'Mô phỏng: đăng nhập thành công', scenario: 'ok', delayMs: 6000 },
  { providerId: 'sim-quota', displayName: 'Mô phỏng: hết hạn mức', scenario: 'quota', delayMs: 400 },
  { providerId: 'sim-timeout', displayName: 'Mô phỏng: không hoàn tất (hết giờ)', scenario: 'never' },
  { providerId: 'sim-prompt', displayName: 'Mô phỏng: CLI đổi menu', scenario: 'unexpected_prompt' },
  { providerId: 'sim-missing', displayName: 'Mô phỏng: chưa cài CLI', installed: false },
  { providerId: 'sim-version', displayName: 'Mô phỏng: phiên bản lạ', version: 'mock-cli build-unknown' },
]);

const INSTALL_GUIDES = Object.freeze({
  'google-antigravity': { url: 'https://antigravity.google/docs', steps: ['Tải và cài Antigravity CLI (agy) từ trang chính thức của Google.', 'Mở lại SEO-OPS Desktop rồi bấm "Kiểm tra kết nối".'] },
  opencode: { url: 'https://opencode.ai/docs', steps: ['Cài OpenCode CLI theo hướng dẫn chính thức (npm hoặc trình cài đặt).', 'Mở lại SEO-OPS Desktop rồi bấm "Kiểm tra kết nối".'] },
  'openai-codex': { url: 'https://developers.openai.com/codex', steps: ['Codex đi kèm SEO-OPS Desktop (adapter codex-acp). Nếu thiếu, cài lại ứng dụng.'] },
  'anthropic-claude-code': { url: 'https://code.claude.com/docs/en/setup', steps: ['Cài Claude Code hoặc ứng dụng Claude cho máy tính từ trang chính thức.', 'Bấm Đăng nhập và dùng tài khoản Claude của bạn. App không dùng API Key.'] },
});

const GUIDE_HOSTS = ['antigravity.google', 'opencode.ai', 'developers.openai.com', 'code.claude.com'];

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

/**
 * Desktop provider descriptors carry the Desktop availability gate but not the secured-profile description;
 * the security dimension needs both. Core's own descriptors supply `security` (profiles, tested versions);
 * Desktop's `availability` (risk gate, policy) stays authoritative. Nothing is spawned here.
 */
function withCoreSecurity(providers, { settings, runtimeDir, env }) {
  let builtin = [];
  try { builtin = core.buildBuiltinProviders({ settings, runtimeDir, env }) || []; } catch { builtin = []; }
  return (providers || []).map((p) => {
    if (!p || p.security) return p;
    const c = builtin.find((x) => x.id === p.id);
    if (!c || !c.security) return p;
    return { id: p.id, availability: typeof p.availability === 'function' ? () => p.availability() : undefined, security: c.security };
  });
}

class ProviderAuthService {
  /**
   * @param {object} o
   * @param {() => object} o.settings Desktop settings (agyPath, opencodePath, codexPath)
   * @param {string} o.runtimeDir same runtime folder the Desktop providers use (Codex profile lives there)
   * @param {string} o.dataDir folder for provider preferences (kept apart from business data)
   * @param {(url: string) => any} o.openExternal
   * @param {(event: object) => void} o.emit renderer events
   * @param {object} [o.sessions] SessionService (runtime restart + model discovery after sign-in)
   * @param {object[]} [o.providers] Desktop provider descriptors (security dimension)
   */
  constructor({ settings, runtimeDir, dataDir, openExternal, emit, sessions = null, providers = [], simulation = process.env.DESKTOP_AGENT_AUTH_SIMULATION === '1', env = process.env, adapters = null, quotaHold = null, sessionCatalog = null }) {
    /** Optional prompt-less catalog reader: (providerId) => ACP configOptions from a Core secured session (no inference). */
    this.sessionCatalog = sessionCatalog;
    this.emit = typeof emit === 'function' ? emit : () => {};
    this.sessions = sessions;
    this.prefsFile = path.join(dataDir, 'provider-preferences.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.simulation = simulation === true;
    // Simulated providers use https://example.test URLs: never hand those to the real browser.
    this.simulatedOpens = [];
    const realOpen = openExternal;
    openExternal = (url) => {
      if (this.simulation && /^https:\/\/([a-z0-9-]+\.)*example\.test(\/|$)/i.test(String(url))) { this.simulatedOpens.push(String(url).replace(/\?.*$/, '?…')); return undefined; }
      return realOpen(url);
    };
    const list = adapters || [
      ...core.buildBuiltinAuthAdapters({ settings, env, runtimeDir }).map((a) => (a.providerId === 'anthropic-claude-code' ? claudeCodeAuthAdapter({ env }) : a)),
      ...(this.simulation ? SIMULATIONS.map((s) => core.mockAuthAdapter({ ...s, home: path.join(runtimeDir, 'auth-simulation', s.providerId) })) : []),
    ];
    this.auth = core.createProviderAuth({
      adapters: list,
      providers: withCoreSecurity(providers, { settings, runtimeDir, env }),
      runtimeDir,
      env,
      openExternal,
      quotaHold,
      loginTimeoutMs: 10 * 60 * 1000,
    });
    this.loginTimeouts = { 'sim-timeout': 15000 };
    this.lastUrls = new Map();
    this.openExternal = openExternal;
    this.auth.on('auth', (event) => this.onAuthEvent(event));
    this.catalogCache = new Map();
    this.prefs = core.createProviderPreferences({
      get: () => readJson(this.prefsFile, {}),
      set: (value) => fs.writeFileSync(this.prefsFile, JSON.stringify(value, null, 2)),
    });
  }

  /** Forward to the renderer. Device codes and URLs are transient: never written to disk or logs here. */
  onAuthEvent(event) {
    // Remember the last validated URL of a running login (memory only) so "Mở lại trình duyệt" never takes a URL from the renderer.
    if (event.loginId && (event.verificationUri || event.url)) this.lastUrls.set(event.loginId, event.verificationUri || event.url);
    if (['auth.authenticated', 'auth.failed', 'auth.cancelled'].includes(event.type)) this.lastUrls.delete(event.loginId);
    this.emit({ type: 'provider.auth', event });
    if (event.type === 'auth.authenticated') this.afterSignIn(event.providerId).catch(() => {});
  }

  /** The runtime re-reads the new sign-in; models are refreshed through a prompt-less session (no inference). */
  async afterSignIn(providerId) {
    const s = this.sessions;
    if (!s) return;
    const known = (s.providers || []).find((p) => p.id === providerId);
    if (!known) return;
    if (typeof s.stopRuntime === 'function') await s.stopRuntime(providerId).catch(() => {});
    if (known.kind === 'acp' && typeof s.discoverProviderModels === 'function') {
      try {
        const r = await s.discoverProviderModels(providerId);
        this.emit({ type: 'provider.auth', event: { type: 'auth.models_refreshed', providerId, count: r.models || 0, at: new Date().toISOString() } });
      } catch { /* the card shows the refresh button */ }
    }
    this.emit({ type: 'provider.status', provider: providerId, auth: 'confirmed' });
  }

  label(id, fallback) { return LABELS[id] || fallback || id; }

  view(h, prefs) {
    if (!h || h.error) return { providerId: h && h.providerId, error: h && h.error };
    return {
      ...h,
      displayName: this.label(h.providerId, h.displayName),
      guide: INSTALL_GUIDES[h.providerId] || null,
      isDefault: prefs.defaultProvider === h.providerId,
      defaultModel: prefs.models[h.providerId] || null,
      lastSuccessful: prefs.lastSuccessful && prefs.lastSuccessful.providerId === h.providerId ? prefs.lastSuccessful : null,
      login: this.auth.activeLogins().find((l) => l.providerId === h.providerId) || null,
    };
  }

  /** Lightweight: `--version` + a status command per provider, two at a time. No login, browser or inference. */
  async states({ refresh = false } = {}) {
    const prefs = await this.prefs.get();
    const list = await this.auth.getProviderStates({ refresh, concurrency: 2 });
    return { simulation: this.simulation, providers: list.map((h) => this.view(h, prefs)), matrix: this.auth.getCompatibilityMatrix().map((r) => ({ providerId: r.providerId, scope: r.scope, capabilities: r.capabilities, notes: r.notes })) };
  }

  async state(providerId, { refresh = true, includeUsage = false } = {}) {
    const prefs = await this.prefs.get();
    return this.view(await this.auth.getProviderHealth(providerId, { refresh, includeUsage }), prefs);
  }

  methods(providerId) { return this.auth.getAuthMethods(providerId); }

  /** Starts sign-in; progress arrives as `provider.auth` events. Returns immediately. */
  begin(providerId, methodId) {
    const handle = this.auth.beginLogin(providerId, { methodId, timeoutMs: this.loginTimeouts[providerId] || undefined });
    handle.result.then((r) => {
      if (r && r.outcome === 'authenticated') this.prefs.recordSuccess(providerId).catch(() => {});
    }, () => {});
    return { loginId: handle.id, providerId, methodId };
  }

  reopen(loginId) {
    const url = this.lastUrls.get(loginId);
    if (!url) throw Object.assign(new Error('Không còn địa chỉ đăng nhập cho phiên này.'), { kind: 'unsupported' });
    return this.openExternal(url);
  }

  cancel(idOrProvider) { return { cancelled: this.auth.cancelLogin(idOrProvider) }; }

  async logout(providerId, { scope = 'application', confirmGlobal = false, credentialId = null } = {}) {
    const r = await this.auth.logout(providerId, { scope, confirmGlobal, credentialId });
    if (this.sessions && typeof this.sessions.stopRuntime === 'function') await this.sessions.stopRuntime(providerId).catch(() => {});
    this.emit({ type: 'provider.status', provider: providerId, auth: 'logged_out' });
    return r;
  }

  async switchAccount(providerId, credentialId, { confirmGlobal = false } = {}) {
    const r = await this.auth.switchAccount(providerId, credentialId, { confirmGlobal });
    if (this.sessions && typeof this.sessions.stopRuntime === 'function') await this.sessions.stopRuntime(providerId).catch(() => {});
    return r;
  }

  /**
   * Provider CLI model list when available; ACP providers additionally confirm the catalog through a
   * prompt-less session/new (existing Desktop flow). Never sends a prompt.
   */
  async models(providerId) {
    const out = await this.auth.listModels(providerId);
    const known = this.sessions && (this.sessions.providers || []).find((p) => p.id === providerId);
    if (known && known.kind === 'acp' && typeof this.sessions.discoverProviderModels === 'function') {
      try {
        const r = await this.sessions.discoverProviderModels(providerId);
        out.sessionCatalog = { models: r.models || 0 };
      } catch (err) { out.sessionCatalogError = core.errorInfo(err); }
    }
    return out;
  }

  usage(providerId) { return this.auth.getUsageStatus(providerId); }

  /**
   * One list for the "Chọn model" step. ACP providers: the session catalog the provider reports in a prompt-less
   * session/new (the ids a chat session accepts). Otherwise the provider CLI list. Nothing is invented: an empty
   * list means "provider default" only. `discover` starts the runtime when no catalog is cached (no inference).
   */
  async modelChoices(providerId, { discover = false } = {}) {
    this.auth.require(providerId);
    const prefs = await this.prefs.get();
    const s = this.sessions;
    const known = s && (s.providers || []).find((p) => p.id === providerId);
    const out = { providerId, source: 'none', models: [], thoughtLevels: null, current: { model: null, thoughtLevel: null }, effective: null, effectiveError: null, defaultModel: prefs.models[providerId] || null, note: null, error: null };
    const legacy = async () => (s && typeof s.listProviders === 'function' ? (await s.listProviders()).find((p) => p.id === providerId) || null : null);
    if (known && known.kind === 'acp') {
      let row = await legacy().catch(() => null);
      if ((!row || !row.models) && discover && typeof s.discoverProviderModels === 'function') {
        try { await s.discoverProviderModels(providerId); row = await legacy(); } catch (err) { out.error = core.errorInfo(err).message || String(err.message || err); }
      }
      if ((!row || !row.models) && discover && this.sessionCatalog) {
        // The chat runtime is not usable here (e.g. its platform risk gate): read the catalog from a verified Core
        // session instead (session/new only, zero-turn budget, never a prompt).
        try {
          const cat = catalogView(await this.sessionCatalog(providerId));
          if (cat.model && cat.model.values.length) {
            out.error = null;
            out.source = 'session';
            out.models = cat.model.values.map((v) => ({ id: v.value, name: v.name || v.value, description: v.description || null, tier: v.tier || null }));
            out.thoughtLevels = cat.thoughtLevel ? cat.thoughtLevel.values.map((v) => ({ id: v.value, name: v.name || v.value })) : null;
            out.current = { model: out.defaultModel || (cat.model.current && cat.model.current.value) || null, thoughtLevel: null };
            out.note = 'Danh sách đọc từ phiên bảo mật của Native Agent Core (không gửi prompt).';
            this.catalogCache.set(providerId, out);
            return out;
          }
        } catch (err) { out.error = out.error || core.errorInfo(err).message || String(err.message || err); }
      }
      if ((!row || !row.models) && this.catalogCache.has(providerId)) return { ...this.catalogCache.get(providerId), defaultModel: out.defaultModel, current: { model: out.defaultModel, thoughtLevel: null } };
      if (row) {
        out.current = { model: row.prefs.model || null, thoughtLevel: row.prefs.thoughtLevel || null };
        out.effective = row.effectiveModel || null;
        out.effectiveError = row.effectiveError || null;
        if (row.models && row.models.values.length) {
          out.source = 'session';
          out.models = row.models.values.map((v) => ({ id: v.value, name: v.name || v.value, description: v.description || null, tier: v.tier || null }));
          out.thoughtLevels = row.thoughtLevels ? row.thoughtLevels.values.map((v) => ({ id: v.value, name: v.name || v.value })) : null;
          return out;
        }
      }
    }
    try {
      const r = await this.auth.listModels(providerId);
      if (r.supported && Array.isArray(r.models) && r.models.length) {
        out.source = 'cli';
        out.models = r.models.map((m) => ({ id: m.id, name: m.name || m.id, description: null, tier: null }));
        out.current.model = out.current.model || out.defaultModel;
        if (known && known.kind === 'acp') out.note = 'Danh sách từ CLI của provider; tên model trong phiên chat có thể khác (chưa đọc được catalog phiên).';
      } else if (!out.error) {
        out.note = r.source === 'session_catalog' ? 'Provider chỉ công bố model trong phiên làm việc. Bấm “Tải danh sách model” để đọc catalog (không gửi prompt).' : 'Provider không công bố danh sách model: dùng model mặc định của provider.';
      }
    } catch (err) {
      if (!out.error) out.error = core.errorInfo(err).message || String(err.message || err);
    }
    return out;
  }

  /**
   * Save the Owner's model choice. ACP providers: the runtime prefs (validated against the catalog, applied to the
   * discovery session so the provider confirms it) plus the Core preference store. Others: Core preference only.
   */
  async setModel(providerId, { model = null, thoughtLevel } = {}) {
    this.auth.require(providerId);
    const choices = await this.modelChoices(providerId);
    if (model != null && !choices.models.some((m) => m.id === model)) throw Object.assign(new Error('Model không có trong danh sách provider công bố.'), { kind: 'invalid_config' });
    if (thoughtLevel != null && !(choices.thoughtLevels || []).some((t) => t.id === thoughtLevel)) throw Object.assign(new Error('Mức suy nghĩ không hợp lệ cho provider này.'), { kind: 'invalid_config' });
    await this.prefs.setDefaultModel(providerId, model);
    let runtime = null;
    const s = this.sessions;
    const known = s && (s.providers || []).find((p) => p.id === providerId);
    if (known && choices.source === 'session' && typeof s.saveProviderPrefs === 'function' && !this.catalogCache.has(providerId)) {
      const patch = { model };
      if (thoughtLevel !== undefined) patch.thoughtLevel = thoughtLevel;
      runtime = await s.saveProviderPrefs(providerId, patch);
    }
    this.emit({ type: 'provider.status', provider: providerId, model: model || null });
    return { providerId, model, thoughtLevel: thoughtLevel === undefined ? choices.current.thoughtLevel : thoughtLevel, source: choices.source, effective: runtime ? runtime.effective || null : null, effectiveError: runtime ? runtime.effectiveError || null : null };
  }

  async setDefault(providerId) {
    // A provider without a sign-in of its own (DeepSeek API / Harness) runs from the session registry only.
    const runnable = ((this.sessions && this.sessions.providers) || []).some((p) => p.id === providerId && p.kind === 'acp');
    if (!runnable) this.auth.require(providerId);
    return this.prefs.setDefaultProvider(providerId);
  }

  preferences() { return this.prefs.get(); }

  /** Only official documentation pages can be opened from the install guide. */
  guideUrl(providerId) {
    const g = INSTALL_GUIDES[providerId];
    if (!g || !g.url) throw Object.assign(new Error('Không có trang hướng dẫn cho provider này.'), { kind: 'unsupported' });
    const v = core.validateAuthUrl(g.url, { allowedHosts: GUIDE_HOSTS });
    if (!v.ok) throw Object.assign(new Error('Địa chỉ hướng dẫn không hợp lệ.'), { kind: 'unsafe_url' });
    return v.url;
  }

  ownedProcesses() { return this.auth.ownedProcesses(); }

  shutdown() { return this.auth.shutdown(); }
}

module.exports = { ProviderAuthService, SIMULATIONS, INSTALL_GUIDES, LABELS };
