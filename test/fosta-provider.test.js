'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsStore } = require('../src/main/store/settings-store');
const { validateSettingsPatch } = require('../src/main/store/settings-validation');
const { OpenAiResponsesConnection } = require('../src/main/api/openai-responses-connection');
const { buildProviders } = require('../src/main/providers');

const secret = 'fosta-secret-test-value';
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (v) => Buffer.from(String(v).split('').reverse().join('')), decryptString: (b) => b.toString().split('').reverse().join('') };
const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('Fosta config defaults, editable model/base URL and encrypted credential round-trip', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fosta-settings-'));
  const store = new SettingsStore(dir, safeStorage);
  assert.equal(store.get().fostaModel, 'gpt-6.2-sol');
  store.setFostaKey(secret);
  store.update(validateSettingsPatch({ fostaBaseUrl: 'https://example.test/v1/', fostaModel: 'custom/model-2' }));
  assert.equal(store.getFostaKey(), secret);
  assert.equal(store.get().fostaBaseUrl, 'https://example.test/v1');
  assert.equal(store.get().fostaModel, 'custom/model-2');
  assert.equal(store.publicView().fostaKeyConfigured, true);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'fosta-api-key.bin'), 'utf8'), new RegExp(secret));
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), new RegExp(secret));
});

test('Fosta registry is third-party, never usable without explicit credential and does not call API during discovery/listing', async () => {
  let calls = 0;
  const providers = buildProviders({ settings: () => ({ fostaBaseUrl: 'https://codex.fosta.app/v1', fostaModel: 'gpt-6.2-sol' }), secret: () => null, fetchImpl: async () => { calls++; throw new Error('must not call'); }, runtimeDir: os.tmpdir(), devMock: false, env: { PATH: '' } });
  const p = providers.find((x) => x.id === 'fosta');
  assert.equal(p.kind, 'api'); assert.match(p.label, /Experimental.*Third-party/);
  assert.equal((await p.availability()).status, 'auth_required'); assert.equal(calls, 0);
});

test('Fosta Test Connection uses GET /models only and prompt uses Responses contract with selected model', async () => {
  const requests = [];
  const conn = new OpenAiResponsesConnection({ baseUrl: 'https://example.test/v1', apiKey: secret, model: 'model-a', fetchImpl: async (url, init = {}) => {
    requests.push({ url, init });
    if (url.endsWith('/models')) return response(200, { data: [{ id: 'model-a' }] });
    return response(200, { output: [{ content: [{ type: 'output_text', text: 'ok' }] }], usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } });
  } });
  await conn.start(); const created = await conn.newSession({});
  assert.equal(requests.length, 0, 'no automatic API call');
  assert.deepEqual(await conn.testConnection(), { ok: true, modelAvailable: true, models: 1 });
  let text = ''; conn.on('session-event', (_id, e) => { if (e.type === 'message.delta') text += e.text; });
  await conn.setConfigOption(created.sessionId, 'model', 'model-b');
  await conn.prompt(created.sessionId, 'hello');
  assert.equal(text, 'ok'); assert.equal(requests[0].init.method, undefined); assert.match(requests[0].url, /\/models$/);
  assert.match(requests[1].url, /\/responses$/); assert.equal(JSON.parse(requests[1].init.body).model, 'model-b');
  assert.equal(JSON.stringify(requests).includes(secret), true, 'credential is present only in the private request header');
});

for (const [name, fetchImpl, kind] of [
  ['401', async () => response(401, { error: { message: secret } }), 'auth_required'],
  ['429', async () => response(429, { error: { message: secret } }), 'provider_quota_exhausted'],
  ['invalid response', async () => response(200, { unexpected: secret }), 'invalid_response'],
]) test(`Fosta sanitizes ${name} without leaking API key`, async () => {
  const conn = new OpenAiResponsesConnection({ baseUrl: 'https://example.test/v1', apiKey: secret, model: 'm', fetchImpl }); await conn.start(); const s = await conn.newSession({});
  await assert.rejects(conn.prompt(s.sessionId, 'x'), (e) => e.kind === kind && !e.message.includes(secret));
});

test('Fosta timeout is bounded and sanitized', async () => {
  const conn = new OpenAiResponsesConnection({ baseUrl: 'https://example.test/v1', apiKey: secret, model: 'm', timeoutMs: 10, fetchImpl: (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))) });
  await conn.start(); const s = await conn.newSession({});
  await assert.rejects(conn.prompt(s.sessionId, 'x'), (e) => e.kind === 'timeout' && !e.message.includes(secret));
});
