'use strict';
/*
 * READ-ONLY production screenshots of Prepare (before/after UX consolidation).
 * Overview, then each module for every website, then the Market Research review tab (top and full).
 * Market Research write channels are replaced by refusing stubs; nothing is approved, rejected, reopened or run.
 * Runs on a throwaway copy of the sealed DEV profile.
 *
 * Usage: node test/e2e/electron-prepare-ux-shots-prod.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth'];
const WRITES = ['mr:approve', 'mr:reject', 'mr:reopen', 'mr:cancel', 'mr:start', 'mr:resume', 'mr:requestChanges', 'mr:auditApply', 'mr:applyAudit', 'mr:openRevision', 'mr:acknowledgeGaps', 'mr:auditAgain', 'mr:serpAgentAudit', 'mr:quickAudit', 'mr:capabilityDiscovery'];

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'prepare-ux-shots'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-uxshots-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  const R = { started_at: new Date().toISOString(), mode: 'read-only (production)', shots: [], texts: {}, writes_attempted: [] };
  let page;
  const errors = [];
  const shot = async (name, full = false) => { await page.screenshot({ path: path.join(outDir, name), fullPage: full }); R.shots.push(name); };
  // The app scrolls inside .content: grow the window to the content to capture a whole module.
  const tall = async (name) => {
    const h = await page.evaluate(() => { const c = document.querySelector('.content'); return c ? c.scrollHeight + 140 : 950; });
    await page.setViewportSize({ width: 1400, height: Math.min(Math.max(h, 900), 6000) });
    await page.waitForTimeout(300);
    await shot(name);
    await page.setViewportSize({ width: 1400, height: 900 });
  };
  const text = async (key, sel) => { R.texts[key] = (await page.locator(sel).first().innerText().catch(() => '')).slice(0, 4000); };
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await app.evaluate(({ ipcMain }, chans) => {
      for (const ch of chans) {
        try { ipcMain.removeHandler(ch); ipcMain.handle(ch, () => { global.__mrWrites = (global.__mrWrites || []).concat(ch); return { ok: false, error: { kind: 'blocked', message: 'read-only acceptance' } }; }); } catch { /* not registered */ }
      }
    }, WRITES);
    await page.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    await page.waitForTimeout(Number(process.env.PW_SETTLE_MS || 15000));
    const sites = await page.evaluate(async () => { const r = await window.agent.seoState(); return r.ok ? (r.data.sites || []).map((s) => ({ id: String(s.siteId), label: s.domain })) : []; });
    R.sites = sites;

    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="overview"]').click();
    await page.locator('[data-prepare-owner]').waitFor({ timeout: 240000 });
    await page.waitForTimeout(1500);
    await tall('00-overview.png');
    await text('overview', '[data-prepare-owner]');

    await page.locator('[data-prepare-tab="settings"]').click();
    await page.waitForTimeout(800);
    await page.locator('[data-prepare-step="industry"]').click();
    await page.waitForTimeout(4000);
    await shot('01-industry.png');
    await text('industry', '[data-prepare-settings]');

    await page.locator('[data-prepare-step="market-research"]').click();
    await page.locator('[data-mr-view], [data-mr-presence="error"]').first().waitFor({ timeout: 240000 });
    await page.waitForTimeout(3000);
    await shot('02-market-research.png');
    await page.locator('[data-mr-tab="review"]').click();
    await page.locator('[data-mr-review]').waitFor({ timeout: 180000 });
    await page.waitForTimeout(4000);
    await shot('03-market-review-top.png');
    await text('market_review_top', '[data-mr-view]');
    await tall('04-market-review-full.png');

    for (const step of ['website-strategy', 'master-strategy', 'foundation']) {
      await page.locator(`[data-prepare-step="${step}"]`).click();
      const sel = page.locator(`[data-prepare-site-select="${step}"]`);
      await sel.waitFor({ timeout: 30000 });
      for (const s of sites) {
        await sel.selectOption(s.id);
        await page.waitForTimeout(Number(process.env.PW_STEP_MS || 6000));
        await page.locator(`[data-prepare-life-loading="${step}"]`).waitFor({ state: 'detached', timeout: 60000 }).catch(() => {});
        await page.waitForTimeout(1500);
        await shot(`${step}-${s.label}.png`);
        await text(`${step}:${s.label}`, '[data-prepare-step-detail]');
      }
    }
    await page.locator('[data-prepare-step="market-research"]').click();
    await page.waitForTimeout(500);
    await page.locator('[data-prepare-tab="overview"]').click();
    await page.locator('[data-prepare-owner]').waitFor({ timeout: 240000 });
  } catch (e) {
    R.error = String(e && e.message).slice(0, 500);
    if (page) await shot('99-error.png').catch(() => {});
  } finally {
    R.writes_attempted = await app.evaluate(() => global.__mrWrites || []).catch(() => ['unknown']);
    R.console_errors = errors.slice(0, 20);
    R.finished_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
    console.log('done', R.error || 'ok', 'writes:', JSON.stringify(R.writes_attempted), 'shots:', R.shots.length);
  }
})();
