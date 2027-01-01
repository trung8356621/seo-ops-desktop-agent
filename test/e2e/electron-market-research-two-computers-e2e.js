'use strict';
/*
 * Two computers on one report: two real Electron apps, two Managers, one REAL SEO-OPS (client + addons) on throwaway
 * PostgreSQL databases (idea-run-backend.js). Synthetic data, the mock agent, no model, no web, no production.
 *
 * W1 an opinion written on A shows on B with the name of its author
 * W2 B changed it while A was typing: A is refused, sees the new text, keeps what was typed, then saves on top of it
 * W3 both save a first opinion at the same moment: exactly one is stored, the other person is told
 * W4 the Agent of A never changes a finding with an opinion, also not one B wrote after the Agent had read the report
 * W5 A takes a finding out, B sees who and why and brings it back; A sees it again with its whole history
 * W6 the approval on B warns of the open opinions and is not blocked; the browser shows the same warning (when asked for)
 * W7 an opinion on the approved report leaves the report as it is, byte for byte
 *
 * Usage: IR_PHP=… IR_CORE_DB=…_test IR_SEO_DB=…_test node test/e2e/electron-market-research-two-computers-e2e.js <ui dir> [outDir]
 *   TWO_HOLD=<file>: before W6 the address and the session are written there and the test waits until the file is gone.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const backend = require('./idea-run-backend');

const INDEX = path.join(path.resolve(process.argv[2]), 'index.html');
const outDir = path.resolve(process.argv[3] || path.join(os.tmpdir(), 'mr-two-computers'));
fs.mkdirSync(outDir, { recursive: true });
const MOCK = path.join(__dirname, '..', 'fixtures', 'mock-research-agent.js');
const VALID = path.join(__dirname, '..', '..', '..', 'addons', 'content-projects', 'tests', 'Fixtures', 'market-research', 'agent-output.valid.json');
const K = { price: 'products_pricing/mid-price-band', season: 'seasonality/back-to-school-peak', intent: 'search_intent/commercial-investigation', parents: 'customer_segments/parents-primary', market: 'competitors/marketplace-dominance', trend: 'market_trends/lightweight-materials' };

(async () => {
  const R = { started_at: new Date().toISOString(), server: 'real SEO-OPS on PostgreSQL (synthetic data)', ui: INDEX, scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 1200)); };
  const until = async (fn, what, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timeout: ${what}`); await new Promise((r) => setTimeout(r, 300)); } };
  const errors = []; const apps = [];
  let server;

  async function computer(name, key, ref) {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), `nm-ud-two-${name}-`));
    const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData, DESKTOP_AGENT_MR_MOCK_AGENT: MOCK, DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1', MOCK_QUALITY_ANSWERS: answers } });
    apps.push(app);
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].loadFile(f).catch(() => {}), INDEX);
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: ${e && e.message}`));
    await page.setViewportSize({ width: 1440, height: 1000 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(server.url);
    await page.locator('.settings input[type=password]').first().fill(key);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 60000 });
    const mr = (fn, ...args) => page.evaluate(([f, a]) => window.agent.marketResearch[f](...a), [fn, args]);
    const open = async () => {
      await page.reload();
      await page.locator('[data-nav="prepare"]').click({ timeout: 30000 });
      await page.locator('[data-prepare-tab="settings"]').click({ timeout: 60000 });
      await page.locator('[data-prepare-step="market-research"]').click();
      await page.locator('[data-rs-screen]').first().waitFor({ timeout: 60000 });
    };
    const home = async () => { await page.locator('[data-rs-screen]').first().waitFor({ timeout: 30000 }); while (!(await page.locator('[data-rs-screen="overview"]').count())) { await page.locator('[data-ik-back]').first().click(); await page.waitForTimeout(200); } };
    const finding = async (uid) => { await home(); await page.locator('[data-p2-go="findings-all"]').click({ timeout: 30000 }); await page.locator(`[data-p2-row="${uid}"]`).click({ timeout: 20000 }); await page.locator(`[data-rs-panel="${uid}"]`).waitFor({ timeout: 20000 }); };
    const write = async (text, button = 'object') => { await page.locator(`[data-rs-act="${button}"]`).click(); await page.locator('[data-rs-form="object"] [data-rs-form-text]').fill(text); };
    const save = () => page.locator('[data-rs-act="object-save"]').click();
    const saved = () => page.locator('[data-rs-objection="saved"]').waitFor({ timeout: 30000 });
    const session = async () => { const r = await mr('session', ref()); if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 300)); return r.data; };
    const at = async (uid) => { const s = await session(); const [sec, k] = uid.split('/'); return s.result.sections[sec].findings.find((f) => f.key === k) || null; };
    return { name, app, page, mr, open, home, finding, write, save, saved, session, at, panel: () => page.locator('[data-rs-opinion]').innerText(), shot: (n) => page.screenshot({ path: path.join(outDir, `${n}.png`) }) };
  }

  // What the Agent of this test wants to change: three findings people wrote an opinion on, and one nobody did.
  const answers = path.join(outDir, 'agent-answers.json');
  const change = (finding, ref, statement) => ({ finding, verdict: 'revised', revised_statement: statement, revised_claim_type: 'inference', revised_confidence: 'low', reasoning: 'MOCK: thu hẹp kết luận theo mẫu đã đọc.', evidence_refs: [ref], affects: [] });
  fs.writeFileSync(answers, JSON.stringify({ audits: [
    change(K.price, 'S4', 'Mẫu đã đọc cho thấy balo tiểu học có nhiều mức giá niêm yết.'), change(K.intent, 'S2', 'Trong mẫu đã đọc có truy vấn mang ý định so sánh.'),
    change(K.season, 'S3', 'Trong mẫu đã đọc, tìm kiếm tăng vào mùa tựu trường.'), change(K.trend, 'S1', 'Trong mẫu đã đọc có nhắc tới vật liệu nhẹ.'),
  ] }));

  let A; let B;
  try {
    await backend.db('seed', backend.SEED);
    const { keys } = await backend.db('research');
    server = await backend.start({ workers: 5, more: { EXTERNAL_AGENT_RUNS_ENABLED: 'false', QUEUE_CONNECTION: 'database', ...(process.env.TWO_HOLD ? { SESSION_DRIVER: 'database', APP_ENV: 'local' } : {}) } }); // jobs wait in a queue, as in production
    const wf = async (action, method, body = {}) => {
      const url = new URL(`${server.url}/api/v1/external-agent/manager/workflows/market-research/${action}`);
      if (method === 'GET') for (const [k, v] of Object.entries(body)) url.searchParams.set(k, v);
      const r = await fetch(url, { method, headers: { Authorization: `Bearer ${keys[0]}`, Accept: 'application/json', 'Content-Type': 'application/json', 'X-Site-Id': '1' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
      const t = await r.text();
      if (!r.ok) throw new Error(`${action} ${r.status} ${t.slice(0, 600)}`);
      return JSON.parse(t);
    };
    const ref = (await wf('start', 'POST', { site_id: 1, language: 'vi', capabilities: [] })).session.session_ref;
    const now = new Date().toISOString();
    const claim = await wf('claim', 'POST', { session_ref: ref, capability_probe: ['web_search', 'web_fetch', 'serp_snapshot', 'trend_tool'].map((c) => ({ capability: c, status: 'verified', checked_at: now, tool_id: `test.${c}`, evidence: 'synthetic' })) });
    const out = JSON.parse(fs.readFileSync(VALID, 'utf8').replaceAll('9101', '1').replaceAll('9102', '2').replaceAll('SYS-GSC-1', 'SYS-WEB-1'));
    Object.assign(out, { session_ref: ref, lease_token: claim.lease_token });
    Object.assign(out.sections.market_demand.findings[0], { statement: 'Website có các trang cho nhóm truy vấn balo học sinh.', data: null });
    out.capabilities_used = out.capabilities_used.filter((c) => c !== 'gsc');
    await wf('submit', 'POST', { session_ref: ref, lease_token: claim.lease_token, output: out });
    const rows = () => backend.db('research-rows');
    const opinionsOf = async (uid) => (await rows()).versions.filter((v) => `${v.section}/${v.finding_key}` === uid && /^opinion/.test(v.event));

    A = await computer('A', keys[0], () => ref);
    B = await computer('B', keys[1], () => ref);
    await A.open(); await B.open();

    // ---- W1
    await A.finding(K.price);
    await A.write('Khoảng giá này chưa tính hàng đặt may số lượng lớn.'); await A.save(); await A.saved();
    await B.open(); await B.finding(K.price); await B.saved();
    const w1 = await B.panel();
    await B.shot('W1-opinion-on-B');
    pass('W1_opinion_reaches_the_other_computer', /đặt may số lượng lớn/.test(w1) && /Owner \(giả\)/.test(w1) && /lưu trên SEO-OPS/.test(w1), { w1 });

    // ---- W2
    await A.write('Của A: tách giá bán lẻ và giá đặt may.', 'object-edit');
    await B.write('Của B: thêm giá theo chất liệu.', 'object-edit'); await B.save(); await B.page.locator('[data-rs-form="object"]').waitFor({ state: 'detached', timeout: 30000 });
    await A.save();
    await A.page.locator('[data-rs-newer]').waitFor({ timeout: 30000 });
    const kept = await A.page.locator('[data-rs-form="object"] [data-rs-form-text]').inputValue();
    const newer = await A.page.locator('[data-rs-newer]').innerText();
    const mid = (await A.session()).opinions?.find?.((o) => o.finding === K.price) || null;
    await A.shot('W2-newer-on-A');
    await A.save(); await A.page.locator('[data-rs-form="object"]').waitFor({ state: 'detached', timeout: 30000 });
    await B.open(); await B.finding(K.price); await B.saved();
    const w2 = await B.panel();
    pass('W2_refused_then_saved_on_top', /Của A/.test(kept) && /Của B/.test(newer) && /Quản lý Hai/.test(newer) && /Của A/.test(w2) && (await opinionsOf(K.price)).length === 3, { kept, newer, mid, events: (await opinionsOf(K.price)).length });

    // ---- W3: the two requests reach PHP together
    await A.finding(K.intent); await B.finding(K.intent);
    await A.write('A và B ghi cùng lúc: ý kiến của A.'); await B.write('A và B ghi cùng lúc: ý kiến của B.');
    await Promise.all([A.save(), B.save()]);
    const told = await until(async () => { const a = await A.page.locator('[data-rs-newer]').count(); const b = await B.page.locator('[data-rs-newer]').count(); return a + b ? [a, b] : null; }, 'one of them is told');
    await until(async () => (await A.page.locator('[data-rs-form="object"]').count()) + (await B.page.locator('[data-rs-form="object"]').count()) === 1, 'the other one is saved');
    const loser = told[0] ? A : B;
    await loser.shot('W3-same-moment');
    const stored = await opinionsOf(K.intent);
    await loser.page.locator('[data-rs-act="object-cancel"], [data-rs-act="cancel"]').first().click().catch(() => {});
    pass('W3_same_moment_one_wins', told[0] + told[1] === 1 && stored.length === 1, { told, loser: loser.name, stored: stored.length });

    // ---- W4: the finding B objects to while the Agent of A is already applying
    const before = { price: (await A.at(K.price)).statement, season: (await A.at(K.season)).statement };
    let late = null;
    server.first((line, body) => line.startsWith('POST') && line.includes('/market-research/') && body.includes('"decision_source":"auto"') && body.includes(K.season), async () => { late = await B.mr('queueObjection', ref, { finding: K.season, objection: 'B ghi khi Agent của A đang chạy: kiểm lại mùa cao điểm.' }); });
    const started = await A.mr('qualityRevise', ref, { providerId: 'opencode' });
    if (!started.ok) throw new Error(`qualityRevise ${JSON.stringify(started).slice(0, 400)}`);
    await until(async () => { const s = (await A.mr('auditState', ref)).data; return s && !s.running && s.audits.some((a) => a.kind === 'quality') ? s : null; }, 'the Agent ends', 90000);
    await A.page.waitForTimeout(500);
    const state = (await A.mr('auditState', ref)).data;
    const waits = state.audits.filter((a) => (a.exceptions || []).includes('user_opinion')).map((a) => a.finding);
    const auto = state.audits.filter((a) => a.applied && a.decision_source === 'auto').map((a) => a.finding);
    const after = { price: (await A.at(K.price)).statement, season: (await A.at(K.season)).statement };
    const withOpinion = [K.price, K.intent, K.season];
    pass('W4_agent_waits_for_a_person', late && late.ok && JSON.stringify(before) === JSON.stringify(after) && withOpinion.every((f) => waits.includes(f)) && auto.includes(K.trend) && !auto.some((f) => withOpinion.includes(f)), { late_opinion: late && late.ok, waits, auto, verdicts: state.audits.map((a) => `${a.finding}:${a.verdict}`) });
    await A.open(); await A.finding(K.season); await A.saved(); await A.shot('W4-agent-waits');

    // ---- W5
    const text5 = (await A.at(K.market)).statement;
    await A.finding(K.market);
    await A.page.locator('[data-rs-act="reject"]').click();
    await A.page.locator('[data-rs-form="reject"] [data-rs-form-text]').fill('Mẫu kết quả tìm kiếm quá nhỏ.');
    await A.page.locator('[data-rs-act="reject-save"]').click();
    await A.page.locator('[data-rs-withdrawn="1"]').waitFor({ timeout: 30000 });
    await B.open(); await B.home(); await B.page.locator('[data-p2-go="findings-all"]').click();
    await B.page.locator('[data-rs-filter="opinion"]').selectOption('withdrawn');
    await B.page.locator(`[data-p2-row="${K.market}"]`).click({ timeout: 20000 });
    await B.page.locator('[data-rs-restore="1"]').waitFor({ timeout: 20000 });
    const gone = await B.page.locator('[data-rs-restore="1"]').innerText();
    await B.shot('W5-withdrawn-on-B');
    await B.page.locator('[data-rs-act="restore"]').click();
    await B.page.locator('[data-rs-form="restore"] [data-rs-form-text]').fill('Đã xem thêm mẫu, kết luận vẫn đúng.');
    await B.page.locator('[data-rs-act="restore-save"]').click();
    await B.page.locator('[data-rs-withdrawn="1"]').waitFor({ state: 'detached', timeout: 30000 });
    await A.open(); const back = await A.at(K.market);
    const events = (await rows()).versions.filter((v) => `${v.section}/${v.finding_key}` === K.market);
    await A.finding(K.market);
    const h = A.page.locator(`[data-p2-finding-history="${K.market}"]`);
    if (await h.getAttribute('open') === null) await h.locator('summary').first().click();
    await h.locator('[data-p2-history-rev="3"]').waitFor({ timeout: 30000 }); const hist = await h.innerText(); await A.shot('W5-back-on-A');
    pass('W5_back_from_the_other_computer', /Owner \(giả\)/.test(gone) && /quá nhỏ/.test(gone) && back && back.statement === text5 && events.length >= 3 && events.at(-1).actor_id === 2 && /Quản lý Hai \(giả\)/.test(hist) && /Owner \(giả\)/.test(hist), { gone, hist, events: events.map((e) => `${e.revision}:${e.event}:${e.actor_id}`) });

    // ---- W6
    if (process.env.TWO_HOLD) { fs.writeFileSync(process.env.TWO_HOLD, JSON.stringify({ url: server.url, ref, snapshot: null })); await until(async () => !fs.existsSync(process.env.TWO_HOLD), 'the browser check', 60 * 60 * 1000); }
    await B.open(); await B.home();
    await B.page.locator('[data-p2-primary="research-approve"]').click({ timeout: 30000 });
    const warn = B.page.locator('[data-p2-action="research-open-opinions"]');
    await warn.waitFor({ timeout: 20000 });
    const warnText = await warn.innerText();
    await B.shot('W6-approval-on-B');
    for (const box of await B.page.locator('[data-rs-screen] input[type=checkbox]:not(:checked)').all()) await box.check().catch(() => {});
    const approve = B.page.locator('[data-p2-primary="approve"]');
    await until(() => approve.isEnabled(), 'approval is possible');
    await approve.click();
    await until(async () => (await rows()).sessions[0].status === 'approved', 'approved', 60000);
    pass('W6_warns_and_never_blocks', /3 phát hiện đang có ý kiến chưa xử lý/.test(warnText) && /không chặn duyệt/.test(warnText), { warnText });

    // ---- W7
    const doc = (await rows()).snapshots;
    await A.open(); await A.finding(K.trend);
    await A.write('Cần xem lại xu hướng của quý gần nhất.'); await A.save(); await A.saved();
    await B.open(); await B.finding(K.trend); await B.saved();
    const end = await rows();
    await B.shot('W7-approved-report');
    pass('W7_approved_report_unchanged', JSON.stringify(end.snapshots) === JSON.stringify(doc) && doc.length === 1 && end.sessions.length === 1 && /quý gần nhất/.test(await B.panel()), { snapshots: doc, sessions: end.sessions });
    const mine = errors.filter((x) => !/planning\.legacy_nav/.test(x));
    pass('no_console_errors', mine.length === 0, { errors: mine.slice(0, 6) });
    const bad = server.seen.filter((x) => x.status === 'php' || Number(x.status) >= 500);
    pass('no_server_errors', bad.length === 0, { bad: bad.slice(0, 5), refused: server.seen.filter((x) => Number(x.status) === 409).map((x) => x.path), limited: server.seen.filter((x) => Number(x.status) === 429).length, calls: server.seen.length });
  } catch (e) {
    R.error = String((e && e.stack) || e);
    console.log('ERROR', R.error);
    for (const c of [A, B]) if (c) await c.shot(`error-${c.name}`).catch(() => {});
    if (server) console.log(JSON.stringify(server.seen.filter((x) => Number(x.status) >= 400).slice(-8)));
  } finally {
    R.finished_at = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'two-computers.json'), JSON.stringify(R, null, 2));
    for (const a of apps) await a.close().catch(() => {});
    if (server) await server.stop();
    await backend.db('research').catch(() => {}); await backend.db('clean').catch((e) => console.log('clean', e.message));
    const failed = Object.entries(R.scenarios).filter(([, v]) => v.result !== 'PASS').map(([k]) => k);
    console.log(R.error ? 'RESULT: ERROR' : failed.length ? `RESULT: FAIL ${failed.join(',')}` : `RESULT: PASS ${Object.keys(R.scenarios).length}/${Object.keys(R.scenarios).length}`);
    process.exit(R.error || failed.length ? 1 : 0);
  }
})();
