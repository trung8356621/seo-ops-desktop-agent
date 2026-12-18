'use strict';

/**
 * Prepare Step 1.5 — Market Research: Desktop side of the backend contracts (market-research.api.v1).
 *
 * The backend (addons/content-projects/src/Services/MarketResearch) is the authority. This module mirrors the
 * parts Desktop needs before calling it:
 *   - constants of the frozen contract versions;
 *   - the Desktop capability taxonomy → backend capability keys;
 *   - `seo-data.dataset.v1` envelopes built from existing SEO data imports (no second import pipeline);
 *   - a host pre-check that applies the backend validator rules (MarketResearchOutputValidator) so a bad answer
 *     is repaired in the same agent session before it is submitted, plus a number-traceability check.
 */

const CONTRACTS = Object.freeze({
  api: 'market-research.api.v1',
  input: 'market-research.agent-input.v1',
  output: 'market-research.agent-output.v1',
  probe: 'market-research.capability-probe.v1',
  dataset: 'seo-data.dataset.v1',
  compact: 'market-research.compact.v1',
});

const SECTIONS = Object.freeze({
  market_demand: 'Nhu cầu thị trường',
  customer_segments: 'Phân khúc khách hàng',
  search_intent: 'Ý định tìm kiếm',
  competitors: 'Đối thủ cạnh tranh',
  products_pricing: 'Sản phẩm & giá',
  opportunities: 'Cơ hội',
  seasonality: 'Tính mùa vụ',
  market_trends: 'Xu hướng thị trường',
  content_gaps: 'Khoảng trống nội dung',
  business_implications: 'Hàm ý kinh doanh',
});

const CLAIM_TYPES = Object.freeze({
  verified_fact: 'Dữ kiện đã kiểm chứng',
  inference: 'Nhận định',
  assumption: 'Giả định',
  missing_evidence: 'Thiếu bằng chứng',
});
const CONFIDENCE = Object.freeze(['high', 'medium', 'low']);
const SOURCE_TYPES = Object.freeze(['web', 'serp', 'tool', 'import', 'gsc', 'website', 'industry_context', 'manual']);
const INTERNAL_SOURCE_TYPES = Object.freeze(['gsc', 'website', 'industry_context']);
const CAPABILITY_SOURCE_TYPES = Object.freeze(['web', 'serp', 'tool']);
const LIMITS = Object.freeze({ findings: 450, findings_per_section: 80, sources: 500, statement_chars: 2000, summary_chars: 4000, excerpt_chars: 1000, import_rows: 5000, gsc_query_terms: 20, gsc_query_rows: 500 });

/**
 * Backend capability keys. `verified_by: agent` ones are probed by Desktop (real test call) before claim;
 * `server` ones are verified by the backend and only displayed. `desktop` = Desktop catalog capabilities that a
 * LIVE connected tool must provide (an imported file is `imported_research`, never a live tool capability).
 */
const CAPABILITIES = Object.freeze({
  web_search: { label: 'Tìm kiếm web', verified_by: 'agent', desktop: [], source: 'provider' },
  web_fetch: { label: 'Đọc trang web (sản phẩm, giá, báo cáo)', verified_by: 'agent', desktop: [], source: 'provider' },
  serp_snapshot: { label: 'Ảnh chụp SERP', verified_by: 'agent', desktop: ['serp.analysis'], source: 'tool' },
  keyword_volume_tool: { label: 'Công cụ volume từ khóa (trả phí)', verified_by: 'agent', desktop: ['keyword.volume', 'keyword.research'], source: 'tool' },
  competitor_traffic_tool: { label: 'Công cụ traffic đối thủ (trả phí)', verified_by: 'agent', desktop: ['competitor.discovery'], source: 'tool' },
  trend_tool: { label: 'Google Trends / công cụ xu hướng', verified_by: 'agent', desktop: ['search.trends'], source: 'tool' },
  imported_research: { label: 'Dữ liệu nhập từ Desktop (SEO data import)', verified_by: 'server', desktop: [], source: 'import' },
  gsc: { label: 'Google Search Console (nội bộ)', verified_by: 'server', desktop: ['search.performance'], source: 'server' },
  google_drive: { label: 'Google Drive lưu trữ', verified_by: 'server', desktop: [], source: 'server' },
});
const CAPABILITY_KEYS = Object.freeze(Object.keys(CAPABILITIES));

/** Dataset types the backend accepts; the ones useful as market evidence come first. */
const DATASET_TYPES = Object.freeze(['keywords', 'organic_positions', 'competitors', 'serp', 'search_performance', 'backlinks', 'referring_domains', 'crawl']);
const MARKET_DATASET_TYPES = Object.freeze(['keywords', 'organic_positions', 'competitors', 'serp', 'search_performance']);
const DATASET_VENDORS = Object.freeze(['ahrefs', 'semrush', 'dataforseo', 'serpapi', 'majestic', 'screaming-frog', 'sitebulb', 'gsc-export', 'generic']);

/** Rows per dataset sent to the backend (≤ LIMITS.import_rows) and rows per dataset shown in the prompt. */
const IMPORT_ROWS = 200;
const PROMPT_ROWS = 30;

/** Primary metric per dataset type: the top rows go first (desc unless noted). */
const PRIMARY_METRIC = Object.freeze({
  keywords: ['volume'],
  organic_positions: ['traffic', 'volume'],
  competitors: ['organic_traffic', 'common_keywords'],
  serp: ['position', 'asc'],
  search_performance: ['impressions', 'clicks'],
  backlinks: ['domain_rating'],
  referring_domains: ['domain_rating', 'backlinks'],
  crawl: ['inlinks'],
});

function num(v) { const n = typeof v === 'number' ? v : Number(String(v == null ? '' : v).replace(/,/g, '')); return Number.isFinite(n) ? n : null; }

function topRows(datasetType, rows, limit = IMPORT_ROWS) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const spec = PRIMARY_METRIC[datasetType] || [];
  const asc = spec.includes('asc');
  const keys = spec.filter((k) => k !== 'asc');
  const score = (r) => { for (const k of keys) { const n = num(r && r[k]); if (n !== null) return n; } return null; };
  list.sort((a, b) => {
    const x = score(a); const y = score(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return asc ? x - y : y - x;
  });
  return list.slice(0, limit);
}

/** `seo-data.dataset.v1` envelope from a Desktop SEO data import (meta from SeoDataService). */
function datasetEnvelope(meta, rows, { limit = IMPORT_ROWS } = {}) {
  const d = meta || {};
  return {
    contract: CONTRACTS.dataset,
    dataset: {
      id: d.id,
      vendor: DATASET_VENDORS.includes(d.vendor) ? d.vendor : 'generic',
      vendor_name: d.vendor_name || d.vendor || null,
      tool_id: d.tool_id || null,
      dataset_type: d.dataset_type,
      dataset_label: d.dataset_label || d.dataset_type,
      site_id: d.site_id,
      domain: d.domain || null,
      subject: ['own', 'competitor', 'market'].includes(d.subject) ? d.subject : 'own',
      collected_at: d.collected_at,
      imported_at: d.imported_at || null,
      file_hash: d.file_hash || null,
      rows: Number(d.rows) || (Array.isArray(rows) ? rows.length : 0),
      mode: 'snapshot',
      status: 'active',
      capabilities: Array.isArray(d.capabilities) ? d.capabilities : [],
      warnings: Array.isArray(d.warnings) ? d.warnings.slice(0, 10) : [],
      note: d.note || '',
    },
    rows: topRows(d.dataset_type, rows, limit),
  };
}

/** Whether a dataset can be sent as Market Research evidence (backend import rules, checked before the call). */
function datasetEligible(meta, clusterSiteIds = []) {
  const d = meta || {};
  if (d.status !== 'active' || d.mode !== 'snapshot') return { ok: false, reason: 'Dataset không còn hiệu lực (đã thay thế hoặc không phải snapshot).' };
  if (!DATASET_TYPES.includes(d.dataset_type)) return { ok: false, reason: `Loại dữ liệu ${d.dataset_type} không được backend nhận.` };
  if (!d.collected_at || Date.parse(d.collected_at) > Date.now() + 86400000) return { ok: false, reason: 'Thiếu ngày thu thập hoặc ngày ở tương lai.' };
  if (clusterSiteIds.length && !clusterSiteIds.map(Number).includes(Number(d.site_id))) return { ok: false, reason: 'Website của dataset không thuộc cụm nghiên cứu.' };
  return { ok: true, market: MARKET_DATASET_TYPES.includes(d.dataset_type) };
}

// -------------------------------------------------------------------------------------------------
// Host pre-check (mirror of MarketResearchOutputValidator; the backend stays the authority)
// -------------------------------------------------------------------------------------------------

const KEY_RE = /^[a-z0-9][a-z0-9_.-]{0,119}$/;
const SECRET_RE = [/\bsk-(?:live|proj|ant)?-?[A-Za-z0-9_-]{16,}/, /\bya29\.[A-Za-z0-9_-]{10,}/, /\bAIza[0-9A-Za-z_-]{30,}/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];

function dateOnly(v) { const s = typeof v === 'string' ? v.trim() : ''; return /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s.slice(0, 10))) ? s.slice(0, 10) : null; }
function dateTime(v) { const s = typeof v === 'string' ? v.trim() : ''; return s && !Number.isNaN(Date.parse(s)) ? s : null; }
function httpUrl(v) { try { const u = new URL(String(v)); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; } }

/**
 * @param {object} output agent output
 * @param {{ sessionRef: string, siteIds: number[], extraSources?: object[], verified?: string[]|null, today?: string }} ctx
 * @returns {{ ok: boolean, issues: object[], warnings: object[], stats: object }}
 */
function validateOutput(output, { sessionRef, siteIds = [], extraSources = [], verified = null, today = new Date().toISOString().slice(0, 10) } = {}) {
  const issues = [];
  const warnings = [];
  const add = (list, path, code, message) => list.push({ path, code, message });
  const o = output && typeof output === 'object' && !Array.isArray(output) ? output : {};
  if (o.contract !== CONTRACTS.output) add(issues, 'contract', 'contract_mismatch', `contract must be ${CONTRACTS.output}.`);
  if (String(o.session_ref || '') !== String(sessionRef || '')) add(issues, 'session_ref', 'session_mismatch', 'session_ref does not match this session.');
  const researchDate = dateOnly(o.research_date);
  if (!researchDate) add(issues, 'research_date', 'research_date_required', 'research_date (YYYY-MM-DD) is required.');
  else if (researchDate > addDays(today, 1)) add(issues, 'research_date', 'research_date_future', 'research_date cannot be in the future.');
  if (!String(o.summary || '').trim()) add(issues, 'summary', 'summary_required', 'summary is required.');

  const sources = new Map();
  const reserved = new Set(extraSources.map((s) => String(s.ref || '')));
  const raw = Array.isArray(o.sources) ? o.sources : [];
  if (raw.length > LIMITS.sources) add(issues, 'sources', 'too_many_sources', `At most ${LIMITS.sources} sources.`);
  raw.slice(0, LIMITS.sources).forEach((s, i) => {
    const path = `sources[${i}]`;
    if (!s || typeof s !== 'object') { add(issues, path, 'source_invalid', 'Source must be an object.'); return; }
    const ref = String(s.ref || '').trim();
    const type = String(s.source_type || '');
    if (!ref || ref.length > 64) { add(issues, `${path}.ref`, 'source_ref_required', 'Source ref is required (≤64 chars).'); return; }
    if (reserved.has(ref)) { add(issues, `${path}.ref`, 'source_ref_reserved', `Source ref ${ref} is a system/import source: cite it in evidence_refs without redefining it.`); return; }
    if (sources.has(ref)) { add(issues, `${path}.ref`, 'source_ref_duplicate', `Duplicate source ref ${ref}.`); return; }
    if (!SOURCE_TYPES.includes(type)) add(issues, `${path}.source_type`, 'source_type_invalid', 'Unknown source_type.');
    let url = String(s.url || '').trim();
    if (url && !httpUrl(url)) { add(issues, `${path}.url`, 'source_url_invalid', 'Source url must be http(s).'); url = ''; }
    const internal = INTERNAL_SOURCE_TYPES.includes(type);
    const retrieved = dateTime(s.retrieved_at);
    let capability = s.capability != null ? String(s.capability) : null;
    if (capability !== null && !CAPABILITY_KEYS.includes(capability)) { add(issues, `${path}.capability`, 'capability_invalid', `Unknown capability ${capability}.`); capability = null; }
    if (CAPABILITY_SOURCE_TYPES.includes(type)) {
      if (capability === null) add(issues, `${path}.capability`, 'source_capability_required', `Source ${ref} (${type}) must name the capability that produced it.`);
      else if (Array.isArray(verified) && !verified.includes(capability)) add(issues, `${path}.capability`, 'capability_not_verified', `Capability ${capability} was not verified for this session (probe it at claim).`);
    }
    if (retrieved && researchDate && retrieved.slice(0, 10) > addDays(researchDate, 1)) add(issues, `${path}.retrieved_at`, 'retrieved_after_research_date', 'retrieved_at is after research_date.');
    if (!internal && !url) add(warnings, path, 'source_without_url', `Source ${ref} has no URL; it cannot back a verified fact.`);
    if (!retrieved) add(warnings, path, 'source_without_date', `Source ${ref} has no retrieved_at; it cannot back a verified fact.`);
    sources.set(ref, { ref, source_type: type, url: url || null, excerpt: s.excerpt || null, verifiable: !!retrieved && (internal || !!url), origin: 'agent' });
  });
  for (const s of extraSources) if (s && s.ref && !sources.has(s.ref)) sources.set(String(s.ref), { ...s, verifiable: true });

  const rawSections = o.sections && typeof o.sections === 'object' && !Array.isArray(o.sections) ? o.sections : {};
  for (const k of Object.keys(rawSections)) if (!SECTIONS[k]) add(warnings, `sections.${k}`, 'section_unknown', 'Unknown section ignored.');
  const sites = new Set(siteIds.map(Number));
  const findingRefs = new Map();
  const parsed = [];
  let total = 0;
  for (const section of Object.keys(SECTIONS)) {
    const sec = rawSections[section];
    if (!sec || !Array.isArray(sec.findings) || !sec.findings.length) { add(issues, `sections.${section}`, 'section_required', `Section ${section} needs at least one finding (use missing_evidence when data is unavailable).`); continue; }
    if (sec.findings.length > LIMITS.findings_per_section) add(issues, `sections.${section}`, 'too_many_findings', `At most ${LIMITS.findings_per_section} findings per section.`);
    const seen = new Set();
    sec.findings.slice(0, LIMITS.findings_per_section).forEach((f, i) => {
      const path = `sections.${section}.findings[${i}]`;
      if (!f || typeof f !== 'object') { add(issues, path, 'finding_invalid', 'Finding must be an object.'); return; }
      const key = String(f.key || '').trim().toLowerCase();
      if (!KEY_RE.test(key)) { add(issues, `${path}.key`, 'finding_key_invalid', 'key must match ^[a-z0-9][a-z0-9_.-]{0,119}$.'); return; }
      if (seen.has(key)) { add(issues, `${path}.key`, 'finding_key_duplicate', `Duplicate key ${key} in ${section}.`); return; }
      seen.add(key);
      const statement = String(f.statement || '').trim();
      if (!statement) add(issues, `${path}.statement`, 'statement_required', 'statement is required.');
      if (statement.length > LIMITS.statement_chars) add(issues, `${path}.statement`, 'statement_too_long', 'statement is too long.');
      const claim = String(f.claim_type || '');
      if (!CLAIM_TYPES[claim]) add(issues, `${path}.claim_type`, 'claim_type_invalid', `claim_type must be one of ${Object.keys(CLAIM_TYPES).join(', ')}.`);
      if (f.confidence != null && !CONFIDENCE.includes(String(f.confidence))) add(issues, `${path}.confidence`, 'confidence_invalid', 'confidence must be high|medium|low.');
      const refs = [...new Set((Array.isArray(f.evidence_refs) ? f.evidence_refs : []).map((r) => String(r).trim()).filter(Boolean))];
      const siteList = [...new Set((Array.isArray(f.site_ids) ? f.site_ids : []).map(Number))];
      for (const sid of siteList) if (!sites.has(sid)) add(issues, `${path}.site_ids`, 'site_outside_cluster', `site_id ${sid} is not in this research cluster.`);
      const missingWhat = f.missing && typeof f.missing === 'object' ? String(f.missing.what || '').trim() : '';
      parsed.push({ section, key, path, claim, refs, siteList, missingWhat, statement, confidence: f.confidence || null, data: f.data });
      findingRefs.set(`${section}/${key}`, claim);
      total += 1;
    });
  }
  if (total > LIMITS.findings) add(issues, 'sections', 'too_many_findings', `At most ${LIMITS.findings} findings.`);

  const counts = { verified_fact: 0, inference: 0, assumption: 0, missing_evidence: 0 };
  for (const f of parsed) {
    if (counts[f.claim] !== undefined) counts[f.claim] += 1;
    const sourceRefs = f.refs.filter((r) => !r.includes('/'));
    const findingCites = f.refs.filter((r) => r.includes('/'));
    for (const r of sourceRefs) if (!sources.has(r)) add(issues, `${f.path}.evidence_refs`, 'evidence_ref_unknown', `Unknown source ref ${r}.`);
    for (const r of findingCites) if (!findingRefs.has(r) || r === `${f.section}/${f.key}`) add(issues, `${f.path}.evidence_refs`, 'evidence_ref_unknown', `Unknown finding ref ${r}.`);
    if (f.claim === 'verified_fact') {
      const verifiable = sourceRefs.filter((r) => sources.has(r) && sources.get(r).verifiable === true);
      if (!verifiable.length) add(issues, f.path, 'verified_fact_unsourced', 'verified_fact needs at least one dated source with a URL (or an internal gsc/website/industry_context source). Reclassify as inference/assumption otherwise.');
      else if (!f.siteList.length && !verifiable.some((r) => !INTERNAL_SOURCE_TYPES.includes(sources.get(r).source_type))) add(issues, f.path, 'market_fact_internal_only', 'A market-level verified_fact (no site_ids) needs an external source; internal GSC/website data only verifies facts about the listed websites.');
    }
    if (f.claim === 'inference' && !f.refs.length) add(issues, f.path, 'inference_without_basis', 'inference must cite the sources or findings it is drawn from.');
    if (f.claim === 'missing_evidence' && !f.missingWhat) add(issues, `${f.path}.missing.what`, 'missing_what_required', 'missing_evidence must say what is missing (missing.what).');
    if (f.claim === 'assumption' && f.confidence === 'high') add(warnings, f.path, 'assumption_high_confidence', 'Assumption marked high confidence; the Owner will see it as an assumption.');
  }
  for (const cap of [].concat(o.capabilities_used || [])) {
    if (!CAPABILITY_KEYS.includes(cap)) add(issues, 'capabilities_used', 'capability_invalid', `Unknown capability ${cap}.`);
    else if (Array.isArray(verified) && !verified.includes(cap)) add(warnings, 'capabilities_used', 'capability_used_not_verified', `${cap} is listed as used but was not verified.`);
  }
  const text = JSON.stringify(o);
  if (SECRET_RE.some((re) => re.test(text))) add(issues, 'output', 'secret_detected', 'Output contains something that looks like a credential.');
  return { ok: issues.length === 0, issues, warnings, stats: { findings: total, sources: raw.length, claim_counts: counts }, findings: parsed, sources };
}

function addDays(date, n) { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

// -------------------------------------------------------------------------------------------------
// Number traceability (host check; shown to the Owner during review, never blocks submit)
// -------------------------------------------------------------------------------------------------

/** Numbers that carry meaning: ignore years, dates, short ordinals ≤ 12 used as counts of items. */
function metricNumbers(text) {
  const s = String(text || '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/\b(?:HTTP|status|mã)\s*\d{3}\b/gi, ' ');
  const out = [];
  const re = /\d+(?:[.,]\d+)*(?:\s?%)?/g;
  let m;
  while ((m = re.exec(s))) {
    const rawNum = m[0].replace(/\s?%$/, '');
    const n = parseLocaleNumber(rawNum);
    if (n === null) continue;
    if (Number.isInteger(n) && n <= 12 && !/%$/.test(m[0])) continue;
    out.push({ raw: m[0], value: n });
  }
  return out;
}

function parseLocaleNumber(raw) {
  const s = String(raw);
  let v;
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) v = Number(s.replace(/[.,]/g, ''));
  else v = Number(s.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

/** Every number found in the evidence the agent was given (rows, sources, excerpts) and fetched by tools. */
function evidenceNumbers(values) {
  const set = new Set();
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'number') { set.add(round(v)); return; }
    if (typeof v === 'string') { for (const x of metricNumbersLoose(v)) set.add(round(x)); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') Object.values(v).forEach(walk);
  };
  values.forEach(walk);
  return set;
}
function metricNumbersLoose(text) { const out = []; const re = /\d+(?:[.,]\d+)*/g; let m; while ((m = re.exec(String(text)))) { const n = parseLocaleNumber(m[0]); if (n !== null) out.push(n); } return out; }
function round(n) { return Math.round(Number(n) * 100) / 100; }

/** Flags statement numbers that appear in no supplied evidence (±1%). External sources fetched by tools count as evidence. */
function traceNumbers(output, evidenceValues) {
  const known = [...evidenceNumbers(evidenceValues)];
  const traced = (v) => known.some((k) => k === round(v) || (k !== 0 && Math.abs(k - v) / Math.abs(k) <= 0.01) || round(k * 100) === round(v));
  const flagged = [];
  let checked = 0;
  const sections = (output && output.sections) || {};
  for (const [section, sec] of Object.entries(sections)) {
    for (const f of (sec && Array.isArray(sec.findings) ? sec.findings : [])) {
      if (f.claim_type === 'missing_evidence') continue;
      for (const n of metricNumbers(f.statement)) {
        checked += 1;
        if (!traced(n.value)) flagged.push({ finding: `${section}/${f.key}`, claim_type: f.claim_type, number: n.raw });
      }
    }
  }
  return { checked, untraced: flagged.length, flagged };
}

/** Same hash as MarketResearchService::gapsHash (sha256 of `attempt|sorted ids`). */
function gapsHash(ids, attempt) { return require('node:crypto').createHash('sha256').update(`${attempt}|${[...ids].sort().join('\n')}`).digest('hex'); }

module.exports = {
  CONTRACTS, SECTIONS, CLAIM_TYPES, CONFIDENCE, SOURCE_TYPES, INTERNAL_SOURCE_TYPES, CAPABILITIES, CAPABILITY_KEYS, LIMITS,
  DATASET_TYPES, MARKET_DATASET_TYPES, DATASET_VENDORS, IMPORT_ROWS, PROMPT_ROWS,
  topRows, datasetEnvelope, datasetEligible, validateOutput, traceNumbers, metricNumbers, gapsHash,
};
