'use strict';

/**
 * SEO-OPS read de-duplication. Stays in the Desktop consumer: Native Agent Core does not know SEO-OPS tools.
 */

function preparedResources(prepared) {
  const resources = new Set();
  const capability = String(prepared && prepared.capability || '');
  if (/^(?:articles\.|seo_audit\.|biz\.onpage\.)/.test(capability)) resources.add('articles');
  if (/^(?:keywords\.|biz\.keyword\.)/.test(capability)) resources.add('keywords');
  if (/^(?:links\.|biz\.link\.)/.test(capability)) resources.add('internal_links');
  const map = { article: 'articles', seo_audit_result: 'articles', keyword: 'keywords', keyword_group: 'keywords', topic: 'topics', orphan_page_finding: 'internal_links', broken_link_finding: 'internal_links' };
  for (const dataset of Array.isArray(prepared && prepared.datasets) ? prepared.datasets : []) if (map[dataset]) resources.add(map[dataset]);
  return resources;
}

function readFingerprint(tool, toolCall) {
  return `${tool || ''}:${stableJson(toolCall && toolCall.rawInput)}`;
}

function stableJson(value) {
  if (!value || typeof value !== 'object') return JSON.stringify(value || null);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
}

function toolArgs(toolCall) {
  const raw = toolCall && toolCall.rawInput;
  if (!raw || typeof raw !== 'object') return {};
  for (const key of ['arguments', 'args', 'input', 'params']) if (raw[key] && typeof raw[key] === 'object') return raw[key];
  return raw;
}

const DATA_READ_DEFAULTS = { offset: 0, page: 1 };
const SCOPE_KEYS = new Set(['site_id', 'data_language']);

function normalizedRead(tool, toolCall) {
  const args = toolArgs(toolCall);
  const out = {};
  for (const key of Object.keys(args).sort()) {
    const value = args[key];
    if (value === undefined || value === null || value === '') continue;
    if (SCOPE_KEYS.has(key)) continue;
    if (key in DATA_READ_DEFAULTS && Number(value) === DATA_READ_DEFAULTS[key]) continue;
    out[key] = typeof value === 'string' ? value.trim().toLowerCase() : value;
  }
  return `${tool || ''}:${stableJson(out)}`;
}

function redundantReadReason(tool, toolCall, session) {
  if (!tool || !session) return null;
  if (tool === 'seo.intent_route' || tool === 'seo.context_prepare') return 'route_already_prepared';
  if (session.seenReadCalls.has(normalizedRead(tool, toolCall))) return 'duplicate_request';
  if (tool !== 'seo.data_read') return null;
  const args = toolArgs(toolCall);
  const resource = typeof args.resource === 'string' ? args.resource : null;
  if (!resource || !session.preparedResources.has(resource)) return null;
  const extra = Object.keys(JSON.parse(normalizedRead('', toolCall).slice(1))).filter((k) => k !== 'resource' && !(k === 'limit' && Number(args.limit) <= 25));
  return extra.length === 0 ? 'already_in_context' : null;
}

function isRedundantRead(tool, toolCall, session) { return redundantReadReason(tool, toolCall, session) !== null; }

const BLOCK_REASONS = {
  duplicate_request: 'Cùng công cụ, cùng tham số đã chạy trong lượt này; agent đã có kết quả.',
  already_in_context: 'Trang đầu của dữ liệu này đã có trong ngữ cảnh SEO-OPS chuẩn bị sẵn. Phân trang, chi tiết, tìm kiếm và bộ lọc vẫn được phép.',
  route_already_prepared: 'SEO-OPS đã định tuyến và chuẩn bị ngữ cảnh cho lượt này.',
  policy: 'Chính sách quyền của Desktop từ chối (chỉ cho đọc dữ liệu SEO-OPS và file trong workspace).',
  user: 'Người dùng từ chối.',
};

function requestSummary(toolCall) {
  const args = toolArgs(toolCall);
  const keys = Object.keys(args);
  if (!keys.length) {
    const loc = toolCall && Array.isArray(toolCall.locations) && toolCall.locations[0] && toolCall.locations[0].path;
    return loc ? { path: String(loc).slice(0, 300) } : null;
  }
  const out = {};
  for (const key of keys.slice(0, 12)) {
    if (/authorization|token|secret|password|api[_-]?key|cookie/i.test(key)) continue;
    const v = args[key];
    out[key] = typeof v === 'string' ? v.slice(0, 200) : (v && typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : v);
  }
  return out;
}

function permissionGuard(tool, toolCall, session) {
  const reason = redundantReadReason(tool, toolCall, session);
  if (!reason) return null;
  return { by: 'prepared_context', reason };
}

function mapPreparedContext(session, prepared) {
  session.preparedResources = preparedResources(prepared);
}

module.exports = {
  preparedResources, readFingerprint, isRedundantRead, redundantReadReason, normalizedRead,
  requestSummary, BLOCK_REASONS, permissionGuard, mapPreparedContext,
};
