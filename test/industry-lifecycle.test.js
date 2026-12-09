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
  const industryReady = !!(status.industry_init && status.industry_init.ready);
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
    industry_init: { ready: true },
    strategy_init: { state: 'awaiting_orientation_confirm' },
  });
  assert.equal(life.phase, 'strategy');
  assert.equal(life.access['master-strategy'], true);
  assert.equal(life.access.foundation, false);
  assert.equal(life.access.agent, false);
});

test('lifecycle: Step 1 confirmed unlocks Keyword Foundation; growth still locked', () => {
  const life = deriveLifecycle({
    state: 'review',
    gate: true,
    unlocked: false,
    industry_init: { ready: true },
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
  assert.deepEqual(events.map((e) => e.phase), ['preparing', 'running', 'saving', 'done']);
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
