'use strict';
/*
 * Assisted business facts in the real Native Manager: setup, one run of the fake agent, choosing, saving, analysing again.
 * industry/facts… runs the real SEO-OPS code on throwaway PostgreSQL databases (business-facts-backend.php); the agent is
 * the mock ACP agent and the web is test/fixtures/facts-web.js. SYNTHETIC data, no AI, no network, no WordPress.
 *
 * MODE=hang: the agent never answers and the person stops it. MODE=crash: the agent dies. Both leave no record.
 * Usage: BF_PHP=<php.exe> BF_CORE_DB=…_test BF_SEO_DB=…_test node test/e2e/electron-facts-assist-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

function php(payload) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.BF_PHP || 'php', ['-d', 'extension=pdo_pgsql', '-d', 'extension=pgsql', path.join(__dirname, 'business-facts-backend.php')], { env: process.env });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('error', reject);
    p.on('close', () => { try { resolve(JSON.parse(out)); } catch { reject(new Error(out.slice(0, 1500))); } });
    p.stdin.end(JSON.stringify(payload));
  });
}

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'facts-assist-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-bfa-'));
  await php({ op: 'seed', assist: true });
  const server = await start(0, { marketResearch: { singleVersion: true } });
  const calls = [];
  const POST = new Set(['facts-save', 'facts-scan']);
  const real = (action) => async (input) => {
    calls.push({ action, input });
    const r = await php({ op: 'call', action, method: POST.has(action) ? 'POST' : 'GET', input });
    if (r.status !== 200) throw r;
    return r.body;
  };
  server.workflowFixtures = Object.fromEntries(['facts', 'facts-history', 'facts-articles', 'facts-seen', 'facts-websites', 'facts-evidence', 'facts-save', 'facts-scan'].map((a) => [`industry/${a}`, real(a)]));
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', ...(process.env.MODE === 'hang' ? { MOCK_HANG_ON_TEXT: 'industry.business_facts' } : process.env.MODE === 'crash' ? { MOCK_CRASH_ON_PROMPT: '1' } : {}), DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_FAKE_WEB: path.join(__dirname, '..', 'fixtures', 'facts-web.js') } });
  const R = {};
  const pass = (id, ok, detail = {}) => { R[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, ok ? '' : JSON.stringify(detail).slice(0, 1500)); };
  const errors = [];
  let page;
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    const $ = (s) => page.locator(s);
    const shot = async (n, tall = 0, width = 1366) => {
      if (tall) { await page.setViewportSize({ width, height: tall }); await page.waitForTimeout(300); }
      await page.screenshot({ path: path.join(outDir, `${n}.png`) });
      if (tall) await page.setViewportSize({ width: 1366, height: 768 });
    };
    const value = (id) => $(`[data-p2-stat="${id}"]`).getAttribute('data-p2-stat-value');
    const settled = async () => { await page.waitForTimeout(300); await page.waitForFunction(() => !document.querySelector('[data-p2-loading]'), null, { timeout: 30000 }).catch(() => {}); };
    const item = (kind, nth = 0) => $(`[data-bfa-item^="${kind}|"]`).nth(nth);
    const saves = () => calls.filter((c) => c.action === 'facts-save');
    await $('[data-nav="settings"]').click({ timeout: 30000 });
    await $('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await $('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await $('.who .pill-ok').waitFor({ timeout: 30000 });
    await $('[data-scope="provider"]').selectOption('mock-acp');
    await $('[data-nav="prepare"]').click();
    await $('[data-bf-open="assist"]').waitFor({ timeout: 30000 });
    await $('[data-p2-card="business-facts"]').scrollIntoViewIfNeeded();
    await shot('01-tong-quan-chua-co-ho-so');

    await $('[data-bf-open="assist"]').click();
    await $('[data-bfa-site="5"]').waitFor({ timeout: 30000 });
    await settled();
    const ticked = [await $('[data-bfa-site="5"]').isChecked(), await $('[data-bfa-site="7"]').isChecked()];
    const why = await $('.bfa-sites').innerText();
    await $('[data-bfa-tax]').fill('0123456789');
    await shot('02-chon-website');
    pass('websites_suggested_by_evidence', ticked.every(Boolean) && /Trùng .*email/.test(why) && await $('[data-bfa-start]').isEnabled(), { ticked, why });

    await $('[data-bfa-start]').click();
    await $('[data-ik-notice="facts-run"]').waitFor({ timeout: 10000 });
    await shot('03-dang-phan-tich');
    if (process.env.MODE) {
      if (process.env.MODE === 'hang') {
        await page.waitForFunction(() => /AI/.test((document.querySelector('[data-ik-notice="facts-run"]') || {}).innerText || ''), null, { timeout: 60000 });
        await $('[data-prepare-tab="overview"]').click();
        await $('[data-bf-open="assist"]').waitFor({ timeout: 30000 });
        pass('run_continues_on_another_screen', /Đang phân tích/.test(await $('[data-bf-open="assist"]').innerText()));
        await $('[data-bf-open="assist"]').click();
        await $('[data-bf-stop-run]').click();
      }
      const notice = `[data-ik-notice="${process.env.MODE === 'hang' ? 'facts-cancelled' : 'facts-error'}"]`;
      await $(notice).waitFor({ timeout: 60000 });
      const said = await $(notice).innerText();
      await shot(`90-${process.env.MODE}`);
      pass(`${process.env.MODE}_is_said_and_can_be_retried`, /Hồ sơ không thay đổi/.test(said) && await $('[data-bfa-start]').isEnabled() && saves().length === 0, { said });
      await $('[data-bfa-manual]').click();
      await $('[data-bf-tab="facts"]').waitFor({ timeout: 10000 });
      pass('manual_entry_stays', await $('.p2-body input').count() > 0);
      return;
    }
    await $('[data-bfa-item]').first().waitFor({ timeout: 90000 });
    await settled();
    await shot('04-ket-qua', 1300);
    const text = await $('.p2-body').innerText();
    const exp = item('experience');
    pass('result_counts_first_nothing_chosen', Number(await value('bfa-choose')) >= 3 && Number(await value('bfa-confirm')) >= 5 && await $('[data-bfa-on]:checked').count() === 0 && await $('[data-bfa-save]').isDisabled() && saves().length === 0 && await exp.getAttribute('data-bfa-state') === 'choose', { choose: await value('bfa-choose'), confirm: await value('bfa-confirm') });
    await $('[data-bfa-dropped] summary').click();
    const dropped = await $('[data-bfa-dropped]').innerText();
    pass('unsupported_proposals_are_refused', /17 năm/.test(dropped) && /1\.000 sản phẩm.*mốc giá/.test(dropped) && /24 tháng/.test(dropped) && !/17 năm/.test(text), { dropped });

    // Contradicting values: both with their sentences; the rarer one can be chosen.
    await exp.locator('[data-bfa-more]').click();
    const opts = await exp.locator('[data-bfa-option]').evaluateAll((els) => els.map((e) => e.dataset.bfaOption));
    await exp.locator('[data-bfa-option="hơn 20 năm"] summary').click();
    const quote = await exp.locator('[data-bfa-option="hơn 20 năm"]').innerText();
    await shot('05-chon-gia-tri-mau-thuan', 1100);
    await exp.locator('[data-bfa-option="hơn 20 năm"] [data-bfa-pick]').check();
    pass('choose_between_contradicting_values', opts.includes('hơn 10 năm') && opts.includes('hơn 20 năm') && /hơn 20 năm kinh nghiệm/.test(quote) && /site\d\.test/.test(quote) && await exp.locator('[data-bfa-on]').isChecked(), { opts, quote });

    // General minimum and a separate case, each its own line.
    const moq = item('moq'); const ready = item('moq', 1);
    await moq.locator('[data-bfa-more]').click();
    await moq.locator('[data-bfa-option="300 sản phẩm"] [data-bfa-pick]').check();
    const readyText = await ready.innerText();
    await ready.locator('[data-bfa-on]').check();
    // Edit a proposal, add a condition.
    const time = item('production_time');
    await time.locator('[data-bfa-more]').click();
    await time.locator('[data-bfa-value]').fill('20 ngày');
    await time.locator('[data-bfa-condition]').fill('đơn đến 1.000 sản phẩm');
    await time.locator('[data-bfa-on]').check();
    // Skip one, take it back, skip it again.
    const ship = item('shipping');
    await ship.locator('[data-bfa-skip]').click();
    await ship.locator('[data-bfa-undo]').click();
    await ship.locator('[data-bfa-skip]').click();
    const address = await $('[data-bfa-item^="address|"]').evaluateAll((els) => els.map((e) => e.textContent));
    await shot('06-da-chon', 1500);
    pass('addresses_stay_apart_and_legal_is_named', address.length === 4 && address.some((t) => /đăng ký kinh doanh/.test(t) && /Hoa Mai/.test(t)) && address.some((t) => /xưởng sản xuất/i.test(t) && /48\/3/.test(t)) && /mẫu có sẵn/.test(readyText), { address, readyText });

    // Leaving the screen loses nothing.
    await $('[data-prepare-tab="overview"]').click();
    await $('[data-bf-open="assist"]').waitFor({ timeout: 30000 });
    const again = await $('[data-bf-open="assist"]').innerText();
    await $('[data-bf-open="assist"]').click();
    await $('[data-bfa-save]').waitFor({ timeout: 30000 });
    const chosen = await $('[data-bfa-chosen]').getAttribute('data-bfa-chosen');
    const nameNow = await $('[data-bfa-name]').inputValue();
    await $('[data-bfa-save]').click();
    await page.waitForFunction(() => document.querySelector('[data-bf-tab="history"]'), null, { timeout: 30000 });
    await settled();
    const body = saves()[0].input;
    await shot('07-con-lai-sau-khi-luu', 1100);
    const facts = body.facts.map((f) => [f.kind, f.value, f.condition, f.status].join('|')).sort();
    pass('save_only_what_was_ticked', /đề xuất/.test(again) && chosen === '4' && nameNow === 'Xưởng May Ánh Dương Mẫu' && saves().length === 1 && JSON.stringify(facts) === JSON.stringify(['experience|hơn 20 năm||confirmed', 'moq|100 sản phẩm|mẫu có sẵn của xưởng|confirmed', 'moq|300 sản phẩm||confirmed', 'production_time|20 ngày|đơn đến 1.000 sản phẩm|confirmed']), { again, chosen, nameNow, facts });
    const left = await $('[data-bfa-item]').evaluateAll((els) => els.map((e) => e.dataset.bfaItem));
    pass('the_rest_keeps_waiting', left.length > 0 && !left.some((x) => /^(experience|shipping|moq)\|/.test(x)), { left });

    // Again with the record: only differences; decided values are not asked twice; nothing changed → no version.
    await $('[data-bfa-again]').click();
    await $('[data-bfa-start]').click();
    await $('[data-p2-stat="bfa-same"]').waitFor({ timeout: 90000 });
    await settled();
    const second = await $('[data-bfa-item]').evaluateAll((els) => els.map((e) => e.dataset.bfaItem));
    await shot('08-phan-tich-lai', 1100);
    pass('again_only_differences', !second.some((x) => /^(experience|shipping|moq)\|/.test(x)) && Number(await value('bfa-same')) >= 1 && saves().length === 1, { second, same: await value('bfa-same') });
    // The rest: one difference of an approved value would replace it only when ticked. Skip everything: no new version.
    for (let i = 0; i < 40 && await $('[data-bfa-skip]').count(); i++) await $('[data-bfa-skip]').first().click();
    await $('[data-bfa-save]').click();
    await $('[data-bfa-empty]').waitFor({ timeout: 30000 });
    await settled();
    const now = (await php({ op: 'call', action: 'facts', method: 'GET', input: {} })).body.businesses[0];
    await shot('09-khong-con-khac-biet');
    pass('skipping_makes_no_version', now.version === 1 && saves().length === 1 && now.facts.length === 4, { version: now.version, saves: saves().length });

    await page.setViewportSize({ width: 1920, height: 1080 }).catch(() => {});
    await $('[data-prepare-tab="overview"]').click();
    await $('[data-bf-business]').waitFor({ timeout: 30000 });
    await settled();
    await $('[data-p2-card="business-facts"]').scrollIntoViewIfNeeded();
    await shot('10-tong-quan-co-ho-so');
    pass('no_console_errors', errors.filter((e) => !/Failed to load resource|^planning\./.test(e)).length === 0, { errors: errors.slice(0, 5) });
  } catch (e) {
    pass('run', false, { error: String((e && e.stack) || JSON.stringify(e)).slice(0, 1500) });
    if (page) await page.screenshot({ path: path.join(outDir, 'error.png') }).catch(() => {});
  } finally {
    fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify({ at: new Date().toISOString(), data: 'SYNTHETIC', scenarios: R }, null, 2));
    await app.close().catch(() => {});
    server.close();
    await php({ op: 'clean' }).catch(() => {});
  }
  process.exit(Object.values(R).some((v) => v.result !== 'PASS') ? 1 : 0);
})();
