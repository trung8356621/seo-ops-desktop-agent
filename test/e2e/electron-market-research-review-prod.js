'use strict';
/*
 * Market Research review tools — READ-ONLY acceptance on production (real Electron UI, real session data).
 *
 * Runs on a throwaway COPY of a Desktop profile (default: the sealed DEV profile with key #20; the key is reused,
 * never revoked). Everything written lives in the copy's userData and is discarded: External Context (real Pilot
 * 01/02, Drive mode → local fallback), one counterargument queued then removed. Backend calls are reads only
 * (overview, session, export-preview); no "Audit again" (no AI turn), no approval, no research run.
 *
 * Usage: PW_OWNER_PROFILE=C:\Users\Admin\.seo-ops-dev\desktop-profile node test/e2e/electron-market-research-review-prod.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth'];
const PILOT = process.env.MR_PILOT_DIR || 'D:/AI-Workspace/seo-ops/prepare-unified-ui-2026-12-16/market-research-ab-test/inputs';

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'mr-review-prod'));
  const exportDir = path.join(outDir, 'export');
  fs.mkdirSync(exportDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-mrrprod-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_EXPORT_DIR: exportDir } });
  const R = { started_at: new Date().toISOString(), mode: 'read-only (production)', steps: {} };
  const pass = (id, ok, detail = {}) => { R.steps[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 600)); };
  let page;
  const errors = [];
  const shot = async (name, loc) => {
    if (!loc) return page.screenshot({ path: path.join(outDir, name) });
    const box = await loc.boundingBox().catch(() => null);
    const tall = box && box.height > 800;
    if (tall) { await page.setViewportSize({ width: 1500, height: Math.min(Math.ceil(box.height) + 260, 7000) }); await page.waitForTimeout(250); }
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    await loc.screenshot({ path: path.join(outDir, name) });
    if (tall) await page.setViewportSize({ width: 1500, height: 950 });
  };
  const pick = (file) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
  const agent = (fn, ...args) => page.evaluate(fn, ...args);
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1500, height: 950 }).catch(() => {});
    if (!(await page.locator('.who .pill-ok').waitFor({ timeout: 60000 }).then(() => true).catch(() => false))) { pass('P0_connected', false); return; }
    const conn = await agent(async () => { const r = await window.agent.seoState(); const c = r.ok && r.data && r.data.connection; return c ? { id: c.id, name: c.name } : null; });
    pass('P0_connected', !!conn, conn || {});
    await page.waitForTimeout(Number(process.env.PW_SETTLE_MS || 20000));
    const sites = await page.locator('[data-scope="site"] option').evaluateAll((els) => els.map((e) => e.value).filter((v) => /^\d+$/.test(v)));
    let target = process.env.MR_SITE || null;
    let ov = null;
    for (const s of target ? [target] : sites) {
      const r = await agent((id) => window.agent.marketResearch.overview(Number(id)), s);
      if (r.ok && r.data.cluster && r.data.cluster.open_session && r.data.cluster.open_session.status === 'review') { target = s; ov = r.data; break; }
    }
    if (!ov) throw new Error('no cluster with a session in review');
    const ref = ov.cluster.open_session.session_ref;
    const before = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    pass('P1_session_in_review', before.session.status === 'review', { site: target, cluster: ov.cluster.name, sites: ov.cluster.sites.length, ref_prefix: ref.slice(0, 9), attempt: before.session.attempt, gate: ov.gate_mode });

    await page.locator('[data-scope="site"]').selectOption(String(target));
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="settings"]').click();
    await page.locator('[data-prepare-step="market-research"]').click();
    await page.locator('[data-mr-external-context]').waitFor({ timeout: 240000 });

    // External Context: real Pilot 01 (Drive mode → local fallback) and Pilot 02 (file)
    await page.locator('[data-mr-ctx-mode="drive"]').click();
    const access = await page.locator('[data-mr-drive-access]').getAttribute('data-mr-drive-access');
    await page.locator('[data-mr-ctx-drive-url]').fill('https://drive.google.com/file/d/1UUo49a2kZQYeDjelVrmG6_d_c6Z27I4B/view');
    await pick(`${PILOT}/pilot-01/market-research-context.json`);
    await page.locator('[data-mr-act="ctx-import-file"]').click();
    await page.locator('[data-mr-ctx="CTX1"]').waitFor({ timeout: 30000 });
    await page.locator('[data-mr-ctx-mode="file"]').click();
    await pick(`${PILOT}/pilot-02/market-research-context.json`);
    await page.locator('[data-mr-act="ctx-import-file"]').click();
    await page.locator('[data-mr-ctx="CTX2"]').waitFor({ timeout: 30000 });
    const ctx = (await agent((s) => window.agent.marketResearch.contextOverview(Number(s)), target)).data;
    await shot('Q01-prod-external-context.png', page.locator('[data-mr-external-context]'));
    pass('P2_pilot_contexts', access === 'local_fallback' && ctx.contexts.length === 2 && ctx.contexts.every((d) => d.valid), { drive_access: access, cluster: ctx.cluster.name, contexts: ctx.contexts.map((d) => ({ ref: d.prefix, schema: d.schema, items: d.report.items, errors: d.report.errors.length, warnings: d.report.warnings.length, collected_at: d.dates.collected_at, source: d.source.type, access: d.source.access, drive_file_id: d.source.drive_file_id })) });

    // Review: combined filters on the real findings
    await page.locator('[data-mr-tab="review"]').click();
    await page.locator('[data-mr-filters]').waitFor({ timeout: 240000 });
    const all = Object.entries(before.result.sections).flatMap(([k, s]) => s.findings.map((f) => ({ ...f, section: k })));
    const total = Number(await page.locator('[data-mr-filters]').getAttribute('data-mr-filtered'));
    const siteNum = Number(target);
    await page.locator('[data-mr-site-filter]').selectOption(String(siteNum));
    const bySite = Number(await page.locator('[data-mr-filters]').getAttribute('data-mr-filtered'));
    await page.locator('[data-mr-claim-filter="verified_fact"]').click();
    const siteFact = Number(await page.locator('[data-mr-filters]').getAttribute('data-mr-filtered'));
    await shot('Q02-prod-filters.png', page.locator('[data-mr-views]'));
    await page.locator('[data-mr-act="filters-clear"]').click();
    const expSite = all.filter((f) => (f.site_ids || []).map(Number).includes(siteNum));
    pass('P3_combined_filters', total === all.length && bySite === expSite.length && siteFact === expSite.filter((f) => f.claim_type === 'verified_fact').length, { findings: all.length, site: siteNum, site_findings: bySite, site_verified_fact: siteFact });

    // Copy prompt + evidence JSON for a real finding that cites a source
    const f = all.find((x) => (x.evidence_refs || []).some((r) => /^WEB-|^IMP-|^SYS-/.test(r))) || all[0];
    const fk = `${f.section}/${f.key}`;
    const sec = page.locator(`[data-mr-section="${f.section}"]`);
    if (!(await sec.locator('.mr-sec-body').count())) await sec.locator('.mr-sec-toggle').click();
    const row = page.locator(`[data-mr-ftools="${fk}"]`);
    await row.waitFor({ timeout: 30000 });
    await row.locator('[data-mr-act="copy-prompt"]').click();
    await row.locator('[data-mr-ftools-msg]').waitFor({ timeout: 120000 });
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    fs.writeFileSync(path.join(outDir, 'Q-prod-copied-prompt.md'), clip);
    await row.locator('[data-mr-act="evidence-json"]').click();
    await page.waitForTimeout(1500);
    const pkFile = fs.readdirSync(exportDir).find((x) => x.startsWith('evidence-') && x.endsWith('.json'));
    const pk = pkFile ? JSON.parse(fs.readFileSync(path.join(exportDir, pkFile), 'utf8')) : null;
    const resolved = pk ? pk.findings[0].evidence.filter((e) => e.kind !== 'unresolved').length : 0;
    pass('P4_prompt_and_packet', clip.includes(f.statement) && clip.includes('Bối cảnh ngành') && !!pk && resolved === pk.findings[0].evidence.length, { finding: fk, prompt_chars: clip.length, evidence: pk && pk.findings[0].evidence.map((e) => `${e.ref}:${e.kind}`), dependents: pk && pk.findings[0].dependents });

    // Queue one counterargument (local only). Default: remove it again (no AI). MR_REAL_AUDIT=1: run "Audit lại (1)"
    // on that single finding with the real provider — advisory, stored on Desktop only, never sent to SEO-OPS.
    const REAL = process.env.MR_REAL_AUDIT === '1';
    const objection = REAL
      ? (process.env.MR_OBJECTION || 'Con số dự báo trong phát hiện này chưa truy được về trang nguồn gốc có ngày công bố; với bối cảnh Pilot đã nhập, hãy xác định có nên hạ xuống suy luận và nêu rõ bằng chứng nào thực sự hỗ trợ.')
      : 'Kiểm tra chấp nhận: phản biện thử, sẽ gỡ ngay (không chạy audit).';
    await row.locator('[data-mr-act="counter-open"]').click();
    await row.locator('[data-mr-counter-text]').fill(objection);
    for (const d of ctx.contexts) await row.locator(`[data-mr-ctx-pick="${d.id}"]`).check();
    await row.locator('[data-mr-act="counter-confirm"]').click();
    await page.locator(`[data-mr-qitem="${fk}"]`).waitFor({ timeout: 30000 });
    await shot('Q03-prod-queue.png', page.locator('[data-mr-queue]'));
    const btn = await page.locator('[data-mr-act="audit-again"]').innerText();
    if (!REAL) {
      await page.locator(`[data-mr-qitem="${fk}"] [data-mr-act="queue-remove"]`).click();
      await page.locator(`[data-mr-qitem="${fk}"]`).waitFor({ state: 'detached', timeout: 30000 });
      const st = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
      pass('P5_queue_local_only', /Audit lại \(1\)/.test(btn) && st.queue.length === 0 && st.audits.length === 0 && st.batches.length === 0, { button: btn, queue_after_remove: st.queue.length, audits: st.audits.length });
    } else {
      const t0 = Date.now();
      await page.locator('[data-mr-act="audit-again"]').click();
      await page.locator('[data-mr-batch]:not([data-mr-batch="running"])').waitFor({ timeout: 900000 });
      const st = (await agent((r) => window.agent.marketResearch.auditState(r), ref)).data;
      const batch = st.batches[st.batches.length - 1] || {};
      const a = st.audits.find((x) => x.finding === fk) || null;
      if (!(await sec.locator('.mr-sec-body').count())) await sec.locator('.mr-sec-toggle').click();
      const card = page.locator(`[data-mr-audit="${fk}"]`);
      await card.waitFor({ timeout: 30000 }).catch(() => {});
      await shot('Q04-prod-audit-result.png', page.locator(`[data-mr-finding="${fk}"]`));
      await shot('Q05-prod-audit-queue-after.png', page.locator('[data-mr-queue]'));
      const affected = [];
      for (const d of (a && a.dependents) || []) affected.push({ finding: d.finding, flagged: await page.locator(`[data-mr-affected="${d.finding}"]`).count() });
      fs.writeFileSync(path.join(outDir, 'Q-prod-audit-state.json'), JSON.stringify(st, null, 2));
      const allowed = new Set([...(f.evidence_refs || []), ...((a && a.context) || []).map((c) => c.ref)]);
      pass('P5_selective_real_audit', /Audit lại \(1\)/.test(btn) && batch.status === 'completed' && batch.items.length === 1 && !!a && st.queue.length === 0 && a.advisory === true && a.applied === false
        && a.original.statement === f.statement && a.objection === objection && (a.context || []).length > 0 && a.evidence.every((e) => allowed.has(e.ref) || /^(WEB|IMP|SYS|CTX)/.test(e.ref)),
        { button: btn, seconds: Math.round((Date.now() - t0) / 1000), batch: { status: batch.status, items: batch.items, provider: batch.provider, outcomes: batch.outcomes, issues: batch.issues, error: batch.error },
          verdict: a && a.verdict, revised: a && a.revised, evidence: a && a.evidence.map((e) => e.ref), context_refs: a && (a.context || []).map((c) => c.ref), untraced_numbers: a && a.untraced_numbers, dependents: affected });
    }

    const after = (await agent((r) => window.agent.marketResearch.session(r), ref)).data;
    pass('P6_backend_unchanged', after.session.status === 'review' && after.session.attempt === before.session.attempt && JSON.stringify(after.result) === JSON.stringify(before.result) && JSON.stringify(after.actions && after.actions.acknowledged_gaps) === JSON.stringify(before.actions && before.actions.acknowledged_gaps), { status: after.session.status, attempt: after.session.attempt });
    pass('P7_no_console_errors', errors.filter((e) => !/planning\.legacy_nav/.test(e)).length === 0, { errors: errors.slice(0, 5) });
  } catch (e) {
    console.error(e);
    R.error = String(e && e.stack || e).slice(0, 2000);
    await page.screenshot({ path: path.join(outDir, 'Q99-error.png') }).catch(() => {});
  } finally {
    R.ended_at = new Date().toISOString();
    R.summary = `${Object.values(R.steps).filter((s) => s.result === 'PASS').length}/${Object.keys(R.steps).length}${R.error ? ' (aborted)' : ''}`;
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(R, null, 2));
    console.log('SUMMARY', R.summary);
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
  }
})();
