'use strict';

/**
 * Fake `market-research` workflow (market-research.api.v1) for unit tests and the Electron E2E.
 * Mirrors the backend contract shapes (MarketResearchWorkflow / MarketResearchService::present) closely enough for
 * Desktop: one cluster "balo" (sites 5 + 7), site 9 unbound, advisory gate, GSC server-verified, Drive unavailable.
 * Output validation reuses the Desktop port of the backend validator (src/main/market-research/contract.js).
 */

const crypto = require('node:crypto');
const C = require('../src/main/market-research/contract');

const API = 'market-research.api.v1';

function createMarketResearchFake({ gsc = true, leaseMinutes = 90, singleVersion = false, sites = null, decisions = false, draftFlags = true, opinions = false } = {}) {
  // opinions: the server also keeps objections and their answers, and can put a withdrawn finding back (02B).
  // decisions: the server also keeps skip / reopen / keep decisions with the finding version (review-decision).
  // draftFlags off = a server before 2026-12-31: an open revision does not say whether it changes the report.
  // singleVersion: mirrors the deployed MarketResearchService (9a69ffd5) — draft revisions, apply-audit, finding history,
  // one approval of a specific draft (draft_hash, no per-gap acknowledgement) and the analysis compact that keeps
  // missing_evidence and withdrawn findings out of the analytical input. Off = the older acknowledge-then-approve server.
  const KEY = 'balo';
  // `sites` = the websites of the report under test, each with its own GSC data; nothing synthetic is mixed in.
  const SITES = sites || [{ site_id: 5, domain: 'site5.test' }, { site_id: 7, domain: 'site7.test' }];
  const state = { sessions: [], snapshots: [], imports: [], calls: [], seq: 0, snapSeq: 0, findingSeq: 0, singleVersion };
  // SEO-OPS API Connections as seen by the `tools` action; tests switch SerpApi on/off and make searches fail.
  state.tools = { serpapi: { configured: false, active: false, connection_id: null }, credits: 250, failSerp: false, searches: 0 };
  // Shared API Capability & Evidence fake (test/fake-api-evidence.js) when attached: `tools` carries capability tags and
  // `serp-quick-audit` delegates to it (reuse, quota guard, server refs), as the backend does since 1aa55c2.
  state.shared = null;
  const now = () => new Date().toISOString();
  const today = () => now().slice(0, 10);
  const ref = (p) => `${p}_${crypto.randomBytes(6).toString('hex')}`;
  const ok = (body, status = 200) => ({ status, body: { api: API, ...body } });
  const err = (status, code, message, details = null) => ({ status, body: { api: API, error: { code, message, ...(details ? { details } : {}) } } });
  const find = (r) => state.sessions.find((s) => s.ref === r);
  const current = () => state.snapshots.find((s) => !s.superseded_at) || null;
  const open = () => state.sessions.find((s) => ['awaiting_agent', 'researching', 'review'].includes(s.status)) || null;

  function capabilities(declared) {
    const statuses = {};
    for (const k of C.CAPABILITY_KEYS) statuses[k] = { status: declared.includes(k) ? 'declared' : 'unverified', verified_by: null, checked_at: null };
    statuses.google_drive = { status: 'unavailable', verified_by: 'server', checked_at: now(), detail: 'not_installed' };
    statuses.gsc = { status: gsc ? 'verified' : 'unavailable', verified_by: 'server', checked_at: now() };
    statuses.imported_research = { status: 'unavailable', verified_by: 'server', checked_at: now(), detail: 'no dataset imported yet' };
    return summarize(statuses);
  }
  function summarize(statuses) {
    const verified = Object.keys(statuses).filter((k) => statuses[k].status === 'verified');
    return { statuses, verified, declared: Object.keys(statuses).filter((k) => statuses[k].status === 'declared'), missing: C.CAPABILITY_KEYS.filter((k) => !verified.includes(k)), available: verified, drive: { available: false, status: 'not_installed' }, required: [] };
  }

  function systemSources(s) {
    const src = [{ ref: 'SYS-INDUSTRY', source_type: 'industry_context', scope: 'internal', title: 'Industry Context: Balo túi xách (revision 3)', retrieved_at: s.created_at }];
    for (const site of SITES) {
      src.push({ ref: `SYS-WEB-${site.site_id}`, source_type: 'website', scope: 'internal', title: `Website ${site.domain}`, url: `https://${site.domain}`, retrieved_at: s.created_at });
      if (gsc) src.push({ ref: `SYS-GSC-${site.site_id}`, source_type: 'gsc', scope: 'internal', title: `GSC Website Performance ${site.domain} (90 ngày)`, retrieved_at: s.created_at });
    }
    return src;
  }

  // Same shape as production (MarketResearchService GSC block): 12-month totals, 28/90-day windows, monthly series, top queries.
  function gscOf(siteId) {
    const big = siteId === 5;
    const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
    const monthly = months.map((m, i) => ({ month: m, clicks: (big ? 260 : 80) + i * (big ? 18 : 9), impressions: (big ? 7400 : 2600) + i * 120 }));
    const clicks = monthly.reduce((a, m) => a + m.clicks, 0);
    const impressions = monthly.reduce((a, m) => a + m.impressions, 0);
    return {
      site_id: siteId, available: true,
      performance: { days_with_data: 180, first_date: '2026-06-20', last_date: '2026-12-15',
        total_12m: { clicks, impressions, ctr: Math.round((clicks / impressions) * 10000) / 10000, position: big ? 14.2 : 21.7, days: 180 },
        windows: { last_28: { current: { clicks: big ? 330 : 120 }, previous: { clicks: big ? 300 : 130 }, change: { clicks_pct: big ? 10 : -7.7 } }, last_90: { current: { clicks: big ? 950 : 330 }, previous: { clicks: big ? 820 : 300 }, change: { clicks_pct: big ? 15.9 : 10 } } },
        monthly },
      queries: { available: true, window_days: 90, distinct_queries: big ? 412 : 96, lists: { top_impressions: [
        { query: 'balo laptop', clicks: big ? 210 : 40, impressions: big ? 5400 : 1300, position: big ? 8.1 : 17.4 },
        { query: 'balo học sinh', clicks: big ? 120 : 22, impressions: big ? 3100 : 900, position: big ? 11.5 : 24.2 }] } },
      limitations: ['Dữ liệu tổng hợp (SYNTHETIC).'], captured_at: new Date().toISOString(),
    };
  }

  function input(s) {
    return {
      cluster: { industry_context_key: KEY, name: 'Balo túi xách', site_ids: SITES.map((x) => x.site_id), core_revision_id: 3 },
      research_language: s.language, research_market: s.market, owner_notes: s.notes,
      industry_context: { available: true, name: 'Balo túi xách', core: { products: ['balo laptop', 'balo học sinh', 'túi xách'] } },
      sites: SITES.map((x) => ({ site_id: x.site_id, domain: x.domain, gsc: x.gsc || (gsc ? gscOf(x.site_id) : { available: false }) })),
      research_plan: Object.fromEntries(Object.entries(C.SECTIONS).map(([k, label]) => [k, { label, questions: [`${label}?`] }])),
      previous_snapshot: s.parent ? compact(s.parent) : null,
      collected_at: s.created_at,
    };
  }

  function agentInput(s) {
    const imports = state.imports.filter((i) => i.session === s.ref);
    return {
      contract: C.CONTRACTS.input, session_ref: s.ref, status: s.status, trigger: s.trigger, research_date: today(),
      required_sections: C.SECTIONS, claim_types: C.CLAIM_TYPES, capabilities: s.capabilities,
      citable_sources: [...systemSources(s), ...imports.map((i) => ({ ref: i.source_ref, source_type: 'import', scope: 'external', title: i.title, url: null, retrieved_at: i.collected_at, tool: i.tool }))],
      imported_data: imports.map((i) => ({ source_ref: i.source_ref, tool: i.tool, title: i.title, collected_at: i.collected_at, rows: i.rows.slice(0, 500) })),
      probe: { contract: C.CONTRACTS.probe }, review_note: s.review_note, input: input(s),
      output_contract: { contract: C.CONTRACTS.output }, rules: ['Every section must be present with at least one finding.', 'Never invent numbers, prices or competitors.'],
      submit: { workflow: 'market-research', action: 'submit' },
    };
  }

  function gaps(content) {
    const out = [];
    for (const [section, data] of Object.entries(content.sections || {})) for (const f of data.findings || []) if (f.claim_type === 'missing_evidence') out.push({ id: `${section}/${f.key}`, kind: 'missing_evidence', section, key: f.key, statement: f.statement, what: (f.missing || {}).what || null, capability: (f.missing || {}).capability || null });
    for (const cap of content.capabilities_missing || []) out.push({ id: `capability:${cap}`, kind: 'capability_missing', capability: cap, label: (C.CAPABILITIES[cap] || {}).label || cap });
    return out;
  }

  function content(s) {
    if (!s.output) return null;
    const v = s.validated;
    const sections = {};
    const withdrawn = [];
    const counts = { verified_fact: 0, inference: 0, assumption: 0, missing_evidence: 0 };
    for (const [k, label] of Object.entries(C.SECTIONS)) {
      const raw = (s.output.sections || {})[k] || {};
      sections[k] = { label, summary: raw.summary || null, findings: (raw.findings || []).map((f0) => {
        const rv = singleVersion ? revOf(s, k, f0) : null;
        const f = rv ? { ...f0, statement: rv.statement, claim_type: rv.claim_type, confidence: rv.confidence || f0.confidence, evidence_refs: rv.evidence_refs || f0.evidence_refs } : f0;
        if (rv && rv.status === 'withdrawn') { withdrawn.push({ id: rv.id, section: k, key: f.key, revision: rv.revision, statement: f.statement, claim_type: rv.claim_type || f.claim_type, last_event: 'reaudit_withdrawn', withdrawn_at: (rv.history[rv.history.length - 1] || {}).at || null }); return null; }
        counts[f.claim_type] = (counts[f.claim_type] || 0) + 1;
        const refs = f.evidence_refs || [];
        const known = refs.filter((r) => !r.includes('/') && v.sources.has(r));
        const internal = known.filter((r) => C.INTERNAL_SOURCE_TYPES.includes(v.sources.get(r).source_type));
        return { key: f.key, statement: f.statement, claim_type: f.claim_type, evidence_basis: !known.length ? (refs.length ? 'findings' : 'none') : (!internal.length ? 'external' : (internal.length === known.length ? 'internal' : 'mixed')), confidence: f.confidence || null, evidence_refs: refs, site_ids: f.site_ids || [], missing: f.missing || null, data: f.data || null, ...(rv ? { id: rv.id, revision: rv.revision, status: 'active', ...(rv.revised_at ? { revised_at: rv.revised_at } : {}) } : {}) };
      }).filter(Boolean) };
    }
    const imports = state.imports.filter((i) => i.session === s.ref);
    // Summaries follow the findings (backend MarketResearchService::currentSummaries).
    let summary = s.output.summary;
    let summaryState = null;
    if (singleVersion) {
      const now = Object.fromEntries(Object.keys(C.SECTIONS).map((k) => [k, summaryBasis(s, k)]));
      if (!s.summaries || s.summaries.attempt !== s.attempt) s.summaries = { attempt: s.attempt, summary, sections: Object.fromEntries(Object.keys(C.SECTIONS).map((k) => [k, sections[k].summary])), basis: Object.fromEntries(Object.keys(C.SECTIONS).map((k) => [k, summaryBasis(s, k, true)])) };
      const stale = Object.keys(now).filter((k) => s.summaries.basis[k] !== now[k]);
      for (const k of Object.keys(now)) sections[k].summary = stale.includes(k) ? null : s.summaries.sections[k];
      summary = stale.length ? null : s.summaries.summary;
      summaryState = { overall: stale.length ? 'stale' : 'current', stale, without: s.summaries.without || [] };
    }
    return {
      research_date: s.output.research_date, language: s.output.language || 'vi', summary, ...(summaryState ? { summary_state: summaryState } : {}), sections, claim_counts: counts,
      sources: [...(s.output.sources || []).map((x) => ({ ...x, origin: 'agent' })), ...imports.map((i) => ({ ref: i.source_ref, source_type: 'import', title: i.title, retrieved_at: i.collected_at, tool: i.tool, origin: 'import' })), ...systemSources(s).map((x) => ({ ...x, origin: 'system' }))],
      agent: s.output.agent || {}, capabilities_used: s.output.capabilities_used || [], capabilities_missing: s.output.capabilities_missing || [],
      ...(singleVersion ? { withdrawn } : {}),
    };
  }

  // Per-session finding revisions (backend seo_market_research_findings): stable id, revision, status, history.
  function revOf(s, section, f) {
    s.revs = s.revs || {};
    const k = `${section}/${f.key}`;
    if (!s.revs[k]) s.revs[k] = { id: ++state.findingSeq, revision: 1, status: 'active', statement: f.statement, claim_type: f.claim_type, confidence: f.confidence || null, evidence_refs: f.evidence_refs || [], history: [{ revision: 1, event: 'agent_submitted', statement: f.statement, claim_type: f.claim_type, confidence: f.confidence || null, at: s.submitted_at || now() }] };
    return s.revs[k];
  }
  const summaryBasis = (s, section, first = false) => Object.entries(s.revs || {}).filter(([k]) => k.startsWith(`${section}/`)).map(([k, r]) => (first ? `${k}:1:active` : `${k}:${r.revision}:${r.status}`)).sort().join(',');
  // Backend draftChange(): a revision counts as changed once a finding or a summary differs from the approved report.
  const draftChange = (s, c) => {
    if (!singleVersion || !draftFlags || !c || s.status !== 'review') return null;
    const cur = current();
    if (!cur) return { has_changes: true, changed_findings: null, summary_changed: false, kept: { decisions: 0, upheld: 0, evidence: 0 } };
    const text = (doc) => new Map(Object.entries(doc.sections).flatMap(([k, x]) => (x.findings || []).map((f) => [`${k}/${f.key}`, JSON.stringify([f.statement, f.claim_type, f.confidence, f.evidence_refs])])));
    const a = text(cur.content); const b = text(c);
    const n = [...b].filter(([k, v]) => a.get(k) !== v).length + [...a.keys()].filter((k) => !b.has(k)).length;
    const revision = s.trigger === 'revision';
    return { has_changes: !revision || n > 0, changed_findings: n, summary_changed: false, kept: { decisions: revision ? reviewDecisions(s).filter((d) => d.decision !== 'reopen').length : 0, upheld: 0, evidence: 0 } };
  };
  const draftHash = (s) => crypto.createHash('sha256').update(`${s.ref}:${s.attempt}:${s.draft_revision || 0}`).digest('hex').slice(0, 40);
  function unresolvedSummary(g) {
    const bySection = {};
    for (const x of g) if (x.kind === 'missing_evidence') bySection[x.section] = (bySection[x.section] || 0) + 1;
    return { count: g.length, by_section: bySection, capabilities: g.filter((x) => x.kind === 'capability_missing').map((x) => x.capability) };
  }

  function presentSnapshot(snap, withContent = false) {
    return { snapshot_ref: snap.ref, version: snap.version, industry_context_key: KEY, site_ids: SITES.map((x) => x.site_id), research_date: snap.content.research_date, schema_version: 'market-research.snapshot.v1', content_hash: snap.hash, approved_by: 1, approved_at: snap.approved_at, current: !snap.superseded_at, superseded_at: snap.superseded_at || null, superseded_by: snap.superseded_by || null, integrity: 'ok', ...(withContent ? { content: snap.content } : {}) };
  }

  function compact(snap) {
    const sections = {};
    const gapItems = [];
    for (const [k, d0] of Object.entries(snap.content.sections)) {
      if (singleVersion) for (const f of d0.findings) if (f.claim_type === 'missing_evidence') gapItems.push({ id: `${k}/${f.key}`, section: k, key: f.key, statement: f.statement });
      const d = singleVersion ? { ...d0, findings: d0.findings.filter((f) => f.claim_type !== 'missing_evidence' && (f.status || 'active') === 'active') } : d0;
      sections[k] = { label: d.label, summary: d.summary, findings: d.findings.slice(0, 15).map((f) => ({ key: f.key, statement: f.statement, claim_type: f.claim_type, confidence: f.confidence, evidence_basis: f.evidence_basis, ...(f.site_ids && f.site_ids.length ? { site_ids: f.site_ids } : {}), ...(f.evidence_refs && f.evidence_refs.length ? { evidence_refs: f.evidence_refs } : {}) })), finding_count: d.findings.length };
    }
    const analysis = singleVersion ? { consumer: 'analysis', analytical_input: { claim_types: ['verified_fact', 'inference', 'assumption'], excluded: ['missing_evidence', 'withdrawn'] }, evidence_gaps: { note: 'Không phải phát hiện; không dùng làm đầu vào phân tích.', count: gapItems.length, items: gapItems } } : {};
    return { ...analysis, contract: C.CONTRACTS.compact, snapshot_ref: snap.ref, version: snap.version, industry_context_key: KEY, site_ids: SITES.map((x) => x.site_id), research_date: snap.content.research_date, approved_at: snap.approved_at, content_hash: snap.hash, superseded: !!snap.superseded_at, summary: snap.content.summary, claim_counts: snap.content.claim_counts, acknowledged_gaps: snap.acknowledged_gaps, sections, sources: snap.content.sources.slice(0, 100).map((x) => ({ ref: x.ref, source_type: x.source_type, url: x.url, title: x.title, retrieved_at: x.retrieved_at })), usage_rules: { verified_fact: 'Dùng như dữ kiện, giữ nguồn.', inference: 'Dùng như nhận định.', assumption: 'Chỉ dùng khi ghi rõ là giả định.', missing_evidence: 'Không suy diễn số liệu cho mục này.' }, consumer_rules: CONSUMER_RULES };
  }

  const kindOf = (d) => (d === 'keep' ? 'keep' : 'skip');
  function reviewDecisions(s) {
    const last = new Map();
    for (const d of s.review_log || []) if (((s.revs || {})[d.finding] || {}).revision === d.revision) last.set(`${kindOf(d.decision)}:${d.finding}`, d);
    return [...last.values()];
  }

  // ---- Opinions (backend MarketResearchOpinionLog): kept with the finding version, in its history ----------------
  const text = (r) => JSON.stringify([r.statement, r.claim_type, r.confidence, r.evidence_refs]);
  /** The other half of "report in use" and "revision of it waiting for approval". */
  function twinOf(s) {
    const cur = current();
    if (!cur) return null;
    if (s.status === 'review' && s.trigger === 'revision') return find(cur.session_ref);
    return s.status === 'approved' && cur.session_ref === s.ref ? state.sessions.find((x) => x.status === 'review' && x.trigger === 'revision') || null : null;
  }
  const takesOpinions = (s) => s.status === 'review' || (s.status === 'approved' && !!current() && current().session_ref === s.ref);
  const opinionOn = (s, finding) => { const o = (s.opinions || {})[finding]; const rv = (s.revs || {})[finding]; return o && rv && rv.status === 'active' && rv.revision === o.revision ? o : null; };
  function opinionList(s) {
    const twin = s.status === 'approved' ? twinOf(s) : null;
    if (twin) content(twin);
    return Object.keys(s.opinions || {}).map((k) => opinionOn(s, k)).filter(Boolean).map((o) => ({ ...o, author: 'Quản lý thử', decided_in_draft: !!twin && (twin.revs[o.finding].status !== 'active' || text(twin.revs[o.finding]) !== text(s.revs[o.finding])) }));
  }
  const personDecided = (s, finding) => (opinionOn(s, finding) || {}).state === 'open' || reviewDecisions(s).some((d) => d.finding === finding && d.decision === 'keep');
  function settleOpinion(s, finding, auditRef) {
    for (const x of [s, twinOf(s)]) { const o = x && opinionOn(x, finding); if (o && auditRef && o.state === 'open' && o.result && o.result.audit_ref === auditRef) Object.assign(o, { state: 'closed', close_reason: 'resolved', updated_at: now() }); }
  }
  function opinion(s, body) {
    content(s);
    const rv = (s.revs || {})[body.finding];
    if (!takesOpinions(s)) return err(409, 'market_research_not_reviewable', 'Chỉ ghi ý kiến cho báo cáo đang dùng hoặc đang chờ duyệt.');
    if (!rv || rv.status !== 'active' || rv.revision !== Number(body.expected_revision)) return err(409, 'market_research_finding_stale', 'Phát hiện đã đổi nội dung sau khi bạn xem.');
    const now_ = opinionOn(s, body.finding);
    const open_ = now_ && now_.state === 'open' ? now_ : null;
    const stale = () => err(409, 'market_research_opinion_stale', open_ ? 'Phát hiện này đang có ý kiến mới hơn bản bạn xem.' : 'Ý kiến này đã được đóng ở nơi khác.', open_ ? { opinion: open_ } : null);
    const given = body.opinion_ref || null;
    const done = (recorded) => ok({ recorded, opinion: opinionList(s).find((o) => o.finding === body.finding) || null, opinions: opinionList(s) });
    let next;
    if (body.op === 'save') {
      const chars = String(body.text || '').trim().length;
      if (chars < 10 || chars > 12000) return err(422, 'market_research_opinion_invalid', 'Ý kiến cần từ 10 đến 12.000 ký tự.');
      if (open_ && open_.text === body.text && JSON.stringify(open_.contexts) === JSON.stringify(body.contexts || []) && (!given || !open_.result)) return done(false);
      if ((open_ ? open_.opinion_ref : null) !== given || (open_ && open_.version !== Number(body.expected_version))) return stale();
      next = { finding_id: rv.id, finding: body.finding, revision: rv.revision, opinion_ref: open_ ? open_.opinion_ref : ref('op'), version: (open_ ? open_.version : 0) + 1, state: 'open', close_reason: null, text: body.text, contexts: body.contexts || [], imported: body.source === 'import', actor_id: 1, created_at: open_ ? open_.created_at : body.written_at || now(), updated_at: body.written_at || now(), result: null };
      rv.history.push({ revision: rv.revision, event: 'opinion_saved', statement: rv.statement, claim_type: rv.claim_type, confidence: rv.confidence, at: now(), actor_id: 1, audit: { objection: body.text } });
    } else {
      if (!open_ || open_.opinion_ref !== given || open_.version !== Number(body.expected_version)) return stale();
      next = body.op === 'result' ? { ...open_, result: { ...body.result, saved_at: now() } } : { ...open_, state: 'closed', close_reason: body.reason || 'withdrawn', updated_at: now() };
      rv.history.push({ revision: rv.revision, event: body.op === 'result' ? 'verification_saved' : 'opinion_closed', statement: rv.statement, claim_type: rv.claim_type, confidence: rv.confidence, at: now(), actor_id: 1, audit: body.op === 'result' ? { reasoning: body.result.reasoning } : { close_reason: next.close_reason } });
    }
    const twin = twinOf(s);
    if (twin) content(twin);
    for (const x of [s, twin]) { const r = x && x.revs[body.finding]; if (r && r.status === 'active' && text(r) === text(rv)) (x.opinions = x.opinions || {})[body.finding] = { ...next, finding_id: r.id, revision: r.revision }; }
    return done(true);
  }
  const withdrawnBy = (s, w) => { const e = s.revs[`${w.section}/${w.key}`].history.at(-1); const person = !(e.audit && e.audit.provider); return { ...w, withdrawn_by: person ? 'person' : 'verification', reason: (e.audit && e.audit.reasoning) || null, restorable: true }; };

  function present(s) {
    const c = content(s);
    const g = c ? gaps(c) : [];
    const ids = g.map((x) => x.id);
    const acked = s.ack_attempt === s.attempt ? (s.acked || []).filter((x) => ids.includes(x)) : [];
    const snap = s.snapshot ? state.snapshots.find((x) => x.ref === s.snapshot) : null;
    const cur = current();
    const change = draftChange(s, c);
    return {
      session: { session_ref: s.ref, status: s.status, trigger: s.trigger, attempt: s.attempt, cluster: { industry_context_key: KEY, name: 'Balo túi xách', site_ids: SITES.map((x) => x.site_id) }, industry_core_revision_id: 3, parent_snapshot_ref: s.parent ? s.parent.ref : null, research_language: s.language, research_market: s.market, capabilities: s.capabilities, lease_expires_at: s.lease_expires_at || null, review_note: s.review_note, collected_at: s.created_at, submitted_at: s.submitted_at || null, decided_at: s.decided_at || null, created_at: s.created_at },
      result: c ? { research_date: c.research_date, summary: c.summary, ...(c.summary_state ? { summary_state: c.summary_state } : {}), claim_counts: c.claim_counts, sections: c.sections, sources: c.sources, capabilities_used: c.capabilities_used, capabilities_missing: c.capabilities_missing, ...(singleVersion ? { withdrawn: opinions ? c.withdrawn.map((w) => withdrawnBy(s, w)) : c.withdrawn } : {}) } : null,
      imports: state.imports.filter((i) => i.session === s.ref).map((i) => ({ import_ref: i.import_ref, source_ref: i.source_ref, dataset_id: i.dataset_id, vendor: i.vendor, dataset_type: i.dataset_type, subject: i.subject, tool: i.tool, label: i.title, row_count: i.row_count, rows_stored: i.rows.length, collected_at: i.collected_at })),
      gaps: g,
      validation: s.validation || null,
      comparison: c && s.status === 'review' && cur ? compareContents(cur.content, c, cur.ref) : null,
      snapshot: snap ? presentSnapshot(snap) : null,
      decisions: s.decisions,
      exports: s.exports,
      ...(decisions && c ? { review_decisions: reviewDecisions(s), number_warnings: s.number_warnings || [] } : {}),
      ...(opinions && c ? { opinions: opinionList(s) } : {}),
      ...(singleVersion && c ? { draft: { draft_revision: s.draft_revision || 0, draft_hash: draftHash(s), derived_from_snapshot_ref: null, revised_findings: Object.values(s.revs || {}).filter((r) => r.revision > 1).length, withdrawn_findings: (c.withdrawn || []).length, ...(change || {}) }, unresolved_gaps: unresolvedSummary(g) } : {}),
      actions: { ...(singleVersion ? { approval_mode: 'single_version', draft_hash: c ? draftHash(s) : null, can_apply_audit: s.status === 'review' } : {}), ...(decisions ? { can_record_decisions: !!c && ['review', 'rejected'].includes(s.status) } : {}), ...(opinions ? { can_save_opinions: !!c && takesOpinions(s), can_restore_findings: s.status === 'review' } : {}), can_claim: ['awaiting_agent', 'researching'].includes(s.status), can_import: ['awaiting_agent', 'researching', 'review'].includes(s.status), can_approve: s.status === 'review' && (!change || change.has_changes), approve_requires_ack: singleVersion ? [] : ids.filter((x) => !acked.includes(x)), gaps_hash: c ? C.gapsHash(ids, s.attempt) : null, acknowledged_gaps: acked, can_request_changes: s.status === 'review', can_cancel: ['awaiting_agent', 'researching', 'review'].includes(s.status), can_reopen: s.status === 'rejected' },
    };
  }

  function compareContents(base, target, baseRef) {
    const changes = [];
    for (const k of Object.keys(C.SECTIONS)) {
      const a = new Map(((base.sections[k] || {}).findings || []).map((f) => [f.key, f]));
      const b = new Map(((target.sections[k] || {}).findings || []).map((f) => [f.key, f]));
      for (const [key, f] of b) if (!a.has(key)) changes.push({ section: k, key, change: 'added', claim_type: f.claim_type });
        else if (a.get(key).statement !== f.statement || a.get(key).claim_type !== f.claim_type) changes.push({ section: k, key, change: 'changed', from: a.get(key).claim_type, to: f.claim_type });
      for (const [key] of a) if (!b.has(key)) changes.push({ section: k, key, change: 'removed' });
    }
    return { base: { snapshot_ref: baseRef }, summary: { added: changes.filter((c) => c.change === 'added').length, changed: changes.filter((c) => c.change === 'changed').length, removed: changes.filter((c) => c.change === 'removed').length }, changes };
  }

  function overview(scope) {
    const o = open();
    const cur = current();
    return {
      gate_mode: 'advisory',
      clusters: [{ industry_context_key: KEY, name: 'Balo túi xách', sites: SITES.filter((s) => scope.includes(s.site_id)).map((s) => ({ ...s, industry_ready: true, readiness: { ready: !!cur, state: cur ? 'approved' : (o ? o.status : 'not_started'), reasons: cur ? [] : ['market_research_not_approved'], version: cur ? cur.ref : null } })),
        current_snapshot: cur ? presentSnapshot(cur) : null, open_session: o ? { session_ref: o.ref, status: o.status, trigger: o.trigger, ...(singleVersion && draftFlags ? { has_changes: (draftChange(o, content(o)) || {}).has_changes ?? null, changed_findings: (draftChange(o, content(o)) || {}).changed_findings ?? null } : {}) } : null,
        next_action: o ? (o.status === 'review' ? 'review' : 'wait_agent') : (cur ? 'refresh_optional' : 'start') }],
      unbound_sites: scope.includes(9) ? [{ site_id: 9, domain: 'site9.test' }] : [],
    };
  }

  function handle(action, method, body, scope = [5, 7, 9]) {
    state.calls.push({ action, method, session_ref: body.session_ref || null, at: now() });
    const siteId = body.site_id != null && body.site_id !== '' ? Number(body.site_id) : null;
    if (siteId !== null && !scope.includes(siteId)) return err(403, 'external_agent_site_scope_denied', 'Requested site is outside this connection scope.');
    const s = body.session_ref ? find(String(body.session_ref)) : null;
    const need = () => (s ? null : err(404, 'market_research_session_not_found', 'Không tìm thấy phiên Market Research.'));
    switch (`${method} ${action}`) {
      case 'GET contract': return ok({ input_contract: C.CONTRACTS.input, output_contract: C.CONTRACTS.output, sections: C.SECTIONS, claim_types: C.CLAIM_TYPES, capabilities: C.CAPABILITIES, consumer_rules: CONSUMER_RULES, limits: C.LIMITS, gate_mode: 'advisory' });
      case 'GET overview': return ok(overview(scope));
      case 'GET notices': return ok({ notices: [] });
      case 'GET queue': return ok({ sessions: state.sessions.filter((x) => ['awaiting_agent', 'researching'].includes(x.status)).map((x) => ({ session_ref: x.ref, status: x.status })) });
      case 'POST start':
      case 'POST refresh': {
        if (siteId === 9) return err(422, 'market_research_cluster_required', 'Website chưa gắn Industry Context.');
        const o = open();
        if (o) return ok({ reused: true, ...present(o) });
        if (action === 'refresh' && !current()) return err(409, 'market_research_no_snapshot', 'Chưa có snapshot để làm mới.');
        const x = { ref: ref('mrs'), status: 'awaiting_agent', trigger: action === 'refresh' ? 'refresh' : 'manual', attempt: 1, language: body.language || 'vi', market: body.market || null, notes: body.notes || null, created_at: now(), capabilities: capabilities(Array.isArray(body.capabilities) ? body.capabilities : []), decisions: [], exports: [], parent: action === 'refresh' ? current() : null };
        state.sessions.push(x);
        return ok({ reused: false, ...present(x) }, 201);
      }
      // A new draft from the approved report: the report stays in use until the draft is approved.
      case 'POST revise': {
        const snap = state.snapshots.find((x) => x.ref === body.snapshot_ref);
        if (!snap) return err(404, 'market_research_snapshot_not_found', 'Không tìm thấy snapshot trong phạm vi của bạn.');
        if (snap.superseded_at) return err(409, 'market_research_snapshot_superseded', 'Chỉ mở bản nháp mới từ snapshot hiện hành.');
        if (open()) return err(409, 'market_research_session_open', 'Cụm đang có phiên nghiên cứu mở. Hoàn tất hoặc hủy phiên đó trước.', { session_ref: open().ref });
        const src = structuredClone(find(snap.session_ref));
        const x = { ...src, ref: ref('mrs'), status: 'review', trigger: 'revision', snapshot: null, decided_at: null, created_at: now(), decisions: [], exports: [], review_decisions: [] };
        for (const k of Object.keys(x.opinions || {})) if (x.opinions[k].state !== 'open') delete x.opinions[k];
        state.sessions.push(x);
        return ok(present(x), 201);
      }
      case 'GET session': return need() || ok(present(s));
      case 'GET agent-input': return need() || ok(agentInput(s));
      case 'POST claim': {
        if (need()) return need();
        if (!['awaiting_agent', 'researching'].includes(s.status)) return err(409, 'market_research_not_claimable', `Phiên ở trạng thái ${s.status}.`);
        const statuses = { ...s.capabilities.statuses };
        for (const k of Object.keys(statuses)) if (C.CAPABILITIES[k].verified_by === 'agent') statuses[k] = { status: 'unverified', verified_by: null, checked_at: null };
        const issues = [];
        for (const [i, p] of (Array.isArray(body.capability_probe) ? body.capability_probe : []).entries()) {
          const def = C.CAPABILITIES[p.capability];
          if (!def) { issues.push({ path: `capability_probe[${i}].capability`, code: 'capability_invalid' }); continue; }
          if (def.verified_by === 'server') { issues.push({ path: `capability_probe[${i}].capability`, code: 'capability_server_verified' }); continue; }
          let st = p.status;
          if (st === 'verified' && !String(p.evidence || '').trim()) { issues.push({ path: `capability_probe[${i}].evidence`, code: 'probe_evidence_required' }); st = 'untested'; }
          statuses[p.capability] = { status: st, verified_by: st === 'verified' ? 'agent_probe' : null, checked_at: p.checked_at, tool_id: p.tool_id || null, evidence: p.evidence || null, limitations: p.limitations || [] };
        }
        s.capabilities = summarize(statuses);
        s.status = 'researching';
        s.lease = crypto.randomBytes(16).toString('hex');
        s.lease_expires_at = new Date(Date.now() + leaseMinutes * 60000).toISOString();
        s.probe = body.capability_probe;
        return ok({ session_ref: s.ref, lease_token: s.lease, lease_expires_at: s.lease_expires_at, capabilities: s.capabilities, probe_issues: issues, input: agentInput(s) });
      }
      case 'POST import': {
        if (need()) return need();
        const d = body.dataset || {};
        if (body.contract !== C.CONTRACTS.dataset) return err(422, 'market_research_import_invalid', `contract phải là ${C.CONTRACTS.dataset}.`);
        if (!SITES.some((x) => x.site_id === Number(d.site_id))) return err(422, 'market_research_import_invalid', 'site_id không thuộc cụm nghiên cứu.');
        if (!Array.isArray(body.rows) || !body.rows.length) return err(422, 'market_research_import_invalid', 'rows phải là danh sách dòng đã chuẩn hóa (không rỗng).');
        if (body.rows.length > C.LIMITS.import_rows) return err(422, 'market_research_import_too_large', 'Quá nhiều dòng.');
        const dup = state.imports.find((i) => i.session === s.ref && (i.dataset_id === d.id || (d.file_hash && i.file_hash === d.file_hash)));
        if (dup) return ok({ import_ref: dup.import_ref, source_ref: dup.source_ref, duplicate: true, row_count: dup.row_count, rows_stored: dup.rows.length });
        const importRef = ref('mri');
        const sourceRef = `IMP-${importRef.slice(4, 12).toUpperCase()}`;
        state.imports.push({ session: s.ref, import_ref: importRef, source_ref: sourceRef, dataset_id: d.id, vendor: d.vendor, dataset_type: d.dataset_type, subject: d.subject, tool: d.tool_id, title: `${d.vendor_name || d.vendor} · ${d.dataset_label || d.dataset_type} · ${d.domain || ''}`.trim(), collected_at: d.collected_at, file_hash: d.file_hash, row_count: d.rows, rows: body.rows });
        const st = { ...s.capabilities.statuses, imported_research: { status: 'verified', verified_by: 'server', checked_at: now(), detail: `${state.imports.filter((i) => i.session === s.ref).length} dataset(s) attached` } };
        s.capabilities = summarize(st);
        return ok({ import_ref: importRef, source_ref: sourceRef, duplicate: false, row_count: d.rows, rows_stored: body.rows.length });
      }
      case 'GET gsc-queries': {
        if (need()) return need();
        if (!gsc) return err(409, 'market_research_gsc_unavailable', 'GSC chưa có dữ liệu.');
        const terms = String(body.terms || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, C.LIMITS.gsc_query_terms);
        const rows = terms.slice(0, 5).map((t, i) => ({ query: t, clicks: 40 - i * 7, impressions: 1500 - i * 230, ctr: Math.round(((40 - i * 7) / (1500 - i * 230)) * 10000) / 100, position: 6.5 + i }));
        return ok({ site_id: siteId, source_ref: `SYS-GSCQ-${siteId}`, window: { start: '2026-09-19', end: '2026-12-17', days: Number(body.days) || 90 }, terms, rows });
      }
      case 'POST submit': {
        if (need()) return need();
        if (s.status !== 'researching' || body.lease_token !== s.lease) return err(409, 'market_research_lease_invalid', 'Lease không hợp lệ hoặc đã hết hạn.');
        const extra = agentInput(s).citable_sources;
        const v = C.validateOutput(body.output, { sessionRef: s.ref, siteIds: SITES.map((x) => x.site_id), extraSources: extra, verified: s.capabilities.verified });
        if (!v.ok) return err(422, 'market_research_output_invalid', 'Kết quả nghiên cứu chưa hợp lệ.', { validation: { ok: false, issues: v.issues, warnings: v.warnings } });
        s.output = body.output;
        s.validated = v;
        s.validation = { ok: true, issues: [], warnings: v.warnings, stats: v.stats };
        s.status = 'review';
        s.submitted_at = now();
        s.lease = null;
        return ok({ validation: s.validation, ...present(s) });
      }
      case 'POST acknowledge-gaps': {
        if (need()) return need();
        const c = content(s);
        if (!c) return err(409, 'market_research_no_result', 'Chưa có kết quả.');
        const ids = gaps(c).map((g) => g.id);
        if (body.gaps_hash && body.gaps_hash !== C.gapsHash(ids, s.attempt)) return err(409, 'market_research_gaps_changed', 'Danh sách thiếu bằng chứng đã thay đổi; tải lại.');
        const pick = body.gap_ids === 'all' ? ids : (body.gap_ids || []).filter((x) => ids.includes(x));
        s.acked = [...new Set([...(s.ack_attempt === s.attempt ? s.acked || [] : []), ...pick])];
        s.ack_attempt = s.attempt;
        s.decisions.push({ decision: 'acknowledge_gaps', actor_id: 1, note: body.note || null, acknowledged_gaps: pick, at: now() });
        return ok(present(s));
      }
      case 'POST approve': {
        if (need()) return need();
        if (s.status !== 'review') return err(409, 'market_research_not_reviewable', `Phiên ở trạng thái ${s.status}.`);
        const c = content(s);
        const ids = gaps(c).map((g) => g.id);
        const acked = new Set([...(s.ack_attempt === s.attempt ? s.acked || [] : []), ...(body.acknowledge_gaps || [])]);
        const missing = ids.filter((x) => !acked.has(x));
        if (singleVersion) {
          // One approval of the draft the Owner saw; unresolved gaps stay listed and need no acknowledgement.
          if (draftChange(s, c) && !draftChange(s, c).has_changes) return err(409, 'market_research_no_changes', 'Bản sửa chưa có thay đổi nào so với báo cáo đang dùng nên không tạo phiên bản mới.');
          if (!body.draft_hash) return err(422, 'market_research_draft_hash_required', 'Cần draft_hash của phiên bản đang xem để duyệt. Tải lại phiên.', { draft_hash: draftHash(s) });
          if (body.draft_hash !== draftHash(s)) return err(409, 'market_research_draft_changed', 'Bản nháp đã thay đổi sau khi bạn xem.', { draft_hash: draftHash(s), draft_revision: s.draft_revision || 0 });
        } else if (missing.length) return err(422, 'market_research_gaps_unacknowledged', 'Cần xác nhận các mục thiếu bằng chứng trước khi duyệt.', { gaps: missing });
        const prev = current();
        const snap = { ref: ref('mrsn'), session_ref: s.ref, version: ++state.snapSeq, approved_at: now(), acknowledged_gaps: [...acked], content: JSON.parse(JSON.stringify({ ...c, approved_at: now(), acknowledged_gaps: [...acked], ...(singleVersion ? { approval: { mode: 'single_version', draft_hash: draftHash(s), draft_revision: s.draft_revision || 0 }, unresolved_gaps: unresolvedSummary(gaps(c)) } : {}) })) };
        snap.hash = crypto.createHash('sha256').update(JSON.stringify(snap.content)).digest('hex');
        if (prev) { prev.superseded_at = now(); prev.superseded_by = snap.ref; }
        state.snapshots.push(snap);
        s.status = 'approved'; s.snapshot = snap.ref; s.decided_at = now();
        s.decisions.push({ decision: 'approve', actor_id: 1, note: body.note || null, acknowledged_gaps: [...acked], at: now() });
        s.exports.push({ kind: 'snapshot', status: 'skipped', drive_path: null, files: null, error: 'Google Drive chưa kết nối', exported_at: null });
        return ok({ snapshot: presentSnapshot(snap), ...present(s) });
      }
      case 'POST apply-audit': {
        if (need()) return need();
        if (!singleVersion) return err(404, 'unknown_action', 'Unknown market-research action (fake).');
        if (s.status !== 'review') return err(409, 'market_research_not_reviewable', `Phiên ở trạng thái ${s.status}.`);
        if (!['revised', 'withdrawn', 'upheld'].includes(body.verdict)) return err(422, 'market_research_audit_invalid', 'verdict không hợp lệ.');
        content(s); // make sure revisions exist
        const rv = (s.revs || {})[body.finding];
        if (!rv || (body.finding_id != null && Number(body.finding_id) !== rv.id)) return err(404, 'market_research_finding_not_found', 'Phát hiện không còn trong bản nháp.');
        if (Number(body.expected_revision) !== rv.revision) return err(409, 'market_research_finding_changed', 'Phát hiện đã đổi sau lần audit này.');
        if (opinions && body.decision_source === 'auto' && body.verdict !== 'upheld' && personDecided(s, body.finding)) return err(409, 'market_research_opinion_open', 'Phát hiện đang có ý kiến của người dùng.');
        if (body.verdict !== 'upheld') {
          const at = now();
          if (body.verdict === 'revised') Object.assign(rv, { statement: body.revised.statement, claim_type: body.revised.claim_type, confidence: body.revised.confidence || rv.confidence, evidence_refs: body.revised.evidence_refs || rv.evidence_refs });
          else rv.status = 'withdrawn';
          rv.revision += 1; rv.revised_at = at;
          rv.history.push({ revision: rv.revision, event: body.verdict === 'revised' ? 'reaudit_revised' : 'reaudit_withdrawn', statement: rv.statement, claim_type: rv.claim_type, confidence: rv.confidence, at, actor_id: 1, audit: { audit_ref: body.audit_ref || null, objection: body.objection || null, reasoning: body.reasoning || null, provider: body.provider || null, decision_source: body.decision_source || null } });
          s.draft_revision = (s.draft_revision || 0) + 1;
        } else rv.history.push({ revision: rv.revision, event: 'reaudit_upheld', statement: rv.statement, claim_type: rv.claim_type, confidence: rv.confidence, at: now(), actor_id: 1, audit: { audit_ref: body.audit_ref || null, objection: body.objection || null, reasoning: body.reasoning || null, decision_source: body.decision_source || null } });
        if (opinions && body.verdict === 'upheld') settleOpinion(s, body.finding, body.audit_ref);
        return ok({ applied: { verdict: body.verdict, finding_id: rv.id, revision: rv.revision, status: rv.status }, ...present(s) });
      }
      case 'POST opinion': return need() || (opinions ? opinion(s, body) : err(404, 'unknown_action', 'Unknown market-research action.'));
      case 'POST restore-finding': {
        if (need()) return need();
        if (!opinions) return err(404, 'unknown_action', 'Unknown market-research action.');
        if (s.status !== 'review') return err(409, 'market_research_not_reviewable', 'Chỉ đưa phát hiện trở lại khi báo cáo đang chờ duyệt.');
        content(s);
        const rv = (s.revs || {})[body.finding];
        if (!rv || rv.revision !== Number(body.expected_revision)) return err(409, 'market_research_finding_stale', 'Phát hiện đã đổi sau khi bạn xem.');
        if (rv.status !== 'withdrawn') return err(409, 'market_research_not_restorable', 'Phát hiện vẫn đang nằm trong báo cáo.');
        const gone = (rv.evidence_refs || []).filter((r) => r.includes('/') && (s.revs[r] || {}).status === 'withdrawn');
        if (gone.length) return err(409, 'market_research_evidence_missing', `Căn cứ của phát hiện không còn trong báo cáo (${gone.join(', ')}). Đưa các căn cứ đó trở lại trước.`, { missing_refs: gone });
        Object.assign(rv, { status: 'active', revision: rv.revision + 1 });
        rv.history.push({ revision: rv.revision, event: 'finding_restored', statement: rv.statement, claim_type: rv.claim_type, confidence: rv.confidence, at: now(), actor_id: 1, audit: { reason: body.reason } });
        s.draft_revision = (s.draft_revision || 0) + 1;
        return ok({ restored: { finding_id: rv.id, finding: body.finding, revision: rv.revision, status: rv.status }, ...present(s) });
      }
      case 'POST review-decision': {
        if (need()) return need();
        if (!decisions) return err(404, 'unknown_action', 'Unknown market-research action.');
        if (!['review', 'rejected'].includes(s.status)) return err(409, 'market_research_not_reviewable', `Phiên ở trạng thái ${s.status}.`);
        content(s);
        const results = (body.items || []).map((i) => {
          const rv = (s.revs || {})[i.finding];
          if (!rv || rv.revision !== Number(i.expected_revision)) return { finding: i.finding, ok: false, code: 'market_research_finding_stale', message: 'Phát hiện đã đổi nội dung sau khi bạn xem.' };
          const old = reviewDecisions(s).find((d) => d.finding === i.finding && kindOf(d.decision) === kindOf(body.decision));
          if (!(old && body.source === 'import')) (s.review_log = s.review_log || []).push({ finding: i.finding, decision: body.decision, revision: rv.revision, at: i.decided_at || now(), reason: i.reason || null, reasons: i.reasons || [], evidence_refs: i.evidence_refs || [], audit_ref: i.audit_ref || null, verdict: i.verdict || null, imported: body.source === 'import' });
          if (!old || old.decision !== body.decision) rv.history.push({ revision: rv.revision, event: { skip: 'review_skipped', reopen: 'review_reopened', keep: 'review_kept' }[body.decision], statement: rv.statement, claim_type: rv.claim_type, confidence: rv.confidence, at: now(), actor_id: 1, audit: { reason: i.reason || null, audit_ref: i.audit_ref || null, verdict: i.verdict || null } });
          if (opinions && body.decision === 'keep') settleOpinion(s, i.finding, i.audit_ref);
          return { finding: i.finding, ok: true };
        });
        return ok({ decision: body.decision, results, review_decisions: reviewDecisions(s) });
      }
      case 'POST sync-summary': {
        if (need()) return need();
        if (!singleVersion) return err(404, 'unknown_action', 'Unknown market-research action (fake).');
        if (s.status !== 'review') return err(409, 'market_research_not_reviewable', `Phiên ở trạng thái ${s.status}.`);
        const c = content(s);
        if (body.draft_hash !== draftHash(s)) return err(409, 'market_research_draft_changed', 'Bản nháp đã thay đổi sau khi đọc.');
        const rewrite = [...new Set([...c.summary_state.stale, ...(body.rewrite || [])])];
        if (!rewrite.length) return err(409, 'market_research_summary_current', 'Tóm tắt đang khớp.');
        if (!String(body.summary || '').trim()) return err(422, 'market_research_summary_invalid', 'Thiếu tóm tắt chung.');
        s.summaries = { attempt: s.attempt, without: body.without || [], summary: body.summary, sections: Object.fromEntries(Object.keys(C.SECTIONS).map((k) => [k, rewrite.includes(k) ? (body.sections || {})[k] || null : c.sections[k].summary])), basis: Object.fromEntries(Object.keys(C.SECTIONS).map((k) => [k, summaryBasis(s, k)])) };
        s.draft_revision = (s.draft_revision || 0) + 1;
        return ok(present(s));
      }
      case 'GET finding-history': {
        if (need()) return need();
        const rv = Object.values(s.revs || {}).find((r) => r.id === Number(body.finding_id));
        if (!rv) return err(404, 'market_research_finding_not_found', 'Không tìm thấy phát hiện.');
        return ok({ finding_id: rv.id, revisions: rv.history.slice().reverse() });
      }
      case 'POST request-changes': {
        if (need()) return need();
        if (s.status !== 'review') return err(409, 'market_research_not_reviewable', `Phiên ở trạng thái ${s.status}.`);
        if (!String(body.note || '').trim()) return err(422, 'market_research_note_required', 'Nhập ghi chú.');
        s.status = 'awaiting_agent'; s.review_note = body.note; s.attempt += 1; s.output = null; s.validated = null;
        s.decisions.push({ decision: 'request_changes', actor_id: 1, note: body.note, acknowledged_gaps: null, at: now() });
        return ok(present(s));
      }
      case 'POST reopen': {
        if (need()) return need();
        if (s.status !== 'rejected') return err(409, 'market_research_not_reopenable', `Phiên ở trạng thái ${s.status}.`);
        s.status = 'review'; s.decided_at = null;
        s.decisions.push({ decision: 'reopen', actor_id: 1, note: body.note || null, acknowledged_gaps: null, at: now() });
        return ok(present(s));
      }
      case 'POST reject':
      case 'POST cancel': {
        if (need()) return need();
        s.status = action === 'reject' ? 'rejected' : 'cancelled'; s.decided_at = now(); s.lease = null;
        s.decisions.push({ decision: action, actor_id: 1, note: body.note || null, acknowledged_gaps: null, at: now() });
        return ok(present(s));
      }
      case 'GET history': {
        if (siteId === 9) return err(404, 'market_research_cluster_required', 'Không xác định được cụm website (Industry Context).');
        const cur = current();
        return ok({ cluster: { industry_context_key: KEY, name: 'Balo túi xách', site_ids: SITES.map((x) => x.site_id) }, current_snapshot: cur ? presentSnapshot(cur) : null, snapshots: state.snapshots.slice().reverse().map((x) => presentSnapshot(x)), sessions: state.sessions.slice().reverse().map((x) => ({ session_ref: x.ref, status: x.status, trigger: x.trigger, attempt: x.attempt, created_at: x.created_at, submitted_at: x.submitted_at || null, decided_at: x.decided_at || null })) });
      }
      case 'GET snapshot': {
        const snap = body.snapshot_ref ? state.snapshots.find((x) => x.ref === body.snapshot_ref) : current();
        if (!snap) return err(404, 'market_research_snapshot_not_found', 'Cụm website chưa có snapshot Market Research đã duyệt.');
        return ok({ snapshot: body.format === 'compact' ? compact(snap) : presentSnapshot(snap, true) });
      }
      case 'GET compare': {
        const target = state.snapshots.find((x) => x.ref === body.target_ref);
        const base = body.base_ref ? state.snapshots.find((x) => x.ref === body.base_ref) : (target ? state.snapshots.find((x) => x.version === target.version - 1) : null);
        if (!target || !base) return err(404, 'market_research_snapshot_not_found', 'Không có phiên bản để so sánh.');
        return ok(compareContents(base.content, target.content, base.ref));
      }
      case 'GET export-preview': {
        const snap = body.snapshot_ref ? state.snapshots.find((x) => x.ref === body.snapshot_ref) : null;
        if (!snap && need()) return need();
        const doc = snap ? snap.content : content(s);
        const md = [`# Market Research — Balo túi xách`, '', doc ? doc.summary : '', ...(doc ? Object.values(doc.sections).flatMap((d) => [`## ${d.label}`, ...d.findings.map((f) => `- [${f.claim_type}] ${f.statement}`)]) : [])].join('\n');
        return ok({ kind: snap ? 'snapshot' : 'session', drive_folder: `SEO-OPS/market-research/${KEY}/${snap ? `snapshots/v${String(snap.version).padStart(3, '0')}-${snap.ref}` : `sessions/${s.ref}`}`, files: [{ name: '00-input.json', mime: 'application/json', content: JSON.stringify({ contract: C.CONTRACTS.input, session_ref: (snap ? snap.session_ref : s.ref) || null, input_hash: 'fake', input: input(snap ? (find(snap.session_ref) || s || {}) : s) }) }, { name: snap ? 'snapshot.json' : 'session.json', mime: 'application/json', content: JSON.stringify(doc) }, { name: snap ? 'snapshot.md' : 'session.md', mime: 'text/markdown', content: md }, ...(snap ? [] : [{ name: '03-sources.json', mime: 'application/json', content: JSON.stringify({ session_ref: s.ref, sources: [...((s.output && s.output.sources) || []).map((x) => ({ ...x, origin: 'agent' })), ...state.imports.filter((i) => i.session === s.ref).map((i) => ({ ref: i.source_ref, origin: 'import', source_type: 'import', tool: i.tool, title: i.title, retrieved_at: i.collected_at, rows: i.rows }))] }) }])] });
      }
      case 'GET tools': {
        const t = state.tools;
        const row = (provider, label, capabilities, st, extra = {}) => ({ provider, label, capabilities, quick_audit: provider === 'serpapi', config_path: provider === 'serpapi' ? '/seo/settings/api/serp/serpapi/edit' : '/seo/settings/api', configured: !!st.configured, active: !!st.active, status: st.active ? 'active' : st.configured ? 'disabled' : 'not_configured', status_label: st.active ? 'Đang hoạt động' : st.configured ? 'Đã tắt' : 'Chưa cấu hình', connection_id: st.connection_id || null, last_checked_at: null, usage_label: st.active ? `Còn ${t.credits} lượt` : null, ...extra });
        return ok({ tools: [
          row('serpapi', 'SerpApi', ['serp_snapshot'], t.serpapi, state.shared ? { capability_tags: state.shared.toolTags('serpapi') } : {}),
          row('serper', 'Serper', ['serp_snapshot'], {}), row('searchapi', 'SearchApi', ['serp_snapshot'], {}),
          row('dataforseo', 'DataForSEO', ['keyword_volume_tool', 'serp_snapshot', 'competitor_traffic_tool'], {}),
          row('keywords_everywhere', 'Keywords Everywhere', ['keyword_volume_tool'], {}), row('seranking', 'SE Ranking', ['keyword_volume_tool', 'competitor_traffic_tool'], {}),
          row('google_search_console', 'Google Search Console', ['gsc'], { configured: gsc, active: gsc }),
        ], config_path: '/seo/settings/api', checked_at: now(), quick_audit_max_queries: 3 });
      }
      case 'POST serp-quick-audit': {
        const miss = need(); if (miss) return miss;
        const t = state.tools;
        const qs = [...new Set((body.queries || []).map((q) => String(q).trim()).filter(Boolean))];
        if (!qs.length || qs.length > 3) return err(422, 'quick_audit_queries_invalid', 'Quick Audit cần 1–3 truy vấn.');
        if (state.shared) {
          const r = state.shared.serpSearch({ ...body, session_ref: s.ref });
          if (r.status !== 200) { const e = r.body.error || {}; return err(r.status, e.code === 'queries_invalid' ? 'quick_audit_queries_invalid' : e.code, e.code === 'queries_invalid' ? 'Quick Audit cần 1–3 truy vấn.' : e.message, e.details || null); }
          const { api, ...rest } = r.body;
          return ok({ session_ref: s.ref, ...rest });
        }
        if (!t.serpapi.active) return err(409, 'tool_not_connected', 'SerpApi chưa được kết nối hoặc đang tắt trong API Connections của SEO-OPS.', { provider: 'serpapi', config_path: '/seo/settings/api/serp/serpapi/edit' });
        const config = { engine: 'google', gl: body.gl || 'vn', hl: body.hl || 'vi', device: body.device || 'desktop', num: 10 };
        const plan = { provider: 'serpapi', label: 'SerpApi', connection_id: t.serpapi.connection_id, queries: qs, requests: qs.length, config, credits_remaining: t.credits, plan_label: 'Free', usage_checked: true };
        if (body.dry_run === true) return ok({ session_ref: s.ref, dry_run: true, plan });
        t.searches += qs.length;
        const ran = now();
        const feature = (label, present, sample = []) => (present ? { label, status: 'present', count: sample.length || 1, sample } : { label, status: 'not_observed' });
        const results = qs.map((q, i) => (t.failSerp
          ? { query: q, ok: false, status: 'invalid_credentials', http_status: 401, error: 'Invalid API key. api_key=[redacted]', duration_ms: 5, evidence: null }
          : { query: q, ok: true, status: 'success_found', http_status: 200, error: null, duration_ms: 900, evidence: {
            contract: 'seo-ops.market-research-serp-evidence.v1', query: q, config,
            provenance: { provider: 'serpapi', search_id: `fake${t.searches}${i}`, status: 'Success', created_at: ran, processed_at: ran, google_url: `https://www.google.com.vn/search?q=${encodeURIComponent(q)}&gl=vn&hl=vi`, json_endpoint: `https://serpapi.com/searches/fake${t.searches}${i}.json` },
            search_information: { total_results: 120000, query_displayed: q },
            organic: [{ position: 1, title: 'Xưởng may balo A', link: 'https://xuong-a.example.vn/balo', domain: 'xuong-a.example.vn', snippet: 'May balo theo yêu cầu' }, { position: 2, title: 'Balo B trên sàn', link: 'https://shopee.vn/balo-b', domain: 'shopee.vn' }],
            organic_count: 2,
            features: { ads: feature('Quảng cáo (Ads)', false), local_results: feature('Local Pack / bản đồ', true, ['Xưởng C · Q.12']), related_questions: feature('People Also Ask', true, ['May balo giá bao nhiêu?']), ai_overview: feature('AI Overview', false), shopping_results: feature('Shopping', false) },
            present_unparsed: ['popular_products'],
            limits: 'Một truy vấn, một vị trí/thiết bị, một thời điểm.',
          } }));
        if (!t.failSerp) t.credits -= qs.length;
        return ok({ session_ref: s.ref, dry_run: false, plan, ran_at: ran, requests_used: qs.length, credits_after: t.credits, results });
      }
      case 'POST export': return ok({ queued: false, reason: 'google_drive_unavailable', message: 'Google Drive chưa kết nối; tải file về máy thay thế.' });
      default: return err(404, 'unknown_action', 'Unknown market-research action.');
    }
  }

  return { handle, state, compactCurrent: () => (current() ? { available: true, ...compact(current()) } : { available: false, reason: open() ? 'not_approved' : 'not_started' }), consumerRules: () => CONSUMER_RULES };
}

const CONSUMER_RULES = [
  'Market Research below is an Owner-approved immutable snapshot; cite it by snapshot_ref and finding key.',
  'verified_fact: may be stated as fact; keep its source refs.',
  'inference: present as an assessment ("có khả năng", "nhận định"), never as fact.',
  'assumption: use only when labelled as an assumption; do not build mandatory targets on it.',
  'missing_evidence: the topic is unknown; do not estimate numbers for it; you may recommend obtaining the evidence.',
  'Findings with site_ids apply to those websites only; findings without site_ids describe the market.',
  'Internal GSC numbers describe the Owner websites, not market size.',
  'If research is stale or not approved (available=false), say so and do not use unapproved research.',
];

module.exports = { createMarketResearchFake, CONSUMER_RULES };
