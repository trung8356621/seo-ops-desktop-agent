'use strict';
/*
 * Partial hand-over of a month in the real Electron UI against a TEST backend (real External Agent routes, throwaway
 * database). Never production: the address must be 127.0.0.1. Temporary user-data profile, no Provider call.
 *
 * Usage: node test/e2e/electron-planning-handoff-acceptance.js <seed.json {key, ref, writers, sites}> <http://127.0.0.1:port> <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

(async () => {
  const seed = JSON.parse(fs.readFileSync(path.resolve(process.argv[2]), 'utf8'));
  const base = new URL(process.argv[3]).origin;
  if (new URL(base).hostname !== '127.0.0.1') throw new Error('test backend only');
  const outDir = path.resolve(process.argv[4]);
  fs.mkdirSync(outDir, { recursive: true });
  const api = async (action, body) => {
    const r = await fetch(`${base}/api/v1/external-agent/manager/workflows/planning/${action}`, { method: 'POST', headers: { Authorization: `Bearer ${seed.key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const R = { scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-ud-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, LOCALAPPDATA: path.join(userData, 'no-localappdata'), HOME: path.join(userData, 'no-home'), DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData },
  });
  let page;
  const shot = async (name) => { await page.locator('[data-section="handoff"]').scrollIntoViewIfNeeded().catch(() => {}); await page.screenshot({ path: path.join(outDir, name) }); };
  try {
    page = await app.firstWindow();
    await page.setViewportSize({ width: 1400, height: 950 }).catch(() => {});
    await page.locator('.settings input').nth(0).waitFor({ timeout: 20000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(seed.key);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    await page.locator('[data-nav="planning"]').click();
    await page.locator('[data-tab="master"]').click({ timeout: 60000 });
    const panel = page.locator('[data-section="handoff"]');
    const row = (id) => panel.locator(`tr[data-staff="${id}"]`);
    const nums = async (id) => (await row(id).locator('td.num').allInnerTexts()).map(Number);
    await row(seed.writers[0]).waitFor({ timeout: 90000 });
    const [a, b] = seed.writers;
    const start = { a: await nums(a), b: await nums(b) };
    pass('H1_unapproved_idea_not_ready', start.a[0] === start.a[1] - 1 && start.b[0] === start.b[1], start);
    await shot('03-desktop-backend-chon-nhan-vien.png');

    await row(a).locator('input').check();
    await panel.locator('[data-act="handoff-preview"]').click();
    const confirm = panel.locator('[data-act="handoff-confirm"]');
    await confirm.waitFor({ timeout: 60000 });
    pass('H2_preview_lists_ready_and_reason', (await confirm.innerText()).includes(String(start.a[0])) && await panel.locator('[data-field="handoff-not-ready"]').count() === 1, { text: await panel.locator('[data-state="handoff-confirm"]').innerText() });
    await shot('04-desktop-backend-xem-truoc.png');
    await confirm.click();
    await panel.locator('[data-section="handoff-parts"]').waitFor({ timeout: 90000 });
    await page.waitForFunction(([id]) => { const c = document.querySelector(`[data-section="handoff"] tr[data-staff="${id}"] td.num`); return c && c.textContent === '0'; }, [a], { timeout: 90000 });
    const after = { a: await nums(a), b: await nums(b) };
    pass('H3_only_the_chosen_employee_handed_over', after.a[1] === 1 && after.b[1] === start.b[1], after);
    await shot('05-desktop-backend-sau-khi-giao.png');

    // Another Manager hands over one website of employee B between preview and confirm.
    await row(b).locator('input').check();
    await panel.locator('[data-act="handoff-preview"]').click();
    await confirm.waitFor({ timeout: 60000 });
    const scope = { session_ref: seed.ref, staff_ids: [b] };
    const all = await api('session-handoff-preview', scope);
    const site = all.body.items[0].site_id;
    const other = await api('session-handoff-preview', { ...scope, site_ids: [site] });
    const done = await api('session-handoff', { ...scope, site_ids: [site], batch_hash: other.body.hash });
    await confirm.click();
    const alert = panel.locator('[data-field="handoff-result"]').filter({ hasText: /^Phần giao đã thay đổi/ });
    await alert.waitFor({ timeout: 90000 });
    await page.waitForFunction(([id, n]) => { const c = document.querySelectorAll(`[data-section="handoff"] tr[data-staff="${id}"] td.num`)[1]; return c && Number(c.textContent) === n; }, [b, start.b[1] - done.body.assigned], { timeout: 90000 });
    pass('H4_stale_preview_refused_and_plan_reloaded', done.status === 200 && await confirm.count() === 0, { other_assigned: done.body.assigned, message: await alert.innerText(), b: await nums(b) });
    await page.screenshot({ path: path.join(outDir, '06-desktop-backend-bi-giao-chen.png') });

    if (!(await row(b).locator('input').isChecked())) await row(b).locator('input').check();
    await panel.locator('[data-act="handoff-preview"]').click();
    await confirm.waitFor({ timeout: 60000 });
    await confirm.click();
    await page.waitForFunction(([id]) => !document.querySelector(`[data-section="handoff"] tr[data-staff="${id}"]`), [b], { timeout: 90000 });
    const left = await api('session-handoff-preview', { session_ref: seed.ref, staff_ids: [a, b] });
    pass('H5_rest_handed_over_only_the_unapproved_left', left.body.items.length === 0 && left.body.not_ready.length === 1, { not_ready: left.body.not_ready.map((r) => r.message) });
    await shot('07-desktop-backend-hoan-tat.png');
  } catch (e) {
    R.error = e.stack || String(e);
    if (page) await page.screenshot({ path: path.join(outDir, '99-error.png') }).catch(() => {});
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
  }
  console.log(JSON.stringify(R, null, 2));
  process.exit(!R.error && Object.values(R.scenarios).every((s) => s.result === 'PASS') ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
