export const api = window.agent;

export async function unwrap(promise) {
  const res = await promise;
  if (!res.ok) {
    const err = new Error(res.error.message);
    err.kind = res.error.kind;
    if (res.error.fields) err.fields = res.error.fields;
    throw err;
  }
  return res.data;
}

export const ERROR_TEXT = {
  auth_required: 'Cần đăng nhập / connection key không hợp lệ.',
  security_blocked: 'Provider bị chặn vì chưa đạt điều kiện bảo mật.',
  policy_blocked: 'Provider bị chặn vì chưa đạt điều kiện chính sách.',
  not_installed: 'Provider chưa được cài đặt.',
  incompatible: 'Provider không tương thích với phiên bản SEO-OPS / máy này.',
  rejected: 'SEO-OPS từ chối yêu cầu.',
  rate_limited: 'SEO-OPS đang giới hạn tần suất. Thử lại sau.',
  quota_exhausted: 'Hết quota của tài khoản provider. Không tự chuyển sang API trả phí.',
  offline: 'Chưa kết nối / runtime đã dừng.',
  unavailable: 'Native runtime chưa được cài đặt.',
  timeout: 'Hết thời gian chờ.',
  permission_denied: 'Không có quyền.',
  unsupported: 'Thao tác không được hỗ trợ.',
  busy: 'Hội thoại đang chạy.',
  conflict: 'Nội dung đã thay đổi; xem lại phiên bản hiện tại.',
  foundation_required: 'Website chưa hoàn tất Keyword Foundation: Agent tăng trưởng đang khóa. Mở Keyword Foundation để khởi tạo.',
  capability_required: 'Backend SEO-OPS chưa có chức năng này (cần deploy backend mới).',
};
