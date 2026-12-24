'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'desktop-agent-proxy-lifecycle'));
  fs.mkdirSync(outDir, { recursive: true });
  const server = await start(0);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'da-proxy-ud-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: {
      ...process.env,
      PATH: (process.env.PATH || '').split(path.delimiter).filter((item) => !/[\\/]agy[\\/]/i.test(item)).join(path.delimiter),
      LOCALAPPDATA: path.join(userData, 'no-localappdata'),
      HOME: path.join(userData, 'no-home'),
      DESKTOP_AGENT_DEV_MOCK: '1',
      DESKTOP_AGENT_USER_DATA: userData,
      DESKTOP_AGENT_TEST_ACP_PROMPT_TIMEOUT_MS: '300',
      MOCK_HANG_ON_TEXT: '[hang]',
    },
  });
  const result = { consoleErrors: [], pageErrors: [] };
  try {
    const page = await app.firstWindow();
    page.on('console', (message) => { if (message.type() === 'error') result.consoleErrors.push(message.text()); });
    page.on('pageerror', (error) => result.pageErrors.push(String(error)));
    await page.locator('.settings input').nth(0).waitFor({ timeout: 15000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });
    await page.locator('[data-nav="agent"]').click();
    await page.locator('.agent-side select').selectOption('mock-acp');
    await page.getByRole('button', { name: '+ Mới' }).click();
    const box = page.locator('.composer textarea');

    const started = Date.now();
    await box.fill('[hang] analyze the site');
    await box.press('Enter');
    await page.getByRole('button', { name: 'Dừng' }).waitFor({ timeout: 5000 });
    await page.locator('.composer button', { hasText: 'Gửi' }).waitFor({ timeout: 10000 });
    result.timeoutMs = Date.now() - started;
    result.timeoutNotice = await page.locator('.messages .banner, .msg .tag.failed').last().innerText();
    await page.screenshot({ path: path.join(outDir, '01-timeout-released.png'), fullPage: true });

    await box.fill('Bài nào yếu nhất?');
    await box.press('Enter');
    await page.locator('.msg.assistant .bubble', { hasText: 'Turn 1' }).last().waitFor({ timeout: 20000 });
    await page.locator('.composer button', { hasText: 'Gửi' }).waitFor({ timeout: 10000 });
    result.recoveryAnswer = await page.locator('.msg.assistant .bubble').last().innerText();
    await page.screenshot({ path: path.join(outDir, '02-recovered.png'), fullPage: true });
    result.ok = /hết thời gian chờ|quá lâu|timeout/i.test(result.timeoutNotice) && /Turn 1/.test(result.recoveryAnswer) && result.consoleErrors.length === 0 && result.pageErrors.length === 0;
  } catch (error) {
    result.ok = false;
    result.error = String(error && error.stack || error);
  } finally {
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(result, null, 2));
    await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
})().catch((error) => { console.error(error); process.exit(1); });
