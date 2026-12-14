'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { directionRows } = require('../src/renderer/views/industry/groupDirectionRows');

describe('industry group directions rows', () => {
  it('puts the primary domain first, keeps server order otherwise, normalizes string ids', () => {
    const rows = directionRows([
      { site_id: '5', domain: 'b.test', is_primary_domain: false, direction_draft: 'B' },
      { site_id: '9', domain: 'c.test', is_primary_domain: false },
      { site_id: '7', domain: 'a.test', is_primary_domain: true, direction: 'A', direction_confirmed_at: '2026-12-14' },
    ]);
    assert.deepEqual(rows.map((r) => r.site_id), [7, 5, 9]);
    assert.deepEqual(rows.map((r) => r.direction), ['A', 'B', '']);
    assert.deepEqual(rows.map((r) => r.confirmed), [true, false, false]);
  });

  it('a newer draft than the confirmed sentence is shown and is not marked confirmed', () => {
    const [row] = directionRows([{ site_id: 1, domain: 'x.test', direction_draft: 'new', direction: 'old', direction_confirmed_at: 't' }]);
    assert.equal(row.direction, 'new');
    assert.equal(row.confirmed, false);
    assert.deepEqual(directionRows(null), []);
  });
});
