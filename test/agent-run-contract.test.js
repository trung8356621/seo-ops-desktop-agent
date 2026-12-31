'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../src/shared/agent-run-contract');

test('an action is refused by the prohibition that covers it, and an undeclared one by every prohibition', () => {
  assert.deepEqual(C.violated([], ['simulate_only']), []);
  assert.deepEqual(C.violated(['creates_task'], ['no_assign', 'no_publish']), ['no_assign']);
  assert.deepEqual(C.violated(undefined, ['no_publish']), ['no_publish']);
  assert.deepEqual(C.violated(['creates_task'], []), []);
  assert.throws(() => C.normalizeConstraints(['no_everything']));
});

test('Desktop and the server use the same prohibitions and effects', (t) => {
  const file = path.join(__dirname, '../../addons/content-projects/src/Services/AgentRun/ManagerActionEffects.php');
  if (!fs.existsSync(file)) return t.skip('addons checkout is not next to desktop-agent');
  const php = fs.readFileSync(file, 'utf8');
  const list = (s) => [...s.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  const writes = list(/public const WRITES = \[([\s\S]*?)\];/.exec(php)[1]);
  assert.deepEqual(writes, C.EFFECTS.filter((e) => e !== 'spends_quota').sort());
  const block = /public const CONSTRAINTS = \[([\s\S]*?)\n {4}\];/.exec(php)[1];
  const server = Object.fromEntries([...block.matchAll(/'([a-z_]+)' => (self::WRITES|\[[^\]]*\])/g)].map((m) => [m[1], m[2] === 'self::WRITES' ? writes : list(m[2])]));
  assert.deepEqual(Object.keys(server).sort(), Object.keys(C.CONSTRAINTS).sort());
  for (const [name, effects] of Object.entries(server)) for (const e of C.EFFECTS) assert.equal(C.violated([e], [name]).length > 0, effects.includes(e), `${name} / ${e}`);
});
