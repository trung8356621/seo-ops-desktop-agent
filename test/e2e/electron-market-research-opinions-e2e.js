'use strict';
/*
 * Opinions kept on SEO-OPS and the way back for a withdrawn finding, in real Electron against the local fake server.
 * 0 AI, 0 paid search, 0 production calls.
 *
 * O1 an opinion another computer wrote shows with its author; the texts say where it is stored
 * O2 another computer edits it while the form is open: nothing is overwritten, the new text is shown, what was typed stays
 * O3 the approval names the open opinions and is not blocked by them
 * O4 opinions written on this computer before are offered for upload; nothing is sent before the click
 * O5 a finding taken out says who and why, and comes back with its text after a reason
 * O6 an older server: the opinion stays on this computer and the screen says so, no upload, no way back offered
 * O7 on the approved report an opinion can be written; the report does not change
 *
 * Usage: node test/e2e/electron-market-research-opinions-e2e.js <outDir>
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
  const gap = (key, what, capability) => ({ key, statement: `Chưa có bằng chứng: ${what}.`, claim_type: 'missing_evidence', confidence: 'low', evidence_refs: [], missing: { what, why: 'Chưa có nguồn', how_to_obtain: `Kết nối ${capability}`, capability } });
  const sections = {
    market_demand: { findings: [f('demand.gsc', 'Website site5.test có 412 truy vấn riêng biệt trong 90 ngày theo GSC.', 'verified_fact', ['SYS-GSC-5'], { site_ids: [5] })] },
    search_intent: { findings: [f('intent.commercial', 'Có khả năng ý định mua hàng chiếm ưu thế trong truy vấn balo laptop.', 'inference')] },
    competitors: { findings: [gap('competitor.unknown', 'danh sách đối thủ', 'serp_snapshot')] },
    products_pricing: { findings: [f('pricing.claim', 'Giá balo laptop phổ biến ở mức trung bình.', 'inference', ['SYS-WEB-5'])] },
    customer_segments: { findings: [f('segment.assumed', 'Giả định: khách mua lẻ trực tuyến là nhóm chính.', 'assumption', [])] },
    market_trends: { findings: [f('trend.old', 'Nhu cầu ổn định theo GSC 6 tháng.', 'inference', ['SYS-GSC-7'], { site_ids: [7] })] },
    seasonality: { findings: [f('season.school', 'Có khả năng nhu cầu tăng trước mùa tựu trường.', 'inference')] },
    content_gaps: { findings: [f('gap.coverage', 'Có khả năng site7.test thiếu nội dung balo laptop.', 'inference', ['SYS-GSC-7'], { site_ids: [7] })] },
    opportunities: { findings: [f('opportunity.laptop', 'Có khả năng nên ưu tiên cụm balo laptop.', 'inference', ['market_demand/demand.gsc'])] },
    business_implications: { findings: [f('implication.priority', 'Nhận định: ưu tiên nội dung có bằng chứng.', 'inference', ['opportunities/opportunity.laptop'])] },
  };
  return { contract: C.CONTRACTS.output, session_ref: sessionRef, research_date: today, language: 'vi', summary: 'Kết quả tổng hợp (SYNTHETIC).', sections, sources: [], capabilities_used: ['gsc'], capabilities_missing: ['serp_snapshot'] };
}

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'mr-opinions-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const R = { started_at: new Date().toISOString(), server: 'fake SEO-OPS (SYNTHETIC)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 900)); };
  const errors = [];
  let app; let page; let server;

  /** One computer with a report in review. `local` = opinions already in its own file. */
  async function computer(opinions, local = []) {
    server = await start(0, { log: [], marketResearch: { singleVersion: true, decisions: true, opinions } });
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
    const ref = (await wf('start', 'POST', { site_id: 5, language: 'vi', capabilities: [] })).session.session_ref;
    const claim = await wf('claim', 'POST', { session_ref: ref, capability_probe: [] });
    await wf('submit', 'POST', { session_ref: ref, lease_token: claim.lease_token, output: output(ref) });
    await wf('session', 'GET', { session_ref: ref });
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-mro-'));
    const at = new Date(Date.now() + 1000).toISOString();
    const audits = path.join(userData, 'market-research', 'audits');
    fs.mkdirSync(audits, { recursive: true });
    fs.writeFileSync(path.join(audits, `${ref}.json`), JSON.stringify({ session_ref: ref, audits: [], batches: [], skips: {}, queue: local.map((x, i) => ({ id: `aq_00000000000${i}`, context_ids: [], created_at: at, updated_at: at, ...x })) }));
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
    await page.locator('[data-p2-overview] [data-ov-cell="market_research"]').first().click({ timeout: 30000 });
    await page.locator('[data-p2-module="market-research"]').waitFor({ timeout: 20000 });
    return { fake, wf, ref, session: () => fake.state.sessions.find((x) => x.ref === ref), sent: () => fake.state.calls.filter((c) => c.action === 'opinion').length };
  }
  const closeAll = async () => { if (app) await app.close().catch(() => {}); if (server) server.close(); app = null; server = null; };
  const shot = (n) => page.screenshot({ path: path.join(outDir, `${n}.png`) });
  const home = async () => { await page.locator('[data-rs-screen]').first().waitFor({ timeout: 20000 }); while (!(await page.locator('[data-rs-screen="overview"]').count())) { await page.locator('[data-ik-back]').first().click(); await page.waitForTimeout(200); } };
  const openFinding = async (uid) => {
    await home();
    await page.locator('[data-p2-go="findings-all"]').click();
    await page.locator(`[data-p2-row="${uid}"]`).click({ timeout: 10000 });
    await page.locator(`[data-rs-panel="${uid}"]`).waitFor({ timeout: 10000 });
  };
  const panel = () => page.locator('[data-rs-opinion]');
  const K = { price: 'products_pricing/pricing.claim', intent: 'search_intent/intent.commercial', trend: 'market_trends/trend.old', season: 'seasonality/season.school', gsc: 'market_demand/demand.gsc', opp: 'opportunities/opportunity.laptop' };

  try {
    const c = await computer(true, [{ finding: K.season, objection: 'Ý kiến cũ viết trên máy này trước khi có chỗ lưu chung.' }]);
    const other = async (finding, text, o = null) => (await c.wf('opinion', 'POST', { session_ref: c.ref, op: 'save', finding, expected_revision: 1, text, contexts: [], ...(o ? { opinion_ref: o.opinion_ref, expected_version: o.version } : {}) })).opinion;

    // ---- O4: the offer stands on the overview, nothing is sent by opening it
    await home();
    const offer = page.locator('[data-p2-action="research-opinions-upload"]');
    await offer.waitFor({ timeout: 20000 });
    const offerText = await offer.innerText();
    await shot('O4-offer');
    const before = c.sent();
    await page.locator('[data-p2-primary="opinions-upload"]').click();
    await offer.waitFor({ state: 'detached', timeout: 20000 });
    const up = c.session().opinions[K.season];
    pass('O4_upload_only_on_request', before === 0 && /1 ý kiến phản biện chỉ có trên máy này/.test(offerText) && up && up.imported === true && c.sent() === 1, { offerText, imported: up && up.imported });

    // ---- O1 + O2
    const first = await other(K.price, 'Mức giá này chưa tính hàng đặt may số lượng lớn.');
    await page.reload();
    await page.locator('[data-nav="prepare"]').click({ timeout: 30000 });
    await page.locator('[data-prepare-tab="settings"]').click({ timeout: 30000 });
    await page.locator('[data-prepare-step="market-research"]').click();
    await page.locator('[data-rs-screen]').first().waitFor({ timeout: 20000 });
    await openFinding(K.price);
    await page.locator('[data-rs-objection="saved"]').waitFor({ timeout: 10000 });
    const t1 = await panel().innerText();
    await shot('O1-shared-opinion');
    pass('O1_shown_with_author', /đặt may số lượng lớn/.test(t1) && /Quản lý thử ghi/.test(t1) && /lưu trên SEO-OPS/.test(t1) && !/máy này/.test(t1), { t1 });

    await page.locator('[data-rs-act="object-edit"]').click();
    await page.locator('[data-rs-form="object"] [data-rs-form-text]').fill('Tôi sửa lại: cần tách giá bán lẻ và giá đặt may.');
    const second = await other(K.price, 'Máy khác vừa sửa: thêm giá theo chất liệu.', first);
    await page.locator('[data-rs-act="object-save"]').click();
    await page.locator('[data-rs-newer]').waitFor({ timeout: 10000 });
    const kept = await page.locator('[data-rs-form="object"] [data-rs-form-text]').inputValue();
    const shownNew = await page.locator('[data-rs-newer]').innerText();
    const untouched = c.session().opinions[K.price].version === second.version;
    await shot('O2-edited-elsewhere');
    await page.locator('[data-rs-act="object-save"]').click();
    await page.locator('[data-rs-form="object"]').waitFor({ state: 'detached', timeout: 10000 });
    const last = c.session().opinions[K.price];
    pass('O2_never_overwrites_unseen_text', untouched && /tách giá bán lẻ/.test(kept) && /thêm giá theo chất liệu/.test(shownNew) && last.version === second.version + 1 && /tách giá bán lẻ/.test(last.text), { kept, shownNew, version: last.version });

    // ---- O5
    await openFinding(K.gsc);
    await page.locator('[data-rs-act="reject"]').click();
    const hint = await page.locator('[data-rs-form="reject"]').innerText();
    await page.locator('[data-rs-form="reject"] [data-rs-form-text]').fill('Số liệu đã cũ, không dùng nữa.');
    await page.locator('[data-rs-act="reject-save"]').click();
    await page.locator('[data-rs-withdrawn="1"]').waitFor({ timeout: 10000 });
    const gone = await page.locator('[data-rs-restore="1"]').innerText();
    await shot('O5-withdrawn');
    await page.locator('[data-rs-act="restore"]').click();
    const early = await page.locator('[data-rs-act="restore-save"]').isDisabled();
    await page.locator('[data-rs-form="restore"] [data-rs-form-text]').fill('Đã đối chiếu lại, số liệu vẫn đúng.');
    await shot('O5-restore-form');
    await page.locator('[data-rs-act="restore-save"]').click();
    await page.locator('[data-rs-withdrawn="1"]').waitFor({ state: 'detached', timeout: 10000 });
    if (!(await page.locator(`[data-p2-finding-history="${K.gsc}"][open]`).count())) await page.locator(`[data-p2-finding-history="${K.gsc}"] summary`).click();
    await page.locator('[data-p2-history-rev="3"]').first().waitFor({ timeout: 10000 });
    const history = await page.locator(`[data-p2-finding-history="${K.gsc}"]`).innerText();
    await shot('O5-restored');
    const rv = c.session().revs[K.gsc];
    pass('O5_back_with_reason', early && /đưa trở lại được/.test(hint) && /Người duyệt quyết định không dùng/.test(gone) && /Số liệu đã cũ/.test(gone) && rv.status === 'active' && rv.revision === 3 && /Đưa trở lại báo cáo/.test(history) && /Bạn quyết định không dùng/.test(history), { gone, history });

    // ---- O3
    await home();
    await page.locator('[data-p2-primary="research-approve"]').click();
    const warn = page.locator('[data-p2-action="research-open-opinions"]');
    await warn.waitFor({ timeout: 10000 });
    const warnText = await warn.innerText();
    await shot('O3-approval');
    await page.locator('[data-rs-act="open-objected"]').click();
    await page.locator('[data-p2-rows] [data-p2-row]').first().waitFor({ timeout: 10000 });
    const listed = await page.locator('[data-p2-rows] [data-p2-row]').count();
    await page.locator('[data-ik-back]').first().click();
    const approve = page.locator('[data-p2-primary="approve"]');
    await approve.waitFor({ timeout: 10000 });
    const enabled = await approve.isEnabled();
    await approve.click();
    await page.locator('[data-rs-role="used"]').waitFor({ timeout: 20000 });
    pass('O3_warns_and_never_blocks', /2 phát hiện đang có ý kiến chưa xử lý/.test(warnText) && /không chặn duyệt/.test(warnText) && listed === 2 && enabled && c.session().status === 'approved', { warnText, listed });

    // ---- O7
    const doc = JSON.stringify(c.fake.state.snapshots[0].content);
    await openFinding(K.trend);
    await page.locator('[data-rs-act="object"]').click();
    await page.locator('[data-rs-form="object"] [data-rs-form-text]').fill('Cần xem lại xu hướng của quý gần nhất.');
    await page.locator('[data-rs-act="object-save"]').click();
    await page.locator('[data-rs-objection="saved"]').waitFor({ timeout: 10000 });
    await shot('O7-approved-report');
    pass('O7_approved_report_unchanged', JSON.stringify(c.fake.state.snapshots[0].content) === doc && !!c.session().opinions[K.trend] && c.fake.state.sessions.length === 1, { text: await panel().innerText() });
    await closeAll();

    // ---- O6
    const old = await computer(false);
    await openFinding(K.price);
    await page.locator('[data-rs-act="object"]').click();
    await page.locator('[data-rs-form="object"] [data-rs-form-text]').fill('Ý kiến ghi khi máy chủ còn là bản cũ.');
    await page.locator('[data-rs-act="object-save"]').click();
    await page.locator('[data-rs-objection="saved"]').waitFor({ timeout: 10000 });
    const t6 = await panel().innerText();
    await page.locator('[data-rs-act="reject"]').click();
    const hint6 = await page.locator('[data-rs-form="reject"]').innerText();
    await shot('O6-older-server');
    await home();
    pass('O6_older_server_as_before', /lưu trên máy này/.test(t6) && /máy khác chưa thấy/.test(t6) && /chưa có nút đưa trở lại/.test(hint6) && old.sent() === 0 && (await page.locator('[data-p2-action="research-opinions-upload"]').count()) === 0, { t6 });
    // The fake server has no Planning workflow; that message is not about this screen.
    const mine = errors.filter((x) => !/planning\.legacy_nav/.test(x));
    pass('no_console_errors', mine.length === 0, { errors: mine.slice(0, 5) });
  } catch (e) {
    R.error = String((e && e.stack) || e);
    console.log('ERROR', R.error);
    if (page) await shot('O-error').catch(() => {});
  } finally {
    R.finished_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'market-research-opinions-e2e.json'), JSON.stringify(R, null, 2));
    await closeAll();
    const failed = Object.entries(R.scenarios).filter(([, v]) => v.result !== 'PASS').map(([k]) => k);
    console.log(R.error ? 'RESULT: ERROR' : failed.length ? `RESULT: FAIL ${failed.join(',')}` : `RESULT: PASS ${Object.keys(R.scenarios).length}/${Object.keys(R.scenarios).length}`);
    process.exit(R.error || failed.length ? 1 : 0);
  }
})();
