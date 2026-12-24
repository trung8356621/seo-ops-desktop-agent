'use strict';
/*
 * Market Research review E2E (real Electron UI + main process + Native Agent Core) against the synthetic SEO-OPS
 * fake server, mock research agent (NOT a model). Covers:
 *   - External Context in the Research tab: real Pilot 01 (Drive mode → local fallback, Drive id kept), Pilot 02
 *     (file), Pilot 02 CHECKPOINT.md (Markdown) and pasted text; validation, provenance, dates, scope, removal.
 *   - Review: combined website / scope / claim filters; clickable dots, claim badges and scope chips.
 *   - Copy Prompt (clipboard), evidence JSON (one finding and the filtered set).
 *   - Counterargument → confirm → persistent queue (edit, remove, survives navigation) → "Audit lại (N)" →
 *     original / objection / revised conclusion / evidence / dependents; history on a second audit.
 *   - No approval and no research rerun: the backend session stays in review with the same attempt.
 * Usage: node test/e2e/electron-market-research-review-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

const MOCK = path.join(__dirname, '..', 'fixtures', 'mock-research-agent.js');
const FX = path.join(__dirname, '..', 'fixtures', 'seo-import');
const FILES = ['semrush_keyword-magic_balo_2026-12-05.csv', 'generic_competitors.csv'];
const PILOT = process.env.MR_PILOT_DIR || 'D:/AI-Workspace/seo-ops/prepare-unified-ui-2026-12-16/market-research-ab-test/inputs';

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'market-research-review-e2e'));
  const exportDir = path.join(outDir, 'export');
  fs.mkdirSync(exportDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-mrr-'));
  const server = await start(0, { log: [] });
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_MOCK_AGENT: MOCK, DESKTOP_AGENT_MR_EXPORT_DIR: exportDir, DESKTOP_AGENT_FAKE_WEB: path.join(__dirname, '..', 'fixtures', 'fake-web.js'), DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1', DESKTOP_AGENT_MR_MOCK_FAIL_PROVIDERS: 'google-antigravity', DESKTOP_AGENT_MR_EXPOSE_PROMPT: '1' },
  });
  const R = { started_at: new Date().toISOString(), agent: 'mock-acp (NOT a model)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 500)); };
  let page;
  const shot = async (name, loc) => { await (loc || page).screenshot({ path: path.join(outDir, name) }); };
  const agent = (fn, ...args) => page.evaluate(fn, ...args);
  const openSection = async (key) => { const sec = page.locator(`[data-mr-section="${key}"]`); if (!(await sec.locator('.mr-sec-body').count())) await sec.locator('.mr-sec-toggle').click(); await sec.locator('.mr-sec-body').waitFor({ timeout: 10000 }); };
  const pick = (file) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
  try {
    page = await app.firstWindow();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="site"]').selectOption('7');
    await page.locator('[data-nav="skills"]').click();
    await page.locator('[data-se-tab="data"]').click();
    for (const f of FILES) {
      await pick(path.join(FX, f));
      await page.locator('[data-act="data-import"]').click();
      await page.locator('[data-act="data-pick"]').click();
      await page.locator('[data-se="data-wizard"][data-step="1"]').waitFor({ timeout: 15000 });
      await page.locator('[data-act="data-preview"]').click();
      await page.locator('[data-se="data-wizard"][data-step="2"]').waitFor({ timeout: 15000 });
      await page.locator('[data-act="data-commit"]').click();
      await page.locator('[data-se="data-wizard"][data-step="3"]').waitFor({ timeout: 15000 });
      await page.locator('[data-act="data-done"]').click();
    }
    const openMr = async () => {
      await page.locator('[data-nav="prepare"]').click();
      await page.locator('[data-prepare-tab="settings"]').click();
      await page.locator('[data-prepare-step="market-research"]').click();
      await page.locator('[data-mr-discovery]').waitFor({ timeout: 30000 });
    };
    await openMr();
    // Start runs on the global Agent Provider (OpenCode on the mock agent; the isolated profile is not signed in).
    await page.locator('[data-scope="provider"] option[value="opencode"]').waitFor({ state: 'attached', timeout: 30000 });
    await page.evaluate((v) => { const el = document.querySelector('[data-scope="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }, 'opencode');
    await page.locator('[data-mr-run-provider="opencode"]').waitFor({ timeout: 10000 });
    await page.locator('[data-mr-act="start"]').click();
    await page.locator('[data-mr-progress]:not([data-mr-progress="running"])').waitFor({ timeout: 120000 });
    const ov = await agent(() => window.agent.marketResearch.overview(7));
    const ref = ov.data.cluster.open_session.session_ref;
    const before = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    pass('RV0_research_ready', before.session.status === 'review', { ref, attempt: before.session.attempt });

    // ---- External Context ---------------------------------------------------------------------------------------
    const ctx = page.locator('[data-mr-external-context]');
    await ctx.waitFor({ timeout: 20000 });
    await page.locator('[data-mr-ctx-mode="drive"]').click();
    const access = await page.locator('[data-mr-drive-access]').getAttribute('data-mr-drive-access');
    await page.locator('[data-mr-ctx-drive-url]').fill('https://drive.google.com/file/d/1UUo49a2kZQYeDjelVrmG6_d_c6Z27I4B/view');
    await shot('R01-context-drive-fallback.png', ctx);
    await pick(`${PILOT}/pilot-01/market-research-context.json`);
    await page.locator('[data-mr-act="ctx-import-file"]').click();
    await page.locator('[data-mr-ctx="CTX1"]').waitFor({ timeout: 15000 });
    await page.locator('[data-mr-ctx-mode="file"]').click();
    await pick(`${PILOT}/pilot-02/market-research-context.json`);
    await page.locator('[data-mr-act="ctx-import-file"]').click();
    await page.locator('[data-mr-ctx="CTX2"]').waitFor({ timeout: 15000 });
    await page.locator('[data-mr-ctx-mode="file"]').click();
    await pick(`${PILOT}/pilot-02/CHECKPOINT.md`);
    await page.locator('[data-mr-ctx-date]').fill('2026-12-16');
    await page.locator('[data-mr-act="ctx-import-file"]').click();
    await page.locator('[data-mr-ctx="CTX3"]').waitFor({ timeout: 15000 });
    await page.locator('[data-mr-ctx-mode="paste"]').click();
    await page.locator('[data-mr-ctx-title]').fill('Ghi chú Owner: MOQ thực tế');
    await page.locator('[data-mr-ctx-content]').fill('# MOQ thực tế\nXưởng của Owner nhận đơn balo laptop từ 300 cái; mẫu duyệt trong 5 ngày.');
    await page.locator('[data-mr-ctx-date]').fill('2026-12-18');
    await page.locator('[data-mr-act="ctx-import-text"]').click();
    await page.locator('[data-mr-ctx="CTX4"]').waitFor({ timeout: 15000 });
    const ctxOv = (await agent(() => window.agent.marketResearch.contextOverview(7))).data;
    const p1 = ctxOv.contexts.find((d) => d.prefix === 'CTX1');
    const p2 = ctxOv.contexts.find((d) => d.prefix === 'CTX2');
    await page.locator('[data-mr-ctx="CTX2"] [data-mr-act="ctx-details"]').click();
    await page.locator('[data-mr-ctx-detail="CTX2"]').waitFor({ timeout: 10000 });
    await shot('R02-external-context-pilots.png', ctx);
    pass('RV1_external_context_pilots', access === 'local_fallback' && p1.schema === 'seo-ops.market-research-context.v1' && p1.valid && p1.source.type === 'drive' && p1.source.access === 'local_fallback' && p1.source.drive_file_id === '1UUo49a2kZQYeDjelVrmG6_d_c6Z27I4B' && p1.dates.collected_at === '2026-12-16'
      && p2.schema === 'seo-ops.market-research.pilot02.context.v1' && p2.valid && p2.report.warnings.some((w) => /mô phỏng/.test(w)) && ctxOv.contexts.length === 4,
    { drive_access: access, contexts: ctxOv.contexts.map((d) => ({ ref: d.prefix, title: d.title, schema: d.schema, items: d.report.items, valid: d.valid, errors: d.report.errors.length, warnings: d.report.warnings, source: d.source.type, access: d.source.access, collected_at: d.dates.collected_at, scope: d.scope.level })) });

    // ---- Review: combined filters + clickable indicators ----------------------------------------------------------
    await page.locator('[data-mr-tab="review"]').click();
    await page.locator('[data-mr-filters]').waitFor({ timeout: 20000 });
    const total = Number(await page.locator('[data-mr-filters]').getAttribute('data-mr-filtered'));
    await page.locator('[data-mr-site-filter]').selectOption('7');
    const bySite = Number(await page.locator('[data-mr-filters]').getAttribute('data-mr-filtered'));
    await page.locator('[data-mr-dot="inference"]').first().click();
    const siteInf = Number(await page.locator('[data-mr-filters]').getAttribute('data-mr-filtered'));
    const claimsShown = await page.locator('[data-mr-finding]').evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('data-mr-claim')))]);
    await shot('R03-filters-site-claim.png', page.locator('[data-mr-views]'));
    await page.locator('[data-mr-act="filters-clear"]').click();
    await page.locator('[data-mr-pick-scope]').first().click();
    const scopePicked = await page.locator('[data-mr-filters]').getAttribute('data-mr-filters');
    await page.locator('[data-mr-pick-claim="verified_fact"]').first().click();
    const combo = await page.locator('[data-mr-filters]').getAttribute('data-mr-filters');
    const comboShown = await page.locator('[data-mr-finding]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-mr-scope')}|${e.getAttribute('data-mr-claim')}`));
    await page.locator('[data-mr-act="filters-clear"]').click();
    const expected = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    const allF = Object.values(expected.result.sections).flatMap((s) => s.findings);
    const expSite = allF.filter((f) => (f.site_ids || []).map(Number).includes(7));
    pass('RV2_combined_filters', total === allF.length && bySite === expSite.length && siteInf === expSite.filter((f) => f.claim_type === 'inference').length && claimsShown.every((c) => c === 'inference') && /\|[a-z]+\|$/.test(scopePicked) && combo.endsWith('|verified_fact') && comboShown.every((x) => x.endsWith('|verified_fact')),
      { total, site7: bySite, site7_inference: siteInf, scope_filter: scopePicked, combined: combo, combined_rows: comboShown.length });

    // ---- Copy prompt + evidence JSON -----------------------------------------------------------------------------
    await openSection('market_demand');
    const fk = 'market_demand/demand.top-keyword';
    const row = page.locator(`[data-mr-ftools="${fk}"]`);
    await row.waitFor({ timeout: 10000 });
    await row.locator('[data-mr-act="copy-prompt"]').click();
    await row.locator('[data-mr-ftools-msg]').waitFor({ timeout: 10000 });
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    const statement = allF.find((f) => f.key === 'demand.top-keyword').statement;
    // split button: primary "Sao chép prompt", the arrow opens "Tải file bằng chứng (.json)"
    const oldJsonButtons = await row.locator('button:has-text("JSON bằng chứng")').count();
    const menuBefore = await row.locator('[data-mr-act="evidence-json"]').count();
    await row.locator('[data-mr-act="prompt-menu"]').click();
    const menuItem = row.locator('[data-mr-act="evidence-json"]');
    await menuItem.waitFor({ timeout: 5000 });
    const menuLabel = (await menuItem.innerText()).trim();
    { const b = await row.boundingBox(); await page.screenshot({ path: path.join(outDir, 'R03b-split-button-menu.png'), clip: { x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 70), width: Math.min(700, b.width + 16), height: b.height + 130 } }); }
    await menuItem.click();
    await page.waitForFunction(() => document.querySelector('[data-mr-ftools-msg]') && /Đã lưu/.test(document.querySelector('[data-mr-ftools-msg]').textContent), null, { timeout: 10000 });
    const menuClosed = (await row.locator('[data-mr-act="evidence-json"]').count()) === 0;
    pass('RV3b_split_button', oldJsonButtons === 0 && menuBefore === 0 && menuLabel === 'Tải file bằng chứng (.json)' && menuClosed && (await row.locator('[data-mr-act="copy-prompt"]').innerText()).trim() === 'Sao chép prompt' && (await row.locator('[data-mr-act="counter-open"]').count()) === 1, { old_json_buttons: oldJsonButtons, menu_hidden_initially: menuBefore === 0, menu_label: menuLabel, menu_closed_after: menuClosed });
    const one = JSON.parse(fs.readFileSync(path.join(exportDir, `evidence-${ref}-${fk.replace(/[^\w.-]+/g, '_')}.json`), 'utf8'));
    await page.locator('[data-mr-act="evidence-json-filtered"]').click();
    await page.locator('[data-mr-packet-msg]').waitFor({ timeout: 10000 });
    const many = JSON.parse(fs.readFileSync(path.join(exportDir, `evidence-${ref}-${allF.length}-findings.json`), 'utf8'));
    fs.writeFileSync(path.join(outDir, 'R-copied-prompt.md'), clip);
    pass('RV3_prompt_and_evidence_json', clip.includes(statement) && clip.includes('Bối cảnh ngành') && /IMP-\S+[^\n]*\n\s+#1 /.test(clip) && !clip.includes('seo-ops.market-research-audit.v1') && clip.includes('Nhiệm vụ điều tra độc lập') && clip.includes('### Nguồn tham khảo') && clip.includes('Thị trường: Việt Nam (VN)') && clip.includes('## Quy tắc bằng chứng (bắt buộc)') && clip.includes('## Phạm vi dữ liệu trong prompt này') && clip.includes('lượt hiển thị GSC chia cho search volume') && !/<https?:/.test(clip) && !/\{"/.test(clip.slice(clip.indexOf('## Bối cảnh ngành'), clip.indexOf('## Website và phạm vi')))
      && Array.isArray(one.findings[0].gsc) && one.findings[0].gsc.length >= 1 && typeof one.industry.industry_context === 'object'
      && one.contract === 'seo-ops.market-research-evidence-packet.v1' && one.findings[0].evidence.some((e) => Array.isArray(e.rows) && e.rows.length) && one.findings[0].dependents.includes('opportunities/opportunity.top-keyword') && many.findings.length === allF.length,
    { prompt_chars: clip.length, packet_one_evidence: one.findings[0].evidence.map((e) => e.ref), dependents: one.findings[0].dependents, packet_all: many.findings.length });

    // ---- Counterargument queue ------------------------------------------------------------------------------------
    const counter = async (key, text, ctxPick = []) => {
      const r = page.locator(`[data-mr-ftools="${key}"]`);
      await r.locator('[data-mr-act="counter-open"]').click();
      await r.locator('[data-mr-counter-text]').fill(text);
      for (const id of ctxPick) await r.locator(`[data-mr-ctx-pick="${id}"]`).check();
      await r.locator('[data-mr-act="counter-confirm"]').click();
      await page.locator(`[data-mr-qitem="${key}"]`).waitFor({ timeout: 10000 });
    };
    const ctx4 = ctxOv.contexts.find((d) => d.prefix === 'CTX4').id;
    const REPORT_URLS = ['https://www.semrush.com/kb/998-keyword-magic-tool', 'https://moit.gov.vn/tin-tuc/nghi-dinh-08-2022.html'];
    await counter(fk, `Volume này là snapshot Semrush ngày 05/12, không phải nhu cầu hiện tại; MOQ thực tế của xưởng khác.\nNguồn tham khảo:\n1. Semrush KB · ${REPORT_URLS[0]} · 2026-12-19.\n2. [Bộ Công Thương](${REPORT_URLS[1]}), truy cập 2026-12-19`, [p1.id, ctx4]);
    const rpt = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data.reports[fk];
    pass('RV3c_report_urls_plain_text', JSON.stringify(rpt.revisions[rpt.revisions.length - 1].urls) === JSON.stringify(REPORT_URLS) && rpt.status === 'unverified', { urls: rpt.revisions[rpt.revisions.length - 1].urls, ref: rpt.ref, status: rpt.status });
    await openSection('competitors');
    const compKey = `competitors/${allF.find((f) => expected.result.sections.competitors.findings.includes(f)).key}`;
    await counter(compKey, 'Tôi muốn giữ kết luận đối thủ này, chỉ kiểm tra lại nguồn.');
    await openSection('customer_segments');
    await counter('customer_segments/segment.assumed', 'Mục này sẽ bị bỏ khỏi hàng đợi trước khi audit.');
    await page.locator('[data-mr-qitem="customer_segments/segment.assumed"] [data-mr-act="queue-remove"]').click();
    await page.locator('[data-mr-qitem="customer_segments/segment.assumed"]').waitFor({ state: 'detached', timeout: 10000 });
    await page.locator(`[data-mr-qitem="${compKey}"] [data-mr-act="queue-edit"]`).click();
    await page.locator('[data-mr-qedit-text]').fill('Tôi muốn giữ kết luận đối thủ này; kiểm tra lại nguồn và ngày thu thập.');
    await page.locator('[data-mr-act="queue-save"]').click();
    await page.locator('[data-mr-qedit-text]').waitFor({ state: 'detached', timeout: 10000 });
    // persistence: leave and come back
    await page.locator('[data-nav="skills"]').click();
    await openMr();
    await page.locator('[data-mr-tab="review"]').click();
    await page.locator('[data-mr-queue]').waitFor({ timeout: 20000 });
    const queued = Number(await page.locator('[data-mr-queue]').getAttribute('data-mr-queue'));
    const btn = await page.locator('[data-mr-act="audit-again"]').innerText();
    await shot('R04-audit-queue.png', page.locator('[data-mr-queue]'));
    pass('RV4_persistent_queue', queued === 2 && /Audit lại \(2\)/.test(btn), { queued, button: btn });

    // ---- Provider selection: the audit runs on the global Agent Provider, never another one ---------------------
    // E2E: OpenCode / Antigravity run on the mock agent (DESKTOP_AGENT_MR_MOCK_PROVIDERS); Antigravity is refused at
    // session start like Core refuses an unverified CLI (DESKTOP_AGENT_MR_MOCK_FAIL_PROVIDERS). No real AI.
    const sel = page.locator('[data-scope="provider"]');
    const provOptions = await sel.locator('option').evaluateAll((els) => els.map((o) => ({ id: o.value, disabled: o.disabled })));
    // The isolated E2E profile is not signed in to Antigravity/OpenCode, so the selector lists them disabled. Set the
    // global selection the way the Owner's signed-in Desktop has it (React change event); the run itself is mocked.
    const choose = async (id) => {
      if (provOptions.some((o) => o.id === id && !o.disabled)) return sel.selectOption(id);
      return page.evaluate((v) => { const el = document.querySelector('[data-scope="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }, id);
    };
    const usable = (id) => provOptions.some((o) => o.id === id);
    const queueOf = async () => (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    await sel.selectOption('');
    const blockedNone = await page.locator('[data-mr-act="audit-again"]').isDisabled() && (await page.locator('[data-mr-audit-blocked]').count()) === 1;
    const queueBefore = (await queueOf()).queue.map((q) => [q.finding, q.objection]);
    let failCase = null;
    if (usable('google-antigravity')) {
      await choose('google-antigravity');
      const withAgy = await page.locator('[data-mr-audit-with]').getAttribute('data-mr-audit-with');
      await page.locator('[data-mr-act="audit-again"]').click();
      await page.locator('[data-mr-batch="failed"]').waitFor({ timeout: 60000 });
      await page.locator('[data-mr-audit-error]').waitFor({ timeout: 10000 });
      await page.waitForTimeout(300);
      const sf = await queueOf();
      failCase = {
        selected: withAgy, batch_provider: sf.batches[0].provider.id, status: sf.batches[0].status, error: sf.batches[0].error.message,
        running_badge: await page.locator('[data-mr-audit-running]').count(), notice_shown: await page.locator('[data-mr-audit-notice]').count(),
        error_banner: await page.locator('[data-mr-audit-error]').innerText(), running_state: sf.running,
        queue_kept: JSON.stringify(sf.queue.map((q) => [q.finding, q.objection])) === JSON.stringify(queueBefore) && sf.queue.every((q) => q.status === 'queued'),
        button_enabled: !(await page.locator('[data-mr-act="audit-again"]').isDisabled()),
      };
      await shot('R04b-audit-failed-antigravity.png', page.locator('[data-mr-queue]'));
    }
    pass('RV4b_failed_audit_on_selected_provider', blockedNone && !!failCase && failCase.selected === 'google-antigravity' && failCase.batch_provider === 'google-antigravity' && failCase.status === 'failed' && /^Antigravity/.test(failCase.error)
      && failCase.running_badge === 0 && failCase.notice_shown === 0 && failCase.running_state === null && failCase.queue_kept && failCase.button_enabled && /Hàng đợi phản biện vẫn giữ nguyên/.test(failCase.error_banner),
    { no_provider_blocked: blockedNone, options: provOptions, forced_selection: !provOptions.some((o) => o.id === 'google-antigravity' && !o.disabled), ...(failCase || { skipped: 'google-antigravity not usable on this machine' }) });

    // ---- Audit again on OpenCode -----------------------------------------------------------------------------------
    await choose('opencode');
    const withOc = await page.locator('[data-mr-audit-with]').getAttribute('data-mr-audit-with');
    const runLabel = await page.locator('[data-mr-audit-with]').innerText();
    await page.locator('[data-mr-act="audit-again"]').click();
    await page.locator('[data-mr-batch="completed"]').waitFor({ timeout: 120000 });
    const errAfter = await page.locator('[data-mr-audit-error]').count();
    const okNotice = await page.locator('[data-mr-audit-notice]').count();
    const shownProvider = await page.locator('[data-mr-batch-provider]').getAttribute('data-mr-batch-provider');
    const so = await queueOf();
    pass('RV4c_audit_on_opencode', withOc === 'opencode' && /OpenCode/.test(runLabel) && so.batches[0].provider.id === 'opencode' && shownProvider === 'opencode' && so.batches[0].status === 'completed' && errAfter === 0 && okNotice === 1 && so.audits.filter((x) => x.batch_id === so.batches[0].id).every((x) => x.provider === 'opencode'),
      { selected: withOc, label: runLabel, batch_provider: so.batches[0].provider, shown: shownProvider, error_banner_after: errAfter, completed_notice: okNotice });
    await openSection('market_demand');
    const audit = page.locator(`[data-mr-audit="${fk}"]`);
    await audit.waitFor({ timeout: 10000 });
    const verdict = await audit.getAttribute('data-mr-verdict');
    const deps = Number(await audit.locator('[data-mr-audit-dependents]').getAttribute('data-mr-audit-dependents'));
    await openSection('opportunities');
    const affected = await page.locator('[data-mr-affected="opportunities/opportunity.top-keyword"]').count();
    await shot('R05-audit-result.png', page.locator(`[data-mr-finding="${fk}"]`));
    await shot('R06-dependent-flag.png', page.locator('[data-mr-section="opportunities"]'));
    const st = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const a = st.audits.find((x) => x.finding === fk);
    pass('RV5_audit_again', verdict === 'revised' && a.original.statement === statement && /snapshot Semrush/.test(a.objection) && a.revised.claim_type === 'inference' && a.evidence.some((e) => /^CTX/.test(e.ref)) && deps >= 2 && affected === 1 && st.audits.find((x) => x.finding === compKey).verdict === 'upheld' && st.queue.length === 0,
      { verdict, revised: a.revised, evidence: a.evidence.map((e) => e.ref), dependents: a.dependents.map((d) => d.finding), upheld: compKey, batch: { provider: st.batches[0].provider, outcomes: st.batches[0].outcomes, budget: st.batches[0].budget && { turns: st.batches[0].budget.turns, toolCalls: st.batches[0].budget.toolCalls } } });

    // second audit of the same finding → history
    const r2 = page.locator(`[data-mr-ftools="${fk}"]`);
    await r2.locator('[data-mr-act="counter-open"]').click();
    await r2.locator('[data-mr-counter-text]').fill('Lần hai: đối chiếu thêm với Pilot 02 (ngày mô phỏng).');
    await r2.locator(`[data-mr-ctx-pick="${p2.id}"]`).check();
    await r2.locator('[data-mr-act="counter-confirm"]').click();
    await page.locator('[data-mr-act="audit-again"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-mr-audit-older]').length > 0, null, { timeout: 120000 });
    // Compact view: latest conclusion + advisory badge up front; full texts kept (not cut) in closed sections.
    const compact = await page.locator(`[data-mr-audit="${fk}"]`).evaluate((el) => ({
      advisory: !!el.querySelector('[data-mr-advisory]'), latest: (el.querySelector('[data-mr-audit-latest]') || {}).textContent || '',
      closed: [...el.querySelectorAll('details')].every((d) => !d.open), sections: [...el.querySelectorAll('details')].map((d) => d.getAttribute('data-mr-audit-full') || 'older'),
      objection: (el.querySelector('[data-mr-audit-objection]') || {}).textContent || '', height: Math.round(el.getBoundingClientRect().height),
    }));
    const st1b = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const cur = st1b.audits.find((x) => x.finding === fk && !x.superseded_by);
    pass('RV5b_compact_review', compact.advisory && compact.closed && compact.objection === cur.objection && compact.latest.trim() === (cur.revised && cur.revised.statement ? cur.revised.statement : cur.original.statement) && ['original', 'objection', 'reasoning', 'citations', 'older'].every((k) => compact.sections.includes(k)),
      { ...compact, objection: compact.objection.slice(0, 80), stored_objection_chars: cur.objection.length });
    await shot('R06b-compact-audit.png', page.locator(`[data-mr-finding="${fk}"]`));
    await page.locator(`[data-mr-audit="${fk}"] [data-mr-audit-older]`).evaluate((d) => { d.open = true; });
    await shot('R07-audit-history.png', page.locator(`[data-mr-finding="${fk}"]`));
    const st2 = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const h = st2.audits.filter((x) => x.finding === fk);
    pass('RV6_history_preserved', h.length === 2 && h[0].superseded_by === h[1].id && h[1].previous_audit_id === h[0].id, { history: h.map((x) => ({ id: x.id, at: x.at, objection: x.objection.slice(0, 60), superseded_by: x.superseded_by || null })) });

    // ---- Backend unchanged, export carries the Desktop review ------------------------------------------------------
    const after = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    await page.locator('[data-mr-act="export-save"]').first().click();
    await page.locator('[data-mr-export-saved]').waitFor({ timeout: 15000 });
    const saved = await page.locator('[data-mr-export-saved]').innerText();
    const reviewFile = fs.readdirSync(exportDir, { recursive: true }).find((f) => String(f).endsWith('90-desktop-review.json'));
    pass('RV7_no_approval_no_rerun', after.session.status === 'review' && after.session.attempt === before.session.attempt && JSON.stringify(after.result) === JSON.stringify(before.result) && !!reviewFile && /90-desktop-review\.json/.test(saved),
      { status: after.session.status, attempt: after.session.attempt, export: saved.slice(0, 200), review_file: reviewFile || null });
    await shot('R08-review-overview.png');
    // planning.legacy_nav.bootstrap_failed: uncommitted Planning code calls planning.bootstrap, which the fake server lacks (unrelated).
    const own = errors.filter((e) => !/planning\.legacy_nav\.bootstrap_failed/.test(e));
    pass('RV8_no_console_errors', own.length === 0, { errors: own.slice(0, 5), ignored_unrelated: errors.length - own.length });
  } catch (e) {
    console.error(e);
    R.error = String(e && e.stack || e);
    await shot('R99-error.png').catch(() => {});
  } finally {
    R.ended_at = new Date().toISOString();
    R.summary = `${Object.values(R.scenarios).filter((s) => s.result === 'PASS').length}/${Object.keys(R.scenarios).length}${R.error ? ' (aborted)' : ''}`;
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(R, null, 2));
    console.log('SUMMARY', R.summary);
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
})();
