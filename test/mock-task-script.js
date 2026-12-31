'use strict';

/**
 * Deterministic replies for explicit Native Manager Agent tasks (<manager_task kind="...">). Test-only: the real
 * provider produces these judgements; the backend validates every result again (unknown refs rejected there).
 */
const fs = require('node:fs');
const path = require('node:path');
const { think } = require('./fixtures/agent-run-brain');

const FENCE = '```';

function loadGroupDirectionsPayload(text, cwd) {
  const file = String(text).match(/group_directions_payload_file:\s*\.\/(\S+)/);
  if (!file || !cwd) return null;
  return JSON.parse(fs.readFileSync(path.join(cwd, file[1]), 'utf8'));
}

function groupDirectionsFence(p) {
  const fence = (obj) => `Kết quả:\n\n${FENCE}manager-task\n${JSON.stringify(obj)}\n${FENCE}`;
  const sites = Array.isArray(p.sites) ? p.sites : [];
  return fence({
    directions: sites.map((s) => {
      const w = s.is_primary_domain ? [35, 25, 15, 15, 10] : [30, 15, 25, 20, 10];
      return {
        site_id: s.site_id,
        direction: s.is_primary_domain
          ? `${s.domain} phát triển thương hiệu và năng lực tổng thể của nhóm (mock).`
          : `${s.domain} phân hóa theo nhu cầu khách hàng riêng (mock).`,
        criteria: [
          { id: 'core', direction: `${s.domain} chủ lực sản phẩm cốt lõi (mock).`, weight: w[0] },
          { id: 'geo', direction: `${s.domain} chuyên môn để AI trích dẫn (mock).`, weight: w[1] },
          { id: 'traffic', direction: `${s.domain} mở rộng traffic tự nhiên (mock).`, weight: w[2] },
          { id: 'engagement', direction: `${s.domain} hướng dẫn, so sánh hữu ích (mock).`, weight: w[3] },
          { id: 'expansion', direction: `${s.domain} mở rộng cơ hội mới (mock).`, weight: w[4] },
        ],
      };
    }),
  });
}

/** Keyword semantic review: the first candidate Topic when the task offers one, otherwise keep without a Topic. */
function semanticReviewFence(cwd) {
  const { items } = JSON.parse(fs.readFileSync(path.join(cwd, 'review-keywords.json'), 'utf8'));
  const basis = 'Căn cứ giả lập của mock agent.';
  return `${FENCE}manager-task\n${items.map((it) => JSON.stringify(it.candidate_topics.length ? { id: it.id, action: 'topic', topic_ref: it.candidate_topics[0].ref, confidence: 0.8, basis } : { id: it.id, action: 'keep', confidence: 0.6, basis })).join('\n')}\n${FENCE}`;
}

function taskReply(text, cwd = null) {
  const run = think(String(text)); // a turn of an Agent Run
  if (run) return JSON.stringify(run);
  if (cwd && /Read \.\/review-keywords\.json/.test(String(text))) return semanticReviewFence(cwd);
  const filePayload = /industry\.group_directions/.test(String(text)) ? loadGroupDirectionsPayload(text, cwd) : null;
  if (filePayload) return groupDirectionsFence(filePayload);
  if (/^You are the editor of one finished/m.test(String(text))) return articleReview(String(text));
  if (/art director of one Vietnamese web article/.test(String(text))) return JSON.stringify({ concept: { scene: 'xưởng may', person: 'thợ may', object: 'túi canvas', tone: 'ấm', title_style: 'chữ đậm' }, thumbnail: { description: 'Một người thợ trải ba tấm vải khác nhau lên bàn cắt cạnh cửa sổ, nắng sớm chiếu nghiêng.', title: '', alt: 'Thợ may bên bàn cắt' }, sections: [...String(text).matchAll(/^### (\S+) \| (.+)$/gm)].slice(0, 2).map((s) => ({ id: s[1], description: `Cận cảnh minh họa cho phần ${s[2]}, ánh sáng dịu, hậu cảnh xưởng may mờ nhẹ phía sau.`, title: s[2], labels: [], alt: s[2] })) });
  const m = String(text).match(/<manager_task kind="([a-z_.]+)"[^>]*>\n([\s\S]*?)\n<\/manager_task>/);
  if (!m) return null;
  const kind = m[1];
  const p = JSON.parse(m[2]);
  const fence = (obj) => `Kết quả:\n\n${FENCE}manager-task\n${JSON.stringify(obj)}\n${FENCE}`;
  if (kind === 'content_plan.ideas') {
    return fence({ ideas: p.items.map((it, i) => {
      const base = it.kind === 'rewrite' ? (it.original.title || it.ref) : (it.original.phrase || it.ref);
      const regen = p.mode === 'regen_selected';
      const title = regen ? `${base} — bản mới${it.manager_instruction ? ` (${it.manager_instruction})` : ''}` : (it.kind === 'rewrite' ? `Cải thiện: ${base}` : `Bài mới: ${base}`);
      return { ref: it.ref, title, primary_keyword: it.original.focus_keyword || it.original.phrase || base, description: `Hướng viết cho ${base}`, reason: `Bằng chứng: SEO score ${it.original.seo_score ?? '—'}; skill ${p.skills.rewrite.id} v${p.skills.rewrite.version}`, urgency: (i % 5) + 1, recommendation: 'improve', ...(p.cite ? { sources: [p.cite[0], 'ms:5:99:dir:bia', p.cite[0]] } : {}), ...(p.link_targets && (it.link_target_ids || []).length ? { internal_links: [{ article_id: it.link_target_ids[i % it.link_target_ids.length], anchor: 'xem thêm trang liên quan' }, { article_id: 999999, anchor: 'trang bịa' }] } : {}) };
    }) });
  }
  if (kind === 'link_pool.match') {
    const matches = [];
    const used = new Set();
    for (const r of p.requirements) {
      const item = p.items.find((it) => !used.has(it.item_ref) && it.item_ref !== r.target_ref); // never a self link
      if (!item) break;
      used.add(item.item_ref);
      matches.push({ item_ref: item.item_ref, requirement_id: r.requirement_id, anchor: r.anchor_hint || r.title });
    }
    return fence({ matches });
  }
  if (kind === 'link_pool.replenish') {
    return fence({ entries: p.candidates.slice(0, 3).map((c) => ({ article_id: c.article_id, reason: `Chỉ có ${c.inbound ?? 0} liên kết trỏ đến`, anchor_hint: c.focus_keyword })) });
  }
  if (kind === 'skill.research') {
    const src = (p.sources[0] && p.sources[0].title) || 'nguồn';
    const caps = [...(p.current.required_capabilities || [])];
    if (/xóa bài|delete/i.test(p.goal)) caps.push('wordpress.article.delete');
    return fence({ content: { ...p.current, instructions: `${p.current.instructions}\n- Cập nhật theo ${src}: kiểm tra Search Intent trước khi viết lại tiêu đề.`, required_capabilities: caps }, source_findings: p.sources.map((s, i) => ({ ref: s.ref || s.title, assessment: i === 0 ? 'supports' : 'not_used', note: 'mock' })), note: `Research: ${p.goal}` });
  }
  if (kind === 'industry.group_directions') {
    return groupDirectionsFence(p);
  }
  if (kind === 'industry.business_facts') return fence(businessFacts(p.evidence));
  return null;
}

/** Reads the evidence by simple words, and makes the mistakes the app has to catch: an invented figure, a price step, a founding year. */
function businessFacts(evidence) {
  const at = (re) => evidence.filter((e) => re.test(e.text));
  const refs = (re) => at(re).map((e) => e.ref);
  const facts = [
    { kind: 'experience', value: 'hơn 10 năm', refs: refs(/hơn 10 năm kinh nghiệm/), note: 'Các website ghi số năm khác nhau.' },
    { kind: 'experience', value: '17 năm', refs: refs(/thành lập năm/) },
    { kind: 'moq', value: '100 sản phẩm', condition: 'mẫu có sẵn của xưởng', refs: refs(/mẫu có sẵn/i) },
    { kind: 'moq', value: '300 sản phẩm', refs: refs(/tối thiểu 300/) },
    { kind: 'moq', value: '1.000 sản phẩm', refs: refs(/Giá giảm/) },
    { kind: 'warranty', value: '24 tháng', refs: refs(/bảo hành/i) },
    { kind: 'shipping', value: 'Giao hàng toàn quốc', refs: refs(/giao hàng toàn quốc/i) },
    { kind: 'commitment', value: 'Đổi mới khi lỗi đường may', refs: refs(/đổi mới/i) },
    { kind: 'address', value: '48/3 Đường Số 3, Phường Mẫu', condition: 'Xưởng sản xuất', refs: refs(/^Xưởng sản xuất: 48/) },
  ];
  return { name: { value: 'Xưởng May Ánh Dương Mẫu', refs: refs(/^Xưởng May Ánh Dương Mẫu/) }, facts, not_company: at(/Anh Bình/).map((e) => ({ ref: e.ref, why: 'Kinh nghiệm của một người' })) };
}

/** Mode 1 adds the keyword to the introduction, mode 2 proposes one section. */
function articleReview(text) {
  const kw = (/^Focus keyword: (.+)$/m.exec(text) || [])[1];
  if (/asks for proposals/.test(text)) return '[[SECTION 1 | Trả lời ngay ở câu đầu]]<h2>Chọn vải</h2><p>Chọn canvas khi cần in rõ, chọn vải bố khi cần đựng nặng.</p>[[KEEP 1]][[/SECTION]]';
  return `[[SECTION 0]]<p>Muốn đặt ${kw}, bạn cần biết ba điều.</p>[[/SECTION]]`;
}

module.exports = { taskReply };
