'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

// Narrow, allowlisted API. The renderer gets no Node, fs, process or raw ipcRenderer access.
contextBridge.exposeInMainWorld('agent', {
  getSettings: () => call('settings:get'),
  saveSettings: (patch) => call('settings:save', patch),
  connect: () => call('seoops:connect'),
  seoState: () => call('seoops:state'),
  listProviders: () => call('providers:list'),
  startProvider: (provider) => call('providers:start', provider),
  listConversations: (siteId, dataLanguage, provider) => call('conv:list', siteId, dataLanguage, provider),
  createConversation: (siteId, dataLanguage, provider) => call('conv:create', siteId, dataLanguage, provider),
  getConversation: (siteId, dataLanguage, provider, id) => call('conv:get', siteId, dataLanguage, provider, id),
  deleteConversation: (siteId, dataLanguage, provider, id) => call('conv:delete', siteId, dataLanguage, provider, id),
  send: (req) => call('chat:send', req),
  cancel: (conversationId) => call('chat:cancel', conversationId),
  resolvePermission: (provider, requestKey, allow) => call('perm:resolve', provider, requestKey, allow),
  openSeoOps: (relPath) => call('open:seoops', relPath),
  seoApiLogin: () => call('seoapi:login'),
  seoApiLogout: () => call('seoapi:logout'),
  acceptProviderRisk: (provider) => call('providers:acceptRisk', provider),
  revokeProviderRisk: (provider) => call('providers:revokeRisk', provider),
  manager: {
    session: () => call('manager:session'),
    dashboard: (templateId, scope) => call('manager:dashboard', templateId, scope),
  },
  templates: {
    list: () => call('templates:list'),
    get: (id) => call('templates:get', id),
    version: (id, version) => call('templates:version', id, version),
    draft: (id, change) => call('templates:draft', id, change),
    preview: (definition, scope) => call('templates:preview', definition, scope),
    propose: (id, change) => call('templates:propose', id, change),
  },
  plans: {
    list: () => call('plans:list'),
    get: (id) => call('plans:get', id),
    update: (id, body) => call('plans:update', id, body),
    validate: (id) => call('plans:validate', id),
    approve: (id, hash) => call('plans:approve', id, hash),
    reject: (id, reason) => call('plans:reject', id, reason),
    execute: (id) => call('plans:execute', id),
  },
  onEvent: (cb) => {
    const listener = (_e, event) => cb(event);
    ipcRenderer.on('agent:event', listener);
    return () => ipcRenderer.removeListener('agent:event', listener);
  },
});
