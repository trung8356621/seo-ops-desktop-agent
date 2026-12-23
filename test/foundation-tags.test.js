'use strict';
// B1/B2 (V5.1 production wiring): Generate Tags workflow in Main, K18 retry without a second Provider call, Main task
// lifecycle across menu changes, and the v5.1 survey guard. Backend + Provider are fakes; no real storage.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');
const mapping = require('../src/main/adapters/seo-ops/foundation-mapping-context');

function memStore() {
  const m = new Map();
  return {
    load: (k) => (m.has(k) ? structuredClone(m.get(k)) : null),
    save: (k, v) => { m.set(k, structuredClone(v)); },
  };
}
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

const PLAN = {
  site_id: 2, mode: 'full', catalog_revision: 3,
  catalog_topics: [{ id: 't_mat', name: 'Chất liệu', description: 'Vải' }, { id: 't_use', name: 'Công dụng', description: '' }],
  website_topics: [{ id: 'topic:7', name: 'Balo laptop' }],
  status: { ready: false, next_step: 'generate_tags' },
};
const ANSWER = [
  '```manager-task',
  '{"label":"Vải chống nước","topics":["t_mat","topic:7"],"merged":["vải kháng nước"]}',
  '{"label":"Ngăn laptop","topics":["t_use"]}',
  'not json',
  '{"label":"","topics":["t_use"]}',
  '```',
].join('\n');

function fixture({ save = null, plan = PLAN, answer = ANSWER, runTask = null } = {}) {
  const store = memStore();
  const calls = [];
  const tasks = [];
  const events = [];
  const f = new Foundation({
    call: async (_wf, action, method, data) => {
      calls.push([action, method, data]);
      if (action === 'tags-plan') return plan;
      if (action === 'tags-save') return save ? save(data) : { created: 2, reused_exact: 0, reused: 0, review: 0, relations: 3, rejected: [], semantic_scan: [], status: { ready: true } };
      if (action === 'tags-status') return { ready: true };
      return {};
    },
    store: () => store,
    workspaceDir: () => tmp('kf-tags-'),
    providerPrefs: (id) => (id === 'opencode' ? { model: 'opencode/deepseek', thoughtLevel: 'low' } : null),
    runTask: runTask || (async (r) => { tasks.push(r); return { conversationId: 'c1', text: answer, model: { model: 'opencode/deepseek', thoughtLevel: 'low' } }; }),
  });
  f.setEmitter((ev) => events.push(ev));
  return { f, store, calls, tasks, events };
}

test('B1 Generate Tags: plan → Provider (prompt V3 in code, Topic files only, isolated) → save parsed lines → result', async () => {
  const { f, store, calls, tasks } = fixture();
  const r = await f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'opencode' });
  assert.equal(tasks.length, 1);
  const t = tasks[0];
  assert.equal(t.prompt, mapping.GENERATE_TAGS_PROMPT_V3, 'accepted Kit prompt, from code (no Kit file read)');
  assert.equal(t.workspaceScope, 'kf-tags', 'isolated workspace (no AGENTS.md / skills)');
  assert.equal(t.kind, 'foundation.tags.generate');
  assert.deepEqual(t.sessionConfig, { model: 'opencode/deepseek', thoughtLevel: 'low' }, 'Owner Model/Effort of the Provider');
  assert.deepEqual(t.workspaceFiles.map((x) => x.path), ['catalog-topics.json', 'website-topics.json', 'existing-tag-candidates.json'],
    'every file the prompt names is sent, so the agent never asks to read a missing one');
  for (const [name] of t.prompt.matchAll(/[a-z-]+\.json/g)) assert.ok(t.workspaceFiles.some((x) => x.path === name), name);
  const catalog = JSON.parse(t.workspaceFiles[0].content);
  assert.deepEqual(catalog.topics.map((x) => x.id), ['t_mat', 't_use']);
  assert.ok(!t.workspaceFiles.some((x) => /ideas|strategy|keyword/i.test(x.content)), 'Topic data only: no Ideas, Strategy or Keywords');
  const save = calls.find((c) => c[0] === 'tags-save');
  assert.equal(save[1], 'POST');
  assert.deepEqual(save[2].lines, [
    { label: 'Vải chống nước', topics: ['catalog:t_mat', 'site:2:topic:7'], merged: ['vải kháng nước'] },
    { label: 'Ngăn laptop', topics: ['catalog:t_use'], merged: [] },
  ]);
  assert.match(save[2].request_ref, /^tags_/);
  assert.deepEqual([r.mode, r.generated.lines, r.generated.skipped_lines, r.generated.uncovered_topics, r.saved.created, r.status.ready], ['full', 2, 1, [], 2, true]); // prose lines are ignored; an empty label is counted as skipped
  assert.equal(store.load(f.tagsPendingKey(2)), null, 'nothing pending after a successful save');
});

test('B1 retry: a failed save keeps the parsed answer locally (K18); the retry saves it again without a second Provider call', async () => {
  let fail = true;
  const sent = [];
  const { f, store, tasks } = fixture({ save: (data) => { sent.push(data); if (fail) { fail = false; throw new Error('HTTP 503'); } return { created: 0, reused_exact: 2, relations: 0, rejected: [], semantic_scan: [], status: { ready: true } }; } });
  await assert.rejects(f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'opencode' }), /503/);
  assert.ok(store.load(f.tagsPendingKey(2)), 'parsed answer kept');
  assert.equal(f.taskStatus({ siteId: 2, kind: 'tags' }).status, 'failed');
  const r = await f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'opencode' });
  assert.equal(tasks.length, 1, 'Provider asked once');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], sent[0], 'same lines + same request_ref (backend dedups exactly)');
  assert.equal(r.resumed_save, true);
  assert.equal(store.load(f.tagsPendingKey(2)), null);
});

test('B1: invalid answer saves nothing; no Topic to tag skips the Provider', async () => {
  const bad = fixture({ answer: 'Sorry, here are some ideas.' });
  await assert.rejects(bad.f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'opencode' }), (e) => e.kind === 'rejected');
  assert.ok(!bad.calls.some((c) => c[0] === 'tags-save'));
  assert.equal(bad.store.load(bad.f.tagsPendingKey(2)), null);

  const none = fixture({ plan: { ...PLAN, mode: 'incremental', catalog_topics: [], website_topics: [], status: { ready: true } } });
  const r = await none.f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'opencode' });
  assert.deepEqual([r.skipped, none.tasks.length], ['nothing_to_generate', 0]);

  const partial = fixture({ plan: { ...PLAN, website_topics: [...PLAN.website_topics, { id: 'topic:9', name: 'Mới' }] } });
  const p = await partial.f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'opencode' });
  assert.deepEqual(p.generated.uncovered_topics, ['site:2:topic:9'], 'uncovered Topic reported; it stays untagged for the next (incremental) run');
});

test('B1 visibility: the Topics still without a Tag are read by name from the plan (read-only, no Provider)', async () => {
  const { f, calls, tasks } = fixture();
  const p = await f.tagsPlan({ siteId: 2 });
  assert.deepEqual(calls, [['tags-plan', 'GET', { site_id: 2 }]]);
  assert.deepEqual([...p.catalog_topics, ...p.website_topics].map((t) => t.name), ['Chất liệu', 'Công dụng', 'Balo laptop']);
  assert.equal(tasks.length, 0);
});

test('Generate lại requests the full review plan and saves proposals in review mode without replacing current mappings', async () => {
  const plan = { ...PLAN, mode: 'regenerate_review', status: { ready: true } };
  const { f, calls, tasks } = fixture({ plan });
  const r = await f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'opencode', mode: 'regenerate_review' });
  assert.equal(tasks.length, 1);
  assert.deepEqual(calls.find((c) => c[0] === 'tags-plan')[2], { site_id: 2, mode: 'regenerate_review' });
  assert.equal(calls.find((c) => c[0] === 'tags-save')[2].mode, 'regenerate_review');
  assert.equal(r.mode, 'regenerate_review');
  assert.equal(f.store().load(f.tagsPendingKey(2, 'regenerate_review')), null);
});

test('B1 lifecycle: Generate Tags state lives in Main — menu change restores it, a second start is refused, the result survives', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { f, events } = fixture({ runTask: async () => { await gate; return { conversationId: 'c', text: ANSWER }; } });
  const first = f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'opencode' });
  await new Promise((r) => setImmediate(r));
  // The view was unmounted and mounted again: it reads the state from Main.
  const restored = f.taskStatus({ siteId: 2, kind: 'tags' });
  assert.deepEqual([restored.status, restored.provider], ['running', 'opencode']);
  await assert.rejects(f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'opencode' }), (e) => e.kind === 'busy');
  assert.equal(f.taskStatus({ siteId: 2, kind: 'tags' }).status, 'running', 'refused duplicate does not overwrite the running state');
  release();
  await first;
  const done = f.taskStatus({ siteId: 2, kind: 'tags' });
  assert.equal(done.status, 'done');
  assert.equal(done.result.saved.created, 2, 'result available to a view mounted after completion');
  const taskEvents = events.filter((e) => e.type === 'foundation.task').map((e) => `${e.kind}:${e.state.status}`);
  assert.equal(taskEvents[0], 'tags:running');
  assert.equal(taskEvents.at(-1), 'tags:done');
  assert.ok(taskEvents.slice(1, -1).every((e) => e === 'tags:running'), 'step progress preserves the running task');
});

test('B2 guard: a new Canonical Tag run needs ready Tags (checked before start); resume of an existing run is never gated', async () => {
  const startRun = async ({ tags, gateRun = null, startRunRef = 'fnd_new', restart = false, prev = null }) => {
    const store = memStore();
    if (prev) store.save('site-2', prev);
    const calls = [];
    const f = new Foundation({
      call: async (_wf, ep, method, data) => {
        calls.push([ep, data]);
        if (ep === 'status') return { run_ref: gateRun, strategy_init: { can_start_keyword_audit: true } };
        if (ep === 'tags-status') return tags;
        return { run_ref: startRunRef, coverage: null };
      },
      store: () => store, workspaceDir: () => tmp('kf-b2-'),
    });
    f.loop = async () => {};
    const out = await f.run({ siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', restart }).then(() => null, (e) => e);
    return { err: out, calls, store };
  };
  const notReady = await startRun({ tags: { ready: false, next_step: 'review_tags', review_required: 2 } });
  assert.equal(notReady.err && notReady.err.kind, 'rejected');
  assert.match(notReady.err.message, /kf-survey\.v6.*2 Tag cần xử lý trong Tag Review/);
  assert.ok(!notReady.calls.some((c) => c[0] === 'start'), 'refused before the backend could replace the run');
  const untagged = await startRun({ tags: { ready: false, next_step: 'generate_tags', untagged_catalog_topics: 1, untagged_website_topics: 2 } });
  assert.match(untagged.err.message, /Generate Tags trước: 3 Topic/);

  const ok = await startRun({ tags: { ready: true } });
  assert.equal(ok.err, null);
  assert.equal(ok.calls.find((c) => c[0] === 'start')[1].survey_prompt, 'kf-survey.v6', 'backend re-checks with the prompt of the new run');
  assert.equal(ok.store.load('site-2').promptPin, 'kf-survey.v6');

  const frozen = { runRef: 'fnd_old', contextPackRunRef: 'fnd_old', surveyPromptVersion: 'kf-survey.v4.1' };
  const resume = await startRun({ tags: { ready: false, next_step: 'migrate' }, gateRun: 'fnd_old', startRunRef: 'fnd_old', prev: frozen });
  assert.equal(resume.err, null, 'historical V4.1 run is not gated');
  assert.ok(!resume.calls.some((c) => c[0] === 'tags-status'));
  assert.equal(resume.store.load('site-2').promptPin, 'kf-survey.v4.1', 'no fallback, no switch: it keeps v4.1');
});

test('B2: the v5.1 context pack never runs without its Tag index (no silent "no tag_ids" mode)', async () => {
  for (const call of [async () => ({ tags: [] }), async () => { throw new Error('HTTP 404'); }]) {
    const f = new Foundation({ call, store: () => memStore(), workspaceDir: () => tmp('kf-b2p-') });
    await assert.rejects(
      f.ensureContextPack({ siteId: 2, dataLanguage: 'vi', provider: 'opencode', runRef: 'r', ctx: {}, snapDir: tmp('kf-b2s-'), inventoryPath: null, promptVersion: 'kf-survey.v5.1' }),
      (e) => e.kind === 'rejected' && /Tag/.test(e.message),
    );
  }
});

test('One Generate Tags implementation: prompt constant = accepted Kit text; Kit index uses the shared parser unchanged', () => {
  assert.equal(crypto.createHash('sha256').update(mapping.GENERATE_TAGS_PROMPT_V3, 'utf8').digest('hex'), mapping.GENERATE_TAGS_PROMPT_V3_SHA256);
  assert.match(mapping.GENERATE_TAGS_PROMPT_V3, /Do NOT generate ideas/);
  const kit = mapping.tagIndexFromGenerateOutput(['```manager-task', '{"label":"Vải dù","topics":["t_mat"]}', '{"label":"vải DÙ","topics":["topic:4"]}', '{"reuse":"12","topics":["t_use"]}', '```'].join('\n'), 2);
  assert.deepEqual(kit, { lines: 3, tags: [
    { id: 1, label: 'Vải dù', topics: ['catalog:t_mat', 'site:2:topic:4'], merged: [] },
    { id: 2, label: '12', topics: ['catalog:t_use'], merged: [] },
  ] });
});
