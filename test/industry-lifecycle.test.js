'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConversationStore } = require('../src/main/store/conversation-store');
const { Industry } = require('../src/main/adapters/seo-ops/industry');

// Mirror renderer lifecycle rules (kept in sync with src/renderer/lifecycle.js).
function deriveLifecycle(status) {
  if (!status || status.state === 'unavailable') {
    return { phase: 'unknown', access: { industry: true, 'master-strategy': true, foundation: true, quarantine: true, agent: true } };
  }
  const industryReady = !!(status.industry_init && (
    status.industry_init.step0_ready
    || status.industry_init.can_start_strategy
    || (status.industry_init.ready && status.industry_init.catalog_ready)
  ));
  const strategyReady = !!(status.strategy_init && (status.strategy_init.state === 'confirmed' || status.strategy_init.can_start_keyword_audit));
  const growthReady = status.gate === false || !!status.unlocked;
  let phase = 'industry';
  if (industryReady && !strategyReady) phase = 'strategy';
  else if (strategyReady && !growthReady) phase = 'foundation';
  else if (growthReady) phase = 'growth';
  return {
    phase,
    access: {
      industry: true,
      'master-strategy': industryReady,
      foundation: strategyReady,
      quarantine: strategyReady,
      agent: growthReady,
      plans: growthReady,
    },
  };
}

test('lifecycle: Step 0 incomplete locks strategy/foundation/quarantine/growth', () => {
  const life = deriveLifecycle({
    state: 'not_started',
    gate: true,
    unlocked: false,
    industry_init: { ready: false },
    strategy_init: { state: 'not_started' },
  });
  assert.equal(life.phase, 'industry');
  assert.equal(life.access.industry, true);
  assert.equal(life.access['master-strategy'], false);
  assert.equal(life.access.foundation, false);
  assert.equal(life.access.quarantine, false);
  assert.equal(life.access.agent, false);
});

test('lifecycle: Step 0 ready unlocks Master Strategy only', () => {
  const life = deriveLifecycle({
    state: 'not_started',
    gate: true,
    unlocked: false,
    industry_init: { ready: true, catalog_ready: true, step0_ready: true, can_start_strategy: true },
    strategy_init: { state: 'awaiting_orientation_confirm' },
  });
  assert.equal(life.phase, 'strategy');
  assert.equal(life.access['master-strategy'], true);
  assert.equal(life.access.foundation, false);
  assert.equal(life.access.agent, false);
});

test('lifecycle: ready without catalog keeps Master Strategy locked', () => {
  const life = deriveLifecycle({
    state: 'not_started',
    gate: true,
    unlocked: false,
    industry_init: { ready: true, catalog_ready: false, step0_ready: false },
    strategy_init: { state: 'not_started' },
  });
  assert.equal(life.phase, 'industry');
  assert.equal(life.access['master-strategy'], false);
});

test('groupStep0Summary: Catalog alone does not mark group complete', () => {
  const { groupStep0Summary } = require('../src/renderer/views/industry/wizardSteps');
  const members = [{ site_id: 1 }, { site_id: 2 }];
  const overview = {
    step0_ready_sites: [{ site_id: 1, industry_context_key: 'bags', step0: { step0_ready: true } }],
  };
  const partial = groupStep0Summary(members, overview, 'bags', { catalog_ready: true, step0_ready: false }, null);
  assert.equal(partial.groupComplete, false);
  assert.equal(partial.readyCount, 1);
  const full = groupStep0Summary(members, {
    step0_ready_sites: [
      { site_id: 1, industry_context_key: 'bags', step0: { step0_ready: true } },
      { site_id: 2, industry_context_key: 'bags', step0: { step0_ready: true } },
    ],
  }, 'bags', { step0_ready: true }, null);
  assert.equal(full.groupComplete, true);
  assert.equal(full.readyCount, 2);
});

test('Step 1 owns Master Strategy: Foundation stays locked until orientation confirmed', () => {
  const { deriveLifecycle: life } = require('../src/renderer/lifecycle');
  const before = life({
    state: 'not_started',
    gate: true,
    unlocked: false,
    industry_init: { ready: true, catalog_ready: true, step0_ready: true, can_start_strategy: true },
    strategy_init: { state: 'not_started', can_start_orientations: true, can_start_keyword_audit: false },
  });
  assert.equal(before.phase, 'strategy');
  assert.equal(before.access['master-strategy'], true);
  assert.equal(before.access.foundation, false);
  assert.equal(before.cta.view, 'master-strategy');

  const after = life({
    state: 'not_started',
    gate: true,
    unlocked: false,
    industry_init: { ready: true, catalog_ready: true, step0_ready: true, can_start_strategy: true },
    strategy_init: { state: 'confirmed', can_start_keyword_audit: true },
  });
  assert.equal(after.phase, 'foundation');
  assert.equal(after.access.foundation, true);
  assert.equal(after.cta.view, 'foundation');
});

test('OrientationStep module file exists for Master Strategy Step 1', () => {
  assert.ok(fs.existsSync(path.join(__dirname, '../src/renderer/views/OrientationStep.jsx')));
});

test('lifecycle: Step 1 confirmed unlocks Keyword Foundation; growth still locked', () => {
  const life = deriveLifecycle({
    state: 'review',
    gate: true,
    unlocked: false,
    industry_init: { ready: true, catalog_ready: true, step0_ready: true, can_start_strategy: true },
    strategy_init: { state: 'confirmed', can_start_keyword_audit: true },
  });
  assert.equal(life.phase, 'foundation');
  assert.equal(life.access.foundation, true);
  assert.equal(life.access.quarantine, true);
  assert.equal(life.access.agent, false);
});

test('conversation store accepts siteId 0 for global Industry tasks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ind-conv-'));
  const store = new ConversationStore(dir);
  const conv = store.create('profile1', 0, 'all', 'mock-provider');
  assert.equal(conv.siteId, 0);
  const got = store.get('profile1', 0, 'all', 'mock-provider', conv.id);
  assert.ok(got);
  assert.equal(got.id, conv.id);
});

test('Auto Group path: prepares context, runs mock task with siteId null, saves proposal — no Growth gate', async () => {
  const events = [];
  let saved = null;
  let runTaskArgs = null;
  const industry = new Industry({
    call: async (workflow, action, method, data) => {
      assert.equal(workflow, 'industry');
      if (action === 'site-summaries') {
        return { items: [
          { site_id: 4, domain: 'a.test', website_type: 'e-commerce', binding_issue: null, step0: { ready: false, state: 'not_started' } },
          { site_id: 5, domain: 'b.test', website_type: 'e-commerce', binding_issue: 'bound_missing_core', industry_context_key: 'b2b-backpack', step0: { ready: false, state: 'bound_missing_core' } },
        ] };
      }
      if (action === 'overview') {
        return {
          industries: [],
          unbound_sites: [{ site_id: 4 }],
          unbound_count: 1,
          site_count: 2,
          bound_unconfirmed_sites: [],
          bound_missing_core_sites: [{ site_id: 5, industry_context_key: 'b2b-backpack' }],
        };
      }
      if (action === 'group-proposal-save') {
        saved = { proposal_id: 9, status: 'draft', proposal: data.proposal };
        return saved;
      }
      throw new Error(`unexpected ${action}`);
    },
    runTask: async (req) => {
      runTaskArgs = req;
      return {
        conversationId: 'c1',
        text: '```json\n{"groups":[{"name":"Bags","key":"bags","key_action":"create","site_ids":[4,5],"reasons":["same type"],"differences":[]}],"ungrouped_site_ids":[],"notes":null}\n```',
      };
    },
    emit: (ev) => events.push(ev),
  });

  const out = await industry.proposeAutoGroup({ dataLanguage: 'all', provider: 'mock-acp' });
  assert.equal(out.proposal_id, 9);
  assert.equal(runTaskArgs.siteId, null, 'Auto Group must not pin a Growth-gated website');
  assert.equal(runTaskArgs.kind, 'industry.auto_group');
  assert.match(runTaskArgs.prompt, /bound_missing_core/);
  assert.match(runTaskArgs.prompt, /Cover EVERY site_id/);
  const phases = events.map((e) => e.phase);
  assert.ok(phases.includes('preparing'));
  assert.ok(phases.includes('agent_running') || phases.includes('running'));
  assert.ok(phases.includes('persisting') || phases.includes('saving'));
  assert.ok(phases.includes('done'));
  assert.equal(saved.proposal.groups.length, 1);
});

test('Auto Group refuses duplicate concurrent runs and missing provider', async () => {
  const industry = new Industry({
    call: async () => ({ items: [{ site_id: 1 }] }),
    runTask: async () => new Promise(() => {}),
    emit: () => {},
  });
  await assert.rejects(() => industry.proposeAutoGroup({ dataLanguage: 'all', provider: '' }), /Provider/);
  industry._autoGroupBusy = true;
  await assert.rejects(() => industry.proposeAutoGroup({ dataLanguage: 'all', provider: 'x' }), /đang chạy/);
});

test('generateBranch Native path: compile+runTask+persist, never API-then-fallback', async () => {
  const calls = [];
  const industry = new Industry({
    call: async (workflow, action) => {
      calls.push(action);
      if (action === 'compile-prompt') return { prompt: 'PROMPT', type: 'core' };
      if (action === 'persist') return { key: 'bags', type: 'core', revision_id: 11, is_active: false, persisted: true };
      if (action === 'generate') throw new Error('API generate must not be called for acp');
      throw new Error(`unexpected ${action}`);
    },
    runTask: async (req) => {
      assert.equal(req.siteId, null);
      assert.equal(req.kind, 'industry.generate.core');
      return { conversationId: 'c-core', text: '```json\n{"schema_version":"1.0","identity":{}}\n```' };
    },
    emit: () => {},
  });
  const out = await industry.generateBranch({
    type: 'core', name: 'Bags', key: 'bags', provider: 'mock-acp', providerKind: 'acp', persist: true, activate: true,
  });
  assert.equal(out.revision_id, 11);
  assert.equal(out.is_active, false, 'must not auto-activate');
  assert.ok(!calls.includes('generate'));
  assert.deepEqual(calls, ['compile-prompt', 'persist']);
});

test('generateBranch API path uses industry.generate only (no native fallback)', async () => {
  const industry = new Industry({
    call: async (workflow, action) => {
      if (action === 'generate') return { type: 'core', revision_id: 7, persisted: true, is_active: false };
      if (action === 'compile-prompt') throw new Error('compile must not run for API provider');
      throw new Error(`unexpected ${action}`);
    },
    runTask: async () => { throw new Error('runTask must not run for API provider'); },
    emit: () => {},
  });
  const out = await industry.generateBranch({
    type: 'core', name: 'Bags', key: 'bags', provider: 'seo-api', providerKind: 'api', persist: true,
  });
  assert.equal(out.revision_id, 7);
});

test('initializeIndustry binds sites, prepares seed, generates Core draft only', async () => {
  const phases = [];
  const binds = [];
  const industry = new Industry({
    call: async (workflow, action, method, data) => {
      if (action === 'bind-site') { binds.push(data.site_id); return { ready: false }; }
      if (action === 'prepare-seed') return { key: 'bags', name: 'Bags', language: 'vi', market: null, notes: 'from sites', invented: false };
      if (action === 'compile-prompt') return { prompt: 'CORE PROMPT', type: 'core' };
      if (action === 'persist') return { key: 'bags', type: 'core', revision_id: 42, is_active: false };
      throw new Error(`unexpected ${action}`);
    },
    runTask: async () => ({ conversationId: 'c2', text: '```json\n{"schema_version":"1.0"}\n```' }),
    emit: (ev) => phases.push(ev.phase),
  });
  const out = await industry.initializeIndustry({
    key: 'bags', name: 'Bags', siteIds: [4, 5], provider: 'mock-acp', providerKind: 'acp',
  });
  assert.equal(out.phase, 'awaiting_core_review');
  assert.equal(out.core.revision_id, 42);
  assert.deepEqual(binds, [4, 5]);
  assert.ok(phases.includes('init_core'));
  assert.ok(phases.includes('awaiting_core_review'));
});

test('generateAuxiliaries skips already-active branches and continues after one failure', async () => {
  const industry = new Industry({
    call: async (workflow, action, method, data) => {
      if (action === 'workspace') {
        return {
          name: 'Bags',
          generation_seed: { language: 'vi', market: null, notes: 'n' },
          branches: {
            discovery: { active_id: 9, revisions: [{ id: 9, is_active: true }] },
            breakout: { active_id: null, revisions: [] },
            match: { active_id: null, revisions: [] },
          },
        };
      }
      if (action === 'compile-prompt') {
        if (data.type === 'breakout') return { prompt: 'B', type: 'breakout' };
        if (data.type === 'match') return { prompt: 'M', type: 'match' };
      }
      if (action === 'persist') {
        if (data.type === 'match') throw Object.assign(new Error('INDUSTRY_SCHEMA_INVALID: bad match'), { status: 422 });
        return { key: 'bags', type: data.type, revision_id: 20, is_active: false };
      }
      throw new Error(`unexpected ${action}`);
    },
    runTask: async (req) => {
      if (req.kind === 'industry.generate.breakout') {
        return { conversationId: 'cb', text: '```json\n{"schema_version":"1.0","items":[]}\n```' };
      }
      if (req.kind === 'industry.generate.match') {
        return { conversationId: 'cm', text: '```json\n{"schema_version":"1.0","taxonomy":{}}\n```' };
      }
      throw new Error(req.kind);
    },
    emit: () => {},
  });
  const out = await industry.generateAuxiliaries({ key: 'bags', provider: 'mock-acp', providerKind: 'acp' });
  assert.equal(out.phase, 'aux_partial');
  assert.equal(out.results.discovery.skipped, true);
  assert.equal(out.results.breakout.revision_id, 20);
  assert.ok(out.results.match.error);
});

test('parseIndustryResult accepts raw JSON without fence', () => {
  const { parseIndustryResult } = require('../src/main/adapters/seo-ops/industry');
  const raw = '{ "schema_version": "1.0", "identity": { "context_name": "Bags" }, "audiences": [] }';
  const parsed = parseIndustryResult(raw);
  assert.equal(parsed.schema_version, '1.0');
  assert.equal(parsed.identity.context_name, 'Bags');
});

test('runner checkpoint survives menu-equivalent rehydrate and suppresses duplicate init', async () => {
  const storeData = new Map();
  const store = () => ({
    load: (k) => storeData.get(k) || null,
    save: (k, v) => { storeData.set(k, v); },
  });
  let generates = 0;
  const industry = new Industry({
    call: async (wf, action, method, data) => {
      if (action === 'bind-site') return { ok: true };
      if (action === 'prepare-seed') return { key: 'bags', name: 'Bags', language: 'vi', market: null, notes: 'n', invented: false };
      if (action === 'compile-prompt') return { prompt: 'P', type: 'core' };
      if (action === 'persist') return { key: 'bags', type: 'core', revision_id: 99, is_active: false };
      throw new Error(action);
    },
    runTask: async () => {
      generates += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { conversationId: 'c-run', text: '{"schema_version":"1.0","identity":{}}' };
    },
    emit: () => {},
    store,
  });
  const p = industry.initializeIndustry({ key: 'bags', name: 'Bags', siteIds: [1], provider: 'mock-acp', providerKind: 'acp' });
  await new Promise((r) => setTimeout(r, 5));
  const mid = industry.runnerState();
  assert.equal(mid.status, 'running');
  assert.equal(mid.key, 'bags');
  assert.equal(mid.name, 'Bags');
  await assert.rejects(
    () => industry.initializeIndustry({ key: 'bags', name: 'Bags', siteIds: [1], provider: 'mock-acp', providerKind: 'acp' }),
    (err) => /đang chạy|busy/i.test(String(err && err.message || err)),
  );
  const out = await p;
  assert.equal(out.core.revision_id, 99);
  assert.equal(generates, 1);
  const after = industry.runnerState();
  assert.equal(after.phase, 'awaiting_core_review');
  assert.equal(after.key, 'bags');
});

test('recoverPersistFromConversation persists without calling Provider', async () => {
  const storeData = new Map();
  const industry = new Industry({
    call: async (wf, action, method, data) => {
      if (action === 'persist') {
        assert.equal(data.type, 'core');
        assert.equal(data.key, 'b2b-bag-backpack-manufacturing');
        assert.equal(data.context.schema_version, '1.0');
        return { key: data.key, type: 'core', revision_id: 77, is_active: false };
      }
      throw new Error(action);
    },
    runTask: async () => { throw new Error('Provider must not run'); },
    emit: () => {},
    store: () => ({ load: (k) => storeData.get(k) || null, save: (k, v) => storeData.set(k, v) }),
    getConversation: () => ({
      id: '5a54de56-60b2-4825-9857-829c7a1655f5',
      messages: [
        { role: 'user', text: 'prompt' },
        { role: 'assistant', text: '{"schema_version":"1.0","identity":{"context_name":"Bags"},"audiences":[]}', outcome: 'completed' },
      ],
    }),
  });
  industry.saveCheckpoint({ key: 'b2b-bag-backpack-manufacturing', name: 'Bags', provider: 'mock-acp', pendingPersist: true, lastConversationId: '5a54de56-60b2-4825-9857-829c7a1655f5' });
  const out = await industry.recoverPersistFromConversation({ provider: 'mock-acp' });
  assert.equal(out.revision_id, 77);
  assert.equal(out.recovered, true);
});

test('awaiting_aux_review does not block generateSemanticCatalog; elapsed starts fresh', async () => {
  const { isExecutionActive, elapsedStartedAt, shouldOpportunisticCoreRecover } = require('../src/shared/industry-execution');
  const storeData = new Map();
  const industry = new Industry({
    call: async (wf, action) => {
      if (action === 'workspace') {
        return {
          key: 'bags',
          name: 'Bags',
          branches: {
            core: { active_id: 1 },
            discovery: { active_id: 2 },
            breakout: { active_id: 3 },
            match: { active_id: 4 },
          },
        };
      }
      if (action === 'skill-catalog-compile-prompt') return { prompt: 'P', schema_version: 'skill_catalog.v1', synthesis_mode: 'semantic' };
      if (action === 'skill-catalog-save') {
        return { draft: { catalog_revision: 1, status: 'draft', synthesis_mode: 'semantic', nodes: [{ id: 'n1', name: 'N' }] } };
      }
      throw new Error(action);
    },
    runTask: async (req) => {
      assert.equal(req.siteId, null);
      return {
        conversationId: 'c-cat',
        text: '{"schema_version":"skill_catalog.v1","synthesis_mode":"semantic","nodes":[{"id":"n1","name":"N","description":"","topics":[],"provenance":{"sources":["core"],"classification":["core"]}}]}',
      };
    },
    emit: () => {},
    store: () => ({ load: (k) => storeData.get(k) || null, save: (k, v) => storeData.set(k, v) }),
  });
  industry.saveCheckpoint({
    status: 'idle',
    phase: 'awaiting_aux_review',
    kind: 'industry.generate_aux',
    live: false,
    startedAt: '2026-12-09T04:12:30.869Z',
    key: 'bags',
    provider: 'mock-acp',
    message: 'Discovery / Breakout / Match draft đã lưu.',
  });
  const before = industry.runnerState();
  assert.equal(isExecutionActive(before), false);
  // Review phases keep startedAt for duration display — must not look "live".
  assert.equal(elapsedStartedAt(before), '2026-12-09T04:12:30.869Z');
  assert.equal(shouldOpportunisticCoreRecover(before), false);
  const reconciled = industry.reconcileRunnerWithWorkspace({
    branches: {
      core: { active_id: 1 }, discovery: { active_id: 2 }, breakout: { active_id: 3 }, match: { active_id: 4 },
    },
  });
  assert.equal(reconciled.phase, 'branches_ready');
  // Reconcile clears prior aux timer so Skill Catalog starts a fresh elapsed window.
  assert.equal(reconciled.startedAt, null);
  assert.equal(elapsedStartedAt(reconciled), null);
  const out = await industry.generateSemanticCatalog({
    key: 'bags', provider: 'mock-acp', providerKind: 'acp', dataLanguage: 'all',
  });
  assert.equal(out.draft.catalog_revision, 1);
  assert.equal(industry.checkpoint().kind, 'industry.skill_catalog.semantic');
});

test('generateSemanticCatalog: siteId null, phases emit, compile+runTask+save — no silent skip', async () => {
  const phases = [];
  let runTaskArgs = null;
  const industry = new Industry({
    call: async (wf, action, method, data) => {
      assert.equal(wf, 'industry');
      if (action === 'skill-catalog-compile-prompt') {
        assert.equal(method, 'POST');
        assert.equal(data.key, 'b2b-bag-backpack-manufacturing');
        return { prompt: 'SKILL PROMPT', schema_version: 'skill_catalog.v1', synthesis_mode: 'semantic', source_revisions: { core: 1 } };
      }
      if (action === 'skill-catalog-save') {
        assert.equal(data.catalog.synthesis_mode, 'semantic');
        assert.ok(Array.isArray(data.catalog.nodes));
        return { draft: { catalog_revision: 3, status: 'draft', synthesis_mode: 'semantic', nodes: data.catalog.nodes } };
      }
      throw new Error(`unexpected ${action}`);
    },
    runTask: async (req) => {
      runTaskArgs = req;
      return {
        conversationId: 'c-skill',
        text: '```json\n{"schema_version":"skill_catalog.v1","synthesis_mode":"semantic","nodes":[{"id":"node_a","name":"A","description":"d","topics":[],"provenance":{"sources":["core"],"classification":["core"]}}]}\n```',
      };
    },
    emit: (ev) => { if (ev.type === 'industry.progress') phases.push(ev.phase); },
    store: () => ({ load: () => null, save: () => {} }),
  });
  const out = await industry.generateSemanticCatalog({
    key: 'b2b-bag-backpack-manufacturing',
    provider: 'mock-acp',
    providerKind: 'acp',
    dataLanguage: 'all',
  });
  assert.equal(runTaskArgs.siteId, null);
  assert.equal(runTaskArgs.kind, 'industry.skill_catalog.semantic');
  assert.equal(out.draft.catalog_revision, 3);
  assert.ok(phases.includes('preparing'));
  assert.ok(phases.includes('compiling_prompt'));
  assert.ok(phases.includes('connecting_provider'));
  assert.ok(phases.includes('agent_running'));
  assert.ok(phases.includes('persisting'));
  assert.ok(phases.includes('catalog_draft_ready'));
  await assert.rejects(
    () => industry.generateSemanticCatalog({ key: '', provider: 'mock-acp', providerKind: 'acp' }),
    /Thiếu industry key/i,
  );
});

test('elapsed keeps startedAt after catalog_draft_ready for review duration', () => {
  const {
    elapsedStartedAt,
    elapsedEndedAt,
    isExecutionActive,
    normalizeCheckpoint,
  } = require('../src/shared/industry-execution');
  const cp = normalizeCheckpoint({
    phase: 'catalog_draft_ready',
    status: 'idle',
    live: false,
    startedAt: '2026-12-09T07:10:30.000Z',
    endedAt: '2026-12-09T07:15:49.000Z',
    kind: 'industry.skill_catalog.semantic',
  });
  assert.equal(isExecutionActive(cp), false);
  assert.equal(elapsedStartedAt(cp), '2026-12-09T07:10:30.000Z');
  assert.equal(elapsedEndedAt(cp), '2026-12-09T07:15:49.000Z');
});

test('progress catalog_draft_ready preserves startedAt and sets endedAt', () => {
  const storeData = new Map();
  const industry = new Industry({
    call: async () => ({}),
    runTask: async () => ({ conversationId: 'c', text: '{}' }),
    emit: () => {},
    store: () => ({ load: (k) => storeData.get(k) || null, save: (k, v) => storeData.set(k, v) }),
  });
  industry.saveCheckpoint({
    status: 'running',
    phase: 'agent_running',
    live: true,
    startedAt: '2026-12-09T07:10:30.000Z',
    key: 'bags',
    kind: 'industry.skill_catalog.semantic',
  });
  industry.progress('catalog_draft_ready', {
    message: 'Đã lưu bản nháp',
    key: 'bags',
    status: 'idle',
  });
  const cp = industry.checkpoint();
  assert.equal(cp.phase, 'catalog_draft_ready');
  assert.equal(cp.startedAt, '2026-12-09T07:10:30.000Z');
  assert.ok(cp.endedAt);
  assert.equal(cp.live, false);
});

test('reconcileWithWorkspace: 4 active + skill_catalog parse_error → branches_ready idle', () => {
  const { reconcileWithWorkspace, isExecutionActive } = require('../src/shared/industry-execution');
  const next = reconcileWithWorkspace({
    phase: 'parse_error',
    status: 'interrupted',
    live: false,
    pendingPersist: true,
    pendingPersistType: 'skill_catalog',
    parseErrorCode: 'empty_assistant_text',
    parseError: 'Provider trả assistant text rỗng',
    kind: 'industry.skill_catalog.semantic',
    key: 'bags',
  }, {
    branches: {
      core: { active_id: 1 },
      discovery: { active_id: 2 },
      breakout: { active_id: 3 },
      match: { active_id: 4 },
    },
  });
  assert.equal(next.phase, 'branches_ready');
  assert.equal(next.status, 'idle');
  assert.equal(next.live, false);
  assert.equal(next.pendingPersist, true);
  assert.equal(next.pendingPersistType, 'skill_catalog');
  assert.equal(isExecutionActive(next), false);
});

test('hydrateOnOpen skips auto-recover for empty Skill Catalog (no Provider, no loop)', async () => {
  const { isExecutionActive } = require('../src/shared/industry-execution');
  const storeData = new Map();
  let conversationReads = 0;
  const industry = new Industry({
    call: async (wf, action) => {
      if (action === 'workspace') {
        return {
          key: 'bags',
          branches: {
            core: { active_id: 1 }, discovery: { active_id: 2 }, breakout: { active_id: 3 }, match: { active_id: 4 },
          },
        };
      }
      throw new Error(action);
    },
    runTask: async () => { throw new Error('Provider must not run'); },
    emit: () => {},
    store: () => ({ load: (k) => storeData.get(k) || null, save: (k, v) => storeData.set(k, v) }),
    getConversation: () => {
      conversationReads += 1;
      throw new Error('getConversation must not run when recover skipped');
    },
  });
  industry.saveCheckpoint({
    key: 'bags',
    name: 'Bags',
    provider: 'google-antigravity',
    pendingPersist: true,
    pendingPersistType: 'skill_catalog',
    lastConversationId: '6d47ada8-6e69-4985-8a79-b0031ff772a2',
    phase: 'parse_error',
    parseErrorCode: 'empty_assistant_text',
    parseError: 'empty',
    kind: 'industry.skill_catalog.semantic',
  });
  const out = await industry.hydrateOnOpen({ provider: 'google-antigravity', key: 'bags', name: 'Bags' });
  assert.equal(out.recoverSkipped, true);
  assert.equal(out.runner.phase, 'branches_ready');
  assert.equal(out.runner.pendingPersist, true);
  assert.equal(isExecutionActive(out.runner), false);
  assert.equal(conversationReads, 0);
});

test('hydrateOnOpen silent empty recover marks recoverExhausted once — no error progress lock', async () => {
  const { isExecutionActive } = require('../src/shared/industry-execution');
  const storeData = new Map();
  const empty = fs.readFileSync(path.join(__dirname, 'fixtures', 'skill-map-fail', 'assistant-empty.txt'), 'utf8');
  const phases = [];
  const industry = new Industry({
    call: async (wf, action) => {
      if (action === 'workspace') {
        return {
          key: 'bags',
          branches: {
            core: { active_id: 1 }, discovery: { active_id: 2 }, breakout: { active_id: 3 }, match: { active_id: 4 },
          },
        };
      }
      throw new Error(action);
    },
    runTask: async () => { throw new Error('Provider must not run'); },
    emit: (ev) => { if (ev.type === 'industry.progress') phases.push(ev.phase); },
    store: () => ({ load: (k) => storeData.get(k) || null, save: (k, v) => storeData.set(k, v) }),
    getConversation: () => ({
      id: '6d47ada8-6e69-4985-8a79-b0031ff772a2',
      messages: [
        { role: 'user', text: 'prompt' },
        { role: 'assistant', text: empty, outcome: 'completed' },
      ],
    }),
  });
  industry.saveCheckpoint({
    key: 'bags',
    provider: 'google-antigravity',
    pendingPersist: true,
    pendingPersistType: 'skill_catalog',
    lastConversationId: '6d47ada8-6e69-4985-8a79-b0031ff772a2',
    phase: 'parse_error',
    kind: 'industry.skill_catalog.semantic',
  });
  const out = await industry.hydrateOnOpen({ provider: 'google-antigravity', key: 'bags' });
  assert.equal(out.recoverExhausted, true);
  assert.match(String(out.recoverError || ''), /rỗng/i);
  assert.equal(out.runner.recoverExhausted, true);
  assert.equal(out.runner.phase, 'branches_ready');
  assert.equal(isExecutionActive(out.runner), false);
  assert.ok(!phases.includes('error'), `silent hydrate must not emit error progress, got ${phases.join(',')}`);

  const second = await industry.hydrateOnOpen({ provider: 'google-antigravity', key: 'bags' });
  assert.equal(second.recoverSkipped, true);
});

test('deriveWizardStep resumes Done when 4 branches active', () => {
  const { deriveWizardStep } = require('../src/renderer/views/industry/wizardSteps');
  assert.equal(deriveWizardStep({
    proposal: { status: 'confirmed' },
    pendingInit: null,
    workspace: {
      key: 'bags',
      branches: {
        core: { active_id: 1 }, discovery: { active_id: 2 }, breakout: { active_id: 3 }, match: { active_id: 4 },
      },
    },
    workspaceKey: 'bags',
  }), 'done');
});

test('diagnoseSkillCatalogOutput: real empty assistant from Skill Map failure', () => {
  const {
    diagnoseSkillCatalogOutput,
    parseIndustryResult,
  } = require('../src/main/adapters/seo-ops/industry');
  const emptyPath = path.join(__dirname, 'fixtures', 'skill-map-fail', 'assistant-empty.txt');
  const raw = fs.readFileSync(emptyPath, 'utf8');
  assert.equal(raw, '');
  const diag = diagnoseSkillCatalogOutput(raw);
  assert.equal(diag.code, 'empty_assistant_text');
  assert.match(diag.message, /assistant text rỗng/i);
  assert.throws(() => parseIndustryResult(raw));
  const trunc = diagnoseSkillCatalogOutput('partial…\n<truncated 115574 bytes>\n');
  assert.equal(trunc.code, 'prompt_truncated');
});

test('recoverPersist skill_catalog refuses empty assistant (real failure output) — no Provider', async () => {
  const storeData = new Map();
  const empty = fs.readFileSync(path.join(__dirname, 'fixtures', 'skill-map-fail', 'assistant-empty.txt'), 'utf8');
  const industry = new Industry({
    call: async () => { throw new Error('skill-catalog-save must not run on empty recover'); },
    runTask: async () => { throw new Error('Provider must not run'); },
    emit: () => {},
    store: () => ({ load: (k) => storeData.get(k) || null, save: (k, v) => storeData.set(k, v) }),
    getConversation: () => ({
      id: '6d47ada8-6e69-4985-8a79-b0031ff772a2',
      title: 'Industry · Skill Map ngành',
      messages: [
        { role: 'user', text: 'task: industry.skill_catalog.semantic…' },
        { role: 'assistant', text: empty, outcome: 'completed', metrics: { toolCalls: 2 } },
      ],
    }),
  });
  industry.saveCheckpoint({
    key: 'b2b-bag-backpack-manufacturing',
    name: 'Bags',
    provider: 'google-antigravity',
    pendingPersist: true,
    pendingPersistType: 'skill_catalog',
    lastConversationId: '6d47ada8-6e69-4985-8a79-b0031ff772a2',
    phase: 'parse_error',
    parseErrorCode: 'empty_assistant_text',
  });
  await assert.rejects(
    () => industry.recoverPersistFromConversation({
      provider: 'google-antigravity',
      type: 'skill_catalog',
      conversationId: '6d47ada8-6e69-4985-8a79-b0031ff772a2',
    }),
    (err) => err && err.parseErrorCode === 'empty_assistant_text' && /rỗng/i.test(String(err.message)),
  );
});

test('generateSemanticCatalog Native file-backs large industry_payload (no ACP truncate)', async () => {
  const storeData = new Map();
  let runTaskArgs = null;
  const fatPayload = {
    industry_context_key: 'bags',
    industry_name: 'Bags',
    language: 'vi',
    source_revisions: { core: 1, discovery: 2, breakout: 3, match: 4 },
    core: { pad: 'x'.repeat(80000) },
    discovery: { pad: 'y'.repeat(40000) },
    breakout: { pad: 'z'.repeat(40000) },
    match: { pad: 'm'.repeat(40000) },
    deterministic_scaffold: null,
    existing_catalog: null,
    manager_notes: null,
  };
  const fatJson = JSON.stringify(fatPayload);
  const compiledPrompt = [
    'task: industry.skill_catalog.semantic',
    'industry: Bags (bags)',
    'rules:',
    '- Output ONE JSON object',
    '',
    'industry_payload_json:',
    '```json',
    fatJson,
    '```',
    '',
    'Return JSON now.',
  ].join('\n');
  assert.ok(Buffer.byteLength(compiledPrompt, 'utf8') > 120000);
  const industry = new Industry({
    call: async (wf, action, method, data) => {
      if (action === 'skill-catalog-compile-prompt') {
        return {
          prompt: compiledPrompt,
          schema_version: 'skill_catalog.v1',
          synthesis_mode: 'semantic',
          industry_name: 'Bags',
          source_revisions: fatPayload.source_revisions,
        };
      }
      if (action === 'skill-catalog-save') {
        assert.equal(data.catalog.synthesis_mode, 'semantic');
        return { draft: { catalog_revision: 9, status: 'draft', synthesis_mode: 'semantic', nodes: data.catalog.nodes } };
      }
      throw new Error(action);
    },
    runTask: async (req) => {
      runTaskArgs = req;
      return {
        conversationId: 'c-file',
        text: '{"schema_version":"skill_catalog.v1","synthesis_mode":"semantic","nodes":[{"id":"n1","name":"N","description":"","topics":[],"provenance":{"sources":["core"],"classification":["core"]}}]}',
      };
    },
    emit: () => {},
    store: () => ({ load: (k) => storeData.get(k) || null, save: (k, v) => storeData.set(k, v) }),
  });

  const out = await industry.generateSemanticCatalog({
    key: 'bags', provider: 'mock-acp', providerKind: 'acp', dataLanguage: 'all',
  });
  assert.equal(out.draft.catalog_revision, 9);
  assert.ok(runTaskArgs.workspaceFiles);
  assert.equal(runTaskArgs.workspaceFiles[0].path, 'industry-skill-catalog-input.json');
  assert.ok(runTaskArgs.workspaceFiles[0].content.includes('"industry_context_key":"bags"'));
  assert.match(runTaskArgs.prompt, /industry_payload_file/);
  assert.ok(!runTaskArgs.prompt.includes('industry_payload_json:'));
  assert.ok(Buffer.byteLength(runTaskArgs.prompt, 'utf8') < 120000);
});

test('Menu lock: a verified website is open, and a locked menu names the website and the missing Prepare step', () => {
  const { deriveLifecycle: life, lockReason } = require('../src/renderer/lifecycle');
  const ready = { ready: true, catalog_ready: true, step0_ready: true, can_start_strategy: true };
  const done = life({ state: 'ready', gate: true, unlocked: true, industry_init: ready, strategy_init: { state: 'draft', can_start_keyword_audit: false } });
  for (const v of ['foundation', 'planning', 'content-projects', 'quarantine', 'agent']) assert.equal(lockReason(done, v), null, v);
  const kf = life({ state: 'review', gate: true, unlocked: false, industry_init: ready, strategy_init: { state: 'confirmed', can_start_keyword_audit: true } });
  assert.match(lockReason(kf, 'content-projects', 'a.vn'), /^Website a\.vn chưa áp dụng và xác minh Kho từ khóa/);
  assert.equal(lockReason(kf, 'foundation', 'a.vn'), null);
});
