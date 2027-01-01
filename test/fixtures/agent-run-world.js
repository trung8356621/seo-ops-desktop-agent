'use strict';

/**
 * SYNTHETIC SEO-OPS of 6 websites for orders to the Agent, in the answer shapes of the real services (recorded once in
 * agent-run-backend.json). Reads only: a write action is not known here and fails the test. Not the real backend.
 *   1 plenty of keywords · 2 short of keywords in the trial plan · 3 "Chưa xác định" has many · 6 cannot be read (state.broken)
 */
const { keywordStoreServer } = require('./keyword-store-server');
const { strategyServer } = require('./strategy-server');

const SITES = ['congtybalo.test', 'xuongmay.test', 'maytuivai.test', 'maytuicanvas.test', 'balohocsinh.test', 'hopphat.test'].map((domain, i) => ({ site_id: i + 1, domain }));
const LAYERS = ['industry_context', 'market_research', 'website_direction', 'master_strategy', 'keyword_foundation', 'business_facts'];
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, body: { error: { code, message } } }); };

function agentRunWorld({ sites = SITES, broken = [6] } = {}) {
  const ks = keywordStoreServer({ sites });
  const st = strategyServer({ sites });
  const state = { broken: new Set(broken), down: new Set(), hold: null, holdOnly: null }; // hold: a promise the reads wait for; holdOnly: just this action
  st.state.broken = state.broken;
  ks.state.broken = state.broken;
  // The store tells the same story as the trial: website 2 has four keywords left, the others were written.
  (ks.state.rows.get(2) || []).filter((r) => ['near_article', 'repeat', 'open', 'priority'].includes(r.stage)).slice(0, -4).forEach((r) => Object.assign(r, { stage: 'has_article', reason: null, rank: null, article: { id: 7000 + r.keyword_id, title: `Bài viết về ${r.phrase}` } }));
  const calls = [];
  const dead = (id) => state.broken.has(Number(id));
  const pick = (i) => sites.filter((s) => !i.site_ids || i.site_ids.map(Number).includes(s.site_id));

  const own = {
    'planning/prepare-readiness': () => ({ checked_at: '2027-01-01T02:00:00Z', ready: false, sites: sites.map((s) => ({ site_id: s.site_id, domain: s.domain, ready: !dead(s.site_id) && s.site_id !== 5 })), blocking: sites.flatMap((s) => (dead(s.site_id) ? [{ site_id: s.site_id, step: 'website-direction', reason: 'prepare_status_unavailable', message: 'Chưa đọc được trạng thái Prepare.' }] : s.site_id === 5 ? [{ site_id: 5, step: 'master-strategy', reason: 'master_strategy_required', message: 'Chưa có Chiến lược chủ đề được duyệt.' }] : [])) }),
    'planning/prepare-audit': (i) => ({ checked_at: '2027-01-01T02:00:00Z', sites: pick(i).map((s, n) => {
      const layer = (k) => (dead(s.site_id) && k === 'business_facts' ? { status: 'unreadable', ref: null, approved_at: null, reason: 'read_failed', error: 'Chưa đọc được dữ liệu này.' } : s.site_id === 5 && k === 'master_strategy' ? { status: 'missing', ref: null, approved_at: null } : { status: 'ok', ref: `${k}:${s.site_id}:2`, approved_at: '2026-12-15 09:00:00' });
      return { order: n + 1, site_id: s.site_id, domain: s.domain, state: dead(s.site_id) ? 'unreadable' : s.site_id === 5 ? 'incomplete' : 'ready', layers: Object.fromEntries(LAYERS.map((k) => [k, layer(k)])), issues: s.site_id === 5 ? [{ layer: 'master_strategy', code: 'missing', severity: 'blocking', message: 'Chưa có Chiến lược chủ đề được duyệt.', fix: { view: 'prepare', step: 'master-strategy', screen: null, site_id: 5, label: 'Mở Chiến lược chủ đề' } }] : [] };
    }) }),
    'planning/plan-simulate': (i) => {
      const per = i.articles_per_writer || 40;
      const rows = pick(i).map((s, n) => {
        const target = Math.round((per * 3 - 10) / (i.share_scope === 'cluster' ? sites : pick(i)).length);
        if (dead(s.site_id)) return { order: n + 1, site_id: s.site_id, domain: s.domain, status: 'unreadable', target, shortage: target, reasons: [{ code: 'unreadable', message: 'Chưa đọc được kho từ khóa.' }], read_errors: [{ source: 'keyword_foundation', message: 'Chưa đọc được Kho từ khóa.' }] };
        const short = s.site_id === 2 ? Math.max(0, target - 4) : 0;
        return { order: n + 1, site_id: s.site_id, domain: s.domain, status: short ? 'short' : 'ok', weight: 16.67, target, planned: target - short, available: short ? 4 : 80, shortage: short, by_kind: { new: { target, planned: target - short, available: short ? 4 : 80, shortage: short } }, excluded: short ? [{ code: 'existing_article', count: 500 }] : [], held_by_plans: [], reasons: short ? [{ code: 'too_few_candidates', message: `Thiếu ${short} bài viết mới: chỉ có 4 từ khóa dùng được.` }] : [], read_errors: [], basis_ref: `b${s.site_id}`, samples: [] };
      });
      return { version: 'planning-simulation.v1', simulated: true, month: i.month, capacity: { articles_per_writer: per, source: i.articles_per_writer ? 'input' : 'settings', team_capacity: per * 3, used: 10, total: per * 3 - 10, writers: [['An', 6], ['Bình', 4], ['Chi', 0]].map(([name, used], n) => ({ id: n + 1, name, capacity: per, used, remaining: per - used })) }, sites: rows, duplicates: [], duplicate_count: 0, notes: ['Đây là bản lập thử: chưa tạo kế hoạch, chưa giữ từ khóa, chưa giao bài cho ai.'] };
    },
    'planning/prepare-impact': (i) => {
      const strategy = st.state.sites[i.site_id];
      const id = i.change.topic_ids && i.change.topic_ids[0];
      const topic = strategy && strategy.active && strategy.active.body.directions.find((d) => d.id === id);
      if (i.change.kind === 'topic' && !topic) fail(422, 'planning_invalid', 'Chủ đề này không có trong chiến lược đang dùng.');
      return {
        site_id: i.site_id, layer: i.layer, change: { kind: i.change.kind, has_change: true, topics: topic ? [{ id, name: topic.name, change: 'changed' }] : [] }, impact: 'affected', message: 'Có ảnh hưởng.', counts: {},
        sessions: [{ session_ref: 'ps_1', title: 'Kế hoạch tháng 1', certainty: 'unknown', why: 'Kế hoạch không ghi được lập từ bản chiến lược nào.' }], plans: [{ plan_ref: 'cp_2', title: 'Viết mới tháng 1', certainty: 'possible', why: '2 mục gần với chủ đề.' }],
        items: [{ item_id: 1, text: 'balo quà tặng cao cấp', site_id: i.site_id, state: 'approved', certainty: 'certain', why: 'Mục ghi mã chủ đề.' }, { item_id: 2, text: 'quà tặng nhân viên', site_id: i.site_id, state: 'candidate', certainty: 'possible', why: 'Trùng chữ.' }],
        tasks: [{ task_id: 91, title: 'Balo quà tặng cuối năm', site_id: i.site_id, stage: 'written', certainty: 'certain', why: 'Bài được giao từ mục trong kế hoạch.' }], blocks_handoff: { will_block: true, certainty: 'certain', message: 'Phần chưa giao sẽ không giao được.' }, suggestions: [], read_errors: [], notes: [],
      };
    },
  };
  const search = ks.handlers['keyword-store/search'];
  const handlers = { ...ks.handlers, ...st.handlers, ...own, 'keyword-store/search': (i) => (dead(i.site_id) ? fail(503, 'store_unavailable', 'Chưa đọc được kho từ khóa.') : search(i)) };
  const ask = (key) => async (input) => {
    calls.push({ action: key, input });
    if (state.down.has(key)) fail(500, 'server_error', 'x');
    const answer = () => handlers[key](input);
    return state.hold && (!state.holdOnly || state.holdOnly === key) ? state.hold.then(answer) : answer();
  };
  const READS = [...Object.keys(own), 'keyword-store/overview', 'keyword-store/site', 'keyword-store/search', 'keyword-store/show', 'foundation/strategy'];
  const workflowFixtures = Object.fromEntries(Object.keys(handlers).map((k) => [k, READS.includes(k) ? ask(k) : handlers[k]]));
  /** Same as adapter.workflow(): { status, body }. */
  const call = async (workflow, action, _method, data) => {
    const key = `${workflow}/${action}`;
    if (!READS.includes(key)) throw new Error(`not a read of this world: ${key}`);
    try { return { status: 200, body: JSON.parse(JSON.stringify(await workflowFixtures[key](data || {}))) }; } catch (e) { return { status: e.status || 500, body: e.body || { error: { message: e.message } } }; }
  };
  return { sites, state, calls, call, workflowFixtures, strategy: st, keywords: ks };
}

module.exports = { SITES, agentRunWorld };
