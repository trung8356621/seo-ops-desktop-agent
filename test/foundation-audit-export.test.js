'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { workbookBuffer, sections, flattenKeywordResults } = require('../src/main/adapters/seo-ops/foundation-audit-export');

test('Audit Export builds an Excel workbook with every required section', () => {
  const payload = {
    summary: { run_ref: 'fnd_1' }, industry_context: { key: 'bags' }, master_strategy: { version: 2 },
    skill_catalog: { nodes: [{ id: 'n1', name: 'Node' }] }, canonical_tags: { tags: [{ id: 1, label: 'Tag' }] },
    semantic_groups: { groups: [{ ref: 'cg:1', members: ['keyword:1'] }] },
    keyword_results: [{ batch_no: 1, provider: 'google-antigravity', phrase: 'may balo', ref: 'keyword:1', group_ref: 'cg:1', mapping_source: 'group', skill_mapping: { skill_node_id: 'n1', catalog_topic_id: 'ct1' } }],
    review_proposals: [{ ledger_id: 1, state: 'evaluated' }], skill_map_preview: { available: true },
    skill_map_official: { available: false }, skill_map_metrics: { available: true },
  };
  const out = workbookBuffer(sections(payload), new Date('2026-12-13T00:00:00Z'));
  assert.equal(out.subarray(0, 2).toString(), 'PK');
  const ascii = out.toString('latin1');
  assert.match(ascii, /xl\/workbook\.xml/);
  assert.equal(Object.keys(sections(payload)).length, 11);
  assert.equal(flattenKeywordResults(payload.keyword_results)[0].catalog_topic_id, 'ct1');
  assert.equal(flattenKeywordResults(payload.keyword_results)[0].phrase, 'may balo');
  assert.equal(flattenKeywordResults(payload.keyword_results)[0].group_ref, 'cg:1');
  assert.equal(flattenKeywordResults(payload.keyword_results)[0].mapping_source, 'group');
  assert.equal(flattenKeywordResults(payload.keyword_results)[0].provider, 'google-antigravity');
});

test('Manager Review exposes one read-only Excel + JSON Audit Export action', () => {
  const view = fs.readFileSync(path.join(__dirname, '../src/renderer/views/FoundationView.jsx'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '../src/main/preload.js'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  assert.match(view, /data-act="export-audit"/);
  assert.match(view, /Export Audit \(Excel \+ JSON\)/);
  assert.match(preload, /auditExport:.*fnd:audit-export/);
  assert.match(main, /F\(\)\.auditExport/);
  assert.doesNotMatch(main, /fnd:audit-export[\s\S]{0,500}(Provider|apply\()/);
});
