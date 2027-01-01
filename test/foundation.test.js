'use strict';
// These runner tests exercise the V4-family survey mechanics (batches, sync, resume) with a backend fake that has no
// Canonical Tags. Since A4 a new run defaults to kf-survey.v5.1 (gated by Tags, B2), so they pin the documented
// rollback switch to v4.1. The v5.1 default, pin and guard are covered in foundation-v4.test.js.
process.env.SEOOPS_KF_SURVEY_PROMPT = 'kf-survey.v4.1';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const REF = require('../src/main/core/plans/references');
const {
  Foundation, similarity, parseOrientationResult, diagnoseOrientationOutput,
  recoverSurveyItems, normalizeSurveyItem, validateSurveyItem,
  ORIENTATION_INPUT_FILE, SURVEY_INPUT_FILE,
  ACP_INLINE_PROMPT_SOFT_LIMIT, ACP_SURVEY_INLINE_SOFT_LIMIT,
} = require('../src/main/adapters/seo-ops/foundation');
const { JsonStore } = require('../src/main/core/store/json-store');
const { SessionService } = require('../src/main/session-service');
const { ConversationStore } = require('../src/main/store/conversation-store');

// B-KF-12: matched skill_node_id must exist in the run's pinned catalog — tests carry the ids they use.
const TEST_NODE_IDS = ['node-core', 'node-1', ...'abcdefgh'.split('').map((c) => `node-${c}`), ...Array.from({ length: 20 }, (_, i) => `n${i}`)];
const TEST_CATALOG = { catalog_revision: 1, nodes: TEST_NODE_IDS.map((id) => ({ id, name: id, topics: [] })) };

function memStore() {
  const m = new Map();
  return {
    load: (k) => (m.has(k) ? m.get(k) : null),
    save: (k, v) => { m.set(k, v); },
    ids: () => [...m.keys()],
  };
}

// ---- WP9: $ reference tags ------------------------------------------------------------------------------
test('WP9: $ tags resolve, legacy § stays compatible, prices never trigger', () => {
  assert.deepEqual(REF.parseTags('xem $Plan:024#g2 và §Article:12, ($Keyword:5)').map((t) => t.raw), ['$Plan:024#g2', '§Article:12', '$Keyword:5']);
  for (const t of ['giá $100', 'chỉ $1.200 thôi', 'US$Plan:3', '$plan:3', 'a$Topic:4', '$ 5']) assert.deepEqual(REF.parseTags(t), [], t);
  assert.equal(REF.autocompleteQuery('giá $100'), null);
  assert.equal(REF.autocompleteQuery('a$b'), null);
  assert.deepEqual(REF.autocompleteQuery('hỏi $'), { kind: null, query: '', raw: '$' });
  assert.deepEqual(REF.autocompleteQuery('hỏi $Art'), { kind: 'Article', query: '', raw: '$Art' });
  assert.deepEqual(REF.autocompleteQuery('$Keyword:bal'), { kind: 'Keyword', query: 'bal', raw: '$Keyword:bal' });
  assert.equal(REF.autocompleteQuery('$Pricing:1'), null);
  assert.equal(REF.entityRef(REF.parseTags('$Article:373')[0]), 'article:373');
});

test('WP9 / B-107: typing $Art lists article records, not Plans whose title contains "Article"', async () => {
  const { ManagerService } = require('../src/main/manager-service');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refs-'));
  const adapter = { id: 'seo-ops', resourceType: 'site', view: () => ({ resources: [] }) };
  const m = new ManagerService({ adapter, rootDir: dir, profileId: () => 'p1' });
  const recs = {
    a: { id: 'a', ctx: { site: 'site:5' }, hydration: { records: { 'article:326': { original: { title: 'Balo du lịch' } }, 'keyword:9': { original: { phrase: 'balo' } } } } },
  };
  m.ctx().plansV2.list = () => [{ id: 'p', site: 'site:5', number: '024', title: 'Article cleanup plan' }];
  m.ctx().plansV2.store = { ids: () => Object.keys(recs), load: (id) => recs[id] };
  const art = await m.referenceSuggest({ siteId: 5, query: '', kind: 'Article' });
  assert.deepEqual(art.map((x) => x.tag), ['$Article:326']);
  const plan = await m.referenceSuggest({ siteId: 5, query: '', kind: 'Plan' });
  assert.deepEqual(plan.map((x) => x.tag), ['$Plan:024']);
  const any = await m.referenceSuggest({ siteId: 5, query: 'balo' });
  assert.equal(any[0].kind !== 'plan', true, 'name queries rank records first');
});

test('B-125: Keyword / Article / Topic suggestions come from the website (no local Plan needed), Plans stay local', async () => {
  const { ManagerService } = require('../src/main/manager-service');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refs-'));
  const calls = [];
  const adapter = { id: 'seo-ops', resourceType: 'site', view: () => ({ resources: [] }),
    searchRefs: async (siteId, lang, kind, q, n) => { calls.push([siteId, lang, kind, q, n]);
      if (kind === 'Keyword') return [{ ref: 'keyword:2557', name: 'Túi Quà Tặng Vải Không Dệt' }];
      if (kind === 'Article') return [{ ref: 'article:1147', name: 'Túi Vải Sự Kiện', status: 'published' }];
      if (kind === 'Topic') throw new Error('read failed'); return []; } };
  const m = new ManagerService({ adapter, rootDir: dir, profileId: () => 'p1' });
  m.ctx().plansV2.list = () => [{ id: 'p', site: 'site:4', number: '009', title: 'Kế hoạch quà tặng' }];
  m.ctx().plansV2.store = { ids: () => [], load: () => null };
  const kw = await m.referenceSuggest({ siteId: 4, query: 'quà', kind: 'Keyword', dataLanguage: 'vi' });
  assert.deepEqual(kw.map((x) => x.tag), ['$Keyword:2557']);
  assert.deepEqual(calls[0], [4, 'vi', 'Keyword', 'quà', 15], 'site + language + limit passed to the scoped read');
  const plan = await m.referenceSuggest({ siteId: 4, query: '', kind: 'Plan' });
  assert.deepEqual(plan.map((x) => x.tag), ['$Plan:009']);
  assert.equal(calls.length, 1, 'Plan suggestions never call the website read');
  const any = await m.referenceSuggest({ siteId: 4, query: 'quà' });
  assert.deepEqual(any.map((x) => x.tag), ['$Keyword:2557', '$Article:1147', '$Plan:009'], 'failed Topic read is skipped, local Plan kept');
  const num = await m.referenceSuggest({ siteId: 4, query: '00' });
  assert.deepEqual(num.map((x) => x.tag), ['$Plan:009'], 'numeric query without kind = Plan number, no website search');
});

// ---- WP1: survey runner ---------------------------------------------------------------------------------
function fakeBackend({ keywords = 120, withStrategy = true, orientationConfirmed = true } = {}) {
  const dirs = [{ id: 'dir_aaaaaa', name: 'Mua sỉ', goal: 'g', objective: 'Conversion', content_ideas: ['a', 'b', 'c', 'd', 'e'], status: 'active' }];
  const state = {
    ledger: new Map(), started: 0, batchSeq: 0,
    strategy: withStrategy ? { version: 1, status: 'active', body: { business_profile: 'x', focus: '', content_scope: '', restrictions: '', core_topics: [], directions: dirs } } : null,
    saved: [], proposals: [], orientationDraft: null, orientationConfirmed,
  };
  const all = Array.from({ length: keywords }, (_, i) => ({ ref: `keyword:${i + 1}`, phrase: `balo ${i + 1}`, topic: null }));
  const cov = () => {
    const done = [...state.ledger.values()].filter((v) => v === 'evaluated' || v === 'proposed').length;
    const retrieved = [...state.ledger.values()].filter((v) => v === 'retrieved').length;
    return {
      inventory_total: keywords, evaluated: done, pending: keywords - done, retrieved: done + retrieved,
      percent: Math.round((done * 1000) / keywords) / 10,
    };
  };
  const strategyInit = () => ({
    state: state.orientationConfirmed ? 'confirmed' : (state.orientationDraft ? 'awaiting_confirm' : 'not_started'),
    confirmed_version: state.orientationConfirmed ? 1 : null,
    can_start_orientations: true,
    can_start_keyword_audit: !!(state.orientationConfirmed && withStrategy),
    skill_catalog: { semantic_ready: true, confirmed: true, available: true, active: TEST_CATALOG },
    draft: state.orientationDraft,
  });
  const call = async (wf, action, method, data) => {
    if (wf === 'market-research') throw Object.assign(new Error('none approved'), { code: 'market_research_snapshot_not_found', status: 404 });
    assert.equal(wf, 'foundation');
    switch (action) {
      case 'status': return {
        state: state.started ? 'surveying' : 'not_started', gate: true, unlocked: false, coverage: cov(),
        strategy: { active_version: state.strategy && state.strategy.status === 'active' ? 1 : null },
        industry_init: {
          ready: true,
          knowledge_complete: true,
          catalog_ready: true,
          site_confirmed: true,
          step0_ready: true,
          can_start_strategy: true,
          can_generate_catalog: true,
          can_confirm_site: false,
        },
        strategy_init: strategyInit(),
        methodology_version: 'foundation.v06.twostage',
        run_ref: state.started ? 'fnd_run000001' : null,
      };
      case 'start':
        if (!state.orientationConfirmed) throw Object.assign(new Error('STRATEGY_ORIENTATION_REQUIRED'), { kind: 'rejected', status: 423 });
        state.started++;
        return { run_ref: 'fnd_run000001', strategy_init: strategyInit(), coverage: cov() };
      case 'overview': return { inventory_total: keywords, topics: [{ ref: 'topic:1', name: 'Balo' }], site_context: { company: 'Shop balo', website_type: 'ecommerce', short_description: 'Bán balo' }, methodology_version: 'foundation.v06.twostage' };
      case 'site-context': return { company: 'Shop balo', website_type: 'ecommerce', short_description: 'Bán balo', seo_targets: { total: 0, items: [] } };
      case 'synthesize': return { summary: 'Tổng hợp khảo sát', foundation_summary: 'Bằng chứng từ khóa', growth_opportunities: [{ topic: 'Balo', ideas: [{ idea: 'Hướng dẫn chọn balo' }] }], topic_proposal_groups: [] };
      case 'strategy': return { active: state.strategy && state.strategy.status === 'active' ? state.strategy : null, draft: state.strategy && state.strategy.status === 'draft' ? state.strategy : null, history: [] };
      case 'strategy-save': state.saved.push(data); state.strategy = { version: (state.strategy && state.strategy.version || 0) + 1, status: 'draft', body: { ...data.body, directions: (data.body.directions || []).map((d, i) => ({ id: `dir_new00${i}`, ...d })) } }; return { draft: state.strategy };
      case 'orientation-save': state.orientationDraft = { directions: data.directions || [] }; state.orientationConfirmed = false; return { strategy_init: strategyInit() };
      case 'orientation-confirm': state.orientationConfirmed = true; state.strategy = { version: 1, status: 'active', body: { business_profile: 'x', directions: (data.directions || dirs).map((d, i) => ({ id: `dir_${i}`, ...d, status: 'active' })) } }; return { strategy_init: strategyInit(), strategy: { active: state.strategy } };
      case 'inventory-export': {
        const after = data.after_id != null ? Number(data.after_id) : 0;
        const limit = Math.max(1, Math.min(500, Number(data.limit) || 500));
        const page = all.filter((k) => Number(k.ref.split(':')[1]) > after).slice(0, limit);
        const last = page.length ? Number(page[page.length - 1].ref.split(':')[1]) : after;
        return {
          items: page, count: page.length, inventory_total: keywords, after_id: after || null,
          next_after_id: page.length < limit ? null : last, done: page.length < limit, export_chunk: limit,
        };
      }
      case 'retrieve': {
        for (const raw of data.keyword_ids || data.refs || []) {
          const ref = String(raw).startsWith('keyword:') ? String(raw) : `keyword:${raw}`;
          if (!state.ledger.has(ref) || state.ledger.get(ref) === 'retrieved') state.ledger.set(ref, 'retrieved');
        }
        return { retrieved: (data.keyword_ids || data.refs || []).length, coverage: cov() };
      }
      case 'batch': {
        const items = all.filter((k) => !state.ledger.has(k.ref) || state.ledger.get(k.ref) === 'retrieved').slice(0, data.size);
        state.batchSeq += items.length ? 1 : 0;
        for (const k of items) state.ledger.set(k.ref, 'retrieved');
        return { items, batch_no: items.length ? state.batchSeq : null, coverage: cov(), done: items.length === 0 && cov().pending === 0 };
      }
      case 'propose': {
        const auto = !!(data.meta && data.meta.auto_retrieve);
        for (const it of data.items) {
          if (!state.ledger.has(it.ref)) {
            if (!auto) throw new Error(`not_retrieved ${it.ref}`);
            state.ledger.set(it.ref, 'retrieved');
          }
          state.ledger.set(it.ref, it.decision === 'quarantine' ? 'proposed' : 'evaluated');
          state.proposals.push(it);
        }
        return { counts: {}, coverage: cov() };
      }
      default: throw new Error(`unexpected ${action}`);
    }
  };
  return { state, call };
}

/** A provider that answers every keyword of the batch (plus one invented ref the runner must drop). */
function fakeTasks({ failFirst = 0 } = {}) {
  const calls = [];
  let fails = failFirst;
  const keywordsFromReq = (req) => {
    if (Array.isArray(req.workspaceFiles)) {
      for (const f of req.workspaceFiles) {
        try {
          const parsed = JSON.parse(f.content);
          if (Array.isArray(parsed.keywords) && parsed.keywords.length) return parsed.keywords;
          if (Array.isArray(parsed.expected_keyword_ids) && parsed.expected_keyword_ids.length) {
            return parsed.expected_keyword_ids.map((ref) => ({ ref }));
          }
        } catch { /* continue */ }
      }
    }
    const jsonLine = String(req.prompt || '').split('\n').find((l) => l.startsWith('{'));
    if (jsonLine) {
      const payload = JSON.parse(jsonLine);
      if (Array.isArray(payload.keywords)) return payload.keywords;
    }
    const m = String(req.prompt || '').match(/expected_keyword_ids:\s*(\[[\s\S]*?\])/);
    if (m) return JSON.parse(m[1]).map((ref) => ({ ref }));
    throw new Error('fakeTasks: cannot resolve keywords from prompt/workspace');
  };
  const runTask = async (req) => {
    calls.push(req);
    if (fails > 0) { fails--; throw Object.assign(new Error('provider hiccup'), { kind: 'provider_error' }); }
    if (req.kind === 'foundation.strategy') return { conversationId: 'c-s', text: '```manager-task\n{"business_profile":"Shop balo","directions":[{"name":"Mua sỉ","goal":"B2B"},{"name":"Du lịch","goal":"B2C"}]}\n```' };
    const keywords = keywordsFromReq(req);
    const items = keywords.map((k, i) => ({
      ref: k.ref, decision: i % 10 === 0 ? 'quarantine' : 'keep',
      ...(i % 10 === 0 ? { reason: 'Không phù hợp chiến lược.' } : {}),
      relevance: i % 10 === 0 ? 'off_strategy' : 'core', classification: 'matched',
      industry_zone: 'core', skill_node_id: 'node-core', evidence_status: 'sufficient', confidence: 0.8,
    }));
    items.push({ ref: 'keyword:99999', decision: 'quarantine' });
    return { conversationId: `c-${calls.length}`, text: `\`\`\`manager-task\n${JSON.stringify({ items })}\n\`\`\`` };
  };
  return { calls, runTask };
}

const wait = async (f, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 5)); } };

test('WP1: runner surveys every keyword per batch, drops invented refs, checkpoints, and finishes at review', async () => {
  const be = fakeBackend({ keywords: 120 });
  const tasks = fakeTasks();
  const store = new JsonStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-')));
  const events = [];
  const f = new Foundation({ call: be.call, runTask: tasks.runTask, store: () => store, emit: (e) => events.push(e) });
  await f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => f.runnerState(5).status === 'done');
  assert.equal(be.state.ledger.size, 120);
  assert.equal([...be.state.ledger.values()].filter((v) => v === 'retrieved').length, 0, 'every handed-out keyword evaluated');
  assert.equal(be.state.proposals.length, 120, 'invented refs never reach the backend');
  assert.equal(tasks.calls.filter((c) => c.kind === 'foundation.survey').length, 3, '50-keyword batches');
  assert.ok(tasks.calls.every((c) => {
    const m = String(c.prompt || '').match(/keyword_count:\s*(\d+)/);
    if (m) return Number(m[1]) <= 50;
    const line = String(c.prompt || '').split('\n').find((l) => l.startsWith('{'));
    return line ? JSON.parse(line).keywords.length <= 50 : true;
  }));
  const cp = f.runnerState(5);
  assert.equal(cp.phase, 'review');
  assert.equal(cp.runRef, 'fnd_run000001');
  assert.ok(events.some((e) => e.type === 'foundation.progress'));
});

test('V0.6 two-stage: Keyword Audit blocked until Step 1 orientations confirmed', async () => {
  const be = fakeBackend({ keywords: 10, orientationConfirmed: false });
  const store = new JsonStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-')));
  const f = new Foundation({ call: be.call, runTask: async () => ({}), store: () => store });
  await assert.rejects(f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' }), (e) => e.kind === 'rejected' && /Step 1/i.test(e.message));
  assert.equal(be.state.started, 0);
});

test('after a survey nothing is written to the strategy: it changes no topic, so there is no draft to approve', async () => {
  const be = fakeBackend({ keywords: 10 });
  const tasks = fakeTasks();
  const store = new JsonStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-')));
  const f = new Foundation({ call: be.call, runTask: tasks.runTask, store: () => store });
  await f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => f.runnerState(5).status === 'done');
  assert.ok(tasks.calls.every((c) => c.kind !== 'foundation.strategy'));
  assert.equal(be.state.saved.length, 0);
  assert.equal(f.runnerState(5).phase, 'review');
});

test('V0.6 two-stage: proposeOrientations requires 5×5 and saves draft', async () => {
  const be = fakeBackend({ orientationConfirmed: false });
  const dirs = Array.from({ length: 5 }, (_, i) => ({
    name: `Hướng ${i + 1}`, goal: 'g', objective: 'Traffic', audience: 'a', content_scope: 's', reason: 'r',
    content_ideas: Array.from({ length: 5 }, (_, j) => `Idea ${i + 1}.${j + 1}`),
  }));
  const store = memStore();
  const runTask = async () => ({ conversationId: 'c-o', text: `\`\`\`manager-task\n${JSON.stringify({ directions: dirs })}\n\`\`\`` });
  const f = new Foundation({ call: be.call, runTask, store: () => store });
  const r = await f.proposeOrientations({ siteId: 5, dataLanguage: 'vi', provider: 'mock', providerKind: 'api' });
  assert.equal(r.directions.length, 5);
  assert.ok(r.directions.every((d) => d.content_ideas.length === 5));
  assert.equal(be.state.orientationDraft.directions.length, 5);
  assert.equal(be.state.orientationConfirmed, false);
  assert.equal(f.orientationRunnerState(5).phase, 'review');
  assert.equal(be.state.orientationConfirmed, false, 'never auto-confirm');
});

test('Orientation: missing Content Ideas stay missing, nothing is made up (new answer, extra topic, recovery)', async () => {
  const given = [['Cách chọn balo sỉ', ' '], [], ['Một', 'Hai', 'Ba', 'Bốn', 'Năm', 'Sáu'], ['Bảng giá sỉ']];
  const dirs = given.map((content_ideas, i) => ({ name: `Hướng ${i + 1}`, goal: 'g', content_ideas }));
  const want = [['Cách chọn balo sỉ'], [], ['Một', 'Hai', 'Ba', 'Bốn', 'Năm'], ['Bảng giá sỉ']];
  const text = JSON.stringify({ directions: dirs });
  for (const [providerKind, provider] of [['api', 'mock'], ['acp', 'google-antigravity']]) {
    const be = fakeBackend({ orientationConfirmed: false });
    const store = memStore();
    let prompt = '';
    const f = new Foundation({ call: be.call, runTask: async (r) => { prompt = r.prompt; return { conversationId: 'c-few', text }; }, store: () => store, getConversation: () => ({ id: 'c-few', provider, task: { kind: 'foundation.orientations' }, messages: [{ role: 'assistant', text }] }) });
    const r = await f.proposeOrientations({ siteId: 5, dataLanguage: 'vi', provider, providerKind });
    assert.deepEqual(r.directions.map((d) => d.content_ideas), want);
    assert.deepEqual(be.state.orientationDraft.directions.map((d) => d.content_ideas), want, 'the server gets what the Agent wrote');
    assert.match(prompt, /never repeat an idea or add a generic one to reach 5/);
    const one = await f.proposeOrientations({ siteId: 5, dataLanguage: 'vi', provider, providerKind, extra: true });
    assert.deepEqual(one.directions.map((d) => d.content_ideas), want.slice(0, 1));
    const rec = await f.recoverOrientationFromConversation({ siteId: 5, dataLanguage: 'vi', provider, conversationId: 'c-few', want: 5 });
    assert.deepEqual(rec.directions.map((d) => d.content_ideas), want);
  }
});

test('Orientation: raw JSON + empty diagnose + file-backed ACP prompt', async () => {
  assert.deepEqual(parseOrientationResult('{"directions":[{"name":"A"}]}').directions[0].name, 'A');
  assert.equal(diagnoseOrientationOutput('').code, 'empty_assistant_text');
  assert.equal(diagnoseOrientationOutput('<truncated 200000 bytes>').code, 'prompt_truncated');

  const be = fakeBackend({ orientationConfirmed: false });
  // Inflate Industry Context so inline prompt exceeds ACP soft limit.
  const bigCore = { groups: Array.from({ length: 300 }, (_, i) => ({ id: `g${i}`, name: `Nhóm ${i}`, body: 'x'.repeat(400) })) };
  const origCall = be.call;
  be.call = async (wf, action, method, data) => {
    if (action === 'overview') {
      const ov = await origCall(wf, action, method, data);
      ov.site_context = {
        ...(ov.site_context || {}),
        industry_context: { core: bigCore, discovery: { items: [] }, breakout: { items: [] }, match: { items: [] } },
        skill_catalog: {
          active: {
            catalog_revision: 1,
            nodes: Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, name: `Node ${i}`, topics: [] })),
          },
        },
      };
      return ov;
    }
    return origCall(wf, action, method, data);
  };
  const dirs = Array.from({ length: 5 }, (_, i) => ({
    name: `Hướng ${i + 1}`, goal: 'g', objective: 'Traffic', audience: 'a', content_scope: 's', reason: 'r',
    content_ideas: Array.from({ length: 5 }, (_, j) => `Idea ${i + 1}.${j + 1}`),
  }));
  let captured = null;
  const store = memStore();
  const f = new Foundation({
    call: be.call,
    runTask: async (req) => {
      captured = req;
      return { conversationId: 'c-fb', text: JSON.stringify({ directions: dirs }) };
    },
    store: () => store,
  });
  const r = await f.proposeOrientations({ siteId: 5, dataLanguage: 'vi', provider: 'google-antigravity', providerKind: 'acp' });
  assert.equal(r.directions.length, 5);
  assert.equal(r.fileBacked, true);
  assert.ok(captured.workspaceFiles && captured.workspaceFiles[0].path === ORIENTATION_INPUT_FILE);
  assert.ok(Buffer.byteLength(captured.prompt, 'utf8') < ACP_INLINE_PROMPT_SOFT_LIMIT);
  assert.match(captured.prompt, /orientation_payload_file/);
  assert.ok(Buffer.byteLength(captured.workspaceFiles[0].content, 'utf8') > ACP_INLINE_PROMPT_SOFT_LIMIT);
});

test('Orientation: empty assistant persists error + recover valid conversation to draft (no confirm)', async () => {
  const be = fakeBackend({ orientationConfirmed: false });
  const store = memStore();
  const fEmpty = new Foundation({
    call: be.call,
    runTask: async () => ({ conversationId: 'c-empty', text: '' }),
    store: () => store,
  });
  await assert.rejects(
    fEmpty.proposeOrientations({ siteId: 2, dataLanguage: 'vi', provider: 'mock', providerKind: 'api' }),
    (e) => e.kind === 'unsupported' && /rỗng|empty|truncate/i.test(e.message),
  );
  const cp = fEmpty.orientationRunnerState(2);
  assert.equal(cp.phase, 'parse_error');
  assert.equal(cp.parseErrorCode, 'empty_assistant_text');
  assert.equal(cp.pendingPersist, true);
  assert.equal(be.state.orientationDraft, null);

  const dirs = Array.from({ length: 5 }, (_, i) => ({
    name: `Recover ${i + 1}`, goal: 'g', objective: 'Traffic', audience: 'a', content_scope: 's', reason: 'r',
    content_ideas: Array.from({ length: 5 }, (_, j) => `R${i + 1}.${j + 1}`),
  }));
  const conv = {
    id: 'c-ok',
    provider: 'mock',
    task: { kind: 'foundation.orientations' },
    messages: [
      { role: 'user', text: '…' },
      { role: 'assistant', text: `\`\`\`manager-task\n${JSON.stringify({ directions: dirs })}\n\`\`\`` },
    ],
  };
  const fRec = new Foundation({
    call: be.call,
    runTask: async () => ({ conversationId: 'x', text: '' }),
    store: () => store,
    getConversation: ({ conversationId }) => (conversationId === 'c-ok' ? conv : null),
    listConversations: () => [conv],
  });
  store.save('orient-site-2', { ...cp, lastConversationId: 'c-ok', conversationId: 'c-ok' });
  const recovered = await fRec.recoverOrientationFromConversation({
    siteId: 2, dataLanguage: 'vi', provider: 'mock', conversationId: 'c-ok', want: 5,
  });
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.directions.length, 5);
  assert.equal(be.state.orientationDraft.directions.length, 5);
  assert.equal(be.state.orientationConfirmed, false, 'recover must not auto-confirm');
  assert.equal(fRec.orientationRunnerState(2).phase, 'review');
});

test('Orientation: duplicate Generate suppressed while busy', async () => {
  const be = fakeBackend({ orientationConfirmed: false });
  const store = memStore();
  let release;
  const gate = new Promise((r) => { release = r; });
  const dirs = Array.from({ length: 5 }, (_, i) => ({
    name: `H${i}`, goal: 'g', objective: 'Traffic', audience: 'a', content_scope: 's', reason: 'r',
    content_ideas: ['1', '2', '3', '4', '5'],
  }));
  const f = new Foundation({
    call: be.call,
    runTask: async () => { await gate; return { conversationId: 'c', text: JSON.stringify({ directions: dirs }) }; },
    store: () => store,
  });
  const p1 = f.proposeOrientations({ siteId: 7, dataLanguage: 'vi', provider: 'mock', providerKind: 'api' });
  await new Promise((r) => setTimeout(r, 10));
  await assert.rejects(
    f.proposeOrientations({ siteId: 7, dataLanguage: 'vi', provider: 'mock', providerKind: 'api' }),
    (e) => e.kind === 'busy',
  );
  release();
  const r = await p1;
  assert.equal(r.directions.length, 5);
});

test('RC2/two-stage: classify prompt carries site_context, strategy revision, Directions with ideas', async () => {
  let captured = null;
  const runTask = async (req) => {
    captured = req.prompt;
    return { conversationId: 'c', text: '```manager-task\n{"items":[{"ref":"keyword:1","decision":"keep","relevance":"core","classification":"matched","industry_zone":"core","skill_node_id":"node-core","evidence_status":"sufficient","topic_ref":null}]}\n```' };
  };
  const store = { load: () => null, save: () => {}, ids: () => [] };
  const f = new Foundation({ call: async () => ({}), runTask, store: () => store });
  await f.classify({
    siteId: 1, dataLanguage: 'vi', provider: 'mock', batchNo: 1,
    directions: [{ id: 'dir_1', name: 'Thời trang', goal: 'Traffic', content_ideas: ['phối đồ vintage'] }],
    topics: [], skillCatalog: TEST_CATALOG, strategy: { version: 3, body: { business_profile: 'ACME', focus: '', content_scope: '', restrictions: '', core_topics: [] } },
    siteContext: { company: 'ACME', website_type: 'corporate', short_description: 'd', important_pages: [{ title: 'Giới thiệu' }] },
    items: [{ ref: 'keyword:1', phrase: 'balo', roles: ['focus'], target_url: 'https://x.test/gioi-thieu' }],
  });
  assert.match(captured, /site_context/);
  assert.match(captured, /strategy_revision/);
  assert.match(captured, /phối đồ vintage/);
  assert.match(captured, /peripheral_valuable/);
  assert.match(captured, /do not return directions; runtime normalizes it to an empty array/i);
});

test('RC2: nested site_context flattens; official profile wins over Agent strategy text', async () => {
  const store = { load: () => null, save: () => {}, ids: () => [] };
  const f = new Foundation({ call: async () => ({}), runTask: async () => ({}), store: () => store });
  const flat = f.normalizeSiteContext({
    identity: { company_short_identity: 'Hợp Phát', website_type: 'production', website_type_label: 'Manufacturer', short_description: 'May túi', industry_context_key: 'textile' },
    writing_context: { business_summary: 'ignored if short_description set' },
    important_pages: { total: 8, returned: 2, truncated: true, items: [{ title: 'Túi' }, { title: 'Balo' }], source: 'verified_product_cat_roots' },
    domain_link_list: { total: 73, returned: 20, truncated: true, items: [{ keyword: 'túi' }] },
  });
  assert.equal(flat.company, 'Hợp Phát');
  assert.equal(flat.website_type, 'production');
  assert.equal(flat.industry, 'textile');
  assert.equal(flat.important_pages.total, 8);
  assert.equal(flat.important_pages.items.length, 2);
  assert.equal(flat.domain_link_list.total, 73);
  const profile = f.officialProfileFromContext(flat);
  assert.match(profile.business_profile, /Hợp Phát/);
  assert.equal(profile.industry, 'textile');
  const withFull = f.normalizeSiteContext({
    ...flat,
    domain_link_list: { total: 73, items: Array.from({ length: 73 }, (_, i) => ({ keyword: `k${i}`, link: `https://x.test/${i}` })), preview: [{ keyword: 'k0' }] },
    verified_product_cats: { total: 17, applicable: true, items: Array.from({ length: 17 }, (_, i) => ({ term_id: i + 1, parent_term_id: i ? 1 : 0, name: `c${i}` })) },
    topics: { total: 4, items: [{ ref: 'topic:1', name: 'Balo', keyword_count: 9 }] },
  });
  const agentCtx = f.siteContextForAgent({
    ...withFull,
    seo_targets: {
      total: 40,
      items: Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, name: `T${i}` })),
      stats: { unique_seo_targets: 40, product_cat_source_count: 29, domain_link_source_count: 15 },
    },
  });
  assert.equal(agentCtx.domain_link_list.items.length, 73, 'Agent gets full Domain Link List');
  assert.equal(agentCtx.verified_product_cats.items.length, 17, 'Agent gets full product_cat hierarchy');
  assert.equal(agentCtx.seo_targets.items.length, 40, 'Agent gets unified SEO Targets');
  assert.equal(agentCtx.seo_targets.stats.unique_seo_targets, 40);
  assert.equal(agentCtx.topics.items.length, 1);
  assert.equal(agentCtx.important_pages.total, 8);
});

test('WP1: pause stops after the current batch; restart recovery marks interrupted; resume continues from the ledger', async () => {
  const be = fakeBackend({ keywords: 200 });
  const tasks = fakeTasks();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-data-'));
  const store = new JsonStore(dir);
  const f = new Foundation({ call: be.call, runTask: tasks.runTask, store: () => store, dataDir: () => dataDir });
  await f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  f.pause(5);
  await wait(() => !f.runnerState(5).live);
  assert.equal(f.runnerState(5).status, 'paused');
  const evaluatedAtPause = [...be.state.ledger.values()].filter((v) => v !== 'retrieved').length;
  assert.ok(evaluatedAtPause < 200);

  // Simulate a crash mid-run: checkpoint says running, a new process recovers it as interrupted.
  store.save('site-5', { ...store.load('site-5'), status: 'running' });
  const f2 = new Foundation({ call: be.call, runTask: tasks.runTask, store: () => new JsonStore(dir), dataDir: () => dataDir });
  assert.equal(f2.recoverInterrupted(), 1);
  assert.equal(f2.runnerState(5).status, 'interrupted');
  await f2.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => f2.runnerState(5).status === 'done');
  assert.equal([...be.state.ledger.values()].filter((v) => v === 'retrieved').length, 0);
  assert.equal(be.state.proposals.length, 200, 'no keyword evaluated twice, none skipped');
  assert.equal(be.state.started, 2, 'resume reuses the same server run (start is idempotent)');
});

test('WP1: provider execution errors do not create correction loops; checkpoint keeps data', async () => {
  const be = fakeBackend({ keywords: 30 });
  const ok = fakeTasks({ failFirst: 1 });
  const store = new JsonStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-')));
  const f = new Foundation({ call: be.call, runTask: ok.runTask, store: () => store });
  await f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => !f.runnerState(5).live);
  assert.equal(f.runnerState(5).status, 'error');
  assert.equal(be.state.proposals.length, 0);

  const be2 = fakeBackend({ keywords: 30 });
  const bad = fakeTasks({ failFirst: 5 });
  const store2 = new JsonStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-')));
  const f2 = new Foundation({ call: be2.call, runTask: bad.runTask, store: () => store2 });
  await f2.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => !f2.runnerState(5).live);
  assert.equal(f2.runnerState(5).status, 'error');
  assert.match(f2.runnerState(5).error, /provider hiccup/);
  assert.equal(be2.state.proposals.length, 0);
});

test('KF deferred sync: a blocked PostgreSQL request does not block the next reasoning batch', async () => {
  const be = fakeBackend({ keywords: 100 });
  const tasks = fakeTasks();
  let releaseSync;
  const syncGate = new Promise((resolve) => { releaseSync = resolve; });
  let syncStarted = false;
  let activeSync = 0;
  let maxActiveSync = 0;
  const call = async (wf, action, method, data) => {
    if (action === 'propose') {
      activeSync += 1;
      maxActiveSync = Math.max(maxActiveSync, activeSync);
      if (!syncStarted) {
        syncStarted = true;
        await syncGate;
      }
      try { return await be.call(wf, action, method, data); } finally { activeSync -= 1; }
    }
    return be.call(wf, action, method, data);
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-deferred-'));
  const f = new Foundation({
    call, runTask: tasks.runTask, store: () => new JsonStore(root),
    dataDir: () => path.join(root, 'data'),
  });
  await f.run({ siteId: 31, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => syncStarted && tasks.calls.filter((x) => x.kind === 'foundation.survey').length === 2);
  const during = f.runnerState(31);
  assert.equal(during.progress.evaluated_local, 100);
  assert.equal(during.progress.pending_sync, 100);
  assert.notEqual(during.phase, 'review', 'Manager Review stays closed while sync is pending');
  releaseSync();
  await wait(() => f.runnerState(31).status === 'done');
  assert.equal(maxActiveSync, 1, 'only one sync request runs at a time');
  assert.deepEqual(f.runnerState(31).progress, {
    ...f.runnerState(31).progress, evaluated_local: 100, synced: 100, pending_sync: 0, remaining: 0,
  });
});

test('KF deferred sync: authorization/revision rejection keeps local JSON and stops before review', async () => {
  const be = fakeBackend({ keywords: 10 });
  const tasks = fakeTasks();
  let proposeCalls = 0;
  const call = async (wf, action, method, data) => {
    if (action === 'propose') {
      proposeCalls += 1;
      throw Object.assign(new Error('revision conflict'), { kind: 'rejected', status: 409 });
    }
    return be.call(wf, action, method, data);
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-sync-fatal-'));
  const f = new Foundation({
    call, runTask: tasks.runTask, store: () => new JsonStore(root),
    dataDir: () => path.join(root, 'data'),
  });
  await f.run({ siteId: 32, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => f.runnerState(32).status === 'error');
  const cp = f.runnerState(32);
  assert.equal(proposeCalls, 1);
  assert.equal(tasks.calls.filter((x) => x.kind === 'foundation.survey').length, 1);
  assert.equal(cp.progress.evaluated_local, 10);
  assert.equal(cp.progress.pending_sync, 10);
  assert.match(cp.error, /Sync bị từ chối.*revision conflict.*không gọi lại Provider/i);
  assert.notEqual(cp.phase, 'review');
});

test('KF Step2: non-contiguous ACP batch reads exact bounded projection and accepts Other/null Topic without retry', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-bounded-'));
  for (const name of ['survey-evaluation-rules.json', 'survey-master-strategy.json', 'survey-skill-catalog.json', 'survey-site-context.json', 'survey-industry-context.json']) {
    fs.writeFileSync(path.join(cwd, name), '{}');
  }
  const store = memStore();
  store.save('site-2', { contextPack: { workspaceDir: cwd } });
  let calls = 0;
  let captured = null;
  const ids = Array.from({ length: 50 }, (_, i) => `keyword:${i * 20 + 5}`);
  const f = new Foundation({
    call: async () => ({}), store: () => store,
    runTask: async (req) => {
      calls += 1;
      captured = req;
      return {
        conversationId: 'c-other',
        text: JSON.stringify({ items: ids.map((ref) => ({
          ref, decision: 'keep', topic_ref: null, new_topic: '', directions: [], relevance: 'support_expertise',
          skill_mapping: { classification: 'other', skill_node_id: null, evidence_status: 'sufficient' }, confidence: 0.8,
        })) }),
      };
    },
  });
  const result = await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 7,
    startLine: 5, endLine: 985, expectedIds: ids, directions: [], topics: [],
    strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: TEST_CATALOG,
    items: ids.map((ref) => ({ ref, phrase: `kw ${ref}` })),
  });
  assert.equal(calls, 1, 'valid Other/null Topic must not trigger correction');
  assert.equal(result.items.length, 50);
  assert.deepEqual(captured.workspaceFiles.map((x) => x.path), ['survey-batch-keywords.json']);
  const bounded = JSON.parse(captured.workspaceFiles[0].content);
  assert.equal(bounded.keywords.length, 50);
  assert.deepEqual(bounded.expected_keyword_ids, ids);
  // kf-survey.v4: the bounded batch file is the only Keyword source; the full inventory is never referenced.
  assert.match(captured.prompt, /the exact Keywords of this batch/);
  assert.doesNotMatch(captured.prompt, /keyword-inventory\.jsonl/);
  assert.doesNotMatch(captured.prompt, /READ only lines 5\.\.985/);
});

test('KF Step2: invalid JSON retries once, but projected context removes duplicate link-list metadata', async () => {
  const store = memStore();
  let calls = 0;
  const f = new Foundation({
    call: async () => ({}), store: () => store,
    runTask: async () => {
      calls += 1;
      return calls === 1
        ? { conversationId: 'bad', text: '{bad json' }
        : { conversationId: 'ok', text: JSON.stringify({ items: [{
          ref: 'keyword:1', decision: 'keep', relevance: 'core', classification: 'matched',
          industry_zone: 'core', skill_node_id: 'node-1', evidence_status: 'sufficient', topic_ref: null,
        }] }) };
    },
  });
  await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 1,
    directions: [], topics: [], strategy: { version: 1, body: {} }, skillCatalog: TEST_CATALOG,
    siteContext: {
      seo_targets: { total: 1, source: 'duplicate-meta', items: [{ ref: 'page:1', title: 'Target' }] },
      domain_link_list: { total: 1, items: [{ link: 'https://x.test', keyword: 'duplicate' }] },
      topics: { total: 0, items: [] },
    },
    items: [{ ref: 'keyword:1', phrase: 'balo' }],
  });
  assert.equal(calls, 2, 'invalid JSON is a retryable validation failure');
  const projected = f.siteContextForClassify({
    seo_targets: { total: 1, source: 'meta', items: [{ ref: 'page:1' }] },
    domain_link_list: { total: 1, items: [{ link: 'https://x.test' }] }, topics: { total: 0, items: [] },
  });
  assert.equal(projected.domain_link_list, undefined);
  assert.equal(projected.seo_targets.source, undefined);
  assert.equal(projected.seo_targets.items.length, 1);
});

test('KF compact JSON: parser selects the later complete block instead of retrying a malformed first block', () => {
  const items = Array.from({ length: 50 }, (_, i) => ({
    ref: `keyword:${i + 1}`, decision: 'keep', relevance: 'core', classification: 'matched',
    industry_zone: 'core', skill_node_id: 'node-core', evidence_status: 'sufficient', topic_ref: null,
  }));
  const malformed = `{"items":[${JSON.stringify(items[0])},{"ref":"keyword:2","reason":"unterminated`;
  const text = `preface\n\`\`\`manager-task\n${malformed}\n\`\`\`manager-task\n${JSON.stringify({ items })}\n\`\`\``;
  const parsed = parseOrientationResult(text);
  assert.equal(parsed.items.length, 50);
  assert.deepEqual(parsed.items.map((x) => x.ref), items.map((x) => x.ref));
});

test('KF compact JSON: safe recovery retains complete records and correction requests missing refs only', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-recovery-'));
  for (const name of ['survey-evaluation-rules.json', 'survey-master-strategy.json', 'survey-skill-catalog.json', 'survey-site-context.json', 'survey-industry-context.json']) {
    fs.writeFileSync(path.join(cwd, name), '{}');
  }
  const store = memStore();
  store.save('site-2', { contextPack: { workspaceDir: cwd } });
  const expected = ['keyword:1', 'keyword:2', 'keyword:3', 'keyword:4'];
  const compact = (ref) => ({
    ref, decision: 'keep', relevance: 'core', classification: 'matched', industry_zone: 'core',
    skill_node_id: 'node-core', evidence_status: 'sufficient', topic_ref: null, confidence: 0.8,
  });
  const calls = [];
  const f = new Foundation({
    call: async () => ({}), store: () => store,
    runTask: async (req) => {
      calls.push(req);
      if (calls.length === 1) {
        return { conversationId: 'partial', text: `\`\`\`manager-task\n{"items":[${JSON.stringify(compact(expected[0]))},${JSON.stringify(compact(expected[1]))},{"ref":"keyword:3","reason":"cut` };
      }
      const correction = JSON.parse(req.workspaceFiles[0].content);
      return { conversationId: 'corrected', text: JSON.stringify({ items: correction.expected_keyword_ids.map(compact) }) };
    },
  });
  const result = await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 22,
    directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: TEST_CATALOG,
    expectedIds: expected, items: expected.map((ref) => ({ ref, phrase: `phrase ${ref}` })),
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(calls[1].workspaceFiles[0].content).expected_keyword_ids, ['keyword:3', 'keyword:4']);
  assert.deepEqual(result.items.map((x) => x.ref), expected);
  assert.ok(result.items.every((x) => x.skill_mapping.evidence.keyword_ref === x.ref), 'snapshot identity is hydrated without repeating source text');
});

test('KF compact JSON: resume reuses a complete saved assistant block without another Provider call', async () => {
  const expected = ['keyword:1', 'keyword:2'];
  const compact = expected.map((ref) => ({
    ref, decision: 'keep', relevance: 'core', classification: 'matched', industry_zone: 'core',
    skill_node_id: 'node-core', evidence_status: 'sufficient', topic_ref: null,
  }));
  const malformed = `{"items":[${JSON.stringify(compact[0])},{"ref":"keyword:2","reason":"cut`;
  const savedText = `\`\`\`manager-task\n${malformed}\n\`\`\`manager-task\n${JSON.stringify({ items: compact })}\n\`\`\``;
  const store = memStore();
  store.save('site-2', { lastBatch: 22, lastConversationId: 'empty-retry-22' });
  let providerCalls = 0;
  const f = new Foundation({
    call: async () => ({}), store: () => store,
    runTask: async () => { providerCalls += 1; throw new Error('Provider must not run'); },
    getConversation: ({ conversationId }) => {
      if (conversationId === 'empty-retry-22') return { id: conversationId, messages: [{ role: 'user', text: 'retry' }] };
      if (conversationId === 'saved-22') return { id: conversationId, messages: [{ role: 'assistant', text: savedText }] };
      return null;
    },
    listConversations: () => [{ id: 'saved-22', title: 'Keyword Foundation · lô 22', task: { kind: 'foundation.survey' } }],
  });
  const result = await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 22,
    directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: TEST_CATALOG,
    expectedIds: expected, items: expected.map((ref) => ({ ref, phrase: `phrase ${ref}` })),
  });
  assert.equal(providerCalls, 0);
  assert.equal(result.recovered, true);
  assert.deepEqual(result.items.map((x) => x.ref), expected);
});

test('KF compact JSON: transport is smaller and normalizes to the backend contract without losing evidence', () => {
  const verbose = Array.from({ length: 50 }, (_, i) => ({
    ref: `keyword:${i + 1}`, decision: 'keep', reason: 'Diễn giải dài không cần cho Keyword bình thường.',
    topic_ref: null, new_topic: '', semantic_tags: [], quality_tags: [], directions: [], relevance: 'core',
    skill_mapping: {
      industry_zone: 'core', classification: 'matched', skill_node_id: 'node-core', secondary_node_ids: [],
      topic_idea_ref: '', strategy_fit: 'aligned', mapping_confidence: 0.85, evidence_status: 'sufficient',
      expansion_candidate: false, evidence: { keyword_ref: `keyword:${i + 1}`, article_ref: 'article:10', topic_ref: '', note: '' },
    },
    opportunity: { topic: '', skill_node_id: null, direction_id: '', idea: '', gap: '', evidence_note: '', cannibalization_risk: false },
    confidence: 0.85,
  }));
  const compact = verbose.map((x) => ({
    ref: x.ref, decision: 'keep', relevance: x.relevance, classification: 'matched', industry_zone: 'core',
    skill_node_id: 'node-core', evidence_status: 'sufficient', topic_ref: null, confidence: 0.85,
    evidence: { article_ref: 'article:10' },
  }));
  const before = Buffer.byteLength(JSON.stringify({ items: verbose }));
  const after = Buffer.byteLength(JSON.stringify({ items: compact }));
  assert.ok(after < before * 0.55, `compact ${after}B must be <55% of verbose ${before}B`);
  const normalized = normalizeSurveyItem(compact[0], { ref: compact[0].ref, phrase: 'source stays local' });
  assert.equal(validateSurveyItem(normalized), null);
  assert.equal(normalized.skill_mapping.evidence.keyword_ref, 'keyword:1');
  assert.equal(normalized.skill_mapping.evidence.article_ref, 'article:10');
  assert.equal(normalized.reason, undefined);
  assert.equal(normalized.opportunity, undefined);
});

test('KF recovery V2: persists 16 partial NDJSON records, then uses bounded recovery sub-batches', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-recovery-v2-'));
  const store = memStore();
  store.save('site-2', { contextPack: { workspaceDir: cwd } });
  const expected = Array.from({ length: 50 }, (_, i) => `keyword:${i + 1}`);
  const compact = (ref) => ({
    ref, decision: 'keep', relevance: 'core', classification: 'matched', industry_zone: 'core',
    skill_node_id: 'node-core', evidence_status: 'sufficient', topic_ref: null,
  });
  const requests = [];
  const persisted = [];
  const f = new Foundation({
    call: async () => ({}), store: () => store,
    runTask: async (req) => {
      const ids = req.workspaceFiles
        ? JSON.parse(req.workspaceFiles[0].content).expected_keyword_ids
        : expected;
      requests.push(ids);
      if (requests.length === 1) {
        const lines = ids.slice(0, 16).map((ref) => JSON.stringify(compact(ref)));
        lines.push('{"ref":"keyword:17","reason":"broken');
        return { conversationId: 'partial-16', text: `\`\`\`manager-task\n${lines.join('\n')}\n\`\`\`` };
      }
      if (requests.length === 2) return { conversationId: 'bad-correction', text: '{"ref":"keyword:17","reason":"broken' };
      return { conversationId: `sub-${requests.length}`, text: `\`\`\`manager-task\n${ids.map((ref) => JSON.stringify(compact(ref))).join('\n')}\n\`\`\`` };
    },
  });
  const result = await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'mock', batchNo: 23,
    directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: TEST_CATALOG,
    expectedIds: expected, items: expected.map((ref) => ({ ref, phrase: `phrase ${ref}` })),
    onPartial: ({ items }) => persisted.push(items.map((x) => x.ref)),
  });
  assert.equal(persisted[0].length, 16);
  assert.deepEqual(requests.map((ids) => ids.length), [50, 34, 15, 15, 4]);
  assert.deepEqual(result.items.map((x) => x.ref), expected);
  assert.equal(new Set(result.items.map((x) => x.ref)).size, 50);
});

test('KF recovery V2: restart seeds durable partial records and never requests them again', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-recovery-resume-'));
  const store = memStore();
  store.save('site-2', { contextPack: { workspaceDir: cwd } });
  const expected = Array.from({ length: 50 }, (_, i) => `keyword:${i + 1}`);
  const compact = (ref) => normalizeSurveyItem({
    ref, decision: 'keep', relevance: 'core', classification: 'matched', industry_zone: 'core',
    skill_node_id: 'node-core', evidence_status: 'sufficient', topic_ref: null,
  }, { ref });
  const seedItems = expected.slice(0, 16).map(compact);
  const requested = [];
  const f = new Foundation({
    call: async () => ({}), store: () => store,
    runTask: async (req) => {
      const ids = JSON.parse(req.workspaceFiles[0].content).expected_keyword_ids;
      requested.push(...ids);
      return { conversationId: 'resume-sub', text: ids.map((ref) => JSON.stringify({
        ref, decision: 'keep', relevance: 'core', classification: 'matched', industry_zone: 'core',
        skill_node_id: 'node-core', evidence_status: 'sufficient', topic_ref: null,
      })).join('\n') };
    },
  });
  const result = await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'mock', batchNo: 23,
    directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: TEST_CATALOG,
    expectedIds: expected, items: expected.slice(16).map((ref) => ({ ref, phrase: `phrase ${ref}` })), seedItems,
  });
  assert.equal(requested.length, 34);
  assert.ok(requested.every((ref) => !expected.slice(0, 16).includes(ref)));
  assert.deepEqual(result.items.map((x) => x.ref), expected);
});

// ---- B-KF-08: replay of the real batch #23 Owner E2E outputs (sanitized) -------------------------------
const B23_DIR = path.join(__dirname, 'fixtures', 'keyword-foundation-b23');
const B23 = JSON.parse(fs.readFileSync(path.join(B23_DIR, 'batch.json'), 'utf8'));
const B23_OUTPUTS = ['initial-50', 'correction-34', 'recovery-15a', 'recovery-15b', 'recovery-4']
  .map((name) => ({ name, text: fs.readFileSync(path.join(B23_DIR, `${name}.txt`), 'utf8') }));
const b23Source = (ref) => ({ ref, phrase: 'redacted', topic: B23.current_topics[ref] ? { ref: B23.current_topics[ref], name: 'redacted' } : null });

test('B-KF-08: real batch #23 NDJSON replays line by line; the whole payload is never parsed as one JSON', () => {
  for (const { name, text } of B23_OUTPUTS.filter((o) => o.name.startsWith('recovery'))) {
    assert.throws(() => JSON.parse(text.slice(text.indexOf('\n') + 1).replace(/```\s*$/, '')), /non-whitespace|Unexpected/, `${name} is multi-document NDJSON`);
    const items = recoverSurveyItems(text);
    assert.equal(items.length, new Set(items.map((x) => x.ref)).size, `${name}: no double collection`);
    assert.ok(items.length === 15 || items.length === 4, name);
  }
  // Correction answered a line-per-item legacy array: NDJSON pass and array scan must not both count it.
  const correction = recoverSurveyItems(B23_OUTPUTS[1].text);
  assert.equal(correction.length, new Set(correction.map((x) => x.ref)).size, 'correction records collected once');
  assert.ok(correction.length >= 10);
  // Malformed lines ("ref":"keyword":1336) are ignored without losing siblings.
  assert.ok(correction.every((x) => /^keyword:\d+$/.test(String(x.ref))));
});

test('B-KF-08: restating the current Topic is not a Topic move; a real move still requires a reason', () => {
  const ref = 'keyword:1378';
  const raw = recoverSurveyItems(B23_OUTPUTS[4].text).find((x) => x.ref === ref);
  assert.equal(raw.topic_ref, B23.current_topics[ref]);
  const same = normalizeSurveyItem(raw, b23Source(ref));
  assert.equal(same.topic_ref, null, 'unchanged Topic is dropped exactly like backend propose()');
  assert.equal(validateSurveyItem(same), null);
  const moved = normalizeSurveyItem({ ...raw, topic_ref: 'topic:999999' }, b23Source(ref));
  assert.equal(moved.topic_ref, 'topic:999999');
  assert.equal(validateSurveyItem(moved), 'actionable_reason_missing');
  assert.equal(validateSurveyItem(normalizeSurveyItem({ ...raw, topic_ref: 'topic:999999', reason: 'move' }, b23Source(ref))), null);
});

test('B-KF-08: conflicting duplicates are rejected, identical repeats count once', async () => {
  const rec = (ref, extra = {}) => JSON.stringify({ ref, decision: 'keep', relevance: 'core', classification: 'unclassified', industry_zone: 'unclassified', skill_node_id: null, evidence_status: 'insufficient', topic_ref: null, ...extra });
  const text = `\`\`\`manager-task\n${rec('keyword:1')}\n${rec('keyword:1')}\n${rec('keyword:2')}\n${rec('keyword:2', { relevance: 'junk' })}\n\`\`\``;
  const f = new Foundation({ call: async () => ({}), store: () => memStore(), runTask: async () => ({ conversationId: 'x', text }) });
  await assert.rejects(f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'mock', batchNo: 1,
    directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: TEST_CATALOG,
    expectedIds: ['keyword:1', 'keyword:2'], items: [{ ref: 'keyword:1' }, { ref: 'keyword:2' }],
  }), (err) => err.missingIds.length === 1 && err.missingIds[0] === 'keyword:2' && /conflicting_duplicate/.test(err.message));
});

test('B-KF-08: resume recovers batch #23 to 50/50 from saved outputs with zero Provider calls', async () => {
  const store = memStore();
  store.save('site-2', { lastBatch: 23, lastConversationId: 'b23-recovery-4' });
  const convs = B23_OUTPUTS.map((o, i) => ({ id: `b23-${o.name}`, title: `Keyword Foundation · lô 23 · ${o.name}`, text: o.text, order: i }));
  let providerCalls = 0;
  const persisted = [];
  const persistedIds = new Set(B23.persisted_partial_refs);
  const seedItems = B23.persisted_partial_refs.map((ref) => normalizeSurveyItem(
    recoverSurveyItems(B23_OUTPUTS.map((o) => o.text).join('\n')).find((x) => x.ref === ref), b23Source(ref),
  ));
  assert.ok(seedItems.every((x) => !validateSurveyItem(x)), 'durable 18 stay valid on re-validation');
  const f = new Foundation({
    call: async () => ({}), store: () => store,
    runTask: async () => { providerCalls += 1; throw new Error('Provider must not run'); },
    getConversation: ({ conversationId }) => {
      const c = convs.find((x) => x.id === conversationId);
      return c ? { id: c.id, messages: [{ role: 'user', text: 'prompt' }, { role: 'assistant', text: c.text }] } : null;
    },
    // newest first, with unrelated newer conversations in front (must not push batch #23 out of the window)
    listConversations: () => [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `other-${i}`, title: `Keyword Foundation · lô 230 · ${i}` })),
      ...[...convs].reverse(),
    ],
  });
  const missing = B23.expected_ids.filter((ref) => !persistedIds.has(ref));
  assert.equal(missing.length, 32);
  const result = await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'opencode', providerKind: 'acp', batchNo: 23,
    directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: TEST_CATALOG,
    expectedIds: B23.expected_ids, items: missing.map(b23Source), seedItems,
    onPartial: ({ items }) => persisted.push(items.length),
  });
  assert.equal(providerCalls, 0);
  assert.equal(result.recovered, true);
  assert.deepEqual(result.items.map((x) => x.ref), B23.expected_ids);
  assert.equal(new Set(result.items.map((x) => x.ref)).size, 50);
  assert.ok(result.items.every((x) => !validateSurveyItem(x)));
  assert.ok(persisted.every((n, i) => i === 0 || n >= persisted[i - 1]), 'partial count only grows');
});

test('WP6: generated directions are duplicate-checked; trend sources without url+date are dropped', async () => {
  assert.ok(similarity('Balo mua sỉ doanh nghiệp', 'Mua sỉ balo cho doanh nghiệp') >= 0.5);
  assert.ok(similarity('Balo du lịch', 'Túi xách công sở') < 0.2);
  const be = fakeBackend();
  const call = async (wf, action, method, data) => (action === 'scope' ? { growth: {} } : be.call(wf, action, method, data));
  const runTask = async () => ({ conversationId: 'c', text: '```manager-task\n{"proposals":[{"name":"Mua sỉ balo","goal":"B2B","trend_sources":[{"title":"x","url":"https://a.test","date":"2026-11-02"},{"title":"no date","url":"https://b.test"}]},{"name":"Balo học sinh","goal":"mùa tựu trường","trend_sources":[{"title":"made up","url":"","date":"2026-01-01"}]}]}\n```' });
  const f = new Foundation({ call, runTask, store: () => null });
  f.assertExpansionAllowed = async () => null; // prompt test; the expansion gate has its own tests (prepare-v2-model)
  const r = await f.proposeDirections({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  assert.equal(r.proposals[0].duplicate_of.name, 'Mua sỉ');
  assert.equal(r.proposals[0].trend_sources.length, 1);
  assert.equal(r.proposals[1].duplicate_of, null);
  assert.equal(r.proposals[1].trend_sources.length, 0);
});

// ---- WP1 gate in the Agent send path --------------------------------------------------------------------
test('WP1: a locked website refuses the Agent turn before the conversation changes; Generate needs one active Direction', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
  const conversations = new ConversationStore(path.join(dir, 'h'));
  const svc = new SessionService({ settingsStore: { get: () => ({ baseUrl: 'https://seo.test' }), getKey: () => 'k' }, conversations, providers: [], workspaceRoot: path.join(dir, 'w'), emit: () => {} });
  svc.seo = { profileId: 'p1', sites: [{ siteId: 5, languages: [{ code: 'vi' }], primaryLanguage: 'vi' }] };
  svc.assertDataLanguage = () => {};
  svc.defaultDataLanguage = () => 'vi';
  const conv = conversations.create('p1', 5, 'vi', 'mock');
  conversations.save(conv);
  let ctx = { locked: true, strategy: null };
  svc.manager = { foundationContext: async () => ctx };
  await assert.rejects(svc.send({ siteId: 5, dataLanguage: 'vi', provider: 'mock', conversationId: conv.id, text: 'Đề xuất bài mới' }), (e) => e.kind === 'foundation_required');
  assert.equal(conversations.get('p1', 5, 'vi', 'mock', conv.id).messages.length, 0, 'nothing written for a refused turn');

  ctx = { locked: false, strategy: { strategy_version: 3, selected_direction: null } };
  await assert.rejects(svc.send({ siteId: 5, dataLanguage: 'vi', provider: 'mock', conversationId: conv.id, text: '10 bài', mode: 'generate' }), (e) => e.kind === 'unsupported' && /Direction/.test(e.message));
  ctx = { locked: false, strategy: { strategy_version: 3, selected_direction: { id: 'dir_aaaaaa', name: 'Mua sỉ', status: 'paused' } } };
  await assert.rejects(svc.send({ siteId: 5, dataLanguage: 'vi', provider: 'mock', conversationId: conv.id, text: '10 bài', mode: 'generate', directionId: 'dir_aaaaaa' }), (e) => e.kind === 'unsupported');
  assert.equal(conversations.get('p1', 5, 'vi', 'mock', conv.id).messages.length, 0);
});

test('KF Step2: Native survey classifies file-backs large ACP payload under soft limit', async () => {
  let captured = null;
  const store = memStore();
  const f = new Foundation({
    call: async () => ({}),
    runTask: async (req) => {
      captured = req;
      const items = Array.from({ length: 50 }, (_, i) => ({
        ref: `keyword:${i + 1}`, decision: 'keep', relevance: 'core', confidence: 0.9,
        classification: 'matched', industry_zone: 'core', skill_node_id: 'n0', evidence_status: 'sufficient',
      }));
      return { conversationId: 'c-survey-fb', text: JSON.stringify({ items }) };
    },
    store: () => store,
  });
  const fatCtx = {
    company: 'Công ty Balo', website_type: 'production', short_description: 'x'.repeat(2000),
    seo_targets: { total: 40, items: Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, name: `Target ${i}`, url: `https://x.test/${i}`, note: 'n'.repeat(200) })) },
    verified_product_cats: { total: 29, items: Array.from({ length: 29 }, (_, i) => ({ term_id: i, name: `Cat ${i}`, body: 'c'.repeat(300) })) },
    domain_link_list: { total: 80, items: Array.from({ length: 80 }, (_, i) => ({ keyword: `kw${i}`, link: `https://x.test/l/${i}`, note: 'd'.repeat(120) })) },
    important_pages: { total: 6, items: Array.from({ length: 6 }, (_, i) => ({ title: `P${i}`, url: `https://x.test/p/${i}` })) },
    topics: { total: 10, items: Array.from({ length: 10 }, (_, i) => ({ ref: `topic:${i}`, name: `Topic ${i}`, keyword_count: 9 })) },
  };
  const items = Array.from({ length: 50 }, (_, i) => ({
    ref: `keyword:${i + 1}`, phrase: `balo ${i} ${'p'.repeat(40)}`, roles: ['focus'],
    target_url: `https://x.test/k/${i}`, topic_ref: 'topic:1', volume: 10, difficulty: 20,
  }));
  const catalogNodes = Array.from({ length: 40 }, (_, i) => ({
    id: `n${i}`, name: `Node ${i}`,
    topics: [{ id: `t${i}`, ideas: Array.from({ length: 8 }, (_, j) => ({ id: `i${i}_${j}`, name: `Idea ${i}.${j} ${'z'.repeat(80)}` })) }],
  }));
  const r = await f.classify({
    siteId: 2, dataLanguage: 'vi', provider: 'google-antigravity', providerKind: 'acp', batchNo: 2,
    directions: Array.from({ length: 5 }, (_, i) => ({
      id: `dir_${i}`, name: `Hướng ${i}`, goal: 'g'.repeat(80), content_ideas: Array.from({ length: 5 }, (_, j) => `Idea ${j} ${'y'.repeat(60)}`),
    })),
    topics: fatCtx.topics.items, strategy: {
      version: 4,
      body: {
        business_profile: 'B'.repeat(500), focus: 'f'.repeat(200), content_scope: 's'.repeat(200),
        restrictions: 'r'.repeat(100), core_topics: ['a', 'b'], foundation_summary: 'sum'.repeat(100),
        skill_node_ids: catalogNodes.map((n) => n.id),
      },
    },
    siteContext: fatCtx, skillCatalog: { catalog_revision: 3, nodes: catalogNodes },
    items,
  });
  assert.equal(r.fileBacked, true);
  assert.equal(r.items.length, 50);
  assert.ok(captured.workspaceFiles && captured.workspaceFiles[0].path === SURVEY_INPUT_FILE);
  assert.match(captured.prompt, /survey_payload_file/);
  assert.ok(Buffer.byteLength(captured.prompt, 'utf8') < ACP_SURVEY_INLINE_SOFT_LIMIT);
  assert.ok(Buffer.byteLength(captured.workspaceFiles[0].content, 'utf8') > ACP_SURVEY_INLINE_SOFT_LIMIT);
});

test('KF Step2: runner prefers survey checkpoint over idle orientation review (no Manager Review hijack)', async () => {
  const be = fakeBackend({ keywords: 50, orientationConfirmed: true });
  const store = memStore();
  store.save('orient-site-2', {
    status: 'idle', phase: 'review', kind: 'foundation.orientations',
    message: 'Orientation confirmed — ready for Manager review.',
  });
  store.save('site-2', {
    status: 'interrupted', phase: 'survey', kind: 'foundation.survey',
    lastBatch: 1, batches: 0, error: 'ACP truncated',
    message: 'Batch #2 thất bại — prompt truncated',
  });
  const f = new Foundation({ call: be.call, runTask: async () => ({ conversationId: 'x', text: '' }), store: () => store });
  const r = await f.runner(2);
  assert.equal(r.kind, 'foundation.survey');
  assert.equal(r.status, 'interrupted');
  assert.match(r.message || r.error || '', /Batch|truncated|thất bại/i);
  assert.notEqual(r.phase, 'review');
});

test('KF Step2: retrieved-only batch (evaluated=0) never enters review phase; empty evaluate errors at checkpoint', async () => {
  const be = fakeBackend({ keywords: 50 });
  const store = memStore();
  const f = new Foundation({
    call: be.call,
    runTask: async () => ({ conversationId: 'c-empty-eval', text: '```manager-task\n{"items":[]}\n```' }),
    store: () => store,
  });
  await f.run({ siteId: 9, dataLanguage: 'vi', provider: 'mock', providerKind: 'api' });
  await wait(() => !f.runnerState(9).live);
  const cp = f.runnerState(9);
  assert.equal(cp.status, 'error');
  assert.equal(cp.phase, 'error');
  assert.match(cp.error || cp.message || '', /evaluated=0|không trả đánh giá|bỏ sót|Survey|0\/50/i);
  assert.equal([...be.state.ledger.values()].filter((v) => v === 'retrieved').length, 0, 'local-first scheduler does not reserve server rows before validation');
  assert.equal(be.state.proposals.length, 0);
  assert.notEqual(cp.phase, 'review');
});

test('KF Step2: resume reuses pinned surveyContext — no second overview/site-context load', async () => {
  const be = fakeBackend({ keywords: 50 });
  const store = memStore();
  const calls = [];
  const wrap = async (wf, action, method, data) => {
    calls.push(action);
    return be.call(wf, action, method, data);
  };
  const tasks = fakeTasks();
  const f = new Foundation({ call: wrap, runTask: tasks.runTask, store: () => store });
  await f.run({ siteId: 21, dataLanguage: 'vi', provider: 'mock', providerKind: 'api' });
  await wait(() => f.runnerState(21).status === 'done');
  const overviewCalls = calls.filter((a) => a === 'overview').length;
  assert.equal(overviewCalls, 1);
  assert.ok(store.load('site-21').surveyContext);
  assert.equal(store.load('site-21').surveyContext.runRef, 'fnd_run000001');

  // Simulate crash after context pin mid next run: inject snapshot and ensure reuse path.
  const f2 = new Foundation({ call: wrap, runTask: tasks.runTask, store: () => store });
  const snap = await f2.loadSurveyContext(21, 'fnd_run000001');
  assert.equal(snap.reused, true);
  assert.equal(calls.filter((a) => a === 'overview').length, overviewCalls, 'reuse must not call overview again');
});

test('KF Step2: transient offline on overview retries then succeeds; checkpoint preserved', async () => {
  const be = fakeBackend({ keywords: 50 });
  const store = memStore();
  let overviewFails = 2;
  const wrap = async (wf, action, method, data) => {
    if (action === 'overview' && overviewFails > 0) {
      overviewFails -= 1;
      throw Object.assign(new Error('SEO-OPS timeout after 20000ms (GET manager/workflows/foundation/overview).'), {
        kind: 'timeout', method: 'GET', path: 'manager/workflows/foundation/overview',
      });
    }
    return be.call(wf, action, method, data);
  };
  const tasks = fakeTasks();
  const f = new Foundation({ call: wrap, runTask: tasks.runTask, store: () => store });
  await f.run({ siteId: 22, dataLanguage: 'vi', provider: 'mock', providerKind: 'api' });
  await wait(() => f.runnerState(22).status === 'done', 8000);
  assert.equal(overviewFails, 0);
  assert.equal(f.runnerState(22).status, 'done');
  assert.equal(be.state.proposals.length, 50);
});

test('KF Step2: server pending coverage after local evaluation blocks Manager Review', async () => {
  const be = fakeBackend({ keywords: 10 });
  // Simulate a server that accepts the idempotent payload but still reports incomplete coverage.
  const orig = be.call;
  be.call = async (wf, action, method, data) => {
    if (action === 'propose') {
      const res = await orig(wf, action, method, data);
      return { ...res, coverage: { inventory_total: 10, retrieved: 10, evaluated: 0, proposed: 0, pending: 10 } };
    }
    if (action === 'status') {
      const st = await orig(wf, action, method, data);
      return { ...st, coverage: { ...(st.coverage || {}), inventory_total: 10, evaluated: 0, pending: 10, retrieved: 10 } };
    }
    return orig(wf, action, method, data);
  };
  const store = memStore();
  const f = new Foundation({
    call: be.call,
    runTask: fakeTasks().runTask,
    store: () => store,
  });
  await f.run({ siteId: 11, dataLanguage: 'vi', provider: 'mock', providerKind: 'api' });
  await wait(() => !f.runnerState(11).live);
  const cp = f.runnerState(11);
  assert.equal(cp.status, 'error');
  assert.match(cp.error || cp.message || '', /pending|Survey chưa đủ|Manager Review/i);
  assert.notEqual(cp.phase, 'review');
});

test('WP4: Agent context carries the Master Strategy, the selected Direction and the create-first growth rules', async () => {
  const { ManagerService } = require('../src/main/manager-service');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-'));
  const adapter = { id: 'seo-ops', resourceType: 'site', view: () => ({ resources: [] }), bindingCatalog: () => [] };
  const m = new ManagerService({ adapter, rootDir: dir, profileId: () => 'p1' });
  m.dataSnapshot = async () => ({ status: 'ok', values: {} });
  m.planV2Context = async () => null;
  const ctx = m.ctx();
  ctx.templates.agentView = () => []; ctx.templates.catalog = () => []; ctx.plans.contractCatalog = () => [];
  const foundation = { strategy: { strategy_version: 4, new_article_ratio: null, directions: [{ id: 'dir_aaaaaa', name: 'Mua sỉ' }], selected_direction: { id: 'dir_aaaaaa', name: 'Mua sỉ', status: 'active' } }, scope: { growth: { keywords: 10 } } };
  const text = await m.agentContext({ siteId: 5, dataLanguage: 'vi', foundation, mode: 'generate' });
  assert.match(text, /"master_strategy"/);
  assert.match(text, /ONE Direction: "Mua sỉ"/);
  assert.match(text, /create-first/);
  assert.match(text, /do not propose cleanup/);
  assert.match(text, /never fabricate search volumes/);
  assert.match(text, /ratio is not configured/);
  assert.match(text, /Generate request/);
  const none = await m.agentContext({ siteId: 5, dataLanguage: 'vi' });
  assert.match(none, /tell them to switch the website picker/); m.commandDock = true;
  assert.match(await m.agentContext({ siteId: 5, dataLanguage: 'vi' }), /several websites or the whole cluster[^\n]*command bar \(Ctrl\+K\)/); m.commandDock = false;
  assert.doesNotMatch(none, /master_strategy/);
});

test('KF Skill Map UI: run status and zero-count classification buckets render below Radar', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/views/FoundationView.jsx'), 'utf8');
  assert.match(source, /SEO Skill Map: Unavailable/);
  // KF V5.2: a finished Survey is Survey Coverage, not official Coverage; Skill Coverage official ≠ Survey Preview.
  assert.match(source, /Survey Coverage:/);
  assert.match(source, /Survey hoàn tất — chưa phải dữ liệu chính thức/);
  assert.match(source, /Skill Coverage chính thức/);
  assert.match(source, /Độ phủ kỹ năng \(ước tính từ khảo sát\)/);
  assert.doesNotMatch(source, /'Coverage chính thức' : 'Partial Coverage'/);
  // Bucket labels/data live in the shared component; rendered parents are covered in classification-buckets.test.js.
  assert.ok(source.includes("import { ClassificationBuckets } from './ClassificationBuckets';"));
  assert.match(source, /skillMetrics && skillMetrics\.run_ref && skillMetrics\.node_coverage/);
  assert.ok(source.lastIndexOf('<ClassificationBuckets metrics={skillMetrics}') > source.indexOf('data-fnd="overview-radar"'));
});

// ---- B-KF-20: Provider quota notice (live run fnd_01m9n1dsgkcqrfd8601q3af4ys, batch #43, Antigravity) ----------
const { providerQuotaNotice } = require('../src/main/adapters/seo-ops/foundation');
// Exact assistant text saved for batch #43 (all 6 requests carried the same notice).
const B43_QUOTA_RAW = '\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 13h8m34s.\n';

test('B-KF-20: batch #43 raw output is a Provider quota notice with a reset time', () => {
  const q = providerQuotaNotice(B43_QUOTA_RAW, new Date('2026-12-12T12:02:56.529Z'));
  assert.ok(q);
  assert.equal(q.reset_in, '13h8m34s');
  assert.equal(q.reset_at, '2026-12-13T01:11:30.529Z');
  assert.match(q.notice, /^Individual quota reached/);
  const noReset = providerQuotaNotice('Rate limit exceeded. Try again later.');
  assert.ok(noReset);
  assert.equal(noReset.reset_at, null);
});

test('B-KF-20: business survey outputs are never taken for a quota notice', () => {
  const fx = path.join(__dirname, 'fixtures');
  const real = [
    fs.readFileSync(path.join(fx, 'keyword-foundation-b22', 'v4-output.txt'), 'utf8'),
    ...['initial-50', 'correction-34', 'recovery-15a', 'recovery-15b', 'recovery-4'].map((n) => fs.readFileSync(path.join(fx, 'keyword-foundation-b23', `${n}.txt`), 'utf8')),
  ];
  for (const text of real) assert.equal(providerQuotaNotice(text), null);
  // A fenced answer that mentions quota inside data, bare JSON, empty text and ordinary prose stay business output.
  assert.equal(providerQuotaNotice('```manager-task\n{"ref":"keyword:1","note":"quota reached"}\n```'), null);
  assert.equal(providerQuotaNotice('{"ref":"keyword:1","phrase":"rate limit exceeded"}'), null);
  assert.equal(providerQuotaNotice(''), null);
  assert.equal(providerQuotaNotice('Tôi không đọc được file survey-batch-keywords.json.'), null);
  assert.equal(providerQuotaNotice('Balo du lịch hạn mức quota cao — gợi ý nội dung.'), null);
});

test('B-KF-20: classify replay of batch #43 stops after 1 request with provider_quota_exhausted', async () => {
  const ids = Array.from({ length: 50 }, (_, i) => `keyword:${9799 + i}`);
  const store = memStore();
  const calls = [];
  const partial = [];
  const f = new Foundation({
    call: async () => ({}), store: () => store, workspaceDir: () => fs.mkdtempSync(path.join(os.tmpdir(), 'kf-b20-')),
    runTask: async (r) => { calls.push(r); return { conversationId: `c${calls.length}`, text: B43_QUOTA_RAW, metrics: { totalMs: 8235 } }; },
  });
  await assert.rejects(
    f.classify({
      siteId: 2, dataLanguage: 'vi', provider: 'google-antigravity', providerKind: 'acp', batchNo: 43, expectedIds: ids,
      directions: [], topics: [], strategy: { version: 1, body: {} }, siteContext: {}, skillCatalog: TEST_CATALOG,
      items: ids.map((ref) => ({ ref, phrase: ref, type: 'normal' })),
      onPartial: ({ items }) => partial.push(...items),
    }),
    (err) => {
      assert.equal(err.kind, 'provider_quota_exhausted');
      assert.doesNotMatch(err.message, /manager-task/);
      assert.match(err.message, /hết quota tại lô #43/);
      assert.equal(err.providerQuota.provider, 'google-antigravity');
      assert.equal(err.providerQuota.reset_in, '13h8m34s');
      assert.ok(err.providerQuota.reset_at);
      assert.equal(err.missingIds.length, 50);
      return true;
    },
  );
  assert.equal(calls.length, 1, '1 request instead of 6: no correction, no recovery sub-batch');
  assert.equal(partial.length, 0);
});

test('B-KF-20: run stops on quota, keeps run/ledger/model pin, counters reconcile with the ledger; Retry surveys only the rest', async () => {
  const be = fakeBackend({ keywords: 120 });
  const ok = fakeTasks();
  let surveyCalls = 0;
  let quotaOn = true;
  const runTask = async (req) => {
    if (req.kind === 'foundation.survey') {
      surveyCalls += 1;
      // Batches 1-2 answer; batch 3 hits the quota (exactly like live batch #43).
      if (quotaOn && surveyCalls >= 3) return { conversationId: `q-${surveyCalls}`, text: B43_QUOTA_RAW, model: { model: 'other-model', thoughtLevel: 'high' } };
    }
    return ok.runTask(req);
  };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-data-'));
  const store = new JsonStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-')));
  const f = new Foundation({ call: be.call, runTask, store: () => store, dataDir: () => dataDir });
  await f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => !f.runnerState(5).live);
  const cp = f.runnerState(5);
  assert.equal(cp.status, 'error');
  assert.equal(cp.errorKind, 'provider_quota_exhausted');
  assert.equal(cp.providerQuota.reset_in, '13h8m34s');
  assert.doesNotMatch(cp.error, /manager-task/);
  assert.equal(surveyCalls, 3, 'quota batch used a single request');
  const evaluated = [...be.state.ledger.values()].filter((v) => v !== 'retrieved').length;
  assert.equal(be.state.proposals.length, 100, 'batches before the quota are synced');
  assert.equal(cp.coverageSource, 'backend_ledger');
  assert.equal(cp.coverage.evaluated, (await be.call('foundation', 'status', 'GET', { site_id: 5 })).coverage.evaluated, 'checkpoint coverage = backend ledger at the stop');
  assert.ok(evaluated >= 100);
  const runRef = cp.runRef;
  const pinBefore = JSON.stringify(cp.modelPin || null);
  assert.ok(!JSON.stringify(cp.modelPin || {}).includes('other-model'), 'a quota reply never changes the model pin');

  // Retry after the quota resets: same run, only the remaining 20 Keywords go to the Provider.
  quotaOn = false;
  const before = surveyCalls;
  await f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => f.runnerState(5).status === 'done');
  const after = f.runnerState(5);
  assert.equal(after.runRef, runRef);
  assert.equal(after.errorKind, null);
  assert.equal(after.providerQuota, null);
  assert.equal(JSON.stringify(after.modelPin || null), pinBefore);
  assert.equal(surveyCalls - before, 1, 'one batch for the 20 remaining Keywords');
  assert.equal(be.state.proposals.length, 120, 'no Keyword evaluated twice, none skipped');
  assert.equal(be.state.started, 2, 'Retry reuses the same server run');
});

// ---- Resume with another Provider (Owner switch after quota) ---------------------------------------------------
function switchHarness({ validate = async () => ({ ok: true, effective: { modelName: 'DeepSeek V4.1 Flash Free', thoughtLevelName: 'Default' } }), quotaBlock = null } = {}) {
  const be = fakeBackend({ keywords: 120 });
  const ok = fakeTasks();
  const prefs = { agy: { model: 'gemini-4-hydrogen', thoughtLevel: 'low' }, opencode: { model: 'opencode/deepseek-v4.1-flash-free', thoughtLevel: null } };
  const h = { be, prefs, quota: true, survey: [], validated: [] };
  const runTask = async (req) => {
    if (req.kind === 'foundation.survey') {
      h.survey.push({ provider: req.provider, sessionConfig: req.sessionConfig });
      if (h.quota && req.provider === 'agy' && h.survey.length >= 3) return { conversationId: `q-${h.survey.length}`, text: B43_QUOTA_RAW };
    }
    return ok.runTask(req);
  };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-data-'));
  h.store = new JsonStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-')));
  h.f = new Foundation({
    call: be.call, runTask, store: () => h.store, dataDir: () => dataDir,
    providerPrefs: (id) => prefs[id] || {},
    validateProviderSelection: async (id) => { h.validated.push(id); return validate(id); },
    ...(quotaBlock ? { providerQuotaBlock: (id, model) => quotaBlock(id, model) } : {}),
  });
  return h;
}
async function stopOnQuota(h) {
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'agy' });
  await wait(() => !h.f.runnerState(5).live);
  assert.equal(h.f.runnerState(5).errorKind, 'provider_quota_exhausted');
  return h.f.runnerState(5);
}

test('Provider switch on Resume: OpenCode uses its saved Model/Thinking, same run, only the remaining Keywords, history kept', async () => {
  const h = switchHarness();
  const stopped = await stopOnQuota(h);
  assert.equal(stopped.modelPin.provider, 'agy');
  assert.equal(stopped.modelPin.model, 'gemini-4-hydrogen');
  const asked = h.survey.length;
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'opencode' });
  await wait(() => h.f.runnerState(5).status === 'done');
  const cp = h.f.runnerState(5);
  assert.deepEqual(h.validated, ['opencode'], 'new Provider validated once before the pin changed');
  assert.equal(cp.runRef, stopped.runRef);
  assert.equal(cp.promptPin, stopped.promptPin);
  assert.equal(cp.modelPin.provider, 'opencode');
  assert.equal(cp.modelPin.model, 'opencode/deepseek-v4.1-flash-free');
  assert.equal(cp.modelPin.source, 'prefs_at_provider_switch');
  assert.equal(cp.pinHistory.length, 1);
  assert.equal(cp.pinHistory[0].from.model, 'gemini-4-hydrogen');
  const after = h.survey.slice(asked);
  assert.equal(after.length, 1, 'only the 20 remaining Keywords (one batch)');
  assert.ok(after.every((r) => r.provider === 'opencode' && r.sessionConfig && r.sessionConfig.model === 'opencode/deepseek-v4.1-flash-free'));
  assert.equal(h.be.state.proposals.length, 120, 'no Keyword lost or evaluated twice');
  assert.equal(h.be.state.started, 2, 'same server run');
  const { FoundationResultStore } = require('../src/main/adapters/seo-ops/foundation-result-store');
  const rs = new FoundationResultStore(h.store);
  const rows = rs.listSynced(cp.runRef).sort((a, b) => a - b).map((n) => rs.getBatch(cp.runRef, n));
  assert.deepEqual(rows.map((r) => [r.provider, r.model]), [['agy', 'gemini-4-hydrogen'], ['agy', 'gemini-4-hydrogen'], ['opencode', 'opencode/deepseek-v4.1-flash-free']], 'each batch keeps its own Provider/Model');
});

test('Same Provider: a pinned Model the account no longer offers is replaced by the saved Model; an offered one keeps the pin', async () => {
  let models = ['gemini-4-hydrogen', 'gemini-helium'];
  const h = switchHarness({ validate: async () => ({ ok: true, effective: { modelName: 'Gemini Helium' }, models }) });
  const stopped = await stopOnQuota(h);
  h.prefs.agy = { model: 'gemini-helium', thoughtLevel: 'high' };
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'agy' });
  await wait(() => !h.f.runnerState(5).live);
  assert.equal(h.f.runnerState(5).modelPin.model, 'gemini-4-hydrogen', 'still offered: the pin stays');
  models = ['gemini-helium'];
  h.quota = false;
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'agy' });
  await wait(() => h.f.runnerState(5).status === 'done');
  const cp = h.f.runnerState(5);
  assert.equal(cp.runRef, stopped.runRef);
  assert.equal(cp.modelPin.model, 'gemini-helium');
  assert.equal(cp.pinHistory[0].from.model, 'gemini-4-hydrogen');
  assert.equal(h.survey[h.survey.length - 1].sessionConfig.model, 'gemini-helium');
  assert.equal(h.be.state.proposals.length, 120, 'no Keyword lost or evaluated twice');
});

test('Same Provider: an explicit repin takes the saved Model/Thinking; without it the pin stays', async () => {
  const h = switchHarness({ validate: async () => ({ ok: true, models: ['gemini-4-hydrogen'] }) });
  const stopped = await stopOnQuota(h);
  h.prefs.agy = { model: 'gemini-4-hydrogen', thoughtLevel: 'low' };
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'agy' });
  await wait(() => !h.f.runnerState(5).live);
  assert.equal(h.f.runnerState(5).modelPin.thoughtLevel, stopped.modelPin.thoughtLevel, 'no repin: the pin stays');
  h.quota = false;
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'agy', repin: true });
  await wait(() => h.f.runnerState(5).status === 'done');
  const cp = h.f.runnerState(5);
  assert.equal(cp.runRef, stopped.runRef);
  assert.equal(cp.modelPin.thoughtLevel, 'low');
  assert.equal(cp.pinHistory.length, 1);
  assert.equal(h.survey[h.survey.length - 1].sessionConfig.thoughtLevel, 'low');
  assert.equal(h.be.state.proposals.length, 120, 'no Keyword lost or evaluated twice');
});

test('Provider switch: failed validation changes nothing (pin, checkpoint, backend run)', async () => {
  const h = switchHarness({ validate: async () => ({ ok: false, error: 'Model đã chọn không có trong catalog hiện tại: x' }) });
  const stopped = await stopOnQuota(h);
  const startedBefore = h.be.state.started;
  const asked = h.survey.length;
  await assert.rejects(h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'opencode' }), (e) => e.kind === 'rejected' && /Execution pin giữ nguyên \(agy/.test(e.message));
  const cp = h.f.runnerState(5);
  assert.deepEqual(cp.modelPin, stopped.modelPin);
  assert.equal(cp.provider, 'agy');
  assert.equal(cp.errorKind, 'provider_quota_exhausted', 'the stopped state is kept');
  assert.equal(h.be.state.started, startedBefore, 'backend run not touched');
  assert.equal(h.survey.length, asked, 'no Provider call');
});

test('Provider switch: Retry with the same Provider keeps the pin and never validates; quota stop is unchanged (B-KF-20)', async () => {
  const h = switchHarness();
  const stopped = await stopOnQuota(h);
  const asked = h.survey.length;
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'agy' });
  await wait(() => !h.f.runnerState(5).live);
  const cp = h.f.runnerState(5);
  assert.equal(cp.errorKind, 'provider_quota_exhausted');
  assert.equal(h.survey.length - asked, 1, 'quota still stops after one request');
  assert.deepEqual(h.validated, []);
  assert.equal(cp.modelPin.model, stopped.modelPin.model);
  assert.equal(cp.modelPin.provider, 'agy');
  h.quota = false;
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'agy' });
  await wait(() => h.f.runnerState(5).status === 'done');
  assert.equal(h.f.runnerState(5).modelPin.model, 'gemini-4-hydrogen');
  assert.equal(h.be.state.proposals.length, 120);
});

test('Provider switch: a legacy pin without provider (checkpoint provider already overwritten) is recognised from batch history', async () => {
  const h = switchHarness();
  await stopOnQuota(h);
  // Live state after the failed OpenCode Retry: provider=opencode in the checkpoint, pin still Antigravity's, no provider field.
  const cur = h.store.load('site-5');
  const { provider: _p, ...legacyPin } = cur.modelPin;
  h.store.save('site-5', { ...cur, provider: 'opencode', modelPin: legacyPin });
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'opencode' });
  await wait(() => h.f.runnerState(5).status === 'done');
  const cp = h.f.runnerState(5);
  assert.deepEqual(h.validated, ['opencode']);
  assert.equal(cp.modelPin.model, 'opencode/deepseek-v4.1-flash-free');
  assert.equal(cp.pinHistory[0].from.provider, 'agy');
  assert.equal(h.be.state.proposals.length, 120);
});

test('Shared quota hold: Foundation.run refuses a held Provider/Model before the backend; another Provider continues the same run', async () => {
  let held = false;
  const hold = { scope: 'model', model: 'gemini-4-hydrogen', modelName: 'Gemini 4 Hydrogen', reset_at: '2026-12-13T01:11:30.529Z', reset_estimated: false };
  const h = switchHarness({ quotaBlock: (id, model) => (held && id === 'agy' && model === 'gemini-4-hydrogen' ? hold : null) });
  const stopped = await stopOnQuota(h);
  held = true;
  const started = h.be.state.started;
  const asked = h.survey.length;
  const snapshot = JSON.stringify(h.store.load('site-5'));
  await assert.rejects(h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'agy' }), (e) => e.kind === 'provider_quota_exhausted' && /Gemini 4 Hydrogen/.test(e.message) && e.providerQuota.reset_at === hold.reset_at);
  assert.equal(h.be.state.started, started, 'backend run untouched');
  assert.equal(h.survey.length, asked, 'no Provider call');
  assert.equal(JSON.stringify(h.store.load('site-5')), snapshot, 'checkpoint unchanged');
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'opencode' });
  await wait(() => h.f.runnerState(5).status === 'done');
  assert.equal(h.f.runnerState(5).runRef, stopped.runRef);
  assert.equal(h.be.state.proposals.length, 120);
});

// ---- Per-record validation failure is deferred, not blocking (live batch #44, keyword:9861) --------------------
function deferHarness({ badRefs = ['keyword:7'], badUntil = Infinity } = {}) {
  const be = fakeBackend({ keywords: 120 });
  const ok = fakeTasks();
  const h = { be, asks: [], badAnswers: 0 };
  const runTask = async (req) => {
    const out = await ok.runTask(req);
    if (req.kind !== 'foundation.survey') return out;
    const body = JSON.parse(out.text.replace(/^```manager-task\n/, '').replace(/\n```$/, ''));
    h.asks.push(body.items.filter((it) => it.ref !== 'keyword:99999').map((it) => it.ref));
    for (const it of body.items) {
      if (badRefs.includes(it.ref) && h.badAnswers < badUntil) {
        h.badAnswers += 1;
        // Live shape: decision quarantine but `classification: "quarantine"` and no industry_zone.
        Object.assign(it, { relevance: 'junk', classification: 'quarantine', decision: 'quarantine', reason: 'truncated anchor' });
        delete it.industry_zone; delete it.skill_node_id;
      }
    }
    return { ...out, text: `\`\`\`manager-task\n${JSON.stringify(body)}\n\`\`\`` };
  };
  h.store = new JsonStore(fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-')));
  h.f = new Foundation({ call: be.call, runTask, store: () => h.store, dataDir: () => fs.mkdtempSync(path.join(os.tmpdir(), 'fnd-data-')) });
  h.evaluated = () => [...be.state.ledger.entries()].filter(([, v]) => v !== 'retrieved' && v !== 'queued').map(([k]) => k);
  return h;
}

test('Deferred Keyword: valid records of the batch are synced, the survey continues, one bounded end pass, then a clear stop without fake coverage', async () => {
  const h = deferHarness();
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => !h.f.runnerState(5).live, 10000);
  const cp = h.f.runnerState(5);
  assert.equal(cp.status, 'error');
  assert.equal(cp.errorKind, 'deferred_unresolved');
  assert.match(cp.error, /keyword:7 \(invalid_classification\)/);
  assert.deepEqual(Object.keys(cp.deferredRefs), ['keyword:7']);
  assert.equal(h.be.state.proposals.length, 119, 'all other Keywords synced; the invalid one is never auto-classified');
  assert.ok(!h.be.state.proposals.some((p) => p.ref === 'keyword:7'));
  const asked7 = h.asks.filter((a) => a.includes('keyword:7')).length;
  assert.ok(asked7 >= 2 && asked7 <= 8, `bounded retries for the bad Keyword (${asked7})`);
  assert.ok(h.asks.some((a) => a.length === 1 && a[0] === 'keyword:7'), 'end pass asks only the deferred Keyword');
  assert.notEqual(cp.phase, 'review', 'Manager Review not opened');
});

test('Deferred Keyword: a valid answer in the end pass completes the survey', async () => {
  const h = deferHarness({ badUntil: 3 });
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => h.f.runnerState(5).status === 'done', 10000);
  const cp = h.f.runnerState(5);
  assert.equal(h.be.state.proposals.length, 120);
  assert.equal(cp.deferredCount, 0);
});

test('Deferred Keyword: Retry after the stop asks only the deferred Keyword; many invalid records still stop the batch (no mass deferral)', async () => {
  const h = deferHarness();
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => !h.f.runnerState(5).live, 10000);
  const before = h.asks.length;
  // Agent fixed (e.g. Owner changed Model): Retry.
  h.badAnswers = Infinity;
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => h.f.runnerState(5).status === 'done', 10000);
  assert.deepEqual(h.asks.slice(before), [['keyword:7']]);
  assert.equal(h.be.state.proposals.length, 120);

  const many = deferHarness({ badRefs: Array.from({ length: 20 }, (_, i) => `keyword:${i + 1}`) });
  await many.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => !many.f.runnerState(5).live, 10000);
  const m = many.f.runnerState(5);
  assert.equal(m.status, 'error');
  assert.equal(m.errorKind, 'unsupported', '20/50 invalid is not a per-record problem: stop as before');
  assert.equal(many.be.state.proposals.length, 0);
});

test('Deferred Keyword: Retry on a partial batch left by the old behaviour (live #44: 49/50) saves the 49, defers the 1 and continues', async () => {
  const bad = Array.from({ length: 20 }, (_, i) => `keyword:${i + 1}`);
  const h = deferHarness({ badRefs: bad });
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => !h.f.runnerState(5).live, 10000);
  const runRef = h.f.runnerState(5).runRef;
  const { FoundationResultStore } = require('../src/main/adapters/seo-ops/foundation-result-store');
  const rs = new FoundationResultStore(h.store);
  assert.ok(rs.incompleteBatch(runRef), 'a partial batch exists (stopped, not synced)');
  // Owner Retry: only keyword:1 stays invalid now.
  bad.splice(1);
  await h.f.run({ siteId: 5, dataLanguage: 'vi', provider: 'mock' });
  await wait(() => !h.f.runnerState(5).live, 10000);
  const cp = h.f.runnerState(5);
  assert.equal(cp.errorKind, 'deferred_unresolved');
  assert.deepEqual(Object.keys(cp.deferredRefs), ['keyword:1']);
  assert.equal(h.be.state.proposals.length, 119, 'the partial batch valid records were synced and the rest of the inventory surveyed');
  assert.equal(rs.incompleteBatch(runRef), null);
});

// ---- KF V5.2 Manager Review (Architect 2026-12-13): tabs, decide scope, Nghi vấn, Skill Map structure ----------------
test('KF Manager Review V2: dashboard is read-only and decisions are individual', () => {
  const view = fs.readFileSync(path.join(__dirname, '../src/renderer/views/FoundationView.jsx'), 'utf8');
  assert.ok(view.includes("['case_study', 'Case Study']"));
  assert.doesNotMatch(view, /TopicProposalGroups|'new_topic'/);
  assert.match(view, /data-act="doubt-assign"/);
  assert.match(view, /data-fnd="individual-review"/);
  assert.match(view, /YES — Xác nhận/);
  assert.match(view, /NO — Từ chối/);
  assert.doesNotMatch(view, /Case trước|Case tiếp theo/);
  assert.doesNotMatch(view, /data-fnd="review-mode"/);
  assert.match(view, /data-act="quick-review"/);
  assert.match(view, /`Duyệt nhanh \(\$\{quickPending\}\)`/);
  assert.match(view, /Backend chưa hỗ trợ Quick Review/);
  assert.match(view, /hasOwnProperty\.call\(q, 'pending_owner'\)/);
  assert.match(view, /data-fnd="foundation-status"/);
  assert.match(view, /FoundationStatusSummary/);
  assert.doesNotMatch(view, /queue\(cat\)\.pending_owner \|\| 0/);
  assert.equal((view.match(/data-act="fnd-apply"/g) || []).length, 1);
  assert.equal((view.match(/data-act="fnd-retry"/g) || []).length, 1);
  assert.equal((view.match(/data-act="fnd-verify"/g) || []).length, 1);
  assert.match(view, /setQuickCompleted\(\(n\) => n \+ 1\)/);
  assert.match(view, /function normalizeReviewItem/);
  assert.match(view, /quality_flags: item\.quality_flags \|\| p\.quality_flags \|\| p\.quality_tags/);
  assert.match(view, /setReviewCase\(fresh\.items\[0\] \|\| null\)/);
  assert.match(view, /Bỏ tag CASE_STUDY/);
  assert.match(view, /function ReviewExplanation/);
  assert.match(view, /data-fnd="case-explanation"/);
  assert.match(view, /related_articles_count/);
  assert.doesNotMatch(view, /fnd-case-grid|fnd-case-evidence/);
  const reviewModal = view.slice(view.indexOf('<section className="fnd-review-modal"'), view.indexOf('</section>', view.indexOf('<section className="fnd-review-modal"')));
  assert.doesNotMatch(reviewModal, /Skill Node|Catalog Topic|Canonical Tags|Confidence|Quality flags|<b>Reason<\/b>|<b>Evidence<\/b>/);
  assert.doesNotMatch(view, /approve-selected|reject-selected|approve-category|reject-category/);
  assert.doesNotMatch(view, /data-fnd="quarantine-row-actions"|data-fnd="doubt-row-actions"/);
  assert.doesNotMatch(view, /data-act="view-structure"/);
  assert.match(view, /navigationOnly showWebsiteTopic=\{false\} onSelectionChange=\{selectSkillScope\}/);
  assert.doesNotMatch(view, /data-fnd="structure-mode"|data-mode="preview"|Survey Preview \(chưa Apply\)/);
  const skillMap = view.slice(view.indexOf('export function SkillMapStructure'), view.indexOf('function FoundationStatusSummary'));
  assert.doesNotMatch(skillMap, /data-mode="official"|mode === 'official'|Chính thức/);
  const main = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  assert.ok(main.includes("const CATS = ['all', 'unchanged', 'quarantine', 'topic', 'doubt', 'case_study'];"));
  assert.ok(main.includes("...(sel && DECIDABLE.includes(sel.category) ? { category: sel.category } : {}),"), 'IPC forwards only decidable categories to decide');
  assert.match(main, /queue_only: true/);
  assert.match(main, /decision_source: f\.decisionSource/);
  assert.match(main, /ledger_id: int\(sel\.ledgerId\)/);
  assert.doesNotMatch(main, /group_key/);
  assert.match(main, /handle\('fnd:doubt-resolve'/);
  assert.match(main, /handle\('fnd:keyword-edit'/);
  assert.match(main, /handle\('fnd:review-structure'/);
});

test('KF V5.2 Manager Review: adapter calls review-structure / doubt-resolve with the run', async () => {
  const { Foundation: FoundationAdapter } = require('../src/main/adapters/seo-ops/foundation');
  const calls = [];
  const a = Object.create(FoundationAdapter.prototype);
  a.call = async (action, method, body) => { calls.push([action, method, body]); return { ok: true }; };
  a.forget = () => {};
  await a.reviewStructure(2, 'fnd_abcdefgh', 'preview');
  await a.reviewStructure(2, 'fnd_abcdefgh', 'official');
  await a.doubtResolve(2, 'fnd_abcdefgh', { ledgerIds: [5], action: 'assign', skillNodeId: 'node_a', tagIds: [7] });
  assert.deepEqual(calls, [
    ['review-structure', 'GET', { site_id: 2, mode: 'preview', run_ref: 'fnd_abcdefgh' }],
    ['review-structure', 'GET', { site_id: 2, mode: 'official' }],
    ['doubt-resolve', 'POST', { site_id: 2, run_ref: 'fnd_abcdefgh', ledger_ids: [5], action: 'assign', skill_node_id: 'node_a', tag_ids: [7] }],
  ]);
});

test('The SEO-OPS adapter hands the model check and the quota hold to the Keyword Foundation', async () => {
  const { createSeoOpsAdapter } = require('../src/main/adapters/seo-ops');
  const f = createSeoOpsAdapter().createFoundation({
    call: async () => ({}), runTask: async () => ({}), store: () => null, emit: () => {},
    validateProviderSelection: () => 'checked', providerQuotaBlock: () => 'held',
  });
  assert.equal(f.validateProviderSelection('x'), 'checked');
  assert.equal(f.providerQuotaBlock('x'), 'held');
});
