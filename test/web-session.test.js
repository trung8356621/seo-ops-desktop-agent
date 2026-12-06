'use strict';

// B-34: only one SEO-OPS sign-in window at a time. Electron is replaced by a minimal fake (no real windows).
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');

const created = [];
class FakeWindow extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts; this.destroyed = false; this.minimized = false; this.focusCount = 0; this.restored = 0;
    this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
    created.push(this);
  }
  loadURL(url) { this.url = url; }
  isDestroyed() { return this.destroyed; }
  isMinimized() { return this.minimized; }
  restore() { this.minimized = false; this.restored += 1; }
  focus() { this.focusCount += 1; }
  close() { this.destroyed = true; this.emit('closed'); }
}
const fakeElectron = {
  BrowserWindow: FakeWindow,
  session: { fromPartition: () => ({ setPermissionRequestHandler() {}, fetch: async () => ({}), cookies: { get: async () => [] }, clearStorageData: async () => {} }) },
  shell: { openExternal() {} },
};
const realLoad = Module._load;
Module._load = function load(request, ...rest) {
  return request === 'electron' ? fakeElectron : realLoad.call(this, request, ...rest);
};
const { login } = require('../src/main/seoops/web-session');
Module._load = realLoad;

test('B-34: repeated sign-in clicks focus the open window instead of opening another', async () => {
  created.length = 0;
  const opts = { baseUrl: 'https://seo-ops.example', parent: null, isSignedIn: async () => true };
  const first = login(opts);
  const second = login(opts);
  created[0].minimized = true;
  const third = login(opts);
  assert.equal(created.length, 1, 'one login window only');
  assert.equal(second, first, 'callers share the same result');
  assert.equal(third, first);
  assert.equal(created[0].focusCount, 2);
  assert.equal(created[0].restored, 1, 'a minimized login window is restored');
  assert.equal(created[0].url, 'https://seo-ops.example/login');

  created[0].close();
  assert.equal(await first, true);

  // After the window closed, a new click opens a fresh window.
  const again = login(opts);
  assert.equal(created.length, 2);
  created[1].close();
  assert.equal(await again, true);
});
