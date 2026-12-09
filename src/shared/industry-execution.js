'use strict';

/**
 * Shared Industry execution lifecycle — distinguish live work from review/terminal idle.
 * Review waiting on Manager must NOT block the next workflow (e.g. Skill Catalog).
 */

const ACTIVE_PHASES = new Set([
  'preparing',
  'init_preparing',
  'init_seed',
  'init_core',
  'compiling_prompt',
  'connecting_provider',
  'agent_running',
  'generating',
  'running',
  'receiving_output',
  'validating_schema',
  'persisting',
  'saving',
]);

const REVIEW_PHASES = new Set([
  'awaiting_core_review',
  'awaiting_aux_review',
  'aux_partial',
  'catalog_draft_ready',
  'branches_ready',
  'branch_done',
  'branch_skipped',
]);

const TERMINAL_PHASES = new Set([
  'done',
  'error',
  'interrupted',
  'cancelled',
  'parse_error',
]);

function phaseOf(runner) {
  return String((runner && runner.phase) || '');
}

function isActivePhase(phase) {
  return ACTIVE_PHASES.has(String(phase || ''));
}

function isReviewPhase(phase) {
  return REVIEW_PHASES.has(String(phase || ''));
}

function isTerminalPhase(phase) {
  return TERMINAL_PHASES.has(String(phase || ''));
}

/** True only when an Industry pipeline is actually executing (or process flags say so). */
function isExecutionActive(runner, flags = {}) {
  if (flags.live || flags.initBusy || flags.autoGroupBusy) return true;
  if (!runner || typeof runner !== 'object') return false;
  if (runner.live === true) return true;
  if (String(runner.status || '') === 'running' && isActivePhase(runner.phase)) return true;
  if (String(runner.status || '') === 'running' && !isReviewPhase(runner.phase) && !isTerminalPhase(runner.phase)) {
    return isActivePhase(runner.phase) || !runner.phase;
  }
  return false;
}

/** Manager-review / draft-ready idle — OK to start a different workflow. */
function isAwaitingManager(runner) {
  return isReviewPhase(phaseOf(runner)) && !isExecutionActive(runner);
}

function statusForPhase(phase, explicit = null) {
  if (explicit) return String(explicit);
  const p = String(phase || '');
  if (p === 'error' || p === 'parse_error') return 'error';
  if (p === 'cancelled') return 'cancelled';
  if (p === 'interrupted') return 'interrupted';
  if (isReviewPhase(p) || p === 'done') return 'idle';
  if (isActivePhase(p)) return 'running';
  return 'idle';
}

/**
 * Normalize a persisted checkpoint so review/terminal never look "live".
 * Does not delete activity or conversations.
 */
function normalizeCheckpoint(cp, { processLive = false, initBusy = false, autoGroupBusy = false } = {}) {
  const cur = cp && typeof cp === 'object' ? { ...cp } : { status: 'idle', phase: null };
  const active = processLive || initBusy || autoGroupBusy;
  if (active) {
    return { ...cur, live: true, status: cur.status === 'idle' ? 'running' : cur.status };
  }
  if (isReviewPhase(cur.phase) || isTerminalPhase(cur.phase) || cur.status === 'idle') {
    return {
      ...cur,
      live: false,
      status: isTerminalPhase(cur.phase) && cur.phase !== 'done'
        ? statusForPhase(cur.phase)
        : (cur.status === 'running' ? 'idle' : (cur.status || 'idle')),
      // Preserve startedAt for post-run elapsed review; do not wipe on menu remount.
      startedAt: cur.startedAt || null,
      endedAt: cur.endedAt || (isReviewPhase(cur.phase) || isTerminalPhase(cur.phase)
        ? (cur.updatedAt || cur.endedAt || null)
        : null),
    };
  }
  if (cur.status === 'running' && !active) {
    return {
      ...cur,
      status: 'interrupted',
      phase: 'interrupted',
      live: false,
      message: cur.message || 'Task bị gián đoạn (app/menu). Có thể Resume/Retry — không tự Generate lại.',
      startedAt: cur.startedAt || null,
      endedAt: cur.endedAt || cur.updatedAt || new Date().toISOString(),
    };
  }
  return { ...cur, live: false };
}

/** After 4 branches are active, review/terminal catalog failure → branches_ready (still idle). */
function reconcileWithWorkspace(cp, workspace) {
  const cur = normalizeCheckpoint(cp);
  if (!workspace || !workspace.branches) return cur;
  const fourOk = ['core', 'discovery', 'breakout', 'match']
    .every((t) => !!(workspace.branches[t] && workspace.branches[t].active_id));
  if (!fourOk) return cur;
  const catalogFail = cur.pendingPersistType === 'skill_catalog'
    || cur.kind === 'industry.skill_catalog.semantic'
    || cur.kind === 'industry.recover';
  const reviewOrCatalogIdle = cur.phase === 'awaiting_aux_review'
    || cur.phase === 'aux_partial'
    || cur.phase === 'awaiting_core_review'
    || ((cur.phase === 'parse_error' || cur.phase === 'error' || cur.phase === 'interrupted') && catalogFail);
  if (reviewOrCatalogIdle) {
    return {
      ...cur,
      phase: 'branches_ready',
      status: 'idle',
      live: false,
      startedAt: null,
      endedAt: cur.endedAt || cur.updatedAt || new Date().toISOString(),
      message: catalogFail && cur.pendingPersist
        ? (cur.parseError || 'Skill Map chưa persist — có thể Recover hoặc Generate lại.')
        : 'Đủ 4 nhánh Active — có thể Generate Skill Map ngành.',
      kind: cur.kind || 'industry.generate_aux',
    };
  }
  return cur;
}

/**
 * Anchor for elapsed display.
 * Live: tick from startedAt → now.
 * Review/terminal: keep startedAt so UI can show final duration with endedAt.
 */
function elapsedStartedAt(runner) {
  if (!runner || !runner.startedAt) return null;
  if (isExecutionActive(runner)) return runner.startedAt;
  if (isReviewPhase(runner.phase) || isTerminalPhase(runner.phase) || runner.endedAt) {
    return runner.startedAt;
  }
  return null;
}

/** End timestamp for completed runs; null while live (UI uses Date.now()). */
function elapsedEndedAt(runner) {
  if (!runner || isExecutionActive(runner)) return null;
  return runner.endedAt || null;
}

/** Opportunistic Gen-Core recover is unsafe during review of a finished aux pipeline. */
function shouldOpportunisticCoreRecover(cp) {
  if (!cp || typeof cp !== 'object') return false;
  if (cp.pendingPersist && (cp.pendingPersistType === 'core' || !cp.pendingPersistType)) {
    return !isReviewPhase(cp.phase) || cp.phase === 'awaiting_core_review';
  }
  if (cp.phase === 'error' && (cp.lastConversationId || cp.conversationId) && !cp.revisionId) {
    return true;
  }
  // Never hunt Gen-core conversations while waiting on aux review / catalog / branches ready.
  if (isReviewPhase(cp.phase) || cp.phase === 'branches_ready' || cp.kind === 'industry.generate_aux') {
    return false;
  }
  if (cp.kind === 'industry.skill_catalog.semantic' || cp.pendingPersistType === 'skill_catalog') {
    return false;
  }
  return !cp.revisionId;
}

module.exports = {
  ACTIVE_PHASES,
  REVIEW_PHASES,
  TERMINAL_PHASES,
  isActivePhase,
  isReviewPhase,
  isTerminalPhase,
  isExecutionActive,
  isAwaitingManager,
  statusForPhase,
  normalizeCheckpoint,
  reconcileWithWorkspace,
  elapsedStartedAt,
  elapsedEndedAt,
  shouldOpportunisticCoreRecover,
};
