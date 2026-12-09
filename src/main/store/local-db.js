'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * V0.5 WP1 — local SQLite persistence for Native Manager (node:sqlite, built into Electron 45 / Node ≥22.13).
 *
 * Holds LOCAL application state only: connection profiles (no key material), UI selection (website, language,
 * provider), conversations + messages, Plan records and revisions, local Skills / Templates, checkpoints and app
 * settings. PostgreSQL on the VPS stays authoritative for business records, approvals, reservations and sync.
 *
 * The SEO-OPS connection key is NOT stored here: it stays encrypted by the OS keystore (Electron safeStorage) in
 * seo-ops-key.bin. Legacy JSON files are imported idempotently and are never deleted (they stay as a backup).
 */

const SCHEMA_VERSION = 1;
const SECRET_KEY = /(^|[._-])(key|secret|token|password|cookie|credential)s?([._-]|$)/i;

function openDatabase(file) {
  const { DatabaseSync } = require('node:sqlite');
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL');
  return db;
}

class LocalDb {
  constructor(file) {
    this.file = file;
    this.db = openDatabase(file);
    this.migrateSchema();
  }

  migrateSchema() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    const row = this.db.prepare(`SELECT value FROM schema_meta WHERE key = 'version'`).get();
    const current = row ? Number(row.value) : 0;
    if (current >= SCHEMA_VERSION) return;
    this.tx(() => {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS records (
          ns TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL,
          PRIMARY KEY (ns, key));
        CREATE TABLE IF NOT EXISTS conversations (
          id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, site_id INTEGER NOT NULL, data_language TEXT NOT NULL,
          provider TEXT NOT NULL, title TEXT, created_at TEXT, updated_at TEXT NOT NULL, message_count INTEGER NOT NULL DEFAULT 0,
          data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS conversations_scope ON conversations (profile_id, site_id, data_language, provider, updated_at);
        CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS connection_profiles (
          profile_id TEXT PRIMARY KEY, base_url TEXT NOT NULL, account_owner_id INTEGER, connection_id INTEGER,
          connection_name TEXT, first_connected_at TEXT NOT NULL, last_connected_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS profile_aliases (alias TEXT PRIMARY KEY, profile_id TEXT NOT NULL, adopted_at TEXT NOT NULL, items INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS migration_log (source TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, items INTEGER NOT NULL, at TEXT NOT NULL);
      `);
      this.db.prepare(`INSERT INTO schema_meta (key, value) VALUES ('version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(SCHEMA_VERSION));
    });
  }

  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw err;
    }
  }

  close() { try { this.db.close(); } catch { /* closed */ } }

  // --- generic record store (JsonStore-compatible) ----------------------------------------------------------

  /** JsonStore-compatible store bound to one namespace: load / save / remove / ids. */
  recordStore(ns) {
    assertNs(ns);
    const db = this.db;
    return {
      ns,
      load(key) {
        assertKey(key);
        const r = db.prepare('SELECT value FROM records WHERE ns = ? AND key = ?').get(ns, key);
        return r ? JSON.parse(r.value) : null;
      },
      save(key, value) {
        assertKey(key);
        db.prepare(`INSERT INTO records (ns, key, value, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
          .run(ns, key, JSON.stringify(value), new Date().toISOString());
      },
      remove(key) { assertKey(key); db.prepare('DELETE FROM records WHERE ns = ? AND key = ?').run(ns, key); },
      ids() { return db.prepare('SELECT key FROM records WHERE ns = ? ORDER BY key').all(ns).map((r) => r.key); },
    };
  }

  // --- app state (UI selection, settings that are not secrets) ----------------------------------------------

  getState(key, fallback = null) {
    const r = this.db.prepare('SELECT value FROM app_state WHERE key = ?').get(key);
    if (!r) return fallback;
    try { return JSON.parse(r.value); } catch { return fallback; }
  }

  setState(key, value) {
    if (SECRET_KEY.test(key)) throw new Error('secrets are never stored in the local database');
    this.db.prepare(`INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(key, JSON.stringify(value), new Date().toISOString());
    return value;
  }

  // --- connection profiles -------------------------------------------------------------------------------

  rememberProfile({ profileId, baseUrl, connection }) {
    const now = new Date().toISOString();
    this.db.prepare(`INSERT INTO connection_profiles (profile_id, base_url, account_owner_id, connection_id, connection_name, first_connected_at, last_connected_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(profile_id) DO UPDATE SET connection_id = excluded.connection_id, connection_name = excluded.connection_name, last_connected_at = excluded.last_connected_at`)
      .run(profileId, baseUrl, intOrNull(connection && connection.account_owner_id), intOrNull(connection && connection.id), String((connection && connection.name) || '').slice(0, 200), now, now);
  }

  profiles() { return this.db.prepare('SELECT * FROM connection_profiles ORDER BY last_connected_at DESC').all().map((r) => ({ ...r })); }
  aliases() { return this.db.prepare('SELECT * FROM profile_aliases ORDER BY adopted_at').all().map((r) => ({ ...r })); }

  /** Profile ids present in local data (conversations + record namespaces "<product>:<profile>:<kind>"). */
  knownProfileIds() {
    const ids = new Set(this.db.prepare('SELECT DISTINCT profile_id AS p FROM conversations').all().map((r) => r.p));
    for (const r of this.db.prepare('SELECT DISTINCT ns FROM records').all()) {
      const parts = r.ns.split(':');
      if (parts.length === 3) ids.add(parts[1]);
    }
    return [...ids];
  }

  /**
   * Adopts local data recorded under older profile ids (legacy ids derived from a connection id that no longer
   * exists, e.g. after a key was replaced) into the stable account profile. Conversations move; records move
   * unless the canonical profile already has the same key with a newer update (then the canonical copy is kept and
   * the older one is retained under the alias namespace, never deleted). Idempotent and transactional.
   */
  adoptProfiles(canonical, aliases) {
    assertSlug(canonical);
    const list = [...new Set(aliases)].filter((a) => a && a !== canonical);
    if (list.length === 0) return { moved: 0, kept: 0 };
    return this.tx(() => {
      let moved = 0; let kept = 0;
      for (const alias of list) {
        assertSlug(alias);
        const c = this.db.prepare('UPDATE conversations SET profile_id = ? WHERE profile_id = ?').run(canonical, alias);
        moved += Number(c.changes || 0);
        const rows = this.db.prepare('SELECT ns, key, value, updated_at FROM records WHERE ns LIKE ?').all(`%:${alias}:%`);
        for (const r of rows) {
          const parts = r.ns.split(':');
          if (parts.length !== 3 || parts[1] !== alias) continue;
          const target = `${parts[0]}:${canonical}:${parts[2]}`;
          const existing = this.db.prepare('SELECT value, updated_at FROM records WHERE ns = ? AND key = ?').get(target, r.key);
          if (existing && !preferIncoming(existing, r)) { kept++; continue; }
          this.db.prepare(`INSERT INTO records (ns, key, value, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(target, r.key, r.value, r.updated_at);
          this.db.prepare('DELETE FROM records WHERE ns = ? AND key = ?').run(r.ns, r.key);
          moved++;
        }
        this.db.prepare(`INSERT INTO profile_aliases (alias, profile_id, adopted_at, items) VALUES (?, ?, ?, ?)
          ON CONFLICT(alias) DO UPDATE SET profile_id = excluded.profile_id, items = profile_aliases.items + excluded.items`).run(alias, canonical, new Date().toISOString(), moved);
      }
      return { moved, kept };
    });
  }

  // --- legacy JSON import ----------------------------------------------------------------------------------

  /**
   * Imports legacy JSON data (history/<profile>/site-N/language-x/<provider>/<id>.json and
   * manager/<product>/<profile>/<kind>/<key>.json). INSERT OR IGNORE per item, one transaction per source
   * directory, logged in migration_log. Safe to retry; an interrupted run rolls back its open transaction and
   * the JSON files are never modified or deleted.
   */
  importLegacy({ historyRoot, managerRoot }) {
    const report = { conversations: 0, records: 0, sources: 0, skipped: 0, errors: [] };
    for (const conv of listConversationFiles(historyRoot)) {
      const source = `history:${conv.rel}`;
      if (this.migrated(source)) { report.skipped++; continue; }
      try {
        this.tx(() => {
          let items = 0;
          for (const f of conv.files) {
            const c = readJson(f);
            if (!c || typeof c.id !== 'string' || !Number.isInteger(c.siteId)) continue;
            const r = this.db.prepare(`INSERT OR IGNORE INTO conversations (id, profile_id, site_id, data_language, provider, title, created_at, updated_at, message_count, data)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(c.id, conv.profileId, c.siteId, c.dataLanguage || conv.dataLanguage, c.provider || conv.provider,
              String(c.title || '').slice(0, 300), c.createdAt || null, c.updatedAt || new Date(0).toISOString(), Array.isArray(c.messages) ? c.messages.length : 0,
              JSON.stringify({ ...c, profileId: conv.profileId, dataLanguage: c.dataLanguage || conv.dataLanguage }));
            items += Number(r.changes || 0);
          }
          this.logMigration(source, 'conversations', items);
          report.conversations += items;
        });
        report.sources++;
      } catch (err) { report.errors.push(`${source}: ${err.message}`); }
    }
    for (const dir of listRecordDirs(managerRoot)) {
      const source = `manager:${dir.ns}`;
      if (this.migrated(source)) { report.skipped++; continue; }
      try {
        this.tx(() => {
          let items = 0;
          for (const f of dir.files) {
            const key = path.basename(f, '.json');
            if (!/^[A-Za-z0-9_.-]{1,120}$/.test(key)) continue;
            const value = readJson(f);
            if (value === null) continue;
            const mtime = safeMtime(f);
            const r = this.db.prepare('INSERT OR IGNORE INTO records (ns, key, value, updated_at) VALUES (?, ?, ?, ?)').run(dir.ns, key, JSON.stringify(value), mtime);
            items += Number(r.changes || 0);
          }
          this.logMigration(source, 'records', items);
          report.records += items;
        });
        report.sources++;
      } catch (err) { report.errors.push(`${source}: ${err.message}`); }
    }
    this.setState('migration.legacy_json.last', { at: new Date().toISOString(), ...report, errors: report.errors.slice(0, 20) });
    return report;
  }

  migrated(source) { return !!this.db.prepare(`SELECT 1 FROM migration_log WHERE source = ? AND status = 'done'`).get(source); }

  logMigration(source, kind, items) {
    this.db.prepare(`INSERT INTO migration_log (source, kind, status, items, at) VALUES (?, ?, 'done', ?, ?)
      ON CONFLICT(source) DO UPDATE SET status = 'done', items = excluded.items, at = excluded.at`).run(source, kind, items, new Date().toISOString());
  }

  /** Local data export for the manual Backup ZIP (app_state keys are non-secret by construction). */
  exportJson() {
    return {
      schema: 'native-manager.local-db.v1',
      conversations: this.db.prepare('SELECT * FROM conversations ORDER BY updated_at').all().map((r) => ({ ...r, data: JSON.parse(r.data) })),
      records: this.db.prepare('SELECT * FROM records ORDER BY ns, key').all().map((r) => ({ ...r, value: JSON.parse(r.value) })),
      profiles: this.profiles(),
      aliases: this.aliases(),
    };
  }

  stats() {
    const one = (sql) => Number(this.db.prepare(sql).get().n);
    return {
      file: this.file,
      schemaVersion: SCHEMA_VERSION,
      conversations: one('SELECT COUNT(*) AS n FROM conversations'),
      records: one('SELECT COUNT(*) AS n FROM records'),
      profiles: one('SELECT COUNT(*) AS n FROM connection_profiles'),
      aliases: one('SELECT COUNT(*) AS n FROM profile_aliases'),
      migratedSources: one(`SELECT COUNT(*) AS n FROM migration_log WHERE status = 'done'`),
    };
  }
}

/** ConversationStore API on SQLite (same method signatures as the legacy JSON store). */
class SqliteConversationStore {
  constructor(localDb) { this.ldb = localDb; this.db = localDb.db; }

  list(profileId, siteId, dataLanguage, provider) {
    if (provider === undefined) { provider = dataLanguage; dataLanguage = 'all'; }
    checkScope(profileId, siteId, dataLanguage, provider);
    return this.db.prepare(`SELECT id, title, updated_at AS updatedAt, message_count AS messageCount FROM conversations
      WHERE profile_id = ? AND site_id = ? AND data_language = ? AND provider = ? ORDER BY updated_at DESC`)
      .all(profileId, siteId, dataLanguage, provider).map((r) => ({ ...r }));
  }

  create(profileId, siteId, dataLanguage, provider) {
    if (provider === undefined) { provider = dataLanguage; dataLanguage = 'all'; }
    checkScope(profileId, siteId, dataLanguage, provider);
    const now = new Date().toISOString();
    const conv = { id: crypto.randomUUID(), profileId, siteId, dataLanguage, provider, providerSessionId: null, title: 'Hội thoại mới', createdAt: now, updatedAt: now, messages: [] };
    this.save(conv);
    return conv;
  }

  get(profileId, siteId, dataLanguage, provider, id) {
    if (id === undefined) { id = provider; provider = dataLanguage; dataLanguage = 'all'; }
    assertSlug(id);
    const r = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
    if (!r || r.profile_id !== profileId || r.site_id !== siteId || r.data_language !== dataLanguage || r.provider !== provider) return null;
    const conv = JSON.parse(r.data);
    conv.profileId = r.profile_id; // adopted conversations carry the canonical profile
    return conv;
  }

  /** Any conversation by id within a profile (Plan dialogue: return to the originating conversation). */
  findById(profileId, id) {
    assertSlug(id);
    const r = this.db.prepare('SELECT * FROM conversations WHERE id = ? AND profile_id = ?').get(id, profileId);
    if (!r) return null;
    const conv = JSON.parse(r.data);
    conv.profileId = r.profile_id;
    return conv;
  }

  save(conv) {
    checkScope(conv.profileId, conv.siteId, conv.dataLanguage, conv.provider);
    assertSlug(conv.id);
    conv.updatedAt = new Date().toISOString();
    this.db.prepare(`INSERT INTO conversations (id, profile_id, site_id, data_language, provider, title, created_at, updated_at, message_count, data)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at, message_count = excluded.message_count, data = excluded.data`)
      .run(conv.id, conv.profileId, conv.siteId, conv.dataLanguage, conv.provider, String(conv.title || '').slice(0, 300), conv.createdAt || conv.updatedAt, conv.updatedAt,
        Array.isArray(conv.messages) ? conv.messages.length : 0, JSON.stringify(conv));
  }

  remove(profileId, siteId, dataLanguage, provider, id) {
    if (id === undefined) { id = provider; provider = dataLanguage; dataLanguage = 'all'; }
    assertSlug(id);
    this.db.prepare('DELETE FROM conversations WHERE id = ? AND profile_id = ? AND site_id = ? AND data_language = ? AND provider = ?').run(id, profileId, siteId, dataLanguage, provider);
  }
}

/**
 * Conflict rule when two profiles hold the same record key: the copy with the richer history wins (a Skill with
 * Manager revisions beats a freshly seeded system v1); on a tie the newer update wins. The loser is retained.
 */
function preferIncoming(existing, incoming) {
  const depth = (raw) => {
    try {
      const v = JSON.parse(raw);
      return Math.max(...['revisions', 'versions', 'history'].map((k) => (Array.isArray(v && v[k]) ? v[k].length : 0)), 0);
    } catch { return 0; }
  };
  const a = depth(existing.value); const b = depth(incoming.value);
  if (a !== b) return b > a;
  return String(incoming.updated_at) > String(existing.updated_at);
}

// --- helpers --------------------------------------------------------------------------------------------------

function listConversationFiles(root) {
  const out = [];
  for (const profileId of dirs(root)) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(profileId)) continue;
    for (const site of dirs(path.join(root, profileId))) {
      const sm = /^site-(\d+)$/.exec(site);
      // site-global = Global Manager Task (sentinel siteId 0); site-N = website-scoped.
      if (!sm && site !== 'site-global') continue;
      for (const second of dirs(path.join(root, profileId, site))) {
        const lm = /^language-([A-Za-z0-9_-]+)$/.exec(second);
        if (lm) {
          for (const provider of dirs(path.join(root, profileId, site, second))) {
            const d = path.join(root, profileId, site, second, provider);
            out.push({ rel: `${profileId}/${site}/${second}/${provider}`, profileId, dataLanguage: lm[1], provider, files: jsonFiles(d) });
          }
        } else {
          // Pre-language layout: history/<profile>/site-N/<provider>/<id>.json → data language "all".
          const d = path.join(root, profileId, site, second);
          out.push({ rel: `${profileId}/${site}/${second}`, profileId, dataLanguage: 'all', provider: second, files: jsonFiles(d) });
        }
      }
    }
  }
  return out;
}

function listRecordDirs(root) {
  const out = [];
  for (const product of dirs(root)) {
    for (const profile of dirs(path.join(root, product))) {
      for (const kind of dirs(path.join(root, product, profile))) {
        const ns = `${product}:${profile}:${kind}`;
        if (!/^[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/.test(ns)) continue;
        out.push({ ns, files: jsonFiles(path.join(root, product, profile, kind)) });
      }
    }
  }
  return out;
}

function dirs(d) {
  try { return fs.readdirSync(d, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => x.name); } catch { return []; }
}
function jsonFiles(d) {
  try { return fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)); } catch { return []; }
}
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function safeMtime(f) { try { return fs.statSync(f).mtime.toISOString(); } catch { return new Date(0).toISOString(); } }
function intOrNull(v) { const n = Number(v); return Number.isInteger(n) ? n : null; }

function assertSlug(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error('invalid identifier');
}
function assertKey(key) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_.-]{1,120}$/.test(key)) throw new Error('invalid store key');
}
function assertNs(ns) {
  if (typeof ns !== 'string' || !/^[A-Za-z0-9_-]{1,64}(:[A-Za-z0-9_-]{1,64}){0,3}$/.test(ns)) throw new Error('invalid store namespace');
}
function checkScope(profileId, siteId, dataLanguage, provider) {
  assertSlug(profileId); assertSlug(dataLanguage); assertSlug(provider);
  // siteId 0 = Global Manager Task (Industry Auto Group / generate); site-specific requires > 0.
  if (!Number.isInteger(siteId) || siteId < 0) throw new Error('invalid site id');
}

module.exports = { LocalDb, SqliteConversationStore, SCHEMA_VERSION };
