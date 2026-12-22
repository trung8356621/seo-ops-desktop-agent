'use strict';
/** Numbers of Market Research findings, checked by code. Values here are made up for each case. */
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../src/shared/claim-numbers');

const site = (id, clicks, impressions, extra = {}) => ({ site_id: id, domain: `web${id}.vn`, gsc: { available: true, performance: { total_12m: { clicks, impressions }, windows: { last_28: { current: { clicks: 10, impressions: 500 }, change: { clicks_pct: -50, impressions_pct: 12.5 } } } }, ...extra } });
const SITES = [site(1, 300, 10000), site(2, 100, 10000)];
const codes = (text, sites = SITES) => N.checkArithmetic(text, sites).issues.map((x) => [x.code, x.claimed, x.expected]);
const f = (statement, extra = {}) => ({ statement, claim_type: 'inference', ...extra });

test('CTR, totals and shares are recomputed for the same website and window', () => {
  assert.deepEqual(codes('Trong 12 tháng, web1.vn (300 lượt nhấp; 10.000 hiển thị; CTR 3,00%).'), []);
  assert.deepEqual(codes('Trong 12 tháng, web1.vn (300 lượt nhấp; 10.000 hiển thị; CTR 3,60%).'), [['number_wrong', '3,60%', '3,00%']]);
  assert.deepEqual(codes('Trong 12 tháng, toàn cụm 2 website đạt tổng 410 lượt nhấp.'), [['number_wrong', '410', '400']]);
  assert.deepEqual(codes('Trong 12 tháng, web1.vn chiếm 70% tổng lượt nhấp.'), [['number_wrong', '70%', '75%']]);
  assert.deepEqual(codes('Trong 12 tháng, web1.vn chiếm 75% tổng lượt nhấp.'), []);
});

test('growth is checked with its sign and window', () => {
  assert.deepEqual(codes('web1.vn giảm 50% lượt nhấp trong 28 ngày.'), []);
  assert.equal(codes('web1.vn giảm 40% lượt nhấp trong 28 ngày.').length, 1);
});

test('unclear website, window or a total over missing data is left alone', () => {
  assert.deepEqual(codes('Đối thủ của web1.vn có 900 lượt nhấp.'), []);
  assert.deepEqual(codes('Có 900 lượt nhấp từ nhóm truy vấn này.'), []);
  assert.deepEqual(codes('Trong 12 tháng, toàn cụm 2 website đạt tổng 410 lượt nhấp.', [SITES[0], { site_id: 2, domain: 'web2.vn', gsc: { available: false } }]), []);
});

test('ranges and denominators: an example outside the stated range, a CTR no click count can give', () => {
  assert.equal(codes('Các truy vấn ở vị trí 4–20: balo (pos 2,1), túi (pos 9).')[0][0], 'outside_range');
  assert.equal(codes('Truy vấn balo quà (pos 5; 100 hiển thị; CTR 2,55%) trên web1.vn.')[0][0], 'ctr_denominator');
  assert.deepEqual(codes('Truy vấn balo quà (pos 5; 100 hiển thị; CTR 3%) trên web1.vn.'), []);
});

test('only values the raw data settles are put into the text', () => {
  const text = 'Trong 12 tháng, web1.vn (300 lượt nhấp; 10.000 hiển thị; CTR 3,60%).';
  assert.equal(N.fixNumbers(text, N.checkArithmetic(text, SITES).issues), text.replace('3,60', '3,00'));
  const own = 'Trong 12 tháng, web1.vn (300 lượt nhấp; 10.000 hiển thị; CTR 3,60%).';
  const none = N.checkArithmetic(own, [{ site_id: 1, domain: 'web1.vn', gsc: { available: false } }]).issues;
  assert.equal(none.length, 1);
  assert.equal(N.fixNumbers(own, none), null, 'without session data it is a question for the Agent');
});

const report = (...texts) => new Map(texts.map((t, i) => [`s/f${i + 1}`, typeof t === 'string' ? f(t) : t]));
const NAMES = 'Nguồn tham khảo: Xưởng Alpha (alpha.vn), Xưởng Beta (beta.vn).';

test('supplier figures: same supplier, product and attribute contradict across the report', () => {
  const r = report(NAMES, 'Xưởng Alpha nhận túi canvas MOQ 200 cái.', 'Xưởng Alpha nhận túi canvas MOQ 50 cái.');
  const out = N.reviewNumbers(r, {});
  assert.deepEqual([...out.keys()], ['s/f2', 's/f3'], 'neither has a source: both are read again');
  assert.deepEqual([...N.reviewNumbers(r, { sourced: (k) => k === 's/f2' }).keys()], ['s/f3'], 'the one without a source');
  assert.deepEqual(N.linked(out).map((g) => [...g].sort()), [['s/f2', 's/f3']]);
});

test('no contradiction: other supplier, other product, overlapping range, two dated values, a gap', () => {
  const ok = (...t) => assert.equal(N.reviewNumbers(report(NAMES, ...t), {}).size, 0, t.join(' | '));
  ok('Xưởng Alpha nhận túi canvas MOQ 200 cái.', 'Xưởng Beta nhận túi canvas MOQ 50 cái.');
  ok('Xưởng Alpha nhận túi canvas MOQ 200 cái.', 'Xưởng Alpha nhận balo laptop MOQ 50 cái.');
  ok('Xưởng Alpha nhận túi canvas MOQ 200 cái.', 'Xưởng Alpha nhận túi canvas MOQ 100–300 cái.');
  ok('Cập nhật ngày 1/3/2026: Xưởng Alpha nhận túi canvas MOQ 200 cái.', 'Cập nhật ngày 1/9/2026: Xưởng Alpha nhận túi canvas MOQ 50 cái.');
  ok('Xưởng Alpha nhận túi canvas MOQ 200 cái.', f('Xưởng Alpha nhận túi canvas MOQ 50 cái.', { claim_type: 'missing_evidence' }));
});

test('a figure one finding dropped is signalled elsewhere, unless that finding has it in its own evidence', () => {
  const r = report('Giá quanh 17.350 đồng.', 'Có 200 mẫu.');
  const rejected = new Map([['17.350', 's/x'], ['200', 's/x']]);
  assert.deepEqual([...N.reviewNumbers(r, { rejected })].map(([k, x]) => [k, x[0].code]), [['s/f1', 'number_rejected']], '200 says too little to be the same figure');
  assert.equal(N.reviewNumbers(r, { rejected, sourced: () => true }).size, 0);
});
