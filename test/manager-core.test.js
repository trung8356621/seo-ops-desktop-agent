'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { validateBlock, validateResponse, contractForAgents, OUTPUT_TYPES } = require('../src/main/core/output/typed-output');
const { extractTypedOutput } = require('../src/main/core/output/extract');
const { ProductAdapterRegistry } = require('../src/main/core/adapter/registry');
const { TemplateRegistry } = require('../src/main/core/templates/registry');
const { validateTemplate } = require('../src/main/core/templates/schema');
const { PlanService } = require('../src/main/core/plans/lifecycle');
const { JsonStore } = require('../src/main/core/store/json-store');
const { createCrmAdapter } = require('./fixtures/crm-adapter');
const { createSeoOpsAdapter } = require('../src/main/adapters/seo-ops');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nm-core-'));

test('typed output: all nine types validate; unknown and invalid fall back safely', () => {
  assert.deepEqual([...OUTPUT_TYPES].sort(), ['chart', 'comparison', 'diff', 'metric', 'plan', 'report', 'table', 'text', 'timeline']);
  const ok = validateResponse({ schema: 'native-manager.output.v1', blocks: [
    { type: 'text', text: 'hi' },
    { type: 'metric', items: [{ label: 'A', value: 3 }] },
    { type: 'table', columns: [{ key: 'a', label: 'A' }], rows: [{ a: 1 }] },
    { type: 'chart', chart: 'bar', series: [{ name: 's', data: [{ x: 'a', y: 1 }] }] },
    { type: 'comparison', items: [{ label: 'x', before: 1, after: 2 }] },
    { type: 'report', title: 'R', sections: [{ title: 'S', blocks: [{ type: 'text', text: 't' }] }] },
    { type: 'timeline', events: [{ at: '2026-12-06', title: 'e' }] },
    { type: 'diff', changes: [{ op: 'add', path: 'a', after: 1 }] },
    { type: 'plan', plan: { title: 'P', goal: 'G', product: 'seo-ops', scope: { resource_type: 'site', resource_ids: ['site:5'] }, steps: [{ id: 's1', title: 't', module: 'seo.keywords', operation: 'keyword.add', target: { type: 'site', id: 'site:5' }, payload: { phrases: ['x'] } }] } },
  ] });
  assert.equal(ok.rejected, 0);
  assert.equal(validateBlock({ type: 'html', html: '<script>x</script>' }).type, 'unsupported');
  const bad = validateBlock({ type: 'chart', chart: 'radar3d', series: [] });
  assert.equal(bad.type, 'invalid');
  assert.ok(bad.issues.length > 0);
  assert.equal(validateBlock(null).type, 'invalid');
  // extra keys (e.g. an attempt to pass markup or a script) are rejected, not passed through
  assert.equal(validateBlock({ type: 'text', text: 'x', html: '<b>' }).type, 'invalid');
  // legacy Read Runtime blocks normalize into the same contract
  assert.equal(validateBlock({ type: 'facts', items: [{ label: 'a', value: 1 }] }).type, 'metric');
  assert.equal(validateBlock({ type: 'warning', text: 'w' }).tone, 'warning');
  assert.equal(validateBlock({ type: 'table', title: 't', columns: [{ key: 'a', label: 'A' }], rows: [['1']], shown: 1, total: 1, complete: true, next_offset: null }).type, 'table');
  assert.ok(contractForAgents().types.plan.includes('native-manager.plan.v1'));
});

test('extract: prose + fenced typed output; broken JSON never throws', () => {
  const text = 'Phân tích ngắn.\n```manager-output\n{"schema":"native-manager.output.v1","blocks":[{"type":"metric","items":[{"label":"Bài","value":10}]}]}\n```\nKết luận.\n```manager-output\n{not json\n```';
  const out = extractTypedOutput(text);
  assert.equal(out.typedFences, 2);
  assert.deepEqual(out.blocks.map((b) => b.type), ['text', 'metric', 'text', 'invalid']);
  assert.equal(extractTypedOutput('```manager-output\n{"schema":"other.v9","blocks":[]}\n```').blocks[0].type, 'invalid');
});

test('adapter registry rejects incomplete adapters', () => {
  const reg = new ProductAdapterRegistry();
  assert.throws(() => reg.register({ id: 'x' }), /missing/);
  reg.register(createCrmAdapter());
  reg.register(createSeoOpsAdapter());
  assert.deepEqual(reg.list().map((a) => a.id), ['crm-demo', 'seo-ops']);
});

test('Core is product-independent: no core module imports a product module', () => {
  const coreDir = path.join(__dirname, '..', 'src', 'main', 'core');
  const files = [];
  const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.js')) files.push(p); } };
  walk(coreDir);
  const offenders = files.filter((f) => /require\(['"][^'"]*(seoops|adapters|seo-ops)[^'"]*['"]\)/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(offenders, []);
});

test('CRM fixture: templates, rendering, plans run on the same Core with no SEO-OPS code', async () => {
  const crm = createCrmAdapter();
  const templates = new TemplateRegistry({ adapter: crm, store: new JsonStore(tmp()) });
  const r = await templates.render('deal-report', { resourceId: 1 });
  const metric = r.blocks.find((b) => b.type === 'metric');
  assert.equal(metric.items.find((i) => i.id === 'win_rate').value, (17 / 26) * 100);
  assert.equal(r.blocks.find((b) => b.type === 'chart').series[0].data.length, 3);
  // add a field whose source is missing -> unavailable, never a number
  const d = templates.draft('deal-report', { ops: [{ op: 'add_field', block_id: 'deals', field: { id: 'forecast', label: 'Forecast', binding: 'deals.forecast' } }] });
  assert.equal(d.ok, true);
  assert.ok(d.warnings.some((w) => /not available/.test(w)));
  const prev = await templates.preview(d.definition, { resourceId: 1 });
  const f = prev.blocks[0].items.find((i) => i.id === 'forecast');
  assert.equal(f.value, null);
  assert.equal(f.status, 'unavailable');
  const plans = new PlanService({ adapter: crm, templates, store: new JsonStore(tmp()), scope: () => ({ resourceIds: ['pipeline:1', 'pipeline:2'] }) });
  const p = plans.create({ title: 'Reassign', goal: 'g', product: 'crm-demo', scope: { resource_type: 'pipeline', resource_ids: ['pipeline:1'] }, steps: [{ id: 'a', title: 'r', module: 'crm.deals', operation: 'deal.reassign', target: { type: 'deal', id: 'deal:9' }, payload: { owner_ref: 'user:4' } }] });
  assert.equal(plans.validate(p.id).status, 'validated');
  plans.approve(p.id, plans.get(p.id).hash);
  const ex = plans.execute(p.id);
  assert.equal(ex.status, 'approved_not_executed');
  assert.equal(ex.execution.results[0].status, 'not_enabled');
  assert.equal(ex.execution.businessMutations, 0);
});

test('template schema rejects code, unknown bindings, foreign keys and wrong columns', () => {
  const crm = createCrmAdapter();
  const cat = crm.bindings();
  const base = crm.defaultTemplates()[0];
  assert.equal(validateTemplate(base, cat).ok, true);
  assert.equal(validateTemplate({ ...base, script: 'alert(1)' }, cat).ok, false);
  assert.equal(validateTemplate({ ...base, permissions: ['admin'] }, cat).ok, false);
  const unknown = JSON.parse(JSON.stringify(base));
  unknown.blocks[0].fields.push({ id: 'x', label: 'X', binding: 'deals.secret_revenue' });
  assert.match(validateTemplate(unknown, cat).issues.join(), /not in the crm-demo data catalog/);
  const expr = JSON.parse(JSON.stringify(base));
  expr.blocks[0].fields.push({ id: 'y', label: 'Y', compute: { op: 'eval', args: ['won'] } });
  assert.equal(validateTemplate(expr, cat).ok, false);
  const table = { ...base, scope: 'account', blocks: [{ id: 't', type: 'table', binding: 'pipelines.list', columns: [{ key: 'password', label: 'P' }] }] };
  assert.match(validateTemplate(table, cat).issues.join(), /column "password"/);
});

test('template registry: revision, history, rollback appends, reset, conflict detection', () => {
  const crm = createCrmAdapter();
  const t = new TemplateRegistry({ adapter: crm, store: new JsonStore(tmp()) });
  assert.equal(t.resolve('deal-report').version, 0);
  const d1 = t.draft('deal-report', { ops: [{ op: 'set_chart_type', block_id: 'stages', chart: 'pie' }] });
  assert.equal(t.applyDraft('deal-report', d1).version, 1);
  assert.equal(t.resolve('deal-report').definition.blocks[1].chart, 'pie');
  const stale = t.draft('deal-report', { ops: [{ op: 'set_block_title', block_id: 'stages', title: 'X' }] });
  const d2 = t.draft('deal-report', { ops: [{ op: 'move_block', block_id: 'stages', position: 0 }] });
  t.applyDraft('deal-report', d2);
  assert.throws(() => t.applyDraft('deal-report', stale), (e) => e.kind === 'conflict');
  t.rollback('deal-report', 1);
  const h = t.history('deal-report');
  assert.deepEqual(h.map((x) => x.version), [0, 1, 2, 3]);
  assert.equal(h.find((x) => x.active).version, 3);
  assert.equal(t.resolve('deal-report').definition.blocks[0].id, 'deals');
  t.reset('deal-report');
  assert.equal(t.resolve('deal-report').version, 0);
  assert.equal(t.history('deal-report').length, 4);
});

test('plan lifecycle: approval bound to content hash; edit after approval returns to draft; template step executes', () => {
  const seo = createSeoOpsAdapter();
  const templates = new TemplateRegistry({ adapter: seo, store: new JsonStore(tmp()) });
  const plans = new PlanService({ adapter: seo, templates, store: new JsonStore(tmp()), scope: () => ({ resourceIds: ['site:5'] }) });
  const body = {
    title: 'Thêm chỉ số internal link', goal: 'g', product: 'seo-ops', scope: { resource_type: 'site', resource_ids: ['site:5'] },
    steps: [{ id: 't1', title: 'add', module: 'core.templates', operation: 'template.update', target: { type: 'template', id: 'template:article-report' }, payload: { ops: [
      { op: 'add_field', block_id: 'summary', field: { id: 'no_internal', label: 'Bài chưa có internal link', binding: 'articles.without_internal_links' } },
      { op: 'add_field', block_id: 'summary', field: { id: 'no_internal_rate', label: 'Tỷ lệ chưa có internal link', compute: { op: 'percent', args: ['no_internal', 'total'] }, format: 'percent' } },
    ] } }],
  };
  const p = plans.create(body);
  assert.throws(() => plans.approve(p.id, p.hash), /validated/);
  const v = plans.validate(p.id);
  assert.equal(v.status, 'validated', JSON.stringify(v.validation));
  assert.throws(() => plans.approve(p.id, 'stale'), (e) => e.kind === 'conflict');
  plans.approve(p.id, v.hash);
  plans.update(p.id, { ...body, title: 'edited' });
  assert.equal(plans.get(p.id).status, 'draft');
  assert.equal(plans.get(p.id).approval, null);
  const v2 = plans.validate(p.id);
  plans.approve(p.id, v2.hash);
  const ex = plans.execute(p.id);
  assert.equal(ex.status, 'executed');
  const active = templates.resolve('article-report');
  assert.equal(active.version, 1);
  assert.ok(active.definition.blocks[0].fields.some((f) => f.id === 'no_internal_rate'));
});

test('SEO-OPS plans: unknown operation, out-of-scope site, bad payload, Content Project must be last', () => {
  const seo = createSeoOpsAdapter();
  const templates = new TemplateRegistry({ adapter: seo, store: new JsonStore(tmp()) });
  const plans = new PlanService({ adapter: seo, templates, store: new JsonStore(tmp()), scope: () => ({ resourceIds: ['site:5'] }) });
  const mk = (steps, ids = ['site:5']) => plans.validate(plans.create({ title: 'p', goal: 'g', product: 'seo-ops', scope: { resource_type: 'site', resource_ids: ids }, steps }).id);
  const r1 = mk([{ id: 'a', title: 'x', module: 'seo.articles', operation: 'article.delete_everything', target: { type: 'article', id: 'article:1' } }]);
  assert.match(r1.validation.issues.map((i) => i.message).join(), /no write contract/);
  const r2 = mk([{ id: 'a', title: 'x', module: 'seo.keywords', operation: 'keyword.add', target: { type: 'site', id: 'site:9' }, payload: { phrases: ['a'] } }], ['site:9']);
  assert.match(r2.validation.issues.map((i) => i.message).join(), /outside the manager's effective scope/);
  const r3 = mk([{ id: 'a', title: 'x', module: 'seo.internal_links', operation: 'internal_link.add', target: { type: 'article', id: 'article:1' }, payload: { anchor_text: 'a' } }]);
  assert.match(r3.validation.issues.map((i) => i.message).join(), /to_article_ref/);
  const r4 = mk([
    { id: 'cp', title: 'cp', module: 'seo.content_projects', operation: 'content_project.create', target: { type: 'site', id: 'site:5' }, payload: { month: '2026-12', items: [{ title: 'A' }] } },
    { id: 'kw', title: 'kw', module: 'seo.keywords', operation: 'keyword.add', target: { type: 'site', id: 'site:5' }, payload: { phrases: ['a'] }, depends_on: ['cp'] },
  ]);
  assert.match(r4.validation.issues.map((i) => i.message).join(), /Content Project must be the last step/);
  const r5 = mk([
    { id: 'kw', title: 'kw', module: 'seo.keywords', operation: 'keyword.add', target: { type: 'site', id: 'site:5' }, payload: { phrases: ['a'] } },
    { id: 'l', title: 'l', module: 'seo.internal_links', operation: 'internal_link.add', target: { type: 'article', id: 'article:1' }, payload: { to_article_ref: 'article:2', anchor_text: 'a' }, depends_on: ['kw'] },
    { id: 'cp', title: 'cp', module: 'seo.content_projects', operation: 'content_project.create', target: { type: 'site', id: 'site:5' }, payload: { month: '2026-12', items: [{ title: 'A', keyword_ref: 'keyword:3' }] }, depends_on: ['kw', 'l'] },
  ]);
  assert.equal(r5.status, 'validated', JSON.stringify(r5.validation.issues));
  assert.ok(r5.validation.warnings.some((w) => /rollback-locked/.test(w.message)));
  const cyc = mk([
    { id: 'a', title: 'a', module: 'seo.keywords', operation: 'keyword.add', target: { type: 'site', id: 'site:5' }, payload: { phrases: ['a'] }, depends_on: ['b'] },
    { id: 'b', title: 'b', module: 'seo.keywords', operation: 'keyword.add', target: { type: 'site', id: 'site:5' }, payload: { phrases: ['b'] }, depends_on: ['a'] },
  ]);
  assert.match(cyc.validation.issues.map((i) => i.message).join(), /cycle/);
});

test('plans drafted in a conversation must stay in that conversation website (picker/plan scope sync)', () => {
  const seo = createSeoOpsAdapter();
  const templates = new TemplateRegistry({ adapter: seo, store: new JsonStore(tmp()) });
  const plans = new PlanService({ adapter: seo, templates, store: new JsonStore(tmp()), scope: () => ({ resourceIds: ['site:5', 'site:7'] }) });
  const body = (ids) => ({ title: 'p', goal: 'g', product: 'seo-ops', scope: { resource_type: 'site', resource_ids: ids, data_language: 'vi' }, steps: [{ id: 'kw', title: 'kw', module: 'seo.keywords', operation: 'keyword.add', target: { type: 'site', id: `${ids[0]}` }, payload: { phrases: ['a'] } }] });
  const same = plans.validate(plans.create(body(['site:5']), { kind: 'agent', conversationId: 'c1', resource: 'site:5', dataLanguage: 'vi' }).id);
  assert.equal(same.status, 'validated', JSON.stringify(same.validation.issues));
  assert.equal(same.origin.resource, 'site:5');
  const other = plans.validate(plans.create(body(['site:7']), { kind: 'agent', conversationId: 'c1', resource: 'site:5' }).id);
  assert.match(other.validation.issues.map((i) => i.message).join(), /does not match the conversation's site:5/);
  // Manager-drafted plans (no conversation resource) only need the manager scope.
  assert.equal(plans.validate(plans.create(body(['site:7']), { kind: 'manager' }).id).status, 'validated');
});

test('SEO-OPS system templates validate against the SEO-OPS binding catalog', () => {
  const seo = createSeoOpsAdapter();
  const t = new TemplateRegistry({ adapter: seo, store: new JsonStore(tmp()) });
  const ids = t.list().map((x) => x.id).sort();
  assert.deepEqual(ids, ['account-overview', 'article-report', 'keyword-report', 'members', 'operations', 'site-overview']);
});

test('SEO-OPS contract catalog gives agents the full payload JSON Schema (enums, nested items, strict keys)', () => {
  const { WRITE_CONTRACTS } = require('../src/main/adapters/seo-ops/contracts');
  const add = WRITE_CONTRACTS.find((c) => c.operation === 'internal_link.add');
  assert.deepEqual(add.payloadDoc.properties.placement.enum, ['intro', 'body', 'conclusion', 'related']);
  assert.equal(add.payloadDoc.additionalProperties, false);
  const cp = WRITE_CONTRACTS.find((c) => c.operation === 'content_project.create');
  assert.deepEqual(cp.payloadDoc.properties.items.items.required, ['title']);
  assert.ok(Object.keys(cp.payloadDoc.properties.items.items.properties).includes('keyword_ref'));
  for (const c of WRITE_CONTRACTS) assert.equal(c.payloadDoc.$schema, undefined, c.operation);
});
