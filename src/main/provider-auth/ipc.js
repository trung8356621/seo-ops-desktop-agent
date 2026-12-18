'use strict';

const path = require('node:path');
const { ProviderAuthService } = require('./service');

const PROVIDER = /^[a-z0-9][a-z0-9-]{0,63}$/;
const pid = (v) => { if (typeof v !== 'string' || !PROVIDER.test(v)) throw Object.assign(new Error('invalid provider id'), { kind: 'invalid_config' }); return v; };
const opt = (v, re, max = 80) => (v == null ? null : (typeof v === 'string' && v.length <= max && re.test(v) ? v : (() => { throw Object.assign(new Error('invalid argument'), { kind: 'invalid_config' }); })()));

/**
 * Registers the `providerAuth:*` IPC channels (allowlisted, validated). Returns the service for shutdown.
 * Kept out of main.js so the shared file only gains one call.
 */
function registerProviderAuthIpc({ handle, userData, runtimeDir, settingsStore, sessions, providers, shell, emit, quotaHold, sessionCatalog = null }) {
  let service;
  try {
    service = new ProviderAuthService({
      settings: () => settingsStore.get(),
      runtimeDir,
      dataDir: path.join(userData, 'provider-auth'),
      openExternal: (url) => shell.openExternal(url),
      emit,
      sessions,
      providers,
      quotaHold,
      sessionCatalog,
    });
  } catch (err) {
    // An older Native Agent Core without the auth SDK: the rest of Desktop keeps working; the panel explains why.
    service = unavailableService(err);
  }
  handle('providerAuth:states', (refresh) => service.states({ refresh: refresh === true }));
  handle('providerAuth:state', (id, includeUsage) => service.state(pid(id), { includeUsage: includeUsage === true }));
  handle('providerAuth:methods', (id) => service.methods(pid(id)));
  handle('providerAuth:begin', (id, methodId) => service.begin(pid(id), opt(methodId, /^[a-z0-9-]+$/)));
  handle('providerAuth:reopen', (loginId) => service.reopen(opt(loginId, /^[0-9a-f-]{36}$/)));
  handle('providerAuth:cancel', (id) => service.cancel(opt(id, /^[a-z0-9-]+$/)));
  handle('providerAuth:logout', (id, o) => service.logout(pid(id), {
    scope: ['application', 'global'].includes(o && o.scope) ? o.scope : 'application',
    confirmGlobal: !!(o && o.confirmGlobal === true),
    credentialId: opt(o && o.credentialId, /^[A-Za-z0-9_-]+$/),
  }));
  handle('providerAuth:switch', (id, credentialId, o) => service.switchAccount(pid(id), opt(credentialId, /^[A-Za-z0-9_-]+$/), { confirmGlobal: !!(o && o.confirmGlobal === true) }));
  handle('providerAuth:models', (id) => service.models(pid(id)));
  handle('providerAuth:modelChoices', (id, o) => service.modelChoices(pid(id), { discover: !!(o && o.discover === true) }));
  handle('providerAuth:setModel', (id, o) => service.setModel(pid(id), {
    model: opt(o && o.model, /^[A-Za-z0-9._:/@+-]+$/, 128),
    ...(o && Object.prototype.hasOwnProperty.call(o, 'thoughtLevel') ? { thoughtLevel: opt(o.thoughtLevel, /^[A-Za-z0-9._:-]+$/, 64) } : {}),
  }));
  handle('providerAuth:usage', (id) => service.usage(pid(id)));
  handle('providerAuth:setDefault', (id) => service.setDefault(pid(id)));
  handle('providerAuth:preferences', () => service.preferences());
  handle('providerAuth:openGuide', (id) => shell.openExternal(service.guideUrl(pid(id))));
  return service;
}

function unavailableService(cause) {
  const fail = () => { throw Object.assign(new Error('Phiên bản Native Agent Core đang cài chưa có SDK đăng nhập. Cập nhật Desktop/Core để dùng mục AI Providers.'), { kind: 'incompatible_version', cause: cause && cause.message }); };
  return new Proxy({}, { get: (_t, prop) => (prop === 'shutdown' ? async () => {} : fail) });
}

module.exports = { registerProviderAuthIpc };
