'use strict';
/*
 * Prepare automation E2E (real Electron UI + main process) against the synthetic SEO-OPS fake server and the mock
 * research agent (NOT a model; no network, no paid API). Data: sanitized copy of a real 49-finding draft.
 *   - Market Research: overview numbers, one self-review action, only real exceptions reach the Owner, one approval.
 *   - Keyword queue: one Auto Allow action clears the ordinary proposals; special ones stay.
 * Usage: node test/e2e/electron-prepare-automation-e2e.js <outDir>
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');
const Q = require('../../src/shared/claim-quality');

const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'market-research-49-findings.json'), 'utf8'));
const SITES = [5, 7];
const REF = 'mrs_0123456789ab';

function seed(mr) {
  const output = JSON.parse(JSON.stringify(FIXTURE.session.result));
  for (const sec of Object.values(output.sections)) for (const f of sec.findings) f.site_ids = [...new Set((f.site_ids || []).map((n) => SITES[n % 2]))];
  const now = new Date().toISOString();
  mr.state.sessions.push({ ref: REF, status: 'review', trigger: 'manual', attempt: 1, language: 'vi', market: 'VN', notes: null, created_at: now, submitted_at: now,
    capabilities: { statuses: {}, verified: [], declared: [], missing: [], available: [], drive: { available: false }, required: [] }, decisions: [], exports: [], parent: null,
    output, validated: { sources: new Map(), warnings: [], stats: {} }, validation: { ok: true, issues: [], warnings: [] } });
  return output;
}

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'prepare-automation-e2e'));
  fs.mkdirSync(outDir, { recursive: true });
  const server = await start(0, { log: [], marketResearch: { singleVersion: true } });
  const mr = server.marketResearch.state;
  const output = seed(server.marketResearch);
  const start0 = Q.qualityReview({ result: output });
  const hard = start0.rows.filter((r) => r.bucket === 'agent_todo' && Q.exceptionReasons({ verdict: 'upheld' }, r.flags).length);
  const [withdraw, stubborn] = hard.map((r) => r.finding);

  // Website 7: five proposals wait; the backend rule settles three, one is a doubt, one targets the live website.
  let applied = false;
  const items = [
    { ledger_id: 1, phrase: 'balo laptop 17 inch', topic: 1 }, { ledger_id: 2, phrase: 'balo laptop chống sốc', topic: 1 }, { ledger_id: 3, phrase: 'balo học sinh cấp 1', topic: 2 },
    { ledger_id: 4, phrase: 'tư vấn kích thước', topic: 1, doubt: true }, { ledger_id: 5, phrase: 'balo in logo', topic: 2 },
  ].map((x) => ({ ledger_id: x.ledger_id, phrase: x.phrase, state: 'proposed', decision_source: null, categories: ['all', 'topic'], proposal: x.doubt ? { doubt: { reason: 'multiple_nodes' } } : { topic_ref: `topic:${x.topic}` }, agent_proposal: { topic_ref: `topic:${x.topic}`, topic_name: x.topic === 1 ? 'Balo laptop' : 'Balo học sinh' } }));
  const waiting = (s) => (Number(s) === 7 ? items.filter((x) => !applied || x.ledger_id > 3) : []);
  const autoAllow = (done) => ({ total: 5, auto_allowed: 3, inherited_approved: 0, inherited_rejected: 0, corrected: 0, agent_review: 2, agent_by_reason: { topic_from_tag_only: 2 }, agent_items: [], exceptions: 2, by_reason: { doubt: 1, live_seo_target: 1 }, reason_labels: { doubt: 'Agent còn nghi vấn', live_seo_target: 'Đụng trang SEO đang chạy', topic_from_tag_only: 'Topic được suy từ một Tag' }, exception_items: [], applied: done, policy: 'kf.auto_allow.v3' });
  const writes = [];
  server.workflowFixtures = {
    'foundation/status': (i) => ({ site_id: Number(i.site_id), state: 'review', run_ref: `fnd_runsite${i.site_id}`, gate: true, unlocked: true, unlocked_at: '2026-12-01T00:00:00Z',
      industry_init: { step0_ready: true, ready: true, catalog_ready: true, can_start_strategy: true, state: 'confirmed' }, strategy_init: { state: 'confirmed', confirmed_version: 1, can_start_keyword_audit: true },
      strategy: { active_version: 1, draft_version: null, topics_summary: { total: 2, active: 2, paused: 0 } }, counts: {} }),
    'foundation/review': (i) => { const all = waiting(i.site_id); return { items: all, total: all.length, page: 1, per_page: Number(i.per_page || 50),
      queues: { topic: { total: 5, auto_approved: applied ? 3 : 0, pending_owner: all.length, pending_agent: 2, owner_approved: 0 }, quarantine: { total: 0, pending_owner: 0 }, doubt: { pending_owner: 0 }, case_study: { auto_approved: 0 }, parked: { total: 4 } } }; },
    'foundation/auto-allow-preview': () => autoAllow(false),
    'foundation/auto-allow': (i) => { writes.push(i); applied = true; return autoAllow(true); },
  };

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-auto-'));
  // The Owner enabled OpenCode in Settings; a provider that is not enabled cannot be picked in the real app either.
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ riskAcceptance: { opencode: { findingId: 'opencode-acp-unverified-filesystem', at: new Date().toISOString() } } }));
  // The default provider and its model, as the provider card saves them: selected when the app opens.
  fs.mkdirSync(path.join(userData, 'provider-auth'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'provider-auth', 'provider-preferences.json'), JSON.stringify({ defaultProvider: 'opencode', models: { opencode: 'mock-research' } }));
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_USER_DATA: userData,
    DESKTOP_AGENT_MR_MOCK_AGENT: path.join(__dirname, '..', 'fixtures', 'mock-research-agent.js'), DESKTOP_AGENT_MR_MOCK_PROVIDERS: '1', MOCK_QUALITY_WITHDRAW: withdraw, MOCK_QUALITY_STUBBORN: stubborn, MOCK_SUMMARY: 'garbage' } });
  const R = { started_at: new Date().toISOString(), data: 'SYNTHETIC (fake server, mock agent)', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 700)); };
  const errors = [];
  let page;
  const go = async (nav) => { await page.evaluate((d) => window.dispatchEvent(new CustomEvent('prepare:go', { detail: d })), nav); await page.waitForTimeout(300); await page.waitForFunction(() => !document.querySelector('[data-p2-loading], [data-p2-source-state="loading"]'), null, { timeout: 20000 }).catch(() => {}); await page.waitForTimeout(200); };
  const shot = (n) => page.screenshot({ path: path.join(outDir, `${n}.png`), fullPage: true });
  const stats = (card) => page.locator(`[data-p2-card="${card}"] [data-p2-stat]`).evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-p2-stat'), Number(e.getAttribute('data-p2-stat-value'))])));
  const research = () => page.locator('[data-p2-claim]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-p2-claim'), Number(e.getAttribute('data-p2-claim-count'))])));
  const quality = () => page.locator('[data-rs-quality]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.rsQuality, Number(e.dataset.rsValue)])));
  const called = (a) => mr.calls.filter((c) => c.action === a).length;
  try {
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e && e.message)));
    await page.setViewportSize({ width: 1366, height: 768 }).catch(() => {});
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });
    await page.locator('[data-nav="prepare"]').click();
    await page.locator('[data-p2-overview]').waitFor({ timeout: 30000 });
    await page.locator('[data-scope="provider"] option[value="opencode"]').waitFor({ state: 'attached', timeout: 30000 });
    const pick = (id) => page.evaluate((v) => { const el = document.querySelector('[data-scope="provider"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }, id);
    const use = page.locator('[data-provider-use="opencode"]');
    await use.waitFor({ timeout: 15000 });
    const useText = await use.innerText();
    pass('A0_default_provider_in_use_at_start', await page.locator('[data-scope="provider"]').inputValue() === 'opencode' && /Đang sử dụng: .*OpenCode/.test(useText) && /mock-research/.test(useText) && /Mặc định khi mở app/.test(useText), { useText });

    // ── Market Research before the self-review ────────────────────────────────────────────────────────────────
    await go({ module: 'market-research' });
    await page.locator('[data-p2-primary="research-approve"]').waitFor({ timeout: 20000 });
    const a = await research();
    const bars = await page.locator('[data-rs-bar]').evaluateAll((els) => els.reduce((n, e) => n + Number(e.dataset.rsValue), 0));
    const c0 = start0.counts;
    await shot('1-truoc');
    pass('A1_overview_numbers', Object.values(a).reduce((n, x) => n + x, 0) === 49 && bars === 49 && a.missing_evidence === 6 && c0.unread === 49, { a, bars });
    await page.locator('[data-p2-primary="research-approve"]').click();

    // ── A locked button says why, on screen (cleared in the header: the default is not put back) ─────────────────
    const button = page.locator('[data-p2-primary="quality-run"]');
    await pick('');
    await page.locator('[data-p2-blocked="provider_required"]').waitFor({ timeout: 10000 });
    const lockedText = await page.locator('[data-p2-blocked]').innerText();
    const locked = await button.isDisabled() && await page.locator('[data-provider-problem="provider_required"]').count() === 1;
    await shot('1b-nut-khoa');
    await pick('opencode');
    await page.locator('[data-p2-blocked]').waitFor({ state: 'detached', timeout: 10000 });
    const banner = await page.locator('[data-p2-action="research-quality"]').innerText();
    pass('A1b_locked_button_says_why_and_counts_agree', locked && /Chưa chọn Agent Provider/.test(lockedText) && await button.isEnabled() && /49 phát hiện chưa được đọc lại: 43 có kết luận và 6 thiếu bằng chứng/.test(banner), { lockedText, banner });

    // ── One action; the Agent settles the rest ────────────────────────────────────────────────────────────────
    await page.locator('[data-p2-primary="quality-run"]').click();
    await page.locator('[data-p2-action="research-exceptions"]').waitFor({ timeout: 60000 });
    await page.locator('[data-p2-action="research-quality-running"]').waitFor({ state: 'detached', timeout: 60000 });
    await page.waitForTimeout(600);
    const b = await quality();
    await shot('2-sau-khi-agent-ra');
    pass('A2_agent_settles_and_only_real_exceptions_remain', !b.agent_todo && b.exception === 2 && b.missing === 6 && b.auto === 41 && called('approve') === 0, { b, auto_writes: called('apply-audit') });

    // ── The Agent's new summary was unusable: the outdated one is hidden, named, and one click tries again ──────────
    const stale = await page.locator('[data-p2-action="research-summary-stale"]').innerText();
    const oldSummary = output.summary ? (await page.locator('.p2').innerText()).includes(output.summary.slice(0, 60)) : false;
    const canRetry = await page.locator('[data-p2-primary="summary-sync"]').isEnabled();
    pass('A9_outdated_summary_is_hidden_and_can_be_rewritten', /Tóm tắt cần viết lại/.test(stale) && !oldSummary && canRetry, { stale: stale.slice(0, 200) });

    // ── The approval is open while exceptions wait ────────────────────────────────────────────────────────────
    await go({ module: 'market-research', screen: 'approve' });
    const canApprove = await page.locator('[data-p2-primary="approve"]').isEnabled();
    pass('A3_exceptions_do_not_block_approval', canApprove);

    // ── Exceptions: one group decision ────────────────────────────────────────────────────────────────────────
    await go({ module: 'market-research', screen: 'exceptions' });
    const cards = await page.locator('[data-p2-exc-pick]').evaluateAll((els) => els.map((e) => e.getAttribute('data-p2-exc-pick')));
    await shot('3-ngoai-le');
    const w0 = called('apply-audit');
    await page.locator('[data-p2-secondary="exceptions-keep"], [data-p2-action="exceptions"] button').first().click();
    await page.locator('[data-rs-decisions="0"]').waitFor({ timeout: 20000 });
    const d = await quality();
    pass('A4_group_keep_is_remembered', JSON.stringify([...cards].sort()) === JSON.stringify([withdraw, stubborn].sort()) && !d.exception && d.decided === 2 && !d.agent_todo && d.auto + d.decided + d.missing === 49 && (await page.locator('[data-p2-primary="quality-run"]').count()) === 0, { cards, d, writes: called('apply-audit') - w0 });

    await go({ module: 'market-research', screen: 'approve' });
    await page.locator('[data-p2-primary="approve"]').click();
    await page.waitForTimeout(1500);
    pass('A5_one_approval', called('approve') === 1 && called('acknowledge-gaps') === 0 && mr.snapshots.length === 1 && mr.sessions.find((s) => s.ref === REF).status === 'approved', { approve: called('approve') });
    await go({ module: 'market-research' });
    pass('A6_approved_report_offers_no_quality_work', (await page.locator('[data-p2-primary="quality-run"], [data-p2-action="research-exceptions"]').count()) === 0);

    // ── Keywords the Agent could not settle are counted apart and ask nothing of the Owner ──────────────────────────
    await go({ module: 'foundation', params: { siteId: 7 } });
    await page.locator('[data-p2-stat="kw-parked"]').waitFor({ timeout: 20000 });
    const kwStats = await stats('keywords-review');
    await shot('4-tu-khoa-tong-quan');
    pass('A10_parked_keywords_are_not_owner_work', kwStats['kw-parked'] === 4 && kwStats['kw-owner'] === 5 && kwStats['kw-agent'] === 2, kwStats);

    // ── Keyword queue ─────────────────────────────────────────────────────────────────────────────────────────
    await go({ module: 'foundation', screen: 'queue', params: { siteId: 7 } });
    await page.locator('[data-p2-action="auto-allow"]').waitFor({ timeout: 20000 });
    const offer = await page.locator('[data-p2-action="auto-allow"]').innerText();
    await shot('4-tu-khoa-truoc');
    const before = writes.length;
    await page.locator('[data-p2-primary="auto-allow"]').click();
    await page.waitForFunction(() => /2 từ khóa/.test(document.querySelector('.p2').innerText), null, { timeout: 20000 });
    await shot('5-tu-khoa-sau');
    const after = await page.locator('.p2').innerText();
    pass('A7_auto_allow_one_action', /3/.test(offer) && /2/.test(offer) && before === 0 && writes.length === 1 && /2 từ khóa/.test(after), { offer: offer.slice(0, 300), writes: writes.length });
    // What the Agent still has to analyse is shown apart, with its own action, and never as Owner work.
    const agent = await page.locator('[data-p2-action="agent-review"]').innerText();
    const agentOn = await page.locator('[data-p2-primary="agent-review"]').isEnabled();
    pass('A8_agent_work_is_not_owner_work', /2 từ khóa/.test(agent) && /Không cần bạn duyệt/.test(agent) && /Topic được suy từ một Tag \(2\)/.test(agent) && agentOn && /Agent cần phân tích thêm 2/.test(offer), { agent: agent.slice(0, 300) });
    pass('no_console_errors', errors.filter((e) => !/Failed to load resource|429|^planning\./.test(e)).length === 0, { errors: errors.slice(0, 5) });
  } catch (e) {
    pass('run', false, { error: String((e && e.stack) || e).slice(0, 1200) });
    if (page) await shot('error').catch(() => {});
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
