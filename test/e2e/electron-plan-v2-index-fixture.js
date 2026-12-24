'use strict';
/*
 * Native Manager V0.4 — isolated Plan V2 index-chip rendering fixture (Electron UI).
 * Production Index Health is empty (no stored GSC rows), so the stored-Index-Health branch of the plan view is
 * proven here with SYNTHETIC data: fake SEO-OPS server + temporary user-data profile + a Plan V2 record whose
 * hydration snapshot carries stored index_health values. No production data, no external indexing check.
 *
 * Cases: (1) authoritative published_at + URL + stored GSC "indexed"; (2) published_at + URL + stored
 * "not_indexed"; (3) imported article without published_at (created_at present, must not be used) + URL;
 * (4) article without authoritative URL (no site: link).
 *
 * Usage: node test/e2e/electron-plan-v2-index-fixture.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');
const { PlanV2Service } = require('../../src/main/core/plans/plan-v2');
const { JsonStore } = require('../../src/main/core/store/json-store');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ENV = {
  schema: 'native-manager.output.v2', kind: 'decision', scope: { site: 'site:5', data_language: 'vi' }, summary: 'FIXTURE — Index chip rendering (synthetic data).',
  plan: {
    title: 'FIXTURE Index Health rendering', objective: 'Render stored Index Health, publication year and site: link from system data.',
    groups: [{ id: 'g1', key: 'fixture-rewrite', title: 'FIXTURE — viết lại 4 bài mẫu', problem: 'Synthetic', direction: 'Synthetic', item_type: 'article', action: 'article.rewrite',
      population: 'request.records', evaluated: 4, method: 'fixture',
      items: [9101, 9102, 9103, 9104].map((id) => ({ ref: `article:${id}`, relevance: 'direct', priority: 3, reason: 'Fixture', proposed: { title: `Fixture ${id}`, writing_direction: 'Fixture' } })) }],
  },
};

const ORIGINAL = {
  'article:9101': { title: 'FIXTURE có ngày xuất bản + GSC indexed', status: 'publish', published: true, url: 'https://example.test/fixture-9101.html', published_at: '2026-03-02 08:00:00', index_health: { status: 'indexed', observed_at: '2026-11-20T00:00:00Z', source: 'gsc' } },
  'article:9102': { title: 'FIXTURE có ngày xuất bản + GSC not_indexed', status: 'publish', published: true, url: 'https://example.test/fixture-9102.html', published_at: '2025-07-15 08:00:00', index_health: { status: 'not_indexed', observed_at: '2026-11-21T00:00:00Z', source: 'gsc' } },
  'article:9103': { title: 'FIXTURE bài import không có ngày xuất bản', status: 'publish', published: true, url: 'https://example.test/fixture-9103.html', published_at: null, created_at: '2026-06-01 00:00:00', index_health: null },
  'article:9104': { title: 'FIXTURE không có URL chính thức', status: 'publish', published: true, url: null, published_at: '2026-06-26 00:00:00', index_health: null },
};

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'nm-v04-index-fixture'));
  fs.mkdirSync(outDir, { recursive: true });
  const server = await start(0, { log: [] });
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-v04-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, LOCALAPPDATA: path.join(userData, 'no-localappdata'), HOME: path.join(userData, 'no-home'), DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData },
  });
  const R = { scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  let page;
  try {
    page = await app.firstWindow();
    await page.setViewportSize({ width: 1500, height: 950 }).catch(() => {});
    await page.locator('.settings input').nth(0).waitFor({ timeout: 15000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });

    // Seed the synthetic Plan V2 record (validated create path) into this temporary profile, then attach the hydration fixture.
    const root = path.join(userData, 'manager', 'seo-ops');
    let profile = null;
    for (let i = 0; i < 20 && !profile; i++) { if (fs.existsSync(root)) profile = fs.readdirSync(root)[0] || null; if (!profile) await sleep(250); }
    if (!profile) { fs.mkdirSync(path.join(root, 'fixture'), { recursive: true }); profile = 'fixture'; }
    const store = new JsonStore(path.join(root, profile, 'plans-v2'));
    const svc = new PlanV2Service({ store });
    const ledger = { keyword: new Set(), topic: new Set(), article: new Set(Object.keys(ORIGINAL)) };
    const rec = svc.create(ENV, { ctx: { site: 'site:5', dataLanguage: 'vi', bindings: { 'request.records': { label: 'Fixture', item_type: null, total: 4, refs: Object.keys(ORIGINAL) } }, ledger, next: {} }, origin: { kind: 'fixture' } });
    rec.hydration = { at: new Date().toISOString(), records: Object.fromEntries(Object.entries(ORIGINAL).map(([ref, o]) => [ref, { original: o, impact: { direct: [], indirect: [] } }])), unavailable: [] };
    store.save(rec.id, rec);

    await page.locator('[data-nav="plans"]').click();
    await page.getByText('FIXTURE Index Health rendering').first().click();
    await page.locator('.pv2-group, [data-group]').first().waitFor({ timeout: 15000 });
    await sleep(600);
    await page.screenshot({ path: path.join(outDir, '20-index-fixture.png') });
    const body = await page.locator('body').innerText();
    const links = await page.evaluate(() => [...document.querySelectorAll('[data-google-site], a, button')].map((e) => e.getAttribute('title') || e.textContent).filter(Boolean));
    pass('I1_stored_gsc_indexed_rendered', /indexed/i.test(body) && /2026-11-20|20\/11\/2026/.test(body), {});
    pass('I2_stored_gsc_not_indexed_rendered', /not.?indexed|chưa (được )?index/i.test(body), {});
    pass('I3_missing_publication_date_explicit', /chưa có ngày xuất bản/i.test(body), {});
    pass('I5_missing_url_explicit_no_site_link', /chưa có URL chính thức/i.test(body) && (body.match(/site: ↗/g) || []).length === 3, { site_links: (body.match(/site: ↗/g) || []).length });
    pass('I4_year_chip_from_published_at', /\b2026\b/.test(body) && /\b2025\b/.test(body), {});
    R.body_excerpt = body.slice(0, 4000);
    R.links = links.slice(0, 80);
  } catch (e) {
    R.error = e.stack || String(e);
    if (page) await page.screenshot({ path: path.join(outDir, '20-index-fixture-error.png') }).catch(() => {});
  } finally {
    fs.writeFileSync(path.join(outDir, 'index-fixture-result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    console.log(JSON.stringify(R.scenarios, null, 1), R.error || '');
    process.exit(R.error || Object.values(R.scenarios).some((s) => s.result !== 'PASS') ? 1 : 0);
  }
})();
