'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { validateSettingsPatch, SettingsValidationError } = require('../src/main/store/settings-validation');

const GOOD_KEY = 'ext_agent_0a1b2c3d_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_xy';

function fieldsOf(patch) {
  try { validateSettingsPatch(patch); return null; } catch (e) { assert.ok(e instanceof SettingsValidationError); return e.fields; }
}

test('valid patch: empty agyPath means auto-discovery, key in SEO-OPS format accepted', () => {
  const out = validateSettingsPatch({ baseUrl: 'https://seo-ops.example.com/', key: `  ${GOOD_KEY}  `, agyPath: '', sandbox: true, autoAllowSeoTools: true });
  assert.deepStrictEqual(out, { baseUrl: 'https://seo-ops.example.com', key: GOOD_KEY, agyPath: '', sandbox: true, autoAllowSeoTools: true });
});

test('empty key means keep the stored key', () => {
  const out = validateSettingsPatch({ key: '   ', agyPath: '' });
  assert.strictEqual(out.key, undefined);
});

test('pasted block of text is rejected on the key field with a specific message that never echoes it', () => {
  const junk = 'Connection created. Copy the key below '.repeat(40);
  const f = fieldsOf({ baseUrl: 'https://seo-ops.example.com', key: junk, agyPath: '' });
  assert.deepStrictEqual(Object.keys(f), ['key']);
  assert.match(f.key, /không phải connection key/);
  assert.ok(!f.key.includes('Copy the key'));
});

test('key format rules mirror the server generator', () => {
  assert.match(fieldsOf({ key: 'sk-abc123' }).key, /ext_agent_/);
  assert.match(fieldsOf({ key: 'ext_agent_0a1b2c3d_ab cd' }).key, /khoảng trắng/);
  assert.match(fieldsOf({ key: 'ext_agent_XYZ_' + 'a'.repeat(40) }).key, /định dạng/);
  assert.match(fieldsOf({ key: 'ext_agent_0a1b2c3d_short' }).key, /định dạng/);
  assert.strictEqual(fieldsOf({ key: 'EXT_AGENT_0A1B2C3D_' + 'a'.repeat(40) }), null);
});

test('base URL: https required except localhost; no credentials', () => {
  assert.match(fieldsOf({ baseUrl: 'http://seo-ops.example.com' }).baseUrl, /HTTPS/);
  assert.match(fieldsOf({ baseUrl: 'https://u:p@seo-ops.example.com' }).baseUrl, /mật khẩu/);
  assert.match(fieldsOf({ baseUrl: 'not a url' }).baseUrl, /URL/);
  assert.match(fieldsOf({ baseUrl: '' }).baseUrl, /Nhập/);
  assert.strictEqual(validateSettingsPatch({ baseUrl: 'http://127.0.0.1:8765' }).baseUrl, 'http://127.0.0.1:8765');
});

test('agy path: absolute path to agy/agy.exe only', () => {
  assert.match(fieldsOf({ agyPath: 'agy.exe' }).agyPath, /tuyệt đối/);
  const abs = process.platform === 'win32' ? 'C:\\tools\\evil.exe' : '/usr/bin/evil';
  assert.match(fieldsOf({ agyPath: abs }).agyPath, /agy/);
  const ok = process.platform === 'win32' ? 'C:\\Users\\x\\AppData\\Local\\agy\\bin\\agy.exe' : '/home/x/.local/bin/agy';
  assert.strictEqual(validateSettingsPatch({ agyPath: ok }).agyPath, ok);
});

test('opencode path: absolute opencode.exe only (reject .cmd shim)', () => {
  assert.match(fieldsOf({ opencodePath: 'opencode.exe' }).opencodePath, /tuyệt đối/);
  const cmd = process.platform === 'win32' ? 'C:\\tools\\opencode.cmd' : '/usr/bin/opencode.sh';
  assert.ok(fieldsOf({ opencodePath: cmd }).opencodePath);
  const ok = process.platform === 'win32'
    ? 'C:\\laragon\\bin\\nodejs\\node-v22\\node_modules\\@opencode\\cli\\bin\\opencode.exe'
    : '/home/x/.local/bin/opencode';
  assert.strictEqual(validateSettingsPatch({ opencodePath: ok }).opencodePath, ok);
  assert.strictEqual(validateSettingsPatch({ opencodePath: '' }).opencodePath, '');
});

test('several invalid fields are reported together; non-boolean toggles rejected', () => {
  const f = fieldsOf({ baseUrl: 'ftp://x', key: 'nope', agyPath: 'rel/agy', sandbox: 'yes' });
  assert.deepStrictEqual(Object.keys(f).sort(), ['agyPath', 'baseUrl', 'key', 'sandbox']);
  assert.ok(fieldsOf(null).form);
});
