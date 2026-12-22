'use strict';
/*
 * READ-ONLY production export of the Keyword Foundation decision data of one website (GET only): run status, every
 * reviewed ledger row (proposal, state, decision source), Canonical Tags (active + waiting) and the Tag status.
 * Input of an offline replay of the Auto Allow policy (FoundationAutoAllowPolicy). No AI, no decision, no write.
 * Runs on a throwaway copy of the sealed DEV profile. The output holds real data: keep it outside the repository.
 *
 * Usage: node test/e2e/foundation-decisions-probe-prod.js <outFile.json> [siteId=2]
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'manager', 'skill-ecosystem', 'provider-auth'];

(async () => {
  const out = path.resolve(process.argv[2]);
  const site = Number(process.argv[3] || 2);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-fndprobe-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  const R = { at: new Date().toISOString(), site_id: site, pages: 0, items: [] };
  try {
    const page = await app.firstWindow();
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    const read = async (name, ...a) => {
      const r = await page.evaluate(([n, args]) => window.agent.foundation[n](...args), [name, a]);
      if (!r || !r.ok) throw new Error(`${name}: ${JSON.stringify(r && r.error)}`);
      return r.data;
    };
    R.status = await read('status', site);
    const run = R.status.run_ref;
    R.tags_status = await read('tagsStatus', site);
    R.tags_review = await read('tagsReview', site);
    R.tag_index = await read('tagIndex', site);
    for (let p = 1; p <= 60; p += 1) {
      const d = await read('review', site, run, { category: 'all', page: p, per_page: 200 });
      if (p === 1) R.first_page = { ...d, items: undefined };
      const items = d.items || [];
      R.items.push(...items);
      R.pages = p;
      if (!items.length || R.items.length >= Number(d.total || 0)) break;
      await page.waitForTimeout(1200);
    }
  } catch (e) { R.error = String((e && e.stack) || e); process.exitCode = 1; } finally {
    fs.writeFileSync(out, JSON.stringify(R, null, 1));
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
    console.log('written', out, 'items', R.items.length, R.error || '');
  }
})();
