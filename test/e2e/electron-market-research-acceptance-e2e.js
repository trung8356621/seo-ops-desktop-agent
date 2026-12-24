'use strict';
/*
 * Functional acceptance for the two PARTIAL findings of the FlaUI re-audit 2026-12-21 (Desktop UX), with ISOLATED
 * fixtures: real Electron against the local fake SEO-OPS server in single-version mode (mirrors the deployed
 * MarketResearchService 9a69ffd5). 0 AI, 0 paid search, 0 production calls.
 *
 * A5 (finding #5) An applied re-audit revision is the primary finding content: the current statement, a revision
 *    badge and the stable finding ID; the earlier conclusion and the objection live in collapsed history.
 *    A withdrawn finding leaves the analytical list.
 * A6 (finding #6) One explicit Owner approval of a specific draft: the decision card states what goes downstream and
 *    what is excluded, no per-gap acknowledgement exists, approval is one confirm + one click, and the approved
 *    analysis compact passes verified facts / inferences / assumptions with their classification while
 *    missing_evidence and withdrawn findings stay out (listed as gaps). The approved snapshot never changes afterwards.
 *
 * Usage: node test/e2e/electron-market-research-acceptance-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');
const C = require('../../src/main/market-research/contract');

const today = new Date().toISOString().slice(0, 10);

function output(sessionRef) {
  const f = (key, statement, claim_type, refs = ['SYS-GSC-5'], extra = {}) => ({ key, statement, claim_type, confidence: 'medium', evidence_refs: refs, ...extra });
  const gap = (key, what, capability) => ({ key, statement: `Chưa có bằng chứng: ${what}.`, claim_type: 'missing_evidence', confidence: 'low', evidence_refs: [], missing: { what, why: 'Chưa có nguồn', how_to_obtain: `Kết nối ${capability} hoặc nhập báo cáo.`, capability } });
  const sections = {
    market_demand: { summary: 'Nhu cầu (SYNTHETIC).', findings: [f('demand.gsc', 'Website site5.test có 412 truy vấn riêng biệt trong 90 ngày theo GSC.', 'verified_fact', ['SYS-GSC-5'], { site_ids: [5] }), gap('demand.market-size', 'quy mô thị trường', 'keyword_volume')] },
    search_intent: { findings: [f('intent.commercial', 'Có khả năng ý định mua hàng chiếm ưu thế trong truy vấn balo laptop.', 'inference', ['SYS-GSC-5'])] },
    competitors: { findings: [gap('competitor.unknown', 'danh sách đối thủ', 'serp_snapshot')] },
    products_pricing: { findings: [f('pricing.claim', 'Giá balo laptop phổ biến 450.000 đ.', 'inference', ['SYS-WEB-5'])] },
    customer_segments: { findings: [f('segment.assumed', 'Giả định: khách mua lẻ trực tuyến là nhóm chính.', 'assumption', [])] },
    market_trends: { findings: [f('trend.old', 'Nhu cầu ổn định theo GSC 6 tháng.', 'inference', ['SYS-GSC-7'], { site_ids: [7] })] },
    seasonality: { findings: [f('season.school', 'Có khả năng nhu cầu tăng trước mùa tựu trường.', 'inference', ['SYS-GSC-5'])] },
    content_gaps: { findings: [f('gap.coverage', 'Có khả năng site7.test thiếu nội dung balo laptop.', 'inference', ['SYS-GSC-7'], { site_ids: [7] })] },
    opportunities: { findings: [f('opportunity.laptop', 'Có khả năng nên ưu tiên cụm balo laptop.', 'inference', ['market_demand/demand.gsc'])] },
    business_implications: { findings: [f('implication.priority', 'Nhận định: ưu tiên nội dung có bằng chứng.', 'inference', ['opportunities/opportunity.laptop'])] },
  };
  return { contract: C.CONTRACTS.output, session_ref: sessionRef, research_date: today, language: 'vi', summary: 'Kết quả tổng hợp (SYNTHETIC).', sections, sources: [], capabilities_used: ['gsc'], capabilities_missing: ['serp_snapshot'], agent: { name: 'fixture' } };
}

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'mr-acceptance-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-mra-'));
  const server = await start(0, { log: [], marketResearch: { singleVersion: true } });
  const fake = server.marketResearch;
  const base = `http://127.0.0.1:${server.address().port}`;
  const wf = async (action, method, body = {}) => {
    const url = new URL(`${base}/api/v1/external-agent/manager/workflows/market-research/${action}`);
    if (method === 'GET') for (const [k, v] of Object.entries(body)) url.searchParams.set(k, v);
    const r = await fetch(url, { method, headers: { Authorization: `Bearer ${MANAGER_KEY}`, 'Content-Type': 'application/json', 'X-Site-Id': '5' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(`${action} ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
    return j;
  };
  const R = { started_at: new Date().toISOString(), server: 'fake SEO-OPS, single_version mode (SYNTHETIC)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 700)); };
  let app; let page;
  const errors = [];
  try {
    // ---- Fixture: a session in review (the research agent's part, over the fake's HTTP API) ----------------------
    const started = await wf('start', 'POST', { site_id: 5, language: 'vi', capabilities: [] });
    const ref = started.session.session_ref;
    const claim = await wf('claim', 'POST', { session_ref: ref, capability_probe: [] });
    await wf('submit', 'POST', { session_ref: ref, lease_token: claim.lease_token, output: output(ref) });
    // Accepted re-audits, applied through the backend's apply-audit contract (what Desktop's applyAudit sends).
    const s0 = (await wf('session', 'GET', { session_ref: ref }));
    const fid = (sec, key) => s0.result.sections[sec].findings.find((x) => x.key === key).id;
    await wf('apply-audit', 'POST', { session_ref: ref, finding: 'products_pricing/pricing.claim', finding_id: fid('products_pricing', 'pricing.claim'), expected_revision: 1, verdict: 'revised', audit_ref: 'aud_fixture_1', objection: 'Không có nguồn giá; chỉ là trang của chính website.', reasoning: 'Hạ xuống giả định.', revised: { statement: 'Giả định: giá balo laptop quanh 450.000 đ, cần đối chiếu nguồn giá thị trường.', claim_type: 'assumption', confidence: 'low', evidence_refs: ['SYS-WEB-5'] } });
    await wf('apply-audit', 'POST', { session_ref: ref, finding: 'market_trends/trend.old', finding_id: fid('market_trends', 'trend.old'), expected_revision: 1, verdict: 'withdrawn', audit_ref: 'aud_fixture_2', objection: 'Chỉ một website, không đại diện thị trường.', reasoning: 'Rút.' });
    const pricingId = fid('products_pricing', 'pricing.claim');

    app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1' } });
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1440, height: 1000 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(base);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-prepare-tab="settings"]').click().catch(() => {});
    await page.locator('[data-prepare-step="market-research"]').click();
    await page.locator('[data-mr-tab="review"]').click({ timeout: 30000 });
    await page.locator('[data-mr-review="review"]').waitFor({ timeout: 30000 });

    // ---- A5: applied revision first, earlier conclusion in collapsed history --------------------------------------
    const openSection = async (key) => { const sec = page.locator(`[data-mr-section="${key}"]`); if (!(await sec.locator('.mr-sec-body').count())) await sec.locator('.mr-sec-toggle').click(); await sec.locator('.mr-sec-body').waitFor({ timeout: 10000 }); };
    await openSection('products_pricing');
    const card = page.locator('[data-mr-finding="products_pricing/pricing.claim"]');
    await card.waitFor({ timeout: 15000 });
    const primary = (await card.locator(':scope > div').nth(1).innerText()).trim();
    const badge = await card.locator('[data-mr-revision]').getAttribute('data-mr-revision');
    const claimNow = await card.getAttribute('data-mr-claim');
    const hist = card.locator('details').first();
    const histClosed = !(await hist.evaluate((d) => d.open));
    await hist.locator('summary').click();
    await page.waitForTimeout(800);
    const histText = await hist.innerText();
    const withdrawnListed = await page.locator('[data-mr-finding="market_trends/trend.old"]').count();
    await card.scrollIntoViewIfNeeded();
    await card.screenshot({ path: path.join(outDir, 'A5-applied-revision-first.png') });
    pass('A5_applied_revision_is_primary_history_collapsed',
      /^Giả định: giá balo laptop quanh 450\.000 đ/.test(primary) && badge === '2' && claimNow === 'assumption' && histClosed
        && /Giá balo laptop phổ biến 450\.000 đ\./.test(histText) && /Không có nguồn giá/.test(histText) && withdrawnListed === 0,
      { primary, badge, claimNow, histClosed, histHasOriginal: /phổ biến 450\.000/.test(histText), withdrawnListed, finding_id: pricingId });

    // ---- A6: one approval, downstream scope stated, gaps visible without acknowledgement ---------------------------
    const decision = page.locator('[data-mr-decision="1"]');
    await decision.scrollIntoViewIfNeeded();
    const downstream = (await page.locator('[data-mr-downstream="1"]').innerText()).trim();
    const ackUi = await page.locator('[data-mr-gaps], [data-mr-act="ack-all-select"], [data-mr-act="ack"]').count();
    const approveBtn = page.locator('[data-mr-act="approve"]');
    const disabledBefore = await approveBtn.isDisabled();
    await decision.screenshot({ path: path.join(outDir, 'A6a-one-time-approval.png') });
    await page.locator('[data-mr-approve-confirm="1"] input').check();
    const enabledAfterConfirm = !(await approveBtn.isDisabled());
    await approveBtn.click();
    await page.locator('[data-mr-approved]').waitFor({ timeout: 20000 });
    const snapRef = await page.locator('[data-mr-approved]').getAttribute('data-mr-approved');
    const approvals = fake.state.sessions.find((x) => x.ref === ref).decisions.filter((d) => d.decision === 'approve').length;
    await page.screenshot({ path: path.join(outDir, 'A6b-approved.png') });
    pass('A6a_single_explicit_approval_without_gap_ack',
      /3 dữ kiện|1 dữ kiện/.test(downstream) && /thiếu bằng chứng/.test(downstream) && /1 đã rút/.test(downstream) && ackUi === 0 && disabledBefore && enabledAfterConfirm && /^mrsn_/.test(snapRef || '') && approvals === 1,
      { downstream, ackUi, disabledBefore, enabledAfterConfirm, snapRef, approvals });

    // Downstream (what Website Direction / Master Strategy read): the analysis compact of the approved snapshot.
    const compact = (await wf('snapshot', 'GET', { format: 'compact' })).snapshot;
    const all = Object.values(compact.sections).flatMap((x) => x.findings);
    const types = [...new Set(all.map((x) => x.claim_type))].sort();
    const keys = all.map((x) => x.key);
    const pricing = all.find((x) => x.key === 'pricing.claim');
    pass('A6b_downstream_excludes_missing_and_withdrawn',
      types.join() === 'assumption,inference,verified_fact' && !keys.includes('trend.old') && !keys.includes('demand.market-size') && !keys.includes('competitor.unknown')
        && pricing && pricing.claim_type === 'assumption' && /^Giả định:/.test(pricing.statement)
        && compact.evidence_gaps.count === 2 && compact.analytical_input.excluded.join() === 'missing_evidence,withdrawn',
      { types, findings: keys, evidence_gaps: compact.evidence_gaps.count, excluded: compact.analytical_input.excluded });

    // Never modify an approved snapshot: a later apply-audit is refused (session no longer in review), hash unchanged.
    const snap = fake.state.snapshots.find((x) => x.ref === snapRef);
    const hashBefore = snap.hash; const contentBefore = JSON.stringify(snap.content);
    let refused = null;
    try { await wf('apply-audit', 'POST', { session_ref: ref, finding: 'search_intent/intent.commercial', expected_revision: 1, verdict: 'withdrawn' }); } catch (e) { refused = e.message; }
    pass('A6c_approved_snapshot_immutable', !!refused && /409/.test(refused) && snap.hash === hashBefore && JSON.stringify(snap.content) === contentBefore, { refused: refused && refused.slice(0, 120) });

    pass('A9_no_renderer_errors', errors.filter((e) => !/^planning\.legacy_nav\.bootstrap_failed/.test(e)).length === 0, { errors: errors.slice(0, 5) });
  } catch (e) {
    R.error = String(e && e.stack || e);
    console.log('ERROR', R.error);
    if (page) await page.screenshot({ path: path.join(outDir, 'A-error.png') }).catch(() => {});
  } finally {
    R.finished_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'market-research-acceptance-e2e.json'), JSON.stringify(R, null, 2));
    if (app) await app.close().catch(() => {});
    server.close();
    const failed = Object.entries(R.scenarios).filter(([, v]) => v.result !== 'PASS').map(([k]) => k);
    console.log(R.error ? 'RESULT: ERROR' : failed.length ? `RESULT: FAIL ${failed.join(',')}` : `RESULT: PASS ${Object.keys(R.scenarios).length}/${Object.keys(R.scenarios).length}`);
    process.exit(R.error || failed.length ? 1 : 0);
  }
})();
