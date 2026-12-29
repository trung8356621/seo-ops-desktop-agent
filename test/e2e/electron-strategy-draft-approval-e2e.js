'use strict';
/*
 * "Tạo nền ban đầu": approving sends the draft that was just saved in "Công cụ đầy đủ". Real Electron against the
 * local fake SEO-OPS server. SYNTHETIC data; 0 Provider calls, 0 production calls.
 *
 * A1 after a save, "Duyệt" stays locked until the screen has read the saved draft (slow read), then sends it.
 * A2 when that read fails, "Duyệt" stays locked with a retry; after the retry it sends the saved draft.
 *
 * Usage: node test/e2e/electron-strategy-draft-approval-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'strategy-draft-approval-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  let draft; let state; let slow = 0; let failReads = false; let confirmed;
  const reset = () => { state = 'draft'; confirmed = []; draft = { directions: [{ name: 'Balo sỉ', goal: 'g', content_ideas: ['Ý cũ'], selected: true }], skill_node_ids: [], skill_node_reasons: [] }; };
  reset();
  const status = (id) => ({
    site_id: Number(id), state: 'blocked', lifecycle: 'awaiting_orientation_confirm',
    industry_init: { step0_ready: true, ready: true, catalog_ready: true, can_start_strategy: true, state: 'confirmed' },
    strategy_init: { state, draft: JSON.parse(JSON.stringify(draft)), idea_warnings: [], can_start_orientations: true, cluster_direction_ready: true },
    strategy: { active_version: null }, coverage: {}, reasons: [],
  });
  const server = await start(0, { log: [] });
  server.workflowFixtures = {
    'foundation/status': (i) => { const b = status(i.site_id); return new Promise((r) => { setTimeout(() => r(b), slow); }); },
    'foundation/strategy': () => ({ active: null, draft: null, history: [], version: null }),
    'foundation/overview': () => ({}),
    'foundation/orientation-save': (i) => { draft = { ...draft, directions: i.directions }; if (failReads) server.force429 = new Set(['foundation/status']); return status(i.site_id); },
    'foundation/orientation-confirm': (i) => { confirmed.push(i.directions || null); state = 'confirmed'; return status(i.site_id); },
  };
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-sda-')) } });
  const R = {};
  const pass = (id, ok, detail) => { R[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail)); };
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 1000 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    const approve = page.locator('[data-p2-primary="initial-confirm"]');
    const open = async () => {
      await page.locator('[data-nav="prepare"]').click();
      await page.locator('[data-prepare-tab="settings"]').click();
      await page.locator('[data-prepare-step="master-strategy"]').click();
      const go = page.locator('[data-p2-primary="strategy-initial"]');
      await go.or(approve).first().waitFor({ timeout: 30000 });
      if (await go.count()) await go.click();
      await approve.waitFor({ timeout: 30000 });
      await page.locator('[data-p2-advanced-toggle="strategy-legacy"]').click();
    };
    const save = async (text) => {
      await page.locator('[data-act="edit-orientation-0"]').click({ timeout: 30000 });
      await page.locator('[data-orientation="0"] [data-orient="ideas"] input').nth(1).fill(text);
      await page.locator('[data-act="save-orientations"]').click();
      for (let i = 0; i < 100 && !JSON.stringify(draft).includes(text); i += 1) await page.waitForTimeout(50);
    };
    const sent = async () => { for (let i = 0; i < 100 && !confirmed.length; i += 1) await page.waitForTimeout(100); return JSON.stringify(confirmed); };

    await open();
    slow = 2500;
    await save('Ý vừa sửa A1');
    const lockedA1 = await approve.isDisabled();
    await page.screenshot({ path: path.join(outDir, 'A1-locked.png') });
    await approve.click({ timeout: 30000 });
    const a1 = await sent();
    pass('A1_approval_sends_the_draft_just_saved', lockedA1 && confirmed.length === 1 && a1.includes('Ý vừa sửa A1'), { locked: lockedA1, sent: a1 });

    slow = 0; reset();
    await page.reload();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await open();
    failReads = true; // the save itself works, the reads after it do not
    await save('Ý vừa sửa A2');
    const retry = page.locator('[data-p2-draft-reload]');
    await retry.waitFor({ timeout: 60000 }).catch(() => {});
    const lockedA2 = (await approve.count()) > 0 && await approve.isDisabled();
    await page.screenshot({ path: path.join(outDir, 'A2-read-failed.png') });
    failReads = false; server.force429 = null;
    if (await retry.count()) await retry.click();
    await approve.click({ timeout: 30000 });
    const a2 = await sent();
    pass('A2_failed_read_keeps_approval_locked_until_retry', lockedA2 && confirmed.length === 1 && a2.includes('Ý vừa sửa A2'), { locked: lockedA2, sent: a2, errors });
  } catch (e) { pass('run', false, { error: String(e && e.stack).slice(0, 900) }); } finally {
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    process.exit(Object.values(R).every((x) => x.result === 'PASS') ? 0 : 1);
  }
})();
