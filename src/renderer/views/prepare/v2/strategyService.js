import { api, unwrap } from '../../../api';
import { selectedRevisionHelpers as files } from '../../industry/branchActions';

/**
 * Every call Chiến lược chủ đề makes to SEO-OPS and to this computer, in one place. The screens get this object and
 * never touch Electron, so the same screens can run on the Web with another object of this shape.
 */
export function createStrategyService(f, onEvent) {
  return {
    status: (siteId) => unwrap(f().status(siteId)),
    strategy: (siteId) => unwrap(f().strategy(siteId)),
    version: (siteId, version) => unwrap(f().strategy(siteId, version)).then((d) => d.version),
    siteContext: (siteId) => unwrap(f().overview(siteId)).then((d) => (d && d.site_context) || null),
    saveDraft: (siteId, body, changeNote) => unwrap(f().strategySave(siteId, { body, changeNote })),
    activate: (siteId, version) => unwrap(f().strategyActivate(siteId, version)),
    closeDraft: (siteId, version) => unwrap(f().strategyCloseDraft(siteId, version)),
    swapCheck: (request) => unwrap(f().strategySwapCheck(request)),
    swap: (request) => unwrap(f().strategySwap(request)),
    topic: (siteId, op, topic) => unwrap(f().direction(siteId, op, topic)),
    ratio: (siteId, value) => unwrap(f().ratio(siteId, value)),
    // The Agent's work. It runs outside the screen and is found again by its task state.
    redraft: (req) => unwrap(f().redraftStrategy(req)),
    proposeForGoal: (req) => unwrap(f().proposeDirections(req)),
    addProposal: (siteId, proposal, meta) => unwrap(f().addDirection(siteId, proposal, meta)),
    task: (siteId, kind) => unwrap(f().taskStatus(siteId, kind)),
    cancelTask: (siteId, kind) => unwrap(f().taskCancel(siteId, kind)),
    onTask: (siteId, kind, fn) => onEvent((ev) => { if (ev.type === 'foundation.task' && ev.kind === kind && ev.siteId === siteId) fn(ev.state); }),
    proposeFirst: (req) => unwrap(f().proposeOrientations(req)),
    recoverFirst: (req) => unwrap(f().recoverOrientations(req)),
    saveFirst: (siteId, draft) => unwrap(f().orientationSave(siteId, draft)),
    approveFirst: (siteId, draft) => unwrap(f().orientationConfirm(siteId, draft)),
    copy: (text) => new Promise((resolve, reject) => { files.copyText(text, resolve, (m) => reject(new Error(m || 'Chưa chép được.'))); }),
    download: (name, value) => files.exportJsonFile(name, value),
  };
}

export const strategyService = createStrategyService(() => api.foundation, (fn) => api.onEvent(fn));
