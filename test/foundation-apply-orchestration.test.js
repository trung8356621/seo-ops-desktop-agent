const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

async function subject() {
  return import(pathToFileURL(path.join(__dirname, '../src/renderer/foundation-apply.js')).href);
}

const status = (approved, applied = 0) => ({ coverage: { by_state: { approved, applied } } });

test('one Apply action completes 232 records through sequential requests', async () => {
  const { applyFoundationUntilDone } = await subject();
  const responses = [
    { remaining: 132, counts: { applied: 100, stale: 0, failed: 0 } },
    { remaining: 32, counts: { applied: 100, stale: 0, failed: 0 } },
    { remaining: 0, counts: { applied: 32, stale: 0, failed: 0 } },
  ];
  let active = 0; let maxActive = 0; let calls = 0;
  const result = await applyFoundationUntilDone({
    initialStatus: status(232),
    apply: async () => { active++; maxActive = Math.max(maxActive, active); const response = responses[calls++]; await Promise.resolve(); active--; return response; },
    refresh: async () => status(0, 232),
  });
  assert.equal(calls, 3);
  assert.equal(maxActive, 1);
  assert.deepEqual({ applied: result.applied, total: result.total, remaining: result.remaining }, { applied: 232, total: 232, remaining: 0 });
});

test('real error stops after completed work and reports progress', async () => {
  const { applyFoundationUntilDone } = await subject();
  let calls = 0;
  await assert.rejects(applyFoundationUntilDone({
    initialStatus: status(232),
    apply: async () => { calls++; if (calls === 1) return { remaining: 132, counts: { applied: 100 } }; throw new Error('server failed'); },
    refresh: async () => status(132, 100),
  }), (error) => error.message === 'server failed' && error.applyProgress.applied === 100 && error.applyProgress.remaining === 132);
  assert.equal(calls, 2);
});

test('timeout refreshes state and continues only when server progress is confirmed', async () => {
  const { applyFoundationUntilDone } = await subject();
  let calls = 0; let refreshes = 0;
  const result = await applyFoundationUntilDone({
    initialStatus: status(232),
    apply: async () => { calls++; if (calls === 1) throw Object.assign(new Error('request timed out'), { code: 'ETIMEDOUT' }); return calls === 2 ? { remaining: 32, counts: { applied: 100 } } : { remaining: 0, counts: { applied: 32 } }; },
    refresh: async () => { refreshes++; return refreshes === 1 ? status(132, 100) : status(0, 232); },
  });
  assert.equal(calls, 3);
  assert.equal(refreshes, 2);
  assert.equal(result.applied, 232);
});

test('timeout without confirmed progress stops instead of retrying', async () => {
  const { applyFoundationUntilDone } = await subject();
  let calls = 0;
  await assert.rejects(applyFoundationUntilDone({
    initialStatus: status(232),
    apply: async () => { calls++; throw new Error('timeout'); },
    refresh: async () => status(232),
  }), /timeout/);
  assert.equal(calls, 1);
});

test('double-click runs only one Apply operation', async () => {
  const { withApplyLock } = await subject();
  const lock = { current: false };
  let calls = 0; let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const task = async () => { calls++; await pending; return 'done'; };
  const first = withApplyLock(lock, task);
  const second = withApplyLock(lock, task);
  assert.equal(await second, null);
  assert.equal(calls, 1);
  release();
  assert.equal(await first, 'done');
  assert.equal(lock.current, false);
});

test('Foundation Apply UI uses the immediate re-entrancy lock', () => {
  const fs = require('node:fs');
  const view = fs.readFileSync(path.join(__dirname, '../src/renderer/views/FoundationView.jsx'), 'utf8');
  assert.match(view, /if \(applyLock\.current \|\| busy\) return;/);
  assert.match(view, /withApplyLock\(applyLock/);
});
