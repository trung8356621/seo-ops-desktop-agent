'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { sanitizeProviderPrefs } = require('../provider-session-config');
const { sanitizeProviderQuota } = require('../provider-quota');

const ALLOWED_FOUNDATION_BATCH = Object.freeze([50, 100, 200]);

const DEFAULTS = Object.freeze({
  baseUrl: '',
  agyPath: '',
  codexPath: '',
  opencodePath: '',
  fostaBaseUrl: 'https://codex.fosta.app/v1',
  fostaModel: 'gpt-6.2-sol',
  sandbox: true,
  autoAllowSeoTools: true,
  riskAcceptance: {},
  /** Per-provider Owner choices for ACP model / thought level (discovered values only; never a hardcoded catalog). */
  providerModels: {},
  /** Provider/Model quota holds detected from Provider notices (Main only; expire at reset_at). */
  providerQuota: {},
  /** Keyword Foundation Opt V2 reasoning batch size (pinned at run start). */
  foundationReasoningBatchSize: 50,
});

/**
 * Local settings. The SEO-OPS connection key is encrypted with the OS keystore (Electron safeStorage)
 * and never returned to the renderer. Native provider credentials are not stored here at all.
 */
class SettingsStore {
  constructor(dir, safeStorage) {
    this.file = path.join(dir, 'settings.json');
    this.keyFile = path.join(dir, 'seo-ops-key.bin');
    this.fostaKeyFile = path.join(dir, 'fosta-api-key.bin');
    this.safeStorage = safeStorage;
    fs.mkdirSync(dir, { recursive: true });
  }

  get() {
    let stored = {};
    try { stored = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* defaults */ }
    return { ...DEFAULTS, ...pick(stored) };
  }

  update(patch) {
    const next = { ...this.get(), ...pick(patch) };
    fs.writeFileSync(this.file, JSON.stringify(next, null, 2));
    return next;
  }

  hasKey() { return fs.existsSync(this.keyFile); }

  setKey(key) {
    const value = String(key || '').trim();
    if (value === '') { if (this.hasKey()) fs.unlinkSync(this.keyFile); return; }
    if (!this.safeStorage.isEncryptionAvailable()) throw new Error('OS encryption is not available; key not saved.');
    fs.writeFileSync(this.keyFile, this.safeStorage.encryptString(value));
  }

  getKey() {
    if (!this.hasKey()) return null;
    return this.safeStorage.decryptString(fs.readFileSync(this.keyFile));
  }

  hasFostaKey() { return fs.existsSync(this.fostaKeyFile); }
  setFostaKey(key) { this.setSecret(this.fostaKeyFile, key); }
  getFostaKey() { return this.getSecret(this.fostaKeyFile); }
  setSecret(file, secret) {
    const value = String(secret || '').trim();
    if (!value) { if (fs.existsSync(file)) fs.unlinkSync(file); return; }
    if (!this.safeStorage.isEncryptionAvailable()) throw new Error('OS encryption is not available; credential not saved.');
    fs.writeFileSync(file, this.safeStorage.encryptString(value));
  }
  getSecret(file) { return fs.existsSync(file) ? this.safeStorage.decryptString(fs.readFileSync(file)) : null; }

  /** Renderer-safe view. */
  publicView() {
    return { ...this.get(), keyConfigured: this.hasKey(), fostaKeyConfigured: this.hasFostaKey() };
  }
}

function pick(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  if (typeof obj.baseUrl === 'string') out.baseUrl = obj.baseUrl.trim();
  if (typeof obj.agyPath === 'string') out.agyPath = obj.agyPath.trim();
  if (typeof obj.codexPath === 'string') out.codexPath = obj.codexPath.trim();
  if (typeof obj.opencodePath === 'string') out.opencodePath = obj.opencodePath.trim();
  if (typeof obj.fostaBaseUrl === 'string') out.fostaBaseUrl = obj.fostaBaseUrl.trim();
  if (typeof obj.fostaModel === 'string') out.fostaModel = obj.fostaModel.trim();
  if (typeof obj.sandbox === 'boolean') out.sandbox = obj.sandbox;
  if (typeof obj.autoAllowSeoTools === 'boolean') out.autoAllowSeoTools = obj.autoAllowSeoTools;
  if (obj.riskAcceptance && typeof obj.riskAcceptance === 'object' && !Array.isArray(obj.riskAcceptance)) {
    // Written only by the main-process consent dialog (providers:acceptRisk), never by settings:save.
    const ra = {};
    for (const [id, v] of Object.entries(obj.riskAcceptance)) {
      if (/^[a-z0-9-]{1,64}$/.test(id) && v && typeof v.findingId === 'string' && v.findingId.length <= 128) {
        ra[id] = { findingId: v.findingId, at: typeof v.at === 'string' ? v.at.slice(0, 40) : null };
      }
    }
    out.riskAcceptance = ra;
  }
  if (obj.providerModels !== undefined) {
    out.providerModels = sanitizeProviderPrefs(obj.providerModels);
  }
  if (obj.providerQuota !== undefined) {
    out.providerQuota = sanitizeProviderQuota(obj.providerQuota);
  }
  if (obj.foundationReasoningBatchSize !== undefined) {
    const n = Number(obj.foundationReasoningBatchSize);
    if (ALLOWED_FOUNDATION_BATCH.includes(n)) out.foundationReasoningBatchSize = n;
  }
  return out;
}

module.exports = { SettingsStore, DEFAULTS, ALLOWED_FOUNDATION_BATCH };
