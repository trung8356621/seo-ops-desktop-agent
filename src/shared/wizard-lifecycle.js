'use strict';

/**
 * Shared Setup Wizard action lifecycle helpers.
 * Keep layout mounted; gate step advance on backend success; ignore stale refresh results.
 */

function beginAction(pendingAction, key) {
  if (pendingAction) return { ok: false, reason: 'busy' };
  return { ok: true, key: String(key || 'action') };
}

function nextRefreshGeneration(current) {
  const n = Number(current) || 0;
  return n + 1;
}

function isStaleGeneration(expected, current) {
  return Number(expected) !== Number(current);
}

/** Soft-merge: never drop previous workspace while a refresh is in flight or fails. */
function keepWorkspace(previous, next) {
  if (next == null) return previous || null;
  return next;
}

/**
 * Advance only after activate/confirm succeeded.
 * On failure keep currentStep and surface error at the action site.
 */
function resolveStepAfterAction({ ok, currentStep, nextStep, errorMessage }) {
  if (!ok) {
    return {
      stepId: currentStep,
      error: errorMessage || 'Thao tác thất bại.',
      advanced: false,
    };
  }
  return {
    stepId: nextStep || currentStep,
    error: null,
    advanced: nextStep != null && nextStep !== currentStep,
  };
}

function buttonBusyLabel(pendingAction, matchKey, idleLabel, busyLabel) {
  if (pendingAction && pendingAction === matchKey) return busyLabel || 'Đang xử lý…';
  return idleLabel;
}

/** Prefer skeleton over fake empty while hydrating or waiting on an in-flight action/runner. */
function showStepSkeleton({ mode, hydrating, pendingAction, runnerLive, hasWorkspace }) {
  if (mode === 'running') return true;
  if (mode === 'missing' && (hydrating || pendingAction || runnerLive)) return true;
  if (!hasWorkspace && hydrating) return true;
  return false;
}

module.exports = {
  beginAction,
  nextRefreshGeneration,
  isStaleGeneration,
  keepWorkspace,
  resolveStepAfterAction,
  buttonBusyLabel,
  showStepSkeleton,
};
