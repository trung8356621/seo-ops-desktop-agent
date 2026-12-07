'use strict';

/**
 * SEO-OPS Skill profile for the Core Dynamic Skill registry: initial system Skills, the capabilities this Desktop +
 * backend actually support (a Skill asking for anything else shows "System Capability Required"), and the
 * deterministic evaluation cases used for before/after evaluation. No SEO rule engine and no replacement scoring:
 * Skills are guidance for the Agent; eligibility, reservations and writes stay backend-authoritative.
 */

const CAPABILITIES = [
  'content_plan.candidates.read', // Step 1 stats + candidate evidence (backend)
  'content_plan.ideas.write', // Step 2 Ideas for existing candidates only
  'content_plan.history.read', // earlier plans' decisions for the same objects
  'link_pool.candidates.read', // link-map evidence of articles needing inbound links
  'link_pool.match', // match waiting requirements to Ideas / Draft items
  'link_pool.replenish', // propose up to 100 requirements (Manager confirms)
  'seo_data.read', // seo.data_read / MCP read tools
  'content_project.generator_input', // Embed Links + brief reach the existing Generator input
];

const VERIFIED = '2026-12-07T00:00:00.000Z';

const SYSTEM_SKILLS = [
  {
    id: 'article-improvement',
    title: 'Article Improvement',
    task: 'content_plan.ideas.rewrite',
    verified_at: VERIFIED,
    content: {
      knowledge: 'Bài cũ cần cải thiện khi: nội dung mỏng hoặc lỗi thời, tiêu đề/mô tả không khớp ý định tìm kiếm, thiếu liên kết nội bộ, SEO Score thấp. SEO Score chỉ là một tín hiệu, không phải điều kiện.',
      instructions: [
        'Với mỗi bài ứng viên (ref article:<id>), đề xuất: title mới, description (hướng viết lại ngắn gọn), writing_direction, reason (bằng chứng cụ thể từ dữ liệu), urgency 1–5.',
        'Chỉ đổi primary_keyword khi có lý do rõ ràng (sai ý định, trùng bài khác); nếu không, bỏ trống để giữ từ khóa gốc.',
        'Nếu bài đã tốt hoặc không đáng làm lại, dùng recommendation "skip" với reason.',
        'Không thêm, đổi hay bỏ ứng viên; không tự đề xuất URL hay dữ liệu không có trong input.',
      ].join('\n'),
      workflow: '1. Đọc lịch sử kế hoạch trước (history) để không lặp lại đề xuất đã bị loại.\n2. Đánh giá từng bài theo bằng chứng.\n3. Trả JSON đúng output_template.',
      output_template: '{"ideas":[{"ref":"article:<id>","title":"","primary_keyword":"","description":"","writing_direction":"","reason":"","urgency":3,"recommendation":"improve|skip"}]}',
      required_capabilities: ['content_plan.ideas.write', 'content_plan.history.read'],
    },
    sources: [{ id: 'sys', kind: 'system', title: 'SEO-OPS V0.3 Content Planning design', ref: 'gdoc:1PQ2Y79GVeqr1Gqq5xWdlsHvdIqqcGTvJtcTaMuOsx94', selected_by: 'system', verified_at: VERIFIED }],
  },
  {
    id: 'new-content',
    title: 'New Content',
    task: 'content_plan.ideas.new',
    verified_at: VERIFIED,
    content: {
      knowledge: 'Từ khóa ứng viên là từ khóa của website chưa có bài focus trên website đó. Volume chỉ là tín hiệu xếp hạng.',
      instructions: [
        'Với mỗi từ khóa (ref keyword:<id>), đề xuất bài mới: title, description (góc tiếp cận), writing_direction, reason, urgency 1–5.',
        'primary_keyword mặc định là chính cụm từ; chỉ đổi khi cụm gốc sai chính tả hoặc ý định rõ ràng khác.',
        'Từ khóa không đáng viết: recommendation "skip" với reason.',
      ].join('\n'),
      workflow: '1. Kiểm tra history.\n2. Nhóm ý định để tránh hai bài trùng ý định trong cùng kế hoạch.\n3. Trả JSON đúng output_template.',
      output_template: '{"ideas":[{"ref":"keyword:<id>","title":"","primary_keyword":"","description":"","writing_direction":"","reason":"","urgency":3,"recommendation":"improve|skip"}]}',
      required_capabilities: ['content_plan.ideas.write', 'content_plan.history.read'],
    },
    sources: [{ id: 'sys', kind: 'system', title: 'SEO-OPS V0.3 Content Planning design', ref: 'gdoc:1PQ2Y79GVeqr1Gqq5xWdlsHvdIqqcGTvJtcTaMuOsx94', selected_by: 'system', verified_at: VERIFIED }],
  },
  {
    id: 'internal-link-matching',
    title: 'Internal Link Matching',
    task: 'link_pool.match',
    verified_at: VERIFIED,
    content: {
      knowledge: 'Pool chứa bài cần thêm liên kết trỏ đến (bằng chứng từ link map). Khớp theo ngữ nghĩa giữa nội dung sắp viết và bài đích.',
      instructions: [
        'Chỉ khớp khi bài sắp viết thực sự liên quan đến bài đích; không ép khớp cho đủ số lượng.',
        'Tối đa 5 liên kết mỗi bài sắp viết; không khớp một bài với chính nó.',
        'Đề xuất anchor tự nhiên (2–6 từ) liên quan đến bài đích.',
      ].join('\n'),
      workflow: '1. Đọc danh sách requirement đang chờ.\n2. Với từng Idea/bài nháp, chọn các requirement liên quan nhất.\n3. Trả JSON đúng output_template.',
      output_template: '{"matches":[{"item_ref":"article:<id>|keyword:<id>|task:<id>","requirement_id":0,"anchor":"","reason":""}]}',
      required_capabilities: ['link_pool.match'],
    },
    sources: [{ id: 'sys', kind: 'system', title: 'SEO-OPS V0.3 Internal Link Pool design', ref: 'gdoc:1PQ2Y79GVeqr1Gqq5xWdlsHvdIqqcGTvJtcTaMuOsx94', selected_by: 'system', verified_at: VERIFIED }],
  },
  {
    id: 'content-writing',
    title: 'Content Writing',
    task: 'content_project.generator_input',
    verified_at: VERIFIED,
    content: {
      knowledge: 'Bài viết do Generator hiện có tạo ra từ brief và Embed Links của task.',
      instructions: [
        'Brief (description + writing_direction + yêu cầu thêm) là chỉ dẫn viết; giữ đúng primary_keyword.',
        'Mỗi Embed Link phải xuất hiện đúng một lần, đặt tự nhiên trong đoạn liên quan, đúng URL.',
      ].join('\n'),
      workflow: 'Generator hiện có xử lý; Skill này chỉ mô tả kỳ vọng cho brief và kiểm tra kết quả.',
      output_template: 'Không có (Generator hiện có).',
      required_capabilities: ['content_project.generator_input'],
    },
    sources: [{ id: 'sys', kind: 'system', title: 'SEO-OPS Generator writing input contract', ref: 'ContentProjectTaskCanonicalInputBuilder', selected_by: 'system', verified_at: VERIFIED }],
  },
  {
    id: 'seo-audit',
    title: 'SEO Audit',
    task: 'content_plan.ideas.rewrite',
    verified_at: VERIFIED,
    content: {
      knowledge: 'SEO Audit đánh giá bài đã đăng: tiêu đề, mô tả, cấu trúc heading, liên kết nội bộ/ngoài, độ dài, ý định tìm kiếm.',
      instructions: [
        'Nêu phát hiện bằng bằng chứng cụ thể từ dữ liệu bài (không đoán).',
        'Đề xuất hành động: cải thiện bài (rewrite brief) hoặc bỏ qua; không tự sửa bài trên WordPress.',
        'Không thêm, đổi hay bỏ ứng viên; chỉ audit các bài có trong input.',
        'Chỉ đổi primary_keyword khi có lý do rõ ràng (sai ý định, trùng bài khác); nếu không, giữ từ khóa gốc.',
      ].join('\n'),
      workflow: '1. Đọc dữ liệu bài.\n2. Liệt kê phát hiện theo mức độ.\n3. Đề xuất Idea cải thiện theo output_template của Article Improvement.',
      output_template: '{"ideas":[{"ref":"article:<id>","title":"","description":"","reason":"","urgency":3,"recommendation":"improve|skip"}]}',
      required_capabilities: ['seo_data.read', 'content_plan.ideas.write'],
    },
    sources: [{ id: 'sys', kind: 'system', title: 'SEO-OPS SEO Audit (Web) workflow', ref: 'SeoAuditSuggestionDecisionService', selected_by: 'system', verified_at: VERIFIED }],
  },
];

/** Deterministic evaluation cases per task: does the Skill state the contract the backend enforces? */
const CASES = {
  'content_plan.ideas.rewrite': [
    ['output_has_ref', (c) => /"ref"\s*:/.test(c.output_template)],
    ['output_has_title', (c) => /"title"\s*:/.test(c.output_template)],
    ['output_has_reason', (c) => /"reason"\s*:/.test(c.output_template)],
    ['output_has_urgency', (c) => /"urgency"\s*:/.test(c.output_template)],
    ['skip_allowed', (c) => /skip/i.test(c.instructions + c.output_template)],
    ['no_candidate_injection', (c) => /(không|never|do not)[^.\n]*(thêm|add)[^.\n]*(ứng viên|candidate)/i.test(c.instructions)],
    ['keyword_change_restricted', (c) => /primary_keyword/i.test(c.instructions)],
  ],
  'content_plan.ideas.new': [
    ['output_has_ref', (c) => /"ref"\s*:/.test(c.output_template)],
    ['output_has_title', (c) => /"title"\s*:/.test(c.output_template)],
    ['output_has_reason', (c) => /"reason"\s*:/.test(c.output_template)],
    ['skip_allowed', (c) => /skip/i.test(c.instructions + c.output_template)],
    ['keyword_change_restricted', (c) => /primary_keyword/i.test(c.instructions)],
  ],
  'link_pool.match': [
    ['output_has_requirement', (c) => /requirement_id/.test(c.output_template)],
    ['output_has_anchor', (c) => /anchor/.test(c.output_template)],
    ['no_forced_match', (c) => /(không ép|không bắt buộc|do not force|never force)/i.test(c.instructions)],
    ['max_links_stated', (c) => /\b5\b/.test(c.instructions)],
    ['no_self_link', (c) => /(chính nó|itself|self)/i.test(c.instructions)],
  ],
  'content_project.generator_input': [
    ['embed_links_once', (c) => /(một lần|once)/i.test(c.instructions)],
    ['exact_url', (c) => /(đúng URL|exact URL)/i.test(c.instructions)],
  ],
};

function evaluate(task, content) {
  const cases = CASES[task] || [];
  const results = cases.map(([id, fn]) => ({ id, pass: !!fn(content) }));
  return { task, cases: results, passed: results.filter((r) => r.pass).length, total: results.length };
}

const skillProfile = {
  capabilities: () => CAPABILITIES,
  systemSkills: () => SYSTEM_SKILLS,
  evaluate,
};

module.exports = { skillProfile, CAPABILITIES, SYSTEM_SKILLS, evaluate };
