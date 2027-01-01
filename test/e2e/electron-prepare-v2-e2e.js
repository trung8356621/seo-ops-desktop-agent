'use strict';
/*
 * Prepare UX Redesign V2 — real Electron against the local fake SEO-OPS server. SYNTHETIC data only; 0 Provider calls,
 * 0 production calls, 0 SerpApi quota. Walks the 24 approved mockup screens, checks the Owner rules on the rendered
 * app and saves one screenshot per screen at 1366x768 and 1920x1080.
 *
 * Usage: node test/e2e/electron-prepare-v2-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');

// ── Synthetic fixtures ─────────────────────────────────────────────────────────────────────────────────────────────
// Website 5: initial strategy confirmed (v1 in effect), keyword foundation applied but NOT verified, 4 auto-approved
// proposals and 0 waiting for the Owner. Website 7: strategy confirmed, verified (expansion open), 3 keywords waiting.
const topics = [{ id: 'd1', name: 'Balo laptop doanh nghiệp', goal: 'Lead B2B', status: 'active' }, { id: 'd2', name: 'Balo học sinh', goal: 'Traffic', status: 'active' }];
// FlaUI P1-1: switched on mid-run to show the backend answer with SEO_OPS_FOUNDATION_GATE off (unlocked:true).
let GATE_OFF = false;
const kfStatus = (siteId) => {
  const s7 = Number(siteId) === 7;
  return {
    site_id: Number(siteId), state: s7 ? 'review' : 'ready', run_ref: `fnd_runsite${siteId}`, gate: !GATE_OFF,
    unlocked: s7 || GATE_OFF, unlocked_at: s7 ? '2026-12-01T00:00:00Z' : null, verified_at: s7 ? '2026-12-01T00:00:00Z' : null,
    industry_init: { step0_ready: true, ready: true, catalog_ready: true, can_start_strategy: true, state: 'confirmed' },
    strategy_init: { state: s7 ? 'confirmed' : 'draft', confirmed_version: s7 ? 1 : null, can_start_keyword_audit: true,
      ...(s7 ? {} : { draft: { directions: [
        { name: 'Balo laptop doanh nghiệp', goal: 'Lead B2B', audience: 'Doanh nghiệp', reason: 'Nhu cầu B2B ổn định', content_ideas: ['a'] },
        { name: 'Balo học sinh', goal: 'Traffic mùa tựu trường', audience: 'Phụ huynh', content_ideas: ['a'] },
        { name: 'Balo quà tặng in logo', goal: 'Đơn số lượng', audience: 'Phòng mua hàng', content_ideas: ['a'] }] } }),
      ...(s7 ? { proposed_additions: { new: [{ name: 'Balo du lịch', goal: 'Mùa hè', reason: 'Nhu cầu du lịch tăng theo mùa', keywords_hint: ['balo du lịch', 'balo phượt'] }], already_in_registry: [] } } : {}) },
    strategy: { active_version: 1, draft_version: s7 ? null : 2, topics_summary: { total: 2, active: 2, paused: 0 } },
    coverage: { inventory_total: 300, evaluated: 300, proposed: s7 ? 23 : 4, by_state: s7 ? { applied: 200, approved: 20, proposed: 3 } : { applied: 120, approved: 4, proposed: 0 } },
    applied: s7 ? 200 : 120, reasons: s7 ? ['decisions_pending'] : [],
    apply_report: { checked_at: '2026-12-01T00:00:00Z', checks: { skill_mapping_recorded: true } },
  };
};
const kfStrategy = (siteId) => ({
  active: { version: 1, status: 'active', approved_at: '2026-11-20T00:00:00Z', body: { directions: topics } },
  draft: Number(siteId) === 7 ? null : { version: 2, status: 'draft', body: { directions: [{ ...topics[0], goal: 'Lead B2B + GEO' }, topics[1], { id: 'n3', name: 'Balo quà tặng' }] } },
  history: [{ version: 1, status: 'active', approved_at: '2026-11-20T00:00:00Z', change_note: 'Bản đầu' }],
});
// Website 7's Owner queue is larger than one page (FlaUI P1-3): 3 named items + generated topic proposals.
const QUEUE7_EXTRA = 257;
// Slow API switch for website 7's review reads (P1-3b): while set, every read waits for HOLD7.release().
let HOLD7 = null;
// Slow reads of the Prepare workspace sources: 'industry/overview', 'status:5' → hold().
const SLOW = new Map();
const slowly = (key, body) => (SLOW.has(key) ? SLOW.get(key).promise.then(body) : body());
const hold = () => { let release; const promise = new Promise((r) => { release = r; }); return { promise, release }; };
const reviewItems = (siteId) => (Number(siteId) === 7 ? [
  { ledger_id: 71, phrase: 'balo laptop 17 inch', state: 'proposed', decision_source: null, proposal: { doubt: { reason: 'multiple_nodes' } }, agent_proposal: { topic_name: 'Balo laptop doanh nghiệp' } },
  { ledger_id: 72, phrase: 'balo laptop chống sốc', state: 'proposed', decision_source: null, proposal: { doubt: { reason: 'multiple_nodes' } }, agent_proposal: { topic_name: 'Balo laptop doanh nghiệp' } },
  { ledger_id: 73, phrase: 'balo giá sỉ', state: 'proposed', decision_source: null, decision: 'quarantine', proposal: {}, categories: ['all', 'quarantine'] },
  ...Array.from({ length: QUEUE7_EXTRA }, (_, i) => ({ ledger_id: 1000 + i, phrase: `balo mẫu ${i + 1}`, state: 'proposed', decision_source: null, categories: ['all', 'topic'],
    proposal: { topic_ref: `topic:${i % 3 === 0 ? 1 : 2}` }, agent_proposal: { topic_ref: `topic:${i % 3 === 0 ? 1 : 2}`, topic_name: i % 3 === 0 ? 'Balo laptop doanh nghiệp' : 'Balo học sinh' } })),
] : []);
const reviewPage = (i) => {
  const all = reviewItems(i.site_id);
  const per = Number(i.per_page || 50);
  const from = (Number(i.page || 1) - 1) * per;
  return { items: all.slice(from, from + per), queues: reviewQueues(i.site_id), total: all.length, page: Number(i.page || 1), per_page: per };
};
const reviewQueues = (siteId) => (Number(siteId) === 7
  ? { topic: { total: 22, auto_approved: 18, pending_owner: 2, owner_approved: 2 }, quarantine: { total: 1, pending_owner: 1 }, doubt: { pending_owner: 0 }, case_study: { auto_approved: 2 } }
  : { topic: { total: 4, auto_approved: 4, pending_owner: 0, owner_approved: 0 }, quarantine: { total: 0, pending_owner: 0 }, doubt: { pending_owner: 0 }, case_study: { auto_approved: 0 } });
// industry/workspace in the production shape (IndustryContextNativeService::workspace): revisions with is_active +
// context; core has a newer draft revision that adds one product line and one customer group.
const coreCtx = (extra = false) => ({
  audiences: ['Doanh nghiệp', 'Phụ huynh', 'Học sinh', ...(extra ? ['Khách du lịch'] : [])],
  offerings: { product_families: [
    { id: 'pf1', name: 'Balo laptop', importance: 'Chủ lực', audiences: ['Doanh nghiệp'], description: 'Balo chống sốc cho laptop 14–17 inch, dùng làm quà tặng doanh nghiệp.' },
    { id: 'pf2', name: 'Balo học sinh', importance: 'Theo mùa', audiences: ['Phụ huynh', 'Học sinh'] },
    { id: 'pf3', name: 'Túi canvas', importance: 'Bổ trợ', audiences: ['Doanh nghiệp'] },
    ...(extra ? [{ id: 'pf4', name: 'Balo du lịch', importance: 'Mới', audiences: ['Khách du lịch'] }] : [])] },
});
const industryWorkspace = () => ({ key: 'balo', name: 'Balo túi xách', branches: {
  core: { revisions: [{ id: 11, is_active: true, updated_at: '2026-12-01T00:00:00Z', context: coreCtx() }, { id: 12, is_active: false, updated_at: '2026-12-15T00:00:00Z', context: coreCtx(true) }] },
  discovery: { revisions: [{ id: 21, is_active: true, updated_at: '2026-12-01T00:00:00Z', context: {} }] },
  match: { revisions: [{ id: 41, is_active: true, updated_at: '2026-12-01T00:00:00Z', context: { aliases: [{ canonical: 'Balo laptop', aliases: ['ba lô máy tính', 'balo notebook'] }] } }] },
} });
// Keyword structure: website 7 answers with the Topical Map (share, DNA, user tags); website 5 is an older backend without it.
const kfStructure = (siteId) => {
  const T = [[1, 'Balo laptop doanh nghiệp'], [2, 'Balo học sinh'], [3, 'Túi canvas']];
  const kw = (i) => { const t = T[i % 3]; return { ref: `keyword:${i}`, phrase: `${t[1].toLowerCase()} ${i}`, state: 'applied', topic: { id: t[0], name: t[1] } }; };
  const items = Array.from({ length: 60 }, (_, i) => kw(i));
  return { available: true, mode: 'official', data_quality: { keywords_considered: 60 },
    nodes: [{ node_id: 'n1', name: 'Chuyên môn ngành', keywords: 40, catalog_topics: [
      { catalog_topic_id: 'c1', name: 'Chất liệu', keywords: 30, direct: { items: items.slice(0, 10) }, tags: [{ tag_id: 'tag1', label: 'balo chống sốc', keywords: 20, items: items.slice(10, 30) }] },
      { catalog_topic_id: 'c2', name: 'Bảo quản', keywords: 0, direct: { items: [] }, tags: [] }], catalog_topic_unspecified: { items: items.slice(30, 40) } }],
    buckets: { tags_without_catalog_topic: [], other: { items: items.slice(40, 50) }, unclassified: { items: items.slice(50) }, doubt_open: { items: [] } },
    website_topics: T.map(([id, name]) => ({ id, name, keywords: 20 })),
    ...(Number(siteId) === 7 ? { topical_map: { topic_count: 3, truncated: false, tag_facets: [{ id: 1, name: 'B2B', topic_count: 1 }, { id: 2, name: 'Educational', topic_count: 1 }], topics: [
      { id: 1, name: T[0][1], mcp: 42.4, coverage: 'strong', article_count: 21, dna_count: 2, dna: ['chống sốc', '17 inch'], tags: [{ id: 1, name: 'B2B' }] },
      { id: 2, name: T[1][1], mcp: 6.3, coverage: 'medium', article_count: 4, dna_count: 1, dna: ['tiểu học'], tags: [{ id: 2, name: 'Educational' }] },
      { id: 3, name: T[2][1], mcp: 0, coverage: 'weak', article_count: 0, dna_count: 0, dna: [], tags: [] }] } } : {}) };
};
const metrics = (siteId) => ({ available: true, node_coverage: { available: true, nodes: [
  { node_id: 'n1', name: 'Chuyên môn ngành', status: 'ok', coverage: Number(siteId) === 7 ? 0.62 : 0.4, numerator: Number(siteId) === 7 ? 62 : 40, denominator: 100 },
  { node_id: 'n2', name: 'Quà tặng', status: 'unavailable', coverage: null, numerator: null, denominator: 0 },
] } });

// A research session in review (single-version server) with every claim type and red findings needing tools.
function researchOutput() {
  const f = (key, statement, claim_type, extra = {}) => ({ key, statement, claim_type, confidence: 'medium', evidence_refs: claim_type === 'missing_evidence' ? [] : ['SYS-INDUSTRY'], ...extra });
  return {
    research_date: '2026-12-18', language: 'vi', summary: 'Tổng hợp thị trường balo (SYNTHETIC).',
    sources: [],
    sections: {
      market_demand: { summary: 'Nhu cầu', findings: [f('d1', 'Nhu cầu balo laptop tăng ổn định', 'verified_fact'), f('d2', 'Mùa cao điểm là quý 3', 'inference'), f('d3', 'Volume “balo laptop” khoảng 40k/tháng', 'missing_evidence', { missing: { what: 'Volume tìm kiếm', capability: 'keyword_volume_tool' } })] },
      competitors: { summary: 'Đối thủ', findings: [f('c1', 'Đối thủ X dẫn đầu top 3 Google', 'missing_evidence', { missing: { what: 'SERP + traffic', capability: ['serp_snapshot', 'competitor_traffic_tool'] } }), f('c2', 'Giá trung bình phân khúc 300–500k', 'assumption')] },
      market_trends: { summary: 'Xu hướng', findings: [f('t1', 'Xu hướng tìm “balo chống nước” tăng', 'missing_evidence', { missing: { what: 'Xu hướng', capability: 'trend_tool' } }), f('t2', 'Khách B2B ưu tiên in logo', 'inference')] },
    },
    capabilities_used: [], capabilities_missing: [],
  };
}
function seedResearch(mr) {
  const now = new Date().toISOString();
  const s = { ref: `mrs_${crypto.randomBytes(6).toString('hex')}`, status: 'review', trigger: 'manual', attempt: 1, language: 'vi', market: 'VN', notes: null, created_at: now, submitted_at: now,
    capabilities: { statuses: {}, verified: [], declared: [], missing: [], available: [], drive: { available: false }, required: [] }, decisions: [], exports: [], parent: null,
    output: researchOutput(), validated: { sources: new Map(), warnings: [], stats: {} }, validation: { ok: true, issues: [], warnings: [] } };
  mr.state.sessions.push(s);
  return s;
}

/** SEO-OPS's own check of Prepare: site 5 cannot be planned yet, site 7 can but its keywords are behind its strategy. */
let AUDIT_BROKEN = false;
function prepareAudit() {
  const layers = (over = {}) => Object.fromEntries(['industry_context', 'market_research', 'website_direction', 'master_strategy', 'keyword_foundation', 'business_facts'].map((k) => [k, { status: over[k] || 'ok' }]));
  const facts = { layer: 'business_facts', code: 'facts_not_set', severity: 'info', message: 'Website chưa được gắn với doanh nghiệp nào.' };
  const site = (site_id, domain, state, over, issues) => ({ site_id, domain, state, layers: layers({ business_facts: 'missing', ...over }), issues: [...issues, facts] });
  return { checked_at: new Date().toISOString(), sites: [
    site(5, 'site5.test', 'incomplete', { keyword_foundation: 'missing' }, [{ layer: 'keyword_foundation', code: 'keyword_foundation_required', severity: 'blocking', message: 'Chưa áp dụng bộ từ khóa.' }]),
    AUDIT_BROKEN ? site(7, 'site7.test', 'unreadable', { master_strategy: 'unreadable' }, [{ layer: 'master_strategy', code: 'unreadable', severity: 'blocking', message: 'Không đọc được.' }])
      : site(7, 'site7.test', 'ready', {}, [{ layer: 'keyword_foundation', code: 'foundation_strategy_mismatch', severity: 'warning', message: 'Từ lần đánh giá từ khóa gần nhất, chiến lược có 2 chủ đề mới.' }]),
  ] };
}

const SCREENS = [
  ['00-Tong-quan', { module: 'overview' }],
  ['1-Kien-thuc-nganh', { module: 'industry' }],
  ['1a-Ho-so-san-pham', { module: 'industry', screen: 'product', params: { id: 'pf1' } }],
  ['1b-So-sanh', { module: 'industry', screen: 'diff' }],
  ['2-Phat-hien', { module: 'market-research' }],
  ['2a-Nghien-cuu-moi', { module: 'market-research', screen: 'new' }],
  ['2b-Nguon', { module: 'market-research', screen: 'sources' }],
  ['2c-Quick-Audit', { module: 'market-research', screen: 'audit' }],
  ['2d-Phat-hien', { module: 'market-research', screen: 'finding', params: { uid: 'competitors/c1' } }],
  ['2e-Duyet', { module: 'market-research', screen: 'approve' }],
  ['3-Dinh-huong', { module: 'website-strategy' }],
  ['3a-Chinh-dinh-huong', { module: 'website-strategy', screen: 'edit', params: { siteId: 5 } }],
  ['3b-Xac-nhan-ca-cum', { module: 'website-strategy', screen: 'preview' }],
  ['4-Chien-luoc', { module: 'master-strategy', params: { siteId: 5 } }],
  ['4a-So-sanh-phien-ban', { module: 'master-strategy', screen: 'compare', params: { siteId: 5 } }],
  ['4b-Chien-luoc-ban-dau', { module: 'master-strategy', screen: 'initial', params: { siteId: 5 } }],
  ['4c-Mo-rong', { module: 'master-strategy', screen: 'expand', params: { siteId: 7 } }],
  ['5-Kho-tu-khoa', { module: 'foundation', params: { siteId: 5 } }],
  ['5a-Nhom-can-duyet', { module: 'foundation', screen: 'queue', params: { siteId: 7 } }],
  ['5b-Duyet-theo-nhom', { module: 'foundation', screen: 'group', params: { siteId: 7, group: null } }],
  ['5c-Ap-dung', { module: 'foundation', screen: 'apply', params: { siteId: 7 } }],
  ['5d-Do-phu', { module: 'foundation', screen: 'coverage', params: { siteId: 7 } }],
  ['5e-Topical-Map', { module: 'foundation', screen: 'topics', params: { siteId: 7 } }],
  ['5f-Bang-tu-khoa', { module: 'foundation', screen: 'keywords', params: { siteId: 7 } }],
  ['5g-Canonical-Tag', { module: 'foundation', screen: 'tags', params: { siteId: 7 } }],
  ['5h-Lich-su', { module: 'foundation', screen: 'history', params: { siteId: 7 } }],
  ['6-Sau-website', { module: 'sites' }],
  ['6a-Chi-tiet-website', { module: 'sites', screen: 'site', params: { siteId: 7 } }],
];

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'prepare-v2-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-p2-'));
  const log = [];
  const server = await start(0, { log, marketResearch: { singleVersion: true } });
  const calls = [];
  server.workflowFixtures = {
    'foundation/status': (i) => { calls.push(`status:${i.site_id}`); return slowly(`status:${i.site_id}`, () => kfStatus(i.site_id)); },
    'industry/overview': () => { calls.push('overview'); return slowly('overview', () => server.industry.handle('overview', 'GET', {}).body); },
    'foundation/strategy': (i) => kfStrategy(i.site_id),
    'foundation/review': (i) => { calls.push(`review:${i.site_id}:${i.page}:${i.per_page}:${i.queue_only}`); return Number(i.site_id) === 7 && HOLD7 ? HOLD7.promise.then(() => reviewPage(i)) : reviewPage(i); },
    'foundation/direction': (i) => { calls.push(`direction:${i.site_id}:${i.op}`); return { active: null }; },
    'foundation/metrics': (i) => metrics(i.site_id),
    'foundation/review-structure': (i) => kfStructure(i.site_id),
    'industry/workspace': () => industryWorkspace(),
    'planning/prepare-audit': () => { calls.push('audit'); return slowly('audit', prepareAudit); },
    'planning/prepare-impact': (i) => { calls.push(`impact:${i.site_id}:${i.layer}`); return { impact: 'affected', counts: {}, plans: [], read_errors: [], blocks_handoff: { will_block: false }, sessions: [{ title: 'Kế hoạch tổng quan 01/2027', certainty: 'certain' }] }; },
  };
  const session = seedResearch(server.marketResearch);
  // The production Quick Audit failure of 2026-12-21 (run sqa_af513f7d13cb), same record shape: OpenCode stopped the
  // turn at the first tool call (tool.unexpected), 0 searches, no evidence. Synthetic ids; no agent runs here.
  const qaDir = path.join(userData, 'market-research', 'audits');
  fs.mkdirSync(qaDir, { recursive: true });
  fs.writeFileSync(path.join(qaDir, `${session.ref}.json`), JSON.stringify({ contract: 'seo-ops.market-research-audit-queue.v1', session_ref: session.ref, queue: [], audits: [], batches: [], serp: [], trends: [], serp_audits: [{
    id: 'sqa_e2e_failed', status: 'failed', started_at: '2026-12-21T02:40:13.593Z', ended_at: '2026-12-21T02:41:05.784Z',
    provider: { id: 'opencode', label: 'OpenCode', model: null, profile: 'restricted', tools: ['serp.search', 'trends.search'] },
    findings: ['competitors/c1', 'market_trends/t1'], budget: { max_requests: 3, used: 0, reused: 0, refused: 0, failed: 0 }, calls: [], refs: [], outcomes: [], result: null,
    error: { kind: 'security_violation', message: 'OpenCode: Security enforcement could not be established for this turn (tool.unexpected). The output was discarded.' } }] }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({
    args: [path.join(__dirname, '..', '..')],
    env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData },
  });
  const R = { started_at: new Date().toISOString(), data: 'SYNTHETIC (fake server)', scenarios: {}, screens: [] };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 500)); };
  const errors = [];
  let page;
  const go = async (nav) => {
    await page.evaluate((d) => window.dispatchEvent(new CustomEvent('prepare:go', { detail: d })), nav);
    await page.waitForTimeout(250);
    await page.waitForFunction(() => !document.querySelector('[data-p2-loading], [data-p2-source-state="loading"]'), null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(250);
  };
  const text = () => page.locator('.p2').innerText();
  // Sections closed by default (technical facts, findings without a decision): opened as the user does, by their title.
  const unfold = async (sel) => { const d = page.locator(sel).first(); await d.waitFor({ state: 'attached', timeout: 20000 }); if (!(await d.evaluate((e) => e.open))) await d.locator('summary').first().click(); await page.waitForTimeout(150); };
  const TECH = '[data-p2-advanced="sources-tech"]';
  const attr = async (sel, a) => (await page.locator(sel).count() ? page.locator(sel).first().getAttribute(a) : null);
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-v2="1"]').waitFor({ timeout: 30000 });
    await page.locator('[data-p2-overview]').waitFor({ timeout: 30000 });

    // ── 9 + 1 · Overview: current cycle vs assets in effect; same numbers as the website detail ─────────────────
    const cycle = await page.locator('[data-p2-cycle]').innerText();
    const taskSteps = await page.locator('[data-p2-task]').evaluateAll((els) => els.map((e) => e.getAttribute('data-p2-task-step')));
    pass('9_old_assets_do_not_advance_cycle', /nghiên cứu thị trường \(0\/4/i.test(cycle) && taskSteps[0] === 'research' && !taskSteps.includes('strategy') && !taskSteps.includes('keywords'), { cycle, taskSteps });
    await page.locator('[data-ov-site="7"][data-plan="ready"]').waitFor({ timeout: 20000 });
    const cellOf = (site, part) => attr(`[data-ov-site="${site}"] [data-ov-cell="${part}"]`, 'data-state');
    const effective = (await Promise.all([5, 7].map((id) => cellOf(id, 'master_strategy')))).filter((x) => ['ok', 'review', 'wait'].includes(x)).length;
    await go({ module: 'sites', params: { filter: 'strategy' } });
    const effectiveRows = await page.locator('[data-p2-table="sites"] tr[data-p2-tr]').count();
    pass('1_overview_and_detail_same_state', effectiveRows === effective, { overview: effective, detail_rows: effectiveRows });

    // ── UX 06 · the overview answers the Owner's questions ──────────────────────────────────────────────────────
    {
      await go({ module: 'overview' });
      await page.screenshot({ path: path.join(outDir, 'ov-1-1366.png'), fullPage: true });
      const head = await page.locator('[data-p2-card="overview-status"]').innerText();
      pass('OV1_who_is_ready_and_what_is_missing', (await attr('[data-p2-card="overview-status"]', 'data-ov-ready')) === '1' && /1\/2 website đủ điều kiện lập kế hoạch/.test(head) && /site5\.test \(kho từ khóa\)/.test(head), { head });
      const factCells = [await cellOf(5, 'business_facts'), await cellOf(7, 'business_facts')];
      const needs = await page.locator('[data-p2-table="overview"] th small').allInnerTexts();
      pass('OV2_optional_is_not_missing', factCells.every((x) => x === 'none') && (await cellOf(5, 'keyword_foundation')) === 'missing' && needs.join() === 'Bắt buộc,Tham khảo,Bắt buộc,Bắt buộc,Bắt buộc,Tùy chọn', { factCells, needs });
      const jobs = await page.locator('[data-ov-job]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ov-job')));
      pass('OV3_agent_work_is_apart_and_only_opens', jobs.includes('survey') && !(await page.locator('[data-p2-task^="strategy-new"], [data-p2-task="research-start"]').count()) && !calls.some((c) => /^impact/.test(c)), { jobs });
      await page.locator('[data-ov-impact="foundation_strategy_mismatch"]').click();
      await page.locator('[data-ov-impact-of="foundation_strategy_mismatch"] li b').waitFor({ timeout: 10000 });
      const impact = await page.locator('[data-ov-impact-of="foundation_strategy_mismatch"]').innerText();
      pass('OV4_effect_on_planning_in_plain_words', /Kế hoạch tổng quan 01\/2027 được lập từ bản trước\. Việc giao bài không bị chặn\./.test(impact) && calls.filter((c) => /^impact/.test(c)).join() === 'impact:7:keyword_foundation', { impact });
      // Filter, scroll and website stay when the person comes back; a state opens the screen that mends it.
      await page.locator('[data-ov-filter="incomplete"]').click();
      const only = await page.locator('[data-ov-site]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ov-site')));
      await page.evaluate(() => { document.querySelector('.content').scrollTop = 120; }); await page.waitForTimeout(150);
      const was = await page.evaluate(() => document.querySelector('.content').scrollTop);
      await page.locator('[data-ov-site="5"] [data-ov-cell="plan"]').click(); await page.waitForTimeout(500);
      const opened = [await attr('[data-p2-module]', 'data-p2-module'), await page.locator('.p2').innerText()];
      await page.locator('[data-prepare-tab="overview"]').click(); await page.waitForTimeout(500);
      const back = { filter: await attr('.ov-filter.on', 'data-ov-filter'), rows: await page.locator('[data-ov-site]').count(), top: await page.evaluate(() => document.querySelector('.content').scrollTop) };
      pass('OV5_state_opens_its_screen_and_return_keeps_place', only.join() === '5' && opened[0] === 'foundation' && /site5\.test/.test(opened[1]) && back.filter === 'incomplete' && back.rows === 1 && Math.abs(back.top - was) < 3, { only, module: opened[0], was, back });
      await page.locator('[data-ov-filter="all"]').click();
      // A read that fails is said as such: no zero, the last answer stays; an unreadable part is not "missing".
      server.force429 = new Set(['planning/prepare-audit']);
      await page.locator('[data-p2-card-link="recheck"]').first().click();
      await page.locator('[data-ov-audit-error]').waitFor({ timeout: 20000 });
      const kept = await attr('[data-p2-card="overview-status"]', 'data-ov-ready');
      await page.reload(); await page.locator('[data-nav="prepare"]').click({ timeout: 30000 }); await page.locator('[data-ov-audit-error]').waitFor({ timeout: 30000 });
      await page.waitForFunction(() => !document.querySelector('[data-p2-source-state="loading"]'), null, { timeout: 20000 });
      const cold = { ready: await attr('[data-p2-card="overview-status"]', 'data-ov-ready'), tile: await attr('[data-ov-tile="incomplete"]', 'data-value'), title: await page.locator('[data-p2-card="overview-status"] h3').innerText(), strategy: await cellOf(7, 'master_strategy') };
      await page.screenshot({ path: path.join(outDir, 'ov-2-check-failed.png'), fullPage: true });
      server.force429 = null; AUDIT_BROKEN = true;
      await page.locator('[data-p2-retry="audit"]').click();
      await page.locator('[data-ov-site="7"][data-plan="unread"]').waitFor({ timeout: 20000 });
      const broken = { part: await cellOf(7, 'master_strategy'), tile: await attr('[data-ov-tile="unread"]', 'data-value'), notice: await attr('[data-ov-notice="unread:master_strategy"]', 'data-kind') };
      AUDIT_BROKEN = false;
      pass('OV6_failed_read_is_never_zero_or_missing', kept === '1' && cold.ready === '' && cold.tile === '' && /Chưa kiểm tra được/.test(cold.title) && cold.strategy !== 'unread' && broken.part === 'unread' && broken.tile === '1' && broken.notice === 'unread', { kept, cold, broken });
      await page.locator('[data-p2-card-link="recheck"]').first().click();
      await page.locator('[data-ov-site="7"][data-plan="ready"]').waitFor({ timeout: 20000 });
      for (const w of [1100, 1366, 1920]) {
        await page.setViewportSize({ width: w, height: w === 1920 ? 1080 : 768 }).catch(() => {}); await page.waitForTimeout(400);
        const wide = await page.evaluate(() => { const t = document.querySelector('.ov-scroll'); const c = document.querySelector('.content'); return { table: t.scrollWidth - t.clientWidth, page: c.scrollWidth - c.clientWidth, cut: [...document.querySelectorAll('.ov button')].filter((b) => b.scrollWidth > b.clientWidth + 1).length }; });
        await page.screenshot({ path: path.join(outDir, `ov-3-${w}.png`) });
        pass(`OV7_fits_${w}`, wide.table <= 1 && wide.page <= 1 && wide.cut === 0, wide);
      }
      await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    }

    // ── 15 · clickable stats open the matching list ────────────────────────────────────────────────────────────
    await go({ module: 'overview' });
    await go({ module: 'market-research' });
    await page.locator('[data-p2-claim="missing_evidence"]').click();
    await page.waitForTimeout(500);
    const listScreen = await attr('[data-p2-module]', 'data-p2-screen');
    const listRows = await page.locator('[data-p2-rows] [data-p2-row]').count();
    pass('15_stats_open_detail', listScreen === 'list' && listRows === 3, { screen: listScreen, rows: listRows });

    // ── 2 · all findings shown; 6 · missing-evidence counters; 7 · tool Active does not lower them ─────────────
    await go({ module: 'market-research' });
    const claimCounts = await page.locator('[data-p2-claim]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-p2-claim'), Number(e.getAttribute('data-p2-claim-count'))])));
    const total = Object.values(claimCounts).filter((n) => !Number.isNaN(n)).reduce((a, n) => a + n, 0);
    pass('2_all_findings', total === 7 && claimCounts.missing_evidence === 3, { claimCounts });
    await go({ module: 'market-research', screen: 'sources' });
    await page.locator('[data-p2-miss="serp_snapshot"]').waitFor({ timeout: 20000 });
    const miss = await page.locator('[data-p2-miss]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-p2-miss'), e.getAttribute('data-p2-miss-value')])));
    const hotStyle = await page.locator('[data-p2-miss="serp_snapshot"]').evaluate((e) => { const s = getComputedStyle(e); return { weight: s.fontWeight, bg: s.backgroundColor, tag: e.tagName }; });
    pass('6_missing_counter_per_capability', miss.serp_snapshot === '1' && miss.competitor_traffic_tool === '1' && miss.keyword_volume_tool === '1' && miss.trend_tool === '1' && miss.gsc === undefined && hotStyle.tag === 'BUTTON', { miss, hotStyle });
    server.marketResearch.state.tools.serpapi = { configured: true, active: true, connection_id: 1 };
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('prepare:go', { detail: { module: 'market-research', screen: 'main' } })));
    await go({ module: 'market-research', screen: 'sources' });
    const miss2 = await attr('[data-p2-miss="serp_snapshot"]', 'data-p2-miss-value');
    pass('7_api_active_keeps_red_findings', miss2 === '1', { serp_after_active: miss2 });
    await page.locator('[data-p2-miss="serp_snapshot"]').click();
    await page.waitForTimeout(400);
    pass('6b_badge_opens_filtered_list', (await attr('[data-p2-module]', 'data-p2-screen')) === 'list' && (await page.locator('[data-p2-rows] [data-p2-row]').count()) === 1);

    // ── 4 · red findings excluded downstream; 5 · one approval of this version (done last, fake server only) ───
    await go({ module: 'market-research', screen: 'approve' });
    const redCount = await page.locator('[data-p2-scope-count="missing_evidence"]').innerText();
    const panel = await page.locator('[data-p2-action="approve"]').innerText();
    pass('4_red_excluded_downstream', redCount === '3' && /4 phát hiện được dùng/.test(panel) && /Thiếu bằng chứng\s*3\s*Chỉ lưu để theo dõi/.test(panel), { redCount, panel });

    // ── 8 · cluster confirmation preview lists every website; confirm is not under a single-site form ───────────
    await go({ module: 'website-strategy', screen: 'preview' });
    const previewSites = await page.locator('[data-p2-preview-site]').count();
    // P1-2 · research not approved: the preview opens, the confirmation is off and says why.
    const confirmDisabled = await page.locator('[data-p2-primary="direction-confirm"]').isDisabled();
    const previewPanel = await page.locator('[data-p2-action="direction-preview"]').innerText();
    pass('P1-2_direction_needs_approved_research', confirmDisabled && /nghiên cứu thị trường đã duyệt/i.test(previewPanel) && (await page.locator('[data-p2-secondary="direction-open-research"]').count()) === 1, { confirmDisabled, previewPanel: previewPanel.slice(0, 200) });
    await go({ module: 'website-strategy', screen: 'edit', params: { siteId: 5 } });
    const editHasConfirm = await page.locator('[data-p2-primary="preview-confirm"], [data-p2-primary="confirm-cluster"]').count();
    pass('8_cluster_preview', previewSites === 2 && editHasConfirm === 0, { previewSites, editHasConfirm });

    // ── 10 · no topic expansion before KF Apply + Verify ───────────────────────────────────────────────────────
    await go({ module: 'master-strategy', screen: 'expand', params: { siteId: 5 } });
    const locked5 = await page.locator('[data-p2-action="expand-locked"]').count();
    await go({ module: 'master-strategy', screen: 'expand', params: { siteId: 7 } });
    const open7 = await page.locator('[data-p2-action="expand-ready"]').count();
    pass('10_expansion_gate', locked5 === 1 && open7 === 1, { locked5, open7 });
    // P1-1 · backend gate off (unlocked:true) is not a verification: Electron main refuses the expansion.
    GATE_OFF = true;
    const ipc = await page.evaluate(async () => { try { const r = await window.agent.foundation.direction(5, 'add', { name: 'Chủ đề thử' }); return JSON.stringify(r); } catch (e) { return `throw:${e && (e.kind || e.message)}`; } });
    GATE_OFF = false;
    pass('P1-1_gate_off_still_needs_verify', /expansion_locked/.test(ipc) && !calls.some((c) => c.startsWith('direction:5')), { ipc: ipc.slice(0, 200) });

    // P1-3b · Owner queue loading state on Apply: error + retry, slow read, website switch while loading.
    {
      const q7 = reviewItems(7).length;
      const read7Before = calls.filter((c) => c.startsWith('review:7:')).length;
      const nav = (d) => page.evaluate((x) => window.dispatchEvent(new CustomEvent('prepare:go', { detail: x })), d);
      const pendingTxt = () => page.locator('[data-p2-kv="apply-pending"]').innerText().catch(() => '');
      const applyOff = () => page.locator('[data-p2-primary="apply"]').isDisabled().catch(() => null);
      server.force429 = new Set(['foundation/review']);
      await nav({ module: 'foundation', screen: 'apply', params: { siteId: 7 } });
      await page.locator('[data-p2-error="apply-queue"]').waitFor({ timeout: 30000 });
      const errKind = await attr('[data-p2-error="apply-queue"]', 'data-p2-error-kind');
      const errPending = await pendingTxt();
      const errOff = await applyOff();
      server.force429 = null;
      HOLD7 = hold();
      await page.locator('[data-p2-error="apply-queue"] [data-p2-retry]').click();
      await page.locator('[data-p2-loading="apply-queue"]').waitFor({ timeout: 10000 });
      const slowPending = await pendingTxt();
      const slowOff = await applyOff();
      const slowMainOwner = await page.locator('[data-p2-stat="kw-owner"]').count();
      // Switch website while website 7 is still loading; then let 7 answer.
      await nav({ module: 'foundation', screen: 'apply', params: { siteId: 5 } });
      await page.waitForFunction(() => { const e = document.querySelector('[data-p2-kv="apply-pending"]'); return e && /\b0\b/.test(e.innerText); }, null, { timeout: 20000 }).catch(() => {});
      HOLD7.release(); HOLD7 = null;
      await page.waitForTimeout(1200);
      const site5Pending = await pendingTxt();
      await nav({ module: 'foundation', screen: 'apply', params: { siteId: 7 } });
      await page.waitForFunction((n) => { const e = document.querySelector('[data-p2-kv="apply-pending"]'); return e && e.innerText.includes(String(n)); }, q7, { timeout: 20000 }).catch(() => {});
      const donePending = await pendingTxt();
      const doneOff = await applyOff();
      await nav({ module: 'foundation', screen: 'queue', params: { siteId: 7 } });
      await page.locator('[data-p2-action="queue"]').waitFor({ timeout: 20000 });
      const doneQueue = await page.locator('[data-p2-action="queue"]').innerText();
      const noFake = (t) => /Đang tải/.test(t) && !/\b\d+\b/.test(t.replace(/Chờ Owner quyết định/, ''));
      pass('P1-3b_queue_loading_state', read7Before === 0 && errKind === 'rate_limited' && /Không tải được/.test(errPending) && errOff === true
        && noFake(slowPending) && slowOff === true && slowMainOwner === 0
        && /\b0\b/.test(site5Pending) && !site5Pending.includes(String(q7))
        && donePending.includes(String(q7)) && doneOff === false && new RegExp(`^${q7} từ khóa được gom`).test(doneQueue),
        { read7Before, errKind, errPending, errOff, slowPending, slowOff, site5Pending, donePending, doneOff, doneQueue: doneQueue.slice(0, 80) });
    }

    // ── 11 · auto-approved never shown as Owner work; 12 · coverage unavailable is not 0% ──────────────────────
    await go({ module: 'foundation', screen: 'survey', params: { siteId: 5 } });
    await page.locator('[data-p2-stat="kw-owner"]').waitFor({ timeout: 20000 });
    const owner5 = await attr('[data-p2-stat="kw-owner"]', 'data-p2-stat-value');
    const auto5 = await attr('[data-p2-stat="kw-auto"]', 'data-p2-stat-value');
    pass('11_auto_approved_not_owner_queue', owner5 === '0' && auto5 === '4' && (await page.locator('[data-p2-action="keywords-pending"]').count()) === 0, { owner5, auto5 });
    await go({ module: 'foundation', screen: 'coverage', params: { siteId: 7 } });
    const cov = await page.locator('[data-p2-stat="cov-n2"]').innerText();
    pass('12_coverage_unavailable_not_zero', /Thiếu dữ liệu tính độ phủ/.test(cov) && !/0%/.test(cov), { cov });
    // P1-4 · four coverage indicators, each with its own unit; Catalog Topic coverage is never a keyword rate.
    const covm = await page.locator('[data-p2-stat^="covm-"]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-p2-stat'), e.innerText.replace(/\s+/g, ' ')])));
    const lowestTxt = await page.locator('[data-p2-action="coverage-lowest"]').innerText();
    pass('P1-4_coverage_units', !('covm-catalog' in covm) && /62\/100 chủ đề catalog/.test(lowestTxt) && /200\/300 từ khóa/.test(covm['covm-applied'] || '') && /200\/300 từ khóa/.test(covm['covm-verified'] || '') && !/từ khóa của nhóm đã được áp dụng/.test(lowestTxt), { covm, lowestTxt });
    // Owner 2026-12-24 · the expansion is proposed, read and decided in Kho từ khóa, next to the Actual Skill Map.
    await go({ module: 'foundation', screen: 'coverage', params: { siteId: 5 } });
    const mapOff = await page.locator('[data-p2-radar="actual"] [data-p2-act="skill-map-expand"]').isDisabled();
    await go({ module: 'foundation', screen: 'survey', params: { siteId: 7 } });
    const inMap = page.locator('[data-p2-section="skill-map-expansion"]');
    const mapReview = { button: await page.locator('[data-p2-radar="actual"] [data-p2-act="skill-map-expand"]').count(), add: await inMap.locator('[data-p2-primary="expand-add"]').count(), topic: await inMap.locator('[data-p2-card="expand-topic"]').innerText().catch(() => '') };
    // Actual map: groups still to cover first; the covered ones come back with the toggle; the new topic is listed.
    const focusTxt = await page.locator('[data-p2-radar="actual"]').innerText();
    pass('10c_actual_map_focus', /Chủ đề mới mở rộng/.test(focusTxt) && /Chờ duyệt/.test(focusTxt) && /Balo du lịch/.test(focusTxt) && /62\/100/.test(focusTxt), { focusTxt: focusTxt.slice(0, 400) });
    pass('10b_skill_map_expansion_in_keywords', mapOff && mapReview.button === 1 && mapReview.add === 1 && /Balo du lịch/.test(mapReview.topic) && /balo phượt/.test(mapReview.topic), { mapOff, mapReview });

    // Keyword map · tabs, steps, table and map, Topic → its keywords → keyword table.
    await go({ module: 'foundation', screen: 'survey', params: { siteId: 7 } });
    await page.locator('[data-km-step="review"][data-km-step-state="on"]').waitFor({ timeout: 20000 });
    const steps7 = await page.locator('[data-km-step]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-km-step')}:${e.getAttribute('data-km-step-state')}`));
    await page.locator('[data-km-tab="topics"]').click();
    // Owner, 2026-12-31: the table first, then one map of every Topic; Structure and Network have no button any more.
    await page.locator('[data-p2-table="topics"] tbody tr').first().waitFor({ timeout: 20000 });
    const kmStructure = await page.locator('[data-p2-card="topical-map"]').innerText();
    const kmViews = await page.locator('[data-km-view]').evaluateAll((els) => els.map((e) => e.getAttribute('data-km-view')).join());
    await page.locator('[data-km-view="treemap"]').click();
    await page.locator('[data-km-canvas="treemap"] [data-km-topic]').first().waitFor({ timeout: 10000 });
    const kmCells = await page.locator('[data-km-canvas="treemap"] [data-km-topic]').count();
    await page.locator('[data-km-canvas="treemap"] [data-km-topic="1"]').click();
    const kmPanel = await page.locator('[data-km-panel]').innerText();
    await page.locator('[data-km-open-keywords]').click();
    await page.locator('[data-km-rows]').waitFor({ timeout: 10000 });
    const kmRows = await page.locator('[data-p2-table="keywords"] tbody tr').count();
    await go({ module: 'foundation', screen: 'topics', params: { siteId: 5 } });
    await page.locator('[data-p2-table="topics"] tbody tr').first().waitFor({ timeout: 20000 });
    const kmOld = await page.locator('[data-p2-table="topics"]').innerText();
    const kmBasis = await attr('[data-km-basis]', 'data-km-basis');
    pass('KM_topical_map', /B2B/.test(kmStructure) && /Chưa gắn tag/.test(kmStructure) && /42%/.test(kmStructure) && kmViews === 'table,treemap' && kmCells === 3 && /21 bài/.test(kmPanel.replace(/\s+/g, ' ')) && kmRows === 20
      && kmBasis === 'keywords' && !/%/.test(kmOld) && steps7.join() === 'survey:done,classify:done,review:on,apply:todo,verify:done', { steps7, kmViews, kmCells, kmRows, kmBasis, kmPanel: kmPanel.slice(0, 120) });

    // P1-3 · the Owner queue is read to the end (several pages); every counter shows the same Owner number.
    const queueTotal = reviewItems(7).length;
    await go({ module: 'foundation', screen: 'queue', params: { siteId: 7 } });
    await page.locator('[data-p2-action="queue"]').waitFor({ timeout: 20000 });
    const queueTitle = await page.locator('[data-p2-action="queue"]').innerText();
    const groupSum = await page.locator('[data-p2-rows="groups"] [data-p2-row]').evaluateAll((els) => els.reduce((a, e) => a + Number((e.innerText.match(/(\d+) từ khóa/) || [0, 0])[1]), 0));
    const groupLabels = await page.locator('[data-p2-rows="groups"] [data-p2-row]').allInnerTexts();
    const reviewPages = calls.filter((c) => c.startsWith('review:7:') && c.endsWith(':true'));
    await go({ module: 'foundation', screen: 'apply', params: { siteId: 7 } });
    const applyPending = await page.locator('[data-p2-kv="apply-pending"]').innerText().catch(() => '');
    await go({ module: 'foundation', screen: 'survey', params: { siteId: 7 } });
    const ownerMain = await attr('[data-p2-stat="kw-owner"]', 'data-p2-stat-value');
    pass('P1-3_queue_covers_every_page', new RegExp(`^${queueTotal} từ khóa được gom`).test(queueTitle) && groupSum === queueTotal && !/hiển thị \d+ từ khóa đầu tiên/.test(queueTitle)
      && reviewPages.length >= 2 && applyPending.includes(String(queueTotal)) && ownerMain === String(queueTotal) && !groupLabels.some((l) => /^(all|different_node)\b/.test(l)),
      { queueTitle: queueTitle.slice(0, 120), groupSum, queueTotal, pages: reviewPages, applyPending, ownerMain });

    // ── 14 · switching website keeps cluster data, no re-read of the cluster workspace ─────────────────────────
    const wsReads = () => calls.filter((c) => c === 'overview').length + log.filter((l) => /industry\/summary|market-research\/overview/.test(l.path)).length;
    const before = wsReads();
    await go({ module: 'foundation', screen: 'survey', params: { siteId: 5 } });
    await go({ module: 'foundation', screen: 'survey', params: { siteId: 7 } });
    await go({ module: 'overview' });
    const tasksAfter = await page.locator('[data-p2-task]').count();
    pass('14_site_switch_keeps_cluster', wsReads() === before && tasksAfter === taskSteps.length, { cluster_reads_delta: wsReads() - before, tasksAfter });

    // ── 13 · HTTP 429 ends loading with retry ──────────────────────────────────────────────────────────────────
    server.force429 = new Set(['foundation/metrics']);
    // The coverage of a website is read once, already on the main screen: start from a cold app.
    await page.reload(); await page.locator('[data-nav="prepare"]').click({ timeout: 30000 }); await page.locator('[data-prepare-v2="1"]').waitFor({ timeout: 30000 });
    await go({ module: 'foundation', screen: 'coverage', params: { siteId: 5 } });
    await page.locator('[data-p2-error="coverage"]').waitFor({ timeout: 30000 });
    const kind = await attr('[data-p2-error="coverage"]', 'data-p2-error-kind');
    server.force429 = null;
    await page.locator('[data-p2-error="coverage"] [data-p2-retry]').click();
    await page.locator('[data-p2-stat="cov-n1"]').waitFor({ timeout: 20000 });
    pass('13_429_retry', kind === 'rate_limited', { kind });

    // ── LOAD · one slow or failed source never empties the modules; own retry; no duplicate reads, no polling ─────
    const settled = () => page.waitForFunction(() => document.querySelector('[data-p2-overview]') && !document.querySelector('[data-p2-loading], [data-p2-source-state="loading"]'), null, { timeout: 30000 });
    const strip = () => page.locator('[data-p2-source]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-p2-source'), e.getAttribute('data-p2-source-state')])));
    const reopen = async () => { await page.reload(); await page.locator('[data-nav="prepare"]').click({ timeout: 30000 }); await page.locator('[data-prepare-v2="1"]').waitFor({ timeout: 30000 }); };
    const show = async (nav) => { await page.evaluate((d) => window.dispatchEvent(new CustomEvent('prepare:go', { detail: d })), nav); await page.waitForTimeout(900); };
    const count = (k) => calls.filter((x) => x === k).length;
    const MODULES = ['industry', 'market-research', 'website-strategy', 'master-strategy', 'foundation', 'sites'];
    await show({ module: 'overview' });
    await settled();
    // A website's status: once for Prepare, and once by the app shell (menu locks) while that website is selected.
    {
      const c0 = [count('overview'), count('status:5'), count('status:7')];
      SLOW.set('overview', hold()); SLOW.set('status:5', hold());
      await reopen();
      await page.waitForTimeout(1500);
      const slowStrip = await strip();
      const slowOverview = await page.locator('[data-p2-overview]').innerText().catch(() => '');
      await page.screenshot({ path: path.join(outDir, 'load-1-overview-slow-sources.png') });
      const body = {};
      for (const module of MODULES) {
        await show({ module, params: ['master-strategy', 'foundation'].includes(module) ? { siteId: 7 } : {} });
        body[module] = { chars: (await page.locator('.p2').innerText()).length, blocked: await page.locator('[data-p2-loading^="source-"], [data-p2-error^="source-"]').count(), cards: await page.locator('.p2-card, .ik-sheet, [data-p2-action], [data-p2-stat], [data-p2-table]').count() };
      }
      await show({ module: 'foundation', screen: 'survey', params: { siteId: 7 } });
      const applied7 = await attr('[data-p2-stat="kw-auto"]', 'data-p2-stat-value');
      await page.screenshot({ path: path.join(outDir, 'load-2-keywords-while-others-load.png') });
      for (const h of SLOW.values()) h.release(); SLOW.clear();
      await show({ module: 'overview' });
      await settled();
      const c1 = [count('overview'), count('status:5'), count('status:7')].map((n, i) => n - c0[i]);
      pass('LOAD1_slow_source_does_not_empty_modules', slowStrip.clusters === 'loading' && slowStrip.sites === 'loading' && slowOverview.length > 200 && !/Chưa có cụm|chưa thuộc cụm/i.test(slowOverview)
        && Object.values(body).every((b) => b.blocked === 0 && b.cards > 0) && applied7 != null && (await page.locator('[data-p2-source]').count()) === 0, { slowStrip, body, applied7 });
      pass('LOAD2_each_source_read_once', c1[0] === 1 && c1[1] <= 2 && c1[2] <= 2, { overview: c1[0], status5: c1[1], status7: c1[2] });
    }
    {
      server.force429 = new Set(['market-research/overview']);
      await reopen();
      await page.locator('[data-p2-source="research"][data-p2-source-state="error"]').waitFor({ timeout: 30000 });
      const failStrip = await strip();
      const falseTasks = await page.locator('[data-p2-task]').count();
      const zeroShown = await page.locator('[data-p2-card="owner-tasks"] .p2-count').count(); // nothing was read: no number, never 0
      await page.screenshot({ path: path.join(outDir, 'load-3-research-failed.png') });
      await show({ module: 'foundation', screen: 'survey', params: { siteId: 7 } });
      const kwOk = await page.locator('[data-p2-stat]').count();
      const idle = log.length;
      await page.waitForTimeout(3000);
      const idleCalls = log.length - idle;
      server.force429 = null;
      const before = [count('overview'), count('status:5'), count('status:7')].join();
      await page.locator('[data-p2-retry="source-research"]').click();
      await page.waitForFunction(() => !document.querySelector('[data-p2-source]'), null, { timeout: 20000 });
      const after = [count('overview'), count('status:5'), count('status:7')].join();
      pass('LOAD3_failed_source_own_retry_no_polling', Object.keys(failStrip).join() === 'research' && falseTasks === 0 && zeroShown === 0 && kwOk > 0 && idleCalls === 0 && before === after, { failStrip, falseTasks, zeroShown, kwOk, idleCalls, others_reread: before !== after });
      await show({ module: 'overview' });
      await settled();
    }

    // ── Quick Audit · a failed run is shown on the screen (never a silent reset) and survives leaving the screen ────
    const qaRead = async () => {
      await go({ module: 'market-research', screen: 'audit' });
      await page.locator('[data-p2-card="qa-outcome"]').waitFor({ timeout: 20000 });
      return {
        status: await attr('[data-p2-qa-status]', 'data-p2-qa-status'), error: await attr('[data-p2-qa-error]', 'data-p2-qa-error'),
        used: await page.locator('[data-p2-kv="qa-used"]').innerText(), outcome: await page.locator('[data-p2-card="qa-outcome"]').innerText(),
        primary: await page.locator('[data-p2-primary="qa-run"]').innerText().catch(() => ''), missing: await page.locator('[data-p2-rows="qa-still-missing"] [data-p2-row]').count(),
      };
    };
    const qa1 = await qaRead();
    await page.locator('[data-p2-advanced-toggle="qa-details"]').click();
    const qaDetails = await page.locator('[data-p2-qa-details]').innerText();
    await page.screenshot({ path: path.join(outDir, 'qa-failed-1366x768.png') });
    await go({ module: 'foundation', screen: 'survey', params: { siteId: 5 } });
    const qa2 = await qaRead();
    pass('QA_failed_run_visible_and_survives_remount', qa1.status === 'failed' && qa1.error === 'security_violation' && /Thất bại/.test(qa1.outcome) && /bảo mật/.test(qa1.outcome) && /^\s*Lượt tìm kiếm đã dùng\s*0\/3/.test(qa1.used)
      && /^Thử lại$/.test(qa1.primary.trim()) && qa1.missing === 2 && /tool\.unexpected/.test(qaDetails) && /security_violation/.test(qaDetails)
      && JSON.stringify(qa2) === JSON.stringify(qa1), { qa1: { ...qa1, outcome: qa1.outcome.slice(0, 200) }, details: qaDetails.slice(0, 200), remount_same: JSON.stringify(qa2) === JSON.stringify(qa1) });

    // ── Screens: 24 mockups at 1366x768 and 1920x1080 ──────────────────────────────────────────────────────────
    for (const [w, h] of [[1366, 768], [1920, 1080]]) {
      await page.setViewportSize({ width: w, height: h }).catch(() => {});
      for (const [name, nav0] of SCREENS) {
        const nav = JSON.parse(JSON.stringify(nav0));
        if (nav.module === 'overview') { await page.locator('[data-prepare-tab="overview"]').click(); await page.waitForTimeout(400); } else await go(nav);
        if (name === '5b-Duyet-theo-nhom') {
          await go({ module: 'foundation', screen: 'queue', params: { siteId: 7 } });
          const first = page.locator('[data-p2-primary="queue-first"]');
          if (await first.count()) { await first.click(); await page.waitForTimeout(500); }
        }
        const file = `${name}-${w}x${h}.png`;
        await page.screenshot({ path: path.join(outDir, file), fullPage: false });
        const screen = await attr('[data-p2-module]', 'data-p2-screen');
        const overflow = await page.evaluate(() => { const b = document.querySelector('.p2'); return b ? b.scrollWidth > b.clientWidth + 2 : false; });
        R.screens.push({ name, viewport: `${w}x${h}`, file, module: await attr('[data-p2-module]', 'data-p2-module'), screen, horizontal_overflow: overflow });
      }
    }
    pass('screens_no_horizontal_overflow', R.screens.every((s) => !s.horizontal_overflow), { overflow: R.screens.filter((s) => s.horizontal_overflow).map((s) => `${s.name}@${s.viewport}`) });

    // ── Quick Audit → re-audit lifecycle (production run sqa_4657f2c7325c shape, synthetic refs) ─────────────────
    // A completed Quick Audit stored evidence for two findings: the next step is Re-audit (no new search), then the
    // Owner applies the valid proposal as a group; the finding and the missing-evidence counters refresh.
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    const qaFile = path.join(qaDir, `${session.ref}.json`);
    const at = new Date().toISOString();
    const until = new Date(Date.now() + 7 * 86400000).toISOString();
    const evState = { contract: 'seo-ops.market-research-audit-queue.v1', session_ref: session.ref, queue: [], audits: [], batches: [],
      serp: [{ ref: 'SERP-e2e00001', query: 'đối thủ balo laptop', retrieved_at: at, fresh_until: until, quick_audit_id: 'sqa_e2e_ok', config: { gl: 'vn', hl: 'vi', device: 'desktop' }, organic: [], features: {}, provenance: { provider: 'serpapi', google_url: 'https://www.google.com/search?q=balo' } }],
      trends: [{ ref: 'TRD-e2e00002', query: 'balo chống nước', retrieved_at: at, fresh_until: until, quick_audit_id: 'sqa_e2e_ok', data_type: 'TIMESERIES', config: { geo: 'VN', date: 'today 5-y' }, timeline: [] }],
      serp_audits: [{ id: 'sqa_e2e_ok', status: 'completed', started_at: at, ended_at: at, provider: { id: 'opencode', label: 'OpenCode', model: null }, findings: ['competitors/c1', 'market_trends/t1'],
        budget: { max_requests: 3, used: 2, reused: 0, refused: 0, failed: 0 }, calls: [{ tool: 'serp_search', query: 'đối thủ balo laptop', ref: 'SERP-e2e00001', result: 'ok' }, { tool: 'trend_search', query: 'balo chống nước', ref: 'TRD-e2e00002', result: 'ok' }],
        refs: ['SERP-e2e00001', 'TRD-e2e00002'], outcomes: ['completed'], unlocked: ['competitors/c1', 'market_trends/t1'], still_missing: [],
        result: { queries: [{ query: 'đối thủ balo laptop', findings: ['competitors/c1'], source_ref: 'SERP-e2e00001' }, { query: 'balo chống nước', findings: ['market_trends/t1'], source_ref: 'TRD-e2e00002' }],
          findings: [{ finding: 'competitors/c1', observations: [{ text: 'Mẫu SERP cho thấy đối thủ X trong nhóm đầu.', evidence_refs: ['SERP-e2e00001'] }], sufficiency: 'sample', remaining_gaps: [] },
            { finding: 'market_trends/t1', observations: [{ text: 'Chỉ số quan tâm tương đối tăng trong mẫu.', evidence_refs: ['TRD-e2e00002'] }], sufficiency: 'sample', remaining_gaps: [] }] } }] };
    const reopenPrepare = async (state) => {
      fs.writeFileSync(qaFile, JSON.stringify(state));
      await page.reload();
      await page.locator('[data-nav="prepare"]').click({ timeout: 30000 });
      await page.locator('[data-p2-overview]').waitFor({ timeout: 30000 });
    };
    await reopenPrepare(evState);
    await go({ module: 'market-research' });
    await page.waitForFunction(() => /bằng chứng mới/.test((document.querySelector('[data-ik-notice="waiting"]') || {}).innerText || ''), null, { timeout: 20000 });
    const mainPanel = await page.locator('[data-ik-notice="waiting"]').innerText();
    await go({ module: 'market-research', screen: 'list', params: { claim: 'missing_evidence' } });
    const pendingBadges = await page.locator('[data-p2-rows] [data-p2-badge="review-pending"]').count();
    await page.screenshot({ path: path.join(outDir, 'reaudit-1-main-pending-1366x768.png') });
    await go({ module: 'market-research', screen: 'sources' });
    await unfold(TECH);
    await page.locator('[data-p2-new-ev="serp_snapshot"]').waitFor({ timeout: 20000 });
    const newSerp = await attr('[data-p2-new-ev="serp_snapshot"]', 'data-p2-new-ev-value');
    const newTrend = await attr('[data-p2-new-ev="trend_tool"]', 'data-p2-new-ev-value');
    // Four separate facts per capability; a connection that is unknown or absent never hides stored evidence.
    const facts = () => page.evaluate(() => Object.fromEntries(['serp_snapshot', 'trend_tool', 'keyword_volume_tool'].map((k) => {
      const q = (a, v) => { const e = document.querySelector(`[${a}="${k}"]`); return e ? (v ? e.getAttribute(v) : e.innerText.trim()) : null; };
      return [k, { conn: q('data-p2-conn', 'data-p2-conn-state'), stored: q('data-p2-stored', 'data-p2-stored-value'), missing: q('data-p2-miss', 'data-p2-miss-value'), work: q('data-p2-work'), act: q('data-p2-cap-act') }];
    })));
    const srcFacts = await facts();
    const serpTool = server.marketResearch.state.tools.serpapi;
    server.marketResearch.state.tools.serpapi = { configured: false, active: false, connection_id: null };
    server.force429 = new Set(['market-research/tools']);
    await go({ module: 'market-research' });
    await go({ module: 'market-research', screen: 'sources' });
    await page.locator('[data-p2-error="tools"]').waitFor({ timeout: 20000 });
    await unfold(TECH);
    const srcUnknown = await facts();
    await page.screenshot({ path: path.join(outDir, 'sources-connection-unreadable.png') });
    server.force429 = null;
    await page.locator('[data-p2-retry="tools"]').click();
    await page.locator('[data-p2-conn="serp_snapshot"][data-p2-conn-state="none"]').waitFor({ timeout: 20000 });
    const srcNone = await facts();
    const advisory = await page.locator('[data-p2-tools-advisory]').innerText();
    await go({ module: 'market-research', screen: 'approve' });
    const approveOn = await page.locator('[data-p2-primary="approve"]').isEnabled();
    server.marketResearch.state.tools.serpapi = serpTool;
    await go({ module: 'market-research', screen: 'sources' });
    const has = (f) => f.serp_snapshot.stored === '1' && f.trend_tool.stored === '1' && f.serp_snapshot.missing === '1' && f.trend_tool.missing === '1' && !/Kết nối công cụ/.test(`${f.serp_snapshot.act}${f.trend_tool.act}`);
    pass('S1_stored_evidence_independent_of_connection', has(srcFacts) && ['connected', 'verified'].includes(srcFacts.serp_snapshot.conn) && has(srcUnknown) && srcUnknown.serp_snapshot.conn === 'unknown' && has(srcNone)
      && /Kết nối công cụ/.test(srcNone.keyword_volume_tool.act || '') && !/Kết nối công cụ/.test(srcUnknown.keyword_volume_tool.act || ''), { srcFacts, srcUnknown, srcNone });
    pass('S2_missing_tool_is_advisory', approveOn && /chỉ là cảnh báo/.test(advisory), { approveOn, advisory });
    const sourcesPanel = await page.locator('[data-ik-notice="sources-reaudit"]').count();
    await page.screenshot({ path: path.join(outDir, 'reaudit-2-sources-new-evidence-1366x768.png') });
    await go({ module: 'market-research', screen: 'audit' });
    await page.locator('[data-ik-notice="audit-reaudit-first"]').waitFor({ timeout: 20000 });
    const qaRunButtons = await page.locator('[data-p2-primary="qa-run"]').count();
    const auditPanel = await page.locator('[data-ik-notice="audit-reaudit-first"]').innerText();
    await page.screenshot({ path: path.join(outDir, 'reaudit-3-audit-reaudit-first-1366x768.png') });
    pass('RA1_completed_quick_audit_points_to_reaudit_not_rerun', /2 phát hiện có bằng chứng mới/.test(mainPanel) && pendingBadges === 2 && newSerp === '1' && newTrend === '1' && sourcesPanel === 1 && qaRunButtons === 0 && /không tốn lượt tìm kiếm/.test(auditPanel),
      { mainPanel: mainPanel.slice(0, 160), pendingBadges, newSerp, newTrend, sourcesPanel, qaRunButtons, auditPanel: auditPanel.slice(0, 200) });

    // ── RA3 · re-audit without changes (production aub_3bca34159c35 shape: every verdict upheld, gaps named) ──────
    const upheld = { ...evState, batches: [{ id: 'aub_e2e_up', kind: 'evidence', status: 'completed', started_at: at, ended_at: at, items: ['competitors/c1', 'market_trends/t1'], outcomes: ['completed'] }],
      audits: ['competitors/c1', 'market_trends/t1'].map((k, i) => ({ id: `aud_e2e_up${i}`, batch_id: 'aub_e2e_up', kind: 'evidence', finding: k, section: k.split('/')[0], at,
        original: { statement: i ? 'Xu hướng tìm “balo chống nước” tăng' : 'Đối thủ X dẫn đầu top 3 Google', claim_type: 'missing_evidence' }, base: { finding_id: null, revision: 1 },
        verdict: 'upheld', revised: null, reasoning: 'Bằng chứng mới là mẫu nhỏ, chưa đủ để đổi kết luận.', evidence: [{ ref: i ? 'TRD-e2e00002' : 'SERP-e2e00001' }], evidence_basis: [i ? 'TRD-e2e00002' : 'SERP-e2e00001'],
        remaining_gaps: Array.from({ length: 6 }, (_, j) => `Dữ liệu còn thiếu số ${j + 1} cho phát hiện này (nhóm từ khóa, khu vực, thời kỳ).`), promotion: false, untraced_numbers: [], report_numbers: [], dependents: [], advisory: true, applied: false, provider: 'opencode' })) };
    await reopenPrepare(upheld);
    await go({ module: 'market-research' });
    const claimsBeforeSkip = await page.locator('[data-p2-claim]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-p2-claim'), Number(e.getAttribute('data-p2-claim-count'))])));
    await go({ module: 'market-research', screen: 'reaudit' });
    await page.locator('[data-rs-decisions]').waitFor({ timeout: 20000 });
    const decisions = await page.locator('[data-rs-decisions]').innerText();
    const applyButtons = await page.locator('[data-p2-primary="reaudit-apply"]').count();
    // The approval is on the same screen: nothing has to be skipped first.
    const approveWithoutSkip = await page.locator('[data-p2-primary="approve"]').isEnabled();
    const skipsBeforeApprove = Object.keys(JSON.parse(fs.readFileSync(qaFile, 'utf8')).skips || {}).length;
    await unfold('[data-p2-card="reaudit-unchanged"]');
    const kept = await page.locator('[data-p2-card="reaudit-unchanged"] [data-p2-proposal]').count();
    const skipAll = await page.locator('[data-p2-sticky-skip="all"]').innerText();
    const acts = await page.locator('[data-p2-proposal="competitors/c1"] [data-p2-finding-acts]').evaluate((el) => ({ label: el.querySelector('[data-p2-finding-act]').getAttribute('data-p2-finding-act-label'), allowed: el.querySelector('[data-p2-finding-act]').getAttribute('data-p2-finding-act-allowed'), skip: !!el.querySelector('[data-p2-finding-skip]'), sameRow: (() => { const a = el.querySelector('[data-p2-finding-act]').getBoundingClientRect(); const b = el.querySelector('[data-p2-finding-skip]').getBoundingClientRect(); return Math.abs(a.top - b.top) < 4; })() }));
    await page.screenshot({ path: path.join(outDir, 'reaudit-7-unchanged-1366x768.png') });
    // Skip one inline, then "Bỏ qua tất cả"; restart (reload: the state file is read again).
    await page.locator('[data-p2-finding-skip="competitors/c1"]').click();
    await unfold('[data-p2-card="reaudit-skipped"]');
    await page.locator('[data-p2-card="reaudit-skipped"] [data-p2-proposal="competitors/c1"]').waitFor({ timeout: 20000 });
    const reopenLabel = await attr('[data-p2-proposal="competitors/c1"] [data-p2-finding-act]', 'data-p2-finding-act-label');
    await page.screenshot({ path: path.join(outDir, 'reaudit-8-skip-one-1366x768.png') });
    await page.locator('[data-p2-sticky-skip="all"]').click();
    await page.locator('[data-p2-card="reaudit-skipped"] [data-p2-proposal="market_trends/t1"]').waitFor({ timeout: 20000 });
    await go({ module: 'market-research', screen: 'sources' });
    await unfold(TECH);
    const skippedFacts = await facts();
    pass('S3_skip_keeps_the_warning', skippedFacts.serp_snapshot.missing === '1' && skippedFacts.trend_tool.missing === '1' && skippedFacts.serp_snapshot.stored === '1' && /đã bỏ qua/.test(skippedFacts.serp_snapshot.work), { skippedFacts });
    await page.screenshot({ path: path.join(outDir, 'sources-after-skip.png') });
    const fileAfterSkip = JSON.parse(fs.readFileSync(qaFile, 'utf8'));
    await page.reload();
    await page.locator('[data-nav="prepare"]').click({ timeout: 30000 });
    await page.locator('[data-p2-overview]').waitFor({ timeout: 30000 });
    await go({ module: 'market-research', screen: 'reaudit' });
    await unfold('[data-p2-card="reaudit-skipped"]');
    const skippedAfterRestart = await page.locator('[data-p2-card="reaudit-skipped"] [data-p2-proposal]').count();
    await page.screenshot({ path: path.join(outDir, 'reaudit-9-skipped-after-restart-1366x768.png') });
    await go({ module: 'market-research', screen: 'finding', params: { uid: 'market_trends/t1' } });
    await page.locator('[data-p2-finding-bar]').waitFor({ timeout: 20000 });
    const detailBar = await page.locator('[data-p2-finding-bar]').innerText();
    const detailLabel = await attr('[data-p2-finding-acts="detail"] [data-p2-finding-act]', 'data-p2-finding-act-label');
    await page.screenshot({ path: path.join(outDir, 'reaudit-10-finding-skipped-1366x768.png') });
    await go({ module: 'market-research' });
    const claimsAfterSkip = await page.locator('[data-p2-claim]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-p2-claim'), Number(e.getAttribute('data-p2-claim-count'))])));
    await go({ module: 'market-research', screen: 'audit' });
    const qaOffer = await page.locator('[data-p2-primary="qa-run"]').innerText().catch(() => '');
    const skipWrites = server.marketResearch.state.calls.filter((c) => c.method !== 'GET' && /audit|finding/.test(c.action)).length;
    pass('RA3_unchanged_reaudit_skip_restart', /Không có đề xuất nào đang chờ/.test(decisions) && applyButtons === 0 && kept === 2 && /^Bỏ qua tất cả$/.test(skipAll.trim()) && approveWithoutSkip && skipsBeforeApprove === 0
      && acts.label === 'Audit lại' && acts.allowed === '0' && acts.skip && acts.sameRow
      && reopenLabel === 'Mở lại' && Object.keys(fileAfterSkip.skips || {}).length === 2 && fileAfterSkip.skip_log.length === 2 && skippedAfterRestart === 2
      && /Đã bỏ qua trong chu kỳ này/.test(detailBar) && detailLabel === 'Mở lại'
      && claimsAfterSkip.missing_evidence === claimsBeforeSkip.missing_evidence && !/Bắt đầu tìm/.test(qaOffer) && skipWrites === 0,
    { decisions: decisions.slice(0, 200), applyButtons, kept, skipAll, approveWithoutSkip, skipsBeforeApprove, acts, reopenLabel, skips: Object.keys(fileAfterSkip.skips || {}), log: (fileAfterSkip.skip_log || []).length, skippedAfterRestart, detailBar, detailLabel, claimsBeforeSkip, claimsAfterSkip, qaOffer, skipWrites });

    // The agent's group re-audit (verified in the node suite with the ACP mock agent through Core) left one proposal
    // and one finding that still lacks data.
    const proposed = { ...evState, batches: [{ id: 'aub_e2e', kind: 'evidence', status: 'completed', started_at: at, ended_at: at, items: ['competitors/c1', 'market_trends/t1'], outcomes: ['completed'] }],
      audits: [
        { id: 'aud_e2e_c1', batch_id: 'aub_e2e', kind: 'evidence', finding: 'competitors/c1', section: 'competitors', at, original: { statement: 'Đối thủ X dẫn đầu top 3 Google', claim_type: 'missing_evidence' }, base: { finding_id: null, revision: 1 },
          verdict: 'revised', revised: { statement: 'Mẫu SERP đã lưu cho thấy đối thủ X trong nhóm kết quả đầu; mẫu nhỏ, chưa đại diện toàn thị trường.', claim_type: 'inference', confidence: 'low' }, reasoning: 'Bằng chứng mới cho thấy trực tiếp vị trí của đối thủ X trong mẫu.',
          evidence: [{ ref: 'SERP-e2e00001', title: 'SERP Google', url: 'https://www.google.com/search?q=balo', date: at }], evidence_basis: ['SERP-e2e00001'], remaining_gaps: ['Chưa có dữ liệu traffic của đối thủ.'], promotion: true, untraced_numbers: [], report_numbers: [], dependents: [], advisory: true, applied: false, provider: 'opencode' },
        { id: 'aud_e2e_t1', batch_id: 'aub_e2e', kind: 'evidence', finding: 'market_trends/t1', section: 'market_trends', at, original: { statement: 'Xu hướng tìm “balo chống nước” tăng', claim_type: 'missing_evidence' }, base: { finding_id: null, revision: 1 },
          verdict: 'needs_evidence', revised: null, reasoning: 'Một truy vấn Trends chưa đủ.', evidence: [{ ref: 'TRD-e2e00002' }], evidence_basis: ['TRD-e2e00002'], remaining_gaps: ['Cần thêm truy vấn Trends cho nhóm balo chống nước.'], promotion: false, untraced_numbers: [], report_numbers: [], dependents: [], advisory: true, applied: false, provider: 'opencode' },
      ] };
    await reopenPrepare(proposed);
    await go({ module: 'market-research', screen: 'reaudit' });
    await page.locator('[data-p2-card="reaudit-proposals"]').waitFor({ timeout: 20000 });
    await unfold('[data-p2-proposal="competitors/c1"] details');
    const proposal = await page.locator('[data-p2-proposal="competitors/c1"]').innerText();
    const missingRows = await page.locator('[data-p2-card="reaudit-unchanged"] [data-p2-proposal]').count();
    const waiting = await attr('[data-rs-decisions]', 'data-rs-decisions');
    const applyLabel = await page.locator('[data-p2-primary="reaudit-apply"]').innerText();
    await page.screenshot({ path: path.join(outDir, 'reaudit-4-proposals-1366x768.png'), fullPage: true });
    const missingBefore = Number(await attr('[data-p2-claim="missing_evidence"]', 'data-p2-claim-count').catch(() => null));
    await page.locator('[data-p2-primary="reaudit-apply"]').click();
    await page.locator('[data-p2-notice="reaudit-applied"]').waitFor({ timeout: 20000 });
    const applied = await attr('[data-p2-notice="reaudit-applied"]', 'data-p2-applied');
    await page.waitForTimeout(600);
    const applyCalls = server.marketResearch.state.calls.filter((c) => c.action === 'apply-audit').length;
    await page.locator('[data-p2-card="reaudit-updated"] [data-p2-proposal="competitors/c1"]').waitFor({ state: 'attached', timeout: 20000 });
    await page.screenshot({ path: path.join(outDir, 'reaudit-5-applied-1366x768.png'), fullPage: true });
    await go({ module: 'market-research' });
    const claimsAfter = await page.locator('[data-p2-claim]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-p2-claim'), Number(e.getAttribute('data-p2-claim-count'))])));
    await go({ module: 'market-research', screen: 'finding', params: { uid: 'competitors/c1' } });
    const findingAfter = await page.locator('[data-p2-card="finding-current"]').innerText();
    const findingReview = await page.locator('[data-p2-kv="finding-review"]').innerText().catch(() => '');
    await go({ module: 'market-research', screen: 'audit' });
    const nextQa = await page.locator('[data-p2-primary="qa-run"]').innerText().catch(() => '');
    const gapsCard = await page.locator('[data-p2-card="qa-gaps"]').count();
    await page.screenshot({ path: path.join(outDir, 'reaudit-6-audit-gaps-1366x768.png') });
    await go({ module: 'market-research', screen: 'reaudit' });
    await page.locator('[data-rs-decisions]').waitFor({ timeout: 20000 });
    const remount = await page.locator('[data-p2-card="reaudit-updated"] [data-p2-proposal]').count();
    pass('RA2_owner_applies_group_and_counters_refresh', /Sửa kết luận/.test(proposal) && /Nâng mức khẳng định/.test(proposal) && waiting === '1' && /Vẫn thiếu:[\s\S]*traffic/.test(proposal) && /SERP-e2e00001/.test(proposal)
      && missingRows === 1 && /Áp dụng 1 thay đổi/.test(applyLabel) && applied === '1' && applyCalls === 1 && claimsAfter.missing_evidence === 2 && claimsAfter.inference >= 1
      && /mẫu nhỏ, chưa đại diện toàn thị trường/.test(findingAfter) && /Đã cập nhật kết luận/.test(findingReview) && /Tìm bằng chứng cho phần còn thiếu/.test(nextQa) && gapsCard === 1 && remount === 1,
    { proposal: proposal.slice(0, 300), waiting, missingRows, applyLabel, applied, applyCalls, missingBefore, claimsAfter, findingAfter: findingAfter.slice(0, 160), findingReview, nextQa, gapsCard, remount });

    // ── 5 · single approval (fake server): one call with the draft hash, no acknowledgements ───────────────────
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    await go({ module: 'market-research', screen: 'approve' });
    await page.locator('[data-p2-primary="approve"]').click();
    await page.waitForTimeout(1500);
    const approves = server.marketResearch.state.calls.filter((c) => c.action === 'approve');
    const acks = server.marketResearch.state.calls.filter((c) => c.action === 'acknowledge-gaps');
    await go({ module: 'website-strategy', screen: 'preview' });
    const previewAfter = await page.locator('[data-p2-action="direction-preview"]').innerText();
    pass('P1-2b_after_approval_research_condition_met', !/cần báo cáo nghiên cứu/i.test(previewAfter), { previewAfter: previewAfter.slice(0, 200) });
    pass('5_single_approval', approves.length === 1 && acks.length === 0 && server.marketResearch.state.snapshots.length === 1, { approves: approves.length, acks: acks.length, session: session.status });
    pass('no_console_errors', errors.filter((e) => !/Failed to load resource|429|^planning\./.test(e)).length === 0, { errors: errors.slice(0, 5) });
  } catch (e) {
    pass('run', false, { error: String(e && e.stack || e).slice(0, 1500) });
    if (page) await page.screenshot({ path: path.join(outDir, 'error.png') }).catch(() => {});
  } finally {
    R.finished_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'e2e-result.json'), JSON.stringify(R, null, 2));
    await app.close().catch(() => {});
    server.close();
  }
  const failed = Object.entries(R.scenarios).filter(([, v]) => v.result !== 'PASS');
  console.log(failed.length ? `FAILED: ${failed.map(([k]) => k).join(', ')}` : 'ALL PASS');
  process.exit(failed.length ? 1 : 0);
})();
