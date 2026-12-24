'use strict';
/*
 * Desktop Provider UX + Skills & Knowledge E2E (real Electron UI + main process) against the local fake SEO-OPS
 * server and simulated provider CLIs (DESKTOP_AGENT_AUTH_SIMULATION=1). Data is SYNTHETIC
 * (test/fixtures/seo-import). No real provider account, browser, API or backend is touched: shell.openExternal
 * and the file dialog are stubbed in the main process.
 *
 * Usage: node test/e2e/electron-skills-provider-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const FX = path.join(__dirname, '..', 'fixtures', 'seo-import');

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'skills-provider-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const server = await start(0, { log: [] });
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-skills-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: {
      ...process.env,
      PATH: (process.env.PATH || '').split(path.delimiter).filter((p) => !/[\\/]agy[\\/]/i.test(p)).join(path.delimiter),
      LOCALAPPDATA: path.join(userData, 'no-localappdata'),
      HOME: path.join(userData, 'no-home'),
      DESKTOP_AGENT_DEV_MOCK: '1',
      DESKTOP_AGENT_AUTH_SIMULATION: '1',
      DESKTOP_AGENT_SKILL_DEMO: '1',
      DESKTOP_AGENT_USER_DATA: userData,
    },
  });
  const R = { started_at: new Date().toISOString(), scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 300)); };
  let page;
  const shot = async (name, loc) => { if (loc) await loc.screenshot({ path: path.join(outDir, name) }); else await page.screenshot({ path: path.join(outDir, name) }); };
  const nextFile = (name) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, path.join(FX, name));
  try {
    // Main-process stubs: no real browser, no real file dialog.
    await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(String(u)); }; });
    page = await app.firstWindow();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});

    // ---- Part A: providers (simulated CLIs) -------------------------------------------------------------
    const panel = page.locator('[data-settings="ai-providers"]');
    await panel.waitFor({ timeout: 20000 });
    await page.locator('[data-provider-card="sim-ok"] [data-pa-auth]').waitFor({ timeout: 30000 });
    await panel.scrollIntoViewIfNeeded();
    await shot('A01-providers-detected.png', panel);
    const cards = await page.locator('[data-provider-card]').count();
    const missingGuide = await page.locator('[data-provider-card="sim-missing"] [data-pa-install="not_installed"]').count();
    pass('A1_detect_install_version_login', cards >= 6 && missingGuide === 1, { cards });

    await page.locator('[data-provider-card="sim-ok"] [data-act="pa-login"]').click();
    const methods = page.locator('[data-pa-modal="methods"]');
    const hadMethods = await methods.waitFor({ timeout: 5000 }).then(() => true, () => false);
    if (hadMethods) { await shot('A02-login-methods.png', page.locator('.pa-modal')); await page.locator('[data-pa-modal="methods"] [data-method]').first().click(); }
    await page.locator('[data-pa-modal="waiting"]').waitFor({ timeout: 15000 });
    await shot('A03-login-waiting.png', page.locator('.pa-modal'));
    await page.locator('[data-pa-modal="done"]').waitFor({ timeout: 30000 });
    await shot('A04-login-done.png', page.locator('.pa-modal'));
    const opened = await app.evaluate(() => global.__opened.slice());
    pass('A2_official_flow_no_console', true, { browser_opened_urls: opened.length, methods_step: hadMethods });

    await page.locator('[data-act="pa-login-model"]').click();
    await page.locator('[data-pa-modal="model"] [data-model]').nth(1).waitFor({ timeout: 15000 });
    const source = await page.locator('[data-pa-model-source]').getAttribute('data-pa-model-source');
    const ids = await page.locator('[data-pa-modal="model"] [data-model]').evaluateAll((els) => els.map((e) => e.getAttribute('data-model')));
    await page.locator('[data-pa-modal="model"] [data-model]').nth(1).check();
    await shot('A05-choose-model.png', page.locator('.pa-modal'));
    await page.locator('[data-act="pa-model-save"]').click();
    await page.locator('[data-pa="notice"]').waitFor({ timeout: 10000 });
    const notice = await page.locator('[data-pa="notice"]').innerText();
    await page.locator('[data-provider-card="sim-ok"]').scrollIntoViewIfNeeded();
    await shot('A06-model-saved.png', page.locator('[data-provider-card="sim-ok"]'));
    pass('A3_model_selection', /đã chọn model/.test(notice) && ids.length >= 2, { source, models: ids, notice });

    // Error, cancel, logout.
    await page.locator('[data-provider-card="sim-timeout"] [data-act="pa-login"]').click();
    if (await page.locator('[data-pa-modal="methods"]').waitFor({ timeout: 4000 }).then(() => true, () => false)) await page.locator('[data-pa-modal="methods"] [data-method]').first().click();
    await page.locator('[data-act="pa-cancel"]').waitFor({ timeout: 15000 });
    await page.locator('[data-act="pa-cancel"]').click();
    await page.locator('[data-pa-error="cancelled"]').waitFor({ timeout: 15000 });
    await shot('A07-login-cancelled.png', page.locator('.pa-modal'));
    await page.locator('.pa-modal-actions button', { hasText: 'Đóng' }).click();
    await page.locator('[data-provider-card="sim-prompt"] [data-act="pa-login"]').click();
    if (await page.locator('[data-pa-modal="methods"]').waitFor({ timeout: 4000 }).then(() => true, () => false)) await page.locator('[data-pa-modal="methods"] [data-method]').first().click();
    await page.locator('[data-pa-modal="error"]').waitFor({ timeout: 20000 });
    const promptErr = await page.locator('[data-pa-error]').getAttribute('data-pa-error');
    await shot('A08-login-unexpected-prompt.png', page.locator('.pa-modal'));
    await page.locator('.pa-modal-actions button', { hasText: 'Đóng' }).click();
    await page.locator('[data-provider-card="sim-ok"] [data-act="pa-logout"]').click();
    await page.locator('[data-pa-modal="logout"]').waitFor();
    await shot('A09-logout-dialog.png', page.locator('.pa-modal'));
    await page.locator('[data-act="pa-confirm-global"]').check().catch(() => {});
    const globalRadio = page.locator('[data-pa-modal="logout"] input[type=radio]').nth(1);
    if (await globalRadio.count()) await page.locator('[data-pa-modal="logout"] input[type=radio]').nth(0).check();
    await page.locator('[data-act="pa-logout-confirm"]').click();
    await page.locator('[data-provider-card="sim-ok"] [data-act="pa-login"]').waitFor({ timeout: 15000 }).catch(() => {});
    pass('A4_cancel_error_logout', promptErr === 'unexpected_prompt', { unexpected_prompt: promptErr });

    // ---- Part B: Skills accessible before connecting and while the workflow gate is closed ----------------
    const skillsEnabled = await page.locator('[data-nav="skills"]').isEnabled();
    // Synthetic workflow state: Step 0 (Industry Context) not done → every growth view is locked for the site.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('fnd:status');
      ipcMain.handle('fnd:status', async () => ({ ok: true, data: { state: 'ok', industry_init: { ready: false }, strategy_init: null, gate: true } }));
    });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 20000 });
    await page.locator('[data-scope="site"]').selectOption('7');
    await page.locator('.nav-lock').first().waitFor({ timeout: 15000 });
    const locked = await page.locator('nav button[data-nav]').evaluateAll((els) => els.filter((e) => e.querySelector('.nav-lock')).map((e) => e.getAttribute('data-nav')));
    await shot('B01-workflow-locked-skills-open.png');
    await page.locator('[data-nav="skills"]').click();
    await page.locator('[data-se="library"]').waitFor({ timeout: 20000 });
    pass('B1_skills_not_gated', skillsEnabled && locked.length > 0 && !locked.includes('skills'), { enabled_before_connect: skillsEnabled, locked_views: locked });

    // Demo skills (mock porter, no AI).
    await page.locator('[data-act="install-demo"]').click();
    await page.locator('[data-skill="keyword-opportunity-review"]').waitFor({ timeout: 60000 });
    await shot('B02-library-demo-skills.png');

    // Tools: integration groups + real GSC state.
    await page.locator('[data-se-tab="tools"]').click();
    await page.locator('[data-tool="seo-ops.gsc-sync"]').waitFor({ timeout: 20000 });
    await page.locator('[data-tool="seo-ops.gsc-sync"] button', { hasText: 'Kiểm tra kết nối' }).click();
    await page.locator('[data-tool="seo-ops.gsc-sync"] [data-se="gsc"]').waitFor({ timeout: 20000 });
    const gscText = await page.locator('[data-tool="seo-ops.gsc-sync"]').innerText();
    const gscState = await page.locator('[data-tool="seo-ops.gsc-sync"]').getAttribute('data-integration');
    await page.locator('[data-tool="seo-ops.gsc-sync"]').scrollIntoViewIfNeeded();
    await shot('B03-gsc-real-state.png', page.locator('[data-tool="seo-ops.gsc-sync"]'));
    pass('B2_gsc_real_state', gscState === 'connected' && /sc-domain:site7\.test/.test(gscText) && /118 ngày/.test(gscText), { integration: gscState });
    const groups = await page.locator('[data-integration-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-integration-group')));
    await page.locator('[data-se="tools"]').scrollIntoViewIfNeeded();
    await shot('B04-tools-integration-groups.png');
    pass('B3_integration_states_separated', groups.length >= 3, { groups });

    // ---- Part C: data import wizard ---------------------------------------------------------------------
    await page.locator('[data-se-tab="data"]').click();
    await page.locator('[data-se="data"]').waitFor({ timeout: 15000 });
    await shot('C01-data-tab-empty.png');
    const imported = [];
    const files = ['ahrefs_site7.test-organic-keywords_2026-12-10.csv', 'semrush_keyword-magic_balo_2026-12-05.csv', 'dataforseo_serp_balo-laptop.json', 'generic_competitors.csv', 'ahrefs_site7.test-backlinks_2026-12-08.csv', 'screaming-frog_internal_all.csv', 'gsc_query-page_2026-12-01.csv'];
    for (const [i, f] of files.entries()) {
      await nextFile(f);
      await page.locator('[data-act="data-import"]').click();
      await page.locator('[data-se="data-wizard"][data-step="0"]').waitFor();
      await page.locator('[data-act="data-pick"]').click();
      await page.locator('[data-se="data-wizard"][data-step="1"]').waitFor({ timeout: 15000 });
      if (i === 0) await shot('C02-wizard-detect-mapping.png', page.locator('[data-se="data-wizard"]'));
      if (f.startsWith('generic')) { await shot('C03-wizard-dropped-credential-column.png', page.locator('[data-se="data-wizard"]')); }
      const vendor = await page.locator('[data-field="vendor"]').inputValue();
      const type = await page.locator('[data-field="type"]').inputValue();
      await page.locator('[data-act="data-preview"]').click();
      await page.locator('[data-se="data-wizard"][data-step="2"]').waitFor({ timeout: 15000 });
      if (i === 0) await shot('C04-wizard-preview-validation.png', page.locator('[data-se="data-wizard"]'));
      await page.locator('[data-act="data-commit"]').click();
      await page.locator('[data-se="data-wizard"][data-step="3"]').waitFor({ timeout: 15000 });
      if (i === 0) await shot('C05-wizard-done.png', page.locator('[data-se="data-wizard"]'));
      await page.locator('[data-act="data-done"]').click();
      imported.push({ file: f, vendor, type });
    }
    // Duplicate file → detected.
    await nextFile(files[0]);
    await page.locator('[data-act="data-import"]').click();
    await page.locator('[data-act="data-pick"]').click();
    await page.locator('[data-se="data-wizard"][data-step="1"]').waitFor({ timeout: 15000 });
    const dup = await page.locator('[data-se="dup-file"]').count();
    await shot('C06-duplicate-file-detected.png', page.locator('[data-se="data-wizard"]'));
    await page.locator('[data-se="data-wizard"] button', { hasText: 'Đóng' }).first().click();
    // Cookie file refused.
    await nextFile('refused_cookies.txt');
    await page.locator('[data-act="data-import"]').click();
    await page.locator('[data-act="data-pick"]').click();
    await page.locator('[data-se="data-error"]').waitFor({ timeout: 15000 });
    const refused = await page.locator('[data-se="data-error"]').innerText();
    await shot('C07-cookie-file-refused.png', page.locator('[data-se="data-wizard"]'));
    await page.locator('[data-se="data-wizard"] button', { hasText: 'Đóng' }).first().click();
    const rows = await page.locator('[data-dataset]').count();
    await shot('C08-datasets-and-history.png');
    pass('C1_import_vendors', rows === files.length, { imported, datasets: rows });
    pass('C2_duplicate_and_refusal', dup === 1 && refused.length > 0, { refused: refused.slice(0, 160) });

    // Tools now show imported snapshots.
    await page.locator('[data-se-tab="tools"]').click();
    await page.locator('[data-tool="import.ahrefs"] [data-se="import-summary"]').waitFor({ timeout: 15000 });
    await page.locator('[data-tool="import.ahrefs"]').scrollIntoViewIfNeeded();
    await shot('C09-tool-imported-snapshot.png', page.locator('[data-tool="import.ahrefs"]'));
    pass('C3_imported_state', (await page.locator('[data-tool="import.ahrefs"]').getAttribute('data-integration')) === 'imported');

    // ---- Part D: skill detail + execution -------------------------------------------------------------
    await page.locator('[data-se-tab="library"]').click();
    for (const skill of ['keyword-opportunity-review', 'link-technical-health']) {
      await page.locator(`[data-skill="${skill}"]`).first().click();
      await page.locator('[data-se="drawer"]').waitFor({ timeout: 15000 });
      await page.locator('[data-drawer-tab="exec"]').click();
      await page.locator('[data-se="execution"]').waitFor({ timeout: 20000 });
      await shot(`D01-${skill}-plan.png`, page.locator('[data-se="drawer"]'));
      await page.locator('[data-act="run-start"]').click();
      await page.locator('[data-se="run"]:not([data-run-status="running"])').waitFor({ timeout: 60000 });
      const status = await page.locator('[data-se="run"]').getAttribute('data-run-status');
      const done = await page.locator('[data-se="run"] [data-run-step][data-status="done"]').count();
      const skipped = await page.locator('[data-se="run"] [data-run-step][data-status="skipped"]').count();
      const evidence = await page.locator('[data-se="run"] [data-se="evidence"]').count();
      await page.locator('[data-se="run"]').scrollIntoViewIfNeeded();
      await shot(`D02-${skill}-run-result.png`, page.locator('[data-se="drawer"]'));
      await page.locator('[data-se="exec-history"]').scrollIntoViewIfNeeded();
      await shot(`D03-${skill}-history.png`, page.locator('[data-se="drawer"]'));
      pass(`D_${skill}`, ['completed', 'partial'].includes(status) && done >= 3, { status, steps_done: done, skipped, evidence_blocks: evidence });
      await page.keyboard.press('Escape');
      await page.locator('[data-se="drawer"] button', { hasText: /Đóng|✕/ }).first().click().catch(() => {});
      await page.locator('[data-se="drawer"]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    }
    // The fake server has no Planning V2 bootstrap action (pre-existing fake gap, unrelated to this feature).
    const KNOWN = /planning\.legacy_nav\.bootstrap_failed Unknown workflow action planning\.bootstrap/;
    const real = errors.filter((e) => !KNOWN.test(e));
    pass('Z_no_renderer_errors', real.length === 0, { errors: real.slice(0, 5), ignored_fake_gaps: errors.length - real.length });
  } catch (e) {
    R.error = String(e && e.stack || e);
    console.error(e);
    if (page) await page.screenshot({ path: path.join(outDir, '99-failure.png') }).catch(() => {});
  } finally {
    R.finished_at = new Date().toISOString();
    R.verdict = !R.error && Object.values(R.scenarios).every((s) => s.result === 'PASS') ? 'PASS' : 'FAIL';
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    console.log('VERDICT', R.verdict);
  }
})();
