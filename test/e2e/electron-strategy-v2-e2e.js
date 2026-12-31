'use strict';
/*
 * Chiến lược chủ đề for the whole cluster in the real Electron app, on six synthetic websites
 * (test/fixtures/strategy-server.js). Temporary profile, fake key: no production call and no AI.
 * Covers: numbers open their lists, the matrix cells, one failed website, reads per website, filters and scroll kept,
 * adding / editing / pausing a topic, the ratio, an old version, approving and editing a draft, a draft without changes,
 * locked approvals, first topics, more topics, and the widths 1100, 1366 and 1920.
 *
 * Usage: npx vite build && node test/e2e/electron-strategy-v2-e2e.js [outDir]   (ST_DIST=<index.html> for another build)
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const F = require('../fake-seo-ops-server');
const { strategyServer } = require('../fixtures/strategy-server');

const NAMES = ['baloquatang.test', 'xuongmaybalo.test', 'tuikhongdet.test', 'tuicanvas.test', 'congtybalo.test', 'mayhopphat.test'];
const ROOT = path.join(__dirname, '..', '..');
const DIST = process.env.ST_DIST || path.join(ROOT, 'dist', 'renderer', 'index.html');

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'strategy-v2-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const base = F.ACCOUNT_SITES[0];
  F.ACCOUNT_SITES.length = 0;
  NAMES.forEach((domain, i) => F.ACCOUNT_SITES.push({ ...base, site_id: i + 1, domain }));
  const sites = NAMES.map((domain, i) => ({ site_id: i + 1, domain }));
  const server = await F.start(0, { log: [] });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ud-'));
  fs.mkdirSync(path.join(userData, 'provider-auth'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ riskAcceptance: { opencode: { findingId: 'opencode-acp-unverified-filesystem', at: new Date().toISOString() } } }));
  fs.writeFileSync(path.join(userData, 'provider-auth', 'provider-preferences.json'), JSON.stringify({ defaultProvider: 'opencode', models: { opencode: 'mock-research' } }));
  const app = await electron.launch({ args: [ROOT], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_MOCK_AGENT: path.join(ROOT, 'test', 'fixtures', 'mock-research-agent.js'), DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/legacy_nav/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(String(e.message)));
  const R = {};
  const check = (id, ok, detail = null) => { R[id] = ok ? 'PASS' : { result: 'FAIL', detail }; };
  let p;
  const act = (a) => page.locator(`[data-st-act="${a}"]`);
  const screen = (id) => page.locator(`[data-st-screen="${id}"]`);
  const note = (id, text) => page.locator(`[data-ik-notice="${id}"]`, text ? { hasText: text } : {});
  const stat = async (id) => Number(await page.locator(`[data-st-stat="${id}"]`).getAttribute('data-value'));
  const total = async () => Number(await page.locator('[data-ik-total]').getAttribute('data-ik-total'));
  const shot = (n) => page.screenshot({ path: path.join(outDir, n + '.png') });
  const top = () => page.evaluate(() => Math.round(document.querySelector('.content').scrollTop));
  const settle = async () => { await page.waitForFunction(() => !document.querySelector('[data-p2-loading], [data-st-site-state="loading"]'), null, { timeout: 20000 }); await page.waitForTimeout(250); };
  const go = async (to, params = {}) => { await page.evaluate((d) => window.dispatchEvent(new CustomEvent('prepare:go', { detail: d })), { module: 'master-strategy', screen: to, params }); await page.waitForTimeout(250); await settle(); };
  const back = async () => { await page.locator('[data-ik-back]').click(); await page.waitForTimeout(250); };
  const writes = () => p.calls.filter((c) => /save|activate|close|direction$|ratio|orientation/.test(c.action)).map((c) => c.action.split('/')[1]);
  const reopen = async (opt) => {
    p = strategyServer({ sites, ...opt }); server.workflowFixtures = p.handlers;
    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].loadFile(f).catch(() => {}), DIST);
    await page.locator('[data-nav="prepare"]').click({ timeout: 30000 });
    await page.locator('[data-p2-overview]').waitFor({ timeout: 30000 });
    await go('main'); await screen('overview').waitFor({ timeout: 30000 }); await settle();
  };
  try {
    p = strategyServer({ sites }); server.workflowFixtures = p.handlers;
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(F.MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });

    // --- overview
    await reopen();
    const s0 = { sites: await stat('sites'), topics: await stat('topics'), shared: await stat('shared'), proposals: await stat('proposals'), waiting: await stat('waiting') };
    check('numbers', JSON.stringify(s0) === JSON.stringify({ sites: 4, topics: 17, shared: 6, proposals: 2, waiting: 1 }), s0);
    check('failed_site_keeps_the_others', (await page.locator('[data-st-site]').count()) === 6 && (await page.locator('[data-st-site-state="error"]').count()) === 1 && (await page.locator('[data-st-cell="n1:6"]').innerText()) === '?');
    const read0 = p.calls.length;
    const perSite = sites.map((s) => p.reads('foundation/strategy', s.site_id));
    check('one_strategy_read_per_website', perSite.every((n) => n <= 2) && perSite.slice(0, 5).every((n) => n === 1), perSite);
    await page.waitForTimeout(2500);
    check('no_repeated_reads', p.calls.length === read0, { before: read0, after: p.calls.length });
    await shot('01-tong-quan-1366');
    await page.locator('[data-st-part="sites"]').scrollIntoViewIfNeeded(); await page.evaluate(() => { document.querySelector('.content').scrollTop = 9999; }); await page.waitForTimeout(200);
    await shot('02-tong-quan-website-1366');

    for (const [id, want] of [['topics', 17], ['proposals', 2]]) { await page.locator(`[data-st-stat="${id}"]`).click(); await screen('list').waitFor(); check('stat_opens_its_rows_' + id, await total() === want, await total()); await back(); }
    await page.locator('[data-st-stat="waiting"]').click(); check('stat_filters_websites', (await page.locator('[data-st-sites]').getAttribute('data-st-sites')) === '1'); await act('sites-all').click();
    await page.locator('[data-st-stat="shared"]').click(); check('stat_filters_groups', (await page.locator('[data-st-matrix]').getAttribute('data-st-matrix')) === '6'); await page.locator('[data-st-filter="shared"]').uncheck();
    const cells = await page.locator('button[data-st-cell]').evaluateAll((x) => x.slice(0, 5).map((b) => [b.dataset.stCell, Number(b.dataset.value)]));
    for (const [cell, n] of cells) { await page.locator(`button[data-st-cell="${cell}"]`).click(); await screen('list').waitFor(); check('cell_opens_its_topics_' + cell, await total() === n, { got: await total(), n }); await back(); }
    await page.locator('button[data-st-cell="n4:1"]').hover(); await page.locator('.ik-tip').waitFor(); check('cell_names_its_topics', /Balo quà tặng doanh nghiệp/.test(await page.locator('.ik-tip').innerText())); await shot('03-ma-tran-chi-dan');

    // --- filters, scroll and selection are kept; choosing a topic reads nothing
    await page.locator('[data-st-filter="site"]').selectOption('4');
    await page.evaluate(() => { document.querySelector('.content').scrollTop = 120; }); await page.waitForTimeout(150);
    const y = await top();
    const picked = await page.locator('[data-st-count="4"]').innerText();
    await page.locator('[data-st-group-row]').first().click(); await screen('list').waitFor(); await back();
    check('back_keeps_filter_and_scroll', (await page.locator('[data-st-filter="site"]').inputValue()) === '4' && Math.abs(await top() - y) < 40 && picked === '5', { y, now: await top() });
    await page.locator('[data-st-filter="site"]').selectOption('');
    await page.locator('[data-st-stat="topics"]').click(); await screen('list').waitFor();
    const before = p.calls.length;
    for (const i of [3, 6, 9]) await page.locator('[data-p2-row]').nth(i).click();
    await page.waitForTimeout(400);
    check('choosing_topics_reads_nothing', p.calls.length === before, { before, after: p.calls.length });
    const chosen = await page.locator('[data-st-title]').innerText();
    await back(); await go('list'); check('list_keeps_selection', (await page.locator('[data-st-title]').innerText()) === chosen, chosen);
    await page.locator('[data-p2-row="3/active/d31"]').click(); await shot('04-chu-de-chi-tiet');
    check('markdown_and_no_codes', (await page.locator('.ik-panel .rt b').count()) > 0 && !/\*\*|n8|d31|skill_node/.test(await page.locator('.ik-panel').innerText()), await page.locator('.ik-panel').innerText());
    await page.locator('[data-st-original] summary').click(); check('raw_data_is_kept', /"id": "d31"/.test(await page.locator('.st-raw').innerText()));

    // --- changes in place read only their website again
    const others = () => sites.filter((s) => s.site_id !== 3 && s.site_id !== 6).map((s) => p.reads('foundation/strategy', s.site_id));
    const o0 = others();
    await act('topic-edit').click(); await page.locator('[data-st-field="goal"]').fill('Mục tiêu **vừa sửa**'); await shot('05-sua-chu-de'); await act('topic-save').click(); await page.locator('[data-st-done]').waitFor(); await page.waitForTimeout(500);
    check('edit_in_place', /Mục tiêu vừa sửa/.test(await page.locator('.ik-panel').innerText()) && p.state.sites[3].active.body.directions[0].reason, writes());
    await act('topic-pause').click(); await page.locator('[data-st-done]', { hasText: 'Đã tạm dừng' }).waitFor(); await act('topic-resume').click(); await page.locator('[data-st-done]', { hasText: 'dùng lại' }).waitFor();
    await act('topic-add').click(); await page.locator('[data-st-field="site"]').selectOption('3'); await page.locator('[data-st-field="name"]').fill('Túi vải thử nghiệm'); await shot('06-them-chu-de'); await act('topic-save').click(); await page.locator('[data-st-done]', { hasText: 'Đã thêm' }).waitFor(); await page.waitForTimeout(400);
    check('added_topic_is_open', (await page.locator('[data-st-title]').innerText()) === 'Túi vải thử nghiệm', await page.locator('[data-st-title]').innerText());
    check('other_websites_not_read_again', JSON.stringify(others()) === JSON.stringify(o0), { before: o0, after: others() });
    check('add_only_where_allowed', !(await page.locator('[data-st-filter="site"] option').count() === 0) && p.state.sites[2].active.body.directions.length === 4);

    // --- one website: ratio, versions, export
    await go('site', { siteId: 1 }); await shot('07-mot-website');
    await act('ratio-edit').click(); await page.locator('[data-st-field="ratio"]').fill('70'); await act('ratio-save').click(); await note('site-act', '70%').waitFor();
    await page.waitForTimeout(400); check('ratio_saved', (await page.locator('[data-st-ratio]').getAttribute('data-st-ratio')) === '70');
    await page.locator('[data-st-version="1"]').click(); await note('old-version').waitFor(); await page.locator('[data-st-topics="3"]').waitFor(); await shot('08-phien-ban-cu'); await act('version-current').click();
    check('old_version_opens_in_place', (await page.locator('[data-st-topics]').getAttribute('data-st-topics')) === '5');
    await page.locator('[data-p2-export="strategy"] summary').click(); await page.locator('[data-p2-export-md]').click(); await page.locator('[data-p2-export="strategy"]', { hasText: 'Đã chép' }).waitFor({ timeout: 15000 }); check('export_copies', true);

    // --- approving a draft
    await reopen();
    await page.locator('[data-p2-primary="strategy-next-review"]').click(); await screen('compare').waitFor(); await settle();
    const diff = await page.locator('[data-st-diff]').evaluateAll((x) => Object.fromEntries(x.map((b) => [b.dataset.stDiff, Number(b.dataset.value)])));
    check('compare_counts', JSON.stringify(diff) === JSON.stringify({ added: 1, changed: 1, removed: 1, same: 3 }), diff);
    check('compare_shows_changes_first', (await page.locator('[data-st-change]').count()) === 3); await shot('09-duyet-ban-nhap');
    await act('show-all').click(); check('compare_can_show_all', (await page.locator('[data-st-change]').count()) === 6);
    await act('edit-draft').click(); await screen('edit').waitFor(); await act('draft-open-1').click(); await page.locator('[data-st-draft-topic="1"] [data-st-field="audience"]').fill('Khách mới'); await shot('10-sua-ban-nhap');
    await back(); await act('edit-draft').click(); check('unsaved_draft_is_kept', (await page.locator('[data-st-draft-topic="1"] [data-st-field="audience"]').inputValue()) === 'Khách mới');
    await act('draft-save').click(); await screen('compare').waitFor(); await page.locator('[data-st-diff="changed"][data-value="2"]').waitFor({ timeout: 15000 }); check('saved_draft_opens_its_changes', p.state.sites[1].active.version === 2);
    await page.locator('[data-p2-primary="strategy-activate"]').click(); await note('flash', 'đang dùng bản v3').waitFor({ timeout: 15000 });
    check('approved_version_in_use', p.state.sites[1].active.version === 3 && p.calls.filter((c) => c.action === 'foundation/strategy-activate').length === 1); await shot('11-sau-khi-duyet');

    // --- no change, not allowed, failed approval
    await go('compare', { siteId: 2 }); check('no_change_asks_for_nothing', (await note('compare-none').count()) === 1 && (await page.locator('[data-p2-primary="strategy-activate"]').count()) === 0); await shot('12-ban-nhap-khong-doi');
    const kept = JSON.stringify(p.state.sites[2].active); await act('close-draft').click(); await note('flash', 'Đã đóng bản nháp v3').waitFor({ timeout: 15000 }); await settle();
    check('closing_keeps_the_version_in_use', JSON.stringify(p.state.sites[2].active) === kept && !p.state.sites[2].draft && p.calls.filter((c) => c.action === 'foundation/strategy-close-draft').length === 1); await shot('12b-sau-khi-dong');
    await reopen(); await go('main'); check('empty_draft_is_not_waiting', (await stat('waiting')) === 1 && (await act('close-2').count()) === 1); await shot('12c-tong-quan-ban-nhap-rong');
    await act('close-2').click(); await note('flash', 'Đã đóng bản nháp v3').waitFor({ timeout: 15000 }); check('closed_from_the_overview', !p.state.sites[2].draft && (await screen('overview').count()) === 1);
    // --- a group is attached in place; saving nothing makes no draft
    await go('edit', { siteId: 4 }); check('save_waits_for_an_edit', await act('draft-save').isDisabled());
    const pick = page.locator('[data-st-draft-topic="4"] [data-st-group-pick="n7"]'); await act('draft-open-4').click(); await pick.check(); await pick.uncheck();
    if (!(await act('draft-save').isDisabled())) { await act('draft-save').click(); await note('save', 'không tạo bản nháp').waitFor({ timeout: 15000 }); }
    check('nothing_changed_makes_no_draft', !p.state.sites[4].draft);
    if (!(await pick.count())) await act('draft-open-4').click(); await pick.check(); await shot('12d-gan-nhom'); await act('draft-save').click(); await screen('compare').waitFor(); await page.locator('[data-st-diff="changed"][data-value="1"]').waitFor({ timeout: 15000 });
    check('group_waits_for_approval', p.state.sites[4].draft.body.directions[4].skill_node_ids[0] === 'n7' && !p.state.sites[4].active.body.directions[4].skill_node_ids.length); await shot('12e-duyet-nhom');
    await reopen({ unverified: 1 }); await go('compare', { siteId: 1 });
    check('new_topics_wait_for_keywords', (await note('compare-gate').count()) === 1 && await page.locator('[data-p2-primary="strategy-activate"]').isDisabled()); await shot('13-chua-du-dieu-kien');
    await act('edit-draft').click(); await act('draft-remove-5').click(); await act('draft-save').click(); await page.locator('[data-st-diff="added"][data-value="0"]').waitFor({ timeout: 15000 }); await page.waitForTimeout(300);
    check('leaving_the_new_topic_out_opens_approval', (await note('compare-gate').count()) === 0 && !(await page.locator('[data-p2-primary="strategy-activate"]').isDisabled()));
    await reopen(); const act0 = p.handlers['foundation/strategy-activate']; p.handlers['foundation/strategy-activate'] = () => Promise.reject(Object.assign(new Error('x'), { status: 409, body: { error: { code: 'stale', message: 'Bản nháp đã thay đổi. Hãy tải lại rồi duyệt.' } } }));
    await go('compare', { siteId: 1 }); await page.locator('[data-p2-primary="strategy-activate"]').click(); await note('activate').waitFor({ timeout: 15000 });
    check('failed_approval_stays_here', (await screen('compare').count()) === 1 && /đã thay đổi/.test(await note('activate').innerText()), await note('activate').innerText()); p.handlers['foundation/strategy-activate'] = act0;
    await reopen({ confirmed: false }); await go('compare', { siteId: 1 }); check('unconfirmed_directions_lock_approval', (await note('compare-direction').count()) === 1 && await page.locator('[data-p2-primary="strategy-activate"]').isDisabled());

    // --- first topics and more topics
    await reopen(); await go('initial', { siteId: 5 }); await page.locator('[data-p2-action="initial-ready"]').waitFor(); await shot('14-chua-co-chien-luoc');
    await reopen({ firstDraft: true }); await go('initial', { siteId: 5 }); await page.locator('[data-orientation="4"]').waitFor(); await shot('15-chu-de-dau-tien');
    await page.locator('[data-st-pick="4"]').uncheck(); check('approval_waits_for_the_save', await page.locator('[data-p2-primary="initial-confirm"]').isDisabled());
    await page.locator('[data-act="save-orientations"]').click(); await page.waitForFunction(() => { const b = document.querySelector('[data-p2-primary="initial-confirm"]'); return b && !b.disabled; }, null, { timeout: 15000 });
    await page.locator('[data-p2-primary="initial-confirm"]').click(); await note('flash', '4 chủ đề').waitFor({ timeout: 15000 }); check('first_topics_approved', p.state.sites[5].active.body.directions.length === 4);
    await go('expand', { siteId: 3 }); await page.locator('[data-p2-expand-pick="1"]').click(); await page.locator('[data-p2-act="expand-choose"]').nth(1).uncheck(); await shot('16-mo-rong');
    await page.locator('[data-p2-primary="expand-add"]').click(); await page.locator('[data-p2-note="expand"]').waitFor({ timeout: 15000 }); check('only_chosen_topics_added', p.state.sites[3].active.body.directions.length === 5, p.state.sites[3].active.body.directions.map((d) => d.name));
    await go('expand', { siteId: 2 }); check('expand_locked', (await page.locator('[data-p2-action="expand-locked"]').count()) === 1);

    // --- a failed website is read again alone
    await go('main'); const r0 = [1, 2, 3, 4, 5].map((n) => p.reads('foundation/strategy', n)); p.state.broken.clear();
    await page.locator('[data-p2-retry="strategy-6"]').click(); await page.locator('[data-st-site="6"]:not([data-st-site-state="error"]):not([data-st-site-state="loading"])').waitFor({ timeout: 15000 });
    check('retry_reads_one_website', JSON.stringify([1, 2, 3, 4, 5].map((n) => p.reads('foundation/strategy', n))) === JSON.stringify(r0));

    // --- widths
    for (const [w, h] of [[1100, 768], [1366, 768], [1920, 1080]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const [to, params] of [['main', {}], ['list', {}], ['site', { siteId: 1 }], ['compare', { siteId: 1 }], ['edit', { siteId: 1 }], ['expand', { siteId: 3 }]]) {
        await go(to, params);
        const wide = await page.evaluate(() => { const c = document.querySelector('.content'); return Math.max(c.scrollWidth - c.clientWidth, document.documentElement.scrollWidth - window.innerWidth); });
        check(`fits_${w}_${to}`, wide <= 1, wide);
        if (w !== 1366 && ['main', 'list'].includes(to)) await shot(`${w === 1100 ? 17 : 18}-${to}-${w}`);
      }
    }
    check('no_errors', !errors.length, errors);
  } catch (e) { check('run', false, String(e && e.stack).slice(0, 900)); await shot('error').catch(() => {}); } finally {
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(R, null, 2));
    const bad = Object.entries(R).filter(([, v]) => v !== 'PASS');
    console.log(`${Object.keys(R).length - bad.length}/${Object.keys(R).length} PASS`, bad.length ? JSON.stringify(bad, null, 1) : '');
    await app.close().catch(() => {});
    server.close(); fs.rmSync(userData, { recursive: true, force: true });
    process.exit(bad.length ? 1 : 0);
  }
})();
