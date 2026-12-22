'use strict';
/**
 * The 49-finding draft with its original figures and the GSC snapshot it was written from (names replaced).
 * market-research-49-findings.json altered every figure of the GSC findings on purpose (×0.83, shifted decimals), so its
 * totals, shares, "MOQ 167–250" and "166.001" contradict each other: good for testing the number rules, useless for
 * judging the report. A canary that judges the report uses THIS module.
 */
const FIXTURE = require('./market-research-49-findings.json');
const SOURCE = require('./market-research-49-source.json');
const clone = (v) => JSON.parse(JSON.stringify(v));

function sourceFixture() {
  const out = clone(FIXTURE);
  out.note = SOURCE.note;
  const gaps = new Map((out.session.gaps || []).map((g) => [g.id, g]));
  for (const [section, v] of Object.entries(out.session.result.sections)) for (const f of v.findings) {
    const text = SOURCE.statements[`${section}/${f.key}`];
    if (!text) continue;
    f.statement = text;
    if (gaps.has(`${section}/${f.key}`)) gaps.get(`${section}/${f.key}`).statement = text;
  }
  return out;
}
module.exports = { sourceFixture, SOURCE_SITES: SOURCE.sites, GSC_WINDOW: SOURCE.gsc_window };
