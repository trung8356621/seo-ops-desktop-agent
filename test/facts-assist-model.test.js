'use strict';
// Assisted business facts, what a person does with the proposals and the record that follows. Pure part, no window.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/views/prepare/v2/factsAssistModel.mjs')).href);

const KINDS = [{ key: 'experience', label: 'Kinh nghiệm' }, { key: 'moq', label: 'Số lượng đặt tối thiểu' }, { key: 'address', label: 'Địa chỉ', many: true }];
const opt = (value) => ({ key: value, value, writings: [value], refs: ['e1'], site_ids: [1], places: 1 });
const item = (id, kind, values, more = {}) => ({ id, kind, condition: '', conditionFound: true, near: [], site_ids: [], state: values.length > 1 ? 'choose' : 'confirm', change: 'new', options: values.map(opt), ...more });
const ITEMS = [item('experience|', 'experience', ['hơn 10 năm', 'hơn 20 năm']), item('moq|', 'moq', ['300 sản phẩm']), item('address|a', 'address', ['46 Đường Số 3'], { near: ['46/1 Đường Số 3'] })];
const B = { key: 'k', version: 2, name: 'X', site_ids: [1, 2], facts: [
  { id: 'f_1', kind: 'experience', value: 'hơn 10 năm', condition: '', site_ids: [], mode: 'default', status: 'confirmed' },
  { id: 'f_2', kind: 'moq', value: '100 sản phẩm', condition: '', site_ids: [2], mode: 'default', status: 'confirmed' }] };

test('nothing is ticked before a person does it; contradicting values are not even filled in', async () => {
  const m = await load();
  const rows = m.rowsOf(ITEMS);
  assert.deepEqual(rows.map((r) => [r.value, r.on]), [['', false], ['300 sản phẩm', false], ['46 Đường Số 3', false]]);
  assert.equal(m.chosen(rows).length, 0);
  assert.deepEqual([...ITEMS, item('moq|x', 'moq', ['50 cái'], { condition: 'túi canvas' })].map(m.plain), [false, true, false, false], 'one click never takes a contradiction, a look-alike address or a special case');
});

test('only ticked lines enter a new record, confirmed; skipped and untouched ones do not', async () => {
  const m = await load();
  const rows = m.rowsOf(ITEMS);
  const kept = { [rows[0].id]: m.pick(rows[0], ITEMS[0].options[1]), [rows[1].id]: { ...rows[1], on: true, skipped: true } };
  const now = m.rowsOf(ITEMS, kept);
  const body = m.saveBody({ business: null, rows: now, items: ITEMS, kinds: KINDS, name: 'Xưởng', siteIds: [1, 2] });
  assert.deepEqual(body.facts.map((f) => [f.kind, f.value, f.status]), [['experience', 'hơn 20 năm', 'confirmed']]);
  assert.deepEqual([body.name, body.site_ids], ['Xưởng', [1, 2]]);
  assert.deepEqual(m.handled(now), ['experience|', 'moq|']);
});

test('in an existing record a ticked line replaces its own case only', async () => {
  const m = await load();
  const rows = m.rowsOf(ITEMS);
  const on = [m.pick(rows[0], ITEMS[0].options[1]), { ...rows[1], on: true }, rows[2]];
  const body = m.saveBody({ business: B, rows: on, items: ITEMS, kinds: KINDS, name: 'X', siteIds: [1, 2] });
  assert.deepEqual(body.facts.map((f) => [f.kind, f.value, f.site_ids.join(), f.status]), [['experience', 'hơn 20 năm', '', 'confirmed'], ['moq', '100 sản phẩm', '2', 'confirmed'], ['moq', '300 sản phẩm', '', 'confirmed']]);
  assert.equal(body.facts[0].id, 'f_1');
});

test('a second value needs its own case; a figure needs a number; a new record needs a name', async () => {
  const m = await load();
  const rows = m.rowsOf(ITEMS);
  const first = m.pick(rows[0], ITEMS[0].options[0]);
  const extra = m.split(ITEMS[0], ITEMS[0].options[1], {});
  assert.equal(extra.id, 'experience|#2');
  assert.match(m.problem([first, extra], ITEMS, KINDS, 'X'), /điều kiện hoặc chọn website/);
  assert.equal(m.problem([first, { ...extra, condition: 'đội thợ chính' }], ITEMS, KINDS, 'X'), null);
  assert.match(m.problem([{ ...rows[1], on: true, value: 'ít' }], ITEMS, KINDS, 'X'), /ghi số/);
  assert.match(m.problem([first], ITEMS, KINDS, ' '), /tên doanh nghiệp/);
});

test('websites: only two kinds of match tick a website; a bound one stays with its business', async () => {
  const m = await load();
  const web = { sites: [1, 2, 3, 4].map((id) => ({ site_id: id, domain: `s${id}` })), groups: [{ sites: [
    { site_id: 1, strong: true, reasons: [{ type: 'email', value: 'a' }, { type: 'phone', value: '1' }] },
    { site_id: 2, strong: true, reasons: [{ type: 'email', value: 'a' }, { type: 'phone', value: '1' }] },
    { site_id: 3, strong: false, reasons: [{ type: 'name', value: 'x' }] }] }] };
  assert.deepEqual(m.websiteChoices(web).suggested, [1, 2]);
  assert.deepEqual(m.websiteChoices(web, { 1: 'Y' }).suggested, [2]);
  assert.equal(m.websiteChoices(web).rows.find((r) => r.site_id === 4).why, '');
});

test('the run survives leaving the screen; a stop is no error', async () => {
  const m = await load();
  let end;
  let hear;
  const api = { onEvent: (f) => { hear = f; }, industry: { analyzeFacts: () => new Promise((ok, no) => { end = { ok, no }; }), cancelFactsAnalysis: async () => { end.no(new Error('stopped')); } } };
  const run = m.createFactsRun({ api, unwrap: (p) => p });
  const go = run.start({ slot: '' });
  hear({ type: 'facts.progress', message: 'Đang đọc' });
  assert.equal(run.current().text, 'Đang đọc');
  assert.equal(await run.start({ slot: 'k' }), null, 'one at a time');
  await run.cancel();
  assert.equal(await go, null);
  assert.equal(run.current().status, 'cancelled');
  const bad = run.start({ slot: '' });
  end.no(new Error('hỏng'));
  await bad;
  assert.deepEqual([run.current().status, run.current().error], ['error', 'hỏng']);
});
