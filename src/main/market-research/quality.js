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
const { MARKDOWN_RULE, plainText } = require('../../shared/readable-text');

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
    `Cách viết statement: ${MARKDOWN_RULE}`,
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
  const w = (k) => {
    const x = p.windows && p.windows[k];
    const move = (m) => `${x.previous && x.previous[m] != null ? `${vn(x.previous[m])}→` : ''}${vn(x.current && x.current[m])}${x.change && x.change[`${m}_pct`] != null ? ` (${pct(x.change[`${m}_pct`])})` : ''}`;
    return x && x.current ? `nhấp ${move('clicks')}, hiển thị ${move('impressions')}` : '—';
  };
  const t = p.total_12m;
  return `  - ${name}: 12 tháng ${vn(t.clicks)} nhấp / ${vn(t.impressions)} hiển thị${rate(t.clicks, t.impressions)}; 90 ngày ${w('last_90')}; 28 ngày ${w('last_28')}`;
}
const dec = (v, d) => Number(v).toFixed(d).replace('.', ',');
const rate = (clicks, impressions) => (Number(impressions) ? `, CTR ${dec((Number(clicks) / Number(impressions)) * 100, 2)}%` : '');
/** One stored row of a query, every value with its window. */
function queryRow(q) {
  const move = (m) => (q[`${m}_28d`] == null && q[`${m}_prev_28d`] == null ? null : `${vn(q[`${m}_prev_28d`])}→${vn(q[`${m}_28d`])}`);
  const recent = [['hiển thị', move('impressions')], ['nhấp', move('clicks')]].filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(', ');
  return `${q.query}: ${vn(q.clicks)} nhấp, ${vn(q.impressions)} hiển thị${rate(q.clicks, q.impressions)}, vị trí ${q.position == null ? '?' : dec(q.position, 1)}${recent ? `; 28 ngày ${recent}` : ''}`;
}
/** Months of a website against its own 12-month mean. */
function monthLine(site) {
  const s = site.gsc && site.gsc.performance && site.gsc.performance.seasonality;
  const rows = Object.entries((s && s.index) || {}).sort(([a], [b]) => (a < b ? -1 : 1));
  return rows.length ? `  - ${site.domain || `site ${site.site_id}`}: ${rows.map(([m, v]) => `${m} ${dec(v, 2)}`).join(', ')}` : null;
}
const SEASONAL = /mùa vụ|đỉnh|tháng\s\d{1,2}(?!\d)|theo tháng/iu;
/** Raw rows behind the figures of a group: only the queries its findings name, on the websites they cite, each once. */
function rowLines(work, sites) {
  const byQuery = new Map();
  const months = new Set();
  for (const w of work) {
    const refs = w.fe.evidence.map((e) => /^SYS-(GSCQ?)-(\d+)/.exec(e.ref)).filter(Boolean);
    const text = [w.original.statement];
    const own = new Set(refs.filter((m) => m[1] === 'GSCQ').map((m) => Number(m[2])));
    if (own.size) for (const [id, rows] of N.namedRows(text.join(' '), sites, own)) { const seen = byQuery.get(id) || new Map(); rows.forEach((q) => seen.set(q.query, q)); byQuery.set(id, seen); }
    if (SEASONAL.test(text.join(' '))) refs.filter((m) => m[1] === 'GSC').forEach((m) => months.add(Number(m[2])));
  }
  const name = (id) => (sites.get(id) || {}).domain || `site ${id}`;
  const monthly = [...months].sort((a, b) => a - b).map((id) => sites.get(id)).filter(Boolean).map(monthLine).filter(Boolean);
  return [
    ...(byQuery.size ? ['- Số gốc theo từng truy vấn (90 ngày; phần 28 ngày ghi kỳ trước→gần nhất; vị trí là trung bình 90 ngày). Số của truy vấn không phải số của cả website:', ...[...byQuery].sort(([a], [b]) => a - b).map(([id, rows]) => `  - Truy vấn trên ${name(id)}:\n${[...rows.values()].map((q) => `    · ${queryRow(q)}`).join('\n')}`)] : []),
    ...(monthly.length ? ['- Chỉ số hiển thị/ngày theo tháng (1,00 = trung bình 12 tháng của chính website):', ...monthly] : []),
  ];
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
  // The cluster total only when every website of the cluster is cited and has data: a partial sum is no total.
  const whole = gsc.size > 1 && gsc.size === sites.size ? [...sites.values()].map((x) => x.gsc && x.gsc.available !== false && x.gsc.performance && x.gsc.performance.total_12m) : [];
  const sum = (m) => whole.reduce((a, x) => a + Number(x[m] || 0), 0);
  return [
    ...web,
    ...[...own].map(([k, refs]) => `- ${refs.join(', ')}: ${label[k] || 'dữ liệu nội bộ'}`),
    ...(gsc.size ? ['- Số GSC gốc:', ...[...gsc].sort((a, b) => a - b).map((id) => sites.get(id)).filter(Boolean).map(gscLine), ...(whole.length && whole.every(Boolean) ? [`  - Cả ${whole.length} website: 12 tháng ${vn(sum('clicks'))} nhấp / ${vn(sum('impressions'))} hiển thị${rate(sum('clicks'), sum('impressions'))}`] : [])] : []),
    ...rowLines(work, sites),
    ...(other.length ? ['- Phát hiện khác được dẫn (chỉ là ngữ cảnh, không phải nguồn):', ...other.map((x) => `  ${x}`)] : []),
  ];
}

const REVIEW_RULES = [
  '- Chỉ dùng bằng chứng ở đây. Không tìm web, không bịa nguồn, số, giá hay đối thủ.',
  '- "signals" (mã, xem bảng dưới) là dấu hiệu tự động, có thể nhầm. Không có signals vẫn tự đánh giá theo nguyên tắc.',
  '- "numbers" là lỗi số liệu máy đã tính lại từ dữ liệu gốc, hoặc mâu thuẫn với phát hiện khác: phải xử lý. Hai số của cùng nhà cung cấp chỉ cùng đúng khi khác sản phẩm, thời điểm hoặc cấu hình và câu nêu rõ điều đó; nếu không thì bỏ số chưa có nguồn, giữ phần còn lại.',
  '- "no_source" là số không thấy trong bằng chứng đã lưu: bỏ số, hoặc ghi rõ nguồn tự công bố và chưa đối chiếu. Nếu bạn bỏ một số vì nó không có bằng chứng, liệt kê số đó trong rejected_numbers để các phát hiện khác cũng được sửa.',
  '- Số KHÔNG nằm trong "no_source" và "numbers" đã được máy tìm thấy trong bằng chứng đã lưu, kể cả khi đoạn trích ở đây không in lại: giữ nguyên số, đúng website, truy vấn và khoảng thời gian của nó. Không đổi số của truy vấn thành tổng của website và không bỏ số với lý do thiếu nguồn.',
  '- upheld: đã đúng mức. revised: viết lại hẹp hơn hoặc hạ mức, giữ phần có giá trị. Không thêm số, không nâng mức, không thêm nguồn.',
  '- withdrawn chỉ khi trùng hoàn toàn với phát hiện khác hoặc không còn phần nào có giá trị; nêu rõ phát hiện trùng. Cơ hội SEO hợp lý phải được giữ.',
  '- missing_evidence: chỉ đọc và giữ (upheld). Phát hiện chỉ đòi thêm dữ liệu: viết thành ghi chú tùy chọn, giữ assumption, confidence low.',
  '- Không trả needs_evidence.',
  `- Cách viết revised_statement: ${MARKDOWN_RULE}`,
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
const usable = (v) => (v.findings || []).filter((f) => f.claim_type !== 'missing_evidence' && !f.withdrawn);
/** Findings in effect with the number the prompt gives them: [{ n, section, f }]. */
function numbered(result) {
  let n = 0;
  return Object.entries(result.sections).flatMap(([section, v]) => usable(v).map((f) => ({ n: (n += 1), section, f })));
}
const SUMMARY_SHAPE = '{"summary":[{"t":"<câu>","f":[1,2]}],"sections":{"<section>":[{"t":"<câu>","f":[3]}]}}';
/** `without`: findings withdrawn by the Agent. They are not in the prompt, and neither is an old summary that may tell them. */
function summaryPrompt({ result: draft, sections, sessionRef, without = [] }) {
  const result = Q.withoutFindings(draft, without);
  const kept = (k, v) => v.summary && !v.partial && !sections.includes(k);
  const list = numbered(result);
  const active = Object.entries(result.sections).map(([k, v]) => ({ section: k, label: v.label, rewrite: sections.includes(k), ...(kept(k, v) ? { summary: v.summary } : {}), findings: kept(k, v) ? [] : list.filter((x) => x.section === k).map(({ n, f }) => ({ n, s: f.statement, t: f.claim_type, c: f.confidence })), gaps: (v.findings || []).filter((f) => f.claim_type === 'missing_evidence').length })).filter((x) => x.findings.length || x.summary || x.gaps);
  return [
    `MR_SUMMARY_SYNC — các phát hiện của phiên ${sessionRef} đã được sửa. Viết lại tóm tắt theo đúng nội dung HIỆN TẠI. Không dùng công cụ, không thêm thông tin.`,
    `## Quy tắc\n${[
      '- Chỉ tóm tắt điều có trong findings (n = số thứ tự, s = câu, t = loại khẳng định, c = độ tin cậy); mục có sẵn summary là mục không đổi, chỉ dùng cho tóm tắt chung.',
      '- Mỗi câu ghi f = số n của các phát hiện mà câu đó tóm tắt (câu lấy từ mục có sẵn summary: ghi tên mục).',
      '- Mục có rewrite = true: MỌI phát hiện của mục phải được nêu ý chính, gộp các ý gần nhau vào một câu. Không bỏ sót khoảng trống nội dung nào.',
      '- Không mạnh hơn phát hiện gốc: inference và assumption viết là nhận định hoặc giả thuyết. Phát hiện chỉ đề nghị rà soát từng URL trước khi quyết định thì tóm tắt cũng chỉ nói rà soát, không nói noindex, ngăn chỉ mục, chuyển hướng hay xóa.',
      '- Chỉ nêu số thật cần thiết. Mỗi số chép nguyên văn từ finding, đúng website, truy vấn và khoảng thời gian.',
      '- Khoảng trống (gaps) chỉ nêu là còn thiếu bằng chứng, không suy đoán.',
      '- Mỗi mục 1–5 câu, mỗi câu dưới 300 ký tự; tóm tắt chung 3–6 câu, phủ đủ các mục.',
    ].join('\n')}`,
    `<<<MR_SUMMARY_ITEMS\n${JSON.stringify({ sections: active })}\nMR_SUMMARY_ITEMS>>>`,
    `Trả lời DUY NHẤT một JSON, sections chỉ gồm các mục có rewrite = true: ${SUMMARY_SHAPE}`,
  ].join('\n\n');
}

const HEDGE = /nhận định|giả thuyết|có thể|cân nhắc|đề xuất|dự kiến|chưa|dấu hiệu|tham khảo|tự công bố|ghi chú|cần (?:được )?(?:rà soát|kiểm|đối chiếu|xác minh|khảo sát)/iu;
const GUESS = /giả thuyết|giả định|chưa|ghi chú/iu;
/** A sentence resting on no verified finding says so. */
function hedged(text, from) {
  if (!from.length || from.some((f) => f.claim_type === 'verified_fact')) return text;
  if (from.every((f) => f.claim_type === 'assumption')) return GUESS.test(text) ? text : `Giả thuyết: ${text}`;
  return HEDGE.test(text) ? text : `Nhận định: ${text}`;
}
/** What the current findings do not carry in one sentence: numbers none of them states, and why else it cannot stand. */
function sentenceProblems(line, findings, sites) {
  const stated = findings.map((f) => plainText(f.statement).normalize('NFC'));
  const numbers = (line.match(/\d+(?:[.,]\d+)*/g) || []).filter((n) => !stated.some((s) => new RegExp(`(?<![\\d.,])${n.replace(/[.]/g, '\\.')}(?![\\d]|[.,]\\d)`, 'u').test(s)));
  const why = Q.labelsOf(Q.checkClaim({ section: 'summary', key: 'summary', statement: line, claim_type: 'inference', confidence: 'medium', evidence_refs: [] }, { sources: new Map(), findings: new Map() }));
  const wrong = sites ? N.checkArithmetic(line, sites).issues.filter((x) => Q.HARD_NUMBER.has(x.code)).map(N.describe) : [];
  return { numbers, why: [...why, ...wrong, ...N.costShares(line, stated).map(N.describe)] };
}
const split = (text) => plainText(text).normalize('NFC').split(/(?<=[.!?])\s+/u).map((x) => x.trim()).filter(Boolean);
/** Sentences the findings carry; an example in brackets with an unknown number is left out instead of the whole sentence. */
function unsupportedSentences(text, findings, sites = null) {
  const keep = [];
  const drop = [];
  const problems = [];
  for (const line of split(text)) {
    const p = sentenceProblems(line, findings, sites);
    if (!p.numbers.length && !p.why.length) { keep.push(line); continue; }
    problems.push(`"${clip(line, 140)}": ${[p.numbers.length ? `số ${p.numbers.join(', ')} không có trong phát hiện nào` : '', ...p.why].filter(Boolean).join('; ')}`);
    const bare = line.replace(/\s*\((?:[^()]|\([^()]*\))*\)/gu, (g) => (sentenceProblems(g, findings, sites).numbers.length || (p.why.length && !p.numbers.length) ? '' : g));
    const q = bare !== line ? sentenceProblems(bare, findings, sites) : p;
    if (bare !== line && !q.numbers.length && !q.why.length) keep.push(bare); else drop.push(line);
  }
  return { text: keep.join(' '), drop, problems };
}

const pairs = (text) => { const w = String(text).normalize('NFC').toLowerCase().match(/\p{L}+/gu) || []; return new Set(w.slice(1).map((x, i) => `${w[i]} ${x}`)); };
/** Does the sentence speak of this finding at all? A bare claim of having covered it is not enough. */
const speaksOf = (text, f) => { const own = pairs(f.statement); let n = 0; for (const p of pairs(text)) if (own.has(p) && (n += 1) >= 2) return true; return false; };
/** The finding in its own words, short: its first sentences, without examples when long, never stronger than the finding. */
function ownWords(f) {
  const LIMIT = 420;
  const lines = split(f.statement);
  let s = '';
  for (const x of lines) { if (s && s.length + x.length > LIMIT) break; s = s ? `${s} ${x}` : x; }
  if (s.length > LIMIT) s = s.replace(/\s*\((?:[^()]|\([^()]*\))*\)/gu, '').replace(/\s+([,;.:])/gu, '$1');
  if (s.length > LIMIT) { const cut = Math.max(s.lastIndexOf(';', LIMIT), s.lastIndexOf(', ', LIMIT)); s = cut > 60 ? s.slice(0, cut) : clip(s, LIMIT); }
  return hedged(/[.!?…]$/.test(s) ? s : `${s}.`, [f]);
}

/** Own words without a sentence that tells a legal date or a cost in a way the summary may not. */
const carried = (text, f) => split(text).filter((s) => !Q.checkClaim({ section: 'summary', key: 'summary', statement: s, claim_type: 'inference', evidence_refs: [] }, Q.contextOf(null)).includes('legal_scope_omitted') && !N.costShares(s, [f.statement]).length).join(' ');

/** One text of the answer: [{ t, f }] (or plain text from an Agent that ignored the shape). */
function readText(value, scope, sites) {
  const items = Array.isArray(value) ? value.filter((x) => x && typeof x.t === 'string') : null;
  const all = scope.map((x) => x.f);
  const out = { text: '', drop: [], problems: [], bad: new Set(), covered: items ? new Set() : null };
  const parts = [];
  for (const [i, it] of (items || [{ t: typeof value === 'string' ? value : '', f: [] }]).entries()) {
    const from = scope.filter((x) => (Array.isArray(it.f) ? it.f : [it.f]).map(Number).includes(x.n));
    const r = unsupportedSentences(it.t, all, sites);
    out.drop.push(...r.drop);
    out.problems.push(...r.problems);
    if (r.problems.length) out.bad.add(i);
    if (!r.text) continue;
    const text = hedged(r.text, from.map((x) => x.f));
    parts.push(/[.!?…]$/.test(text) ? text : `${text}.`);
    if (out.covered) from.filter((x) => speaksOf(text, x.f)).forEach((x) => out.covered.add(x.n));
  }
  out.text = parts.join(' ');
  return out;
}

/**
 * Agent answer → { summary, sections, dropped, problems }. `problems` is what one correction turn may ask for.
 * `last`: no turn is left, so a finding the text of its section leaves out is added in its own words.
 */
function readSummary(answer, { result: draft, sections, without = [], sites = null, last = false }) {
  if (!answer || (typeof answer.summary !== 'string' && !Array.isArray(answer.summary))) return null;
  const list = numbered(Q.withoutFindings(draft, without));
  const top = readText(answer.summary, list, sites);
  if (!top.text) return null;
  const problems = new Map(top.problems.length ? [['summary', top.problems]] : []);
  const bad = new Map([['summary', top.bad]]);
  const out = {};
  const added = [];
  const dropped = [...top.drop];
  for (const k of sections) {
    const scope = list.filter((x) => x.section === k);
    const r = readText((answer.sections || {})[k], scope, sites);
    dropped.push(...r.drop);
    bad.set(k, r.bad);
    const left = r.covered || !r.text ? scope.filter((x) => !(r.covered && r.covered.has(x.n))) : [];
    const why = [...r.problems, ...(left.length ? [`chưa nêu phát hiện ${left.map((x) => `${x.n} (${clip(x.f.statement, 90)})`).join('; ')}`] : []), ...(r.covered || !scope.length ? [] : ['thiếu f cho từng câu'])];
    if (why.length) problems.set(k, why);
    const own = last && (answer.sections || {})[k] != null ? left.filter((x) => !Q.checkClaim({ ...x.f, section: k }, Q.contextOf(draft)).some(Q.isHard)) : [];
    added.push(...own.map((x) => `${k}/${x.f.key}`));
    out[k] = [r.text, ...own.map((x) => carried(ownWords(x.f), x.f))].filter(Boolean).join(' ') || null;
  }
  return { summary: top.text, sections: out, dropped, problems, added, bad };
}

/** The one correction turn of a summary: only the sentences that need it; the others stay as they are. */
function summaryRepairPrompt(problems) {
  return `MR_SUMMARY_REPAIR — các câu sau chưa đạt. Trả lời DUY NHẤT một JSON cùng cấu trúc, CHỈ gồm câu thay thế cho câu bị nêu và câu cho phát hiện chưa nêu. Câu khác đã nhận, giữ nguyên và không gửi lại. Không giải thích:\n${[...problems].map(([k, why]) => `- ${k}: ${why.join(' | ')}`).join('\n')}`;
}
const SUMMARY_AGAIN = 'MR_SUMMARY_REPAIR — câu trả lời không đọc được. Trả lại TOÀN BỘ JSON đúng cấu trúc trên, mỗi câu dưới 300 ký tự, không giải thích.';
/** Share of the word pairs two sentences have in common, seen from the shorter one. */
function likeness(a, b) { const [x, y] = [pairs(a), pairs(b)].sort((p, q) => p.size - q.size); let n = 0; for (const p of x) if (y.has(p)) n += 1; return x.size ? n / x.size : 0; }
/** Corrected sentences take the place of the ones they correct. A sentence that was fine is never lost, sent again or not. */
function mergeSummaries(first, second, { problems, bad }) {
  const again = { summary: second && second.summary, ...((second && second.sections) || {}) };
  const merge = (k, was) => {
    if (!problems.has(k)) return was;
    const fresh = (Array.isArray(again[k]) ? again[k] : typeof again[k] === 'string' && again[k].trim() ? [{ t: again[k], f: [] }] : []).filter((x) => x && typeof x.t === 'string' && x.t.trim());
    if (!fresh.length) return was;
    if (!Array.isArray(was)) return fresh;
    const refs = (x) => (Array.isArray(x.f) ? x.f : [x.f]).map(String);
    const wrong = bad.get(k) || new Set();
    const out = [];
    const put = new Set();
    was.filter((x) => x && typeof x.t === 'string').forEach((x, i) => {
      const by = fresh.filter((y) => likeness(x.t, y.t) >= 0.6 || (wrong.has(i) && refs(y).some((f) => refs(x).includes(f))));
      if (!by.length) out.push(x);
      for (const y of by) if (!put.has(y)) { put.add(y); out.push(y); }
    });
    return [...out, ...fresh.filter((y) => !put.has(y))];
  };
  return { summary: merge('summary', first.summary), sections: Object.fromEntries([...new Set([...Object.keys(first.sections || {}), ...[...problems.keys()].filter((k) => k !== 'summary')])].map((k) => [k, merge(k, (first.sections || {})[k])])) };
}

module.exports = { selfCheckPrompt, applySelfCheck, reviewPrompt, repairPrompt, mergeAnswers, batches, summaryPrompt, readSummary, summaryRepairPrompt, SUMMARY_AGAIN, mergeSummaries, unsupportedSentences, principlesText, REVIEW_CHUNK };
