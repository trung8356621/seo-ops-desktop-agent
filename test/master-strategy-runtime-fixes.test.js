'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Foundation } = require('../src/main/adapters/seo-ops/foundation');

function memStore() {
  const m = new Map();
  return { load: (k) => m.get(k) || null, save: (k, v) => m.set(k, v) };
}

describe('Master Strategy & Foundation Runtime Fixes (MS-01..07, KF-01)', () => {
  it('MS-01: changing Provider in MasterStrategyView and IndustryView does not trigger reload/hydrate; hydrateOrientations never calls Provider', async () => {
    const msView = fs.readFileSync(path.join(__dirname, '../src/renderer/views/MasterStrategyView.jsx'), 'utf8');
    const indView = fs.readFileSync(path.join(__dirname, '../src/renderer/views/IndustryView.jsx'), 'utf8');
    assert.match(msView, /\}, \[siteId, load, dataLanguage\]\);/);
    assert.match(indView, /\}, \[siteId, dataLanguage, applyRunner, refreshWorkspace, refreshSkillCatalog\]\);/);

    let providerCalls = 0;
    const store = memStore();
    const f = new Foundation({
      store: () => store,
      call: async (_wf, action) => (action === 'status' ? { strategy_init: { draft: { directions: [] } } } : {}),
      runTask: async () => { providerCalls += 1; return { text: '', conversationId: 'x' }; },
      getConversation: () => null,
      listConversations: () => [],
    });
    await f.hydrateOrientations({ siteId: 2, dataLanguage: 'vi', provider: 'google-antigravity' });
    assert.equal(providerCalls, 0);
  });

  it('MS-02: cancelOrientations cancels active runTask via Runtime cancel() without saving draft or corrupting checkpoint', async () => {
    const store = memStore();
    let runtimeCancelled = false;
    let savedDraft = false;
    let rejectTurn;
    const siteContext = {
      website_type: 'production',
      website_type_label: 'Manufacturer',
      company: 'Hợp Phát',
      industry_context: {
        available: true,
        confirmed_group_direction: 'Hợp Phát sản xuất balo OEM.',
        confirmed_website_strategy: { direction: 'Hợp Phát sản xuất balo OEM.', criteria: [] },
        skill_catalog: { active: { catalog_revision: 1, synthesis_mode: 'semantic', nodes: [{ id: 'n1', name: 'N1', topics: [] }] } },
      },
    };
    const f = new Foundation({
      store: () => store,
      call: async (wf, action) => {
        if (wf === 'market-research') throw Object.assign(new Error('none approved'), { code: 'market_research_snapshot_not_found', status: 404 });
        if (action === 'status') return { state: 'industry_confirmed', industry_init: { step0_ready: true, skill_catalog: siteContext.industry_context.skill_catalog }, strategy_init: { can_start_orientations: true } };
        if (action === 'overview') return { inventory_total: 10, topics_total: 0, topics: [], site_context: siteContext };
        if (action === 'orientation-save') { savedDraft = true; return { ok: true }; }
        return {};
      },
      runTask: ({ onStart }) => new Promise((_resolve, reject) => {
        rejectTurn = reject;
        onStart({
          conversationId: 'conv-cancel-1',
          cancel: () => {
            runtimeCancelled = true;
            const e = new Error('cancelled');
            e.kind = 'cancelled';
            reject(e);
            return true;
          },
        });
      }),
    });

    const p = f.proposeOrientations({ siteId: 2, dataLanguage: 'vi', provider: 'mock-acp' });
    // Wait a tick for runTask onStart to register
    await new Promise((r) => setTimeout(r, 20));
    const res = f.cancelOrientations({ siteId: 2 });
    assert.equal(res.cancelled, true);
    assert.equal(res.tasks, 1);
    assert.equal(runtimeCancelled, true);
    await assert.rejects(() => p, /Đã dừng/);
    assert.equal(savedDraft, false);
    const cp = f.orientationCheckpoint(2);
    assert.equal(cp.status, 'cancelled');
    assert.equal(cp.parseError, null);
    assert.equal(cp.error, null);
    assert.equal(typeof rejectTurn, 'function');
  });

  it('MS-02: cancelTrackedTask cancels in-flight proposeDirections (directions)', async () => {
    const store = memStore();
    let runtimeCancelled = false;
    const f = new Foundation({
      store: () => store,
      call: async (_wf, action) => {
        if (action === 'strategy') return { active: { version: 1, body: { business_profile: 'HP', goals: 'G', audiences: 'A', restrictions: '', core_topics: [], directions: [] } } };
        if (action === 'overview') return { topics: [], site_context: { website_type: 'production', industry_context: {} } };
        if (action === 'scope') return { total: 1 };
        return {};
      },
      runTask: ({ onStart }) => new Promise((_resolve, reject) => {
        onStart({
          conversationId: 'conv-dir-1',
          cancel: () => {
            runtimeCancelled = true;
            const e = new Error('cancelled');
            e.kind = 'cancelled';
            reject(e);
            return true;
          },
        });
      }),
    });

    f.assertExpansionAllowed = async () => null; // prompt test; the expansion gate has its own tests (prepare-v2-model)
    const p = f.runTracked('directions', 2, { provider: 'mock-acp', goal: 'test' }, () => f.proposeDirections({ siteId: 2, dataLanguage: 'vi', provider: 'mock-acp', goal: 'test' }));
    await new Promise((r) => setTimeout(r, 20));
    const res = f.cancelTrackedTask({ siteId: 2, kind: 'directions' });
    assert.equal(res.cancelled, true);
    assert.equal(runtimeCancelled, true);
    await assert.rejects(() => p, /Đã dừng/);
    assert.equal(f.taskStatus({ siteId: 2, kind: 'directions' }).status, 'cancelled');
  });

  it('MS-03: hydrateOrientations does not re-parse old non-pending/cancelled conversations on remount', async () => {
    const store = memStore();
    let getConvCalls = 0;
    const f = new Foundation({
      store: () => store,
      call: async (_wf, action) => (action === 'status' ? { strategy_init: { draft: { directions: [] } } } : {}),
      runTask: async () => ({ text: '', conversationId: 'x' }),
      getConversation: () => { getConvCalls += 1; return { id: 'old-conv', messages: [{ role: 'assistant', text: 'bad json' }] }; },
    });

    // Old error/idle checkpoint with lastConversationId but pendingPersist: false
    f.saveOrientationCheckpoint(2, {
      status: 'interrupted',
      phase: 'error',
      pendingPersist: false,
      lastConversationId: 'old-conv',
      error: 'Old timeout',
    });
    const r1 = await f.hydrateOrientations({ siteId: 2, dataLanguage: 'vi', provider: 'mock-acp' });
    assert.equal(getConvCalls, 0);
    assert.equal(r1.recoverError, undefined);

    // Cancelled checkpoint also never auto-recovers
    f.saveOrientationCheckpoint(2, {
      status: 'cancelled',
      phase: 'cancelled',
      pendingPersist: true,
      lastConversationId: 'old-conv',
    });
    const r2 = await f.hydrateOrientations({ siteId: 2, dataLanguage: 'vi', provider: 'mock-acp' });
    assert.equal(getConvCalls, 0);
    assert.equal(r2.recoverSkipped, true);
  });

  it('MS-04 & MS-07: proposeDirections compiled prompt includes website_type, confirmed Website Strategy, and supports_product', async () => {
    const captured = [];
    const store = memStore();
    const confirmedStrategy = {
      direction: 'Định hướng tổng thể cho website.',
      criteria: [
        { id: 'core', direction: 'C1', weight: 30 },
        { id: 'geo', direction: 'C2', weight: 25 },
        { id: 'traffic', direction: 'C3', weight: 20 },
        { id: 'engagement', direction: 'C4', weight: 15 },
        { id: 'expansion', direction: 'C5', weight: 10 },
      ],
      confirmed_at: '2026-12-14T04:00:00Z',
    };
    const siteContext = {
      website_type: 'production',
      website_type_label: 'Manufacturer',
      industry_context: {
        confirmed_group_direction: confirmedStrategy.direction,
        confirmed_website_strategy: confirmedStrategy,
      },
    };
    const f = new Foundation({
      store: () => store,
      call: async (_wf, action) => {
        if (action === 'strategy') return { active: { version: 1, body: { business_profile: 'HP', goals: 'G', audiences: 'A', restrictions: '', core_topics: [], directions: [] } } };
        if (action === 'overview') return { topics: [], site_context: siteContext };
        if (action === 'scope') return { total: 1 };
        return {};
      },
      runTask: async (req) => {
        captured.push(req);
        return {
          conversationId: 'conv-dir-2',
          text: '```manager-task\n' + JSON.stringify({
            proposals: [
              { name: 'Chủ đề sản phẩm', goal: 'G', supports_product: true },
              { name: 'Chủ đề gia công', goal: 'G', supports_product: false },
              { name: 'Chủ đề cũ', goal: 'G' },
            ],
          }) + '\n```',
        };
      },
    });

    f.assertExpansionAllowed = async () => null; // prompt test; the expansion gate has its own tests (prepare-v2-model)
    const out = await f.proposeDirections({ siteId: 2, dataLanguage: 'vi', provider: 'mock-acp' });
    assert.equal(captured.length, 1);
    assert.match(captured[0].prompt, /"website_type":"production"/);
    assert.match(captured[0].prompt, /"website_type_label":"Manufacturer"/);
    assert.match(captured[0].prompt, /Định hướng tổng thể cho website\./);
    assert.equal(out.proposals[0].supports_product, true);
    assert.equal(out.proposals[1].supports_product, false);
    assert.equal(out.proposals[2].supports_product, null);
  });

  it('MS-05: OrientationStep hides Strategic Skill Map when no directions exist and StrategyScopeRadar hides empty radar', () => {
    const orientStep = fs.readFileSync(path.join(__dirname, '../src/renderer/views/OrientationStep.jsx'), 'utf8');
    const msView = fs.readFileSync(path.join(__dirname, '../src/renderer/views/MasterStrategyView.jsx'), 'utf8');
    assert.match(orientStep, /dirs\.length > 0 && strategicIds\.length > 0 && catalogNodes\.length >= 3/);
    assert.match(msView, /if \(strategicIds\.length === 0 \|\| axes\.length < 3\) return buckets;/);
  });

  it('MS-06: site switch A -> B -> A isolates orientation checkpoints and task states per siteId', () => {
    const store = memStore();
    const f = new Foundation({ store: () => store, call: async () => ({}), runTask: async () => ({}) });
    f.saveOrientationCheckpoint(2, { status: 'interrupted', phase: 'parse_error', parseError: 'Parse error site 2' });
    f.saveOrientationCheckpoint(3, { status: 'idle', phase: 'review', parseError: null });
    assert.equal(f.orientationCheckpoint(2).parseError, 'Parse error site 2');
    assert.equal(f.orientationCheckpoint(3).parseError, null);
    assert.equal(f.orientationCheckpoint(2).phase, 'parse_error');
  });

  it('KF-01: generateTags passes current run_ref to tags-scan and skips tags-scan when site has no run_ref yet', async () => {
    const calls = [];
    const store = memStore();
    let currentRunRef = 'fnd_run_active_123';
    const f = new Foundation({
      store: () => store,
      call: async (_wf, action, _method, data) => {
        calls.push({ action, data });
        if (action === 'status') return { run_ref: currentRunRef };
        if (action === 'tags-scan') {
          if (!data.run_ref || data.run_ref !== currentRunRef) {
            throw new Error('FOUNDATION_RUN_MISMATCH: this run is not the current Initialization run of the website.');
          }
          return { quality: { status: 'done', processed: 10, total: 10 }, case_study: { matched: 0, proposed: 0 } };
        }
        if (action === 'tags-plan') return { mode: 'missing', catalog_topics: [], website_topics: [], status: { active_tags: 55 } };
        return {};
      },
      runTask: async () => { throw new Error('Provider must not be called when plan is empty'); },
    });

    const r1 = await f.generateTags({ siteId: 2, dataLanguage: 'vi', provider: 'mock-acp' });
    assert.equal(r1.skipped, 'nothing_to_generate');
    const scanCall = calls.find((c) => c.action === 'tags-scan');
    assert.ok(scanCall, 'tags-scan was called');
    assert.equal(scanCall.data.run_ref, 'fnd_run_active_123');

    // When site has no Initialization run yet (run_ref: null), tags-scan is skipped cleanly
    calls.length = 0;
    currentRunRef = null;
    const r2 = await f.generateTags({ siteId: 5, dataLanguage: 'vi', provider: 'mock-acp' });
    assert.equal(r2.skipped, 'nothing_to_generate');
    assert.equal(calls.some((c) => c.action === 'tags-scan'), false);
  });
});
