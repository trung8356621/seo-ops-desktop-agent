'use strict';
// "Mặc định khi mở app" (Settings) and "Đang sử dụng" (header): the default is selected at start, never another Provider.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'providerChoice.mjs')).href);
const oc = { id: 'opencode', label: 'OpenCode (ACP)', status: 'installed', usable: true, prefs: { model: null }, optIn: true, riskAccepted: true };
const agy = { id: 'google-antigravity', label: 'Google Antigravity', status: 'installed', usable: true, prefs: { model: null } };
const prefs = { defaultProvider: 'opencode', models: { opencode: 'opencode/big-pickle' } };

test('the saved default is selected at start; a choice in the header wins until the next start', async () => {
  const m = await load();
  const list = m.decorateProviders([agy, oc], prefs);
  assert.equal(m.nextProvider({ providers: list }), 'opencode');
  assert.equal(m.nextProvider({ current: 'google-antigravity', picked: true, providers: list }), 'google-antigravity');
  assert.equal(m.nextProvider({ picked: true, providers: list }), '', 'cleared by the Owner: not selected again behind their back');
  assert.equal(m.nextProvider({ providers: m.decorateProviders([agy, oc], null) }), '', 'no default: nothing is chosen for the Owner');
  assert.equal(m.nextProvider({ current: 'gone', providers: list }), '');
});

test('a default that cannot run: its reason and fix, no fallback, selected once it can run', async () => {
  const m = await load();
  const blocked = m.decorateProviders([agy, { ...oc, usable: false, riskAccepted: false, status: 'security_blocked' }], prefs);
  assert.equal(m.nextProvider({ providers: blocked }), '', 'Antigravity is usable but never taken instead');
  const p = m.providerProblem({ provider: '', providers: blocked });
  assert.equal(p.code, 'default_not_usable');
  assert.match(p.text, /OpenCode.*chưa được bật.*Settings.*không tự chuyển/);
  const missing = m.decorateProviders([{ ...oc, usable: false, status: 'not_installed', reason: 'Không tìm thấy CLI' }], prefs);
  assert.match(m.providerProblem({ provider: 'opencode', providers: missing }).text, /Không tìm thấy CLI/);
  assert.equal(m.nextProvider({ current: 'opencode', providers: missing }), 'opencode', 'a live screen is never switched');
  assert.equal(m.nextProvider({ providers: m.decorateProviders([oc], prefs) }), 'opencode');
  const quota = m.decorateProviders([{ ...oc, quotaBlocked: { reset_at: '2026-12-24T00:00:00Z' } }], prefs);
  assert.equal(m.nextProvider({ providers: quota }), 'opencode');
  assert.match(m.providerProblem({ provider: 'opencode', providers: quota }).text, /hết quota/);
  assert.equal(m.providerProblem({ provider: 'opencode', providers: m.decorateProviders([oc], prefs) }), null);
});

test('the model shown is the one runs use; two different saved models are both named', async () => {
  const m = await load();
  const [same] = m.decorateProviders([{ ...oc, prefs: { model: 'opencode/big-pickle' } }], prefs);
  assert.equal(m.modelText(same), 'opencode/big-pickle');
  const [diff] = m.decorateProviders([oc], prefs);
  assert.match(m.modelText(diff), /^opencode\/big-pickle \(Nghiên cứu, Planning\) · Provider tự chọn \(hội thoại/);
  assert.equal(m.modelText(m.decorateProviders([agy], prefs)[0]), 'Provider tự chọn');
});
