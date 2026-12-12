'use strict';

// KF Architecture Revision P4 — group-aware batching (pure functions, no Provider, no I/O).

const test = require('node:test');
const assert = require('node:assert/strict');
const { groupAwareOrder, nextGroupAwareBatch, groupContextFor, decisionUnits } = require('../src/main/adapters/seo-ops/foundation-grouping');

const rows = (ids) => ids.map((id) => ({ ref: `keyword:${id}`, phrase: `kw ${id}` }));
const refs = (items) => items.map((r) => r.ref);

test('group-aware order keeps members contiguous, keeps every keyword exactly once', () => {
  const groups = [{ ref: 'g1', intent: 'commercial', members: ['keyword:2', 'keyword:7', 'keyword:9'] }];
  const out = groupAwareOrder(rows([1, 2, 3, 7, 8, 9]), groups);
  assert.deepEqual(refs(out), ['keyword:1', 'keyword:2', 'keyword:7', 'keyword:9', 'keyword:3', 'keyword:8']);
  assert.equal(new Set(refs(out)).size, 6);
});

test('batch never cuts a group that fits; a group is moved whole to the next batch', () => {
  const groups = [{ ref: 'g1', members: ['keyword:3', 'keyword:4', 'keyword:5'] }];
  const first = nextGroupAwareBatch(rows([1, 2, 3, 4, 5, 6]), { groups, size: 4 });
  assert.deepEqual(refs(first.items), ['keyword:1', 'keyword:2']);
  const second = nextGroupAwareBatch(rows([1, 2, 3, 4, 5, 6]), { groups, size: 4, evaluatedRefs: new Set(refs(first.items)) });
  assert.deepEqual(refs(second.items), ['keyword:3', 'keyword:4', 'keyword:5', 'keyword:6']);
  assert.deepEqual(second.split_groups, []);
});

test('a group larger than the batch is split and reported, nothing dropped', () => {
  const groups = [{ ref: 'big', members: ['keyword:1', 'keyword:2', 'keyword:3', 'keyword:4', 'keyword:5'] }];
  const all = rows([1, 2, 3, 4, 5]);
  const a = nextGroupAwareBatch(all, { groups, size: 3 });
  assert.deepEqual(a.split_groups, ['big']);
  const b = nextGroupAwareBatch(all, { groups, size: 3, evaluatedRefs: new Set(refs(a.items)) });
  assert.deepEqual([...refs(a.items), ...refs(b.items)], refs(all));
});

test('group context is membership only; decision units count a group once', () => {
  const groups = [{ ref: 'g1', intent: 'informational', representative: 'keyword:2', members: ['keyword:2', 'keyword:3'] }, { ref: 'solo', members: ['keyword:9'] }];
  assert.deepEqual(groupContextFor('keyword:3', groups), { ref: 'g1', size: 2, intent: 'informational', representative: 'keyword:2' });
  assert.equal(groupContextFor('keyword:9', groups), null, 'single-member group is not a group');
  assert.equal(decisionUnits(rows([1, 2, 3, 9]), groups), 3);
});
