'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  strategicNodeIdsFromDirections,
  buildStrategicRadarAxes,
  buildMasterStrategyExport,
  masterStrategyToMarkdown,
} = require('../src/shared/master-strategy-presentation');

test('strategic scope dedupes selected Direction skill_node_ids only', () => {
  const ids = strategicNodeIdsFromDirections([
    { selected: true, skill_node_ids: ['a', 'b', 'a'] },
    { selected: false, skill_node_ids: ['c'] },
    { selected: true, skill_node_ids: ['b', 'd'] },
  ]);
  assert.deepEqual(ids, ['a', 'b', 'd']);
});

test('radar axes mark strategic vs industry; never invent coverage 0%', () => {
  const axes = buildStrategicRadarAxes({
    catalogNodes: [
      { id: 'n1', name: 'One' },
      { id: 'n2', name: 'Two' },
      { id: 'n3', name: 'Three' },
    ],
    strategicIds: ['n1', 'n3'],
  });
  assert.equal(axes.length, 3);
  assert.equal(axes[0].inStrategy, true);
  assert.equal(axes[0].dimmed, false);
  assert.equal(axes[0].value, null);
  assert.equal(axes[1].inStrategy, false);
  assert.equal(axes[1].dimmed, true);
  assert.equal(axes[1].value, null);
  assert.match(axes[1].note, /không phải Coverage 0%/i);
});

test('Actual coverage only when provided; export keeps full directions without secrets', () => {
  const axes = buildStrategicRadarAxes({
    catalogNodes: [
      { id: 'n1', name: 'One' },
      { id: 'n2', name: 'Two' },
      { id: 'n3', name: 'Three' },
    ],
    strategicIds: ['n1'],
    coverageNodes: [
      { node_id: 'n1', coverage: 0.42, status: 'ok' },
      { node_id: 'n2', coverage: 0, status: 'unavailable' },
    ],
  });
  assert.equal(axes[0].value, 0.42);
  assert.equal(axes[1].value, null, 'unavailable must not become 0%');

  const payload = buildMasterStrategyExport({
    siteId: 2,
    siteLabel: 'congtybalo.com',
    siteContext: { company: 'Công ty Balo', website_type: 'production' },
    status: { lifecycle: 'awaiting_orientation_confirm', strategy_init: { state: 'awaiting_confirm' } },
    directions: [{
      name: 'Hướng A',
      goal: 'g',
      objective: 'Traffic',
      audience: 'a',
      content_scope: 's',
      reason: 'r',
      selected: true,
      content_ideas: ['1', '2', '3', '4', '5'],
      skill_node_ids: ['n1', 'n3'],
    }],
    catalog: { active: { catalog_revision: 3, synthesis_mode: 'semantic', nodes: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }] }, confirmed: true },
  });
  assert.equal(payload.schema, 'native-manager.master-strategy.export.v1');
  assert.equal(payload.identity.site_id, 2);
  assert.equal(payload.directions[0].content_ideas.length, 5);
  assert.deepEqual(payload.strategic_scope.skill_node_ids, ['n1', 'n3']);
  assert.equal(payload.strategic_scope.count, 2);
  assert.equal(payload.strategic_scope.industry_node_count, 3);
  const json = JSON.stringify(payload);
  assert.doesNotMatch(json, /api[_-]?key|token|password|credential/i);
  const md = masterStrategyToMarkdown(payload);
  assert.match(md, /Strategic Skill Map scope/);
  assert.match(md, /Hướng A/);
  assert.match(md, /Ví dụ bài viết/);
});
