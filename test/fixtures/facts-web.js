'use strict';
/** The public pages of the two made-up websites and the tax register, for the assisted business facts E2E. No network. */
const html = (title, body) => ({ type: 'text/html; charset=utf-8', body: `<html><head><title>${title}</title></head><body><main>${body}</main></body></html>` });
const PAGES = {
  'https://site5.test/gioi-thieu/': html('Giới thiệu', '<p>Xưởng May Ánh Dương Mẫu thành lập năm 2009.</p><p>Xưởng có hơn 20 năm kinh nghiệm của đội ngũ.</p><p>Xưởng sản xuất: 48/3 Đường Số 3, Phường Mẫu.</p><p>Mẫu có sẵn của xưởng: nhận từ 100 sản phẩm.</p>'),
  'https://site5.test/chinh-sach-bao-hanh/': html('Chính sách bảo hành', '<p>Xưởng bảo hành 12 tháng cho đường may.</p><p>Đổi mới khi lỗi đường may trong thời gian bảo hành.</p>'),
  'https://site5.test/balo-mau-a/': html('Balo mẫu A', '<p>Giá giảm cho đơn từ 1.000 sản phẩm.</p><p>Vải dù 600D.</p>'),
  'https://site7.test/gioi-thieu/': html('Giới thiệu', '<p>Chúng tôi giao hàng toàn quốc.</p><p>Đơn đặt tối thiểu 300 sản phẩm, giảm giá từ 500 sản phẩm.</p>'),
  'https://api.vietqr.io/v2/business/0123456789': { type: 'application/json', body: JSON.stringify({ code: '00', data: { id: '0123456789', name: 'CÔNG TY TNHH ÁNH DƯƠNG MẪU', address: '12 Đường Hoa Mai, Phường Mẫu, TP Hồ Chí Minh' } }) },
};
const asked = [];
async function fakeFetch(url) {
  const u = String(url);
  asked.push(u);
  await new Promise((r) => setTimeout(r, 120));
  const p = PAGES[u];
  return p ? { url: u, status: 200, truncated: false, redirects: [], ...p } : { url: u, status: 404, type: 'text/plain', body: 'Not found', truncated: false, redirects: [] };
}
module.exports = { fakeFetch, asked };
