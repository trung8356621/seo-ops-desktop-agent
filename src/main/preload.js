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
  onEvent: (cb) => {
    const listener = (_e, event) => cb(event);
    ipcRenderer.on('agent:event', listener);
    return () => ipcRenderer.removeListener('agent:event', listener);
  },
});
