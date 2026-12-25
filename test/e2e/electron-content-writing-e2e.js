'use strict';
/*
 * Bulk writing E2E (Electron UI + main process): the articles of all websites in one list, one job across websites, stop, close
 * the application, continue — against the local fake SEO-OPS server and the Mock ACP agent. Data is SYNTHETIC: it proves the
 * screen and the pipeline, not the text of a model.
 *
 * Usage: node test/e2e/electron-content-writing-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'content-writing-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const kinds = [['create', 'article'], ['create', 'product'], ['rewrite', 'article'], ['rewrite', 'product']];
  const tasks = [5, 7].flatMap((site, s) => kinds.map(([type, content], n) => ({
    task_id: 100 * site + n, site, project_id: 40 + s, project: 'Tháng 12', month: '2026-12', type, content_type: content, post_type: content === 'product' ? 'product' : 'post', keyword: `từ khóa ${site}-${n}`, title: `Bài ${site}-${n}`,
    staff: { id: 6 + s, name: s ? 'Nhân viên B' : 'Nhân viên A' }, topic: 'Balo laptop', tags: ['Balo laptop', 'Vải canvas'], skill: 'Balo Công sở', links: 2, state: 'awaiting', eligibility: 'eligible', review_status: null, article_id: null,
  })));
  const task = (id) => tasks.find((t) => t.task_id === Number(id));
  const submits = [];
  const server = await start(0, { log: [] });
  server.workflowFixtures = {
    'planning/bootstrap': () => ({ sites: [5, 7, 9].map((id) => ({ id, domain: `site${id}.test` })), gsc: {} }),
    'generation/queue': (d) => ({ site_id: Number(d.site_id), month: d.month || '2026-12', items: tasks.filter((t) => t.site === Number(d.site_id)) }),
    'generation/item': (d) => { const t = task(d.task_id); return { ...t, eligibility: { state: t.article_id ? 'generated' : 'eligible' }, specialized_features: { any_required: false } }; },
    'generation/step-input': async (d) => { await sleep(400); return d.step === 'vocabulary' ? { vocabulary: { ai_step_required: false, final_markdown: 'v' } } : { compiled_prompt: `Viết ${d.step} cho ${d.task_id}` }; },
    'generation/submit': (d) => { const t = task(d.task_id); submits.push(t.task_id); Object.assign(t, { article_id: 9000 + t.task_id, state: 'ready_for_review' }); return { status: 'saved', article_id: t.article_id, document_version: 1 }; },
  };
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-write-'));
  const R = { scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; };
  const errors = [];
  let app; let page;
  const open = async () => {
    app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, LOCALAPPDATA: path.join(userData, 'no-localappdata'), HOME: path.join(userData, 'no-home'), DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData } });
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  };
  const writing = async () => {
    await page.locator('[data-nav="agent"]').click();
    await page.locator('[data-scope="provider"]').selectOption('mock-acp');
    await page.locator('[data-nav="content-projects"]').click();
    await page.locator('[data-tab="write"]').click();
    await page.locator('[data-field="write-site"]').selectOption('');
  };
  const jobState = (s) => page.locator(`[data-cp="write-job"][data-state="${s}"]`).waitFor({ timeout: 60000 });
  try {
    await open();
    await page.locator('.settings input').nth(0).waitFor({ timeout: 15000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });
    await writing();
    await page.locator('[data-task="703"]').waitFor({ timeout: 15000 });
    const list = await page.locator('[data-cp="content-exec"] table').innerText();
    pass('W1_all_websites_one_list', (await page.locator('[data-task]').count()) === 8 && /Nhân viên A/.test(list) && /Nhân viên B/.test(list) && /Sản phẩm · viết lại/.test(list) && /Topic: Balo laptop · Tag: Balo laptop, Vải canvas · Skill: Balo Công sở · 2 liên kết nội bộ/.test(list));
    await page.locator('[data-act="write-all"]').check();
    await page.screenshot({ path: path.join(outDir, 'write-01-list.png') });
    await page.locator('[data-act="write-start"]').click();
    await jobState('running');
    for (let i = 0; i < 200 && submits.length < 2; i++) await sleep(200);
    await page.locator('[data-cp="write-job"] summary').click().catch(() => {});
    await sleep(3200);
    await page.screenshot({ path: path.join(outDir, 'write-02-running.png') });
    await page.locator('[data-act="write-stop"]').click();
    await jobState('cancelled');
    const before = submits.length;
    await page.screenshot({ path: path.join(outDir, 'write-03-stopped.png') });
    await sleep(2000);
    pass('W2_stop', before >= 2 && before < 8 && submits.length === before && await page.locator('[data-act="write-resume"]').isVisible(), { written: before });

    await app.close();
    await open();
    await page.locator('.who .pill-ok').waitFor({ timeout: 15000 });
    await writing();
    await page.locator('[data-act="write-resume"]').click();
    await jobState('completed');
    await page.locator('.wc-tabs button', { hasText: 'Chờ duyệt' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-task]').length === 8, null, { timeout: 15000 });
    await page.screenshot({ path: path.join(outDir, 'write-04-done.png') });
    pass('W3_continue_after_restart', submits.length === 8 && new Set(submits).size === 8 && !(await page.locator('[data-act="write-resume"]').count()), { submits });
    R.rendererErrors = errors.slice(0, 10);
    R.ok = Object.values(R.scenarios).every((s) => s.result === 'PASS') && errors.length === 0;
  } catch (err) {
    R.ok = false;
    R.error = String((err && err.stack) || err).slice(0, 1200);
    R.rendererErrors = errors.slice(0, 5);
    try { await page.screenshot({ path: path.join(outDir, 'write-99-failure.png') }); } catch { /* ignore */ }
  } finally {
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  console.log(JSON.stringify(R, null, 2));
  process.exit(R.ok ? 0 : 1);
})();
