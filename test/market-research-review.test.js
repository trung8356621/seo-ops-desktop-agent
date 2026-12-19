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
  const started = await mr.start(7, {});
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
  assert.match(ps, /## Dữ liệu Google Search Console trong snapshot \(kỳ đo\)[\s\S]*dữ liệu 2026-06-20 → 2026-12-15 \(180 ngày có dữ liệu\)[\s\S]*28 ngày cuối \(kết thúc 2026-12-15\)/, 'GSC snapshot data with its measurement period');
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
    assert.match(p, /Một kết quả tìm kiếm hay một đoạn trích \(snippet\) đơn lẻ không đủ/);
    // honesty about access
    assert.match(p, /không duyệt web hay mở nguồn được, hãy nói rõ/);
    assert.match(p, /Không bao giờ nói đã tra cứu/);
    // evidence discipline
    assert.match(p, /URL nguồn, ngày truy cập/);
    assert.match(p, /công thức/);
    assert.match(p, /Không bịa số/);
    assert.match(p, /số đại diện/);
    assert.match(p, /Đã xác minh[\s\S]*Ước tính[\s\S]*Giả định[\s\S]*Chưa giải quyết/);
    // finding-specific context preserved
    assert.ok(p.includes('Gia công balo') && p.includes('Mục tiêu nghiên cứu') && p.includes('Nhu cầu thị trường'));
    assert.ok(p.includes('a.vn, b.vn') && p.includes('Phạm vi phát hiện: riêng a.vn'));
    assert.ok(p.includes(`Phát hiện mẫu loại ${claim}`) && p.includes(`**${claim}**`));
    assert.ok(p.includes('WEB-3') && p.includes('https://example.com/r') && p.includes('đoạn trích'));
    assert.match(p, /dữ liệu 2025-12-01 → 2026-12-15[\s\S]*28 ngày cuối \(kết thúc 2026-12-15\)[\s\S]*balo in logo/);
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
  await review.auditAgain(ref);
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
  const r = await review.auditAgain(ref);
  assert.equal(r.items, 2);
  await assert.rejects(review.auditAgain(ref), /Đang audit/);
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
  await review.auditAgain(ref);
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
    await review.auditAgain(ref);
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
