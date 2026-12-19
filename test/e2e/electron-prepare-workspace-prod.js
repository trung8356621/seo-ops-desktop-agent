'use strict';
/*
 * Prepare Owner workspace — READ-ONLY verification on production (real Electron UI).
 *
 * Runs on a throwaway COPY of the Owner's Desktop profile (the real profile is never modified). Optionally seals a
 * temporary Desktop Manager key into the copy (PW_KEY_FILE: read once, deleted). No research run, no approval, no
 * write: only the Owner workspace, each website's detail and the Market Research review views are opened.
 *
 * Usage: node test/e2e/electron-prepare-workspace-prod.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(process.env.APPDATA || '', 'seo-ops-desktop-agent');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth'];

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'prepare-workspace-prod'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-pwprod-'));
  const keyFile = process.env.PW_KEY_FILE || null;
  for (const f of COPY) if (!(keyFile && f === 'seo-ops-key.bin') && fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  const R = { started_at: new Date().toISOString(), mode: 'read-only', steps: {} };
  const log = (k, v) => { R.steps[k] = v; console.log(k, JSON.stringify(v).slice(0, 700)); };
  let page;
  const errors = [];
  // Tall elements: the app scrolls inside .workspace, so grow the window to the element before capturing it.
  const shot = async (name, loc, full = false) => {
    if (!loc) return page.screenshot({ path: path.join(outDir, name), fullPage: full });
    const box = await loc.boundingBox().catch(() => null);
    const tall = box && box.height > 950 - 120;
    if (tall) { await page.setViewportSize({ width: 1500, height: Math.min(Math.ceil(box.height) + 260, 7000) }); await page.waitForTimeout(250); }
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    await loc.screenshot({ path: path.join(outDir, name) });
    if (tall) await page.setViewportSize({ width: 1500, height: 950 });
  };
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1500, height: 950 }).catch(() => {});
    if (keyFile) {
      let key = fs.readFileSync(keyFile, 'utf8').trim();
      fs.rmSync(keyFile, { force: true });
      if (!/^ext_agent_\S{16,}$/.test(key)) throw new Error('temporary key file does not hold an External Agent key');
      const saved = await page.evaluate(async (k) => { const r = await window.agent.saveSettings({ key: k }); return { ok: r.ok, keyConfigured: r.ok && r.data.keyConfigured }; }, key);
      key = null;
      log('temporary_key_sealed', saved);
      await page.evaluate(() => window.agent.connect());
      await page.reload();
    }
    const connected = await page.locator('.who .pill-ok').waitFor({ timeout: 60000 }).then(() => true).catch(() => false);
    if (!connected) {
      await shot('P00-not-connected.png');
      log('connection', { connected: false, banner: (await page.locator('.banner').first().innerText().catch(() => '')).slice(0, 300) });
      R.not_connected = true;
      return;
    }
    log('connection', await page.evaluate(async () => { const r = await window.agent.seoState(); const c = r.ok && r.data && r.data.connection; return c ? { id: c.id, name: c.name } : r.ok; }));
    await page.waitForTimeout(Number(process.env.PW_SETTLE_MS || 30000)); // let start-up reads drain (small php-fpm pool)

    // ---- Owner workspace ----------------------------------------------------------------------------
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="overview"]').click();
    await page.locator('[data-pw-matrix], [data-pw-unassigned]').first().waitFor({ timeout: 240000 });
    await page.waitForTimeout(1000);
    await shot('P01-owner-overview.png', page.locator('[data-prepare-owner]'));
    const ws = await page.evaluate(() => {
      const t = (el) => (el ? el.innerText.trim() : null);
      return {
        kpis: t(document.querySelector('[data-pw-owner-kpis]')),
        next: document.querySelector('[data-pw-next]') && document.querySelector('[data-pw-next]').getAttribute('data-pw-next'),
        partial: t(document.querySelector('[data-pw-partial]')),
        clusters: [...document.querySelectorAll('[data-pw-cluster]')].map((c) => ({
          key: c.getAttribute('data-pw-cluster'),
          readiness: (c.querySelector('[data-pw-readiness]') || {}).getAttribute ? c.querySelector('[data-pw-readiness]').getAttribute('data-pw-readiness') : null,
          industry: t(c.querySelector('[data-pw-industry]')),
          research: t(c.querySelector('[data-pw-research]')),
          rows: [...c.querySelectorAll('[data-pw-site]')].map((r) => ({ site: r.getAttribute('data-pw-site'), cells: [...r.querySelectorAll('[data-pw-state]')].map((x) => x.getAttribute('data-pw-state')), keyword: t(r.querySelectorAll('td')[6]) })),
        })),
        unassigned: [...document.querySelectorAll('[data-pw-unassigned-site]')].map((r) => r.getAttribute('data-pw-unassigned-site')),
      };
    });
    log('workspace', ws);
    const firstCluster = page.locator('[data-pw-cluster]').first();
    await shot('P02-cluster-cards-and-matrix.png', firstCluster);

    // ---- Every website's detail ---------------------------------------------------------------------
    const sites = ws.clusters.flatMap((c) => c.rows.map((r) => r.site));
    const details = {};
    for (const d of sites) {
      await page.locator(`[data-pw-detail="${d}"]`).click();
      const det = page.locator(`[data-pw-site-detail="${d}"]`);
      await det.waitFor({ timeout: 30000 });
      await det.locator('text=Đang đọc Strategy…').waitFor({ state: 'detached', timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(300);
      details[d] = {
        direction: (await det.locator('[data-pw-detail-direction]').innerText()).slice(0, 600),
        strategy: (await det.locator('[data-pw-detail-strategy]').innerText()).slice(0, 600),
        foundation: (await det.locator('[data-pw-detail-foundation]').innerText()).slice(0, 400),
      };
      await shot(`P03-site-${d}.png`, det);
    }
    log('site_details', details);

    // ---- Market Research review: cluster and website views (no decision clicked) ---------------------
    await page.locator('[data-pw-open="market-research"]').first().click();
    await page.locator('[data-mr-discovery], [data-mr-view]').first().waitFor({ timeout: 120000 });
    await page.locator('[data-mr-tab="review"]').click();
    const hasReview = await page.locator('[data-mr-review]').waitFor({ timeout: 120000 }).then(() => true).catch(() => false);
    if (hasReview) {
      await page.locator('[data-mr-site-compare], [data-mr-views] .muted').first().waitFor({ timeout: 120000 }).catch(() => {});
      await page.locator('[data-mr-site-compare]').waitFor({ timeout: 120000 }).catch(() => {});
      await page.waitForTimeout(800);
      await shot('P04-mr-cluster-view.png', page.locator('[data-mr-views]'));
      const cluster = await page.evaluate(() => ({
        status: document.querySelector('[data-mr-review]').getAttribute('data-mr-review'),
        bars: [...document.querySelectorAll('[data-mr-site-bar]')].map((e) => e.getAttribute('data-mr-site-bar')),
        table: [...document.querySelectorAll('[data-mr-site-table] tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.trim())),
        scopeMix: document.querySelector('[data-mr-scope-mix]') && document.querySelector('[data-mr-scope-mix]').getAttribute('data-mr-scope-mix'),
        siteScope: [...document.querySelectorAll('[data-mr-site-scope] tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.trim())),
        numericSiteLabels: /chỉ cho site \d|· \d+, \d+/.test(document.querySelector('[data-mr-views]').innerText),
      }));
      log('mr_cluster_view', cluster);
      await page.locator('[data-mr-view-tab="site"]').click();
      const perSite = {};
      for (const d of cluster.bars.length ? cluster.bars : sites) {
        await page.locator(`[data-mr-site-tab="${d}"]`).click();
        await page.locator(`[data-mr-site-view="${d}"]`).waitFor({ timeout: 15000 });
        await page.waitForTimeout(250);
        perSite[d] = await page.evaluate(() => ({
          kpis: (document.querySelector('[data-mr-site-kpis]') || { innerText: '' }).innerText.replace(/\n/g, ' | '),
          months: document.querySelector('[data-mr-months]') && document.querySelector('[data-mr-months]').getAttribute('data-mr-months'),
          groups: [...document.querySelectorAll('[data-mr-site-group]')].map((g) => `${g.getAttribute('data-mr-site-group')}:${g.querySelectorAll('[data-mr-finding]').length}`),
          queries: document.querySelector('[data-mr-site-queries]') && document.querySelector('[data-mr-site-queries]').getAttribute('data-mr-site-queries'),
          sources: (document.querySelector('[data-mr-site-view] [data-mr-sources] summary') || { innerText: '' }).innerText,
        }));
        await shot(`P05-mr-site-${d}.png`, page.locator('[data-mr-views]'));
      }
      log('mr_site_views', perSite);
      R.decision_buttons_clicked = 0;
    } else log('mr_review', 'no review available');
    R.console_errors = errors.filter((e) => !/favicon|DevTools|Autofill/i.test(e)).slice(0, 10);
  } catch (e) {
    R.error = String(e && e.stack || e);
    console.error(e);
    if (page) await shot('P99-failure.png').catch(() => {});
  } finally {
    R.ended_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'prod-workspace-result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
    process.exit(R.error ? 1 : R.not_connected ? 2 : 0);
  }
})();
