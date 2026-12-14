'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { branchCardLines, shouldShowReport } = require('../src/renderer/views/industry/industryReportModel');

describe('industry report model', () => {
  it('branch card lines come only from server stats (no invented zeros)', () => {
    assert.deepEqual(branchCardLines('discovery', { items: 44 }), [{ label: 'Chủ đề khám phá', value: 44 }]);
    assert.deepEqual(branchCardLines('match', { aliases: 3 }), [{ label: 'Alias', value: 3 }]);
    assert.deepEqual(branchCardLines('core', null), []);
  });

  it('report is default only for a finished group without a live Industry task', () => {
    const done = { available: true, completeness: { complete: true }, skill_catalog: { semantic_ready: true } };
    assert.equal(shouldShowReport(done), true);
    assert.equal(shouldShowReport(done, { runnerLive: true }), false);
    assert.equal(shouldShowReport({ ...done, skill_catalog: { semantic_ready: false } }), false);
    assert.equal(shouldShowReport({ ...done, completeness: { complete: false } }), false);
    assert.equal(shouldShowReport({ available: false, reason: 'summary_unavailable' }), false);
    assert.equal(shouldShowReport(null), false);
  });
});
