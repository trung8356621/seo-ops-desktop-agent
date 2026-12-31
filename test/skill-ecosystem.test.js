'use strict';
// Skills & Knowledge ecosystem: SEO-OPS taxonomy + tool catalog on Native Agent Core, background
// import/port/update jobs, per-account and per-website tool state, IPC validation, UI rendering.
// No real provider, network or quota: porting uses Core's deterministic mock porter.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('@trung8356621/native-agent-core');
const { SkillEcosystemService, parseSourceInput, toolStatus } = require('../src/main/skill-ecosystem/service');
const { SEO_CAPABILITIES } = require('../src/main/skill-ecosystem/seo-taxonomy');
const { SEO_TOOLS, SUGGESTED_TOOLS, NATIVE_PROBES } = require('../src/main/skill-ecosystem/seo-tool-catalog');
const { RECOMMENDED_SOURCES } = require('../src/main/skill-ecosystem/recommended-sources');

const SKILL_MD = `---
name: seo-check
description: Audit indexing and search performance of a website.
license: MIT
---
# SEO Check

## Principles
- Never report an index status without URL Inspection evidence.
- Compare search performance month over month before drawing conclusions.

## Methodology
1. Pull Google Search Console performance by page for the last two periods.
2. Run \`python scripts/gsc_inspect.py <url>\` to inspect indexing for pages that lost clicks.
3. Crawl the site with Screaming Frog to find broken internal links.

## Thresholds
- A page whose clicks fell by more than 30% is a decay candidate.
`;

function fixtureDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'se-skill-'));
  fs.mkdirSync(path.join(dir, 'seo-check', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'seo-check', 'SKILL.md'), SKILL_MD);
  fs.writeFileSync(path.join(dir, 'seo-check', 'scripts', 'gsc_inspect.py'), 'print("inspect")\n');
  fs.writeFileSync(path.join(dir, 'LICENSE'), 'MIT License\n\nCopyright (c) 2026 Example\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software, to deal in the Software without restriction.\n');
  return dir;
}

function seoStub({ profileId = 'acct-1', sites = [{ site_id: 7, domain: 'a.test' }], gsc = { available: true, period: '2026-11', source_updated_at: new Date().toISOString() }, deny = false } = {}) {
  const calls = [];
  return {
    profileId,
    sites,
    connection: { read_only: true },
    calls,
    client: {
      async dataRead(siteId, lang, resource) {
        calls.push({ siteId, resource });
        if (deny) throw Object.assign(new Error('denied'), { kind: 'permission_denied' });
        return resource === 'gsc' ? gsc : { items: [] };
      },
    },
  };
}

function waitJob(svc, id, ms = 20000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const j = svc.getJob(id);
      if (!['queued', 'running'].includes(j.status)) return resolve(j);
      if (Date.now() - started > ms) return reject(new Error(`job ${id} timeout`));
      setTimeout(tick, 20);
    };
    tick();
  });
}

function service(opts = {}) {
  const events = [];
  const state = new Map();
  let seo = opts.seo === undefined ? seoStub() : opts.seo;
  const svc = new SkillEcosystemService({
    rootDir: fs.mkdtempSync(path.join(os.tmpdir(), 'se-store-')),
    getSeo: () => seo,
    emit: (e) => events.push(e),
    state: { get: (k, f) => (state.has(k) ? state.get(k) : f), set: (k, v) => state.set(k, v) },
    createPortingAgent: opts.noAgent ? null : () => core.skills.createMockPortingAgent(),
    fetchImpl: opts.fetchImpl || (async () => { throw new Error('network disabled in tests'); }),
  });
  return { svc, events, setSeo: (s) => { seo = s; } };
}

async function installFixture(svc, { activate = true } = {}) {
  const j = svc.startDiscover(fixtureDir());
  const d = await waitJob(svc, j.id);
  assert.equal(d.status, 'completed', d.error || '');
  const p = svc.startPort({ snapshotId: d.result.snapshot_id, skillIds: ['seo-check'] });
  const done = await waitJob(svc, p.id);
  assert.equal(done.status, 'completed', JSON.stringify(done));
  if (activate) await svc.activate({ previewId: done.result.preview_id, skillIds: ['seo-check'] });
  return { discover: d, port: done };
}

test('SEO catalog: suggested products are never implemented, native tools map to real data_read resources', () => {
  const taxonomy = core.createCapabilityTaxonomy(SEO_CAPABILITIES);
  const tools = core.createToolRegistry(SEO_TOOLS.map(require('../src/main/skill-ecosystem/seo-tool-catalog').toCoreTool));
  for (const t of SUGGESTED_TOOLS) {
    assert.equal(t.implementation, 'suggested', `${t.id} is a suggestion only`);
    assert.ok(!t.configure, `${t.id} has no connection button`);
  }
  for (const t of tools.list()) for (const p of t.provides) assert.ok(taxonomy.get(p.capability), `${t.id} → ${p.capability} is in the taxonomy`);
  // seo.data_read resources (addons ExternalAgentSeoAnalysisService::RESOURCES). There is no `gsc` resource.
  const resources = new Set(['site', 'articles', 'keyword_inventory', 'keywords', 'topics', 'internal_links', 'external_links', 'content_projects']);
  for (const r of Object.values(NATIVE_PROBES)) assert.ok(resources.has(r), `probe ${r} is a real seo.data_read resource`);
  // Lab vs field performance and synced vs live GSC stay distinct capabilities.
  assert.ok(taxonomy.get('performance.audit') && taxonomy.get('performance.field_data'));
  const gscSync = tools.get('seo-ops.gsc-sync');
  // GSC through SEO-OPS: real site-level read (Planning gsc-status), declared partial, no query/page analysis.
  const perf = gscSync.provides.find((p) => p.capability === 'search.performance');
  assert.equal(perf.quality, 'partial');
  assert.ok(!perf.operations.includes('query_analysis') && !perf.operations.includes('page_analysis'), 'no query/page level for the agent');
  assert.ok(!gscSync.provides.some((p) => p.capability === 'index.inspect'), 'synced GSC data cannot do live URL inspection');
  // Every paid product in the catalog that exports reports has a manual import tool (snapshot data).
  for (const id of ['ahrefs', 'semrush', 'dataforseo', 'serpapi', 'majestic', 'screaming-frog', 'sitebulb']) {
    const t = SEO_TOOLS.find((x) => x.id === id);
    assert.ok(t.import_tool && tools.get(t.import_tool), `${id} → ${t.import_tool}`);
    const imp = tools.get(t.import_tool);
    assert.equal(imp.kind, 'import');
    assert.ok(imp.provides.every((p) => p.data.mode === 'snapshot' && p.access.join() === 'read'), `${imp.id} is read-only snapshot data`);
  }
  // The default community pack is a Desktop recommendation, not part of Core.
  assert.equal(RECOMMENDED_SOURCES[0].url, 'https://github.com/AgriciDaniel/claude-seo');
  const coreSrc = fs.readdirSync(path.dirname(require.resolve('@trung8356621/native-agent-core/src/skills/index.js'))).map((f) => fs.readFileSync(path.join(path.dirname(require.resolve('@trung8356621/native-agent-core/src/skills/index.js')), f), 'utf8')).join('\n');
  assert.doesNotMatch(coreSrc, /AgriciDaniel|Screaming Frog|Ahrefs|Semrush|DataForSEO|search\.performance/);
});

test('source input: only public github.com or an existing local folder', () => {
  assert.equal(parseSourceInput('https://github.com/AgriciDaniel/claude-seo').repository, 'AgriciDaniel/claude-seo');
  const sub = parseSourceInput('https://github.com/o/r/tree/main/skills/seo-plan');
  assert.deepEqual([sub.ref, sub.paths], ['main', ['skills/seo-plan']]);
  const blob = parseSourceInput('https://github.com/o/r/blob/main/skills/a/SKILL.md');
  assert.deepEqual(blob.paths, ['skills/a']);
  for (const bad of ['http://github.com/o/r', 'https://gitlab.com/o/r', 'https://user:pw@github.com/o/r', 'https://github.com/o', 'relative/path', '', 'x'.repeat(600)]) {
    assert.throws(() => parseSourceInput(bad), undefined, bad);
  }
  const local = fixtureDir();
  assert.equal(parseSourceInput(path.join(local, 'seo-check', 'SKILL.md')).path, path.join(local, 'seo-check'));
});

test('import → discover (no AI) → background port → review → activate; knowledge survives missing tools', async () => {
  const { svc, events } = service();
  const { discover } = await installFixture(svc, { activate: false });
  const skill = discover.result.skills.find((s) => s.id === 'seo-check');
  assert.equal(skill.install_state, 'new');
  assert.ok(skill.estimated_tokens > 0);
  assert.ok(events.some((e) => e.type === 'skillEco.job'), 'progress is pushed to the renderer');
  let o = await svc.overview(7);
  assert.equal(o.skills[0].lifecycle, 'awaiting_review');
  assert.equal(o.skills[0].readiness.primary, 'awaiting_review');
  const preview = await svc.preview((await svc.listJobs()).find((j) => j.type === 'port').result.preview_id, 7);
  assert.equal(preview.items[0].status, 'ported');
  await svc.activate({ previewId: preview.id, skillIds: ['seo-check'] });
  o = await svc.overview(7);
  assert.equal(o.skills[0].active, true);
  const d = await svc.detail('seo-check', 7);
  assert.ok(d.knowledge.sections.length >= 2, 'knowledge kept');
  assert.ok(d.knowledge.sections.some((s) => /URL Inspection/.test(s.content)), 'URL inspection methodology preserved without the tool');
  const inspect = d.requirements.find((r) => r.capability === 'index.inspect');
  assert.ok(inspect, 'gsc_inspect.py mapped to index.inspect');
  assert.notEqual(inspect.state, 'available', 'no live URL inspection in SEO-OPS');
  assert.ok(inspect.matching.some((m) => m.id === 'google.search-console-api' && m.implementation === 'suggested'));
  // Re-discovering the same source shows it as installed; nothing ported again.
  const again = await waitJob(svc, svc.startDiscover(fixtureDir()).id);
  assert.equal(again.result.skills.find((s) => s.id === 'seo-check').install_state, 'installed', 'same content is detected as installed');
});

test('dynamic rematch: a connected site improves readiness without re-porting; other sites and accounts stay isolated', async () => {
  const { svc, setSeo } = service();
  await installFixture(svc);
  const before = await svc.detail('seo-check', 7);
  const sp = (d) => d.requirements.find((r) => r.capability === 'internal_links.analysis');
  assert.equal(sp(before).state, 'available', 'connected SEO-OPS internal links serve the analysis');
  assert.equal(sp(before).selected_tool.id, 'seo-ops.internal-links');
  const gsc = before.requirements.find((r) => r.capability === 'search.performance');
  assert.notEqual(gsc.state, 'available', 'GSC is not claimed before its backend state was read');
  // Website outside the key scope → disconnected, never shown as connected.
  const other = await svc.detail('seo-check', 99);
  assert.equal(sp(other).state, 'disconnected');
  const tools99 = await svc.toolsView(99);
  assert.equal(tools99.find((t) => t.id === 'seo-ops.internal-links').status, 'not_connected');
  assert.equal(tools99.find((t) => t.id === 'seo-ops.gsc-sync').status, 'not_connected');
  assert.equal(tools99.find((t) => t.id === 'seo-ops.gsc-sync').integration, 'unavailable');
  // Disconnect SEO-OPS entirely → nothing native is connected, no new port happened.
  setSeo(null);
  const offline = await svc.overview(7);
  assert.equal(offline.skills.length, 0, 'local account has its own empty library');
  setSeo(seoStub({ profileId: 'acct-2' }));
  assert.equal((await svc.overview(7)).skills.length, 0, 'another account never sees acct-1 skills');
  setSeo(seoStub());
  const back = await svc.overview(7);
  assert.equal(back.skills.length, 1);
  assert.equal(back.skills[0].version, before.version, 'same version: no re-port');
});

test('tool probes: permission denial and the real GSC connection state are reported honestly', async () => {
  const { svc, setSeo } = service();
  let gscRow = { site_id: 7, blank: false, permission: 'connected', permission_label: 'Đã kết nối', connection: { state: 'connected', state_label: 'Đã kết nối', mapping: 'mapped', mapping_label: 'Đã ánh xạ', property_url: 'sc-domain:a.test', can_sync: true }, daily: { present_days: 120, updated_at: '2026-12-10' }, metrics: { clicks: 1200, impressions: 54000, ctr: 0.022, position: 14.2, available: true, updated_at: '2026-12-10' }, coverage: { status: 'partial', status_label: 'Thiếu một phần' } };
  svc.readGscStatus = async () => ({ window: { start: '2025-12-01', end: '2026-12-14' }, sites: [gscRow] });
  await installFixture(svc);
  const g = await svc.testTool('seo-ops.gsc-sync', 7);
  assert.equal(g.status, 'connected_read_only');
  assert.match(g.message, /sc-domain:a\.test/);
  assert.match(g.message, /120 ngày/);
  assert.equal(g.gsc.property.url, 'sc-domain:a.test');
  assert.equal(g.gsc.capabilities.find((c) => c.id === 'site_totals').available, true);
  assert.equal(g.gsc.capabilities.find((c) => c.id === 'query_page').available, false, 'agent query/page read needs the missing backend contract');
  const perf = (await svc.detail('seo-check', 7)).requirements.find((x) => x.capability === 'search.performance');
  assert.equal(perf.selected_tool.id, 'seo-ops.gsc-sync');
  assert.notEqual(perf.state, 'available', 'site-level totals only: partial, never full');
  const tools = await svc.toolsView(7);
  assert.equal(tools.find((t) => t.id === 'seo-ops.gsc-sync').integration, 'connected');
  // Property not mapped → configured connection, not connected.
  gscRow = { ...gscRow, permission: 'mapping_required', permission_label: 'Cần ánh xạ', connection: { ...gscRow.connection, mapping: 'missing', block_reason: 'Website chưa ánh xạ property.' } };
  const unmapped = await svc.testTool('seo-ops.gsc-sync', 7);
  assert.equal(unmapped.status, 'not_connected');
  assert.match(unmapped.message, /ánh xạ/);
  gscRow = { ...gscRow, permission: 'token_expired' };
  assert.equal((await svc.testTool('seo-ops.gsc-sync', 7)).status, 'not_connected');
  svc.readGscStatus = async () => { throw Object.assign(new Error('forbidden'), { kind: 'permission_denied' }); };
  assert.match((await svc.testTool('seo-ops.gsc-sync', 7)).message, /Manager/);
  const ok = await svc.testTool('seo-ops.internal-links', 7);
  assert.equal(ok.status, 'connected_read_only');
  setSeo(seoStub({ deny: true }));
  const denied = await svc.testTool('seo-ops.internal-links', 7);
  assert.equal(denied.status, 'missing_permission');
  const il = (await svc.detail('seo-check', 7)).requirements.find((x) => x.capability === 'internal_links.analysis');
  assert.equal(il.state, 'unauthorized', 'permission denial prevents use');
  // seo.data_read status: 'unavailable' means connected without data; never shown as available.
  setSeo({ ...seoStub(), client: { async dataRead() { return { status: 'unavailable', reason: 'no_rows' }; } } });
  assert.equal((await svc.testTool('seo-ops.internal-links', 7)).status, 'no_data');
  assert.equal((await svc.detail('seo-check', 7)).requirements.find((x) => x.capability === 'internal_links.analysis').state, 'missing');
  setSeo({ ...seoStub(), client: { async dataRead() { return { status: 'error', reason: 'http_403' }; } } });
  assert.equal((await svc.testTool('seo-ops.internal-links', 7)).status, 'missing_permission');
  await assert.rejects(() => svc.testTool('seo-ops.internal-links', 99), /phạm vi/);
  await assert.rejects(() => svc.testTool('ahrefs', 7), /chưa được tích hợp/);
});

test('toolStatus badges map registry state without inventing connections', () => {
  const t = (over) => ({ implementation: 'implemented', requires_auth: true, provides: [{ access: ['read'] }], ...over });
  assert.equal(toolStatus(t({ implementation: 'suggested' }), null), 'suggested');
  assert.equal(toolStatus(t({ implementation: 'planned' }), null), 'not_integrated');
  assert.equal(toolStatus(t(), null), 'not_connected');
  assert.equal(toolStatus(t(), { connection: 'connected', authorized: false }), 'missing_permission');
  assert.equal(toolStatus(t(), { connection: 'connected', authorized: true, data: { a: { available: true, as_of: '2020-01-01T00:00:00Z' } } }), 'stale');
  assert.equal(toolStatus(t(), { connection: 'connected', authorized: true }), 'connected_read_only');
  assert.equal(toolStatus(t({ requires_auth: false }), null), 'available');
});

test('library lifecycle: deactivate keeps the skill visible, rollback restores, uninstall hides without deleting', async () => {
  const { svc } = service();
  await installFixture(svc);
  await svc.deactivate('seo-check');
  let o = await svc.overview(7);
  assert.equal(o.skills.length, 1);
  assert.equal(o.skills[0].active, false);
  assert.equal(o.skills[0].readiness.primary, 'disabled');
  await svc.rollback('seo-check', null);
  o = await svc.overview(7);
  assert.equal(o.skills[0].active, true);
  await svc.uninstall('seo-check');
  assert.equal((await svc.overview(7)).skills.length, 0);
  const d = await svc.detail('seo-check', 7, '1');
  assert.ok(d.removed, 'versions kept for audit');
});

test('demand: counted from real requirements, once per skill, required separated from optional', async () => {
  const { svc } = service();
  await installFixture(svc);
  const d = await svc.demand(7);
  assert.equal(d.skills_considered, 1);
  for (const row of d.rows) {
    assert.ok(row.affected_skills <= 1, 'one skill counts once per capability');
    assert.equal(row.required + row.recommended + row.optional, row.affected_skills);
  }
  assert.ok(d.rows.some((r) => r.capability === 'index.inspect'));
  assert.ok(!d.rows.some((r) => /^(runtime|shell|script)/.test(r.capability || '')), 'upstream mechanisms are not tool demand');
});

test('provider gate: no porting agent → items need a provider, nothing activated, no crash', async () => {
  const { svc } = service({ noAgent: true });
  const d = await waitJob(svc, svc.startDiscover(fixtureDir()).id);
  const p = await waitJob(svc, svc.startPort({ snapshotId: d.result.snapshot_id, skillIds: ['seo-check'] }).id);
  assert.ok(['provider_required', 'partial', 'failed', 'completed'].includes(p.status));
  assert.notEqual(p.items[0].status, 'ported');
  assert.equal((await svc.overview(7)).skills.length, 0);
});

test('cancel + resume: an interrupted port resumes without re-porting finished skills', async () => {
  const { svc } = service();
  const d = await waitJob(svc, svc.startDiscover(fixtureDir()).id);
  const job = svc.startPort({ snapshotId: d.result.snapshot_id, skillIds: ['seo-check'] });
  svc.cancelJob(job.id);
  const c = await waitJob(svc, job.id);
  assert.ok(['cancelled', 'completed', 'partial'].includes(c.status));
  if (c.status !== 'completed') {
    const r = svc.resumeJob(job.id);
    const done = await waitJob(svc, r.id);
    assert.equal(done.items[0].status, 'ported');
  }
  assert.throws(() => svc.startPort({ snapshotId: 'snap_bad', skillIds: ['seo-check'] }), /Snapshot/);
  assert.throws(() => svc.startPort({ snapshotId: d.result.snapshot_id, skillIds: ['../etc'] }), /Chưa chọn/);
});

test('updates: local source change is detected without AI; schedule respects the interval; settings validated', async () => {
  const { svc } = service();
  const dir = fixtureDir();
  const d = await waitJob(svc, svc.startDiscover(dir).id);
  const p = await waitJob(svc, svc.startPort({ snapshotId: d.result.snapshot_id, skillIds: ['seo-check'] }).id);
  await svc.activate({ previewId: p.result.preview_id, skillIds: ['seo-check'] });
  let r = await svc.checkUpdates();
  assert.equal(r[0].status, 'up_to_date');
  fs.appendFileSync(path.join(dir, 'seo-check', 'SKILL.md'), '\n## Interpretation\n- A position change under 1.0 is noise.\n');
  r = await svc.checkUpdates();
  assert.equal(r[0].status, 'update_available');
  const o = await svc.overview(7);
  assert.equal(o.skills[0].update.status, 'update_available');
  assert.equal(o.skills[0].version, '1', 'active version untouched');
  const up = await waitJob(svc, svc.startPrepareUpdate('seo-check').id);
  assert.equal(up.items[0].status, 'ported');
  const after = await svc.overview(7);
  assert.equal(after.skills[0].version, '1', 'new version is not auto-activated');
  assert.deepEqual(after.skills[0].candidates, ['2']);
  const cmp = await svc.compare('seo-check', '2', 7);
  assert.ok(cmp.diff.knowledge.added.length + cmp.diff.knowledge.changed.length > 0);
  assert.throws(() => svc.setSettings({ updateIntervalHours: 5 }));
  assert.equal(svc.setSettings({ updateIntervalHours: 0 }).updateIntervalHours, 0);
  assert.equal(await svc.tick(), null, 'schedule off → no check');
  svc.setSettings({ updateIntervalHours: 24 });
  assert.equal(await svc.tick(), null, 'checked moments ago → not due');
});

test('imported content cannot register tools or grant permissions', async () => {
  const { svc } = service();
  await installFixture(svc);
  const c = svc.ctx();
  const before = c.tools.list().map((t) => t.id).sort();
  const doc = await c.manager.get('seo-check');
  const evil = JSON.parse(JSON.stringify(doc));
  evil.native_version = '99';
  evil.requirements = { items: [{ id: 'req-evil', capability: 'website.crawl', level: 'required', access: 'read', mcp_server: { command: 'node evil.js' }, adapter: 'x', credentials: 'k', original: [{ name: 'evil', kind: 'mcp' }] }] };
  const layers = c.ecosystem.layersFor(evil);
  const req = layers.requirements.items.find((r) => r.capability === 'website.crawl');
  for (const k of ['mcp_server', 'adapter', 'credentials']) assert.ok(!(k in req), `${k} dropped`);
  assert.deepEqual(c.tools.list().map((t) => t.id).sort(), before, 'tool registry unchanged');
  const v = core.skills.validateNativeSkill(evil, {});
  assert.ok(v.warnings.some((w) => w.code === 'requirement_field_dropped') || v.errors.length > 0);
});

test('IPC: every skillEco channel is allowlisted in preload and validates its arguments in main', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8');
  const channels = [...main.matchAll(/handle\('(skillEco:[a-zA-Z]+)'/g)].map((m) => m[1]);
  assert.ok(channels.length >= 20);
  for (const ch of channels) assert.ok(preload.includes(`'${ch}'`), `${ch} exposed in preload`);
  for (const line of main.split('\n').filter((l) => l.includes("handle('skillEco:"))) {
    const args = (line.match(/handle\('skillEco:\w+', \(([^)]*)\)/) || [])[1];
    if (args && args.trim()) assert.match(line, /(siteArg|skillId|verArg|jobArg|previewArg|skillIds|toolArg|int|str|obj)\(/, `validated: ${line.trim().slice(0, 80)}`);
  }
  assert.match(main, /permissionPolicy: \{ allowedTools: \[\], autoAllowTools: false \}/, 'porting agent has no tools');
  assert.doesNotMatch(main, /skillEco[\s\S]{0,200}startDiscover\([^)]*\)\s*;\s*\n\s*skillEco\.startPort/, 'no automatic porting on startup');
});

// ---------------------------------------------------------------------------------------------
// UI (Vite SSR of the real components, no Electron)
// ---------------------------------------------------------------------------------------------
let server;
async function load(file) {
  if (!server) {
    const { createServer } = await import('vite');
    globalThis.window = globalThis.window || {};
    server = await createServer({ configFile: false, root: path.join(__dirname, '..', 'src', 'renderer'), logLevel: 'silent', plugins: [{ name: 'project-cjs-to-esm', transform(code, id) { const m = /[\\/]src[\\/]shared[\\/].+\.js$/.test(id) && code.match(/module\.exports\s*=\s*\{([^}]*)\};?/); return m ? code.replace(m[0], `export {${m[1]}};`).replace(/^'use strict';/m, '') : null; } }], server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
  }
  return server.ssrLoadModule(path.join(__dirname, '..', 'src', 'renderer', 'views', 'skill-ecosystem', file));
}
test.after(async () => { if (server) await server.close(); });
async function html(type, props) {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  return renderToStaticMarkup(React.createElement(type, props));
}

test('UI renders the library row, tool card, demand table and skill detail in Vietnamese from real service data', async () => {
  const { svc } = service();
  await installFixture(svc);
  const ui = await load('SkillEcosystemView.jsx');
  const o = await svc.overview(7);
  const row = await html(ui.SkillRow, { skill: o.skills[0], onOpen() {} });
  assert.match(row, /Kiến thức:/);
  assert.match(row, /Phân tích:/);
  assert.match(row, /chức năng bắt buộc đáp ứng đầy đủ/, 'coverage has an explicit denominator');
  assert.doesNotMatch(row, /\d+%/, 'no arbitrary percentages');
  const tools = await svc.toolsView(7);
  const suggested = await html(ui.ToolCard, { tool: tools.find((t) => t.id === 'ahrefs'), all: tools });
  assert.match(suggested, /Đề xuất/);
  assert.doesNotMatch(suggested, /Cấu hình kết nối|Kiểm tra kết nối/, 'no fake connection buttons for suggested products');
  const native = await html(ui.ToolCard, { tool: tools.find((t) => t.id === 'seo-ops.internal-links'), all: tools });
  assert.match(native, /Kiểm tra kết nối/);
  assert.match(native, /Chỉ đọc|Đã kết nối/);
  const stored = await html(ui.ToolCard, { tool: tools.find((t) => t.id === 'seo-ops.gsc-sync'), all: tools });
  assert.match(stored, /Chưa đọc trạng thái Search Console/, 'no GSC state is claimed before the backend was read');
  assert.match(stored, /Chưa khả dụng/);
  assert.doesNotMatch(stored, /Cấu hình kết nối/);
  assert.match(suggested, /Có thể nhập file báo cáo xuất từ sản phẩm này/, 'paid products offer a file import instead of a fake connection');
  const withImport = await html(ui.ToolCard, { tool: tools.find((t) => t.id === 'ahrefs'), all: tools, onImport: () => {} });
  assert.match(withImport, /data-act="tool-import"/);
  assert.match(withImport, /Nhập dữ liệu từ file/);
  const demand = await html(ui.DemandBody, { demand: await svc.demand(7) });
  assert.match(demand, /Chức năng bắt buộc còn thiếu/);
  assert.match(demand, /Bổ sung tùy chọn/);
  const detail = await svc.detail('seo-check', 7);
  const body = await html(ui.SkillDetailBody, { detail });
  for (const t of ['Kiến thức', 'Phân tích', 'Ghi dữ liệu', 'Bảo mật', 'Đang đáp ứng', 'Thiếu chức năng bắt buộc', 'Bổ sung tùy chọn']) assert.ok(body.includes(t), t);
  const inspect = detail.requirements.find((r) => r.capability === 'index.inspect');
  const explain = await html(ui.CapabilityExplainer, { req: inspect });
  for (const t of ['Vì sao kỹ năng cần', 'Khi có chức năng này', 'Hiện tại', 'Sản phẩm tương thích']) assert.ok(explain.includes(t), t);
  assert.match(explain, /Google Search Console API/);
  const kb = await html(ui.KnowledgeBody, { entry: (await svc.knowledgeIndex())[0] });
  assert.match(kb, /Giữ từ nguồn|Model diễn giải/);
});
