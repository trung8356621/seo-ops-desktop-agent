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
