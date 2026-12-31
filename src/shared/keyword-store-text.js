'use strict';

/**
 * Kho từ khóa in words: stages, evaluations and why a keyword is not for a new article. Shared by the screen
 * (keywordStoreModel.mjs) and the Agent's tools, so both say the same thing about the same number. Pure.
 */
const n = (v) => Number(v) || 0;
const sumOf = (o, keys) => keys.reduce((a, k) => a + n(o && o[k]), 0);

const STAGE_TEXT = {
  priority: 'Ưu tiên viết mới', open: 'Planning chọn được, xếp sau', near_article: 'Gần với bài đã có', repeat: 'Trùng ý với từ khóa khác',
  has_article: 'Đã có bài', held: 'Đang giữ chỗ', language: 'Không phải ngôn ngữ chính', filtered: 'Planning bỏ qua',
  case_study: 'Case Study của khách hàng', outdated: 'Đã hết thời', hidden: 'Đang ẩn khỏi SEO', quarantine: 'Đang cách ly', blocked: 'Bạn đã cấm dùng',
};
const STATES = {
  not_surveyed: ['Chưa khảo sát', ''], fit: ['Phù hợp chiến lược', 'ok'], off_strategy: ['Ngoài chiến lược', ''], recheck: ['Cần đánh giá lại', 'warn'], unknown: ['Chưa xác định', ''],
};
const BUCKETS = [['priority', 'Ưu tiên viết mới'], ['open', 'Chọn được, xếp sau'], ['article', 'Đã có bài'], ['held', 'Đang giữ chỗ'], ['duplicate', 'Trùng ý'], ['review', 'Cần xem xét']];
const REASON_TEXT = {
  existing_article: 'Trùng với bài đã có', plan_duplicate: 'Bạn đã loại vì trùng bài', product_page: 'Trang sản phẩm đã đáp ứng', case_study: 'Tên khách hàng hoặc dự án',
  navigational: 'Tìm liên hệ, địa chỉ', navigational_brand: 'Tìm tên website', junk_brand_entity: 'Tên thương hiệu khác',
  kf_off_strategy: 'Agent xếp ngoài chiến lược', plan_off_strategy: 'Bạn đã loại vì ngoài chiến lược', off_direction: 'Ngoài ngành hàng',
  kf_junk: 'Agent xếp là rác hoặc sai ngành', kf_quarantine: 'Agent đề xuất cách ly', kf_recheck: 'Chiến lược đã đổi, chờ đánh giá lại',
  junk_sentence: 'Câu dài, không phải từ khóa', junk_no_words: 'Chỉ có số hoặc ký hiệu', junk_too_short: 'Quá ngắn', outdated: 'Đã hết thời',
  same_search: 'Trùng ý với từ khóa khác', too_general: 'Quá chung', names_somebody: 'Nhắc tên một đơn vị khác', near_article: 'Gần với bài đã có',
  open_task: 'Đang viết trong một dự án', plan: 'Đang nằm trong kế hoạch', plan_excluded: 'Đã loại khỏi kế hoạch của kỳ này',
};

/** Why a keyword is not for a new article: rows in reading order. [id, label, when it is looked at again, stage, reasons] */
const LEFT_OUT = [
  ['has_article', 'Đã có bài', 'Dùng để viết lại. Quay về kho khi bài không còn.', 'has_article'],
  ['existing', 'Trùng với bài đã có', 'Dùng để viết lại. Xét lại khi bài thay đổi.', 'filtered', ['existing_article', 'plan_duplicate']],
  ['near', 'Gần với bài đã có', 'Planning xếp cuối, bạn vẫn chọn được.', 'near_article'],
  ['repeat', 'Trùng ý với từ khóa khác', 'Planning xếp cuối, chỉ cần một từ đại diện.', 'repeat'],
  ['held', 'Đang giữ chỗ', 'Quay về kho khi kế hoạch kết thúc hoặc bài bị hủy.', 'held'],
  ['off', 'Ngoài chiến lược', 'Xét lại khi chiến lược thay đổi.', 'filtered', ['kf_off_strategy', 'plan_off_strategy', 'off_direction']],
  ['recheck', 'Chờ đánh giá lại', 'Dùng được sau khi Agent khảo sát lại.', 'filtered', ['kf_recheck']],
  ['product', 'Hợp trang sản phẩm hơn bài viết', 'Không viết bài mới cho nhóm này.', 'filtered', ['product_page', 'case_study']],
  ['contact', 'Tìm liên hệ, địa chỉ, tên thương hiệu', 'Không viết bài mới cho nhóm này.', 'filtered', ['navigational', 'navigational_brand', 'junk_brand_entity']],
  ['junk', 'Rác hoặc sai ngành', 'Agent đã xếp loại, có thể cách ly hẳn.', 'filtered', ['kf_junk', 'kf_quarantine', 'junk_sentence', 'junk_no_words', 'junk_too_short', 'outdated']],
  ['other', 'Planning bỏ qua vì lý do khác', 'Mở danh sách để xem từng lý do.', 'filtered', null],
  ['case_study', 'Case Study: trang của khách hàng', 'Không viết bài mới cho nhóm này.', 'case_study'],
  ['quarantine', 'Đang cách ly', 'Giữ đến khi bạn mở lại.', 'quarantine'],
  ['blocked', 'Bạn đã cấm dùng', 'Giữ đến khi bạn mở lại.', 'blocked'],
  ['language', 'Không phải ngôn ngữ chính của website', 'Dùng khi lập kế hoạch cho ngôn ngữ đó.', 'language'],
  ['outdated', 'Đã hết thời', 'Theo nhãn của kho từ khóa.', 'outdated'],
  ['hidden', 'Đang ẩn khỏi SEO', 'Theo cài đặt của từ khóa.', 'hidden'],
];
const NAMED = LEFT_OUT.flatMap((r) => r[4] || []);

/** Rows with their number and filter. Together with the usable ones they are the whole store. */
function leftOut(site) {
  const filtered = site.filtered || {};
  return LEFT_OUT.map(([id, label, again, stage, reasons]) => {
    const codes = stage !== 'filtered' ? null : reasons || Object.keys(filtered).filter((k) => !NAMED.includes(k));
    return { id, label, again, count: codes ? sumOf(filtered, codes) : n(site.stages[stage]), filter: { stage, ...(codes ? { reason: codes.join(',') } : {}) } };
  }).filter((r) => r.count > 0);
}

module.exports = { STAGE_TEXT, STATES, BUCKETS, REASON_TEXT, LEFT_OUT, leftOut };
