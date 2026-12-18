'use strict';
// Manual SEO data import (Part C): vendor exports (Ahrefs, Semrush, DataForSEO, SerpApi-like JSON, GSC export,
// Screaming Frog, generic CSV) → detection, mapping, validation, normalization, duplicates, storage, history,
// and readiness: imported snapshots satisfy compatible read-only skill requirements without a paid API.
// All fixtures are SYNTHETIC (test/fixtures/seo-import/generate.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('@trung8356621/native-agent-core');
const { SeoDataService, freshness } = require('../src/main/seo-data/service');
const N = require('../src/main/seo-data/normalize');
const { parseFile } = require('../src/main/seo-data/parse');
const { SkillEcosystemService } = require('../src/main/skill-ecosystem/service');

const FX = path.join(__dirname, 'fixtures', 'seo-import');
const file = (n) => path.join(FX, n);
const NOW = Date.parse('2026-12-18T09:00:00Z');

function data(key = 'p_test') {
  const events = [];
  const svc = new SeoDataService({ rootDir: fs.mkdtempSync(path.join(os.tmpdir(), 'sd-')), accountKey: () => key, emit: (e) => events.push(e), now: () => NOW });
  return { svc, events };
}

function importFile(svc, name, siteId = 7, extra = {}) {
  const a = svc.analyzePath(file(name));
  const s = a.suggested;
  return svc.commit(a.token, { vendor: s.vendor, datasetType: s.dataset_type, mapping: s.mapping, siteId, domain: s.domain, collectedAt: s.collected_at || '2026-12-10', ...extra });
}

test('parse: UTF-16 TSV (Ahrefs), sep= hint (Semrush), DataForSEO and SerpApi JSON envelopes', () => {
  const ah = parseFile(fs.readFileSync(file('ahrefs_site7.test-organic-keywords_2026-12-10.csv')), 'x.csv');
  assert.equal(ah.encoding, 'utf-16le');
  assert.equal(ah.format, 'tsv');
  assert.ok(ah.columns.includes('Current position'));
  const se = parseFile(fs.readFileSync(file('semrush_backlinks_site7.test.csv')), 'x.csv');
  assert.equal(se.delimiter, ';');
  const dfs = parseFile(fs.readFileSync(file('dataforseo_keyword_ideas.json')), 'x.json');
  assert.equal(dfs.envelope, 'dataforseo');
  assert.ok(dfs.columns.includes('keyword_info.search_volume'), 'nested objects are flattened');
  const serp = parseFile(Buffer.from(JSON.stringify({ search_parameters: { q: 'balo' }, search_metadata: { processed_at: '2026-12-01 10:00:00 UTC' }, organic_results: [{ position: 1, title: 'A', link: 'https://a.test/' }] })), 'serp.json');
  assert.equal(serp.envelope, 'serpapi');
  assert.equal(serp.rows[0].keyword, 'balo');
  // Quoted delimiter and newline inside a field.
  const q = parseFile(Buffer.from('Keyword,Volume\n"balo, laptop",1200\n"dòng\nmới",5\n'), 'q.csv');
  assert.deepEqual(q.rows.map((r) => r.Keyword), ['balo, laptop', 'dòng\nmới']);
});

test('refuses cookies, HAR captures and credentials; drops credential-like columns and values', () => {
  const { svc } = data();
  assert.throws(() => svc.analyzePath(file('refused_cookies.txt')), (e) => e.code === 'REFUSED_CONTENT');
  assert.throws(() => svc.analyze({ buffer: Buffer.from(JSON.stringify({ log: { version: '1.2', creator: {}, entries: [] } })), name: 'capture.json' }), (e) => e.code === 'REFUSED_CONTENT');
  assert.throws(() => svc.analyze({ buffer: Buffer.from('x'), name: 'session.har' }), (e) => e.code === 'REFUSED_CONTENT');
  const a = svc.analyzePath(file('generic_competitors.csv'));
  assert.deepEqual(a.dropped_columns, ['api_key']);
  assert.ok(!a.columns.includes('api_key') && !JSON.stringify(a.sample).includes('sk-THIS'), 'the key never reaches the UI');
  const b = svc.analyze({ buffer: Buffer.from('Keyword,Volume,Note\nbalo,100,Bearer abcdefghijklmnopqrstuvwxyz123\n'), name: 'k.csv' });
  const p = svc.preview(b.token, { datasetType: 'keywords', mapping: { keyword: 'Keyword', volume: 'Volume', parent_topic: 'Note' } });
  assert.equal(p.sample[0].parent_topic, null, 'token-looking value removed');
  assert.ok(p.warnings.some((w) => /token/.test(w)));
});

test('detects vendor, dataset type and mapping for each vendor export', () => {
  const { svc } = data();
  const expect = {
    'ahrefs_site7.test-organic-keywords_2026-12-10.csv': ['ahrefs', 'organic_positions'],
    'ahrefs_site7.test-backlinks_2026-12-08.csv': ['ahrefs', 'backlinks'],
    'semrush_keyword-magic_balo_2026-12-05.csv': ['semrush', 'keywords'],
    'semrush_backlinks_site7.test.csv': ['semrush', 'backlinks'],
    'dataforseo_keyword_ideas.json': ['dataforseo', 'keywords'],
    'dataforseo_serp_balo-laptop.json': ['dataforseo', 'serp'],
    'gsc_Queries_2026-12-01.csv': ['gsc-export', 'search_performance'],
    'gsc_query-page_2026-12-01.csv': ['gsc-export', 'search_performance'],
    'screaming-frog_internal_all.csv': ['screaming-frog', 'crawl'],
    'generic_competitors.csv': ['generic', 'competitors'],
  };
  for (const [name, [vendor, type]] of Object.entries(expect)) {
    const a = svc.analyzePath(file(name));
    assert.equal(a.suggested.vendor, vendor, `${name} vendor`);
    assert.equal(a.suggested.dataset_type, type, `${name} type`);
  }
  const ah = svc.analyzePath(file('ahrefs_site7.test-organic-keywords_2026-12-10.csv'));
  assert.deepEqual([ah.suggested.mapping.position, ah.suggested.mapping.difficulty, ah.suggested.mapping.url], ['Current position', 'KD', 'Current URL']);
  assert.deepEqual([ah.suggested.collected_at, ah.suggested.collected_at_source, ah.suggested.domain], ['2026-12-10', 'file_name', 'site7.test']);
  const dfs = svc.analyzePath(file('dataforseo_keyword_ideas.json'));
  assert.equal(dfs.suggested.collected_at, '2026-12-09', 'collection date from the task envelope');
});

test('normalization: numbers, percentages, booleans, dates, URLs; validation errors and in-file duplicates', () => {
  assert.equal(N.parseNumber('1,234'), 1234);
  assert.equal(N.parseNumber('1.234', { int: true }), 1234);
  assert.equal(N.parseNumber('1,5'), 1.5);
  assert.equal(N.parseNumber('$1.20'), 1.2);
  assert.equal(N.parseNumber('2.5K'), 2500);
  assert.equal(N.parseNumber('<10'), 10);
  assert.equal(N.parseNumber('-'), null);
  assert.equal(N.parseNumber('abc'), undefined);
  assert.equal(N.parsePercent('3.5%'), 3.5);
  assert.equal(N.parsePercent('0.035'), 3.5);
  assert.equal(N.parseBool('nofollow'), true);
  assert.equal(N.parseDate('30/11/2026').value, '2026-11-30');
  assert.equal(N.parseDate('2026-11-30 12:00:00 +00:00').value, '2026-11-30');
  assert.ok(N.parseDate('03/04/2026').ambiguous);
  assert.equal(N.parseUrl('site7.test/a?sid=1&x=2'), 'https://site7.test/a?x=2', 'session parameters are stripped');
  assert.equal(N.parseUrl('javascript:alert(1)'), undefined);
  assert.equal(N.parseDomain('https://www.Site7.test/x'), 'site7.test');
  const { svc } = data();
  const a = svc.analyze({ buffer: Buffer.from('Keyword,Current position,Volume\nbalo,3,1000\nbalo,3,1000\n,4,10\ntúi,abc,5\n'), name: 'k.csv' });
  const p = svc.preview(a.token, { datasetType: 'organic_positions', mapping: { keyword: 'Keyword', position: 'Current position', volume: 'Volume' } });
  assert.equal(p.valid_rows, 1);
  assert.equal(p.duplicates_in_file, 1);
  assert.equal(p.error_rows, 2);
  assert.ok(p.errors.some((e) => e.row === 4 && /keyword/.test(e.errors[0])));
  assert.ok(p.errors.some((e) => e.row === 5 && /position/.test(e.errors[0])));
  assert.throws(() => svc.preview(a.token, { datasetType: 'organic_positions', mapping: { keyword: 'Keyword' } }), (e) => e.code === 'MISSING_REQUIRED');
  assert.throws(() => svc.preview(a.token, { datasetType: 'organic_positions', mapping: { keyword: 'Nope', position: 'Current position' } }), (e) => e.code === 'INVALID_MAPPING');
  // Capabilities follow mapped fields: no difficulty column → no keyword.difficulty.
  assert.deepEqual(p.capabilities.sort(), ['keyword.research', 'keyword.volume']);
});

test('commit: source, domain, collection date, freshness, duplicate policies and import history', () => {
  const { svc, events } = data();
  assert.throws(() => { const a = svc.analyzePath(file('gsc_Queries_2026-12-01.csv')); svc.commit(a.token, { vendor: 'gsc-export', datasetType: 'search_performance', mapping: a.suggested.mapping, siteId: 7, collectedAt: '' }); }, (e) => e.code === 'DATE_REQUIRED');
  assert.throws(() => { const a = svc.analyzePath(file('gsc_Queries_2026-12-01.csv')); svc.commit(a.token, { vendor: 'ahrefs', datasetType: 'search_performance', mapping: a.suggested.mapping, siteId: 7, collectedAt: '2026-12-01' }); }, (e) => e.code === 'INVALID_TYPE', 'Ahrefs does not export GSC performance');
  const first = importFile(svc, 'ahrefs_site7.test-organic-keywords_2026-12-10.csv');
  const d = first.dataset;
  assert.deepEqual([d.vendor, d.dataset_type, d.domain, d.collected_at, d.mode, d.rows, d.duplicates_in_file], ['ahrefs', 'organic_positions', 'site7.test', '2026-12-10', 'snapshot', 20, 1]);
  assert.equal(d.freshness.status, 'fresh');
  assert.equal(freshness('2026-09-01', 'organic_positions', NOW).status, 'stale');
  // Same file again: skip policy refuses, keep_both stores a second snapshot with the overlap reported.
  const again = svc.analyzePath(file('ahrefs_site7.test-organic-keywords_2026-12-10.csv'));
  assert.equal(again.duplicate_file.length, 1, 'the same file is recognised');
  const skipped = svc.commit(again.token, { vendor: 'ahrefs', datasetType: 'organic_positions', mapping: again.suggested.mapping, siteId: 7, collectedAt: '2026-12-10', duplicatePolicy: 'skip' });
  assert.equal(skipped.skipped, true);
  const third = svc.analyzePath(file('ahrefs_site7.test-organic-keywords_2026-12-10.csv'));
  const pv = svc.preview(third.token, { datasetType: 'organic_positions', mapping: third.suggested.mapping, siteId: 7, vendor: 'ahrefs' });
  assert.equal(pv.overlap.overlapping_rows, 20);
  assert.equal(pv.overlap.new_rows, 0);
  const replaced = svc.commit(third.token, { vendor: 'ahrefs', datasetType: 'organic_positions', mapping: third.suggested.mapping, siteId: 7, collectedAt: '2026-12-12', duplicatePolicy: 'replace' });
  assert.equal(replaced.dataset.replaces, d.id);
  assert.equal(svc.list({ siteId: 7 }).length, 1, 'replaced snapshot leaves the active list');
  assert.equal(svc.list({ siteId: 7, includeInactive: true }).length, 2, 'but stays in history');
  svc.remove(replaced.dataset.id);
  assert.equal(svc.list({ siteId: 7 }).length, 0);
  const actions = svc.history({ siteId: 7 }).map((h) => h.action);
  assert.deepEqual(actions, ['deleted', 'imported', 'duplicate_skipped', 'imported']);
  assert.ok(events.some((e) => e.type === 'seoData.changed'));
  // Account isolation: another SEO-OPS account sees nothing.
  let key = 'p_a';
  const iso = new SeoDataService({ rootDir: fs.mkdtempSync(path.join(os.tmpdir(), 'sd-')), accountKey: () => key, now: () => NOW });
  importFile(iso, 'gsc_Queries_2026-12-01.csv');
  key = 'p_b';
  assert.equal(iso.list().length, 0);
});

test('imported snapshots satisfy compatible read-only skill requirements without a paid API; live-only needs stay missing', async () => {
  const SKILL = `---\nname: market-check\ndescription: Keyword and backlink review.\nlicense: MIT\n---\n# Market check\n\n## Methodology\n1. Use Ahrefs keyword volume and keyword difficulty for every target keyword.\n2. Review the backlink profile with Ahrefs backlinks (referring domains, anchors).\n3. Run URL Inspection for the top pages.\n`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-'));
  fs.mkdirSync(path.join(dir, 'market-check'));
  fs.writeFileSync(path.join(dir, 'market-check', 'SKILL.md'), SKILL);
  fs.writeFileSync(path.join(dir, 'LICENSE'), 'MIT License\n\nCopyright (c) 2026 Example\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software.\n');
  const { svc: seoData } = data('p_' + 'x'.repeat(4));
  const seo = { profileId: 'acct-x', sites: [{ site_id: 7, domain: 'site7.test' }], connection: { read_only: true }, client: { async dataRead() { return { items: [] }; } } };
  const eco = new SkillEcosystemService({ rootDir: fs.mkdtempSync(path.join(os.tmpdir(), 'se-')), getSeo: () => seo, seoData, createPortingAgent: () => core.skills.createMockPortingAgent(), fetchImpl: async () => { throw new Error('offline'); } });
  seoData.accountKey = () => eco.account().key;
  const wait = async (id) => { for (;;) { const j = eco.getJob(id); if (!['queued', 'running'].includes(j.status)) return j; await new Promise((r) => setTimeout(r, 20)); } };
  const disc = await wait(eco.startDiscover(dir).id);
  const port = await wait(eco.startPort({ snapshotId: disc.result.snapshot_id, skillIds: ['market-check'] }).id);
  await eco.activate({ previewId: port.result.preview_id, skillIds: ['market-check'] });
  const req = (d, cap) => d.requirements.find((r) => r.capability === cap);
  const before = await eco.detail('market-check', 7);
  for (const cap of ['keyword.volume', 'backlink.analysis']) assert.ok(req(before, cap), `${cap} detected`);
  assert.ok(!['available', 'partial'].includes(req(before, 'backlink.analysis').state), 'no data yet');
  assert.ok(req(before, 'backlink.analysis').matching.some((m) => m.id === 'import.ahrefs'), 'the Ahrefs import is offered as a source');
  importFile(seoData, 'ahrefs_site7.test-backlinks_2026-12-08.csv');
  importFile(seoData, 'semrush_keyword-magic_balo_2026-12-05.csv');
  const after = await eco.detail('market-check', 7);
  const bl = req(after, 'backlink.analysis');
  assert.equal(bl.state, 'partial', 'snapshot data: usable, declared partial');
  assert.equal(bl.selected_tool.id, 'import.ahrefs');
  assert.equal(req(after, 'keyword.volume').selected_tool.id, 'import.semrush', 'any vendor that has the data can serve');
  if (req(after, 'index.inspect')) assert.ok(!['available', 'partial'].includes(req(after, 'index.inspect').state), 'imports never stand in for live URL Inspection');
  // Another website has no imported data.
  assert.ok(!['available', 'partial'].includes(req(await eco.detail('market-check', 8), 'backlink.analysis').state));
  const tools = await eco.toolsView(7);
  const imp = tools.find((t) => t.id === 'import.ahrefs');
  assert.deepEqual([imp.status, imp.integration, imp.mode, imp.import.datasets], ['imported', 'imported', 'snapshot', 1]);
  const ahrefs = tools.find((t) => t.id === 'ahrefs');
  assert.equal(ahrefs.integration, 'imported', 'paid product card shows its imported data');
  assert.equal(ahrefs.status, 'suggested', 'the paid API itself is still not integrated');
  assert.equal(tools.find((t) => t.id === 'import.majestic').integration, 'available');
});
