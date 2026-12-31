'use strict';

/**
 * SYNTHETIC keyword store of 6 websites with the density of the real one (12.308 keywords), in the answer shapes of
 * KeywordStoreService. Not the real backend: its rules are tested there (PHPUnit). It keeps state: a blocked keyword
 * leaves the pool, a reopened one comes back, and the website is worked out again.
 *
 *   const k = keywordStoreServer({ sites }); server.workflowFixtures = { ...other, ...k.handlers }; k.calls, k.state
 *   k.state.cold: websites whose numbers are not kept yet · k.state.slow: ms per website · k.state.broken: Set of ids
 */
const STAGE_KIND = { case_study: 'unusable', outdated: 'unusable', hidden: 'unusable', quarantine: 'unusable', blocked: 'unusable', has_article: 'taken', held: 'taken', language: 'taken', filtered: 'filtered', near_article: 'selectable', repeat: 'selectable', open: 'selectable', priority: 'selectable' };
const BUCKETS = ['priority', 'open', 'article', 'held', 'duplicate', 'review'];
// Per website: case study, quarantine, has article, held, language, trùng bài, off strategy, junk, navigational, near, repeat, open, priority
const SHAPE = [
  [110, 34, 370, 30, 16, 104, 20, 14, 18, 150, 85, 88, 35], [0, 29, 357, 24, 5, 500, 71, 33, 20, 150, 71, 75, 13], [220, 47, 330, 20, 2, 80, 10, 7, 10, 140, 57, 82, 9],
  [30, 26, 84, 20, 0, 35, 5, 5, 5, 70, 27, 40, 22], [2746, 330, 1325, 37, 612, 467, 214, 190, 136, 425, 205, 283, 26], [494, 74, 423, 9, 67, 102, 50, 13, 10, 95, 96, 66, 8],
];
const COLS = [['case_study'], ['quarantine'], ['has_article'], ['held', 'open_task'], ['language'], ['filtered', 'existing_article'], ['filtered', 'kf_off_strategy'], ['filtered', 'kf_junk'], ['filtered', 'navigational'], ['near_article', 'near_article'], ['repeat', 'same_search'], ['open'], ['priority']];
const TOPICS = ['Dòng sản phẩm chủ lực: túi vải đay và túi giữ nhiệt', 'Trung tâm tri thức kỹ thuật về vật liệu, cấu tạo, in thêu', 'Mở rộng dòng chuyên dụng: túi mỹ phẩm, balo du lịch, túi máy ảnh', 'Hồ sơ xưởng và giải pháp đặt may tổng hợp', 'Phục hồi lưu lượng, tối ưu truy vấn đặt may cận top', 'Quà tặng doanh nghiệp theo dịp'];
const WHAT = ['túi giữ nhiệt', 'balo laptop', 'túi vải canvas', 'túi vải đay', 'balo học sinh', 'túi đựng mỹ phẩm', 'cặp công sở', 'túi rút', 'balo du lịch', 'túi tote', 'vali vải', 'túi đeo chéo'];
const HOW = ['in logo', 'đặt may', 'giá sỉ', 'cho doanh nghiệp', 'theo yêu cầu', 'số lượng ít', 'chống nước', 'quà tặng', 'cho nhân viên', 'khổ lớn', 'may sẵn', 'giao nhanh'];
const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
const bucketOf = (r) => ({ priority: 'priority', open: 'open', has_article: 'article', held: 'held', repeat: r.reason === 'same_search' ? 'duplicate' : 'review', near_article: 'review' }[r.stage] || (r.reason === 'existing_article' ? 'article' : null));

function keywordStoreServer({ sites, strategies = true }) {
  const calls = [];
  const state = { cold: new Set(sites.map((s) => s.site_id)), slow: 0, broken: new Set(), decisions: {}, rows: new Map(), stale: new Map(), blockedNote: {}, surveys: [] };
  let next = 1000;
  sites.forEach((s, i) => {
    const rows = [];
    COLS.forEach(([stage, reason = null], c) => {
      for (let n = 0; n < SHAPE[i % 6][c]; n++) {
        const id = next++;
        const topicAt = (n * 7 + c) % 9;
        const tied = ['priority', 'has_article', 'near_article', 'held', 'repeat'].includes(stage) || reason === 'existing_article' ? topicAt < 5 : false;
        const several = stage === 'priority' ? !tied : topicAt === 5 && tied === false && stage !== 'open' && STAGE_KIND[stage] !== 'unusable';
        rows.push({
          keyword_id: id, phrase: `${WHAT[(n + c) % 12]} ${HOW[Math.floor(n / 12 + c) % 12]}${n >= 144 ? ` mẫu ${n}` : ''}`, stage, reason, note: reason === 'same_search' ? 'túi giữ nhiệt in logo' : null,
          article: ['has_article', 'near_article'].includes(stage) || reason === 'existing_article' ? { id: 5000 + n, title: `Bài viết mẫu số ${n + 1} về ${WHAT[(n + c) % 12]}` } : null,
          rank: STAGE_KIND[stage] === 'selectable' ? n + (13 - c) * 1000 : null, impressions: n % 5 === 0 ? 40 + n : null,
          state: stage === 'priority' ? (n % 4 ? 'fit' : 'recheck') : reason === 'kf_off_strategy' ? 'off_strategy' : n % 6 === 0 ? 'not_surveyed' : 'unknown', relevance: 'support', surveyed_version: 2,
          topic_id: tied ? `t${i}${topicAt}` : null, topic_name: tied ? TOPICS[topicAt] : null, basis: tied ? 'topic_name' : several ? 'several_topics' : null, match: tied ? WHAT[(n + c) % 12] : null, candidates: several ? [`t${i}0`, `t${i}2`] : [], group: 'n1',
        });
      }
    });
    state.rows.set(s.site_id, rows);
  });

  const count = (list, fn) => list.reduce((a, x) => { const k = fn(x); if (k) a[k] = (a[k] || 0) + 1; return a; }, {});
  const summary = (id) => {
    const i = sites.findIndex((s) => s.site_id === id);
    const rows = state.rows.get(id);
    const stages = { ...Object.fromEntries(Object.keys(STAGE_KIND).map((k) => [k, 0])), ...count(rows, (r) => r.stage) };
    const kinds = count(rows, (r) => STAGE_KIND[r.stage]);
    const blank = () => Object.fromEntries(BUCKETS.map((b) => [b, 0]));
    const topics = strategies ? TOPICS.map((name, t) => ({ id: `t${i}${t}`, name, content_key: `k${t}`, ...blank() })) : [];
    const rest = { several: blank(), none: blank() };
    const states = { not_surveyed: 0, fit: 0, off_strategy: 0, recheck: 0, unknown: 0 };
    for (const r of rows) {
      const b = bucketOf(r);
      if (STAGE_KIND[r.stage] === 'selectable') states[r.state] += 1;
      if (b) (topics.find((t) => t.id === r.topic_id) || rest[r.basis === 'several_topics' ? 'several' : 'none'])[b] += 1;
    }
    const usable = rows.length - (kinds.unusable || 0);
    return {
      counts: { total: rows.length, usable, unwritten: usable - (kinds.taken || 0), selectable: kinds.selectable || 0, distinct: stages.open + stages.priority, priority: stages.priority, decisions: state.decisions[id] || 0, recheck: states.recheck, not_surveyed: states.not_surveyed, to_survey: rows.filter((r) => ['recheck', 'not_surveyed'].includes(r.state) && !['quarantine', 'blocked'].includes(r.stage)).length },
      stages, filtered: count(rows, (r) => (r.stage === 'filtered' ? r.reason : null)), states, topics, without_topic: rest, strategy_version: strategies ? 3 : null, read_failed: false, truncated: false, computed_at: new Date().toISOString(),
    };
  };
  const kept = new Map();
  const later = (fn) => (state.slow ? new Promise((resolve, reject) => { setTimeout(() => { try { resolve(fn()); } catch (e) { reject(e); } }, state.slow); }) : fn());
  const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, body: { error: { code, message } } }); };
  const log = (action, fn) => (input) => { calls.push({ action, input }); return Promise.resolve().then(() => fn(input)); };
  const find = (i) => { const r = (state.rows.get(Number(i.site_id)) || []).find((x) => x.keyword_id === Number(i.keyword_id)); return r || fail(404, 'keyword_not_found', 'Từ khóa không có trong kho của website này.'); };
  const domain = (id) => sites.find((s) => s.site_id === id).domain;
  const handlers = {
    'keyword-store/overview': log('overview', () => {
      const rows = sites.filter((s) => kept.has(s.site_id)).map((s) => ({ site_id: s.site_id, domain: s.domain, stale: state.cold.has(s.site_id), ...kept.get(s.site_id) }));
      return { sites: rows, pending: [...state.cold], counts: {}, stages: {} };
    }),
    'keyword-store/site': log('site', (i) => later(() => {
      const id = Number(i.site_id);
      if (state.broken.has(id)) fail(500, 'server_error', 'Máy chủ không trả lời.');
      if (state.cold.has(id) || !kept.has(id)) { kept.set(id, summary(id)); state.cold.delete(id); }
      return { site_id: id, domain: domain(id), ...kept.get(id) };
    })),
    'keyword-store/search': log('search', (i) => {
      const q = fold(i.q || '');
      const hits = [];
      for (const s of sites) {
        if (i.site_id && Number(i.site_id) !== s.site_id) continue;
        for (const r of state.rows.get(s.site_id)) {
          if (i.topic && !(i.topic === 'several' ? r.basis === 'several_topics' : i.topic === 'none' ? !r.topic_id && r.basis !== 'several_topics' : r.topic_id === i.topic)) continue;
          if ((i.bucket && bucketOf(r) !== i.bucket) || (i.stage && ![r.stage, STAGE_KIND[r.stage]].includes(i.stage)) || (i.reason && !String(i.reason).split(',').includes(r.reason)) || (i.state && r.state !== i.state) || (q && !fold(r.phrase).includes(q))) continue;
          hits.push({ site_id: s.site_id, domain: s.domain, bucket: bucketOf(r), ...r });
        }
      }
      hits.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.phrase.localeCompare(b.phrase, 'vi'));
      const per = Number(i.per_page) || 50;
      const page = Number(i.page) || 1;
      return { items: hits.slice((page - 1) * per, page * per), total: hits.length, page, per_page: per };
    }),
    'keyword-store/show': log('show', (i) => {
      const r = find(i);
      const out = r.stage === 'quarantine' || r.stage === 'blocked';
      return { site_id: Number(i.site_id), domain: domain(Number(i.site_id)), bucket: bucketOf(r), ...r, group_name: 'Chất liệu và phụ kiện', site_topic: { id: 7, name: 'Túi giữ nhiệt' }, candidate_topics: r.candidates.map((c) => TOPICS[Number(c.slice(-1))]),
        survey: r.state === 'not_surveyed' ? null : { at: '2026-12-20 03:00:00', reason: 'Người tìm muốn đặt may số lượng lớn, hợp với nhóm sản phẩm chính của website.' },
        quarantine: out ? { reason: state.blockedNote[r.keyword_id] || 'Chữ kêu gọi bấm, không phải từ khóa', source: r.stage === 'blocked' ? 'manager_block' : 'foundation', at: '2026-12-21T03:00:00Z' } : null,
        plans: r.keyword_id % 3 === 0 ? [{ plan_ref: 'cp_1', plan: 'Kế hoạch 01/2027', plan_status: 'open', state: 'excluded', at: '2026-12-30 04:00:00', reason: null, task_id: null, decisions: [{ decision: 'excluded', code: 'period', note: null, by: 'manager', at: '2026-12-30T04:00:00Z' }] }] : [], elsewhere: [] };
    }),
    'quarantine/add': log('quarantine.add', (i) => {
      for (const id of i.ids) { const r = find({ site_id: i.site_id, keyword_id: id }); r.was = r.stage; r.stage = i.block ? 'blocked' : 'quarantine'; r.wasReason = r.reason; r.reason = null; state.blockedNote[id] = i.reason || null; }
      state.cold.add(Number(i.site_id));
      return { quarantined: i.ids.length };
    }),
    'quarantine/restore': log('quarantine.restore', (i) => {
      for (const id of i.ids) { const r = find({ site_id: i.site_id, keyword_id: id }); r.stage = r.was || 'open'; r.reason = r.was ? r.wasReason : null; }
      state.cold.add(Number(i.site_id));
      return { restored: i.ids.length };
    }),
  };
  return { handlers, calls, state, summary };
}

module.exports = { keywordStoreServer };
