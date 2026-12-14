'use strict';

const path = require('node:path');
const { sanitizeProviderPrefs } = require('../provider-session-config');

/**
 * SEO-OPS External Agent key format, mirrored from the server
 * (App\Api\ExternalAgent\ExternalAgentKeyGenerator): ext_agent_{8 hex}_{base64url secret}.
 * The server only requires the prefix; the secret it issues is 40 base64url characters.
 */
const KEY_PATTERN = /^ext_agent_[a-f0-9]{8}_[A-Za-z0-9_-]{20,128}$/i;
const KEY_MAX = 200;

class SettingsValidationError extends Error {
  constructor(fields) {
    super('Cài đặt chưa hợp lệ: ' + Object.keys(fields).join(', '));
    this.kind = 'validation';
    this.fields = fields;
  }
}

/**
 * Validate a settings patch from the renderer. Returns the normalized patch or throws
 * SettingsValidationError with one message per field. Messages never include the key value.
 */
function validateSettingsPatch(patch) {
  const fields = {};
  const out = {};
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new SettingsValidationError({ form: 'Dữ liệu cài đặt không hợp lệ.' });

  if (patch.baseUrl !== undefined) {
    const v = typeof patch.baseUrl === 'string' ? patch.baseUrl.trim() : null;
    if (!v) fields.baseUrl = 'Nhập địa chỉ SEO-OPS, ví dụ https://seo-ops.example.com.';
    else if (v.length > 200) fields.baseUrl = 'Địa chỉ quá dài (tối đa 200 ký tự).';
    else {
      let u = null;
      try { u = new URL(v); } catch { /* handled below */ }
      const local = u && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
      if (!u) fields.baseUrl = 'Địa chỉ không đúng định dạng URL.';
      else if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) fields.baseUrl = 'Chỉ chấp nhận HTTPS (HTTP chỉ dùng cho localhost).';
      else if (u.username || u.password) fields.baseUrl = 'Không được chứa tài khoản/mật khẩu trong URL.';
      else out.baseUrl = u.origin;
    }
  }

  if (patch.key !== undefined) {
    const raw = typeof patch.key === 'string' ? patch.key : null;
    const v = raw === null ? null : raw.trim();
    if (v === null) fields.key = 'Key không hợp lệ.';
    else if (v === '') { /* empty = keep current key */ }
    else if (v.length > KEY_MAX) fields.key = `Nội dung dán vào dài ${v.length} ký tự, không phải connection key. Chỉ dán chuỗi key bắt đầu bằng "ext_agent_" (khoảng 59 ký tự).`;
    else if (/\s/.test(v)) fields.key = 'Key không được chứa khoảng trắng hoặc xuống dòng. Chỉ dán đúng chuỗi key.';
    else if (!/^ext_agent_/i.test(v)) fields.key = 'Key phải bắt đầu bằng "ext_agent_" (External Agent API Connection của SEO-OPS).';
    else if (!KEY_PATTERN.test(v)) fields.key = 'Key không đúng định dạng ext_agent_<8 ký tự hex>_<chuỗi bí mật>. Hãy sao chép lại toàn bộ key.';
    else out.key = v;
  }

  if (patch.agyPath !== undefined) {
    const v = typeof patch.agyPath === 'string' ? patch.agyPath.trim() : null;
    if (v === null) fields.agyPath = 'Đường dẫn không hợp lệ.';
    else if (v === '') out.agyPath = '';
    else if (v.length > 1024) fields.agyPath = 'Đường dẫn quá dài.';
    else if (!path.isAbsolute(v)) fields.agyPath = 'Cần đường dẫn tuyệt đối tới agy (vd. C:\\Users\\<bạn>\\AppData\\Local\\agy\\bin\\agy.exe), hoặc để trống để tự tìm.';
    else if (!/^agy(\.exe)?$/i.test(path.basename(v))) fields.agyPath = 'File phải là agy hoặc agy.exe.';
    else out.agyPath = v;
  }

  if (patch.codexPath !== undefined) {
    const v = typeof patch.codexPath === 'string' ? patch.codexPath.trim() : null;
    if (v === null) fields.codexPath = 'Đường dẫn không hợp lệ.';
    else if (v === '') out.codexPath = '';
    else if (v.length > 1024) fields.codexPath = 'Đường dẫn quá dài.';
    else if (!path.isAbsolute(v)) fields.codexPath = 'Cần đường dẫn tuyệt đối tới codex, hoặc để trống để dùng Codex kèm adapter.';
    else if (!/^codex(\.exe|\.cmd)?$/i.test(path.basename(v))) fields.codexPath = 'File phải là codex / codex.exe / codex.cmd.';
    else out.codexPath = v;
  }

  if (patch.opencodePath !== undefined) {
    const v = typeof patch.opencodePath === 'string' ? patch.opencodePath.trim() : null;
    if (v === null) fields.opencodePath = 'Đường dẫn không hợp lệ.';
    else if (v === '') out.opencodePath = '';
    else if (v.length > 1024) fields.opencodePath = 'Đường dẫn quá dài.';
    else if (!path.isAbsolute(v)) fields.opencodePath = 'Cần đường dẫn tuyệt đối tới opencode.exe, hoặc để trống để tự tìm.';
    else if (!/^opencode(\.exe)?$/i.test(path.basename(v))) fields.opencodePath = 'File phải là opencode hoặc opencode.exe (không dùng opencode.cmd).';
    else out.opencodePath = v;
  }

  if (patch.fostaBaseUrl !== undefined) {
    const v = typeof patch.fostaBaseUrl === 'string' ? patch.fostaBaseUrl.trim().replace(/\/+$/, '') : '';
    let u = null; try { u = new URL(v); } catch {}
    if (!u || u.protocol !== 'https:' || u.username || u.password) fields.fostaBaseUrl = 'Fosta Base URL phải là HTTPS và không chứa credential.';
    else if (v.length > 300) fields.fostaBaseUrl = 'Fosta Base URL quá dài.';
    else out.fostaBaseUrl = v;
  }
  if (patch.fostaModel !== undefined) {
    const v = typeof patch.fostaModel === 'string' ? patch.fostaModel.trim() : '';
    if (!v || v.length > 128 || !/^[A-Za-z0-9._:/-]+$/.test(v)) fields.fostaModel = 'Model ID Fosta không hợp lệ.';
    else out.fostaModel = v;
  }
  if (patch.fostaApiKey !== undefined) {
    const v = typeof patch.fostaApiKey === 'string' ? patch.fostaApiKey.trim() : '';
    if (v && (v.length > 512 || /\s/.test(v))) fields.fostaApiKey = 'API Key Fosta không hợp lệ.';
    else if (v) out.fostaApiKey = v;
  }

  for (const b of ['sandbox', 'autoAllowSeoTools']) {
    if (patch[b] === undefined) continue;
    if (typeof patch[b] !== 'boolean') fields[b] = 'Giá trị phải là bật/tắt.';
    else out[b] = patch[b];
  }

  if (patch.providerModels !== undefined) {
    if (!patch.providerModels || typeof patch.providerModels !== 'object' || Array.isArray(patch.providerModels)) {
      fields.providerModels = 'Cấu hình model theo provider không hợp lệ.';
    } else {
      out.providerModels = sanitizeProviderPrefs(patch.providerModels);
    }
  }

  if (patch.foundationReasoningBatchSize !== undefined) {
    const n = Number(patch.foundationReasoningBatchSize);
    if (![50, 100, 200].includes(n)) fields.foundationReasoningBatchSize = 'Batch Size Keyword Foundation phải là 50, 100 hoặc 200.';
    else out.foundationReasoningBatchSize = n;
  }

  if (Object.keys(fields).length) throw new SettingsValidationError(fields);
  return out;
}

module.exports = { validateSettingsPatch, SettingsValidationError, KEY_PATTERN };
