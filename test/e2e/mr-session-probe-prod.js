'use strict';
/*
 * READ-ONLY production probe: where is a Market Research session (status, cluster, snapshot) and what does each
 * website's overview return? Backend calls: overview, history, session (GET only). No research, no AI, no approval.
 * Runs on a throwaway copy of the sealed DEV profile (key #20).
 *
 * Usage: node test/e2e/mr-session-probe-prod.js <outFile.json> [sessionRef]
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const OWNER = process.env.PW_OWNER_PROFILE || path.join(os.homedir(), '.seo-ops-dev', 'desktop-profile');
const COPY = ['settings.json', 'seo-ops-key.bin', 'Local State', 'native-manager.sqlite', 'native-manager.sqlite-wal', 'native-manager.sqlite-shm', 'manager', 'skill-ecosystem', 'seo-data', 'provider-auth'];

(async () => {
  const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'mr-probe.json'));
  const ref = process.argv[3] || 'mr_01ma56p96qabz01mqv9s69re1g';
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-mrprobe-'));
  for (const f of COPY) if (fs.existsSync(path.join(OWNER, f))) fs.cpSync(path.join(OWNER, f), path.join(userData, f), { recursive: true });
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData } });
  const R = { at: new Date().toISOString(), ref, sites: {}, history: {}, session: null };
  try {
    const page = await app.firstWindow();
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    const call = (fn, ...a) => page.evaluate(fn, ...a);
    const sites = await call(async () => { const r = await window.agent.seoState(); return r.ok ? (r.data.sites || []).map((s) => ({ id: s.siteId, label: s.domain || null })) : []; });
    R.site_list = sites;
    for (const s of sites) {
      const t0 = Date.now();
      const r = await call((id) => window.agent.marketResearch.overview(id), s.id);
      R.sites[s.id] = r.ok ? { ms: Date.now() - t0, unbound: r.data.unbound, cluster: r.data.cluster ? { key: r.data.cluster.industry_context_key, sites: r.data.cluster.sites.map((x) => x.site_id), open_session: r.data.cluster.open_session, current_snapshot: r.data.cluster.current_snapshot && { ref: r.data.cluster.current_snapshot.snapshot_ref, version: r.data.cluster.current_snapshot.version, session_ref: r.data.cluster.current_snapshot.session_ref || null } } : null, notices: (r.data.notices || []).map((n) => n.kind) } : { ms: Date.now() - t0, error: r.error };
      const h = await call((id) => window.agent.marketResearch.history(id), s.id);
      R.history[s.id] = h.ok ? { snapshots: (h.data.snapshots || []).map((x) => ({ ref: x.snapshot_ref, v: x.version, session_ref: x.session_ref || null, superseded: x.superseded })), sessions: (h.data.sessions || []).map((x) => ({ ref: x.session_ref, status: x.status, attempt: x.attempt, trigger: x.trigger })) } : { error: h.error };
    }
    const s = await call((r) => window.agent.marketResearch.session(r), ref);
    R.session = s.ok ? { status: s.data.session.status, attempt: s.data.session.attempt, findings: Object.values((s.data.result && s.data.result.sections) || {}).reduce((n, x) => n + ((x && x.findings) || []).length, 0), claim_counts: s.data.result && s.data.result.claim_counts, snapshot: s.data.snapshot || null, actions: s.data.actions, keys: Object.keys(s.data), decisions: s.data.decisions, exports: s.data.exports, session_meta: s.data.session } : { error: s.error };
  } catch (e) { R.error = String(e && e.message); } finally {
    fs.writeFileSync(out, JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
    console.log('written', out);
  }
})();
