import React, { useMemo } from 'react';
import { api, unwrap } from '../api';
import { PlanningApp } from '../planning/PlanningApp';

/** Requests of Planning and Kế hoạch lẻ. Everything goes through the preload adapter. */
export const planningTransport = {
  bootstrap: (filter) => unwrap(api.planning.bootstrap(filter)),
  overview: (filter, month) => unwrap(api.planning.overview(filter, month)),
  sessions: (filter) => unwrap(api.planning.sessions(filter)),
  plans: (filter) => unwrap(api.planning.plans(filter)),
  settings: (month) => unwrap(api.planning.settings(month)),
  saveSettings: (body) => unwrap(api.planning.saveSettings(body)),
  ideas: (filter) => unwrap(api.planning.ideas(filter)),
  addIdeas: (site, ideas) => unwrap(api.planning.addIdeas(site, ideas)),
  history: (filter) => unwrap(api.planning.history(filter)),
  gscStatus: (site) => unwrap(api.planning.gscStatus(site)),
  gscMappingPreview: () => unwrap(api.planning.gscMappingPreview()),
  gscMappingConfirm: (mappings) => unwrap(api.planning.gscMappingConfirm(mappings)),
  gscSync: (site) => unwrap(api.planning.gscSync(site)),
  gscSyncAll: () => unwrap(api.planning.gscSyncAll()),
  gscRetryFailed: () => unwrap(api.planning.gscRetryFailed()),
  gscRunStatus: (runRef) => unwrap(api.planning.gscRunStatus(runRef)),
  gscRetry: (site) => unwrap(api.planning.gscRetry(site)),
  gscBlank: (site, reason) => unwrap(api.planning.gscBlank(site, reason)),
  openGscPage: (relPath) => unwrap(api.planning.openGscPage(relPath)),
  createSession: (body) => unwrap(api.planning.createSession(body)),
  approveSession: (ref, reason) => unwrap(api.planning.approveSession(ref, reason)),
  sessionRevise: (body) => unwrap(api.planning.sessionRevise(body)),
  agentManual: () => unwrap(api.planning.agentManual()),
  agentAnalyze: (req) => unwrap(api.planning.agentAnalyze(req)),
  agentPersist: (sessionRef, proposal) => unwrap(api.planning.agentPersist(sessionRef, proposal)),
  agentCancel: () => unwrap(api.planning.agentCancel()),
  agentIdeas: (req) => unwrap(api.planning.agentIdeas(req)),
  createPlan: (body) => unwrap(api.planning.createPlan(body)),
  planCandidates: (planRef, q) => unwrap(api.planning.planCandidates(planRef, q)),
  approveBulk: (planRef, refs, site) => unwrap(api.planning.approveBulk(planRef, refs, site)),
  removeItem: (planRef, itemRef) => unwrap(api.planning.removeItem(planRef, itemRef)),
  saveProposal: (planRef, itemRef, proposal) => unwrap(api.planning.saveProposal(planRef, itemRef, proposal)),
  catalog: (month) => unwrap(api.planning.catalog(month)),
  keywordSearch: (site, q) => unwrap(api.planning.keywordSearch(site, q)),
  articleSearch: (site, q) => unwrap(api.planning.articleSearch(site, q)),
  ideasIntake: (site, keywords) => unwrap(api.planning.ideasIntake(site, keywords)),
  ideasGenerate: (body) => unwrap(api.planning.ideasGenerate(body)),
  linkAttach: (body) => unwrap(api.planning.linkAttach(body)),
  executionPreview: (planRef, month, writerIds) => unwrap(api.planning.executionPreview(planRef, month, writerIds)),
  executionConfirm: (planRef, month, writerIds, hash) => unwrap(api.planning.executionConfirm(planRef, month, writerIds, hash)),
  compare: (left, right) => unwrap(api.planning.compare(left, right)),
  addItems: (planRef, items) => unwrap(api.planning.addItems(planRef, items)),
  approveItem: (planRef, itemRef) => unwrap(api.planning.approveItem(planRef, itemRef)),
  sessionStart: (body) => unwrap(api.planning.sessionStart(body)),
  sessionBoard: (ref) => unwrap(api.planning.sessionBoard(ref)),
  sessionAdvance: (ref) => unwrap(api.planning.sessionAdvance(ref)),
  sessionRetry: (ref) => unwrap(api.planning.sessionRetry(ref)),
  sessionAnalyze: (req) => unwrap(api.planning.sessionAnalyze(req)),
  sessionAdjust: (ref, body) => unwrap(api.planning.sessionAdjust(ref, body)),
  sessionReanalyze: (ref) => unwrap(api.planning.sessionReanalyze(ref)),
  sessionDeploy: (ref, workPlanHash) => unwrap(api.planning.sessionDeploy(ref, workPlanHash)),
  sessionApprovePlan: (ref) => unwrap(api.planning.sessionApprovePlan(ref)),
  sessionWorkPlan: (ref, month) => unwrap(api.planning.sessionWorkPlan(ref, month)),
  sessionWorkPlanDecide: (ref, month, decisions) => unwrap(api.planning.sessionWorkPlanDecide(ref, month, decisions)),
  sessionWorkPlanAssess: (req) => unwrap(api.planning.sessionWorkPlanAssess(req)),
  sessionHandoffPreview: (ref, selection) => unwrap(api.planning.sessionHandoffPreview(ref, selection)),
  sessionHandoff: (ref, selection, hash) => unwrap(api.planning.sessionHandoff(ref, selection, hash)),
  schedule: (month) => unwrap(api.planning.schedule(month)),
  scheduleDeploy: (ref, month) => unwrap(api.planning.scheduleDeploy(ref, month)),
  standaloneDeploy: (planRef) => unwrap(api.planning.standaloneDeploy(planRef)),
  historySessions: () => unwrap(api.planning.historySessions()),
  prepareReadiness: () => unwrap(api.planning.prepareReadiness()),
  sessionExport: (ref) => unwrap(api.planning.sessionExport(ref)),
  plansScoped: (scope, filter) => unwrap(api.planning.plansScoped(scope, filter)),
  sessionShow: (ref) => unwrap(api.planning.sessionShow(ref)),
  planShow: (planRef) => unwrap(api.planning.planShow(planRef)),
  // Content Ideas of a plan (same services for child plans and single plans).
  ideasStart: (req) => unwrap(api.contentPlans.ideasStart(req)),
  ideasStatus: () => unwrap(api.contentPlans.ideasStatus()),
  ideasCancel: (site) => unwrap(api.contentPlans.ideasCancel(site)),
  itemEdit: (planRef, itemRef, fields, site) => unwrap(api.contentPlans.edit(planRef, itemRef, fields, site)),
  itemsExclude: (planRef, refs, excluded, site) => unwrap(api.contentPlans.exclude(planRef, refs, excluded, site)),
  planInfo: (planRef) => unwrap(api.contentPlans.get(planRef)),
  planCancel: (planRef) => unwrap(api.contentPlans.cancel(planRef)),
  planPublish: (planRef, month, writerIds) => unwrap(api.contentPlans.publish(planRef, month, writerIds)),
  planWriters: (month) => unwrap(api.contentPlans.writers(month)),
  linkTargets: (planRef, site, itemRef) => unwrap(api.contentPlans.linkTargets(planRef, site, itemRef)),
  linkNeeds: (site, planRefs) => unwrap(api.contentPlans.linkNeeds(site, planRefs)),
  setLinks: (planRef, site, itemRef, links) => unwrap(api.contentPlans.setLinks(planRef, site, itemRef, links)),
  planQuarantine: (planRef, refs, reason) => unwrap(api.contentPlans.quarantine(planRef, refs, reason)),
  planDefaults: (site) => unwrap(api.contentPlans.defaults(site)),
};

/** Data language of a website, from the connected websites (never from the global selector). */
export const languageOf = (resources) => (siteId) => { const s = (resources || []).find((r) => Number(r.id) === Number(siteId)); return (s && s.primaryLanguage) || 'all'; };

/** Desktop host: transport goes through preload adapter only. */
export function PlanningView({ siteId, resources, provider, providers, setProvider, dataLanguage, onOpenProjects, onGoPrepare }) {
  const transport = planningTransport;
  const language = useMemo(() => languageOf(resources), [resources]);


  return <PlanningApp transport={transport} language={language} siteId={siteId} provider={provider} providers={providers} setProvider={setProvider} dataLanguage={dataLanguage} onOpenProjects={onOpenProjects} onGoPrepare={onGoPrepare} />;
}
