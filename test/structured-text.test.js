'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/renderer/output/structured-text.js')).href);

test('internal manager-output never reaches prose, even partial (streaming)', async () => {
  const { userFacingText } = await load();
  const full = 'Tóm tắt ngắn.\n\n```manager-output\n{"schema":"native-manager.output.v2","groups":[]}\n```\n---\n';
  assert.deepEqual(userFacingText(full).prose, 'Tóm tắt ngắn.');
  const partial = 'Tóm tắt.\n```json\n{"schema":"native-manager.output.v2","gro';
  const r = userFacingText(partial);
  assert.equal(r.prose, 'Tóm tắt.');
  assert.ok(r.structuredChars > 0);
  const bare = 'Ý chính\n{"schema": "native-manager.output.v2", "plan": {';
  assert.equal(userFacingText(bare).prose, 'Ý chính');
  const code = 'Ví dụ:\n```js\nconst a = 1;\n```';
  assert.equal(userFacingText(code).prose, code);
});
