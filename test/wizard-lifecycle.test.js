'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  beginAction,
  nextRefreshGeneration,
  isStaleGeneration,
  keepWorkspace,
  resolveStepAfterAction,
  showStepSkeleton,
} = require('../src/shared/wizard-lifecycle');
const { copyTextViaAgent } = require('../src/shared/clipboard-write');

test('wizard lifecycle: duplicate action blocked; step advances only on success', () => {
  assert.equal(beginAction(null, 'activate-core').ok, true);
  assert.equal(beginAction('activate-core', 'activate-discovery').ok, false);

  const ok = resolveStepAfterAction({ ok: true, currentStep: 'core', nextStep: 'discovery' });
  assert.equal(ok.stepId, 'discovery');
  assert.equal(ok.advanced, true);

  const fail = resolveStepAfterAction({ ok: false, currentStep: 'core', nextStep: 'discovery', errorMessage: 'boom' });
  assert.equal(fail.stepId, 'core');
  assert.equal(fail.advanced, false);
  assert.match(fail.error, /boom/);
});

test('wizard lifecycle: soft keepWorkspace and stale generation', () => {
  const prev = { key: 'bags', branches: { core: { active_id: 1 } } };
  assert.equal(keepWorkspace(prev, null), prev);
  assert.equal(keepWorkspace(prev, { key: 'bags', branches: {} }).key, 'bags');

  const g1 = nextRefreshGeneration(0);
  const g2 = nextRefreshGeneration(g1);
  assert.equal(isStaleGeneration(g1, g2), true);
  assert.equal(isStaleGeneration(g2, g2), false);
});

test('wizard lifecycle: skeleton instead of fake empty while hydrating', () => {
  assert.equal(showStepSkeleton({ mode: 'missing', hydrating: true, pendingAction: null, runnerLive: false, hasWorkspace: true }), true);
  assert.equal(showStepSkeleton({ mode: 'missing', hydrating: false, pendingAction: null, runnerLive: false, hasWorkspace: true }), false);
  assert.equal(showStepSkeleton({ mode: 'running', hydrating: false, pendingAction: null, runnerLive: true, hasWorkspace: true }), true);
});

test('clipboard copyTextViaAgent keeps large JSON intact and uses provided write fn', async () => {
  const calls = [];
  const large = JSON.stringify({ items: Array.from({ length: 5000 }, (_, i) => ({ id: i, text: `topic-${i}-${'x'.repeat(40)}` })) }, null, 2);
  assert.ok(large.length > 100_000);

  let ok = false;
  let err = null;
  const result = await copyTextViaAgent(async (text) => {
    calls.push(text);
    return { ok: true, data: { length: text.length } };
  }, large, () => { ok = true; }, (m) => { err = m; });

  assert.equal(err, null);
  assert.equal(ok, true);
  assert.equal(result.ok, true);
  assert.equal(result.length, large.length);
  assert.equal(calls.length, 1);
  assert.equal(calls[0], large);
});
