'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { classificationBucketsModel, NO_DATA } = require('../src/shared/classification-buckets');

const LABELS = ['Thuộc Website Topic', 'Other / Khác', 'Skill Node: Matched', 'Skill Node: chưa khớp'];
const CURRENT = {
  run_ref: 'fnd_run',
  classification: { counts: { matched: 300, other: 40, outside: 10 }, denominator: 350 },
  // K19: Other comes from the Keyword–Topic relation, independent of the Skill buckets above.
  topic_scope: { counts: { in_topic: 250, other: 100, quarantine_proposed: 5, quarantined: 0 }, denominator: 350 },
  node_coverage: { nodes: [
    { node_id: 'a', name: 'A', coverage: 0.4 }, { node_id: 'b', name: 'B', coverage: 0.2 }, { node_id: 'c', name: 'C', coverage: 0.1 },
  ] },
  survey: { status: 'partial', evaluated: 400, inventory_total: 1163 },
  industry_coverage: { available: true, ratio: 0.3, numerator: 3, denominator: 9 },
  industry_alignment: { available: true, counts: {} },
  expansion: {},
};

test('Classification buckets model: four buckets always; unavailable is "no data", never a fake 0', () => {
  for (const metrics of [null, undefined, { run_ref: null }, { run_ref: 'r' }, { run_ref: 'r', classification: {} }]) {
    const m = classificationBucketsModel(metrics);
    assert.equal(m.available, false);
    assert.deepEqual(m.buckets.map((b) => b.label), LABELS);
    assert.ok(m.buckets.every((b) => b.count === null && b.display === NO_DATA), JSON.stringify(metrics));
  }
  const live = classificationBucketsModel(CURRENT);
  assert.equal(live.available, true);
  assert.deepEqual(live.buckets.map((b) => b.count), [250, 100, 300, 50], 'Topic scope from topic_scope; Skill not-matched = other+outside+unclassified (missing = real 0)');
  assert.equal(live.buckets[0].percent, 71.4);
  assert.equal(live.buckets[2].percent, 85.7);
  // K19: a Skill 'other' count is never shown as Other — without topic_scope the Topic buckets say no data.
  const skillOnly = classificationBucketsModel({ ...CURRENT, topic_scope: undefined });
  assert.deepEqual(skillOnly.buckets.map((b) => b.count), [null, null, 300, 50]);
  assert.equal(skillOnly.buckets[1].display, NO_DATA);
  assert.ok(!LABELS.some((l) => /Outside|Ngoài ngành/.test(l)), 'Outside is no longer a group of its own');
  // Historical/no-run metrics never leak counts.
  assert.equal(classificationBucketsModel({ ...CURRENT, run_ref: null }).available, false);
});

// Render the REAL parent components (not the bucket component alone) through Vite SSR.
let server;
async function load(file) {
  if (!server) {
    const { createServer } = await import('vite');
    globalThis.window = globalThis.window || {};
    server = await createServer({
      configFile: false, root: path.join(__dirname, '..', 'src', 'renderer'), logLevel: 'silent',
      server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
      // Some project .js helpers are CommonJS (bundled by the production build's CJS interop); SSR dev needs ESM.
      plugins: [{
        name: 'project-cjs-to-esm',
        transform(code, id) {
          if (/node_modules/.test(id) || !/[\\/]src[\\/].+\.js$/.test(id)) return null;
          const m = code.match(/module\.exports\s*=\s*\{([^}]*)\};?/);
          if (!m) return null;
          return code.replace(m[0], `export { ${m[1].split(',').map((s) => s.trim()).filter(Boolean).join(', ')} };`).replace(/^'use strict';/m, '');
        },
      }],
    });
  }
  return server.ssrLoadModule(path.join(__dirname, '..', 'src', 'renderer', 'views', file));
}
test.after(async () => { if (server) await server.close(); });

async function html(el) {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  return renderToStaticMarkup(React.createElement(el.type, el.props));
}

test('Website Overview renders the four buckets below the Skill Map Radar in every state', async () => {
  const { WebsiteOverview } = await load('FoundationView.jsx');
  const overview = { site_context: { identity: { domain: 'example.test' } }, site_ref: 'site:2' };
  const status = { coverage: { inventory_total: 1163, evaluated: 400, pending: 763 }, state: 'surveying' };
  const live = await html({ type: WebsiteOverview, props: { overview, status, runner: null, loading: false, skillMetrics: CURRENT } });
  for (const l of LABELS) assert.ok(live.includes(l), `live: ${l}`);
  assert.ok(live.indexOf('data-fnd="overview-radar"') >= 0, 'Radar still rendered');
  assert.ok(live.indexOf('data-fnd="classification-buckets"') > live.indexOf('data-fnd="overview-radar"'), 'buckets below Radar');
  assert.ok(/Matched<\/div><div><b>300<\/b>/.test(live));
  const radar = live.slice(live.indexOf('data-fnd="overview-radar"'), live.indexOf('data-fnd="classification-buckets"'));
  assert.doesNotMatch(radar, /Other|Khác|Outside|Unclassified/, 'buckets are never Radar axes');
  for (const props of [
    { overview, status, loading: false, skillMetrics: null },
    { overview: null, status, loading: false, skillMetrics: CURRENT },
    { overview: null, status, loading: true, skillMetrics: null },
    { overview, status, loading: false, skillMetrics: { run_ref: null } },
  ]) {
    const out = await html({ type: WebsiteOverview, props: { runner: null, ...props } });
    for (const l of LABELS) assert.ok(out.includes(l), `${l} with ${JSON.stringify(Object.keys(props))}`);
    if (!props.skillMetrics || !props.skillMetrics.run_ref) {
      const start = out.indexOf('data-fnd="classification-buckets"');
      const next = out.indexOf('data-fnd="', start + 10);
      const card = out.slice(start, next < 0 ? out.length : next);
      assert.ok(card.includes(NO_DATA) && !/<b>0<\/b>/.test(card), `no fake zero: ${card.slice(0, 300)}`);
    }
  }
});

test('Master Strategy Skill Map shows the same four buckets, also when the Radar has too few axes', async () => {
  const { StrategyScopeRadar } = await load('MasterStrategyView.jsx');
  const body = { directions: [{ name: 'D', skill_node_ids: ['a', 'b', 'c'] }] };
  const nodes = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
  const withRadar = await html({ type: StrategyScopeRadar, props: { body, metrics: CURRENT, catalogNodes: nodes } });
  assert.ok(withRadar.includes('data-ms="skill-radar"'));
  assert.ok(withRadar.indexOf('classification-buckets') > withRadar.indexOf('data-ms="skill-radar"'));
  for (const l of LABELS) assert.ok(withRadar.includes(l), l);
  const noRadar = await html({ type: StrategyScopeRadar, props: { body: {}, metrics: null, catalogNodes: [] } });
  for (const l of LABELS) assert.ok(noRadar.includes(l), `no radar: ${l}`);
  assert.ok(noRadar.includes(NO_DATA));
});
