'use strict';

/**
 * agent-run-world.js with the remaining reads, and with SYNTHETIC private data planted in every text a person can write:
 * titles, keywords, notes, reasons, names of plans, facts, messages, screen rows. Names, numbers, addresses and keys are
 * invented. `TRACES` must never be found in anything that leaves for a model or in a file of a provider.
 */
const { agentRunWorld, SITES } = require('./agent-run-world');

const STAFF = ['Nguyễn Thị Lanh', 'Trần Văn Bỉnh', 'Lê Hoàng Ngọc Ánh', 'Phạm Ngọc Ánh', 'Đỗ Gia Khiêm'];
const TRACES = [
  'Nguyễn Thị Lanh', 'nguyen thi lanh', 'Lanh', 'Trần Văn Bỉnh', 'Bỉnh', 'Ngọc Ánh', 'Khiêm', 'Đặng Hữu Phước', 'Phước', 'Tuấn Kiệt', '0912 345 678', '0912345678', '0987.654.321', '912 345', 'lanh.nt@vidu-noi-bo.test', 'vidu-noi-bo', 'Balo@2027!', 'sk-ant-api03-GiaLapGiaLap0123456789',
  'seoops_live_GiaLap9f8e7d6c5b4a', '079123456789', '0071001234567', '12 Ngõ Giả Lập', 'ghi-chu-noi-bo', 'luong-15-trieu',
];
/** One after another, so every kind stands in every tool sooner or later. */
const PLANTS = [
  'gọi chị Lanh 0912 345 678', 'mail lanh.nt@vidu-noi-bo.test', 'mật khẩu wordpress là Balo@2027!', 'khách Đặng Hữu Phước đặt', 'token: seoops_live_GiaLap9f8e7d6c5b4a', 'Nguyễn Thị Lanh phụ trách', 'CCCD 079123456789', 'key sk-ant-api03-GiaLapGiaLap0123456789',
  'zalo 0987.654.321', 'bai cua nguyen thi lanh', 'STK 0071001234567', 'quà tặng anh Tuấn Kiệt', 'địa chỉ: 12 Ngõ Giả Lập, Quận Giả', 'giao cho Trần Văn Bỉnh', 'nhờ Ngọc Ánh xem',
];
const FREE = new Set(['title', 'text', 'phrase', 'why', 'reason', 'message', 'name', 'label', 'seed_text', 'keyword', 'statement', 'value', 'goal', 'audience', 'goals', 'audiences', 'focus', 'content_scope', 'restrictions', 'direction', 'topic_name', 'notes', 'only_when']);

function privateWorld(options) {
  const world = agentRunWorld(options);
  const { sites } = world;
  let n = 0;
  const plant = (v, key = '', inside = '') => {
    if (Array.isArray(v)) return v.map((x) => plant(x, key, key));
    if (v && typeof v === 'object') return { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plant(x, k, inside)])), ...(v.site_id || v.id || v.title ? { internal_note: 'ghi-chu-noi-bo luong-15-trieu' } : {}) };
    if (typeof v !== 'string' || !v || !FREE.has(key) || (inside === 'writers' && key === 'name')) return v;
    const p = PLANTS[n % PLANTS.length]; n += 1;
    return `${v} (${p})`;
  };
  const writers = (used) => STAFF.map((name, i) => ({ id: 900 + i, name, email: 'lanh.nt@vidu-noi-bo.test', capacity: 30, used: used[i] ?? 0, remaining: 30 - (used[i] ?? 0) }));
  const USED = [12, 7, 0, 3, 30];
  const ref = (k, id) => `${k}:${id}:2`;
  const own = {
    'planning/settings': (i) => ({ capacity: { month: i.month, usage_available: true, team_capacity: 150, team_used: 52, team_remaining: 98, writers: writers(USED) } }),
    'planning/ideas': (i) => ({ items: sites.filter((s) => !i.site_id || s.site_id === Number(i.site_id)).flatMap((s) => [1, 2, 3].map((k) => ({ cluster_ref: `idea:${s.site_id}-${k}`, site_id: s.site_id, seed_text: `balo mẫu ${s.site_id}${k}`, source_type: 'manual', created_by: STAFF[1] }))) }),
    'planning/idea-basis': (i) => ({ basis_ref: `b${i.site_id}`, missing: ['business_facts'], read_errors: [], layers: {
      website_direction: { status: 'ok', ref: ref('website_direction', i.site_id), approved_at: '2026-12-15', by: STAFF[0], direction: 'Xưởng may theo yêu cầu' },
      master_strategy: { status: 'ok', ref: ref('master_strategy', i.site_id), goals: 'Tăng đơn đặt may', topics: [{ ref: 't1', name: 'Balo quà tặng', goal: 'Lấy đơn', audience: 'Doanh nghiệp' }], topics_total: 1 },
      market_research: { status: 'ok', ref: 'mr:1', findings: [{ ref: 'f1', section: 'customer_segments', statement: 'Doanh nghiệp đặt theo lô.', classification: 'fact', confidence: 'medium' }], findings_total: 1 },
      business_facts: { status: 'missing', reason: 'none_confirmed' }, keyword_foundation: { status: 'ok', ref: ref('keyword_foundation', i.site_id) },
    } }),
    'planning/session-board': () => ({ phase: 'handoff', session: { session_ref: 'ps_1', title: 'Kế hoạch tháng 1/2027', status: 'approved', period_start: '2027-01-01', period_end: '2027-01-31', revision: 4, approved_at: '2026-12-30', approved_by: STAFF[0] }, summary: { target: 60, new: 50, rewrite: 10 }, workflow: { steps: [{ label: 'Giao bài', status: 'done', message: 'Đã giao 60 bài.' }] }, allocation_rows: sites.map((s) => ({ site_id: s.site_id, weight: 16.67, total: 10, new: 8, rewrite: 2, reason: 'Chia đều' })), open_sessions: [], prepare: { ready: true, message: 'Đủ điều kiện' } }),
    'seo-audit/drafts': () => ({ total: 2, page: 1, last_page: 1, counts: { all: 2 }, sites: {}, rows: [1, 2].map((k) => ({ id: k, stt: k, site_id: k, domain: sites[k - 1].domain, title: `Viết lại bài ${k}`, keyword: `balo ${k}`, type: 'rewrite', planning_reviewed: k === 1, created_by: STAFF[2] })) }),
    'generation/queue': (i) => ({ month: i.month, counts: { total: 5, approved: 1, review: 2, draft: 2 }, items: STAFF.map((name, k) => ({ task_id: 500 + k, article_id: 700 + k, title: `Bài số ${k + 1}`, keyword: `balo loại ${k + 1}`, type: 'new', state: ['approved', 'review', 'review', 'draft', 'draft'][k], staff: { id: 900 + k, name, email: 'lanh.nt@vidu-noi-bo.test' }, review_status: null })) }),
  };
  const asked = [];
  const call = async (workflow, action, method, data) => {
    const key = `${workflow}/${action}`;
    asked.push(key);
    const r = own[key] ? { status: 200, body: JSON.parse(JSON.stringify(own[key](data || {}))) } : await world.call(workflow, action, method, data);
    // As the real SEO-OPS (PrepareAuditService::facts): a linked profile is "ok" also while nothing in it is confirmed.
    if (r.status < 300 && key === 'planning/prepare-audit') for (const s of r.body.sites || []) if (s.site_id === sites[0].site_id) { s.layers.business_facts.approved_at = null; s.issues = [...(s.issues || []), { layer: 'business_facts', code: 'facts_none_confirmed', severity: 'warning', message: 'Doanh nghiệp của website chưa có dữ kiện nào được xác nhận.', fix: null }]; }
    if (r.status < 300 && key === 'planning/plan-simulate') r.body.capacity.writers = writers(USED);
    return { status: r.status, body: plant(r.body) };
  };
  const workflowFixtures = Object.fromEntries([...new Set([...Object.keys(own), ...Object.keys(world.workflowFixtures)])].map((k) => [k, async (input) => {
    if (!own[k] && world.workflowFixtures[k].length === 0) return world.workflowFixtures[k](input);
    const [w, a] = k.split('/');
    const r = await call(w, a, 'POST', input);
    if (r.status >= 300) throw Object.assign(new Error((r.body.error || {}).message || 'x'), { status: r.status, body: r.body });
    return r.body;
  }]));
  return { ...world, call, workflowFixtures, asked, staff: STAFF };
}

/** Traces found in a text, also without accents or capitals. */
/** Also a number sent in pieces, as in [912,345,678]. */
const pieces = (text) => { const joined = String(text).replace(/(?<=\d)[\s,.()[\]"'-]+(?=\d)/g, ''); return TRACES.filter((t) => /^[\d .]{9,}$/.test(t) && joined.includes(t.replace(/\D/g, '').replace(/^0+/, ''))).map((t) => `${t} (từng mảnh)`); };
const traces = (text) => { const low = String(text).normalize('NFC').toLowerCase(); return TRACES.filter((t) => new RegExp(`(?<![\\p{L}\\p{N}])${t.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(low)).concat(pieces(text)); };

module.exports = { SITES, STAFF, TRACES, PLANTS, privateWorld, traces };
