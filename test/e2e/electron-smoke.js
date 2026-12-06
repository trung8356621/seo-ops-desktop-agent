'use strict';
/*
 * Electron UI smoke test with the dev-only mock ACP agent and a local fake SEO-OPS server.
 * Proves the Electron wiring (IPC, settings, site/provider selection, streaming, follow-up, cancel, security
 * flags). It is NOT the live Antigravity acceptance. Usage: node test/e2e/electron-smoke.js <screenshotDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'desktop-agent-smoke'));
  fs.mkdirSync(outDir, { recursive: true });
  const server = await start(0);
  const port = server.address().port;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'da-ud-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    // The smoke test must never reach a real native runtime: hide any installed agy from discovery
    // (PATH entries, %LOCALAPPDATA%\agy, ~/.local/bin) so only the mock provider is offered.
    env: {
      ...process.env,
      PATH: (process.env.PATH || '').split(path.delimiter).filter((p) => !/[\\/]agy[\\/]/i.test(p)).join(path.delimiter),
      LOCALAPPDATA: path.join(userData, 'no-localappdata'),
      HOME: path.join(userData, 'no-home'),
      DESKTOP_AGENT_DEV_MOCK: '1',
      DESKTOP_AGENT_USER_DATA: userData,
    },
  });
  const results = {};
  try {
    const page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') console.log('renderer error:', m.text()); });
    results.security = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      const p = w.webContents.getLastWebPreferences();
      return { contextIsolation: p.contextIsolation, sandbox: p.sandbox, nodeIntegration: p.nodeIntegration };
    });
    results.rendererHasNode = await page.evaluate(() => typeof window.require !== 'undefined' || typeof window.process !== 'undefined');
    results.bridgeKeys = await page.evaluate(() => Object.keys(window.agent).sort());

    const urlInput = page.locator('.settings input').nth(0);
    const keyInput = page.locator('.settings input[type=password]');
    await urlInput.waitFor({ timeout: 15000 });
    await urlInput.fill(`http://127.0.0.1:${port}`);
    // Field-level validation: pasting a block of text instead of the key must name the key field and keep the input.
    await keyInput.fill('Kết nối đã tạo. Sao chép key bên dưới '.repeat(40));
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.field-error').first().waitFor({ timeout: 5000 });
    results.keyFieldError = await page.locator('.field-error').allTextContents();
    results.inputKeptAfterError = (await keyInput.inputValue()).length > 100;
    results.urlKeptAfterError = (await urlInput.inputValue()) === `http://127.0.0.1:${port}`;
    await keyInput.fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });
    await page.locator('[data-nav="agent"]').click();
    await page.locator('.agent-side select').waitFor();
    results.sites = await page.locator('[data-scope="site"] option').allTextContents();
    results.languages = await page.locator('[data-scope="language"] option').allTextContents();
    results.providers = await page.locator('.agent-side select option').allTextContents();
    results.keyReturnedToRenderer = await page.evaluate(async () => JSON.stringify(await window.agent.getSettings()).includes('ext_agent_1a2b3c4d'));

    if (!results.providers.some((p) => /Mock ACP/i.test(p))) throw new Error('smoke guard: Mock ACP provider is unavailable');
    await page.locator('.agent-side select').selectOption('mock-acp');
    await page.getByRole('button', { name: '+ Mới' }).click();
    const box = page.locator('.composer textarea');
    let t0 = Date.now();
    await box.fill('Website có bao nhiêu bài viết?');
    await box.press('Enter');
    await page.locator('.msg.assistant .bubble', { hasText: 'Turn 1' }).first().waitFor({ timeout: 20000 });
    await page.locator('.composer button', { hasText: 'Gửi' }).waitFor();
    results.turn1Ms = Date.now() - t0;

    await box.fill('Bài nào yếu nhất?');
    await box.press('Enter');
    await page.locator('.msg.assistant .bubble', { hasText: 'previous turns 1' }).first().waitFor({ timeout: 20000 });
    await page.locator('.composer button', { hasText: 'Gửi' }).waitFor();

    await box.fill('slow analysis please');
    await box.press('Enter');
    await page.locator('.composer button', { hasText: 'Dừng' }).waitFor();
    await page.locator('.msg.assistant.live .bubble', { hasText: 'slow' }).waitFor({ timeout: 20000 });
    await page.screenshot({ path: path.join(outDir, '01-streaming.png') });
    await page.locator('.composer button', { hasText: 'Dừng' }).click();
    await page.locator('.tag.cancelled').first().waitFor({ timeout: 20000 });
    results.blockedShown = await page.locator('.meta', { hasText: 'chặn 1' }).count();
    await page.screenshot({ path: path.join(outDir, '02-after-cancel.png') });

    // Site isolation: switch to site 7 → conversation list for site 5 is not shown.
    await page.locator('[data-scope="site"]').selectOption('7');
    await page.waitForTimeout(500);
    results.site7Conversations = await page.locator('.convs li').count();
    await page.locator('[data-scope="site"]').selectOption('5');
    await page.waitForTimeout(500);
    results.site5Conversations = await page.locator('.convs li').count();
    results.ok = true;
  } catch (err) {
    results.ok = false;
    results.error = String(err && err.stack || err);
    try { await (await app.firstWindow()).screenshot({ path: path.join(outDir, '99-failure.png') }); } catch { /* ignore */ }
  } finally {
    await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.ok ? 0 : 1);
})();
