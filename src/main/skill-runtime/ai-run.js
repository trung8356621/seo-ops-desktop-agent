'use strict';

/**
 * Real AI-driven skill execution (Native Agent Core, `skill-porting` profile: no tools, the host supplies all data).
 *
 * Two turns in one session, both with the same `externalRunId` and a session budget:
 *   1. capability selection — the agent sees the task, the site's capability catalog (what data exists, from which
 *      source, snapshot or backend) and, when enabled, the skill's selected knowledge; it answers which capabilities
 *      it needs (JSON).
 *   2. analysis — the host reads only the requested capabilities (read-only: imported snapshots, GSC status from the
 *      backend, native data_read) into evidence packets with row references; the agent answers findings that cite
 *      `E<n>#<row>` + field + value, plus the data it lacks (JSON).
 * The host then verifies every citation against the packets (independent of the model) and flags numbers that cannot
 * be traced to the supplied data. Nothing is written anywhere; paid APIs are never called.
 */

const { MARKDOWN_RULE } = require('../../shared/readable-text');

const ROWS_PER_PACKET = 12;
const MAX_REQUEST = 6;
// maxToolCalls: Core refuses to START a turn once toolCalls >= max, so 0 would block the first turn. The
// `skill-porting` profile already rejects every tool; 1 makes the budget a second stop (a 2nd call cancels the turn).
const BUDGET = Object.freeze({ maxTurns: 2, maxToolCalls: 1, maxDurationMs: 8 * 60 * 1000, maxConsecutiveErrors: 1 });

const MODE_VI = { snapshot: 'ảnh chụp dữ liệu nhập', backend: 'đọc từ backend SEO-OPS', live: 'API trực tiếp' };

// ---------------------------------------------------------------------------------------------
// catalog (identical for runs with and without the skill)
// ---------------------------------------------------------------------------------------------

/** Capabilities the site can be asked about, with the sources that hold data now. Independent of any skill. */
function buildCatalog(tools, { coverage = {}, gsc = null } = {}) {
  const caps = new Map();
  for (const t of tools) {
    if (t.implementation !== 'implemented') continue;
    for (const p of t.provides) {
      if (!p.access.includes('read')) continue;
      const c = caps.get(p.capability) || { capability: p.capability, name: p.name, sources: [] };
      let available = false;
      let asOf = null;
      if (t.kind === 'import') {
        const cov = (coverage[t.id] || {})[p.capability];
        available = !!(cov && cov.available);
        asOf = cov ? cov.as_of : null;
      } else if (t.id === 'seo-ops.gsc-sync') {
        available = !!(gsc && gsc.row && gsc.row.metrics && gsc.row.metrics.available);
        asOf = gsc && gsc.row && gsc.row.daily ? gsc.row.daily.updated_at : null;
      } else {
        available = ['connected', 'available', 'configured'].includes(t.integration);
      }
      if (available) c.sources.push({ id: t.id, name: t.name, mode: t.kind === 'import' ? 'snapshot' : 'backend', as_of: asOf, quality: p.quality });
      caps.set(p.capability, c);
    }
  }
  return [...caps.values()]
    .map((c) => ({ ...c, available: c.sources.length > 0 }))
    .sort((a, b) => (b.available - a.available) || (a.capability < b.capability ? -1 : 1));
}

function catalogText(catalog) {
  return catalog.map((c) => `- ${c.capability} | ${c.name} | ${c.available ? `CÓ: ${c.sources.map((s) => `${s.name} (${MODE_VI[s.mode] || s.mode}${s.as_of ? `, ${String(s.as_of).slice(0, 10)}` : ''})`).join('; ')}` : 'KHÔNG CÓ nguồn'}`).join('\n');
}

// ---------------------------------------------------------------------------------------------
// prompts
// ---------------------------------------------------------------------------------------------

function selectionPrompt({ task, site, catalog, knowledge }) {
  return [
    'Bạn là chuyên gia SEO làm việc trong SEO-OPS Desktop. Bạn KHÔNG có công cụ nào: ứng dụng (host) đọc dữ liệu thay bạn.',
    `Nhiệm vụ: ${task}`,
    `Website: ${site}`,
    knowledge ? `\n=== KIẾN THỨC KỸ NĂNG (đã chọn lọc) ===\n${knowledge}\n=== HẾT KIẾN THỨC ===` : '',
    '\nDanh sách chức năng dữ liệu của website (CÓ = host đọc được ngay; KHÔNG CÓ = không có nguồn, không được giả định số liệu):',
    catalogText(catalog),
    `\nLượt 1: chọn tối đa ${MAX_REQUEST} chức năng cần đọc để làm nhiệm vụ (có thể chọn cả chức năng KHÔNG CÓ nếu nhiệm vụ cần, host sẽ báo thiếu).`,
    'Chỉ trả về đúng một khối JSON, không thêm chữ: {"request":["<capability>",...],"why":{"<capability>":"<lý do ngắn>"}}',
  ].filter(Boolean).join('\n');
}

function packetText(p) {
  if (!p.available) return `[KHÔNG CÓ] ${p.capability}: ${p.reason}`;
  const head = `[${p.id}] ${p.capability} · ${p.source} · ${MODE_VI[p.mode] || p.mode}${p.as_of ? ` · thu thập ${p.as_of}` : ''} · ${p.rows_total} dòng, gửi ${p.rows.length}`;
  const rows = p.rows.map((r, i) => `${p.id}#${i + 1} ${Object.entries(r).map(([k, v]) => `${k}=${v}`).join('; ')}`);
  return [head, ...rows].join('\n');
}

function analysisPrompt({ packets }) {
  return [
    'Lượt 2. Host đã đọc dữ liệu (chỉ đọc) cho các chức năng bạn yêu cầu. Mỗi dòng có mã tham chiếu E<n>#<dòng>.',
    packets.map(packetText).join('\n\n'),
    '\nViết tối đa 5 phát hiện SEO có thể hành động cho nhiệm vụ, bằng tiếng Việt.',
    'Quy tắc: mỗi phát hiện phải trích ít nhất một bằng chứng {"ref":"E1#3","field":"<tên cột>","value":<giá trị đúng như trong dữ liệu>}.',
    'Không dùng số liệu không có trong dữ liệu trên. Chức năng KHÔNG CÓ phải nằm trong missing_data, không được ước đoán.',
    `summary, action và rationale là chữ cho người dùng đọc. ${MARKDOWN_RULE}`,
    'Chỉ trả về đúng một khối JSON:',
    '{"summary":"...","findings":[{"title":"...","priority":"cao|trung bình|thấp","action":"...","rationale":"...","evidence":[{"ref":"E1#1","field":"...","value":"..."}]}],"missing_data":[{"capability":"...","impact":"..."}],"capabilities_used":["..."]}',
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------
// parsing and verification (host-side, independent of the model)
// ---------------------------------------------------------------------------------------------

function parseJson(text) {
  const t = String(text || '').replace(/```(?:json)?/gi, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return { ok: false, error: 'Không tìm thấy JSON trong câu trả lời.' };
  try { return { ok: true, value: JSON.parse(t.slice(a, b + 1)) }; } catch (e) { return { ok: false, error: `JSON không hợp lệ: ${e.message}` }; }
}

const num = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).trim().replace(/[%\s]/g, '');
  if (!/^-?[\d.,]+$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const norm = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');

function sameValue(cited, actual) {
  const a = num(cited);
  const b = num(actual);
  if (a != null && b != null) return Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * 0.01);
  const x = norm(cited);
  const y = norm(actual);
  return !!x && (x === y || (y.length > 3 && x.includes(y)) || (x.length > 3 && y.includes(x)));
}

/** Verify every citation against the packets; flag numbers in the text that no supplied row contains. */
function verify(result, packets, { requested = [] } = {}) {
  const byId = new Map(packets.filter((p) => p.available).map((p) => [p.id, p]));
  const allValues = [];
  const allStrings = [];
  for (const p of byId.values()) for (const r of p.rows) for (const v of Object.values(r)) { const n = num(v); if (n != null) allValues.push(n); else if (typeof v === 'string') allStrings.push(v.toLowerCase()); }
  const findings = (Array.isArray(result.findings) ? result.findings : []).map((f, i) => {
    const citations = (Array.isArray(f.evidence) ? f.evidence : []).map((e) => {
      const m = /^(E\d+)#(\d+)$/.exec(String(e && e.ref || '').trim());
      if (!m || !byId.has(m[1])) return { ...e, status: 'unknown_ref' };
      const row = byId.get(m[1]).rows[Number(m[2]) - 1];
      if (!row) return { ...e, status: 'unknown_ref' };
      if (!(e.field in row)) return { ...e, status: 'unknown_field', actual: null };
      return { ...e, status: sameValue(e.value, row[e.field]) ? 'verified' : 'mismatch', actual: row[e.field] };
    });
    const cited = citations.filter((c) => c.status === 'verified').map((c) => num(c.actual)).filter((n) => n != null);
    // Not metrics: URLs and paths (slugs, percent-encoding), and HTTP status codes named as such.
    const text = [f.title, f.action, f.rationale].filter(Boolean).join(' ')
      .replace(/https?:\/\/\S+/g, ' ').replace(/\S*\/\S*/g, ' ')
      .replace(/(chuyển hướng|redirect|lỗi|error|mã|status|http)\s*(30[1278]|404|410|5\d\d)\b/gi, '$1');
    const numbers = (text.match(/\d[\d.,]*%?/g) || []).map((s) => ({ raw: s, n: num(s) })).filter((x) => x.n != null && Math.abs(x.n) >= 10 && !(x.n >= 1900 && x.n <= 2100));
    // A number that is part of a supplied text value (e.g. the keyword "balo laptop 15.6 inch") is traced too.
    const untraced = numbers.filter((x) => !cited.some((c) => sameValue(x.n, c)) && !allValues.some((v) => sameValue(x.n, v)) && !allStrings.some((v) => v.includes(x.raw.replace(/[.,%]+$/, '')))).map((x) => x.raw);
    const verified = citations.filter((c) => c.status === 'verified').length;
    return {
      index: i + 1, title: String(f.title || ''), priority: f.priority || null, action: String(f.action || ''), rationale: String(f.rationale || ''),
      citations, verified, untraced,
      status: !citations.length ? 'no_evidence' : verified === citations.length && !untraced.length ? 'verified' : verified ? 'partial' : 'unverified',
    };
  });
  const supplied = new Set(packets.filter((p) => p.available).map((p) => p.capability));
  const notSupplied = packets.filter((p) => !p.available).map((p) => p.capability);
  const missing = (Array.isArray(result.missing_data) ? result.missing_data : []).map((m) => String(m && m.capability || m || ''));
  const citationsAll = findings.flatMap((f) => f.citations);
  return {
    findings,
    totals: {
      findings: findings.length,
      citations: citationsAll.length,
      verified: citationsAll.filter((c) => c.status === 'verified').length,
      mismatched: citationsAll.filter((c) => c.status === 'mismatch').length,
      unknown_refs: citationsAll.filter((c) => c.status === 'unknown_ref' || c.status === 'unknown_field').length,
      findings_without_evidence: findings.filter((f) => f.status === 'no_evidence').length,
      untraced_numbers: findings.reduce((n, f) => n + f.untraced.length, 0),
      packets_cited: [...new Set(citationsAll.filter((c) => c.status === 'verified').map((c) => String(c.ref).split('#')[0]))].length,
    },
    missing_data: {
      reported: missing,
      expected: notSupplied,
      covered: notSupplied.filter((c) => missing.includes(c)),
      not_reported: notSupplied.filter((c) => !missing.includes(c)),
      reported_but_supplied: missing.filter((c) => supplied.has(c)),
    },
    selection: {
      requested,
      available: requested.filter((c) => supplied.has(c)),
      unavailable: requested.filter((c) => notSupplied.includes(c)),
      unknown: requested.filter((c) => !supplied.has(c) && !notSupplied.includes(c)),
    },
  };
}

/** Side-by-side numbers for a run with the skill and a run without it (same task, catalog and model). */
function compareRuns(a, b) {
  const pick = (r) => (r ? {
    id: r.id, mode: r.mode, status: r.status, model: r.model, outcome: r.outcomes && r.outcomes.map((o) => o.status),
    knowledge_tokens: r.context && r.context.knowledge ? r.context.knowledge.tokens : 0,
    requested: r.verification ? r.verification.selection.requested : [],
    ...(r.verification ? r.verification.totals : {}),
    missing_reported: r.verification ? r.verification.missing_data.reported.length : 0,
    missing_not_reported: r.verification ? r.verification.missing_data.not_reported : [],
    tokens: r.budget && r.budget.tokens ? (r.budget.tokens.total ?? null) : null,
    duration_ms: r.finished_at && r.started_at ? Date.parse(r.finished_at) - Date.parse(r.started_at) : null,
  } : null);
  return { with_skill: pick(a), without_skill: pick(b), same_model: !!(a && b && a.model === b.model), same_catalog: !!(a && b && a.context.catalog_hash === b.context.catalog_hash) };
}

module.exports = { buildCatalog, catalogText, selectionPrompt, analysisPrompt, packetText, parseJson, verify, compareRuns, sameValue, BUDGET, ROWS_PER_PACKET, MAX_REQUEST };
