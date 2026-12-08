'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LocalDb, SqliteConversationStore } = require('../src/main/store/local-db');
const { profileIdFor, legacyProfileIdFor, legacyProfileCandidates } = require('../src/main/store/conversation-store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ldb-'));
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };

function legacyFixture(root, profile) {
  write(path.join(root, 'history', profile, 'site-5', 'language-vi', 'google-antigravity', 'c1.json'),
    { id: 'c1', profileId: profile, siteId: 5, dataLanguage: 'vi', provider: 'google-antigravity', title: 'A', updatedAt: '2026-12-07T01:00:00Z', messages: [{ role: 'user', text: 'x' }] });
  write(path.join(root, 'history', profile, 'site-5', 'google-antigravity', 'c0.json'),
    { id: 'c0', profileId: profile, siteId: 5, provider: 'google-antigravity', title: 'old layout', updatedAt: '2026-12-05T01:00:00Z', messages: [] });
  write(path.join(root, 'manager', 'seo-ops', profile, 'plans-v2', 'plan2_a.json'), { id: 'plan2_a', title: 'P' });
  write(path.join(root, 'manager', 'seo-ops', profile, 'plans', 'plan_1.json'), { id: 'plan_1' });
  write(path.join(root, 'manager', 'seo-ops', profile, 'skills', 'article-improvement.json'), { id: 'article-improvement', versions: [1] });
}

test('WP1: legacy JSON import is complete, idempotent and keeps the source files', () => {
  const dir = tmp();
  legacyFixture(dir, 'aaaaaaaaaaaaaaaa');
  const ldb = new LocalDb(path.join(dir, 'nm.sqlite'));
  const r1 = ldb.importLegacy({ historyRoot: path.join(dir, 'history'), managerRoot: path.join(dir, 'manager') });
  assert.equal(r1.conversations, 2);
  assert.equal(r1.records, 3);
  const r2 = ldb.importLegacy({ historyRoot: path.join(dir, 'history'), managerRoot: path.join(dir, 'manager') });
  assert.equal(r2.conversations + r2.records, 0);
  assert.equal(ldb.stats().conversations, 2);
  assert.ok(fs.existsSync(path.join(dir, 'history', 'aaaaaaaaaaaaaaaa', 'site-5', 'language-vi', 'google-antigravity', 'c1.json')), 'source kept');
  const conv = new SqliteConversationStore(ldb);
  assert.equal(conv.list('aaaaaaaaaaaaaaaa', 5, 'all', 'google-antigravity')[0].title, 'old layout');
  assert.equal(conv.get('aaaaaaaaaaaaaaaa', 5, 'vi', 'google-antigravity', 'c1').messages.length, 1);
  assert.deepEqual(ldb.recordStore('seo-ops:aaaaaaaaaaaaaaaa:plans-v2').load('plan2_a'), { id: 'plan2_a', title: 'P' });
  ldb.close();
});

test('WP1: an interrupted migration rolls back its batch and a retry completes it', () => {
  const dir = tmp();
  legacyFixture(dir, 'bbbbbbbbbbbbbbbb');
  const file = path.join(dir, 'nm.sqlite');
  const ldb = new LocalDb(file);
  const orig = ldb.logMigration.bind(ldb);
  let n = 0;
  ldb.logMigration = (...a) => { if (++n === 2) throw new Error('simulated crash'); return orig(...a); };
  const r1 = ldb.importLegacy({ historyRoot: path.join(dir, 'history'), managerRoot: path.join(dir, 'manager') });
  assert.equal(r1.errors.length, 1);
  ldb.close();
  const again = new LocalDb(file); // reopen like an app restart
  const r2 = again.importLegacy({ historyRoot: path.join(dir, 'history'), managerRoot: path.join(dir, 'manager') });
  assert.equal(r2.errors.length, 0);
  assert.equal(again.stats().conversations, 2);
  assert.equal(again.stats().records, 3);
  again.close();
});

test('WP1: profile id is stable across connection replacement and legacy data is adopted', () => {
  const base = 'https://seo.example';
  const old = { id: 16, account_owner_id: 1 };
  const replacement = { id: 17, account_owner_id: 1 };
  assert.equal(profileIdFor(base, old), profileIdFor(base, replacement));
  assert.notEqual(profileIdFor(base, replacement), profileIdFor(base, { id: 17, account_owner_id: 2 }));
  const legacy = legacyProfileIdFor(base, old);
  assert.equal(legacyProfileCandidates(base, replacement).get(legacy), 16);

  const dir = tmp();
  legacyFixture(dir, legacy);
  const ldb = new LocalDb(path.join(dir, 'nm.sqlite'));
  ldb.importLegacy({ historyRoot: path.join(dir, 'history'), managerRoot: path.join(dir, 'manager') });
  const canonical = profileIdFor(base, replacement);
  // canonical profile already has a richer copy of the same skill → kept, other copy retained (never deleted)
  ldb.db.prepare('INSERT INTO records (ns, key, value, updated_at) VALUES (?, ?, ?, ?)').run(`seo-ops:${canonical}:skills`, 'article-improvement', '{"id":"article-improvement","versions":[1,2]}', '2000-01-01T00:00:00Z');
  const res = ldb.adoptProfiles(canonical, ldb.knownProfileIds().filter((p) => legacyProfileCandidates(base, replacement).has(p)));
  assert.equal(res.kept, 1);
  const conv = new SqliteConversationStore(ldb);
  assert.equal(conv.list(canonical, 5, 'vi', 'google-antigravity').length, 1);
  assert.equal(conv.get(canonical, 5, 'vi', 'google-antigravity', 'c1').profileId, canonical);
  assert.ok(ldb.recordStore(`seo-ops:${canonical}:plans-v2`).load('plan2_a'));
  assert.deepEqual(ldb.recordStore(`seo-ops:${canonical}:skills`).load('article-improvement').versions, [1, 2]);
  assert.ok(ldb.recordStore(`seo-ops:${legacy}:skills`).load('article-improvement'), 'older copy retained');
  assert.equal(ldb.adoptProfiles(canonical, [legacy]).moved, 0, 'idempotent');
  // a seeded v1 never overrides a Skill with Manager revisions, even if it is newer
  ldb.db.prepare('INSERT INTO records (ns, key, value, updated_at) VALUES (?, ?, ?, ?)').run('seo-ops:cccccccccccccccc:skills', 'seo-audit', '{"revisions":[1,2,3,4,5]}', '2000-01-01T00:00:00Z');
  ldb.db.prepare('INSERT INTO records (ns, key, value, updated_at) VALUES (?, ?, ?, ?)').run(`seo-ops:${canonical}:skills`, 'seo-audit', '{"revisions":[1]}', '2999-01-01T00:00:00Z');
  ldb.adoptProfiles(canonical, ['cccccccccccccccc']);
  assert.equal(ldb.recordStore(`seo-ops:${canonical}:skills`).load('seo-audit').revisions.length, 5);
  ldb.close();
});

test('WP1: secrets are refused by the local database; UI state round-trips', () => {
  const ldb = new LocalDb(':memory:');
  assert.throws(() => ldb.setState('seo-ops.key', 'x'), /secrets/);
  assert.throws(() => ldb.setState('api_token', 'x'), /secrets/);
  ldb.setState('ui.selection', { siteId: 5, dataLanguage: 'vi' });
  assert.deepEqual(ldb.getState('ui.selection'), { siteId: 5, dataLanguage: 'vi' });
  const schemaCols = ldb.db.prepare("SELECT group_concat(name) AS c FROM pragma_table_info('connection_profiles')").get().c;
  assert.doesNotMatch(schemaCols, /key|secret|token/i);
  ldb.close();
});

test('WP1: SQLite conversation store keeps the legacy ConversationStore contract', () => {
  const ldb = new LocalDb(':memory:');
  const s = new SqliteConversationStore(ldb);
  const c = s.create('pppppppppppppppp', 5, 'vi', 'google-antigravity');
  c.messages.push({ role: 'user', text: 'hi' });
  s.save(c);
  assert.equal(s.list('pppppppppppppppp', 5, 'vi', 'google-antigravity')[0].messageCount, 1);
  assert.equal(s.get('pppppppppppppppp', 6, 'vi', 'google-antigravity', c.id), null, 'scope isolation');
  assert.equal(s.findById('pppppppppppppppp', c.id).id, c.id);
  s.remove('pppppppppppppppp', 5, 'vi', 'google-antigravity', c.id);
  assert.equal(s.list('pppppppppppppppp', 5, 'vi', 'google-antigravity').length, 0);
  ldb.close();
});
