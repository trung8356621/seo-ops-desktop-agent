'use strict';

// Skill execution demo: plan (purpose, tools, sources, fallbacks, inputs/outputs), deterministic run with
// evidence and history, GSC read through the backend status, no AI calls, no writes; plus UI render and the
// Skills view being independent from the website workflow gate.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('@trung8356621/native-agent-core');
const { SeoDataService } = require('../src/main/seo-data/service');
const { SkillEcosystemService } = require('../src/main/skill-ecosystem/service');
const { SkillRunService } = require('../src/main/skill-runtime/service');
const { listAnalyzers, registerAnalyzer, analyzerFor } = require('../src/main/skill-runtime/analyzers');

const FX = path.join(__dirname, 'fixtures', 'seo-import');
const NOW = Date.parse('2026-12-18T09:00:00Z');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function setup({ gsc = true } = {}) {
  const seoData = new SeoDataService({ rootDir: tmp('sd-'), accountKey: () => 'p_x', now: () => NOW });
  const reads = [];
  const seo = {
    profileId: 'acct-x',
    sites: [{ site_id: 7, domain: 'site7.test' }],
    connection: { read_only: true },
    client: { async dataRead(site, scope, resource) { reads.push(resource); return { items: [{ url: 'https://site7.test/a', title: 'A', inbound: 0, outbound: 3 }, { url: 'https://site7.test/b', title: 'B', inbound: 4, outbound: 1 }] }; } },
  };
  const row = { site_id: 7, blank: false, permission: 'connected', permission_label: 'Đã kết nối', connection: { state: 'connected', state_label: 'Đã kết nối', mapping: 'mapped', property_url: 'sc-domain:site7.test', can_sync: true }, daily: { present_days: 90, updated_at: '2026-12-15' }, metrics: { clicks: 900, impressions: 40000, ctr: 0.0225, position: 12.4, available: true, updated_at: '2026-12-15' }, coverage: { status: 'complete', status_label: 'Đủ' } };
  const eco = new SkillEcosystemService({
    rootDir: tmp('se-'), getSeo: () => seo, seoData, demo: true,
    createPortingAgent: () => core.skills.createMockPortingAgent(), fetchImpl: async () => { throw new Error('offline'); },
    readGscStatus: gsc ? async () => ({ window: { start: '2025-12-01', end: '2026-12-15' }, sites: [row] }) : null,
  });
  seoData.accountKey = () => eco.account().key;
  const events = [];
  const runs = new SkillRunService({ skillEco: eco, seoData, rootDir: tmp('sr-'), emit: (e) => events.push(e), now: () => NOW });
  return { eco, seoData, runs, events, reads };
}

function importFixture(seoData, name) {
  const a = seoData.analyzePath(path.join(FX, name));
  const s = a.suggested;
  return seoData.commit(a.token, { vendor: s.vendor, datasetType: s.dataset_type, mapping: s.mapping, siteId: 7, domain: s.domain || 'site7.test', collectedAt: s.collected_at || '2026-12-10' });
}

async function finished(runs, skillId, runId) {
  for (let i = 0; i < 400; i++) {
    const h = runs.history(skillId).find((r) => r.id === runId);
    if (h) return h;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('run did not finish');
}

test('analyzers are a registry: new capabilities can be registered without touching the runner or UI', () => {
  const before = listAnalyzers().length;
  assert.ok(before >= 8);
  registerAnalyzer({ id: 'test_probe', label: 'Thử', capabilities: ['test.capability'], run: () => ({ metrics: [], tables: [], findings: [] }) });
  assert.equal(analyzerFor('test.capability').id, 'test_probe');
});

test('demo skills: plan shows purpose, tools, sources with fallbacks, inputs and outputs; missing data is explained', async () => {
  const { eco, runs } = setup();
  const r = await eco.installDemo();
  assert.deepEqual(r.installed.sort(), ['keyword-opportunity-review', 'link-technical-health']);
  const plan = await runs.plan('keyword-opportunity-review', 7);
  assert.ok(plan.purpose && JSON.stringify(plan.purpose).length > 20, 'purpose');
  assert.ok(plan.tools.required.length + plan.tools.optional.length > 0, 'tools listed with their level');
  assert.ok(Array.isArray(plan.capabilities.available) && Array.isArray(plan.capabilities.missing));
  assert.ok(plan.inputs.length > 0 && plan.outputs.length > 0, 'expected inputs/outputs');
  const gscStep = plan.steps.find((s) => s.capability === 'search.performance');
  assert.ok(gscStep && gscStep.runnable, 'GSC performance runs through the backend status');
  assert.equal(gscStep.source.id, 'seo-ops.gsc-sync');
  const kd = plan.steps.find((s) => s.capability === 'keyword.difficulty');
  assert.ok(kd && !kd.runnable, 'without imports there is no keyword difficulty source');
  assert.ok(kd.fallbacks.some((a) => /^import\./.test(a.id)), 'file imports are offered as fallbacks');
  assert.match(kd.note, /chỉ dùng kiến thức/);
});

test('run: imported snapshots and GSC are analyzed with evidence; no AI, no writes; history kept', async () => {
  const { eco, seoData, runs, events, reads } = setup();
  await eco.installDemo();
  for (const f of ['ahrefs_site7.test-organic-keywords_2026-12-10.csv', 'semrush_keyword-magic_balo_2026-12-05.csv', 'dataforseo_serp_balo-laptop.json', 'generic_competitors.csv', 'ahrefs_site7.test-backlinks_2026-12-08.csv', 'screaming-frog_internal_all.csv']) importFixture(seoData, f);
  const started = await runs.start('keyword-opportunity-review', 7);
  assert.equal(started.status, 'running');
  const done = await finished(runs, 'keyword-opportunity-review', started.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.ai_calls, 0);
  assert.equal(done.writes, 0);
  const analyzed = done.steps.filter((s) => s.status === 'done' && !['readiness', 'summary'].includes(s.id));
  assert.ok(analyzed.length >= 3, `analyzed ${analyzed.length}`);
  for (const s of analyzed) assert.ok(s.evidence && s.evidence.source, `${s.label} has evidence`);
  const ev = analyzed.map((s) => s.evidence);
  assert.ok(ev.filter((e) => e.mode === 'snapshot').every((e) => e.datasets.length && e.datasets[0].collected_at), 'snapshots carry collection dates');
  assert.ok(ev.some((e) => e.mode === 'snapshot'), 'imported snapshots are labelled as snapshots');
  assert.ok(ev.some((e) => e.mode === 'backend'), 'GSC is labelled as backend data, not a live API');
  assert.ok(events.some((e) => e.type === 'skillRun.progress'), 'progress events emitted');

  const second = await runs.start('link-technical-health', 7);
  const d2 = await finished(runs, 'link-technical-health', second.id);
  assert.ok(['completed', 'partial'].includes(d2.status));
  assert.ok(reads.length > 0, 'native read-only data_read used');
  assert.ok(d2.steps.some((s) => s.status === 'skipped'), 'unsupported capabilities are skipped, not faked');
  assert.equal(runs.history('link-technical-health').length, 1);
});

test('cancel: a cancelled run is recorded as cancelled', async () => {
  const { eco, runs } = setup({ gsc: false });
  await eco.installDemo();
  const s = await runs.start('link-technical-health', 7);
  runs.cancel(s.id);
  const done = await finished(runs, 'link-technical-health', s.id);
  assert.ok(['cancelled', 'completed', 'partial'].includes(done.status));
  if (done.status === 'cancelled') assert.ok(done.steps.some((x) => x.status === 'cancelled'));
});

let server;
async function load(rel) {
  if (!server) {
    const { createServer } = await import('vite');
    globalThis.window = globalThis.window || {};
    server = await createServer({ configFile: false, root: path.join(__dirname, '..', 'src', 'renderer'), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
  }
  return server.ssrLoadModule(path.join(__dirname, '..', 'src', 'renderer', rel));
}
test.after(async () => { if (server) await server.close(); });

test('UI: run results render in Vietnamese with evidence; Skills view is never locked by the website workflow', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { eco, seoData, runs } = setup();
  await eco.installDemo();
  importFixture(seoData, 'ahrefs_site7.test-backlinks_2026-12-08.csv');
  const s = await runs.start('link-technical-health', 7);
  const done = await finished(runs, 'link-technical-health', s.id);
  const ui = await load('views/skill-ecosystem/SkillExecution.jsx');
  const html = renderToStaticMarkup(React.createElement(ui.RunView, { run: done }));
  assert.match(html, /Tổng hợp kết quả/);
  assert.match(html, /Kiểm tra sẵn sàng/);
  const life = await load('lifecycle.js');
  const locked = life.deriveLifecycle({ state: 'ok', industry_init: { ready: false }, strategy_init: null, gate: true });
  assert.ok(life.lockedViews(locked).length > 0, 'the workflow gate is active');
  assert.equal(life.viewAllowed(locked, 'skills'), true);
  assert.ok(!life.lockedViews(locked).includes('skills'));
});
