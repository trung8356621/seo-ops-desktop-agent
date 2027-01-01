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
 * 4. Tool readiness and SERP Quick Audit (1–3 searches through the Owner's existing SerpApi connection on SEO-OPS):
 *    the evidence is kept with its provenance as SERP-<id>. A missing-evidence finding stays blocked for AI
 *    re-audit until suitable evidence exists (SERP evidence, an import attached to the session, or External
 *    Context the Owner links to it); a connection alone never unlocks it.
 * 5. Shared API Capability & Evidence layer (SEO-OPS `api-evidence`): SERP and Google Trends evidence is stored on the
 *    server with its ref, provenance and freshness, reused by every Desktop of the Owner, under the server's quota
 *    guard. Desktop mirrors the session's server evidence, uploads evidence only it holds (once), keeps the server
 *    ref, and falls back to its own store when the backend has no shared layer (unavailable) or cannot be read
 *    (unknown — never read as "no evidence"). Capability discovery is agent-assisted, documentation only.
 *
 * Nothing here writes to the backend research, approves, or reruns research: audits are advisory records next to
 * the backend result. State lives in userData/market-research/{context,audits}.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const C = require('./contract');
const T = require('./tools');
const { evidenceSources } = require('./evidence-sources');
const { startResearchMcp } = require('../research-tools/mcp-server');
const { tagState } = require('./api-evidence');
const { RESEARCH_PROVIDERS } = require('./service');
const ER = require('../../shared/evidence-review');
const Q = require('../../shared/claim-quality');
const N = require('../../shared/claim-numbers');
const RD = require('../../shared/review-decisions');
const RO = require('../../shared/research-opinions');
const QC = require('./quality');
const { MARKDOWN_RULE } = require('../../shared/readable-text');

const AUDIT_CONTRACT = 'seo-ops.market-research-audit.v1';
const PACKET_CONTRACT = 'seo-ops.market-research-evidence-packet.v1';
const CONTEXT_CONTRACT = 'seo-ops.market-research-external-context.v1';
const AUDIT_BUDGET = Object.freeze({ maxTurns: 2, maxToolCalls: 1, maxDurationMs: 10 * 60 * 1000, maxConsecutiveErrors: 1 });
const VERDICTS = Object.freeze({ upheld: 'Giữ nguyên', revised: 'Sửa kết luận', withdrawn: 'Rút phát hiện', needs_evidence: 'Cần thêm bằng chứng' });
// Same order as the backend (MarketResearchService::CLAIM_STRENGTH).
const CLAIM_STRENGTH = Object.freeze({ missing_evidence: 0, assumption: 1, inference: 2, verified_fact: 3 });
const LIMITS = Object.freeze({ contentBytes: 2 * 1024 * 1024, items: 400, itemChars: 1500, queue: 40, objection: 12000, promptChars: 60000, packetRows: 15 });
const SECRET_PATTERNS = [
  /\bsk-(?:live|proj|ant)?-?[A-Za-z0-9_-]{16,}/, /\bya29\.[A-Za-z0-9_-]{10,}/, /\bAIza[0-9A-Za-z_-]{30,}/,
  /\bAuthorization:\s*Bearer\s+\S{12,}/i, /\bSet-Cookie:/i, /"(?:access_token|refresh_token|client_secret|password)"\s*:\s*"[^"]{6,}"/i,
];
const KINDS = ['json', 'markdown', 'text'];

function tagged(kind, message, extra = {}) { return Object.assign(new Error(message), { kind }, extra); }
function sha(s) { return crypto.createHash('sha256').update(typeof s === 'string' ? s : String(s)).digest('hex'); }
function writeJson(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file); }
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
// Owner-pasted investigation reports: finding-scoped, externally supplied, never verified by the host.
const REPORT_LABEL = 'Báo cáo điều tra bên ngoài (Owner dán, chưa xác minh)';
function reportRef(sessionRef, finding) { return `RPT-${sha(`${sessionRef}|${finding}`).slice(0, 8)}`; }
function urlsIn(text) { return [...new Set((String(text).match(/https?:\/\/[^\s<>()\[\]"'`]+/g) || []).map((u) => u.replace(/[.,;:!?…]+$/, '')))].slice(0, 50); }
function datesIn(text) { return [...new Set(String(text).match(/\b(?:19|20)\d{2}-\d{2}-\d{2}\b/g) || [])].slice(0, 30); }
function isReportRef(r) { return /^RPT-[a-f0-9]{8}$/.test(String(r)); }

function clip(v, n) { const s = v == null ? '' : String(v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; }
function dateOf(v) { const s = typeof v === 'string' ? v.trim() : ''; return /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s.slice(0, 10))) ? s.slice(0, 10) : null; }
function httpUrl(v) { try { const u = new URL(String(v)); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; } }
function findingKey(v) { const s = String(v || ''); if (!/^[a-z_]{2,40}\/[A-Za-z0-9_.-]{1,120}$/.test(s)) throw tagged('invalid', 'Mã phát hiện không hợp lệ.'); return s; }
function sessionRefArg(v) { const s = String(v || ''); if (!/^[A-Za-z0-9_-]{4,64}$/.test(s)) throw tagged('invalid', 'Mã phiên không hợp lệ.'); return s; }
function parseJson(text) {
  const s = String(text || '');
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const body = fence ? fence[1] : s;
  const a = body.indexOf('{'); const b = body.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(body.slice(a, b + 1)); } catch { /* below */ }
  // An answer that broke off and was started again: the last start counts.
  const again = body.lastIndexOf(body.slice(a, a + 11));
  if (again <= a) return null;
  try { return JSON.parse(body.slice(again, b + 1)); } catch { return null; }
}
function flat(v, n = 400) {
  if (v == null) return '';
  if (typeof v !== 'object') return clip(v, n);
  return clip(Object.entries(v).filter(([, x]) => x != null && x !== '').map(([k, x]) => `${k}=${typeof x === 'object' ? JSON.stringify(x) : x}`).join('; '), n);
}

/** Nested data as readable text (no braces or quotes), cut at item boundaries; "" when empty. */
function readable(v, n = 900) {
  const parts = [];
  let used = 0;
  let cut = 0;
  const walk = (x, label) => {
    if (x == null || x === '') return;
    if (Array.isArray(x) && x.every((y) => y == null || typeof y !== 'object')) { const t = x.filter((y) => y != null && y !== '').join(', '); if (t) push(label ? `${label}: ${t}` : t); return; }
    if (Array.isArray(x)) { x.forEach((y, i) => walk(y, label ? `${label} ${i + 1}` : String(i + 1))); return; }
    if (typeof x === 'object') { for (const [k, y] of Object.entries(x)) walk(y, label ? `${label}.${k}` : k); return; }
    push(label ? `${label}: ${x}` : String(x));
  };
  const push = (t) => { if (used + t.length + 2 > n) { cut++; return; } parts.push(t); used += t.length + 2; };
  walk(v, '');
  return parts.length ? `${parts.join('; ')}${cut ? ` (+${cut} mục khác)` : ''}` : '';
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

const MARKET_NAMES = Object.freeze({ VN: 'Việt Nam', US: 'Hoa Kỳ', GB: 'Vương quốc Anh', SG: 'Singapore', TH: 'Thái Lan', ID: 'Indonesia', MY: 'Malaysia', PH: 'Philippines', JP: 'Nhật Bản', KR: 'Hàn Quốc', CN: 'Trung Quốc', AU: 'Úc', GLOBAL: 'Toàn cầu' });
const asList = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map((x) => String(x).trim()).filter(Boolean);

/**
 * Research market from the structured context: the session's market code (`research_market`), else the market
 * declared by Industry Context (`core.identity.market`). Returns a readable label, e.g. "Việt Nam (VN)".
 */
function marketOf(input, s, r) {
  const ic = (input && input.industry_context) || {};
  const names = asList(ic.core && ic.core.identity && ic.core.identity.market);
  const code = asList(input && input.research_market)[0] || asList(s && s.research_market)[0] || asList(input && input.market)[0] || asList(r && r.market)[0] || null;
  if (code && /^[A-Za-z]{2,6}$/.test(code)) {
    const name = MARKET_NAMES[code.toUpperCase()] || names[0] || null;
    return name ? `${name} (${code.toUpperCase()})` : code.toUpperCase();
  }
  return code || (names.length ? names.join(', ') : null);
}

function industryContext(session, idx) {
  const s = (session && session.session) || {};
  const r = (session && session.result) || {};
  const input = (idx && idx.input) || {};
  const ic = input.industry_context && typeof input.industry_context === 'object' ? input.industry_context : null;
  return {
    cluster: s.cluster_name || (s.cluster && s.cluster.name) || (input.cluster && input.cluster.name) || null,
    industry_context_key: s.industry_context_key || (s.cluster && s.cluster.industry_context_key) || (input.cluster && input.cluster.industry_context_key) || null,
    sites: [...((idx && idx.sites) || new Map()).values()].map((x) => ({ site_id: Number(x.site_id), domain: x.domain || null })),
    market: marketOf(input, s, r),
    language: r.language || input.research_language || s.research_language || input.language || 'vi',
    research_date: r.research_date || input.research_date || null,
    gsc_window: input.gsc_window || null,
    summary: r.summary || null,
    // Structured Industry Context as stored in the session input (never re-serialized or clipped as JSON): prompts
    // render it as readable text (industryText); the JSON evidence packet carries it whole.
    industry_context: ic,
  };
}

// ---- readable, finding-relevant context (external prompt + internal audit) ----------------------------------

const STOP = new Set(['của', 'và', 'cho', 'các', 'những', 'được', 'trong', 'với', 'theo', 'này', 'một', 'không', 'có', 'là', 'từ', 'the', 'and', 'for', 'with', 'from', 'that', 'this', 'chưa', 'đang', 'tại', 'như', 'hoặc', 'trên', 'về', 'khi', 'đến', 'thể', 'nhiều', 'cao', 'thấp']);
/** Lower-case word terms of a text (letters/digits, ≥ 3 chars, no common stop words). */
function termsOf(...texts) {
  const out = new Set();
  for (const t of texts) for (const w of String(t == null ? '' : typeof t === 'string' ? t : JSON.stringify(t)).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) if (w.length >= 3 && !STOP.has(w)) out.add(w);
  return out;
}
function relevance(text, terms) { if (!terms || !terms.size) return 0; let n = 0; for (const w of termsOf(text)) if (terms.has(w)) n++; return n; }
/** Items ordered by relevance to `terms` (stable: ties keep the source order, which carries the context's priority). */
function byRelevance(list, terms, textOf) {
  return list.map((x, i) => ({ x, i, s: relevance(textOf(x), terms) })).sort((a, b) => b.s - a.s || a.i - b.i).map((e) => e.x);
}
/** Readable name of a context item (object with name/topic/label…, or a string). */
function nameOf(x) {
  if (x == null) return '';
  if (typeof x !== 'object') return String(x);
  return String(x.name || x.topic || x.label || x.title || x.canonical || x.context_name || x.id || '').trim();
}
function pickNames(list, terms, n, extra = null) {
  const arr = (Array.isArray(list) ? list : []).filter((x) => nameOf(x));
  const ranked = byRelevance(arr, terms, (x) => (typeof x === 'object' ? JSON.stringify(x) : x));
  const shown = ranked.slice(0, n).map((x) => `${nameOf(x)}${extra ? extra(x) : ''}`);
  return { shown, omitted: Math.max(0, arr.length - shown.length) };
}

/**
 * Industry Context as readable Vietnamese text, ordered by relevance to the finding. Large lists are cut at item
 * boundaries (never mid-JSON) and every cut is reported as omitted (the JSON evidence packet has the full context).
 * Returns { text, omitted: [labels] }.
 */
function industryText(ctx, terms, max = 3500) {
  const ic = ctx && ctx.industry_context;
  if (!ic || ic.available === false) return { text: '', omitted: [], missing: true };
  const core = ic.core && typeof ic.core === 'object' ? ic.core : {};
  const id = core.identity || {};
  const lines = [];
  const omitted = [];
  const add = (label, r) => { if (r.shown.length) lines.push(`- ${label}: ${r.shown.join('; ')}${r.omitted ? ` (+${r.omitted} mục khác, có trong gói JSON)` : ''}`); if (r.omitted) omitted.push(`${label}: ${r.omitted} mục`); };
  lines.push(`- Ngành: ${id.context_name || ic.name || ctx.cluster || '—'}${ic.industry_context_key || ctx.industry_context_key ? ` (${ic.industry_context_key || ctx.industry_context_key}${ic.core_revision_id ? `, revision ${ic.core_revision_id}` : ''})` : ''}`);
  const mk = asList(id.market);
  lines.push(`- Thị trường theo Industry Context: ${mk.join(', ') || '—'}${id.language ? ` · ngôn ngữ ${id.language}` : ''}`);
  const tax = core.industry_taxonomy && Array.isArray(core.industry_taxonomy.hierarchy) ? core.industry_taxonomy.hierarchy : [];
  if (tax.length) lines.push(`- Phân loại ngành: ${tax.map((h) => nameOf(h)).filter(Boolean).join(' › ')}`);
  const biz = core.business || {};
  if (asList(biz.business_models).length) lines.push(`- Mô hình kinh doanh: ${asList(biz.business_models).join(', ')}`);
  add('Cách bán', pickNames(biz.sales_models, terms, 3));
  add('Khách hàng', pickNames(core.audiences, terms, 4, (x) => (x && x.priority ? ` [${x.priority}]` : '')));
  add('Sản phẩm', pickNames(core.offerings && core.offerings.product_families, terms, 6));
  add('Việc khách hàng cần làm', pickNames(core.customer_needs && core.customer_needs.jobs_to_be_done, terms, 3));
  add('Ý định tìm kiếm phổ biến', pickNames(core.search_behavior && core.search_behavior.common_intents, terms, 3));
  add('Chủ đề nội dung cốt lõi', pickNames(core.content_universe && core.content_universe.core_topics, terms, 3));
  // Any other (unknown) top-level key of `core`: its names / string values, still item-bounded.
  const known = new Set(['schema_version', 'identity', 'industry_taxonomy', 'business', 'audiences', 'offerings', 'customer_needs', 'search_behavior', 'content_universe', 'content_boundaries']);
  const meta = new Set(['available', 'industry_context_key', 'name', 'core_revision_id', 'core', 'discovery', 'breakout', 'match']);
  const others = [...Object.entries(core).filter(([k]) => !known.has(k)), ...Object.entries(ic).filter(([k]) => !meta.has(k))];
  for (const [k, v] of others) {
    if (v == null) continue;
    const list = Array.isArray(v) ? v : typeof v === 'object' ? Object.values(v).flatMap((x) => (Array.isArray(x) ? x : [x])) : [v];
    add(k, pickNames(list.filter((x) => typeof x === 'string' || (x && typeof x === 'object')), terms, 5));
  }
  const rest = ['discovery', 'breakout', 'match'].filter((k) => ic[k] != null);
  if (rest.length) omitted.push(`khối ${rest.join(', ')} của Industry Context`);
  // Keep whole lines only.
  const out = [];
  let used = 0;
  for (const l of lines) { if (used + l.length + 1 > max) { omitted.push(`${lines.length - out.length} dòng Industry Context`); break; } out.push(l); used += l.length + 1; }
  return { text: out.join('\n'), omitted, missing: false };
}

function addDays(iso, n) { const t = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`); if (Number.isNaN(t)) return null; return new Date(t + n * 86400000).toISOString().slice(0, 10); }
/** Exact measurement and comparison periods of the backend GSC snapshot (windows end at gsc_window.end). */
function gscPeriods(win) {
  const end = win && win.end ? String(win.end).slice(0, 10) : null;
  if (!end) return null;
  const w = (n) => ({ current: `${addDays(end, -(n - 1))} → ${end}`, previous: `${addDays(end, -(2 * n - 1))} → ${addDays(end, -n)}` });
  return { window: `${win.start || addDays(end, -364)} → ${end}`, last_28: w(28), last_90: w(90), queries: `${addDays(end, -((win.query_window_days || 90) - 1))} → ${end}` };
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
  return { key, section: f.section, section_label: sec.label || C.SECTIONS[f.section] || f.section, section_summary: sec.summary || null, finding: { key: f.key, id: f.id != null ? Number(f.id) : null, revision: f.revision != null ? Number(f.revision) : null, statement: f.statement, claim_type: f.claim_type, confidence: f.confidence || null, evidence_basis: f.evidence_basis || null, site_ids: siteIds, evidence_refs: f.evidence_refs || [], missing: f.missing || null, data: f.data || null }, evidence };
}

/**
 * What a number of this finding can be traced to: stored sources and session GSC data, also through the findings it
 * cites. The text of another finding is left out: it is not a source.
 */
function rawEvidence(idx, all, key, seen = new Set()) {
  if (seen.has(key) || !all.has(key)) return [];
  seen.add(key);
  const out = [];
  for (const ref of all.get(key).evidence_refs || []) {
    const r = String(ref);
    if (all.has(r)) { out.push(...rawEvidence(idx, all, r, seen)); continue; }
    const src = idx.refs.get(r) || idx.refs.get(r.replace(/#\d+$/, ''));
    if (src) out.push(src.title, src.excerpt, src.rows);
    const own = /^SYS-GSC[A-Z]*-(\d+)/.exec(r);
    if (own && idx.sites.has(Number(own[1]))) out.push(idx.sites.get(Number(own[1])).gsc);
  }
  if (seen.size === 1) out.push(...gscSums(idx, [...seen].flatMap((k) => all.get(k).evidence_refs || [])));
  return out.filter((v) => v != null);
}
/** Clicks and impressions added up over the websites a finding cites: a sum is as well sourced as its parts. */
function gscSums(idx, refs) {
  const ids = [...new Set(refs.map((r) => /^SYS-GSC[A-Z]*-(\d+)/.exec(String(r))).filter(Boolean).map((m) => Number(m[1])))].filter((id) => idx.sites.has(id));
  if (ids.length < 2) return [];
  const perf = ids.map((id) => (idx.sites.get(id).gsc || {}).performance || {});
  const periods = [(p) => p.total_12m, ...['last_28', 'last_90'].flatMap((w) => ['current', 'previous'].map((k) => (p) => ((p.windows || {})[w] || {})[k]))];
  return periods.map((of) => perf.map(of)).filter((list) => list.every((x) => x && x.clicks != null && x.impressions != null))
    .map((list) => { const sum = (m) => list.reduce((n, x) => n + Number(x[m]), 0); return { clicks: sum('clicks'), impressions: sum('impressions'), ctr: sum('impressions') ? sum('clicks') / sum('impressions') : null }; });
}
const numbersOutside = (statement, claim, values) => C.traceNumbers({ sections: { x: { findings: [{ key: 'k', claim_type: claim || 'inference', statement: String(statement || '') }] } } }, values).flagged.map((x) => x.number);
/** Is the figure in the stored evidence? Each end of a range counts. */
const inEvidence = (raw, values) => numbersOutside(`${String(raw).replace(/[–—-]/g, ' cái, ')} cái`, 'inference', values).length === 0 && values.length > 0;

/** Figures of a finding that are not in its evidence; one the host recomputed from the stored rows counts as found. */
function unsourcedOf(f, values, sites) {
  const seen = new Set(N.checkArithmetic(f.statement, sites).checked.map((x) => x.raw));
  return numbersOutside(f.statement, f.claim_type, values).filter((n) => !seen.has(String(n).replace(/%$/, '')));
}

/** Websites whose GSC a finding needs: its own (any number), or every cluster website when it is market-wide. */
function gscScope(idx, siteIds) {
  const ids = siteIds && siteIds.length ? siteIds.map(Number) : [...idx.sites.keys()];
  return ids.filter((id) => idx.sites.has(id)).map((id) => { const site = idx.sites.get(id); return { ref: `SYS-GSC-${id}`, kind: "input_site", site_id: id, domain: site.domain || null, gsc: site.gsc || { available: false } }; });
}

function compactGsc(site) {
  const g = (site && site.gsc) || {};
  const p = g.performance || {};
  const q = g.queries || {};
  const top = (q.lists && (q.lists.top_impressions || q.lists.top_clicks)) || [];
  return {
    available: g.available !== false,
    captured_at: g.captured_at || null,
    // Measurement period: GSC data range in the snapshot; windows end at last_date and compare with the window before.
    first_date: p.first_date || null,
    last_date: p.last_date || null,
    days_with_data: p.days_with_data ?? null,
    total_12m: p.total_12m || null,
    last_28: p.windows && p.windows.last_28 ? p.windows.last_28 : null,
    last_90: p.windows && p.windows.last_90 ? p.windows.last_90 : null,
    top_queries: q.available === false ? null : top.slice(0, 5).map((x) => ({ query: x.query, clicks: x.clicks ?? null, impressions: x.impressions ?? null, position: x.position ?? null })),
    query_window_days: q.window_days ?? null,
    limitations: Array.isArray(g.limitations) ? g.limitations.slice(0, 5) : [],
  };
}

/** A search engine results page (its excerpt is snippets, not the source). */
function isSearchPage(e) {
  if (e.tool && /search/.test(String(e.tool))) return true;
  try { const u = new URL(String(e.url || '')); return /(^|\.)duckduckgo\.com$/.test(u.hostname) || (/(^|\.)(google|bing)\.[a-z.]+$/.test(u.hostname) && /^\/search/.test(u.pathname)); } catch { return false; }
}

const SERP_AUDIT_CONTRACT = 'seo-ops.market-research-serp-audit.v1';
/** Real searches one agent Quick Audit may spend (initial limit). */
const SERP_AGENT_MAX = 3;
// Core budget: 3 real searches + reused evidence + refused calls, two turns (answer + one repair).
const SERP_AGENT_BUDGET = Object.freeze({ maxTurns: 3, maxToolCalls: 10, maxDurationMs: 10 * 60 * 1000, maxConsecutiveErrors: 3 });

/** What the agent sees of one SERP evidence item (no provider keys; not_observed is not "absent"). */
function serpForAgent(e, { reused, left }) {
  const feats = Object.entries(e.features || {});
  return {
    source_ref: e.ref, query: e.query, config: e.config, retrieved_at: e.retrieved_at, reused: !!reused, searches_left: Math.max(0, left),
    organic: (e.organic || []).slice(0, 10).map((o) => ({ position: o.position, domain: o.domain, title: o.title, snippet: o.snippet || null })),
    features_present: feats.filter(([, f]) => f.status === 'present').map(([k, f]) => ({ key: k, label: f.label, count: f.count, sample: (f.sample || []).slice(0, 3), content_fetched: !!(f.sample && f.sample.length) })),
    not_observed: feats.filter(([, f]) => f.status === 'not_observed').map(([, f]) => f.label),
    present_unparsed: e.present_unparsed || [],
    note: 'Một truy vấn, một vị trí/thiết bị, một thời điểm: là MẪU. "not_observed" = không thấy trong lần lấy này, không phải "không có".',
  };
}

/** GSC queries of the cluster relevant to the SERP findings (impressions, clicks, position, site), most relevant first. */
function gscQueriesFor(idx, findings, max = 25) {
  const terms = termsOf(...findings.map((f) => `${f.statement} ${f.what || ''}`));
  const rows = new Map();
  for (const s of (idx.input && idx.input.sites) || []) {
    for (const q of queriesOf(s.gsc)) {
      const k = String(q.query).toLowerCase();
      const r = rows.get(k) || { query: q.query, impressions: 0, clicks: 0, position: null, sites: [] };
      r.impressions += Number(q.impressions) || 0; r.clicks += Number(q.clicks) || 0;
      if (q.position != null && (r.position == null || Number(q.position) < r.position)) r.position = Number(q.position);
      r.sites.push(s.domain || s.site_id);
      rows.set(k, r);
    }
  }
  const score = (r) => [...terms].filter((t) => r.query.toLowerCase().includes(t)).length;
  return [...rows.values()].sort((a, b) => score(b) - score(a) || b.impressions - a.impressions).slice(0, max).map((r) => ({ ...r, sites: [...new Set(r.sites)].slice(0, 6) }));
}

function serpAuditPrompt({ ctx, findings, existing, trends = [], gsc, budget, credits, defaults, tools = { serp: true, trends: false }, serverBudget = null }) {
  const trendOn = !!(tools && tools.trends);
  const parts = [];
  parts.push(`MR_SERP_AUDIT — Quick Audit cho Market Research của SEO-OPS. Bạn tự chọn truy vấn và gọi công cụ ${trendOn ? 'serp_search / trend_search' : 'serp_search'} để lấy bằng chứng cho các phát hiện dưới đây. Không nghiên cứu lại toàn bộ, không viết lại kết luận, không duyệt gì.`);
  parts.push(`## Bối cảnh\n- Cụm: ${ctx.cluster || '—'} · website: ${ctx.sites.map((s) => s.domain || s.site_id).join(', ') || '—'} · thị trường ${ctx.market || '—'} · ngôn ngữ ${defaults.hl} · mặc định gl=${defaults.gl}, ${defaults.device} · ngày nghiên cứu ${ctx.research_date || '—'}${ctx.industry_context ? `\n- Industry Context (phần liên quan):\n${industryText(ctx, termsOf(...findings.map((f) => f.statement)), 2000).text}` : ''}`);
  parts.push(`## Công cụ và ngân sách\n- serp_search: ảnh chụp SERP Google (SerpApi qua SEO-OPS).${trendOn ? `\n- trend_search: Google Trends (SerpApi qua SEO-OPS). TIMESERIES = mức quan tâm theo thời gian, RELATED_QUERIES = truy vấn liên quan. Giá trị là chỉ số TƯƠNG ĐỐI 0–100 trong một khu vực và giai đoạn: KHÔNG phải volume, KHÔNG phải quy mô thị trường. Chức năng này có thể chưa được xác minh trên gói của Owner: lỗi thì ghi khoảng trống, không thử lại.` : ''}\n- Không có công cụ khác.\n- Tối đa ${budget} lượt THẬT cho cả lượt này${trendOn ? ' (dùng chung cho hai công cụ)' : ''}${credits != null ? ` · gói còn ${credits} lượt` : ''}${serverBudget && serverBudget.daily_cap != null ? ` · giới hạn ngày của SEO-OPS: đã dùng ${serverBudget.used_today || 0}/${serverBudget.daily_cap}` : ''}. Hết ngân sách hoặc vượt giới hạn, công cụ từ chối: không gọi lại.\n- Bằng chứng đã lưu (trên SEO-OPS từ mọi máy Desktop của Owner, hoặc trên máy này) cùng cấu hình và còn hạn được trả lại MIỄN PHÍ (reused: true): dùng lại trước khi tốn lượt mới.\n- Các chức năng khác (volume từ khóa, traffic đối thủ${trendOn ? '' : ', xu hướng'}) KHÔNG có trong lượt này: ghi là khoảng trống, không suy đoán.`);
  parts.push(`## Bằng chứng SERP đã có (dùng lại miễn phí)\n${existing.length ? existing.slice(0, 20).map((e) => `- ${e.ref}: "${e.query}" · ${[e.config && e.config.gl, e.config && e.config.hl, e.config && e.config.device].filter(Boolean).join('/')} · ${String(e.retrieved_at || '').slice(0, 16)}`).join('\n') : '- (chưa có)'}`);
  if (trendOn) parts.push(`## Bằng chứng Google Trends đã có\n${trends.length ? trends.slice(0, 10).map((e) => `- ${e.ref}: "${e.query}" · ${e.data_type || 'TIMESERIES'} · ${[e.config && e.config.geo, e.config && e.config.date].filter(Boolean).join(' / ')} · ${String(e.retrieved_at || '').slice(0, 16)}`).join('\n') : '- (chưa có)'}`);
  parts.push(`## Truy vấn GSC liên quan của cụm (lượt hiển thị/click/vị trí tốt nhất, 28 ngày)\n${gsc.length ? gsc.map((g) => `- "${g.query}" · ${g.impressions} hiển thị · ${g.clicks} click${g.position != null ? ` · vị trí ${Math.round(g.position * 10) / 10}` : ''} · ${g.sites.join(', ')}`).join('\n') : '- (không có dữ liệu GSC)'}`);
  findings.forEach((f, i) => parts.push(`## Phát hiện ${i + 1}: ${f.finding}\n- Mục: ${f.section}\n- Nội dung: ${f.statement}\n- Thiếu: ${f.what || '—'}\n- Cần: ${f.capability === 'trend_tool' ? 'xu hướng (trend_search)' : 'SERP (serp_search)'}`));
  parts.push(`## Cách làm\n1. Với mỗi phát hiện, chọn 1 truy vấn đại diện nhất (ưu tiên truy vấn GSC nhiều hiển thị và đúng chủ đề; có thể dùng chung một truy vấn cho nhiều phát hiện).\n2. Dùng lại bằng chứng đã có trước. Chỉ tốn lượt mới khi truy vấn thật sự bổ sung thông tin; không lấy các biến thể gần giống nhau.\n3. Đọc kết quả: domain organic, loại trang, tính năng SERP có mặt${trendOn ? '; với Trends: hướng thay đổi tương đối và đỉnh/đáy theo thời gian' : ''}.\n4. Dừng khi đủ hoặc hết ngân sách.\n\n## Quy tắc\n- Chỉ nêu điều có trong kết quả công cụ; mỗi nhận xét trích source_ref.\n- "not_observed" không có nghĩa là không có. Tính năng có mặt nhưng content_fetched=false: chỉ nói là có khối đó.\n- Một vài truy vấn là MẪU, không đại diện toàn thị trường: không suy ra quy mô, thị phần hay nguyên nhân.${trendOn ? '\n- Trends là chỉ số tương đối 0–100: không đổi thành volume, không so sánh số giữa hai yêu cầu Trends khác nhau, không suy ra nhu cầu mua B2B.' : ''}\n- Luôn ghi khoảng trống còn lại cho mỗi phát hiện.\n- Không viết lại kết luận, không đổi claim type.`);
  parts.push(`<<<MR_SERP_AUDIT_ITEMS\n${JSON.stringify({ findings: findings.map((f) => ({ finding: f.finding, statement: f.statement, what: f.what || null, capability: f.capability || 'serp_snapshot' })), existing: existing.slice(0, 20).map((e) => ({ ref: e.ref, query: e.query, config: e.config })), existing_trends: trendOn ? trends.slice(0, 10).map((e) => ({ ref: e.ref, query: e.query, data_type: e.data_type })) : [], gsc_queries: gsc.slice(0, 10).map((g) => g.query), budget, tools: ['serp_search', ...(trendOn ? ['trend_search'] : [])] })}\nMR_SERP_AUDIT_ITEMS>>>`);
  parts.push(`## Đầu ra\nSau khi dùng công cụ, trả lời DUY NHẤT một JSON:\n{"contract":"${SERP_AUDIT_CONTRACT}","queries":[{"query":"…","findings":["section/key"],"reason":"…","source_ref":"${trendOn ? 'SERP-… hoặc TRD-…' : 'SERP-…'} hoặc null nếu bị từ chối"}],"findings":[{"finding":"section/key","observations":[{"text":"nhận xét ngắn, có thể kiểm chứng","evidence_refs":["${trendOn ? 'SERP-… / TRD-…' : 'SERP-…'}"]}],"sufficiency":"sample|none","remaining_gaps":["điều chưa biết hoặc cần công cụ/dữ liệu khác"]}],"notes":"…"}\n- Mỗi phát hiện ở trên đúng một phần tử. sufficiency = "sample" khi có ít nhất một nhận xét có bằng chứng, "none" khi không.`);
  return parts.join('\n\n');
}

function validateSerpAudit(obj, findings, allowed) {
  const issues = [];
  const add = (p, code, message) => issues.push({ path: p, code, message });
  if (!obj || typeof obj !== 'object') return { ok: false, issues: [{ path: '$', code: 'not_json', message: 'Không phải JSON.' }] };
  if (obj.contract !== SERP_AUDIT_CONTRACT) add('contract', 'contract', `contract phải là ${SERP_AUDIT_CONTRACT}.`);
  const want = new Set(findings.map((f) => f.finding));
  const list = Array.isArray(obj.findings) ? obj.findings : [];
  if (!Array.isArray(obj.findings)) add('findings', 'required', 'Thiếu mảng findings.');
  const seen = new Set();
  const out = [];
  list.forEach((f, i) => {
    const p = `findings[${i}]`;
    if (!f || !want.has(f.finding)) { add(`${p}.finding`, 'unknown_finding', `Phát hiện không nằm trong danh sách: ${f && f.finding}.`); return; }
    if (seen.has(f.finding)) { add(`${p}.finding`, 'duplicate', `Trùng phát hiện ${f.finding}.`); return; }
    seen.add(f.finding);
    const obs = (Array.isArray(f.observations) ? f.observations : []).filter((o) => o && String(o.text || '').trim());
    obs.forEach((o, j) => {
      const refs = Array.isArray(o.evidence_refs) ? o.evidence_refs.map(String) : [];
      if (!refs.length) add(`${p}.observations[${j}]`, 'no_evidence', 'Mỗi nhận xét cần ít nhất một source_ref SERP.');
      for (const r of refs) if (!allowed.has(r)) add(`${p}.observations[${j}].evidence_refs`, 'unknown_ref', `${r} không phải bằng chứng SERP đã lấy.`);
    });
    const gaps = (Array.isArray(f.remaining_gaps) ? f.remaining_gaps : []).map((g) => clip(String(g || '').trim(), 400)).filter(Boolean);
    if (!gaps.length) add(`${p}.remaining_gaps`, 'required', 'Ghi ít nhất một khoảng trống còn lại (vài truy vấn chỉ là mẫu).');
    const suff = obs.length ? 'sample' : 'none';
    if (f.sufficiency && !['sample', 'none'].includes(f.sufficiency)) add(`${p}.sufficiency`, 'enum', 'sufficiency chỉ là "sample" hoặc "none".');
    out.push({ finding: f.finding, observations: obs.map((o) => ({ text: clip(String(o.text).trim(), 600), evidence_refs: [...new Set(o.evidence_refs.map(String))] })), sufficiency: suff, remaining_gaps: gaps.slice(0, 8) });
  });
  for (const k of want) if (!seen.has(k)) add('findings', 'missing_finding', `Thiếu phát hiện ${k}.`);
  const queries = (Array.isArray(obj.queries) ? obj.queries : []).filter((q) => q && q.query).map((q) => ({ query: clip(String(q.query), 120), findings: (Array.isArray(q.findings) ? q.findings : [q.finding]).filter((x) => want.has(x)), reason: clip(String(q.reason || ''), 300), source_ref: q.source_ref && allowed.has(String(q.source_ref)) ? String(q.source_ref) : null }));
  if (issues.length) return { ok: false, issues };
  return { ok: true, result: { contract: SERP_AUDIT_CONTRACT, queries, findings: out, notes: clip(String(obj.notes || ''), 1000), advisory: true, applied: false } };
}

/** Stable ref of one SERP Quick Audit result. */
function serpRef(e) { return `SERP-${sha(`${(e.provenance && e.provenance.search_id) || ''}|${e.query}|${e.retrieved_at}`).slice(0, 8)}`; }
/** SERP evidence as a citable source for the AI re-audit (unobserved features are stated as such, never as absent). */
function serpSource(e, sampleQueries = 1) {
  const feats = Object.values(e.features || {});
  const present = feats.filter((f) => f.status === 'present').map((f) => `${f.label} (${f.count})${f.sample && f.sample.length ? `: ${f.sample.slice(0, 2).join(' | ')}` : ' — có khối này nhưng chưa lấy nội dung'}`);
  const unseen = feats.filter((f) => f.status === 'not_observed').map((f) => f.label);
  const top = (e.organic || []).slice(0, 10).map((o) => `#${o.position} ${o.domain || ''} — ${o.title || ''}`).join('; ');
  const cfg = e.config || {};
  return {
    ref: e.ref, kind: 'source', source_type: 'serp_api', origin: 'SerpApi Quick Audit', title: `SERP Google "${e.query}" · ${[cfg.gl, cfg.hl, cfg.device, cfg.location].filter(Boolean).join('/')}`,
    url: (e.provenance && e.provenance.google_url) || null, retrieved_at: e.retrieved_at,
    excerpt: clip(`Mẫu SERP: 1 trong ${sampleQueries} truy vấn đã lấy, một vị trí/thiết bị/thời điểm; không đại diện cho toàn thị trường. Top kết quả: ${top || '—'}. Tính năng có trong lần lấy này: ${present.join('; ') || 'không thấy tính năng nào'}. Không thấy trong lần lấy này (không có nghĩa là thị trường không có): ${unseen.join(', ') || '—'}.${(e.present_unparsed || []).length ? ` Khối khác chưa phân tích: ${e.present_unparsed.join(', ')}.` : ''}`, 1600),
  };
}
function serpSummary(e) { return { ref: e.ref, query: e.query, config: e.config, retrieved_at: e.retrieved_at, fresh_until: e.fresh_until || null, origin: e.origin || null, server_synced: !!e.server_synced, provenance: e.provenance, organic: (e.organic || []).slice(0, 10), features: e.features, present_unparsed: e.present_unparsed || [], search_information: e.search_information || {}, limits: e.limits || null, quick_audit_id: e.quick_audit_id }; }

/** Fallback ref of Trends evidence (the server's ref is stored when it gives one; same formula, prefix TRD). */
function trendRef(e) { return `TRD-${sha(`${(e.provenance && e.provenance.search_id) || ''}|${e.query}|${e.retrieved_at}`).slice(0, 8)}`; }
const TREND_DATE = /^(now [0-9]+-[dH]|today [0-9]+-[my]|today 5-y|all|[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{4}-[0-9]{2}-[0-9]{2})$/;
const TREND_NOTE = 'Google Trends: chỉ số quan tâm TƯƠNG ĐỐI 0–100, chuẩn hóa theo từng yêu cầu, khu vực và giai đoạn. Không phải volume, không phải quy mô thị trường; không so sánh giữa các yêu cầu khác nhau.';

/** Compact Trends series: first/last points, peak and low (values are relative 0–100). */
function trendPoints(e) {
  const tl = Array.isArray(e.timeline) ? e.timeline : [];
  const q = e.query;
  const val = (p) => { const v = p && p.values ? (p.values[q] != null ? p.values[q] : Object.values(p.values)[0]) : null; return v == null ? null : Number(v); };
  const pts = tl.map((p) => ({ date: p.date, value: val(p), partial: !!p.partial })).filter((p) => p.value != null);
  if (!pts.length) return { points: 0 };
  const peak = pts.reduce((a, b) => (b.value > a.value ? b : a));
  const low = pts.reduce((a, b) => (b.value < a.value ? b : a));
  return { points: pts.length, first: pts[0], last: pts[pts.length - 1], peak, low, partial_last: pts[pts.length - 1].partial, sample: pts.length > 12 ? pts.filter((_, i) => i % Math.ceil(pts.length / 12) === 0).slice(0, 12) : pts };
}

/** What the agent sees of one Trends evidence item. */
function trendForAgent(e, { reused, left }) {
  const rq = e.related_queries || {};
  return {
    source_ref: e.ref, query: e.query, data_type: e.data_type, config: e.config, retrieved_at: e.retrieved_at, reused: !!reused, searches_left: Math.max(0, left), unit: e.unit || 'relative_interest_0_100',
    ...(e.data_type === 'RELATED_QUERIES' ? { related_top: (rq.top || []).slice(0, 10), related_rising: (rq.rising || []).slice(0, 10) } : { series: trendPoints(e), averages: e.averages || [] }),
    note: TREND_NOTE,
  };
}

/** Trends evidence as a citable source for the AI re-audit (relative interest, never volume). */
function trendSource(e) {
  const cfg = e.config || {};
  let body;
  if (e.data_type === 'RELATED_QUERIES') {
    const rq = e.related_queries || {};
    body = `Truy vấn liên quan (top): ${(rq.top || []).slice(0, 8).map((r) => `${r.query}${r.value != null ? ` (${r.value})` : ''}`).join('; ') || '—'}. Đang tăng (rising): ${(rq.rising || []).slice(0, 8).map((r) => `${r.query}${r.value != null ? ` (${r.value})` : ''}`).join('; ') || '—'}.`;
  } else {
    const s = trendPoints(e);
    body = s.points ? `Chuỗi ${s.points} điểm; đầu ${s.first.date}: ${s.first.value}; cuối ${s.last.date}: ${s.last.value}${s.partial_last ? ' (chưa đủ kỳ)' : ''}; cao nhất ${s.peak.date}: ${s.peak.value}; thấp nhất ${s.low.date}: ${s.low.value}.` : 'Không có điểm dữ liệu.';
  }
  return {
    ref: e.ref, kind: 'source', source_type: 'trends_api', origin: 'SerpApi Google Trends (SEO-OPS)', title: `Google Trends "${e.query}" · ${e.data_type || 'TIMESERIES'} · ${[cfg.geo, cfg.date].filter(Boolean).join(' / ')}`,
    url: null, retrieved_at: e.retrieved_at,
    excerpt: clip(`${TREND_NOTE} ${body}`, 1600),
  };
}
function trendSummary(e) { return { ref: e.ref, query: e.query, data_type: e.data_type, config: e.config, retrieved_at: e.retrieved_at, fresh_until: e.fresh_until || null, unit: e.unit || 'relative_interest_0_100', series: e.data_type === 'RELATED_QUERIES' ? null : trendPoints(e), related_queries: e.data_type === 'RELATED_QUERIES' ? { top: ((e.related_queries || {}).top || []).slice(0, 10), rising: ((e.related_queries || {}).rising || []).slice(0, 10) } : null, limits: e.limits || TREND_NOTE, provenance: e.provenance || null, origin: e.origin || null, quick_audit_id: e.quick_audit_id || null }; }

/** Server evidence row (api-evidence `evidence`, with payload) → Desktop evidence item. The server ref is kept. */
function fromServerEvidence(row) {
  const p = (row && row.payload) || {};
  return {
    ...p, ref: row.ref, retrieved_at: row.retrieved_at || p.retrieved_at, fresh_until: row.fresh_until || null, provider: row.provider || 'serpapi', capability: row.capability,
    origin: 'server', server_synced: true, server: { origin: row.origin || null, created_via: row.created_via || null, consumer_ref: row.consumer_ref || null, connection_ref: row.connection_ref || null },
  };
}
function byNewest(a, b) { return String(b.retrieved_at || '').localeCompare(String(a.retrieved_at || '')); }

// ---- agent-assisted capability discovery (documentation only, no API call, no quota) ------------------------
const DISCOVERY_CONTRACT = 'seo-ops.api-capability-discovery.v1';
const DISCOVERY_BUDGET = Object.freeze({ maxTurns: 2, maxToolCalls: 4, maxDurationMs: 5 * 60 * 1000, maxConsecutiveErrors: 2 });

function discoveryPrompt(task) {
  const tax = Object.entries(task.taxonomy || {}).map(([k, d]) => `- ${k}: ${(d && d.label) || k}`).join('\n');
  const decl = (task.declared || []).map((d) => `- ${d.capability} · ${d.operation || '(chưa rõ)'} · ${d.requests} lượt · ${d.note || ''}`).join('\n');
  const cur = (task.current || []).map((c) => `- ${c.capability} · ${c.operation} · ${c.effective_state || c.state}`).join('\n');
  return [
    `MR_CAPABILITY_DISCOVERY — Khám phá chức năng của kết nối API ${task.provider} (${task.connection_ref}) cho SEO-OPS. Chỉ đọc tài liệu công khai; KHÔNG gọi API của nhà cung cấp, không tốn lượt.`,
    `## Tài liệu được phép đọc (web_fetch)\n${(task.documentation || []).map((u) => `- ${u}`).join('\n') || '- (không có)'}`,
    `## Đã khai báo trong adapter\n${decl || '- (không có)'}\n\n## Trạng thái hiện tại\n${cur || '- (chưa có)'}`,
    `## Danh mục chức năng (capability phải là một khóa dưới đây)\n${tax}`,
    `## Quy tắc\n${(task.rules || []).map((r) => `- ${r}`).join('\n')}\n- operation là mã engine của nhà cung cấp (ví dụ google_trends:RELATED_QUERIES), không phải URL, không bắt đầu bằng "derived:".\n- Mỗi đề xuất cần reason (điều trong tài liệu cho thấy chức năng đó) và nên có doc_url https.\n- Đề xuất chỉ là "discovered", không bao giờ là "verified". Không khẳng định gói hiện tại của Owner hỗ trợ.`,
    `<<<API_DISCOVERY_TASK\n${JSON.stringify({ connection_ref: task.connection_ref, provider: task.provider, documentation: task.documentation || [], taxonomy: Object.keys(task.taxonomy || {}), declared: (task.declared || []).map((d) => ({ capability: d.capability, operation: d.operation })) })}\nAPI_DISCOVERY_TASK>>>`,
    `## Đầu ra\nTrả lời DUY NHẤT một JSON:\n{"contract":"${DISCOVERY_CONTRACT}","proposals":[{"capability":"<khóa danh mục>","operation":"<engine[:data_type]>","reason":"…","doc_url":"https://…"}],"summary":"…"}\nKhông có gì mới thì proposals = [].`,
  ].join('\n\n');
}

/** Local check of the agent's proposals before the single post (the server validates again). */
function validateDiscovery(obj, task) {
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.proposals)) return { ok: false, issues: [{ code: 'not_json', message: 'Không có JSON proposals.' }] };
  const keys = new Set(Object.keys(task.taxonomy || {}));
  const proposals = [];
  const rejected = [];
  obj.proposals.slice(0, 20).forEach((p, i) => {
    const capability = String((p && p.capability) || '');
    const operation = String((p && p.operation) || '').trim();
    const reason = clip(String((p && p.reason) || '').trim(), 1000);
    const docUrl = p && p.doc_url ? String(p.doc_url) : null;
    let code = null;
    if (!keys.has(capability)) code = 'unknown_capability';
    else if (!operation || operation.startsWith('derived:') || /[/\s?&=]/.test(operation) || !/^[a-z][a-z0-9_]{0,40}(:[A-Z_]{1,40})?$/.test(operation)) code = 'invalid_operation';
    else if (!reason) code = 'reason_required';
    else if (docUrl && !/^https:\/\//.test(docUrl)) code = 'doc_url_not_https';
    if (code) rejected.push({ index: i, capability, operation, code });
    else proposals.push({ capability, operation, reason, ...(docUrl ? { doc_url: docUrl.slice(0, 500) } : {}) });
  });
  return { ok: true, proposals, rejected, summary: clip(String(obj.summary || ''), 1000) };
}

/** Imports attached to the backend session: the only datasets a re-audit can cite (IMP refs). */
function importsOf(session) { return ((session && session.imports) || []).map((i) => ({ id: i.import_ref || i.source_ref, source_ref: i.source_ref, dataset_type: i.dataset_type, eligible: true, label: i.label })); }

function renderEvidence(e) {
  if (e.kind === 'finding') return `- ${e.ref} (phát hiện khác, ${e.claim_type}): ${e.statement}`;
  if (e.kind === 'input_site') return `- ${e.ref} (GSC trong input của phiên, ${e.domain || `site ${e.site_id}`}): ${clip(JSON.stringify(e.gsc), 900)}`;
  if (e.kind === 'unresolved') return `- ${e.ref}: (không tìm thấy trong snapshot)`;
  const head = `- ${e.ref} (${e.source_type || '?'}${e.origin ? `, ${e.origin}` : ''}) ${e.title || ''}${e.url ? ` · URL: ${e.url}` : ''} · lấy ${String(e.retrieved_at || e.research_date || '?').slice(0, 19)}${e.published_at ? ` · đăng ${e.published_at}` : ''}`;
  const lines = [head];
  if (isSearchPage(e)) lines.push('  Lưu ý: đây là trang kết quả tìm kiếm; đoạn trích dưới đây chỉ là snippet, chưa phải nội dung nguồn gốc.');
  if (e.excerpt) lines.push(`  Trích: "${clip(e.excerpt, e.source_type === 'serp_api' ? 1600 : 700)}"`);
  if (e.row) lines.push(`  Dòng trích dẫn: ${flat(e.row, 500)}`);
  else if (Array.isArray(e.rows) && e.rows.length) e.rows.slice(0, 8).forEach((row, i) => lines.push(`  #${i + 1} ${flat(row, 300)}`));
  return lines.join('\n');
}

function renderContext(items) {
  return items.map((i) => `- ${i.ref} [${i.doc_name} · ${i.type}${i.label ? ` ${i.label}` : ''} · ${i.date || i.collected_at || 'không rõ ngày'}${i.source_label ? ` · ${i.source_label}` : ''}]${i.url ? ` URL: ${i.url}` : ''}: ${clip(i.text, 900)}`).join('\n');
}

const OUTPUT_SHAPE = `{"contract":"${AUDIT_CONTRACT}","audits":[{"finding":"<section/key>","verdict":"upheld|revised|withdrawn|needs_evidence","revised_statement":"<kết luận sau phản biện; bắt buộc khi revised>","revised_claim_type":"verified_fact|inference|assumption|missing_evidence","revised_confidence":"high|medium|low","reasoning":"<vì sao, nêu bằng chứng nào ủng hộ/bác bỏ phản biện>","evidence_refs":["<ref đã cho>"],"affects":["<section/key của phát hiện khác cần xem lại>"]}]}`;

function auditRules() {
  return [
    '- Chỉ dùng bằng chứng được cung cấp ở đây (snapshot gốc lúc nghiên cứu + bối cảnh ngoài CTX). Không tự tìm web, không bịa nguồn, số, giá hay đối thủ.',
    '- Đánh giá phản biện một cách độc lập: phản biện có thể đúng, sai hoặc đúng một phần. Không mặc định chiều theo Owner.',
    '- verified_fact chỉ khi có evidence_refs trỏ tới nguồn/dòng chứa nguyên văn số hoặc sự kiện; suy luận là inference; chưa có bằng chứng là missing_evidence.',
    '- Mọi số trong revised_statement phải có trong bằng chứng đã cho. Nêu ngày thu thập khi dùng dữ liệu nhập hoặc bối cảnh ngoài.',
    '- affects: chỉ liệt kê phát hiện khác (section/key) mà kết luận mới làm thay đổi.',
    `- revised_statement và reasoning là chữ cho Owner đọc. ${MARKDOWN_RULE}`,
    '- Ref RPT-… là báo cáo điều tra do Owner dán từ nguồn hoặc AI bên ngoài, CHƯA được xác minh. Có thể trích dẫn để đặt câu hỏi, hạ mức hoặc sửa kết luận. Nhưng RPT không đủ để nâng hay giữ một khẳng định ở mức verified_fact: cần nguồn trong snapshot hoặc bối cảnh ngoài. Số liệu chỉ có trong RPT phải ghi rõ "theo báo cáo bên ngoài, chưa xác minh".',
  ].join('\n');
}

// What the external investigator must do, by the finding's claim type.
const INVESTIGATE_BY_CLAIM = Object.freeze({
  verified_fact: [
    'Phát hiện đang được ghi là **dữ kiện đã kiểm chứng**. Đừng mặc nhiên tin điều đó:',
    '- Mở lại từng nguồn được trích dẫn. Xác nhận con số hoặc sự kiện có **nguyên văn** trong nguồn: đúng đơn vị, đúng năm, đúng địa lý, đúng nhóm sản phẩm.',
    '- Ghi ngày công bố của nguồn. Kiểm tra xem có số liệu mới hơn hoặc mâu thuẫn từ nguồn độc lập khác không.',
    '- Tính lại mọi số được suy ra (tỷ lệ, CAGR, chênh lệch, tổng) và trình bày công thức.',
    '- Nếu nguồn gốc không chứa số liệu, hoặc chỉ là trang tổng hợp hay kết quả tìm kiếm, hãy tìm tài liệu gốc. Không tìm được thì nói rõ là chưa xác minh.',
  ],
  inference: [
    'Phát hiện là một **suy luận** từ dữ liệu có sẵn. Hãy điều tra chuỗi lập luận:',
    '- Xác định các tiền đề mà suy luận dựa vào, rồi kiểm chứng từng tiền đề bằng nguồn bên ngoài.',
    '- Tìm **cả bằng chứng ủng hộ lẫn bằng chứng trái chiều**: số liệu trực tiếp, nghiên cứu, dữ liệu thị trường, hành vi tìm kiếm.',
    '- Đánh giá suy luận có thể nâng thành dữ kiện (có dữ liệu trực tiếp), nên giữ, hay nên sửa hoặc rút lại.',
  ],
  assumption: [
    'Phát hiện là một **giả định** chưa được dữ liệu chứng minh. Hãy kiểm tra nó:',
    '- Nêu rõ giả định đang khẳng định điều gì và nó sẽ đúng trong điều kiện nào.',
    '- Tìm **bằng chứng ủng hộ và bằng chứng trái chiều**: số liệu ngành, benchmark, nghiên cứu, ví dụ thực tế của đối thủ.',
    '- Chỉ ra dữ liệu nào sẽ xác nhận hoặc bác bỏ giả định, và dữ liệu đó có công khai không.',
  ],
  missing_evidence: [
    'Phát hiện đang được ghi là **thiếu bằng chứng**. Đừng chỉ xác nhận lại rằng bằng chứng còn thiếu: hãy **chủ động đi tìm** bằng chứng đó.',
    '- Bắt đầu từ phần "Thiếu" bên dưới, nếu có. Thử nhiều loại nguồn: thống kê chính thức, hiệp hội ngành, báo cáo công khai, dữ liệu sàn thương mại điện tử, xu hướng tìm kiếm, website và catalogue của doanh nghiệp, báo chí chuyên ngành.',
    '- Tìm thấy thì trình bày như bằng chứng bổ sung. Không tìm thấy thì liệt kê đã tìm ở đâu, bằng từ khóa nào, và vì sao dữ liệu không có.',
  ],
});

const pct = (v) => (v == null ? '?' : `${v > 0 ? '+' : ''}${v}%`);
function metricLine(m) {
  if (!m) return '—';
  return `${m.clicks ?? '?'} click · ${m.impressions ?? '?'} lượt hiển thị · CTR ${m.ctr ?? '?'} · vị trí TB ${m.position ?? '?'} · ${m.days ?? '?'} ngày có dữ liệu`;
}
function changeLine(c) { return c ? `thay đổi: click ${pct(c.clicks_pct)}, hiển thị ${pct(c.impressions_pct)}, vị trí ${c.position_delta == null ? '?' : `${c.position_delta > 0 ? '+' : ''}${c.position_delta}`}` : ''; }
function sumMetrics(list) {
  const ok = list.filter(Boolean);
  if (!ok.length) return null;
  return { clicks: ok.reduce((n, m) => n + (Number(m.clicks) || 0), 0), impressions: ok.reduce((n, m) => n + (Number(m.impressions) || 0), 0) };
}
function queriesOf(gsc) {
  const lists = (gsc && gsc.queries && gsc.queries.lists) || {};
  const seen = new Map();
  for (const k of ['top_impressions', 'top_clicks', 'rising_28d', 'declining_28d', 'new_28d']) for (const x of lists[k] || []) if (x && x.query && !seen.has(x.query)) seen.set(x.query, x);
  return [...seen.values()];
}

/**
 * GSC of the websites a finding concerns, with exact measurement and comparison periods. One to three websites:
 * per-site detail (relevant queries, monthly series). Market-wide or larger scope: compact per-site lines plus the
 * cluster total; per-site monthly series and other queries are omitted (they are in the JSON evidence packet).
 */
/** Compact GSC (compactGsc, as in finding evidence) back in the backend snapshot shape. */
function rawGsc(g) {
  if (!g || g.performance || g.queries) return g || { available: false };
  return {
    available: g.available, captured_at: g.captured_at, limitations: g.limitations || [],
    performance: { first_date: g.first_date, last_date: g.last_date, days_with_data: g.days_with_data, total_12m: g.total_12m, windows: { ...(g.last_28 ? { last_28: g.last_28 } : {}), ...(g.last_90 ? { last_90: g.last_90 } : {}) } },
    queries: g.top_queries ? { available: true, window_days: g.query_window_days, lists: { top_impressions: g.top_queries } } : { available: false },
  };
}

function renderGscSites(sites, { periods = null, terms = null } = {}) {
  const detail = sites.length <= 3;
  const out = [];
  const omitted = [];
  const missing = [];
  let omittedQueries = 0;
  let monthlyOmitted = 0;
  let partialLists = false;
  for (const e of sites) {
    const g = rawGsc(e.gsc);
    const p = g.performance || {};
    const w = p.windows || {};
    const name = e.domain || `site ${e.site_id}`;
    if (g.available === false || (!p.days_with_data && !(g.queries && g.queries.available))) { out.push(`- ${e.ref} · ${name}: KHÔNG CÓ dữ liệu GSC trong snapshot.`); missing.push(`GSC của ${name}`); continue; }
    const lines = [`- ${e.ref} · ${name} · ngày có dữ liệu thực: ${p.first_date || '?'} → ${p.last_date || '?'}${p.days_with_data != null ? ` (${p.days_with_data} ngày)` : ''} · chụp lúc ${g.captured_at || '?'}`];
    if (p.total_12m) lines.push(`  Cả cửa sổ${periods ? ` ${periods.window}` : ' 12 tháng'}: ${metricLine(p.total_12m)}`);
    for (const n of [28, 90]) {
      const x = w[`last_${n}`];
      if (!x) continue;
      const per = periods ? periods[`last_${n}`] : null;
      lines.push(`  ${n} ngày${per ? ` ${per.current}` : ' gần nhất'}: ${metricLine(x.current)}\n    so với ${n} ngày liền trước${per ? ` ${per.previous}` : ''}: ${metricLine(x.previous)} · ${changeLine(x.change)}`);
    }
    const qs = queriesOf(g);
    if (qs.length) {
      const ranked = byRelevance(qs, terms, (x) => x.query);
      const relevant = ranked.filter((x) => relevance(x.query, terms) > 0);
      const pick = (detail ? (relevant.length ? relevant : ranked).slice(0, 6) : (relevant.length ? relevant : ranked).slice(0, 3));
      const q = g.queries || {};
      lines.push(`  Truy vấn${periods ? ` (${q.window_days || 90} ngày, ${periods.queries})` : q.window_days ? ` (${q.window_days} ngày)` : ''}${relevant.length ? ', liên quan phát hiện' : ', nhiều hiển thị nhất'}: ${pick.map((x) => `"${x.query}" ${x.clicks ?? '?'} click / ${x.impressions ?? '?'} hiển thị / vị trí ${x.position ?? '?'}${x.impressions_28d != null ? ` (28 ngày: ${x.impressions_28d}, 28 ngày trước: ${x.impressions_prev_28d ?? '?'})` : ''}`).join('; ')}`);
      omittedQueries += Math.max(0, qs.length - pick.length);
      if (q.distinct_queries && q.distinct_queries > qs.length) partialLists = true;
    }
    if (detail && Array.isArray(p.monthly) && p.monthly.length) lines.push(`  Theo tháng (click/hiển thị, ngày có dữ liệu/ngày trong cửa sổ): ${p.monthly.map((m) => `${m.month} ${m.clicks ?? '?'}/${m.impressions ?? '?'} (${m.days ?? '?'}/${m.days_in_window ?? '?'})`).join('; ')}`);
    else if (Array.isArray(p.monthly) && p.monthly.length) monthlyOmitted++;
    if (Array.isArray(g.limitations) && g.limitations.filter(Boolean).length) lines.push(`  Giới hạn dữ liệu: ${g.limitations.filter(Boolean).slice(0, 4).map((x) => flat(x, 200)).join('; ')}`);
    out.push(lines.join('\n'));
  }
  const live = sites.map((e) => rawGsc(e.gsc)).filter((g) => g && g.performance && g.performance.days_with_data);
  if (live.length >= 2) {
    const perf = live.map((g) => g.performance);
    const total = sumMetrics(perf.map((p) => p.total_12m));
    const l28 = [sumMetrics(perf.map((p) => p.windows && p.windows.last_28 && p.windows.last_28.current)), sumMetrics(perf.map((p) => p.windows && p.windows.last_28 && p.windows.last_28.previous))];
    const l90 = [sumMetrics(perf.map((p) => p.windows && p.windows.last_90 && p.windows.last_90.current)), sumMetrics(perf.map((p) => p.windows && p.windows.last_90 && p.windows.last_90.previous))];
    const lines = [`- Tổng ${live.length} website trên (Desktop cộng click và lượt hiển thị của từng site; không cộng CTR/vị trí):`];
    if (total) lines.push(`  Cả cửa sổ${periods ? ` ${periods.window}` : ''}: ${total.clicks} click · ${total.impressions} lượt hiển thị`);
    if (l28[0]) lines.push(`  28 ngày${periods ? ` ${periods.last_28.current}` : ''}: ${l28[0].clicks} click · ${l28[0].impressions} hiển thị; 28 ngày trước${periods ? ` ${periods.last_28.previous}` : ''}: ${l28[1] ? `${l28[1].clicks} click · ${l28[1].impressions} hiển thị` : '?'}`);
    if (l90[0]) lines.push(`  90 ngày${periods ? ` ${periods.last_90.current}` : ''}: ${l90[0].clicks} click · ${l90[0].impressions} hiển thị; 90 ngày trước${periods ? ` ${periods.last_90.previous}` : ''}: ${l90[1] ? `${l90[1].clicks} click · ${l90[1].impressions} hiển thị` : '?'}`);
    const months = new Map();
    for (const p of perf) for (const m of p.monthly || []) { const x = months.get(m.month) || { clicks: 0, impressions: 0 }; x.clicks += Number(m.clicks) || 0; x.impressions += Number(m.impressions) || 0; months.set(m.month, x); }
    if (months.size) lines.push(`  Theo tháng (tổng click/hiển thị): ${[...months.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k} ${v.clicks}/${v.impressions}`).join('; ')}`);
    out.push(lines.join('\n'));
  }
  if (omittedQueries) omitted.push(`${omittedQueries} truy vấn GSC khác trong danh sách hàng đầu của snapshot`);
  if (monthlyOmitted) omitted.push(`chuỗi GSC theo tháng của từng website (${monthlyOmitted} website; tổng theo tháng có ở trên)`);
  if (partialLists) missing.push('danh sách đầy đủ mọi truy vấn GSC (snapshot chỉ giữ các truy vấn hàng đầu của mỗi website)');
  return { text: out.join('\n'), omitted, missing };
}

// Evidence rules for any external assistant (Gemini, ChatGPT, Claude, Dot…): stricter than a usual web answer.
const EXTERNAL_EVIDENCE_RULES = Object.freeze([
  '1. **Không bịa** số liệu, trích dẫn, URL hay đoạn trích nguồn. Không có thì ghi "không tìm thấy".',
  '2. **Mở và đọc từng nguồn** bạn trích dẫn, rồi kiểm tra nguồn thật sự ủng hộ khẳng định. Nguồn không nói điều đó thì không được trích dẫn cho khẳng định đó.',
  '3. **Giữ nguyên** từ khóa, giá trị, đơn vị, quốc gia và kỳ dữ liệu như nguồn ghi. Không làm tròn, không đổi đơn vị, không đổi năm, không đổi phạm vi địa lý.',
  '4. **Phân biệt** số ước tính do nguồn công bố (dự báo, ước lượng của hãng nghiên cứu, volume của công cụ SEO) với dữ kiện đo trực tiếp (GSC, thống kê chính thức, giá niêm yết).',
  '5. **Snippet trên trang kết quả tìm kiếm không phải là xác minh.** Phải mở trang nguồn. Không mở được thì ghi "chỉ thấy snippet, chưa xác minh".',
  '6. Dữ liệu lấy đúng từ **bảng** (bảng giá, bảng số liệu) không cần trích dẫn văn xuôi nguyên văn: ghi tên bảng, dòng/cột và giá trị như trong bảng.',
  '7. **Không tính tỷ lệ hiển thị tự nhiên (organic impression share) bằng cách lấy lượt hiển thị GSC chia cho search volume.** Hai số đo khác nhau (khác nguồn, khác cách đếm, khác kỳ). Muốn ước lượng thì nói rõ không thể kết luận từ phép chia này.',
  '8. **Phân biệt nhu cầu tìm kiếm với nhu cầu mua B2B thật.** Volume hay lượt hiển thị không phải số đơn hàng, số khách hàng doanh nghiệp hay quy mô thị trường.',
  '9. **Không kết luận ăn thịt từ khóa (keyword cannibalization)** chỉ vì các website có danh mục sản phẩm trùng nhau. Cần bằng chứng nhiều URL cùng xếp hạng cho cùng truy vấn trong cùng kỳ.',
  '10. **Không suy đoán nguyên nhân giảm traffic** khi chưa đủ bằng chứng (cập nhật thuật toán, mùa vụ, kỹ thuật, đối thủ…). Nêu các giả thuyết là giả thuyết, kèm dữ liệu cần để kiểm chứng.',
  '11. Báo cáo **trung thực** bằng chứng còn thiếu hoặc mâu thuẫn; nêu rõ nguồn nào nói gì.',
  '12. **Ít phát hiện chắc chắn tốt hơn nhiều phát hiện suy đoán.** Không lấp chỗ trống cho đủ mục.',
  '13. **Mọi URL nguồn phải viết đầy đủ dạng văn bản thuần**, ví dụ https://www.example.com/bao-cao-2026. Không dùng hyperlink nhúng vào chữ, nút/chú thích trích dẫn, số chú thích [1] không kèm URL, hay link rút gọn. Owner sẽ chép báo cáo dạng văn bản vào Desktop, nên link nhúng sẽ mất.',
]);

/**
 * Self-contained assignment for an independent external research agent (one finding). The agent investigates
 * with its own tools and returns a human-readable Vietnamese report; the Owner pastes that report into the
 * objection box and the internal re-audit (AUDIT_CONTRACT, auditPrompt) turns it into a structured verdict.
 *
 * Context is chosen for the finding: Industry Context as readable text ordered by relevance, the GSC of the
 * websites in scope (every cluster website for a market-wide finding) with exact periods, the finding's own
 * evidence and selected external context. The global research summary is left out. Whatever is cut is listed as
 * "omitted" (in the JSON evidence packet), which is kept apart from what the snapshot does not have ("missing").
 */
function externalPrompt({ ctx, fe, objection = null, contextItems = [], dependents = [], all = new Map(), gscSites = [], contextTotal = null }) {
  const f = fe.finding;
  const parts = [];
  const omitted = [];
  const missing = [];
  const domains = new Map(ctx.sites.map((s) => [Number(s.site_id), s.domain || `site ${s.site_id}`]));
  const terms = termsOf(f.statement, fe.section_label, f.missing, f.data);
  parts.push(`# Nhiệm vụ điều tra độc lập: kiểm chứng một phát hiện nghiên cứu thị trường (${fe.key})`);
  parts.push([
    'Bạn là nhà nghiên cứu thị trường và SEO độc lập. Phát hiện dưới đây do AI nội bộ của SEO-OPS viết, dựa trên một snapshot dữ liệu tại thời điểm nghiên cứu. Snapshot có thể thiếu, cũ hoặc sai.',
    '**Nhiệm vụ của bạn:** tự điều tra phát hiện này bằng những khả năng nghiên cứu mà bạn thực sự có (ví dụ tìm kiếm web, mở và đọc trang, đọc tài liệu). Prompt này không giả định bạn có công cụ, gói trả phí hay quyền truy cập cụ thể nào. Không coi bằng chứng gốc là đúng sẵn.',
    '**Trung thực về cách bạn đã nghiên cứu:** nếu bạn không duyệt web hay mở nguồn được, hãy nói rõ ngay từ đầu báo cáo. Khi đó chỉ đánh giá từ nội dung có trong prompt này. Không bao giờ nói đã tra cứu, mở trang hay kiểm chứng một điều mà bạn không thực sự làm.',
    'Kết quả là **một báo cáo điều tra bằng tiếng Việt cho người đọc**, theo định dạng ở cuối. Không cần trả JSON hay theo một schema máy nào. Owner sẽ đọc báo cáo này; SEO-OPS sẽ tự làm bước audit có cấu trúc sau đó.',
  ].join('\n\n'));

  parts.push(`## Mục tiêu nghiên cứu\n- Nghiên cứu thị trường cho cụm website của Owner, để lập kế hoạch SEO và nội dung: ${ctx.cluster || '—'} (${ctx.industry_context_key || '—'}).\n- Thị trường: ${ctx.market || 'không ghi trong snapshot'} · ngôn ngữ ${ctx.language} · ngày nghiên cứu gốc ${ctx.research_date || '—'}.\n- Phát hiện thuộc mục **${fe.section_label}**${fe.section_summary ? `. Tóm tắt mục này: ${clip(fe.section_summary, 500)}` : ''}.`);
  if (!ctx.market) missing.push('thị trường nghiên cứu');
  if (ctx.summary) omitted.push('tóm tắt toàn bộ nghiên cứu và các phát hiện không liên quan');

  const ind = industryText(ctx, terms, 3500);
  parts.push(`## Bối cảnh ngành (Industry Context, phần liên quan)\n${ind.missing ? '- Snapshot không có Industry Context.' : ind.text}`);
  if (ind.missing) missing.push('Industry Context');
  omitted.push(...ind.omitted);

  const related = f.site_ids.map((id) => domains.get(Number(id)) || `site ${id}`);
  parts.push(`## Website và phạm vi\n- Website của Owner trong cụm: ${[...domains.values()].join(', ') || '—'}\n- Phạm vi phát hiện: ${related.length ? `riêng ${related.join(', ')}` : 'thị trường chung / toàn cụm (mọi website trên)'}\n- Các website trên đều là của Owner: không coi chúng là đối thủ của nhau.`);

  parts.push(`## Phát hiện gốc\n- Nội dung: ${f.statement}\n- Loại khẳng định hiện tại: **${f.claim_type}** · độ tin cậy: ${f.confidence || '—'} · cơ sở: ${f.evidence_basis || '—'}${readable(f.missing) ? `\n- Thiếu (theo nghiên cứu gốc): ${readable(f.missing)}` : ''}${readable(f.data) ? `\n- Dữ liệu kèm: ${readable(f.data)}` : ''}\n- Ref bằng chứng gốc: ${f.evidence_refs.length ? f.evidence_refs.join(', ') : '(không có)'}`);
  const other = fe.evidence.filter((e) => e.kind !== 'input_site');
  parts.push(`## Bằng chứng gốc trong snapshot\n${other.map(renderEvidence).join('\n') || '- (phát hiện không trích dẫn nguồn bên ngoài)'}`);
  for (const e of other) if (e.kind === 'unresolved') missing.push(`nguồn ${e.ref} (không có trong snapshot)`);
  for (const e of other) if (Array.isArray(e.rows) && !e.row && e.rows.length > 8) omitted.push(`${(e.rows_total || e.rows.length) - 8} dòng dữ liệu của ${e.ref}`);

  // GSC of the websites in scope; GSC the finding cites as evidence is shown here too (once per website).
  const gscAll = [...gscSites, ...fe.evidence.filter((e) => e.kind === 'input_site' && !gscSites.some((g) => Number(g.site_id) === Number(e.site_id)))];
  if (gscAll.length) {
    const periods = gscPeriods(ctx.gsc_window);
    const g = renderGscSites(gscAll, { periods, terms });
    parts.push(`## Dữ liệu Google Search Console trong snapshot\nĐây là dữ liệu riêng của Owner: không cần, và không thể, kiểm chứng từ bên ngoài.${periods ? ` Cửa sổ dữ liệu: ${periods.window}. Mỗi kỳ so sánh với kỳ ngay trước nó, cùng độ dài.` : ''} Chỉ so sánh các số **cùng kỳ đo**. Lượt hiển thị GSC không phải search volume.\n${g.text}`);
    omitted.push(...g.omitted);
    missing.push(...g.missing);
  } else missing.push('dữ liệu GSC của website trong phạm vi');
  if (dependents.length) parts.push(`## Phát hiện khác đang dựa vào phát hiện này\n${dependents.map((k) => `- ${k}: ${clip((all.get(k) || {}).statement, 300)}`).join('\n')}`);
  if (contextItems.length) parts.push(`## Bối cảnh ngoài do Owner cung cấp (có nguồn gốc và ngày)\n${renderContext(contextItems)}`);
  if (contextTotal != null && contextTotal > contextItems.length) omitted.push(`${contextTotal - contextItems.length} mục bối cảnh ngoài`);
  if (objection) parts.push(`## Câu hỏi hoặc nghi vấn của Owner\n${objection}`);

  parts.push(`## Phạm vi dữ liệu trong prompt này\n${[
    `- **Lược bớt** (có trong snapshot nhưng không đưa hết vào đây; có trong gói bằng chứng JSON nếu Owner đính kèm): ${omitted.length ? [...new Set(omitted)].join('; ') : 'không có'}.`,
    `- **Thiếu** (snapshot không có dữ liệu này): ${missing.length ? [...new Set(missing)].join('; ') : 'không có'}.`,
    '- Phần "lược bớt" không có nghĩa là không tồn tại; phần "thiếu" mới là chưa có dữ liệu. Nếu không có gói JSON, đừng suy đoán nội dung phần lược bớt.',
  ].join('\n')}`);

  const byClaim = INVESTIGATE_BY_CLAIM[f.claim_type] || INVESTIGATE_BY_CLAIM.inference;
  parts.push(`## Quy trình điều tra (lặp lại cho tới khi đủ bằng chứng)\n${[
    '1. Xác định chính xác những gì cần kiểm chứng: từng khẳng định, con số, phép tính và nguồn trong phát hiện.',
    '2. Tìm kiếm với nhiều biến thể truy vấn liên quan: tiếng Việt và tiếng Anh, từ đồng nghĩa, tên tổ chức, tên báo cáo, năm.',
    '3. Mở và đọc nguồn gốc khi có thể, không dừng ở trang tổng hợp.',
    '4. Đối chiếu các khẳng định quan trọng với ít nhất một nguồn độc lập khác.',
    '5. Tìm kiếm tiếp khi bằng chứng còn thiếu hoặc mâu thuẫn.',
    '6. Dừng khi đã đủ bằng chứng, hoặc khi đã dùng hết khả năng nghiên cứu đang có.',
    '7. Báo cáo các câu hỏi còn bỏ ngỏ và những giới hạn truy cập bạn thực sự gặp.',
  ].join('\n')}`);

  parts.push(`## Quy tắc bằng chứng (bắt buộc)\n${EXTERNAL_EVIDENCE_RULES.join('\n')}`);

  parts.push(`## Việc cần làm\n${byClaim.join('\n')}\n\nVới mọi loại phát hiện:\n${[
    '- Kiểm chứng mọi khẳng định, con số, phép tính và nguồn trích dẫn trong phát hiện gốc và bằng chứng gốc.',
    '- Phân loại rõ từng nhận định: **Đã xác minh** (đã mở nguồn và nguồn chứa thông tin đó), **Ước tính** (số ước tính do nguồn công bố, hoặc bạn tính từ dữ liệu: nêu cách tính), **Giả định** (chưa có dữ liệu chứng minh), **Chưa giải quyết** (chưa trả lời được).',
    '- Mỗi số liệu hoặc sự kiện bạn đưa ra phải kèm URL nguồn đầy đủ, ngày truy cập, ngày công bố (nếu có) và đoạn trích ngắn nguyên văn (hoặc tên bảng, dòng, cột với dữ liệu dạng bảng). Phép tính phải ghi công thức và số đầu vào.',
    '- Dữ liệu cần trả phí hoặc bị chặn (báo cáo thương mại, công cụ SEO trả phí): nêu tên nguồn và phần không truy cập được. Không đoán phần bị ẩn.',
    '- Không lặng lẽ thay bằng chỉ số không cùng phạm vi (ví dụ thị trường bao bì nói chung thay cho gia công balo, toàn cầu thay cho Việt Nam). Nếu buộc phải dùng số đại diện, ghi rõ đó là "số đại diện", vì sao, và khác biệt phạm vi là gì.',
    '- Khi bàn về bằng chứng gốc hoặc bối cảnh ngoài, gọi đúng ref của chúng (ví dụ WEB-3, IMP-1, CTX1-5) để đối chiếu được.',
  ].join('\n')}`);

  parts.push(`## Định dạng báo cáo (tiếng Việt, Markdown, không JSON)
### Kết luận phản biện
Dòng đầu tiên ghi cách bạn đã nghiên cứu: có duyệt web và mở nguồn không, hay chỉ dựa trên nội dung prompt. Sau đó kết luận 2–5 câu: phát hiện nên **giữ nguyên**, **sửa**, **rút lại** hay **chưa đủ bằng chứng**. Đề xuất loại khẳng định (dữ kiện đã kiểm chứng / suy luận / giả định / thiếu bằng chứng) và độ tin cậy (cao / trung bình / thấp).
### Bằng chứng bổ sung
Mỗi bằng chứng gồm: nhận định · phân loại (Đã xác minh / Ước tính / Giả định) · tên nguồn · URL đầy đủ dạng văn bản (https://…) · ngày truy cập · ngày công bố · trích dẫn nguyên văn ngắn hoặc vị trí trong bảng · ý nghĩa với phát hiện (ủng hộ hay trái chiều). Phép tính ghi công thức.
### Những điểm chưa xác minh được
Điều gì chưa xác minh được, vì sao (trả phí, không công khai, nguồn mâu thuẫn, chỉ thấy snippet, không duyệt web được…), và bạn đã tìm ở đâu, bằng những truy vấn nào. Ghi đúng những giới hạn truy cập bạn thực sự gặp.
### Nội dung đề xuất sửa
Câu phát hiện đề xuất (hoặc "giữ nguyên"), loại khẳng định và độ tin cậy. Mỗi số trong câu phải có nguồn ở mục Bằng chứng bổ sung.
### Nguồn tham khảo
Danh sách đánh số, mỗi dòng: tiêu đề · URL đầy đủ dạng văn bản thuần (https://…, không hyperlink nhúng, không link rút gọn) · ngày truy cập.`);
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
    if (!hit) { issues.push({ path: '$.audits', finding: it.finding, code: 'missing', message: `Thiếu kết quả cho ${it.finding}.` }); continue; }
    const { a, i } = hit;
    const p = `$.audits[${i}]`;
    const from = issues.length;
    if (!VERDICTS[a.verdict]) issues.push({ path: `${p}.verdict`, code: 'enum', message: `verdict phải là ${Object.keys(VERDICTS).join('|')}.` });
    if (a.verdict === 'revised' && !String(a.revised_statement || '').trim()) issues.push({ path: `${p}.revised_statement`, code: 'required', message: 'revised cần revised_statement.' });
    if (a.revised_claim_type && !C.CLAIM_TYPES[a.revised_claim_type]) issues.push({ path: `${p}.revised_claim_type`, code: 'enum', message: 'claim_type không hợp lệ.' });
    if (a.revised_confidence && !['high', 'medium', 'low'].includes(a.revised_confidence)) issues.push({ path: `${p}.revised_confidence`, code: 'enum', message: 'confidence phải là high|medium|low.' });
    // Self-review may leave the refs out: the finding keeps its own.
    const refs = (it.kind === 'quality' && !(Array.isArray(a.evidence_refs) && a.evidence_refs.length) ? it.original.evidence_refs || [] : Array.isArray(a.evidence_refs) ? a.evidence_refs : []).map(String);
    const unknown = refs.filter((r) => !it.allowed.has(r) && !it.allowed.has(r.replace(/#\d+$/, '')));
    if (unknown.length) issues.push({ path: `${p}.evidence_refs`, code: 'unknown_ref', message: `Ref không có trong bằng chứng đã cho: ${unknown.slice(0, 5).join(', ')}.` });
    const claim = a.revised_claim_type || (a.verdict === 'upheld' ? it.original.claim_type : null);
    if (claim === 'verified_fact' && !refs.some((r) => !/^[a-z_]+\//.test(r))) issues.push({ path: `${p}.evidence_refs`, code: 'fact_without_source', message: 'verified_fact cần ít nhất một nguồn (không chỉ tham chiếu phát hiện khác).' });
    else if (claim === 'verified_fact' && !refs.some((r) => !/^[a-z_]+\//.test(r) && !isReportRef(r))) issues.push({ path: `${p}.evidence_refs`, code: 'fact_from_unverified_report', message: 'Báo cáo RPT do Owner dán chưa được xác minh: verified_fact cần nguồn trong snapshot hoặc bối cảnh ngoài.' });
    const untraced = numbersOutside(a.revised_statement, claim, [it.evidenceText]);
    const proposedClaim = a.verdict === 'upheld' ? it.original.claim_type : (a.revised_claim_type || (a.verdict === 'withdrawn' ? 'missing_evidence' : it.original.claim_type));
    const promotion = (CLAIM_STRENGTH[proposedClaim] || 0) > (CLAIM_STRENGTH[it.original.claim_type] || 0);
    // Evidence re-audit: new evidence alone never raises a claim type. A stronger type must cite the new evidence
    // it rests on and say why; the backend still checks the sources when the Owner applies it.
    if (it.kind === 'evidence' && promotion && !refs.some((r) => (it.newRefs || []).includes(r))) issues.push({ path: `${p}.evidence_refs`, code: 'promotion_without_new_evidence', message: `Nâng ${it.original.claim_type} → ${proposedClaim} phải trích bằng chứng mới (${(it.newRefs || []).join(', ') || '—'}).` });
    if (it.kind === 'evidence' && promotion && String(a.reasoning || '').trim().length < 20) issues.push({ path: `${p}.reasoning`, code: 'promotion_without_reason', message: 'Nâng loại khẳng định cần nêu lý do cụ thể.' });
    if (it.kind === 'quality' && promotion) issues.push({ path: `${p}.revised_claim_type`, code: 'promotion_not_allowed', message: 'Tự rà soát chất lượng chỉ được giữ hoặc hạ loại khẳng định.' });
    if (it.kind === 'evidence' && a.remaining_gaps != null && !Array.isArray(a.remaining_gaps)) issues.push({ path: `${p}.remaining_gaps`, code: 'type', message: 'remaining_gaps phải là mảng chuỗi.' });
    for (const x of issues.slice(from)) x.finding = it.finding;
    out.push({
      finding: it.finding,
      verdict: a.verdict,
      revised: a.verdict === 'upheld' ? null : { statement: clip(a.revised_statement || '', 2000), claim_type: a.revised_claim_type || (a.verdict === 'withdrawn' ? 'missing_evidence' : it.original.claim_type), confidence: a.revised_confidence || null },
      reasoning: clip(a.reasoning || '', 3000),
      evidence_refs: refs.slice(0, 30),
      affects: (Array.isArray(a.affects) ? a.affects : []).map(String).filter((k) => it.findingKeys.has(k) && k !== it.finding).slice(0, 20),
      untraced_numbers: untraced,
      rejected_numbers: (Array.isArray(a.rejected_numbers) ? a.rejected_numbers : []).map((x) => clip(String(x).trim(), 40)).filter((x) => /\d{2}/.test(x) && String(it.original.statement).includes(x)).slice(0, 10),
      // Subset of the untraced numbers that appear only in the Owner-pasted report: still unverified.
      remaining_gaps: (Array.isArray(a.remaining_gaps) ? a.remaining_gaps : []).map((g) => clip(String(g || ''), 500)).filter(Boolean).slice(0, 10),
      promotion,
      report_numbers: it.reportText ? (() => { const miss = new Set(numbersOutside(a.revised_statement, claim, [it.reportText])); return untraced.filter((n) => !miss.has(n)); })() : [],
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
  constructor({ research, seoData = null, rootDir, emit = () => {}, now = () => Date.now(), driveStatus = null, apiEvidence = null, serpAgentBudget = null }) {
    this.research = research;
    /** Core run budget of one agent Quick Audit (tests shorten maxDurationMs). */
    this.serpAgentBudget = serpAgentBudget || SERP_AGENT_BUDGET;
    /** Shared API Capability & Evidence client (api-evidence.js); null = local evidence only. */
    this.apiEvidence = apiEvidence;
    this._sync = new Map();
    this._discovery = new Set();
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
    // The investigation brief carries the GSC snapshot of the websites in scope: the finding's websites, or every
    // cluster website for a market-wide finding (compact, with the cluster total). Internal audit evidence
    // (findingEvidence) is unchanged.
    const siteIds = fe.finding.site_ids.map(Number);
    const gscSites = gscScope(idx, siteIds);
    const contextItems = this.contextItems(contextIds, { siteIds: siteIds.length ? siteIds : null, max: 40 });
    const contextTotal = contextIds.length ? this.contextItems(contextIds, { siteIds: siteIds.length ? siteIds : null, max: LIMITS.items }).length : 0;
    const prompt = externalPrompt({ ctx, fe, objection, contextItems, dependents: deps, all, gscSites, contextTotal });
    return { finding: key, prompt, chars: prompt.length, too_large: prompt.length > LIMITS.promptChars, evidence: fe.evidence.length, gsc_sites: gscSites.length };
  }

  /** JSON evidence packet for one or many findings (larger context for external AI tools). */
  async evidencePacket(ref, findings, { contextIds = [] } = {}) {
    const keys = [...new Set((Array.isArray(findings) ? findings : [findings]).map(findingKey))].slice(0, 200);
    if (!keys.length) throw tagged('invalid', 'Chọn ít nhất một phát hiện.');
    const { session, idx, ctx } = await this.sessionData(ref);
    const deps = dependentsOf(session.result, keys);
    const state = this.auditState(ref);
    // Full GSC of each finding's websites (every cluster website for a market-wide finding), with exact periods:
    // the external prompt only carries a compact summary of it.
    const items = keys.map((k) => {
      const fe = findingEvidence(session, idx, k);
      const gsc = gscScope(idx, fe.finding.site_ids.map(Number)).map((e) => ({ ref: e.ref, site_id: e.site_id, domain: e.domain, gsc: e.gsc }));
      return { ...fe, gsc, dependents: deps.get(k) || [], audits: state.audits.filter((a) => a.finding === k), reports: state.reports && state.reports[k] ? [{ ref: state.reports[k].ref, status: 'unverified', revisions: state.reports[k].revisions.length }] : [] };
    });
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
      gsc_periods: gscPeriods(ctx.gsc_window),
      findings: items,
      external_context: { documents: docs, items: this.contextItems(contextIds, { max: 300 }) },
      response_contract: { contract: AUDIT_CONTRACT, shape: JSON.parse(OUTPUT_SHAPE.replace(/<[^>]*>/g, '')), rules: auditRules().split('\n') },
    };
  }

  // ---- audit queue ------------------------------------------------------------------------------

  auditFile(ref) { return path.join(this.rootDir, 'audits', `${sessionRefArg(ref)}.json`); }
  auditState(ref) {
    const s = readJson(this.auditFile(ref), null) || { contract: AUDIT_CONTRACT, session_ref: ref, queue: [], audits: [], batches: [] };
    if (!s.reports || typeof s.reports !== 'object') s.reports = {};
    if (!Array.isArray(s.serp)) s.serp = [];
    if (!Array.isArray(s.quick_audits)) s.quick_audits = [];
    if (!s.evidence_links || typeof s.evidence_links !== 'object') s.evidence_links = {};
    if (!Array.isArray(s.serp_audits)) s.serp_audits = [];
    if (!Array.isArray(s.trends)) s.trends = [];
    // Owner Skip decisions of the current cycle (this session) and their log: kept in this file, so they survive
    // leaving the screen and restarting Desktop.
    if (!s.skips || typeof s.skips !== 'object') s.skips = {};
    if (!Array.isArray(s.skip_log)) s.skip_log = [];
    // Owner decisions "keep as is" on quality exceptions: hold for that version of the finding, never asked again.
    if (!s.quality_kept || typeof s.quality_kept !== 'object') s.quality_kept = {};
    const run = this.running.get(ref);
    const view = run ? { batch_id: run.batch_id, kind: run.kind || 'objection', items: run.items, ...(run.done != null ? { done: run.done } : {}), provider: run.provider ? { id: run.provider.id, label: run.provider.label, model: run.provider.model } : null,
      // Agent Quick Audit lifecycle: preparing → researching ⇄ collecting (a tool call in flight).
      ...(run.kind === 'serp_audit' ? { phase: run.phase || 'preparing', started_at: run.started_at || null, budget: run.counters ? { ...run.counters } : null, calls: run.calls != null ? run.calls : 0 } : {}) } : null;
    // One agent job per session: an AI re-audit (`running`) or an agent Quick Audit (`serp_running`).
    return { ...s, running: run && run.kind !== 'serp_audit' ? view : null, serp_running: run && run.kind === 'serp_audit' ? view : null };
  }
  saveAudit(ref, s) { const { running, serp_running: serpRunning, ...rest } = s; writeJson(this.auditFile(ref), rest); }

  /**
   * Registers the confirmed counterargument text as finding-scoped external evidence (stable ref per session+finding).
   * Every changed text is a new revision; earlier revisions stay. Status stays `unverified`: the host never verifies it.
   */
  registerReport(s, ref, key, text) {
    const r = s.reports[key] || (s.reports[key] = { ref: reportRef(ref, key), finding: key, kind: 'external_report', origin: 'owner_pasted', status: 'unverified', created_at: this.iso(), updated_at: null, revisions: [] });
    const h = sha(text).slice(0, 16);
    const last = r.revisions[r.revisions.length - 1];
    if (!last || last.sha !== h) r.revisions.push({ rev: r.revisions.length + 1, at: this.iso(), sha: h, chars: text.length, text, urls: urlsIn(text), dates: datesIn(text) });
    r.updated_at = this.iso();
    return r;
  }

  /** The report revision a queued item points at, as an evidence item for the audit prompt. */
  reportItem(s, key, rev = null) {
    const r = s.reports && s.reports[key];
    if (!r || !r.revisions.length) return null;
    const v = r.revisions.find((x) => x.rev === rev) || r.revisions[r.revisions.length - 1];
    return { ref: r.ref, rev: v.rev, sha: v.sha, doc_id: r.ref, doc_name: REPORT_LABEL, type: 'external_report', label: `bản ${v.rev}`, date: v.at.slice(0, 10), at: v.at, collected_at: v.at.slice(0, 10), source_label: 'Owner dán · chưa xác minh', url: v.urls[0] || null, urls: v.urls, text: v.text, unverified: true };
  }

  /**
   * Brings the opinions kept on SEO-OPS into the audit file, as the working copy a run needs. What only this computer
   * has stays as it is. Nothing is sent.
   */
  syncOpinions(ref, session) {
    const s = this.auditState(ref);
    if (!RO.shared(session)) return s;
    const view = RO.withOpinions(session, s);
    const known = new Set(s.audits.map((a) => a.id));
    s.queue = [...view.own, ...view.queue];
    s.audits.push(...view.audits.filter((a) => !known.has(a.id)).map((a) => { const { shared, unshared, ...x } = a; return { ...x, applied: false }; }));
    this.saveAudit(ref, s);
    return this.auditState(ref);
  }

  /** The audit file after reading what other computers wrote (for the older screen, which shows the file itself). */
  async syncedState(ref) { return this.syncOpinions(ref, await this.research.session(sessionRefArg(ref))); }

  /** Attached documents stay on this computer: SEO-OPS gets their id and name. */
  contextNames(ids) { return (ids || []).map((id) => { try { return { id, name: clip(this.context(id).title || id, 200) }; } catch { return { id, name: '' }; } }); }

  /** Writes one opinion on SEO-OPS and takes over what the server then has. `seen` = the version on the user's screen. */
  async saveOpinion(ref, session, { finding, text, contextIds = [], seen = null, source = 'live', at = null }) {
    const f = findingsOf(session.result).get(finding);
    const res = await this.research.opinion(ref, { op: 'save', finding, expected_revision: Number(f.revision || 1), text, contexts: this.contextNames(contextIds), ...(seen && seen.ref ? { opinion_ref: seen.ref, expected_version: Number(seen.version) } : {}), ...(source === 'import' ? { source, ...(at ? { written_at: at } : {}) } : {}) });
    session.opinions = res.opinions;
    return res.opinion;
  }

  /** Sends the agent's answers to the opinions they belong to. A failed one stays here, marked, until it is sent again. */
  async shareResults(ref, audits) {
    const failed = [];
    for (const a of audits) {
      let error = null;
      try {
        await this.research.opinion(ref, { op: 'result', finding: a.finding, expected_revision: Number((a.base && a.base.revision) || 1), opinion_ref: a.opinion_ref, expected_version: a.opinion_version, result: {
          audit_ref: a.id, verdict: a.verdict, revised: a.revised || null, original: a.original, reasoning: a.reasoning || null, remaining_gaps: a.remaining_gaps || [], untraced_numbers: a.untraced_numbers || [],
          provider: a.provider || null, provider_label: a.provider_label || null, model: a.model || null, audited_at: a.at, evidence: (a.evidence || []).slice(0, 30) } });
      } catch (e) { error = clip(e && e.message, 300) || 'Không gửi được.'; failed.push({ finding: a.finding, message: error }); }
      const s = this.auditState(ref);
      const x = s.audits.find((y) => y.id === a.id);
      if (x) { if (error) x.share_error = error; else delete x.share_error; this.saveAudit(ref, s); }
    }
    return failed;
  }

  /** The upload of opinions written on this computer before SEO-OPS kept them, after the user asked for it. */
  async uploadOpinions(ref, { findings = null } = {}) {
    const sessionRef = sessionRefArg(ref);
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này. Đưa lên sau khi lượt chạy kết thúc.');
    const session = await this.research.session(sessionRef);
    const only = Array.isArray(findings) && findings.length ? new Set(findings.map(String)) : null;
    const list = RO.uploadable(session, this.auditState(sessionRef)).filter((x) => !only || only.has(x.finding));
    if (!list.length) throw tagged('invalid', 'Không có ý kiến nào cần đưa lên.');
    const out = { uploaded: 0, failed: [] };
    for (const x of list) {
      try {
        let audit = x.audit;
        if (!x.opinion_ref) {
          const o = await this.saveOpinion(sessionRef, session, { finding: x.finding, text: x.text, contextIds: x.context_ids, source: 'import', at: x.at });
          const s = this.auditState(sessionRef);
          s.queue = s.queue.filter((q) => q.opinion_ref || q.finding !== x.finding);
          const a = audit && s.audits.find((y) => y.id === audit.id);
          if (a) { Object.assign(a, { opinion_ref: o.opinion_ref, opinion_version: o.version }); audit = a; }
          this.saveAudit(sessionRef, s);
        }
        const failed = audit ? await this.shareResults(sessionRef, [audit]) : [];
        if (failed.length) out.failed.push(...failed); else out.uploaded += 1;
      } catch (e) { out.failed.push({ finding: x.finding, message: clip(e && e.message, 300) }); }
    }
    this.syncOpinions(sessionRef, await this.research.session(sessionRef));
    this.emit({ type: 'marketResearch.audit', sessionRef, status: 'uploaded' });
    return out;
  }

  /**
   * Confirms an Owner counterargument: adds it to the queue, or updates the queued item for that finding. A server that
   * keeps opinions gets it first; when it refuses (someone else wrote meanwhile, no connection) nothing is kept here
   * either, and the text stays in the form.
   */
  async queueObjection(ref, { finding, objection, contextIds = [], opinionRef = null, version = null }) {
    const key = findingKey(finding);
    const text = String(objection || '').trim();
    if (text.length < 10) throw tagged('invalid', 'Phản biện quá ngắn (ít nhất 10 ký tự).');
    const { session, all } = await this.sessionData(ref);
    if (!all.has(key)) throw tagged('not_found', `Không tìm thấy phát hiện ${key}.`);
    if (this.running.has(ref)) throw tagged('conflict', 'Đang audit lại; chờ xong rồi thêm phản biện.');
    const s = this.auditState(ref);
    const block = this.blockedOf(session, s).get(key);
    if (block) throw tagged('blocked', `${block.message} Cấu hình công cụ, chạy Quick Audit, nhập dữ liệu hoặc gắn bối cảnh ngoài trước.`, { requirement: block });
    const ids = this.cleanContextIds(contextIds);
    const existing = s.queue.find((q) => q.finding === key);
    if (!existing && s.queue.length >= LIMITS.queue) throw tagged('invalid', `Hàng đợi tối đa ${LIMITS.queue} phát hiện.`);
    const body = clip(text, LIMITS.objection);
    if (RO.shared(session)) {
      const why = RO.refusal(session);
      if (why) throw tagged('conflict', why);
      const o = await this.saveOpinion(ref, session, { finding: key, text: body, contextIds: ids, seen: opinionRef ? { ref: opinionRef, version } : null });
      const mine = this.auditState(ref);
      mine.queue = mine.queue.filter((q) => q.opinion_ref || q.finding !== key);
      this.saveAudit(ref, mine);
      const now = this.syncOpinions(ref, session);
      const q = now.queue.find((x) => x.opinion_ref === o.opinion_ref);
      if (q) { const r = this.registerReport(now, ref, key, body); Object.assign(q, { context_ids: ids, report_ref: r.ref, report_rev: r.revisions[r.revisions.length - 1].rev, last_error: null }); this.saveAudit(ref, now); }
      return this.auditState(ref);
    }
    const rpt = this.registerReport(s, ref, key, body);
    const link = { report_ref: rpt.ref, report_rev: rpt.revisions[rpt.revisions.length - 1].rev };
    if (existing) Object.assign(existing, { objection: body, context_ids: ids, ...link, updated_at: this.iso(), last_error: null });
    else s.queue.push({ id: `aq_${crypto.randomBytes(6).toString('hex')}`, finding: key, objection: body, context_ids: ids, ...link, attempt: session.session.attempt, created_at: this.iso(), updated_at: this.iso(), last_error: null });
    this.saveAudit(ref, s);
    return this.auditState(ref);
  }

  updateQueued(ref, id, { objection, contextIds, version = null }) {
    if (this.running.has(ref)) throw tagged('conflict', 'Đang audit lại; không sửa được hàng đợi lúc này.');
    const s = this.auditState(ref);
    const q = s.queue.find((x) => x.id === id);
    if (!q) throw tagged('not_found', 'Mục không còn trong hàng đợi.');
    if (q.opinion_ref) return this.queueObjection(ref, { finding: q.finding, objection: objection != null ? objection : q.objection, contextIds: contextIds != null ? contextIds : q.context_ids, opinionRef: q.opinion_ref, version: version != null ? version : q.opinion_version });
    if (objection != null) {
      const t = String(objection).trim();
      if (t.length < 10) throw tagged('invalid', 'Phản biện quá ngắn (ít nhất 10 ký tự).');
      q.objection = clip(t, LIMITS.objection);
      const rpt = this.registerReport(s, ref, q.finding, q.objection);
      Object.assign(q, { report_ref: rpt.ref, report_rev: rpt.revisions[rpt.revisions.length - 1].rev });
    }
    if (contextIds != null) q.context_ids = this.cleanContextIds(contextIds);
    q.updated_at = this.iso();
    this.saveAudit(ref, s);
    return this.auditState(ref);
  }

  removeQueued(ref, id, { version = null } = {}) {
    if (this.running.has(ref)) throw tagged('conflict', 'Đang audit lại; không xóa được lúc này.');
    const s = this.auditState(ref);
    if (String(id).startsWith('op_') || s.queue.some((x) => x.id === id && x.opinion_ref)) return this.closeOpinion(ref, String(id), version);
    const before = s.queue.length;
    s.queue = s.queue.filter((x) => x.id !== id);
    if (s.queue.length === before) throw tagged('not_found', 'Mục không còn trong hàng đợi.');
    this.saveAudit(ref, s);
    return this.auditState(ref);
  }

  /** The writer takes an opinion back: closed on SEO-OPS for everyone, kept in the history of the finding. */
  async closeOpinion(ref, id, version = null) {
    const session = await this.research.session(sessionRefArg(ref));
    const q = ((RO.withOpinions(session, this.auditState(ref)) || {}).queue || []).find((x) => x.opinion_ref === id);
    if (!q) throw tagged('not_found', 'Ý kiến này không còn mở trên SEO-OPS.');
    const res = await this.research.opinion(ref, { op: 'close', finding: q.finding, expected_revision: Number(findingsOf(session.result).get(q.finding).revision || 1), opinion_ref: id, expected_version: version != null ? Number(version) : q.opinion_version, reason: 'withdrawn' });
    return this.syncOpinions(ref, { ...session, opinions: res.opinions });
  }

  cleanContextIds(ids) { return [...new Set((Array.isArray(ids) ? ids : []).map(String).filter((x) => /^(ctx|ds)_[a-f0-9]{20}$/.test(x)))].slice(0, 10); }

  /**
   * The provider for a selective audit: exactly the one the Owner selected (global Agent Provider). Never the
   * provider of the original research and never a fallback: a missing or unsupported choice is refused.
   */
  auditProvider(providerId) {
    if (typeof this.research.selectProvider === 'function') { const d = this.research.selectProvider(providerId); return { id: d.id, label: d.label, mock: d.mock }; }
    const id = providerId == null ? '' : String(providerId).trim();
    if (!id) throw tagged('provider_required', 'Chưa chọn Agent Provider. Chọn provider ở thanh trên cùng rồi bấm Audit lại.');
    const p = Object.prototype.hasOwnProperty.call(RESEARCH_PROVIDERS, id) ? RESEARCH_PROVIDERS[id] : null;
    // The mock provider is usable only where Desktop runs the mock research agent (tests / E2E).
    if (!p || (p.mock && this.research.providerId !== id)) {
      const ok = Object.values(RESEARCH_PROVIDERS).filter((x) => !x.mock).map((x) => x.label).join(', ');
      throw tagged('provider_unsupported', `Agent Provider "${id}" chưa hỗ trợ audit lại Market Research (hỗ trợ: ${ok}). Desktop không tự chuyển sang provider khác.`);
    }
    return { id, label: p.label, mock: !!p.mock };
  }

  /**
   * "Audit again (N)": one background agent turn over the queued findings; returns at once. `findings` = only these
   * (the finding panel): the rest of the queue is neither sent to the agent nor changed.
   */
  async auditAgain(ref, { providerId = null, model = null, findings = null } = {}) {
    const sessionRef = sessionRefArg(ref);
    const provider = this.auditProvider(providerId);
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang audit lại phiên này.');
    if (this.research.active && this.research.active.has(sessionRef)) throw tagged('conflict', 'Agent nghiên cứu đang chạy cho phiên này.');
    const only = Array.isArray(findings) && findings.length ? new Set(findings.map(String)) : null;
    const data = await this.sessionData(sessionRef);
    const s = this.syncOpinions(sessionRef, data.session);
    const waitingToRun = RO.runnable(s.queue);
    const queue = only ? waitingToRun.filter((q) => only.has(q.finding)) : waitingToRun;
    if (!queue.length) throw tagged('invalid', only ? 'Phát hiện này chưa có ý kiến phản biện nào được lưu.' : 'Hàng đợi phản biện trống.');
    const blocked = this.blockedOf(data.session, s);
    if (queue.every((q) => blocked.has(q.finding))) throw tagged('blocked', `Các phát hiện trong hàng đợi đang chờ bằng chứng (${[...new Set(queue.map((q) => blocked.get(q.finding).label))].join(', ')}). Audit lại bằng AI sẽ không có thêm dữ liệu; hàng đợi vẫn giữ nguyên.`);
    // The model selected for that provider (Provider settings), resolved now: what is shown is what runs.
    provider.model = model || (await Promise.resolve(this.research.model(provider.id)).catch(() => null)) || null;
    const batchId = `aub_${crypto.randomBytes(6).toString('hex')}`;
    const entry = { batch_id: batchId, items: queue.length, provider, controller: new AbortController() };
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang audit lại phiên này.');
    this.running.set(sessionRef, entry);
    // The final event is sent only after the run is unregistered, so a UI refresh on it never sees "running".
    const p = this.runAudit(sessionRef, batchId, data, provider, entry, { only }).catch((e) => {
      // Defensive: runAudit records its own failures; anything escaping it still ends the batch as failed.
      if (!entry.result) entry.result = { status: 'failed', detail: clip(e && e.message, 300) };
      try {
        const fresh = this.auditState(sessionRef);
        fresh.queue = fresh.queue.map((q) => ({ ...q, status: 'queued' }));
        const b = fresh.batches.find((x) => x.id === batchId);
        if (b && b.status === 'running') Object.assign(b, { status: 'failed', ended_at: this.iso(), error: { kind: (e && e.kind) || 'error', message: clip(e && e.message, 400) } });
        this.saveAudit(sessionRef, fresh);
      } catch { /* state file unreadable: nothing more to restore */ }
    }).finally(() => {
      this.running.delete(sessionRef);
      if (!entry.result) entry.result = { status: 'failed', detail: 'Audit kết thúc không rõ kết quả.' };
      this.emit({ type: 'marketResearch.audit', sessionRef, batchId, provider: { id: provider.id, label: provider.label, model: provider.model }, ...entry.result });
    });
    entry.promise = p;
    return { batch_id: batchId, items: queue.length, provider: { id: provider.id, label: provider.label, model: provider.model } };
  }

  /**
   * Owner accepts one audit result: the backend updates the CURRENT finding of the unapproved draft in place
   * (same id, revision+1, history kept). Approved snapshots are never edited; the backend refuses stale or
   * insufficiently evidenced changes. Locally the audit is marked applied; the report shows the current finding.
   */
  async applyAudit(ref, auditId, { source = 'owner', draft = false } = {}) {
    if (draft) return this.applyInDraft(ref, auditId);
    const a = await this.auditFor(ref, auditId);
    if (!a) throw tagged('not_found', 'Không tìm thấy kết quả audit này.');
    if (a.superseded_by) throw tagged('invalid', 'Kết quả audit này đã có bản mới hơn.');
    if (a.applied) throw tagged('invalid', 'Kết quả audit này đã được áp dụng.');
    if (a.verdict === 'needs_evidence') throw tagged('invalid', 'Kết quả "cần thêm bằng chứng" không thay đổi phát hiện. Bổ sung bằng chứng rồi audit lại.');
    let base = a.base && a.base.revision != null ? a.base : null;
    if (!base) {
      // Audits made before revisions existed: apply against the current finding only if its content is unchanged.
      const session = await this.research.session(sessionRefArg(ref));
      const f = findingsOf(session && session.result).get(a.finding);
      if (!f || f.id == null) throw tagged('not_found', 'Phát hiện không còn trong bản nháp.');
      if (String(f.statement) !== String(a.original && a.original.statement) || f.claim_type !== (a.original && a.original.claim_type)) throw tagged('stale', 'Phát hiện đã đổi sau lần audit này. Audit lại trên nội dung hiện tại.');
      base = { finding_id: Number(f.id), revision: Number(f.revision || 1) };
    }
    const body = {
      session_ref: sessionRefArg(ref), finding: a.finding, ...(base.finding_id != null ? { finding_id: base.finding_id } : {}), expected_revision: base.revision,
      verdict: a.verdict, audit_ref: a.id, decision_source: source, objection: clip(a.objection, 4000), reasoning: clip(a.reasoning, 4000), provider: a.provider ? clip(String(a.provider), 64) : null, model: a.model ? clip(String(a.model), 120) : null, audited_at: a.at,
      untraced_numbers: a.untraced_numbers || [],
      // `evidence` carries source material only. Another finding cited as `section/key` stays in evidence_refs, where the
      // backend checks it against the active findings; sent as a source it is refused ("Ref bằng chứng … không hợp lệ").
      evidence: (a.evidence || []).filter((e) => e && e.ref && e.kind !== 'finding' && !String(e.ref).includes('/')).map((e) => ({ ref: e.ref, title: e.title || null, url: e.url || null, date: e.date || null, excerpt: e.excerpt || null, ...(e.unverified ? { unverified: true } : {}) })).slice(0, 30),
      ...(a.verdict === 'revised' && a.revised ? { revised: { statement: a.revised.statement, claim_type: a.revised.claim_type, confidence: a.revised.confidence, evidence_refs: a.revised.evidence_refs || (a.evidence || []).map((e) => e.ref) } } : {}),
    };
    let res;
    try {
      res = await this.research.applyAudit(ref, body);
    } catch (e) {
      const fresh = this.auditState(ref);
      const x = fresh.audits.find((y) => y.id === auditId);
      if (x) { x.apply_error = { code: e.code || e.kind || 'error', message: clip(e.message, 300), at: this.iso() }; this.saveAudit(ref, fresh); }
      throw e;
    }
    const fresh = this.auditState(ref);
    const x = fresh.audits.find((y) => y.id === auditId);
    if (x) { Object.assign(x, { applied: true, applied_at: this.iso(), decision_source: source, applied_revision: res && res.applied ? res.applied.revision : null, applied_status: res && res.applied ? res.applied.status : null }); delete x.apply_error; }
    this.saveAudit(ref, fresh);
    this.emit({ type: 'marketResearch.audit', sessionRef: ref, status: 'applied', auditId, revision: x ? x.applied_revision : null });
    return res;
  }

  /** One result by id; an answer another computer got is read from SEO-OPS first. */
  async auditFor(ref, auditId) {
    const find = (s) => s.audits.find((x) => x.id === auditId) || null;
    return find(this.auditState(ref)) || find(this.syncOpinions(ref, await this.research.session(sessionRefArg(ref))));
  }

  // ---- Decisions made on the approved report ------------------------------------------------------

  /**
   * The approved report never changes. A decision the Owner makes while reading it goes to the draft that waits for
   * approval: the one already open, or a new one from the report, which also takes along the opinions saved here.
   * Refused when that draft says something else about the finding: the Owner decided on the text they saw.
   */
  async draftFor(ref, finding) {
    if (this.running.has(ref)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này. Quyết định sau khi lượt chạy kết thúc.');
    const session = await this.research.session(ref);
    const seen = findingsOf(session && session.result).get(finding);
    if (!seen) throw tagged('not_found', 'Phát hiện không còn trong báo cáo.');
    if (!session.snapshot || session.session.status !== 'approved') throw tagged('invalid', 'Chỉ dùng cho báo cáo đã duyệt.');
    let created = true;
    let draftRef = null;
    try {
      draftRef = (await this.research.openRevision(session.snapshot.snapshot_ref)).session.session_ref;
    } catch (e) {
      const details = e.body && e.body.error && e.body.error.details;
      if (e.code !== 'market_research_session_open' || !details || !details.session_ref) throw e;
      created = false; draftRef = details.session_ref;
    }
    const draft = await this.research.session(draftRef);
    if (draft.session.status !== 'review') throw tagged('conflict', 'Agent đang làm một báo cáo mới cho nhóm website này. Chờ báo cáo đó xong rồi chọn lại.');
    const now = findingsOf(draft.result);
    this.carryOpinions(ref, draftRef, now, findingsOf(session.result), created ? null : finding);
    const same = now.get(finding);
    if (!same) throw tagged('stale', 'Phát hiện này không còn trong báo cáo đang chờ duyệt.');
    if (String(same.statement) !== String(seen.statement) || same.claim_type !== seen.claim_type) throw tagged('stale', 'Báo cáo đang chờ duyệt đã có nội dung khác cho phát hiện này. Mở báo cáo đó để quyết định.');
    return { ref: draftRef, created };
  }

  /** Copies saved objections, open results and linked documents to the draft, for findings whose text is the same. */
  carryOpinions(from, to, now, before, only = null) {
    const a = this.auditState(from);
    const b = this.auditState(to);
    const fits = (k) => { const x = now.get(k); const y = before.get(k); return (!only || k === only) && x && y && String(x.statement) === String(y.statement) && x.claim_type === y.claim_type; };
    for (const q of a.queue) if (fits(q.finding) && !b.queue.some((x) => x.finding === q.finding)) b.queue.push({ ...q });
    for (const x of a.audits) {
      if (!fits(x.finding) || !x.objection || ['quality', 'evidence'].includes(x.kind) || x.applied || x.superseded_by || b.audits.some((y) => y.id === x.id)) continue;
      const f = now.get(x.finding);
      b.audits.push({ ...x, base: { finding_id: f.id != null ? Number(f.id) : null, revision: Number(f.revision || 1) }, previous_audit_id: null });
    }
    for (const [k, r] of Object.entries(a.reports)) if (fits(k) && !b.reports[k]) b.reports[k] = r;
    for (const [k, ids] of Object.entries(a.evidence_links)) if (fits(k) && !b.evidence_links[k]) b.evidence_links[k] = ids;
    this.saveAudit(to, b);
  }

  /** "Dùng kết luận mới" on the approved report: the verified result goes into the draft, the report stays as it is. */
  async applyInDraft(ref, auditId) {
    const sessionRef = sessionRefArg(ref);
    const a = await this.auditFor(sessionRef, auditId);
    if (!a) throw tagged('not_found', 'Không tìm thấy kết quả audit này.');
    if (a.applied || a.superseded_by) throw tagged('invalid', 'Kết quả này đã được dùng hoặc đã có bản mới hơn.');
    if (!['revised', 'withdrawn'].includes(a.verdict)) throw tagged('invalid', 'Kết quả này không thay đổi phát hiện.');
    const d = await this.draftFor(sessionRef, a.finding);
    const res = await this.applyAudit(d.ref, auditId);
    const s = this.auditState(sessionRef);
    const x = s.audits.find((y) => y.id === auditId);
    if (x) { Object.assign(x, { applied: true, applied_at: this.iso(), decision_source: 'owner', applied_in: d.ref }); this.saveAudit(sessionRef, s); }
    return { ...res, draft_ref: d.ref };
  }

  /** The session behind an approved report (its evidence and opinions live there); null = not found among the latest. */
  async approvedSession(snapshotRef, siteId) {
    const h = await this.research.history(siteId);
    const list = ((h && h.sessions) || []).filter((x) => x.status === 'approved').sort((x, y) => String(y.decided_at || '').localeCompare(String(x.decided_at || ''))).slice(0, 3);
    for (const x of list) { const s = await this.research.session(x.session_ref); if (s && s.snapshot && s.snapshot.snapshot_ref === snapshotRef) return s; }
    return null;
  }

  // ---- Quick Audit → re-audit lifecycle ---------------------------------------------------------

  /**
   * Owner skips findings for the current cycle (this session): no change to the finding (no revision, same claim
   * type, never deleted, still excluded downstream when red). Kept with the audit, evidence refs and reason; a skip
   * holds until evidence it did not cover arrives. Stored on SEO-OPS when the server keeps decisions (then it also
   * ends when the finding changes), otherwise in the local audit state. `seen` = the version of each finding on the
   * user's screen: a finding that changed since is refused, because the decision would be about a text nobody read.
   */
  async skipFindings(ref, findings = [], { reason = null, seen = null } = {}) {
    const sessionRef = sessionRefArg(ref);
    const keys = [...new Set((Array.isArray(findings) ? findings : [findings]).map(String))].slice(0, 200);
    if (!keys.length) throw tagged('invalid', 'Chọn ít nhất một phát hiện.');
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này. Bỏ qua sau khi lượt chạy kết thúc.');
    const session = await this.research.session(sessionRef);
    this.assertDecidable(session);
    const state = this.auditState(sessionRef);
    const rows = new Map(this.evidenceReviewOf(session, state).rows.map((r) => [r.finding, r]));
    const at = this.iso();
    const why = reason ? clip(String(reason), 500) : null;
    const done = [];
    const refused = [];
    for (const k of keys) {
      const r = rows.get(k);
      if (!r || !r.can_skip) { refused.push({ finding: k, message: r ? 'Phát hiện đã được bỏ qua hoặc đã cập nhật.' : 'Phát hiện không thuộc danh sách cần xử lý.' }); continue; }
      if (seen && seen[k] != null && Number(seen[k]) !== (r.revision != null ? r.revision : 1)) { refused.push({ finding: k, message: 'Phát hiện đã đổi nội dung sau khi bạn xem. Đọc nội dung mới rồi quyết định lại.' }); continue; }
      const rec = { finding: k, at, reason: why, session_attempt: session && session.session ? session.session.attempt : null, state_before: r.state,
        evidence_refs: r.refs, audit_id: r.audit ? r.audit.id : null, verdict: r.audit ? r.audit.verdict : null, claim_type: r.claim_type, revision: r.revision };
      done.push(rec);
    }
    if (done.length && RD.canRecord(session)) {
      const sent = await this.recordDecisions(sessionRef, 'skip', done.map((r) => ({ ...r, revision: r.revision != null ? r.revision : 1 })));
      for (const x of sent.failed) refused.push({ finding: x.finding, message: x.message });
      const ok = new Set(sent.ok);
      done.splice(0, done.length, ...done.filter((r) => ok.has(r.finding)).map((r) => ({ ...r, synced: true })));
    }
    // Written after the server answered: the file may have changed meanwhile.
    const fresh = this.auditState(sessionRef);
    for (const rec of done) { fresh.skips[rec.finding] = rec; fresh.skip_log.push({ action: 'skip', ...rec }); }
    this.saveAudit(sessionRef, fresh);
    const keysDone = done.map((r) => r.finding);
    this.emit({ type: 'marketResearch.audit', sessionRef, status: 'skipped', findings: keysDone });
    return { skipped: keysDone.length, findings: keysDone, refused };
  }

  /** A server that keeps decisions but takes none for this report: say so instead of keeping one only here. */
  assertDecidable(session) { const why = RD.refusal(session); if (why) throw tagged('conflict', why); }

  /**
   * Sends decisions to SEO-OPS (each finding answers for itself). A failed call throws: nothing is then kept locally,
   * so one computer never shows a decision the others do not have.
   */
  async recordDecisions(sessionRef, decision, recs, { source = 'live' } = {}) {
    const ok = [];
    const failed = [];
    for (let i = 0; i < recs.length; i += 200) {
      const res = await this.research.reviewDecision(sessionRef, { decision, source, items: recs.slice(i, i + 200).map((r) => ({ finding: r.finding, expected_revision: r.revision,
        ...(r.reason ? { reason: r.reason } : {}), ...(r.reasons && r.reasons.length ? { reasons: r.reasons } : {}), ...(r.evidence_refs ? { evidence_refs: r.evidence_refs } : {}),
        ...(r.audit_id ? { audit_ref: r.audit_id } : {}), ...(r.verdict ? { verdict: r.verdict } : {}), ...(source === 'import' && r.at ? { decided_at: r.at } : {}) })) });
      for (const x of (res && res.results) || []) { if (x.ok) ok.push(x.finding); else failed.push({ finding: x.finding, code: x.code || null, message: x.message || 'Máy chủ không ghi được quyết định.' }); }
    }
    return { ok, failed };
  }

  /**
   * The one upload of decisions made on this computer before SEO-OPS kept them, after the user confirmed it. One the
   * server already has is left as it is there; one whose finding changed meanwhile no longer applies.
   */
  async uploadDecisions(ref) {
    const sessionRef = sessionRefArg(ref);
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này. Đưa lên sau khi lượt chạy kết thúc.');
    const session = await this.research.session(sessionRef);
    const list = RD.uploadable(session, this.auditState(sessionRef));
    if (!list.length) throw tagged('invalid', 'Không có quyết định nào cần đưa lên.');
    const out = { uploaded: 0, failed: [] };
    for (const decision of ['skip', 'keep']) {
      const mine = list.filter((x) => x.decision === decision);
      if (!mine.length) continue;
      const sent = await this.recordDecisions(sessionRef, decision, mine.map((x) => ({ ...x.rec, finding: x.finding, revision: x.revision })), { source: 'import' });
      const s = this.auditState(sessionRef);
      const map = decision === 'skip' ? s.skips : s.quality_kept;
      for (const k of sent.ok) if (map[k]) map[k].synced = true;
      this.saveAudit(sessionRef, s);
      out.uploaded += sent.ok.length;
      out.failed.push(...sent.failed);
    }
    this.emit({ type: 'marketResearch.audit', sessionRef, status: 'uploaded' });
    return out;
  }

  /**
   * The Owner agrees with a finding as it is written, or keeps it after an agent's verdict (`auditId`). Recorded on
   * SEO-OPS as the review decision "keep" for the version on screen (`seen`); the finding itself does not change.
   * A server that keeps no decisions refuses: an agreement only this computer knows would look like a shared one.
   */
  async agreeFinding(ref, finding, { reason = null, seen = null, auditId = null } = {}) {
    const sessionRef = sessionRefArg(ref);
    const k = findingKey(finding);
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này. Quyết định sau khi lượt chạy kết thúc.');
    const session = await this.research.session(sessionRef);
    this.assertDecidable(session);
    if (!RD.canRecord(session)) throw tagged('unsupported', 'Máy chủ SEO-OPS hiện tại chưa lưu được quyết định này.');
    const f = findingsOf(session && session.result).get(k);
    if (!f) throw tagged('not_found', 'Phát hiện không còn trong báo cáo.');
    const found = auditId ? await this.auditFor(sessionRef, auditId) : null;
    const audit = found && found.finding === k ? found : null;
    const { failed } = await this.recordDecisions(sessionRef, 'keep', [{ finding: k, revision: seen != null ? Number(seen) : Number(f.revision || 1), reason: reason ? clip(String(reason), 500) : null, audit_id: audit ? audit.id : null, verdict: audit ? audit.verdict : null }]);
    if (failed.length) throw tagged('conflict', failed[0].message);
    this.emit({ type: 'marketResearch.audit', sessionRef, status: 'kept', findings: [k] });
    return { kept: k };
  }

  /**
   * The Owner stops using a finding, with a reason and without an agent run. SEO-OPS withdraws it from the draft with
   * the same event an applied re-audit uses (decision_source owner, no provider): its text, versions and every source
   * stay stored; only reports still waiting for approval can change.
   */
  async rejectFinding(ref, finding, { reason = '', seen = null, draft = false } = {}) {
    const sessionRef = sessionRefArg(ref);
    const k = findingKey(finding);
    const why = String(reason || '').trim();
    if (why.length < 10) throw tagged('invalid', 'Ghi lý do không dùng phát hiện này (ít nhất 10 ký tự).');
    if (draft) {
      const d = await this.draftFor(sessionRef, k);
      const r = await this.rejectFinding(d.ref, k, { reason: why });
      const s = this.auditState(sessionRef);
      s.queue = s.queue.filter((q) => q.finding !== k);
      this.saveAudit(sessionRef, s);
      return { ...r, draft_ref: d.ref };
    }
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này. Quyết định sau khi lượt chạy kết thúc.');
    const session = await this.research.session(sessionRef);
    this.assertDraft(session, 'bác bỏ phát hiện');
    const f = findingsOf(session && session.result).get(k);
    if (!f) throw tagged('not_found', 'Phát hiện không còn trong báo cáo.');
    const queued = RO.withOpinions(session, this.auditState(sessionRef)).queue.find((q) => q.finding === k) || null;
    const res = await this.research.applyAudit(sessionRef, { session_ref: sessionRef, finding: k, ...(f.id != null ? { finding_id: Number(f.id) } : {}), expected_revision: seen != null ? Number(seen) : Number(f.revision || 1),
      verdict: 'withdrawn', decision_source: 'owner', reasoning: clip(why, 4000), objection: queued ? clip(queued.objection, 4000) : null, audited_at: this.iso() });
    // Its saved objection went along with the decision; the finding is no longer there to be re-audited.
    const fresh = this.auditState(sessionRef);
    fresh.queue = fresh.queue.filter((q) => q.finding !== k);
    this.saveAudit(sessionRef, fresh);
    this.emit({ type: 'marketResearch.audit', sessionRef, status: 'rejected', findings: [k] });
    return { rejected: k, revision: res && res.applied ? res.applied.revision : null };
  }

  /**
   * A finding taken out of the report under review comes back as a new version with the text it had. SEO-OPS refuses when
   * the sources or findings it stands on are no longer there.
   */
  async restoreFinding(ref, finding, { reason = '', seen = null } = {}) {
    const sessionRef = sessionRefArg(ref);
    const k = findingKey(finding);
    const why = String(reason || '').trim();
    if (why.length < 10) throw tagged('invalid', 'Ghi lý do đưa phát hiện trở lại (ít nhất 10 ký tự).');
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này. Quyết định sau khi lượt chạy kết thúc.');
    const session = await this.research.session(sessionRef);
    if (!session.actions || session.actions.can_restore_findings === undefined) throw tagged('unsupported', 'Máy chủ SEO-OPS hiện tại chưa đưa phát hiện trở lại được.');
    const w = ((session.result && session.result.withdrawn) || []).find((x) => `${x.section}/${x.key}` === k);
    if (!w) throw tagged('not_found', 'Phát hiện này không nằm trong danh sách đã rút của báo cáo.');
    const res = await this.research.restoreFinding(sessionRef, { finding: k, finding_id: Number(w.id), expected_revision: seen != null ? Number(seen) : Number(w.revision || 1), reason: clip(why, 4000) });
    this.emit({ type: 'marketResearch.audit', sessionRef, status: 'restored', findings: [k] });
    return { restored: k, revision: res && res.restored ? res.restored.revision : null };
  }

  /** "Mở lại": the Owner reopens a skipped finding (the decision stays in the log). */
  async reopenFinding(ref, finding) {
    const sessionRef = sessionRefArg(ref);
    const k = String(finding || '');
    const session = await this.research.session(sessionRef);
    const rec = RD.withDecisions(session, this.auditState(sessionRef)).skips[k];
    if (!rec) throw tagged('invalid', 'Phát hiện này chưa được bỏ qua.');
    if (rec.server) {
      const { failed } = await this.recordDecisions(sessionRef, 'reopen', [{ finding: k, revision: rec.revision }]);
      if (failed.length) throw tagged('conflict', failed[0].message);
    }
    const state = this.auditState(sessionRef);
    delete state.skips[k];
    state.skip_log.push({ action: 'reopen', finding: k, at: this.iso(), skipped_at: rec.at });
    this.saveAudit(sessionRef, state);
    this.emit({ type: 'marketResearch.audit', sessionRef, status: 'reopened', findings: [k] });
    return { reopened: k };
  }

  /** Findings in the shape the shared lifecycle rule reads (current text, revision, capability still needed). */
  reviewFindings(session) { return ER.reviewFindingsOf(session); }

  /** Where each finding with stored evidence stands (pending / proposed / needs_evidence / stale / updated) and whether a new search is justified. */
  evidenceReviewOf(session, state) { return ER.evidenceReview({ findings: this.reviewFindings(session), state: RD.withDecisions(session, state), now: this.now() }); }

  async evidenceReview(ref) {
    const sessionRef = sessionRefArg(ref);
    const session = await this.research.session(sessionRef);
    return this.evidenceReviewOf(session, this.auditState(sessionRef));
  }

  /**
   * Re-audit, as one agent turn, every finding whose linked stored evidence no re-audit has read yet. Stored evidence
   * only: the agent runs without tools and no SerpApi request is made. Results are proposals; nothing changes
   * until the Owner applies them (applyAudits).
   */
  async evidenceReaudit(ref, { providerId = null, model = null, findings = null } = {}) {
    const sessionRef = sessionRefArg(ref);
    const provider = this.auditProvider(providerId);
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent (audit lại hoặc Quick Audit) cho phiên này.');
    if (this.research.active && this.research.active.has(sessionRef)) throw tagged('conflict', 'Agent nghiên cứu đang chạy cho phiên này.');
    const data = await this.sessionData(sessionRef);
    const state = this.auditState(sessionRef);
    const review = this.evidenceReviewOf(data.session, state);
    const only = Array.isArray(findings) && findings.length ? new Set(findings.map(String)) : null;
    // Only findings whose action is allowed (new evidence, stale, failed run): the same rule as the per-finding button.
    const rows = review.rows.filter((r) => r.action.kind === 'reaudit' && r.action.allowed && (!only || only.has(r.finding)));
    if (!rows.length) {
      const one = only && only.size === 1 ? review.rows.find((r) => only.has(r.finding)) : null;
      throw tagged('invalid', one && one.action.reason ? one.action.reason : 'Không có phát hiện nào có bằng chứng mới cần đánh giá lại.');
    }
    const items = rows.slice(0, LIMITS.queue).map((r) => ({ finding: r.finding, refs: r.refs, objection: `Đánh giá lại với bằng chứng mới đã lưu: ${r.refs.join(', ')}.`, notes: ER.quickAuditNotes(state, r.finding) }));
    provider.model = model || (await Promise.resolve(this.research.model(provider.id)).catch(() => null)) || null;
    const batchId = `aub_${crypto.randomBytes(6).toString('hex')}`;
    const entry = { batch_id: batchId, kind: 'evidence', items: items.length, provider, controller: new AbortController() };
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này.');
    this.running.set(sessionRef, entry);
    const p = this.runAudit(sessionRef, batchId, data, provider, entry, { items }).catch((e) => {
      if (!entry.result) entry.result = { status: 'failed', detail: clip(e && e.message, 300) };
      try {
        const fresh = this.auditState(sessionRef);
        const b = fresh.batches.find((x) => x.id === batchId);
        if (b && b.status === 'running') Object.assign(b, { status: 'failed', ended_at: this.iso(), error: { kind: (e && e.kind) || 'error', message: clip(e && e.message, 400) } });
        this.saveAudit(sessionRef, fresh);
      } catch { /* state file unreadable */ }
    }).finally(() => {
      this.running.delete(sessionRef);
      if (!entry.result) entry.result = { status: 'failed', detail: 'Đánh giá lại kết thúc không rõ kết quả.' };
      this.emit({ type: 'marketResearch.audit', sessionRef, batchId, kind: 'evidence', provider: { id: provider.id, label: provider.label, model: provider.model }, ...entry.result });
      this.emit({ type: 'marketResearch.tools', sessionRef, status: entry.result.status });
    });
    entry.promise = p;
    return { batch_id: batchId, kind: 'evidence', items: items.length, findings: items.map((x) => x.finding), provider: { id: provider.id, label: provider.label, model: provider.model }, serp_requests: 0 };
  }

  /**
   * Owner applies a group of re-audit proposals. Each goes through applyAudit (same finding id, revision + 1,
   * history kept, revision guard on the server). Only proposals still valid are sent; the session must be a draft
   * under review: an approved report is never edited, a rejected one must be reopened first (never done here).
   */
  async applyAudits(ref, auditIds = []) {
    const sessionRef = sessionRefArg(ref);
    const ids = [...new Set((Array.isArray(auditIds) ? auditIds : [auditIds]).map(String))];
    if (!ids.length) throw tagged('invalid', 'Chọn ít nhất một đề xuất.');
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này. Áp dụng sau khi lượt chạy kết thúc.');
    const session = await this.research.session(sessionRef);
    const status = session && session.session && session.session.status;
    if (status !== 'review') {
      throw tagged('not_reviewable', status === 'rejected' ? 'Báo cáo đã bị từ chối. Mở lại báo cáo để xem xét trước khi áp dụng đề xuất.'
        : status === 'approved' ? 'Báo cáo đã duyệt là bản cố định, không áp dụng đề xuất vào bản này.'
          : `Chỉ áp dụng đề xuất cho báo cáo đang chờ duyệt (hiện tại: ${status || 'không rõ'}).`, { status: status || null });
    }
    const review = this.evidenceReviewOf(session, this.auditState(sessionRef));
    const valid = new Map(review.rows.filter((r) => r.state === 'proposed' && r.audit).map((r) => [r.audit.id, r]));
    const results = [];
    for (const id of ids) {
      if (!valid.has(id)) { results.push({ audit_id: id, ok: false, skipped: true, message: 'Đề xuất không còn hợp lệ (đã áp dụng, đã có bản mới, cần thêm bằng chứng hoặc phát hiện đã đổi).' }); continue; }
      const r = valid.get(id);
      try {
        const res = await this.applyAudit(sessionRef, id);
        results.push({ audit_id: id, finding: r.finding, ok: true, revision: res && res.applied ? res.applied.revision : null, status: res && res.applied ? res.applied.status : null });
      } catch (e) {
        results.push({ audit_id: id, finding: r.finding, ok: false, code: e.code || e.kind || 'error', message: clip(e.message, 300) });
      }
    }
    this.emit({ type: 'marketResearch.tools', sessionRef, status: 'applied' });
    return { applied: results.filter((x) => x.ok).length, failed: results.filter((x) => !x.ok && !x.skipped).length, skipped: results.filter((x) => x.skipped).length, results };
  }

  // ---- Quality self-review of a draft (Auto Allow for report findings) -----------------------------

  /** Who handles each finding: settled automatically, waiting for the Agent, a real exception, or missing evidence. */
  qualityReviewOf(session, state) {
    const proposals = this.evidenceReviewOf(session, state).rows.filter((r) => r.state === 'proposed').map((r) => r.finding);
    return Q.qualityReview({ result: session.result, state: RD.withDecisions(session, state), proposals });
  }

  /** Number problems of the whole report (shared/claim-numbers), with the texts in `proposed` in place of the stored ones. */
  numberIssues({ idx, all }, state, proposed = new Map(), dropped = []) {
    const cache = new Map();
    const values = (k) => { if (!cache.has(k)) cache.set(k, rawEvidence(idx, all, k)); return cache.get(k); };
    const rejected = new Map();
    const said = [...Q.qualityAudits(state).values(), ...dropped];
    for (const a of said) for (const n of a.rejected_numbers || []) if (!inEvidence(n, values(a.finding))) rejected.set(n, a.finding);
    return N.reviewNumbers(new Map([...all].map(([k, f]) => [k, proposed.has(k) ? { ...f, ...proposed.get(k) } : f])), { sites: idx.sites, sourced: (k, n) => inEvidence(n, values(k)), rejected });
  }

  /** What an unapplied self-review would leave behind, per finding. */
  proposedOf(audits) {
    return new Map(audits.filter((a) => a.verdict === 'withdrawn' || (a.verdict === 'revised' && a.revised)).map((a) => [a.finding, a.verdict === 'withdrawn' ? { withdrawn: true } : { statement: a.revised.statement, claim_type: a.revised.claim_type }]));
  }

  /** Figures the session data settles are put right in the Agent's text by the host. */
  fixArithmetic(audits, idx) {
    for (const a of audits) {
      if (a.verdict !== 'revised' || !a.revised) continue;
      const text = N.fixNumbers(a.revised.statement, N.checkArithmetic(a.revised.statement, idx.sites).issues);
      if (text) { a.revised.statement = text; a.untraced_numbers = (a.untraced_numbers || []).filter((n) => text.includes(n)); }
    }
  }

  /** finding → what is still wrong with the Agent's answer (format, over-claim, numbers, lowered too far). */
  qualityProblems(v, work, { sessionRef, session, idx, all }) {
    const out = new Map();
    const add = (k, msg) => { if (msg) out.set(k, [...(out.get(k) || []), msg]); };
    for (const x of v.issues) if (x.finding) add(x.finding, x.message);
    this.fixArithmetic(v.audits, idx);
    const ctx = Q.contextOf(session.result);
    const numbers = this.numberIssues({ idx, all }, this.auditState(sessionRef), this.proposedOf(v.audits), v.audits);
    for (const a of v.audits) {
      const w = work.find((x) => x.finding === a.finding);
      if (w.original.claim_type === 'missing_evidence' || a.verdict === 'withdrawn') continue;
      const original = { ...w.original, section: w.fe.section };
      const codes = Q.checkClaim(a.verdict === 'revised' && a.revised ? { ...original, ...a.revised, evidence_refs: a.evidence_refs } : original, ctx);
      const wrong = a.verdict === 'revised' ? codes : codes.filter(Q.isHard);
      if (wrong.length) add(a.finding, `${Q.labelsOf(wrong).join('; ')}. ${Q.fixesOf(wrong).join(' ')}`);
      const nums = numbers.get(a.finding) || [];
      if (nums.length) add(a.finding, `Số liệu: ${nums.map(N.describe).join('; ')}. Sửa theo dữ liệu gốc hoặc bỏ số, giữ phần còn lại.`);
      const known = new Set(N.checkArithmetic(w.original.statement, idx.sites).checked.map((x) => x.raw));
      const lost = a.verdict === 'revised' ? (a.rejected_numbers || []).filter((n) => known.has(String(n).replace(/%$/, ''))) : [];
      if (lost.length) add(a.finding, `Các số ${lost.join(', ')} khớp dữ liệu gốc của đúng website và truy vấn, không thiếu nguồn: giữ lại và bỏ khỏi rejected_numbers.`);
      if (a.untraced_numbers.length) add(a.finding, `Số không có trong bằng chứng: ${a.untraced_numbers.join(', ')}. Bỏ các số này.`);
      if (a.verdict === 'revised' && Q.loweredObservation(original, a.revised, ctx)) add(a.finding, 'Đã hạ cả phát hiện dù số quan sát được có nguồn. Giữ claim_type và confidence cũ cho phần quan sát, chỉ ghi phần diễn giải là giả thuyết.');
    }
    return out;
  }

  /** What rules and arithmetic settle without the Agent: { statement?, claim_type?, confidence? } or null. */
  ruleFix(f, flags, issues, ctx) {
    if (f.claim_type === 'missing_evidence') return null;
    if (Q.isDataRequest(f, ctx)) return Q.optionalNote(f, ctx);
    const text = N.fixNumbers(f.statement, issues || []);
    const fix = { ...(text ? { statement: text } : {}), ...(Q.hostFix(f, flags) || {}) };
    return Object.keys(fix).length ? fix : null;
  }

  assertDraft(session, what) {
    const status = session && session.session && session.session.status;
    if (status === 'review') return;
    throw tagged('not_reviewable', status === 'approved' ? `Báo cáo đã duyệt là bản cố định. Mở bản nháp mới từ báo cáo này để ${what}.`
      : status === 'rejected' ? `Báo cáo đã bị từ chối. Mở lại báo cáo để ${what}.` : `Chỉ ${what} khi báo cáo đang chờ duyệt (hiện tại: ${status || 'không rõ'}).`, { status: status || null });
  }

  /**
   * One Owner action, no per-finding approval: the Agent re-reads the draft in groups and corrects over-claims.
   * Changes that only narrow or weaken a claim are applied at once through the existing apply-audit (same id,
   * revision + 1, history, decision_source = auto); the rest become exceptions. No tools, no paid API.
   *
   * Every finding of the draft is read, once per version (qualityReview `queued`); the rules only decide the order.
   * Each group is saved before the next one starts, so quota, Stop or a crash leaves the unread ones for the next run.
   */
  async qualityRevise(ref, { providerId = null, model = null } = {}) {
    const sessionRef = sessionRefArg(ref);
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này.');
    if (this.research.active && this.research.active.has(sessionRef)) throw tagged('conflict', 'Agent nghiên cứu đang chạy cho phiên này.');
    const data = await this.sessionData(sessionRef);
    this.assertDraft(data.session, 'Agent tự rà soát');
    const state = this.auditState(sessionRef);
    const review = this.qualityReviewOf(data.session, state);
    const queued = review.rows.filter((r) => r.queued);
    if (!queued.length && !this.summaryNeeds(data.session, state)) throw tagged('invalid', 'Agent đã đọc mọi phát hiện của bản nháp này.');
    const itemOf = (numbers) => (r) => {
      const nums = numbers.get(r.finding) || [];
      const why = [Q.labelsOf(r.flags).join('; '), nums.map(N.describe).join('; ')].filter(Boolean).join('; ');
      return { finding: r.finding, flags: r.flags, numbers: nums, objection: why ? `Agent tự rà soát theo quy tắc kết luận: ${why}.` : 'Agent tự rà soát theo quy tắc kết luận.' };
    };
    const itemsOf = (rows, numbers) => { const order = (r) => (r.claim_type === 'missing_evidence' ? 2 : r.flags.length || numbers.has(r.finding) ? 0 : 1); return rows.filter((r) => r.queued).sort((a, b) => order(a) - order(b)).map(itemOf(numbers)); };
    const issues0 = this.numberIssues(data, state);
    const ctx0 = Q.contextOf(data.session.result);
    const byRule = queued.map((r) => ({ ...r, issues: issues0.get(r.finding) || [], fix: this.ruleFix(data.all.get(r.finding), r.flags, issues0.get(r.finding), ctx0) })).filter((r) => r.fix);
    const provider = this.auditProvider(providerId);
    provider.model = model || (await Promise.resolve(this.research.model(provider.id)).catch(() => null)) || null;
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này.');
    const entry = { batch_id: `aub_${crypto.randomBytes(6).toString('hex')}`, kind: 'quality', items: queued.length, done: 0, provider, controller: new AbortController() };
    this.running.set(sessionRef, entry);
    const who = { id: provider.id, label: provider.label, model: provider.model };
    const run = async () => {
      const total = { read: 0, applied: 0, exceptions: 0, kept: 0 };
      const add = (r) => { for (const k of Object.keys(total)) total[k] += r[k] || 0; };
      let unusable = null;
      let now = data;
      let rows = review.rows;
      if (byRule.length) {
        // A rule fix is a new version of the finding: the Agent reads that version, not the text before it.
        add(await this.applyRuleFixes(sessionRef, data, byRule));
        now = await this.sessionData(sessionRef);
        rows = this.qualityReviewOf(now.session, this.auditState(sessionRef)).rows;
      }
      const numbers = this.numberIssues(now, this.auditState(sessionRef));
      const items = itemsOf(rows, numbers);
      entry.items = items.length;
      let first = true;
      for (const group of QC.batches(items, N.linked(numbers))) {
        if (entry.controller.signal.aborted) break;
        const batchId = first ? entry.batch_id : `aub_${crypto.randomBytes(6).toString('hex')}`;
        first = false;
        entry.result = null;
        await this.runAudit(sessionRef, batchId, now, provider, entry, { kind: 'quality', items: group });
        if (entry.result && entry.result.error_kind === 'invalid_output') { unusable = entry.result; continue; } // one bad answer never hides the other groups
        if (!entry.result || entry.result.status !== 'completed') break; // quota, Stop, no connection: the rest stays for the next run
        const settled = await this.settleQuality(sessionRef, batchId, now);
        add(settled);
        entry.done += settled.read;
        this.emit({ type: 'marketResearch.tools', sessionRef, status: 'quality_progress' });
      }
      if (!unusable && !entry.controller.signal.aborted && (!entry.result || entry.result.status === 'completed')) add(await this.settleAcross(sessionRef, provider, entry, itemOf));
      if (unusable && entry.result.status === 'completed') entry.result = unusable;
      if (!entry.result) entry.result = { status: entry.controller.signal.aborted ? 'cancelled' : 'completed' };
      const left = Math.max(0, items.length - total.read);
      if (entry.result.status === 'completed') entry.result.detail = `Agent đã đọc ${total.read} phát hiện, tự sửa ${total.applied}, ${total.exceptions} ngoại lệ cần quyết định`;
      else entry.result.detail = `${entry.result.detail || 'Đã dừng'} Đã đọc ${total.read}/${items.length}; chạy lại sẽ đọc tiếp ${left} phát hiện còn lại.`;
      // The findings are settled: the summaries are brought to the same version. A failure only leaves them out.
      if (entry.result.status === 'completed') {
        const sum = await this.syncSummary(sessionRef, provider, entry);
        if (sum) { entry.result.summary = sum.status; entry.result.detail += sum.status === 'updated' ? '; tóm tắt đã cập nhật theo phát hiện hiện tại' : `; chưa cập nhật được tóm tắt (${sum.detail})`; }
      }
      Object.assign(entry.result, total, { left });
    };
    entry.promise = run().catch((e) => { entry.result = { status: 'failed', detail: clip(e && e.message, 300) }; }).finally(() => {
      this.running.delete(sessionRef);
      this.emit({ type: 'marketResearch.audit', sessionRef, batchId: entry.batch_id, kind: 'quality', provider: who, ...entry.result });
      this.emit({ type: 'marketResearch.tools', sessionRef, status: entry.result.status });
    });
    return { batch_id: entry.batch_id, kind: 'quality', items: queued.length, flagged: queued.filter((r) => r.flags.length).length, by_rule: byRule.length, provider: who };
  }

  /** Sections to rewrite and withdrawn findings to leave out, or null when every summary is current. */
  summaryNeeds(session, state) {
    const n = Q.summaryNeeds(session && session.result, this.qualityReviewOf(session, state).rows);
    return n && n.needed ? n : null;
  }

  /**
   * One turn that rewrites the outdated summaries from the findings still in effect (a withdrawn one is left out).
   * The host keeps only sentences those findings carry; the server refuses the text when the draft changed meanwhile. Older backend: nothing to do.
   */
  async syncSummary(sessionRef, provider, entry) {
    let agent = null;
    let agentSession = null;
    try {
      const session = await this.research.session(sessionRef);
      const needs = this.summaryNeeds(session, this.auditState(sessionRef));
      if (!needs) return null;
      const { sections, without } = needs;
      const batchId = `aus_${crypto.randomBytes(6).toString('hex')}`;
      const prompt = QC.summaryPrompt({ result: session.result, sections, sessionRef, without });
      agent = this.research.createAgent({ providerId: provider.id, web: false, mcp: null });
      agentSession = await agent.createSession({ providerId: provider.id, profile: 'skill-porting', background: true, externalRunId: `mra:${sessionRef}:${batchId}`, budget: AUDIT_BUDGET });
      entry.session = agentSession;
      let turns = 0;
      const turn = async (p) => {
        const r = await agentSession.run({ prompt: p, model: provider.model || null, signal: entry.controller.signal });
        writeJson(path.join(this.rootDir, 'audits', 'turns', `${batchId}.turn-${(turns += 1)}.json`), { prompt: p, answer: r && r.text != null ? String(r.text) : null });
        if (r && r.outcome && r.outcome.status && r.outcome.status !== 'completed') throw tagged(r.outcome.status, r.outcome.status);
        return parseJson(r.text);
      };
      const sites = (await this.sessionData(sessionRef)).idx.sites;
      const read = (a, last) => QC.readSummary(a, { result: session.result, sections, without, sites, last });
      let first = await turn(prompt);
      let text = read(first, false);
      if (!text) { first = await turn(QC.SUMMARY_AGAIN); text = read(first, true); }
      // One correction turn for sentences the findings do not carry and findings left out; what is still open the host settles.
      if (text && turns < AUDIT_BUDGET.maxTurns && text.problems.size) {
        let second = null;
        try { second = await turn(QC.summaryRepairPrompt(text.problems)); } catch (e) { if (entry.controller.signal.aborted) throw e; }
        text = read(QC.mergeSummaries(first, second, text), true);
      }
      if (!text) return { status: 'failed', detail: 'câu trả lời không dùng được' };
      await this.research.syncSummary(sessionRef, { draft_hash: session.actions && session.actions.draft_hash, summary: text.summary, sections: text.sections, rewrite: sections, without, provider: provider.id, model: provider.model || null });
      return { status: 'updated', dropped: text.dropped.length, added: text.added, turns };
    } catch (e) {
      return { status: 'failed', detail: clip(e && e.message, 200) };
    } finally {
      if (agentSession) await agentSession.close().catch(() => {});
      if (agent && typeof agent.shutdown === 'function') await agent.shutdown().catch(() => {});
    }
  }

  /**
   * The groups were read apart. Once: a finding that now contradicts the rest of the report, or keeps a number another
   * group dropped for lack of evidence, is read again with that fact. What was already put to the Agent is not repeated.
   */
  async settleAcross(sessionRef, provider, entry, itemOf) {
    const total = { read: 0, applied: 0, exceptions: 0, kept: 0 };
    const data = await this.sessionData(sessionRef);
    const state = this.auditState(sessionRef);
    const audits = Q.qualityAudits(state);
    const numbers = this.numberIssues(data, state);
    const open = this.qualityReviewOf(data.session, state).rows.filter((r) => r.read && ['auto', 'decided'].includes(r.bucket) && r.source === 'quality'
      && (numbers.get(r.finding) || []).some((x) => Q.HARD_NUMBER.has(x.code) && !((audits.get(r.finding) || {}).number_issues || []).some((y) => y.text === N.describe(x))));
    for (const group of QC.batches(open.map(itemOf(numbers)), N.linked(numbers))) {
      if (entry.controller.signal.aborted) break;
      const batchId = `aub_${crypto.randomBytes(6).toString('hex')}`;
      entry.result = null;
      await this.runAudit(sessionRef, batchId, data, provider, entry, { kind: 'quality', items: group });
      if (!entry.result || entry.result.status !== 'completed') break;
      const r = await this.settleQuality(sessionRef, batchId, data);
      for (const k of ['applied', 'exceptions', 'kept']) total[k] += r[k];
    }
    return total;
  }

  /** Changes a rule settles alone (no Agent), recorded and applied like any other audit. */
  async applyRuleFixes(sessionRef, data, rows) {
    const out = { applied: 0, exceptions: 0, kept: 0 };
    if (!rows.length) return out;
    const state = this.auditState(sessionRef);
    const ids = [];
    for (const r of rows) {
      const f = data.all.get(r.finding);
      const id = `aud_${crypto.randomBytes(6).toString('hex')}`;
      const prev = state.audits.find((x) => x.kind === 'quality' && x.finding === r.finding && !x.superseded_by);
      if (prev) prev.superseded_by = id;
      const refs = (f.evidence_refs || []).map(String);
      state.audits.push({ id, batch_id: null, finding: r.finding, section: f.section, at: this.iso(), session_attempt: data.session.session.attempt, kind: 'quality',
        original: { statement: f.statement, claim_type: f.claim_type, confidence: f.confidence || null, evidence_refs: refs, site_ids: f.site_ids || [] },
        base: { finding_id: f.id != null ? Number(f.id) : null, revision: f.revision != null ? Number(f.revision) : 1 },
        objection: `Quy tắc kết luận: ${[...Q.labelsOf(r.flags), ...r.issues.filter((x) => x.fix).map(N.describe)].join('; ')}.`, context: [], verdict: 'revised', revised: { statement: f.statement, claim_type: f.claim_type, confidence: f.confidence || null, ...r.fix },
        reasoning: [r.issues.some((x) => x.fix) ? `Tính lại từ dữ liệu GSC của phiên: ${r.issues.filter((x) => x.fix).map(N.describe).join('; ')}.` : '', ...Q.fixesOf(r.flags)].filter(Boolean).join(' '), evidence: refs.map((ref) => ({ ref })), untraced_numbers: [], exceptions: [], dependents: [], previous_audit_id: prev ? prev.id : null, remaining_gaps: [], promotion: false,
        provider: 'rule', provider_label: 'Quy tắc tự động', model: null, advisory: true, applied: false });
      ids.push(id);
    }
    this.saveAudit(sessionRef, state);
    for (const id of ids) await this.applyAuto(sessionRef, id, out, data.session);
    return out;
  }

  /** After one group: apply the safe changes, mark the exceptions. */
  async settleQuality(sessionRef, batchId, data) {
    const out = { read: 0, applied: 0, exceptions: 0, kept: 0 };
    const ctx = Q.contextOf(data.session.result);
    const state = this.auditState(sessionRef);
    const mine = state.audits.filter((a) => a.batch_id === batchId && a.kind === 'quality' && !a.superseded_by);
    out.read = mine.length;
    const numbers = this.numberIssues(data, state, this.proposedOf(mine));
    for (const a of mine) {
      if (a.original.claim_type === 'missing_evidence' && a.verdict !== 'upheld') {
        // Read, but a gap stays a gap until its evidence exists: a rewrite neither closes it nor becomes Owner work.
        Object.assign(a, { agent_verdict: a.verdict, verdict: 'upheld', revised: null, untraced_numbers: [] });
      }
      if (Q.gapsOnly(a.original, ctx) && (a.verdict === 'withdrawn' || (a.revised && a.revised.claim_type === 'missing_evidence'))) {
        // A note about gaps that are already listed: it stays an optional note, there is nothing for the Owner to decide.
        const note = Q.isDataRequest({ ...a.original, section: a.section }, ctx) ? Q.optionalNote(a.original, ctx) : null;
        Object.assign(a, { agent_verdict: a.verdict, verdict: note ? 'revised' : 'upheld', revised: note, untraced_numbers: [] });
      }
      if (a.revised) {
        // Same evidence only: what the Agent cites is limited to what the finding already cited.
        const own = (a.original.evidence_refs || []).map(String);
        const cited = a.evidence.map((e) => String(e.ref)).filter((r) => own.includes(r));
        a.revised.evidence_refs = cited.length ? cited : own;
        a.revised.confidence = a.revised.confidence || a.original.confidence || null;
      }
      const after = a.verdict === 'revised' && a.revised ? { ...a.original, ...a.revised, section: a.section } : { ...a.original, section: a.section };
      a.flags_after = Q.checkClaim(after, ctx);
      a.number_issues = (numbers.get(a.finding) || []).map((x) => ({ code: x.code, text: N.describe(x) }));
      // Told once and still too strong, short of a hard over-claim: it stays with low confidence, not as Owner work.
      const soft = (a.verdict === 'revised' && a.flags_after.length && !a.flags_after.some(Q.isHard)) || (a.verdict !== 'withdrawn' && a.number_issues.length && !a.number_issues.some((x) => Q.HARD_NUMBER.has(x.code)));
      // Kept by the Agent although a wording rule still objects: the claim may stand, but not with high confidence.
      const defended = !soft && a.verdict === 'upheld' && after.confidence === 'high' && a.flags_after.length > 0 && !a.flags_after.some(Q.isHard);
      if ((soft && after.confidence !== 'low' || defended) && a.original.claim_type !== 'missing_evidence') {
        const { statement, claim_type: claimType, evidence_refs: refs } = after;
        Object.assign(a, { agent_verdict: a.verdict, verdict: 'revised', revised: { ...(a.revised || {}), statement, claim_type: claimType, evidence_refs: refs, confidence: defended ? 'medium' : 'low' }, host_lowered: true });
      }
      a.exceptions = a.original.claim_type === 'missing_evidence' ? [] : Q.exceptionReasons(a, a.flags_after);
    }
    this.saveAudit(sessionRef, state);
    for (const a of mine) {
      if (a.exceptions.length) out.exceptions += 1;
      else if (a.verdict === 'revised') await this.applyAuto(sessionRef, a.id, out, data.session);
      else out.kept += 1;
    }
    return out;
  }

  /** A refusal by the server (someone else changed the finding, evidence check) becomes an exception, never a retry loop. */
  async applyAuto(sessionRef, id, out, session) {
    const wait = (why) => {
      const s = this.auditState(sessionRef);
      const a = s.audits.find((x) => x.id === id);
      if (a) { a.exceptions = [...new Set([...(a.exceptions || []), why])]; this.saveAudit(sessionRef, s); }
      out.exceptions += 1;
    };
    // A person objected to this finding or decided to keep it: the change waits for a person. SEO-OPS refuses it too
    // (market_research_opinion_open), also for an opinion written after this run read the report.
    const at = this.auditState(sessionRef);
    const proposal = at.audits.find((x) => x.id === id);
    if (proposal && RO.personDecided(session, at, proposal.finding)) return wait('user_opinion');
    try {
      await this.applyAudit(sessionRef, id, { source: 'auto' });
      out.applied += 1;
    } catch (e) {
      wait(e && e.code === 'market_research_opinion_open' ? 'user_opinion' : 'apply_failed');
    }
    return undefined;
  }

  /** Owner's one decision on quality exceptions (a group): `apply` the Agent's proposal or `keep` the finding as is. */
  async resolveQuality(ref, auditIds = [], action = 'apply') {
    const sessionRef = sessionRefArg(ref);
    if (action !== 'apply' && action !== 'keep') throw tagged('invalid', 'Hành động không hợp lệ.');
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này. Quyết định sau khi lượt chạy kết thúc.');
    const session = await this.research.session(sessionRef);
    this.assertDraft(session, 'quyết định ngoại lệ');
    if (action === 'keep') this.assertDecidable(session);
    const state = this.auditState(sessionRef);
    const open = new Map(this.qualityReviewOf(session, state).rows.filter((r) => r.bucket === 'exception' && r.source === 'quality').map((r) => [r.audit.id, r]));
    const results = [];
    for (const id of [...new Set((Array.isArray(auditIds) ? auditIds : [auditIds]).map(String))]) {
      const r = open.get(id);
      if (!r) { results.push({ audit_id: id, ok: false, message: 'Ngoại lệ không còn hiệu lực.' }); continue; }
      if (action === 'keep') {
        const rec = { audit_id: id, revision: r.revision, at: this.iso(), reasons: r.reasons };
        if (RD.canRecord(session)) {
          const { failed } = await this.recordDecisions(sessionRef, 'keep', [{ ...rec, finding: r.finding }]);
          if (failed.length) { results.push({ audit_id: id, finding: r.finding, ok: false, message: failed[0].message }); continue; }
          rec.synced = true;
        }
        const s = this.auditState(sessionRef);
        s.quality_kept[r.finding] = rec;
        this.saveAudit(sessionRef, s);
        results.push({ audit_id: id, finding: r.finding, ok: true });
        continue;
      }
      if (!['revised', 'withdrawn'].includes(r.audit.verdict)) { results.push({ audit_id: id, finding: r.finding, ok: false, message: 'Agent không có đề xuất thay đổi cho phát hiện này.' }); continue; }
      try { const res = await this.applyAudit(sessionRef, id); results.push({ audit_id: id, finding: r.finding, ok: true, revision: res && res.applied ? res.applied.revision : null }); } catch (e) { results.push({ audit_id: id, finding: r.finding, ok: false, message: clip(e.message, 300) }); }
    }
    this.emit({ type: 'marketResearch.tools', sessionRef, status: 'applied' });
    return { action, done: results.filter((x) => x.ok).length, failed: results.filter((x) => !x.ok).length, results };
  }

  async findingHistory(ref, findingId) { return this.research.findingHistory(ref, findingId); }

  async waitAudit(ref) { const e = this.running.get(ref); if (e && e.promise) await e.promise; return this.auditState(ref); }

  // Core's session.cancel() may return a value or a promise: never let it throw into the IPC call.
  stopAudit(ref) { const e = this.running.get(ref); if (!e) return false; e.controller.abort(); if (e.session && e.session.cancel) Promise.resolve().then(() => e.session.cancel()).catch(() => {}); return true; }

  /**
   * One background agent turn over a list of findings, no tools. Three kinds:
   * - objection (default): the Owner's counterargument queue;
   * - evidence (`opts.items`): findings with new stored evidence (Quick Audit), re-audited on that evidence only;
   *   the queue is never touched and no new search is made;
   * - quality (`opts.kind`): the Agent re-reads its own findings against the claim rules, on the original evidence.
   */
  async runAudit(sessionRef, batchId, { session, idx, ctx, all }, selected, entry, opts = {}) {
    const state = this.auditState(sessionRef);
    const evidenceMode = Array.isArray(opts.items); // items given by the caller: the Owner's queue is left alone
    const kind = opts.kind || (evidenceMode ? 'evidence' : 'objection');
    // The Owner's queue, or the part of it this run was started for; the other queued findings keep their state.
    const list = evidenceMode ? opts.items : RO.runnable(state.queue).filter((q) => !opts.only || opts.only.has(q.finding));
    const provider = selected.id;
    const mdl = selected.model || null;
    const batch = { id: batchId, kind, started_at: this.iso(), status: 'running', provider: { id: provider, label: selected.label, model: mdl, profile: 'skill-porting', tools: 'none', selected_by: 'agent_provider' }, session_attempt: session.session.attempt, items: list.map((q) => q.finding), outcomes: [], budget: null, error: null, issues: [] };
    state.batches.unshift(batch);
    if (!evidenceMode) for (const q of list) q.status = 'processing';
    this.saveAudit(sessionRef, state);
    const emit = (status, detail = null) => this.emit({ type: 'marketResearch.audit', sessionRef, batchId, kind: batch.kind, status, detail, provider: { id: provider, label: selected.label, model: mdl } });
    emit('running', `${list.length} phát hiện`);
    let agent = null;
    let agentSession = null;
    try {
      const deps = dependentsOf(session.result, list.map((q) => q.finding));
      const work = [];
      const stale = [];
      const waiting = [];
      const blocked = this.blockedOf(session, state);
      const reqs = T.requirements(session).byFinding;
      const serpN = new Set((state.serp || []).map((e) => String(e.query || '').toLowerCase())).size;
      const serpSources = (state.serp || []).slice(0, 6).map((e) => serpSource(e, serpN));
      const trendSources = (state.trends || []).slice(0, 4).map(trendSource);
      const stored = new Map([...(state.serp || []).map((e) => [e.ref, serpSource(e, serpN)]), ...(state.trends || []).map((e) => [e.ref, trendSource(e)])]);
      for (const q of list) {
        if (!all.has(q.finding)) { stale.push(q); continue; }
        // Evidence-gated: a finding missing a tool's data is not re-audited until that data exists.
        if (kind !== 'quality' && blocked.has(q.finding)) { q.last_error = `Đang chờ bằng chứng: ${blocked.get(q.finding).label}. Chưa audit lại.`; waiting.push(q); continue; }
        const fe0 = findingEvidence(session, idx, q.finding);
        const req = reqs.get(q.finding);
        const withSerp = !evidenceMode && serpSources.length && ((req && req.capability === 'serp_snapshot') || ['search_intent', 'competitors'].includes(fe0.section));
        const withTrend = !evidenceMode && trendSources.length && req && req.capability === 'trend_tool';
        // Evidence re-audit: exactly the stored evidence linked to this finding (what the Quick Audit collected for it).
        const linkedEvidence = evidenceMode ? (q.refs || []).map((r) => stored.get(r)).filter(Boolean) : [];
        const fe = withSerp || withTrend || linkedEvidence.length ? { ...fe0, evidence: [...fe0.evidence, ...(withSerp ? serpSources : []), ...(withTrend ? trendSources : []), ...linkedEvidence] } : fe0;
        const linked = (state.evidence_links || {})[q.finding] || [];
        const ctxItems = this.contextItems([...new Set([...(q.context_ids || []), ...linked])], { siteIds: fe.finding.site_ids.length ? fe.finding.site_ids : null, max: 40 });
        // Queued before reports existed: register the objection now (same stable ref, revision 1).
        if (!evidenceMode && !q.report_ref) { const r0 = this.registerReport(state, sessionRef, q.finding, q.objection); Object.assign(q, { report_ref: r0.ref, report_rev: r0.revisions[r0.revisions.length - 1].rev }); }
        const report = evidenceMode ? null : this.reportItem(state, q.finding, q.report_rev);
        const allowed = new Set([...fe.evidence.map((e) => e.ref), ...ctxItems.map((c) => c.ref), ...(report ? [report.ref] : []), ...all.keys()]);
        for (const e of fe.evidence) if (e.kind === 'source') allowed.add(e.ref.replace(/#\d+$/, ''));
        // The report is citable but not a trace source: its numbers stay untraced (and are listed as report_numbers).
        work.push({ q, fe, ctxItems, report, allowed, deps: deps.get(q.finding) || [], finding: q.finding, original: fe.finding, findingKeys: new Set(all.keys()),
          // Other findings are no source: their own stored evidence is.
          evidenceText: [fe.evidence.filter((e) => e.kind !== 'finding'), rawEvidence(idx, all, q.finding), ctxItems.map((c) => c.text), fe.finding.statement, (q.numbers || []).map((x) => x.expected || null)], reportText: report ? report.text : null,
          ...(kind === 'quality' ? { noSource: rawEvidence(idx, all, q.finding).some((v) => typeof v !== 'string' || v.length > 200) ? unsourcedOf(fe.finding, rawEvidence(idx, all, q.finding), idx.sites).slice(0, 12) : [] } : {}),
          ...(evidenceMode ? { kind, newRefs: linkedEvidence.map((e) => e.ref), notes: q.notes || null } : {}) });
      }
      for (const q of stale) q.last_error = 'Phát hiện không còn trong kết quả hiện tại (phiên đã chạy lại).';
      batch.waiting = waiting.map((q) => q.finding);
      this.saveAudit(sessionRef, state);
      if (!work.length) throw tagged(waiting.length ? 'blocked' : 'stale', waiting.length ? 'Các phát hiện trong hàng đợi đang chờ bằng chứng.' : 'Các phát hiện trong hàng đợi không còn trong kết quả hiện tại.');
      const prompt = kind === 'quality' ? QC.reviewPrompt({ ctx, work, sites: idx.sites, renderEvidence }) : evidenceMode ? evidenceAuditPrompt(ctx, work) : auditPrompt(ctx, work);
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
      const answer = parseJson(r.text);
      let v = validateAudit(answer, work);
      if (kind === 'quality') {
        // One correction turn for everything that is wrong, and only for the findings that need it.
        const problems = this.qualityProblems(v, work, { sessionRef, session, idx, all });
        const usable = v.audits.length > 0;
        if (problems.size || !usable) {
          batch.issues = v.issues.slice(0, 20);
          let second = null;
          try { r = await turn(usable ? QC.repairPrompt(problems) : `MR_AUDIT_REPAIR — câu trả lời không đọc được. Trả lại TOÀN BỘ JSON ${AUDIT_CONTRACT}, không giải thích.`); second = parseJson(r.text); } catch (e) { if (entry.controller.signal.aborted || !usable) throw e; }
          const bad = new Set(v.issues.map((x) => x.finding));
          const fixed = validateAudit(usable ? QC.mergeAnswers(answer, second, new Set(problems.keys())) : second, work);
          this.fixArithmetic(fixed.audits, idx);
          const still = new Set(fixed.issues.map((x) => x.finding));
          const audits = work.map((w) => fixed.audits.find((a) => a.finding === w.finding && !still.has(w.finding)) || (bad.has(w.finding) ? null : v.audits.find((a) => a.finding === w.finding))).filter(Boolean);
          // A finding without a usable answer stays unread for the next run; it never hides the others.
          if (!audits.length) throw tagged('invalid_output', `Kết quả audit vẫn sai: ${(fixed.issues.length ? fixed : v).issues.slice(0, 3).map((x) => x.message).join('; ')}`, { issues: fixed.issues });
          v = { ok: true, issues: [], audits };
          batch.repaired = [...problems.keys()];
        }
      } else if (!v.ok) {
        batch.issues = v.issues.slice(0, 20);
        r = await turn(`MR_AUDIT_REPAIR — sửa đúng các lỗi sau và trả lại TOÀN BỘ JSON ${AUDIT_CONTRACT}, không giải thích:\n${v.issues.slice(0, 30).map((x) => `- ${x.path}: ${x.code} — ${x.message}`).join('\n')}`);
        v = validateAudit(parseJson(r.text), work);
        if (!v.ok) throw tagged('invalid_output', `Kết quả audit vẫn sai: ${v.issues.slice(0, 3).map((x) => x.message).join('; ')}`, { issues: v.issues });
      }
      const fresh = this.auditState(sessionRef);
      const done = new Set();
      for (const a of v.audits) {
        const w = work.find((x) => x.finding === a.finding);
        const prev = fresh.audits.find((x) => x.finding === a.finding && !x.superseded_by && (x.kind === 'quality') === (kind === 'quality'));
        const id = `aud_${crypto.randomBytes(6).toString('hex')}`;
        if (prev) prev.superseded_by = id;
        const dependents = [...new Set([...w.deps, ...a.affects])].map((k) => ({ finding: k, via: w.deps.includes(k) ? 'evidence_ref' : 'agent', statement: clip((all.get(k) || {}).statement, 300) }));
        fresh.audits.push({
          id, batch_id: batchId, finding: a.finding, section: w.fe.section, at: this.iso(), session_attempt: session.session.attempt,
          original: { statement: w.original.statement, claim_type: w.original.claim_type, confidence: w.original.confidence, evidence_refs: w.original.evidence_refs, site_ids: w.original.site_ids },
          // The draft finding version this audit read; applying it later is refused by the backend if it changed.
          base: { finding_id: w.original.id != null ? w.original.id : null, revision: w.original.revision != null ? w.original.revision : null },
          kind: batch.kind, objection: w.q.objection || null, context: w.ctxItems.map((c) => ({ ref: c.ref, doc_id: c.doc_id, doc_name: c.doc_name, date: c.date || c.collected_at })).slice(0, 40),
          verdict: a.verdict, revised: a.revised, reasoning: a.reasoning,
          report: w.report ? { ref: w.report.ref, rev: w.report.rev, sha: w.report.sha, at: w.report.at, status: 'unverified' } : null,
          evidence: a.evidence_refs.map((ref) => {
            if (w.report && ref === w.report.ref) return { ref, title: REPORT_LABEL, url: w.report.url, date: w.report.at, excerpt: clip(w.report.text, 400), unverified: true, rev: w.report.rev };
            const e = w.fe.evidence.find((x) => x.ref === ref || x.ref.replace(/#\d+$/, '') === ref) || w.ctxItems.find((c) => c.ref === ref);
            return e ? { ref, title: e.title || e.doc_name || e.statement || null, url: e.url || null, date: e.retrieved_at || e.date || null, excerpt: clip(e.excerpt || e.text || e.statement || '', 400) } : { ref };
          }),
          untraced_numbers: a.untraced_numbers, ...(kind === 'quality' ? { rejected_numbers: a.rejected_numbers || [], unsourced_numbers: numbersOutside(a.verdict === 'revised' && a.revised ? a.revised.statement : w.original.statement, w.original.claim_type, rawEvidence(idx, all, a.finding)) } : {}), report_numbers: a.report_numbers, dependents, previous_audit_id: prev ? prev.id : null,
          // What this re-audit was given (all linked evidence), what is still missing, and whether it proposes a stronger claim type.
          evidence_basis: kind === 'evidence' ? w.newRefs : undefined, remaining_gaps: a.remaining_gaps, promotion: a.promotion,
          provider: provider, provider_label: selected.label, model: mdl, advisory: true, applied: false,
          ...(w.q.opinion_ref ? { opinion_ref: w.q.opinion_ref, opinion_version: w.q.opinion_version } : {}),
        });
        done.add(a.finding);
      }
      const ran = new Set(RO.runnable(fresh.queue).filter((q) => done.has(q.finding)).map((q) => q.id));
      if (!evidenceMode) fresh.queue = fresh.queue.filter((q) => !ran.has(q.id)).map((q) => ({ ...q, status: 'queued', ...(batch.waiting.includes(q.finding) ? { last_error: (state.queue.find((x) => x.finding === q.finding) || {}).last_error || null } : {}) }));
      const b = fresh.batches.find((x) => x.id === batchId);
      Object.assign(b, batch, { status: 'completed', ended_at: this.iso(), audited: [...done], stale: stale.map((q) => q.finding) });
      this.saveAudit(sessionRef, fresh);
      if (kind === 'objection') await this.shareResults(sessionRef, fresh.audits.filter((a) => a.batch_id === batchId && a.opinion_ref));
      entry.result = { status: 'completed', detail: `${done.size} phát hiện đã ${kind === 'quality' ? 'được Agent tự rà soát' : evidenceMode ? 'được đánh giá lại với bằng chứng mới' : 'audit lại'}` };
    } catch (e) {
      // Failure or stop: the queue (objections, context, reports) stays as it was, ready for another run.
      const who = `${selected.label}${mdl ? ` / ${mdl}` : ''}`;
      const msg = `${who}: ${e.message}`;
      const fresh = this.auditState(sessionRef);
      if (!evidenceMode) fresh.queue = fresh.queue.map((q) => (opts.only && !opts.only.has(q.finding) ? q : { ...q, status: 'queued', last_error: /không còn trong kết quả|Đang chờ bằng chứng/.test(q.last_error || '') ? q.last_error : clip(msg, 300) }));
      const b = fresh.batches.find((x) => x.id === batchId);
      if (b) Object.assign(b, batch, { status: entry.controller.signal.aborted ? 'cancelled' : 'failed', ended_at: this.iso(), error: { kind: e.kind || 'error', message: clip(msg, 400) } });
      this.saveAudit(sessionRef, fresh);
      entry.result = { status: entry.controller.signal.aborted ? 'cancelled' : 'failed', error_kind: e.kind || 'error', detail: clip(msg, 300) };
    } finally {
      if (agentSession) await agentSession.close().catch(() => {});
      if (agent && typeof agent.shutdown === 'function') await agent.shutdown().catch(() => {});
    }
  }

  // ---- tool readiness, SERP Quick Audit, evidence links ------------------------------------------

  blockedOf(session, s) { return T.blockedFindings({ session, serp: (s && s.serp) || [], trends: (s && s.trends) || [], datasets: importsOf(session), links: (s && s.evidence_links) || {} }); }
  checksFile() { return path.join(this.rootDir, 'tool-checks.json'); }
  toolChecks() { const c = readJson(this.checksFile(), null) || {}; return { checks: c.checks || {}, seen: c.seen || {} }; }

  /**
   * Shared evidence for one session (API Capability & Evidence layer). Loads what any Desktop of the Owner stored
   * for this session (consumer_ref = session) and uploads, once per ref, SERP evidence only this Desktop holds
   * (dry run first; duplicates are harmless). Local queue, audits and reports are never touched. Errors only set the
   * returned state: `unavailable` (older backend → local evidence only) or `unknown` (try again later).
   * One sync per session at a time; the client's cache and backoff keep it from polling.
   */
  async syncServerEvidence(sessionRef, { force = false } = {}) {
    const ev = this.apiEvidence;
    if (!ev) return { state: 'none', added: 0, uploaded: 0, error: null };
    if (this._sync.has(sessionRef)) return this._sync.get(sessionRef);
    const p = (async () => {
      const out = { state: 'available', added: 0, uploaded: 0, rejected: 0, error: null };
      try {
        const [serpList, trendList] = await Promise.all([ev.evidenceList({ capability: 'serp_snapshot', limit: 200 }, { force }), ev.evidenceList({ capability: 'trend_tool', limit: 200 }, { force })]);
        const rows = [...((serpList && serpList.evidence) || []), ...((trendList && trendList.evidence) || [])];
        const onServer = new Set(rows.map((r) => r.ref));
        const s0 = this.auditState(sessionRef);
        const have = new Set([...s0.serp, ...s0.trends].map((e) => e.ref));
        const missing = rows.filter((r) => r && r.consumer_ref === sessionRef && !have.has(r.ref)).map((r) => r.ref).slice(0, 100);
        const full = missing.length ? await ev.evidenceList({ refs: missing, withPayload: true, limit: 100 }, { force }) : { evidence: [] };
        const s = this.auditState(sessionRef); // re-read: writes made meanwhile (queue, audits) are kept
        const known = new Set([...s.serp, ...s.trends].map((e) => e.ref));
        for (const row of (full && full.evidence) || []) {
          if (!row || !row.payload || known.has(row.ref)) continue;
          (row.capability === 'trend_tool' ? s.trends : s.serp).push(fromServerEvidence(row));
          known.add(row.ref);
          out.added++;
        }
        for (const e of s.serp) if (onServer.has(e.ref) && !e.server_synced) e.server_synced = true;
        // One-time upload of evidence captured before the shared store existed (or on a backend without it).
        const local = s.serp.filter((e) => !e.server_synced && !e.server_sync && e.origin !== 'server' && e.provenance && e.provenance.search_id).slice(0, 50);
        if (local.length) {
          const conn = local.find((e) => e.connection_id != null);
          const opts = { connectionRef: conn ? `serp:${conn.connection_id}` : null, sourceLabel: 'seo-ops-desktop' };
          const dry = await ev.recover(local, { ...opts, dryRun: true });
          const res = new Map(((dry && dry.results) || []).map((r) => [r.ref, r]));
          const toStore = local.filter((e) => { const r = res.get(e.ref); return r && r.ok && r.would_store; });
          const stored = toStore.length ? await ev.recover(toStore, opts) : { results: [] };
          const done = new Map(((stored && stored.results) || []).map((r) => [r.ref, r]));
          for (const e of local) {
            const r = done.get(e.ref) || res.get(e.ref);
            if (r && r.ok) { e.server_synced = true; if (done.has(e.ref) && !done.get(e.ref).duplicate) out.uploaded++; }
            else if (r) { e.server_sync = { status: 'rejected', at: this.iso(), issues: (r.issues || []).slice(0, 5) }; out.rejected++; }
          }
        }
        s.serp.sort(byNewest); s.trends.sort(byNewest);
        s.serp = s.serp.slice(0, 100); s.trends = s.trends.slice(0, 40);
        s.server_sync = { at: this.iso(), state: 'available', added: out.added, uploaded: out.uploaded };
        this.saveAudit(sessionRef, s);
      } catch (e) {
        out.state = e.evidenceClass === 'unavailable' || e.code === 'server_evidence_unavailable' ? 'unavailable' : 'unknown';
        out.error = clip(e.message, 300);
      }
      return out;
    })().finally(() => this._sync.delete(sessionRef));
    this._sync.set(sessionRef, p);
    return p;
  }

  /** Shared-store status for the bar: state, SerpApi quota on SEO-OPS and capability discovery (cached reads). */
  async serverEvidenceStatus({ force = false } = {}) {
    const ev = this.apiEvidence;
    if (!ev) return { state: 'none', error: null, quota: null, discovery: [] };
    const [quota, caps] = await Promise.all([
      ev.quota('serpapi', { force }).catch(() => null),
      ev.capabilities({ force }).catch(() => null),
    ]);
    const q = quota && Array.isArray(quota.providers) ? quota.providers.find((p) => p.provider === 'serpapi') || null : null;
    const discovery = ((caps && caps.connections) || []).filter((c) => c.configured && c.discovery && /^serp:/.test(c.connection_ref || '')).map((c) => ({ connection_ref: c.connection_ref, provider: c.provider, due: !!c.discovery.due, reason: c.discovery.reason || null, last_run_at: c.discovery.last_run_at || null }));
    const st = ev.status();
    return { state: st.state, error: st.error, checked_at: st.checked_at, quota: q ? { used: q.used, failed: q.failed, refused_runs: q.refused_runs, daily_cap: q.daily_cap, used_today: q.used_today, remaining_today: q.daily_cap != null ? Math.max(0, q.daily_cap - (q.used_today || 0)) : null } : null, discovery };
  }

  /** Trends through the shared layer: needs the api-evidence workflow and a SerpApi trend_tool tag that is not failed/unknown. */
  trendsOn(tools) {
    if (!this.apiEvidence || this.apiEvidence.status().state === 'unavailable') return false;
    const row = ((tools && tools.tools) || []).find((t) => t.provider === 'serpapi' && t.active);
    const tag = row ? tagState(row, 'trend_tool') : null;
    return !!tag && !['failed', 'unknown'].includes(tag.state);
  }

  /**
   * Readiness bar for a website's cluster and (optionally) a session: API Connections from SEO-OPS (with the shared
   * capability tags), Desktop web tools, Quick Audit checks, SERP / Trends evidence (shared store + this Desktop),
   * attached imports and linked context. `refresh` (Owner "Làm mới") drops the caches and the failure backoff.
   * Writes only bookkeeping: newly seen connections, evidence mirrored from / uploaded to the shared store.
   */
  async toolReadiness(siteId, ref = null, { providerId = null, refresh = false } = {}) {
    if (refresh && this.apiEvidence) this.apiEvidence.refresh();
    let session = null;
    // Fail closed: when the session cannot be read, requirements are UNKNOWN (never "nothing is blocked").
    let sessionError = null;
    let input = null;
    if (ref) {
      try { const d = await this.sessionData(ref); session = d.session; input = d.idx.input; } catch { session = await this.research.session(sessionRefArg(ref)).catch((e) => { sessionError = { kind: e.kind || 'error', message: clip(e.message, 300) }; return null; }); }
    }
    const [discovery, tools, sync] = await Promise.all([
      siteId != null ? Promise.resolve(this.research.discover(siteId, { providerId, selected: true })).catch(() => null) : null,
      Promise.resolve(this.research.tools()).catch((e) => ({ error: { kind: e.kind || 'error', message: clip(e.message, 300) }, tools: [] })),
      ref ? this.syncServerEvidence(sessionRefArg(ref), { force: refresh }) : Promise.resolve(null),
    ]);
    const server = await this.serverEvidenceStatus({ force: false });
    const { checks, seen } = this.toolChecks();
    const s = ref ? this.auditState(sessionRefArg(ref)) : { serp: [], trends: [], evidence_links: {}, quick_audits: [], serp_audits: [] };
    const datasets = importsOf(session);
    const items = T.readiness({ session, discovery, tools, toolsError: tools.error || null, requirementsUnknown: !!sessionError, checks, serp: s.serp, trends: s.trends, datasets, links: s.evidence_links, seen, now: this.now() });
    const blocked = T.blockedFindings({ session, serp: s.serp, trends: s.trends, datasets, links: s.evidence_links });
    // Evidence sufficiency of findings that are no longer blocked: what the evidence covers, separate from the tool colour.
    const sufficiency = {};
    for (const r of T.requirements(session).byFinding.values()) {
      if (blocked.has(r.finding)) continue;
      const cov = T.coverage(r.capability, { serp: s.serp, trends: s.trends, datasets, now: this.now() });
      const linked = (s.evidence_links[r.finding] || []).length;
      sufficiency[r.finding] = { capability: r.capability, level: cov.level === 'none' && linked ? 'owner_context' : cov.level, queries: cov.queries, imports: cov.imports, stale: cov.stale || 0, linked_context: linked,
        note: cov.level !== 'none' ? cov.note : `Bằng chứng do Owner gắn (${linked} tài liệu bối cảnh, chưa xác minh). Đủ để audit lại, chưa phải dữ liệu đo trực tiếp.` };
    }
    const fresh = (tools.tools || []).filter((t) => t.active && t.connection_id != null && seen[t.provider] !== t.connection_id);
    if (fresh.length) { const c = readJson(this.checksFile(), null) || {}; c.seen = { ...(c.seen || {}), ...Object.fromEntries(fresh.map((t) => [t.provider, t.connection_id])) }; writeJson(this.checksFile(), c); }
    const market = String((input && input.research_market) || 'VN').toLowerCase();
    const trends = this.trendsOn(tools);
    const reqs = session ? [...T.requirements(session).byFinding.values()] : [];
    return {
      checked_at: this.iso(), session_ref: ref || null, items, blocked: Object.fromEntries(blocked), sufficiency, requirements_unknown: !!sessionError, session_error: sessionError,
      new_connections: fresh.map((t) => ({ provider: t.provider, label: t.label, quick_audit: !!t.quick_audit, capabilities: t.capabilities })),
      tools_error: tools.error || null, config_path: tools.config_path || '/seo/settings/api',
      // Which tools can supply each capability (tool catalogue, import profiles, API Connections) and what is really on hand.
      sources: evidenceSources({ tools, toolsError: tools.error || null, serp: s.serp, trends: s.trends, imports: (session && session.imports) || [], files: (discovery && discovery.datasets) || [] }),
      // Shared API Capability & Evidence layer: unknown/unavailable never mean "no evidence" or "no capability".
      server_evidence: { ...server, sync: sync || null },
      quick_audit: { max_queries: tools.quick_audit_max_queries || 3, suggested: T.suggestQueries(input), defaults: { gl: /^[a-z]{2}$/.test(market) ? market : 'vn', hl: String((input && input.research_language) || 'vi').slice(0, 5), device: 'desktop' }, last: s.quick_audits[0] || null, checks,
        // Agent-driven Quick Audit (default): the selected provider picks the queries; Desktop enforces the budget,
        // the server its daily cap and the provider's credits.
        agent: {
          max_requests: SERP_AGENT_MAX, findings: reqs.filter((r) => r.capability === 'serp_snapshot').map((r) => r.finding), trend_findings: trends ? reqs.filter((r) => r.capability === 'trend_tool').map((r) => r.finding) : [],
          tools: ['serp_search', ...(trends ? ['trend_search'] : [])], stored_evidence: s.serp.length + s.trends.length,
          server_budget: server.quota ? { daily_cap: server.quota.daily_cap, used_today: server.quota.used_today, remaining_today: server.quota.remaining_today } : null,
          last: (s.serp_audits || [])[0] || null, running: s.serp_running || null,
        } },
      serp: s.serp.map(serpSummary),
      trends: s.trends.map(trendSummary),
      links: s.evidence_links,
    };
  }

  qaBody({ queries = [], gl = null, hl = null, device = null, location = null } = {}) {
    const qs = [...new Set((Array.isArray(queries) ? queries : []).map((q) => String(q || '').trim().slice(0, 120)).filter(Boolean))];
    if (!qs.length || qs.length > 3) throw tagged('invalid', 'Quick Audit cần 1–3 truy vấn.');
    return { queries: qs, ...(gl && /^[a-z]{2}$/i.test(gl) ? { gl: String(gl).toLowerCase() } : {}), ...(hl && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(hl) ? { hl: String(hl) } : {}), ...(['desktop', 'mobile', 'tablet'].includes(device) ? { device } : {}), ...(location ? { location: String(location).slice(0, 120) } : {}) };
  }

  /** Quick Audit plan: requests it will use and searches left (no search is made). */
  async quickAuditPlan(ref, opts = {}) {
    const sessionRef = sessionRefArg(ref);
    return this.research.serpQuickAudit({ session_ref: sessionRef, ...this.qaBody(opts), dry_run: true });
  }

  /**
   * Runs the SERP Quick Audit (1–3 SerpApi searches on SEO-OPS), saves each result as SERP evidence with its
   * provenance, records the check for the connection and reports the findings it concerns. It never starts a
   * research run or an AI audit.
   */
  async quickAudit(ref, opts = {}) {
    const sessionRef = sessionRefArg(ref);
    const body = this.qaBody(opts);
    if (this.qaRunning) throw tagged('conflict', 'Đang chạy Quick Audit.');
    const session = await Promise.resolve(this.research.session(sessionRef)).catch(() => null);
    const before = new Set(this.blockedOf(session, this.auditState(sessionRef)).keys());
    const id = `qa_${crypto.randomBytes(6).toString('hex')}`;
    const at = this.iso();
    this.qaRunning = true;
    let res;
    try {
      res = await this.research.serpQuickAudit({ session_ref: sessionRef, ...body });
    } catch (e) {
      const s = this.auditState(sessionRef);
      const msg = clip(e.message, 400);
      const quota = e.code === 'api_quota_exceeded';
      s.quick_audits = [{ id, at, provider: 'serpapi', queries: body.queries, status: quota ? 'refused' : 'failed', requests_used: quota ? 0 : null, error: { kind: quota ? 'quota_exceeded' : e.kind || e.code || 'error', message: msg, ...(quota && e.body && e.body.error && e.body.error.details ? { reason: e.body.error.details.reason || null } : {}) }, refs: [], affected_findings: [], unlocked: [] }, ...s.quick_audits].slice(0, 20);
      this.saveAudit(sessionRef, s);
      // A quota refusal is not a connection failure: the tool's state is left as it was.
      if (!quota) {
        const c = readJson(this.checksFile(), null) || {};
        c.checks = c.checks || {};
        c.checks.serpapi = { ...(c.checks.serpapi || {}), last: { ok: false, at, error: msg, requests_used: null } };
        writeJson(this.checksFile(), c);
      }
      this.emit({ type: 'marketResearch.tools', sessionRef, status: quota ? 'refused' : 'failed' });
      // Server quota guard: refused before any request; shown as such and never retried automatically.
      throw tagged(quota ? 'quota_exceeded' : e.kind || 'error', quota ? `Chưa xác định / vượt giới hạn: ${msg}` : `Quick Audit lỗi: ${msg}`, { code: e.code || null });
    } finally { this.qaRunning = false; }
    const results = Array.isArray(res && res.results) ? res.results : [];
    const connectionId = res && res.plan ? res.plan.connection_id : null;
    // Server ref when the shared layer stored it (reused results included); the local formula is the fallback.
    const evidence = results.filter((r) => r.ok && r.evidence).map((r) => { const sref = r.ref || r.evidence.ref || null; const e = { ...r.evidence, provider: 'serpapi', connection_id: connectionId, retrieved_at: r.evidence.retrieved_at || res.ran_at || at, quick_audit_id: id, ...(sref ? { server_synced: true } : {}), ...(r.reused ? { reused_from_server: true } : {}) }; return { ...e, ref: sref || serpRef(e) }; });
    const s = this.auditState(sessionRef);
    const have = new Set(s.serp.map((e) => e.ref));
    s.serp = [...evidence.filter((e) => !have.has(e.ref)), ...s.serp].slice(0, 100);
    const after = this.blockedOf(session, s);
    const affected = [...T.requirements(session).byFinding.values()].filter((r) => r.capability === 'serp_snapshot').map((r) => r.finding);
    const status = evidence.length === results.length && results.length ? 'completed' : evidence.length ? 'partial' : 'failed';
    const features = [...new Set(evidence.flatMap((e) => Object.entries(e.features || {}).filter(([, f]) => f.status === 'present').map(([k]) => k)))];
    const rec = {
      id, at, ran_at: res.ran_at || at, provider: 'serpapi', connection_id: connectionId, queries: body.queries, config: res.plan ? res.plan.config : null,
      requests_used: res.requests_used != null ? res.requests_used : results.length, reused: res.reused != null ? res.reused : 0, credits_before: res.plan ? res.plan.credits_remaining : null, credits_after: res.credits_after != null ? res.credits_after : null,
      status, results: results.map((r) => ({ query: r.query, ok: !!r.ok, status: r.status || null, error: r.error ? clip(r.error, 300) : null, ref: (evidence.find((e) => e.query === r.query) || {}).ref || null })),
      refs: evidence.map((e) => e.ref), features_observed: features, affected_findings: affected, unlocked: [...before].filter((f) => !after.has(f)),
      // A successful query proves the tool works and gives sample evidence; it is not market-wide coverage.
      coverage: T.coverage('serp_snapshot', { serp: s.serp, now: this.now() }),
    };
    s.quick_audits = [rec, ...s.quick_audits].slice(0, 20);
    this.saveAudit(sessionRef, s);
    const c = readJson(this.checksFile(), null) || {};
    c.checks = c.checks || {};
    const prev = c.checks.serpapi || {};
    c.checks.serpapi = { connection_id: connectionId, last_ok_at: evidence.length ? rec.ran_at : (prev.connection_id === connectionId ? prev.last_ok_at || null : null), last: { ok: evidence.length > 0, at: rec.ran_at, error: evidence.length ? null : ((results.find((r) => !r.ok) || {}).error || 'Không có kết quả.'), requests_used: rec.requests_used, features_observed: features } };
    writeJson(this.checksFile(), c);
    this.emit({ type: 'marketResearch.tools', sessionRef, status });
    return { quick_audit: rec, evidence: evidence.map(serpSummary) };
  }

  // ---- agent-driven SERP Quick Audit ----------------------------------------------------------------------------

  /** Shared tool-check bookkeeping (Desktop file, no credentials): connection checks and real searches. */
  recordSerpCheck(patch) {
    const c = readJson(this.checksFile(), null) || {};
    c.checks = c.checks || {};
    const prev = c.checks.serpapi || {};
    const next = { ...prev, ...patch };
    if (patch.connection_id != null && prev.connection_id != null && patch.connection_id !== prev.connection_id) { delete next.last_ok_at; if (!patch.connection) delete next.connection; }
    c.checks.serpapi = next;
    writeJson(this.checksFile(), c);
  }

  /**
   * "Kiểm tra kết nối": deterministic and free. SEO-OPS reads the SerpApi account endpoint for the Owner's
   * connection (key valid, plan, searches left); no search is made, no AI is involved.
   */
  async serpConnectionCheck(ref) {
    const sessionRef = sessionRefArg(ref);
    const at = this.iso();
    let plan = null;
    let error = null;
    try { plan = (await this.research.serpQuickAudit({ session_ref: sessionRef, queries: ['kiểm tra kết nối'], dry_run: true })).plan; } catch (e) { error = { kind: e.code || e.kind || 'error', message: clip(e.message, 300) }; }
    const ok = !!(plan && plan.usage_checked);
    const msg = ok ? null : error ? error.message : 'SEO-OPS không đọc được tài khoản SerpApi (khóa sai, hết hạn hoặc dịch vụ lỗi).';
    this.recordSerpCheck({ connection_id: plan ? plan.connection_id : undefined, connection: { ok, at, credits_remaining: plan ? plan.credits_remaining : null, plan_label: plan ? plan.plan_label : null, error: msg } });
    this.emit({ type: 'marketResearch.tools', sessionRef, status: ok ? 'connection_ok' : 'connection_failed' });
    return { ok, at, searches_used: 0, plan, error: msg ? { kind: error ? error.kind : 'usage_unreadable', message: msg } : null };
  }

  /**
   * Agent-driven Quick Audit: the global Agent Provider (and its selected model) gets the SERP findings, the relevant
   * Industry Context and GSC, the evidence already stored and ONE tool, serp_search (Desktop MCP → capability
   * serp.search, the only rule). It chooses the queries itself; Desktop reuses stored evidence for free and enforces
   * at most `maxRequests` real searches. Evidence is stored as it arrives; the result (observations + remaining gaps)
   * is an advisory record: findings are never rewritten, nothing is approved, research is not rerun.
   */
  async serpAgentAudit(ref, { providerId = null, model = null, maxRequests = SERP_AGENT_MAX, expand = false } = {}) {
    const sessionRef = sessionRefArg(ref);
    const provider = this.auditProvider(providerId);
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent (audit lại hoặc Quick Audit) cho phiên này.');
    if (this.research.active && this.research.active.has(sessionRef)) throw tagged('conflict', 'Agent nghiên cứu đang chạy cho phiên này.');
    const data = await this.sessionData(sessionRef);
    const tools = await this.research.tools();
    const serp = ((tools && tools.tools) || []).find((t) => t.provider === 'serpapi');
    if (!serp || !serp.active) throw tagged('tool_not_connected', 'SerpApi chưa kết nối hoặc đang tắt trong API Connections của SEO-OPS.', { config_path: (serp && serp.config_path) || (tools && tools.config_path) || null });
    // Pull what other Desktops stored for this session first: it is reused for free.
    await this.syncServerEvidence(sessionRef);
    const trends = this.trendsOn(tools);
    const caps = new Set(['serp_snapshot', ...(trends ? ['trend_tool'] : [])]);
    // Anti-loop: no new search while stored evidence awaits a re-audit; afterwards only for gaps a re-audit named,
    // expired evidence, or an explicit Owner expansion of the sample.
    const review = this.evidenceReviewOf(data.session, this.auditState(sessionRef));
    const gate = ER.searchAllowed(review, { expand });
    if (!gate.allowed) {
      throw gate.reason === 'evidence_pending'
        ? tagged('evidence_pending', `${review.next_search.findings.length} phát hiện có bằng chứng mới chưa được đánh giá lại. Chạy đánh giá lại (không tốn lượt tìm kiếm) trước khi tìm thêm.`, { findings: review.next_search.findings })
        : tagged('evidence_evaluated', 'Bằng chứng hiện có đã được đánh giá lại và không còn phần thiếu cụ thể. Chỉ tìm thêm khi bạn muốn mở rộng mẫu nghiên cứu.');
    }
    let targets = [...T.requirements(data.session).byFinding.values()].filter((r) => caps.has(r.capability) && data.all.has(r.finding));
    if (!expand) {
      // Skipped findings and findings already evaluated on their evidence are not searched again by themselves.
      const st0 = new Map(review.rows.map((r) => [r.finding, r.state]));
      targets = targets.filter((t) => !['skipped', 'unchanged', 'updated', 'proposed'].includes(st0.get(t.finding)));
    }
    if (gate.reason === 'gaps') {
      // Scope = the findings whose re-audit named what is still missing, with those gaps as the brief.
      const gaps = new Map(review.next_search.gaps.map((g) => [g.finding, g.gaps]));
      const rows = new Map(review.rows.map((r) => [r.finding, r]));
      targets = [...gaps.keys()].filter((k) => data.all.has(k)).map((k) => {
        const req = targets.find((t) => t.finding === k);
        const cap = (req && req.capability) || ((rows.get(k) || {}).capabilities || []).find((c) => caps.has(c)) || null;
        return cap && caps.has(cap) ? { finding: k, capability: cap, gap_id: req ? req.gap_id : null, what: gaps.get(k).join('; ') } : null;
      }).filter(Boolean);
    }
    if (!targets.length) throw tagged('invalid', trends ? 'Phiên này không có phát hiện nào cần dữ liệu SERP hoặc xu hướng.' : 'Phiên này không có phát hiện nào cần dữ liệu SERP.');
    const plan = (await this.research.serpQuickAudit({ session_ref: sessionRef, queries: ['kiểm tra kết nối'], dry_run: true })).plan;
    // Server quota guard (shared layer): what is left of the daily cap today. Older backend: no budget block.
    const serverBudget = plan && plan.budget && plan.budget.daily_cap != null ? { daily_cap: plan.budget.daily_cap, used_today: plan.budget.used_today || 0 } : null;
    const daily = serverBudget ? Math.max(0, serverBudget.daily_cap - serverBudget.used_today) : null;
    const budget = Math.max(0, Math.min(SERP_AGENT_MAX, Number(maxRequests) || 0, plan && plan.credits_remaining != null ? plan.credits_remaining : SERP_AGENT_MAX, daily != null ? daily : SERP_AGENT_MAX));
    const st = this.auditState(sessionRef);
    const stored = st.serp.length + st.trends.length;
    if (!budget && !stored) throw tagged('quota_exhausted', daily === 0 ? `Đã dùng hết giới hạn ${serverBudget.daily_cap} lượt/ngày của SEO-OPS cho SerpApi và phiên chưa có bằng chứng để dùng lại.` : 'Gói SerpApi đã hết lượt tìm kiếm và phiên chưa có bằng chứng SERP để dùng lại.');
    provider.model = model || (await Promise.resolve(this.research.model(provider.id)).catch(() => null)) || null;
    const runId = `sqa_${crypto.randomBytes(6).toString('hex')}`;
    const entry = { batch_id: runId, kind: 'serp_audit', items: targets.length, provider, controller: new AbortController(), phase: 'preparing', started_at: this.iso(), calls: 0 };
    if (this.running.has(sessionRef)) throw tagged('conflict', 'Đang có một lượt agent cho phiên này.');
    this.running.set(sessionRef, entry);
    const p = this.runSerpAudit(sessionRef, runId, data, targets, provider, entry, { budget, credits: plan ? plan.credits_remaining : null, connectionId: plan ? plan.connection_id : null, trends, serverBudget })
      .catch((e) => { if (!entry.result) entry.result = { status: 'failed', detail: clip(e && e.message, 300) }; })
      .finally(() => {
        this.running.delete(sessionRef);
        this.emit({ type: 'marketResearch.serpAudit', sessionRef, runId, provider: { id: provider.id, label: provider.label, model: provider.model }, ...(entry.result || { status: 'failed', detail: 'Quick Audit kết thúc không rõ kết quả.' }) });
        this.emit({ type: 'marketResearch.tools', sessionRef, status: (entry.result || {}).status || 'failed' });
      });
    entry.promise = p;
    return { run_id: runId, provider: { id: provider.id, label: provider.label, model: provider.model }, findings: targets.map((t) => t.finding), tools: ['serp_search', ...(trends ? ['trend_search'] : [])], budget: { max_requests: budget, credits_remaining: plan ? plan.credits_remaining : null, stored_evidence: stored, ...(serverBudget || {}) } };
  }

  async waitSerpAudit(ref) { return this.waitAudit(ref); }

  async runSerpAudit(sessionRef, runId, { session, idx, ctx, all }, targets, selected, entry, { budget, credits, connectionId, trends: trendsOn = false, serverBudget = null }) {
    const mdl = selected.model || null;
    const findings = targets.map((t) => ({ ...t, statement: (all.get(t.finding) || {}).statement || '', section: t.finding.split('/')[0] }));
    const rec = {
      id: runId, kind: 'agent', started_at: this.iso(), status: 'running',
      provider: { id: selected.id, label: selected.label, model: mdl, profile: 'restricted', tools: ['serp.search', ...(trendsOn ? ['trends.search'] : [])], selected_by: 'agent_provider' },
      findings: findings.map((f) => f.finding), budget: { max_requests: budget, used: 0, reused: 0, refused: 0, failed: 0, credits_before: credits, credits_after: null, ...(serverBudget ? { daily_cap: serverBudget.daily_cap, used_today_before: serverBudget.used_today } : {}) },
      server: { shared: !!(this.apiEvidence && this.apiEvidence.status().state === 'available') },
      calls: [], refs: [], result: null, outcomes: [], issues: [], error: null, unlocked: [],
    };
    const update = (fn) => { const s = this.auditState(sessionRef); if (!Array.isArray(s.serp_audits)) s.serp_audits = []; let r = s.serp_audits.find((x) => x.id === runId); if (!r) { r = rec; s.serp_audits.unshift(r); s.serp_audits = s.serp_audits.slice(0, 20); } fn(r, s); this.saveAudit(sessionRef, s); return r; };
    update((r) => Object.assign(r, rec));
    this.emit({ type: 'marketResearch.serpAudit', sessionRef, runId, status: 'running', phase: 'preparing', detail: `${findings.length} phát hiện · tối đa ${budget} lượt` });
    const before = new Set(this.blockedOf(session, this.auditState(sessionRef)).keys());
    const market = String((idx.input && idx.input.research_market) || 'VN').toLowerCase();
    const defaults = { gl: /^[a-z]{2}$/.test(market) ? market : 'vn', hl: String((idx.input && idx.input.research_language) || 'vi').slice(0, 5), device: 'desktop' };
    const key = (q, c) => `${String(q || '').trim().toLowerCase()}|${(c && c.gl) || ''}|${(c && c.hl) || ''}|${(c && c.device) || 'desktop'}`;
    const tkey = (q, c) => `${String(q || '').trim().toLowerCase()}|${(c && c.data_type) || 'TIMESERIES'}|${String((c && c.geo) || '').toUpperCase()}|${(c && c.date) || 'today 12-m'}`;
    const counters = rec.budget;
    entry.counters = counters;
    const signal = entry.controller.signal;
    // Visible lifecycle: preparing → researching (agent turn) ⇄ collecting (a tool call in flight).
    let toolsInFlight = 0;
    const phase = (p) => { if (entry.phase === p) return; entry.phase = p; this.emit({ type: 'marketResearch.serpAudit', sessionRef, runId, status: 'running', phase: p }); };
    const tracked = (fn) => async (...a) => { toolsInFlight++; entry.calls++; phase('collecting'); try { return await fn(...a); } finally { toolsInFlight--; if (!toolsInFlight && !signal.aborted) phase('researching'); } };
    const log = (call) => { rec.calls.push(call); update((r) => { r.calls = rec.calls.slice(-20); r.budget = { ...counters }; }); };
    const cancelled = () => tagged('cancelled', 'Đã dừng Quick Audit.');
    // Same request twice at once (agents may call tools in parallel): one backend call, one result.
    const inflight = new Map();
    const once = (k, fn) => { if (inflight.has(k)) return inflight.get(k); const p = fn().finally(() => inflight.delete(k)); inflight.set(k, p); return p; };
    // Server quota guard (api_quota_exceeded, HTTP 429): stop spending for the rest of the run, never retry.
    let quotaStop = null;
    const isQuota = (e) => !!e && (e.code === 'api_quota_exceeded' || e.evidenceClass === 'quota');
    const refuseQuota = (call, e) => {
      quotaStop = quotaStop || clip((e && e.message) || 'vượt giới hạn', 200);
      counters.refused++; log({ ...call, result: 'refused_quota', error: quotaStop });
      return tagged('quota_exceeded', `Chưa xác định / vượt giới hạn: ${quotaStop}. Không thử lại; dùng bằng chứng đã có hoặc ghi khoảng trống.`);
    };
    // Budget gate. Within the local budget the call goes straight to the server (which reuses stored evidence for
    // free and enforces its own cap). With the budget used up, only a free server reuse may go through: a dry run
    // must say 0 requests (an older backend always says 1 → refused).
    const gate = async (call, probe) => {
      if (quotaStop) throw refuseQuota(call, null);
      if (counters.used < budget) return true;
      let free = false;
      try { const p = await probe(); free = !!(p && p.plan && p.plan.requests === 0); } catch (e) { if (isQuota(e)) throw refuseQuota(call, e); }
      if (free) return false;
      counters.refused++; log({ ...call, result: 'refused_budget' });
      throw tagged('budget_exhausted', `Đã dùng hết ${budget} lượt tìm kiếm thật của lượt Quick Audit này. Dùng bằng chứng đã có (truy vấn đã lấy là miễn phí) hoặc kết luận với khoảng trống.`);
    };
    const addEvidence = (list, e) => { const s = this.auditState(sessionRef); if (!s[list].some((x) => x.ref === e.ref)) { s[list] = [e, ...s[list]].slice(0, list === 'trends' ? 40 : 100); this.saveAudit(sessionRef, s); } if (!rec.refs.includes(e.ref)) rec.refs.push(e.ref); };
    const handler = {
      search: async ({ query, reason, gl, device }) => {
        if (signal.aborted) throw cancelled();
        const q = String(query || '').trim().slice(0, 120);
        if (!q) throw tagged('invalid', 'query trống.');
        const cfg = { gl: /^[a-z]{2}$/i.test(String(gl || '')) ? String(gl).toLowerCase() : defaults.gl, hl: defaults.hl, device: device === 'mobile' ? 'mobile' : 'desktop' };
        const call = { at: this.iso(), tool: 'serp_search', query: q, reason: clip(reason, 300), config: cfg };
        return once(`serp|${key(q, cfg)}`, async () => {
          // Fresh evidence on this Desktop (or mirrored from the shared store): free, no backend call.
          const hit = this.auditState(sessionRef).serp.find((e) => key(e.query, e.config) === key(q, cfg) && T.isFresh(e, 'serp_snapshot', this.now()));
          if (hit) { counters.reused++; log({ ...call, result: 'reused', ref: hit.ref, where: hit.origin === 'server' ? 'server' : 'desktop' }); return serpForAgent(hit, { reused: true, left: budget - counters.used }); }
          const paid = await gate(call, () => this.research.serpQuickAudit({ session_ref: sessionRef, queries: [q], ...cfg, dry_run: true }));
          let res;
          try { res = await this.research.serpQuickAudit({ session_ref: sessionRef, queries: [q], ...cfg }); } catch (e) {
            if (isQuota(e)) throw refuseQuota(call, e);
            if (paid) counters.used++; // unknown outcome: counted, to protect the quota
            counters.failed++; log({ ...call, result: 'failed', error: clip(e.message, 200) });
            this.recordSerpCheck({ last: { ok: false, at: this.iso(), error: clip(e.message, 300), requests_used: paid ? 1 : 0 } });
            throw tagged('serp_failed', `SerpApi lỗi: ${clip(e.message, 200)}`);
          }
          const r0 = (res && res.results && res.results[0]) || null;
          counters.used += res && res.requests_used != null ? Math.max(0, Number(res.requests_used) || 0) : 1;
          if (res && res.credits_after != null) counters.credits_after = res.credits_after;
          if (!r0 || !r0.ok || !r0.evidence) {
            counters.failed++; log({ ...call, result: 'failed', error: clip(r0 && r0.error, 200) });
            this.recordSerpCheck({ last: { ok: false, at: this.iso(), error: clip((r0 && r0.error) || 'Không có kết quả.', 300), requests_used: res && res.requests_used != null ? res.requests_used : 1 } });
            throw tagged('serp_failed', `SerpApi không trả kết quả: ${clip((r0 && r0.error) || r0 && r0.status, 200)}`);
          }
          // The server's ref (shared store) is kept; the local formula is only the fallback for an older backend.
          const serverRef = r0.ref || r0.evidence.ref || null;
          const e = { ...r0.evidence, provider: 'serpapi', connection_id: (res.plan && res.plan.connection_id) || connectionId, retrieved_at: r0.evidence.retrieved_at || res.ran_at || this.iso(), quick_audit_id: runId, chosen_by: 'agent', reason: clip(reason, 300), ...(serverRef ? { server_synced: true } : {}), ...(r0.reused ? { reused_from_server: true } : {}) };
          e.ref = serverRef || serpRef(e);
          addEvidence('serp', e);
          if (r0.reused) { counters.reused++; log({ ...call, result: 'reused', ref: e.ref, where: 'server' }); return serpForAgent(e, { reused: true, left: budget - counters.used }); }
          log({ ...call, result: 'searched', ref: e.ref });
          const feats = Object.entries(e.features || {}).filter(([, f]) => f.status === 'present').map(([k]) => k);
          this.recordSerpCheck({ connection_id: e.connection_id, last_ok_at: e.retrieved_at, last: { ok: true, at: e.retrieved_at, error: null, requests_used: 1, features_observed: feats } });
          this.emit({ type: 'marketResearch.tools', sessionRef, status: 'evidence' });
          return serpForAgent(e, { reused: false, left: budget - counters.used });
        });
      },
    };
    const trendHandler = trendsOn && this.apiEvidence ? {
      search: async ({ query, reason, data_type: dataType, geo, date }) => {
        if (signal.aborted) throw cancelled();
        const q = String(query || '').trim().slice(0, 120);
        if (!q) throw tagged('invalid', 'query trống.');
        const cfg = { data_type: dataType === 'RELATED_QUERIES' ? 'RELATED_QUERIES' : 'TIMESERIES', geo: /^[A-Za-z]{2}(-[A-Za-z0-9]{1,3})?$/.test(String(geo || '')) ? String(geo).toUpperCase() : defaults.gl.toUpperCase(), date: TREND_DATE.test(String(date || '')) ? String(date) : 'today 12-m' };
        const call = { at: this.iso(), tool: 'trend_search', query: q, reason: clip(reason, 300), config: cfg };
        return once(`trend|${tkey(q, cfg)}`, async () => {
          const hit = this.auditState(sessionRef).trends.find((e) => tkey(e.query, { data_type: e.data_type, geo: e.config && e.config.geo, date: e.config && e.config.date }) === tkey(q, cfg) && T.isFresh(e, 'trend_tool', this.now()));
          if (hit) { counters.reused++; log({ ...call, result: 'reused', ref: hit.ref, where: hit.origin === 'server' ? 'server' : 'desktop' }); return trendForAgent(hit, { reused: true, left: budget - counters.used }); }
          const body = { operation: `google_trends:${cfg.data_type}`, queries: [q], geo: cfg.geo, date: cfg.date, hl: defaults.hl, consumer_ref: sessionRef };
          const paid = await gate(call, () => this.apiEvidence.engine({ ...body, dry_run: true }));
          let res;
          try { res = await this.apiEvidence.engine(body); } catch (e) {
            if (isQuota(e)) throw refuseQuota(call, e);
            if (paid) counters.used++;
            counters.failed++; log({ ...call, result: 'failed', error: clip(e.message, 200) });
            throw tagged('trend_failed', `Google Trends lỗi: ${clip(e.message, 200)}. Ghi khoảng trống, không thử lại.`);
          }
          const r0 = (res && res.results && res.results[0]) || null;
          counters.used += res && res.requests_used != null ? Math.max(0, Number(res.requests_used) || 0) : 1;
          if (res && res.credits_after != null) counters.credits_after = res.credits_after;
          if (!r0 || !r0.ok || !r0.evidence) {
            counters.failed++; log({ ...call, result: 'failed', error: clip(r0 && r0.error, 200) });
            throw tagged('trend_failed', `Google Trends không trả kết quả (${clip((r0 && (r0.error || r0.status)) || 'không rõ', 200)}). Ghi khoảng trống, không thử lại.`);
          }
          const e = { ...r0.evidence, capability: 'trend_tool', provider: 'serpapi', retrieved_at: r0.evidence.retrieved_at || res.ran_at || this.iso(), fresh_until: r0.evidence.fresh_until || null, quick_audit_id: runId, chosen_by: 'agent', reason: clip(reason, 300), server_synced: true, ...(r0.reused ? { reused_from_server: true } : {}) };
          e.ref = r0.ref || r0.evidence.ref || trendRef(e);
          addEvidence('trends', e);
          log({ ...call, result: r0.reused ? 'reused' : 'searched', ref: e.ref, ...(r0.reused ? { where: 'server' } : {}) });
          if (r0.reused) counters.reused++;
          else this.emit({ type: 'marketResearch.tools', sessionRef, status: 'evidence' });
          return trendForAgent(e, { reused: !!r0.reused, left: budget - counters.used });
        });
      },
    } : null;
    let mcp = null;
    let agent = null;
    let agentSession = null;
    try {
      const st0 = this.auditState(sessionRef);
      const gsc = gscQueriesFor(idx, findings);
      const prompt = serpAuditPrompt({ ctx, findings, existing: st0.serp, trends: st0.trends, gsc, budget, credits, defaults, tools: { serp: true, trends: !!trendHandler }, serverBudget });
      update((r) => { r.prompt = { chars: prompt.length, hash: sha(prompt).slice(0, 16) }; });
      mcp = await startResearchMcp({ serp: { ...handler, search: tracked(handler.search) }, trends: trendHandler ? { ...trendHandler, search: tracked(trendHandler.search) } : null, signal, trace: () => {} });
      agent = this.research.createAgent({ providerId: selected.id, web: false, serp: true, trends: !!trendHandler, mcp });
      const externalRunId = `mrq:${sessionRef}:${runId}`;
      agentSession = await agent.createSession({ providerId: selected.id, profile: 'restricted', background: true, externalRunId, budget: this.serpAgentBudget });
      entry.session = agentSession;
      phase('researching');
      const turn = async (p) => {
        if (signal.aborted) throw cancelled();
        const r = await agentSession.run({ prompt: p, model: mdl, signal });
        rec.outcomes.push((r && r.outcome && r.outcome.status) || 'completed');
        writeJson(path.join(this.rootDir, 'audits', 'turns', `${runId}.turn-${rec.outcomes.length}.json`), { prompt: p, answer: r && r.text != null ? String(r.text) : null });
        if (r && r.outcome && r.outcome.status && r.outcome.status !== 'completed') throw tagged(r.outcome.status, `Lượt Quick Audit kết thúc: ${r.outcome.status}.`);
        return r;
      };
      const allowed = () => { const s = this.auditState(sessionRef); return new Set([...s.serp, ...s.trends].map((e) => e.ref)); };
      let r = await turn(prompt);
      let v = validateSerpAudit(parseJson(r.text), findings, allowed());
      if (!v.ok) {
        rec.issues = v.issues.slice(0, 20);
        r = await turn(`MR_SERP_AUDIT_REPAIR — sửa đúng các lỗi sau và trả lại TOÀN BỘ JSON ${SERP_AUDIT_CONTRACT}, không gọi thêm công cụ, không giải thích:\n${v.issues.slice(0, 30).map((x) => `- ${x.path}: ${x.code} — ${x.message}`).join('\n')}`);
        v = validateSerpAudit(parseJson(r.text), findings, allowed());
        if (!v.ok) throw tagged('invalid_output', `Kết quả Quick Audit vẫn sai: ${v.issues.slice(0, 3).map((x) => x.message).join('; ')}`, { issues: v.issues });
      }
      const st = this.auditState(sessionRef);
      const after = this.blockedOf(session, st);
      // Hoàn thành một phần: a valid answer, but a search failed or was refused, the quota stopped the run, or an
      // audited finding still lacks evidence. Completed = every audited finding has evidence and nothing failed.
      const stillMissing = findings.map((f) => f.finding).filter((f) => after.has(f));
      const partial = !!(counters.failed || counters.refused || quotaStop || stillMissing.length);
      const final = partial ? 'partial' : 'completed';
      update((x) => Object.assign(x, { status: final, still_missing: stillMissing, ended_at: this.iso(), result: v.result, refs: rec.refs, budget: { ...counters }, outcomes: rec.outcomes, issues: rec.issues, unlocked: [...before].filter((f) => !after.has(f)), coverage: T.coverage('serp_snapshot', { serp: st.serp, now: this.now() }), ...(trendHandler ? { trend_coverage: T.coverage('trend_tool', { trends: st.trends, now: this.now() }) } : {}), ...(quotaStop ? { quota_stop: quotaStop } : {}) }));
      entry.result = { status: final, detail: `${counters.used} lượt tìm kiếm thật, ${counters.reused} lần dùng lại bằng chứng${quotaStop ? ' · dừng vì giới hạn' : ''}${stillMissing.length ? ` · ${stillMissing.length} phát hiện vẫn thiếu bằng chứng` : ''}` };
    } catch (e) {
      const status = signal.aborted ? 'cancelled' : 'failed';
      const msg = `${selected.label}${mdl ? ` / ${mdl}` : ''}: ${e.message}`;
      update((x) => Object.assign(x, { status, ended_at: this.iso(), refs: rec.refs, budget: { ...counters }, outcomes: rec.outcomes, issues: rec.issues, error: { kind: e.kind || 'error', message: clip(msg, 400) }, ...(quotaStop ? { quota_stop: quotaStop } : {}) }));
      entry.result = { status, detail: clip(`${msg}${rec.refs.length ? ` · đã lưu ${rec.refs.length} bằng chứng` : ''}`, 300) };
    } finally {
      if (agentSession) await agentSession.close().catch(() => {});
      if (agent && typeof agent.shutdown === 'function') await agent.shutdown().catch(() => {});
      if (mcp) await mcp.close().catch(() => {});
    }
  }

  /**
   * Agent-assisted capability discovery for one API Connection (shared layer `discovery-task`). Runs only when the
   * server says it is due (never run, older than 30 days, or the connection changed). The selected Agent Provider
   * reads public documentation only (web_fetch limited to the task's documentation hosts; no web search, no API
   * call, no quota), Desktop checks the proposals and posts ONCE (even with zero proposals) so the pass is recorded.
   * Proposals become "discovered", never "verified": only a contract-checked request verifies.
   */
  async capabilityDiscovery(connectionRef, { providerId = null, model = null, force = false } = {}) {
    const ev = this.apiEvidence;
    if (!ev) throw tagged('unavailable', 'Desktop chưa được nối với kho chức năng dùng chung của SEO-OPS.');
    const cref = String(connectionRef || '');
    if (!/^(serp|dfs|ext|gsc):\d{1,12}$/.test(cref)) throw tagged('invalid', 'connection_ref không hợp lệ.');
    const provider = this.auditProvider(providerId);
    if (this._discovery.has(cref)) throw tagged('conflict', 'Đang khám phá chức năng cho kết nối này.');
    const task = await ev.discoveryTask(cref, { force: true });
    if (!task || !task.status) throw tagged('contract', 'SEO-OPS trả discovery-task không đúng hợp đồng.');
    if (!task.status.due && !force) return { ran: false, connection_ref: cref, status: task.status };
    this._discovery.add(cref);
    provider.model = model || (await Promise.resolve(this.research.model(provider.id)).catch(() => null)) || null;
    const runId = `cdi_${crypto.randomBytes(6).toString('hex')}`;
    const hosts = new Set((task.documentation || []).map((u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return null; } }).filter(Boolean));
    const web = this.research.webResearch || null;
    const fetched = [];
    let mcp = null;
    let agent = null;
    let session = null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DISCOVERY_BUDGET.maxDurationMs);
    try {
      if (web && hosts.size) {
        const ledger = web.newLedger({ runId, market: null, limits: { searches: 0, fetches: 4 } });
        const docsOnly = {
          search: async () => { throw tagged('not_allowed', 'Khám phá chức năng chỉ đọc tài liệu, không tìm kiếm web.'); },
          fetch: async (a, o) => {
            let host = null;
            try { const u = new URL(String(a.url || '')); host = u.protocol === 'https:' ? u.hostname.toLowerCase() : null; } catch { host = null; }
            if (!host || ![...hosts].some((h) => host === h || host.endsWith(`.${h}`))) throw tagged('not_allowed', `Chỉ đọc tài liệu của nhà cung cấp (${[...hosts].join(', ')}).`);
            const out = await ledger.fetch(a, o);
            fetched.push(String(a.url).slice(0, 300));
            return out;
          },
        };
        mcp = await startResearchMcp({ ledger: docsOnly, webTools: ['web_fetch'], signal: controller.signal, trace: () => {} });
      }
      agent = this.research.createAgent({ providerId: provider.id, web: !!mcp, fetchOnly: true, mcp });
      session = await agent.createSession({ providerId: provider.id, profile: mcp ? 'restricted' : 'skill-porting', background: true, externalRunId: `cdi:${cref}:${runId}`, budget: DISCOVERY_BUDGET });
      const r = await session.run({ prompt: discoveryPrompt(task), model: provider.model, signal: controller.signal });
      if (r && r.outcome && r.outcome.status && r.outcome.status !== 'completed') throw tagged(r.outcome.status, `Lượt khám phá kết thúc: ${r.outcome.status}.`);
      const v = validateDiscovery(parseJson(r && r.text), task);
      if (!v.ok) throw tagged('invalid_output', `Agent không trả JSON khám phá hợp lệ: ${v.issues.map((x) => x.message).join('; ')}`);
      const posted = await ev.propose({ connection_ref: cref, agent: `seo-ops-desktop/${provider.id}${provider.model ? `/${provider.model}` : ''}`, proposals: v.proposals, ...(v.summary ? { summary: v.summary } : {}) });
      const out = { ran: true, run_id: runId, connection_ref: cref, provider: { id: provider.id, label: provider.label, model: provider.model }, docs_read: fetched, accepted: posted.accepted || [], rejected: posted.rejected || [], local_rejected: v.rejected, discovery: posted.discovery || null, requests_used: 0 };
      const c = readJson(this.checksFile(), null) || {};
      c.discovery = { ...(c.discovery || {}), [cref]: { at: this.iso(), run_id: runId, provider: out.provider, accepted: out.accepted.length, rejected: out.rejected.length + out.local_rejected.length, docs_read: fetched.length } };
      writeJson(this.checksFile(), c);
      this.emit({ type: 'marketResearch.tools', status: 'discovery' });
      return out;
    } catch (e) {
      throw tagged(e.kind || 'error', `${provider.label}${provider.model ? ` / ${provider.model}` : ''}: ${clip(e.message, 300)}`, { code: e.code || null });
    } finally {
      clearTimeout(timer);
      this._discovery.delete(cref);
      if (session) await session.close().catch(() => {});
      if (agent && typeof agent.shutdown === 'function') await agent.shutdown().catch(() => {});
      if (mcp) await mcp.close().catch(() => {});
    }
  }

  /** Links External Context documents to a finding as the evidence it was missing (unverified, Owner-supplied). */
  linkEvidence(ref, finding, contextIds = []) {
    const sessionRef = sessionRefArg(ref);
    const key = findingKey(finding);
    const ids = this.cleanContextIds(contextIds).filter((id) => { try { return !!this.context(id); } catch { return /^ds_/.test(id); } });
    const s = this.auditState(sessionRef);
    if (ids.length) s.evidence_links[key] = ids; else delete s.evidence_links[key];
    this.saveAudit(sessionRef, s);
    this.emit({ type: 'marketResearch.tools', sessionRef, status: 'linked' });
    return this.auditState(sessionRef);
  }

  /** Desktop review state appended to local exports (audits + context provenance; no content). */
  exportExtras(ref) {
    let s;
    try { s = this.auditState(ref); } catch { return null; }
    if (!s.audits.length && !s.queue.length && !Object.keys(s.reports || {}).length && !s.serp.length && !s.trends.length && !s.quick_audits.length && !s.serp_audits.length) return null;
    const ids = new Set([...s.audits.flatMap((a) => (a.context || []).map((c) => c.doc_id)), ...s.queue.flatMap((q) => q.context_ids || [])]);
    const docs = this.ctxIndex().docs.filter((d) => ids.has(d.id));
    return { name: '90-desktop-review.json', content: JSON.stringify({ contract: AUDIT_CONTRACT, exported_at: this.iso(), advisory: true, session_ref: ref, queue: s.queue, audits: s.audits, batches: s.batches, reports: s.reports || {}, serp_evidence: s.serp.map(serpSummary), trend_evidence: s.trends.map(trendSummary), quick_audits: s.quick_audits, serp_audits: s.serp_audits, evidence_links: s.evidence_links, context_documents: docs }, null, 2) };
  }
}

const EVIDENCE_OUTPUT_SHAPE = OUTPUT_SHAPE.replace('"affects":[', '"remaining_gaps":["<phần vẫn thiếu dữ liệu, cụ thể: truy vấn, khu vực, thời kỳ hoặc loại dữ liệu>"],"affects":[');

/** Evidence re-audit: findings that gained stored evidence (Quick Audit), judged on that evidence only. No tools. */
function evidenceAuditPrompt(ctx, work) {
  const parts = [];
  parts.push('MR_EVIDENCE_REAUDIT — đánh giá lại các phát hiện Market Research của SEO-OPS dựa trên bằng chứng mới đã lưu (Quick Audit). Chỉ xem xét các phát hiện được liệt kê. Không tìm kiếm thêm, không dùng công cụ.');
  parts.push(`## Bối cảnh ngành\n- Cụm: ${ctx.cluster || '—'} · website: ${ctx.sites.map((s) => s.domain || s.site_id).join(', ') || '—'} · thị trường ${ctx.market || '—'} · ngày nghiên cứu ${ctx.research_date || '—'}${ctx.industry_context ? `\n- Industry Context (phần liên quan):\n${industryText(ctx, termsOf(...work.map((w) => w.fe.finding.statement)), 2500).text}` : ''}`);
  parts.push(`## Quy tắc\n${auditRules()}\n${[
    '- Đây là đánh giá lại nhờ bằng chứng mới, không phải phản biện của Owner.',
    '- Có bằng chứng mới KHÔNG có nghĩa là được nâng loại khẳng định. Chỉ nâng khi bằng chứng mới trực tiếp chứng minh nội dung kết luận; khi nâng phải trích ref bằng chứng mới và nêu lý do.',
    '- Mẫu SERP hoặc Google Trends là mẫu nhỏ (một truy vấn, một vị trí, một thời điểm; Trends là chỉ số tương đối 0–100, không phải volume). Không suy rộng thành kết luận cho toàn thị trường.',
    '- Không có chỉ tiêu nâng bậc. Giữ nguyên (upheld) hoặc needs_evidence là kết quả hợp lệ và thường đúng với mẫu nhỏ.',
    '- Khi bằng chứng chưa đủ để nâng bậc nhưng có thông tin mới có giá trị: dùng revised, GIỮ NGUYÊN revised_claim_type hiện tại, và viết lại kết luận để ghi nhận điều mẫu cho thấy, kèm phạm vi mẫu (truy vấn, khu vực, thời điểm, chỉ số tương đối) và điều vẫn chưa biết. Ví dụ: "Mẫu SERP 1 truy vấn (VN, desktop, ngày …) cho thấy …; chưa có dữ liệu cho các nhóm từ khóa còn lại."',
    '- Chỉ dùng upheld khi bằng chứng mới không thêm gì đáng ghi vào kết luận. Dùng needs_evidence khi cần thêm dữ liệu cụ thể mới có thể đánh giá.',
    '- Kết luận phải ngắn, chỉ nêu điều bằng chứng cho thấy và giới hạn của nó. Không bịa số, không suy rộng cho toàn thị trường.',
    '- remaining_gaps: chỉ liệt kê dữ liệu thực sự còn thiếu, cụ thể (loại dữ liệu, truy vấn hoặc nhóm từ khóa, khu vực, thời kỳ) và có thể thu thập được. Không lặp lại điều đã có trong bằng chứng. Mảng rỗng nếu không còn thiếu.',
  ].join('\n')}`);
  work.forEach((w, i) => {
    const f = w.fe.finding;
    const notes = w.notes;
    parts.push([
      `## Mục ${i + 1}: ${w.finding}`,
      `- Mục nghiên cứu: ${w.fe.section_label} · ${f.claim_type} · tin cậy ${f.confidence || '—'} · website ${f.site_ids.join(', ') || 'chung'}`,
      `- Kết luận hiện tại: ${f.statement}`,
      `- Bằng chứng mới cần đánh giá: ${w.newRefs.join(', ') || '—'}`,
      `### Bằng chứng\n${w.fe.evidence.map(renderEvidence).join('\n') || '- (không có)'}`,
      notes && notes.observations.length ? `### Nhận xét của agent Quick Audit (chưa phải kết luận)\n${notes.observations.map((o) => `- ${clip(o.text, 800)} [${o.evidence_refs.join(', ')}]`).join('\n')}${notes.remaining_gaps.length ? `\n- Còn thiếu theo Quick Audit: ${notes.remaining_gaps.map((g) => clip(g, 300)).join(' | ')}` : ''}` : '',
      w.ctxItems.length ? `### Bối cảnh ngoài\n${renderContext(w.ctxItems)}` : '',
      w.deps.length ? `### Phát hiện phụ thuộc\n${w.deps.map((k) => `- ${k}`).join('\n')}` : '',
    ].filter(Boolean).join('\n'));
  });
  parts.push(`<<<MR_AUDIT_ITEMS\n${JSON.stringify(work.map((w) => ({ finding: w.finding, claim_type: w.original.claim_type, statement: w.original.statement, new_evidence: w.newRefs, refs: [...w.allowed].filter((r) => !/^[a-z_]+\//.test(r)).slice(0, 40) })))}\nMR_AUDIT_ITEMS>>>`);
  parts.push(`## Đầu ra\nTrả lời DUY NHẤT một JSON, mỗi mục ở trên đúng một phần tử:\n${EVIDENCE_OUTPUT_SHAPE}`);
  return parts.join('\n\n');
}

function auditPrompt(ctx, work) {
  const parts = [];
  parts.push('MR_AUDIT — phản biện có chọn lọc các phát hiện Market Research của SEO-OPS. Chỉ xem xét các phát hiện được liệt kê; không nghiên cứu lại toàn bộ, không dùng công cụ.');
  parts.push(`## Bối cảnh ngành\n- Cụm: ${ctx.cluster || '—'} · website: ${ctx.sites.map((s) => s.domain || s.site_id).join(', ') || '—'} · thị trường ${ctx.market || '—'} · ngày nghiên cứu ${ctx.research_date || '—'}${ctx.industry_context ? `\n- Industry Context (phần liên quan):\n${industryText(ctx, termsOf(...work.map((w) => w.fe.finding.statement)), 2500).text}` : ''}`);
  parts.push(`## Quy tắc\n${auditRules()}`);
  work.forEach((w, i) => {
    const f = w.fe.finding;
    parts.push([
      `## Mục ${i + 1}: ${w.finding}`,
      `- Mục nghiên cứu: ${w.fe.section_label} · ${f.claim_type} · tin cậy ${f.confidence || '—'} · website ${f.site_ids.join(', ') || 'chung'}`,
      `- Kết luận gốc: ${f.statement}`,
      w.report ? `- Phản biện của Owner: xem báo cáo ${w.report.ref} bên dưới.` : `- Phản biện của Owner: ${w.q.objection}`,
      `### Bằng chứng gốc\n${w.fe.evidence.map(renderEvidence).join('\n') || '- (không có)'}`,
      w.report ? `### ${w.report.ref} — ${REPORT_LABEL} · bản ${w.report.rev} · dán lúc ${w.report.at}${w.report.urls.length ? ` · ${w.report.urls.length} URL` : ''}\nCHƯA XÁC MINH: chỉ là căn cứ do Owner cung cấp; không đủ cho verified_fact.\n<<<RPT\n${clip(w.report.text, LIMITS.objection)}\nRPT>>>` : '',
      w.ctxItems.length ? `### Bối cảnh ngoài\n${renderContext(w.ctxItems)}` : '',
      w.deps.length ? `### Phát hiện phụ thuộc\n${w.deps.map((k) => `- ${k}`).join('\n')}` : '',
    ].filter(Boolean).join('\n'));
  });
  parts.push(`<<<MR_AUDIT_ITEMS\n${JSON.stringify(work.map((w) => ({ finding: w.finding, claim_type: w.original.claim_type, statement: w.original.statement, objection: w.q.objection, refs: [...w.allowed].filter((r) => !/^[a-z_]+\//.test(r)).slice(0, 40) })))}\nMR_AUDIT_ITEMS>>>`);
  parts.push(`## Đầu ra\nTrả lời DUY NHẤT một JSON, mỗi mục ở trên đúng một phần tử:\n${OUTPUT_SHAPE}`);
  return parts.join('\n\n');
}

module.exports = { MarketResearchReview, evidenceAuditPrompt, CLAIM_STRENGTH, validateSerpAudit, serpAuditPrompt, serpForAgent, SERP_AUDIT_CONTRACT, SERP_AGENT_MAX, serpSource, serpRef, trendRef, trendSource, trendForAgent, trendSummary, fromServerEvidence, validateDiscovery, discoveryPrompt, DISCOVERY_CONTRACT, importsOf, normalizeContext, dependentsOf, findingsOf, evidenceIndex, findingEvidence, externalPrompt, industryContext, industryText, marketOf, gscScope, gscPeriods, EXTERNAL_EVIDENCE_RULES, validateAudit, auditPrompt, AUDIT_CONTRACT, PACKET_CONTRACT, CONTEXT_CONTRACT, VERDICTS, AUDIT_BUDGET };
