'use strict';
// The Fosta (Responses API) provider was removed. Stored Owner data must survive: the encrypted key file
// is never read, moved or deleted, and settings this version no longer manages stay on disk.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsStore } = require('../src/main/store/settings-store');
const { validateSettingsPatch } = require('../src/main/store/settings-validation');
const { buildProviders } = require('../src/main/providers');

const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => String(b).slice(4) };

test('removed provider: saved key file and retired settings are kept untouched', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-removal-'));
  const keyFile = path.join(dir, 'fosta-api-key.bin');
  fs.writeFileSync(keyFile, 'enc:owner-saved-value');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ baseUrl: 'https://example.test', fostaBaseUrl: 'https://legacy.example.test/v1', fostaModel: 'legacy-model' }));
  const store = new SettingsStore(dir, safeStorage);

  const view = store.publicView();
  assert.equal(view.fostaBaseUrl, undefined);
  assert.equal(view.fostaKeyConfigured, undefined);
  store.update(validateSettingsPatch({ codexPath: '' }));
  store.setKey('seo-ops-key');

  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.equal(onDisk.fostaBaseUrl, 'https://legacy.example.test/v1');
  assert.equal(onDisk.fostaModel, 'legacy-model');
  assert.equal(onDisk.baseUrl, 'https://example.test');
  assert.equal(fs.readFileSync(keyFile, 'utf8'), 'enc:owner-saved-value');
});

test('removed provider: not listed, and its settings fields are ignored', () => {
  const ids = buildProviders({ settings: () => ({}), runtimeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pr-rt-')) }).map((p) => p.id);
  assert.ok(!ids.includes('fosta'));
  assert.deepEqual(ids.filter((id) => /api/.test(id)), ['deepseek-api'], 'the only paid API (Owner decision 2026-12-23)');
  const patch = validateSettingsPatch({ fostaApiKey: 'x', fostaBaseUrl: 'https://legacy.example.test', fostaModel: 'm' });
  assert.deepEqual(Object.keys(patch).filter((k) => /fosta/i.test(k)), []);
});
