'use strict';
/*
 * Kho từ khóa in the real Electron app, on a synthetic store with the density of the real one: 12.308 keywords of six
 * websites (test/fixtures/keyword-store-server.js). Temporary profile, fake key: no production call and no AI.
 * Covers: numbers first and lists only when opened, websites worked out one at a time, a website that fails, every
 * number opens exactly its keywords, topics and their buckets, the lookup without a limit, blocking and reopening, the
 * survey of the part that needs one, the advanced tools, the reasons in Planning's place, a backend without these
 * numbers, and the widths 1100, 1366 and 1920.
 *
 * Usage: npx vite build && node test/e2e/electron-keyword-store-e2e.js [outDir]   (KS_DIST=<index.html> for another build)
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const F = require('../fake-seo-ops-server');
const { strategyServer } = require('../fixtures/strategy-server');
const { keywordStoreServer } = require('../fixtures/keyword-store-server');

const NAMES = ['maybalo.test', 'congtybalo.test', 'tuicanvas.test', 'tuikhongdet.test', 'mayhopphat.test', 'baloquatang.test'];
const ROOT = path.join(__dirname, '..', '..');
const DIST = process.env.KS_DIST || path.join(ROOT, 'dist', 'renderer', 'index.html');

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'keyword-store-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const base = F.ACCOUNT_SITES[0];
  F.ACCOUNT_SITES.length = 0;
  NAMES.forEach((domain, i) => F.ACCOUNT_SITES.push({ ...base, site_id: i + 1, domain }));
  const sites = NAMES.map((domain, i) => ({ site_id: i + 1, domain }));
  const server = await F.start(0, { log: [] });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ud-'));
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
  const k = keywordStoreServer({ sites });
  const st = strategyServer({ sites });
  const starts = [];
  server.workflowFixtures = {
    ...st.handlers, ...k.handlers,
    'foundation/status': async (i) => { const x = await st.handlers['foundation/status'](i); return { ...x, strategy_init: { ...x.strategy_init, can_start_keyword_audit: true } }; },
    'foundation/tags-status': () => ({ ready: true, pending_review: 0 }),
    // The run of the Agent is not started here: SEO-OPS refuses it after the request was recorded.
    'foundation/start': (i) => { starts.push(i); return Promise.reject(Object.assign(new Error('x'), { status: 409, body: { error: { code: 'foundation_rejected', message: 'Website đang có lượt khảo sát khác.' } } })); },
  };
  const n = (action) => k.calls.filter((c) => c.action === action).length;
  const of = (id) => k.summary(id);
  const card = async (id) => Number(await page.locator(`[data-ks-card="${id}"]`).getAttribute('data-value'));
  const total = async () => Number(await page.locator('[data-ks-total]').getAttribute('data-ks-total'));
  const quiet = async () => { await page.waitForFunction(() => !document.querySelector('[data-p2-loading], .ks-dim, [data-ks-building]'), null, { timeout: 30000 }); await page.waitForTimeout(250); };
  const shot = (name) => page.screenshot({ path: path.join(outDir, name + '.png') });
  const go = async (to, params = {}) => { await page.evaluate((d) => window.dispatchEvent(new CustomEvent('prepare:go', { detail: d })), { module: 'foundation', screen: to, params }); await page.waitForTimeout(200); await quiet(); };
  const act = (a) => page.locator(`[data-st-act="${a}"]`);
  const module = () => page.locator('[data-p2-module]');
  try {
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].loadFile(f).catch(() => {}), DIST);
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(F.MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });

    // --- the cluster: websites fill in one at a time, nothing is counted as zero while it is worked out
    k.state.slow = 700; k.state.broken.add(6);
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-p2-overview]').waitFor({ timeout: 30000 });
    await page.locator('[data-prepare-tab="settings"]').click(); await page.locator('[data-prepare-step="foundation"]').click();
    await page.locator('[data-ks-building]').waitFor();
    await page.locator('[data-ks-site="1"][data-state="ready"]').waitFor();
    check('no_total_before_every_website', (await page.locator('[data-ks-card="total"]').getAttribute('data-value')) === '' && (await page.locator('[data-ks-site="5"]').innerText()).includes('Đang tính'));
    await shot('01-dang-tinh-1366');
    const alive = await page.evaluate(async () => { let worst = 0; let last = performance.now(); for (let i = 0; i < 60; i++) { await new Promise((r) => { requestAnimationFrame(r); }); const t = performance.now(); worst = Math.max(worst, t - last); last = t; } return Math.round(worst); });
    check('app_answers_while_counting', alive < 250, alive);
    await quiet(); k.state.slow = 0;
    check('failed_website_is_named_not_zero', (await page.locator('[data-ks-site="6"]').innerText()).includes('Chưa đọc được') && await card('total') === 12308 - 1507 && (await page.locator('[data-ik-notice="ks-failed"]').innerText()).includes('chưa gồm'));
    k.state.broken.clear(); await act('ks-retry').click(); await page.locator('[data-ks-site="6"][data-state="ready"]').waitFor({ timeout: 15000 }); await quiet();
    const want = sites.map((s) => of(s.site_id).counts).reduce((a, c) => { for (const x of Object.keys(c)) a[x] = (a[x] || 0) + c[x]; return a; }, {});
    const got = { total: await card('total'), selectable: await card('selectable'), priority: await card('priority'), decisions: await card('decisions') };
    check('cluster_numbers', got.total === 12308 && Object.keys(got).every((x) => got[x] === want[x]), { got, want });
    const steps = await page.locator('[data-ks-step]').evaluateAll((x) => x.map((e) => Number(e.dataset.value)));
    check('funnel', JSON.stringify(steps) === JSON.stringify(['total', 'usable', 'unwritten', 'selectable', 'distinct', 'priority'].map((x) => want[x])), steps);
    check('overview_reads_no_keyword', n('search') === 0 && n('show') === 0 && k.calls.filter((c) => c.action === 'site').length === 7, k.calls.map((c) => c.action));
    check('no_technical_tabs', (await page.locator('[data-km-tabs]').count()) === 0 && !/Canonical|Skill Map|Topical/.test(await module().innerText()));
    check('no_decision_no_decision_task', (await page.locator('[data-ks-task="decide"]').count()) === 0 && Number(await page.locator('[data-ks-task="survey"]').getAttribute('data-count')) === want.to_survey);
    await shot('02-toan-cum-1366');
    await page.evaluate(() => { document.querySelector('.content').scrollTop = 9999; }); await page.waitForTimeout(150); await shot('03-toan-cum-website-1366');

    // --- one website: numbers, topics, buckets
    await page.locator('[data-ks-site="5"]').click(); await page.locator('[data-ks-page="site"]').waitFor(); await quiet();
    const s5 = of(5);
    check('site_numbers', await card('total') === 6996 && await card('priority') === s5.counts.priority);
    check('site_opens_without_counting_again', n('site') === 7, n('site'));
    check('opens_one_page_of_one_topic', n('search') === 1 && k.calls.find((c) => c.action === 'search').input.per_page === '20', k.calls.filter((c) => c.action === 'search').map((c) => c.input));
    await shot('04-website-1366');
    for (const t of [...s5.topics, { id: 'several', ...s5.without_topic.several }, { id: 'none', ...s5.without_topic.none }]) {
      for (const b of ['priority', 'article', 'held', 'duplicate', 'review']) {
        if (!t[b]) continue;
        await page.locator(`[data-ks-cell="${t.id}:${b}"]`).click(); await quiet();
        const list = Number(await page.locator('[data-ks-list]').getAttribute('data-ks-list'));
        if (list !== t[b]) check(`cell_${t.id}_${b}`, false, { list, want: t[b] });
      }
    }
    check('every_cell_opens_its_keywords', !Object.keys(R).some((x) => x.startsWith('cell_')));
    await page.locator('[data-ks-topic="t40"]').click(); await page.locator('[data-ks-bucket="article"]').click(); await quiet();
    const first = await page.locator('[data-ks-keyword]').first().innerText();
    await act('ks-next').click(); await quiet();
    check('panel_pages', (await page.locator('[data-ks-pager]').getAttribute('data-ks-pager')).startsWith('2/') && first !== await page.locator('[data-ks-keyword]').first().innerText());
    await page.locator('[data-ks-keyword]').first().click(); await page.locator('[data-ks-detail]').waitFor(); await quiet(); await shot('05-chi-tiet-tu-khoa-1366');
    await page.locator('[data-ks-back]').click(); await quiet();
    check('back_to_the_same_page', (await page.locator('[data-ks-pager]').getAttribute('data-ks-pager')).startsWith('2/'));

    // --- why keywords are left out: together with the usable ones they are the whole store, and each opens its list
    const out = await page.locator('[data-ks-reason]').evaluateAll((x) => x.map((e) => [e.dataset.ksReason, Number(e.dataset.count)]));
    check('reasons_add_up', out.reduce((a, [, c]) => a + c, 0) === s5.counts.total - s5.counts.distinct, out);
    await page.locator('[data-ks-block="left-out"]').scrollIntoViewIfNeeded(); await shot('06-ly-do-1366');
    for (const [id, c] of out) { await page.locator(`[data-ks-reason="${id}"]`).click(); await page.locator('[data-ks-page="lookup"]').waitFor(); await quiet(); const t = await total(); if (t !== c) check('reason_' + id, false, { t, c }); await page.locator('[data-ik-back]').click(); await page.locator('[data-ks-page="site"]').waitFor(); await quiet(); }
    check('every_reason_opens_its_keywords', !Object.keys(R).some((x) => x.startsWith('reason_')));

    // --- lookup: whole cluster, no accents, no limit, filters and pages
    await go('main'); await page.locator('[data-ks-search]').fill('tui giu nhiet'); await page.keyboard.press('Enter'); await page.locator('[data-ks-page="lookup"]').waitFor(); await quiet();
    const all = [...k.state.rows.values()].flat();
    check('lookup_without_accents', await total() === all.filter((r) => r.phrase.includes('túi giữ nhiệt')).length && await total() > 400, await total());
    await shot('07-tra-cuu-1366');
    const left = await page.evaluate(() => document.querySelector('.ks-page [data-ik-back]').getBoundingClientRect().left - document.querySelector('.ks-page').getBoundingClientRect().left); check('back_link_on_the_left', left < 12, left);
    await page.locator('[data-ks-filter="stage"]').selectOption('has_article'); await quiet();
    check('lookup_filter', await total() === all.filter((r) => r.phrase.includes('túi giữ nhiệt') && r.stage === 'has_article').length, await total());
    await page.locator('[data-ks-q]').fill('không có từ này'); await page.locator('[data-ks-empty="lookup"]').waitFor({ timeout: 5000 }); check('lookup_empty_is_said', true);
    await act('ks-clear').click(); await quiet(); check('lookup_shows_the_whole_store', await total() === 12308, await total());
    for (let i = 0; i < 9; i++) { await act('ks-next').click(); await quiet(); }
    check('lookup_reaches_past_400', (await page.locator('[data-ks-pager]').getAttribute('data-ks-pager')) === '10/247', await page.locator('[data-ks-pager]').getAttribute('data-ks-pager'));

    // --- the Manager forbids a keyword and opens it again
    await go('main', { siteId: 4 }); await page.locator('[data-ks-card="priority"]').click(); await quiet();
    const before = await total();
    await page.locator('[data-ks-row]').first().click(); await page.locator('[data-ks-detail]').waitFor(); await quiet();
    const name = await page.locator('[data-ks-detail] h3').innerText();
    await act('ks-block-ask').click(); check('block_asks_first', n('quarantine.add') === 0);
    await page.locator('[data-ks-field="note"]').fill('Không nhận đơn loại này'); await shot('08-cam-dung-1366');
    await act('ks-block').click(); await page.locator('[data-ks-detail][data-stage="blocked"]').waitFor({ timeout: 10000 }); await quiet();
    const add = k.calls.find((c) => c.action === 'quarantine.add').input;
    check('block_is_sent_with_its_reason', add.block === true && add.object_type === 'keyword' && add.ids.length === 1 && add.reason === 'Không nhận đơn loại này' && add.site_id === 4, add);
    check('list_follows_the_decision', await total() === before - 1, { before, now: await total() });
    check('reason_is_shown', (await page.locator('[data-ks-detail]').innerText()).includes('Không nhận đơn loại này'));
    await go('main', { siteId: 4 }); check('numbers_follow_the_decision', await card('priority') === before - 1, await card('priority'));
    await page.locator('[data-ks-reason="blocked"]').click(); await quiet(); check('blocked_list', await total() === 1 && (await page.locator('[data-ks-row]').innerText()).includes(name));
    await page.locator('[data-ks-row]').first().click(); await page.locator('[data-ks-detail]').waitFor(); await quiet();
    await act('ks-reopen').click(); await page.locator('[data-ks-detail][data-stage="priority"]').waitFor({ timeout: 10000 }); await quiet();
    await go('main'); check('cluster_follows_too', await card('priority') === want.priority, await card('priority'));

    // --- the survey asks first, and asks SEO-OPS only for the part that needs one
    await go('main', { siteId: 1 }); await page.locator('[data-ks-task="survey"]').waitFor();
    await act('ks-survey-ask').click(); check('survey_asks_first', starts.length === 0 && /Cho Agent khảo sát \d+ từ khóa của maybalo\.test[^]*Dùng OpenCode/.test(await page.locator('[data-ks-task="survey"]').innerText())); await shot('09-khao-sat-phan-thieu-1366');
    await act('ks-survey-start').click(); await page.locator('[data-ks-error="survey"]').waitFor({ timeout: 20000 });
    check('survey_of_the_part_only', starts.length === 1 && starts[0].scope === 'pending' && starts[0].restart === true, [starts, await page.locator('[data-ks-error="survey"]').innerText()]);
    check('refusal_is_shown', (await page.locator('[data-ks-error="survey"]').innerText()).includes('lượt khảo sát khác'));
    await go('main', { siteId: 2 }); check('unverified_website_goes_to_its_run', (await act('ks-survey-open').count()) === 1 && (await act('ks-survey-ask').count()) === 0);

    // --- decisions show only when there are some
    k.state.decisions[3] = 4; k.state.cold.add(3); await page.locator('[data-nav="planning"]').click(); await page.locator('[data-nav="prepare"]').click(); await go('main');
    check('decisions_show', Number(await page.locator('[data-ks-task="decide"]').getAttribute('data-count')) === 4 && await card('decisions') === 4);
    k.state.decisions = {}; k.state.cold.add(3);

    // --- the older tools are complete, one step away
    await go('main', { siteId: 1 }); await page.locator('[data-ks-advanced] summary').click(); await shot('10-nang-cao-1366');
    check('advanced_lists_every_tool', (await page.locator('[data-ks-tool]').count()) === 8);
    await page.locator('[data-ks-tool="survey"]').click(); await page.locator('[data-km-tabs]').waitFor({ timeout: 10000 }); await page.waitForTimeout(400); await shot('11-khao-sat-va-duyet-1366');
    await page.locator('[data-ik-back]').first().click(); await page.locator('[data-ks-page="site"]').waitFor(); check('back_from_the_tools', true);

    // --- widths
    for (const [w, h] of [[1100, 768], [1366, 768], [1920, 1080]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const [id, to, params] of [['toan-cum', 'main', {}], ['website', 'main', { siteId: 5 }], ['tra-cuu', 'lookup', { q: 'balo' }]]) {
        await go(to, params);
        if (id === 'tra-cuu') { if (!(await page.locator('[data-ks-detail]').count())) await page.locator('[data-ks-row]').nth(2).click(); await page.locator('[data-ks-detail]').waitFor(); await quiet(); }
        const wide = await page.evaluate(() => { const c = document.querySelector('.content'); return Math.max(c.scrollWidth - c.clientWidth, document.documentElement.scrollWidth - window.innerWidth, ...[...document.querySelectorAll('.ks-page .p2-card, .ks-page .ik-sheet')].map((e) => e.scrollWidth - e.clientWidth)); });
        check(`fits_${w}_${id}`, wide <= 1, wide);
        await page.evaluate(() => { document.querySelector('.content').scrollTop = 0; }); await page.waitForTimeout(120);
        if (w !== 1366) await shot(`${w === 1100 ? 12 : 13}-${id}-${w}`);
      }
    }
    await page.setViewportSize({ width: 1366, height: 768 });

    // --- SEO-OPS without these numbers yet: said plainly, the older tools stay open
    for (const x of Object.keys(k.handlers)) if (x.startsWith('keyword-store/')) server.workflowFixtures[x] = () => Promise.reject(Object.assign(new Error('x'), { status: 404, body: { error: { code: 'workflow_unavailable', message: 'x' } } }));
    await page.locator('[data-nav="planning"]').click(); await page.locator('[data-nav="prepare"]').click(); await go('main');
    await page.locator('[data-ik-notice="ks-capability"]').waitFor({ timeout: 15000 }); check('older_backend_is_said', (await page.locator('[data-ks-advanced]').count()) === 1); await shot('14-may-chu-chua-cap-nhat-1366');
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
