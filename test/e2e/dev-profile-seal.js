'use strict';
/*
 * Seals a development Desktop Manager key into a dedicated, persistent DEV profile (never the Owner's own profile).
 *
 * The key is stored the way Desktop stores every connection key: encrypted with Electron safeStorage (Windows DPAPI,
 * bound to this Windows account) in <profile>/seo-ops-key.bin. The plaintext key file is read once and deleted.
 * A new profile is seeded from the Owner profile (settings, installed skills, imported datasets, provider auth state)
 * without the Owner's key. Acceptance scripts then run on throwaway COPIES of this profile, e.g.
 *   PW_OWNER_PROFILE=<dev profile> node test/e2e/electron-prepare-workspace-prod.js <outDir>
 *
 * Usage: DEV_PROFILE=<dir> DEV_KEY_FILE=<file> node test/e2e/dev-profile-seal.js
 */
const fs = require('node:fs');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.DEV_SEED_PROFILE || path.join(process.env.APPDATA || '', 'seo-ops-desktop-agent');
const SEED = ['settings.json', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth'];

(async () => {
  const profile = process.env.DEV_PROFILE;
  const keyFile = process.env.DEV_KEY_FILE;
  if (!profile || !keyFile) throw new Error('DEV_PROFILE and DEV_KEY_FILE are required');
  if (path.resolve(profile).toLowerCase() === path.resolve(OWNER).toLowerCase()) throw new Error('refusing to write the Owner profile');
  const fresh = !fs.existsSync(path.join(profile, 'settings.json'));
  fs.mkdirSync(profile, { recursive: true });
  if (fresh) for (const f of SEED) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(profile, f), { recursive: true });
  let key = fs.readFileSync(keyFile, 'utf8').trim();
  fs.rmSync(keyFile, { force: true });
  if (!/^ext_agent_\S{16,}$/.test(key)) throw new Error('key file does not hold an External Agent key');
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: profile } });
  const out = { profile_seeded: fresh };
  try {
    const page = await app.firstWindow();
    const saved = await page.evaluate(async (k) => { const r = await window.agent.saveSettings({ key: k }); return { ok: r.ok, keyConfigured: r.ok && r.data.keyConfigured }; }, key);
    key = null;
    out.saved = saved;
    await page.evaluate(() => window.agent.connect());
    await page.reload();
    out.connected = await page.locator('.who .pill-ok').waitFor({ timeout: 90000 }).then(() => true).catch(() => false);
    out.connection = await page.evaluate(async () => {
      const r = await window.agent.seoState();
      const d = r.ok ? r.data : null;
      const c = d && d.connection;
      const sites = d && (d.resources || d.sites);
      return { connection: c ? { id: c.id, name: c.name, audience: c.audience } : null, sites: Array.isArray(sites) ? sites.map((s) => s.label || s.domain || s.id) : null };
    }).catch((e) => String(e));
    out.who = await page.locator('.who').innerText().catch(() => null);
  } finally {
    await app.close().catch(() => {});
  }
  out.key_file_deleted = !fs.existsSync(keyFile);
  out.sealed_file = fs.existsSync(path.join(profile, 'seo-ops-key.bin'));
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.connected ? 0 : 2);
})().catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });
