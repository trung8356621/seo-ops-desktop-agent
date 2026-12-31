'use strict';
/*
 * Topics that exchange websites, in the real Electron app. The strategies are read and saved by the real SEO-OPS code on
 * throwaway PostgreSQL databases (strategy-swap-backend.php); the rest of the app gets test/fixtures/strategy-server.js.
 * Temporary profile, fake key: no production call, no AI, no WordPress.
 * Covers: locked websites, drag and drop, choosing by click, the heatmap, warnings, undo, several exchanges in one
 * approval, a website that cannot be saved, a strategy changed meanwhile, what must not change, 1100 / 1366 / 1920.
 *
 * Usage: SW_PHP=<php.exe> SW_CORE_DB=…_test SW_SEO_DB=…_test node test/e2e/electron-strategy-swap-e2e.js [outDir]
 *        (ST_DIST=<index.html> for another build)
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { _electron: electron } = require('playwright-core');
const F = require('../fake-seo-ops-server');
const { strategyServer } = require('../fixtures/strategy-server');

const NAMES = ['baloquatang.test', 'xuongmaybalo.test', 'tuikhongdet.test', 'tuicanvas.test', 'congtybalo.test', 'mayhopphat.test'];
const ROOT = path.join(__dirname, '..', '..');
const DIST = process.env.ST_DIST || path.join(ROOT, 'dist', 'renderer', 'index.html');
const T = (id) => `dir_swape2e${id}`;

function php(payload) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.SW_PHP || 'php', ['-d', 'extension=pdo_pgsql', '-d', 'extension=pgsql', path.join(__dirname, 'strategy-swap-backend.php')], { env: process.env });
    let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('error', reject);
    p.on('close', () => { try { resolve(JSON.parse(out)); } catch { reject(new Error(out.slice(0, 1500))); } });
    p.stdin.end(JSON.stringify(payload));
  });
}
const db = async (op, more = {}) => { const r = await php({ op, ...more }); if (r.status !== 200) throw new Error(`${op}: ${JSON.stringify(r)}`); return r.body; };

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'strategy-swap-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const base = F.ACCOUNT_SITES[0];
  F.ACCOUNT_SITES.length = 0;
  NAMES.forEach((domain, i) => F.ACCOUNT_SITES.push({ ...base, site_id: i + 1, domain }));
  const sites = NAMES.map((domain, i) => ({ site_id: i + 1, domain }));
  const p = strategyServer({ sites });
  const summary = p.handlers['industry/summary']();
  await db('seed', { sites: sites.map((s) => {
    const x = p.state.sites[s.site_id];
    const rev = (r) => r && { version: r.version, status: r.status, ratio: r.new_article_ratio, note: r.change_note || null, body: { ...r.body, directions: r.body.directions.map((d) => ({ ...d, id: T(d.id) })) } };
    return { ...s, direction: summary.sites.find((y) => y.site_id === s.site_id).direction, revisions: [rev(x.active), ...x.old.map(rev), rev(x.draft)].filter(Boolean) };
  }) });
  const calls = [];
  const real = (action, method) => (input) => {
    calls.push({ action, input });
    if (action === 'strategy' && Number(input.site_id) === 6) return Promise.reject(Object.assign(new Error('x'), { status: 500, body: { error: { code: 'x', message: 'Máy chủ không trả lời.' } } }));
    return php({ op: 'call', action, method, input }).then((r) => { if (r.status !== 200) throw r; return r.body; });
  };
  const server = await F.start(0, { log: [] });
  server.workflowFixtures = { ...p.handlers };
  for (const [a, m] of [['strategy', 'GET'], ['strategy-close-draft', 'POST'], ['strategy-swap-preview', 'POST'], ['strategy-swap', 'POST']]) server.workflowFixtures[`foundation/${a}`] = real(a, m);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-ud-'));
  const app = await electron.launch({ args: [ROOT], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/legacy_nav/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(String(e.message)));
  const R = {};
  const check = (id, ok, detail = null) => { R[id] = ok ? 'PASS' : { result: 'FAIL', detail }; };
  const $ = (s) => page.locator(s);
  const act = (a) => $(`[data-st-act="${a}"]`);
  const card = (id) => $(`[data-st-card="${T(id)}"]`);
  const siteOf = async (id) => Number(await card(id).getAttribute('data-st-card-site'));
  const cell = async (group, site) => { const c = $(`[data-st-cell="${group}:${site}"]`); const d = c.locator('[data-st-delta]'); return [Number(await c.getAttribute('data-value')), await d.count() ? Number(await d.getAttribute('data-st-delta')) : 0]; };
  const counts = () => $('[data-st-swap-site]').evaluateAll((x) => x.map((c) => c.querySelectorAll('[data-st-card]').length));
  const shot = async (n, tall = 0) => { if (tall) { await page.setViewportSize({ width: 1366, height: tall }); await page.waitForTimeout(250); } await page.screenshot({ path: path.join(outDir, `${n}.png`) }); if (tall) await page.setViewportSize({ width: 1366, height: 768 }); };
  const settle = async () => { await page.waitForTimeout(300); await page.waitForFunction(() => !document.querySelector('[data-p2-loading], [data-st-site-state="loading"], [data-st-locked="loading"]'), null, { timeout: 60000 }); };
  const ready = () => page.waitForFunction(() => { const b = document.querySelector('[data-st-act="swap-approve"]'); return b && !b.disabled; }, null, { timeout: 60000 });
  const open = async () => {
    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].loadFile(f).catch(() => {}), DIST);
    await $('[data-nav="prepare"]').click({ timeout: 30000 }); await $('[data-p2-overview]').waitFor({ timeout: 30000 });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('prepare:go', { detail: { module: 'master-strategy', screen: 'main', params: {} } })));
    await $('[data-st-screen="overview"]').waitFor({ timeout: 30000 }); await settle();
  };
  const state = async () => Object.fromEntries((await db('versions')).filter((v) => v.status === 'active').map((v) => [v.site_id, v]));
  try {
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    await $('[data-nav="settings"]').click({ timeout: 30000 });
    await $('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await $('.settings input[type=password]').first().fill(F.MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await $('.who .pill-ok').waitFor({ timeout: 30000 });

    // --- websites that cannot take part say why; an empty draft is closed here
    await open(); await shot('01-tong-quan');
    await act('open-swap').click(); await $('[data-st-screen="swap"]').waitFor();
    const locks = () => $('[data-st-swap-site]').evaluateAll((x) => x.map((c) => c.dataset.stLocked || ''));
    check('locked_websites', JSON.stringify(await locks()) === JSON.stringify(['draft', 'draft', '', '', 'none', 'error']), await locks());
    await shot('02-website-bi-khoa', 1000);
    await act('swap-close-2').click(); await page.waitForFunction(() => !document.querySelector('[data-st-swap-site="2"]').dataset.stLocked, null, { timeout: 60000 });
    check('empty_draft_closed_here', true);
    await act('swap-review-1').click(); await $('[data-ik-back]').waitFor(); const label = await $('[data-ik-back]').innerText(); await $('[data-ik-back]').click(); await $('[data-st-screen="swap"]').waitFor();
    check('draft_opens_and_comes_back', /hoán đổi chủ đề/.test(label), label);
    await db('withdraw', { site_id: 1 });
    await open(); await act('open-swap').click(); await $('[data-st-screen="swap"]').waitFor(); await settle();
    const else0 = JSON.stringify(await db('digest'));
    const before = await state();
    const n0 = await counts();

    // --- drag a topic onto a topic of another website
    const n7 = [await cell('n7', 1), await cell('n7', 4)];
    const from = await card('d41').boundingBox(); const to = await card('d11').boundingBox();
    await page.mouse.move(from.x + 40, from.y + 12); await page.mouse.down(); await page.mouse.move(from.x + 60, from.y + 20, { steps: 4 }); await page.mouse.move(to.x + 40, to.y + 12, { steps: 12 }); await page.waitForTimeout(150);
    await shot('03-dang-keo', 0); await page.mouse.up(); await page.waitForTimeout(200);
    check('dropped_topics_change_places', await siteOf('d41') === 1 && await siteOf('d11') === 4, [await siteOf('d41'), await siteOf('d11')]);
    check('counts_stay', JSON.stringify(await counts()) === JSON.stringify(n0), [n0, await counts()]);
    const after = [await cell('n7', 1), await cell('n7', 4), await cell('n4', 1), await cell('n4', 4)];
    check('heatmap_follows', after[0][0] === n7[0][0] + 1 && after[0][1] === 1 && after[1][0] === n7[1][0] - 1 && after[1][1] === -1, { n7, after });
    check('approval_waits_for_the_check', await act('swap-approve').isDisabled());
    await ready();
    const codes = await $('[data-st-swap-note]').evaluateAll((x) => x.map((n) => `${n.closest('[data-st-swap-topic]').dataset.stSwapTopic.slice(-3)}:${n.dataset.stSwapNote}`));
    check('warnings', ['d41:direction_silent', 'd41:keywords_stay', 'd41:group_new'].every((c) => codes.includes(c)), codes);
    await shot('04-mot-luot', 1250);

    // --- not on a website of its own, not beside a topic
    await card('d12').dragTo(card('d13')); check('same_website_is_refused', /cùng một website/.test(await $('[data-st-hint]').innerText()) && (await $('[data-st-swap]').count()) === 1);
    await card('d12').dragTo($('[data-st-swap-site="3"] h4')); check('beside_a_topic_is_refused', /Thả trực tiếp/.test(await $('[data-st-hint]').innerText()) && (await $('[data-st-swap]').count()) === 1);

    // --- several exchanges, by click too; one undone
    await card('d22').click(); check('click_chooses', (await $('[data-st-hint]').getAttribute('data-st-hint')) === 'picked'); await card('d31').click();
    check('click_exchanges', await siteOf('d22') === 3 && await siteOf('d31') === 2);
    await card('d41').dragTo(card('d23')); check('a_moved_topic_moves_on', await siteOf('d41') === 2 && await siteOf('d23') === 1);
    check('undo_in_order', (await act('undo-1').count()) === 0 && /Hoàn tác lượt 3 trước/.test(await $('[data-st-swap="1"]').innerText()));
    await act('undo-last').click(); check('undo', await siteOf('d41') === 1 && await siteOf('d23') === 2 && (await $('[data-st-swap]').count()) === 2 && (await act('undo-1').count()) === 1);
    await card('d43').dragTo(card('d32'));
    await $('[data-ik-back]').click(); await $('[data-st-screen="overview"]').waitFor(); check('kept_while_away', /3 lượt chưa duyệt/.test(await act('open-swap').innerText())); await act('open-swap').click();
    await ready(); check('nothing_saved_yet', JSON.stringify(await state()) === JSON.stringify(before)); await shot('05-ba-luot-cho-duyet', 1400);
    for (const [w, h] of [[1100, 768], [1366, 768], [1920, 1080]]) {
      await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(250);
      const wide = await page.evaluate(() => { const c = document.querySelector('.content'); return Math.max(c.scrollWidth - c.clientWidth, document.documentElement.scrollWidth - window.innerWidth); });
      check(`fits_${w}`, wide <= 1, wide); if (w !== 1366) await shot(`06-be-rong-${w}`);
    }
    await page.setViewportSize({ width: 1366, height: 768 });

    // --- one website cannot be saved: none is
    await db('refuse', { site_id: 4 });
    await act('swap-approve').click(); await $('[data-ik-notice="swap-error"]').waitFor({ timeout: 60000 }); await settle();
    check('one_fails_none_changes', JSON.stringify(await state()) === JSON.stringify(before) && (await $('[data-st-swap]').count()) === 3, await state());
    await page.evaluate(() => { document.querySelector('.content').scrollTop = 0; }); await shot('07-mot-website-loi');
    await db('allow');

    // --- somebody changed a website meanwhile: refused, read again, approved on the new version
    await db('ratio', { site_id: 3, value: 60 });
    await ready(); await act('swap-approve').click(); await $('[data-ik-notice="swap-error"]', { hasText: 'vừa được thay đổi' }).waitFor({ timeout: 60000 });
    const mid = await state();
    check('changed_meanwhile_refuses_all', [1, 2, 4].every((s) => mid[s].version === before[s].version) && mid[3].version === before[3].version + 1);
    await page.evaluate(() => { document.querySelector('.content').scrollTop = 0; }); await shot('08-phien-ban-da-doi');
    await settle(); await ready();
    const sent = calls.filter((c) => c.action === 'strategy-swap').length;
    await act('swap-approve').click(); await $('[data-ik-notice="flash"]').waitFor({ timeout: 60000 }); await settle();
    const done = await state();
    const last = calls.filter((c) => c.action === 'strategy-swap');
    check('one_approval_for_all', last.length === sent + 1 && last.at(-1).input.swaps.length === 3, last.length);
    const want = { 1: before[1].topics.map((t) => (t === T('d11') ? T('d41') : t)), 2: before[2].topics.map((t) => (t === T('d22') ? T('d31') : t)), 3: before[3].topics.map((t) => ({ [T('d31')]: T('d22'), [T('d32')]: T('d43') }[t] || t)), 4: before[4].topics.map((t) => ({ [T('d41')]: T('d11'), [T('d43')]: T('d32') }[t] || t)) };
    check('saved_as_shown', [1, 2, 3, 4].every((s) => JSON.stringify(done[s].topics) === JSON.stringify(want[s]) && done[s].version > mid[s].version), { done, want });
    check('nothing_else_changed', JSON.stringify(await db('digest')) === else0);
    check('list_is_empty_after', /^Hoán đổi chủ đề$/.test((await act('open-swap').innerText()).trim()));
    await shot('09-da-duyet');
    await $('[data-st-open="1"]').click(); await $('[data-st-screen="site"]').waitFor(); await settle(); await shot('10-lich-su-phien-ban', 1100);
    check('history_says_what_happened', /Hoán đổi chủ đề: nhận/.test(await $('.p2-body').innerText()));
    // The failed read of website 6 and the refusals above are written by Chromium as failed requests, if at all.
    check('no_errors', !errors.length, errors);
  } catch (e) { check('run', false, String(e && e.stack).slice(0, 900)); await shot('error').catch(() => {}); } finally {
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(R, null, 2));
    const bad = Object.entries(R).filter(([, v]) => v !== 'PASS');
    console.log(`${Object.keys(R).length - bad.length}/${Object.keys(R).length} PASS`, bad.length ? JSON.stringify(bad, null, 1) : '');
    await app.close().catch(() => {});
    server.close(); fs.rmSync(userData, { recursive: true, force: true }); await db('clean').catch(() => {});
    process.exit(bad.length ? 1 : 0);
  }
})();
