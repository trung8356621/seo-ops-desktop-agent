'use strict';
/*
 * REAL inference E2E (opt-in, uses provider quota): Electron UI + main process with the Owner's existing
 * Antigravity sign-in (never logged out), a real community skill (AgriciDaniel/claude-seo · seo-plan, MIT) ported by
 * the real agent, synthetic SEO datasets through the real import pipeline, and the synthetic SEO-OPS fake server
 * (GSC status read-only). Isolated userData: the Owner's Desktop profile is not touched.
 *
 * Inference calls: 1 porting turn (2 if the porter repairs) + 2 runs × 2 turns.
 * Usage: node test/e2e/electron-real-ai-skill-e2e.js <outDir> [--skip-port-if-installed]
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const FX = path.join(__dirname, '..', 'fixtures', 'seo-import');
const REPO = 'https://github.com/AgriciDaniel/claude-seo';
const SKILL = 'seo-plan';
const MODEL = process.env.REAL_AI_MODEL || 'gemini-4-neon';
const FILES = ['ahrefs_site7.test-organic-keywords_2026-12-10.csv', 'semrush_keyword-magic_balo_2026-12-05.csv', 'generic_competitors.csv', 'gsc_query-page_2026-12-01.csv'];

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'real-ai-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = process.env.REAL_AI_USER_DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-realai-'));
  const server = await start(Number(process.env.REAL_AI_PORT || 0), { log: [] }); // fixed port keeps the same Desktop profile namespace across reruns
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData } });
  const R = { started_at: new Date().toISOString(), user_data: userData, model: MODEL, scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 400)); };
  let page;
  const shot = async (name, loc) => { await (loc || page).screenshot({ path: path.join(outDir, name) }); };
  const agent = (fn, ...args) => page.evaluate(fn, ...args);
  try {
    await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(String(u)); }; });
    page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});

    // ---- 1. Provider: existing Antigravity sign-in + model selection (no login, no logout) ------------------
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 }).catch(() => {});
    const card = page.locator('[data-provider-card="google-antigravity"]');
    await card.locator('[data-pa-auth]').waitFor({ timeout: 60000 });
    await page.locator('[data-provider-card="google-antigravity"] [data-act="pa-check"]').click();
    await page.locator('[data-pa="notice"]').waitFor({ timeout: 60000 });
    const auth = await card.locator('[data-pa-auth]').getAttribute('data-pa-auth');
    const install = await card.locator('[data-pa-install]').innerText();
    await card.scrollIntoViewIfNeeded();
    await shot('R01-antigravity-signed-in.png', card);
    pass('P1_existing_sign_in', auth === 'authenticated', { auth, install });

    await card.locator('[data-act="pa-model"]').click();
    await page.locator('[data-pa-modal="model"]').waitFor();
    await page.locator('[data-pa-modal="model"] [data-model]').first().waitFor({ timeout: 60000 });
    if ((await page.locator('[data-pa-model-source="session"]').count()) === 0) {
      await page.locator('[data-act="pa-model-discover"]').click();
      await page.locator('[data-pa-model-source="session"]').waitFor({ timeout: 180000 });
    }
    const models = await page.locator('[data-pa-modal="model"] [data-model]').evaluateAll((els) => els.map((e) => e.getAttribute('data-model')).filter(Boolean));
    await page.locator(`[data-pa-modal="model"] [data-model="${MODEL}"]`).check();
    await shot('R02-model-catalog-session.png', page.locator('.pa-modal'));
    await page.locator('[data-act="pa-model-save"]').click();
    await page.locator('[data-pa-modal="model"]').waitFor({ state: 'detached', timeout: 30000 });
    const notice = await page.locator('[data-pa="notice"]').innerText();
    await shot('R03-model-saved.png', card);
    const prefs = await agent(() => window.agent.providerAuth.preferences());
    pass('P2_model_selection', models.includes(MODEL) && prefs.ok && prefs.data.models['google-antigravity'] === MODEL, { source: 'session', models, notice });

    // ---- 2. SEO-OPS (synthetic) + datasets through the real import pipeline --------------------------------
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="site"]').selectOption('7');
    await page.locator('[data-nav="skills"]').click();
    await page.locator('[data-se="library"]').waitFor({ timeout: 30000 });
    await page.locator('[data-se-tab="data"]').click();
    await page.locator('[data-se="data"]').waitFor();
    const already = await page.locator('[data-dataset]').count();
    for (const f of already >= FILES.length ? [] : FILES) {
      await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(FX, f));
      await page.locator('[data-act="data-import"]').click();
      await page.locator('[data-act="data-pick"]').click();
      await page.locator('[data-se="data-wizard"][data-step="1"]').waitFor({ timeout: 20000 });
      await page.locator('[data-act="data-preview"]').click();
      await page.locator('[data-se="data-wizard"][data-step="2"]').waitFor({ timeout: 20000 });
      await page.locator('[data-act="data-commit"]').click();
      await page.locator('[data-se="data-wizard"][data-step="3"]').waitFor({ timeout: 20000 });
      await page.locator('[data-act="data-done"]').click();
    }
    await shot('R04-imported-datasets.png');
    pass('D1_imports', (await page.locator('[data-dataset]').count()) === FILES.length);

    // ---- 3. Real community skill: discover (no AI) → port (real AI) → activate -----------------------------
    const unwrapCall = async (expr, ...args) => { const r = await agent(expr, ...args); if (!r.ok) throw new Error(`${r.error && r.error.kind}: ${r.error && r.error.message}`); return r.data; };
    const waitJob = async (id, ms) => {
      const t0 = Date.now();
      for (;;) {
        const j = await unwrapCall((x) => window.agent.skillEco.job(x), id);
        if (!['queued', 'running'].includes(j.status)) return j;
        if (Date.now() - t0 > ms) throw new Error(`job ${id} timeout`);
        await new Promise((r) => setTimeout(r, 2000));
      }
    };
    // Installed = a ported copy from the real repository already exists (avoid spending a second porting call).
    const prior = await agent((a) => window.agent.skillEco.detail(a.id, a.site, null), { id: SKILL, site: 7 });
    const installed = !!(prior.ok && prior.data && prior.data.source && prior.data.source.repository);
    let portInfo = { skipped: installed };
    if (!installed) {
      const dj = await unwrapCall((u) => window.agent.skillEco.discover(u), REPO);
      const disc = await waitJob(dj.id, 5 * 60000);
      if (disc.status !== 'completed') throw new Error(`discover ${disc.status}: ${disc.error}`);
      const t0 = Date.now();
      const pj = await unwrapCall((a) => window.agent.skillEco.port(a.s, a.ids), { s: disc.result.snapshot_id, ids: [SKILL] });
      const port = await waitJob(pj.id, 20 * 60000);
      portInfo = { status: port.status, ms: Date.now() - t0, error: port.error || null, snapshot: disc.result.snapshot_id, commit: disc.result.commit_sha || null, result: port.result ? { preview_id: port.result.preview_id, ported: port.result.ported, failed: port.result.failed } : null };
      fs.writeFileSync(path.join(outDir, 'port-job.json'), JSON.stringify(port, null, 2));
      if (!port.result || !port.result.preview_id) throw new Error(`port failed: ${port.error}`);
      await unwrapCall((a) => window.agent.skillEco.activatePreview(a.p, a.ids), { p: port.result.preview_id, ids: [SKILL] });
    }
    await page.locator('[data-se-tab="library"]').click();
    await page.locator(`[data-skill="${SKILL}"]`).first().waitFor({ timeout: 30000 });
    await shot('R05-library-real-skill.png');
    const detail = await unwrapCall((a) => window.agent.skillEco.detail(a.id, a.site, null), { id: SKILL, site: 7 });
    fs.writeFileSync(path.join(outDir, 'skill-detail.json'), JSON.stringify(detail, null, 2));
    pass('S1_real_skill_ported', detail.id === SKILL, { port: portInfo, source: detail.source, lifecycle: detail.lifecycle });

    // ---- 4. Real AI runs: with the skill, then the control run without it -------------------------------
    await page.locator(`[data-skill="${SKILL}"]`).first().click();
    await page.locator('[data-se="drawer"]').waitFor();
    await page.locator('[data-drawer-tab="exec"]').click();
    await page.locator('[data-se="ai-run"]').waitFor({ timeout: 60000 });
    await shot('R06-exec-plan.png', page.locator('[data-se="drawer"]'));
    const runs = [];
    for (const [mode, act] of [['with_skill', 'ai-start-skill'], ['without_skill', 'ai-start-control']]) {
      await page.locator(`[data-act="${act}"]`).click();
      await page.locator(`[data-se="ai-view"][data-ai-mode="${mode}"]`).waitFor({ timeout: 30000 });
      await page.waitForFunction((m) => { const el = document.querySelector(`[data-se="ai-view"][data-ai-mode="${m}"]`); return el && el.getAttribute('data-ai-status') !== 'running'; }, mode, { timeout: 15 * 60000, polling: 2000 });
      const status = await page.locator('[data-se="ai-view"]').getAttribute('data-ai-status');
      await page.locator('[data-se="ai-view"]').scrollIntoViewIfNeeded();
      await shot(`R07-ai-${mode}.png`, page.locator('[data-se="drawer"]'));
      const hist = await unwrapCall((id) => window.agent.skillRun.aiHistory(id), SKILL);
      const rec = hist.find((h) => h.mode === mode);
      runs.push(rec);
      fs.writeFileSync(path.join(outDir, `ai-run-${mode}.json`), JSON.stringify(rec, null, 2));
      pass(`A_${mode}`, status === 'completed', { status, outcomes: rec && rec.outcomes.map((o) => o.status), totals: rec && rec.verification && rec.verification.totals, error: rec && rec.error });
      if (status !== 'completed') break;
    }
    const cmp = await unwrapCall((id) => window.agent.skillRun.compareAi(id), SKILL);
    fs.writeFileSync(path.join(outDir, 'ai-compare.json'), JSON.stringify(cmp, null, 2));
    if (await page.locator('[data-se="ai-compare"]').count()) {
      await page.locator('[data-se="ai-compare"]').scrollIntoViewIfNeeded();
      await shot('R08-ai-compare.png', page.locator('[data-se="drawer"]'));
    }
    pass('A_compare', !!(cmp.with_skill && cmp.without_skill && cmp.same_catalog), { same_model: cmp.same_model, same_catalog: cmp.same_catalog });
    pass('Z_no_page_errors', errors.length === 0, { errors: errors.slice(0, 5) });
  } catch (e) {
    R.error = String(e && e.stack || e);
    console.error(e);
    if (page) await page.screenshot({ path: path.join(outDir, '99-failure.png') }).catch(() => {});
  } finally {
    R.finished_at = new Date().toISOString();
    R.verdict = !R.error && Object.values(R.scenarios).every((s) => s.result === 'PASS') ? 'PASS' : 'FAIL';
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
    console.log('VERDICT', R.verdict, 'userData', userData);
  }
})();
