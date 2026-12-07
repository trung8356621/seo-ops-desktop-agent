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
  contentPlans: {
    stats: (req) => call('cp:stats', req),
    create: (req) => call('cp:create', req),
    list: (siteId) => call('cp:list', siteId),
    get: (planRef) => call('cp:get', planRef),
    ideas: (req) => call('cp:ideas', req),
    edit: (planRef, itemRef, fields) => call('cp:edit', planRef, itemRef, fields),
    exclude: (planRef, refs, excluded) => call('cp:exclude', planRef, refs, excluded),
    quarantine: (planRef, refs, reason) => call('cp:quarantine', planRef, refs, reason),
    cancel: (planRef) => call('cp:cancel', planRef),
    writers: (month) => call('cp:writers', month),
    matchLinks: (req) => call('cp:matchLinks', req),
    publish: (planRef, month, writerIds) => call('cp:publish', planRef, month, writerIds),
  },
  quarantine: {
    list: (siteId, type, page) => call('quarantine:list', siteId, type, page),
    restore: (siteId, type, ids) => call('quarantine:restore', siteId, type, ids),
    openWp: (siteId, ref) => call('quarantine:openWp', siteId, ref),
  },
  linkPool: {
    list: (siteId, status) => call('pool:list', siteId, status),
    propose: (req) => call('pool:propose', req),
    confirm: (siteId, dataLanguage, entries) => call('pool:confirm', siteId, dataLanguage, entries),
    verify: (siteId) => call('pool:verify', siteId),
  },
  seoAudit: {
    overview: (siteId, month) => call('audit:overview', siteId, month),
    drafts: (filters) => call('audit:drafts', filters),
    edit: (taskId, attrs) => call('audit:edit', taskId, attrs),
    review: (ids, reviewed) => call('audit:review', ids, reviewed),
    remove: (ids, note) => call('audit:remove', ids, note),
    publishPreview: (req) => call('audit:publishPreview', req),
    publish: (req) => call('audit:publish', req),
  },
  skills: {
    list: () => call('skills:list'),
    get: (id) => call('skills:get', id),
    create: (body) => call('skills:create', body),
    revise: (id, body) => call('skills:revise', id, body),
    diff: (id, v) => call('skills:diff', id, v),
    evaluate: (id, v) => call('skills:evaluate', id, v),
    approve: (id, v, hash) => call('skills:approve', id, v, hash),
    reject: (id, v, reason) => call('skills:reject', id, v, reason),
    rollback: (id, v) => call('skills:rollback', id, v),
    research: (req) => call('skills:research', req),
    researchScope: (req) => call('skills:researchScope', req),
    reviewSource: (id, key, review) => call('skills:reviewSource', id, key, review),
  },
  backup: { save: () => call('backup:save') },
  onEvent: (cb) => {
    const listener = (_e, event) => cb(event);
    ipcRenderer.on('agent:event', listener);
    return () => ipcRenderer.removeListener('agent:event', listener);
  },
});
