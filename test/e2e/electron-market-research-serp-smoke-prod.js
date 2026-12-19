'use strict';
/*
 * SERP Quick Audit — real SerpApi smoke test on production, through Desktop (real Electron, IPC as the UI uses it).
 *
 * Runs on a throwaway COPY of a Desktop profile (default: the DEV profile holding key #20). Uses the Owner's existing
 * SerpApi connection on SEO-OPS; the key never reaches Desktop. Spends AT MOST ONE search:
 *   1. readiness before + Quick Audit plan (dry run: free, reads searches left);
 *   2. only with MR_SMOKE_RUN=1 and a plan of exactly 1 request: one Quick Audit run;
 *   3. readiness after, evidence in the audit state, Desktop restarted on the same profile copy → evidence still there.
 * No AI re-audit, no research run, no approval. The research session is only read.
 *
 * Usage: PW_OWNER_PROFILE=<profile> MR_SMOKE_REF=<session_ref> [MR_SMOKE_QUERY=...] [MR_SMOKE_RUN=1]
 *        node test/e2e/electron-market-research-serp-smoke-prod.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth', 'market-research'];
const REF = process.env.MR_SMOKE_REF;
const RUN = process.env.MR_SMOKE_RUN === '1';

(async () => {
  if (!REF) throw new Error('MR_SMOKE_REF is required');
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'mr-serp-smoke-prod'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-serp-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const R = { started_at: new Date().toISOString(), session_ref: REF, run_requested: RUN, steps: {} };
  const log = (k, v) => { R.steps[k] = v; console.log(k, JSON.stringify(v).slice(0, 900)); };
  const launch = () => electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  let app = await launch();
  let page;
  const call = (fn, arg) => page.evaluate(fn, arg);
  const ok = (r, what) => { if (!r || !r.ok) throw new Error(`${what}: ${r && r.error ? r.error.message : 'no response'}`); return r.data; };
  try {
    page = await app.firstWindow();
    await page.setViewportSize({ width: 1500, height: 950 }).catch(() => {});
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    const sess = ok(await call((r) => window.agent.marketResearch.session(r), REF), 'session');
    const siteId = (sess.session.cluster && sess.session.cluster.site_ids || [])[0];
    const before = { status: sess.session.status, attempt: sess.session.attempt, result_hash: require('node:crypto').createHash('sha256').update(JSON.stringify(sess.result || null)).digest('hex').slice(0, 16) };
    log('session_before', { ...before, cluster: sess.session.cluster && sess.session.cluster.name, site_id: siteId, market: sess.session.research_market });

    const t0 = ok(await call((a) => window.agent.marketResearch.tools(a.s, a.r), { s: siteId, r: REF }), 'tools');
    const serp0 = t0.items.find((i) => i.key === 'serp_snapshot');
    log('readiness_before', { serp: { state: serp0.state, tool_verified: serp0.tool_verified, coverage: serp0.coverage.level, affected: serp0.affected, connections: serp0.connections }, new_connections: t0.new_connections, tools_error: t0.tools_error, requirements_unknown: t0.requirements_unknown, session_error: t0.session_error, suggested: t0.quick_audit.suggested, defaults: t0.quick_audit.defaults, blocked: Object.keys(t0.blocked) });
    const query = process.env.MR_SMOKE_QUERY || t0.quick_audit.suggested[0];
    if (!query) throw new Error('no query (set MR_SMOKE_QUERY)');
    const opts = { queries: [query], ...t0.quick_audit.defaults };

    const plan = ok(await call((a) => window.agent.marketResearch.quickAuditPlan(a.r, a.o), { r: REF, o: opts }), 'plan');
    log('plan', plan);
    if (plan.plan.requests !== 1) throw new Error(`plan is not exactly one search: ${plan.plan.requests}`);
    if (!RUN) {
      // Free diagnostics: repeated readiness reads (no search).
      if (process.env.MR_SMOKE_DIAG === '1') for (let i = 0; i < 3; i++) { const t = Date.now(); const x = await call((a) => window.agent.marketResearch.tools(a.s, a.r), { s: siteId, r: REF }); log(`diag_${i}`, { ok: x.ok, ms: Date.now() - t, error: x.ok ? null : x.error, blocked: x.ok ? Object.keys(x.data.blocked).length : null, tools_error: x.ok ? x.data.tools_error : null, session_error: x.ok ? x.data.session_error : null }); }
      R.stopped = 'plan only (MR_SMOKE_RUN != 1)'; return;
    }

    // ---- the one real search ----
    const res = ok(await call((a) => window.agent.marketResearch.quickAudit(a.r, a.o), { r: REF, o: opts }), 'quickAudit');
    const qa = res.quick_audit;
    const ev = res.evidence[0] || null;
    log('quick_audit', { ...qa, evidence_refs: res.evidence.map((e) => e.ref) });
    if (ev) {
      const feats = Object.entries(ev.features || {});
      log('evidence', {
        ref: ev.ref, query: ev.query, config: ev.config, retrieved_at: ev.retrieved_at, provenance: ev.provenance, search_information: ev.search_information,
        organic_count: (ev.organic || []).length, organic_top: (ev.organic || []).slice(0, 10).map((o) => ({ position: o.position, domain: o.domain, title: o.title })),
        features_present: feats.filter(([, f]) => f.status === 'present').map(([k, f]) => ({ key: k, count: f.count, sample: (f.sample || []).slice(0, 2) })),
        features_not_observed: feats.filter(([, f]) => f.status === 'not_observed').map(([k]) => k), present_unparsed: ev.present_unparsed,
      });
    }
    const t1 = ok(await call((a) => window.agent.marketResearch.tools(a.s, a.r), { s: siteId, r: REF }), 'tools after');
    const serp1 = t1.items.find((i) => i.key === 'serp_snapshot');
    log('readiness_after', { serp: { state: serp1.state, tool_verified: serp1.tool_verified, coverage: serp1.coverage, detail: serp1.detail }, sufficiency: t1.sufficiency, still_blocked: Object.keys(t1.blocked), tools_error: t1.tools_error, requirements_unknown: t1.requirements_unknown, session_error: t1.session_error });
    fs.writeFileSync(path.join(outDir, 'serp-evidence.json'), JSON.stringify({ quick_audit: qa, evidence: res.evidence }, null, 2));

    // UI: readiness bar and the Quick Audit evidence as the Owner sees them.
    await page.locator('[data-scope="site"]').selectOption(String(siteId)).catch(() => {});
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="settings"]').click();
    await page.locator('[data-prepare-step="market-research"]').click();
    await page.locator('[data-mr-toolbar="1"]').waitFor({ timeout: 90000 });
    await page.locator('[data-mr-tool="serp_snapshot"]').click();
    await page.locator('[data-mr-tool-detail="serp_snapshot"]').waitFor({ timeout: 10000 });
    await page.locator('[data-mr-toolbar="1"]').screenshot({ path: path.join(outDir, 'S01-toolbar-after.png') });

    // Persistence: restart Desktop on the same profile copy and read the evidence back.
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.locator('.who .pill-ok').waitFor({ timeout: 180000 });
    const st = ok(await call((r) => window.agent.marketResearch.auditState(r), REF), 'auditState after restart');
    const kept = st.serp.find((e) => ev && e.ref === ev.ref);
    const sess2 = ok(await call((r) => window.agent.marketResearch.session(r), REF), 'session after');
    const after = { status: sess2.session.status, attempt: sess2.session.attempt, result_hash: require('node:crypto').createHash('sha256').update(JSON.stringify(sess2.result || null)).digest('hex').slice(0, 16) };
    log('persistence', { evidence_kept_after_restart: !!kept, quick_audits: st.quick_audits.length, audits: st.audits.length, batches: st.batches.length, queue: st.queue.length, session_after: after, research_unchanged: JSON.stringify(before) === JSON.stringify(after) });
    const blob = JSON.stringify(R);
    R.no_secret_in_output = !/api_key=(?!\[redacted\])/.test(blob) && !/ext_agent_\S{8,}/.test(blob);
  } catch (e) {
    R.error = String(e && e.message).slice(0, 500);
    console.error(e);
  } finally {
    fs.writeFileSync(path.join(outDir, 'smoke-result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    // MR_SMOKE_KEEP=1 keeps the profile copy (its market-research/ folder holds the evidence) and prints its path.
    if (process.env.MR_SMOKE_KEEP === '1') console.log('PROFILE_COPY_KEPT', userData); else fs.rmSync(userData, { recursive: true, force: true });
  }
})();
