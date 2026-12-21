'use strict';
/*
 * READ-ONLY production probe for the six-website draft staff plan (GET only).
 * Reads: Planning settings + capacity (writers), catalog (topics), Prepare readiness, session board, history,
 * the backend's own NEW/REWRITE candidates per website (same filters Planning uses), and child plan items if a
 * session exists. No session is created, nothing is approved or assigned, no AI, no SerpApi.
 * Runs on a throwaway copy of the sealed DEV profile.
 *
 * Usage: node test/e2e/planning-work-plan-probe-prod.js <outFile.json>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth'];

(async () => {
  const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'planning-work-plan-probe.json'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-planprobe-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  const R = { at: new Date().toISOString(), read_only: true, sites: {} };
  try {
    const page = await app.firstWindow();
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    const call = (fn, ...a) => page.evaluate(fn, ...a);
    const pause = () => page.waitForTimeout(1200); // 60/min API limit
    const sites = await call(async () => { const r = await window.agent.seoState(); return r.ok ? (r.data.sites || []).map((s) => ({ id: s.siteId, domain: s.domain || null })) : []; });
    R.site_list = sites;
    R.settings = await call(() => window.agent.planning.settings()); await pause();
    R.catalog = await call(() => window.agent.planning.catalog()); await pause();
    R.prepare = await call(() => window.agent.planning.prepareReadiness()); await pause();
    R.board = await call(() => window.agent.planning.sessionBoard(null)); await pause();
    R.history = await call(() => window.agent.planning.historySessions()); await pause();
    for (const s of sites) {
      const kw = await call((id) => window.agent.planning.keywordSearch(id, ''), s.id); await pause();
      const ar = await call((id) => window.agent.planning.articleSearch(id, ''), s.id); await pause();
      R.sites[s.id] = { domain: s.domain, new_candidates: kw, rewrite_candidates: ar };
    }
    const board = R.board && R.board.ok ? R.board.data : null;
    if (board && board.child_plans) {
      R.child_plan_items = {};
      for (const p of [].concat(board.child_plans.new || [], board.child_plans.rewrite || [])) {
        R.child_plan_items[p.plan_ref] = await call((ref) => window.agent.planning.planShow(ref), p.plan_ref); await pause();
      }
    }
  } catch (e) { R.error = String(e && e.stack || e); } finally {
    fs.writeFileSync(out, JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
    console.log('written', out);
  }
})();
