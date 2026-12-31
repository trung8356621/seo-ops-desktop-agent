'use strict';
/*
 * Native Planning screens in the real Electron app, on the synthetic planning server (test/fixtures/planning-server.js).
 * Temporary profile, fake key: no production call and no AI (the Agent step answers from this file).
 * Covers: one count everywhere, duplicate decisions, approving Ideas, handing over by employee and by article, a preview
 * that went stale, editing an Idea, a new plan with its month, the Agent step running once, shares, approval, cancelling,
 * the Prepare gate, a closed plan, and a failed read that is not shown as zero.
 *
 * Usage: npx vite build && node test/e2e/electron-planning-v2-e2e.js [outDir]
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const F = require('../fake-seo-ops-server');
const { planningServer } = require('../fixtures/planning-server');

const NAMES = ['baloquatang.test', 'xuongmaybalo.test', 'tuikhongdet.test', 'tuicanvas.test', 'congtybalo.test', 'mayhopphat.test'];
const ROOT = path.join(__dirname, '..', '..');

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'planning-v2-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const base = F.ACCOUNT_SITES[0];
  F.ACCOUNT_SITES.length = 0;
  NAMES.forEach((domain, i) => F.ACCOUNT_SITES.push({ ...base, site_id: i + 1, domain }));
  const sites = NAMES.map((domain, i) => ({ site_id: i + 1, domain }));
  const server = await F.start(0, { log: [] });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pn-ud-'));
  fs.mkdirSync(path.join(userData, 'provider-auth'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ riskAcceptance: { opencode: { findingId: 'opencode-acp-unverified-filesystem', at: new Date().toISOString() } } }));
  fs.writeFileSync(path.join(userData, 'provider-auth', 'provider-preferences.json'), JSON.stringify({ defaultProvider: 'opencode', models: { opencode: 'mock-research' } }));
  const app = await electron.launch({ args: [ROOT], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_MOCK_AGENT: path.join(ROOT, 'test', 'fixtures', 'mock-research-agent.js'), DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1' } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(String(e.message)));

  const R = {};
  const check = (id, ok, detail = null) => { R[id] = ok ? 'PASS' : { result: 'FAIL', detail }; };
  let p;
  const use = (phase, opt) => { p = planningServer({ sites, phase, ...opt }); server.workflowFixtures = p.handlers; };
  const last = (a) => (p.calls.filter((c) => c.action === 'planning/' + a || c.action === a).pop() || {}).input;
  const act = (a) => page.locator(`[data-act="${a}"]`);
  const note = (id, text) => page.locator(`[data-ik-notice="${id}"]`, text ? { hasText: text } : {});
  const sheet = (id) => page.locator(`[data-pn-sheet="${id}"]`);
  const tab = async (id) => { await page.locator(`[data-tab="${id}"]`).click(); };
  const row = (n) => page.locator('tr[data-item]').nth(n);
  const strip = () => page.locator('[data-pn-strip="stages"] [data-pn-stat]').evaluateAll((x) => Object.fromEntries(x.map((b) => [b.dataset.pnStat, Number(b.dataset.value)])));
  const listed = async () => ((await page.locator('.ik-pager span').count()) ? Number(/· (\d+) bài/.exec(await page.locator('.ik-pager span').innerText())[1]) : page.locator('tr[data-item]').count());
  const shot = (n) => page.screenshot({ path: path.join(outDir, n + '.png') });
  const reopen = async () => {
    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].loadFile(f).catch(() => {}), path.join(ROOT, 'dist', 'renderer', 'index.html'));
    await page.locator('[data-nav="planning"]').click({ timeout: 30000 });
    await page.locator('[data-pn-sheet], [data-ik-notice="stale"]').first().waitFor({ timeout: 30000 });
  };
  try {
    use('deploying');
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    await page.locator('.settings input').nth(0).waitFor({ timeout: 20000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(F.MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });

    // --- a running plan
    await reopen();
    const s0 = await strip();
    check('stages_add_up_to_the_plan', s0.missing + s0.review + s0.approved + s0.handed === s0.total, s0);
    for (const k of ['missing', 'review', 'approved', 'handed', 'total']) {
      await tab('plan');
      await page.locator(`[data-pn-stat="${k}"]`).click();
      await sheet('items').waitFor();
      check('number_opens_its_rows_' + k, await listed() === s0[k], { listed: await listed(), want: s0[k] });
    }
    await tab('plan');
    await act('next-decide').click();
    await page.locator('[data-field="decision"]').nth(0).selectOption('keep_site:1');
    await page.locator('[data-field="decision"]').nth(1).selectOption('keep_all');
    await act('save-decisions').click();
    await note('done', 'Đã lưu 2 quyết định').waitFor();
    check('decisions_sent', Object.values(last('session-work-plan-decide').decisions).join() === 'keep_site:1,keep_all', last('session-work-plan-decide'));

    await tab('plan');
    await act('next-review').click();
    await act('pick-page').click();
    await act('pick-all').click();
    await act('ideas-approve').click();
    await note('done', `Đã duyệt ${s0.review} Idea`).waitFor();
    await tab('plan');
    const s1 = await strip();
    check('approved_ideas_wait_for_the_hand_over', s1.review === 0 && s1.approved === s0.approved + s0.review, s1);

    await act('next-handoff').click();
    await page.locator('tr[data-staff] input').nth(0).click();
    await page.locator('tr[data-staff] input').nth(1).click();
    await act('handoff-preview').click();
    const n = Number(/(\d+)/.exec(await act('handoff-confirm').innerText())[1]);
    await shot('01-preview');
    await act('handoff-confirm').click();
    await note('done', `Đã giao ${n} bài cho 2 nhân viên`).waitFor();
    check('only_the_two_employees', last('session-handoff').staff_ids.length === 2 && last('session-handoff').batch_hash.length === 64, last('session-handoff'));
    await tab('plan');
    const s2 = await strip();
    check('handed_over_counted_once', s2.handed === s1.handed + n && s2.total === s1.total, s2);

    await page.locator('[data-pn-stat="approved"]').click();
    for (const i of [3, 4, 5]) await row(i).locator('input').click();
    const g = Number(/(\d+)/.exec(await act('to-handoff').innerText())[1]);
    await act('to-handoff').click();
    await act('handoff-preview').click();
    await act('handoff-confirm').waitFor();
    const keys = last('session-handoff-preview').item_keys;
    check('chosen_articles_only', keys.length === g && !last('session-handoff-preview').staff_ids.length, last('session-handoff-preview'));
    p.state.items.find((i) => i.site_id + ':' + i.ref === keys[0]).stage = 'review';
    const handed = () => p.state.items.filter((i) => i.stage === 'handed').length;
    const h0 = handed();
    await act('handoff-confirm').click();
    await note('error', 'đã thay đổi').waitFor();
    check('stale_preview_hands_over_nothing', handed() === h0 && await act('handoff-confirm').count() === 0);

    use('deploying');
    await reopen();
    await page.locator('[data-pn-stat="review"]').click();
    await row(2).locator('.pn-name').click();
    await act('item-edit').click();
    await page.locator('[data-field="title"]').fill('Tiêu đề của Manager');
    await act('link-find').click();
    await page.locator('[data-field="link-add"]').selectOption({ index: 1 });
    await act('idea-save-approve').click();
    await note('done', 'Đã lưu và duyệt').waitFor();
    const it = p.state.items.find((i) => i.proposal && i.proposal.title === 'Tiêu đề của Manager');
    check('idea_edited_linked_approved', !!it && it.stage === 'approved' && it.links.length === 1 && !('content_type' in last('content-plans/edit').fields), it);

    // Leaving a new article out asks why: the answer decides when its keyword comes back. A rewrite is not asked.
    use('deploying');
    await reopen();
    await page.locator('[data-pn-stat="review"]').click();
    const kindOf = async (kind) => { const o = await page.locator('[data-filter="kind"] option').evaluateAll((x) => x.map((e) => e.value)); await page.locator('[data-filter="kind"]').selectOption(o.find((v) => v.startsWith(kind + '|'))); await page.waitForTimeout(200); const ref = await row(0).getAttribute('data-item'); return p.state.items.find((i) => i.ref === ref); };
    const fresh = await kindOf('new');
    await page.locator(`tr[data-item="${fresh.ref}"] .pn-name`).click(); await act('item-exclude').click(); await page.locator('[data-form="exclude"]').waitFor();
    check('exclude_asks_first', fresh.stage === 'review' && !p.state.excludeReasons);
    await page.locator('[data-reason="off_strategy"]').check(); await page.locator('[data-field="drop-note"]').fill('Không hợp website này');
    await page.locator('[data-form="exclude"]').scrollIntoViewIfNeeded(); await shot('ly-do-loai-1366');
    await act('exclude-confirm').click(); await note('done', 'Đã loại 1 bài').waitFor();
    check('exclude_sends_its_reason', fresh.stage === 'excluded' && JSON.stringify(p.state.excludeReasons) === JSON.stringify([{ code: 'off_strategy', note: 'Không hợp website này' }]), p.state.excludeReasons);
    const old = await kindOf('rewrite');
    await page.locator(`tr[data-item="${old.ref}"] .pn-name`).click(); await act('item-exclude').click(); await page.waitForTimeout(600);
    check('rewrite_is_not_asked', old.stage === 'excluded' && p.state.excludeReasons.at(-1) === null, p.state.excludeReasons);

    await tab('history');
    await page.locator('tr[data-row="ps_test"] input').click();
    await page.locator('tr[data-row="ps_old"] input').click();
    await act('compare').click();
    await sheet('compare').waitFor();
    check('compare_older_first', last('history-compare').left_ref === 'ps_old', last('history-compare'));
    await tab('history');
    await page.locator('tr[data-row="ps_old"]').click();
    await note('read-only').waitFor();
    check('closed_plan_has_no_next_step', await page.locator('[data-act^="next-"]').count() === 0);

    // --- a new plan. The Agent's IPC answers from here: first an error, then success.
    use('none');
    await app.evaluate(({ ipcMain }) => {
      global.__runs = 0;
      ipcMain.removeHandler('planning:sessionAnalyze');
      ipcMain.handle('planning:sessionAnalyze', async () => { global.__runs += 1; await new Promise((r) => setTimeout(r, 2500)); return global.__runs === 1 ? { ok: false, error: { code: 'invalid', message: 'Agent không trả đúng định dạng.' } } : { ok: true, data: {} }; });
    });
    const runs = () => app.evaluate(() => global.__runs);
    await reopen();
    await page.waitForFunction(() => { const b = document.querySelector('[data-act="session-start"]'); return b && !b.disabled; }, null, { timeout: 20000 });
    await act('session-start').click();
    await sheet('analyzing').waitFor();
    check('start_month_sent', last('session-start').start_month === '2027-01', last('session-start'));
    await act('agent-retry').waitFor({ timeout: 40000 });
    await tab('items');
    await tab('plan');
    await page.waitForTimeout(1500);
    check('failed_agent_step_not_repeated', await runs() === 1, await runs());
    await act('agent-retry').click();
    await note('agent-running').waitFor();
    await tab('history');
    await tab('plan');
    check('agent_step_survives_leaving', await note('agent-running').count() === 1 && await runs() === 2, await runs());
    // The Agent ended but the server did not take the result: shown, and still not repeated.
    await note('agent-error', 'chưa ghi nhận').waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    check('ended_agent_step_not_repeated', await runs() === 2, await runs());
    p.state.step = 4;
    await tab('history');
    await reopen();
    await act('next-approve').waitFor({ timeout: 40000 });
    await act('next-approve').click();
    await act('adjust').click();
    const weight = page.locator('[data-field="weight"]');
    await weight.nth(0).fill('40');
    check('shares_must_be_100', await act('adjust-save').isDisabled());
    await weight.nth(1).fill('10');
    await page.locator('[data-field="reason"]').fill('Dồn cho quà tặng');
    await act('adjust-save').click();
    await note('done', 'phiên bản mới').waitFor();
    check('shares_sent', last('session-adjust').weights[1] === 40 && last('session-adjust').reason === 'Dồn cho quà tặng', last('session-adjust'));
    await act('session-approve-plan').click();
    await note('done', 'Chưa có bài nào được giao').waitFor();
    check('approval_assigns_nothing', !p.calls.some((c) => /handoff|deploy/.test(c.action)));

    use('review');
    await reopen();
    await tab('handoff');
    await note('not-approved').waitFor();
    check('no_hand_over_before_approval', await act('handoff-preview').count() === 0);
    await act('go-approve').click();
    await act('session-cancel').click();
    await act('session-cancel-confirm').click();
    await note('done', 'Đã hủy kế hoạch').waitFor();
    check('cancel_sent', last('session-cancel').session_ref === 'ps_test');

    // --- refusals
    use('deploying', { prepareReady: false });
    await reopen();
    await note('prepare').waitFor();
    await page.locator('[data-pn-stat="review"]').click();
    await row(0).locator('input').click();
    check('prepare_gate_blocks_writes', await act('ideas-approve').isDisabled());
    use('deploying');
    const show = server.workflowFixtures['planning/plan-show'];
    server.workflowFixtures['planning/plan-show'] = () => Promise.reject(Object.assign(new Error('Máy chủ bận'), { status: 500 }));
    await reopen();
    await note('stale').waitFor();
    check('not_read_is_not_zero', await page.locator('[data-pn-strip]').count() === 0);
    server.workflowFixtures['planning/plan-show'] = show;
    await act('reload').click();
    await page.locator('[data-pn-strip="stages"]').waitFor();
    check('no_page_errors', errors.length === 0, errors);
  } catch (e) {
    R.error = { result: 'FAIL', detail: String(e.message).slice(0, 600) };
    await shot('99-error').catch(() => {});
  } finally {
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
  console.log(JSON.stringify(R, null, 1));
  process.exit(Object.values(R).every((r) => r === 'PASS') ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
