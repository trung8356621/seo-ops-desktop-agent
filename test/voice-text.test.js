'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cases, sites } = require('./voice/commands-40.json');
const V = require('../src/shared/voice-text');
const { score } = require('./voice/score');

test('the rules read the 40 trap sentences as written', () => {
  assert.equal(cases.length, 40);
  for (const c of cases) {
    const u = V.understand(c.said, { sites }); const r = c.rules; const at = `câu ${c.id}: ${c.said}`;
    for (const k of ['numbers', 'ordinals', 'excluded', 'superseded', 'terms', 'lift']) if (r[k]) assert.deepEqual(u[k], r[k], `${at} (${k})`);
    if (r.constraints) assert.deepEqual([...u.constraints].sort(), [...r.constraints].sort(), at);
    if ('month' in r) assert.deepEqual(u.month && [u.month.month, u.month.year], r.month, at);
    if ('unclear' in r) assert.equal(u.unclear, r.unclear, at);
    if ('stop' in r) assert.equal(u.stop, r.stop, at);
    if (r.sites) assert.deepEqual(u.sites.map((s) => s.id), r.sites, at);
    if (r.site_candidates) assert.deepEqual(u.site_candidates.map((s) => s.id), r.site_candidates, at);
    if (r.read_back) assert.equal(V.readBack(u.numbers[0]), r.read_back, at);
    if (r.confirmation) {
      const p = r.pending && { ...r.pending, expires_at: r.pending.expired ? 999 : 2000 };
      assert.equal(V.confirmation(c.said, p, 1000), r.confirmation, at);
    }
  }
});

test('numbers: every value reads back to itself, tens said short, year is not five', () => {
  for (let n = 1; n <= 999; n += 1) assert.deepEqual(V.quantities(`giao ${V.numberWords(n)} bài`).numbers, [n], V.numberWords(n));
  const one = (t) => V.quantities(t).numbers;
  assert.deepEqual(one('hai mốt bài'), [21]);
  assert.deepEqual(one('băm lăm bài'), [35]);
  assert.deepEqual(one('ba chục bài'), [30]);
  assert.deepEqual(one('kế hoạch năm nay'), []);
  assert.deepEqual(V.quantities('tháng 2/2027').month, { month: 2, year: 2027 });
  assert.deepEqual(V.quantities('tháng mười hai năm 2026').month, { month: 12, year: 2026 });
  assert.deepEqual(V.quantities('tháng năm năm hai bảy').month, { month: 5, year: 2027 });
});

test('a description is no order, a question about unassigned articles sets no prohibition', () => {
  assert.deepEqual(V.prohibitions('Xem các bài chưa giao').constraints, []);
  assert.deepEqual(V.prohibitions('Đừng gửi bài nào lên WordPress').constraints, ['no_publish']);
  assert.deepEqual(V.prohibitions('Lập thử tháng 2').constraints, ['simulate_only']);
});

test('only the full phrase with the right number confirms', () => {
  const p = { verb: 'giao', number: 30, expires_at: 2000 };
  assert.equal(V.confirmation('Xác nhận giao ba mươi bài', p, 1000), 'ok');
  assert.equal(V.confirmation('Xác nhận giao 30 bài', p, 1000), 'ok');
  for (const t of ['ok', 'đồng ý', 'giao đi', 'xác nhận', 'xác nhận giao', 'giao ba mươi bài', 'đừng xác nhận giao ba mươi bài', 'xác nhận duyệt ba mươi bài', 'xác nhận giao mười ba bài à không ba mươi bài']) assert.notEqual(V.confirmation(t, p, 1000), 'ok', t);
});

test('the score catches a recogniser that loses a negation, a number or a name', () => {
  const perfect = cases.map((c) => ({ id: c.id, transcript: c.said, latency_ms: 700 }));
  const good = score(perfect);
  assert.equal(good.negation.rate, 1); assert.equal(good.numbers.rate, 1); assert.equal(good.entities.rate, 1); assert.equal(good.pass, true);
  const change = (id, transcript) => perfect.map((r) => (r.id === id ? { ...r, transcript } : r));
  const lost = score(change(1, 'giao cho ai hết'));
  assert.equal(lost.pass, false); assert.deepEqual(lost.negation.wrong, [1]);
  assert.deepEqual(score(change(7, 'mỗi người mười ba bài')).numbers.wrong, [7]);
  assert.deepEqual(score(change(18, 'xem máy hợp tác')).entities.wrong, [18]);
  const partial = score(perfect.slice(0, 10));
  assert.equal(partial.pass, false); assert.equal(partial.missing.length, 30);
});

test('typed without accents, a prohibition still counts and numbers stay right', () => {
  const c = (t) => V.prohibitions(t).constraints;
  assert.deepEqual(c('chua giao cho ai'), ['no_assign']);
  assert.deepEqual(c('dung giao bai nao het'), ['no_assign']);
  assert.deepEqual(c('khong dang bai len wordpress'), ['no_publish']);
  assert.deepEqual(c('khoan duyet nhe'), ['no_approve']);
  assert.deepEqual(c('lap thu thang 2'), ['simulate_only']);
  assert.deepEqual(c('xem cac bai chua giao'), []);
  assert.equal(V.prohibitions('khong phai la khong giao').unclear, true);
  assert.deepEqual(V.quantities('moi nguoi ba muoi bai').numbers, [30]);
  assert.deepEqual(V.quantities('moi nguoi muoi lam bai').numbers, [15]);
  assert.deepEqual(V.quantities('moi nguoi muoi ba bai').numbers, [13]);
  assert.deepEqual(V.quantities('ke hoach thang sau').numbers, []);
  assert.equal(V.quantities('ke hoach thang sau').month, null);
  assert.deepEqual(V.quantities('thang 2 nam 2027').month, { month: 2, year: 2027 });
  assert.equal(V.isStop('dung lai'), true);
  assert.deepEqual(V.prohibitions('dung lai').constraints, []);
});

test('"thứ nhất" and "đầu tiên" are the first', () => {
  assert.deepEqual(V.quantities('mở website thứ nhất').ordinals, [1]);
  assert.deepEqual(V.quantities('mở website đầu tiên').ordinals, [1]);
});
