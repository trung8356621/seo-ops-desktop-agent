'use strict';
/*
 * READ-ONLY production probe for Prepare lifecycle state: prep:workspace aggregate plus, per website,
 * foundation.status and foundation.strategy (GET only). No AI, no research, no approval.
 * Runs on a throwaway copy of the sealed DEV profile.
 *
 * Usage: node test/e2e/prepare-state-probe-prod.js <outFile.json>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth'];

(async () => {
  const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'prepare-probe.json'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-prepprobe-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  const R = { at: new Date().toISOString(), sites: {} };
  try {
    const page = await app.firstWindow();
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    const call = (fn, ...a) => page.evaluate(fn, ...a);
    const sites = await call(async () => { const r = await window.agent.seoState(); return r.ok ? (r.data.sites || []).map((s) => ({ id: s.siteId, label: s.domain || null })) : []; });
    R.site_list = sites;
    R.workspace = await call((s) => window.agent.prepare.workspace(s, { fresh: true }), sites);
    for (const s of sites) {
      const st = await call((id) => window.agent.foundation.status(id), s.id);
      const strat = await call((id) => window.agent.foundation.strategy(id), s.id);
      const sd = strat.ok ? strat.data : null;
      const brief = (v) => v ? { version: v.version, status: v.status, state: v.state, methodology_current: v.methodology_current, confirmed_at: v.confirmed_at, created_at: v.created_at } : null;
      R.sites[s.id] = {
        domain: s.label,
        status: st.ok ? { state: st.data.state, gate: st.data.gate, unlocked: st.data.unlocked, industry_init: st.data.industry_init, strategy_init: st.data.strategy_init, strategy: st.data.strategy, coverage: st.data.coverage && { inventory_total: st.data.coverage.inventory_total, evaluated: st.data.coverage.evaluated, by_state: st.data.coverage.by_state } } : { error: st.error },
        strategy: sd ? { keys: Object.keys(sd), active: brief(sd.active), draft: brief(sd.draft), versions: (sd.versions || []).map(brief) } : { error: strat.error },
      };
      await page.waitForTimeout(1500);
    }
  } catch (e) { R.error = String(e && e.stack || e); } finally {
    fs.writeFileSync(out, JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
    console.log('written', out);
  }
})();
