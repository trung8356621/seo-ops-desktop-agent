'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Local conversation history, isolated per SEO-OPS profile (server + connection), website and provider:
 *   <root>/<profileId>/site-<siteId>/language-<code>/<provider>/<conversationId>.json
 * A conversation is bound to one site, data language and provider; its provider session id is never reused elsewhere.
 */
class ConversationStore {
  constructor(root) { this.root = root; }

  dir(profileId, siteId, dataLanguage, provider) {
    if (provider === undefined) { provider = dataLanguage; dataLanguage = 'all'; }
    assertSlug(profileId); assertSlug(dataLanguage); assertSlug(provider);
    // siteId 0 = global Manager tasks (Industry Auto Group / generate) — not a Growth-gated website turn.
    if (!Number.isInteger(siteId) || siteId < 0) throw new Error('invalid site id');
    const siteSeg = siteId === 0 ? 'site-global' : `site-${siteId}`;
    return path.join(this.root, profileId, siteSeg, `language-${dataLanguage}`, provider);
  }

  list(profileId, siteId, dataLanguage, provider) {
    if (provider === undefined) { provider = dataLanguage; dataLanguage = 'all'; }
    const dir = this.dir(profileId, siteId, dataLanguage, provider);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
      .map((f) => this.readFile(path.join(dir, f)))
      .filter(Boolean)
      .map(({ id, title, updatedAt, messages }) => ({ id, title, updatedAt, messageCount: messages.length }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  create(profileId, siteId, dataLanguage, provider) {
    if (provider === undefined) { provider = dataLanguage; dataLanguage = 'all'; }
    const conv = {
      id: crypto.randomUUID(),
      profileId, siteId, dataLanguage, provider,
      providerSessionId: null,
      title: 'Hội thoại mới',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [],
    };
    this.save(conv);
    return conv;
  }

  get(profileId, siteId, dataLanguage, provider, id) {
    if (id === undefined) { id = provider; provider = dataLanguage; dataLanguage = 'all'; }
    assertSlug(id);
    const conv = this.readFile(path.join(this.dir(profileId, siteId, dataLanguage, provider), `${id}.json`));
    if (!conv || conv.profileId !== profileId || conv.siteId !== siteId || conv.dataLanguage !== dataLanguage || conv.provider !== provider) return null;
    return conv;
  }

  /** Profile-scoped lookup by id (Global Task recovery when dataLanguage differs). */
  findById(profileId, id) {
    assertSlug(profileId); assertSlug(id);
    const root = path.join(this.root, profileId);
    if (!fs.existsSync(root)) return null;
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) stack.push(full);
        else if (ent.isFile() && ent.name === `${id}.json`) {
          const conv = this.readFile(full);
          if (conv && conv.profileId === profileId) return conv;
        }
      }
    }
    return null;
  }

  save(conv) {
    const dir = this.dir(conv.profileId, conv.siteId, conv.dataLanguage, conv.provider);
    fs.mkdirSync(dir, { recursive: true });
    conv.updatedAt = new Date().toISOString();
    const file = path.join(dir, `${conv.id}.json`);
    fs.writeFileSync(file + '.tmp', JSON.stringify(conv, null, 2));
    fs.renameSync(file + '.tmp', file);
  }

  remove(profileId, siteId, dataLanguage, provider, id) {
    if (id === undefined) { id = provider; provider = dataLanguage; dataLanguage = 'all'; }
    assertSlug(id);
    const file = path.join(this.dir(profileId, siteId, dataLanguage, provider), `${id}.json`);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }

  readFile(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  }
}

function assertSlug(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error('invalid identifier');
}

/**
 * Profile id (V0.5 WP1): stable per SEO-OPS server + account owner, so replacing or rotating a connection key
 * never orphans local conversations, Plans, Skills or Templates. No key material is hashed.
 */
function profileIdFor(baseUrl, connection) {
  const owner = connection && connection.account_owner_id;
  if (owner === undefined || owner === null || owner === '') return legacyProfileIdFor(baseUrl, connection);
  return crypto.createHash('sha256').update(`${baseUrl}|account:${owner}`).digest('hex').slice(0, 16);
}

/** Pre-V0.5 profile id: server + connection id + account owner (changed whenever the connection was replaced). */
function legacyProfileIdFor(baseUrl, connection) {
  const basis = `${baseUrl}|${connection && connection.id}|${connection && connection.account_owner_id}`;
  return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 16);
}

/**
 * Legacy profile ids that belonged to the same server + account (any earlier connection id up to the current one
 * plus a margin). Used to adopt orphaned local data after a key was replaced.
 */
function legacyProfileCandidates(baseUrl, connection, maxId = null) {
  const current = Number(connection && connection.id) || 0;
  const upto = Math.max(current + 50, Number(maxId) || 0, 200);
  const out = new Map();
  for (let id = 1; id <= upto; id++) out.set(legacyProfileIdFor(baseUrl, { id, account_owner_id: connection && connection.account_owner_id }), id);
  return out;
}

module.exports = { ConversationStore, profileIdFor, legacyProfileIdFor, legacyProfileCandidates };
