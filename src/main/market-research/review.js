'use strict';

/**
 * Market Research review workspace (Desktop only, advisory).
 *
 * 1. External context: JSON / Markdown / pasted text / Drive files (direct when SEO-OPS has an authorized Drive
 *    connection, otherwise a local copy with the Drive id kept as provenance). Each document keeps its origin,
 *    dates and scope and is split into citable items CTX<k>-<n>. Owner `web_sources` imports (EXT-n) are reused.
 * 2. Counterargument audit: the Owner confirms an objection to a finding → persistent queue (editable, removable)
 *    → "Audit again (N)" runs ONE no-tool agent turn over the queued findings only, with the original snapshot
 *    evidence and selected context. Results are kept as history (original, objection, revised conclusion,
 *    evidence) and findings that cite an audited finding are flagged as dependents.
 * 3. Self-contained prompts and JSON evidence packets for external AI tools.
 *
 * Nothing here writes to the backend research, approves, or reruns research: audits are advisory records next to
 * the backend result. State lives in userData/market-research/{context,audits}.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const C = require('./contract');

const AUDIT_CONTRACT = 'seo-ops.market-research-audit.v1';
const PACKET_CONTRACT = 'seo-ops.market-research-evidence-packet.v1';
const CONTEXT_CONTRACT = 'seo-ops.market-research-external-context.v1';
const AUDIT_BUDGET = Object.freeze({ maxTurns: 2, maxToolCalls: 1, maxDurationMs: 10 * 60 * 1000, maxConsecutiveErrors: 1 });
const VERDICTS = Object.freeze({ upheld: 'Giữ nguyên', revised: 'Sửa kết luận', withdrawn: 'Rút phát hiện', needs_evidence: 'Cần thêm bằng chứng' });
const LIMITS = Object.freeze({ contentBytes: 2 * 1024 * 1024, items: 400, itemChars: 1500, queue: 40, objection: 4000, promptChars: 60000, packetRows: 15 });
const SECRET_PATTERNS = [
  /\bsk-(?:live|proj|ant)?-?[A-Za-z0-9_-]{16,}/, /\bya29\.[A-Za-z0-9_-]{10,}/, /\bAIza[0-9A-Za-z_-]{30,}/,
  /\bAuthorization:\s*Bearer\s+\S{12,}/i, /\bSet-Cookie:/i, /"(?:access_token|refresh_token|client_secret|password)"\s*:\s*"[^"]{6,}"/i,
];
const KINDS = ['json', 'markdown', 'text'];

function tagged(kind, message, extra = {}) { return Object.assign(new Error(message), { kind }, extra); }
function sha(s) { return crypto.createHash('sha256').update(typeof s === 'string' ? s : String(s)).digest('hex'); }
function writeJson(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file); }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function clip(v, n) { const s = v == null ? '' : String(v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; }
function dateOf(v) { const s = typeof v === 'string' ? v.trim() : ''; return /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s.slice(0, 10))) ? s.slice(0, 10) : null; }
function httpUrl(v) { try { const u = new URL(String(v)); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; } }
function findingKey(v) { const s = String(v || ''); if (!/^[a-z_]{2,40}\/[A-Za-z0-9_.-]{1,80}$/.test(s)) throw tagged('invalid', 'Mã phát hiện không hợp lệ.'); return s; }
function sessionRefArg(v) { const s = String(v || ''); if (!/^[A-Za-z0-9_-]{4,64}$/.test(s)) throw tagged('invalid', 'Mã phiên không hợp lệ.'); return s; }
function parseJson(text) {
  const s = String(text || '');
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const body = fence ? fence[1] : s;
  const a = body.indexOf('{'); const b = body.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(body.slice(a, b + 1)); } catch { return null; }
}
function flat(v, n = 400) {
  if (v == null) return '';
  if (typeof v !== 'object') return clip(v, n);
  return clip(Object.entries(v).filter(([, x]) => x != null && x !== '').map(([k, x]) => `${k}=${typeof x === 'object' ? JSON.stringify(x) : x}`).join('; '), n);
}

// -------------------------------------------------------------------------------------------------
// External context normalisation (pure)
// -------------------------------------------------------------------------------------------------

/**
 * Parses one external context document into citable items with dates and a validation report.
 * Known schemas: Pilot 01 (`seo-ops.market-research-context.v1`), Pilot 02 (`seo-ops.market-research.pilot02.context.v1`),
 * URL lists (web_sources shape) and generic JSON; Markdown by heading; text by paragraph.
 */
function normalizeContext({ kind, content, name = '', now = Date.now() }) {
  if (!KINDS.includes(kind)) throw tagged('invalid', 'Định dạng bối cảnh phải là JSON, Markdown hoặc văn bản.');
  const text = String(content == null ? '' : content);
  if (!text.trim()) throw tagged('invalid', 'Nội dung bối cảnh trống.');
  if (Buffer.byteLength(text, 'utf8') > LIMITS.contentBytes) throw tagged('invalid', 'Bối cảnh quá lớn (tối đa 2 MB).');
  if (SECRET_PATTERNS.some((re) => re.test(text))) throw tagged('secret_detected', 'Nội dung có dạng khóa/mật khẩu/cookie: không nhập. Xóa phần bí mật rồi nhập lại.');
  const report = { schema: null, format: kind, items: 0, warnings: [], errors: [], dates: {} };
  let items = [];
  if (kind === 'json') {
    let doc;
    try { doc = JSON.parse(text); } catch (e) { throw tagged('invalid', `JSON không hợp lệ: ${clip(e.message, 160)}`); }
    const schema = doc && typeof doc === 'object' && !Array.isArray(doc) ? String(doc.schema || doc.contract || '') : '';
    report.schema = schema || (Array.isArray(doc) ? 'json-array' : 'json-object');
    if (schema === 'seo-ops.market-research-context.v1') items = pilot01(doc, report);
    else if (schema === 'seo-ops.market-research.pilot02.context.v1') items = pilot02(doc, report);
    else items = genericJson(doc, report);
  } else if (kind === 'markdown') {
    report.schema = 'markdown';
    items = markdownItems(text);
  } else {
    report.schema = 'text';
    items = textItems(text);
  }
  if (items.length > LIMITS.items) { report.warnings.push(`Chỉ giữ ${LIMITS.items}/${items.length} mục đầu.`); items = items.slice(0, LIMITS.items); }
  const today = new Date(now).toISOString().slice(0, 10);
  const dates = items.map((i) => i.date).filter(Boolean).sort();
  for (const i of items) if (i.date && i.date > today) report.errors.push(`${i.label || i.type}: ngày ${i.date} ở tương lai.`);
  if (dates.length) { report.dates.observed_from = dates[0]; report.dates.observed_to = dates[dates.length - 1]; }
  if (!items.length) report.errors.push(`Không tìm thấy nội dung dùng được trong ${name || kind}.`);
  report.items = items.length;
  return { items: items.map((i) => ({ ...i, text: clip(i.text, LIMITS.itemChars) })), report };
}

function pilot01(doc, report) {
  const items = [];
  report.dates.generated_at = doc.generated_at || null;
  report.dates.collected_at = dateOf(doc.generated_at) || dateOf(doc.method && doc.method.started_at);
  report.market = doc.market || null;
  report.pilot = doc.pilot ? `Pilot ${doc.pilot}` : 'Pilot 01';
  const ev = Array.isArray(doc.evidence) ? doc.evidence : [];
  const evIds = new Set();
  for (const e of ev) {
    if (!e || !e.id) { report.errors.push('evidence: thiếu id.'); continue; }
    if (evIds.has(e.id)) report.errors.push(`evidence ${e.id}: trùng id.`);
    evIds.add(e.id);
    if (!httpUrl(e.url)) report.errors.push(`evidence ${e.id}: URL không hợp lệ.`);
    if (e.observed_at && doc.generated_at && String(e.observed_at) > String(doc.generated_at)) report.warnings.push(`evidence ${e.id}: quan sát sau thời điểm tạo context.`);
    items.push({ type: 'evidence', label: e.id, url: e.url || null, date: dateOf(e.observed_at), observed_at: e.observed_at || null, text: `${e.observation || ''}${e.read_status ? ` [${e.read_status}]` : ''}${e.source_type ? ` (${e.source_type})` : ''}`, source_type: e.source_type || null });
  }
  const qIds = new Set();
  for (const q of Array.isArray(doc.queries) ? doc.queries : []) {
    if (!q || !q.id) continue;
    qIds.add(q.id);
    for (const id of q.evidence_ids || []) if (!evIds.has(id)) report.errors.push(`query ${q.id}: evidence ${id} không tồn tại.`);
    const metrics = ['search_volume', 'keyword_difficulty', 'traffic'].filter((k) => q[k] != null).map((k) => `${k}=${q[k]}`);
    items.push({ type: 'query', label: q.id, date: dateOf(q.time_utc), observed_at: q.time_utc || null, refs: q.evidence_ids || [], text: `"${q.query}" · ${q.intent || ''} · người mua: ${q.buyer || '—'} · cạnh tranh: ${q.competition || '—'} · tin cậy ${q.confidence || '—'}${q.confidence_applies_to ? ` (${q.confidence_applies_to})` : ''}. ${q.observation || ''}${metrics.length ? ` · ${metrics.join(', ')}` : ' · không có số liệu volume/KD/traffic'}` });
  }
  if ((doc.queries || []).every((q) => q.search_volume == null)) report.warnings.push('Không có search volume / KD / traffic: chỉ là quan sát định tính trong mẫu.');
  for (const o of Array.isArray(doc.opportunities) ? doc.opportunities : []) {
    if (!o || !o.id) continue;
    for (const id of o.sources || []) if (!evIds.has(id)) report.errors.push(`opportunity ${o.id}: nguồn ${id} không tồn tại.`);
    for (const id of o.queries || []) if (!qIds.has(id)) report.errors.push(`opportunity ${o.id}: truy vấn ${id} không tồn tại.`);
    items.push({ type: 'opportunity', label: o.id, refs: [...(o.queries || []), ...(o.sources || [])], date: report.dates.collected_at, text: `${o.stage || ''} · ưu tiên: ${o.priority || '—'} · tin cậy: ${o.confidence || '—'}. Quan sát: ${o.observation || ''} Giả thuyết: ${o.hypothesis || ''} Cần: ${o.requires || ''}` });
  }
  if (doc.step2_guardrails) items.push({ type: 'guardrail', label: 'step2_guardrails', date: report.dates.collected_at, text: flat(doc.step2_guardrails, 1500) });
  if (doc.method) items.push({ type: 'method', label: 'method', date: dateOf(doc.method.started_at), text: flat(doc.method, 1200) });
  return items;
}

function pilot02(doc, report) {
  const items = [];
  report.dates.generated_at = doc.generated_at || null;
  report.dates.collected_at = dateOf(doc.actual_collection_date) || dateOf(doc.generated_at);
  report.market = doc.market || null;
  report.pilot = 'Pilot 02';
  if (doc.simulated_days) report.warnings.push(`Các "ngày" là mô phỏng; ngày thu thập thật là ${doc.actual_collection_date || 'không rõ'}.`);
  if (doc.prior_baseline) report.baseline = clip(doc.prior_baseline, 300);
  const findingIds = new Set();
  for (const d of Array.isArray(doc.directions) ? doc.directions : []) {
    items.push({ type: 'direction', label: d.direction, date: report.dates.collected_at, text: `${d.direction}: ${d.synthesis || ''}` });
    for (const f of Array.isArray(d.findings) ? d.findings : []) {
      if (!f || !f.id) { report.errors.push(`direction ${d.direction}: finding thiếu id.`); continue; }
      if (findingIds.has(f.id)) report.errors.push(`finding ${f.id}: trùng id.`);
      findingIds.add(f.id);
      const ev = Array.isArray(f.evidence) ? f.evidence : [];
      for (const e of ev) if (e && e.url && !httpUrl(e.url)) report.errors.push(`finding ${f.id}: URL ${clip(e.url, 80)} không hợp lệ.`);
      const obs = ev.map((e) => e && e.observed_at).filter(Boolean).sort();
      const rest = Object.fromEntries(Object.entries(f).filter(([k]) => !['id', 'direction', 'queries', 'evidence'].includes(k)));
      items.push({ type: 'finding', label: f.id, date: dateOf(obs[0]) || report.dates.collected_at, observed_at: obs[0] || null, refs: ev.map((e) => e && e.id).filter(Boolean), urls: ev.map((e) => e && e.url).filter(Boolean).slice(0, 8), text: `[${d.direction}] ${flat(rest, 900)}${ev.length ? ` · nguồn: ${ev.map((e) => `${e.id} ${e.url || ''}`).join(', ')}` : ''}` });
      if (!ev.length) report.warnings.push(`finding ${f.id}: không có nguồn.`);
    }
  }
  for (const s of Array.isArray(doc.sessions) ? doc.sessions : []) {
    for (const id of s.finding_ids || []) if (!findingIds.has(id)) report.errors.push(`session day ${s.day}: finding ${id} không tồn tại.`);
    items.push({ type: 'session', label: `day-${s.day}`, date: dateOf(s.actual_start), observed_at: s.actual_start || null, url: s.report_url || null, text: `Ngày ${s.day} (${(s.scope || []).join(', ')}): chạy ${s.actual_start || '?'} → ${s.actual_end || '?'} · ${(s.finding_ids || []).length} phát hiện · phạm vi ${flat(s.coverage, 300)}${s.limits ? ` · giới hạn: ${flat(s.limits, 300)}` : ''}` });
  }
  if (doc.metrics && Object.values(doc.metrics).every((v) => v == null)) report.warnings.push('metrics = null: không có search volume / KD / traffic.');
  if (doc.step2_guardrails) items.push({ type: 'guardrail', label: 'step2_guardrails', date: report.dates.collected_at, text: flat(doc.step2_guardrails, 1500) });
  return items;
}

function genericJson(doc, report) {
  const items = [];
  const rows = Array.isArray(doc) ? doc : (Array.isArray(doc && doc.items) ? doc.items : (Array.isArray(doc && doc.sources) ? doc.sources : null));
  if (rows) {
    rows.forEach((r, i) => {
      if (r == null) return;
      const url = r && typeof r === 'object' ? (r.url || r.link || null) : null;
      if (url && !httpUrl(url)) report.errors.push(`dòng ${i + 1}: URL không hợp lệ.`);
      const date = r && typeof r === 'object' ? dateOf(r.retrieved_at || r.observed_at || r.published_at || r.date) : null;
      items.push({ type: url ? 'evidence' : 'record', label: (r && (r.id || r.ref || r.title)) ? clip(r.id || r.ref || r.title, 80) : `#${i + 1}`, url, date, text: typeof r === 'object' ? flat(r, 1200) : clip(r, 1200) });
    });
    return items;
  }
  if (doc && typeof doc === 'object') {
    report.dates.generated_at = doc.generated_at || doc.created_at || null;
    report.dates.collected_at = dateOf(doc.collected_at || doc.generated_at || doc.created_at);
    for (const [k, v] of Object.entries(doc)) {
      if (['schema', 'contract'].includes(k) || v == null) continue;
      if (Array.isArray(v)) v.slice(0, 100).forEach((x, i) => items.push({ type: k, label: (x && (x.id || x.ref)) ? clip(x.id || x.ref, 80) : `${k}#${i + 1}`, url: x && x.url && httpUrl(x.url) ? x.url : null, date: x && typeof x === 'object' ? dateOf(x.observed_at || x.retrieved_at || x.date) : null, text: typeof x === 'object' ? flat(x, 1200) : clip(x, 1200) }));
      else items.push({ type: 'field', label: k, text: typeof v === 'object' ? flat(v, 1200) : clip(v, 1200) });
    }
  }
  return items;
}

function markdownItems(text) {
  const out = [];
  let cur = { label: 'Mở đầu', lines: [] };
  const push = () => { const t = cur.lines.join('\n').trim(); if (t) out.push({ type: 'section', label: clip(cur.label, 120), text: t, date: dateOf((/\b\d{4}-\d{2}-\d{2}\b/.exec(t) || [])[0]) }); };
  for (const line of text.split(/\r?\n/)) {
    const h = /^#{1,3}\s+(.+?)\s*#*$/.exec(line);
    if (h) { push(); cur = { label: h[1], lines: [] }; } else cur.lines.push(line);
  }
  push();
  return out.flatMap((s) => (s.text.length <= LIMITS.itemChars ? [s] : chunk(s.text).map((t, i) => ({ ...s, label: `${s.label} (${i + 1})`, text: t }))));
}

function textItems(text) {
  const parts = text.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
  const out = [];
  let buf = '';
  for (const p of parts) {
    if (buf && buf.length + p.length > 1200) { out.push(buf); buf = ''; }
    buf = buf ? `${buf}\n\n${p}` : p;
  }
  if (buf) out.push(buf);
  return out.flatMap((t) => chunk(t)).map((t, i) => ({ type: 'paragraph', label: `Đoạn ${i + 1}`, text: t, date: dateOf((/\b\d{4}-\d{2}-\d{2}\b/.exec(t) || [])[0]) }));
}

function chunk(t, n = 1400) { const out = []; for (let i = 0; i < t.length; i += n) out.push(t.slice(i, i + n)); return out; }

// -------------------------------------------------------------------------------------------------
// Findings, evidence and dependents (pure)
// -------------------------------------------------------------------------------------------------

function findingsOf(result) {
  const out = new Map();
  for (const [section, sec] of Object.entries((result && result.sections) || {})) {
    for (const f of (sec && Array.isArray(sec.findings) ? sec.findings : [])) if (f && f.key) out.set(`${section}/${f.key}`, { section, ...f });
  }
  return out;
}

/** Findings that cite `section/key` of another finding, transitively (who must be re-read if it changes). */
function dependentsOf(result, keys) {
  const all = findingsOf(result);
  const citedBy = new Map();
  for (const [k, f] of all) for (const r of f.evidence_refs || []) if (all.has(String(r)) && String(r) !== k) { if (!citedBy.has(String(r))) citedBy.set(String(r), new Set()); citedBy.get(String(r)).add(k); }
  const out = new Map();
  for (const start of keys) {
    const seen = new Set([start]);
    const queue = [start];
    const deps = [];
    while (queue.length) {
      const k = queue.shift();
      for (const d of citedBy.get(k) || []) if (!seen.has(d)) { seen.add(d); deps.push(d); queue.push(d); }
    }
    out.set(start, deps);
  }
  return out;
}

/** Evidence index of a session: export-preview sources (with stored rows), result sources and the input. */
function evidenceIndex(session, preview) {
  const files = (preview && preview.files) || [];
  const read = (re) => { const f = files.find((x) => re.test(String(x.name || ''))); try { return f ? JSON.parse(String(f.content || '')) : null; } catch { return null; } };
  const inputDoc = read(/(^|[/_-])00-input\.json$/);
  const srcDoc = read(/(^|[/_-])03-sources\.json$/);
  const input = inputDoc && (inputDoc.input || inputDoc);
  const refs = new Map();
  for (const s of (srcDoc && srcDoc.sources) || []) if (s && s.ref) refs.set(s.ref, { ref: s.ref, origin: s.origin || null, source_type: s.source_type || null, tool: s.tool || null, title: s.title || null, url: s.url || null, retrieved_at: s.retrieved_at || null, research_date: s.research_date || null, excerpt: s.excerpt || null, rows: Array.isArray(s.rows) ? s.rows.slice(0, LIMITS.packetRows) : (s.rows && typeof s.rows === 'object' ? s.rows : null), rows_total: Array.isArray(s.rows) ? s.rows.length : null });
  for (const s of ((session && session.result && session.result.sources) || [])) if (s && s.ref && !refs.has(s.ref)) refs.set(s.ref, { ref: s.ref, source_type: s.source_type || null, title: s.title || null, url: s.url || null, retrieved_at: s.retrieved_at || null, published_at: s.published_at || null, excerpt: s.excerpt || null });
  const sites = new Map(((input && input.sites) || []).map((x) => [Number(x.site_id), x]));
  return { refs, input, sites, input_hash: (inputDoc && inputDoc.input_hash) || null };
}

function industryContext(session, idx) {
  const s = (session && session.session) || {};
  const r = (session && session.result) || {};
  const input = (idx && idx.input) || {};
  const ic = input.industry_context && typeof input.industry_context === 'object' ? input.industry_context : null;
  // Large nested blocks (discovery/breakout/match) stay out; other objects are kept whole up to 1500 chars of JSON.
  const compactIc = ic ? Object.fromEntries(Object.entries(ic)
    .filter(([k, v]) => !['discovery', 'breakout', 'match'].includes(k) && v != null)
    .map(([k, v]) => [k, typeof v === 'object' && JSON.stringify(v).length > 1500 ? clip(JSON.stringify(v), 1500) : v])) : null;
  return {
    cluster: s.cluster_name || (s.cluster && s.cluster.name) || (input.cluster && input.cluster.name) || null,
    industry_context_key: s.industry_context_key || (input.cluster && input.cluster.industry_context_key) || null,
    sites: [...((idx && idx.sites) || new Map()).values()].map((x) => ({ site_id: Number(x.site_id), domain: x.domain || null })),
    market: input.market || r.market || null,
    language: r.language || input.language || 'vi',
    research_date: r.research_date || input.research_date || null,
    summary: r.summary || null,
    industry_context: compactIc,
  };
}

/** One finding with its cited evidence resolved against the original snapshot (what the agent saw). */
function findingEvidence(session, idx, key) {
  const all = findingsOf(session.result);
  const f = all.get(key);
  if (!f) throw tagged('not_found', `Không tìm thấy phát hiện ${key} trong kết quả này.`);
  const evidence = [];
  for (const ref of f.evidence_refs || []) {
    const r = String(ref);
    if (all.has(r)) { const g = all.get(r); evidence.push({ ref: r, kind: 'finding', claim_type: g.claim_type, statement: g.statement }); continue; }
    const m = /^([A-Z]+-[A-Za-z0-9_-]+?)(?:#(\d+))?$/.exec(r);
    const base = m ? m[1] : r;
    const src = idx.refs.get(r) || idx.refs.get(base);
    if (src) {
      const row = m && m[2] && Array.isArray(src.rows) ? src.rows[Number(m[2]) - 1] : null;
      evidence.push({ ref: r, kind: 'source', ...src, ...(row ? { row } : {}) });
      continue;
    }
    const gsc = /^SYS-GSC[A-Z]*-(\d+)/.exec(r);
    if (gsc && idx.sites.has(Number(gsc[1]))) { const site = idx.sites.get(Number(gsc[1])); evidence.push({ ref: r, kind: 'input_site', site_id: Number(gsc[1]), domain: site.domain || null, gsc: compactGsc(site) }); continue; }
    evidence.push({ ref: r, kind: 'unresolved' });
  }
  const siteIds = (f.site_ids || []).map(Number);
  if (!evidence.some((e) => e.kind === 'input_site') && siteIds.length && siteIds.length <= 3 && f.claim_type === 'verified_fact') {
    for (const id of siteIds) if (idx.sites.has(id)) evidence.push({ ref: `input:site:${id}`, kind: 'input_site', site_id: id, domain: idx.sites.get(id).domain || null, gsc: compactGsc(idx.sites.get(id)) });
  }
  const sec = (session.result.sections || {})[f.section] || {};
  return { key, section: f.section, section_label: sec.label || C.SECTIONS[f.section] || f.section, section_summary: sec.summary || null, finding: { key: f.key, statement: f.statement, claim_type: f.claim_type, confidence: f.confidence || null, evidence_basis: f.evidence_basis || null, site_ids: siteIds, evidence_refs: f.evidence_refs || [], missing: f.missing || null, data: f.data || null }, evidence };
}

function compactGsc(site) {
  const g = (site && site.gsc) || {};
  const p = g.performance || {};
  return { available: g.available !== false, total_12m: p.total_12m || null, last_28: p.windows && p.windows.last_28 ? p.windows.last_28 : null, last_90: p.windows && p.windows.last_90 ? p.windows.last_90 : null, captured_at: g.captured_at || null };
}

function renderEvidence(e) {
  if (e.kind === 'finding') return `- ${e.ref} (phát hiện khác, ${e.claim_type}): ${e.statement}`;
  if (e.kind === 'input_site') return `- ${e.ref} (GSC trong input của phiên, ${e.domain || `site ${e.site_id}`}): ${clip(JSON.stringify(e.gsc), 900)}`;
  if (e.kind === 'unresolved') return `- ${e.ref}: (không tìm thấy trong snapshot)`;
  const head = `- ${e.ref} (${e.source_type || '?'}${e.origin ? `, ${e.origin}` : ''}) ${e.title || ''}${e.url ? ` <${e.url}>` : ''} · lấy ${String(e.retrieved_at || e.research_date || '?').slice(0, 19)}${e.published_at ? ` · đăng ${e.published_at}` : ''}`;
  const lines = [head];
  if (e.excerpt) lines.push(`  Trích: "${clip(e.excerpt, 700)}"`);
  if (e.row) lines.push(`  Dòng trích dẫn: ${flat(e.row, 500)}`);
  else if (Array.isArray(e.rows) && e.rows.length) e.rows.slice(0, 8).forEach((row, i) => lines.push(`  #${i + 1} ${flat(row, 300)}`));
  return lines.join('\n');
}

function renderContext(items) {
  return items.map((i) => `- ${i.ref} [${i.doc_name} · ${i.type}${i.label ? ` ${i.label}` : ''} · ${i.date || i.collected_at || 'không rõ ngày'}${i.source_label ? ` · ${i.source_label}` : ''}]${i.url ? ` <${i.url}>` : ''}: ${clip(i.text, 900)}`).join('\n');
}

const OUTPUT_SHAPE = `{"contract":"${AUDIT_CONTRACT}","audits":[{"finding":"<section/key>","verdict":"upheld|revised|withdrawn|needs_evidence","revised_statement":"<kết luận sau phản biện; bắt buộc khi revised>","revised_claim_type":"verified_fact|inference|assumption|missing_evidence","revised_confidence":"high|medium|low","reasoning":"<vì sao, nêu bằng chứng nào ủng hộ/bác bỏ phản biện>","evidence_refs":["<ref đã cho>"],"affects":["<section/key của phát hiện khác cần xem lại>"]}]}`;

function auditRules() {
  return [
    '- Chỉ dùng bằng chứng được cung cấp ở đây (snapshot gốc lúc nghiên cứu + bối cảnh ngoài CTX). Không tự tìm web, không bịa nguồn, số, giá hay đối thủ.',
    '- Đánh giá phản biện một cách độc lập: phản biện có thể đúng, sai hoặc đúng một phần. Không mặc định chiều theo Owner.',
    '- verified_fact chỉ khi có evidence_refs trỏ tới nguồn/dòng chứa nguyên văn số hoặc sự kiện; suy luận là inference; chưa có bằng chứng là missing_evidence.',
    '- Mọi số trong revised_statement phải có trong bằng chứng đã cho. Nêu ngày thu thập khi dùng dữ liệu nhập hoặc bối cảnh ngoài.',
    '- affects: chỉ liệt kê phát hiện khác (section/key) mà kết luận mới làm thay đổi.',
  ].join('\n');
}

/** Self-contained prompt for an external AI tool (one finding). */
function externalPrompt({ ctx, fe, objection = null, contextItems = [], dependents = [], all = new Map() }) {
  const parts = [];
  parts.push('# Phản biện một phát hiện nghiên cứu thị trường (SEO-OPS Market Research, Bước 1.5)');
  parts.push('Bạn là chuyên gia nghiên cứu thị trường và SEO. Prompt này tự chứa đầy đủ bối cảnh: không cần truy cập hệ thống nào khác. Hãy kiểm tra phát hiện dưới đây dựa trên bằng chứng gốc và trả lời theo định dạng ở cuối.');
  parts.push(`## Bối cảnh ngành\n- Cụm: ${ctx.cluster || '—'} (${ctx.industry_context_key || '—'})\n- Website của Owner: ${ctx.sites.map((s) => s.domain || `site ${s.site_id}`).join(', ') || '—'}\n- Thị trường: ${ctx.market || '—'} · ngôn ngữ ${ctx.language} · ngày nghiên cứu ${ctx.research_date || '—'}${ctx.summary ? `\n- Tóm tắt nghiên cứu: ${clip(ctx.summary, 1200)}` : ''}${ctx.industry_context ? `\n- Industry Context (rút gọn): ${clip(JSON.stringify(ctx.industry_context), 3500)}` : ''}`);
  const f = fe.finding;
  parts.push(`## Phát hiện cần xem xét: ${fe.key}\n- Mục: ${fe.section_label}${fe.section_summary ? ` — ${clip(fe.section_summary, 400)}` : ''}\n- Loại khẳng định: ${f.claim_type} · độ tin cậy: ${f.confidence || '—'} · cơ sở: ${f.evidence_basis || '—'}\n- Website liên quan: ${f.site_ids.length ? f.site_ids.join(', ') : 'thị trường chung / toàn cụm'}\n- Nội dung: ${f.statement}${f.missing ? `\n- Thiếu: ${flat(f.missing, 500)}` : ''}${f.data ? `\n- Dữ liệu kèm: ${clip(JSON.stringify(f.data), 800)}` : ''}`);
  parts.push(`## Bằng chứng gốc (snapshot lúc nghiên cứu)\n${fe.evidence.map(renderEvidence).join('\n') || '- (phát hiện không trích dẫn nguồn)'}`);
  if (dependents.length) parts.push(`## Phát hiện khác đang dựa vào phát hiện này\n${dependents.map((k) => `- ${k}: ${clip((all.get(k) || {}).statement, 300)}`).join('\n')}`);
  if (contextItems.length) parts.push(`## Bối cảnh ngoài do Owner cung cấp (có nguồn gốc và ngày)\n${renderContext(contextItems)}`);
  if (objection) parts.push(`## Phản biện của Owner\n${objection}`);
  parts.push(`## Yêu cầu\n${auditRules()}\n\nTrả lời DUY NHẤT một JSON:\n${OUTPUT_SHAPE}\n(một phần tử trong audits, finding = "${fe.key}")`);
  return parts.join('\n\n');
}

/** Host validation of an audit answer against the queued items and the evidence each item was given. */
function validateAudit(output, items) {
  const issues = [];
  const out = [];
  const list = output && Array.isArray(output.audits) ? output.audits : null;
  if (!list) return { ok: false, issues: [{ path: '$.audits', code: 'required', message: 'Thiếu mảng audits.' }], audits: [] };
  const byKey = new Map();
  list.forEach((a, i) => { if (a && a.finding) { if (byKey.has(String(a.finding))) issues.push({ path: `$.audits[${i}]`, code: 'duplicate', message: `Trùng phát hiện ${a.finding}.` }); byKey.set(String(a.finding), { a, i }); } });
  for (const it of items) {
    const hit = byKey.get(it.finding);
    if (!hit) { issues.push({ path: '$.audits', code: 'missing', message: `Thiếu kết quả cho ${it.finding}.` }); continue; }
    const { a, i } = hit;
    const p = `$.audits[${i}]`;
    if (!VERDICTS[a.verdict]) issues.push({ path: `${p}.verdict`, code: 'enum', message: `verdict phải là ${Object.keys(VERDICTS).join('|')}.` });
    if (a.verdict === 'revised' && !String(a.revised_statement || '').trim()) issues.push({ path: `${p}.revised_statement`, code: 'required', message: 'revised cần revised_statement.' });
    if (a.revised_claim_type && !C.CLAIM_TYPES[a.revised_claim_type]) issues.push({ path: `${p}.revised_claim_type`, code: 'enum', message: 'claim_type không hợp lệ.' });
    if (a.revised_confidence && !['high', 'medium', 'low'].includes(a.revised_confidence)) issues.push({ path: `${p}.revised_confidence`, code: 'enum', message: 'confidence phải là high|medium|low.' });
    const refs = (Array.isArray(a.evidence_refs) ? a.evidence_refs : []).map(String);
    const unknown = refs.filter((r) => !it.allowed.has(r) && !it.allowed.has(r.replace(/#\d+$/, '')));
    if (unknown.length) issues.push({ path: `${p}.evidence_refs`, code: 'unknown_ref', message: `Ref không có trong bằng chứng đã cho: ${unknown.slice(0, 5).join(', ')}.` });
    const claim = a.revised_claim_type || (a.verdict === 'upheld' ? it.original.claim_type : null);
    if (claim === 'verified_fact' && !refs.some((r) => !/^[a-z_]+\//.test(r))) issues.push({ path: `${p}.evidence_refs`, code: 'fact_without_source', message: 'verified_fact cần ít nhất một nguồn (không chỉ tham chiếu phát hiện khác).' });
    const known = C.traceNumbers({ sections: { x: { findings: [{ key: 'k', claim_type: claim || 'inference', statement: String(a.revised_statement || '') }] } } }, [it.evidenceText]);
    out.push({
      finding: it.finding,
      verdict: a.verdict,
      revised: a.verdict === 'upheld' ? null : { statement: clip(a.revised_statement || '', 2000), claim_type: a.revised_claim_type || (a.verdict === 'withdrawn' ? 'missing_evidence' : it.original.claim_type), confidence: a.revised_confidence || null },
      reasoning: clip(a.reasoning || '', 3000),
      evidence_refs: refs.slice(0, 30),
      affects: (Array.isArray(a.affects) ? a.affects : []).map(String).filter((k) => it.findingKeys.has(k) && k !== it.finding).slice(0, 20),
      untraced_numbers: known.flagged.map((x) => x.number),
    });
  }
  return { ok: !issues.length, issues, audits: out };
}

// -------------------------------------------------------------------------------------------------
// Service
// -------------------------------------------------------------------------------------------------

class MarketResearchReview {
  /**
   * @param {object} o
   * @param {object} o.research MarketResearchService (backend reads, provider/model, agent factory)
   * @param {object} [o.seoData] SeoDataService (reused `web_sources` imports)
   * @param {string} o.rootDir userData/market-research
   * @param {(ownerId?: any) => Promise<object>} [o.driveStatus] direct Drive access for context files (null = none)
   */
  constructor({ research, seoData = null, rootDir, emit = () => {}, now = () => Date.now(), driveStatus = null }) {
    this.research = research;
    this.seoData = seoData;
    this.rootDir = rootDir;
    this.emit = emit;
    this.now = now;
    this.driveStatus = driveStatus;
    this.running = new Map();
    this._preview = new Map();
  }

  iso() { return new Date(this.now()).toISOString(); }

  // ---- external context -------------------------------------------------------------------------

  ctxDir() { return path.join(this.rootDir, 'context'); }
  ctxIndex() { return readJson(path.join(this.ctxDir(), 'index.json'), { seq: 0, docs: [] }); }
  saveCtxIndex(v) { writeJson(path.join(this.ctxDir(), 'index.json'), v); }

  /** Cluster of a website from the backend overview (read only). */
  async clusterOf(siteId) {
    const ov = await this.research.clusters();
    const c = (ov.clusters || []).find((x) => (x.sites || []).some((s) => Number(s.site_id) === Number(siteId)));
    if (!c) throw tagged('unbound', 'Website chưa gắn Industry Context nên chưa có cụm để gắn bối cảnh.');
    return { industry_context_key: c.industry_context_key, name: c.name, site_ids: c.sites.map((s) => Number(s.site_id)), sites: c.sites.map((s) => ({ site_id: Number(s.site_id), domain: s.domain })) };
  }

  async contextOverview(siteId) {
    const cluster = await this.clusterOf(siteId);
    const docs = this.ctxIndex().docs.filter((d) => d.scope.industry_context_key === cluster.industry_context_key);
    const reused = [];
    for (const sid of cluster.site_ids) {
      for (const d of (this.seoData ? this.seoData.list({ siteId: sid }) : [])) {
        if (d.dataset_type !== 'web_sources') continue;
        reused.push({ id: d.id, kind: 'seo-data', label: d.dataset_label, vendor_name: d.vendor_name, site_id: d.site_id, rows: d.rows, collected_at: d.collected_at, imported_at: d.imported_at || null, status: d.status, refs: 'EXT-n' });
      }
    }
    let drive = { direct: false, status: 'unsupported', message: 'Desktop không đọc thẳng Google Drive; SEO-OPS chỉ đọc được file trong thư mục gốc đã ủy quyền (drive.file). Tải file về rồi nhập cục bộ, kèm link/ID Drive làm nguồn gốc.' };
    if (this.driveStatus) { try { drive = await this.driveStatus(); } catch (e) { drive = { direct: false, status: 'error', message: clip(e.message, 200) }; } }
    return { cluster, contexts: docs.map((d) => ({ ...d, active: d.status === 'active' })), reused, drive };
  }

  /**
   * Imports one context document for the website's cluster. Dedupes by content hash within the cluster.
   * source: {type: 'file'|'paste'|'drive', name, path?, drive_file_id?, drive_url?, access?: 'direct'|'local_fallback'}
   */
  async importContext(siteId, { kind, content, source = {}, scopeSiteIds = null, collectedAt = null, note = '', title = null }) {
    const cluster = await this.clusterOf(siteId);
    const name = clip(source.name || title || (source.type === 'paste' ? 'Văn bản dán' : 'bối cảnh'), 200);
    const norm = normalizeContext({ kind, content, name, now: this.now() });
    if (norm.report.errors.length && !norm.items.length) throw tagged('invalid', norm.report.errors[0], { report: norm.report });
    const siteIds = Array.isArray(scopeSiteIds) && scopeSiteIds.length ? [...new Set(scopeSiteIds.map(Number))] : [];
    const outside = siteIds.filter((id) => !cluster.site_ids.includes(id));
    if (outside.length) throw tagged('invalid', `Website ${outside.join(', ')} không thuộc cụm "${cluster.name}".`);
    const collected = dateOf(collectedAt) || norm.report.dates.collected_at || null;
    if (!collected) throw tagged('invalid', 'Cần ngày thu thập của bối cảnh (nội dung không ghi ngày).');
    if (collected > this.iso().slice(0, 10)) throw tagged('invalid', 'Ngày thu thập không được ở tương lai.');
    const hash = sha(String(content));
    const idx = this.ctxIndex();
    const dup = idx.docs.find((d) => d.content_hash === hash && d.scope.industry_context_key === cluster.industry_context_key && d.status === 'active');
    if (dup) return { duplicate: true, context: dup };
    idx.seq = (idx.seq || 0) + 1;
    const id = `ctx_${crypto.randomBytes(10).toString('hex')}`;
    const prefix = `CTX${idx.seq}`;
    const st = String(source.type || 'file');
    const doc = {
      id,
      contract: CONTEXT_CONTRACT,
      prefix,
      title: clip(title || norm.report.pilot || name, 200),
      format: kind,
      schema: norm.report.schema,
      source: {
        type: ['file', 'paste', 'drive'].includes(st) ? st : 'file',
        name,
        file: source.path ? path.basename(String(source.path)) : null,
        size_bytes: Buffer.byteLength(String(content), 'utf8'),
        drive_file_id: source.drive_file_id && /^[A-Za-z0-9_-]{10,100}$/.test(String(source.drive_file_id)) ? String(source.drive_file_id) : null,
        drive_url: source.drive_url && httpUrl(source.drive_url) && /^https:\/\/(drive|docs)\.google\.com\//.test(String(source.drive_url)) ? String(source.drive_url).slice(0, 500) : null,
        access: st === 'drive' ? (source.access === 'direct' ? 'direct' : 'local_fallback') : null,
      },
      scope: { industry_context_key: cluster.industry_context_key, cluster_name: cluster.name, level: siteIds.length ? 'sites' : 'cluster', site_ids: siteIds },
      dates: { collected_at: collected, generated_at: norm.report.dates.generated_at || null, observed_from: norm.report.dates.observed_from || null, observed_to: norm.report.dates.observed_to || null, imported_at: this.iso() },
      content_hash: hash,
      report: { items: norm.report.items, warnings: norm.report.warnings.slice(0, 30), errors: norm.report.errors.slice(0, 30), market: norm.report.market || null, baseline: norm.report.baseline || null },
      valid: !norm.report.errors.length,
      note: clip(note, 1000),
      status: 'active',
    };
    writeJson(path.join(this.ctxDir(), `${id}.json`), { ...doc, items: norm.items.map((it, i) => ({ ref: `${prefix}-${i + 1}`, ...it })), content: kind === 'json' ? null : String(content) });
    idx.docs.push(doc);
    this.saveCtxIndex(idx);
    return { duplicate: false, context: doc };
  }

  context(id) {
    if (!/^ctx_[a-f0-9]{20}$/.test(String(id))) throw tagged('invalid', 'Mã bối cảnh không hợp lệ.');
    const d = readJson(path.join(this.ctxDir(), `${id}.json`));
    if (!d) throw tagged('not_found', 'Không tìm thấy bối cảnh.');
    return d;
  }

  /** Soft removal: the document stays on disk for audit history; it is no longer offered. */
  removeContext(id) {
    const idx = this.ctxIndex();
    const d = idx.docs.find((x) => x.id === id);
    if (!d) throw tagged('not_found', 'Không tìm thấy bối cảnh.');
    d.status = 'removed';
    d.removed_at = this.iso();
    this.saveCtxIndex(idx);
    return d;
  }

  /** Citable items of the chosen context docs (and reused web_sources rows), with provenance on each item. */
  contextItems(ids = [], { siteIds = null, max = 80 } = {}) {
    // One list per selected document, then interleaved: a large document must not crowd the others out of `max`.
    const lists = [];
    for (const id of ids) {
      const out = [];
      lists.push(out);
      if (/^ds_[a-f0-9]{20}$/.test(String(id)) && this.seoData) {
        const meta = this.seoData.meta(id);
        if (!meta || meta.dataset_type !== 'web_sources') continue;
        (this.seoData.rows(id) || []).slice(0, 40).forEach((r, i) => out.push({ ref: `${id}#${i + 1}`, doc_id: id, doc_name: meta.dataset_label || 'web_sources', type: 'evidence', url: r.url || null, date: dateOf(r.retrieved_at) || meta.collected_at, collected_at: meta.collected_at, source_label: 'nhập SEO data', text: `${r.title || ''} ${r.excerpt || ''}`.trim() }));
        continue;
      }
      let d;
      try { d = this.context(id); } catch { continue; }
      // Removed documents stay readable here so queued items and audit history keep their evidence.
      if (siteIds && d.scope.level === 'sites' && !d.scope.site_ids.some((s) => siteIds.includes(s))) continue;
      for (const it of d.items) out.push({ ...it, doc_id: d.id, doc_name: d.title, collected_at: d.dates.collected_at, source_label: d.source.type === 'drive' ? `Drive ${d.source.drive_file_id || ''}${d.source.access === 'local_fallback' ? ' (bản tải về)' : ''}` : d.source.type === 'paste' ? 'dán' : d.source.file || d.source.name });
    }
    const picked = [];
    for (let i = 0; picked.length < max && lists.some((l) => i < l.length); i++) {
      for (const l of lists) if (i < l.length && picked.length < max) picked.push(l[i]);
    }
    return picked;
  }

  // ---- session evidence -------------------------------------------------------------------------

  async sessionData(ref) {
    const sessionRef = sessionRefArg(ref);
    const session = await this.research.session(sessionRef);
    if (!session || !session.result) throw tagged('not_ready', 'Phiên chưa có kết quả để phản biện.');
    const key = `${sessionRef}:${session.session.attempt}`;
    let preview = this._preview.get(key);
    if (!preview) {
      preview = await this.research.exportPreview({ sessionRef });
      this._preview.set(key, preview);
      if (this._preview.size > 6) this._preview.delete(this._preview.keys().next().value);
    }
    const idx = evidenceIndex(session, preview);
    return { session, idx, ctx: industryContext(session, idx), all: findingsOf(session.result) };
  }

  async findingPrompt(ref, finding, { contextIds = [], objection = null } = {}) {
    const key = findingKey(finding);
    const { session, idx, ctx, all } = await this.sessionData(ref);
    const fe = findingEvidence(session, idx, key);
    const deps = dependentsOf(session.result, [key]).get(key) || [];
    const prompt = externalPrompt({ ctx, fe, objection, contextItems: this.contextItems(contextIds, { siteIds: fe.finding.site_ids.length ? fe.finding.site_ids : null, max: 40 }), dependents: deps, all });
    return { finding: key, prompt, chars: prompt.length, too_large: prompt.length > LIMITS.promptChars, evidence: fe.evidence.length };
  }

  /** JSON evidence packet for one or many findings (larger context for external AI tools). */
  async evidencePacket(ref, findings, { contextIds = [] } = {}) {
    const keys = [...new Set((Array.isArray(findings) ? findings : [findings]).map(findingKey))].slice(0, 200);
    if (!keys.length) throw tagged('invalid', 'Chọn ít nhất một phát hiện.');
    const { session, idx, ctx } = await this.sessionData(ref);
    const deps = dependentsOf(session.result, keys);
    const state = this.auditState(ref);
    const items = keys.map((k) => ({ ...findingEvidence(session, idx, k), dependents: deps.get(k) || [], audits: state.audits.filter((a) => a.finding === k) }));
    const docs = [...new Set(contextIds)].map((id) => { try { const d = this.context(id); return { id: d.id, prefix: d.prefix, title: d.title, source: d.source, scope: d.scope, dates: d.dates, schema: d.schema, valid: d.valid }; } catch { return null; } }).filter(Boolean);
    return {
      contract: PACKET_CONTRACT,
      generated_at: this.iso(),
      session_ref: session.session.session_ref,
      attempt: session.session.attempt,
      status: session.session.status,
      input_hash: idx.input_hash,
      advisory: 'Gói bằng chứng chỉ đọc. Không phải kết quả đã duyệt; không thay đổi nghiên cứu trên SEO-OPS.',
      industry: ctx,
      findings: items,
      external_context: { documents: docs, items: this.contextItems(contextIds, { max: 300 }) },
      response_contract: { contract: AUDIT_CONTRACT, shape: JSON.parse(OUTPUT_SHAPE.replace(/<[^>]*>/g, '')), rules: auditRules().split('\n') },
    };
  }

  // ---- audit queue ------------------------------------------------------------------------------

  auditFile(ref) { return path.join(this.rootDir, 'audits', `${sessionRefArg(ref)}.json`); }
  auditState(ref) {
    const s = readJson(this.auditFile(ref), null) || { contract: AUDIT_CONTRACT, session_ref: ref, queue: [], audits: [], batches: [] };
    const run = this.running.get(ref);
    return { ...s, running: run ? { batch_id: run.batch_id, items: run.items } : null };
  }
  saveAudit(ref, s) { const { running, ...rest } = s; writeJson(this.auditFile(ref), rest); }

  /** Confirms an Owner counterargument: adds it to the queue, or updates the queued item for that finding. */
  async queueObjection(ref, { finding, objection, contextIds = [] }) {
    const key = findingKey(finding);
    const text = String(objection || '').trim();
    if (text.length < 10) throw tagged('invalid', 'Phản biện quá ngắn (ít nhất 10 ký tự).');
    const { session, all } = await this.sessionData(ref);
    if (!all.has(key)) throw tagged('not_found', `Không tìm thấy phát hiện ${key}.`);
    if (this.running.has(ref)) throw tagged('conflict', 'Đang audit lại; chờ xong rồi thêm phản biện.');
    const s = this.auditState(ref);
    const ids = this.cleanContextIds(contextIds);
    const existing = s.queue.find((q) => q.finding === key);
    if (existing) Object.assign(existing, { objection: clip(text, LIMITS.objection), context_ids: ids, updated_at: this.iso(), last_error: null });
    else {
      if (s.queue.length >= LIMITS.queue) throw tagged('invalid', `Hàng đợi tối đa ${LIMITS.queue} phát hiện.`);
      s.queue.push({ id: `aq_${crypto.randomBytes(6).toString('hex')}`, finding: key, objection: clip(text, LIMITS.objection), context_ids: ids, attempt: session.session.attempt, created_at: this.iso(), updated_at: this.iso(), last_error: null });
    }
    this.saveAudit(ref, s);
    return this.auditState(ref);
  }

  updateQueued(ref, id, { objection, contextIds }) {
    if (this.running.has(ref)) throw tagged('conflict', 'Đang audit lại; không sửa được hàng đợi lúc này.');
    const s = this.auditState(ref);
    const q = s.queue.find((x) => x.id === id);
    if (!q) throw tagged('not_found', 'Mục không còn trong hàng đợi.');
    if (objection != null) { const t = String(objection).trim(); if (t.length < 10) throw tagged('invalid', 'Phản biện quá ngắn (ít nhất 10 ký tự).'); q.objection = clip(t, LIMITS.objection); }
    if (contextIds != null) q.context_ids = this.cleanContextIds(contextIds);
    q.updated_at = this.iso();
    this.saveAudit(ref, s);
    return this.auditState(ref);
  }

  removeQueued(ref, id) {
    if (this.running.has(ref)) throw tagged('conflict', 'Đang audit lại; không xóa được lúc này.');
    const s = this.auditState(ref);
    const before = s.queue.length;
    s.queue = s.queue.filter((x) => x.id !== id);
    if (s.queue.length === before) throw tagged('not_found', 'Mục không còn trong hàng đợi.');
    this.saveAudit(ref, s);
    return this.auditState(ref);
  }

  cleanContextIds(ids) { return [...new Set((Array.isArray(ids) ? ids : []).map(String).filter((x) => /^(ctx|ds)_[a-f0-9]{20}$/.test(x)))].slice(0, 10); }

  /** "Audit again (N)": one background agent turn over the queued findings; returns at once. */
  async auditAgain(ref, { providerId = null, model = null } = {}) {
    const sessionRef = sessionRefArg(ref);
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang audit lại phiên này.');
    if (this.research.active && this.research.active.has(sessionRef)) throw tagged('conflict', 'Agent nghiên cứu đang chạy cho phiên này.');
    const s = this.auditState(sessionRef);
    if (!s.queue.length) throw tagged('invalid', 'Hàng đợi phản biện trống.');
    const data = await this.sessionData(sessionRef);
    const batchId = `aub_${crypto.randomBytes(6).toString('hex')}`;
    const entry = { batch_id: batchId, items: s.queue.length, controller: new AbortController() };
    this.running.set(sessionRef, entry);
    // The final event is sent only after the run is unregistered, so a UI refresh on it never sees "running".
    const p = this.runAudit(sessionRef, batchId, data, { providerId, model }, entry).catch(() => null).finally(() => {
      this.running.delete(sessionRef);
      if (entry.result) this.emit({ type: 'marketResearch.audit', sessionRef, batchId, ...entry.result });
    });
    entry.promise = p;
    return { batch_id: batchId, items: s.queue.length };
  }

  async waitAudit(ref) { const e = this.running.get(ref); if (e && e.promise) await e.promise; return this.auditState(ref); }

  stopAudit(ref) { const e = this.running.get(ref); if (!e) return false; e.controller.abort(); if (e.session && e.session.cancel) e.session.cancel().catch(() => {}); return true; }

  async runAudit(sessionRef, batchId, { session, idx, ctx, all }, { providerId, model }, entry) {
    const state = this.auditState(sessionRef);
    const provider = providerId || this.research.providerId;
    const mdl = model || (await this.research.model(provider).catch(() => null));
    const batch = { id: batchId, started_at: this.iso(), status: 'running', provider: { id: provider, model: mdl, profile: 'skill-porting', tools: 'none' }, session_attempt: session.session.attempt, items: state.queue.map((q) => q.finding), outcomes: [], budget: null, error: null, issues: [] };
    state.batches.unshift(batch);
    for (const q of state.queue) q.status = 'processing';
    this.saveAudit(sessionRef, state);
    const emit = (status, detail = null) => this.emit({ type: 'marketResearch.audit', sessionRef, batchId, status, detail });
    emit('running', `${state.queue.length} phát hiện`);
    let agent = null;
    let agentSession = null;
    try {
      const deps = dependentsOf(session.result, state.queue.map((q) => q.finding));
      const work = [];
      const stale = [];
      for (const q of state.queue) {
        if (!all.has(q.finding)) { stale.push(q); continue; }
        const fe = findingEvidence(session, idx, q.finding);
        const ctxItems = this.contextItems(q.context_ids || [], { siteIds: fe.finding.site_ids.length ? fe.finding.site_ids : null, max: 40 });
        const allowed = new Set([...fe.evidence.map((e) => e.ref), ...ctxItems.map((c) => c.ref), ...all.keys()]);
        for (const e of fe.evidence) if (e.kind === 'source') allowed.add(e.ref.replace(/#\d+$/, ''));
        work.push({ q, fe, ctxItems, allowed, deps: deps.get(q.finding) || [], finding: q.finding, original: fe.finding, findingKeys: new Set(all.keys()), evidenceText: [fe.evidence, ctxItems.map((c) => c.text), fe.finding.statement] });
      }
      for (const q of stale) q.last_error = 'Phát hiện không còn trong kết quả hiện tại (phiên đã chạy lại).';
      if (!work.length) throw tagged('stale', 'Các phát hiện trong hàng đợi không còn trong kết quả hiện tại.');
      const prompt = auditPrompt(ctx, work);
      batch.prompt = { chars: prompt.length, hash: sha(prompt).slice(0, 16) };
      agent = this.research.createAgent({ providerId: provider, web: false, mcp: null });
      const externalRunId = `mra:${sessionRef}:${batchId}`;
      batch.external_run_id = externalRunId;
      agentSession = await agent.createSession({ providerId: provider, profile: 'skill-porting', background: true, externalRunId, budget: AUDIT_BUDGET });
      entry.session = agentSession;
      const turn = async (p) => {
        if (entry.controller.signal.aborted) throw tagged('cancelled', 'Đã dừng audit.');
        const r = await agentSession.run({ prompt: p, model: mdl, signal: entry.controller.signal });
        batch.outcomes.push((r && r.outcome && r.outcome.status) || 'completed');
        try { batch.budget = agentSession.budgetStatus(); } catch { /* older core */ }
        writeJson(path.join(this.rootDir, 'audits', 'turns', `${batchId}.turn-${batch.outcomes.length}.json`), { prompt: p, answer: r && r.text != null ? String(r.text) : null });
        if (r && r.outcome && r.outcome.status && r.outcome.status !== 'completed') throw tagged(r.outcome.status, `Lượt audit kết thúc: ${r.outcome.status}.`);
        return r;
      };
      let r = await turn(prompt);
      let v = validateAudit(parseJson(r.text), work);
      if (!v.ok) {
        batch.issues = v.issues.slice(0, 20);
        r = await turn(`MR_AUDIT_REPAIR — sửa đúng các lỗi sau và trả lại TOÀN BỘ JSON ${AUDIT_CONTRACT}, không giải thích:\n${v.issues.slice(0, 30).map((x) => `- ${x.path}: ${x.code} — ${x.message}`).join('\n')}`);
        v = validateAudit(parseJson(r.text), work);
        if (!v.ok) throw tagged('invalid_output', `Kết quả audit vẫn sai: ${v.issues.slice(0, 3).map((x) => x.message).join('; ')}`, { issues: v.issues });
      }
      const fresh = this.auditState(sessionRef);
      const done = new Set();
      for (const a of v.audits) {
        const w = work.find((x) => x.finding === a.finding);
        const prev = fresh.audits.find((x) => x.finding === a.finding && !x.superseded_by);
        const id = `aud_${crypto.randomBytes(6).toString('hex')}`;
        if (prev) prev.superseded_by = id;
        const dependents = [...new Set([...w.deps, ...a.affects])].map((k) => ({ finding: k, via: w.deps.includes(k) ? 'evidence_ref' : 'agent', statement: clip((all.get(k) || {}).statement, 300) }));
        fresh.audits.push({
          id, batch_id: batchId, finding: a.finding, section: w.fe.section, at: this.iso(), session_attempt: session.session.attempt,
          original: { statement: w.original.statement, claim_type: w.original.claim_type, confidence: w.original.confidence, evidence_refs: w.original.evidence_refs, site_ids: w.original.site_ids },
          objection: w.q.objection, context: w.ctxItems.map((c) => ({ ref: c.ref, doc_id: c.doc_id, doc_name: c.doc_name, date: c.date || c.collected_at })).slice(0, 40),
          verdict: a.verdict, revised: a.revised, reasoning: a.reasoning,
          evidence: a.evidence_refs.map((ref) => { const e = w.fe.evidence.find((x) => x.ref === ref || x.ref.replace(/#\d+$/, '') === ref) || w.ctxItems.find((c) => c.ref === ref); return e ? { ref, title: e.title || e.doc_name || e.statement || null, url: e.url || null, date: e.retrieved_at || e.date || null, excerpt: clip(e.excerpt || e.text || e.statement || '', 400) } : { ref }; }),
          untraced_numbers: a.untraced_numbers, dependents, previous_audit_id: prev ? prev.id : null,
          provider: provider, model: mdl, advisory: true, applied: false,
        });
        done.add(a.finding);
      }
      fresh.queue = fresh.queue.filter((q) => !done.has(q.finding)).map((q) => ({ ...q, status: 'queued' }));
      const b = fresh.batches.find((x) => x.id === batchId);
      Object.assign(b, batch, { status: 'completed', ended_at: this.iso(), audited: [...done], stale: stale.map((q) => q.finding) });
      this.saveAudit(sessionRef, fresh);
      entry.result = { status: 'completed', detail: `${done.size} phát hiện đã audit lại` };
    } catch (e) {
      const fresh = this.auditState(sessionRef);
      fresh.queue = fresh.queue.map((q) => ({ ...q, status: 'queued', last_error: q.last_error || clip(e.message, 300) }));
      const b = fresh.batches.find((x) => x.id === batchId);
      if (b) Object.assign(b, batch, { status: entry.controller.signal.aborted ? 'cancelled' : 'failed', ended_at: this.iso(), error: { kind: e.kind || 'error', message: clip(e.message, 400) } });
      this.saveAudit(sessionRef, fresh);
      entry.result = { status: entry.controller.signal.aborted ? 'cancelled' : 'failed', detail: clip(e.message, 300) };
    } finally {
      if (agentSession) await agentSession.close().catch(() => {});
      if (agent && typeof agent.shutdown === 'function') await agent.shutdown().catch(() => {});
    }
  }

  /** Desktop review state appended to local exports (audits + context provenance; no content). */
  exportExtras(ref) {
    let s;
    try { s = this.auditState(ref); } catch { return null; }
    if (!s.audits.length && !s.queue.length) return null;
    const ids = new Set([...s.audits.flatMap((a) => (a.context || []).map((c) => c.doc_id)), ...s.queue.flatMap((q) => q.context_ids || [])]);
    const docs = this.ctxIndex().docs.filter((d) => ids.has(d.id));
    return { name: '90-desktop-review.json', content: JSON.stringify({ contract: AUDIT_CONTRACT, exported_at: this.iso(), advisory: true, session_ref: ref, queue: s.queue, audits: s.audits, batches: s.batches, context_documents: docs }, null, 2) };
  }
}

function auditPrompt(ctx, work) {
  const parts = [];
  parts.push('MR_AUDIT — phản biện có chọn lọc các phát hiện Market Research của SEO-OPS. Chỉ xem xét các phát hiện được liệt kê; không nghiên cứu lại toàn bộ, không dùng công cụ.');
  parts.push(`## Bối cảnh ngành\n- Cụm: ${ctx.cluster || '—'} · website: ${ctx.sites.map((s) => s.domain || s.site_id).join(', ') || '—'} · thị trường ${ctx.market || '—'} · ngày nghiên cứu ${ctx.research_date || '—'}${ctx.industry_context ? `\n- Industry Context: ${clip(JSON.stringify(ctx.industry_context), 2500)}` : ''}`);
  parts.push(`## Quy tắc\n${auditRules()}`);
  work.forEach((w, i) => {
    const f = w.fe.finding;
    parts.push([
      `## Mục ${i + 1}: ${w.finding}`,
      `- Mục nghiên cứu: ${w.fe.section_label} · ${f.claim_type} · tin cậy ${f.confidence || '—'} · website ${f.site_ids.join(', ') || 'chung'}`,
      `- Kết luận gốc: ${f.statement}`,
      `- Phản biện của Owner: ${w.q.objection}`,
      `### Bằng chứng gốc\n${w.fe.evidence.map(renderEvidence).join('\n') || '- (không có)'}`,
      w.ctxItems.length ? `### Bối cảnh ngoài\n${renderContext(w.ctxItems)}` : '',
      w.deps.length ? `### Phát hiện phụ thuộc\n${w.deps.map((k) => `- ${k}`).join('\n')}` : '',
    ].filter(Boolean).join('\n'));
  });
  parts.push(`<<<MR_AUDIT_ITEMS\n${JSON.stringify(work.map((w) => ({ finding: w.finding, claim_type: w.original.claim_type, statement: w.original.statement, objection: w.q.objection, refs: [...w.allowed].filter((r) => !/^[a-z_]+\//.test(r)).slice(0, 40) })))}\nMR_AUDIT_ITEMS>>>`);
  parts.push(`## Đầu ra\nTrả lời DUY NHẤT một JSON, mỗi mục ở trên đúng một phần tử:\n${OUTPUT_SHAPE}`);
  return parts.join('\n\n');
}

module.exports = { MarketResearchReview, normalizeContext, dependentsOf, findingsOf, evidenceIndex, findingEvidence, externalPrompt, validateAudit, auditPrompt, AUDIT_CONTRACT, PACKET_CONTRACT, CONTEXT_CONTRACT, VERDICTS, AUDIT_BUDGET };
