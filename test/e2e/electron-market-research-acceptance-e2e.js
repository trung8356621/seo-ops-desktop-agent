'use strict';
/*
 * What an approved research report holds and what reads it, on the research screens of Prepare: real Electron against the
 * local fake SEO-OPS server (single-version mode). 0 AI, 0 paid search, 0 production calls.
 *
 * A5 An applied re-audit is the content of the finding; the earlier conclusion and the objection are in its history.
 *    A withdrawn finding is only under "Không dùng nữa".
 * A6 One approval, without acknowledging gaps one by one. Website Direction and the strategy receive facts, inferences and
 *    assumptions with their kind, never missing evidence or withdrawn findings. The approved snapshot never changes.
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
    await page.locator('[data-prepare-v2="1"]').waitFor({ timeout: 30000 });
    const go = async (screen, params = {}) => { await page.evaluate((d) => window.dispatchEvent(new CustomEvent('prepare:go', { detail: d })), { module: 'market-research', screen, params }); };

    // ---- A5: the applied revision is the finding; the earlier conclusion is in the history -------------------------
    const PRICE = 'products_pricing/pricing.claim';
    await go('list');
    await page.locator(`[data-p2-row="${PRICE}"]`).click({ timeout: 20000 });
    const panel = page.locator(`[data-rs-panel="${PRICE}"]`);
    await panel.waitFor({ timeout: 15000 });
    const now = await panel.innerText();
    const hist = page.locator(`[data-p2-finding-history="${PRICE}"]`);
    if (await hist.getAttribute('open') === null) await hist.locator('summary').first().click();
    await hist.locator('[data-p2-history-rev="2"]').waitFor({ timeout: 10000 });
    const histText = await hist.innerText();
    await page.screenshot({ path: path.join(outDir, 'A5-applied-revision.png') });
    const listed = await page.locator('[data-p2-row="market_trends/trend.old"]').count();
    await page.locator('[data-rs-filter="opinion"]').selectOption('withdrawn');
    await page.locator('[data-p2-row="market_trends/trend.old"]').waitFor({ timeout: 10000 });
    pass('A5_applied_revision_is_the_finding', /quanh 450\.000 đ/.test(now) && /Giả định/.test(now) && /phổ biến 450\.000 đ/.test(histText) && /Không có nguồn giá/.test(histText) && listed === 0, { listed, history: histText.slice(0, 300), finding_id: pricingId });

    // ---- A6: one approval, gaps stated, no acknowledgement ---------------------------------------------------------
    await go('approve');
    const approveBtn = page.locator('[data-p2-primary="approve"]');
    await approveBtn.waitFor({ timeout: 20000 });
    const asked = (await page.locator('[data-rs-screen="review"]').innerText()).trim();
    await page.screenshot({ path: path.join(outDir, 'A6a-approval.png') });
    await approveBtn.click();
    for (let i = 0; i < 60 && !fake.state.snapshots.length; i += 1) await page.waitForTimeout(250);
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(outDir, 'A6b-approved.png') });
    const row = fake.state.sessions.find((x) => x.ref === ref);
    const approvals = row.decisions.filter((d) => d.decision === 'approve').length;
    const snapRef = fake.state.snapshots.length === 1 ? fake.state.snapshots[0].ref : null;
    pass('A6a_one_approval_without_gap_ack', /thiếu bằng chứng/i.test(asked) && /^mrsn_/.test(snapRef || '') && approvals === 1 && row.status === 'approved' && !fake.state.calls.some((c) => c.action === 'acknowledge-gaps'), { asked: asked.slice(0, 400), snapRef, approvals });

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
