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
        'Từ khóa không đáng viết: recommendation "skip" với reason, và skip_code là một trong: "duplicate" (bài đã có trả lời cùng ý định; thêm skip_article_id nếu dữ liệu được giao có ID bài đó, không tự đoán), "off_strategy" (ngoài định hướng hoặc chủ đề của website), "period" (đáng viết nhưng chưa hợp kỳ này). Không rõ thuộc loại nào thì để trống skip_code.',
      ].join('\n'),
      workflow: '1. Kiểm tra history.\n2. Nhóm ý định để tránh hai bài trùng ý định trong cùng kế hoạch.\n3. Trả JSON đúng output_template.',
      output_template: '{"ideas":[{"ref":"keyword:<id>","title":"","primary_keyword":"","description":"","writing_direction":"","reason":"","urgency":3,"recommendation":"improve|skip","skip_code":"","skip_article_id":0}]}',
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
  {
    // V0.4 stabilization: general business-assessment methodology for Plan V2 decisions. It reuses the website's
    // Business Profile (site knowledge) as context and never edits it; no keyword text or id appears here — the
    // owner's examples are calibration fixtures, not rules.
    id: 'seo-strategy-assessment',
    title: 'SEO Strategy Assessment',
    task: 'plan_v2.assessment',
    verified_at: '2026-12-08T00:00:00.000Z',
    content: {
      knowledge: [
        'Bối cảnh kinh doanh lấy từ Business Profile (hồ sơ website: sản phẩm/dịch vụ, khách hàng mục tiêu, ngành, mô hình bán). Skill này không thay đổi hồ sơ đó.',
        'Giá trị SEO không chỉ đến từ liên quan thương mại trực tiếp. Một website có thể dùng hợp lệ nội dung lân cận để thu hút traffic từ đúng tập khách hàng, xây độ phủ chủ đề, tạo điểm đặt liên kết nội bộ tới trang sản phẩm và tăng nhận diện.',
        'Ba chiều độc lập cho mỗi bản ghi: Strategic Relevance (mức gắn với chiến lược kinh doanh), Processing Priority (xử lý trước hay sau, 1–5) và Treatment (hành động: giữ, hạn chế, nhóm, chuyển topic, sửa, viết lại, loại). Không suy chiều này từ chiều kia.',
        'Limited (hạn chế) nghĩa là giữ giá trị hiện có nhưng không đầu tư mở rộng; Limited không phải loại bỏ.',
      ].join('\n'),
      instructions: [
        '1. Với mỗi bản ghi, trả lời ba câu hỏi trước khi chọn mức relevance:',
        '   (a) Liên quan kinh doanh: bản ghi có nói về sản phẩm/dịch vụ, ngành hoặc nhu cầu mà website giải quyết không?',
        '   (b) Trùng tập khách hàng: người tìm cụm này có hợp lý là khách hàng, người dùng sản phẩm hoặc người ảnh hưởng quyết định mua của website không? Hiểu rộng: tính cả người đọc có thể mua hoặc dùng loại sản phẩm này trong đời sống, không chỉ người đang có ý định mua ngay. Mô hình bán B2B / gia công không loại trừ trùng khách hàng: người quyết định đặt hàng cho tổ chức cũng là người tiêu dùng, và nội dung tiêu dùng giúp nhận diện thương hiệu.',
        '   (c) Cơ hội mở rộng traffic hợp lý: website có thể phục vụ người đọc này một cách tự nhiên và dẫn họ tới nội dung/sản phẩm chính không?',
        '2. Gán relevance theo câu trả lời: core/direct khi (a) rõ ràng; adjacent khi (a) yếu nhưng (b) và (c) đều có; limited khi chỉ có một phần (b) hoặc (c) — giữ, không mở rộng; irrelevant chỉ khi cả (a), (b), (c) đều không có.',
        '3. Không mặc định mọi chủ đề thuộc ngành lân cận là không liên quan. Lĩnh vực tiêu dùng được hiểu theo nhóm nhu cầu rộng của khách hàng (ví dụ một nhóm như thời trang gồm trang phục, phụ kiện, cách phối và chăm sóc trang phục), không chỉ đúng loại sản phẩm website bán. Nội dung tiêu dùng trong cùng nhóm nhu cầu đó (cách dùng, chăm sóc, phối hợp, chọn lựa, phong cách sống) có trùng khách hàng một phần: tối thiểu là limited, không phải irrelevant, kể cả khi không dẫn thẳng tới đơn hàng.',
        '4. Ý định tìm hiểu, xếp hạng hoặc so sánh thương hiệu/sản phẩm của bên thứ ba mà website không bán: người tìm muốn biết về thương hiệu khác, không phải nhu cầu website đáp ứng — (b) và (c) không có, kể cả khi người đọc tình cờ cũng có thể là khách hàng; xếp irrelevant, trừ khi website bán hoặc gia công đúng thương hiệu/sản phẩm đó. Chủ đề nằm ngoài mọi nhóm nhu cầu của khách hàng cũng vậy.',
        '5. Loại bỏ (*.exclude, quarantine) cần một lý do kinh doanh cụ thể cho chính bản ghi đó: nêu vì sao không trùng khách hàng, không liên quan kinh doanh và không có đường traffic hợp lý — hoặc duplicate_of trỏ tới bản ghi được giữ. "Không phải sản phẩm chính" hay "người đọc chưa có ý định mua ngay" một mình không đủ để loại.',
        '6. Bản ghi website đang dùng (đã có bài viết hoặc đang gắn chủ đề) là dấu hiệu website đã chủ động chọn chủ đề đó để thu hút traffic; cân nhắc điều này trước khi đề xuất loại.',
        '7. Khi phân vân giữa limited và irrelevant, chọn limited, nêu lý do và thêm open_question cho Manager.',
        '8. Priority đánh giá độ cấp bách/cơ hội xử lý, không phải độ liên quan: bản ghi core đã tốt có thể là priority thấp và treatment keep.',
        '9. Treatment theo relevance: limited → *.limit hoặc keep; adjacent → giữ, nhóm/chuyển topic nếu cần; irrelevant (đủ điều kiện mục 5) → *.exclude.',
        '10. Ghi trong reason của từng bản ghi câu trả lời ngắn cho (a)/(b)/(c). Không bịa số liệu traffic, thứ hạng hay chuyển đổi.',
      ].join('\n'),
      workflow: '1. Đọc Business Profile trong ngữ cảnh website.\n2. Đọc bản ghi bằng công cụ SEO-OPS (bản ghi chưa đọc không được xếp).\n3. Mỗi bản ghi: trả lời (a)/(b)/(c) → relevance → priority → treatment.\n4. Kiểm tra mọi đề xuất loại bỏ theo mục 5 và 6.\n5. Trả kết quả theo hợp đồng Plan V2.',
      output_template: 'item Plan V2: {"ref":"<type>:<id>","relevance":"irrelevant|limited|adjacent|direct|core","priority":1-5,"reason":"(a) … (b) … (c) …","confidence":"high|medium|low"}',
      required_capabilities: ['seo_data.read'],
    },
    sources: [
      { id: 'owner', kind: 'note', title: 'Owner decision O1 (Plan V2 design r2) and V0.4 stabilization brief: relevance, priority and treatment are independent; limited ≠ exclusion; exclusion needs a specific business justification', ref: 'Native-Manager-Plan-V2-Design O1/O11', selected_by: 'manager', verified_at: '2026-12-08T00:00:00.000Z' },
    ],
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
  'plan_v2.assessment': [
    ['three_dimensions', (c) => /Relevance/i.test(c.knowledge) && /Priority/i.test(c.knowledge) && /Treatment/i.test(c.knowledge)],
    ['limited_not_exclusion', (c) => /Limited[^.\n]*không phải loại bỏ|limited is not exclusion/i.test(c.knowledge + c.instructions)],
    ['adjacent_value', (c) => /lân cận/i.test(c.knowledge) && /traffic/i.test(c.knowledge)],
    ['audience_business_traffic', (c) => /khách hàng/i.test(c.instructions) && /kinh doanh/i.test(c.instructions) && /traffic/i.test(c.instructions)],
    ['exclusion_requires_justification', (c) => /lý do kinh doanh cụ thể|specific business justification/i.test(c.instructions)],
    ['no_adjacent_assumption', (c) => /Không mặc định|do not assume/i.test(c.instructions)],
    ['no_invented_numbers', (c) => /(không bịa|do not invent)/i.test(c.instructions)],
    ['no_hardcoded_records', (c) => !/(keyword|topic|article):\d+/.test(c.knowledge + c.instructions + c.workflow)],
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
