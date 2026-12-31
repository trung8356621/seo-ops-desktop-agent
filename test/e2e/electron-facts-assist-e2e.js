'use strict';
/*
 * Assisted business facts in the real Native Manager: setup, one run of the fake agent, the standard of
 * each group, one confirmation, analysing again.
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
    const settled = async () => { await page.waitForTimeout(300); await page.waitForFunction(() => !document.querySelector('[data-p2-loading]'), null, { timeout: 30000 }).catch(() => {}); };
    const group = async (kind) => { if (!await $(`[data-bfa-panel="${kind}"]`).count()) await $(`[data-bfa-group="${kind}"]`).click(); const p = $(`[data-bfa-panel="${kind}"]`); await p.waitFor({ timeout: 10000 }); return p; };
    const statuses = () => $('[data-bfa-group]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.bfaGroup, e.dataset.bfaStatus])));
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
    await $('[data-bfa-group]').first().waitFor({ timeout: 90000 });
    await settled();
    await shot('04-ket-qua', 1000);
    const first = await statuses();
    const text = await $('.p2-body').innerText();
    pass('one_row_per_group_nothing_chosen', JSON.stringify(Object.keys(first)) === JSON.stringify(['experience', 'moq', 'sample_time', 'production_time', 'warranty', 'shipping', 'design_support', 'address']) && !Object.values(first).some((t) => /Đã chọn|Đang dùng/.test(t)) && await $('input:checked').count() === 0 && await $('[data-bfa-review]').isDisabled() && saves().length === 0 && !/\bE\d+\b|Nhân sự|Cam kết/.test(text), { first, text });

    // Contradicting values: radio, both with their sentences; the rarer one can be chosen.
    const exp = await group('experience');
    const opts = await exp.locator('[data-bfa-option]').evaluateAll((els) => els.map((e) => e.dataset.bfaOption));
    await exp.locator('[data-bfa-option="hơn 20 năm"] summary').click();
    const quote = await exp.locator('[data-bfa-option="hơn 20 năm"]').innerText();
    await exp.locator('[data-bfa-option="hơn 20 năm"] [data-bfa-pick]').check();
    await shot('05-chon-gia-tri-mau-thuan', 1000);
    pass('choose_between_contradicting_values', opts.includes('hơn 10 năm') && opts.includes('hơn 20 năm') && /hơn 20 năm kinh nghiệm/.test(quote) && /site\d\.test/.test(quote) && (await statuses()).experience === 'Đã chọn' && saves().length === 0, { opts, quote });

    // No general level, one special case; the others need nothing.
    const moq = await group('moq');
    const closed = !(await moq.locator('[data-bfa-cases]').evaluate((e) => e.open));
    await moq.locator('[data-bfa-none]').check();
    await moq.locator('[data-bfa-cases] > summary').click();
    await moq.locator('[data-bfa-cases] [data-bfa-on]').first().check();
    await shot('06-khong-co-muc-chung', 1000);
    // Own value, and a group left out on purpose.
    const time = await group('production_time');
    await time.locator('[data-bfa-value]').fill('20 ngày');
    const warranty = await group('warranty');
    await warranty.locator('[data-bfa-silent]').check();
    // Several addresses, each with its own role; one only for one website.
    const adr = await group('address');
    const address = await adr.locator('[data-bfa-line]').allInnerTexts();
    await adr.locator('[data-bfa-on]').nth(0).check();
    await adr.locator('[data-bfa-role]').nth(0).selectOption('xưởng sản xuất');
    await adr.locator('[data-bfa-on]').nth(1).check();
    await adr.locator('[data-bfa-role]').nth(1).selectOption('văn phòng');
    await adr.locator('[data-bfa-scope]').nth(1).selectOption('1');
    const blocked = await $('[data-bfa-error]').innerText();
    await adr.locator('[data-bfa-line-site="7"]').check();
    await shot('07-dia-chi', 1000);
    pass('cases_folded_addresses_apart_scope_asked', closed && address.length === 4 && /ít nhất một website/.test(blocked) && await $('[data-bfa-review]').isEnabled(), { closed, address, blocked });

    // Leaving the screen loses nothing.
    await $('[data-prepare-tab="overview"]').click();
    await $('[data-bf-open="assist"]').waitFor({ timeout: 30000 });
    await $('[data-bf-open="assist"]').click();
    await $('[data-bfa-review]').waitFor({ timeout: 30000 });
    const chosen = await $('[data-bfa-chosen]').getAttribute('data-bfa-chosen');
    const nameNow = await $('[data-bfa-name]').inputValue();
    await $('[data-bfa-review]').click();
    await $('[data-p2-card="bfa-review"]').waitFor({ timeout: 10000 });
    const review = await $('[data-p2-card="bfa-review"]').innerText();
    await shot('08-xem-lai', 1000);
    const before = saves().length;
    await $('[data-bfa-save]').click();
    await $('[data-bf-tab="history"]').waitFor({ timeout: 30000 });
    await settled();
    await shot('09-sau-khi-xac-nhan', 1000);
    const facts = saves()[0].input.facts.map((f) => [f.kind, f.value, f.condition, f.site_ids.join(), f.status].join('|')).sort();
    const stored = (await php({ op: 'call', action: 'facts', method: 'GET', input: {} })).body.businesses[0];
    pass('one_confirmation_saves_exactly_the_review', chosen === '5' && nameNow === 'Xưởng May Ánh Dương Mẫu' && before === 0 && saves().length === 1 && facts.length === 7 && stored.facts.length === 7 && stored.facts.every((f) => f.status === 'confirmed')
      && ['hơn 20 năm', '20 ngày', 'xưởng sản xuất', 'văn phòng', 'Không đề cập', 'Không có mức chung', 'Chưa quyết định'].every((t) => review.includes(t)) && facts.includes('experience|hơn 20 năm|||confirmed') && facts.includes('production_time|20 ngày|||confirmed') && facts.some((f) => /^address\|.*\|khi nêu địa chỉ văn phòng\|7\|confirmed$/.test(f)), { chosen, nameNow, review, facts });
    const after = await statuses();
    pass('groups_show_the_record', ['experience', 'moq', 'production_time', 'warranty', 'address'].every((k) => after[k] === 'Đang dùng') && !/Đang dùng/.test(after.shipping), { after });

    // Again with the record: what was decided is not called new; keeping everything makes no version.
    await $('[data-bfa-again]').click();
    await $('[data-bfa-start]').click();
    await $('[data-ik-notice="facts-run"]').waitFor({ timeout: 10000 });
    await $('[data-bfa-group]').first().waitFor({ timeout: 90000 });
    await settled();
    const second = await statuses();
    await group('experience');
    await $('[data-bfa-option="hơn 10 năm"] [data-bfa-pick]').check();
    await $('[data-bfa-option="hơn 20 năm"] [data-bfa-pick]').check();
    await $('[data-bfa-review]').click();
    await $('[data-bfa-save]').click();
    await $('[data-bfa-group]').first().waitFor({ timeout: 30000 });
    await settled();
    const now = (await php({ op: 'call', action: 'facts', method: 'GET', input: {} })).body.businesses[0];
    await shot('10-phan-tich-lai', 1000);
    pass('again_only_new_values_no_empty_version', ['experience', 'moq', 'production_time', 'warranty', 'address'].every((k) => second[k] === 'Đang dùng') && now.version === 1 && saves().length === 1, { second, version: now.version });

    // The form by hand: staff and promises are out of the way.
    await $('[data-bf-tab="facts"]').click();
    await $('[data-bf-rare="2"]').waitFor({ timeout: 10000 });
    pass('staff_and_promises_folded', !(await $('[data-bf-rare]').evaluate((e) => e.open)));

    await page.setViewportSize({ width: 1920, height: 1080 }).catch(() => {});
    await $('[data-prepare-tab="overview"]').click();
    await $('[data-bf-business]').waitFor({ timeout: 30000 });
    await settled();
    await $('[data-p2-card="business-facts"]').scrollIntoViewIfNeeded();
    await shot('11-tong-quan-co-ho-so');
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
