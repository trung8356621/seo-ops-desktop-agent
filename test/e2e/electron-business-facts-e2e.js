'use strict';
/*
 * Business facts in the real Native Manager. Everything but industry/facts… comes from the local fake SEO-OPS; those
 * calls run the real SEO-OPS code against throwaway PostgreSQL databases (see business-facts-backend.php).
 * SYNTHETIC data, no AI, no production, nothing reaches WordPress.
 *
 * Usage: BF_PHP=<php.exe> BF_CORE_DB=…_test BF_SEO_DB=…_test node test/e2e/electron-business-facts-e2e.js <outDir>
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
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'business-facts-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-bf-'));
  await php({ op: 'seed' });
  const server = await start(0, { marketResearch: { singleVersion: true } });
  const calls = [];
  const POST = new Set(['facts-save', 'facts-scan']);
  const real = (action) => async (input) => {
    calls.push({ action, input });
    const r = await php({ op: 'call', action, method: POST.has(action) ? 'POST' : 'GET', input });
    if (r.status !== 200) throw r;
    return r.body;
  };
  server.workflowFixtures = Object.fromEntries(['facts', 'facts-history', 'facts-articles', 'facts-seen', 'facts-save', 'facts-scan'].map((a) => [`industry/${a}`, real(a)]));
  server.workflowFixtures['foundation/status'] = (i) => ({ site_id: Number(i.site_id), state: 'ready', unlocked: true, verified_at: '2026-12-01T00:00:00Z', industry_init: { step0_ready: true, ready: true, catalog_ready: true, can_start_strategy: true, state: 'confirmed' }, strategy_init: { state: 'confirmed', confirmed_version: 1 }, strategy: { active_version: 1, draft_version: null, topics_summary: { total: 2, active: 2, paused: 0 } }, coverage: { inventory_total: 300, evaluated: 300, proposed: 0, by_state: { applied: 300 } }, applied: 300, reasons: [] });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData } });
  const R = {};
  const pass = (id, ok, detail = {}) => { R[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, ok ? '' : JSON.stringify(detail).slice(0, 900)); };
  const errors = [];
  let page;
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    const $ = (s) => page.locator(s);
    const shot = async (n, tall = 0) => {
      if (tall) { await page.setViewportSize({ width: 1366, height: tall }); await page.waitForTimeout(300); }
      await page.screenshot({ path: path.join(outDir, `${n}.png`) });
      if (tall) await page.setViewportSize({ width: 1366, height: 768 });
    };
    const value = (id) => $(`[data-p2-stat="${id}"]`).getAttribute('data-p2-stat-value');
    const settled = async () => { await page.waitForTimeout(300); await page.waitForFunction(() => !document.querySelector('[data-p2-loading]'), null, { timeout: 30000 }).catch(() => {}); };
    await $('[data-nav="settings"]').click({ timeout: 30000 });
    await $('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await $('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await $('.who .pill-ok').waitFor({ timeout: 30000 });
    await $('[data-nav="prepare"]').click();
    await $('[data-p2-overview]').waitFor({ timeout: 30000 });

    // Nothing yet: one line, no task for the Owner, Prepare as before.
    await $('[data-bf-open="new"]').waitFor({ timeout: 30000 });
    const cycle = await $('[data-p2-cycle]').innerText();
    const tasks = await $('[data-p2-task]').count();
    await $('[data-ov-job="facts"]').scrollIntoViewIfNeeded();
    await shot('01-tong-quan-chua-co-ho-so');

    // A business: name, websites, a value copied from the data stays unconfirmed.
    await $('[data-bf-open="new"]').click();
    await $('[data-bf-name]').fill('Xưởng May Ánh Dương Mẫu');
    await $('[data-bf-site="5"]').check();
    await $('[data-bf-seen]').first().waitFor({ timeout: 30000 });
    const exp = $('[data-bf-kind="experience"]');
    await exp.locator('summary').first().click();
    await exp.locator('[data-bf-copy]').first().click();
    const copied = await exp.locator('[data-bf-fact]').getAttribute('data-bf-status');
    await exp.locator('.bf-value').fill('hơn 20 năm');
    await exp.locator('[data-bf-confirm]').check();
    const add = async (kind, val, ok = true) => { const k = $(`[data-bf-kind="${kind}"]`); await k.locator('[data-bf-add]').click(); await k.locator('.bf-value').last().fill(val); if (ok) await k.locator('[data-bf-confirm]').last().check(); return k; };
    const moq = await add('moq', '300 sản phẩm');
    await add('moq', '100 sản phẩm');
    await moq.locator('[data-bf-case]').last().click();
    await moq.locator('[data-bf-condition]').fill('mẫu có sẵn của xưởng');
    const reset = await moq.locator('[data-bf-fact]').last().getAttribute('data-bf-status');
    await moq.locator('[data-bf-confirm]').last().check();
    await add('warranty', '12 tháng');
    await add('production_time', '15–20 ngày', false);
    await add('sample_time', 'nhanh');
    await $('[data-bf-save]').click();
    await $('[data-bf-error]').waitFor({ timeout: 30000 });
    const refused = await $('[data-bf-error]').innerText();
    await $('[data-bf-kind="sample_time"] .bf-value').fill('5–7 ngày');
    await $('[data-bf-kind="sample_time"] [data-bf-confirm]').check();
    await $('[data-bf-name]').scrollIntoViewIfNeeded();
    await shot('02-nhap-du-kien', 1500);
    await $('[data-bf-save]').click();
    await $('[data-bf-tab="history"]').waitFor({ timeout: 30000 });
    await settled();
    const saved = calls.filter((c) => c.action === 'facts-save').pop().input;
    pass('create_with_confirmed_pending_and_exception', copied === 'pending' && reset === 'pending' && /^Thời gian làm mẫu/.test(refused) && saved.facts.length === 6 && saved.facts.filter((f) => f.status === 'confirmed').length === 5 && saved.site_ids.join() === '5', { copied, reset, refused, saved });

    // Articles: one month first, then all of the business.
    await $('[data-bf-tab="articles"]').click();
    await $('[data-bf-month]').fill('2027-01');
    await $('[data-bf-scan]').click();
    await $('[data-bf-article]').first().waitFor({ timeout: 60000 });
    await settled();
    const red = Number(await value('bf-red')); const checked = Number(await value('bf-checked'));
    await $('[data-bf-level="red"]').click();
    await settled();
    await $('[data-bf-article]').first().locator('summary').click();
    const firstRow = await $('[data-bf-article]').first().innerText();
    await shot('03-kiem-tra-bai-viet');
    // Red: only “10 năm” of the company. Yellow: MOQ 100 holds only for ready-made designs and the sentence does not say
    // so, “sản phẩm được bảo hành 6 tháng” may mean something else, production time is not confirmed yet, a person's
    // 12 years. Nothing: fabric data and a price step.
    const yellow = Number(await value('bf-yellow'));
    const texts = await $('[data-bf-find="red"]').allTextContents();
    await $('[data-bf-level="yellow"]').click();
    await settled();
    const notes = await $('[data-bf-article]').evaluateAll((els) => els.map((e) => e.textContent));
    pass('scan_finds_contradictions_only', checked === 60 && red === 10 && yellow === 40 && /Dữ kiện đã duyệt: hơn 20 năm/.test(firstRow) && texts.every((t) => /hơn 10 năm/.test(t)) && notes.length === 20 && !notes.some((t) => /1\.000|600D/.test(t)), { checked, red, yellow, firstRow, notes: notes.slice(0, 3) });

    // What the articles say now, next to the field, with sentence and source.
    await $('[data-bf-tab="facts"]').click();
    await settled();
    const seenExp = $('[data-bf-kind="experience"] [data-bf-seen]');
    await seenExp.first().waitFor({ timeout: 30000 });
    if (!(await seenExp.first().evaluate((e) => e.open))) await seenExp.first().locator('summary').click();
    await shot('04-gia-tri-dang-thay', 1500);
    const seenText = await $('[data-bf-kind="experience"] .bf-seen').innerText();
    pass('seen_values_with_sentence_and_source', /10 năm/.test(seenText) && /nơi/.test(seenText) && /site5\.test/.test(seenText), { seenText });

    // Somebody else saves meanwhile: this person's edit is refused, not merged.
    await $('[data-bf-kind="warranty"] .bf-value').fill('24 tháng');
    const other = await php({ op: 'call', action: 'facts-save', method: 'POST', input: { ...saved, key: 'xuong-may-anh-duong-mau', expected_version: 1, note: 'Người khác sửa', facts: saved.facts.map((f) => ({ ...f, status: 'confirmed' })) } });
    await $('[data-bf-save]').click();
    await $('[data-bf-stale]').waitFor({ timeout: 30000 });
    await shot('05-chong-ghi-de');
    const kept = await $('[data-bf-kind="warranty"] .bf-value').inputValue();
    await $('[data-bf-stale] button').click();
    const back = await $('[data-bf-kind="warranty"] .bf-value').inputValue();
    pass('stale_edit_is_refused', other.status === 200 && kept === '24 tháng' && back === '12 tháng', { other: other.status, kept, back });

    await $('[data-bf-tab="history"]').click();
    await $('[data-bf-version="2"]').waitFor({ timeout: 30000 });
    await shot('06-lich-su');
    const hist = await $('[data-bf-version="2"]').innerText();
    pass('history_names_person_and_change', /Owner \(fake\)/.test(hist) && /Xác nhận Thời gian sản xuất/.test(hist), { hist });

    // Overview: counts first; the tasks and the cycle of Prepare did not change.
    await $('[data-prepare-tab="overview"]').click();
    await $('[data-bf-business]').waitFor({ timeout: 30000 });
    await settled();
    await $('[data-p2-card="business-facts"]').scrollIntoViewIfNeeded();
    await shot('07-tong-quan-co-ho-so');
    await page.setViewportSize({ width: 1920, height: 1080 }).catch(() => {});
    await page.waitForTimeout(300);
    await shot('08-tong-quan-1920');
    const nums = [await value('bf-confirmed'), await value('bf-to-confirm'), await value('bf-warned')];
    const scans = calls.filter((c) => c.action === 'facts-scan').length;
    pass('overview_counts_and_prepare_unchanged', nums[0] === '6' && Number(nums[2]) === 50 && (await $('[data-p2-cycle]').innerText()) === cycle && (await $('[data-p2-task]:not([data-p2-task-step="facts"])').count()) === tasks && (await $('[data-p2-task-step="facts"]').count()) === (Number(nums[1]) > 0 ? 1 : 0) && scans === 1 && (await $('[data-bf-unbound="1"]').count()) === 1, { nums, scans });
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
