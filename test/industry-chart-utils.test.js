'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  shortLabel,
  nodeColor,
  catalogTreeCounts,
  knowledgeAxesFromNodes,
} = require('../src/renderer/views/industry/charts/chartUtils');

describe('industry chartUtils', () => {
  it('shortLabel truncates without mutating full name source', () => {
    const full = 'Công nghệ sản xuất balo công nghiệp chuyên dụng';
    const short = shortLabel(full, 14);
    assert.ok(short.length <= 14);
    assert.match(short, /…$/);
    assert.equal(shortLabel('Ngắn'), 'Ngắn');
    assert.equal(shortLabel(''), '—');
  });

  it('nodeColor is stable per id and not industry-hardcoded', () => {
    const a = nodeColor('skill-node-alpha', 0);
    const b = nodeColor('skill-node-alpha', 99);
    const c = nodeColor('skill-node-beta', 0);
    assert.equal(a.fill, b.fill);
    assert.notEqual(a.fill, c.fill);
    assert.match(a.fill, /^hsl\(/);
    assert.doesNotMatch(a.fill, /balo/i);
  });

  it('catalogTreeCounts aggregates dynamic trees', () => {
    const nodes = [
      { id: 'n1', topics: [{ ideas: [{}, {}] }, { ideas: [{}] }] },
      { id: 'n2', topics: [{ ideas: [{}, {}, {}] }] },
      { id: 'n3', topics: [] },
    ];
    assert.deepEqual(catalogTreeCounts(nodes), { nodes: 3, topics: 3, ideas: 6 });
    assert.deepEqual(catalogTreeCounts(null), { nodes: 0, topics: 0, ideas: 0 });
  });

  it('knowledgeAxesFromNodes keep full name + stable id, value null (no fake coverage)', () => {
    const nodes = [
      { id: 'a', name: 'Very Long Skill Node Name For Chart', topics: [] },
      { id: 'b', name: 'B', topics: [] },
      { id: 'c', name: 'C', topics: [] },
    ];
    const axes = knowledgeAxesFromNodes(nodes);
    assert.equal(axes.length, 3);
    assert.equal(axes[0].id, 'a');
    assert.equal(axes[0].fullName, 'Very Long Skill Node Name For Chart');
    assert.ok(axes[0].shortLabel.length < axes[0].fullName.length);
    assert.equal(axes[0].value, null);
    assert.ok(axes[0].color);
  });
});
