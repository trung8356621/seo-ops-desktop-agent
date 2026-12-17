import React, { useMemo } from 'react';
import { api, unwrap } from '../api';
import { PlanningApp } from '../planning/PlanningApp';

/** Desktop host: transport goes through preload adapter only. */
export function PlanningView({ siteId, provider, providers, dataLanguage, onOpenProjects }) {
  const transport = useMemo(() => ({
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
    approveBulk: (planRef, refs) => unwrap(api.planning.approveBulk(planRef, refs)),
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
  }), []);

  return <PlanningApp transport={transport} siteId={siteId} provider={provider} providers={providers} dataLanguage={dataLanguage} onOpenProjects={onOpenProjects} />;
}
