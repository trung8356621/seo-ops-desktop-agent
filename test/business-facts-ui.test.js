'use strict';
// Business facts on the Prepare overview: the draft of a person, the numbers and the scan. Pure part, no window.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Industry } = require('../src/main/adapters/seo-ops/industry');
const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/views/prepare/v2/factsModel.mjs')).href);

const B = { key: 'x', version: 3, name: 'X', site_ids: [1, 2], facts: [
  { id: 'f_1', kind: 'moq', value: '300 sản phẩm', condition: '', site_ids: [], mode: 'default', status: 'confirmed', confirmed_by_name: 'A' },
  { id: 'f_2', kind: 'moq', value: '100 sản phẩm', condition: '', site_ids: [2], mode: 'default', status: 'confirmed' }] };

test('a changed fact loses its confirmation; confirming, removing and an empty line do what they say', async () => {
  const m = await load();
  const d = m.draftOf(B);
  assert.equal(m.changed(d, B), false);
  const e = m.setFact(d, d.facts[0].uid, { value: '200 sản phẩm' });
  assert.deepEqual([e.facts[0].status, e.facts[0].confirmed_by_name, e.facts[1].status, m.changed(e, B)], ['pending', null, 'confirmed', true]);
  assert.equal(m.setFact(e, e.facts[0].uid, { status: 'confirmed' }).facts[0].status, 'confirmed');
  const locked = m.setFact(m.setFact(d, d.facts[1].uid, { condition: 'đơn lặp lại' }), d.facts[1].uid, { mode: 'locked' }).facts[1];
  assert.deepEqual([locked.condition, locked.site_ids, locked.status], ['', [], 'pending']);
  assert.equal(m.addFact(d, 'warranty').facts[2].status, 'pending', 'a value copied from the articles is never confirmed by that');
  assert.equal(m.changed(m.addFact(d, 'warranty'), B), false, 'an empty line is nothing');
  assert.deepEqual([m.payloadOf(d).expected_version, m.payloadOf(d).facts.length, 'uid' in m.payloadOf(d).facts[0]], [3, 2, false]);
});

test('an exception of a website goes with the website, it never becomes a general value', async () => {
  const m = await load();
  const d = m.toggleSite(m.draftOf(B), 2);
  assert.deepEqual([d.site_ids, d.facts.map((f) => f.id)], [[1], ['f_1']]);
  assert.deepEqual(m.toggleSite(d, 2).site_ids, [1, 2]);
});

test('numbers: unknown is not zero; what is missing counts as to confirm', async () => {
  const m = await load();
  assert.deepEqual([m.warned({ checked: 0, red: 0, yellow: 0 }), m.warned({ checked: 5, red: 1, yellow: 2 }), m.warned({ checked: 5, red: 0, yellow: 0 })], [null, 3, 0]);
  assert.equal(m.plainError('BUSINESS_FACT_INVALID: Bảo hành: x'), 'Bảo hành: x');
  assert.equal(m.toConfirm([]), 8, 'staff numbers and promises are nobody’s task');
  const left = m.markOf('warranty', 'silent');
  assert.equal(m.toConfirm([...B.facts, { kind: 'address', status: 'pending' }, { kind: 'forbidden', status: 'confirmed', value: left }]), 1 + 5);
  assert.deepEqual([m.choiceOf([{ kind: 'forbidden', status: 'confirmed', value: left }], 'warranty'), m.choiceOf([{ kind: 'forbidden', status: 'confirmed', value: 'bảo hành' }], 'warranty')], ['silent', '']);
  assert.deepEqual([m.factsReady({ available: false }), m.factsReady({ ready: false }), m.factsReady({ ready: true })], [false, false, true]);
  const v = m.versionDiff({ facts: [{ ...B.facts[0], value: '200' }, { ...B.facts[1] }] }, { facts: [B.facts[0], { ...B.facts[1], status: 'pending' }] });
  assert.deepEqual([v.added.length, v.removed[0].value, v.confirmed[0].value], [1, '300 sản phẩm', '100 sản phẩm']);
});

test('scan: step by step to the end, waits for a rate limit, stops when asked, other errors end it', async () => {
  const m = await load();
  const steps = [{ checked: 100, unread: 0, red: 3, yellow: 1, total: 130, next: 40 }, Object.assign(new Error('HTTP 429'), { kind: 'rejected' }), { checked: 28, unread: 2, red: 0, yellow: 0, total: 130, next: null }];
  const asked = []; const waits = [];
  const step = async (b) => { asked.push(b.after); const r = steps.shift(); if (r instanceof Error) throw r; return r; };
  const r = await m.runScan(step, { site_ids: [1] }, { sleep: async (ms) => waits.push(ms) });
  assert.deepEqual([asked, waits.length, r.done, r.red, r.unread, r.finished], [[0, 40, 40], 1, 130, 3, 2, true]);
  let n = 0;
  const s = await m.runScan(async () => ({ checked: 1, unread: 0, red: 0, yellow: 0, total: 9, next: ++n }), {}, { stopped: () => n >= 2 });
  assert.deepEqual([s.done, s.finished], [2, false]);
  await assert.rejects(m.runScan(async () => { throw Object.assign(new Error('no'), { kind: 'permission_denied' }); }, {}), /no/);
});

test('a SEO-OPS without business facts answers "not available"; other errors stay errors', async () => {
  const mk = (e) => new Industry({ call: async () => { throw e; } });
  assert.deepEqual(await mk(Object.assign(new Error('x'), { code: 'unknown_action', status: 404 })).facts(), { available: false });
  await assert.rejects(mk(Object.assign(new Error('x'), { code: 'forbidden', status: 403 })).facts());
});
