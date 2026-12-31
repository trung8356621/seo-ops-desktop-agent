'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { KeywordStore } = require('../src/main/adapters/seo-ops/keyword-store');
const { ContentPlanning } = require('../src/main/adapters/seo-ops/content-planning');
const { keywordStoreServer } = require('./fixtures/keyword-store-server');

const load = () => import('../src/renderer/views/prepare/v2/keywordStoreModel.mjs');
const sites = [1, 2, 3, 4, 5, 6].map((n) => ({ site_id: n, domain: `site${n}.test` }));
const server = () => {
  const s = keywordStoreServer({ sites });
  const store = new KeywordStore((wf, action, method, input) => s.handlers[`${wf}/${action}`](input));
  return { s, store };
};
const plain = (e) => ({ status: 'ready', data: e });

test('the store works without a screen, and a search sends only what was asked', async () => {
  const { s, store } = server();
  const one = await store.site(5);
  assert.equal(one.counts.total, 6996);
  const page = await store.search({ siteId: 5, stage: 'selectable', page: 3 });
  assert.deepEqual([page.total, page.page, page.items.length], [one.counts.selectable, 3, 50]);
  assert.deepEqual(s.calls[1].input, { site_id: 5, stage: 'selectable', page: 3, per_page: 50 });
  assert.throws(() => store.search({ bucket: 'x' }), /không hợp lệ/);
  const id = page.items[0].keyword_id;
  await store.block(5, id, 'Không nhận');
  assert.deepEqual(s.calls.at(-1).input, { site_id: 5, object_type: 'keyword', ids: [id], block: true, reason: 'Không nhận' });
  assert.equal((await store.show(5, id)).stage, 'blocked');
  await store.reopen(5, id);
  assert.equal((await store.site(5)).counts.selectable, one.counts.selectable);
});

test('a website without numbers is never counted as zero', async () => {
  const m = await load();
  const { store } = server();
  const over = await store.overview();
  assert.equal(over.pending.length, 6);
  const read = Object.fromEntries(await Promise.all([1, 2, 3, 4, 5].map(async (id) => [id, plain(await store.site(id))])));
  let x = m.clusterNumbers(sites, over, read);
  assert.deepEqual([x.counts, x.building, x.rows[5].state], [null, 1, 'loading'], 'no total while one is still worked out');
  x = m.clusterNumbers(sites, over, { ...read, 6: { status: 'error', data: null, message: 'Lỗi' } });
  assert.deepEqual([x.counts.total, x.partial, x.failed.map((r) => r.site_id)], [12308 - 1507, true, [6]]);
  x = m.clusterNumbers(sites, over, { ...read, 6: plain(await store.site(6)) });
  assert.deepEqual([x.counts.total, x.counts.selectable, x.counts.distinct, x.counts.priority, x.partial], [12308, 2318, 747, 113, false]);
  // The last numbers stay while new ones are worked out; the newer answer wins.
  const old = await store.overview();
  const stale = { ...old, pending: [2], sites: old.sites.map((r) => (r.site_id === 2 ? { ...r, stale: true } : r)) };
  assert.deepEqual([m.clusterNumbers(sites, stale).rows[1].state, m.clusterNumbers(sites, stale).counts.total], ['loading', 12308]);
  const newer = { ...old.sites[1], computed_at: '2999-01-01T00:00:00Z', counts: { ...old.sites[1].counts, total: 1 } };
  assert.equal(m.clusterNumbers(sites, stale, { 2: plain(newer) }).rows[1].data.counts.total, 1);
});

test('every number adds up and opens exactly the keywords it counts', async () => {
  const m = await load();
  const { store } = server();
  for (const { site_id: id } of sites) {
    const x = await store.site(id);
    const out = m.leftOut(x);
    assert.equal(out.reduce((a, r) => a + r.count, 0), x.counts.total - x.counts.distinct, 'left out + usable = the store');
    for (const r of out) assert.equal((await store.search({ siteId: id, ...r.filter })).total, r.count, r.id);
    for (const t of m.topicRows(x)) for (const b of m.bucketsOf(t)) assert.equal((await store.search({ siteId: id, topic: t.id, bucket: b.id })).total, b.count, `${t.name} ${b.id}`);
    const steps = m.funnel(x);
    for (const s of steps.slice(1)) assert.equal(s.out.reduce((a, o) => a + o.count, 0), s.less, s.id);
  }
});

test('a reason nobody named yet is still counted and can be opened', async () => {
  const m = await load();
  const rows = m.leftOut({ stages: { filtered: 5 }, filtered: { kf_junk: 2, quality_spam: 3 } });
  assert.deepEqual(rows.map((r) => [r.id, r.count, r.filter.reason]), [['junk', 2, 'kf_junk,kf_quarantine,junk_sentence,junk_no_words,junk_too_short,outdated'], ['other', 3, 'quality_spam']]);
});

test('work shows only when there is some, with its websites', async () => {
  const m = await load();
  const row = (id, counts) => ({ site_id: id, domain: `site${id}.test`, data: { counts } });
  assert.deepEqual(m.storeTasks([row(1, { decisions: 0, to_survey: 0 }), { site_id: 2, domain: 'x', data: null }], { 1: 0 }), []);
  const t = m.storeTasks([row(1, { decisions: 2, to_survey: 5 }), row(2, { decisions: 0, to_survey: 7 })], { 2: 4 });
  assert.deepEqual(t.map((x) => [x.id, x.count, x.sites.map((s) => s.site_id)]), [['decide', 2, [1]], ['apply', 4, [2]], ['survey', 12, [1, 2]]]);
});

test('an unknown topic is said to be unknown, never "fits"', async () => {
  const m = await load();
  assert.match(m.groundOf({ topic_id: null, basis: null }), /Chưa có căn cứ/);
  assert.match(m.groundOf({ topic_id: null, basis: 'group' }), /Chỉ biết nhóm kiến thức/);
  assert.match(m.groundOf({ topic_id: null, basis: 'several_topics' }), /nhiều chủ đề/);
  assert.match(m.groundOf({ topic_id: 't', basis: 'topic_name', match: 'túi giữ nhiệt' }), /túi giữ nhiệt/);
  assert.deepEqual(['blocked', 'quarantine', 'case_study', 'priority', 'held'].map((stage) => m.decisionOf({ stage })), ['reopen', 'reopen', null, 'block', 'block']);
  assert.equal(Object.keys(m.STATES).length, 5, 'chưa khảo sát, phù hợp, ngoài chiến lược, đánh giá lại, chưa xác định');
});

test('a reason goes with leaving an article out, not with putting it back', async () => {
  const calls = [];
  const p = new ContentPlanning({ adapter: { workflow: async (...a) => { calls.push(a); return { status: 200, body: {} }; } } });
  await p.exclude('cp_1', ['keyword:1'], true, 5, { code: 'off_strategy' });
  await p.exclude('cp_1', ['keyword:1'], false, 5, { code: 'off_strategy' });
  await p.exclude('cp_1', ['keyword:1'], true, 5);
  assert.deepEqual(calls.map((c) => [c[1], c[3].reason]), [['exclude', { code: 'off_strategy' }], ['include', undefined], ['exclude', undefined]]);
  const m = await load();
  assert.deepEqual(m.EXCLUDE_REASONS.map(([k]) => k), ['period', 'duplicate', 'off_strategy', 'junk', 'block']);
});

test('the history says that a plan was cancelled, and never guesses why a keyword was left out', async () => {
  const { historyText } = await load();
  assert.equal(historyText({ state: 'candidate', plan_status: 'cancelled' }, '29/12/2026'), 'Kế hoạch đã hủy, 29/12/2026.');
  assert.equal(historyText({ state: 'candidate', plan_status: 'candidates' }), 'Đang chờ Idea.');
  assert.equal(historyText({ state: 'excluded', plan_status: 'publishing', reason: 'Lý do viết của Idea' }), 'Đã loại. Không ghi lý do.');
  assert.equal(historyText({ state: 'excluded', plan_status: 'publishing', agent_skipped: true, reason: 'Trùng ý với bài 12.' }), 'Đã loại. Agent: Trùng ý với bài 12.');
  assert.equal(historyText({ state: 'excluded', plan_status: 'publishing', decisions: [{ code: 'off_strategy', note: 'Sai hướng' }] }), 'Đã loại. Ngoài chiến lược: Sai hướng.');
});

test('the Agent is asked why it skips a keyword, with the codes SEO-OPS knows for an Agent', () => {
  const { SYSTEM_SKILLS } = require('../src/main/adapters/seo-ops/skills');
  const s = SYSTEM_SKILLS.find((x) => x.id === 'new-content').content;
  for (const code of ['duplicate', 'off_strategy', 'period']) assert.ok(s.instructions.includes(`"${code}"`), code);
  assert.ok(!/"(junk|block)"/.test(s.instructions), 'junk and a block are for a person');
  assert.ok('skip_code' in JSON.parse(s.output_template).ideas[0]);
});
