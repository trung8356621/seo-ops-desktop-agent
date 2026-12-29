'use strict';
/*
 * READ-ONLY production check of Giao từng phần (Kế hoạch tổng quan). Every planning channel that is not in READS is
 * replaced by a refusing stub before use: nothing is approved, handed over or changed; no AI.
 * Runs on a throwaway copy of the sealed DEV profile.
 *
 * Usage: node test/e2e/electron-planning-handoff-prod-readonly.js <session_ref> <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State'];
const READS = ['bootstrap', 'overview', 'settings', 'catalog', 'compare', 'history', 'historySessions', 'plans', 'plansScoped', 'planShow', 'prepareReadiness', 'sessions', 'sessionShow', 'sessionBoard', 'sessionWorkPlan', 'sessionHandoffPreview', 'gscStatus', 'gscRunStatus', 'ideas', 'ideasHistory'].map((n) => 'planning:' + n);

(async () => {
  const [ref, dir] = [process.argv[2], path.resolve(process.argv[3])];
  fs.mkdirSync(dir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-handoff-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'main', 'main.js'), 'utf8');
  const writes = [...new Set([...src.matchAll(/handle\('(planning:[A-Za-z]+)'/g)].map((m) => m[1]))].filter((c) => !READS.includes(c));
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  const R = { at: new Date().toISOString(), blocked_channels: writes.length };
  let page;
  try {
    page = await app.firstWindow();
    await app.evaluate(({ ipcMain }, chans) => { global.__w = []; for (const ch of chans) { ipcMain.removeHandler(ch); ipcMain.handle(ch, () => { global.__w.push(ch); return { ok: false, error: { kind: 'blocked', message: 'read-only acceptance' } }; }); } }, writes);
    await page.setViewportSize({ width: 1400, height: 950 });
    await page.locator('.who .pill-ok').waitFor({ timeout: 90000 });
    await page.locator('[data-nav="planning"]').click();
    await page.locator('[data-tab="master"]').click({ timeout: 90000 });
    const panel = page.locator('[data-section="handoff"]');
    const facts = page.locator('[data-section="summary"]');
    await facts.locator('[data-field="placed"]').waitFor({ timeout: 120000 });
    await page.waitForTimeout(8000);
    // Pass 1: the real state.
    R.phase = await page.evaluate(async (s) => { const r = await window.agent.planning.sessionBoard(s); return r.ok ? r.data.phase : r; }, ref);
    R.facts = (await facts.locator('.pl-facts').innerText()).split('\n').filter(Boolean);
    await facts.locator('[data-panel="consistency"] summary').click();
    R.consistency = await facts.locator('[data-check]').allInnerTexts();
    R.panel_shown = await panel.count();
    await page.screenshot({ path: path.join(dir, '01-production-ke-hoach-tong-quan.png') });
    R.preview_refused = await page.evaluate(async (s) => { const r = await window.agent.planning.sessionHandoffPreview(s, { month: '2026-12', staff_ids: [3] }); return r.ok ? 'NOT REFUSED' : r.error.message; }, ref);
    if (R.phase === 'review') {
      // Pass 2: the SCREEN only is told the plan is approved, to see the section with the real items. The server is not.
      await app.evaluate(({ ipcMain }) => {
        const real = ipcMain._invokeHandlers.get('planning:sessionBoard');
        ipcMain.removeHandler('planning:sessionBoard');
        ipcMain.handle('planning:sessionBoard', async (e, ...a) => { const r = await real(e, ...a); return r && r.ok ? { ...r, data: { ...r.data, phase: 'deploying' } } : r; });
      });
      await page.reload();
      await page.locator('.who .pill-ok').waitFor({ timeout: 90000 });
      await page.locator('[data-nav="planning"]').click();
      await page.locator('[data-tab="master"]').click({ timeout: 90000 });
    }
    await panel.locator('tr[data-staff]').first().waitFor({ timeout: 120000 });
    await panel.scrollIntoViewIfNeeded();
    R.rows = await panel.locator('tr[data-staff]').evaluateAll((trs) => trs.map((t) => ({ staff: Number(t.dataset.staff), ready: Number(t.querySelectorAll('td.num')[0].textContent), planned: Number(t.querySelectorAll('td.num')[1].textContent), disabled: t.querySelector('input').disabled })));
    R.preview_button_disabled = await panel.locator('[data-act="handoff-preview"]').isDisabled();
    await page.screenshot({ path: path.join(dir, '02-production-khung-giao-gia-lap-da-duyet.png') });
    R.writes_attempted = await app.evaluate(() => global.__w);
  } catch (e) { R.error = String((e && e.stack) || e); if (page) await page.screenshot({ path: path.join(dir, '99-error.png') }).catch(() => {}); } finally {
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
  }
  console.log(JSON.stringify(R, null, 1));
  process.exit(R.error ? 1 : 0);
})();
