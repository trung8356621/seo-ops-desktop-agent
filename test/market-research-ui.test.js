'use strict';
// Nghiên cứu thị trường (2026-12-31): numbers, chart, conclusions, changes and run steps come from the report itself.
// Data: the sanitized 49-finding report with its original figures.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { sourceFixture } = require('./fixtures/market-research-source.js');

const V2 = path.join(__dirname, '..', 'src', 'renderer', 'views', 'prepare', 'v2');
const load = (f) => import(pathToFileURL(path.join(V2, f)).href);
const src = (f) => fs.readFileSync(path.join(V2, f), 'utf8');
const report = () => { const f = sourceFixture(); const s = f.session || f; return { session: { session_ref: 'mrs_1', status: 'review' }, result: s.result, gaps: s.gaps || [] }; };

test('the chart adds up to the report: every part, every claim type, nothing invented', async () => {
  const { sectionBars, SECTIONS } = await load('researchModel.mjs');
  const { findingsOf, claimStats } = await load('model.mjs');
  const f = findingsOf(report());
  const { rows, max } = sectionBars(f);
  assert.equal(rows.length, SECTIONS.length);
  assert.equal(rows.reduce((n, r) => n + r.total, 0), f.length);
  const by = claimStats(f).by;
  for (const k of Object.keys(by)) assert.equal(rows.reduce((n, r) => n + r.by[k], 0), by[k], k);
  assert.equal(max, Math.max(...rows.map((r) => r.total)));
  assert.equal(sectionBars(f.filter((x) => x.section === 'seasonality')).rows.length, 1, 'a part without findings is left out');
  assert.deepEqual(sectionBars([]), { rows: [], max: 1 });
});

test('key conclusions: implications then opportunities, most certain first, never missing evidence', async () => {
  const { keyConclusions } = await load('researchModel.mjs');
  const { findingsOf } = await load('model.mjs');
  const f = findingsOf(report());
  const keys = keyConclusions(f, 5);
  assert.deepEqual(keys.map((x) => x.section), ['business_implications', 'business_implications', 'business_implications', 'opportunities', 'opportunities']);
  assert.ok(keys.every((x) => x.confidence === 'high'));
  assert.equal(new Set(keys.map((x) => x.uid)).size, 5);
  const poor = f.filter((x) => !['business_implications', 'opportunities'].includes(x.section));
  assert.equal(keyConclusions(poor, 5).length, 5, 'other parts fill in');
  assert.ok(keyConclusions(f, 100).every((x) => x.claim !== 'missing_evidence'));
  assert.deepEqual(keyConclusions(f.filter((x) => x.claim === 'missing_evidence')), []);
});

test('evidence of a finding: report sources with kind, address and date; other findings open in place', async () => {
  const { evidenceOf, sourceGroups } = await load('researchModel.mjs');
  const { findingsOf } = await load('model.mjs');
  const s = report();
  const f = findingsOf(s);
  const opp = f.find((x) => x.key === 'opp_decree_08_green_packaging_transition');
  const ev = evidenceOf(opp, s);
  assert.equal(ev.length, opp.refs.length);
  assert.equal(ev.find((e) => e.type === 'finding').uid, 'market_demand/decree_08_plastic_ban_demand_driver');
  assert.equal(ev.find((e) => e.type === 'gsc').kind, 'Search Console');
  assert.equal(evidenceOf({ refs: ['WEB-gone'] }, s)[0].type, 'unknown', 'a reference the report no longer has is said so');
  const groups = sourceGroups(s);
  assert.equal(groups.reduce((n, g) => n + g.items.length, 0), s.result.sources.length);
  assert.ok(groups.every((g) => g.used <= g.items.length));
});

test('changes against the report in use: wording and claim type are listed, confidence only is counted', async () => {
  const { reportChanges } = await load('researchModel.mjs');
  const from = { statement: 'A', claim_type: 'inference', confidence: 'high' };
  const c = reportChanges({ base: { snapshot_ref: 's1', version: 1 }, sections: {
    opportunities: { added: [{ key: 'n', statement: 'Mới', claim_type: 'inference' }], removed: [], changed: [
      { key: 'w', fields: ['statement'], evidence: 'same', from, to: { ...from, statement: 'B' } },
      { key: 't', fields: ['claim_type'], evidence: 'weakened', from, to: { ...from, claim_type: 'assumption' } },
      { key: 'c', fields: ['confidence'], evidence: 'same', from, to: { ...from, confidence: 'low' } }] },
    seasonality: { added: [], removed: [{ key: 'r', statement: 'Cũ', claim_type: 'assumption' }], changed: [] } } });
  assert.deepEqual([c.added.length, c.changed.length, c.removed.length, c.minor, c.total], [1, 2, 1, 1, 4]);
  assert.equal(c.changed[0].uid, 'opportunities/w');
  assert.equal(reportChanges(null), null, 'first report: nothing to compare with');
  assert.equal(reportChanges({ base: {}, summary: {} }), null, 'an unknown shape never reads as "no change"');
});

test('which report: the approved one is in use, a newer draft waits, an approved one that was replaced is old', async () => {
  const { reportRole, snapshotSession } = await load('researchModel.mjs');
  const { findingsOf, missingByCapability } = await load('model.mjs');
  const at = (status, snapshot = null) => ({ ...report(), session: { status }, snapshot });
  assert.equal(reportRole(at('review')), 'waiting');
  assert.equal(reportRole(at('approved', { snapshot_ref: 'a', current: true }), { snapshot_ref: 'a' }), 'used');
  assert.equal(reportRole(at('approved', { snapshot_ref: 'a' }), { snapshot_ref: 'b' }), 'old');
  assert.equal(reportRole(at('rejected')), 'closed');
  assert.equal(reportRole({ session: { status: 'researching' } }), 'running');
  const s = snapshotSession({ snapshot: { snapshot_ref: 'a', approved_at: '2026-12-23T00:00:00Z', content: report().result } });
  assert.equal(findingsOf(s).length, 49);
  assert.equal(s.snapshot.content, undefined);
  assert.ok(missingByCapability(s).size > 0, 'an approved report still says what it lacks');
  assert.equal(snapshotSession({ snapshot: { snapshot_ref: 'a' } }), null);
});

test('a run: named steps, retry counts as running, a run cut off by closing the app is not "running"', async () => {
  const { runView, runReason } = await load('researchModel.mjs');
  const steps = [{ id: 'discover', label: 'x', status: 'done' }, { id: 'research', label: 'x', status: 'retry', detail: 'lần 2' }, { id: 'submit', label: 'x', status: 'pending' }];
  const live = runView({ running: true, status: 'running', steps, started_at: 't' });
  assert.equal(live.now.id, 'research');
  assert.equal(live.done, 1);
  assert.equal(live.error, null);
  const cut = runView({ running: false, status: 'running', steps });
  assert.equal(cut.state, 'failed');
  assert.match(cut.error, /dừng giữa chừng/);
  assert.equal(runView({ running: false, status: 'failed', steps, error: { message: 'Hết hạn mức' } }).error, 'Hết hạn mức');
  assert.equal(runView({ running: false, status: 'cancelled', steps }).error, null);
  assert.equal(runView(null), null);
  assert.match(runReason('Agent: hết quota provider (RESOURCE_EXHAUSTED)'), /hết hạn mức.*Provider khác/);
  assert.match(runReason(cut.error), /đóng khi Agent đang chạy/);
  assert.match(runReason('Sign in to the native runtime first.'), /chưa đăng nhập/);
  assert.equal(runReason('lỗi lạ'), null, 'an unknown cause is never explained by a guess');
});

test('long statements: numbered points become a list without losing a word', async () => {
  const { statementParts } = await load('researchModel.mjs');
  const { findingsOf } = await load('model.mjs');
  const p = statementParts('Cần chốt: (1) một; (2) hai; và (3) ba.');
  assert.deepEqual(p, { lead: 'Cần chốt:', points: ['một', 'hai', 'ba.'] });
  assert.deepEqual(statementParts('Một câu (1) thôi.').points, []);
  const words = (t) => t.replace(/\(\d+\)|[;,]|(^|\s)và(?=\s|$)/g, ' ').split(/\s+/).filter(Boolean).join(' ');
  for (const f of findingsOf(report())) { const s = statementParts(f.statement); assert.equal(words([s.lead, ...s.points].join(' ')), words(f.statement), f.uid); }
});

test('one level of detail, technical facts on demand, the user\'s own provider guard, no hardcoded counts', () => {
  const files = ['Research.jsx', 'ResearchFindings.jsx', 'ResearchSources.jsx', 'ResearchReview.jsx', 'ResearchRuns.jsx', 'researchUi.jsx'];
  for (const f of files) { assert.doesNotMatch(src(f), /\b(49|6 website|302)\b/, f); assert.doesNotMatch(src(f), /ActionPanel|ClaimTabs/, f); }
  assert.match(src('ResearchSources.jsx'), /<DataTab key=\{siteId\}/, 'the existing import is reused');
  assert.match(src('ResearchSources.jsx'), /testId="sources-tech"/);
  assert.match(src('ResearchRuns.jsx'), /disabled=\{!!why \|\| !!act\.busy\} data-p2-primary="research-start"/);
  assert.match(src('researchUi.jsx'), /skipFindings\(st\.ref, uids, \{ seen \}\)/, 'the version the user saw goes with a skip');
});
