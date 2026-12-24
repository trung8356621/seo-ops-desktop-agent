'use strict';
/*
 * Isolated canary of the two Prepare self-reviews: Keyword semantic review (53 proposals) and Market Research
 * (49 findings). Real Electron main process + the synthetic SEO-OPS fake server + a temporary Desktop profile:
 * production data, the Owner's Desktop profile and paid search tools are never reached.
 *
 *   node test/e2e/electron-prepare-review-canary.js <outDir>                       wiring check, mock agents, no AI
 *   PREPARE_CANARY_REAL_AGENT=1 node test/e2e/electron-prepare-review-canary.js <outDir>
 *       real Provider (uses quota): only after the Owner agreed. Uses the existing sign-in, never signs in or out.
 *       PREPARE_CANARY_PROVIDER (default google-antigravity) · PREPARE_CANARY_ONLY=keywords|research
 *       PREPARE_CANARY_KEYWORDS=<file> another keyword set of the same shape · PREPARE_CANARY_KEYWORD_IDS=5,6 only these rows
 *
 * The result files hold every answer beside the independent audit. PASS means the run was complete and kept the
 * rules; whether the answers are right is for a reader to judge.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { start, MANAGER_KEY } = require('../fake-seo-ops-server');
const Q = require('../../src/shared/claim-quality');

const REAL = process.env.PREPARE_CANARY_REAL_AGENT === '1';
const PROVIDER = REAL ? process.env.PREPARE_CANARY_PROVIDER || 'google-antigravity' : 'mock-acp';
const ONLY = process.env.PREPARE_CANARY_ONLY || '';
const LIMIT = REAL ? 40 * 60000 : 90000;
const fixture = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', n), 'utf8'));
const N = require('../../src/shared/claim-numbers');
// The report with its original figures and the GSC snapshot it was written from: the altered copy cannot be judged.
const { sourceFixture, SOURCE_SITES: SITES } = require('../fixtures/market-research-source');
const KW = process.env.PREPARE_CANARY_KEYWORDS ? JSON.parse(fs.readFileSync(process.env.PREPARE_CANARY_KEYWORDS, 'utf8')) : fixture('keyword-semantic-review.json');
const IDS = (process.env.PREPARE_CANARY_KEYWORD_IDS || '').split(',').filter(Boolean).map(Number);
if (IDS.length) KW.items = KW.items.filter((i) => IDS.includes(i.ledger_id));
const MR = sourceFixture();
const SITE = 7;
const RUN = 'fnd_canary0001';
const REF = 'mrs_0123456789ab';

/** A backend that behaves like foundation.auto-allow / propose for these rows. */
function keywordBackend(server) {
  const waiting = new Map(KW.items.map((i) => [i.ref, i]));
  const answers = [];
  const plan = (applied) => ({ run_ref: RUN, applied, total: waiting.size, agent_review: waiting.size, agent_items: [...waiting.values()], exceptions: 0, by_reason: {}, agent_by_reason: {}, reason_labels: {}, topics: KW.topics });
  server.workflowFixtures = {
    'foundation/status': (i) => ({ site_id: Number(i.site_id), state: 'review', run_ref: RUN, gate: true, unlocked: false, industry_init: { state: 'confirmed', step0_ready: true }, strategy_init: { state: 'confirmed' }, counts: {} }),
    'foundation/overview': () => ({ site_context: KW.site_context }),
    'foundation/auto-allow-preview': () => plan(false),
    'foundation/auto-allow': () => plan(true),
    'foundation/propose': (i) => ({ results: i.items.map((p) => {
      const known = waiting.delete(p.ref);
      if (known) answers.push(p);
      return known ? { ref: p.ref, state: p.topic_ref ? 'approved' : 'evaluated', ...(p.doubt ? { semantic: 'parked' } : {}) } : { ref: p.ref, state: 'unchanged', reason: 'not_awaiting_agent' };
    }) }),
  };
  return { waiting, answers };
}

function seedResearch(mr) {
  const output = JSON.parse(JSON.stringify(MR.session.result));
  const now = new Date().toISOString();
  mr.state.sessions.push({ ref: REF, status: 'review', trigger: 'manual', attempt: 1, language: 'vi', market: 'VN', notes: null, created_at: now, submitted_at: now,
    capabilities: { statuses: {}, verified: [], declared: [], missing: [], available: [], drive: { available: false }, required: [] }, decisions: [], exports: [], parent: null,
    output, validated: { sources: new Map(), warnings: [], stats: {} }, validation: { ok: true, issues: [], warnings: [] } });
  return output;
}

(async () => {
  const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'prepare-review-canary'));
  fs.mkdirSync(outDir, { recursive: true });
  const save = (n, v) => fs.writeFileSync(path.join(outDir, n), JSON.stringify(v, null, 2));
  const server = await start(0, { log: [], marketResearch: { singleVersion: true, sites: SITES } }); // the report's own six websites, no other GSC series
  const kw = keywordBackend(server);
  const before = seedResearch(server.marketResearch);
  const mrCalls = server.marketResearch.state.calls;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-ud-canary-'));
  const app = await electron.launch({ args: [path.join(__dirname, '..', '..')], env: { ...process.env, DESKTOP_AGENT_USER_DATA: userData,
    ...(REAL ? {} : { DESKTOP_AGENT_DEV_MOCK: '1', DESKTOP_AGENT_MR_MOCK_AGENT: path.join(__dirname, '..', 'fixtures', 'mock-research-agent.js') }) } });
  const R = { started_at: new Date().toISOString(), agent: REAL ? `REAL ${PROVIDER}` : 'MOCK (no AI)', data: 'sanitized fixtures, fake server', scenarios: {} };
  const pass = (id, ok, detail = {}) => { R.scenarios[id] = { result: ok ? 'PASS' : 'FAIL', ...detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, JSON.stringify(detail).slice(0, 500)); };
  try {
    const page = await app.firstWindow();
    const call = async (fn, arg) => { const r = await page.evaluate(fn, arg); if (!r.ok) throw new Error(`${r.error && r.error.kind}: ${r.error && r.error.message}`); return r.data; };
    await page.locator('[data-nav="settings"]').click({ timeout: 30000 });
    await page.locator('.settings input').nth(0).fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.settings input[type=password]').first().fill(MANAGER_KEY);
    await page.getByRole('button', { name: 'Lưu & kết nối' }).click();
    await page.locator('.who .pill-ok').waitFor({ timeout: 30000 });

    if (ONLY !== 'research') {
      const report = await call((a) => window.agent.foundation.semanticReview(a), { siteId: SITE, runRef: RUN, dataLanguage: 'vi', provider: PROVIDER });
      const name = new Map(KW.topics.map((t) => [t.ref, t.name]));
      const answer = new Map(kw.answers.map((p) => [p.ref, p]));
      const rows = KW.items.map((it) => { const p = answer.get(it.ref); return { phrase: it.phrase, audit_of_original: (KW.reference_audit || {})[it.ledger_id] || null, original: it.decision === 'quarantine' ? 'quarantine' : name.get(it.topic_ref),
        agent: p ? (p.doubt ? 'unsure' : p.decision === 'quarantine' ? 'quarantine' : p.topic_ref ? name.get(p.topic_ref) : 'keep, no Topic') : null, topic_ref: p ? p.topic_ref || null : null, ledger_id: it.ledger_id, confidence: p ? p.confidence ?? null : null, basis: p ? p.semantic_review.basis : null }; });
      save('keywords.json', { report, rows });
      const damaged = rows.filter((r) => r.original === 'quarantine');
      pass('K1_every_keyword_answered_once', kw.waiting.size === 0 && kw.answers.length === KW.items.length && answer.size === KW.items.length, report);
      pass('K3_an_unsettled_keyword_is_parked_not_owner_work', report.owner === 0 && report.parked === rows.filter((r) => r.agent === 'unsure').length, report);
      pass('K2_damaged_text_is_not_quarantined', (IDS.length > 0 || !!process.env.PREPARE_CANARY_KEYWORDS || damaged.length > 0) && damaged.every((r) => r.agent && r.agent !== 'quarantine'), { damaged: damaged.map((r) => [r.phrase, r.agent]) });
      // For the reader: originals the audit called wrong and the Agent left as they were.
      R.keywords_for_reading = rows.filter((r) => r.audit_of_original === 'sai' && r.agent === r.original);
    }

    if (ONLY !== 'keywords') {
      await call((a) => window.agent.marketResearch.qualityRevise(a.ref, { providerId: a.provider }), { ref: REF, provider: PROVIDER });
      const t0 = Date.now();
      let state;
      do {
        await page.waitForTimeout(REAL ? 3000 : 300);
        state = await call((ref) => window.agent.marketResearch.auditState(ref), REF);
      } while (state.running && Date.now() - t0 < LIMIT);
      const session = await call((ref) => window.agent.marketResearch.session(ref), REF); // carries the finding revisions
      const q = Q.qualityReview({ result: session.result, state });
      const old = new Map(Object.entries(before.sections).flatMap(([sec, v]) => v.findings.map((f) => [`${sec}/${f.key}`, f])));
      const rows = q.rows.map((r) => ({ finding: r.finding, audit_of_original: MR.reference_audit[r.finding] || null, bucket: r.bucket, read: r.read, flags_left: r.flags, original: old.get(r.finding).statement, original_type: old.get(r.finding).claim_type, now: r.statement, type: r.claim_type, reasons: r.reasons || [] }));
      save('research.json', { counts: q.counts, rows });
      const rank = ['missing_evidence', 'hypothesis', 'inference', 'verified_fact'];
      const raised = rows.filter((r) => rank.indexOf(r.type) > rank.indexOf(r.original_type)).map((r) => r.finding);
      pass('M1_every_finding_read', q.counts.total === 49 && q.counts.unread === 0 && rows.every((r) => r.read), q.counts);
      pass('M2_no_claim_raised_no_gap_closed', raised.length === 0 && q.counts.missing === 6, { raised });
      const wrong = rows.flatMap((r) => N.checkArithmetic(r.now, SITES).issues.filter((x) => ['number_wrong', 'number_direction'].includes(x.code)).map((x) => [r.finding, N.describe(x)]));
      pass('M4_no_figure_contradicts_gsc', wrong.length === 0, { wrong });
      // Independent of the checker above: a saved figure is in the original or in what the Agent answered, else the host wrote it.
      const dir = path.join(userData, 'market-research', 'audits', 'turns');
      const said = new Map();
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.startsWith('aub_')) : []) {
        let a = null;
        try { a = JSON.parse(/\{[\s\S]*\}/.exec(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).answer)[0]); } catch { /* unusable answer: nothing of it was saved */ }
        for (const x of (a && a.audits) || []) said.set(x.finding, `${said.get(x.finding) || ''} ${x.revised_statement || ''}`);
      }
      const figures = (t) => String(t).match(/\d+(?:[.,]\d+)*/g) || [];
      const foreign = rows.filter((r) => said.has(r.finding)).flatMap((r) => { const known = new Set(figures(`${r.original} ${said.get(r.finding) || ''}`)); return figures(r.now).filter((n) => !known.has(n)).map((n) => [r.finding, n]); });
      pass('M7_no_figure_written_by_the_host', foreign.length === 0, { foreign });
      const statements = new Map(q.rows.map((r) => [r.finding, { statement: r.statement, claim_type: r.claim_type }]));
      const conflicts = [...N.reviewNumbers(statements, {})].filter(([k, x]) => x.some((i) => i.code === 'number_conflict') && q.rows.find((r) => r.finding === k).bucket !== 'exception').map(([k]) => k);
      pass('M5_contradictions_are_settled_or_shown', conflicts.length === 0, { conflicts });
      const ss = session.result.summary_state || {};
      save('summaries.json', { state: ss, overall: session.result.summary, sections: Object.fromEntries(Object.entries(session.result.sections).map(([k, v]) => [k, v.summary])) });
      const need = Q.summaryNeeds(session.result, q.rows);
      pass('M6_summaries_follow_the_findings', !!need && !need.needed, { ...ss, needed: need });
      pass('M3_nothing_approved', !mrCalls.some((c) => c.action === 'approve'));
    }
  } catch (e) {
    pass('run', false, { error: String((e && e.stack) || e).slice(0, 900) });
  } finally {
    R.finished_at = new Date().toISOString();
    save('canary-result.json', R);
    await app.close().catch(() => {});
    server.close();
  }
  const failed = Object.entries(R.scenarios).filter(([, v]) => v.result !== 'PASS');
  console.log(failed.length ? `FAILED: ${failed.map(([k]) => k).join(', ')}` : `ALL PASS (${R.agent})`);
  process.exit(failed.length ? 1 : 0);
})();
