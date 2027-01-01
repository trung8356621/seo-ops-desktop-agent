'use strict';
/*
 * Review decisions kept on SEO-OPS and the number warning, in real Electron against the local fake server.
 * 0 AI, 0 paid search, 0 production calls.
 *
 * D1 a skip made on this computer earlier is offered for upload; nothing is sent before the click
 * D2 one click uploads it, the offer disappears, the server has it
 * D3 a decision another computer made shows here; reopening it reaches the server
 * D4 figures without a source are a warning with their own list; the report can still be approved
 * E1 an opened revision without changes: no task, no dot, "đang chỉnh sửa", nothing to approve
 * E2 one finding changes: the task and the notice count that one, not the whole report
 * E3 a revision is closed only by the user, after a second click; the approved report stays
 *
 * Usage: node test/e2e/electron-market-research-decisions-e2e.js <outDir>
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
  const server = await start(0, { log: [], marketResearch: { singleVersion: true, decisions: true } });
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
    const session = fake.state.sessions.find((x) => x.ref === ref);
    const mine = 'competitors/competitor.unknown';
    const theirs = 'market_demand/' + (await wf('session', 'GET', { session_ref: ref })).result.sections.market_demand.findings.find((x) => x.claim_type === 'missing_evidence').key;
    session.number_warnings = [{ finding: 'products_pricing/pricing.claim', numbers: ['450.000'] }];
    session.review_log = [{ finding: theirs, decision: 'skip', revision: 1, at: new Date().toISOString(), reason: 'Máy khác', evidence_refs: [] }];
    const audits = path.join(userData, 'market-research', 'audits');
    fs.mkdirSync(audits, { recursive: true });
    fs.writeFileSync(path.join(audits, `${ref}.json`), JSON.stringify({ session_ref: ref, queue: [], audits: [], batches: [], skips: { [mine]: { finding: mine, at: '2026-12-20T03:00:00.000Z', evidence_refs: [], revision: 1 } } }));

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
    await page.locator('[data-p2-overview] [data-ov-cell="market_research"]').first().click({ timeout: 30000 });
    await page.locator('[data-p2-module="market-research"]').waitFor({ timeout: 20000 });
    const home = async () => { while (!(await page.locator('[data-rs-screen="overview"]').count())) { await page.locator('[data-ik-back]').click(); await page.waitForTimeout(200); } };
    await home();
    const offer = page.locator('[data-p2-action="research-decisions-upload"]');
    await offer.waitFor({ timeout: 20000 });
    pass('D1_offered_not_sent', /1 quyết định chỉ có trên máy này/.test(await offer.innerText()) && session.review_log.length === 1);
    await page.screenshot({ path: path.join(outDir, 'D1-offer.png') });

    await page.locator('[data-p2-primary="decisions-upload"]').click();
    await offer.waitFor({ state: 'detached', timeout: 20000 });
    const up = session.review_log.find((d) => d.finding === mine);
    pass('D2_uploaded_once', !!up && up.imported === true && session.review_log.length === 2, { up });

    await page.locator('[data-p2-primary="research-approve"]').click();
    const warnText = await page.locator('[data-p2-action="research-number-warnings"]').innerText();
    await page.locator('[data-p2-secondary="number-warnings"]').click();
    const rows = page.locator('[data-p2-rows] [data-p2-row]');
    await rows.first().waitFor({ timeout: 10000 });
    const n = await rows.count();
    await rows.first().click();
    const flagged = await page.locator('[data-p2-kv="number-warning"]').innerText();
    await page.screenshot({ path: path.join(outDir, 'D4-finding-number-warning.png') });
    pass('D4_numbers_are_a_warning', /1 phát hiện có số/.test(warnText) && n === 1 && /450\.000/.test(flagged) && (await wf('session', 'GET', { session_ref: ref })).actions.can_approve !== false, { n, flagged });

    await home();
    await page.locator('[data-p2-claim="missing_evidence"]').first().click();
    await page.locator(`[data-p2-row="${theirs}"], [data-p2-rows] [data-p2-row]`).first().click();
    const reopen = page.locator('[data-p2-finding-act="reopen"]');
    await reopen.waitFor({ timeout: 10000 });
    await page.screenshot({ path: path.join(outDir, 'D3-skipped-by-another-computer.png') });
    await reopen.click();
    await page.locator('[data-p2-notice="finding-act"]').waitFor({ timeout: 10000 });
    pass('D3_shared_and_reopened', session.review_log.at(-1).decision === 'reopen' && (await reopen.count()) === 0, { last: session.review_log.at(-1).finding });

    // ---- A revision opened from the approved report --------------------------------------------------------------
    const waiting = await wf('session', 'GET', { session_ref: ref });
    const snapRef = (await wf('approve', 'POST', { session_ref: ref, draft_hash: waiting.actions.draft_hash })).snapshot.snapshot_ref;
    const draftRef = (await wf('revise', 'POST', { snapshot_ref: snapRef })).session.session_ref;
    const show = async (tab) => {
      await page.reload();
      await page.locator('[data-nav="prepare"]').click({ timeout: 30000 });
      await page.locator('[data-prepare-tab="overview"]').click({ timeout: 30000 });
      await page.locator('[data-p2-research-state="approved"]').waitFor({ timeout: 30000 });
      const o = { tasks: await page.locator('[data-p2-task="research-review"]').allInnerTexts(), card: await page.locator('[data-p2-card="data-state"]').innerText() };
      await page.screenshot({ path: path.join(outDir, `${tab}-overview.png`) });
      await page.locator('[data-prepare-tab="settings"]').click();
      await page.locator('[data-prepare-step="market-research"]').click();
      await page.locator('[data-rs-screen="overview"] [data-ik-notice]').first().waitFor({ timeout: 20000 });
      o.dot = await page.locator('[data-prepare-step="market-research"] .p2-dot').count();
      o.notice = await page.locator('[data-rs-screen="overview"] [data-ik-notice]').first().innerText();
      o.role = await page.locator('[data-rs-role]').getAttribute('data-rs-role');
      await page.screenshot({ path: path.join(outDir, `${tab}-research.png`) });
      return o;
    };
    const idle = await show('E1');
    await page.locator('[data-p2-go="research-history"]').first().click();
    const row = await page.locator(`[data-p2-tr="${draftRef}"]`).innerText({ timeout: 10000 });
    await page.screenshot({ path: path.join(outDir, 'E1-history.png') });
    pass('E1_untouched_revision_is_not_a_task', !idle.tasks.length && idle.dot === 0 && /chưa có gì cần duyệt/.test(idle.notice) && /bản sửa đang mở, chưa thay đổi gì/.test(idle.card) && idle.role === 'used' && /Đang chỉnh sửa/.test(row), { ...idle, row });

    const f = (await wf('session', 'GET', { session_ref: draftRef })).result.sections.customer_segments.findings[0];
    await wf('apply-audit', 'POST', { session_ref: draftRef, finding: `customer_segments/${f.key}`, finding_id: f.id, expected_revision: f.revision, verdict: 'withdrawn', objection: 'Không đúng.', reasoning: 'Không có căn cứ.' });
    const one = await show('E2');
    pass('E2_only_changed_findings_are_counted', one.tasks.length === 1 && /1 phát hiện thay đổi/.test(one.tasks[0]) && one.dot === 1 && /1 phát hiện thay đổi, chờ bạn duyệt/.test(one.notice), one);
    await page.locator('[data-p2-primary="research-approve"]').click();
    await page.locator('[data-rs-screen="review"]').waitFor({ timeout: 10000 });
    await page.screenshot({ path: path.join(outDir, 'E2-approve.png') });

    await wf('cancel', 'POST', { session_ref: draftRef });
    const next = (await wf('revise', 'POST', { snapshot_ref: snapRef })).session.session_ref;
    await show('E3');
    await page.locator('[data-rs-act="draft-close"]').click();
    const state = () => fake.state.sessions.find((x) => x.ref === next).status;
    const asked = state();
    await page.screenshot({ path: path.join(outDir, 'E3-ask.png') });
    await page.locator('[data-rs-act="draft-close-yes"]').click();
    await page.locator('[data-ik-notice="editing"]').waitFor({ state: 'detached', timeout: 20000 });
    await page.screenshot({ path: path.join(outDir, 'E3-closed.png') });
    pass('E3_closed_only_by_the_user', asked === 'review' && state() === 'cancelled' && fake.state.snapshots.length === 1 && !fake.state.snapshots[0].superseded_at && (await page.locator('[data-rs-role="used"]').count()) === 1, { asked, after: state() });
  } catch (e) {
    R.error = String(e && e.stack || e);
    console.log('ERROR', R.error);
    if (page) await page.screenshot({ path: path.join(outDir, 'D-error.png') }).catch(() => {});
  } finally {
    R.finished_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'market-research-decisions-e2e.json'), JSON.stringify(R, null, 2));
    if (app) await app.close().catch(() => {});
    server.close();
    const failed = Object.entries(R.scenarios).filter(([, v]) => v.result !== 'PASS').map(([k]) => k);
    console.log(R.error ? 'RESULT: ERROR' : failed.length ? `RESULT: FAIL ${failed.join(',')}` : `RESULT: PASS ${Object.keys(R.scenarios).length}/${Object.keys(R.scenarios).length}`);
    process.exit(R.error || failed.length ? 1 : 0);
  }
})();
