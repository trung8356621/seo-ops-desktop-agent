'use strict';
// UX 06 · Tổng quan Prepare: the rules of overviewModel.mjs. Illustrative data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const V2 = path.join(__dirname, '..', 'src', 'renderer', 'views', 'prepare', 'v2');
const load = (f) => import(pathToFileURL(path.join(V2, f)).href);

const PARTS = ['industry_context', 'market_research', 'website_direction', 'master_strategy', 'keyword_foundation', 'business_facts'];
const issue = (layer, code, severity, message = code) => ({ layer, code, severity, message });
const NO_FACTS = issue('business_facts', 'facts_not_set', 'info');
const site = (site_id, state, over = {}, issues = [NO_FACTS]) => ({ site_id, domain: `site${site_id}.test`, state, issues, layers: Object.fromEntries(PARTS.map((p) => [p, { status: over[p] || (p === 'business_facts' ? 'missing' : 'ok') }])) });
const done = { key: 'bags', name: 'Balo', assets: { industry: { effective: true } }, summary: { branches: {} }, researchLoad: null, research: { current_snapshot: { version: 1 }, open_session: null, latest_session: null } };
const row = (site_id, assets = {}) => ({ site_id, domain: `site${site_id}.test`, status: { owner_pending: 0, coverage: {} }, assets: { 'website-strategy': { effective: { version: 1 }, pending: null, review: false }, 'master-strategy': { effective: { version: 1 }, pending: [] }, foundation: { effective: null, pending: [] }, ...assets } });
const cluster = (ids, over = {}) => ({ ...done, sites: ids.map((id) => row(id)), ...over });
const ready = (...sites) => ({ status: 'ready', data: { checked_at: '2027-01-01T00:00:00Z', sites } });

test('ready is the answer of SEO-OPS: an optional part or a warning never takes it away', async () => {
  const m = await load('overviewModel.mjs');
  const audit = ready(site(1, 'ready'), site(2, 'ready', {}, [issue('keyword_foundation', 'foundation_strategy_mismatch', 'warning'), NO_FACTS]));
  const rows = m.siteRows(cluster([1, 2]), audit);
  assert.deepEqual(rows.map((r) => r.plan), ['ready', 'ready']);
  assert.equal(rows[0].cells.business_facts.state, 'none', 'optional and absent is not "còn thiếu"');
  assert.equal(rows[1].cells.keyword_foundation.state, 'review');
  const n = m.clusterNumbers(rows);
  assert.deepEqual([n.ready, n.incomplete, n.review, n.unread], [2, 0, 1, 0]);
  const h = m.headline(rows, audit);
  assert.equal(h.title, '2/2 website đủ điều kiện lập kế hoạch');
  assert.match(h.text, /không bắt buộc/);
});

test('a missing required part is named with its website, and the cell leads to the screen that mends it', async () => {
  const m = await load('overviewModel.mjs');
  const audit = ready(site(1, 'ready'), site(2, 'incomplete', { website_direction: 'missing' }, [issue('website_direction', 'website_direction_required', 'blocking')]));
  const rows = m.siteRows(cluster([1, 2]), audit);
  assert.deepEqual(rows[1].lacks, ['Định hướng website']);
  assert.match(m.headline(rows, audit).text, /site2\.test \(định hướng website\)/);
  assert.deepEqual(m.planGo(rows[1]), ['website-strategy', 'edit', { siteId: 2 }]);
  assert.deepEqual(m.planGo(rows[0]), ['planning']);
  const [notice] = m.dataNotices(rows);
  assert.equal(notice.kind, 'blocking');
  assert.match(notice.effect, /Chưa lập được kế hoạch/);
});

test('a read that failed is never a zero and never "missing"', async () => {
  const m = await load('overviewModel.mjs');
  const down = { status: 'error', kind: 'rate_limited', data: null };
  const rows = m.siteRows(cluster([1, 2]), down);
  const n = m.clusterNumbers(rows);
  assert.deepEqual([n.ready, n.incomplete, n.review, n.unread], [null, null, null, null]);
  assert.match(m.headline(rows, down).title, /^Chưa kiểm tra được/);
  assert.equal(rows[0].cells.master_strategy.state, 'ok', 'what the modules already read stays');
  const broken = m.siteRows(cluster([1]), ready(site(1, 'unreadable', { master_strategy: 'unreadable' }, [issue('master_strategy', 'unreadable', 'blocking')])));
  assert.equal(broken[0].plan, 'unread');
  assert.equal(broken[0].cells.master_strategy.state, 'unread');
  assert.deepEqual(broken[0].lacks, []);
  assert.equal(m.dataNotices(broken)[0].kind, 'unread');
  const slow = m.siteRows(cluster([1], { researchLoad: 'loading', research: null }), { status: 'loading', data: null });
  assert.equal(slow[0].cells.market_research.state, 'loading');
  // A website SEO-OPS left out of its answer is not "ready".
  assert.equal(m.siteRows(cluster([1, 9]), ready(site(1, 'ready')))[1].plan, 'unread');
});

test('decisions: no empty revision, no report without a change, no work an agent would start', async () => {
  const m = await load('overviewModel.mjs');
  const open = (o) => cluster([1], { research: { ...done.research, open_session: { status: 'review', session_ref: 'mr_x', ...o } } });
  const ids = (c, f) => m.decisions(c, f).own.map((t) => t.id);
  assert.deepEqual(ids(open({ trigger: 'revision', has_changes: false, changed_findings: 0 })), []);
  assert.deepEqual(ids(open({ trigger: 'refresh', has_changes: true, changed_findings: 0 })), []);
  assert.deepEqual(ids(open({ trigger: 'refresh', has_changes: true, changed_findings: 2 })), ['research-review']);
  assert.deepEqual(ids(open({ trigger: 'revision', has_changes: true, changed_findings: 0 })), ['research-review'], 'an edited summary is a change');
  const unread = cluster([1]); unread.sites[0].status = null; unread.sites[0].error = { message: 'HTTP 429' };
  assert.deepEqual([m.decisions(unread).own.length, m.decisions(unread).load], [0, 'failed'], 'a queue that was not read is not a decision, and the list is not called complete');
  const waits = cluster([1]); waits.sites[0].status.owner_pending = 4;
  assert.match(m.decisions(waits).own[0].text, /^4 từ khóa/);
  const none = cluster([1], { research: { current_snapshot: null, open_session: null, latest_session: null } });
  const d = m.decisions(none);
  assert.deepEqual([d.own.length, d.starts.map((t) => t.id)], [0, ['research-start']]);
  const rows = m.siteRows(none, { status: 'loading', data: null });
  assert.equal(m.agentJobs({ cluster: none, rows, starts: d.starts }).some((j) => j.id === 'research'), true);
});

test('business facts: waiting facts are a decision, no record is optional agent work', async () => {
  const m = await load('overviewModel.mjs');
  const facts = { ready: true, businesses: [{ key: 'b1', name: 'Xưởng A', site_ids: [1], facts: [{ kind: 'experience', status: 'pending', value: '20 năm' }] }] };
  const t = m.decisions(cluster([1]), facts).own.find((x) => x.step === 'facts');
  assert.deepEqual(t.go, { module: 'overview', screen: 'facts', params: { tab: 'facts', key: 'b1' } });
  const rows = m.siteRows(cluster([1]), ready(site(1, 'ready')));
  assert.equal(m.agentJobs({ cluster: cluster([1]), rows, facts: { ready: true, businesses: [] } }).at(-1).id, 'facts');
  assert.equal(m.agentJobs({ cluster: cluster([1]), rows, facts: null }).length, 0, 'facts not read: nothing is claimed');
});

test('agent work names the websites SEO-OPS points at, with a number only when it is known', async () => {
  const m = await load('overviewModel.mjs');
  const audit = ready(site(1, 'ready', {}, [issue('keyword_foundation', 'foundation_strategy_mismatch', 'warning')]), site(2, 'ready', {}, [issue('master_strategy', 'strategy_review_suggested', 'warning')]), site(3, 'ready', {}, []));
  const rows = m.siteRows(cluster([1, 2, 3]), audit);
  const jobs = m.agentJobs({ cluster: cluster([1, 2, 3]), rows, keywords: { sites: [{ site_id: 1, state: 'pending' }, { site_id: 3, counts: { to_survey: 12 } }] } });
  assert.deepEqual(jobs.find((j) => j.id === 'survey').sites.map((s) => [s.site_id, s.count]), [[1, null], [3, 12]]);
  assert.deepEqual(jobs.find((j) => j.id === 'strategy-review').sites.map((s) => s.site_id), [2]);
});

test('impact is said in plain words and never as "no effect" when something could not be read', async () => {
  const { impactText } = await load('overviewModel.mjs');
  assert.match(impactText({ impact: 'affected', sessions: [{ title: 'Kế hoạch tổng quan 01/2027', certainty: 'certain' }], plans: [], blocks_handoff: { will_block: false } }), /^Kế hoạch tổng quan 01\/2027 được lập từ bản trước\. Việc giao bài không bị chặn\./);
  assert.equal(impactText({ impact: 'none', sessions: [] }), 'Không có kế hoạch nào đang chạy bị ảnh hưởng.');
  assert.match(impactText({ impact: 'none', sessions: [], read_errors: ['x'] }), /Chưa đọc được đủ/);
});

test('no technical or English words reach the screen, and nothing runs from it', async () => {
  const { plainWords } = await load('overviewModel.mjs');
  assert.equal(plainWords('Nên refresh Master Strategy và Keyword Foundation.'), 'Nên cập nhật chiến lược chủ đề và kho từ khóa.');
  const ov = fs.readFileSync(path.join(V2, 'Overview.jsx'), 'utf8');
  assert.deepEqual([...new Set([...ov.matchAll(/api\.\w+\.\w+/g)].map((x) => x[0]))].sort(), ['api.industry.facts', 'api.planning.prepareAudit', 'api.planning.prepareImpact']);
});
