'use strict';

/**
 * SYNTHETIC planning workflow of SEO-OPS for the Native Planning screens: 6 websites, 215 articles, 11 employees, in the
 * answer shapes of PlanningWorkflow. It keeps state, so approving, excluding, deciding and handing over change what the
 * next read returns. Not the real backend: the business rules are tested there (PHPUnit).
 *
 * const p = planningServer({ sites, phase }); server.workflowFixtures = p.handlers; p.state, p.calls.
 */
const crypto = require('node:crypto');

const MONTH = '2027-01';
const STAFF = ['Nguyễn Minh An', 'Trần Thu Bình', 'Lê Hoàng Chi', 'Phạm Gia Dũng', 'Vũ Khánh Hà', 'Đỗ Quang Huy', 'Bùi Ngọc Lan', 'Hồ Thanh Long', 'Ngô Phương Mai', 'Dương Đức Nam', 'Phan Bảo Trâm'].map((name, i) => ({ id: 101 + i, name }));
const TOPICS = ['balo quà tặng doanh nghiệp', 'xưởng may balo theo yêu cầu', 'túi vải không dệt in logo', 'balo học sinh đồng phục', 'túi canvas sự kiện', 'balo laptop công sở', 'túi giữ nhiệt', 'cặp hội nghị', 'balo du lịch', 'túi rút thể thao', 'quy trình may balo', 'chất liệu vải balo', 'báo giá in logo', 'quà tặng hội nghị'];
const TAILS = ['giá theo số lượng', 'cho đơn từ 100 cái', 'cách chọn chất liệu', 'mẫu đẹp năm 2027', 'thời gian sản xuất', 'kinh nghiệm đặt hàng', 'so sánh các kiểu in', 'lưu ý khi duyệt mẫu'];
const COUNTS = [[70, 12], [36, 8], [30, 8], [20, 6], [10, 5], [5, 5]]; // [new, rewrite] per website = 171 + 44 = 215
const fail = (status, message) => Promise.reject(Object.assign(new Error(message), { status, body: { error: { code: 'planning_rejected', message } } }));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function planningServer({ sites, phase = 'deploying', prepareReady = true }) {
  const calls = [];
  const state = { phase, prepareReady, revision: 3, weights: {}, decision: {}, handoffs: [], projects: [], settings: { projects_per_writer_month: 2, articles_per_project: 15, new_percent: 80, rewrite_percent: 20, site_weights: {} }, items: [], step: 0, agentDone: false, sync: null };
  let seq = 1000;
  sites.forEach((s, si) => {
    const [n, r] = COUNTS[si] || [4, 1];
    for (let i = 0; i < n + r; i += 1) {
      const kind = i < n ? 'new' : 'rewrite';
      const phrase = TOPICS[(i + si * 3) % TOPICS.length] + ' ' + TAILS[Math.floor(i / 3 + si) % TAILS.length];
      const id = ++seq;
      // Real mix of a running month: most handed over, some approved, some to read, a few without an Idea.
      const at = (i * 7 + si) % 20;
      const stage = phase === 'review' ? 'missing' : at < 12 ? 'handed' : at < 15 ? 'approved' : at < 18 ? 'review' : at === 18 ? 'missing' : i % 40 === 5 ? 'excluded' : 'approved';
      const title = cap(phrase) + (i % 2 ? ': hướng dẫn cho khách doanh nghiệp đặt lần đầu' : '');
      state.items.push({
        id, ref: (kind === 'new' ? 'keyword:' : 'article:') + id, site_id: s.site_id, kind, stage, plan_ref: kind === 'new' ? 'cp_new' : 'cp_rewrite', staff: STAFF[(i + si * 2) % STAFF.length].id,
        content_type: i % 4 === 1 ? 'product' : 'article', phrase, cluster: TOPICS[(i + si * 3) % TOPICS.length], links: [], brief: null, dup: null, open_task: at === 14 && i % 3 === 0,
        proposal: stage === 'missing' ? null : { title, primary_keyword: phrase, description: '- Người đọc: phụ trách mua hàng của doanh nghiệp.\n- Trả lời ngay câu hỏi về giá và số lượng tối thiểu.\n- Có bảng quy cách và ảnh xưởng.', writing_direction: 'Mở bài bằng tình huống đặt hàng thật, sau đó đi thẳng vào **bảng giá** và thời gian giao.', reason: 'Từ khóa đang có hiển thị nhưng chưa có trang trả lời đúng.', ...(i % 4 === 1 ? { product_type: 'Balo quà tặng', product_info: 'Vải polyester 600D, in lụa 2 màu.' } : {}) },
      });
    }
  });
  // Two topics that two websites both want; the Manager names the owner.
  const free = (si) => state.items.filter((i) => i.site_id === sites[si].site_id && ['approved', 'missing'].includes(i.stage) && !i.dup && !i.open_task);
  [['dup:aaaaaaaaaaaa', 0, 1], ['dup:bbbbbbbbbbbb', 1, 2]].forEach(([key, a, b]) => { const x = free(a)[0]; const y = free(b)[1]; if (x && y) { x.dup = key; y.dup = key; y.phrase = x.phrase; } });

  const session = () => ({
    session_ref: 'ps_test', title: 'Kế hoạch tổng quan 01/2027', status: { cancelled: 'cancelled', review: 'draft', analyzing: 'draft' }[state.phase] || 'approved', period_start: MONTH, period_end: MONTH, start_date: '2026-12-29', duration_months: 1,
    revision: state.revision, current_revision: state.revision, new_percent: state.settings.new_percent, rewrite_percent: 100 - state.settings.new_percent, created_at: '2026-12-29T03:00:00Z', approved_at: ['deploying', 'cancelled'].includes(state.phase) ? '2026-12-30T04:00:00Z' : null,
    history: [{ revision: 1, change_reason: 'Agent phân tích', created_at: '2026-12-29T04:00:00Z' }, { revision: 3, change_reason: 'Manager điều chỉnh phân bổ', created_at: '2026-12-30T03:00:00Z' }], eligibility: { eligible: true },
  });
  const live = () => state.items.filter((i) => i.stage !== 'excluded');
  const waiting = () => live().filter((i) => i.stage !== 'handed');
  const held = (i) => i.dup && state.decision[i.dup] && state.decision[i.dup] !== 'keep_all' && state.decision[i.dup] !== `keep_site:${i.site_id}`;
  const keyOf = (i) => `${i.site_id}:${i.ref}`;
  const domain = (id) => (sites.find((s) => s.site_id === Number(id)) || {}).domain;
  const nameOf = (id) => (STAFF.find((s) => s.id === Number(id)) || {}).name;
  const planOf = (kind) => ({
    plan_ref: 'cp_' + kind, plan_kind: 'child', status: 'ideas', title: kind === 'new' ? 'Viết mới 01/2027' : 'Viết lại 01/2027',
    items: state.items.filter((i) => i.kind === kind).map((i) => ({
      ref: i.ref, site_id: i.site_id, kind: i.kind, content_type: i.content_type, object_type: i.kind === 'new' ? 'keyword' : 'article', object_id: i.id, state: { missing: 'candidate', review: 'idea', approved: 'idea', handed: 'transferred', excluded: 'excluded' }[i.stage],
      approved_at: ['approved', 'handed'].includes(i.stage) ? '2026-12-30T05:00:00Z' : null, original: i.kind === 'new' ? { phrase: i.phrase } : { title: cap(i.phrase) }, proposal: i.proposal, brief: i.brief, instruction: i.brief, cluster: i.cluster, embed_links: i.links,
      task_id: i.stage === 'handed' ? i.id : null, handed_to: i.stage === 'handed' ? { staff_id: i.staff, staff_name: nameOf(i.staff), project_id: 900 + i.staff } : null,
    })),
  });
  const workPlan = () => {
    const rows = waiting().map((i) => ({
      key: keyOf(i), ref: i.ref, plan_ref: i.plan_ref, site_id: i.site_id, domain: domain(i.site_id), kind: i.kind, title: (i.proposal || {}).title || cap(i.phrase), keyword: i.phrase, status: held(i) ? 'held' : 'planned', writer_id: i.staff, staff_id: i.staff, priority: 'P2', priority_reason: 'Theo tỷ trọng website',
      exception_keys: i.dup ? [i.dup] : [], refusal: i.stage !== 'approved' ? 'not_approved' : i.open_task ? 'keyword_open_task' : null,
    }));
    const dups = [...new Set(state.items.filter((i) => i.dup && i.stage !== 'handed').map((i) => i.dup))].map((key) => {
      const two = state.items.filter((i) => i.dup === key);
      const d = state.decision[key] || null;
      return { key, type: 'cross_site_duplicate', severity: 'blocking', items: two.map(keyOf), decision: d, decision_source: d ? 'owner' : null, decision_required: !d, decidable: true, basis: 'none', message: `Chủ đề “${two[0].phrase}” có ở ${two.map((i) => domain(i.site_id)).join(' và ')}`, recommendation: 'Chưa đủ căn cứ để tự chọn. Website nào đang có trang gần chủ đề hơn thì nên giữ.', options: [...two.map((i) => `keep_site:${i.site_id}`), 'keep_all', 'hold_all'] };
    });
    return {
      month: MONTH, workdays: { first: '2027-01-04', last: '2027-01-29', count: 20, review_days: 2 }, items: rows, exceptions: dups, context: { consistent: true }, owner_review: { blocking_open: dups.filter((d) => !d.decision).length, ready_to_assign: state.phase === 'deploying' },
      totals: { items: rows.length, planned: rows.filter((r) => r.status === 'planned').length, held: rows.filter((r) => r.status === 'held').length, unplaced: 0 }, sites: sites.map((s) => ({ site_id: s.site_id, planned: rows.filter((r) => r.site_id === s.site_id).length, unplaced: 0 })),
      writers: STAFF.map((s) => ({ ...s, capacity_remaining: 30 - used(s.id), assigned: rows.filter((r) => r.staff_id === s.id && r.status === 'planned').length })), mix: { settings: { new: 80, rewrite: 20 } }, capacity: { staff: {} },
    };
  };
  const used = (id) => state.items.filter((i) => i.stage === 'handed' && i.staff === id).length;
  const kinds = (list) => ({ total: list.length, new: list.filter((i) => i.kind === 'new').length, rewrite: list.filter((i) => i.kind === 'rewrite').length });
  const STEPS = [['snapshot', 'Chụp số liệu Google 12 tháng'], ['prepare', 'Đọc kết quả Prepare'], ['capacity', 'Tính năng lực nhân sự'], ['analysis', 'Agent phân tích và đề xuất'], ['allocation', 'Phân bổ theo website'], ['plans', 'Chọn từ khóa và bài cũ']];
  const workflow = () => ({ steps: STEPS.map(([key, label], i) => ({ key, label, status: state.phase !== 'analyzing' || i < state.step ? 'done' : i === state.step ? (state.failStep ? 'failed' : 'running') : 'pending', message: i < state.step ? 'Xong' : null })), complete: state.phase !== 'analyzing', needs_agent: state.phase === 'analyzing' && state.step === 3, failed: !!state.failStep, blocked: false });
  const siteNames = sites.map((s) => s.domain);
  const board = () => {
    const base = {
      today: '2026-12-31', timezone: 'Asia/Ho_Chi_Minh', durations: [1, 3, 6, 12], defaults: { duration_months: 1, new_percent: state.settings.new_percent }, site_count: sites.length, months_ahead: 3, trial_sessions: [],
      capacity: { month: MONTH, writers: STAFF.length, total: 330, used: state.items.filter((i) => i.stage === 'handed').length, remaining: 330 - state.items.filter((i) => i.stage === 'handed').length, usage_available: true, usage_error: null, reserved_for_sessions: 0 },
      prepare: state.prepareReady ? { ready: true, ready_site_count: 6, site_count: 6, steps: [], sites: [] } : { ready: false, title: 'Chưa sẵn sàng lập kế hoạch', ready_site_count: 4, site_count: 6, steps: [{ key: 'industry', label: 'Kiến thức ngành', required: true, ready: false, blocked_domains: siteNames.slice(4) }], cta: { step: 'industry', site_id: sites[4].site_id, label: 'Mở Kiến thức ngành' } },
      open_sessions: ['analyzing', 'review', 'deploying'].includes(state.phase) ? [{ session_ref: 'ps_test', title: session().title, phase: state.phase, period_start: MONTH, period_end: MONTH }] : [],
      standalone: { available: true, total: 2, waiting: 3, plans: [], duplicate_count: 1, duplicates: [{ site_id: sites[0].site_id, standalone: 'Balo quà tặng doanh nghiệp giá sỉ', overview: 'Balo quà tặng doanh nghiệp giá theo số lượng' }], capacity: { free: 200, over: 0 } },
    };
    if (state.phase === 'none') return { ...base, phase: 'none', session: null };
    const all = live();
    const child = (kind) => [{ plan_ref: 'cp_' + kind, title: kind, target: all.filter((i) => i.kind === kind).length }];
    const handed = all.filter((i) => i.stage === 'handed');
    const shares = [30, 20, 18, 14, 10, 8];
    return {
      ...base, phase: state.phase, session: session(), workflow: workflow(), summary: { target: 330, new: 264, rewrite: 66, scope_sites: 6, capacity_available: 330 },
      agent_summary: `**Trọng tâm tháng 01/2027** là giữ lượng khách quà tặng cuối năm và mở nhóm từ khóa đồng phục.\n\n- ${siteNames[0]} dẫn dắt nhóm quà tặng doanh nghiệp.\n- ${siteNames[1]} phụ trách nội dung quy trình sản xuất.\n- Hai website nhỏ chỉ nhận bài vừa sức.`,
      assessment: { strengths: [`${siteNames[0]} giữ vị trí tốt ở nhóm balo quà tặng.`, 'Nội dung sản phẩm đầy đủ quy cách.'], weaknesses: [`${siteNames[2]} giảm lượt nhấp ba tháng liên tiếp.`, 'Nhiều trang chưa có liên kết nội bộ.', 'Bài cũ chưa cập nhật giá.'], opportunities: ['Mùa đặt đồng phục bắt đầu từ tháng 2.'], risks: ['Hai website cùng viết một chủ đề sẽ tự cạnh tranh.'], growing_site_ids: [sites[0].site_id], declining_site_ids: [sites[2].site_id] },
      strategy: { cluster: `- ${siteNames[0]}: quà tặng doanh nghiệp.\n- ${siteNames[1]}: sản xuất theo yêu cầu.\n- ${siteNames[2]}: túi vải không dệt.`, short_term: 'Hoàn tất bài mùa Tết: viết lại các trang giá; bổ sung ảnh xưởng', medium_term: 'Phủ nhóm đồng phục: mở cụm bài theo ngành; gắn liên kết về trang sản phẩm', long_term: 'Mỗi website một vai trò rõ: gộp trang trùng chủ đề', reasoning: 'Tỷ trọng dựa trên lượt nhấp 12 tháng và số từ khóa còn trống của từng website.' },
      allocation_rows: sites.map((s, i) => ({ site_id: s.site_id, weight: state.weights[s.site_id] ?? shares[i] ?? 5, clicks: 5200 - i * 700, impressions: 210000 - i * 22000, blank: false, ...kinds(all.filter((x) => x.site_id === s.site_id)), direction: `Dẫn dắt nhóm ${TOPICS[i]}. Ưu tiên trang giá và trang sản phẩm.`, reason: 'Lượt nhấp ổn định, còn nhiều từ khóa chưa có bài.' })),
      child_plans: ['review', 'deploying', 'cancelled'].includes(state.phase) ? { new: child('new'), rewrite: child('rewrite') } : { new: [], rewrite: [] }, handoffs: { [MONTH]: state.handoffs },
      progress: state.phase === 'review' ? null : { target: 330, assigned: handed.length, completed: Math.round(handed.length * 0.3), remaining: 330 - handed.length, percent: 12, publishing: { published: 9, available: true }, dropped: handed.slice(0, 1).map((i) => ({ task_id: i.id, site_id: i.site_id, kind: i.kind, title: cap(i.phrase), state: 'cancelled' })), projects: STAFF.filter((s) => used(s.id)).map((s) => ({ id: 900 + s.id, name: `01/2027 ${s.name}`, writer: s.name, month: MONTH, tasks: used(s.id), status: 'active', archived: false })), by_site: [], by_plan: [] },
    };
  };
  const months = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  const gsc = () => ({
    window: { start: '2026-01-01', end: '2026-12-31' }, last_data_update_at: '2026-12-31T01:20:00Z', connection: { connected: true, needs_connect: false, needs_mapping: false }, retry_available: false,
    sites: sites.map((s, i) => {
      const monthly = Object.fromEntries(months.map((m, k) => { const clicks = Math.round((620 - i * 90) * (1 + (i === 2 ? -0.045 : 0.03) * k + 0.08 * Math.sin(k + i))); return [m, { clicks, impressions: clicks * 41 }]; }));
      const sum = (k) => Object.values(monthly).reduce((a, m) => a + m[k], 0);
      return { site_id: s.site_id, domain: s.domain, blank: false, last_sync_status: 'ok', connection: { state: 'connected', mapping: 'mapped', can_sync: true }, coverage: { status: 'ready', expected_days: 365, present_days: 365, synced_empty_days: 0, missing_days: 0 }, performance: { available: true, complete: true, days_expected: 365, days_complete: 365, monthly, clicks: sum('clicks'), impressions: sum('impressions'), ctr: 2.44, position: 11.2 + i, unavailable_reason: null } };
    }),
  });
  const history = () => [
    { session_ref: 'ps_test', title: session().title, created_at: '2026-12-29T03:00:00Z', period_start: MONTH, period_end: MONTH, site_count: 6, target: 330, new: 264, rewrite: 66, assigned: used0(), completed: 38, status: session().status, phase: state.phase, eligibility: { eligible: true }, revision: state.revision, has_snapshot: true },
    { session_ref: 'ps_old', title: 'Kế hoạch tổng quan 12/2026', created_at: '2026-12-02T03:00:00Z', period_start: '2026-12', period_end: '2026-12', site_count: 6, target: 310, new: 216, rewrite: 94, assigned: 310, completed: 296, status: 'approved', phase: 'completed', eligibility: { eligible: true }, revision: 7, has_snapshot: true },
  ];
  const used0 = () => state.items.filter((i) => i.stage === 'handed').length;
  const preview = (input) => {
    const [staff, only, keys] = ['staff_ids', 'site_ids', 'item_keys'].map((k) => (input[k] || []).map(String));
    const ready = []; const not_ready = [];
    for (const r of workPlan().items) {
      if ((staff.length && !staff.includes(String(r.staff_id))) || (only.length && !only.includes(String(r.site_id))) || (keys.length && !keys.includes(r.key))) continue;
      const row = { key: r.key, ref: r.ref, plan_ref: r.plan_ref, site_id: r.site_id, domain: r.domain, kind: r.kind, title: r.title, keyword: r.keyword, staff_id: r.staff_id, staff_name: nameOf(r.staff_id) };
      const open = r.exception_keys.some((k) => !state.decision[k]);
      const message = r.status === 'held' ? 'Đang tạm giữ vì trùng chủ đề với website khác' : open ? 'Trùng chủ đề giữa các website, chờ quyết định' : { not_approved: 'Idea chưa được duyệt', keyword_open_task: 'Từ khóa đã có bài viết mới trên website này' }[r.refusal];
      if (message) not_ready.push({ ...row, reason: r.refusal || r.status, message }); else ready.push(row);
    }
    const by = (k, l) => [...new Map(ready.map((r) => [r[k], r[l]]))].map(([id, name]) => ({ [k]: id, [l]: name, new: ready.filter((r) => r[k] === id && r.kind === 'new').length, rewrite: ready.filter((r) => r[k] === id && r.kind === 'rewrite').length }));
    return { session_ref: 'ps_test', month: MONTH, revision: state.revision, part: state.handoffs.length + 1, items: ready, not_ready, by_staff: by('staff_id', 'staff_name'), by_site: by('site_id', 'domain'), blockers: [], planned_total: workPlan().items.length, remaining: workPlan().items.length - ready.length, hash: crypto.createHash('sha256').update(ready.map((r) => r.key).join(',')).digest('hex') };
  };
  const find = (input, ref) => state.items.find((i) => i.plan_ref === input.plan_ref && i.ref === ref);
  const pageTargets = (id) => [1, 2, 3].map((n) => ({ article_id: id * 100 + n, title: cap(TOPICS[n]) + ' trọn gói', url: `https://${domain(id)}/trang-${n}`, focus_keyword: TOPICS[n], anchor_hint: TOPICS[n], inbound_sources: 0, why: ['Chưa có bài nào liên kết tới'] }));
  const handlers = {
    'planning/bootstrap': () => ({ sites: sites.map((s) => ({ id: s.site_id, domain: s.domain, name: s.domain })), feature: { enabled: true } }),
    'planning/session-board': (i) => (i.session_ref === 'ps_old' ? { ...board(), phase: 'completed', session: { ...session(), session_ref: 'ps_old', title: 'Kế hoạch tổng quan 12/2026', period_start: '2026-12', period_end: '2026-12', revision: 7 } } : board()),
    'planning/plan-show': (i) => (['cp_new', 'cp_rewrite'].includes(i.plan_ref) ? planOf(i.plan_ref.slice(3)) : fail(404, 'Không tìm thấy kế hoạch.')),
    'planning/session-work-plan': () => workPlan(),
    'planning/session-work-plan-decide': (i) => { Object.assign(state.decision, i.decisions); return workPlan(); },
    'planning/session-start': () => { state.phase = 'analyzing'; state.step = 0; return board(); },
    'planning/session-advance': () => { if (state.phase === 'analyzing' && state.step !== 3) { state.step += 1; if (state.step >= STEPS.length) state.phase = 'review'; } return board(); },
    'planning/session-retry': () => { state.failStep = false; return board(); },
    'planning/session-adjust': (i) => { Object.assign(state.weights, i.weights); state.revision += 1; return board(); },
    'planning/session-reanalyze': () => { state.phase = 'analyzing'; state.step = 3; return board(); },
    'planning/session-approve-plan': () => { state.phase = 'deploying'; return board(); },
    'planning/session-cancel': () => { state.phase = 'none'; return { cancelled: true }; },
    'planning/session-handoff-preview': (i) => preview(i),
    'planning/session-handoff': (i) => {
      const p = preview(i);
      if (p.hash !== (i.batch_hash || i.hash)) return fail(409, 'Phần giao đã thay đổi sau khi xem trước. Không giao mục nào. Xem trước lại.');
      const keys = new Set(p.items.map((x) => x.key));
      state.items.filter((x) => keys.has(keyOf(x))).forEach((x) => { x.stage = 'handed'; });
      const rec = { hash: p.hash, month: MONTH, at: '2026-12-31T05:00:00Z', assigned: p.items.length, by_staff: p.by_staff, by_site: p.by_site };
      state.handoffs.push(rec);
      return { ...rec, remaining: p.remaining };
    },
    'planning/schedule': (i) => {
      const mine = i.month === MONTH && state.phase !== 'none';
      const rows = STAFF.map((s) => { const a = mine ? used(s.id) : 0; const planned = mine ? workPlan().items.filter((r) => r.staff_id === s.id).length : 0; return { ...s, capacity: 30, assigned: a, planned, remaining: 30 - a, projects: a ? [{ id: 900 + s.id, name: `01/2027 ${s.name}`, tasks: a, status: 'active' }] : [], status: 'available' }; });
      const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
      return { month: i.month, current_month: '2026-12', is_future: i.month > '2026-12', is_current: i.month === '2026-12', capacity: 330, assigned: sum('assigned'), remaining: 330 - sum('assigned'), planned: sum('planned'), unplaced: 0, writers_available: 11, writers: rows, usage_available: true, usage_error: null, session_ref: 'ps_test' };
    },
    'planning/settings': () => ({ settings: { ...state.settings } }),
    'planning/settings-save': (i) => { Object.assign(state.settings, { projects_per_writer_month: i.projects_per_writer_month, new_percent: i.new_percent, rewrite_percent: i.rewrite_percent }); return { settings: { ...state.settings } }; },
    'planning/overview': () => ({ gsc: gsc() }),
    'planning/gsc-run-status': () => state.sync || {},
    'planning/gsc-mapping-preview': () => ({ sites: sites.map((s) => ({ site_id: s.site_id, domain: s.domain, status: 'mapped', current_property: `sc-domain:${s.domain}` })), configure_path: '/seo/settings/api' }),
    'planning/history-sessions': () => ({ sessions: history() }),
    'planning/history-compare': () => ({ kpi: { left_window: { start: '2025-12-01', end: '2026-11-30' }, right_window: { start: '2026-01-01', end: '2026-12-31' }, left_clicks: 24100, right_clicks: 26350, left_impressions: 981000, right_impressions: 1042000, left_ctr: 2.46, right_ctr: 2.53, left_position: 13.4, right_position: 12.1 }, production: { left: { completion_rate: 95.5 }, right: { completion_rate: 11.5 } }, site_metrics: sites.map((s, i) => ({ site_id: s.site_id, left_clicks: 5000 - i * 700, right_clicks: 5400 - i * 720, left_impressions: 200000 - i * 20000, right_impressions: 211000 - i * 21000, left_position: 12 + i, right_position: 11 + i })), weight_delta: sites.map((s, i) => ({ site_id: s.site_id, left_weight: 16 + i, right_weight: [30, 20, 18, 14, 10, 8][i] })) }),
    'planning/plan-approve-bulk': (i) => { let approved = 0; for (const r of i.item_refs) { const it = find(i, r); if (it && it.proposal && it.stage === 'review') { it.stage = 'approved'; approved += 1; } } return { approved, skipped: [] }; },
    'planning/plan-save-proposal': (i) => { const it = find(i, i.item_ref); it.proposal = { ...i.proposal }; it.stage = 'review'; return { item: it }; },
    'content-plans/edit': (i) => { const it = find(i, i.ref); const { instruction, content_type: type, ...text } = i.fields || {}; if (instruction !== undefined) it.brief = instruction; if (type) it.content_type = type; it.proposal = { ...(it.proposal || {}), ...text }; if (it.stage === 'approved') it.stage = 'review'; return { item: { ref: it.ref, proposal: it.proposal } }; },
    'content-plans/exclude': (i) => { state.excludeReasons = [...(state.excludeReasons || []), i.reason || null]; i.refs.forEach((r) => { const it = find(i, r); if (it && it.stage !== 'handed') it.stage = 'excluded'; }); return { changed: i.refs.length }; },
    'content-plans/include': (i) => { i.refs.forEach((r) => { const it = find(i, r); if (it && it.stage === 'excluded') it.stage = it.proposal ? 'review' : 'missing'; }); return { changed: i.refs.length }; },
    'link-pool/targets': (i) => ({ status: 'ok', targets: pageTargets(Number(i.site_id)), items: {} }),
    'link-pool/needs': (i) => ({ status: 'ok', need: { pages: 120, without_links: 34, waiting: 0 }, targets: pageTargets(Number(i.site_id)) }),
    'link-pool/set-links': (i) => { const it = find(i, i.ref); it.links = (i.links || []).map((l) => { const t = pageTargets(it.site_id).find((x) => x.article_id === l.article_id); return { target_article_id: l.article_id, anchor: l.anchor, target_title: t && t.title, target_url: t && t.url }; }); return { item: { ref: it.ref }, rejected: [] }; },
  };
  for (const [k, fn] of Object.entries(handlers)) handlers[k] = (input) => { const i = input || {}; calls.push({ action: k, input: i }); return fn(i); };
  return { handlers, state, calls, STAFF, MONTH, board, workPlan };
}

module.exports = { planningServer };
