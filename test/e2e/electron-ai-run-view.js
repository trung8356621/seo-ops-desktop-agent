'use strict';
/* View-only (no inference): reopen the real-run profile and screenshot the stored AI runs, context and comparison. */
const fs = require('node:fs');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');
(async () => {
  const outDir = path.resolve(process.argv[2]);
  const userData = process.env.REAL_AI_USER_DATA;
  const server = await start(Number(process.env.REAL_AI_PORT || 0), { log: [] }); // fixed port keeps the same Desktop profile namespace across reruns
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData } });
  let ok = false;
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="site"]').selectOption('7');
    await page.locator('[data-nav="skills"]').click();
    await page.locator('[data-se-tab="library"]').click({ timeout: 30000 });
    await page.locator('[data-skill="seo-plan"]').first().waitFor({ timeout: 30000 });
    await page.screenshot({ path: path.join(outDir, 'V-library-real-skill-origin.png') });
    await page.locator('[data-skill="seo-plan"]').first().click();
    await page.locator('[data-drawer-tab="exec"]').click();
    await page.locator('[data-se="ai-history"]').waitFor({ timeout: 30000 });
    const drawer = page.locator('[data-se="drawer"]');
    const items = page.locator('[data-se="ai-history"] li');
    const n = await items.count();
    for (let i = 0; i < n; i++) {
      const label = await items.nth(i).innerText();
      const mode = /Đối chứng/.test(label) ? 'without_skill' : 'with_skill';
      if (!/Hoàn tất → Hoàn tất/.test(label)) continue;
      await items.nth(i).locator('button').click();
      await page.locator(`[data-se="ai-view"][data-ai-mode="${mode}"]`).waitFor();
      await page.locator('[data-se="ai-view"]').scrollIntoViewIfNeeded();
      await drawer.screenshot({ path: path.join(outDir, `V-ai-${mode}-summary.png`) });
      await page.locator('[data-se="ai-findings"]').scrollIntoViewIfNeeded();
      await drawer.screenshot({ path: path.join(outDir, `V-ai-${mode}-findings.png`) });
      if (mode === 'with_skill') {
        await page.locator('[data-se="ai-context"] > summary').click();
        await page.locator('[data-se="ai-context"]').scrollIntoViewIfNeeded();
        await drawer.screenshot({ path: path.join(outDir, 'V-ai-with_skill-context.png') });
        await page.locator('[data-se="ai-context"] > summary').click();
      }
    }
    await page.locator('[data-se="ai-compare"]').scrollIntoViewIfNeeded();
    await drawer.screenshot({ path: path.join(outDir, 'V-ai-compare.png') });
    ok = true;
  } catch (e) { console.error(String(e).slice(0, 300)); try { const p = await app.firstWindow(); await p.screenshot({ path: path.join(outDir, 'V-99-failure.png') }); } catch {} } finally { await app.close().catch(() => {}); server.close(); console.log('VIEW', ok ? 'PASS' : 'FAIL'); }
})();
