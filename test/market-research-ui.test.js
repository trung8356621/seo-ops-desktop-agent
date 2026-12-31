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

test('older plain statements are cut into paragraphs and lists without losing a word; Markdown stays as written', async () => {
  const R = require('../src/shared/readable-text');
  const { findingsOf } = await load('model.mjs');
  assert.equal(R.readableMarkdown('Cần chốt: (1) một; (2) hai; và (3) ba.'), 'Cần chốt:\n\n1. một\n2. hai\n3. ba.');
  assert.equal(R.readableMarkdown('Một câu (1) thôi.'), 'Một câu (1) thôi.');
  assert.equal(R.readableMarkdown('Tập trung rất lệch: a.vn chiếm 91,8% (50.889) và 92,4% (2.823), theo sau là b.vn (2.291 nhấp; 69 hiển thị), c.vn (913) và d.vn (58).'),
    'Tập trung rất lệch:\n\n- a.vn chiếm 91,8% (50.889) và 92,4% (2.823)\n- theo sau là b.vn (2.291 nhấp; 69 hiển thị)\n- c.vn (913)\n- d.vn (58).');
  assert.equal(R.readableMarkdown('Giá tại TP. HCM là 5.585đ. Chưa gồm thuế.'), 'Giá tại TP. HCM là 5.585đ. Chưa gồm thuế.');
  const md = 'Kết luận.\n\n- **a.vn** đạt 5 nhấp.\n- **b.vn** đạt 3 nhấp.';
  assert.equal(R.readableMarkdown(md), md);
  assert.equal(R.plainText(md), 'Kết luận.\n\na.vn đạt 5 nhấp.\nb.vn đạt 3 nhấp.');
  const words = (t) => (t.replace(/^\d+\. /gm, '').replace(/\(\d\)\s/g, '').match(/[\p{L}\d]+/gu) || []).filter((w) => w !== 'và').join(' ');
  for (const f of findingsOf(report())) assert.equal(words(R.readableMarkdown(f.statement)), words(f.statement), f.uid);
});

test('the Web research tab cuts and shows text like the Desktop app', async (t) => {
  const file = path.join(__dirname, '..', '..', 'addons', 'content-projects', 'resources', 'js', 'planning', 'readable-text.mjs');
  if (!fs.existsSync(file)) return t.skip('the addons checkout is not here');
  const web = await import(pathToFileURL(file).href);
  const R = require('../src/shared/readable-text');
  const { findingsOf } = await load('model.mjs');
  const md = 'Kết luận.\n\n- **a.vn** đạt 5 nhấp.';
  for (const s of [md, 'Cần chốt: (1) một; (2) hai; và (3) ba.', ...findingsOf(report()).map((f) => f.statement)]) {
    assert.equal(web.readableMarkdown(s), R.readableMarkdown(s));
    assert.equal(web.plainText(s), R.plainText(s));
  }
});

test('a finding written in Markdown: same title, same claim signals and same numbers as its plain text', async () => {
  const R = require('../src/shared/readable-text');
  const Q = require('../src/shared/claim-quality');
  const C = require('../src/main/market-research/contract');
  const { findingsOf } = await load('model.mjs');
  const { titleOf } = await load('findingTitle.mjs');
  assert.equal(titleOf('**a.vn** dẫn đầu nhóm.\n\n- **a.vn** đạt 5 nhấp.'), titleOf('a.vn dẫn đầu nhóm. a.vn đạt 5 nhấp.'));
  for (const f of findingsOf(report())) {
    const md = R.readableMarkdown(f.statement).replace(/\b((?:[a-z0-9-]+\.)+test)\b/g, '**$1**');
    const flags = (statement) => Q.checkClaim({ section: f.section, statement, claim_type: f.claim, confidence: f.confidence, evidence_refs: [] }, Q.contextOf(null));
    assert.deepEqual(flags(md), flags(f.statement), f.uid);
    assert.deepEqual(C.metricNumbers(md.replace(/^\d+\. /gm, '')), C.metricNumbers(f.statement), f.uid);
  }
});

test('text for people: every prompt that asks for it carries the Markdown rule, and the screens show Markdown', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  for (const p of ['src/main/market-research/service.js', 'src/main/market-research/quality.js', 'src/main/market-research/review.js', 'src/main/skill-runtime/ai-run.js']) assert.match(read(p), /\$\{MARKDOWN_RULE\}/, p);
  for (const p of ['ResearchFindings', 'ResearchOpinion', 'ResearchReview']) {
    const src = read(`src/renderer/views/prepare/v2/${p}.jsx`);
    assert.match(src, /<Readable text=/, p);
    assert.doesNotMatch(src, />\{(?:\w+\.)*(?:statement|reasoning|objection)\}<\/(?:p|div|dd|span|li)>/, `${p} shows agent text as one block`);
  }
});

test('one level of detail, technical facts on demand, the user\'s own provider guard, no hardcoded counts', () => {
  const files = ['Research.jsx', 'ResearchFindings.jsx', 'ResearchSources.jsx', 'ResearchReview.jsx', 'ResearchRuns.jsx', 'researchUi.jsx', 'ResearchOpinion.jsx', 'ResearchTools.jsx'];
  for (const f of files) { assert.doesNotMatch(src(f), /\b(49|6 website|302)\b/, f); assert.doesNotMatch(src(f), /ActionPanel|ClaimTabs/, f); }
  assert.match(src('ResearchSources.jsx'), /<DataTab key=\{siteId\}/, 'the existing import is reused');
  assert.match(src('ResearchSources.jsx'), /testId="sources-tech"/);
  assert.match(src('ResearchRuns.jsx'), /disabled=\{!!why \|\| !!act\.busy\} data-p2-primary="research-start"/);
  assert.match(src('researchUi.jsx'), /skipFindings\(st\.ref, uids, \{ seen \}\)/, 'the version the user saw goes with a skip');
});

test('titles: an existing title wins; otherwise the words of the finding itself, short and never invented', async () => {
  const { findingTitle, titleOf } = await load('findingTitle.mjs');
  const { findingsOf } = await load('model.mjs');
  assert.equal(findingTitle({ title: 'Tiêu đề có sẵn', statement: 'Nội dung khác.' }), 'Tiêu đề có sẵn');
  const words = (t) => t.toLowerCase().replace(/[….,;:()“”"']/g, ' ').split(/\s+/).filter(Boolean);
  for (const f of findingsOf(report())) {
    assert.ok(f.title.length >= 12 && f.title.length <= 90, `${f.uid}: ${f.title}`);
    const own = new Set(words(f.statement));
    for (const w of words(f.title)) assert.ok(own.has(w), `${f.uid}: "${w}" is not in the finding`);
  }
  assert.equal(titleOf(''), titleOf(null));
});

test('opinion of a finding: saved objection, running, result waiting, kept, outdated; agreement counts for its version only', async () => {
  const { opinionOf, opinionGroups, dependentsOn, approvedWay } = await load('researchModel.mjs');
  const f = { uid: 's/a', revision: 2, refs: [] };
  const audit = (x = {}) => ({ id: 'au1', finding: 's/a', objection: 'x', verdict: 'revised', at: '2026-12-31T01:00:00Z', base: { revision: 2 }, applied: false, ...x });
  const q = { finding: 's/a', objection: 'x' };
  assert.equal(opinionOf(f, { review_decisions: [{ finding: 's/a', decision: 'keep', revision: 1 }] }, null).agreed, null);
  assert.ok(opinionOf(f, { review_decisions: [{ finding: 's/a', decision: 'keep', revision: 2 }] }, null).agreed);
  assert.equal(opinionOf(f, {}, { queue: [q], running: { kind: 'audit' }, batches: [{ status: 'running', items: ['s/b'] }] }).running, false, 'another finding is being verified');
  assert.equal(opinionOf(f, {}, { queue: [q], running: { kind: 'audit' }, batches: [{ status: 'running', items: ['s/a'] }] }).running, true);
  assert.equal(opinionOf(f, {}, { audits: [audit()] }).open, true);
  assert.equal(opinionOf(f, {}, { audits: [audit({ base: { revision: 1 } })] }).stale, true);
  assert.equal(opinionOf(f, {}, { audits: [audit({ applied: true, base: { revision: 1 } })] }).stale, false);
  assert.equal(opinionOf(f, { review_decisions: [{ finding: 's/a', decision: 'keep', revision: 2, audit_ref: 'au1' }] }, { audits: [audit()] }).kept, true);
  assert.equal(opinionOf(f, {}, { audits: [audit({ kind: 'quality' })] }).result, null, 'automatic checks are not answers to the user');
  const g = opinionGroups([f], {}, { queue: [], audits: [audit()] });
  assert.deepEqual([g.objected.size, g.result.size, g.agreed.size], [0, 1, 0]);
  assert.deepEqual(dependentsOn(f, [f, { uid: 's/b', refs: ['s/a'] }, { uid: 's/c', refs: ['SRC1'] }]).map((x) => x.uid), ['s/b']);
  const used = { session: { status: 'approved' }, snapshot: { snapshot_ref: 'S2' } };
  const way = (r, s = used) => approvedWay(s, { research: r }).kind;
  assert.equal(way({ current_snapshot: { snapshot_ref: 'S2' } }), 'revise');
  assert.equal(way({ current_snapshot: { snapshot_ref: 'S2' }, open_session: { status: 'review', session_ref: 'm' } }), 'draft');
  assert.equal(way({ current_snapshot: { snapshot_ref: 'S2' }, open_session: { status: 'researching' } }), 'busy');
  assert.equal(way({ current_snapshot: { snapshot_ref: 'S3' } }), 'old');
  const up = { audits: [audit({ verdict: 'upheld' })] };
  assert.equal(opinionOf(f, { session: { status: 'review' } }, up).open, true);
  assert.equal(opinionOf(f, { session: { status: 'approved' } }, up).open, false, 'an upheld approved finding leaves nothing to decide');
});

test('tool tags: a connected tool without data is not evidence; data first, one tag per tool', async () => {
  const { toolState, toolTags, dataState } = await load('researchModel.mjs');
  const tool = (id, x = {}) => ({ id, name: id, connection: null, import: null, document: false, capabilities: ['k'], evidence: {}, files: {}, ...x });
  const on = { configured: true, active: true, tags: {} };
  assert.equal(toolState(tool('a', { connection: on }), 'k').state, 'connected');
  assert.equal(toolState(tool('a', { connection: on, evidence: { k: 2 } }), 'k').state, 'data');
  assert.equal(toolState(tool('a', { connection: { ...on, tags: { k: { state: 'failed' } } } }), 'k').state, 'failed');
  assert.equal(toolState(tool('a', { connection: { configured: true, active: false } }), 'k').state, 'off');
  assert.equal(toolState(tool('a', { import: { types: [] }, files: { k: 1 } }), 'k').state, 'files');
  assert.equal(toolState(tool('a'), 'k').state, 'none');
  assert.equal(toolState(tool('a'), 'k', true).state, 'unknown', 'an unreadable server is not "not connected"');
  const src2 = { tools: [tool('x'), tool('y', { evidence: { k: 1 } })], by_capability: { k: ['x', 'y'], j: ['x'] }, unknown: false };
  assert.deepEqual(toolTags(src2, ['k', 'j']).map((t) => t.id), ['y', 'x']);
  const f = { uid: 's/a' };
  assert.equal(dataState(f, {}).ready, false);
  assert.equal(dataState(f, { sufficiency: { 's/a': { linked_context: 1 } } }).ready, true);
  assert.equal(dataState(f, { known: false }).known, false);
});

test('decisions say where they are stored, and withdrawing never claims to delete evidence', () => {
  const op = src('ResearchOpinion.jsx');
  assert.doesNotMatch(op, /openRevision|Mở bản nháp để phản biện/, 'no draft to open before objecting');
  assert.match(op, /Báo cáo đang dùng chưa đổi/);
  assert.match(op, /Phản biện lưu trên máy này/); assert.match(op, /chưa gửi lên SEO-OPS/);
  assert.match(op, /Nội dung gốc, bằng chứng và lịch sử vẫn được lưu/);
  assert.match(op, /auditAgain\(st\.ref, \{ providerId: ctx\.provider, findings: \[f\.uid\] \}\)/, 'only the finding on screen');
  assert.doesNotMatch(src('ResearchTools.jsx'), /Ahrefs|Semrush|Keyword Planner/, 'tools come from the catalogue');
});
