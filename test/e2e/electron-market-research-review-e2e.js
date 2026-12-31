'use strict';
/*
 * Market Research review E2E (real Electron UI + main process + Native Agent Core) against the synthetic SEO-OPS
 * fake server, mock research agent (NOT a model), on the Prepare V2 screens. Covers:
 *   - A research started from "Nghiên cứu mới"; External Context added from the guide of a finding that lacks evidence:
 *     real Pilot 01 (Drive mode → local fallback, Drive id kept), Pilot 02 (file), Pilot 02 CHECKPOINT.md (Markdown) and
 *     pasted text; validation, provenance, dates, scope.
 *   - Findings: combined website / claim / section filters and search; the evidence of a finding, and the way from it.
 *   - Counterargument → saved on this computer (edit, remove, survives navigation) → verification by the chosen
 *     provider only → before / after / reason; a failed run keeps the objection; history on a second verification.
 *   - Copy Prompt (clipboard), evidence JSON (one finding and the filtered set) and export, in the full tools.
 *   - No approval, no research rerun and no change of the report: the backend session stays in review as it was.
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
  const server = await start(0, { log: [], marketResearch: { singleVersion: true, decisions: true } });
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
    // Full tools (previous screens): under Lịch sử, closed until asked for.
    const home = async () => { while (!(await page.locator('[data-rs-screen="overview"]').count())) { await page.locator('[data-ik-back]').first().click(); await page.waitForTimeout(150); } };
    const openMr = async () => {
      await page.locator('[data-nav="prepare"]').click();
      await page.locator('[data-prepare-tab="settings"]').click();
      await page.locator('[data-prepare-step="market-research"]').click();
      await page.locator('[data-p2-module="market-research"] [data-rs-screen]').first().waitFor({ timeout: 30000 });
    };
    const openList = async () => { await home(); await page.locator('[data-p2-go="findings-all"]').click(); await page.locator('[data-rs-screen="list"]').waitFor({ timeout: 15000 }); };
    const filter = async (k, v) => { await page.locator(`[data-rs-filter="${k}"]`).selectOption(v); };
    const clear = async () => { const b = page.locator('[data-ik-act="clear-filter"]'); if (await b.count()) await b.click(); };
    const shown = () => page.locator('[data-ik-total]').getAttribute('data-ik-total').then(Number);
    const openFinding = async (uid) => { await clear(); await filter('section', uid.split('/')[0]); await page.locator(`[data-p2-row="${uid}"]`).click(); await page.locator(`[data-rs-panel="${uid}"]`).waitFor({ timeout: 10000 }); };
    // The profile of this test never accepted or signed in to a provider, so the app would keep every run button off.
    // Only the list the screens read says "usable": the main process still refuses a real run, the mock agent answers.
    await app.evaluate(({ ipcMain }) => {
      const list = ipcMain._invokeHandlers.get('providers:list');
      ipcMain.removeHandler('providers:list');
      ipcMain.handle('providers:list', async (...args) => { const r = await list(...args); return { ...r, data: (r.data || []).map((x) => (['opencode', 'google-antigravity'].includes(x.id) ? { ...x, usable: true, status: 'ready', quotaBlocked: null } : x)) }; });
    });
    await page.reload();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    const setProvider = (v) => page.evaluate((id) => { const el = document.querySelector('[data-scope="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, id); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    await openMr();
    // Start runs on the global Agent Provider (OpenCode on the mock agent; the isolated profile is not signed in).
    await page.locator('[data-scope="provider"] option[value="opencode"]').waitFor({ state: 'attached', timeout: 30000 });
    await setProvider('opencode');
    await page.locator('[data-p2-primary="research-new"]').click();
    await page.locator('[data-rs-phase="form"]').waitFor({ timeout: 20000 });
    await page.locator('[data-p2-primary="research-start"]:not([disabled])').click({ timeout: 20000 });
    await page.locator('[data-rs-phase="done"]').waitFor({ timeout: 120000 });
    await shot('R00-research-done.png');
    const ov = await agent(() => window.agent.marketResearch.overview(7));
    const ref = ov.data.cluster.open_session.session_ref;
    const before = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    const allF = Object.entries(before.result.sections).flatMap(([k, x]) => x.findings.map((f) => ({ ...f, uid: `${k}/${f.key}` })));
    pass('RV0_research_ready', before.session.status === 'review' && allF.length > 5, { ref, attempt: before.session.attempt, findings: allF.length, steps: ((await agent((r) => window.agent.marketResearch.runState(r), ref)).data || {}).steps });

    // ---- External Context ---------------------------------------------------------------------------------------
    await openList();
    const red = allF.find((f) => f.claim_type === 'missing_evidence').uid;
    await openFinding(red);
    await page.locator('[data-rs-tool="documents"]').click();
    const ctx = page.locator('[data-rs-guide="documents"] [data-mr-external-context]');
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
    { opened_from: red, drive_access: access, contexts: ctxOv.contexts.map((d) => ({ ref: d.prefix, title: d.title, schema: d.schema, items: d.report.items, valid: d.valid, errors: d.report.errors.length, warnings: d.report.warnings, source: d.source.type, access: d.source.access, collected_at: d.dates.collected_at, scope: d.scope.level })) });

    await page.locator('[data-rs-guide-act="close"]').first().click();
    await page.locator('[data-rs-guide]').waitFor({ state: 'detached', timeout: 10000 });

    // ---- Findings: combined filters, search, evidence -------------------------------------------------------------
    await clear();
    const total = await shown();
    await filter('site', '7');
    const bySite = await shown();
    await filter('claim', 'inference');
    const siteInf = await shown();
    const claimsShown = await page.locator('[data-p2-rows="findings"] [data-rs-type]').evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('data-rs-type')))]);
    await shot('R03-filters-site-claim.png');
    await clear();
    await filter('section', 'market_demand'); await filter('claim', 'verified_fact');
    const combo = await page.locator('[data-p2-rows="findings"] [data-p2-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-p2-row')));
    await clear();
    await page.locator('[data-rs-search]').fill('khach mua le');
    const found = await page.locator('[data-p2-rows="findings"] [data-p2-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-p2-row')));
    // A finding without site_ids describes the market, so it applies to every website.
    const expSite = allF.filter((f) => !(f.site_ids || []).length || f.site_ids.map(Number).includes(7));
    pass('RV2_combined_filters', total === allF.length && bySite === expSite.length && siteInf === expSite.filter((f) => f.claim_type === 'inference').length && claimsShown.every((c) => c === 'inference')
      && combo.length === allF.filter((f) => f.uid.startsWith('market_demand/') && f.claim_type === 'verified_fact').length && combo.every((u) => u.startsWith('market_demand/')) && found.includes('customer_segments/segment.assumed') && found.length < total,
      { total, site7: bySite, site7_inference: siteInf, combined: combo, search: found });

    const fk = 'market_demand/demand.top-keyword';
    const statement = allF.find((f) => f.uid === fk).statement;
    await openFinding('opportunities/opportunity.top-keyword');
    const basis = await page.locator('[data-rs-ref-open]').evaluateAll((els) => els.map((e) => e.getAttribute('data-rs-ref-open')));
    await page.locator(`[data-rs-ref-open="${fk}"]`).click();
    await page.locator(`[data-rs-panel="${fk}"]`).waitFor({ timeout: 10000 });
    const refs = await page.locator(`[data-rs-panel="${fk}"] [data-rs-ref]`).evaluateAll((els) => els.map((e) => ({ ref: e.getAttribute('data-rs-ref'), text: e.innerText })));
    const redText = await (async () => { await openFinding(red); return page.locator(`[data-rs-panel="${red}"]`).innerText(); })();
    await shot('R03b-missing-evidence.png');
    pass('RV2b_evidence_of_a_finding', basis.includes(fk) && refs.length >= 1 && refs.every((x) => x.text.trim().length > 5) && /Dữ liệu còn thiếu/.test(redText) && /Không dùng cho bước sau/.test(redText), { basis, refs });

    // ---- Copy prompt + evidence JSON (full tools) ----------------------------------------------------------------
    const openTools = async () => {
      await home();
      await page.locator('[data-p2-go="research-history"]').first().click();
      await page.locator('[data-rs-screen="history"]').waitFor({ timeout: 15000 });
      const d = page.locator('[data-p2-advanced="research-legacy"]');
      if (!(await d.evaluate((el) => el.open))) await d.locator('summary').first().click();
      await page.locator('[data-mr-tab="review"]').click({ timeout: 20000 });
      await page.locator('[data-mr-filters]').waitFor({ timeout: 20000 });
    };
    await openTools();
    await openSection('market_demand');
    const row = page.locator(`[data-mr-ftools="${fk}"]`);
    await row.waitFor({ timeout: 10000 });
    // One menu per finding: nothing covers the report until it is opened, and choosing an action closes it.
    const menu = row.locator('[data-mr-act="finding-menu"]');
    const copyBtn = row.locator('[data-mr-act="copy-prompt"]');
    const hiddenFirst = !(await copyBtn.isVisible());
    await menu.click();
    const labels = await row.locator('.mr-menu-body button').evaluateAll((els) => els.map((e) => e.textContent.trim()));
    await shot('R03c-finding-menu.png');
    await copyBtn.click();
    await row.locator('[data-mr-ftools-msg]').waitFor({ timeout: 10000 });
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    const closedAfter = !(await copyBtn.isVisible());
    await menu.click();
    await row.locator('[data-mr-act="evidence-json"]').click();
    await page.waitForFunction(() => document.querySelector('[data-mr-ftools-msg]') && /Đã lưu/.test(document.querySelector('[data-mr-ftools-msg]').textContent), null, { timeout: 10000 });
    pass('RV3b_finding_menu', hiddenFirst && closedAfter && ['Sao chép prompt', 'Lưu file bằng chứng (.json)'].every((x) => labels.includes(x)) && (await row.locator('[data-mr-act="counter-open"]').count()) === 1, { hidden_until_opened: hiddenFirst, closed_after_action: closedAfter, labels });
    const one = JSON.parse(fs.readFileSync(path.join(exportDir, `evidence-${ref}-${fk.replace(/[^\w.-]+/g, '_')}.json`), 'utf8'));
    await page.locator('[data-mr-act="evidence-json-filtered"]').click();
    await page.locator('[data-mr-packet-msg]').waitFor({ timeout: 10000 });
    const many = JSON.parse(fs.readFileSync(path.join(exportDir, `evidence-${ref}-${allF.length}-findings.json`), 'utf8'));
    fs.writeFileSync(path.join(outDir, 'R-copied-prompt.md'), clip);
    pass('RV3_prompt_and_evidence_json', clip.includes(statement) && clip.includes('Bối cảnh ngành') && /IMP-\S+[^\n]*\n\s+#1 /.test(clip) && !clip.includes('seo-ops.market-research-audit.v1') && clip.includes('Nhiệm vụ điều tra độc lập') && clip.includes('### Nguồn tham khảo') && clip.includes('Thị trường: Việt Nam (VN)') && clip.includes('## Quy tắc bằng chứng (bắt buộc)') && clip.includes('## Phạm vi dữ liệu trong prompt này') && clip.includes('lượt hiển thị GSC chia cho search volume') && !/<https?:/.test(clip) && !/\{"/.test(clip.slice(clip.indexOf('## Bối cảnh ngành'), clip.indexOf('## Website và phạm vi')))
      && Array.isArray(one.findings[0].gsc) && one.findings[0].gsc.length >= 1 && typeof one.industry.industry_context === 'object'
      && one.contract === 'seo-ops.market-research-evidence-packet.v1' && one.findings[0].evidence.some((e) => Array.isArray(e.rows) && e.rows.length) && one.findings[0].dependents.includes('opportunities/opportunity.top-keyword') && many.findings.length === allF.length,
    { prompt_chars: clip.length, packet_one_evidence: one.findings[0].evidence.map((e) => e.ref), dependents: one.findings[0].dependents, packet_all: many.findings.length });

    // ---- Counterargument, kept on this computer --------------------------------------------------------------------
    const panel = (uid) => page.locator(`[data-rs-panel="${uid}"]`);
    const queueOf = async () => (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
    const object = async (uid, text, docs = []) => {
      await openFinding(uid);
      await panel(uid).locator('[data-rs-act="object"]').click();
      await panel(uid).locator('[data-rs-form-text]').fill(text);
      for (const id of docs) await panel(uid).locator(`[data-rs-form-doc="${id}"]`).check();
      await panel(uid).locator('[data-rs-act="object-save"]').click();
      await panel(uid).locator('[data-rs-objection="saved"]').waitFor({ timeout: 10000 });
    };
    const ctx4 = ctxOv.contexts.find((d) => d.prefix === 'CTX4').id;
    const REPORT_URLS = ['https://www.semrush.com/kb/998-keyword-magic-tool', 'https://moit.gov.vn/tin-tuc/nghi-dinh-08-2022.html'];
    await openList();
    // Not using a finding warns about the ones built on it, before anything is written.
    await openFinding(fk);
    await panel(fk).locator('[data-rs-act="reject"]').click();
    const warned = Number(await panel(fk).locator('[data-rs-dependents]').getAttribute('data-rs-dependents'));
    const rejectOff = await panel(fk).locator('[data-rs-act="reject-save"]').isDisabled();
    await panel(fk).locator('[data-rs-act="form-close"]').click();
    // An empty objection cannot be saved.
    await panel(fk).locator('[data-rs-act="object"]').click();
    const saveOff = await panel(fk).locator('[data-rs-act="object-save"]').isDisabled();
    await panel(fk).locator('[data-rs-act="form-close"]').click();
    await object(fk, `Volume này là snapshot Semrush ngày 05/12, không phải nhu cầu hiện tại; MOQ thực tế của xưởng khác.\nNguồn tham khảo:\n1. Semrush KB · ${REPORT_URLS[0]} · 2026-12-19.\n2. [Bộ Công Thương](${REPORT_URLS[1]}), truy cập 2026-12-19`, [p1.id, ctx4]);
    await shot('R04-objection-saved.png');
    const rpt = (await queueOf()).reports[fk];
    pass('RV3c_report_urls_plain_text', JSON.stringify(rpt.revisions[rpt.revisions.length - 1].urls) === JSON.stringify(REPORT_URLS) && rpt.status === 'unverified', { urls: rpt.revisions[rpt.revisions.length - 1].urls, ref: rpt.ref, status: rpt.status });
    const compKey = allF.find((f) => f.uid.startsWith('competitors/') && f.claim_type !== 'missing_evidence').uid;
    await object(compKey, 'Tôi muốn giữ kết luận đối thủ này, chỉ kiểm tra lại nguồn.');
    const seg = 'customer_segments/segment.assumed';
    await object(seg, 'Ý kiến này sẽ bị xóa trước khi yêu cầu xác minh.');
    await panel(seg).locator('[data-rs-act="object-remove"]').click();
    await panel(seg).locator('[data-rs-objection]').waitFor({ state: 'detached', timeout: 10000 });
    await openFinding(compKey);
    await panel(compKey).locator('[data-rs-act="object-edit"]').click();
    const edited = 'Tôi muốn giữ kết luận đối thủ này; kiểm tra lại nguồn và ngày thu thập.';
    await panel(compKey).locator('[data-rs-form-text]').fill(edited);
    await panel(compKey).locator('[data-rs-act="object-save"]').click();
    await panel(compKey).locator('[data-rs-objection="saved"]').waitFor({ timeout: 10000 });
    // persistence: leave and come back
    await page.locator('[data-nav="skills"]').click();
    await openMr();
    await openList();
    await clear();
    await filter('opinion', 'objected');
    const objected = await page.locator('[data-p2-rows="findings"] [data-p2-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-p2-row')).sort());
    const q0 = (await queueOf()).queue;
    pass('RV4_persistent_objections', warned >= 1 && rejectOff && saveOff && JSON.stringify(objected) === JSON.stringify([compKey, fk].sort()) && q0.length === 2 && q0.find((q) => q.finding === compKey).objection === edited && JSON.stringify(q0.find((q) => q.finding === fk).context_ids.slice().sort()) === JSON.stringify([p1.id, ctx4].sort()),
      { dependents_warned: warned, empty_objection_blocked: saveOff, objected });

    // ---- Provider selection: the verification runs on the global Agent Provider, never another one ----------------
    // E2E: OpenCode / Antigravity run on the mock agent (DESKTOP_AGENT_MR_MOCK_PROVIDERS); Antigravity is refused at
    // session start like Core refuses an unverified CLI (DESKTOP_AGENT_MR_MOCK_FAIL_PROVIDERS). No real AI. The isolated
    // profile is not signed in, so the selection is set the way the Owner's signed-in Desktop has it.
    const provOptions = await page.locator('[data-scope="provider"] option').evaluateAll((els) => els.map((o) => ({ id: o.value, disabled: o.disabled })));
    await openFinding(fk);
    await setProvider('');
    const blockedNone = await panel(fk).locator('[data-rs-act="verify"]').isDisabled() && (await panel(fk).locator('[data-rs-agent-why]').count()) === 1;
    const same = (q) => JSON.stringify(q.map((x) => [x.finding, x.objection, x.context_ids.slice().sort()]).sort());
    await setProvider('google-antigravity');
    await panel(fk).locator('[data-rs-act="verify"]:not([disabled])').click({ timeout: 10000 });
    await panel(fk).locator('[data-rs-verify-error]').waitFor({ timeout: 60000 });
    await page.waitForTimeout(300);
    const sf = await queueOf();
    const failCase = {
      batch_provider: sf.batches[0].provider.id, status: sf.batches[0].status, error: sf.batches[0].error.message, items: sf.batches[0].findings || sf.batches[0].items || null,
      shown_error: await panel(fk).locator('[data-rs-verify-error]').innerText(), still_running: await panel(fk).locator('[data-rs-objection="running"]').count(), running_state: sf.running,
      queue_kept: same(sf.queue) === same(q0), queue: sf.queue.map((x) => [x.finding, x.status]),
      queue_waiting: sf.queue.every((q) => q.status !== 'processing') && sf.queue.find((q) => q.finding === fk).status === 'queued', results: sf.audits.length,
      button_enabled: !(await panel(fk).locator('[data-rs-act="verify"]').isDisabled()),
    };
    await shot('R04b-verify-failed-antigravity.png');
    pass('RV4b_failed_verification_on_selected_provider', blockedNone && failCase.batch_provider === 'google-antigravity' && failCase.status === 'failed' && /^Antigravity/.test(failCase.error) && failCase.still_running === 0 && failCase.running_state === null && failCase.queue_kept && failCase.queue_waiting && failCase.results === 0 && failCase.button_enabled && /chưa xong/.test(failCase.shown_error),
      { no_provider_blocked: blockedNone, options: provOptions, ...failCase });

    // ---- Verification on OpenCode: only the finding asked for ------------------------------------------------------
    await setProvider('opencode');
    const verify = async (uid, act = 'verify') => { const n = (await queueOf()).audits.length; await panel(uid).locator(`[data-rs-act="${act}"]:not([disabled])`).click({ timeout: 10000 }); for (let i = 0; i < 240 && (await queueOf()).audits.length === n; i += 1) await page.waitForTimeout(250); await panel(uid).locator('[data-rs-result]').waitFor({ timeout: 20000 }); };
    await verify(fk);
    const so = await queueOf();
    pass('RV4c_verification_on_opencode', so.batches[0].provider.id === 'opencode' && so.batches[0].status === 'completed' && so.audits.length === 1 && so.audits[0].provider === 'opencode' && so.queue.length === 1 && so.queue[0].finding === compKey && (await panel(fk).locator('[data-rs-verify-error]').count()) === 0,
      { batch: so.batches[0].provider, audited: so.audits.map((x) => x.finding), still_queued: so.queue.map((x) => x.finding) });
    const a = so.audits[0];
    const res = panel(fk).locator('[data-rs-result="revised"][data-rs-result-open="1"]');
    const ui = { before: await res.locator('[data-rs-before]').innerText(), after: await res.locator('[data-rs-after]').innerText(), text: await res.innerText(), apply: await res.locator('[data-rs-act="result-apply"]').count(), keep: await res.locator('[data-rs-act="result-keep"]').count(), statement: await panel(fk).locator('[data-p2-card="finding-current"]').innerText() };
    await shot('R05-verified-result.png');
    await openFinding(compKey);
    await verify(compKey);
    const st = await queueOf();
    await shot('R06-upheld-result.png');
    const upheld = await panel(compKey).locator('[data-rs-result]').getAttribute('data-rs-result');
    pass('RV5_verified_result', a.verdict === 'revised' && a.original.statement === statement && /snapshot Semrush/.test(a.objection) && a.revised.claim_type === 'inference' && a.evidence.some((e) => /^CTX/.test(e.ref)) && a.dependents.length >= 2 && upheld === 'upheld' && st.queue.length === 0
      && ui.before.includes(statement.slice(0, 40)) && ui.after.includes('nhận định sau phản biện') && /Bạn phản biện/.test(ui.text) && /Lý do của Agent/.test(ui.text) && /Báo cáo chỉ đổi khi bạn chọn/.test(ui.text) && ui.apply === 1 && ui.keep === 1 && ui.statement.includes(statement.slice(0, 40)),
      { verdict: a.verdict, revised: a.revised, evidence: a.evidence.map((e) => e.ref), dependents: a.dependents.map((d) => d.finding), upheld, budget: st.batches[0].budget && { turns: st.batches[0].budget.turns, toolCalls: st.batches[0].budget.toolCalls } });

    // second verification of the same finding, saved and run in one click → the first result moves to the history
    await openFinding(fk);
    await panel(fk).locator('[data-rs-act="object"]').click();
    await panel(fk).locator('[data-rs-form-text]').fill('Lần hai: đối chiếu thêm với Pilot 02 (ngày mô phỏng).');
    await panel(fk).locator(`[data-rs-form-doc="${p2.id}"]`).check();
    await verify(fk, 'object-run');
    await page.waitForFunction((uid) => /Lần hai/.test((document.querySelector(`[data-rs-panel="${uid}"] [data-rs-result]`) || {}).innerText || ''), fk, { timeout: 20000 });
    await panel(fk).locator(`[data-p2-finding-history="${fk}"] summary`).click();
    await panel(fk).locator('.p2-history-item', { hasText: 'Lần xác minh trước' }).waitFor({ timeout: 10000 });
    const earlier = await panel(fk).locator('.p2-history-item', { hasText: 'Lần xác minh trước' }).innerText();
    await shot('R07-history.png');
    const h = (await queueOf()).audits.filter((x) => x.finding === fk);
    pass('RV6_history_preserved', h.length === 2 && h[0].superseded_by === h[1].id && h[1].previous_audit_id === h[0].id && /snapshot Semrush/.test(earlier) && /Chỉ lưu trên máy này/.test(earlier), { history: h.map((x) => ({ id: x.id, at: x.at, objection: x.objection.slice(0, 60), superseded_by: x.superseded_by || null })) });

    // ---- Backend unchanged, export carries the Desktop review ------------------------------------------------------
    const after = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    await openTools();
    await page.locator('[data-mr-act="export-menu"]').first().click();
    await page.locator('[data-mr-act="export-save"]').first().click();
    await page.locator('[data-mr-export-saved]').waitFor({ timeout: 15000 });
    const saved = await page.locator('[data-mr-export-saved]').innerText();
    const reviewFile = fs.readdirSync(exportDir, { recursive: true }).find((f) => String(f).endsWith('90-desktop-review.json'));
    pass('RV7_no_approval_no_rerun', after.session.status === 'review' && after.session.attempt === before.session.attempt && JSON.stringify(after.result) === JSON.stringify(before.result) && server.marketResearch.state.snapshots.length === 0 && server.marketResearch.state.sessions.length === 1 && !!reviewFile && /90-desktop-review\.json/.test(saved),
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
    process.exitCode = R.error || Object.values(R.scenarios).some((x) => x.result !== 'PASS') ? 1 : 0;
  }
})();
