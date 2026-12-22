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

/** Group review of a draft: the evidence of all findings is listed once, then the findings refer to it. */
function reviewPrompt({ ctx, work, rules, outputShape, renderEvidence }) {
  const evidence = new Map();
  for (const w of work) for (const e of w.fe.evidence) if (!evidence.has(e.ref)) evidence.set(e.ref, e);
  return [
    'MR_QUALITY_REVIEW — tự rà soát chất lượng kết luận Market Research của SEO-OPS trước khi Owner duyệt báo cáo tổng thể. Chỉ xem các phát hiện được liệt kê. Không dùng công cụ, không tìm thêm.',
    `## Bối cảnh\n- Cụm: ${ctx.cluster || '—'} · thị trường ${ctx.market || '—'} · ngày nghiên cứu ${ctx.research_date || '—'}`,
    `## Nguyên tắc\n${principlesText()}`,
    `## Quy tắc\n${rules}\n${[
      '- "signals" là dấu hiệu do quy tắc tự động phát hiện, có thể nhầm. Danh sách rỗng nghĩa là quy tắc không thấy gì: vẫn tự đánh giá theo nguyên tắc.',
      '- upheld: kết luận đã đúng mức. revised: viết lại hẹp hơn, hạ claim_type hoặc confidence, giữ phần có giá trị. Không thêm số, không nâng mức, không thêm nguồn ngoài danh sách của phát hiện.',
      '- withdrawn chỉ khi phát hiện trùng hoàn toàn với phát hiện khác hoặc không còn phần nào có giá trị; nêu rõ phát hiện trùng. Cơ hội SEO hợp lý phải được giữ.',
      '- Phát hiện missing_evidence chỉ được đọc và giữ (upheld): bằng chứng chưa có thì không viết lại thành kết luận.',
      '- Không trả needs_evidence để đòi thêm dữ liệu: hạ mức kết luận theo bằng chứng đang có.',
    ].join('\n')}`,
    `## Bằng chứng dùng chung\n${[...evidence.values()].map(renderEvidence).join('\n') || '- (không có)'}`,
    `<<<MR_QUALITY_REVIEW_ITEMS\n${JSON.stringify(work.map((w) => ({ finding: w.finding, statement: w.original.statement, claim_type: w.original.claim_type, confidence: w.original.confidence, site_ids: w.original.site_ids, signals: Q.labelsOf(w.q.flags), how_to_fix: Q.fixesOf(w.q.flags), refs: (w.original.evidence_refs || []).map(String), cited_by: w.deps.slice(0, 10) })))}\nMR_QUALITY_REVIEW_ITEMS>>>`,
    `## Đầu ra\nTrả lời DUY NHẤT một JSON, mỗi phát hiện ở trên đúng một phần tử:\n${outputShape}`,
  ].join('\n\n');
}

module.exports = { selfCheckPrompt, applySelfCheck, reviewPrompt, principlesText, REVIEW_CHUNK };
