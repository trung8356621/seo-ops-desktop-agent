// Vietnamese labels for the Skills & Knowledge ecosystem. Pure data + helpers (testable in Node).

export const PRIMARY = {
  awaiting_review: 'Chờ duyệt',
  ready_for_analysis: 'Sẵn sàng phân tích',
  ready_with_limitations: 'Sẵn sàng, có giới hạn',
  advisory_only: 'Chỉ tư vấn',
  blocked: 'Bị chặn',
  disabled: 'Tạm ngưng',
};

export const LABEL = {
  knowledge_available: 'Có kiến thức',
  ready_for_analysis: 'Sẵn sàng phân tích',
  ready_with_limitations: 'Sẵn sàng, có giới hạn',
  missing_required_data: 'Thiếu dữ liệu bắt buộc',
  missing_required_tools: 'Thiếu công cụ bắt buộc',
  requires_permission: 'Cần cấp quyền',
  advisory_only: 'Chỉ tư vấn',
  blocked: 'Bị chặn',
  awaiting_review: 'Chờ duyệt',
  disabled: 'Tạm ngưng',
};

export const KNOWLEDGE = { available: 'Đầy đủ', partial: 'Có, kèm khoảng trống', empty: 'Không có' };
export const ANALYSIS = { ready: 'Sẵn sàng', limited: 'Có giới hạn', advisory_only: 'Chỉ tư vấn', blocked: 'Bị chặn' };
export const WRITE = { not_applicable: 'Không áp dụng', ready: 'Sẵn sàng', limited: 'Có giới hạn', unavailable: 'Chưa khả dụng', blocked: 'Bị chặn' };
export const SECURITY = { approved: 'Đã duyệt', awaiting_review: 'Chờ duyệt', blocked: 'Bị chặn', rejected: 'Đã từ chối', inactive: 'Tạm ngưng' };
export const DATA = { ready: 'Có dữ liệu', missing: 'Thiếu dữ liệu', stale: 'Dữ liệu cũ', unknown: 'Chưa rõ', not_applicable: 'Không áp dụng' };

export const REQ_STATE = {
  available: 'Đáp ứng',
  partial: 'Đáp ứng một phần',
  missing: 'Thiếu',
  disconnected: 'Chưa kết nối',
  unauthorized: 'Thiếu quyền',
  stale: 'Dữ liệu cũ',
  incompatible: 'Không tương thích',
  unsupported: 'Không hỗ trợ',
  requires_review: 'Cần xem xét',
  disabled: 'Đã tắt',
};

export const LEVEL = { required: 'Bắt buộc', recommended: 'Khuyến nghị', optional: 'Tùy chọn', conditional: 'Có điều kiện' };

export const TOOL_STATUS = {
  connected: 'Đã kết nối',
  connected_read_only: 'Chỉ đọc',
  available: 'Có sẵn',
  not_connected: 'Chưa kết nối',
  missing_permission: 'Thiếu quyền',
  not_integrated: 'Chưa tích hợp',
  stale: 'Dữ liệu cũ',
  no_data: 'Chưa có dữ liệu',
  suggested: 'Đề xuất',
  existing_data: 'Chỉ có dữ liệu',
  ready_to_import: 'Sẵn sàng nhập',
  imported: 'Đã nhập dữ liệu',
  imported_stale: 'Dữ liệu nhập đã cũ',
};

/** Integration state (Skills & Knowledge → Công cụ). Order = display order. */
export const INTEGRATION = {
  connected: 'Đã kết nối',
  configured: 'Đã cấu hình',
  imported: 'Đã nhập dữ liệu',
  available: 'Có sẵn',
  recommended: 'Đề xuất',
  unavailable: 'Chưa khả dụng',
};
export const INTEGRATION_HINT = {
  connected: 'Kết nối thật đã được kiểm tra với backend / website đang chọn.',
  configured: 'Đã thiết lập nhưng chưa dùng được đầy đủ (chưa có dữ liệu, chưa ánh xạ, hết hạn…).',
  imported: 'Có dữ liệu nhập từ file (ảnh chụp tại ngày thu thập, không phải API trực tiếp).',
  available: 'Dùng được ngay, không cần kết nối (nhập file, bằng chứng người dùng).',
  recommended: 'Chưa tích hợp; sẽ bổ sung chức năng còn thiếu cho kỹ năng đã cài.',
  unavailable: 'Chưa tích hợp, ngoài phạm vi hoặc không dùng được với website này.',
};
export const INTEGRATION_TONE = { connected: 'ok', configured: 'warn', imported: 'info', available: 'ok', recommended: 'info', unavailable: 'muted' };
export const MODE = { snapshot: 'Ảnh chụp (file nhập)', backend: 'Dữ liệu SEO-OPS', live: 'Trực tiếp', evidence: 'Bằng chứng người dùng' };
export const FRESHNESS = { fresh: 'Còn mới', stale: 'Đã cũ', unknown: 'Không rõ ngày' };

export const TOOL_TONE = {
  existing_data: 'warn', ready_to_import: 'muted', imported: 'info', imported_stale: 'warn',
  connected: 'ok', connected_read_only: 'ok', available: 'ok',
  not_connected: 'warn', missing_permission: 'err', stale: 'warn', no_data: 'warn',
  not_integrated: 'muted', suggested: 'info',
};

export const SECTION_TYPE = {
  principle: 'Nguyên tắc', methodology: 'Phương pháp', decision_tree: 'Cây quyết định', diagnostic: 'Chẩn đoán',
  criteria: 'Tiêu chí đánh giá', threshold: 'Ngưỡng', formula: 'Công thức', workflow: 'Quy trình',
  best_practice: 'Thực hành tốt', data_requirement: 'Dữ liệu cần có', interpretation: 'Cách diễn giải',
  alternative: 'Cách thay thế', limitation: 'Giới hạn', example: 'Ví dụ', reference: 'Tham chiếu', other: 'Khác',
};

export const ORIGIN = { source: 'Giữ từ nguồn', adaptation: 'Model diễn giải lại', host_interpretation: 'Áp dụng cho SEO-OPS' };
export const SECTION_STATUS = {
  preserved: 'Giữ nguyên', adapted: 'Đã chuyển thể', unsupported_execution: 'Không thực thi được',
  missing_source: 'Thiếu nguồn', truncated: 'Bị cắt bớt', rejected: 'Đã loại (không an toàn)',
};
export const GAP = {
  dropped: 'Bị lược bỏ khi chuyển đổi', unsupported_execution: 'Bước thực thi không hỗ trợ',
  missing_source: 'Nguồn chưa gửi cho model', truncated: 'Nguồn bị cắt bớt', rejected: 'Nội dung bị loại vì không an toàn',
};

export const IMPLEMENTATION = {
  implemented_not_ready: 'Đã có trong SEO-OPS, chưa sẵn sàng',
  planned: 'Dự kiến tích hợp',
  suggested_only: 'Chỉ có sản phẩm đề xuất',
  none: 'Chưa có công cụ',
};

export const REMEDIATION = {
  connect: 'Kết nối công cụ', reconnect: 'Kết nối lại', enable: 'Bật công cụ', grant_access: 'Cấp quyền',
  request_permission: 'Xin quyền', integrate: 'Cần tích hợp công cụ', provide_data: 'Cung cấp dữ liệu',
  refresh_data: 'Làm mới dữ liệu', review_tag: 'Cần xem xét chức năng', test_connection: 'Kiểm tra kết nối', define_capability: 'Cần định nghĩa chức năng',
};

export const JOB_TYPE = { discover: 'Tìm kỹ năng', port: 'Chuyển đổi kỹ năng', update: 'Chuẩn bị cập nhật' };
export const ITEM_STATUS = { pending: 'Đang chờ', running: 'Đang chạy', ported: 'Xong', failed: 'Lỗi', cancelled: 'Đã hủy', provider_required: 'Cần provider', unchanged: 'Không đổi' };
export const INSTALL_STATE = { new: 'Mới', installed: 'Đã cài', update_available: 'Có bản mới', removed: 'Đã gỡ (có thể cài lại)' };
export const UPDATE_STATUS = {
  up_to_date: 'Mới nhất', up_to_date_newer_commit: 'Mới nhất (repo có commit khác)', update_available: 'Có cập nhật',
  unaffected_change: 'Repo đổi, kỹ năng không đổi', pinned: 'Đã ghim commit', removed_upstream: 'Đã xóa ở upstream', error: 'Lỗi kiểm tra',
};
export const LIFECYCLE = { approved: 'Đang dùng', awaiting_review: 'Chờ duyệt', inactive: 'Tạm ngưng', previous: 'Phiên bản cũ' };

export const COST = { free: 'Miễn phí', included: 'Có sẵn trong SEO-OPS', paid: 'Trả phí', unknown: 'Chưa rõ chi phí' };
export const KIND = { native: 'SEO-OPS', connector: 'Kết nối', mcp: 'MCP', cli: 'CLI', import: 'Nhập file', service: 'Dịch vụ', manual: 'Thủ công' };

export const SCHEDULES = [[0, 'Tắt'], [6, 'Mỗi 6 giờ'], [12, 'Mỗi 12 giờ'], [24, 'Mỗi ngày'], [72, 'Mỗi 3 ngày'], [168, 'Mỗi tuần']];

export const lbl = (map, key) => (key == null ? '—' : map[key] || key);

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export const shortSha = (sha) => (sha ? String(sha).slice(0, 7) : '—');

/** Filter predicate for the library tab. */
export function matchesFilter(skill, filter) {
  switch (filter) {
    case 'active': return skill.active;
    case 'review': return !skill.active && skill.lifecycle === 'awaiting_review';
    case 'update': return !!(skill.update && skill.update.status === 'update_available');
    case 'missing': return skill.missing_required.length > 0;
    default: return true;
  }
}

export function matchesText(text, q) {
  if (!q) return true;
  const needle = q.trim().toLowerCase();
  return !needle || String(text || '').toLowerCase().includes(needle);
}

/** "x/y bắt buộc đáp ứng" with an explicit denominator, or null when the skill declares no required capability. */
export function coverageText(coverage) {
  if (!coverage || !coverage.total) return null;
  return `${coverage.satisfied}/${coverage.total} chức năng bắt buộc đáp ứng đầy đủ`;
}
