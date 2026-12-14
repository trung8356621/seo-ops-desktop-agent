'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { directionRows, isRowValid, rowWeightSum } = require('../src/renderer/views/industry/groupDirectionRows');
const {
  WEBSITE_STRATEGY_CRITERIA,
  normalizeCriteria,
  criteriaWeightSum,
  isCriteriaComplete,
  validateAgentStrategyOutput,
} = require('../src/shared/website-strategy');

const mkCriteria = (weights = [35, 25, 15, 15, 10]) =>
  WEBSITE_STRATEGY_CRITERIA.map((c, i) => ({ id: c.id, direction: `Hướng ${c.label}`, weight: weights[i] }));

describe('industry group directions rows & website strategy', () => {
  it('puts the primary domain first, keeps server order otherwise, normalizes string ids, never fabricates criteria', () => {
    const c7 = mkCriteria([40, 20, 15, 15, 10]);
    const rows = directionRows([
      { site_id: '5', domain: 'b.test', is_primary_domain: false, direction_draft: 'B' },
      { site_id: '9', domain: 'c.test', is_primary_domain: false },
      { site_id: '7', domain: 'a.test', is_primary_domain: true, direction: 'A', direction_confirmed_at: '2026-12-14', criteria: c7 },
    ]);
    assert.deepEqual(rows.map((r) => r.site_id), [7, 5, 9]);
    assert.deepEqual(rows.map((r) => r.direction), ['A', 'B', '']);
    assert.deepEqual(rows.map((r) => r.has_criteria), [true, false, false]);
    assert.deepEqual(rows.map((r) => r.confirmed), [true, false, false]);
    assert.equal(rowWeightSum(rows[1]), 0);
    assert.equal(isRowValid(rows[0]), true);
    assert.equal(isRowValid(rows[1]), false);
  });

  it('a newer draft than the confirmed sentence or criteria is shown and is not marked confirmed', () => {
    const [row] = directionRows([{
      site_id: 1,
      domain: 'x.test',
      direction_draft: 'new',
      direction: 'old',
      direction_confirmed_at: 't',
      criteria: mkCriteria(),
    }]);
    assert.equal(row.direction, 'new');
    assert.equal(row.confirmed, false);
    assert.deepEqual(directionRows(null), []);
  });

  it('validates 5 criteria weights summing to 100 and rejects invalid agent output', () => {
    const sites = [{ site_id: 7, domain: 'a.test' }, { site_id: 5, domain: 'b.test' }];
    assert.equal(isCriteriaComplete(mkCriteria([35, 25, 15, 15, 10])), true);
    assert.equal(isCriteriaComplete(mkCriteria([30, 25, 15, 15, 10])), false);
    assert.equal(criteriaWeightSum(mkCriteria([30, 20, 20, 20, 10])), 100);
    assert.equal(normalizeCriteria(null), null);

    const valid = validateAgentStrategyOutput({
      directions: [
        { site_id: 7, direction: 'Overall 7', criteria: mkCriteria([35, 25, 15, 15, 10]) },
        { site_id: 5, direction: 'Overall 5', criteria: mkCriteria([30, 15, 25, 20, 10]) },
      ],
    }, sites);
    assert.equal(valid.ok, true);
    assert.equal(valid.items.length, 2);

    const badSum = validateAgentStrategyOutput({
      directions: [
        { site_id: 7, direction: 'Overall 7', criteria: mkCriteria([30, 25, 15, 15, 10]) },
        { site_id: 5, direction: 'Overall 5', criteria: mkCriteria([30, 15, 25, 20, 10]) },
      ],
    }, sites);
    assert.equal(badSum.ok, false);
    assert.match(badSum.error, /100%/);

    const missingSite = validateAgentStrategyOutput({
      directions: [{ site_id: 7, direction: 'Overall 7', criteria: mkCriteria() }],
    }, sites);
    assert.equal(missingSite.ok, false);
  });
});
