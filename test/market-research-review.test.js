'use strict';

// Market Research review workspace: external context (JSON / Markdown / text / Drive fallback, Pilot 01/02 schemas),
// counterargument queue, selective "Audit again" on the mock research agent (no real AI), dependents, prompts and
// evidence packets. The backend research must stay untouched: no submit/approve/refresh after the run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SeoDataService } = require('../src/main/seo-data/service');
const { MarketResearchService } = require('../src/main/market-research/service');
const { researchAgentFactory } = require('../src/main/market-research/agent');
const R = require('../src/main/market-research/review');
const ER = require('../src/shared/evidence-review');
const D = require('../src/shared/research-draft');
const { createMarketResearchFake } = require('./fake-market-research');
const { WebResearch } = require('../src/main/research-tools/web-research');
const { fakeFetch } = require('./fixtures/fake-web');

const FX = path.join(__dirname, 'fixtures', 'seo-import');
const MOCK_AGENT = path.join(__dirname, 'fixtures', 'mock-research-agent.js');
const PILOT = 'D:/AI-Workspace/seo-ops/prepare-unified-ui-2026-12-16/market-research-ab-test/inputs';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

const PILOT01 = {
  schema: 'seo-ops.market-research-context.v1', pilot: '01', market: 'Việt Nam', generated_at: '2026-12-16T01:16:09Z', method: { started_at: '2026-12-16T01:09:23Z' },
  evidence: [{ id: 'E01', url: 'https://xuong-a.example/bao-gia', observed_at: '2026-12-16T01:12:36Z', read_status: 'opened', observation: 'MOQ 300 cái tự công bố', source_type: 'vendor_published' }, { id: 'E02', url: 'https://xuong-b.example/', observed_at: '2026-12-16T01:13:00Z', read_status: 'snippet', observation: 'Bảng giá tham khảo', source_type: 'vendor_published' }],
  queries: [{ id: 'Q01', query: 'may balo theo yêu cầu', intent: 'transactional_b2b', evidence_ids: ['E01', 'E02'], competition: 'dày', confidence: 'cao', search_volume: null, keyword_difficulty: null, traffic: null, time_utc: '2026-12-16T01:10:51Z' }],
  opportunities: [{ id: 'O01', queries: ['Q01'], sources: ['E01'], stage: 'RFQ', priority: 'cao', confidence: 'trung bình', observation: 'Thiếu phiếu nghiệm thu', hypothesis: 'Brief có mẫu điền', requires: 'Dữ liệu xưởng' }],
  step2_guardrails: { use_for: 'định tính', do_not_use_for: 'weights' },
};
const PILOT02 = {
  schema: 'seo-ops.market-research.pilot02.context.v1', market: 'Việt Nam', actual_collection_date: '2026-12-16', simulated_days: true, generated_at: '2026-12-16T03:58:48Z', prior_baseline: 'Pilot 01',
  metrics: { search_volume: null, keyword_difficulty: null, traffic: null },
  sessions: [{ day: 1, scope: ['Chủ lực'], actual_start: '2026-12-16T01:31:53Z', actual_end: '2026-12-16T01:34:55Z', finding_ids: ['D1-CORE-01'], coverage: { query_count: 11 } }],
  directions: [{ direction: 'Chủ lực', synthesis: 'Nghiệm thu lô', findings: [{ id: 'D1-CORE-01', direction: 'Chủ lực', claim: 'AQL được nêu công khai', evidence: [{ id: 'S01', url: 'https://vietbags.example/qc', observed_at: '2026-12-16T01:32:22Z' }] }] }],
  step2_guardrails: ['Tách quan sát và giả thuyết'],
};

function importFixture(seoData, name, siteId = 7) {
  const a = seoData.analyzePath(path.join(FX, name));
  const s = a.suggested;
  return seoData.commit(a.token, { vendor: s.vendor, datasetType: s.dataset_type, mapping: s.mapping, siteId, domain: s.domain || `site${siteId}.test`, collectedAt: s.collected_at || '2026-12-10' });
}

async function setup() {
  const seoData = new SeoDataService({ rootDir: tmp('mrr-sd-'), accountKey: () => 'p_x' });
  for (const f of ['semrush_keyword-magic_balo_2026-12-05.csv', 'generic_competitors.csv']) importFixture(seoData, f);
  const fake = createMarketResearchFake({ gsc: true });
  const calls = [];
  const call = async (action, method, data) => {
    calls.push({ action, method });
    const r = fake.handle(action, method, JSON.parse(JSON.stringify(data || {})), [5, 7, 9]);
    if (r.status >= 200 && r.status < 300) return r.body;
    const e = r.body.error || {};
    throw Object.assign(new Error(e.message || `HTTP ${r.status}`), { kind: 'rejected', code: e.code, status: r.status, body: r.body });
  };
  const root = tmp('mrr-runs-');
  const mr = new MarketResearchService({
    call, seoData, rootDir: root, providerId: 'mock-acp',
    skillEco: { async overview() { return { skills: [] }; }, async toolsView() { return []; } },
    createAgent: researchAgentFactory({ baseDir: tmp('mrr-agent-'), mockAgentPath: MOCK_AGENT }),
    model: async () => 'mock-research', webResearch: new WebResearch({ fetcher: fakeFetch }),
  });
  const started = await mr.start(7, { providerId: 'mock-acp' });
  const ref = started.session.session_ref;
  const st = await mr.wait(ref);
  assert.equal(st.status, 'submitted', JSON.stringify(st.error));
  const events = [];
  const review = new R.MarketResearchReview({ research: mr, seoData, rootDir: root, emit: (e) => events.push(e) });
  return { mr, review, ref, fake, calls, events, seoData };
}

test('normalizeContext: Pilot 01 / Pilot 02 schemas, cross-reference validation, Markdown, text, secrets, dates', () => {
  const p1 = R.normalizeContext({ kind: 'json', content: JSON.stringify(PILOT01), now: Date.parse('2026-12-19') });
  assert.equal(p1.report.schema, 'seo-ops.market-research-context.v1');
  assert.deepEqual(p1.report.errors, []);
  assert.equal(p1.items.filter((i) => i.type === 'evidence').length, 2);
  assert.equal(p1.report.dates.collected_at, '2026-12-16');
  assert.ok(p1.report.warnings.some((w) => /search volume/.test(w)));
  const broken = R.normalizeContext({ kind: 'json', content: JSON.stringify({ ...PILOT01, queries: [{ ...PILOT01.queries[0], evidence_ids: ['E99'] }] }), now: Date.parse('2026-12-19') });
  assert.ok(broken.report.errors.some((e) => /E99/.test(e)), 'dangling evidence id flagged');
  const p2 = R.normalizeContext({ kind: 'json', content: JSON.stringify(PILOT02), now: Date.parse('2026-12-19') });
  assert.deepEqual(p2.report.errors, []);
  assert.ok(p2.report.warnings.some((w) => /mô phỏng/.test(w)), 'simulated days are disclosed');
  assert.equal(p2.items.find((i) => i.label === 'D1-CORE-01').type, 'finding');
  const bad2 = R.normalizeContext({ kind: 'json', content: JSON.stringify({ ...PILOT02, sessions: [{ ...PILOT02.sessions[0], finding_ids: ['NOPE'] }] }), now: Date.parse('2026-12-19') });
  assert.ok(bad2.report.errors.some((e) => /NOPE/.test(e)));
  const md = R.normalizeContext({ kind: 'markdown', content: '# A\nmột\n## B\nhai 2026-12-10' });
  assert.deepEqual(md.items.map((i) => i.label), ['A', 'B']);
  assert.equal(md.items[1].date, '2026-12-10');
  assert.equal(R.normalizeContext({ kind: 'text', content: 'đoạn 1\n\nđoạn 2' }).items.length, 1);
  assert.throws(() => R.normalizeContext({ kind: 'text', content: 'key sk-proj-abcdefghijklmnopqrstuvwxyz123' }), /khóa/);
  const fut = R.normalizeContext({ kind: 'json', content: JSON.stringify([{ url: 'https://a.example', retrieved_at: '2027-05-01' }]), now: Date.parse('2026-12-19') });
  assert.ok(fut.report.errors.some((e) => /tương lai/.test(e)));
  assert.throws(() => R.normalizeContext({ kind: 'json', content: '{oops' }), /JSON không hợp lệ/);
});

test('real Pilot 01/02 contexts validate (when the experiment folder is present)', { skip: !fs.existsSync(`${PILOT}/pilot-01/market-research-context.json`) }, () => {
  for (const [dir, schema] of [['pilot-01', 'seo-ops.market-research-context.v1'], ['pilot-02', 'seo-ops.market-research.pilot02.context.v1']]) {
    const r = R.normalizeContext({ kind: 'json', content: fs.readFileSync(`${PILOT}/${dir}/market-research-context.json`, 'utf8') });
    assert.equal(r.report.schema, schema);
    assert.deepEqual(r.report.errors, [], `${dir}: ${r.report.errors.join('; ')}`);
    assert.ok(r.items.length >= 20);
  }
});

test('context store: provenance, dates, scope, dedupe, Drive fallback, removal keeps history', async () => {
  const { review } = await setup();
  const a = await review.importContext(7, { kind: 'json', content: JSON.stringify(PILOT01), source: { type: 'drive', name: 'Market-Research-Context-Pilot-01.json', drive_file_id: '1UUo49a2kZQYeDjelVrmG6_d_c6Z27I4B', drive_url: 'https://drive.google.com/file/d/1UUo49a2kZQYeDjelVrmG6_d_c6Z27I4B/view' } });
  assert.equal(a.duplicate, false);
  const d = a.context;
  assert.equal(d.prefix, 'CTX1');
  assert.equal(d.source.type, 'drive');
  assert.equal(d.source.access, 'local_fallback', 'no direct Drive access → local copy');
  assert.equal(d.source.drive_file_id, '1UUo49a2kZQYeDjelVrmG6_d_c6Z27I4B');
  assert.equal(d.dates.collected_at, '2026-12-16');
  assert.equal(d.dates.generated_at, '2026-12-16T01:16:09Z');
  assert.equal(d.scope.level, 'cluster');
  assert.equal(d.valid, true);
  assert.equal((await review.importContext(7, { kind: 'json', content: JSON.stringify(PILOT01), source: { type: 'file', name: 'x.json' } })).duplicate, true);
  const b = await review.importContext(7, { kind: 'markdown', content: '# Ghi chú xưởng\nMOQ thực tế 500 cái', source: { type: 'paste' }, scopeSiteIds: [7], collectedAt: '2026-12-18' });
  assert.equal(b.context.scope.level, 'sites');
  assert.deepEqual(b.context.scope.site_ids, [7]);
  await assert.rejects(review.importContext(7, { kind: 'text', content: 'abc', scopeSiteIds: [999], collectedAt: '2026-12-18' }), /không thuộc cụm/);
  await assert.rejects(review.importContext(7, { kind: 'text', content: 'không có ngày' }), /ngày thu thập/);
  await assert.rejects(review.importContext(7, { kind: 'text', content: 'abc', collectedAt: '2099-01-01' }), /tương lai/);
  const ov = await review.contextOverview(7);
  assert.equal(ov.contexts.filter((x) => x.active !== false).length, 2);
  assert.equal(ov.drive.direct, false);
  assert.ok(ov.reused.length === 0 || ov.reused.every((r) => r.kind === 'seo-data'));
  const items = review.contextItems([d.id]);
  assert.equal(items[0].ref, 'CTX1-1');
  assert.match(items[0].source_label, /Drive .*bản tải về/);
  assert.equal(review.contextItems([b.context.id], { siteIds: [5] }).length, 0, 'site-scoped context not offered for other sites');
  const big = (await review.importContext(7, { kind: 'text', content: Array.from({ length: 60 }, (_, i) => `Quan sát xưởng số ${i + 1}: ${"MOQ và thời gian giao hàng theo mẫu. ".repeat(40)}`).join('\n\n'), source: { type: 'paste' }, collectedAt: '2026-12-18' })).context;
  assert.ok(big.report.items > 40, 'context larger than the prompt budget');
  const mixed = review.contextItems([big.id, b.context.id], { max: 40 });
  assert.equal(mixed.length, 40);
  assert.ok(mixed.some((x) => x.doc_id === b.context.id), 'a large context does not crowd out the other selected one');
  assert.deepEqual(mixed.slice(0, 2).map((x) => x.doc_id), [big.id, b.context.id], 'items alternate between documents');
  review.removeContext(big.id);
  review.removeContext(b.context.id);
  assert.equal((await review.contextOverview(7)).contexts.find((x) => x.id === b.context.id).active, false);
  assert.ok(review.contextItems([b.context.id]).length > 0, 'removed context stays readable for history');
});

test('prompt + evidence packet are self-contained and resolve the original snapshot evidence', async () => {
  const { review, ref } = await setup();
  const ctx = (await review.importContext(7, { kind: 'json', content: JSON.stringify(PILOT01), source: { type: 'file', name: 'p1.json' } })).context;
  const { session, all } = await review.sessionData(ref);
  const key = [...all.keys()].find((k) => (all.get(k).evidence_refs || []).some((r) => /^IMP-/.test(r)));
  assert.ok(key, 'a finding cites an imported dataset');
  const p = await review.findingPrompt(ref, key, { contextIds: [ctx.id], objection: 'Số liệu này chỉ là snapshot cũ.' });
  assert.ok(p.prompt.includes(all.get(key).statement));
  assert.ok(p.prompt.includes('Bối cảnh ngành') && p.prompt.includes('Balo túi xách'));
  assert.match(p.prompt, /IMP-[^\n]+\n\s+#1 /, 'imported rows from the original snapshot are inlined');
  assert.ok(p.prompt.includes('CTX1-1') && p.prompt.includes('Số liệu này chỉ là snapshot cũ.'));
  assert.ok(!p.prompt.includes(R.AUDIT_CONTRACT) && !/"audits"\s*:/.test(p.prompt), 'external prompt does not ask for the internal audit JSON');
  assert.ok(p.prompt.includes('Nhiệm vụ điều tra độc lập') && p.prompt.includes('## Định dạng báo cáo'));
  const siteKey = [...all.keys()].find((k) => (all.get(k).site_ids || []).length);
  assert.ok(siteKey, 'a site-scoped finding exists');
  const ps = (await review.findingPrompt(ref, siteKey)).prompt;
  assert.match(ps, /## Dữ liệu Google Search Console trong snapshot[\s\S]*ngày có dữ liệu thực: 2026-06-20 → 2026-12-15 \(180 ngày\)[\s\S]*28 ngày[^\n]*\n\s+so với 28 ngày liền trước/, 'GSC snapshot data with its measurement period');
  const pk = await review.evidencePacket(ref, [...all.keys()].slice(0, 5), { contextIds: [ctx.id] });
  assert.equal(pk.contract, R.PACKET_CONTRACT);
  assert.equal(pk.findings.length, 5);
  assert.equal(pk.session_ref, session.session.session_ref);
  assert.ok(pk.findings.some((f) => f.evidence.some((e) => e.kind === 'source' && Array.isArray(e.rows) && e.rows.length)));
  assert.equal(pk.external_context.documents[0].source.name, 'p1.json');
  await assert.rejects(review.findingPrompt(ref, 'market_demand/nope'), /Không tìm thấy/);
});

// The copied prompt is an independent investigation brief for any external assistant, per claim type.
const BRIEF_CTX = { cluster: 'Balo túi xách', industry_context_key: 'b2b-bag', sites: [{ site_id: 1, domain: 'a.vn' }, { site_id: 2, domain: 'b.vn' }], market: 'VN', language: 'vi', research_date: '2026-12-18', summary: 'Tóm tắt', industry_context: { industry: 'Gia công balo' } };
const briefFe = (claim_type, extra = {}) => ({
  key: 'market_demand/x', section_label: 'Nhu cầu thị trường', section_summary: null,
  finding: { key: 'x', statement: `Phát hiện mẫu loại ${claim_type}: thị trường đạt 218,8 triệu USD năm 2024.`, claim_type, confidence: 'medium', evidence_basis: 'web', site_ids: [1], evidence_refs: ['WEB-3', 'input:site:1'], missing: null, data: null, ...extra },
  evidence: [
    { ref: 'WEB-3', kind: 'source', source_type: 'web', title: 'Trang nguồn', url: 'https://example.com/r', retrieved_at: '2026-12-18T01:00:00Z', excerpt: 'đoạn trích' },
    { ref: 'input:site:1', kind: 'input_site', site_id: 1, domain: 'a.vn', gsc: { available: true, captured_at: '2026-12-18T00:00:00Z', first_date: '2025-12-01', last_date: '2026-12-15', days_with_data: 380, total_12m: { clicks: 1200 }, last_28: { current: { clicks: 120 }, previous: { clicks: 130 } }, last_90: null, top_queries: [{ query: 'balo in logo', clicks: 30, impressions: 900, position: 7.1 }], query_window_days: 90, limitations: [] } },
  ],
});
const CLAIM_EXPECT = {
  verified_fact: /dữ kiện đã kiểm chứng[\s\S]*nguyên văn[\s\S]*Tính lại/,
  inference: /suy luận[\s\S]*cả bằng chứng ủng hộ lẫn bằng chứng trái chiều/,
  assumption: /giả định[\s\S]*bằng chứng ủng hộ và bằng chứng trái chiều/,
  missing_evidence: /thiếu bằng chứng[\s\S]*Đừng chỉ xác nhận lại[\s\S]*chủ động đi tìm/,
};
for (const claim of Object.keys(CLAIM_EXPECT)) {
  test(`external investigation prompt (${claim}): provider-agnostic, iterative, honest, Vietnamese report`, () => {
    const p = R.externalPrompt({ ctx: BRIEF_CTX, fe: briefFe(claim, claim === 'missing_evidence' ? { missing: ['quy mô thị trường balo VN'] } : {}), objection: 'Nghi vấn của Owner', contextItems: [{ ref: 'CTX1-1', doc_name: 'Pilot 01', type: 'evidence', text: 'bối cảnh', collected_at: '2026-12-16' }], dependents: ['opportunities/y'], all: new Map([['opportunities/y', { statement: 'phụ thuộc' }]]) });
    // claim-specific instructions, and only those
    assert.match(p, CLAIM_EXPECT[claim]);
    for (const other of Object.keys(CLAIM_EXPECT).filter((c) => c !== claim)) assert.doesNotMatch(p, CLAIM_EXPECT[other], `${claim} prompt has no ${other} block`);
    if (claim === 'missing_evidence') assert.ok(p.includes('quy mô thị trường balo VN'), 'what is missing is passed on');
    // independent research with whatever the assistant has; no internal contract
    assert.ok(p.includes('tự điều tra') && p.includes('không giả định bạn có công cụ'));
    assert.ok(!p.includes(R.AUDIT_CONTRACT) && !/MR_AUDIT|"audits"\s*:|evidence_refs"/.test(p));
    assert.doesNotMatch(p, /\b(Dot|Gemini|ChatGPT|Claude|Perplexity|Semrush|Ahrefs)\b/, 'no provider, tool or subscription assumed');
    // iterative process, 7 steps
    for (let i = 1; i <= 7; i++) assert.match(p, new RegExp(`\\n${i}\\. `), `step ${i}`);
    assert.match(p, /nhiều biến thể truy vấn/);
    assert.match(p, /nguồn độc lập/);
    assert.match(p, /Snippet trên trang kết quả tìm kiếm không phải là xác minh/);
    // honesty about access
    assert.match(p, /không duyệt web hay mở nguồn được, hãy nói rõ/);
    assert.match(p, /Không bao giờ nói đã tra cứu/);
    // evidence discipline
    assert.match(p, /URL nguồn đầy đủ, ngày truy cập/);
    assert.match(p, /công thức/);
    assert.match(p, /Không bịa\*\* số liệu, trích dẫn, URL/);
    assert.match(p, /số đại diện/);
    assert.match(p, /Đã xác minh[\s\S]*Ước tính[\s\S]*Giả định[\s\S]*Chưa giải quyết/);
    // finding-specific context preserved
    assert.ok(p.includes('Gia công balo') && p.includes('Mục tiêu nghiên cứu') && p.includes('Nhu cầu thị trường'));
    assert.ok(p.includes('a.vn, b.vn') && p.includes('Phạm vi phát hiện: riêng a.vn'));
    assert.ok(p.includes(`Phát hiện mẫu loại ${claim}`) && p.includes(`**${claim}**`));
    assert.ok(p.includes('WEB-3') && p.includes('https://example.com/r') && p.includes('đoạn trích'));
    assert.match(p, /ngày có dữ liệu thực: 2025-12-01 → 2026-12-15[\s\S]*28 ngày gần nhất: 120 click[\s\S]*so với 28 ngày liền trước: 130 click[\s\S]*balo in logo/);
    assert.ok(p.includes('CTX1-1') && p.includes('Nghi vấn của Owner') && p.includes('opportunities/y'));
    // human-readable report sections, in order
    const order = ['### Kết luận phản biện', '### Bằng chứng bổ sung', '### Những điểm chưa xác minh được', '### Nội dung đề xuất sửa', '### Nguồn tham khảo'].map((h) => p.indexOf(h));
    assert.ok(order.every((i) => i > 0) && order.every((v, i) => !i || v > order[i - 1]), 'report sections present and ordered');
    assert.match(p, /không JSON/);
  });
}

test('pasted investigation report fits the objection box and queue (12,000 chars)', async () => {
  const { review, ref } = await setup();
  const { all } = await review.sessionData(ref);
  const key = [...all.keys()][0];
  const report = `### Kết luận phản biện\n${'Báo cáo điều tra dài với nguồn https://example.com/a ngày 2026-12-19. '.repeat(120)}`;
  assert.ok(report.length > 4000 && report.length < 12000);
  await review.queueObjection(ref, { finding: key, objection: report });
  assert.equal(review.auditState(ref).queue.find((x) => x.finding === key).objection, report.trim(), 'stored whole, not clipped at the old 4,000 chars');
});

// Confirmed counterargument = finding-scoped external evidence (RPT-…), unverified, with revisions.
const REPORT_V1 = `### Kết luận phản biện
Đã duyệt web. Theo https://example.org/imarc-vn (truy cập 2026-12-19, đăng 2025-03-02), quy mô thị trường đạt 218,8 triệu USD; báo cáo đầy đủ cần trả phí.
### Nguồn tham khảo
1. IMARC · https://example.org/imarc-vn · 2026-12-19`;

test('confirmed counterargument is registered as finding-scoped unverified evidence with a stable ref and revisions', async () => {
  const { review, ref, root } = await setup().then((x) => ({ ...x, root: x.review.rootDir }));
  const { all } = await review.sessionData(ref);
  const key = [...all.keys()][0];
  let s = await review.queueObjection(ref, { finding: key, objection: REPORT_V1 });
  const rpt = s.reports[key];
  assert.match(rpt.ref, /^RPT-[a-f0-9]{8}$/);
  assert.equal(rpt.status, 'unverified');
  assert.equal(rpt.origin, 'owner_pasted');
  assert.equal(rpt.revisions.length, 1);
  assert.equal(rpt.revisions[0].text, REPORT_V1, 'original text preserved verbatim');
  assert.deepEqual(rpt.revisions[0].urls, ['https://example.org/imarc-vn']);
  assert.deepEqual(rpt.revisions[0].dates, ['2026-12-19', '2025-03-02']);
  assert.ok(rpt.revisions[0].at && rpt.created_at);
  const q = s.queue.find((x) => x.finding === key);
  assert.equal(q.report_ref, rpt.ref);
  assert.equal(q.report_rev, 1);
  // same text: no new revision; changed text: new revision, same ref
  s = await review.queueObjection(ref, { finding: key, objection: REPORT_V1 });
  assert.equal(s.reports[key].revisions.length, 1);
  s = await review.queueObjection(ref, { finding: key, objection: `${REPORT_V1}\nBổ sung: https://example.net/gso 2026-12-18` });
  assert.equal(s.reports[key].ref, rpt.ref);
  assert.equal(s.reports[key].revisions.length, 2);
  assert.deepEqual(s.reports[key].revisions[1].urls, ['https://example.org/imarc-vn', 'https://example.net/gso']);
  s = review.updateQueued(ref, q.id, { objection: 'Sửa lại: chỉ còn nghi vấn về phạm vi số liệu.' });
  assert.equal(s.reports[key].revisions.length, 3);
  assert.equal(s.queue.find((x) => x.finding === key).report_rev, 3);
  assert.equal(s.reports[key].revisions[0].text, REPORT_V1, 'history keeps earlier revisions');
  // removing the queue item keeps the report; a fresh instance resolves the same stable ref
  s = review.removeQueued(ref, q.id);
  assert.equal(s.queue.length, 0);
  assert.equal(s.reports[key].revisions.length, 3);
  const again = new R.MarketResearchReview({ research: review.research, rootDir: root });
  assert.equal((await again.queueObjection(ref, { finding: key, objection: REPORT_V1 })).reports[key].ref, rpt.ref);
  const other = [...all.keys()][1];
  assert.notEqual((await again.queueObjection(ref, { finding: other, objection: REPORT_V1 })).reports[other].ref, rpt.ref, 'ref is per finding');
  // exported with the Desktop review
  const ex = JSON.parse(review.exportExtras(ref).content);
  assert.equal(ex.reports[key].revisions.length, 4);
});

test('re-audit includes the pasted report without a context import; it is cited as unverified and never alone makes a verified_fact', async () => {
  const { review, ref } = await setup();
  const { all } = await review.sessionData(ref);
  const key = [...all.keys()].find((k) => all.get(k).claim_type === 'inference') || [...all.keys()][0];
  await review.queueObjection(ref, { finding: key, objection: REPORT_V1 });
  await review.auditAgain(ref, { providerId: 'mock-acp' });
  const s = await review.waitAudit(ref);
  const b = s.batches[0];
  assert.equal(b.status, 'completed', JSON.stringify(b.error));
  const turn = JSON.parse(fs.readFileSync(path.join(review.rootDir, 'audits', 'turns', `${b.id}.turn-1.json`), 'utf8'));
  const rptRef = s.reports[key].ref;
  assert.ok(turn.prompt.includes(`### ${rptRef}`) && turn.prompt.includes('CHƯA XÁC MINH') && turn.prompt.includes('https://example.org/imarc-vn'), 'report text is in the audit prompt');
  assert.ok(turn.prompt.includes(`xem báo cáo ${rptRef}`), 'objection points at the report instead of duplicating it');
  assert.match(turn.prompt, /MR_AUDIT_ITEMS[\s\S]*RPT-[a-f0-9]{8}[\s\S]*MR_AUDIT_ITEMS>>>/, 'report ref is an allowed ref');
  assert.match(turn.prompt, /Ref RPT-… là báo cáo điều tra do Owner dán/);
  const a = s.audits.find((x) => x.finding === key);
  assert.deepEqual({ ref: a.report.ref, rev: a.report.rev, status: a.report.status }, { ref: rptRef, rev: 1, status: 'unverified' });
  assert.equal(a.advisory, true);
  assert.equal(a.applied, false);
  assert.equal(s.queue.length, 0);
  assert.equal(s.reports[key].revisions.length, 1, 'report survives the audit');
});

test('validateAudit: report-only support cannot make a verified_fact; report numbers stay untraced and are listed', () => {
  const base = { finding: 'a/x', original: { claim_type: 'inference' }, allowed: new Set(['WEB-1', 'RPT-0123abcd', 'a/x', 'b/y']), findingKeys: new Set(['a/x', 'b/y']), evidenceText: ['nguồn gốc không có số'], reportText: 'quy mô 218,8 triệu USD' };
  const out = (claim, refs, statement = 'Quy mô 218,8 triệu USD, tăng 9%.') => R.validateAudit({ audits: [{ finding: 'a/x', verdict: 'revised', revised_statement: statement, revised_claim_type: claim, evidence_refs: refs }] }, [base]);
  const onlyReport = out('verified_fact', ['RPT-0123abcd']);
  assert.ok(onlyReport.issues.some((i) => i.code === 'fact_from_unverified_report'));
  assert.ok(onlyReport.issues.some((i) => i.code === 'fact_from_unverified_report') && !onlyReport.ok);
  assert.ok(out('verified_fact', ['RPT-0123abcd', 'b/y']).issues.some((i) => i.code === 'fact_from_unverified_report'), 'a finding ref does not count either');
  assert.ok(!out('verified_fact', ['RPT-0123abcd', 'WEB-1']).issues.some((i) => /fact_/.test(i.code)), 'with a snapshot source it is the normal rule');
  const inf = out('inference', ['RPT-0123abcd']);
  assert.ok(inf.ok, JSON.stringify(inf.issues));
  assert.deepEqual(inf.audits[0].untraced_numbers.sort(), ['218,8', '9%'].sort());
  assert.deepEqual(inf.audits[0].report_numbers, ['218,8'], 'numbers found only in the report are listed, and still untraced');
  const upheld = R.validateAudit({ audits: [{ finding: 'a/x', verdict: 'upheld', evidence_refs: ['RPT-0123abcd'] }] }, [{ ...base, original: { claim_type: 'verified_fact' } }]);
  assert.ok(upheld.issues.some((i) => i.code === 'fact_from_unverified_report'), 'upholding a verified_fact on the report alone is refused too');
});

test('dependents: findings citing section/key are flagged transitively', () => {
  const result = { sections: { a: { findings: [{ key: 'x', evidence_refs: ['IMP-1'] }] }, b: { findings: [{ key: 'y', evidence_refs: ['a/x'] }, { key: 'z', evidence_refs: ['b/y'] }, { key: 'w', evidence_refs: ['IMP-2'] }] } } };
  assert.deepEqual(R.dependentsOf(result, ['a/x']).get('a/x'), ['b/y', 'b/z']);
  assert.deepEqual(R.dependentsOf(result, ['b/w']).get('b/w'), []);
});

test('audit queue: confirm, edit, remove, Audit again (N) on queued findings only, history, no backend writes', async () => {
  const { review, ref, calls, events } = await setup();
  const ctx = (await review.importContext(7, { kind: 'markdown', content: '# Bối cảnh mới\nXưởng báo MOQ 500 cái cho balo laptop.', source: { type: 'paste' }, collectedAt: '2026-12-18' })).context;
  const { all } = await review.sessionData(ref);
  const keys = [...all.keys()];
  await assert.rejects(review.queueObjection(ref, { finding: keys[0], objection: 'ngắn' }), /quá ngắn/);
  let s = await review.queueObjection(ref, { finding: keys[0], objection: 'Kết luận dựa trên snapshot cũ, cần hạ mức chắc chắn.', contextIds: [ctx.id] });
  assert.equal(s.queue.length, 1);
  s = await review.queueObjection(ref, { finding: keys[0], objection: 'Kết luận dựa trên snapshot cũ; MOQ thực tế khác.', contextIds: [ctx.id] });
  assert.equal(s.queue.length, 1, 'same finding updates its queued item');
  s = await review.queueObjection(ref, { finding: keys[1], objection: 'Tôi muốn giữ kết luận nhưng kiểm tra lại nguồn.' });
  s = await review.queueObjection(ref, { finding: keys[2], objection: 'Phát hiện này sẽ bị bỏ khỏi hàng đợi.' });
  s = review.removeQueued(ref, s.queue.find((q) => q.finding === keys[2]).id);
  s = review.updateQueued(ref, s.queue.find((q) => q.finding === keys[1]).id, { objection: 'Tôi muốn giữ kết luận này, chỉ kiểm tra lại nguồn.' });
  assert.equal(s.queue.length, 2);
  // persisted across instances
  const again = new R.MarketResearchReview({ research: review.research, seoData: review.seoData, rootDir: review.rootDir });
  assert.equal(again.auditState(ref).queue.length, 2);

  const before = calls.length;
  const r = await review.auditAgain(ref, { providerId: 'mock-acp' });
  assert.equal(r.items, 2);
  await assert.rejects(review.auditAgain(ref, { providerId: 'mock-acp' }), /Đang audit/);
  s = await review.waitAudit(ref);
  assert.equal(s.batches[0].status, 'completed', JSON.stringify(s.batches[0].error));
  assert.equal(s.queue.length, 0);
  assert.equal(s.audits.length, 2);
  const rev = s.audits.find((a) => a.finding === keys[0]);
  assert.equal(rev.verdict, 'revised');
  assert.equal(rev.revised.claim_type, 'inference');
  assert.equal(rev.original.statement, all.get(keys[0]).statement, 'original kept');
  assert.match(rev.objection, /MOQ thực tế khác/);
  assert.ok(rev.evidence.some((e) => /^CTX1-/.test(e.ref)), 'new context cited');
  assert.equal(rev.applied, false);
  assert.equal(s.audits.find((a) => a.finding === keys[1]).verdict, 'upheld');
  assert.equal(s.batches[0].provider.profile, 'skill-porting');
  assert.match(s.batches[0].external_run_id, /^mra:/);
  assert.ok(events.some((e) => e.type === 'marketResearch.audit' && e.status === 'completed'));
  // only reads reached the backend: no submit / approve / refresh / request-changes
  assert.deepEqual([...new Set(calls.slice(before).map((c) => `${c.method} ${c.action}`))].sort(), ['GET session']);

  // re-audit the same finding: history preserved, previous superseded
  await review.queueObjection(ref, { finding: keys[0], objection: 'Lần hai: hãy xem lại với bối cảnh mới.', contextIds: [ctx.id] });
  await review.auditAgain(ref, { providerId: 'mock-acp' });
  s = await review.waitAudit(ref);
  const hist = s.audits.filter((a) => a.finding === keys[0]);
  assert.equal(hist.length, 2);
  assert.equal(hist[0].superseded_by, hist[1].id);
  assert.equal(hist[1].previous_audit_id, hist[0].id);
  const extra = review.exportExtras(ref);
  assert.equal(extra.name, '90-desktop-review.json');
  assert.equal(JSON.parse(extra.content).audits.length, 3);
  assert.equal(JSON.parse(extra.content).context_documents[0].id, ctx.id);
});

test('audit repair: an unknown ref is rejected by the host and fixed in a second turn', async () => {
  const { review, ref } = await setup();
  const { all } = await review.sessionData(ref);
  await review.queueObjection(ref, { finding: [...all.keys()][0], objection: 'Nguồn này không đủ mạnh cho kết luận.' });
  process.env.MOCK_MR_AUDIT_BAD_REF = '1';
  try {
    await review.auditAgain(ref, { providerId: 'mock-acp' });
    const s = await review.waitAudit(ref);
    assert.equal(s.batches[0].status, 'completed', JSON.stringify(s.batches[0]));
    assert.ok(s.batches[0].issues.some((i) => i.code === 'unknown_ref'));
    assert.deepEqual(s.batches[0].outcomes, ['completed', 'completed']);
  } finally { delete process.env.MOCK_MR_AUDIT_BAD_REF; }
});

test('validateAudit: missing finding, verified_fact without source, untraced numbers', () => {
  const it = { finding: 'a/x', original: { claim_type: 'inference' }, allowed: new Set(['IMP-1', 'a/x', 'b/y']), findingKeys: new Set(['a/x', 'b/y']), evidenceText: ['giá 120000'] };
  assert.equal(R.validateAudit({ audits: [] }, [it]).issues[0].code, 'missing');
  const v = R.validateAudit({ audits: [{ finding: 'a/x', verdict: 'revised', revised_statement: 'Giá 120.000 đồng, tăng 35%', revised_claim_type: 'verified_fact', evidence_refs: ['b/y'], affects: ['b/y', 'zz/q'] }] }, [it]);
  assert.ok(v.issues.some((i) => i.code === 'fact_without_source'));
  assert.deepEqual(v.audits[0].untraced_numbers, ['35%']);
  assert.deepEqual(v.audits[0].affects, ['b/y']);
});

// ---- Stabilization 2026-12-19: provider selection, finding-relevant prompt context, evidence rules, URLs ----------

test('selective audit runs on the selected Agent Provider and its model: never the research provider, never a fallback', async () => {
  const { review, ref, mr, events } = await setup();
  const { all } = await review.sessionData(ref);
  const keys = [...all.keys()];
  const real = researchAgentFactory({ baseDir: tmp('mrr-agent-sel-'), mockAgentPath: MOCK_AGENT });
  const created = [];
  const models = { opencode: 'mock-research', 'google-antigravity': 'gemini-4-neon' };
  const research = Object.create(mr);
  research.providerId = 'google-antigravity'; // provider of the original research: must not be reused silently
  research.model = async (id) => models[id] || null;
  research.createAgent = ({ providerId }) => {
    created.push(providerId);
    // Antigravity fails like production (Core refuses an untested CLI version); OpenCode runs the mock agent.
    if (providerId === 'google-antigravity') return { async createSession() { throw new Error('Provider security could not be verified: Antigravity CLI 1.5.30 is not a tested version for secured profiles (tested: 1.5.32, 1.6.0)'); }, async shutdown() {} };
    const a = real({ providerId: 'mock-acp', web: false });
    return { createSession: (o) => a.createSession({ ...o, providerId: 'mock-acp' }), shutdown: async () => { if (a.shutdown) await a.shutdown(); } };
  };
  const rv = new R.MarketResearchReview({ research, seoData: review.seoData, rootDir: review.rootDir, emit: (e) => events.push(e) });
  await rv.queueObjection(ref, { finding: keys[0], objection: 'Phản biện 1: nguồn này đã cũ, xem https://example.org/a.' });
  await rv.queueObjection(ref, { finding: keys[1], objection: 'Phản biện 2: số liệu cần kiểm lại với nguồn gốc.' });
  const before = rv.auditState(ref);

  // no selection, unsupported provider, mock provider on a real build: refused before anything starts
  await assert.rejects(rv.auditAgain(ref, {}), (e) => e.kind === 'provider_required');
  await assert.rejects(rv.auditAgain(ref, { providerId: 'openai-codex' }), (e) => e.kind === 'provider_unsupported' && /không tự chuyển sang provider khác/.test(e.message));
  await assert.rejects(rv.auditAgain(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'provider_unsupported');
  assert.deepEqual(created, []);
  assert.equal(rv.auditState(ref).batches.length, before.batches.length);
  assert.equal(rv.auditState(ref).running, null);

  // Antigravity selected → Antigravity invoked; its failure clears the running state and keeps the queue
  let r = await rv.auditAgain(ref, { providerId: 'google-antigravity' });
  assert.deepEqual(r.provider, { id: 'google-antigravity', label: 'Antigravity', model: 'gemini-4-neon' });
  let s = await rv.waitAudit(ref);
  assert.deepEqual(created, ['google-antigravity']);
  assert.equal(s.running, null, 'running state cleared on failure');
  assert.equal(s.batches[0].status, 'failed');
  assert.deepEqual([s.batches[0].provider.id, s.batches[0].provider.model, s.batches[0].provider.selected_by], ['google-antigravity', 'gemini-4-neon', 'agent_provider']);
  assert.match(s.batches[0].error.message, /^Antigravity \/ gemini-4-neon: Provider security could not be verified/);
  assert.deepEqual(s.queue.map((q) => [q.finding, q.objection, q.status]), before.queue.map((q) => [q.finding, q.objection, 'queued']), 'queued objections preserved');
  assert.ok(s.queue.every((q) => /^Antigravity/.test(q.last_error)));
  assert.equal(Object.keys(s.reports).length, 2, 'pasted reports (RPT evidence) preserved');
  const ev = events.filter((e) => e.type === 'marketResearch.audit' && e.batchId === r.batch_id);
  assert.deepEqual(ev.map((e) => e.status), ['running', 'failed'], 'one running event, then one final event');
  assert.ok(ev.every((e) => e.provider && e.provider.id === 'google-antigravity'));

  // switch to OpenCode → OpenCode invoked, result records the actual provider and model
  r = await rv.auditAgain(ref, { providerId: 'opencode' });
  assert.equal(rv.auditState(ref).running.provider.id, 'opencode');
  s = await rv.waitAudit(ref);
  assert.deepEqual(created, ['google-antigravity', 'opencode']);
  assert.equal(s.batches[0].status, 'completed', JSON.stringify(s.batches[0].error));
  assert.deepEqual([s.batches[0].provider.id, s.batches[0].provider.label, s.batches[0].provider.model], ['opencode', 'OpenCode', 'mock-research']);
  const done = s.audits.filter((a) => a.batch_id === r.batch_id);
  assert.equal(done.length, 2);
  assert.ok(done.every((a) => a.provider === 'opencode' && a.provider_label === 'OpenCode' && a.model === 'mock-research'));
  assert.equal(s.queue.length, 0);

  // and back to Antigravity
  await rv.queueObjection(ref, { finding: keys[0], objection: 'Phản biện 3: kiểm lại lần nữa với provider khác.' });
  await rv.auditAgain(ref, { providerId: 'google-antigravity' });
  s = await rv.waitAudit(ref);
  assert.deepEqual(created, ['google-antigravity', 'opencode', 'google-antigravity']);
  assert.equal(s.queue.length, 1);
});

test('stopped audit: status cancelled, running cleared, queue kept', async () => {
  const { review, ref, mr } = await setup();
  const { all } = await review.sessionData(ref);
  const research = Object.create(mr);
  let release;
  research.createAgent = () => ({ async createSession() { await new Promise((res) => { release = res; }); return { async run() { throw Object.assign(new Error('aborted'), { kind: 'cancelled' }); }, async close() {}, async cancel() { } }; }, async shutdown() {} });
  const rv = new R.MarketResearchReview({ research, seoData: review.seoData, rootDir: review.rootDir });
  await rv.queueObjection(ref, { finding: [...all.keys()][0], objection: 'Phản biện để thử dừng audit giữa chừng.' });
  await rv.auditAgain(ref, { providerId: 'mock-acp' });
  while (!release) await new Promise((res) => setTimeout(res, 5));
  assert.equal(rv.stopAudit(ref), true);
  release();
  const s = await rv.waitAudit(ref);
  assert.equal(s.running, null);
  assert.equal(s.batches[0].status, 'cancelled');
  assert.equal(s.queue.length, 1);
  assert.equal(s.queue[0].status, 'queued');
});

test('market resolves from the structured context; Industry Context renders as readable text, never clipped JSON', () => {
  assert.equal(R.marketOf({ research_market: 'VN', industry_context: { core: { identity: { market: ['Việt Nam'] } } } }, {}, {}), 'Việt Nam (VN)');
  assert.equal(R.marketOf({}, { research_market: 'vn' }, {}), 'Việt Nam (VN)');
  assert.equal(R.marketOf({ industry_context: { core: { identity: { market: ['Việt Nam'] } } } }, {}, {}), 'Việt Nam', 'Industry Context market when the session has no code');
  assert.equal(R.marketOf({}, {}, {}), null);
  const big = { available: true, name: 'Balo', industry_context_key: 'b', core: { identity: { context_name: 'Balo', market: ['Việt Nam'], language: 'vi' }, audiences: Array.from({ length: 30 }, (_, i) => ({ name: `Khách hàng ${i} ${i === 17 ? 'quà tặng doanh nghiệp' : 'khác'}`, priority: 'high', needs: ['x'.repeat(500)] })) }, discovery: { _truncated: true, items: [] } };
  const t = R.industryText({ industry_context: big }, new Set(['quà', 'tặng', 'doanh', 'nghiệp']), 3500);
  assert.doesNotMatch(t.text, /[{}"\\]/, 'no JSON, no escaped quotes');
  assert.match(t.text, /Thị trường theo Industry Context: Việt Nam/);
  assert.match(t.text, /Khách hàng: Khách hàng 17 quà tặng doanh nghiệp/, 'the most relevant item comes first');
  assert.match(t.text, /\(\+26 mục khác, có trong gói JSON\)/);
  assert.ok(t.omitted.some((x) => /discovery/.test(x)));
});

const OWNER_REVIEW = 'D:/AI-Workspace/docs/seo-ops/SEO-OPS-Native-Agent-Integration/review/SEO-OPS-Market-Research-Owner-Review-2026-12-19/1-phien-moi-cho-duyet_mr_01ma56p96qabz01mqv9s69re1g';
test('production snapshot: market-wide finding prompt has market, readable context, all-site GSC with periods, rules', { skip: !fs.existsSync(`${OWNER_REVIEW}/00-input.json`) }, () => {
  const read = (n) => fs.readFileSync(`${OWNER_REVIEW}/${n}`, 'utf8');
  const res = JSON.parse(read('01-result.json'));
  const session = { session: { session_ref: res.session_ref, status: res.status, attempt: 1 }, result: res.result };
  const idx = R.evidenceIndex(session, { files: [{ name: '00-input.json', content: read('00-input.json') }, { name: '03-sources.json', content: read('03-sources.json') }] });
  const ctx = R.industryContext(session, idx);
  assert.equal(ctx.market, 'Việt Nam (VN)');
  const key = 'market_demand/missing_external_keyword_search_volume';
  const fe = R.findingEvidence(session, idx, key);
  assert.deepEqual(fe.finding.site_ids, [], 'market-wide finding');
  const gscSites = R.gscScope(idx, fe.finding.site_ids);
  assert.equal(gscSites.length, 6, 'every cluster website');
  const p = R.externalPrompt({ ctx, fe, gscSites, all: R.findingsOf(session.result) });
  assert.ok(p.length < 60000, `prompt ${p.length} chars`);
  assert.match(p, /Thị trường: Việt Nam \(VN\)/);
  const ic = p.slice(p.indexOf('## Bối cảnh ngành'), p.indexOf('## Website và phạm vi'));
  assert.doesNotMatch(ic, /[{}\\]|"\w+":/, 'Industry Context is readable text, not (escaped) JSON');
  assert.match(ic, /Thị trường theo Industry Context: Việt Nam/);
  assert.ok(!p.includes(String(res.result.summary).slice(0, 80)), 'global research summary left out');
  for (const s of idx.sites.values()) assert.ok(p.includes(s.domain), `GSC of ${s.domain}`);
  assert.match(p, /Cửa sổ dữ liệu: 2025-12-17 → 2026-12-16/);
  assert.match(p, /28 ngày 2026-11-19 → 2026-12-16: [^\n]+\n\s+so với 28 ngày liền trước 2026-10-22 → 2026-11-18/);
  assert.match(p, /90 ngày 2026-09-18 → 2026-12-16/);
  assert.match(p, /Tổng 6 website trên[\s\S]*Theo tháng \(tổng click\/hiển thị\)/);
  assert.match(p, /\*\*Lược bớt\*\*[^\n]*tóm tắt toàn bộ nghiên cứu[^\n]*chuỗi GSC theo tháng/);
  assert.match(p, /\*\*Thiếu\*\* \(snapshot không có dữ liệu này\)/);
  for (const rule of R.EXTERNAL_EVIDENCE_RULES) assert.ok(p.includes(rule));
  assert.doesNotMatch(p, /<https?:/, 'URLs are plain text');
  // a verified fact with web sources: plain URLs, rules, and (for its own site scope) only cited evidence
  const fact = R.findingEvidence(session, idx, 'market_demand/vn_packaging_pouches_market_forecast');
  const pf = R.externalPrompt({ ctx, fe: fact, gscSites: R.gscScope(idx, fact.finding.site_ids), all: R.findingsOf(session.result) });
  assert.match(pf, /WEB-3 [^\n]*URL: https?:\/\/\S+/);
});

test('rules: impression share, demand, cannibalization, causes, snippets, tables, plain URLs', () => {
  const r = R.EXTERNAL_EVIDENCE_RULES.join('\n');
  for (const re of [/Không bịa\*\* số liệu, trích dẫn, URL hay đoạn trích/, /Mở và đọc từng nguồn/, /từ khóa, giá trị, đơn vị, quốc gia và kỳ dữ liệu/, /ước tính do nguồn công bố[\s\S]*đo trực tiếp/, /Snippet trên trang kết quả tìm kiếm không phải là xác minh/, /từ \*\*bảng\*\*[\s\S]*không cần trích dẫn văn xuôi/, /lượt hiển thị GSC chia cho search volume/, /nhu cầu tìm kiếm với nhu cầu mua B2B/, /ăn thịt từ khóa[\s\S]*danh mục sản phẩm trùng nhau/, /Không suy đoán nguyên nhân giảm traffic/, /thiếu hoặc mâu thuẫn/, /Ít phát hiện chắc chắn tốt hơn/, /URL nguồn phải viết đầy đủ dạng văn bản thuần[\s\S]*link rút gọn/]) assert.match(r, re);
});

test('URLs of a pasted report survive as plain text (markdown links, trailing punctuation) into the audit evidence', async () => {
  const { review, ref } = await setup();
  const { all } = await review.sessionData(ref);
  const key = [...all.keys()][0];
  const text = 'Kết luận: chưa đủ bằng chứng.\n1. IMARC · https://www.imarcgroup.com/vietnam-pouches-market · 2026-12-19.\n2. [Bộ Công Thương](https://moit.gov.vn/tin-tuc/nghi-dinh-08.html), truy cập 2026-12-19\n3. Nguồn: https://example.org/bang-gia?id=12&sort=asc;';
  const s = await review.queueObjection(ref, { finding: key, objection: text });
  assert.deepEqual(s.reports[key].revisions[0].urls, ['https://www.imarcgroup.com/vietnam-pouches-market', 'https://moit.gov.vn/tin-tuc/nghi-dinh-08.html', 'https://example.org/bang-gia?id=12&sort=asc']);
  assert.equal(s.reports[key].status, 'unverified');
});

test('evidence packet carries the full GSC of the finding scope and exact periods', async () => {
  const { review, ref } = await setup();
  const { all, idx } = await review.sessionData(ref);
  const keys = [...all.keys()];
  const pk = await review.evidencePacket(ref, keys.slice(0, 3));
  assert.ok(pk.gsc_periods === null || /→/.test(pk.gsc_periods.window));
  for (const f of pk.findings) {
    const expect = f.finding.site_ids.length ? f.finding.site_ids.filter((id) => idx.sites.has(Number(id))).length : idx.sites.size;
    assert.equal(f.gsc.length, expect, `${f.key}: GSC of ${expect} website(s)`);
  }
  assert.equal(typeof pk.industry.industry_context, 'object', 'structured Industry Context, not a clipped JSON string');
});

test('search-result sources are flagged as snippets in the brief', () => {
  const fe = briefFe('verified_fact');
  fe.evidence[0] = { ...fe.evidence[0], url: 'https://duckduckgo.com/?q=thi%20truong%20balo' };
  const p = R.externalPrompt({ ctx: BRIEF_CTX, fe });
  assert.match(p, /WEB-3[^\n]*URL: https:\/\/duckduckgo\.com\/\?q=thi%20truong%20balo[^\n]*\n\s+Lưu ý: đây là trang kết quả tìm kiếm/);
  assert.doesNotMatch(R.externalPrompt({ ctx: BRIEF_CTX, fe: briefFe('verified_fact') }), /Lưu ý: đây là trang kết quả tìm kiếm/);
});

// ---- Tool readiness, SERP Quick Audit and evidence-gated re-audit (mock SEO-OPS; no real SerpApi search) ----
const T = require('../src/main/market-research/tools');

async function serpSetup({ singleVersion = false, decisions = false, opinions = false } = {}) {
  const seoData = new SeoDataService({ rootDir: tmp('mrt-sd-'), accountKey: () => 'p_x' });
  const fake = createMarketResearchFake({ gsc: true, singleVersion, decisions, opinions });
  const call = async (action, method, data) => {
    const r = fake.handle(action, method, JSON.parse(JSON.stringify(data || {})), [5, 7, 9]);
    if (r.status >= 200 && r.status < 300) return r.body;
    const e = r.body.error || {};
    throw Object.assign(new Error(e.message || `HTTP ${r.status}`), { kind: 'rejected', code: e.code, status: r.status, body: r.body });
  };
  const root = tmp('mrt-runs-');
  const mr = new MarketResearchService({
    call, seoData, rootDir: root, providerId: 'mock-acp',
    skillEco: { async overview() { return { skills: [] }; }, async toolsView() { return []; } },
    createAgent: researchAgentFactory({ baseDir: tmp('mrt-agent-'), mockAgentPath: MOCK_AGENT }),
    model: async () => 'mock-research', webResearch: new WebResearch({ fetcher: fakeFetch }),
  });
  // No imports: market demand, intent and competitors become missing-evidence findings; MOCK_SERP_GAP adds a SERP one.
  const started = await mr.start(7, { providerId: 'mock-acp', notes: 'MOCK_SERP_GAP' });
  const ref = started.session.session_ref;
  const st = await mr.wait(ref);
  assert.equal(st.status, 'submitted', JSON.stringify(st.error));
  const events = [];
  const review = new R.MarketResearchReview({ research: mr, seoData, rootDir: root, emit: (e) => events.push(e) });
  // A second computer: the same server, its own files.
  const otherComputer = () => new R.MarketResearchReview({ research: mr, seoData, rootDir: tmp('mrt-other-'), emit: () => {} });
  return { mr, review, ref, fake, events, root, otherComputer };
}

test('tool readiness: missing (red with affected count), gray when not required, newly connected = yellow + Quick Audit offer', async () => {
  const { review, ref, fake } = await serpSetup();
  const r1 = await review.toolReadiness(7, ref);
  const serp = r1.items.find((i) => i.key === 'serp_snapshot');
  assert.equal(serp.state, 'red');
  assert.equal(serp.affected, 2, 'intent.unknown + intent.serp-features need SERP');
  assert.ok(serp.actions.some((a) => a.kind === 'configure' && /\/seo\/settings\/api/.test(a.path)));
  assert.ok(serp.actions.some((a) => a.kind === 'import' && a.dataset_types.includes('serp')));
  assert.equal(r1.items.find((i) => i.key === 'trend_tool').state, 'red');
  assert.equal(r1.items.find((i) => i.key === 'gsc').state, 'green');
  assert.ok(r1.blocked['search_intent/intent.serp-features']);
  assert.ok(!JSON.stringify(r1).match(/api_key|secret/i), 'no credentials in readiness');
  // Owner connects SerpApi on SEO-OPS: yellow (untested), offered once as new, still blocked (a connection is not evidence).
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const r2 = await review.toolReadiness(7, ref);
  const s2 = r2.items.find((i) => i.key === 'serp_snapshot');
  assert.equal(s2.state, 'yellow');
  assert.ok(s2.actions.some((a) => a.kind === 'quick_audit'));
  assert.deepEqual(r2.new_connections.map((c) => c.provider), ['serpapi']);
  assert.ok(r2.blocked['search_intent/intent.serp-features'], 'connection alone does not unlock');
  const r3 = await review.toolReadiness(7, ref);
  assert.deepEqual(r3.new_connections, [], 'reported as new only once');
  // Without a session (Prepare / first run) nothing is required: SERP is gray.
  const r4 = await review.toolReadiness(7, null);
  assert.equal(r4.items.find((i) => i.key === 'trend_tool').state, 'gray');
});

test('blocked audit: missing-evidence finding cannot be queued; unrelated findings still can; counterarguments kept', async () => {
  const { review, ref } = await serpSetup();
  await assert.rejects(review.queueObjection(ref, { finding: 'search_intent/intent.serp-features', objection: 'SERP đã có Local Pack rõ ràng, cần xem lại.' }), (e) => e.kind === 'blocked' && /SERP/.test(e.message));
  const st = await review.queueObjection(ref, { finding: 'business_implications/implication.priority', objection: 'Ưu tiên này chưa tính kênh B2B trực tiếp.' });
  assert.equal(st.queue.length, 1);
  await assert.rejects(review.queueObjection(ref, { finding: 'market_demand/demand.volume', objection: 'Volume phải lớn hơn nhiều.' }), (e) => e.kind === 'blocked' && /volume/i.test(e.message));
});

test('Quick Audit: dry run shows usage without searching; failure is recorded and keeps the finding blocked', async () => {
  const { review, ref, fake } = await serpSetup();
  await assert.rejects(review.quickAuditPlan(ref, { queries: ['may balo'] }), (e) => e.code === 'tool_not_connected');
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  await assert.rejects(review.quickAuditPlan(ref, { queries: ['a', 'b', 'c', 'd'] }), (e) => e.kind === 'invalid');
  const plan = await review.quickAuditPlan(ref, { queries: ['may balo theo yêu cầu', 'may balo theo yêu cầu', 'xưởng may balo'] });
  assert.equal(plan.dry_run, true);
  assert.equal(plan.plan.requests, 2, 'duplicates removed');
  assert.equal(plan.plan.credits_remaining, 250);
  assert.equal(fake.state.tools.searches, 0, 'dry run makes no search');
  fake.state.tools.failSerp = true;
  const r = await review.quickAudit(ref, { queries: ['may balo theo yêu cầu'] });
  assert.equal(r.quick_audit.status, 'failed');
  assert.deepEqual(r.quick_audit.unlocked, []);
  assert.ok(/redacted/.test(r.quick_audit.results[0].error));
  const rd = await review.toolReadiness(7, ref);
  const s = rd.items.find((i) => i.key === 'serp_snapshot');
  assert.equal(s.state, 'yellow');
  assert.ok(/lỗi/.test(s.detail));
  assert.ok(rd.blocked['search_intent/intent.serp-features']);
});

test('Quick Audit success: SERP evidence with provenance unlocks SERP findings only; re-audit cites it; no research run', async () => {
  const { review, ref, fake, mr } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const sessionsBefore = fake.state.sessions.length;
  const r = await review.quickAudit(ref, { queries: ['may balo theo yêu cầu', 'xưởng may balo'] });
  assert.equal(r.quick_audit.status, 'completed');
  assert.equal(r.quick_audit.requests_used, 2);
  assert.equal(r.quick_audit.credits_after, 248);
  assert.deepEqual(r.quick_audit.unlocked.sort(), ['search_intent/intent.serp-features', 'search_intent/intent.unknown']);
  assert.ok(r.quick_audit.features_observed.includes('related_questions'));
  assert.equal(r.quick_audit.coverage.level, 'sample', 'a successful Quick Audit is sample evidence, not coverage');
  assert.equal(r.quick_audit.coverage.queries, 2);
  assert.match(r.quick_audit.coverage.note, /chưa đủ để kết luận cho toàn thị trường/);
  const e = r.evidence[0];
  assert.match(e.ref, /^SERP-[a-f0-9]{8}$/);
  assert.equal(e.provenance.provider, 'serpapi');
  assert.ok(e.provenance.search_id && e.retrieved_at);
  assert.equal(e.features.ads.status, 'not_observed', 'unobserved stays unobserved, not "absent"');
  assert.equal(fake.state.sessions.length, sessionsBefore, 'Quick Audit never starts research');
  const rd = await review.toolReadiness(7, ref);
  const serpItem = rd.items.find((i) => i.key === 'serp_snapshot');
  assert.equal(serpItem.state, 'green');
  assert.equal(serpItem.tool_verified, true, 'tool readiness');
  assert.equal(serpItem.coverage.level, 'sample', 'evidence sufficiency stays separate');
  assert.match(serpItem.detail, /Công cụ: SerpApi đã trả dữ liệu SERP thật[\s\S]*Bằng chứng mẫu/);
  assert.equal(rd.sufficiency['search_intent/intent.serp-features'].level, 'sample');
  assert.ok(!rd.sufficiency['market_demand/demand.volume'], 'blocked findings have no sufficiency entry');
  assert.ok(!rd.blocked['search_intent/intent.serp-features']);
  assert.ok(rd.blocked['market_demand/demand.volume'], 'other capabilities stay blocked');
  // The unlocked finding can now be queued and re-audited; the prompt carries the SERP evidence.
  await review.queueObjection(ref, { finding: 'search_intent/intent.serp-features', objection: 'SERP có People Also Ask và Local Pack; hãy đánh giá lại.' });
  await review.auditAgain(ref, { providerId: 'mock-acp' });
  const st = await review.waitAudit(ref);
  const b = st.batches[0];
  assert.equal(b.status, 'completed', JSON.stringify(b.error));
  const turn = JSON.parse(fs.readFileSync(path.join(review.rootDir, 'audits', 'turns', `${b.id}.turn-1.json`), 'utf8'));
  assert.ok(/không đại diện cho toàn thị trường/.test(turn.prompt), 'audit prompt marks SERP as a sample');
  assert.ok(turn.prompt.includes(st.serp[0].ref) && /SerpApi Quick Audit/.test(turn.prompt) && /không có nghĩa là thị trường không có/.test(turn.prompt), 'SERP evidence in the audit prompt');
  const a = st.audits.find((x) => x.finding === 'search_intent/intent.serp-features');
  assert.ok(a && a.advisory === true && a.applied === false);
  assert.ok(st.serp.length === 2);
  // Export carries SERP evidence with provenance (no key).
  const ex = review.exportExtras(ref);
  assert.ok(/serp_evidence/.test(ex.content) && /search_id/.test(ex.content) && !/api_key=/.test(ex.content));
  assert.equal((await mr.session(ref)).session.status, 'review', 'research untouched');
});

test('evidence-based unlock via linked External Context; Audit again refuses a queue that is all blocked', async () => {
  const { review, ref } = await serpSetup();
  const id = (await review.importContext(7, { kind: 'markdown', content: '# Xu hướng\nGoogle Trends VN 12 tháng: "may balo" cao điểm tháng 7–8 (đo 2026-12-10).', source: { type: 'paste' }, collectedAt: '2026-12-10' })).context.id;
  assert.ok(id);
  assert.ok((await review.toolReadiness(7, ref)).blocked['seasonality/season.peaks']);
  review.linkEvidence(ref, 'seasonality/season.peaks', [id]);
  const rd = await review.toolReadiness(7, ref);
  assert.ok(!rd.blocked['seasonality/season.peaks'], 'linked context unlocks that finding');
  assert.equal(rd.sufficiency['seasonality/season.peaks'].level, 'owner_context');
  assert.ok(rd.blocked['market_trends/trend.direction'], 'not other trend findings');
  const st = await review.queueObjection(ref, { finding: 'seasonality/season.peaks', objection: 'Có dữ liệu Trends: đỉnh tháng 7–8.' });
  assert.equal(st.queue.length, 1);
  // Unlinking blocks it again, but the queued counterargument stays; Audit again refuses without losing it.
  review.linkEvidence(ref, 'seasonality/season.peaks', []);
  await assert.rejects(review.auditAgain(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'blocked');
  assert.equal(review.auditState(ref).queue.length, 1);
  assert.equal(review.auditState(ref).queue[0].objection, 'Có dữ liệu Trends: đỉnh tháng 7–8.');
});

test('tools.suggestQueries / evidenceFor / readiness are pure', () => {
  const q = T.suggestQueries({ sites: [{ gsc: { queries: { lists: { top_impressions: [{ query: 'A', impressions: 5 }, { query: 'b', impressions: 50 }] } } } }, { gsc: { queries: { lists: { top_impressions: [{ query: 'a', impressions: 100 }] } } } }] });
  assert.deepEqual(q, ['a', 'b']);
  assert.equal(T.evidenceFor('keyword_volume_tool', { datasets: [{ eligible: true, dataset_type: 'keywords', source_ref: 'IMP1' }] }).available, true);
  assert.equal(T.evidenceFor('keyword_volume_tool', { datasets: [{ eligible: true, dataset_type: 'competitors', source_ref: 'IMP1' }] }).available, false);
  const items = T.readiness({ session: { gaps: [] }, tools: { tools: [] } });
  assert.ok(items.every((i) => i.state === 'gray' || ['web_search', 'web_fetch'].includes(i.key)));
});

test('readiness fails closed: unreadable session → requirements unknown; unreadable API Connections → not "missing"', async () => {
  const { review, ref, mr } = await serpSetup();
  const ok = await review.toolReadiness(7, ref);
  assert.ok(Object.keys(ok.blocked).length > 0 && ok.requirements_unknown === false);
  const session = mr.session.bind(mr);
  const tools = mr.tools.bind(mr);
  mr.session = async () => { throw Object.assign(new Error('HTTP 504 gateway timeout'), { kind: 'network' }); };
  mr.tools = async () => { throw Object.assign(new Error('HTTP 504 gateway timeout'), { kind: 'network' }); };
  review._preview.clear();
  const bad = await review.toolReadiness(7, ref);
  assert.equal(bad.requirements_unknown, true, 'never reported as "nothing blocked"');
  assert.match(bad.session_error.message, /504/);
  const serp = bad.items.find((i) => i.key === 'serp_snapshot');
  assert.equal(serp.state, 'unknown', 'unknown is neither "missing" nor "not required"');
  assert.ok(bad.tools_error);
  // Enforcement does not depend on the bar: queueing still needs a readable session.
  await assert.rejects(review.queueObjection(ref, { finding: 'search_intent/intent.serp-features', objection: 'Cần xem lại với SERP mới.' }));
  mr.session = session; mr.tools = tools;
});

test('unknown requirements never show "not required"', () => {
  const items = T.readiness({ session: null, tools: { tools: [] }, toolsError: { message: 'HTTP 429' }, requirementsUnknown: true });
  for (const k of ['serp_snapshot', 'keyword_volume_tool', 'trend_tool']) assert.equal(items.find((i) => i.key === k).state, 'unknown', k);
  assert.match(items.find((i) => i.key === 'serp_snapshot').detail, /429/);
});

// ---- agent-driven Quick Audit (serp_search MCP tool, global provider, budget, reuse) ----------------------------

const withEnv = async (vars, fn) => { const old = {}; for (const [k, v] of Object.entries(vars)) { old[k] = process.env[k]; process.env[k] = v; } try { return await fn(); } finally { for (const k of Object.keys(vars)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } } };

test('MCP: serp_search is exposed only when given, mapped to serp.search; web tools stay separate', async () => {
  const { startResearchMcp, appToolsFor } = require('../src/main/research-tools/mcp-server');
  assert.deepEqual(appToolsFor('s', { web: false, serp: true }), { 's/serp_search': 'serp.search' });
  assert.deepEqual(Object.values(appToolsFor('s')), ['web.search', 'web.fetch'], 'default unchanged for research runs');
  let got = null;
  const mcp = await startResearchMcp({ serp: { search: async (a) => { got = a; return { source_ref: 'SERP-00000000', reused: false, searches_left: 2 }; } } });
  try {
    const rpc = async (method, params) => (await (await fetch(mcp.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
    assert.deepEqual((await rpc('tools/list')).tools.map((t) => t.name), ['serp_search']);
    const r = await rpc('tools/call', { name: 'serp_search', arguments: { query: 'may balo', reason: 'x' } });
    assert.equal(r.structuredContent.source_ref, 'SERP-00000000');
    assert.equal(got.query, 'may balo');
    const w = await rpc('tools/call', { name: 'web_search', arguments: { query: 'x' } });
    assert.equal(w.isError, true, 'web tools are not available on a SERP-only server');
  } finally { await mcp.close(); }
});

test('agent factory: SERP Quick Audit allows exactly serp.search (one rule, unattended)', () => {
  let opts = null;
  const f = researchAgentFactory({ baseDir: tmp('mrt-f-'), createAgent: (o) => { opts = o; return {}; } });
  f({ providerId: 'opencode', web: false, serp: true, mcp: { name: 'seo-ops-research', entry: { type: 'http', name: 'seo-ops-research', url: 'http://127.0.0.1:1/mcp/x' } } });
  assert.deepEqual(opts.permissions.rules, [{ id: 'market-research-serp-quick-audit', effect: 'allow', operations: ['app'], resources: ['serp.search'] }]);
  assert.equal(opts.permissions.interactive, false);
  assert.deepEqual(opts.appTools, { 'seo-ops-research/serp_search': 'serp.search' });
  f({ providerId: 'opencode', web: false, serp: false, mcp: null });
  assert.equal(opts.permissions, undefined, 'no tools without serp/web');
});

test('agent Quick Audit: selected provider chooses queries, evidence persisted with provenance, gaps reported, findings untouched', async () => {
  const { review, ref, fake, events } = await serpSetup();
  await assert.rejects(review.serpAgentAudit(ref, {}), (e) => e.kind === 'provider_required');
  await assert.rejects(review.serpAgentAudit(ref, { providerId: 'mock-acp' }), (e) => e.code === 'tool_not_connected' || e.kind === 'tool_not_connected');
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const before = JSON.stringify((await review.sessionData(ref)).session.result);
  const sessionsBefore = fake.state.sessions.length;
  const started = await withEnv({ MOCK_SERP_AGENT_QUERIES: '2' }, async () => { const s = await review.serpAgentAudit(ref, { providerId: 'mock-acp' }); await review.waitSerpAudit(ref); return s; });
  assert.equal(started.provider.id, 'mock-acp');
  assert.equal(started.budget.max_requests, 3);
  assert.deepEqual(started.findings.sort(), ['search_intent/intent.serp-features', 'search_intent/intent.unknown']);
  const st = review.auditState(ref);
  const rec = st.serp_audits[0];
  assert.equal(rec.status, 'completed', JSON.stringify(rec.error));
  assert.equal(rec.provider.id, 'mock-acp');
  assert.deepEqual(rec.provider.tools, ['serp.search']);
  assert.equal(rec.budget.used, 2);
  assert.equal(fake.state.tools.searches, 2);
  assert.equal(rec.calls.length, 2);
  assert.ok(rec.calls.every((c) => c.result === 'searched' && /^SERP-/.test(c.ref) && c.reason));
  assert.equal(st.serp.length, 2, 'evidence persisted');
  assert.equal(st.serp[0].chosen_by, 'agent');
  assert.equal(st.serp[0].provenance.provider, 'serpapi');
  assert.equal(rec.result.advisory, true);
  assert.equal(rec.result.applied, false);
  assert.ok(rec.result.findings.every((f) => f.remaining_gaps.length > 0), 'gaps reported');
  assert.equal(rec.result.findings[0].sufficiency, 'sample');
  assert.equal(rec.coverage.level, 'sample');
  assert.deepEqual(rec.unlocked.sort(), ['search_intent/intent.serp-features', 'search_intent/intent.unknown']);
  assert.equal(JSON.stringify((await review.sessionData(ref)).session.result), before, 'findings not rewritten');
  assert.equal(fake.state.sessions.length, sessionsBefore, 'no research run');
  assert.ok(events.some((e) => e.type === 'marketResearch.serpAudit' && e.status === 'completed'));
  const rd = await review.toolReadiness(7, ref);
  assert.equal(rd.quick_audit.agent.last.id, rec.id);
  assert.equal(rd.items.find((i) => i.key === 'serp_snapshot').state, 'green');
});

test('agent Quick Audit: hard limit of 3 real searches; reused evidence costs nothing', async () => {
  const { review, ref, fake } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  await withEnv({ MOCK_SERP_AGENT_QUERIES: '5' }, async () => { await review.serpAgentAudit(ref, { providerId: 'mock-acp' }); await review.waitSerpAudit(ref); });
  const r1 = review.auditState(ref).serp_audits[0];
  // Two searches refused by the budget: the run is only partly done.
  assert.equal(r1.status, 'partial', JSON.stringify(r1.error));
  assert.equal(r1.budget.used, 3);
  assert.equal(r1.budget.refused, 2);
  assert.equal(fake.state.tools.searches, 3, 'never more than 3 real searches');
  assert.equal(r1.calls.filter((c) => c.result === 'refused_budget').length, 2);
  // Second run (an explicit Owner expansion): the mock asks the stored query first → reused for free.
  await withEnv({ MOCK_SERP_AGENT_QUERIES: '1' }, async () => { await review.serpAgentAudit(ref, { providerId: 'mock-acp', expand: true }); await review.waitSerpAudit(ref); });
  const r2 = review.auditState(ref).serp_audits[0];
  assert.equal(r2.status, 'completed', JSON.stringify(r2.error));
  assert.equal(r2.budget.used, 0);
  assert.equal(r2.budget.reused, 1);
  assert.equal(fake.state.tools.searches, 3, 'reuse spends no quota');
  assert.equal(review.auditState(ref).serp.length, 3);
});

test('agent Quick Audit: the selected provider is used, a refused provider fails without fallback, evidence and queue kept', async () => {
  const { review, ref, fake, mr } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  await review.queueObjection(ref, { finding: 'business_implications/implication.priority', objection: 'Ưu tiên này chưa tính kênh B2B.' });
  const seen = [];
  const orig = mr.createAgent;
  mr.createAgent = (o) => { seen.push(o); if (o.providerId === 'opencode') return { async createSession() { throw new Error('Provider security could not be verified: simulated'); }, async shutdown() {} }; return orig(o); };
  mr.providerId = 'mock-acp';
  await review.serpAgentAudit(ref, { providerId: 'opencode' });
  await review.waitSerpAudit(ref);
  const st = review.auditState(ref);
  assert.equal(st.serp_audits[0].status, 'failed');
  assert.match(st.serp_audits[0].error.message, /^OpenCode( \/ [^:]+)?: Provider security/);
  assert.deepEqual(seen.map((o) => [o.providerId, o.serp, o.web]), [['opencode', true, false]], 'no fallback provider');
  assert.equal(fake.state.tools.searches, 0);
  assert.equal(st.queue.length, 1, 'counterargument queue untouched');
  assert.equal(st.running, null);
  assert.equal(st.serp_running, null);
});

test('agent Quick Audit: invalid answer gets one repair turn; unknown refs never accepted', async () => {
  const { review, ref, fake } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  await withEnv({ MOCK_SERP_AGENT_BAD: '1' }, async () => { await review.serpAgentAudit(ref, { providerId: 'mock-acp' }); await review.waitSerpAudit(ref); });
  const rec = review.auditState(ref).serp_audits[0];
  assert.equal(rec.status, 'completed', JSON.stringify(rec.error));
  assert.ok(rec.issues.some((i) => i.code === 'unknown_ref'));
  assert.equal(rec.outcomes.length, 2);
  const v = R.validateSerpAudit({ contract: R.SERP_AUDIT_CONTRACT, findings: [{ finding: 'a/b', observations: [{ text: 'x', evidence_refs: [] }], remaining_gaps: [] }] }, [{ finding: 'a/b' }], new Set());
  assert.ok(v.issues.some((i) => i.code === 'no_evidence') && v.issues.some((i) => i.code === 'required'));
});

test('Kiểm tra kết nối: free account check (0 searches) marks the tool ready but unlocks nothing', async () => {
  const { review, ref, fake } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const c = await review.serpConnectionCheck(ref);
  assert.equal(c.ok, true);
  assert.equal(c.searches_used, 0);
  assert.equal(c.plan.credits_remaining, 250);
  assert.equal(fake.state.tools.searches, 0);
  const rd = await review.toolReadiness(7, ref);
  const s = rd.items.find((i) => i.key === 'serp_snapshot');
  assert.equal(s.tool_verified, true);
  assert.equal(s.state, 'green', 'tool readiness: connection verified');
  assert.equal(s.coverage.level, 'none', 'evidence sufficiency: none yet');
  assert.match(s.detail, /chưa có bằng chứng SERP/);
  assert.ok(s.actions.some((a) => a.kind === 'connection_check') && s.actions.some((a) => a.kind === 'quick_audit'));
  assert.ok(rd.blocked['search_intent/intent.serp-features'], 'a working connection is not evidence');
  fake.state.tools.serpapi = { configured: true, active: false, connection_id: 41 };
  const bad = await review.serpConnectionCheck(ref);
  assert.equal(bad.ok, false);
  assert.ok(bad.error.message);
});

// ── Quick Audit lifecycle (production silent failure 2026-12-21, run sqa_af513f7d13cb) ────────────────────────────
const qaRun = async (review, ref, env, opts = { providerId: 'mock-acp' }) => withEnv(env, async () => { await review.serpAgentAudit(ref, opts); await review.waitSerpAudit(ref); return review.auditState(ref).serp_audits[0]; });

test('Quick Audit lifecycle: provider security stop (tool.unexpected) is a visible failure with 0 searches, phases reported', async () => {
  const { review, ref, fake, mr, events } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  // Same shape as the production run: the session opens, the first turn is stopped by the provider security layer.
  mr.createAgent = () => ({
    async createSession() { return { async run() { throw Object.assign(new Error('Security enforcement could not be established for this turn (tool.unexpected). The output was discarded.'), { kind: 'security_violation' }); }, async close() {} }; },
    async shutdown() {},
  });
  await review.serpAgentAudit(ref, { providerId: 'opencode' });
  const mid = review.auditState(ref).serp_running;
  assert.ok(mid && ['preparing', 'researching', 'collecting'].includes(mid.phase), 'running view carries the phase');
  await review.waitSerpAudit(ref);
  const st = review.auditState(ref);
  const rec = st.serp_audits[0];
  assert.equal(rec.status, 'failed');
  assert.equal(rec.error.kind, 'security_violation');
  assert.match(rec.error.message, /^OpenCode( \/ [^:]+)?: Security enforcement/);
  assert.equal(rec.budget.used, 0);
  assert.equal(fake.state.tools.searches, 0, 'no SerpApi request');
  assert.equal(st.serp_running, null, 'never left running');
  const phases = events.filter((e) => e.type === 'marketResearch.serpAudit').map((e) => e.phase || e.status);
  assert.deepEqual([phases[0], phases[1]], ['preparing', 'researching']);
  assert.equal(phases[phases.length - 1], 'failed', 'the end is announced');
});

test('Quick Audit lifecycle: invalid output after the repair turn fails as invalid_output and keeps the evidence', async () => {
  const { review, ref, fake } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const rec = await qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '1', MOCK_SERP_AGENT_BAD: '2', MOCK_TREND_AGENT: '0' });
  assert.equal(rec.status, 'failed');
  assert.equal(rec.error.kind, 'invalid_output');
  assert.equal(rec.outcomes.length, 2, 'one repair turn');
  assert.equal(rec.budget.used, 1);
  assert.equal(rec.refs.length, 1, 'the search that succeeded is kept');
  assert.equal(review.auditState(ref).serp.length, 1);
});

test('Quick Audit lifecycle: cancel while the agent works → cancelled, evidence kept; retry reuses it at 0 requests', async () => {
  const { review, ref, fake, events } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  await withEnv({ MOCK_SERP_AGENT_QUERIES: '1', MOCK_SERP_AGENT_HANG: '1', MOCK_TREND_AGENT: '0' }, async () => {
    await review.serpAgentAudit(ref, { providerId: 'mock-acp' });
    const t0 = Date.now();
    while (!review.auditState(ref).serp.length && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 100));
    assert.ok(events.some((e) => e.type === 'marketResearch.serpAudit' && e.phase === 'collecting'), 'collecting phase while the search runs');
    assert.equal(review.stopAudit(ref), true);
    await review.waitSerpAudit(ref);
  });
  const rec = review.auditState(ref).serp_audits[0];
  assert.equal(rec.status, 'cancelled');
  assert.equal(rec.refs.length, 1);
  assert.equal(fake.state.tools.searches, 1);
  // Retry: the stored, fresh evidence is asked first and reused for free.
  const again = await qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '1', MOCK_TREND_AGENT: '0' });
  assert.ok(['completed', 'partial'].includes(again.status), JSON.stringify(again.error));
  assert.equal(again.budget.used, 0);
  assert.equal(again.budget.reused, 1);
  assert.equal(fake.state.tools.searches, 1, 'no duplicate API call');
});

test('Quick Audit lifecycle: the run deadline ends a silent agent as a failure (never stuck running)', async () => {
  const { review: base, ref, fake } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const review = new R.MarketResearchReview({ research: base.research, seoData: base.seoData, rootDir: base.rootDir, serpAgentBudget: { maxTurns: 3, maxToolCalls: 10, maxDurationMs: 4000, maxConsecutiveErrors: 3 } });
  const rec = await qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '1', MOCK_SERP_AGENT_HANG: '1', MOCK_TREND_AGENT: '0' });
  assert.equal(rec.status, 'failed');
  assert.ok(['budget_exceeded', 'timeout', 'cancelled'].includes(rec.error.kind), rec.error.kind);
  assert.equal(rec.refs.length, 1, 'evidence collected before the deadline is kept');
  assert.equal(review.auditState(ref).serp_running, null);
});

test('Quick Audit lifecycle: success lists still-missing findings; partial when an audited finding has no evidence', async () => {
  const { review, ref, fake } = await serpSetup();
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const ok = await qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '2' });
  assert.equal(ok.status, 'completed', JSON.stringify(ok.error));
  assert.deepEqual(ok.still_missing, []);
  // Anti-loop: the same scope is not searched again while that evidence awaits a re-audit.
  await assert.rejects(qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '0' }), (e) => e.kind === 'evidence_pending');
  assert.equal(review.auditState(ref).serp_audits.length, 1, 'no second run recorded');
});

// ── Quick Audit → finding re-audit lifecycle (production run sqa_4657f2c7325c: 3 evidence, UI kept offering a re-run) ──

const evidenceGaps = (session, cap) => (session.gaps || []).filter((g) => g.kind === 'missing_evidence' && g.capability === cap).length;

test('re-audit lifecycle: collect evidence → group re-audit on stored evidence (0 searches) → Owner applies → finding and counters refresh', async () => {
  const { review, ref, fake, mr, events } = await serpSetup({ singleVersion: true });
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  const serpGapsBefore = evidenceGaps(await mr.session(ref), 'serp_snapshot');
  assert.ok(serpGapsBefore >= 1);
  // 1. Collect evidence.
  const run = await qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '1', MOCK_TREND_AGENT: '0' });
  assert.equal(run.status, 'completed', JSON.stringify(run.error));
  const searches = fake.state.tools.searches;
  // 2. Evidence is linked to the findings the agent reported; they await a re-audit; the next step is Re-audit, not a search.
  let rv = await review.evidenceReview(ref);
  const pending = rv.rows.filter((r) => r.state === 'pending');
  assert.ok(pending.length >= 1);
  assert.ok(pending.every((r) => r.linked_by === 'quick_audit' && r.new_refs.every((x) => /^SERP-/.test(x))));
  assert.equal(rv.by_capability.serp_snapshot.new, rv.by_capability.serp_snapshot.stored, 'new evidence counted per capability');
  assert.equal(rv.next_search.reason, 'evidence_pending');
  await assert.rejects(review.serpAgentAudit(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'evidence_pending');
  assert.deepEqual(ER.searchAllowed(rv, { expand: true }), { allowed: true, reason: 'expand' }, 'only an explicit Owner expansion may search before the re-audit');
  // The tool is verified, the findings are not updated yet: three separate facts.
  const rd = await review.toolReadiness(7, ref);
  assert.equal(rd.items.find((i) => i.key === 'serp_snapshot').tool_verified, true);
  assert.equal(rv.counts.updated, 0);
  assert.equal((await mr.session(ref)).session.status, 'review');
  // 3. Group re-audit: one agent turn, stored evidence only, no tools, no search; the objection queue is untouched.
  const started = await review.evidenceReaudit(ref, { providerId: 'mock-acp' });
  assert.equal(started.serp_requests, 0);
  assert.deepEqual(started.findings.sort(), pending.map((r) => r.finding).sort());
  const st = await review.waitAudit(ref);
  const b = st.batches[0];
  assert.equal(b.kind, 'evidence');
  assert.equal(b.status, 'completed', JSON.stringify(b.error));
  assert.equal(b.outcomes.length, 1, 'one turn for the whole group');
  assert.equal(fake.state.tools.searches, searches, 'no SerpApi request during the re-audit');
  assert.deepEqual(st.queue, []);
  const turn = JSON.parse(fs.readFileSync(path.join(review.rootDir, 'audits', 'turns', `${b.id}.turn-1.json`), 'utf8'));
  assert.match(turn.prompt, /^MR_EVIDENCE_REAUDIT/);
  assert.match(turn.prompt, /KHÔNG có nghĩa là được nâng loại khẳng định/);
  assert.ok(pending.every((r) => r.new_refs.every((x) => turn.prompt.includes(x))), 'the linked evidence is in the prompt');
  assert.match(turn.prompt, /Nhận xét của agent Quick Audit/);
  rv = await review.evidenceReview(ref);
  const proposed = rv.rows.filter((r) => r.state === 'proposed');
  assert.equal(proposed.length, pending.length);
  for (const r of proposed) {
    assert.equal(r.audit.current.claim_type, 'missing_evidence');
    assert.equal(r.audit.proposed.claim_type, 'inference');
    assert.equal(r.audit.promotion, true);
    assert.ok(r.audit.remaining_gaps.length >= 1, 'what is still missing');
  }
  assert.equal(rv.by_capability.serp_snapshot.new, 0, 'evaluated evidence is no longer new');
  assert.equal(rv.results.changes, proposed.length);
  assert.ok(proposed.every((r) => !rv.next_search.findings.includes(r.finding)), 'a change awaiting the Owner never reopens a search for that finding');
  assert.ok(proposed.every((r) => r.action.label === 'Audit lại' && r.action.allowed === false), 'evaluated on this evidence: "Audit lại" shown, not allowed');
  assert.ok(events.some((e) => e.type === 'marketResearch.audit' && e.kind === 'evidence' && e.status === 'completed'));
  // 4. Owner applies the group: same finding ids, revision + 1, history kept, counters recomputed by the server.
  const idsBefore = new Map([...R.findingsOf((await mr.session(ref)).result)].map(([k, f]) => [k, f.id]));
  const res = await review.applyAudits(ref, proposed.map((r) => r.audit.id));
  assert.equal(res.applied, proposed.length, JSON.stringify(res.results));
  const after = await mr.session(ref);
  const fAfter = R.findingsOf(after.result);
  for (const r of proposed) {
    const f = fAfter.get(r.finding);
    assert.equal(f.id, idsBefore.get(r.finding), 'finding id kept');
    assert.equal(f.revision, 2);
    assert.equal(f.claim_type, 'inference');
    const h = await review.findingHistory(ref, f.id);
    assert.ok(h.revisions.length >= 2 && h.revisions.some((x) => x.claim_type === 'missing_evidence'), 'previous conclusion kept in history');
  }
  assert.equal(evidenceGaps(after, 'serp_snapshot'), serpGapsBefore - proposed.length, 'missing-evidence counter recomputed');
  rv = await review.evidenceReview(ref);
  assert.equal(rv.counts.updated, proposed.length);
  assert.equal(rv.counts.proposed, 0);
  // 5. Applying again is refused per item (already applied), nothing changes.
  const again = await review.applyAudits(ref, proposed.map((r) => r.audit.id));
  assert.equal(again.applied, 0);
  assert.equal(again.skipped, proposed.length);
});

test('re-audit lifecycle: a stronger claim type without citing the new evidence is refused; findings stay pending', async () => {
  const { review, ref, fake } = await serpSetup({ singleVersion: true });
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  await qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '1', MOCK_TREND_AGENT: '0' });
  await withEnv({ MOCK_EVIDENCE_AUDIT: 'nocite' }, async () => { await review.evidenceReaudit(ref, { providerId: 'mock-acp' }); await review.waitAudit(ref); });
  const b = review.auditState(ref).batches[0];
  assert.equal(b.status, 'failed');
  assert.ok(b.issues.some((i) => i.code === 'promotion_without_new_evidence'), JSON.stringify(b.issues));
  const rv = await review.evidenceReview(ref);
  assert.equal(rv.counts.proposed, 0);
  assert.ok(rv.counts.failed >= 1, 'the invalid output is a failed re-audit, not a silent reset');
  const f = rv.rows.find((r) => r.state === 'failed');
  assert.deepEqual([f.action.label, f.action.allowed], ['Thử lại', true]);
  assert.equal(rv.next_search.reason, 'evidence_pending', 'no new search while the stored evidence still awaits a valid re-audit');
});

test('re-audit lifecycle: needs_evidence names the gap and opens a scoped search; rejected and approved reports are never changed', async () => {
  const { review, ref, fake } = await serpSetup({ singleVersion: true });
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  await qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '1', MOCK_TREND_AGENT: '0' });
  await withEnv({ MOCK_EVIDENCE_AUDIT: 'needs' }, async () => { await review.evidenceReaudit(ref, { providerId: 'mock-acp' }); await review.waitAudit(ref); });
  let rv = await review.evidenceReview(ref);
  assert.ok(rv.counts.unchanged >= 1, 'needs_evidence: evaluated, conclusion kept');
  assert.ok(rv.rows.some((r) => r.state === 'unchanged' && r.audit.verdict === 'needs_evidence'));
  assert.equal(rv.next_search.reason, 'gaps');
  assert.match(rv.next_search.gaps[0].gaps[0], /nhóm từ khóa còn lại/);
  await assert.rejects(review.evidenceReaudit(ref, { providerId: 'mock-acp' }), (e) => e.kind === 'invalid', 'nothing new to re-audit');
  assert.deepEqual(ER.searchAllowed(rv), { allowed: true, reason: 'gaps' }, 'a search scoped to the named gaps is allowed');
  // A proposal exists; the report is rejected: applying asks for the reopen flow and changes nothing.
  const s = fake.state.sessions.find((x) => x.ref === ref);
  const st = review.auditState(ref);
  st.audits.forEach((a) => { if (!a.superseded_by) { a.verdict = 'revised'; a.revised = { statement: 'Nhận định có giới hạn từ mẫu.', claim_type: 'inference', confidence: 'low' }; } });
  review.saveAudit(ref, st);
  rv = await review.evidenceReview(ref);
  const ids = rv.rows.filter((r) => r.state === 'proposed').map((r) => r.audit.id);
  assert.ok(ids.length >= 1);
  s.status = 'rejected';
  await assert.rejects(review.applyAudits(ref, ids), (e) => e.kind === 'not_reviewable' && /Mở lại báo cáo/.test(e.message));
  assert.equal(s.status, 'rejected', 'session state not changed');
  s.status = 'approved';
  await assert.rejects(review.applyAudits(ref, ids), (e) => e.kind === 'not_reviewable' && /bản cố định/.test(e.message));
  s.status = 'review';
  assert.ok(Object.values(s.revs || {}).every((r) => r.revision === 1), 'no finding changed');
});

test('re-audit without changes (3 real upheld results): Skip one, Skip all, kept after a Desktop restart; no revision, no new search; new evidence reopens', async () => {
  const PROD = require('./fixtures/reaudit-production-2026-12-21.json');
  const { review, ref, fake, mr, root, events } = await serpSetup({ singleVersion: true });
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  await qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '1', MOCK_TREND_AGENT: '0' });
  let rv = await review.evidenceReview(ref);
  const pending = rv.rows.filter((r) => r.state === 'pending');
  assert.ok(pending.length >= 1);
  // Shape of the production results: the agent kept every conclusion (upheld), named the gaps, no promotion.
  const real = PROD.state.audits[0];
  await review.evidenceReaudit(ref, { providerId: 'mock-acp' });
  await review.waitAudit(ref);
  const st = review.auditState(ref);
  for (const a of st.audits.filter((x) => x.kind === 'evidence')) Object.assign(a, { verdict: 'upheld', revised: null, promotion: false, reasoning: real.reasoning, remaining_gaps: real.remaining_gaps });
  review.saveAudit(ref, st);
  const revsBefore = JSON.stringify(fake.state.sessions.find((x) => x.ref === ref).revs || {});
  rv = await review.evidenceReview(ref);
  assert.equal(rv.results.evaluated, pending.length);
  assert.equal(rv.results.kept, pending.length);
  assert.equal(rv.results.changes, 0, 'nothing to apply');
  assert.equal(rv.counts.proposed, 0);
  const keys = rv.rows.filter((r) => r.state === 'unchanged').map((r) => r.finding);
  assert.equal(keys.length, pending.length);
  assert.ok(!rv.next_search.findings.some((k) => keys.includes(k)), 'upheld gaps do not reopen a search');
  await assert.rejects(review.evidenceReaudit(ref, { providerId: 'mock-acp', findings: [keys[0]] }), (e) => e.kind === 'invalid' && /bộ bằng chứng này/.test(e.message), 'same evidence, already evaluated: refused even through IPC');
  const redBefore = evidenceGaps(await mr.session(ref), 'serp_snapshot');
  // Skip one, then the rest, with a reason.
  const one = await review.skipFindings(ref, [keys[0]], { reason: 'Mẫu nhỏ, chờ chu kỳ sau' });
  assert.deepEqual(one.findings, [keys[0]]);
  await review.skipFindings(ref, keys);
  // Desktop restart: a new service reads the same state file.
  const again = new R.MarketResearchReview({ research: mr, seoData: review.seoData, rootDir: root, emit: () => {} });
  rv = await again.evidenceReview(ref);
  assert.equal(rv.counts.skipped, keys.length, 'skip survives a restart');
  const row = rv.rows.find((r) => r.finding === keys[0]);
  assert.equal(row.skip.reason, 'Mẫu nhỏ, chờ chu kỳ sau');
  assert.ok(row.skip.evidence_refs.length >= 1 && row.skip.verdict === 'upheld' && row.skip.audit_id);
  assert.deepEqual([row.action.label, row.action.allowed, row.can_skip], ['Mở lại', true, false]);
  const log = again.auditState(ref).skip_log;
  assert.equal(log.filter((x) => x.action === 'skip').length, keys.length, 'each skip decision recorded once');
  // No content revision, same claim type, finding kept, red counter unchanged.
  assert.equal(JSON.stringify(fake.state.sessions.find((x) => x.ref === ref).revs || {}), revsBefore);
  const after = await mr.session(ref);
  assert.equal(evidenceGaps(after, 'serp_snapshot'), redBefore);
  for (const k of keys) assert.equal(R.findingsOf(after.result).get(k).claim_type, 'missing_evidence');
  assert.equal(after.session.status, 'review', 'session state not changed');
  // Quick Audit does not search skipped findings without an explicit Owner expansion.
  const gate = await again.serpAgentAudit(ref, { providerId: 'mock-acp' }).then(() => null, (e) => e);
  if (gate) assert.ok(['evidence_evaluated', 'evidence_pending', 'invalid'].includes(gate.kind), gate.message);
  else { const s2 = await again.waitSerpAudit(ref); assert.ok(!(s2.serp_audits[0].findings || []).some((k) => keys.includes(k)), 'skipped findings are not searched'); }
  // Reopen: the decision stays in the log.
  await again.reopenFinding(ref, keys[0]);
  rv = await again.evidenceReview(ref);
  assert.equal(rv.rows.find((r) => r.finding === keys[0]).state, 'unchanged');
  assert.equal(again.auditState(ref).skip_log.at(-1).action, 'reopen');
  // New evidence the skip did not cover reopens a skipped finding for a re-audit.
  const st2 = again.auditState(ref);
  st2.serp.unshift({ ...st2.serp[0], ref: 'SERP-after-skip', retrieved_at: new Date().toISOString(), fresh_until: new Date(Date.now() + 7 * 864e5).toISOString() });
  st2.serp_audits.unshift({ id: 'sqa_after_skip', status: 'completed', findings: keys, result: { queries: [{ query: 'q', findings: keys, source_ref: 'SERP-after-skip' }], findings: [] } });
  again.saveAudit(ref, st2);
  rv = await again.evidenceReview(ref);
  const back = rv.rows.find((r) => r.finding === keys[keys.length - 1]);
  if (keys.length > 1) assert.equal(back.state, 'pending', 'new suitable evidence after the skip');
  assert.ok(back.new_refs.includes('SERP-after-skip'));
  assert.ok(events.some((e) => e.type === 'marketResearch.audit' && e.status === 'skipped'));
});

test('evidence re-audit prompt: no promotion target; keep valuable new information within the sample scope; name the real gaps', async () => {
  const { review, ref, fake } = await serpSetup({ singleVersion: true });
  fake.state.tools.serpapi = { configured: true, active: true, connection_id: 41 };
  await qaRun(review, ref, { MOCK_SERP_AGENT_QUERIES: '1', MOCK_TREND_AGENT: '0' });
  await review.evidenceReaudit(ref, { providerId: 'mock-acp' });
  const st = await review.waitAudit(ref);
  const turn = JSON.parse(fs.readFileSync(path.join(review.rootDir, 'audits', 'turns', `${st.batches[0].id}.turn-1.json`), 'utf8'));
  assert.match(turn.prompt, /Không có chỉ tiêu nâng bậc/);
  assert.match(turn.prompt, /GIỮ NGUYÊN revised_claim_type hiện tại/);
  assert.match(turn.prompt, /phạm vi mẫu/);
  assert.match(turn.prompt, /không suy rộng cho toàn thị trường/i);
  assert.match(turn.prompt, /chỉ liệt kê dữ liệu thực sự còn thiếu/);
});

// ───────────── Decisions on one finding (2026-12-31) ─────────────

test('verify one finding: only its objection runs, the other stays queued and unchanged; unknown and empty requests are refused', async () => {
  const { review, ref, calls } = await setup();
  const { all } = await review.sessionData(ref);
  const [a, b, c] = [...all.keys()];
  await review.queueObjection(ref, { finding: a, objection: 'Số liệu này là dự báo, không phải số đo.' });
  await review.queueObjection(ref, { finding: b, objection: 'Ý kiến này lưu lại, chưa chạy Agent.' });
  assert.equal(review.auditState(ref).batches.length, 0, 'saving an opinion never runs the agent');
  await assert.rejects(review.auditAgain(ref, { providerId: 'mock-acp', findings: [c] }), /chưa có ý kiến phản biện/);
  const content = () => { const { status, ...q } = review.auditState(ref).queue.find((x) => x.finding === b); return JSON.stringify(q); };
  const other = content();
  const before = calls.length;
  const r = await review.auditAgain(ref, { providerId: 'mock-acp', findings: [a] });
  assert.equal(r.items, 1);
  const s = await review.waitAudit(ref);
  assert.deepEqual(s.batches[0].items, [a]);
  assert.deepEqual(s.audits.map((x) => x.finding), [a]);
  assert.equal(content(), other, 'the other objection is untouched');
  assert.equal(s.queue.length, 1);
  assert.deepEqual([...new Set(calls.slice(before).map((x) => x.method))], ['GET'], 'a verification changes nothing on SEO-OPS');
});

test('agree and stop using: stored on SEO-OPS for the version seen, original and history kept, no agent run, approved reports refused', async () => {
  const { review, ref, fake, events } = await serpSetup({ singleVersion: true, decisions: true });
  const { all } = await review.sessionData(ref);
  const [a, b] = [...all.values()].filter((f) => f.claim_type !== 'missing_evidence').map((f) => [...all.entries()].find(([, x]) => x === f)[0]);
  await review.agreeFinding(ref, a, { reason: 'Đúng với thực tế bán hàng.', seen: 1 });
  let s = await review.research.session(ref);
  assert.ok(s.review_decisions.some((d) => d.finding === a && d.decision === 'keep' && d.revision === 1 && /thực tế/.test(d.reason)));
  assert.equal(all.get(a).statement, [...(await review.sessionData(ref)).all.entries()].find(([k]) => k === a)[1].statement);

  await review.queueObjection(ref, { finding: b, objection: 'Nhóm hàng này đã ngừng nhận.' });
  await assert.rejects(review.rejectFinding(ref, b, { reason: 'ngắn' }), /lý do/i);
  await assert.rejects(review.rejectFinding(ref, b, { reason: 'Không còn phù hợp với công ty.', seen: 9 }), 'a version the user did not see is refused');
  assert.equal(review.auditState(ref).queue.length, 1, 'a refused decision keeps the objection');
  const r = await review.rejectFinding(ref, b, { reason: 'Không còn phù hợp với công ty.', seen: 1 });
  assert.equal(r.rejected, b);
  assert.equal(review.auditState(ref).queue.length, 0);
  assert.equal(review.auditState(ref).batches.length, 0, 'no agent run');
  s = await review.research.session(ref);
  const gone = s.result.withdrawn.find((w) => `${w.section}/${w.key}` === b);
  assert.equal(gone.statement, all.get(b).statement, 'the text stays stored');
  const last = fake.state.sessions.find((x) => x.ref === ref).revs[b] || Object.values(fake.state.sessions.find((x) => x.ref === ref).revs).find((x) => x.status === 'withdrawn');
  assert.equal(last.history.length, 2);
  assert.ok(events.some((e) => e.status === 'rejected') && events.some((e) => e.status === 'kept'));
  assert.ok(!fake.state.calls.some((c) => c.action === 'approve'));

  fake.state.sessions.find((x) => x.ref === ref).status = 'approved';
  await assert.rejects(review.rejectFinding(ref, a, { reason: 'Báo cáo đã duyệt thì không sửa.', seen: 1 }));
});

// ───────────── Opinions kept on SEO-OPS, and a way back for withdrawn findings (02B) ─────────────

const RO = require('../src/shared/research-opinions');
const viewOf = async (rv, ref) => { const session = await rv.research.session(ref); return { session, state: RO.withOpinions(session, rv.auditState(ref)) }; };
const objectTo = async (rv, ref, finding, text) => { const o = RO.openOn(await rv.research.session(ref), finding); return rv.queueObjection(ref, { finding, objection: text, ...(o ? { opinionRef: o.opinion_ref, version: o.version } : {}) }); };
const usable = async (rv, ref) => [...(await rv.sessionData(ref)).all.entries()].filter(([, f]) => f.claim_type !== 'missing_evidence').map(([k]) => k);

test('an opinion is the same on two computers: read, answered and taken back from either; an unseen edit is never overwritten', async () => {
  const { review: a, ref, otherComputer } = await serpSetup({ singleVersion: true, decisions: true, opinions: true });
  const b = otherComputer();
  const [k, k2] = await usable(a, ref);
  const before = JSON.stringify((await a.research.session(ref)).result.sections);
  await objectTo(a, ref, k, 'Số liệu này là dự báo, không phải số đo.');
  let there = await viewOf(b, ref);
  assert.equal(there.state.queue[0].objection, 'Số liệu này là dự báo, không phải số đo.');
  assert.equal(there.state.queue[0].author, 'Quản lý thử');
  assert.equal(b.auditState(ref).queue.length, 0, 'reading alone writes nothing');

  await objectTo(b, ref, k, 'Máy thứ hai bổ sung: nguồn là báo cáo năm trước.');
  const old = a.auditState(ref).queue.find((q) => q.finding === k);
  await assert.rejects(a.queueObjection(ref, { finding: k, objection: 'Máy thứ nhất sửa trên bản cũ.', opinionRef: old.opinion_ref, version: old.opinion_version }), (e) => e.code === 'market_research_opinion_stale');
  await assert.rejects(a.removeQueued(ref, old.opinion_ref, { version: old.opinion_version }), (e) => e.code === 'market_research_opinion_stale');
  assert.match((await viewOf(a, ref)).state.queue[0].objection, /Máy thứ hai/);

  // The other computer verifies it; this one sees the answer and can decide on it.
  await b.auditAgain(ref, { providerId: 'mock-acp', findings: [k] });
  await b.waitAudit(ref);
  const seen = await viewOf(a, ref);
  const answer = seen.state.audits.find((x) => x.finding === k && !x.superseded_by);
  assert.equal(answer.shared, true);
  assert.match(answer.objection, /Máy thứ hai/);
  assert.equal(seen.state.queue.length, 0);
  assert.equal(JSON.stringify(seen.session.result.sections), before, 'nothing in the report changed');
  await a.agreeFinding(ref, k, { seen: 1, auditId: answer.id });
  there = await viewOf(b, ref);
  assert.equal(there.session.opinions.find((o) => o.finding === k).state, 'closed');

  await objectTo(b, ref, k2, 'Ý kiến này sẽ được rút lại.');
  const mine = (await viewOf(a, ref)).state.queue[0];
  await a.removeQueued(ref, mine.id, { version: mine.opinion_version });
  assert.equal((await viewOf(b, ref)).state.queue.length, 0);
});

test('what only this computer has is sent when the user asks, never before, and never over another opinion', async () => {
  const { review: a, ref, fake, otherComputer } = await serpSetup({ singleVersion: true, decisions: true, opinions: true });
  const b = otherComputer();
  const [k, k2] = await usable(a, ref);
  const at = new Date().toISOString();
  a.saveAudit(ref, { ...a.auditState(ref), queue: [k, k2].map((finding, i) => ({ id: `aq_${i}`, finding, objection: `Ý kiến cũ số ${i + 1} trên máy này.`, context_ids: [], created_at: at, updated_at: at })) });
  const sent = () => fake.state.calls.filter((c) => c.action === 'opinion').length;
  let v = await viewOf(a, ref);
  assert.deepEqual(RO.uploadable(v.session, a.auditState(ref)).map((x) => x.finding), [k, k2]);
  await objectTo(b, ref, k2, 'Máy khác đã ghi ý kiến trước.');
  const n = sent();
  a.syncOpinions(ref, await a.research.session(ref));
  await a.syncedState(ref);
  await a.auditAgain(ref, { providerId: 'mock-acp', findings: [k] });
  await a.waitAudit(ref);
  assert.equal(sent(), n, 'opening and verifying a local opinion sends nothing');
  v = await viewOf(a, ref);
  assert.match(v.state.own[0].objection, /số 2/);
  assert.match(v.state.queue.find((q) => q.finding === k2).objection, /Máy khác/);
  // A run on the shared one leaves the old local text alone.
  await a.auditAgain(ref, { providerId: 'mock-acp', findings: [k2] });
  await a.waitAudit(ref);
  assert.match((await viewOf(a, ref)).state.own[0].objection, /số 2/);

  const r = await a.uploadOpinions(ref);
  assert.deepEqual(r, { uploaded: 1, failed: [] });
  const s = await viewOf(b, ref);
  const o = s.session.opinions.find((x) => x.finding === k);
  assert.equal(o.imported, true);
  assert.ok(o.result && o.result.verdict, 'its answer went along');
  assert.match(s.session.opinions.find((x) => x.finding === k2).text, /Máy khác/);
  await assert.rejects(a.uploadOpinions(ref), /Không có ý kiến nào/);
});

test('an older server: opinions stay on this computer as before and nothing is offered for upload', async () => {
  const { review, ref, fake } = await serpSetup({ singleVersion: true, decisions: true });
  const [k] = await usable(review, ref);
  const s = await review.queueObjection(ref, { finding: k, objection: 'Ý kiến trên máy chủ cũ.' });
  assert.match(s.queue[0].id, /^aq_/);
  const session = await review.research.session(ref);
  assert.equal(RO.withOpinions(session, s), s);
  assert.deepEqual(RO.uploadable(session, s), []);
  assert.ok(!fake.state.calls.some((c) => c.action === 'opinion'));
  await assert.rejects(review.restoreFinding(ref, k, { reason: 'Muốn đưa phát hiện trở lại.' }), (e) => e.kind === 'unsupported');
});

test('the approved report takes opinions; its revision shows the same one; the Agent changes nothing over it', async () => {
  const { review, ref, fake, mr } = await serpSetup({ singleVersion: true, decisions: true, opinions: true });
  const [k] = await usable(review, ref);
  const s = await mr.session(ref);
  await mr.approve(ref, { draftHash: s.actions.draft_hash });
  const content = JSON.stringify(fake.state.snapshots[0].content);
  await objectTo(review, ref, k, 'Ý kiến ghi trên báo cáo đang dùng.');
  assert.equal(JSON.stringify(fake.state.snapshots[0].content), content);
  const draft = (await mr.openRevision(fake.state.snapshots[0].ref)).session.session_ref;
  const d = await viewOf(review, draft);
  assert.match(d.state.queue[0].objection, /báo cáo đang dùng/);
  assert.equal(RO.personDecided(d.session, review.auditState(draft), k), true);

  // An automatic correction found for that finding waits for a person, also when only the server knows the opinion.
  const f = (await review.sessionData(draft)).all.get(k);
  const audit = { id: 'aud_000000000001', finding: k, section: f.section, at: new Date().toISOString(), kind: 'quality', original: { statement: f.statement, claim_type: f.claim_type, confidence: f.confidence, evidence_refs: f.evidence_refs }, base: { finding_id: f.id, revision: 1 }, objection: 'Quy tắc', verdict: 'revised', revised: { statement: `${f.statement} (thu hẹp)`, claim_type: f.claim_type, confidence: 'low' }, evidence: [], untraced_numbers: [], applied: false };
  for (const session of [d.session, { ...d.session, opinions: [] }]) {
    review.saveAudit(draft, { ...review.auditState(draft), audits: [structuredClone(audit)], queue: [] });
    const out = { applied: 0, exceptions: 0 };
    await review.applyAuto(draft, audit.id, out, session);
    assert.deepEqual(out, { applied: 0, exceptions: 1 });
    assert.deepEqual(review.auditState(draft).audits[0].exceptions, ['user_opinion']);
  }
  assert.equal((await review.sessionData(draft)).all.get(k).statement, f.statement);
});

test('a finding taken out comes back with its text as a new version, only with a reason and while the report waits', async () => {
  const { review, ref, mr } = await serpSetup({ singleVersion: true, decisions: true, opinions: true });
  const [k] = await usable(review, ref);
  const f = (await review.sessionData(ref)).all.get(k);
  await review.rejectFinding(ref, k, { reason: 'Không còn phù hợp với công ty.', seen: 1 });
  let s = await mr.session(ref);
  const w = s.result.withdrawn.find((x) => `${x.section}/${x.key}` === k);
  assert.deepEqual([w.withdrawn_by, w.restorable, w.reason], ['person', true, 'Không còn phù hợp với công ty.']);
  await assert.rejects(review.restoreFinding(ref, k, { reason: 'ngắn' }), /lý do/i);
  await assert.rejects(review.restoreFinding(ref, k, { reason: 'Khách hàng vẫn hỏi nhóm này.', seen: 1 }), (e) => e.code === 'market_research_finding_stale');
  const r = await review.restoreFinding(ref, k, { reason: 'Khách hàng vẫn hỏi nhóm này.', seen: 2 });
  assert.deepEqual(r, { restored: k, revision: 3 });
  s = await mr.session(ref);
  assert.equal((await review.sessionData(ref)).all.get(k).statement, f.statement);
  assert.ok(!s.result.withdrawn.length);
  await assert.rejects(review.restoreFinding(ref, k, { reason: 'Đưa trở lại lần nữa.' }), /không nằm trong danh sách/);
});

test('evidence sources come from the catalogue and the import profiles; a connection is never counted as data', () => {
  const { evidenceSources } = require('../src/main/market-research/evidence-sources');
  const none = evidenceSources({});
  const names = (cap, x = none) => x.by_capability[cap];
  for (const id of ['google.keyword-planner', 'ahrefs', 'semrush', 'moz', 'dataforseo', 'file']) assert.ok(names('keyword_volume_tool').includes(id), id);
  assert.deepEqual(names('gsc'), [], 'Search Console data only comes through its real connection');
  const on = evidenceSources({ tools: { tools: [{ provider: 'google_search_console', label: 'Search Console', capabilities: ['gsc'], configured: true, active: true }] } });
  assert.deepEqual(names('gsc', on), ['google.search-console-api']);
  assert.equal(on.tools.find((t) => t.id === 'google.search-console-api').evidence.gsc, undefined, 'connected is not data');
  for (const t of none.tools) assert.equal(Object.values(t.evidence).reduce((n, x) => n + x, 0) + Object.values(t.files).reduce((n, x) => n + x, 0), 0, t.id);
  assert.ok(none.tools.find((t) => t.id === 'ahrefs').import.types.every((x) => x.required.length && x.label));
  assert.deepEqual(none.tools.find((t) => t.id === 'google.keyword-planner').import.types.map((x) => x.id), ['keywords'], 'no rankings promised from Keyword Planner');
  assert.equal(new Set(none.tools.map((t) => t.id)).size, none.tools.length, 'one guide per tool');
});

test('approved report: object and verify in place without touching SEO-OPS; a decision lands in one draft that carries the saved opinions; the report never changes', async () => {
  const { review, ref, fake } = await serpSetup({ singleVersion: true, decisions: true });
  const src = await review.research.session(ref);
  await review.research.call('approve', 'POST', { session_ref: ref, draft_hash: src.actions.draft_hash });
  const approved = await review.research.session(ref);
  const snap = JSON.stringify(fake.state.snapshots[0]);
  const { all } = await review.sessionData(ref);
  const [a, b, c] = [...all.entries()].filter(([, f]) => f.claim_type !== 'missing_evidence').map(([k]) => k);
  assert.ok(a && b);
  const other = c || b;
  assert.equal((await review.approvedSession(approved.snapshot.snapshot_ref, 7)).session.session_ref, ref);
  assert.equal(await review.approvedSession('mrsn_unknown', 7), null);

  const writes = () => fake.state.calls.filter((x) => x.method !== 'GET').length;
  const before = writes();
  await review.queueObjection(ref, { finding: a, objection: 'Số liệu này là dự báo, không phải số đo.' });
  await review.queueObjection(ref, { finding: other, objection: 'Ý kiến lưu lại để xem sau.' });
  await review.auditAgain(ref, { providerId: 'mock-acp', findings: [a] });
  const s = await review.waitAudit(ref);
  const audit = s.audits.find((x) => x.finding === a);
  assert.equal(audit.verdict, 'revised');
  assert.equal(writes(), before, 'objecting and verifying write nothing');
  assert.equal(fake.state.sessions.length, 1);

  const r = await review.applyAudit(ref, audit.id, { draft: true });
  const draft = await review.research.session(r.draft_ref);
  assert.equal(draft.session.status, 'review');
  const now = (await review.sessionData(r.draft_ref)).all;
  assert.equal(now.get(a).statement, audit.revised.statement);
  assert.equal(JSON.stringify(fake.state.snapshots[0]), snap, 'the approved report is unchanged');
  assert.equal(review.auditState(r.draft_ref).queue.find((q) => q.finding === other).objection, 'Ý kiến lưu lại để xem sau.', 'other opinions go along');
  assert.equal(review.auditState(ref).audits.find((x) => x.id === audit.id).applied_in, r.draft_ref);
  await assert.rejects(review.applyAudit(ref, audit.id, { draft: true }), /đã được dùng/);

  // The next decision reuses the same draft; a finding the draft already changed is refused.
  const r2 = await review.rejectFinding(ref, b, { reason: 'Công ty không còn làm nhóm này.', draft: true });
  assert.equal(r2.draft_ref, r.draft_ref);
  assert.equal(fake.state.sessions.length, 2);
  assert.ok(!(await review.sessionData(r.draft_ref)).all.has(b));
  await assert.rejects(review.rejectFinding(ref, a, { reason: 'Công ty không còn làm nhóm này.', draft: true }), /nội dung khác/);
  assert.equal(JSON.stringify(fake.state.snapshots[0]), snap);
});

for (const draftFlags of [true, false]) {
  test(`an opened revision asks for no approval until the report differs (${draftFlags ? 'server says so' : 'server before the flags'})`, async () => {
    const { review, ref, fake } = await serpSetup({ singleVersion: true, decisions: true, draftFlags });
    const mr = review.research;
    const src = await mr.session(ref);
    const open = async () => { const c = (await mr.clusters()).clusters[0]; assert.deepEqual((await mr.overview(7)).cluster.open_session, c.open_session, 'both reads agree'); return c.open_session; };
    assert.equal(D.openState(await open()), 'waiting', 'a report the agent wrote always waits');
    await mr.call('approve', 'POST', { session_ref: ref, draft_hash: src.actions.draft_hash });
    const { all } = await review.sessionData(ref);
    const a = [...all.entries()].filter(([, f]) => f.claim_type !== 'missing_evidence').map(([k]) => k)[0];

    // What an older build did: open the draft, decide nothing.
    const draftRef = (await mr.openRevision((await mr.session(ref)).snapshot.snapshot_ref)).session.session_ref;
    assert.equal(D.openState(await open()), 'editing');
    assert.equal(D.draftOf(await mr.session(draftRef)).changed, false);
    // An objection and a decision are kept in it and still ask for no approval.
    await review.queueObjection(draftRef, { finding: a, objection: 'Cần xem lại số liệu.' });
    await review.agreeFinding(draftRef, a, { reason: 'Đúng với thực tế.' });
    assert.equal(D.openState(await open()), 'editing');
    assert.equal(review.auditState(draftRef).queue.length, 1);
    assert.equal((await mr.session(draftRef)).review_decisions.length, 1);
    if (draftFlags) await assert.rejects(mr.approve(draftRef, [], null, (await mr.session(draftRef)).actions.draft_hash), /chưa có thay đổi/);
    assert.equal(fake.state.snapshots.length, 1, 'no new version');
    assert.equal((await mr.session(draftRef)).session.status, 'review', 'nothing closes it');

    await review.rejectFinding(ref, a, { reason: 'Công ty không còn làm nhóm này.', draft: true });
    const now = await open();
    assert.equal(now.session_ref, draftRef);
    assert.equal(D.openState(now), 'waiting');
    if (draftFlags) assert.equal(now.changed_findings, 1, 'only what changed is counted');
  });
}
