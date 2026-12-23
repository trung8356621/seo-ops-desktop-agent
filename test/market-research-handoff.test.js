'use strict';

/**
 * Corrected and approved Market Research → what the Website Direction Agent reads. The payload is what the backend
 * wrote in MarketResearchTest::test_a_corrected_draft_is_approved_and_handed_to_website_direction_as_one_version
 * (MR_HANDOFF_OUT=<file>), not a hand-made one. No AI: the Agent turn is a stub that keeps what it was given.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../src/shared/claim-numbers');
const Q = require('../src/shared/claim-quality');
const QC = require('../src/main/market-research/quality');
const { Industry } = require('../src/main/adapters/seo-ops/industry');
const { WEBSITE_STRATEGY_CRITERIA } = require('../src/shared/website-strategy');
const { SOURCE_SITES } = require('./fixtures/market-research-source');

const compact = () => JSON.parse(JSON.stringify(require('./fixtures/market-research-handoff-compact.json')));
const findingsOf = (mr) => Object.entries(mr.sections).flatMap(([section, s]) => s.findings.map((f) => ({ ...f, section })));

/** Runs the real "generate group directions" path up to the Agent turn and returns the data the Agent gets. */
async function sentToAgent(marketResearch) {
  const context = { ...JSON.parse(JSON.stringify(require('./fixtures/industry-direction-live-b2b-bags.json'))), market_research: marketResearch, market_research_rules: marketResearch.consumer_rules };
  let turn = null;
  const weights = [35, 20, 20, 15, 10];
  const industry = new Industry({
    call: async (...args) => (args.some((a) => /direction-context/.test(String(a))) ? context : { drafts: args.find((a) => a && a.items).items }),
    runTask: async (t) => {
      turn = t;
      return { text: JSON.stringify({ directions: context.sites.map((s) => ({ site_id: s.site_id, direction: 'Định hướng thử.', criteria: WEBSITE_STRATEGY_CRITERIA.map((c, i) => ({ id: c.id, direction: 'Thử.', weight: weights[i] })) })) }) };
    },
  });
  const out = await industry.generateGroupDirectionsOnce({ key: 'k', provider: 'stub' });
  assert.equal(turn.workspaceFiles.length, 1);
  return { out, payload: JSON.parse(turn.workspaceFiles[0].content) };
}
const researchIn = (payload) => payload.market_research || (payload.payload && payload.payload.market_research) || (payload.input && payload.input.market_research);

test('the approved version reaches the Website Direction Agent word for word: 43 findings, 6 gaps apart', async () => {
  const mr = compact();
  const { out, payload } = await sentToAgent(mr);
  const got = researchIn(payload);
  assert.equal(out.market_research.snapshot_ref, mr.snapshot_ref);
  assert.deepEqual([got.snapshot_ref, got.content_hash, got.summary], [mr.snapshot_ref, mr.content_hash, mr.summary]);
  assert.deepEqual(got.sections, mr.sections);
  assert.equal(findingsOf(got).length, 43);
  assert.ok(findingsOf(got).every((f) => ['verified_fact', 'inference', 'assumption'].includes(f.claim_type)));
  assert.equal(got.evidence_gaps.items.length, 6);
  const ids = new Set(findingsOf(got).map((f) => `${f.section}/${f.key}`));
  assert.ok(got.evidence_gaps.items.every((g) => !ids.has(g.id)));
});

test('nothing in the approved version goes beyond its evidence, findings and summaries alike', () => {
  const mr = compact();
  assert.deepEqual([...Q.checkResult(mr)], []);
  const all = findingsOf(mr);
  for (const f of all) assert.deepEqual([N.costShares(f.statement), N.checkArithmetic(f.statement, SOURCE_SITES).issues], [[], []], f.key);
  assert.deepEqual(QC.unsupportedSentences(mr.summary, all, SOURCE_SITES).problems, []);
  for (const [k, s] of Object.entries(mr.sections)) assert.deepEqual(QC.unsupportedSentences(s.summary, s.findings, SOURCE_SITES).problems, [], k);
});

test('a superseded or unavailable snapshot is not handed over', async () => {
  assert.equal(researchIn((await sentToAgent({ ...compact(), superseded: true })).payload), undefined);
  assert.equal(researchIn((await sentToAgent({ available: false, consumer_rules: [] })).payload), undefined);
});
