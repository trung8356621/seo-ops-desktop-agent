/**
 * Kho từ khóa: how the numbers of SEO-OPS are put together and named (pure; no React, no calls).
 * Counting is done by KeywordStoreService with the rules of Planning; here numbers are only added up over websites,
 * and every number comes with the filter that opens exactly the keywords it counts.
 */
const n = (v) => Number(v) || 0;
const sumOf = (o, keys) => keys.reduce((a, k) => a + n(o && o[k]), 0);

export const STAGE_TEXT = {
  priority: 'Ưu tiên viết mới', open: 'Planning chọn được, xếp sau', near_article: 'Gần với bài đã có', repeat: 'Trùng ý với từ khóa khác',
  has_article: 'Đã có bài', held: 'Đang giữ chỗ', language: 'Không phải ngôn ngữ chính', filtered: 'Planning bỏ qua',
  case_study: 'Case Study của khách hàng', outdated: 'Đã hết thời', hidden: 'Đang ẩn khỏi SEO', quarantine: 'Đang cách ly', blocked: 'Bạn đã cấm dùng',
};
export const STATES = {
  not_surveyed: ['Chưa khảo sát', ''], fit: ['Phù hợp chiến lược', 'ok'], off_strategy: ['Ngoài chiến lược', ''], recheck: ['Cần đánh giá lại', 'warn'], unknown: ['Chưa xác định', ''],
};
export const BUCKETS = [['priority', 'Ưu tiên viết mới'], ['open', 'Chọn được, xếp sau'], ['article', 'Đã có bài'], ['held', 'Đang giữ chỗ'], ['duplicate', 'Trùng ý'], ['review', 'Cần xem xét']];
export const REASON_TEXT = {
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
export function leftOut(site) {
  const filtered = site.filtered || {};
  return LEFT_OUT.map(([id, label, again, stage, reasons]) => {
    const codes = stage !== 'filtered' ? null : reasons || Object.keys(filtered).filter((k) => !NAMED.includes(k));
    return { id, label, again, count: codes ? sumOf(filtered, codes) : n(site.stages[stage]), filter: { stage, ...(codes ? { reason: codes.join(',') } : {}) } };
  }).filter((r) => r.count > 0);
}

/** From the whole store to what Planning takes first. `out` says what each step leaves out. */
const STEPS = [
  ['total', 'Trong kho', null, []],
  ['usable', 'Còn dùng được', null, [['case_study', 'Case Study'], ['quarantine', 'cách ly'], ['blocked', 'bạn đã cấm'], ['outdated', 'hết thời'], ['hidden', 'đang ẩn']]],
  ['unwritten', 'Chưa có bài', null, [['has_article', 'đã có bài'], ['language', 'ngôn ngữ khác'], ['held', 'đang giữ chỗ']]],
  ['selectable', 'Planning có thể chọn', 'selectable', [['filtered', 'trùng bài, ngoài chiến lược, rác']]],
  ['distinct', 'Không trùng ý', null, [['near_article', 'gần với bài đã có'], ['repeat', 'trùng ý với từ khác']]],
  ['priority', 'Ưu tiên viết mới', 'priority', [['open', 'chưa rõ hợp chủ đề nào']]],
];
export function funnel({ counts, stages }) {
  const total = n(counts.total);
  return STEPS.map(([id, label, stage, out], i) => ({
    id, label, count: n(counts[id]), share: total ? n(counts[id]) / total : 0, stage,
    less: i ? n(counts[STEPS[i - 1][0]]) - n(counts[id]) : 0,
    out: out.map(([k, text]) => ({ key: k, text, count: n(stages[k]) })).filter((x) => x.count > 0),
  }));
}

/**
 * The cluster: one row per website and the sum. A website without numbers yet is never counted as zero: `counts` is
 * null until every website has numbers or has failed, and `have` says how many are in it.
 * @param sites [{ site_id, domain }]  @param overview answer of overview()  @param reads site id → store entry of site()
 */
export function clusterNumbers(sites, overview, reads = {}) {
  const rows = sites.map((s) => {
    const kept = ((overview && overview.sites) || []).find((x) => Number(x.site_id) === Number(s.site_id)) || null;
    const e = reads[s.site_id] || null;
    const fresh = e && e.data && (!kept || String(e.data.computed_at) >= String(kept.computed_at)) ? e.data : null;
    const waiting = !overview || (overview.pending || []).map(Number).includes(Number(s.site_id));
    const state = fresh && e.status !== 'loading' ? (e.status === 'error' ? 'error' : 'ready') : kept && !kept.stale && !waiting ? 'ready' : e && e.status === 'error' ? 'error' : 'loading';
    return { site_id: Number(s.site_id), domain: s.domain, state, message: e && e.status === 'error' ? e.message : null, data: fresh || kept };
  });
  const have = rows.filter((r) => r.data);
  const settled = rows.every((r) => r.data || r.state === 'error');
  const add = (key) => have.reduce((a, r) => { for (const [k, v] of Object.entries(r.data[key] || {})) a[k] = n(a[k]) + n(v); return a; }, {});
  return {
    rows, have: have.length, all: rows.length, building: rows.filter((r) => r.state === 'loading').length, failed: rows.filter((r) => r.state === 'error'),
    counts: settled && have.length ? add('counts') : null, stages: settled && have.length ? add('stages') : null, partial: have.length < rows.length,
  };
}

/** Rows of "Theo chủ đề chiến lược": the topics in use, then the keywords that belong to several or to none. */
export function topicRows(site) {
  const w = site.without_topic || {};
  return [
    ...(site.topics || []).map((t) => ({ ...t, kind: 'topic' })),
    { ...(w.several || {}), id: 'several', name: 'Hợp nhiều chủ đề', kind: 'several', note: 'Có căn cứ với từ hai chủ đề trở lên' },
    { ...(w.none || {}), id: 'none', name: 'Chưa xác định chủ đề', kind: 'none', note: 'Chưa đủ căn cứ để gắn vào chủ đề nào' },
  ].filter((r) => r.kind === 'topic' || BUCKETS.some(([b]) => n(r[b]) > 0));
}
export const bucketsOf = (row) => BUCKETS.map(([id, label]) => ({ id, label, count: n(row[id]) })).filter((b) => b.count > 0);
/** The topic opened first: the one with the most keywords to write, else the first in the strategy. */
export const firstTopic = (rows) => rows.filter((r) => r.kind === 'topic').reduce((a, r) => (!a || n(r.priority) > n(a.priority) ? r : a), null) || rows[0] || null;

/** What somebody has to do, over the given websites. Empty = the block is not shown. status: site id → foundation status counts */
export function storeTasks(rows, applied = {}) {
  const per = (key) => rows.filter((r) => r.data && n(r.data.counts[key]) > 0).map((r) => ({ site_id: r.site_id, domain: r.domain, count: n(r.data.counts[key]) }));
  const total = (list) => list.reduce((a, x) => a + x.count, 0);
  const decide = per('decisions');
  const apply = rows.filter((r) => n(applied[r.site_id]) > 0).map((r) => ({ site_id: r.site_id, domain: r.domain, count: n(applied[r.site_id]) }));
  const survey = per('to_survey');
  return [
    decide.length && { id: 'decide', count: total(decide), sites: decide, screen: 'queue' },
    apply.length && { id: 'apply', count: total(apply), sites: apply, screen: 'apply' },
    survey.length && { id: 'survey', count: total(survey), sites: survey, screen: 'main' },
  ].filter(Boolean);
}
export const TASK_TEXT = {
  decide: ['từ khóa cần bạn quyết định', 'Agent chưa đủ căn cứ để tự xếp loại.'],
  apply: ['đề xuất đã duyệt, chưa áp dụng', 'Planning dùng kết quả sau khi áp dụng.'],
  survey: ['từ khóa cần khảo sát', 'Từ khóa mới, hoặc được đánh giá theo chiến lược cũ. Các từ còn lại không phải khảo sát lại.'],
};

/** The one line that says where a keyword stands. */
export function standing(r) {
  const why = r.reason && REASON_TEXT[r.reason];
  if (r.stage === 'filtered') return why || 'Planning bỏ qua';
  if (r.stage === 'repeat') return r.reason === 'same_search' && r.note ? `Trùng ý với “${r.note}”` : why || STAGE_TEXT.repeat;
  if (r.stage === 'held') return why || STAGE_TEXT.held;
  return STAGE_TEXT[r.stage] || r.stage;
}
const BASIS = {
  stored: 'Đã gắn trong Planning trước đây', suggested_keyword: 'Có trong từ khóa gợi ý của chủ đề', topic_name: 'Trùng cụm trong tên chủ đề', canonical_tag: 'Cùng Canonical Tag với chủ đề',
  topic_content: 'Có trong phạm vi hoặc ý tưởng bài của chủ đề',
};
/** Why a keyword belongs to its topic, or why that is not known. */
export function groundOf(r) {
  if (r.topic_id) return `${BASIS[r.basis] || 'Có căn cứ trong chiến lược'}${r.match ? `: “${r.match}”` : ''}`;
  if (r.basis === 'several_topics') return 'Hợp với nhiều chủ đề, chưa có căn cứ để chọn một.';
  if (r.basis === 'core_topic') return `Đúng sản phẩm cốt lõi${r.match ? ` “${r.match}”` : ''}, chưa rõ thuộc chủ đề nào.`;
  if (r.basis === 'group') return 'Chỉ biết nhóm kiến thức, chưa đủ để gắn vào một chủ đề.';
  return 'Chưa có căn cứ để gắn vào chủ đề nào.';
}
/** Which decision the Manager can take on a keyword now. */
export const decisionOf = (r) => (r.stage === 'blocked' || r.stage === 'quarantine' ? 'reopen' : ['case_study', 'hidden', 'outdated'].includes(r.stage) ? null : 'block');

/** Filter "Tình trạng" of the lookup: value ↔ {stage, reason}. */
export const STAGE_FILTER = [
  ['selectable', 'Planning có thể chọn'], ['priority', STAGE_TEXT.priority], ['open', STAGE_TEXT.open], ['near_article', STAGE_TEXT.near_article], ['repeat', STAGE_TEXT.repeat],
  ['has_article', STAGE_TEXT.has_article], ['held', STAGE_TEXT.held], ['language', STAGE_TEXT.language], ['filtered', STAGE_TEXT.filtered],
  ['case_study', STAGE_TEXT.case_study], ['quarantine', STAGE_TEXT.quarantine], ['blocked', STAGE_TEXT.blocked], ['outdated', STAGE_TEXT.outdated], ['hidden', STAGE_TEXT.hidden],
];
export const reasonLabel = (stage, reason) => { const r = LEFT_OUT.find((x) => x[3] === stage && x[4] && x[4].join(',') === reason); return r ? r[1] : (reason || '').split(',').map((c) => REASON_TEXT[c] || c).join(', '); };

/** Reasons to leave an article out of a plan: they decide when its keyword comes back (KeywordPlanReasons::CODES). */
export const EXCLUDE_REASONS = [
  ['period', 'Không hợp kỳ này', 'Từ khóa trở lại kho khi kế hoạch kết thúc.'],
  ['duplicate', 'Trùng bài đã có', 'Không viết mới khi bài kia còn, vẫn dùng để viết lại.'],
  ['off_strategy', 'Ngoài chiến lược', 'Xét lại khi chiến lược thay đổi.'],
  ['junk', 'Rác hoặc sai ngành', 'Đưa vào cách ly.'],
  ['block', 'Cấm dùng từ khóa này', 'Giữ đến khi bạn mở lại trong Kho từ khóa.'],
];
const DECISION_TEXT = Object.fromEntries(EXCLUDE_REASONS.map(([k, l]) => [k, l]));
const PLAN_STATE = { excluded: 'Đã loại', candidate: 'Đang chờ Idea', idea: 'Có Idea, chờ duyệt', approved: 'Đã duyệt Idea', transferred: 'Đã giao viết', quarantined: 'Đã cách ly', failed: 'Lỗi khi giao' };
/** One plan that had the keyword. A cancelled plan waits for nothing; why it was left out is never guessed. */
export function historyText(h, date = '') {
  const off = h.plan_status === 'cancelled' && h.state !== 'transferred';
  const last = (h.decisions || []).at(-1);
  const out = [off ? 'Kế hoạch đã hủy' : PLAN_STATE[h.state] || h.state, date].filter(Boolean).join(', ');
  if (h.state !== 'excluded') return out + '.';
  const why = (last && [DECISION_TEXT[last.code] || last.code, last.note].filter(Boolean).join(': ')) || (h.agent_skipped && h.reason ? `Agent: ${h.reason}` : 'Không ghi lý do');
  return `${out}. ${why}${/[.!?]$/.test(why) ? '' : '.'}`;
}
