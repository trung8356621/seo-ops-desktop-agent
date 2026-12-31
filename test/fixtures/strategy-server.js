'use strict';

/**
 * SYNTHETIC strategies of 6 websites for the screens of Chiến lược chủ đề, in the answer shapes of FoundationNativeService
 * and IndustryContextNativeService. It keeps state: saving, approving, adding, pausing and the ratio change what the next
 * read returns. Not the real backend: its rules are tested there (PHPUnit).
 *
 *   1 draft with changes · 2 draft without a change · 3 topics proposed by the Agent · 4 nothing waiting
 *   5 no strategy yet · 6 cannot be read while p.state.broken has 6
 *
 * const p = strategyServer({ sites }); server.workflowFixtures = p.handlers; p.state, p.calls.
 */
const NODES = ['Chất liệu và phụ kiện', 'Quy trình sản xuất', 'In ấn và thêu logo', 'Quà tặng doanh nghiệp', 'Balo học sinh', 'Balo laptop', 'Túi vải canvas', 'Túi vải không dệt', 'Túi giữ nhiệt', 'Báo giá và chi phí', 'Kiểm định chất lượng', 'Đồng phục và sự kiện', 'Bảo quản sản phẩm', 'Xu hướng thiết kế', 'Vận chuyển và giao hàng']
  .map((name, i) => ({ id: `n${i + 1}`, name, topics: [] }));
const OBJECTIVES = ['GEO', 'Traffic', 'Conversion', 'Other'];
const T = (id, name, nodes, extra = {}) => ({
  id, name, status: 'active', origin: 'initialization', created_in: 1, objective: OBJECTIVES[nodes[0] % 4], skill_node_ids: nodes.map((n) => `n${n}`), supports_product: nodes[0] % 2 === 0,
  goal: `Giúp người mua hiểu **${name.toLowerCase()}** trước khi gửi yêu cầu báo giá.\n\n- Trả lời các câu hỏi khách hỏi nhiều nhất.\n- Dẫn về trang sản phẩm phù hợp.`,
  audience: 'Phụ trách mua hàng của doanh nghiệp, đặt từ 100 sản phẩm.', content_scope: `Hướng dẫn, so sánh và bảng quy cách về ${name.toLowerCase()}.`,
  reason: '- Kiến thức ngành có đủ quy cách và ví dụ.\n- Nghiên cứu thị trường ghi nhận nhu cầu ổn định trong 12 tháng.', content_ideas: [], ...extra,
});
const TOPICS = {
  1: [T('d11', 'Balo quà tặng doanh nghiệp', [4, 3]), T('d12', 'Balo laptop cho nhân viên', [6, 4]), T('d13', 'In logo lên balo', [3, 2]), T('d14', 'Chọn chất liệu balo', [1]), T('d15', 'Chi phí đặt balo số lượng lớn', [10, 4])],
  2: [T('d21', 'Quy trình may balo theo yêu cầu', [2, 11]), T('d22', 'Kiểm tra chất lượng trước khi giao', [11, 2]), T('d23', 'Balo học sinh đồng phục', [5, 12]), T('d24', 'Báo giá xưởng may', [10])],
  3: [T('d31', 'Túi vải không dệt in logo', [8, 3], { depends_on_gaps: ['competitors/c1'] }), T('d32', 'Túi vải cho hội nghị, sự kiện', [12, 8]), T('d33', 'Độ bền vải không dệt', [1, 8]), T('d34', 'Túi vải siêu thị', [8], { status: 'paused' })],
  4: [T('d41', 'Túi canvas thời trang', [7, 14]), T('d42', 'Túi canvas quà tặng', [7, 4]), T('d43', 'In lụa trên vải canvas', [3, 7]), T('d44', 'Bảo quản túi canvas', [13, 7]), T('d45', 'Cách may túi canvas cơ bản', [])],
  6: [T('d61', 'Balo quà tặng sự kiện', [4, 12]), T('d62', 'Xưởng may tại TP.HCM', [2])],
};
const DIRECTION = {
  1: 'Website chính về **balo quà tặng doanh nghiệp**: tư vấn chọn mẫu, in logo và đặt số lượng lớn.', 2: 'Kể đúng năng lực xưởng: quy trình, kiểm tra chất lượng và báo giá sản xuất theo yêu cầu.',
  3: 'Phụ trách túi vải không dệt cho hội nghị, siêu thị và sự kiện.', 4: 'Phụ trách túi canvas: thời trang, quà tặng và cách in trên vải.', 5: 'Phụ trách balo học sinh và đồng phục trường học.', 6: 'Giới thiệu công ty, chứng nhận và các dự án đã làm.',
};
const clone = (x) => JSON.parse(JSON.stringify(x));
const fail = (status, message) => Promise.reject(Object.assign(new Error(message), { status, body: { error: { code: 'strategy_rejected', message } } }));

function strategyServer({ sites, firstDraft = false, confirmed = true, unverified = null }) {
  const calls = [];
  const state = { broken: new Set([6]), confirmed, slow: 0, sites: {} };
  const rev = (version, status, directions, more = {}) => ({ version, status, created_at: '2026-12-20T03:00:00Z', approved_at: status === 'draft' ? null : `2026-12-${10 + version}T03:00:00Z`, new_article_ratio: null, idea_warnings: [], body: { business_profile: 'Công ty may balo (dữ liệu thử).', directions, core_topics: [], support_topics: [] }, ...more });
  for (const s of sites) {
    const t = clone(TOPICS[s.site_id] || []);
    const x = { active: null, draft: null, old: [], first: [], proposals: [], first_state: 'none', verified: [1, 3, 4].includes(s.site_id) && s.site_id !== unverified };
    if (t.length) {
      x.old = [rev(1, 'superseded', t.slice(0, 3), { change_note: 'Bộ chủ đề đầu tiên' })];
      x.active = rev(2, 'active', t, { new_article_ratio: s.site_id === 1 ? 80 : null, change_note: 'Bổ sung chủ đề theo nghiên cứu tháng 12' });
      x.first_state = 'confirmed';
    }
    state.sites[s.site_id] = x;
  }
  const s1 = state.sites[1];
  s1.active.body.audiences = '- Bộ phận hành chính, nhân sự.\n- Công ty tổ chức sự kiện.';
  s1.active.body.goals = 'Tăng yêu cầu báo giá từ khách doanh nghiệp.';
  s1.draft = rev(3, 'draft', [
    { ...clone(TOPICS[1][0]), goal: 'Giữ nhóm **quà tặng cuối năm** và mở thêm quà tặng nội bộ.\n\n- Trả lời câu hỏi về thời gian sản xuất.\n- Dẫn về trang bộ sưu tập quà tặng.' }, ...clone(TOPICS[1].slice(1, 4)),
    { ...clone(TOPICS[1][4]), status: 'paused' }, T('d16', 'Balo sự kiện và hội nghị', [12, 4], { origin: 'generated', created_in: 3 }),
  ], { change_note: 'Thêm mảng sự kiện, tạm dừng nhóm chi phí', new_article_ratio: 80, idea_warnings: [{ direction: 'Balo sự kiện và hội nghị', message: 'Chủ đề này chưa có ý tưởng nội dung.' }] });
  s1.draft.body.audiences = s1.active.body.audiences;
  s1.draft.body.goals = 'Tăng yêu cầu báo giá từ khách doanh nghiệp và công ty sự kiện.';
  // What a keyword survey used to leave behind: the version in effect + a summary that says nothing.
  if (state.sites[2]) { state.sites[2].draft = rev(3, 'draft', clone(TOPICS[2]), { provenance: { source: 'agent_post_audit_twostage' } }); state.sites[2].draft.body.foundation_summary = 'Topic mới đề xuất: 0 nhóm.'; }
  if (state.sites[3]) state.sites[3].proposals = [T('', 'Túi giữ nhiệt quảng cáo', [9, 3], { focus: 'Mảng mới' }), T('', 'Túi vải đựng quà Tết', [4, 8], { focus: 'Theo mùa' })].map(({ id, status, ...d }) => ({ ...d, content_ideas: ['Chọn kích thước theo quà', 'So sánh ba kiểu in', 'Thời gian đặt trước Tết', 'Chi phí theo số lượng', 'Mẫu đã làm'] }));
  const five = ['Balo đồng phục trường học', 'Chọn balo theo cấp học', 'Balo chống gù lưng', 'In tên trường lên balo', 'Bảo quản balo học sinh'].map((name, i) => ({ ...T('', name, [5, i + 1]), selected: true, content_ideas: ['Hướng dẫn chọn', 'So sánh mẫu', 'Câu hỏi thường gặp', 'Bảng quy cách', 'Kinh nghiệm đặt hàng'] })).map(({ id, status, ...d }) => d);
  if (firstDraft && state.sites[5]) { state.sites[5].first = clone(five); state.sites[5].first_state = 'draft'; }

  const of = (i) => state.sites[Number(i.site_id)];
  const catalog = { available: true, semantic_ready: true, confirmed: true, status: 'active', active: { revision: 1, nodes: NODES }, draft: null };
  const pending = () => sites.filter(() => !state.confirmed).map((s) => ({ site_id: s.site_id, domain: s.domain }));
  const status = (i) => {
    const x = of(i);
    const topics = (x.active && x.active.body.directions) || [];
    return {
      site_id: Number(i.site_id), state: x.verified ? 'ready' : 'blocked', gate: true, unlocked: x.verified, unlocked_at: x.verified ? '2026-12-22T00:00:00Z' : null, verified_at: x.verified ? '2026-12-22T00:00:00Z' : null,
      industry_init: { step0_ready: true, ready: true, catalog_ready: true, can_start_strategy: true, state: 'confirmed', skill_catalog: catalog },
      strategy_init: {
        state: x.first_state, confirmed_version: x.active ? x.active.version : null, can_start_orientations: state.confirmed, cluster_direction_ready: state.confirmed, cluster_direction_pending_sites: pending(), idea_warnings: [], skill_catalog: catalog,
        ...(x.first.length ? { draft: { directions: clone(x.first), skill_node_ids: ['n5'], skill_node_reasons: [] } } : {}), ...(x.proposals.length ? { proposed_additions: { new: clone(x.proposals), already_in_registry: [], idea_warnings: [] } } : {}),
      },
      strategy: { active_version: x.active ? x.active.version : null, draft_version: x.draft ? x.draft.version : null, draft_has_changes: x.draft ? changes(x) : null, topics_summary: { total: topics.length, active: topics.filter((d) => d.status === 'active').length, paused: topics.filter((d) => d.status === 'paused').length } },
      coverage: { inventory_total: 200, evaluated: 200 }, applied: x.verified ? 200 : 0, reasons: [],
    };
  };
  const content = (r) => JSON.stringify([r.new_article_ratio, r.body.goals || '', r.body.audiences || '', r.body.directions.map((d) => [d.id, d.name, d.status, d.goal, d.audience, d.content_scope, d.skill_node_ids])]);
  const changes = (x) => !x.active || content(x.draft) !== content(x.active);
  const strategy = (i) => {
    const x = of(i);
    if (x.draft) x.draft.has_changes = changes(x);
    const all = [x.draft, x.active, ...x.old].filter(Boolean);
    return clone({ active: x.active, draft: x.draft, version: i.version ? all.find((r) => r.version === Number(i.version)) || null : null, history: all.map(({ body, ...h }) => h) });
  };
  const top = (x) => Math.max(0, ...[x.draft, x.active, ...x.old].filter(Boolean).map((r) => r.version));
  const publish = (x, directions, more = {}) => {
    const next = { ...rev(top(x) + 1, 'active', directions, { new_article_ratio: x.active ? x.active.new_article_ratio : null }), approved_at: '2026-12-31T03:00:00Z', ...more };
    if (x.active) { next.body = { ...x.active.body, directions }; x.old.unshift({ ...x.active, status: 'superseded' }); }
    x.active = next;
  };
  let seq = 900;
  const withIds = (list) => list.map((d) => ({ status: 'active', ...d, id: d.id || `d${seq += 1}` }));
  const exchange = (i) => {
    const after = new Map();
    const home = {};
    for (const v of i.versions) {
      const x = state.sites[v.site_id];
      if (!x.active || x.active.version !== v.version) return { status: 409, error: `STRATEGY_CHANGED: Chiến lược của website ${v.site_id} vừa được thay đổi. Chưa website nào được lưu. Hãy tải lại rồi xem lại các lượt hoán đổi.` };
      if (x.draft) return { status: 409, error: `STRATEGY_SWAP_DRAFT_OPEN: website ${v.site_id} có bản nháp chưa xử lý.` };
      after.set(v.site_id, clone(x.active.body.directions));
      for (const d of x.active.body.directions) home[d.id] = v.site_id;
    }
    for (const s of i.swaps) {
      const [a, b] = [after.get(s.site_a), after.get(s.site_b)];
      const [p, q] = [a.findIndex((d) => d.id === s.topic_a), b.findIndex((d) => d.id === s.topic_b)];
      if (p < 0 || q < 0) return { status: 422, error: 'DIRECTION_NOT_FOUND: không còn chủ đề này.' };
      [a[p], b[q]] = [b[q], a[p]];
    }
    const moves = [...after].flatMap(([id, topics]) => topics.filter((d) => home[d.id] !== id).map((d) => ({ topic_id: d.id, name: d.name, from: home[d.id], to: id })));
    return { after, moves };
  };
  const handlers = {
    'industry/overview': () => ({ industries: [{ key: 'balo', name: 'Balo túi xách', sites: sites.map((s) => ({ ...s, is_primary_domain: s.site_id === 1, industry_context_key: 'balo', step0: { step0_ready: true, knowledge_complete: true, catalog_ready: true, site_confirmed: true, completeness: { complete: true, core: true, discovery: true, breakout: true, match: true }, skill_catalog: catalog } })) }], primary_domain: { sites }, step0_ready_sites: sites, bound_unconfirmed_sites: [], bound_missing_core_sites: [], unbound_sites: [] }),
    'industry/summary': () => ({
      available: true, key: 'balo', name: 'Balo túi xách', industries: [{ key: 'balo', name: 'Balo túi xách' }], completeness: { complete: true, core: true, discovery: true, breakout: true, match: true },
      branches: Object.fromEntries(['core', 'discovery', 'breakout', 'match'].map((b, k) => [b, { active_id: k + 1, updated_at: '2026-12-10T08:00:00Z', expiry_status: 'fresh', stale: false, stats: {} }])),
      skill_catalog: { status: 'semantic_active', semantic_ready: true, has_draft: false, catalog_revision: 1, node_count: NODES.length, topic_count: 0, idea_count: 0, nodes: NODES.map((n) => ({ id: n.id, name: n.name, topic_count: 0, idea_count: 0 })) },
      sites: sites.map((s) => { const c = ['core', 'geo', 'traffic', 'engagement', 'expansion'].map((id) => ({ id, direction: 'Nội dung thử', weight: 20 })); return { ...s, is_primary_domain: s.site_id === 1, step0_ready: true, direction: state.confirmed ? DIRECTION[s.site_id] : null, direction_draft: DIRECTION[s.site_id], direction_confirmed_at: state.confirmed ? '2026-12-23T03:00:00Z' : null, criteria: state.confirmed ? state.criteria || c : null, criteria_draft: null }; }),
    }),
    'foundation/status': (i) => status(i),
    'foundation/strategy': (i) => (state.broken.has(Number(i.site_id)) ? fail(500, 'Máy chủ không trả lời.') : strategy(i)),
    'foundation/overview': (i) => ({ site_context: { company: 'Công ty May Thử Nghiệm', short_description: 'Xưởng may balo, túi xách theo yêu cầu.', website_type_label: 'Giới thiệu sản phẩm', identity: { domain: (sites.find((s) => s.site_id === Number(i.site_id)) || {}).domain }, verified_product_cats: { total: 14 }, important_pages: { total: 22 }, domain_link_list: { total: 310 } } }),
    'foundation/strategy-save': (i) => { const x = of(i); if (!x.draft && x.active && content({ new_article_ratio: x.active.new_article_ratio, body: i.body }) === content(x.active)) return { draft: null, unchanged: true }; const v = x.draft ? x.draft.version : top(x) + 1; x.draft = rev(v, 'draft', withIds(i.body.directions), { change_note: i.change_note || null, new_article_ratio: x.active ? x.active.new_article_ratio : null }); x.draft.body = { ...i.body, directions: x.draft.body.directions }; return { draft: strategy(i).draft, unchanged: false }; },
    'foundation/strategy-close-draft': (i) => {
      const x = of(i);
      if (!x.draft || x.draft.version !== Number(i.version)) return fail(422, 'Phiên bản này không còn là bản nháp.');
      if (changes(x)) return fail(422, 'Bản nháp có thay đổi thật, cần xem và duyệt, không đóng được.');
      const closed = { ...x.draft, status: 'withdrawn' }; x.old.unshift(closed); x.draft = null;
      return { closed: clone(closed) };
    },
    'foundation/strategy-activate': (i) => {
      const x = of(i);
      if (!state.confirmed) return fail(422, 'Định hướng của nhóm website chưa được xác nhận.');
      if (!x.draft || x.draft.version !== Number(i.version)) return fail(409, 'Bản nháp đã thay đổi. Hãy tải lại rồi duyệt.');
      if (x.active) x.old.unshift({ ...x.active, status: 'superseded' });
      x.active = { ...x.draft, status: 'active', approved_at: '2026-12-31T03:00:00Z' }; x.draft = null;
      return strategy(i);
    },
    // The rules of MasterStrategyService::planSwaps in short: same versions, no open draft, all websites or none.
    'foundation/strategy-swap-preview': (i) => {
      const p = exchange(i);
      if (p.error) return fail(p.status, p.error);
      const said = state.warnings || {};
      return { moves: p.moves.map((m) => ({ ...m, warnings: said[m.topic_id] || [] })), sites: i.versions.map((v) => ({ site_id: v.site_id, version: v.version })) };
    },
    'foundation/strategy-swap': (i) => {
      const p = exchange(i);
      if (p.error) return fail(p.status, p.error);
      if (state.swapFails) { const message = state.swapFails; state.swapFails = null; return fail(500, message); }
      const strategies = {};
      for (const [id, topics] of p.after) if (p.moves.some((m) => m.to === id)) { publish(state.sites[id], topics, { change_note: 'Hoán đổi chủ đề', provenance: { source: 'topic_swap' } }); strategies[id] = clone(state.sites[id].active); }
      return { unchanged: !p.moves.length, ref: 'swap_test', moves: p.moves, strategies };
    },
    'foundation/direction': (i) => {
      const x = of(i);
      const t = clone(x.active.body.directions);
      const at = t.findIndex((d) => d.id === (i.direction || {}).id);
      if (i.op === 'add') { if (!x.verified) return fail(422, 'Kho từ khóa chưa áp dụng và xác minh.'); t.push(...withIds([{ ...i.direction, origin: 'manual' }])); } else if (at < 0) return fail(404, 'Không tìm thấy chủ đề.');
      else if (i.op === 'update') t[at] = { ...t[at], ...i.direction }; else t[at].status = i.op === 'pause' ? 'paused' : 'active';
      publish(x, t);
      return strategy(i);
    },
    'foundation/ratio': (i) => { const x = of(i); publish(x, x.active.body.directions, { new_article_ratio: i.new_article_ratio ?? null }); return strategy(i); },
    'foundation/orientation-save': (i) => { const x = of(i); x.first = clone(i.directions); x.first_state = 'draft'; return status(i); },
    'foundation/orientation-confirm': (i) => {
      const x = of(i);
      if (x.active) { const add = i.directions || x.proposals; publish(x, [...x.active.body.directions, ...withIds(clone(add).map((d) => ({ ...d, origin: 'generated' })))]); x.proposals = []; } else { publish(x, withIds(clone(i.directions || x.first).filter((d) => d.selected !== false))); x.first = []; x.first_state = 'confirmed'; }
      return status(i);
    },
    'foundation/orientation-dismiss-additions': (i) => { of(i).proposals = []; return status(i); },
  };
  for (const [k, fn] of Object.entries(handlers)) handlers[k] = (input) => { const i = input || {}; calls.push({ action: k, site: Number(i.site_id) || null, input: i }); return state.slow ? new Promise((r) => { setTimeout(r, state.slow); }).then(() => fn(i)) : fn(i); };
  return { handlers, state, calls, NODES, reads: (a, site = null) => calls.filter((c) => c.action === a && (site == null || c.site === site)).length };
}

module.exports = { strategyServer };
