'use strict';
// V0.4 WP2/WP3 — native-manager.output.v2 contract: real Antigravity r2 benchmark answers as regression fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/main/core/output/output-v2');
const BENCH = require('./fixtures/plan-v2/benchmark-r2.json');

const ledgerOf = (refs) => { const l = { keyword: new Set(), topic: new Set(), article: new Set() }; refs.forEach((r) => l[r.split(':')[0]] && l[r.split(':')[0]].add(r)); return l; };
const ctxOf = (b, refs = b.ledger) => ({ site: b.site, dataLanguage: b.data_language, bindings: b.bindings, ledger: ledgerOf(refs) });
const fence = (env) => '```manager-output\n' + JSON.stringify(env) + '\n```';
const errors = (v) => v.issues.filter((i) => i.level === 'error');

test('real benchmark answers validate (B1 25 keywords, B2 16 articles, L100)', () => {
  for (const id of ['B1-r1', 'B2-r2', 'L100-r1']) {
    const b = BENCH[id];
    const v = C.validate(b.answer, ctxOf(b));
    assert.equal(v.ok, true, `${id}: ${JSON.stringify(errors(v).slice(0, 3))}`);
    const placed = new Set(v.envelope.plan.groups.flatMap((g) => g.items.map((i) => i.ref)));
    assert.equal(placed.size, new Set(b.ledger).size, `${id}: every delivered record placed`);
  }
});

test('L100 first attempt (omitted empty proposed) passes under the final contract', () => {
  const b = BENCH['L100-r1'];
  assert.equal(C.validate(b.first, ctxOf(b)).ok, true);
});

test('owner keyword examples (O1 regression fixture): camera/hoodie irrelevant; scarf/stain/T-shirt/60kg limited and retained', () => {
  const OWNER = { 'keyword:4411': 'irrelevant', 'keyword:4412': 'irrelevant', 'keyword:4418': 'limited', 'keyword:4419': 'limited', 'keyword:5314': 'limited', 'keyword:5365': 'limited' };
  const v = C.validate(BENCH['B1-r1'].answer, ctxOf(BENCH['B1-r1']));
  const by = new Map(v.envelope.plan.groups.flatMap((g) => g.items.map((i) => [i.ref, { rel: i.relevance, action: g.action }])));
  for (const [ref, rel] of Object.entries(OWNER)) {
    assert.equal(by.get(ref).rel, rel, ref);
    if (rel === 'limited') assert.notEqual(by.get(ref).action, 'keyword.exclude', `${ref} limited must not be excluded`);
  }
});

test('L200: two batches of 100 merge to 200 unique records, no conflicts, keys reused', () => {
  const b = BENCH['L200-r1'];
  const envs = [];
  const delivered = [];
  b.batch_refs.forEach((refs, i) => {
    delivered.push(...refs);
    const v = C.validate(b.batches[i], ctxOf(b, delivered));
    assert.equal(v.ok, true, `batch ${i + 1}: ${JSON.stringify(errors(v).slice(0, 3))}`);
    envs.push(v.envelope);
  });
  const m = C.mergeBatches(envs);
  assert.deepEqual(m.issues, []);
  const refs = m.envelope.plan.groups.flatMap((g) => g.items.map((i) => i.ref));
  assert.equal(refs.length, 200);
  assert.equal(new Set(refs).size, 200);
  assert.equal(C.validate(fence(m.envelope), ctxOf(b, delivered)).ok, true);
});

test('merge detects conflicts instead of resolving them silently', () => {
  const b = BENCH['B1-r1'];
  const env = C.validate(b.answer, ctxOf(b)).envelope;
  const second = JSON.parse(JSON.stringify(env));
  const g = second.plan.groups.find((x) => x.action === 'keyword.exclude' && x.items.some((i) => i.proposed && i.proposed.duplicate_of));
  const it = g.items.find((i) => i.proposed && i.proposed.duplicate_of);
  it.proposed = {};
  const changedAction = JSON.parse(JSON.stringify(env));
  changedAction.plan.groups[0].action = 'keyword.keep';
  assert.ok(C.mergeBatches([env, second]).issues.some((i) => /proposed differently/.test(i.message)));
  assert.ok(C.mergeBatches([env, changedAction]).issues.some((i) => /changes action/.test(i.message)));
});

test('invalid outputs are rejected with paths: composite population, invented action, missing relevance, fake ref, scope, schema', () => {
  const b = BENCH['B1-r1'];
  const env = C.validate(b.answer, ctxOf(b)).envelope;
  const bad = JSON.parse(JSON.stringify(env));
  bad.plan.groups[0].population = 'keywords.all, content_plan.new_eligible';
  bad.plan.groups[1].action = 'keyword.merge_into';
  delete bad.plan.groups[2].items[0].relevance;
  bad.plan.groups[0].items.push({ ref: 'keyword:999999', relevance: 'irrelevant', reason: 'x' });
  const v = C.validate(fence(bad), ctxOf(b));
  const msgs = errors(v).map((i) => i.message).join('\n');
  assert.match(msgs, /not a population binding/);
  assert.match(msgs, /unknown action "keyword.merge_into"/);
  assert.match(msgs, /relevance is required/);
  assert.match(msgs, /keyword:999999 was not retrieved/);
  const scope = JSON.parse(JSON.stringify(env)); scope.scope.site = 'site:9';
  assert.match(errors(C.validate(fence(scope), ctxOf(b))).map((i) => i.message).join(), /scope site:9 != conversation site:5/);
  assert.equal(C.validate('```manager-output\n{"schema":"native-manager.output.v2","kind":"decision"}\n```', ctxOf(b)).ok, false);
  assert.equal(C.validate('no fence', ctxOf(b)).ok, false);
  assert.ok(!('keyword.merge_into' in C.ACTIONS), 'keyword merge is not a capability (O11)');
});

test('duplicate_of must point to a retrieved, retained keyword', () => {
  const b = BENCH['B1-r1'];
  const env = C.validate(b.answer, ctxOf(b)).envelope;
  const bad = JSON.parse(JSON.stringify(env));
  const g = bad.plan.groups.find((x) => x.items.some((i) => i.proposed && i.proposed.duplicate_of));
  const it = g.items.find((i) => i.proposed && i.proposed.duplicate_of);
  it.proposed.duplicate_of = g.items.find((i) => i !== it).ref; // points at another excluded record
  assert.match(errors(C.validate(fence(bad), ctxOf(b))).map((i) => i.message).join(), /is itself excluded|cannot duplicate itself/);
});

test('coverage is system-derived and honest; next comes from the ledger', () => {
  const b = BENCH['B1-r1'];
  const ctx = { ...ctxOf(b), next: { keyword: { resource: 'keyword_inventory', page: 2 } } };
  const v = C.validate(b.answer, ctx, { lookup: () => ({}) });
  const c = v.hydrated.groups[0].coverage;
  assert.equal(c.total, 3741);
  assert.equal(c.retrieved, 25);
  assert.equal(c.status, 'incomplete');
  assert.deepEqual(c.next, { resource: 'keyword_inventory', page: 2 });
  assert.match(c.text, /Đã đọc 25\/3\.741 · Đánh giá 25 · Đề xuất \d+ · Chưa đầy đủ/);
});

test('index hint: authoritative publish year only, encoded site: link, stored Index Health passthrough, no claim', () => {
  const now = new Date('2026-12-07T00:00:00Z');
  const h = C.indexHint({ published_at: '2025-03-01', url: 'https://mayhopphat.com/tin-tuc/a.html', created_at: '2020-01-01' }, 'article.rewrite', now);
  assert.equal(h.year, 2025);
  assert.equal(h.warn, true);
  assert.equal(h.google_url, 'https://www.google.com/search?q=site%3Ahttps%3A%2F%2Fmayhopphat.com%2Ftin-tuc%2Fa.html');
  const old = C.indexHint({ published_at: '2024-12-31', url: 'https://x/y' }, 'article.rewrite', now);
  assert.equal(old.warn, false);
  const noDate = C.indexHint({ created_at: '2026-06-01', url: null }, 'article.full_rewrite', now);
  assert.equal(noDate.year, null, 'created_at is never used as publication date');
  assert.equal(noDate.google_url, null);
  assert.equal(C.indexHint({ published_at: '2026-01-01', url: 'u' }, 'article.quick_fix', now).warn, false, 'quick fix does not show the warning');
});
