'use strict';
/*
 * PRODUCTION acceptance for Prepare Step 1.5 (opt-in; real backend, real inference). Not part of `npm test`.
 *
 * - Runs Electron on a COPY of the Owner's Desktop profile (connection settings + OS-encrypted key, never read here).
 *   The Owner's own profile is never modified. Provider sign-ins are the Owner's existing ones (never logged out).
 * - Optionally installs an already ported skill into the copy (MR_SKILL_SRC = a skill-ecosystem namespace dir that
 *   holds skills/<id>), so no skill is ported again.
 * - Phase "read" (default): connection, sites, Market Research overview and discovery. No writes, no inference.
 * - Phase "run" (MR_PROD_PHASE=run, MR_SITE=<site id>): one research session with requireWeb. If the first provider
 *   cannot use web tools, the same open session is resumed once with the fallback provider. The result is left in
 *   `review` as a draft: nothing is approved, acknowledged or sent downstream. Exports (Markdown + JSON) are saved.
 *
 * MR_CANCEL_REF (run phase): the cluster's open draft is first exported (Markdown + JSON + session.json under
 *   export-previous/) and then cancelled with a note. The backend keeps a cancelled session's content and history;
 *   only then is one new session started. Nothing else is changed.
 *
 * MR_KEY_FILE: a temporary Desktop Manager key provisioned for this acceptance. The file is read once and deleted;
 * the key is sealed into the isolated copy through the app's own settings IPC (OS keystore) and is never printed.
 * The Owner's stored key is then not copied.
 *
 * Usage: node test/e2e/electron-market-research-prod-acceptance.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const PHASE = process.env.MR_PROD_PHASE || 'read';
const OWNER = process.env.MR_OWNER_PROFILE || path.join(process.env.APPDATA || '', 'seo-ops-desktop-agent');
const PROVIDERS = (process.env.MR_PROVIDERS || 'google-antigravity,opencode').split(',').map((s) => s.trim()).filter(Boolean);
// MR_MODELS: per-provider model, e.g. "google-antigravity=gemini-4-neon" (default: the provider's own default).
const MODELS = Object.fromEntries((process.env.MR_MODELS || '').split(',').map((x) => x.split('=').map((y) => y.trim())).filter((x) => x.length === 2 && x[0] && x[1]));
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth'];

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'mr-prod-acceptance'));
  const exportDir = path.join(outDir, 'export');
  fs.mkdirSync(exportDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-mrprod-'));
  const keyFile = process.env.MR_KEY_FILE || null;
  for (const f of COPY) if (!(keyFile && f === 'seo-ops-key.bin') && fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  // Reuse an already ported skill (no porting, no inference).
  const installed = [];
  if (process.env.MR_SKILL_SRC) {
    const nsRoot = path.join(userData, 'skill-ecosystem', 'store', 'apps', 'seo-ops-desktop', 'ns');
    const targets = fs.existsSync(nsRoot) ? fs.readdirSync(nsRoot).filter((n) => n.startsWith('p_')) : [];
    for (const ns of targets) {
      for (const sub of ['skills', 'snapshots', 'catalogs']) {
        const src = path.join(process.env.MR_SKILL_SRC, sub);
        if (!fs.existsSync(src)) continue;
        for (const e of fs.readdirSync(src)) {
          const dst = path.join(nsRoot, ns, sub, e);
          if (!fs.existsSync(dst)) { fs.cpSync(path.join(src, e), dst, { recursive: true }); installed.push(`${sub}/${e}`); }
        }
      }
    }
  }
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_EXPORT_DIR: exportDir } });
  const R = { phase: PHASE, started_at: new Date().toISOString(), installed_from_existing_port: installed, steps: {} };
  const log = (k, v) => { R.steps[k] = v; console.log(k, JSON.stringify(v).slice(0, 600)); };
  let page;
  const shot = async (name, loc) => { await (loc || page).screenshot({ path: path.join(outDir, name) }); };
  // Production php-fpm has 5 workers; slow upstream calls (seo.data_read) can queue a request past the 20 s client
  // timeout. Reads are retried with a pause instead of adding parallel load.
  const retry = async (what, fn, tries = 6) => {
    for (let i = 1; ; i++) {
      try { return await fn(); } catch (e) {
        if (i >= tries || !/timeout/i.test(e.message)) throw e;
        log(`retry_${what}_${i}`, e.message.slice(0, 160));
        await page.waitForTimeout(20000);
      }
    }
  };
  const call = async (fn, ...args) => { const r = await page.evaluate(fn, ...args); if (!r || !r.ok) throw new Error(`IPC failed: ${JSON.stringify(r && r.error).slice(0, 300)}`); return r.data; };
  try {
    page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
    if (keyFile) {
      let key = fs.readFileSync(keyFile, 'utf8').trim();
      fs.rmSync(keyFile, { force: true });
      if (!/^ext_agent_\S{16,}$/.test(key)) throw new Error('temporary key file does not hold an External Agent key');
      const saved = await page.evaluate(async (k) => { const r = await window.agent.saveSettings({ key: k }); return { ok: r.ok, keyConfigured: r.ok && r.data.keyConfigured }; }, key);
      key = null;
      log('temporary_key_sealed', saved);
      await page.evaluate(() => window.agent.connect());
      await page.reload();
    }
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    log('connection', await page.evaluate(async () => { const r = await window.agent.seoState(); const c = r.ok && r.data && r.data.connection; return c ? { id: c.id, name: c.name, account_owner_id: c.account_owner_id, site_mode: c.site_mode } : r.ok; }));
    const sites = await page.locator('[data-scope="site"] option').evaluateAll((els) => els.map((e) => ({ id: e.value, label: e.textContent })).filter((o) => /^\d+$/.test(o.id)));
    log('sites', sites.length);

    // Let the dashboard's startup requests drain before reading (shared 5-worker pool).
    await page.waitForTimeout(Number(process.env.MR_SETTLE_MS || 45000));
    // Market Research overview per site → clusters (read only). In the run phase only MR_SITE is read.
    const clusters = new Map();
    for (const s of (PHASE === 'run' && process.env.MR_SITE ? sites.filter((x) => x.id === String(process.env.MR_SITE)) : sites)) {
      const o = await retry(`overview_${s.id}`, () => call((id) => window.agent.marketResearch.overview(Number(id)), s.id)).catch((e) => ({ error: e.message }));
      if (o.error) { log(`overview_${s.id}`, o.error); continue; }
      if (o.cluster && !clusters.has(o.cluster.industry_context_key)) clusters.set(o.cluster.industry_context_key, { key: o.cluster.industry_context_key, name: o.cluster.name, gate: o.gate_mode, sites: o.cluster.sites.map((x) => `${x.site_id}:${x.domain}`), current_snapshot: o.cluster.current_snapshot && o.cluster.current_snapshot.snapshot_ref, open_session: o.cluster.open_session, next_action: o.cluster.next_action, first_site: s.id });
    }
    log('clusters', [...clusters.values()]);
    const target = process.env.MR_SITE || ([...clusters.values()].find((c) => c.sites.length === 6) || {}).first_site;
    if (!target) throw new Error('no six-site cluster found; set MR_SITE');
    const ov = await retry('overview', () => call((id) => window.agent.marketResearch.overview(Number(id)), target));
    const d = ov.discovery;
    log('discovery', { site: target, cluster: ov.cluster && ov.cluster.name, gate: ov.gate_mode, skills: d.skills.candidates.map((s) => `${s.id}@${s.version} ${s.repository}`), excluded: d.skills.excluded.map((s) => `${s.id}: ${s.reason}`), provider: d.provider, capabilities: d.capabilities.map((c) => `${c.key}:${c.status}`), datasets: d.datasets.length });

    await page.locator('[data-scope="site"]').selectOption(String(target));
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="settings"]').click();
    await page.locator('[data-prepare-step="market-research"]').click();
    await page.locator('[data-mr-discovery]').waitFor({ timeout: 60000 });
    await shot('P01-discovery-production.png');

    // Read phase: show an existing draft (no action is clicked; review only).
    if (PHASE === 'read' && ov.cluster && ov.cluster.open_session && ov.cluster.open_session.status === 'review') {
      await page.locator('[data-mr-tab="research"]').click();
      await page.locator('[data-mr-progress]').waitFor({ timeout: 30000 }).catch(() => {});
      await shot('P02-progress.png', page.locator('[data-mr-progress]')).catch(() => {});
      await page.locator('[data-mr-tab="review"]').click();
      await page.locator('[data-mr-review="review"]').waitFor({ timeout: 60000 });
      for (const h of await page.locator('[data-mr-section] .mr-sec-head').all()) await h.click().catch(() => {});
      await page.locator('[data-mr-sources] summary').click().catch(() => {});
      await shot('P04-review-viewport.png');
      await page.locator('[data-mr-sections]').screenshot({ path: path.join(outDir, 'P03-review-sections.png') }).catch(() => {});
      await page.locator('[data-mr-sources]').screenshot({ path: path.join(outDir, 'P05-sources.png') }).catch(() => {});
      await page.locator('[data-mr-gaps]').screenshot({ path: path.join(outDir, 'P06-missing-evidence.png') }).catch(() => {});
      await page.locator('[data-mr-decision]').screenshot({ path: path.join(outDir, 'P07-decision-not-clicked.png') }).catch(() => {});
    }

    // MR_EXPORT_REFS (read phase): export these sessions (Markdown + JSON + session.json) without any agent run.
    if (PHASE === 'read' && process.env.MR_EXPORT_REFS) {
      for (const ref of process.env.MR_EXPORT_REFS.split(',').map((x) => x.trim()).filter(Boolean)) {
        const dir = path.join(exportDir, ref);
        fs.mkdirSync(dir, { recursive: true });
        const sess = await retry(`session_${ref}`, () => call((r) => window.agent.marketResearch.session(r), ref)).catch((e) => ({ error: e.message }));
        fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(sess, null, 2));
        const files = sess.error ? { error: sess.error } : await call((a) => window.agent.marketResearch.saveExport(a), { sessionRef: ref, dir }).catch((e) => ({ error: e.message }));
        log(`export_${ref}`, { status: sess.session && sess.session.status, files });
      }
    }

    if (PHASE === 'run') {
      if (String(target) !== String(process.env.MR_SITE || '')) throw new Error('run phase needs MR_SITE set explicitly');
      const cancelRef = process.env.MR_CANCEL_REF || null;
      if (cancelRef) {
        if (!ov.cluster.open_session || ov.cluster.open_session.session_ref !== cancelRef) throw new Error(`MR_CANCEL_REF ${cancelRef} is not the cluster's open session`);
        const prevDir = path.join(outDir, 'export-previous');
        fs.mkdirSync(prevDir, { recursive: true });
        const before = await retry('previous_session', () => call((r) => window.agent.marketResearch.session(r), cancelRef));
        fs.writeFileSync(path.join(prevDir, 'session-before-cancel.json'), JSON.stringify(before, null, 2));
        const prevRuns = path.join(OWNER, 'market-research', 'runs', cancelRef);
        const prevFiles = await call((a) => window.agent.marketResearch.saveExport(a), { sessionRef: cancelRef, dir: prevDir }).catch((e) => ({ error: e.message }));
        log('previous_export', { status: before.session.status, attempt: before.session.attempt, claim_counts: before.result && before.result.claim_counts, sources: before.result && before.result.sources.length, files: prevFiles, local_runs: fs.existsSync(prevRuns) });
        if (!before.result || prevFiles.error) throw new Error('previous draft could not be exported; not cancelling');
        await page.screenshot({ path: path.join(outDir, 'P00-previous-draft-before-cancel.png') });
        const c = await call((a) => window.agent.marketResearch.cancel(a.ref, a.note), { ref: cancelRef, note: process.env.MR_CANCEL_NOTE || 'Hủy để chạy lại nghiên cứu có nguồn web (công cụ web chỉ đọc của Desktop). Nội dung bản nháp được giữ trong lịch sử.' });
        const after = await call((r) => window.agent.marketResearch.session(r), cancelRef);
        fs.writeFileSync(path.join(prevDir, 'session-after-cancel.json'), JSON.stringify(after, null, 2));
        log('previous_cancelled', { status: after.session.status, findings_kept: after.result ? Object.values(after.result.claim_counts || {}).reduce((a, b) => a + b, 0) : 0, sources_kept: after.result ? after.result.sources.length : 0, response: c && c.session ? c.session.status : null });
        if (after.session.status !== 'cancelled') throw new Error('previous session not cancelled; stopping');
        const ov2 = await retry('overview_after_cancel', () => call((id) => window.agent.marketResearch.overview(Number(id)), target));
        if (ov2.cluster.open_session) throw new Error(`cluster still has an open session ${ov2.cluster.open_session.session_ref}`);
        ov.cluster = ov2.cluster;
      }
      const resumeRef = process.env.MR_RESUME_REF || null; // continue an existing open session (no new session)
      if (resumeRef && (!ov.cluster.open_session || ov.cluster.open_session.session_ref !== resumeRef)) throw new Error(`MR_RESUME_REF ${resumeRef} is not the cluster's open session`);
      if (!resumeRef && ov.cluster.open_session) throw new Error(`cluster already has an open session ${ov.cluster.open_session.session_ref} (${ov.cluster.open_session.status}); not starting another`);
      const noWeb = process.env.MR_WEB === '0';
      const opts = { requireWeb: !noWeb, web: !noWeb, market: process.env.MR_MARKET || 'VN', notes: process.env.MR_NOTES || '', ...(ov.cluster && ov.cluster.name ? { industryName: ov.cluster.name } : {}) };
      let ref = resumeRef;
      for (const [i, providerId] of PROVIDERS.entries()) {
        const popts = { ...opts, providerId, ...(MODELS[providerId] ? { model: MODELS[providerId] } : {}) };
        const resumeOn = (r) => call((a) => window.agent.marketResearch.resume(a.ref, a.site, a.opts), { ref: r, site: Number(target), opts: popts });
        let res;
        if (i === 0 && !resumeRef) {
          try {
            res = await call((a) => window.agent.marketResearch.start(a.site, a.opts), { site: Number(target), opts: { ...popts, refresh: !!ov.cluster.current_snapshot } });
          } catch (e) {
            if (!/timeout/i.test(e.message)) throw e;
            // The POST may have succeeded server-side: never start a second session, resume the one that exists.
            const again = await retry('overview_after_start', () => call((id) => window.agent.marketResearch.overview(Number(id)), target));
            const open = again.cluster && again.cluster.open_session;
            if (!open) throw e;
            log('start_timeout_resumed_existing', open);
            res = await resumeOn(open.session_ref);
          }
        } else res = await resumeOn(ref);
        ref = ref || (res.session && res.session.session_ref) || res.session_ref;
        log(`start_${providerId}`, { session_ref: ref, run_id: res.run_id });
        let st;
        for (let t = 0; t < 360; t++) { // ≤ 30 min
          await page.waitForTimeout(5000);
          st = await call((r) => window.agent.marketResearch.runState(r), ref);
          if (st && !st.running) break;
        }
        log(`run_${providerId}`, { status: st.status, error: st.error, steps: st.steps.map((s) => `${s.id}:${s.status}`), outcomes: st.outcomes, budget: st.budget, precheck: st.precheck });
        if (st.status === 'submitted') break;
        if (!(st.error && st.error.kind === 'web_unavailable')) break; // only a missing web tool triggers the fallback
      }
      R.session_ref = ref;
      // Evidence: run records + per-turn transcripts.
      const runsDir = path.join(userData, 'market-research', 'runs', ref);
      if (fs.existsSync(runsDir)) fs.cpSync(runsDir, path.join(outDir, 'runs'), { recursive: true });
      const sess = await call((r) => window.agent.marketResearch.session(r), ref);
      fs.writeFileSync(path.join(outDir, 'session.json'), JSON.stringify(sess, null, 2));
      log('session', { status: sess.session.status, attempt: sess.session.attempt, claim_counts: sess.result && sess.result.claim_counts, sources: sess.result && sess.result.sources.length, gaps: (sess.gaps || []).length, validation: sess.validation });
      if (sess.result) {
        const files = await call((a) => window.agent.marketResearch.saveExport(a), { sessionRef: ref, dir: exportDir }).catch((e) => ({ error: e.message }));
        log('export', files);
        await page.reload();
        await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
        await page.locator('[data-scope="site"]').selectOption(String(target));
        await page.locator('[data-nav="prepare"]').click();
        await page.locator('[data-prepare-tab="settings"]').click();
        await page.locator('[data-prepare-step="market-research"]').click();
        await page.locator('[data-mr-view]').waitFor({ timeout: 60000 });
        await page.locator('[data-mr-tab="research"]').click();
        await page.locator('[data-mr-progress]').waitFor({ timeout: 30000 }).catch(() => {});
        await page.locator('[data-mr-progress] details').evaluateAll((ds) => ds.forEach((el) => { el.open = true; })).catch(() => {});
        await shot('P02-progress.png', page.locator('[data-mr-progress]')).catch(() => {});
        await page.locator('[data-mr-tab="review"]').click();
        await page.locator('[data-mr-review]').waitFor({ timeout: 30000 });
        for (const h of await page.locator('[data-mr-section] .mr-sec-head').all()) await h.click().catch(() => {});
        await page.locator('[data-mr-sources] summary').click().catch(() => {});
        await page.screenshot({ path: path.join(outDir, 'P03-review-full.png'), fullPage: true });
        await shot('P04-review-viewport.png');
      }
    }
  } catch (e) {
    R.error = String(e && e.stack || e);
    console.error(e);
    if (page) await shot('P99-failure.png').catch(() => {});
  } finally {
    R.ended_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, `prod-${PHASE}-result.json`), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
    process.exit(R.error ? 1 : 0);
  }
})();
