'use strict';

/**
 * Agent quality self-check of Market Research. The rules are shared (src/shared/claim-quality.js); this file only
 * builds the prompts and applies an answer safely:
 *  - self-check: one extra turn of the SAME research session, before the report is submitted. The Agent returns only
 *    the findings it rewrites; the host merges them by key, so ids and untouched findings cannot change or vanish;
 *  - group review of an existing draft: prompt for MarketResearchReview.runAudit (kind `quality`).
 * A change is merged automatically only when it narrows or weakens a claim on evidence already cited.
 */

const C = require('./contract');
const Q = require('../../shared/claim-quality');
const N = require('../../shared/claim-numbers');

const REVIEW_CHUNK = 12;

function principlesText() { return Q.PRINCIPLES.map((p) => `- ${p}`).join('\n'); }

function selfCheckPrompt(output, flagged, sessionRef) {
  const { findings } = Q.contextOf(output);
  return [
    `MR_QUALITY_SELF_CHECK — kết quả cho phiên ${sessionRef} đúng cấu trúc. Trước khi gửi Owner, tự rà lại các kết luận có dấu hiệu vượt bằng chứng. Không dùng công cụ, không tìm thêm.`,
    `Nguyên tắc:\n${principlesText()}`,
    'Dấu hiệu do quy tắc tự động phát hiện, có thể nhầm. Nếu kết luận đã đúng mức thì bỏ qua finding đó (không trả về).',
    `<<<MR_QUALITY_ITEMS\n${JSON.stringify([...flagged].map(([k, codes]) => { const f = findings.get(k); return { finding: k, statement: f.statement, claim_type: f.claim_type, confidence: f.confidence || null, evidence_refs: f.evidence_refs || [], signals: Q.labelsOf(codes), how_to_fix: Q.fixesOf(codes) }; }))}\nMR_QUALITY_ITEMS>>>`,
    'Chỉ được: viết lại hẹp hơn, hạ claim_type hoặc hạ confidence, bớt evidence_refs. Không thêm số, không thêm nguồn, không nâng mức, không xóa finding, không đổi cơ hội SEO thành missing_evidence.',
    'Trả lời DUY NHẤT một JSON, chỉ gồm finding cần sửa: {"revisions":[{"finding":"section/key","statement":"...","claim_type":"verified_fact|inference|assumption","confidence":"high|medium|low","evidence_refs":["..."]}]}',
  ].join('\n\n');
}

/**
 * Merges a self-check answer into the output. Every revision is checked on its own: a refused one leaves its finding
 * as it was. `valid(output)` = structural validation of the merged document.
 */
function applySelfCheck(output, answer, flagged, { evidenceValues = [], valid = () => true } = {}) {
  const next = JSON.parse(JSON.stringify(output));
  const revised = [];
  const refused = [];
  const at = (k) => { const i = k.indexOf('/'); const sec = (next.sections || {})[k.slice(0, i)]; return sec && Array.isArray(sec.findings) ? sec.findings.find((f) => f && String(f.key).toLowerCase() === k.slice(i + 1).toLowerCase()) : null; };
  for (const r of (answer && Array.isArray(answer.revisions) ? answer.revisions : [])) {
    const key = String((r && r.finding) || '');
    const f = flagged.has(key) ? at(key) : null;
    const statement = String((r && r.statement) || '').trim();
    if (!f || !statement) { refused.push({ finding: key, reasons: ['unknown_finding'] }); continue; }
    const refs = (Array.isArray(r.evidence_refs) && r.evidence_refs.length ? r.evidence_refs : f.evidence_refs || []).map(String);
    const revision = { statement, claim_type: C.CLAIM_TYPES[r.claim_type] ? r.claim_type : f.claim_type, confidence: C.CONFIDENCE.includes(r.confidence) ? r.confidence : f.confidence };
    const trace = C.traceNumbers({ sections: { x: { findings: [{ key: 'k', claim_type: revision.claim_type, statement }] } } }, [...evidenceValues, f.statement]);
    const why = Q.exceptionReasons({ verdict: 'revised', original: f, revised: revision, untraced_numbers: trace.flagged.map((x) => x.number) });
    if (refs.some((x) => !(f.evidence_refs || []).map(String).includes(x))) why.push('new_source');
    if (why.length) { refused.push({ finding: key, reasons: why }); continue; }
    const before = { ...f };
    Object.assign(f, revision, { evidence_refs: refs });
    if (!valid(next)) { for (const k of Object.keys(f)) delete f[k]; Object.assign(f, before); refused.push({ finding: key, reasons: ['invalid'] }); continue; }
    revised.push(key);
  }
  // What a rule can settle alone (confidence resting on search result pages only).
  const host = [];
  for (const [key, codes] of Q.checkResult(next)) {
    const f = at(key);
    const fix = f && Q.hostFix(f, codes);
    if (fix) { Object.assign(f, fix); host.push(key); }
  }
  return { output: next, revised, refused, host_fixed: host, remaining: [...Q.checkResult(next).keys()] };
}

/** Groups of findings: linked ones stay together, and no group is opened for one or two left over. */
function batches(items, links = []) {
  const group = new Map();
  links.forEach((g) => { for (const k of g) group.set(k, g); });
  const units = [];
  const placed = new Set();
  for (const it of items) {
    if (placed.has(it.finding)) continue;
    const g = group.get(it.finding);
    const unit = g ? items.filter((x) => g.has(x.finding)) : [it];
    unit.forEach((x) => placed.add(x.finding));
    units.push(unit);
  }
  const spare = items.length % REVIEW_CHUNK;
  const size = items.length > REVIEW_CHUNK && spare && spare <= Math.floor(items.length / REVIEW_CHUNK) * 3 ? Math.ceil(items.length / Math.floor(items.length / REVIEW_CHUNK)) : REVIEW_CHUNK;
  const out = [];
  for (const u of units) {
    let last = out.at(-1);
    if (!last || (last.length + u.length > size && last.length)) { last = []; out.push(last); }
    last.push(...u);
  }
  // Keeping linked findings together can leave gaps: fill them from the last group.
  while (out.length > 1 && out.at(-1).length <= 3 && out.slice(0, -1).some((b) => b.length < size + 1)) { const b = out.slice(0, -1).find((x) => x.length < size + 1); b.push(out.at(-1).pop()); if (!out.at(-1).length) out.pop(); }
  return out;
}

const vn = (v) => (v == null ? '?' : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, '.'));
const pct = (v) => (v == null ? '?' : `${v > 0 ? '+' : ''}${String(v).replace('.', ',')}%`);
/** One line per website: the totals a judgement needs. The host already checked every figure against the full data. */
function gscLine(site) {
  const name = site.domain || `site ${site.site_id}`;
  const p = site.gsc && site.gsc.available !== false && site.gsc.performance;
  if (!p || !p.total_12m) return `  - ${name}: phiên này không kèm số GSC để đối chiếu. Đây là giới hạn của bản dữ liệu gửi bạn, KHÔNG phải dấu hiệu số sai: không hạ mức và không ghi chú vì lý do này.`;
  const w = (k) => { const c = p.windows && p.windows[k] && p.windows[k].change; return c ? `nhấp ${pct(c.clicks_pct)}, hiển thị ${pct(c.impressions_pct)}` : '—'; };
  const t = p.total_12m;
  return `  - ${name}: 12 tháng ${vn(t.clicks)} nhấp / ${vn(t.impressions)} hiển thị; 90 ngày so kỳ trước ${w('last_90')}; 28 ngày ${w('last_28')}`;
}

/** Evidence of one group, each item once. Findings are context, not sources; those in the group are not repeated. */
function evidenceLines(work, sites, renderEvidence) {
  const here = new Set(work.map((w) => w.finding));
  const seen = new Map();
  for (const w of work) for (const e of w.fe.evidence) if (!seen.has(e.ref)) seen.set(e.ref, e);
  const web = [];
  const own = new Map();
  const other = [];
  const gsc = new Set();
  for (const e of seen.values()) {
    const m = /^(SYS-[A-Z]+)-(\d+)/.exec(e.ref) || (e.kind === 'input_site' ? [null, 'SYS-GSC', String(e.site_id)] : null);
    if (e.kind === 'finding') { if (!here.has(e.ref)) other.push(`- ${e.ref} (${e.claim_type}): ${String(e.statement).length > 160 ? `${String(e.statement).slice(0, 160)}…` : e.statement}`); }
    else if (m) { if (!e.ref.startsWith('input:')) own.set(m[1], [...(own.get(m[1]) || []), e.ref]); if (/^SYS-GSC/.test(m[1])) gsc.add(Number(m[2])); }
    else web.push(renderEvidence(e));
  }
  const label = { 'SYS-GSC': 'GSC tổng của website', 'SYS-GSCQ': 'truy vấn GSC 90 ngày của website', 'SYS-WEB': 'hồ sơ website trên hệ thống' };
  return [
    ...web,
    ...[...own].map(([k, refs]) => `- ${refs.join(', ')}: ${label[k] || 'dữ liệu nội bộ'}`),
    ...(gsc.size ? ['- Số GSC gốc:', ...[...gsc].sort((a, b) => a - b).map((id) => sites.get(id)).filter(Boolean).map(gscLine)] : []),
    ...(other.length ? ['- Phát hiện khác được dẫn (chỉ là ngữ cảnh, không phải nguồn):', ...other.map((x) => `  ${x}`)] : []),
  ];
}

const REVIEW_RULES = [
  '- Chỉ dùng bằng chứng ở đây. Không tìm web, không bịa nguồn, số, giá hay đối thủ.',
  '- "signals" (mã, xem bảng dưới) là dấu hiệu tự động, có thể nhầm. Không có signals vẫn tự đánh giá theo nguyên tắc.',
  '- "numbers" là lỗi số liệu máy đã tính lại từ dữ liệu gốc, hoặc mâu thuẫn với phát hiện khác: phải xử lý. Hai số của cùng nhà cung cấp chỉ cùng đúng khi khác sản phẩm, thời điểm hoặc cấu hình và câu nêu rõ điều đó; nếu không thì bỏ số chưa có nguồn, giữ phần còn lại.',
  '- "no_source" là số không thấy trong bằng chứng đã lưu: bỏ số, hoặc ghi rõ nguồn tự công bố và chưa đối chiếu. Nếu bạn bỏ một số vì nó không có bằng chứng, liệt kê số đó trong rejected_numbers để các phát hiện khác cũng được sửa.',
  '- upheld: đã đúng mức. revised: viết lại hẹp hơn hoặc hạ mức, giữ phần có giá trị. Không thêm số, không nâng mức, không thêm nguồn.',
  '- withdrawn chỉ khi trùng hoàn toàn với phát hiện khác hoặc không còn phần nào có giá trị; nêu rõ phát hiện trùng. Cơ hội SEO hợp lý phải được giữ.',
  '- missing_evidence: chỉ đọc và giữ (upheld). Phát hiện chỉ đòi thêm dữ liệu: viết thành ghi chú tùy chọn, giữ assumption, confidence low.',
  '- Không trả needs_evidence.',
].join('\n');
const REVIEW_SHAPE = '{"contract":"seo-ops.market-research-audit.v1","audits":[{"finding":"<section/key>","verdict":"upheld|revised|withdrawn","revised_statement":"<chỉ khi revised>","revised_claim_type":"verified_fact|inference|assumption","revised_confidence":"high|medium|low","reasoning":"<một câu ngắn>","evidence_refs":["<chỉ khi khác refs của phát hiện>"],"rejected_numbers":["<nếu có>"]}]}';

/** Group review of a draft: the evidence of all findings is listed once, then the findings refer to it. */
function reviewPrompt({ ctx, work, sites = new Map(), renderEvidence }) {
  const codes = [...new Set(work.flatMap((w) => w.q.flags || []))];
  return [
    'MR_QUALITY_REVIEW — tự rà soát chất lượng kết luận Market Research của SEO-OPS trước khi Owner duyệt báo cáo tổng thể. Chỉ xem các phát hiện được liệt kê. Không dùng công cụ, không tìm thêm.',
    `## Bối cảnh\n- Cụm: ${ctx.cluster || '—'} · thị trường ${ctx.market || '—'} · ngày nghiên cứu ${ctx.research_date || '—'}`,
    `## Nguyên tắc\n${principlesText()}`,
    `## Quy tắc\n${REVIEW_RULES}`,
    ...(codes.length ? [`## Bảng signals\n${codes.map((c) => `- ${c}: ${Q.labelsOf([c])[0]}. ${Q.fixesOf([c])[0] || ''}`).join('\n')}`] : []),
    `## Bằng chứng dùng chung\n${evidenceLines(work, sites, renderEvidence).join('\n') || '- (không có)'}`,
    `<<<MR_QUALITY_REVIEW_ITEMS\n${JSON.stringify(work.map((w) => ({ finding: w.finding, statement: w.original.statement, claim_type: w.original.claim_type, confidence: w.original.confidence, ...((w.q.flags || []).length ? { signals: w.q.flags } : {}), ...((w.q.numbers || []).length ? { numbers: w.q.numbers.map(N.describe) } : {}), ...((w.noSource || []).length ? { no_source: w.noSource } : {}), refs: (w.original.evidence_refs || []).map(String) })))}\nMR_QUALITY_REVIEW_ITEMS>>>`,
    `## Đầu ra\nTrả lời DUY NHẤT một JSON, mỗi phát hiện ở trên đúng một phần tử. upheld chỉ cần finding, verdict và reasoning:\n${REVIEW_SHAPE}`,
  ].join('\n\n');
}

/** The one correction turn: only the findings that need it are asked for and returned. */
function repairPrompt(problems) {
  return `MR_QUALITY_REPAIR — chỉ các phát hiện sau chưa đạt. Trả lại JSON cùng cấu trúc, audits CHỈ gồm các phát hiện này (các phát hiện khác đã nhận, không gửi lại), không giải thích:\n${[...problems].map(([k, list]) => `- ${k}: ${list.join(' ')}`).join('\n')}`;
}
/** First answer with the corrected findings put in. */
function mergeAnswers(first, second, keys) {
  const pick = new Map(((second && Array.isArray(second.audits) && second.audits) || []).filter((a) => a && keys.has(String(a.finding))).map((a) => [String(a.finding), a]));
  const base = ((first && Array.isArray(first.audits) && first.audits) || []).filter((a) => a && !pick.has(String(a.finding)));
  return { ...(first || {}), audits: [...base, ...pick.values()] };
}

// ---------------------------------------------------------------------------------------------------------------
// Summaries: rewritten from the current findings, never kept from the first version
// ---------------------------------------------------------------------------------------------------------------

const clip = (v, n) => { const s = String(v || ''); return s.length > n ? `${s.slice(0, s.lastIndexOf(' ', n))}…` : s; };
/** `without`: findings withdrawn by the Agent. They are not in the prompt, and neither is an old summary that may tell them. */
function summaryPrompt({ result: draft, sections, sessionRef, without = [] }) {
  const result = Q.withoutFindings(draft, without);
  const kept = (k, v) => v.summary && !v.partial && !sections.includes(k);
  const active = Object.entries(result.sections).map(([k, v]) => ({ section: k, label: v.label, rewrite: sections.includes(k), ...(kept(k, v) ? { summary: v.summary } : {}), findings: kept(k, v) ? [] : (v.findings || []).filter((f) => f.claim_type !== 'missing_evidence').map((f) => ({ s: clip(f.statement, 420), t: f.claim_type, c: f.confidence })), gaps: (v.findings || []).filter((f) => f.claim_type === 'missing_evidence').length })).filter((x) => x.findings.length || x.summary || x.gaps);
  return [
    `MR_SUMMARY_SYNC — các phát hiện của phiên ${sessionRef} đã được sửa. Viết lại tóm tắt theo đúng nội dung HIỆN TẠI. Không dùng công cụ, không thêm thông tin.`,
    `## Quy tắc\n- Chỉ tóm tắt điều có trong findings (s = câu, t = loại khẳng định, c = độ tin cậy); mục có sẵn summary là mục không đổi, chỉ dùng cho tóm tắt chung. Mỗi số phải có nguyên văn trong một finding.\n- Giữ mức khẳng định: inference và assumption viết là nhận định hoặc giả thuyết, không viết như dữ kiện.\n- Khoảng trống (gaps) chỉ nêu là còn thiếu bằng chứng, không suy đoán.\n- Mỗi mục 1–3 câu; tóm tắt chung 3–6 câu.`,
    `<<<MR_SUMMARY_ITEMS\n${JSON.stringify({ sections: active })}\nMR_SUMMARY_ITEMS>>>`,
    'Trả lời DUY NHẤT một JSON, sections chỉ gồm các mục có rewrite = true: {"summary":"...","sections":{"<section>":"..."}}',
  ].join('\n\n');
}

/** Sentences of a summary that the current findings do not carry: a number none of them states, or an over-claim. */
function unsupportedSentences(text, findings) {
  const stated = findings.map((f) => f.statement);
  const keep = [];
  const drop = [];
  for (const line of String(text || '').normalize('NFC').split(/(?<=[.!?])\s+/u)) {
    if (!line.trim()) continue;
    const f = { section: 'summary', key: 'summary', statement: line, claim_type: 'inference', confidence: 'medium', evidence_refs: [] };
    const exact = (line.match(/\d+(?:[.,]\d+)*/g) || []).every((n) => stated.some((s) => new RegExp(`(?<![\\d.,])${n.replace(/[.]/g, '\\.')}(?![\\d]|[.,]\\d)`, 'u').test(String(s).normalize('NFC'))));
    (exact && !Q.checkClaim(f, { sources: new Map(), findings: new Map() }).length ? keep : drop).push(line.trim());
  }
  return { text: keep.join(' '), drop };
}

/** Agent answer → what may be stored. A section the answer left out, or left empty, stays without a summary. */
function readSummary(answer, { result: draft, sections, without = [] }) {
  const result = Q.withoutFindings(draft, without);
  const usable = (v) => (v.findings || []).filter((f) => f.claim_type !== 'missing_evidence');
  const every = Object.values(result.sections).flatMap(usable);
  if (!answer || typeof answer.summary !== 'string') return null;
  const top = unsupportedSentences(answer.summary, every);
  if (!top.text) return null;
  const out = {};
  const dropped = [...top.drop];
  for (const k of sections) { const r = unsupportedSentences((answer.sections || {})[k], usable(result.sections[k] || {})); out[k] = r.text || null; dropped.push(...r.drop); }
  return { summary: top.text, sections: out, dropped };
}

module.exports = { selfCheckPrompt, applySelfCheck, reviewPrompt, repairPrompt, mergeAnswers, batches, summaryPrompt, readSummary, unsupportedSentences, principlesText, REVIEW_CHUNK };
